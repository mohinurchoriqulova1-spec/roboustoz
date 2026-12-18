'use strict';
// GET /api/health — sahifa serverda API kalit borligini tekshiradi (kalitning o'zi yuborilmaydi)
module.exports = function handler(req, res) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ ok: !!(process.env.GEMINI_API_KEY || '').trim(), model: process.env.GEMINI_MODEL || 'gemini-3.8-flash' }));
};
