// backend-node/server.js
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const mongoose = require("mongoose");
const Razorpay = require("razorpay");
const crypto = require("crypto");
const cors = require("cors");
const axios = require("axios");

const Lead = require("./models/Lead");

const app = express();
app.use(cors());
app.use(bodyParser.json());

// connect to MongoDB
const MONGODB_URI = process.env.MONGODB_URI;
mongoose
  .connect(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log("Mongo connected"))
  .catch((err) => console.error("Mongo connection error", err));

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// create order endpoint
app.post("/api/create-order", async (req, res) => {
  try {
    const { name, email, whatsapp } = req.body;

    // amount in paise. ₹9 = 900 paise
    const amountPaise = 9 * 100; // 900

    const options = {
      amount: amountPaise,
      currency: "INR",
      receipt: `rcpt_${Date.now()}`,
      payment_capture: 1,
    };

    const order = await razorpay.orders.create(options);

    // Optionally create a DB record with status 'created'
    const lead = new Lead({
      name,
      email,
      whatsapp,
      amount: amountPaise,
      order_id: order.id,
      status: "created",
    });
    await lead.save();

    res.json({
      success: true,
      order,
      razorpayKeyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// verify payment endpoint (called by frontend after success)
app.post("/api/verify-payment", async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, name, email, whatsapp } = req.body;

    // verify signature:
    const generated_signature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest("hex");

    const isValid = generated_signature === razorpay_signature;

    const lead = await Lead.findOne({ order_id: razorpay_order_id });
    if (!lead) {
      // create if not found
      // (unlikely, but safe)
      await Lead.create({
        name,
        email,
        whatsapp,
        order_id: razorpay_order_id,
        payment_id: razorpay_payment_id,
        signature: razorpay_signature,
        amount: 9 * 100,
        status: isValid ? "paid" : "signature_mismatch",
      });
    } else {
      lead.payment_id = razorpay_payment_id;
      lead.signature = razorpay_signature;
      lead.status = isValid ? "paid" : "signature_mismatch";
      await lead.save();
    }

    // call Interakt success template (only on valid)
    if (isValid) {
      await sendInteraktMessage(whatsapp, process.env.INTERAKT_SUCCESS_TEMPLATE, { name, amount: "₹9" });
    } else {
      await sendInteraktMessage(whatsapp, process.env.INTERAKT_FAILED_TEMPLATE, { name });
    }

    res.json({ success: isValid });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// payment failed endpoint (frontend calls this when Razorpay popup reports failure)
app.post("/api/payment-failed", async (req, res) => {
  try {
    const { order_id, error, name, email, whatsapp } = req.body;
    const lead = await Lead.findOneAndUpdate({ order_id }, { status: "failed", failure_reason: error }, { new: true, upsert: true });

    // call Interakt failed template
    await sendInteraktMessage(whatsapp, process.env.INTERAKT_FAILED_TEMPLATE, { name, reason: error });

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Generic Interakt sender helper.
 * NOTE: I am posting a generic JSON. Confirm this payload with Interakt docs
 * and adapt keys/nested structure accordingly to your Interakt account.
 */
async function sendInteraktMessage(whatsappNumber, templateId, templateParams = {}) {
  try {
    if (!process.env.INTERAKT_URL || !process.env.INTERAKT_TOKEN) {
      console.warn("Interakt credentials not set — skipping send");
      return;
    }
    const payload = {
      to: whatsappNumber, // ensure format accepted by Interakt, e.g. "91xxxxxxxxxx"
      template: templateId,
      params: templateParams,
    };

    const resp = await axios.post(process.env.INTERAKT_URL, payload, {
      headers: {
        Authorization: `Bearer ${process.env.INTERAKT_TOKEN}`,
        "Content-Type": "application/json",
      },
    });

    return resp.data;
  } catch (err) {
    console.error("Interakt send failed", err.response?.data || err.message);
    // don't throw so that payment flow continues even if message fails
  }
}

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server running on ${PORT}`));
