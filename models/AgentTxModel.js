const mongoose = require('mongoose');

const AgentTxSchema = new mongoose.Schema(
    {
        txId: { type: String, required: true, unique: true },
        accountNumber: { type: String, required: true },
        txType: { type: String, required: true },
        amount: { type: String, required: true },
        phoneNumber: { type: String, default: '01719732134' },
        channel: { type: String, default: 'BRAC Agent Banking' },
        referenceNote: { type: String, default: 'Local Simulation Entry' },
        status: { type: String, default: 'Recorded' },
        smsPreview: { type: String, default: '' },
        smsStatus: { type: String, default: 'LOCAL_LOG_ONLY' }
    },
    {
        timestamps: true
    }
);

module.exports = mongoose.model('AgentTx', AgentTxSchema);
