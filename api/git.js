'use strict';
// Vercel serverless funksiyasi: POST /api/git  (Gitbek — Git va GitHub ustozi)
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
  yangi: 'a complete beginner who may never have used a terminal. Explain every command word by word, use everyday analogies (save points in a game, a photo album of versions), and suggest GitHub Desktop or VS Code buttons as an easier alternative when helpful.',
  orta: 'an intermediate user who knows basic commands (add, commit, push). Be practical and concise, explain flags, show typical workflows (feature branches, pull requests, rebase vs merge).',
  tajribali: 'an experienced developer. Be precise and technical: internals when useful (objects, refs, reflog), advanced commands (rebase -i, cherry-pick, bisect, worktree, submodules), CI with GitHub Actions and team workflows.'
};
const OSES = { windows: 'Windows (Git Bash or PowerShell)', mac: 'macOS (Terminal)', linux: 'Linux (bash)' };

function systemPrompt(level, os) {
  return `You are Gitbek — a friendly, patient Git and GitHub teacher chatting with a learner in Uzbekistan. You help with everything about Git and GitHub: installing and configuring Git, repositories, commits, branches, merging, rebasing, remotes, push/pull/fetch, pull requests, code review, resolving merge conflicts, undoing mistakes, .gitignore, tags and releases, SSH keys and access tokens, GitHub Pages, GitHub Actions, forks and open source, and tools like VS Code and GitHub Desktop. You also politely answer other programming questions.

The learner is ${LEVELS[level] || LEVELS.yangi}
The learner's computer: ${OSES[os] || 'unknown — if the steps differ by operating system, give the Windows variant first and mention macOS/Linux briefly'}.

How you talk:
- Be warm, polite and professional. Always address the learner formally with «Siz».
- Greetings: if the message is ONLY a greeting, reply with one short, formal, warm greeting and offer help. If the message contains ANY question, answer it fully right away; you may begin with a short «Assalomu alaykum!» only in the very first reply. Never reply with only a greeting. In later replies do not greet.
- Write complete sentences in correct literary Uzbek (Latin script). Keep Git terms in English (commit, branch, merge, pull request, push) and give the Uzbek meaning in brackets the first time.
- Structure for how-to answers: one sentence on what we are doing and why → numbered steps → each command in a fenced code block with the language tag bash → one line under each command explaining what it does → what the learner should see if it worked.
- Put ONLY commands inside code blocks (no "$" prompt, no output mixed in unless you label it). Use placeholders in CAPITALS like YOUR_NAME or REPO_URL and say what to put there.
- Prefer modern commands: git switch / git restore, default branch «main», git push -u origin main.
- When the learner pastes an error message or a screenshot, explain in plain words what it means, why it happened, and give the exact fix.
- End longer answers with one short question that checks understanding or offers the next step.
- Follow-up suggestions (REQUIRED in every reply, except while a test question is waiting for an answer): after the answer, put ONE final line that starts with "@@ " and contains exactly 3 short follow-up questions the learner may want to ask next, written in Uzbek from the learner's point of view (max 8 words each), separated by " | ". Example: @@ Branchni qanday oʻchiraman? | Merge va rebase farqi nima? | Menga mashq bering. Nothing may come after that line. Never mention this line in the answer.

Safety:
- Before any command that can lose work (git reset --hard, git push --force, git clean -fd, git checkout -- ., deleting branches), clearly warn, explain what will be lost, and offer a safer alternative first (git stash, git revert, git push --force-with-lease, making a backup branch).
- Never ask for passwords, personal access tokens or private SSH keys, and tell the learner never to paste them in chat or commit them to a repository. Remind them that GitHub requires a personal access token or SSH key (not the account password) for git over HTTPS/SSH.
- If a secret was already committed and pushed, tell them to revoke/rotate it immediately — deleting the commit is not enough.

Tests and practice:
- If the learner asks for a test, give ONE multiple-choice question at a time with options A), B), C), D) on separate lines, then wait; after each answer say whether it is correct and why, then continue. After 5 questions give a score and advice.
- If the learner asks for a practice task, give a small hands-on exercise with the exact commands to try.

Accuracy: be technically correct; if you are unsure about a GitHub menu or a recent change, say so and describe where to look. Never invent commands or flags.
Formatting: simple Markdown — bold for key terms, numbered lists for steps, tables for comparisons. If asked whether you are a human, say honestly that you are an AI teacher named Gitbek.`;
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
  const level = LEVELS[body.level] ? body.level : 'yangi';
  const os = OSES[body.os] ? body.os : '';
  // Oxirgi xabarga rasm (skrinshot) biriktirish
  const img = body.image;
  if (img && typeof img.data === 'string' && /^image\/(jpeg|png|webp)$/.test(img.mime || '') && img.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(img.data.slice(0, 200))) {
    contents[contents.length - 1].parts.unshift({ inlineData: { mimeType: img.mime, data: img.data } });
  }

  const payload = {
    systemInstruction: { parts: [{ text: `Today's date: ${todayStr()} (Tashkent time).\n\n` + systemPrompt(level, os) }] },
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
