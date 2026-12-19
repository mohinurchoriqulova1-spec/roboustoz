'use strict';
// Kompyuterda sinash uchun: node server.js  →  http://localhost:3000
// Vercel'da bu fayl ishlatilmaydi — u yerda api/ papkasidagi funksiyalar ishlaydi.
const http = require('http');
const fs = require('fs');
const path = require('path');

try {
  for (const raw of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = raw.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m && !raw.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {}

const chat = require('./api/chat.js');
const health = require('./api/health.js');
const rus = require('./api/rus.js');
const telefon = require('./api/telefon.js');
const biologiya = require('./api/biologiya.js');
const gitbot = require('./api/git.js');
const avtobot = require('./api/avto.js');
const inglizbot = require('./api/ingliz.js');
const PORT = Number(process.env.PORT) || 3000;

http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://localhost').pathname;
  if (p === '/api/chat') return chat(req, res);
  if (p === '/api/health') return health(req, res);
  if (p === '/api/rus') return rus(req, res);
  if (p === '/api/telefon') return telefon(req, res);
  if (p === '/api/biologiya') return biologiya(req, res);
  if (p === '/api/git') return gitbot(req, res);
  if (p === '/api/avto') return avtobot(req, res);
  if (p === '/api/ingliz') return inglizbot(req, res);
  if (req.method === 'GET' && (p === '/ingliz' || p === '/ingliz/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'ingliz', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/avtogid' || p === '/avtogid/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'avtogid', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/gitbek' || p === '/gitbek/' || p === '/git' || p === '/git/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'gitbek', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/biologiya' || p === '/biologiya/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'biologiya', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/telefon' || p === '/telefon/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'telefon', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/rus' || p === '/rus/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'rus', 'index.html')));
  }
  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => {
  console.log(`RoboUstoz: http://localhost:${PORT}`);
  if (!process.env.GEMINI_API_KEY) console.warn('Diqqat: GEMINI_API_KEY topilmadi (.env fayliga yozing).');
});
