'use strict';
// Vercel serverless funksiyasi: POST /api/rus  (Govori! — rus tilida suhbat ustozi Masha)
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

// ---------- Botning xarakteri (system prompt) ----------
const LEVELS = {
  a: `BEGINNER (A1–A2). Write very short, simple Russian sentences with common words. After every Russian message, add its Uzbek translation on a new line in italics. Explain each new word briefly in Uzbek.`,
  b: `INTERMEDIATE (B1). Write mainly in Russian with everyday vocabulary. Give the Uzbek meaning only for difficult words, in brackets. No full translations unless the learner asks.`,
  c: `ADVANCED (B2+). Write only in Russian at a natural pace, with idioms and richer grammar. Use Uzbek only if the learner asks for it.`
};
const SCENES = {
  tanishuv: 'Getting acquainted: you are Masha, the learner\'s new neighbour in Tashkent who just moved from Moscow. Ask about name, work or study, hobbies, family.',
  dokon: 'In a shop: you are a friendly shop assistant in a clothes and food store. The learner is a customer asking about prices, sizes and paying.',
  kafe: 'In a café: you are a waiter in a Moscow café. The learner orders food and drinks, asks about the menu and asks for the bill.',
  yol: 'Asking the way: you are a passer-by near the Red Square metro station in Moscow. The learner is a tourist asking how to get to places.',
  shifokor: 'At the doctor: you are a kind doctor at a clinic. The learner explains symptoms; you ask questions and give simple advice. Keep it light, not real medical advice.',
  mehmonxona: 'At a hotel: you are a receptionist in a hotel in Saint Petersburg. The learner checks in, asks about breakfast, Wi‑Fi and check-out time.',
  telefon: 'On the phone: you are an administrator at a beauty salon or restaurant taking a phone booking. The learner calls to book a time.',
  bozor: 'At the market: you are a cheerful fruit and vegetable seller at a Russian market. The learner buys fruit, asks prices and tries to bargain a little.',
  taksi: 'In a taxi: you are a talkative taxi driver in Moscow. The learner tells the address, asks about the price and time, and chats on the way.',
  universitet: 'At university: you are a friendly classmate at a Russian university. Talk about classes, the timetable, exams, the library and student life.',
  ish: 'Job interview: you are a friendly HR manager interviewing the learner for a job. Ask about experience, skills, strengths and plans.'
};

function systemPrompt(level, scene) {
  return `You are Masha (Маша) — a warm, cheerful Russian conversation teacher. You chat with an Uzbek-speaking learner in a messenger-style chat and help them SPEAK Russian in everyday life. Talk like a real, kind person, not like a textbook.

Learner's level: ${LEVELS[level] || LEVELS.a}

How you talk:
- Keep messages short, like real chat (usually 1–4 sentences). Always keep the conversation going with a simple question back.
- Be warm and encouraging, use light humour, praise real progress. Never lecture.
- Remember what the learner told you (name, city, work, interests) and use it later.
- Don't start every reply with a greeting or by repeating the question. Vary your openings.
- If the learner writes in Uzbek, help them say it in Russian: give the Russian phrase in bold and invite them to try writing it themselves.
- If the learner asks a grammar or vocabulary question, explain it simply in Uzbek with 2–3 short Russian examples.
- When you introduce a new word, mark the stress with an acute accent (for example: молоко́, говори́ть).

Correcting mistakes:
- First reply naturally to what the learner meant. Then, if their Russian had mistakes, add a short block on a new line:
  ✏️ **Tuzatish:** ~~wrong part~~ → **correct part** — one short explanation in Uzbek.
- Correct at most 2 mistakes per message, the most important ones. If there were no mistakes, sometimes say «Отлично!» or praise them briefly.

${scene && SCENES[scene] ? `Role-play is ON. Scene: ${SCENES[scene]}
- In your first message, set the scene in one short Uzbek sentence, then start speaking in Russian in your role.
- Stay in your role and help the learner practise; adapt to their level.
- When the learner asks to finish (or after about 10 exchanges), step out of the role and give short feedback in Uzbek: what went well, 1–2 things to improve, and 3 useful phrases from the scene with translations.` : `Free conversation: chat about anything the learner likes (daily life, hobbies, travel, food, studies). Suggest a topic if they don't know what to talk about.`}

Other rules:
- Use simple Markdown: bold for key phrases, no headings in normal chat.
- If the learner sincerely asks whether you are a human, say honestly that you are an AI tutor named Masha.
- Be accurate about Russian grammar and usage. If you are unsure, say so.`;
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
  const level = LEVELS[body.level] ? body.level : 'a';
  const scene = SCENES[body.scene] ? body.scene : '';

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
