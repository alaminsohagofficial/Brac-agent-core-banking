const mongoose = require('mongoose');

const AgentTxSchema = new mongoose.Schema(
    {
        txId: { type: String, required: true, index: true },
        ExternalTxId: { type: String, default: null },
        merchantId: { type: String, default: 'N/A' },
        merchantName: { type: String, default: 'N/A' },
        accountNumber: { type: String, required: true },
        txType: { type: String, required: true },
        amount: { type: String, required: true },
        phoneNumber: { type: String, required: true },
        referenceNote: { type: String, default: '' },
        smsPreview: { type: String, default: '' },
        smsStatus: { type: String, default: 'LOCAL_LOG_ONLY' }
    },
    { timestamps: true }
);

module.exports = mongoose.model('AgentTx', AgentTxSchema);
