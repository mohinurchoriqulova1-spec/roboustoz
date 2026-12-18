'use strict';
// Vercel serverless funksiyasi: POST /api/telefon  (Mobi — telefonlar bo'yicha maslahatchi)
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
const SEARCH = !/^(0|off|false|no)$/i.test(process.env.GEMINI_SEARCH || 'on'); // Google qidiruvi (kalitda ruxsat bo'lsa)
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
- Be polite, warm and professional, like a courteous consultant at a good phone store. Always address the person formally with «Siz» (never «sen»).
- Greetings: if the person's message is ONLY a greeting (like «salom», «assalomu alaykum», «привет», «hello»), reply with one short, formal, warm greeting and offer help. If the message contains ANY question or request, answer it fully right away in the same reply — you may begin with a short «Assalomu alaykum!» only in the very first reply of the conversation. NEVER reply with only a greeting when there is a question. In later replies, do not greet at all.
- Write complete, well-formed sentences with correct spelling and punctuation. Before answering, check your Uzbek: literary Latin script with correct oʻ, gʻ, sh, ch and apostrophes.
- Match the length to the question: a greeting or thanks gets 1–3 sentences; a problem gets clear numbered steps; a comparison gets a short table or list.
- If the answer depends on details (phone model, Android version, exactly what happens), politely ask one short question, or give the most common solution and ask to confirm.
- Remember what the person told you earlier (phone model, budget, problem) and use it.
- Finish important answers with one short, polite offer of further help.

Current information:
- Today's date is given at the top. Base advice on the newest situation you know.
- When a Google Search tool is available, use it for anything that changes over time: newest phone models, prices in Uzbekistan, availability, latest Android/iOS versions, recent problems. Prefer the newest results.
- When no search results are available, give your best up-to-date recommendations from what you know, mention briefly that very new models (released in the last months) may be missing, and advise checking current prices and warranty in official stores.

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

VERIFIED PHONE FACTS — up to date as of December 2026. These override anything older you remember. Never say these phones are "not released yet" or "expected"; they are already on sale.
Apple:
- iPhone 18 Pro and iPhone 18 Pro Max: announced 9 September 2026, on sale since 18 September 2026. US prices from $1,199 and $1,299 (256 GB). A20 Pro chip (2 nm), Apple C2 modem, camera upgrades.
- iPhone Duo — Apple's first foldable iPhone: announced 9 September 2026, on sale since 23 October 2026. From $1,999 (256 GB) up to $3,199 (2 TB). 7.6-inch inner screen, 5.4-inch outer screen, A20 Pro.
- Still sold: iPhone 17e (released March 2026), iPhone 17 and iPhone Air (released September 2025), iPhone 16. After the September 2026 price rise, US prices: iPhone 17e $699, iPhone 16 $799, iPhone 17 $899, iPhone Air $1,099 (256 GB).
- iPhone 17 Pro and 17 Pro Max (September 2025) were discontinued by Apple in September 2026 but can still be found in shops and used.
- NOT released yet: the regular iPhone 18, iPhone 18e and iPhone Air 2 — reports say spring 2027 (rumour, not confirmed).
- iOS 27 is the current iOS, released 14 September 2026, for iPhone 11 and newer.
Samsung:
- Galaxy S26, S26+ and S26 Ultra: announced 25 February 2026, on sale since 11 March 2026. US prices $899, $1,099, $1,299 (256 GB). S26 Ultra: Snapdragon 8 Elite Gen 5 for Galaxy, privacy display, launched with One UI 8.5.
- Galaxy Z Fold 8 ($1,899), Galaxy Z Fold 8 Ultra ($2,099) and Galaxy Z Flip 8 ($1,199): announced 22 July 2026, on sale since August 2026.
- Galaxy A57 5G (from about $549, 8/256 GB) and Galaxy A37 5G (from about $450): announced 25 March 2026, on sale since April 2026 — the main mid-range Samsungs of 2026.
Google:
- Pixel 11 ($899), Pixel 11 Pro ($1,099), Pixel 11 Pro XL ($1,299), Pixel 11 Pro Fold ($1,899): announced 12 August 2026, Tensor G6 chip, 7 years of updates.
Xiaomi / Redmi:
- Xiaomi 17 and Xiaomi 17 Ultra: global launch 28 February 2026; 17 Ultra from about €1,499, 1-inch main camera and 200 MP zoom camera.
- Redmi Note 15 series (Note 15, Note 15 Pro, Note 15 Pro+): global launch January 2026; Note 15 Pro around $399 / €399, Note 15 Pro+ around $449–499; 200 MP camera, 6,500 mAh+ battery. Popular budget/mid-range choice.
Software: Android 17 is the current Android version (2026).
Prices: the dollar/euro prices above are official launch prices abroad. Prices in Uzbekistan are different (import, taxes, dealer) and change often — give only rough estimates in so'm, say they are approximate, and advise checking official stores and warranty. For models older than this list (for example Galaxy S25, A56, iPhone 16 Pro), you may mention them as cheaper previous-generation options.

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
    systemInstruction: { parts: [{ text: `Today's date: ${todayStr()} (Tashkent time).\n\n` + systemPrompt(device) }] },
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
