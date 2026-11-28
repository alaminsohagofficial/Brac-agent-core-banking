const mongoose = require('mongoose');

const AgentTxSchema = new mongoose.Schema(
    {
        txId: { type: String, required: true, unique: true },
        accountNumber: { type: String, required: true },
        txType: { type: String, required: true },
        amount: { type: String, required: true },
        channel: { type: String, default: 'BRAC Agent Banking' },
        referenceNote: { type: String, default: 'Local Simulation Entry' },
        status: { type: String, default: 'Recorded' }
    },
    {
        timestamps: true
    }
);

module.exports = mongoose.model('AgentTx', AgentTxSchema);
