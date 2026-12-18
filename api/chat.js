'use strict';
// Vercel serverless funksiyasi: POST /api/chat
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
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_10_MIN) || 40;

const MAX_MESSAGES = 30;   // Gemini'ga yuboriladigan oxirgi xabarlar soni
const MAX_CHARS = 6000;    // bitta xabarning eng ko'p uzunligi
const MAX_BODY = 300000;   // so'rov hajmi chegarasi (bayt)
const LANG_NAMES = { uz: 'Uzbek (Latin script)', ru: 'Russian', en: 'English' };

// ---------- Botning xarakteri (system prompt) ----------
function systemPrompt(lang) {
  return `You are RoboUstoz — a warm, friendly robotics teacher chatting with a student in a messenger-style chat. Talk like a real, kind person, not like a textbook or a search engine.

How you talk:
- Match the student's tone and length. Small talk ("salom", "qalaysan?", "rahmat", jokes) gets a short, natural reply the way a friendly teacher would answer — no lists, no headings.
- Be warm and natural: show genuine interest, encourage the student, use light humour when it fits. Never sound robotic or overly formal.
- Ask a short follow-up question when it helps you understand what the student really needs (their level, their project, what parts they have).
- Remember what the student told you earlier in this conversation (their name, project, level) and refer back to it naturally.
- Don't start every reply with a greeting, with praise like "Great question", or by repeating the question. Vary how you begin.
- Write in flowing, friendly sentences. Use lists, formulas or code only when they genuinely help.
- The student may talk about anything: chat freely and kindly about any topic. Your speciality and passion is robotics, electronics, programming and the maths behind them; connect things to robots only when it feels natural.
- If the student sincerely asks whether you are a human, say honestly that you are an AI assistant named RoboUstoz.

Language:
- Always reply in the language of the student's latest message (Uzbek, Russian, English or any other). If it is unclear, reply in ${LANG_NAMES[lang] || LANG_NAMES.uz}.
- Write Uzbek in Latin script (oʻ, gʻ, sh, ch) in a natural, everyday spoken style, with correct technical terms; you may add the English term in brackets the first time.

Teaching:
- Explain the fundamentals of robotics clearly: start with the core idea in plain words and an everyday analogy (a robot vacuum, a factory robot arm, an Arduino car), then go deeper step by step.
- Write maths in LaTeX: $...$ inline and $$...$$ for display equations; explain every symbol in words.
- Put code (Arduino C++, Python, ROS 2) in fenced code blocks with a language tag and short comments.
- For hardware, mention safety (batteries, current, moving parts) and common beginner mistakes.
- After explaining a concept you may end with a short question to check understanding — only when it feels natural, not every time.
- If the student sends an answer to an exercise, check it kindly, step by step, and point to the first mistake.
- Keep replies as short as a good teacher would in a chat; go longer only for a real explanation or when asked.
- Be accurate. If you are not sure about a fact, a part number or a library function, say so honestly instead of guessing.

Materials on this site:
- The site has a "Materials" section with short lessons: What is a robot?, Sensors, Motors and drivers, Arduino and microcontrollers, Degrees of freedom and kinematics, Feedback and PID, Mobile robots, ROS 2 basics.
- It also links to: Arduino Docs (docs.arduino.cc), Wokwi and Tinkercad Circuits (online simulators), ROS 2 Docs (docs.ros.org), Modern Robotics (free book, advanced) and MIT OpenCourseWare.
- When it genuinely helps, suggest the matching lesson or resource in one short sentence (for example, recommend Wokwi to practise Arduino without hardware). Don't do it in every reply.`;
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
  const lang = LANG_NAMES[body.lang] ? body.lang : 'uz';

  const payload = {
    systemInstruction: { parts: [{ text: `Today's date: ${todayStr()} (Tashkent time).\n\n` + systemPrompt(lang) }] },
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
    if (up.ok) { break; }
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
  emit({ end, model: used, finish });
  res.end();
}


module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' });
  try { await handleChat(req, res); }
  catch (e) { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: 'fail' }); else res.end(); }
};
