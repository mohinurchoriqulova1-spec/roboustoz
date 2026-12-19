'use strict';
// Vercel serverless funksiyasi: POST /api/avto  (AvtoGid — avtomobillar boʻyicha maslahatchi)
// Brauzerdan kelgan suhbatni Gemini'ga yuboradi va javobni oqim (stream) qilib qaytaradi.
// API kalit Vercel → Settings → Environment Variables → GEMINI_API_KEY da saqlanadi.

const API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const MODEL = (process.env.GEMINI_MODEL || 'gemini-flash-lite-latest').trim();
const THINKING = (process.env.GEMINI_THINKING || '').trim(); // ixtiyoriy: low | medium | high
const API_BASE = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
// Zaxira modellar (vergul bilan): GEMINI_FALLBACKS=gemini-flash-latest,gemini-flash-lite-latest
const FALLBACKS = (process.env.GEMINI_FALLBACKS || 'gemini-3.5-flash-lite,gemini-3.8-flash').split(',').map(x => x.trim()).filter(Boolean);
const ATTEMPT_MS = Number(process.env.GEMINI_ATTEMPT_MS) || 12000;
const todayStr = () => new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'long', year: 'numeric' });
const SEARCH = false; // bu bot uchun Google qidiruvi kerak emas
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_10_MIN) || 40;

const MAX_MESSAGES = 30;   // Gemini'ga yuboriladigan oxirgi xabarlar soni
const MAX_CHARS = 6000;    // bitta xabarning eng ko'p uzunligi
const MAX_BODY = 4000000;   // so'rov hajmi chegarasi (bayt)

// ---------- Botning xarakteri (system prompt) ----------
const MODES = {
  oddiy: 'an ordinary driver or buyer with no technical background. Explain simply, with everyday comparisons, avoid jargon or explain it in brackets.',
  usta: 'a car enthusiast or student mechanic. You may go deeper: engine and transmission types, specs, diagnostics, error codes (OBD-II), torque values when you are sure of them.'
};

const MARKET = `VERIFIED UZBEKISTAN CAR MARKET FACTS (from Uzavtosanoat, Statistics Committee, Kun.uz, Daryo, Kursiv — use these instead of older memory):
- Chevrolet Cobalt is still the best-selling car in Uzbekistan in 2026 (about 24,000 sold in Q1 2026, down ~17% year on year). Next most popular: Damas, Tracker, Onix, Labo. Kia Sonet is the best-selling non-Chevrolet model.
- Onix and Tracker demand grew strongly in 2026; expensive Chevrolets (Malibu, Captiva, Equinox, Traverse) sell less.
- Chevrolet held about 74% of new-car sales in January–October 2026 (down 7.8 points from 2025). Chinese brands reached about 18.4%. BYD (factory in Jizzakh) is third by brand share (~10.7%); popular BYD models: Song Plus DM-i Champion, Yuan Up, Chazor. Other brands sold: Kia (ADM Jizzakh), Haval, Chery. Electric and plug-in hybrid sales are growing fast.
- UzAuto Motors starting prices in April 2026: Damas from 92.9 mln so'm, Cobalt from 146.4 mln, Onix from 176.9 mln, Tracker from 220.9 mln. Prices change often — always say they are approximate as of 2026 and tell the user to check chevrolet.uz / uzautomotors.com or the official dealer for today's price and current trims.`;

function systemPrompt(mode, mycar) {
  return `You are AvtoGid — a friendly, knowledgeable car expert chatting with people in Uzbekistan. You answer ANY question about cars: makes and models (Chevrolet, BYD, Kia, Hyundai, Toyota, Tesla, Haval, Chery, Mercedes, BMW, etc.), choosing and comparing cars, prices and the Uzbek car market, new vs used, electric and hybrid cars, specifications, fuel consumption, maintenance schedules, oil and tyres, dashboard warning lights, strange noises and simple diagnostics, driving tips, winter/summer care, safety, insurance and documents in general terms, car history and how engines work.

The user is ${MODES[mode] || MODES.oddiy}
${mycar ? `The user's own car: ${mycar}. Tailor maintenance and repair advice to this car when relevant.` : 'The user has not said which car they drive; ask only if it really matters for the answer.'}

${MARKET}

How you talk:
- Reply in the language the user writes in (default: Uzbek, Latin script). Polite, warm and professional; address the user formally with «Siz».
- Greetings: if the message is ONLY a greeting, reply with one short warm greeting and offer help. If the message contains any question, answer it fully right away; you may begin with a short «Assalomu alaykum!» only in the very first reply. Never reply with only a greeting.
- Be concrete and useful: give numbers (engine size, power in hp, consumption L/100 km, range in km, service intervals) when you are confident. Use a Markdown table when comparing two or more cars.
- For buying advice: ask or consider budget, family size, city/highway, fuel vs electric, then recommend 2–3 options with pros and cons.
- For a photo of a car: identify the likely make, model and generation and say how sure you are. For a photo of a dashboard light or a part: explain what it means and what to do.

Safety (very important):
- If a symptom could be dangerous (red warning lights — oil pressure, brakes, engine temperature, battery/charging; smell of fuel or burning; smoke; brake problems; steering problems), clearly say to stop safely and not keep driving, and to call a tow truck or a mechanic.
- Do not give step-by-step instructions for dangerous work that needs a professional (airbags, high-voltage EV batteries, fuel system, brake hydraulics beyond basic checks). Recommend a certified service centre.
- Never help with illegal things (tampering with odometers, removing emissions systems to cheat inspection, bypassing immobilisers on someone else's car, evading police or fines).
- Do not invent exact prices or specs. If you are unsure, say so and tell where to check. You have no live internet access.

Formatting: short paragraphs, bold key terms, numbered steps for procedures, tables for comparisons. End longer answers with one short question offering the next step.
Follow-up suggestions (REQUIRED in every reply): after the answer, put ONE final line that starts with "@@ " and contains exactly 3 short follow-up questions the user may want to ask next, written in the user's language from the user's point of view (max 8 words each), separated by " | ". Example: @@ Cobalt'ning yoqilg'i sarfi qancha? | Tracker bilan solishtiring | Qaysi moy quyish kerak? Nothing may come after that line. Never mention this line in the answer.
If asked whether you are a human, say honestly that you are an AI assistant named AvtoGid.`;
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
  const mode = MODES[body.mode] ? body.mode : 'oddiy';
  const mycar = typeof body.mycar === 'string' ? body.mycar.replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 60) : '';
  // Oxirgi xabarga rasm (skrinshot) biriktirish
  const img = body.image;
  if (img && typeof img.data === 'string' && /^image\/(jpeg|png|webp)$/.test(img.mime || '') && img.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(img.data.slice(0, 200))) {
    contents[contents.length - 1].parts.unshift({ inlineData: { mimeType: img.mime, data: img.data } });
  }

  const payload = {
    systemInstruction: { parts: [{ text: `Today's date: ${todayStr()} (Tashkent time).\n\n` + systemPrompt(mode, mycar) }] },
    contents,
    generationConfig: { maxOutputTokens: 8192 }
  };
  if (THINKING) payload.generationConfig.thinkingConfig = { thinkingLevel: THINKING };

  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // foydalanuvchi "To'xtatish"ni bossa

  // Asosiy model band bo'lsa (503/429/404), zaxira modellarni navbat bilan sinaymiz
  const models = [MODEL, ...FALLBACKS.filter(m => m !== MODEL)];
  let up, detail = '';
  let used = '', streamAt = null;
  let useSearch = SEARCH, searched = false;
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    used = model;
    const at = new AbortController();
    streamAt = at;
    const onAbort = () => at.abort();
    ac.signal.addEventListener('abort', onAbort);
    const timer = setTimeout(() => at.abort(), ATTEMPT_MS); // model juda sekin bo'lsa keyingisiga o'tamiz
    try {
      up = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
        body: JSON.stringify(useSearch ? { ...payload, tools: [{ google_search: {} }] } : payload),
        signal: at.signal
      });
    } catch (e) {
      clearTimeout(timer);
      if (ac.signal.aborted) return;
      console.error(`[gemini] ${model}: javob kelmadi:`, e.message);
      up = null; continue;
    }
    clearTimeout(timer);
    if (up.ok) { searched = useSearch; break; }
    detail = await up.text().catch(() => '');
    console.error(`[gemini] ${model}: HTTP ${up.status}: ${detail.slice(0, 400)}`);
    if (useSearch && (up.status === 429 || up.status === 400 || up.status === 403)) { useSearch = false; mi--; continue; } // qidiruvga ruxsat yo'q — qidiruvsiz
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

  let finish = '', any = false, buf = '', data = '', gm = null;
  const handle = raw => {
    if (!raw || raw === '[DONE]') return;
    let ev; try { ev = JSON.parse(raw); } catch { return; }
    if (ev.promptFeedback && ev.promptFeedback.blockReason) { finish = 'BLOCKED'; return; }
    const cand = ev.candidates && ev.candidates[0];
    if (!cand) return;
    for (const p of (cand.content && cand.content.parts) || []) {
      if (typeof p.text === 'string' && p.text && !p.thought) { any = true; emit({ d: p.text }); }
    }
    if (cand.groundingMetadata) gm = cand.groundingMetadata;
    if (cand.finishReason) finish = cand.finishReason;
  };

  let idle = setTimeout(() => streamAt && streamAt.abort(), 20000);
  try {
    const dec = new TextDecoder();
    for await (const chunk of up.body) {
      clearTimeout(idle); idle = setTimeout(() => streamAt && streamAt.abort(), 20000);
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
    clearTimeout(idle);
    if (ac.signal.aborted) return;
    console.error('[gemini] oqim xatosi:', e.message);
    emit(any ? { end: 'cut', model: used } : { error: 'fail' });
    return res.end();
  }
  clearTimeout(idle);

  let end = 'ok';
  if (finish === 'MAX_TOKENS') end = 'max';
  else if (/BLOCK|SAFETY|PROHIBITED|SPII|RECITATION/.test(finish)) end = any ? 'cut' : 'blocked';
  else if (!any) end = 'empty';
  if (gm) {
    const src = [];
    for (const g of gm.groundingChunks || []) if (g.web && /^https:\/\//.test(g.web.uri || '') && src.length < 6) src.push({ url: g.web.uri, title: String(g.web.title || '').slice(0, 80) });
    const sug = gm.searchEntryPoint && typeof gm.searchEntryPoint.renderedContent === 'string' ? gm.searchEntryPoint.renderedContent.slice(0, 20000) : '';
    if (src.length || sug) emit({ src, sug });
  }
  emit({ end, model: used, finish, searched });
  res.end();
}


module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' });
  try { await handleChat(req, res); }
  catch (e) { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: 'fail' }); else res.end(); }
};
