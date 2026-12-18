'use strict';
// VAQTINCHALIK: qaysi Gemini modellari ishlayotganini tekshirish (kalit ko'rsatilmaydi)
const KEY = (process.env.GEMINI_API_KEY || '').trim();
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-3.8-flash-lite', 'gemini-2.5-flash'];
async function one(model, search) {
  const t0 = Date.now();
  const body = { contents: [{ role: 'user', parts: [{ text: search ? 'Eng yangi iPhone modeli qaysi? Bir gapda.' : 'Salom! Bir gapda javob ber.' }] }], generationConfig: { maxOutputTokens: 2048 } };
  if (search) body.tools = [{ google_search: {} }];
  try {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 20000);
    const r = await fetch(`${BASE}/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body: JSON.stringify(body), signal: ac.signal });
    clearTimeout(tm);
    const j = await r.json().catch(() => ({}));
    const c = (j.candidates || [])[0] || {};
    const parts = (c.content && c.content.parts) || [];
    return { model, search, status: r.status, ms: Date.now() - t0, finish: c.finishReason, parts: parts.map(p => (p.thought ? '[thought]' : '') + (p.text || '').slice(0, 160)), grounded: !!c.groundingMetadata, err: j.error && j.error.message && j.error.message.slice(0, 160) };
  } catch (e) { return { model, search, error: e.message, ms: Date.now() - t0 }; }
}
module.exports = async (req, res) => {
  const out = await Promise.all([...MODELS.map(m => one(m, false)), one('gemini-flash-lite-latest', true), one('gemini-flash-latest', true), one('gemini-3.8-flash', true)]);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(out, null, 1));
};
