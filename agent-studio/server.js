#!/usr/bin/env node
// Agent Studio 本機伺服器：只聽 127.0.0.1，提供動畫頁面和 /api/state。
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.AGENT_STUDIO_PORT || 7777);
const DIR = path.join(os.homedir(), '.claude', 'agent-studio', 'sessions');
const PAGE = path.join(__dirname, 'public', 'index.html');
const KEEP_MS = 24 * 3600 * 1000;

function readSessions() {
  let files = [];
  try { files = fs.readdirSync(DIR).filter(f => f.endsWith('.json')); } catch { return []; }
  const now = Date.now();
  const out = [];
  for (const f of files) {
    const p = path.join(DIR, f);
    try {
      const s = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (now - (s.updatedAt || 0) > KEEP_MS) { fs.unlinkSync(p); continue; }
      out.push(s);
    } catch {}
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// 最後一次有頁面來抓狀態的時間：hook 用它判斷畫面是不是已經開著
let lastViewAt = 0;
// 背景分頁會被瀏覽器降速（最慢約一分鐘抓一次），所以寬鬆一點
const VIEWING_MS = 90 * 1000;

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, viewing: Date.now() - lastViewAt < VIEWING_MS }));
  }
  if (url === '/api/state') {
    lastViewAt = Date.now();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ now: Date.now(), sessions: readSessions() }));
  }
  if (url === '/' || url === '/index.html') {
    fs.readFile(PAGE, (err, buf) => {
      if (err) { res.writeHead(500); return res.end('page missing'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
    return;
  }
  res.writeHead(404); res.end();
});

server.on('error', e => { if (e.code === 'EADDRINUSE') process.exit(0); throw e; });
server.listen(PORT, '127.0.0.1', () => console.log('Agent Studio → http://localhost:' + PORT));
