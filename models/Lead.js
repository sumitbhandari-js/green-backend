// backend-node/models/Lead.js
const mongoose = require("mongoose");

const LeadSchema = new mongoose.Schema({
  name: String,
  email: String,
  whatsapp: String,
  amount: Number,
  order_id: String,
  payment_id: String,
  signature: String,
  status: String, // created, paid, failed, signature_mismatch
  failure_reason: String,
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Lead", LeadSchema);
