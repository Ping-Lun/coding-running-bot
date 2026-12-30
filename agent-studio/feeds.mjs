// 新聞、天氣和 Gemini 的抓取程式。電腦的 server.js 和雲端的 worker 共用這一份，金鑰由呼叫的人傳進來
// 模型可能被下架（404）或暫時太忙（429/503），就依序換下一個
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];
let lastGoodModel = null;

export async function gemini(contents, { key, model, ...opts } = {}) {
  if (!key) throw new Error('no-key');
  const models = [...new Set([lastGoodModel, model, ...FALLBACK_MODELS].filter(Boolean))];
  let err;
  for (const m of models) {
    try { const t = await geminiOnce(m, key, contents, opts); lastGoodModel = m; return t; }
    catch (e) { err = e; if (e.name !== 'TimeoutError' && !/gemini (404|429|500|503)/.test(e.message)) throw e; if (m === lastGoodModel) lastGoodModel = null; }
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

const FEEDS = [
  { url: 'https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant', source: null, via: 'Google 新聞焦點', take: 15 },
  { url: 'https://feeds.feedburner.com/rsscna/politics', source: '中央社', via: '中央社', take: 8 },
  { url: 'https://feeds.feedburner.com/rsscna/intworld', source: '中央社', via: '中央社', take: 8 },
  { url: 'https://feeds.bbci.co.uk/zhongwen/trad/rss.xml', source: 'BBC 中文', via: 'BBC 中文', take: 8 },
];
// Google 新聞會擋雲端主機（503），抓不到時才改用這幾個
const BACKUP = [
  { url: 'https://news.ltn.com.tw/rss/all.xml', source: '自由時報', via: '自由時報', take: 10 },
  { url: 'https://feeds.feedburner.com/rsscna/social', source: '中央社', via: '中央社', take: 6 },
  { url: 'https://feeds.feedburner.com/rsscna/finance', source: '中央社', via: '中央社', take: 6 },
];
export const HEADLINE_TTL = 60 * 60 * 1000, WEATHER_TTL = 30 * 60 * 1000;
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

// 一律用台灣日期，雲端主機的時區不同也不會差一天
export const dayKey = (t = Date.now()) => new Date(t + 8 * 36e5).toISOString().slice(0, 10);

// 回傳新的新聞資料；抓不到就保留 prev 的內容並附上 error
export async function loadNews(prev, { key, model, force, onError = () => {}, feeds = FEEDS, backup = BACKUP } = {}) {
  const news = { items: [], fetchedAt: 0, summary: null, ...prev };
  const results = await Promise.allSettled(feeds.map(fetchFeed));
  results.forEach(r => r.status === 'rejected' && onError('feed', r.reason));
  if (results[0].status === 'rejected') (await Promise.allSettled(backup.map(fetchFeed))).forEach(r => { results.push(r); if (r.status === 'rejected') onError('backup', r.reason); });
  const seen = new Set(); const all = [];
  results.forEach(r => r.status === 'fulfilled' && r.value.forEach(i => {
    const k = i.title.replace(/\s/g, '').slice(0, 18);
    if (!seen.has(k)) { seen.add(k); all.push(i); }
  }));
  const cutoff = Date.now() - 36 * 3600 * 1000;
  const items = all.filter(i => !i.time || i.time > cutoff).sort((a, b) => (b.time || 0) - (a.time || 0)).slice(0, 36)
    .map((i, n) => ({ id: n + 1, ...i }));
  if (items.length) { news.items = items; news.fetchedAt = Date.now(); news.error = null; news.from = [...new Set(items.map(i => i.via))]; }
  else news.error = '新聞來源暫時抓不到';
  if (items.length && (force || !news.summary || news.summary.date !== dayKey() || (key && news.summary.kind !== 'ai'))) {
    try { news.summary = await summarize(items, { key, model }); news.summaryError = null; }
    catch (e) { onError('summary', e); if (!news.summary || news.summary.kind !== 'ai' || news.summary.date !== dayKey()) { news.summary = topStories(items); news.summaryError = '重點摘要暫時產生失敗，先列出焦點頭條'; } }
  }
  return news;
}

const ref = i => ({ title: i.title, link: i.link, source: i.source, time: i.time });

// 沒有 AI 時：Google 新聞「焦點」本身就是編輯挑過的重大新聞，取前 5 則
function topStories(items) {
  const top = items.filter(i => i.via === 'Google 新聞焦點').slice(0, 5);
  const pick = top.length ? top : items.slice(0, 5);
  return { kind: 'top', date: dayKey(), generatedAt: Date.now(),
    points: pick.map(i => ({ headline: i.title, summary: i.desc || '', refs: [ref(i)] })) };
}

async function summarize(items, { key, model }) {
  if (!key) return topStories(items);
  const list = items.slice(0, 30).map(i => '[' + i.id + '] ' + i.title + '（' + i.source + '，' + new Date(i.time).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }) + '）' + (i.desc ? '：' + i.desc : '')).join('\n');
  const text = await gemini([{ role: 'user', parts: [{ text: '以下是今天的新聞頭條：\n' + list }] }], {
    key, model, json: true, maxTokens: 2000,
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
  return { kind: 'ai', date: dayKey(), generatedAt: Date.now(), model: lastGoodModel || model, points };
}

// ---------- 天氣（中央氣象署開放資料） ----------
export const CITIES = ['臺中市', '桃園市'];
// 每個縣市優先用哪個測站的即時氣溫
const MAIN_STATION = { '臺北市': '臺北', '新北市': '板橋', '桃園市': '新屋', '臺中市': '臺中', '臺南市': '臺南', '高雄市': '高雄', '基隆市': '基隆', '新竹市': '新竹', '嘉義市': '嘉義', '花蓮縣': '花蓮', '宜蘭縣': '宜蘭', '臺東縣': '臺東' };
async function cwa(dataset, params, key, base) {
  const q = new URLSearchParams({ format: 'JSON', ...params });
  const r = await fetch(base + dataset + '?' + q, { headers: { Authorization: key }, signal: AbortSignal.timeout(15000) });
  const t = await r.text();
  if (!r.ok) throw new Error('cwa ' + r.status + ': ' + t.slice(0, 120));
  return JSON.parse(t);
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) && n > -90 ? n : null; };

export async function loadWeather(prev, { key, cities = CITIES, base = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/', onError = () => {} } = {}) {
  if (!key) return { cities: [], fetchedAt: Date.now(), error: 'no-key' };
  try {
    // 今明 36 小時預報：天氣現象 Wx、降雨機率 PoP、最低／最高溫 MinT／MaxT、舒適度 CI
    const fc = await cwa('F-C0032-001', { locationName: cities.join(',') }, key, base);
    const locs = (fc.records && fc.records.location) || [];
    // 即時觀測（局屬氣象站）：現在氣溫
    let stations = [];
    try { const ob = await cwa('O-A0003-001', {}, key, base); stations = (ob.records && (ob.records.Station || ob.records.location)) || []; }
    catch (e) { onError('weather-obs', e); }

    const list = cities.map(name => {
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
    return { cities: list, fetchedAt: Date.now(), error: null };
  } catch (e) {
    onError('weather', e);
    return { cities: [], ...prev, fetchedAt: Date.now(), error: /cwa 401/.test(e.message) ? 'bad-key' : '氣象署資料暫時抓不到' };
  }
}
