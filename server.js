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

app.use(express.json());
app.use(cors());
app.use(express.static('public'));

const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/brac_agent_core_db';
mongoose.connect(mongoUri)
    .then(() => console.log('BRAC MongoDB connected successfully'))
    .catch(err => console.error('Database connection error:', err.message));

io.on('connection', (socket) => {
    console.log('Client connected via Socket.IO:', socket.id);
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

async function parseAgentPromptWithGemini(userPrompt) {
    const geminiApiKey = process.env.GEMINI_API_KEY;
    const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const fallbackData = {
        accountNumber: '2071024810001',
        txType: 'Pay Simulation',
        amount: '190,226.18',
        note: 'Sample local test entry'
    };

    if (!geminiApiKey) {
        return { ...fallbackData, mode: 'LOCAL_MOCK_NO_API_KEY' };
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiApiKey}`;

    try {
        const response = await axios.post(endpoint, {
            contents: [{
                parts: [{
                    text: `Extract JSON with keys (accountNumber, txType, amount, note) from this text. Keep accountNumber as exact string and preserve decimals like 190,226.18. Return ONLY valid JSON: "${userPrompt}"`
                }]
            }]
        });

        const rawText = response.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const cleanedJSON = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
        return JSON.parse(cleanedJSON);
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

        const payload = {
            accountNumber: String(txInfo?.accountNumber || aiParsed.accountNumber || '2071024810001'),
            txType: txInfo?.txType || aiParsed.txType || 'Pay Simulation',
            amount: String(txInfo?.amount || aiParsed.amount || '190,226.18'),
            referenceNote: txInfo?.referenceNote || aiParsed.note || 'Local Simulation Entry'
        };

        const txId = 'BRAC-TX-' + Math.floor(100000 + Math.random() * 900000);

        const record = new AgentTx({
            txId,
            accountNumber: payload.accountNumber,
            txType: payload.txType,
            amount: payload.amount,
            referenceNote: payload.referenceNote
        });

        await record.save();

        io.emit('brac-tx-created', record);

        res.json({
            success: true,
            mode: 'LOCAL_SIMULATION',
            timestamp: new Date().toISOString(),
            geminiAnalysis: aiParsed,
            record
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

async function handleGetList(req, res) {
    try {
        const list = await AgentTx.find().sort({ createdAt: -1 });
        res.json({ success: true, data: list });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

app.post('/api/brac-tx', handleCreateTx);
app.post('/api/brac-demo-tx', handleCreateTx);

app.get('/api/brac-list', handleGetList);
app.get('/api/brac-demo-list', handleGetList);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`BRAC Agent Banking Server running on http://localhost:${PORT}`);
});
