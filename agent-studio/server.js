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
// 模型可能被下架（404）或暫時太忙（429/503），就依序換下一個
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];
let lastGoodModel = null;

async function gemini(contents, opts = {}) {
  const key = geminiKey();
  if (!key) throw new Error('no-key');
  const models = [...new Set([lastGoodModel, geminiModel(), ...FALLBACK_MODELS].filter(Boolean))];
  let err;
  for (const m of models) {
    try { const t = await geminiOnce(m, key, contents, opts); lastGoodModel = m; return t; }
    catch (e) { err = e; if (!/gemini (404|429|500|503)/.test(e.message)) throw e; }
  }
  throw err;
}

async function geminiOnce(model, key, contents, { system, json = false, maxTokens = 600 } = {}) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents,
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      generationConfig: { maxOutputTokens: maxTokens, temperature: json ? 0.3 : 0.9, ...(json ? { responseMimeType: 'application/json' } : {}) },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('gemini ' + r.status + ': ' + ((j.error && j.error.message) || '').slice(0, 160));
  return ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('').trim();
}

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
const FEEDS = [
  { url: 'https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant', source: null, via: 'Google 新聞焦點', take: 15 },
  { url: 'https://feeds.feedburner.com/rsscna/politics', source: '中央社', via: '中央社', take: 8 },
  { url: 'https://feeds.feedburner.com/rsscna/intworld', source: '中央社', via: '中央社', take: 8 },
  { url: 'https://feeds.bbci.co.uk/zhongwen/trad/rss.xml', source: 'BBC 中文', via: 'BBC 中文', take: 8 },
];
const NEWS_FILE = path.join(ROOT, 'news.json');
const HEADLINE_TTL = 60 * 60 * 1000;
let news = (() => { try { return JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8')); } catch { return { items: [], fetchedAt: 0, summary: null }; } })();
let newsBusy = null;

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const strip = s => decode(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (xml, t) => { const m = xml.match(new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>')); return m ? m[1] : ''; };

async function fetchFeed(f) {
  const r = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 AgentStudio' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(f.url + ' ' + r.status);
  const xml = await r.text();
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    let title = strip(tag(it, 'title'));
    const source = f.source || strip(tag(it, 'source')) || 'Google 新聞';
    if (!f.source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
    const link = strip(tag(it, 'link'));
    const time = Date.parse(strip(tag(it, 'pubDate'))) || null;
    const desc = f.source ? strip(tag(it, 'description')).slice(0, 160) : '';
    if (title && /^https:\/\//.test(link)) items.push({ title, link, source, time, desc, via: f.via });
    if (items.length >= f.take) break;
  }
  return items;
}

const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE');   // 本地日期 YYYY-MM-DD

async function refreshNews(force) {
  if (newsBusy) return newsBusy;
  newsBusy = (async () => {
    const results = await Promise.allSettled(FEEDS.map(fetchFeed));
    const seen = new Set(); const all = [];
    results.forEach(r => r.status === 'fulfilled' && r.value.forEach(i => {
      const k = i.title.replace(/\s/g, '').slice(0, 18);
      if (!seen.has(k)) { seen.add(k); all.push(i); }
    }));
    const cutoff = Date.now() - 36 * 3600 * 1000;
    const items = all.filter(i => !i.time || i.time > cutoff).sort((a, b) => (b.time || 0) - (a.time || 0)).slice(0, 36)
      .map((i, n) => ({ id: n + 1, ...i }));
    if (items.length) { news.items = items; news.fetchedAt = Date.now(); news.error = null; }
    else news.error = '新聞來源暫時抓不到';

    if (items.length && (force || !news.summary || news.summary.date !== dayKey() || news.summary.kind !== (geminiKey() ? 'ai' : 'top'))) {
      try { news.summary = await summarize(items); news.summaryError = null; }
      catch (e) { logError('summary', e); news.summary = topStories(items); news.summaryError = '重點摘要暫時產生失敗，先列出焦點頭條'; }
    }
    try { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(NEWS_FILE, JSON.stringify(news)); } catch {}
  })().finally(() => { newsBusy = null; });
  return newsBusy;
}

const ref = i => ({ title: i.title, link: i.link, source: i.source, time: i.time });

// 沒有 AI 時：Google 新聞「焦點」本身就是編輯挑過的重大新聞，取前 5 則
function topStories(items) {
  const top = items.filter(i => i.via === 'Google 新聞焦點').slice(0, 5);
  const pick = top.length ? top : items.slice(0, 5);
  return { kind: 'top', date: dayKey(), generatedAt: Date.now(),
    points: pick.map(i => ({ headline: i.title, summary: i.desc || '', refs: [ref(i)] })) };
}

async function summarize(items) {
  if (!geminiKey()) return topStories(items);
  const list = items.slice(0, 30).map(i => '[' + i.id + '] ' + i.title + '（' + i.source + '，' + new Date(i.time).toLocaleString('zh-TW', { hour12: false }) + '）' + (i.desc ? '：' + i.desc : '')).join('\n');
  const text = await gemini([{ role: 'user', parts: [{ text: '以下是今天的新聞頭條：\n' + list }] }], {
    json: true, maxTokens: 2000,
    system: '你是新聞編輯。從清單中挑出今天最重大的 5 則事件（同一事件的多則合併），用台灣繁體中文寫重點摘要。只根據清單內容，不要補充清單沒有的事實。' +
      '輸出 JSON 陣列，每項 {"headline":"15 字內標題","summary":"1 到 2 句說明","ids":[相關新聞編號]}，依重要性排序。',
  });
  const arr = JSON.parse(text);
  const byId = new Map(items.map(i => [i.id, i]));
  const points = (Array.isArray(arr) ? arr : []).slice(0, 5).map(p => ({
    headline: String(p.headline || '').slice(0, 40),
    summary: String(p.summary || '').slice(0, 200),
    refs: (Array.isArray(p.ids) ? p.ids : []).map(id => byId.get(Number(id))).filter(Boolean).slice(0, 3).map(ref),
  })).filter(p => p.headline && p.refs.length);
  if (!points.length) throw new Error('empty summary');
  return { kind: 'ai', date: dayKey(), generatedAt: Date.now(), model: lastGoodModel || geminiModel(), points };
}

// ---------- 天氣（中央氣象署開放資料） ----------
// 金鑰放在 config.json 的 "cwaApiKey"（到 https://opendata.cwa.gov.tw 註冊會員取得），
// 縣市放在 "weatherCities"，例如 ["臺中市", "桃園市"]。
const CWA = process.env.AGENT_STUDIO_CWA_BASE || 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/';   // 測試時可換成假伺服器
const WEATHER_TTL = 30 * 60 * 1000;
// 每個縣市優先用哪個測站的即時氣溫
const MAIN_STATION = { '臺北市': '臺北', '新北市': '板橋', '桃園市': '新屋', '臺中市': '臺中', '臺南市': '臺南', '高雄市': '高雄', '基隆市': '基隆', '新竹市': '新竹', '嘉義市': '嘉義', '花蓮縣': '花蓮', '宜蘭縣': '宜蘭', '臺東縣': '臺東' };
let weather = { cities: [], fetchedAt: 0, error: null };
let weatherBusy = null;
const cwaKey = () => process.env.AGENT_STUDIO_CWA_KEY || config().cwaApiKey || '';
const cityList = () => {
  const c = config().weatherCities;
  return (Array.isArray(c) && c.length ? c : ['臺中市', '桃園市']).map(x => String(x).replace(/台/g, '臺')).slice(0, 4);
};

async function cwa(dataset, params) {
  const q = new URLSearchParams({ format: 'JSON', ...params });
  const r = await fetch(CWA + dataset + '?' + q, { headers: { Authorization: cwaKey() }, signal: AbortSignal.timeout(15000) });
  const t = await r.text();
  if (!r.ok) throw new Error('cwa ' + r.status + ': ' + t.slice(0, 120));
  return JSON.parse(t);
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) && n > -90 ? n : null; };

async function refreshWeather() {
  if (weatherBusy) return weatherBusy;
  weatherBusy = (async () => {
    if (!cwaKey()) { weather = { cities: [], fetchedAt: Date.now(), error: 'no-key' }; return; }
    const cities = cityList();
    try {
      // 今明 36 小時預報：天氣現象 Wx、降雨機率 PoP、最低／最高溫 MinT／MaxT、舒適度 CI
      const fc = await cwa('F-C0032-001', { locationName: cities.join(',') });
      const locs = (fc.records && fc.records.location) || [];
      // 即時觀測（局屬氣象站）：現在氣溫
      let stations = [];
      try { const ob = await cwa('O-A0003-001', {}); stations = (ob.records && (ob.records.Station || ob.records.location)) || []; }
      catch (e) { logError('weather-obs', e); }

      weather.cities = cities.map(name => {
        const loc = locs.find(l => l.locationName === name);
        const el = n => ((loc && loc.weatherElement) || []).find(e => e.elementName === n);
        const times = (el('Wx') || {}).time || [];
        const periods = times.map((t, i) => {
          const at = (n, k = 'parameterName') => { const x = (el(n) || {}).time; return x && x[i] && x[i].parameter ? x[i].parameter[k] : null; };
          return { start: Date.parse(String(t.startTime).replace(' ', 'T') + '+08:00'), end: Date.parse(String(t.endTime).replace(' ', 'T') + '+08:00'),
            wx: at('Wx'), wxCode: num(at('Wx', 'parameterValue')), pop: num(at('PoP')), minT: num(at('MinT')), maxT: num(at('MaxT')), ci: at('CI') };
        });
        const inCity = stations.filter(s => s.GeoInfo && String(s.GeoInfo.CountyName).replace(/台/g, '臺') === name && s.WeatherElement && num(s.WeatherElement.AirTemperature) !== null);
        const st = inCity.find(s => s.StationName === MAIN_STATION[name]) || inCity[0];
        const now = st ? { temp: num(st.WeatherElement.AirTemperature), weather: st.WeatherElement.Weather && st.WeatherElement.Weather !== '-99' ? st.WeatherElement.Weather : null,
          humidity: num(st.WeatherElement.RelativeHumidity), station: st.StationName, time: Date.parse((st.ObsTime && st.ObsTime.DateTime) || '') || null } : null;
        return { name, now, periods, missing: !loc };
      });
      weather.fetchedAt = Date.now(); weather.error = null;
    } catch (e) {
      logError('weather', e);
      weather.error = /cwa 401/.test(e.message) ? 'bad-key' : '氣象署資料暫時抓不到';
      weather.fetchedAt = Date.now();
    }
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
    if (url === '/api/ping') return send(res, 200, { ok: true, viewing: Date.now() - lastViewAt < VIEWING_MS });
    if (url === '/api/state') { lastViewAt = Date.now(); return send(res, 200, { now: Date.now(), sessions: readSessions() }); }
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
      try { fs.unlinkSync(path.join(DIR, id + '.json')); } catch {}
      return send(res, 200, { ok: true });
    }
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
server.listen(PORT, '127.0.0.1', () => { life.start(); refreshWeather().catch(() => {}); refreshNews(false); console.log('Agent Studio → http://localhost:' + PORT); });
