const http = require('http');
const express = require('express');
const axios = require('axios');
const cors = require('cors');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
require('dotenv').config();

const AgentTx = require('./models/AgentTxModel');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

app.use(express.json({ limit: '1mb' }));
app.use(cors());
app.use(express.static('public'));

const memoryRecords = [];
const smsLogs = [];

const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/brac_agent_core_db';
let dbConnected = false;

mongoose.connect(mongoUri)
    .then(() => {
        dbConnected = true;
        console.log('BRAC MongoDB connected successfully');
    })
    .catch(err => {
        dbConnected = false;
        console.error('Database connection error (running with in-memory fallback):', err.message);
    });

mongoose.connection.on('connected', () => {
    dbConnected = true;
});

mongoose.connection.on('disconnected', () => {
    dbConnected = false;
});

io.on('connection', (socket) => {
    console.log('Client connected via Socket.IO:', socket.id);
    socket.emit('brac-sms-history', smsLogs.slice(0, 20));
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

function formatSmsMessage(record, phoneNumber = process.env.DEMO_SMS_PHONE || '01719732134') {
    const targetPhone = String(phoneNumber || process.env.DEMO_SMS_PHONE || '01719732134').trim();
    return `BRAC Agent Sim: TX ${record.txId} recorded for A/C ${record.accountNumber}, Amount BDT ${record.amount} (${record.txType}). Ref Phone: ${targetPhone}`;
}

async function dispatchSmsNotification(record, phoneNumber) {
    const targetPhone = String(phoneNumber || process.env.DEMO_SMS_PHONE || '01719732134').trim();
    const smsText = formatSmsMessage(record, targetPhone);
    const smsEnabled = String(process.env.SMS_ENABLED || 'false').toLowerCase() === 'true';

    let result;
    if (!smsEnabled) {
        console.log('[LOCAL SMS LOG - NO REAL SMS SENT]:', smsText);
        result = {
            sent: false,
            mode: 'LOCAL_LOG_ONLY',
            phoneNumber: targetPhone,
            preview: smsText,
            timestamp: new Date().toISOString()
        };
    } else {
        console.log('[SMS DISPATCH SIMULATED - NO EXTERNAL CARRIER CALL]:', smsText);
        result = {
            sent: true,
            mode: 'SIMULATED_GATEWAY',
            phoneNumber: targetPhone,
            preview: smsText,
            timestamp: new Date().toISOString()
        };
    }

    smsLogs.unshift({
        txId: record.txId,
        accountNumber: record.accountNumber,
        amount: record.amount,
        ...result
    });
    if (smsLogs.length > 50) smsLogs.length = 50;

    io.emit('brac-sms-dispatched', smsLogs[0]);
    return result;
}

function parseJsonFromGeminiText(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const cleaned = rawText
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch (_) {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start !== -1 && end !== -1 && end > start) {
            try {
                return JSON.parse(cleaned.slice(start, end + 1));
            } catch (__) {
                return null;
            }
        }
        return null;
    }
}

async function parseAgentPromptWithGemini(userPrompt) {
    const geminiApiKey = process.env.GEMINI_API_KEY;
    const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const fallbackData = {
        accountNumber: '2071024810001',
        txType: 'Pay Simulation',
        amount: '190,226.18',
        phoneNumber: process.env.DEMO_SMS_PHONE || '01719732134',
        note: 'Sample local test entry'
    };

    if (!geminiApiKey) {
        return { ...fallbackData, mode: 'LOCAL_MOCK_NO_API_KEY' };
    }

    const endpoint = `https://googleapis.com{modelName}:generateContent?key=${geminiApiKey}`;

    try {
        const response = await axios.post(
            endpoint,
            {
                contents: [{
                    parts: [{
                        text: `Extract JSON with keys (accountNumber, txType, amount, phoneNumber, note) from this text. Keep accountNumber and phoneNumber as exact strings and preserve decimals like 190,226.18. Return ONLY valid JSON: "${userPrompt}"`
                    }]
                }]
            },
            { timeout: 8000 }
        );

        const rawText = response.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = parseJsonFromGeminiText(rawText);
        if (!parsed || typeof parsed !== 'object') {
            return { ...fallbackData, error: 'Gemini JSON parse fallback used' };
        }
        return { ...fallbackData, ...parsed };
    } catch (error) {
        console.error('Gemini API Error:', error.message);
        return { ...fallbackData, error: 'Gemini API fallback used' };
    }
}

async function handleCreateTx(req, res) {
    try {
        const { userPrompt, txInfo } = req.body || {};
        const aiParsed = await parseAgentPromptWithGemini(
            userPrompt || 'Entry for account 2071024810001 with balance 190,226.18'
        );

        const phoneNumber = String(
            txInfo?.phoneNumber || aiParsed.phoneNumber || process.env.DEMO_SMS_PHONE || '01719732134'
        ).trim();

        const payload = {
            accountNumber: String(txInfo?.accountNumber || aiParsed.accountNumber || '2071024810001').trim(),
            txType: String(txInfo?.txType || aiParsed.txType || 'Pay Simulation').trim(),
            amount: String(txInfo?.amount || aiParsed.amount || '190,226.18').trim(),
            phoneNumber,
            referenceNote: String(txInfo?.referenceNote || aiParsed.note || 'Local Simulation Entry').trim()
        };

        const txId = 'BRAC-TX-' + Math.floor(100000 + Math.random() * 900000);
        const smsPreview = formatSmsMessage({ ...payload, txId }, phoneNumber);

        let record;
        if (dbConnected) {
            const doc = new AgentTx({
                txId,
                accountNumber: payload.accountNumber,
                txType: payload.txType,
                amount: payload.amount,
                phoneNumber: payload.phoneNumber,
                referenceNote: payload.referenceNote,
                smsPreview,
                smsStatus: 'LOCAL_LOG_ONLY'
            });
            await doc.save();
            record = doc.toObject();
        } else {
            record = {
                txId,
                accountNumber: payload.accountNumber,
                txType: payload.txType,
                amount: payload.amount,
                phoneNumber: payload.phoneNumber,
                channel: 'BRAC Agent Banking',
                referenceNote: payload.referenceNote,
                status: 'Recorded (Memory)',
                smsPreview,
                smsStatus: 'LOCAL_LOG_ONLY',
                createdAt: new Date().toISOString()
            };
            memoryRecords.unshift(record);
        }

        const smsResult = await dispatchSmsNotification(record, phoneNumber);
        record.smsStatus = smsResult.mode;

        if (dbConnected && record?._id) {
            await AgentTx.updateOne({ _id: record._id }, { $set: { smsStatus: smsResult.mode } }).catch(() => {});
        }

        io.emit('brac-tx-created', record);

        res.json({
            success: true,
            mode: 'LOCAL_SIMULATION',
            timestamp: new Date().toISOString(),
            geminiAnalysis: aiParsed,
            sms: smsResult,
            record
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

async function handleGetList(req, res) {
    try {
        if (dbConnected) {
            const list = await AgentTx.find().sort({ createdAt: -1 }).limit(50);
            return res.json({
                success: true,
                source: 'MONGODB',
                count: list.length,
                records: list
            });
        } else {
            return res.json({
                success: true,
                source: 'IN_MEMORY',
                count: memoryRecords.length,
                records: memoryRecords
            });
        }
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

// README.md অনুযায়ী মূল রাউটসমূহ
app.post('/api/brac-tx', handleCreateTx);
app.get('/api/brac-list', handleGetList);
app.get('/api/brac-sms-logs', (req, res) => {
    res.json({
        success: true,
        count: smsLogs.length,
        logs: smsLogs
    });
});

// ব্যাকওয়ার্ড কম্প্যাটিবিলিটি রাউট
app.post('/api/tx/create', handleCreateTx);
app.get('/api/tx/list', handleGetList);

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ACTIVE',
        port: PORT,
        dbConnected,
        socketClients: io.engine.clientsCount,
        timestamp: new Date().toISOString()
    });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`BRAC Agent & Socket.IO Sync Server running on http://localhost:${PORT}`);
});
