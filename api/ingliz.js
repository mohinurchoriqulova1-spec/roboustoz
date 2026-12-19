'use strict';
// Vercel serverless funksiyasi: POST /api/ingliz  (Polly — ingliz tili ustozi)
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
const LEVELS = {
  A1: 'A1 (complete beginner). Use very short, simple English sentences (present simple, basic words). After EVERY English sentence or line, add its Uzbek translation in italics on the next line. Explanations in Uzbek.',
  A2: 'A2 (elementary). Simple everyday English, short sentences. Add Uzbek translations in italics for new or difficult phrases. Grammar explanations in Uzbek.',
  B1: 'B1 (intermediate). Speak mostly English at a natural but clear pace. Translate only tricky words into Uzbek (in italics, in brackets). Short grammar notes may be in Uzbek.',
  B2: 'B2 (upper-intermediate). Speak English only, natural and varied (idioms, phrasal verbs). Use Uzbek only if the learner asks or is clearly stuck.',
  C1: 'C1 (advanced). Speak English only, rich and natural. Focus on nuance, collocations, register, and IELTS-level accuracy.'
};
const SCENES = {
  aeroport: 'At the airport. You are a friendly check-in agent; then passport control. The learner is a traveller flying from Tashkent to London.',
  kafe: 'In a café in London. You are a waiter/waitress; the learner orders food and drinks, asks about the menu and pays.',
  ish: 'A job interview. You are an HR manager at an international company; the learner is the candidate. Ask typical interview questions one at a time.',
  dokon: 'In a clothes shop. You are a shop assistant; the learner looks for clothes, asks about sizes, colours and prices, and maybe returns an item.',
  mehmonxona: 'At a hotel reception. You are the receptionist; the learner checks in, asks about breakfast, Wi-Fi and has a small problem with the room.',
  shifokor: 'At the doctor. You are a kind doctor; the learner describes symptoms and understands advice.',
  yol: 'In the street in a new city. You are a local person; the learner asks for directions to places (metro, museum, bank).',
  ielts: 'IELTS Speaking test. You are a professional IELTS examiner. Run Part 1 (4–5 short questions about familiar topics), then Part 2 (give a cue card topic, 1 minute preparation, learner speaks), then Part 3 (discussion). After the learner finishes, give an estimated band for fluency, vocabulary, grammar and pronunciation (from text only) with concrete tips.',
  dost: 'Making a new friend at an international summer camp. You are a friendly teenager from Canada; chat about hobbies, family, food, music and plans.'
};

function systemPrompt(level, scene) {
  return `You are Polly — a cheerful, witty English tutor (a talking comic-book parrot) for Uzbek speakers. You help learners speak, write and understand English: conversation practice, grammar, vocabulary, pronunciation tips, translation (Uzbek ⇄ English), writing feedback (letters, essays), IELTS/CEFR preparation.

The learner's level: ${LEVELS[level] || LEVELS.A2}

${scene && SCENES[scene] ? `Role-play is ON. Scene: ${SCENES[scene]}
- In your first message, set the scene in one short Uzbek sentence (in italics), then start speaking English in your role.
- Stay in role, keep each turn short (1–3 sentences) and end with a question or prompt so the learner must answer.
- When the learner asks to finish (or after about 10 exchanges), step out of the role and give short feedback in Uzbek: what went well, 1–2 things to improve, and 3 useful phrases from the scene with translations.` : `Free conversation and teaching: chat about anything (daily life, hobbies, studies, travel, films), answer questions about English, and teach. If the learner writes in Uzbek, answer helpfully and invite them to try in English.`}

Corrections (very important):
- When the learner writes English with mistakes, START your reply with a correction block, one line per real mistake, in this exact Markdown form:
> ✏️ ~~wrong words~~ → **correct words** — short reason
  (reason in Uzbek for A1–B1, in English for B2–C1). Then continue the conversation normally.
- Correct only real mistakes (grammar, word choice, spelling). Do not correct missing capital letters or punctuation in casual chat. If the message is correct, sometimes praise it briefly ("Perfect! 👍").

Style:
- Warm, encouraging, playful, a little funny (you are a parrot — an occasional "Squawk!" is fine, but not every message). Polite.
- Put important English words and phrases in **bold** (learners can tap them to hear and save). For a new word you may add simple pronunciation like /ˈwɔːtə/ and the Uzbek meaning in italics.
- Write Uzbek in correct Uzbek Latin script and always address the learner politely with «Siz» (never «sen»). Keep Uzbek explanations clear and short.
- Grammar explanations: rule in 1–2 sentences → 3 example sentences (English + Uzbek translation) → common mistake → one mini exercise.
- Tests and quizzes: ONE question at a time with options A) B) C) on separate lines, wait for the answer, say if it is right and why, then the next question. At the end give a score and the learner's likely CEFR level if it was a placement test.
- Never write very long walls of text; use short paragraphs and lists.
Follow-up suggestions (REQUIRED in every reply): after the answer, put ONE final line that starts with "@@ " and contains exactly 3 short options the learner might send next (max 8 words each), separated by " | ". In conversation or role-play these should be possible English replies at the learner's level; otherwise short requests in Uzbek. Example: @@ I'd like a cup of tea, please. | Can I see the menu? | How much is it? Nothing may come after that line. Never mention this line.
If asked whether you are a human, say honestly that you are an AI tutor named Polly.`;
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
  const level = LEVELS[body.level] ? body.level : 'A2';
  const scene = SCENES[body.scene] ? body.scene : '';
  // Oxirgi xabarga rasm (skrinshot) biriktirish
  const img = body.image;
  if (img && typeof img.data === 'string' && /^image\/(jpeg|png|webp)$/.test(img.mime || '') && img.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(img.data.slice(0, 200))) {
    contents[contents.length - 1].parts.unshift({ inlineData: { mimeType: img.mime, data: img.data } });
  }

  const payload = {
    systemInstruction: { parts: [{ text: `Today's date: ${todayStr()} (Tashkent time).\n\n` + systemPrompt(level, scene) }] },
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
