#!/usr/bin/env node
// Agent Studio 本機伺服器：只聽 127.0.0.1。
//   GET  /api/state        各工作階段的即時狀態（hook.js 寫的）
//   GET  /api/usage        Claude 用量與重置時間（statusline.js 寫的）
//   GET  /api/news         今日新聞頭條與重點（含出處、時間、連結）
//   POST /api/news/refresh 立刻重抓新聞
//   POST /api/chat         跟機器人聊天
// 聊天和 AI 重點摘要要用 Gemini：請自己在 ~/.claude/agent-studio/config.json 放 "geminiApiKey"，
// 或設環境變數 AGENT_STUDIO_GEMINI_KEY。沒有金鑰也能用：聊天改成內建回覆，新聞顯示頭條。
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const steptime = require('./steptime');

const PORT = Number(process.env.AGENT_STUDIO_PORT || 7777);
const ROOT = path.join(os.homedir(), '.claude', 'agent-studio');
const DIR = path.join(ROOT, 'sessions');
const PUB = path.join(__dirname, 'public');
const PAGE = path.join(PUB, 'office.html');          // 3D AI 辦公室
const CLASSIC_PAGE = path.join(PUB, 'index.html');  // 舊版 2D 機器人
const SKILLS_PAGE = path.join(__dirname, 'public', 'skills-map.html');   // 指令地圖
const KEEP_MS = 24 * 3600 * 1000;

// ---------- 設定 ----------
function config() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); } catch { return {}; }
}
const geminiKey = () => process.env.AGENT_STUDIO_GEMINI_KEY || config().geminiApiKey || '';
const geminiModel = () => config().geminiModel || 'gemini-3.5-flash-lite';
const feeds = require('./feeds.mjs');   // 新聞、天氣、Gemini，和雲端版共用
const gemini = (contents, opts) => { const key = geminiKey(); if (!key) throw new Error('no-key'); return feeds.gemini(contents, { ...opts, key, model: geminiModel() }); };

// 錯誤記到 ~/.claude/agent-studio/server-errors.log（不含金鑰）
function logError(where, e) {
  try { fs.appendFileSync(path.join(ROOT, 'server-errors.log'), new Date().toISOString() + ' [' + where + '] ' + String(e && e.message || e).slice(0, 300) + '\n'); } catch {}
}

// ---------- 工作階段與用量 ----------
// 沒在動的分頁多久後自動關掉。做完（done）或待命（idle）預設 10 分鐘，
// 可在 config.json 用 "autoCloseMinutes" 改，設 0 就不自動關。等你確認（waiting）的不關。
const STUCK_MS = 2 * 3600 * 1000;   // 停在工作中卻超過 2 小時沒動靜，當成已經中斷
function keepMs(s, closeMs) {
  if (!closeMs || s.phase === 'waiting') return KEEP_MS;
  if (s.ended) return Math.min(60 * 1000, closeMs);
  return s.phase === 'done' || s.phase === 'idle' ? closeMs : Math.max(STUCK_MS, closeMs);
}

function readSessions() {
  const min = Number(config().autoCloseMinutes ?? 10);
  const closeMs = (Number.isFinite(min) && min >= 0 ? min : 10) * 60 * 1000;
  let files = [];
  try { files = fs.readdirSync(DIR).filter(f => f.endsWith('.json')); } catch { return []; }
  const now = Date.now();
  const out = [];
  for (const f of files) {
    const p = path.join(DIR, f);
    try {
      const s = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (now - (s.updatedAt || 0) > Math.min(KEEP_MS, keepMs(s, closeMs))) { fs.unlinkSync(p); continue; }
      for (const p of s.plan || []) if (p.status !== 'completed') p.est = steptime.estimate(p.content);
      out.push(s);
    } catch {}
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function readUsage() {
  try {
    const u = JSON.parse(fs.readFileSync(path.join(ROOT, 'usage.json'), 'utf8'));
    const now = Date.now();
    // 重置時間已經過了，那個區間就歸零了
    for (const k of ['fiveHour', 'sevenDay']) if (u[k] && u[k].resetsAt && u[k].resetsAt < now) u[k] = { pct: 0, resetsAt: null, reset: true };
    return u;
  } catch { return null; }
}

// ---------- 新聞 ----------
const NEWS_FILE = path.join(ROOT, 'news.json');
const { HEADLINE_TTL, WEATHER_TTL, dayKey } = feeds;
let news = (() => { try { return JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8')); } catch { return { items: [], fetchedAt: 0, summary: null }; } })();
let newsBusy = null;

async function refreshNews(force) {
  if (newsBusy) return newsBusy;
  newsBusy = (async () => {
    news = await feeds.loadNews(news, { key: geminiKey(), model: geminiModel(), force, onError: logError });
    try { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(NEWS_FILE, JSON.stringify(news)); } catch {}
  })().finally(() => { newsBusy = null; });
  return newsBusy;
}

// ---------- 天氣（中央氣象署開放資料） ----------
// 金鑰放在 config.json 的 "cwaApiKey"（到 https://opendata.cwa.gov.tw 註冊會員取得），
// 縣市放在 "weatherCities"，例如 ["臺中市", "桃園市"]。
const CWA = process.env.AGENT_STUDIO_CWA_BASE || undefined;   // 測試時可換成假伺服器
let weather = { cities: [], fetchedAt: 0, error: null };
let weatherBusy = null;
const cwaKey = () => process.env.AGENT_STUDIO_CWA_KEY || config().cwaApiKey || '';
const cityList = () => {
  const c = config().weatherCities;
  return (Array.isArray(c) && c.length ? c : feeds.CITIES).map(x => String(x).replace(/台/g, '臺')).slice(0, 4);
};

async function refreshWeather() {
  if (weatherBusy) return weatherBusy;
  weatherBusy = (async () => {
    weather = await feeds.loadWeather(weather, { key: cwaKey(), cities: cityList(), base: CWA, onError: logError });
  })().finally(() => { weatherBusy = null; });
  return weatherBusy;
}

function weatherText() {
  if (!weather.cities.length) return '';
  return weather.cities.map(c => { const p = c.periods[0] || {};
    return c.name + (c.now && c.now.temp !== null ? '現在 ' + c.now.temp + '°C，' : '') + (p.wx || '') + '，' + (p.minT ?? '?') + '–' + (p.maxT ?? '?') + '°C，降雨機率 ' + (p.pop ?? '?') + '%'; }).join('；');
}

// ---------- 聊天 ----------
const JOKES = [
  '為什麼程式設計師分不清萬聖節和聖誕節？因為 Oct 31 = Dec 25 🎃',
  '我問 Bug 為什麼一直出現，它說：「因為你一直叫我出來啊。」',
  '機器人最喜歡的音樂是什麼？重金屬 🤘',
  '世界上有 10 種人：懂二進位的，和不懂的。',
];
const workingNow = () => readSessions().filter(s => !s.ended && s.phase !== 'idle' && s.phase !== 'done');
function offlineReply(text) {
  const s = readSessions()[0], jobs = workingNow();
  const u = readUsage();
  const t = String(text);
  if (/用量|額度|limit|重置/i.test(t)) {
    if (!u || !u.fiveHour) return '我還沒拿到用量資料耶，要在終端機的 Claude Code 跑過一次才會有喔。';
    const r = u.fiveHour.resetsAt ? new Date(u.fiveHour.resetsAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    return '5 小時額度用了 ' + Math.round(u.fiveHour.pct) + '%' + (r ? '，' + r + ' 重置' : '') + '。' + (u.fiveHour.pct > 80 ? '省著點用喔！' : '還很夠，放心丟任務 💪');
  }
  if (/忙|在做|進度|狀態/.test(t) && jobs.length > 1) return '現在有 ' + jobs.length + ' 個任務：' + jobs.slice(0, 5).map(x => '「' + String(x.task || x.project).slice(0, 16) + '」' + x.action).join('；') + '。';
  if (/忙|在做|進度|狀態/.test(t)) return s ? '我正在「' + s.action + '」！' + (s.plan && s.plan.length ? '目前 ' + s.plan.filter(p => p.status === 'completed').length + '/' + s.plan.length + ' 步。' : '') : '我現在很閒，丟個任務給我吧！';
  if (/笑話|好笑|joke/i.test(t)) return JOKES[Math.floor(Math.random() * JOKES.length)];
  if (/累|煩|難過|加油|鼓勵/.test(t)) return '你已經做得很好了！休息一下喝口水，剩下的交給我';
  if (/幾點|時間/.test(t)) return '現在是 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }) + '。';
  if (/天氣|下雨|溫度|帶傘|冷|熱/.test(t)) {
    const w = weatherText();
    if (!w) return '我還沒拿到天氣資料，要先設定氣象署的金鑰喔。';
    const rainy = weather.cities.some(c => (c.periods[0] || {}).pop >= 50);
    return w + '。' + (rainy ? '記得帶傘 ☔' : '看起來不太會下雨 🌤️');
  }
  if (/新聞/.test(t)) return news.items && news.items[0] ? '最新一則：「' + news.items[0].title + '」（' + news.items[0].source + '）。右邊有完整列表喔！' : '新聞還在抓，等我一下。';
  if (/你好|嗨|hi|hello/i.test(t)) return '嗨嗨！我是黑糖，有任務就交給 Claude，我負責實況轉播 📺';
  return '我現在是離線模式，只聽得懂「用量」「在忙什麼」「笑話」「新聞」「幾點」這些。設定 Gemini 金鑰之後我就能跟你自由聊天囉！';
}

async function chat(body) {
  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-12)
    .map(m => ({ role: m.role === 'bot' ? 'model' : 'user', parts: [{ text: String(m.text || '').slice(0, 1000) }] }))
    .filter(m => m.parts[0].text);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new Error('bad request');
  const last = msgs[msgs.length - 1].parts[0].text;
  if (!geminiKey()) return { reply: offlineReply(last), mode: 'offline' };
  const jobs = workingNow();
  const u = readUsage();
  const ctx = [
    jobs.length ? '目前 Claude 有 ' + jobs.length + ' 個任務在做：' + jobs.slice(0, 5).map(x => String(x.task || x.project).slice(0, 40) + '（' + x.action + '）').join('；') + '。' : '目前 Claude 沒有在工作。',
    u && u.fiveHour ? 'Claude 5 小時用量 ' + Math.round(u.fiveHour.pct) + '%。' : '',
    '現在時間：' + new Date().toLocaleString('zh-TW', { hour12: false }) + '。',
    weatherText() ? '天氣：' + weatherText() + '。' : '',
  ].join('');
  try {
    const reply = await gemini(msgs, { maxTokens: 400,
      system: '你是「黑糖」，一隻台灣黑熊，是 Agent Studio 這間 3D AI 辦公室的主管，帶著阿虎（石虎，寫程式）、鹿鹿（梅花鹿，找資料）、鱗鱗（穿山甲，跑指令）、藍藍（台灣藍鵲，上網和發布）、雲雲（雲豹，做畫面）、青青（台北樹蛙，測試）、琵琵（黑面琵鷺，寫文件）、小鼻（白鼻心，審查）實況轉播 Claude 的工作進度，也陪使用者聊天。' +
        '個性活潑、貼心、有點調皮。一律用台灣繁體中文，回答簡短（80 字以內），可以用一個表情符號。' + ctx });
    return { reply: reply || '……我腦袋打結了，再說一次？', mode: 'ai' };
  } catch (e) {
    logError('chat', e);
    return { reply: offlineReply(last) + '（AI 暫時連不上）', mode: 'offline' };
  }
}

// ---------- 辦公室日常（待辦、提醒、交辦）----------
const life = require('./life')({ root: ROOT, config, weatherText, getNews: () => news, getSessions: readSessions, logError });

// ---------- 雲端版同步（config.json 沒有 cloud 就不會連線）----------
let cloud = null;   // 手機和 Duet 回報的任務從這裡來，只拿來顯示，不會再送回雲端
const startCloud = () => cloud = require('./cloud-sync')({ config, logError, applyOps: life.applyCloud,
  read: () => ({ sessions: readSessions(), usage: readUsage(), weather: { ...weather, ok: !weather.error }, news, life: life.view() }) });

// ---------- HTTP ----------
let lastViewAt = 0;
const VIEWING_MS = 90 * 1000;   // 背景分頁會被降速（最慢約一分鐘抓一次），所以寬鬆一點

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};
const readBody = req => new Promise((ok, bad) => {
  let b = ''; req.on('data', d => { b += d; if (b.length > 50000) { bad(new Error('too big')); req.destroy(); } });
  req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { bad(e); } });
});

const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  try {
    // 只接受本機頁面送來的 POST，避免其他網站偷打這個伺服器
    if (req.method === 'POST' && req.headers.origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(req.headers.origin)) return send(res, 403, { error: 'forbidden' });
    if (url === '/api/ping') return send(res, 200, { ok: true, viewing: Date.now() - lastViewAt < VIEWING_MS, cloud: cloud && cloud.connected(), cloudFeeds: cloud && cloud.feeds() });
    if (url === '/api/state') { lastViewAt = Date.now(); return send(res, 200, { now: Date.now(), sessions: [...(cloud ? cloud.remote() : []), ...readSessions()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) }); }
    if (url === '/api/usage') return send(res, 200, { now: Date.now(), usage: readUsage(), ai: !!geminiKey() });
    if (url === '/api/life') {
      if (req.method !== 'POST') return send(res, 200, life.view());
      const b = await readBody(req);
      try { return send(res, 200, life.op(b)); } catch (e) { return send(res, 400, { error: String(e.message).slice(0, 200) }); }
    }
    if (url === '/api/news' && req.method === 'GET') {
      const retryAi = geminiKey() && news.summary && news.summary.kind !== 'ai' && Date.now() - (news.summary.generatedAt || 0) > 15 * 60 * 1000;
      if (Date.now() - news.fetchedAt > HEADLINE_TTL || !news.summary || news.summary.date !== dayKey() || retryAi) refreshNews(retryAi);
      return send(res, 200, { ...news, loading: !!newsBusy });
    }
    if (url === '/api/weather') {
      if (Date.now() - weather.fetchedAt > WEATHER_TTL) await refreshWeather();
      return send(res, 200, { ...weather, ok: !weather.error });
    }
    if (url === '/api/session/delete' && req.method === 'POST') {
      const { id } = await readBody(req);
      // 只接受像 session id 的字串，避免刪到資料夾外的檔案
      if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) return send(res, 400, { error: 'bad id' });
      if (cloud) cloud.dismiss(id);
      try { fs.unlinkSync(path.join(DIR, id + '.json')); } catch {}
      return send(res, 200, { ok: true });
    }
    if (url === '/api/cloud/refresh' && req.method === 'POST') { const { kind } = await readBody(req); return send(res, 200, { sent: ['news', 'weather'].includes(kind) && !!cloud && cloud.refresh(kind) }); }   // 測試雲端抓不抓得到
    if (url === '/api/weather/refresh' && req.method === 'POST') { await refreshWeather(); return send(res, 200, weather); }
    if (url === '/api/news/refresh' && req.method === 'POST') { await refreshNews(true); return send(res, 200, news); }
    if (url === '/api/chat' && req.method === 'POST') return send(res, 200, await chat(await readBody(req)));
    const pages = { '/classic': CLASSIC_PAGE, '/': PAGE, '/index.html': PAGE, '/skills-map': SKILLS_PAGE, '/skills-map.html': SKILLS_PAGE };
    if (pages[url]) {
      return fs.readFile(pages[url], (err, buf) => {
        if (err) { res.writeHead(500); return res.end('page missing'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
    }
    // 只開放這幾個檔案，不做任意路徑對應
    const scripts = { '/office.js': 'office.js', '/crew.js': 'crew.js', '/life-ui.js': 'life-ui.js', '/vendor/three.min.js': 'vendor/three.min.js' };
    if (scripts[url]) {
      return fs.readFile(path.join(PUB, scripts[url]), (err, buf) => {
        if (err) { res.writeHead(500); return res.end('script missing'); }
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': url.startsWith('/vendor/') ? 'max-age=86400' : 'no-store' });
        res.end(buf);
      });
    }
    res.writeHead(404); res.end();
  } catch (e) {
    send(res, 500, { error: String(e.message || e).slice(0, 200) });
  }
});

server.on('error', e => { if (e.code === 'EADDRINUSE') process.exit(0); throw e; });
server.listen(PORT, '127.0.0.1', () => { life.start(); startCloud(); refreshWeather().catch(() => {}); refreshNews(false); console.log('Agent Studio → http://localhost:' + PORT); });
