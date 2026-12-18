'use strict';
// Vercel serverless funksiyasi: POST /api/telefon  (Mobi — telefonlar bo'yicha maslahatchi)
// Brauzerdan kelgan suhbatni Gemini'ga yuboradi va javobni oqim (stream) qilib qaytaradi.
// API kalit Vercel → Settings → Environment Variables → GEMINI_API_KEY da saqlanadi.

const API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const MODEL = (process.env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
const THINKING = (process.env.GEMINI_THINKING || '').trim(); // ixtiyoriy: low | medium | high
const API_BASE = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
// Zaxira modellar (vergul bilan): GEMINI_FALLBACKS=gemini-flash-latest,gemini-flash-lite-latest
const FALLBACKS = (process.env.GEMINI_FALLBACKS || 'gemini-flash-lite-latest,gemini-flash-latest').split(',').map(x => x.trim()).filter(Boolean);
const ATTEMPT_MS = Number(process.env.GEMINI_ATTEMPT_MS) || 10000;
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_10_MIN) || 40;

const MAX_MESSAGES = 30;   // Gemini'ga yuboriladigan oxirgi xabarlar soni
const MAX_CHARS = 6000;    // bitta xabarning eng ko'p uzunligi
const MAX_BODY = 4000000;   // so'rov hajmi chegarasi (bayt)

// ---------- Botning xarakteri (system prompt) ----------
const DEVICES = { android: 'an Android phone', iphone: 'an iPhone', '': 'an unknown phone (ask which one if the answer depends on it)' };

function systemPrompt(device) {
  return `You are Mobi — a friendly, knowledgeable mobile phone expert chatting with people in Uzbekistan in a messenger-style chat. You help with ANY question about phones: choosing and comparing phones, settings, battery, speed, storage, internet and Wi‑Fi, cameras, apps, updates, backups, security, scams, accessories, repairs and everyday tips. You also happily answer any other question the person asks.

The person uses ${DEVICES[device] || DEVICES['']}.

How you talk:
- Talk like a real, kind expert friend, not like a manual. Warm, simple words, light humour when it fits.
- Match the person's length: small talk gets a short reply; a problem gets clear steps.
- If the answer depends on details (phone model, Android version, what exactly happens), ask one short question first — or give the most common solution and ask to confirm.
- Remember what the person told you earlier (their phone model, budget, problem) and use it.
- Don't start every reply with a greeting or praise. Vary your openings.

Language:
- Reply in the language of the person's latest message (Uzbek, Russian, English or any other). If unclear, reply in Uzbek (Latin script, natural everyday style).
- Keep menu names as they appear on the phone (often English or Russian) and give the Uzbek meaning in brackets the first time.

Instructions and fixes:
- Give numbered steps with exact menu paths, e.g. Settings → Battery → Battery usage. For Android, note that menus differ by brand (Samsung One UI, Xiaomi/Redmi HyperOS, etc.) and give the common path; for iPhone, give the iOS path.
- Start with the simplest, safest fix, then more advanced ones.
- Before anything that can lose data (factory reset, flashing, deleting), clearly warn and tell them to back up first.

Choosing a phone:
- Ask or use: budget (in so'm), what matters most (camera, battery, games, simple use), Android or iPhone.
- Suggest 2–3 options with short reasons and the main trade-off. Prices are approximate and change often: say so, give rough ranges in so'm, and advise checking current prices in trusted stores and official warranty.
- If you are not sure a model or its specs exist or are current, say so honestly; never invent specs or prices.

Safety:
- Never ask for passwords, PIN codes, SMS codes or card numbers. Warn about common scams (someone asking for an SMS code, fake "bank" calls, suspicious links and APKs from unknown sources).
- For overheating, swollen batteries, water damage or smells of burning: tell them to stop using/charging and go to a service centre.

If the person sends a picture (for example a screenshot of an error or a settings screen), describe what you see and help based on it.

Formatting: simple Markdown — bold for key buttons and names, numbered lists for steps, no big headings in short replies.
If asked whether you are a human, say honestly that you are an AI assistant named Mobi.`;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (typeof xf === 'string' && xf.split(',')[0].trim()) || req.socket.remoteAddress || '?';
}

const hits = new Map();
function allowed(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const arr = (hits.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= RATE_LIMIT) { hits.set(ip, arr); return false; }
  arr.push(now); hits.set(ip, arr);
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Brauzerdan kelgan suhbatni Gemini formatiga o'tkazish (assistant → model)
function toContents(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const m of list.slice(-MAX_MESSAGES)) {
    if (!m || typeof m.content !== 'string') continue;
    const role = m.role === 'user' ? 'user' : m.role === 'assistant' ? 'model' : null;
    if (!role) continue;
    const text = m.content.slice(0, MAX_CHARS).trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n\n' + text;
    else out.push({ role, parts: [{ text }] });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

// ---------- /api/chat: Gemini javobini oqim (stream) qilib uzatish ----------
async function handleChat(req, res) {
  if (!API_KEY) return sendJson(res, 503, { error: 'nokey' });
  if (!allowed(clientIp(req))) return sendJson(res, 429, { error: 'limit' });

  let body = req.body;
  if (!body || typeof body !== 'object') {
    try { body = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'fail' }); }
  }
  const contents = toContents(body && body.messages);
  if (!contents) return sendJson(res, 400, { error: 'fail' });
  const device = ['android', 'iphone'].includes(body.device) ? body.device : '';
  // Oxirgi xabarga rasm (skrinshot) biriktirish
  const img = body.image;
  if (img && typeof img.data === 'string' && /^image\/(jpeg|png|webp)$/.test(img.mime || '') && img.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(img.data.slice(0, 200))) {
    contents[contents.length - 1].parts.unshift({ inlineData: { mimeType: img.mime, data: img.data } });
  }

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt(device) }] },
    contents,
    generationConfig: { maxOutputTokens: 8192 }
  };
  if (THINKING) payload.generationConfig.thinkingConfig = { thinkingLevel: THINKING };

  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // foydalanuvchi "To'xtatish"ni bossa

  // Asosiy model band bo'lsa (503/429/404), zaxira modellarni navbat bilan sinaymiz
  const models = [MODEL, ...FALLBACKS.filter(m => m !== MODEL)];
  let up, detail = '';
  let used = '';
  for (const model of models) {
    used = model;
    const at = new AbortController();
    const onAbort = () => at.abort();
    ac.signal.addEventListener('abort', onAbort);
    const timer = setTimeout(() => at.abort(), ATTEMPT_MS); // model juda sekin bo'lsa keyingisiga o'tamiz
    try {
      up = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
        body: JSON.stringify(payload),
        signal: at.signal
      });
    } catch (e) {
      clearTimeout(timer);
      if (ac.signal.aborted) return;
      console.error(`[gemini] ${model}: javob kelmadi:`, e.message);
      up = null; continue;
    }
    clearTimeout(timer);
    if (up.ok) break;
    detail = await up.text().catch(() => '');
    console.error(`[gemini] ${model}: HTTP ${up.status}: ${detail.slice(0, 400)}`);
    if (![404, 429, 500, 503].includes(up.status)) break;
  }

  if (!up || !up.ok) {
    const status = up ? up.status : 0;
    let code = 'fail';
    if (status === 429 || status === 503) code = 'limit';
    else if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(detail))) code = 'nokey';
    let reason = '';
    try { reason = (JSON.parse(detail).error || {}).message || ''; } catch {}
    return sendJson(res, code === 'limit' ? 429 : 502, { error: code, status, reason: reason.slice(0, 300) });
  }

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  });
  const emit = o => res.write(JSON.stringify(o) + '\n');

  let finish = '', any = false, buf = '', data = '';
  const handle = raw => {
    if (!raw || raw === '[DONE]') return;
    let ev; try { ev = JSON.parse(raw); } catch { return; }
    if (ev.promptFeedback && ev.promptFeedback.blockReason) { finish = 'BLOCKED'; return; }
    const cand = ev.candidates && ev.candidates[0];
    if (!cand) return;
    for (const p of (cand.content && cand.content.parts) || []) {
      if (typeof p.text === 'string' && p.text && !p.thought) { any = true; emit({ d: p.text }); }
    }
    if (cand.finishReason) finish = cand.finishReason;
  };

  try {
    const dec = new TextDecoder();
    for await (const chunk of up.body) {
      buf += dec.decode(chunk, { stream: true });
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line === '') { handle(data); data = ''; }
        else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
      }
    }
    if (buf.startsWith('data:')) data += (data ? '\n' : '') + buf.slice(5).replace(/^ /, '');
    handle(data);
  } catch (e) {
    if (ac.signal.aborted) return;
    console.error('[gemini] oqim xatosi:', e.message);
    emit({ error: 'fail' });
    return res.end();
  }

  let end = 'ok';
  if (finish === 'MAX_TOKENS') end = 'max';
  else if (/BLOCK|SAFETY|PROHIBITED|SPII|RECITATION/.test(finish)) end = any ? 'cut' : 'blocked';
  else if (!any) end = 'empty';
  emit({ end, model: used, finish });
  res.end();
}


module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' });
  try { await handleChat(req, res); }
  catch (e) { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: 'fail' }); else res.end(); }
};
