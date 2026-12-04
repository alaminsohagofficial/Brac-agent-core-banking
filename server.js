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

const COMMISSION_ACCOUNT = process.env.COMMISSION_ACCOUNT || '2071024810001';
const MICRO_LEVY_RATE = parseFloat(process.env.MICRO_LEVY_RATE || '0.0001');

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

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiApiKey}`;

    try {
        const response = await axios.post(
            endpoint,
            {
                contents: [{
                    parts: [{
                        text: `Extract JSON with keys (accountNumber, txType, amount, phoneNumber, note) from this text. Keep accountNumber and phoneNumber as exact strings and preserve decimals like 190,226.18. Return ONLY valid JSON: "${userPrompt}"`
                    }]
                }],
                generationConfig: {
                    responseMimeType: "application/json"
                }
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
            if (memoryRecords.length > 100) memoryRecords.length = 100;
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

async function handleWebhookSettlement(req, res) {
    try {
        const configuredSecret = process.env.WEBHOOK_SECRET;
        if (configuredSecret && req.headers['x-webhook-secret'] !== configuredSecret) {
            return res.status(401).json({ success: false, error: 'Unauthorized webhook signature' });
        }

        const {
            transactionId,
            externalTxId,
            ExternalTxId,
            merchantId,
            merchantName,
            merchantAccountNumber,
            amount,
            phoneNumber
        } = req.body || {};

        const extId = ExternalTxId || externalTxId || null;

        if (!transactionId || !amount || !merchantAccountNumber) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields: transactionId, amount, or merchantAccountNumber'
            });
        }

        const grossAmount = parseFloat(String(amount).replace(/,/g, ''));
        const levyAmount = Number(MICRO_LEVY_RATE.toFixed(4));

        if (isNaN(grossAmount) || grossAmount <= levyAmount) {
            return res.status(400).json({
                success: false,
                error: `Amount must be greater than micro-levy rate (${levyAmount})`
            });
        }

        const merchantTxId = `${transactionId}-MERCHANT`;
        const levyTxId = `${transactionId}-LEVY`;

        if (dbConnected) {
            const exists = await AgentTx.findOne({ txId: merchantTxId });
            if (exists) {
                return res.status(409).json({
                    success: false,
                    error: `Transaction ${transactionId} already settled`
                });
            }
        } else if (memoryRecords.some(r => r.txId === merchantTxId)) {
            return res.status(409).json({
                success: false,
                error: `Transaction ${transactionId} already settled`
            });
        }

        const netMerchantAmount = Number((grossAmount - levyAmount).toFixed(4));
        const targetPhone = String(phoneNumber || process.env.DEMO_SMS_PHONE || '01719732134').trim();

        const merchantRecordData = {
            txId: merchantTxId,
            ExternalTxId: extId,
            merchantId: merchantId ? String(merchantId).trim() : 'N/A',
            merchantName: merchantName ? String(merchantName).trim() : 'N/A',
            accountNumber: String(merchantAccountNumber).trim(),
            txType: 'QR Merchant Settlement',
            amount: netMerchantAmount.toFixed(2),
            phoneNumber: targetPhone,
            referenceNote: `QR Payment for ${merchantName || merchantId || 'Merchant'} (Gross: ${grossAmount}, Levy Deducted: ${levyAmount})`
        };

        const commissionRecordData = {
            txId: levyTxId,
            ExternalTxId: extId,
            merchantId: merchantId ? String(merchantId).trim() : 'N/A',
            merchantName: merchantName ? String(merchantName).trim() : 'N/A',
            accountNumber: COMMISSION_ACCOUNT,
            txType: 'Micro-Levy Commission',
            amount: levyAmount.toFixed(4),
            phoneNumber: targetPhone,
            referenceNote: `Micro-Levy from TX ${transactionId} (${merchantName || merchantAccountNumber})`
        };

        let savedMerchantRecord, savedCommissionRecord;

        if (dbConnected) {
            const mDoc = new AgentTx({
                ...merchantRecordData,
                smsPreview: formatSmsMessage(merchantRecordData, targetPhone),
                smsStatus: 'LOCAL_LOG_ONLY'
            });
            const cDoc = new AgentTx({
                ...commissionRecordData,
                smsPreview: formatSmsMessage(commissionRecordData, targetPhone),
                smsStatus: 'LOCAL_LOG_ONLY'
            });

            await Promise.all([mDoc.save(), cDoc.save()]);
            savedMerchantRecord = mDoc.toObject();
            savedCommissionRecord = cDoc.toObject();
        } else {
            savedMerchantRecord = {
                ...merchantRecordData,
                channel: 'Bangla QR Gateway',
                status: 'Settled (Memory)',
                createdAt: new Date().toISOString()
            };
            savedCommissionRecord = {
                ...commissionRecordData,
                channel: 'Central Clearing Split',
                status: 'Credited (Memory)',
                createdAt: new Date().toISOString()
            };
            memoryRecords.unshift(savedMerchantRecord, savedCommissionRecord);
            if (memoryRecords.length > 100) memoryRecords.length = 100;
        }

        const smsResult = await dispatchSmsNotification(savedMerchantRecord, targetPhone);
        savedMerchantRecord.smsStatus = smsResult.mode;

        if (dbConnected && savedMerchantRecord?._id) {
            await AgentTx.updateOne(
                { _id: savedMerchantRecord._id },
                { $set: { smsStatus: smsResult.mode } }
            ).catch(() => {});
        }

        io.emit('brac-tx-created', savedMerchantRecord);
        io.emit('brac-tx-created', savedCommissionRecord);

        return res.status(200).json({
            success: true,
            message: 'Split settlement executed successfully',
            summary: {
                originalTransactionId: transactionId,
                ExternalTxId: extId,
                merchantId: merchantRecordData.merchantId,
                merchantName: merchantRecordData.merchantName,
                grossAmount,
                merchantNetCredited: netMerchantAmount,
                commissionCredited: levyAmount,
                commissionAccount: COMMISSION_ACCOUNT
            },
            records: {
                merchant: savedMerchantRecord,
                commission: savedCommissionRecord
            }
        });
    } catch (err) {
        console.error('Webhook Settlement Error:', err.message);
        return res.status(500).json({ success: false, error: err.message });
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

// পেমেন্ট গেটওয়ের ওয়েব হুক এবং স্প্লিট সেটেলমেন্ট এন্ডপয়েন্ট
app.post('/api/webhooks/qr-settlement', handleWebhookSettlement);
app.post('/api/webhook/settlement', handleWebhookSettlement);

// ব্যাকওয়ার্ড কম্প্যাটিবিলিটি রাউট
app.post('/api/tx/create', handleCreateTx);
app.get('/api/tx/list', handleGetList);

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ACTIVE',
        port: PORT,
        dbConnected,
        socketClients: io.engine.clientsCount,
        commissionAccount: COMMISSION_ACCOUNT,
        microLevyRate: MICRO_LEVY_RATE,
        timestamp: new Date().toISOString()
    });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`BRAC Agent & Socket.IO Sync Server running on http://localhost:${PORT}`);
});
