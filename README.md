# BRAC Agent Core Banking & Split Settlement Portal

Node.js, Express, MongoDB, Socket.IO এবং Gemini AI ভিত্তিক লোকাল সিমুলেশন ও Bangla QR স্প্লিট সেটেলমেন্ট পোর্টাল।

## ফোল্ডার কাঠামো
- `server.js` — মূল ব্যাকএন্ড সার্ভার, Socket.IO সিঙ্ক, Gemini AI পার্সার এবং স্প্লিট সেটেলমেন্ট ওয়েবহুক হ্যান্ডলার।
- `models/AgentTxModel.js` — MongoDB/Mongoose ট্রানজেকশন স্কিমা (`ExternalTxId`, `merchantId`, `merchantName` সহ)।
- `public/index.html` — ব্র্যাক ব্যাংক এজেন্ট ব্যাংকিং ড্যাশবোর্ড, এন্ট্রি ফর্ম, লাইভ SMS লগ, AI পার্সার ও লেজার।
- `public/dashboard.html` — S. R. Electronics Park চূড়ান্ত আর্থিক ও টার্মিনাল ড্যাশবোর্ড।
- `.env` — পোর্ট, ডাটাবেজ URI, কমিশন অ্যাকাউন্ট ও মাইক্রো-লেভি কনফিগারেশন।

## চালানোর নিয়ম
```bash
npm install
npm start
```
সার্ভার চালু হলে ব্রাউজারে খুলুন:
- এজেন্ট পোর্টাল: `http://localhost:3001/`
- S. R. Electronics Park ড্যাশবোর্ড: `http://localhost:3001/dashboard.html`
