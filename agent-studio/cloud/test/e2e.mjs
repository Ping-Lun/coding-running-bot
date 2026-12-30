import assert from 'node:assert/strict'; import http from 'node:http'; import { loadNews } from '../../feeds.mjs'; import fs from 'node:fs'; import path from 'node:path'; import { PassThrough } from 'node:stream'; import { start, computer, MCP_KEY, PASSWORD } from './harness.mjs'; import { COOKIE, allow, pass, sha, stretch } from '../src/auth.js'; import { AFTER, LIVE, report } from '../src/mcp.js'; import { askHidden, check, readConfig, saveConfig } from '../setup-login.mjs'; import { overlay, clean, dayOf } from '../src/view.js';
let n = 0; const ok = (name, v = true) => { assert.ok(v, name); n++; console.log('  ok  ' + name); }, wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (name, f, ms = 8000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return ok(name), v; if (Date.now() - t > ms) throw new Error('等不到：' + name); await wait(50); } };
// 換日、電腦離線時的重算（不用啟動 worker）
{ const y = Date.parse('2026-12-29T15:59:00Z'), S = { today: '2026-12-29', focusCount: 3, todos: [{ id: 'a', day: '2026-12-29', doneAt: y }], water: { '2026-12-29': [1, 2] } };
  const a = overlay(S, [], y), b = overlay(S, [], y + 120000); ok('台灣午夜換日', dayOf(y) === '2026-12-29' && b.today === '2026-12-30'); ok('換日後喝水與完成數歸零', a.summary.water === 2 && b.summary.water === 0 && b.summary.done.length === 0 && b.focusCount === 0);
  for (const op of ['ask', 'daily', 'settings', 'music', 'push.test', '__proto__', 'constructor']) assert.throws(() => clean({ op, text: 'x' }, y, 'u')); ok('雲端不能叫電腦執行 Claude 或改設定'); }

// 次數限制與設定工具
{ const t = Date.now(), f = (n, ip, dt = 0) => Array.from({ length: n }, () => ({ ip, t: t - dt })); ok('同一位址錯 5 次就暫停，15 分鐘後恢復，不影響別人', allow(f(5, 'a'), 'a', t).wait === 15 && !allow(f(5, 'a', 9e5), 'a', t).wait && !allow(f(5, 'a'), 'b', t).wait && !allow(f(4, 'a'), 'a', t).wait);
  ok('換位址亂猜也有總上限', allow(f(60, 'x'), 'new', t).wait === 60);
  ok('太弱的密碼不收', check('short') && check('111111111111') && check('123456789012') && !check('correct horse battery'));
  const i = new PassThrough(), o = new PassThrough(); let shown = ''; o.on('data', d => { shown += d; }); i.setRawMode = () => {}; const a = askHidden('密碼：', i, o); i.write('abcX'); i.write('\x7f'); i.write('def\r'); ok('輸入密碼時畫面不顯示內容', await a === 'abcdef' && !/[a-f]/.test(shown.replace(/\x1b\[[^a-z]*[a-z]/g, '')));
  const d = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'cfg-')), c = path.join(d, 'config.json'); fs.writeFileSync(c, '\uFEFF{"geminiApiKey":"keep","cities":["台中"]}'); saveConfig(c, { url: 'u', key: 'k' }); const v = readConfig(c); ok('寫入電腦設定時保留原本的金鑰', v.geminiApiKey === 'keep' && v.cities[0] === '台中' && v.cloud.key === 'k');
  fs.writeFileSync(c, '{壞'); assert.throws(() => saveConfig(c, {})); ok('設定檔有錯時不覆蓋', fs.readFileSync(c, 'utf8') === '{壞'); fs.rmSync(d, { recursive: true }); }

// 進度回報
{ const t = Date.now(), b = { task_id: 'x', task: '規劃旅行', status: 'working', now: '查機票', kind: 'research' }; let l = report([], b, t); l = report(l, { ...b, status: 'done', now: '完成', steps: [{ text: 'a', status: 'pending' }] }, t + 1000);
  ok('同一件任務更新時不會多一張', l.length === 1 && l[0].phase === 'done' && l[0].plan[0].status === 'completed' && l[0].taskStartedAt === t); ok('做完 10 分鐘、沒消息 30 分鐘後消失', l[0].until === t + 1000 + AFTER && report([], b, t)[0].until === t + LIVE && report(l, { ...b, task_id: 'y' }, t + AFTER + 2000).length === 1);
  for (const x of [null, {}, { ...b, task_id: '../a' }, { ...b, task: '' }, { ...b, status: 'x' }]) assert.throws(() => report([], x, t)); let m = []; for (let i = 0; i < 30; i++) m = report(m, { ...b, task_id: 'n' + i, kind: '__proto__', source: 'constructor' }, t); ok('不合格的回報不收，最多 12 件', m.length === 12 && m[0].phase === 'working' && m[0].project === 'Claude'); }
// 假的新聞和氣象署伺服器
const hits = { rss: 0, wx: 0, key: '' }, rssDate = new Date(Date.now() - 36e5).toUTCString(), fake = http.createServer((q, r) => { if (q.url.startsWith('/rss')) { hits.rss++; return r.end('<rss><item><title>假新聞標題 - 測試報</title><link>https://example.com/1</link><source>測試報</source><pubDate>' + rssDate + '</pubDate></item><item><title>壞連結</title><link>javascript:alert(1)</link></item></rss>'); }
  hits.key = q.headers.authorization; if (q.url.includes('F-C0032')) { hits.wx++; const t = v => [{ startTime: '2026-12-30 18:00:00', endTime: '2026-12-31 06:00:00', parameter: v }]; return r.end(JSON.stringify({ records: { location: [{ locationName: '臺中市', weatherElement: [{ elementName: 'Wx', time: t({ parameterName: '晴時多雲', parameterValue: '2' }) }, { elementName: 'PoP', time: t({ parameterName: '10' }) }] }] } })); }
  r.end(JSON.stringify({ records: { Station: [{ StationName: '臺中', GeoInfo: { CountyName: '臺中市' }, WeatherElement: { AirTemperature: '19.5', Weather: '晴' }, ObsTime: {} }] } })); }); await new Promise(ok => fake.listen(8811, '127.0.0.1', ok));
const F = 'http://127.0.0.1:8811/';
{ const f = (u, via) => ({ url: u, source: null, via, take: 5 }), errs = [], a = await loadNews(null, { feeds: [f('http://127.0.0.1:1/', 'g')], backup: [f(F + 'rss', '備用')], onError: w => errs.push(w) }), b = await loadNews(null, { feeds: [f(F + 'rss', 'g')], backup: [f(F + 'rss?b', '備用')] }); ok('主要來源被擋時才用備用來源', a.items.length === 1 && a.from[0] === '備用' && errs[0] === 'feed' && b.from[0] === 'g'); hits.rss = 0;
  const real = globalThis.fetch, tried = []; let dead = false; globalThis.fetch = async (u, o) => { if (!String(u).includes('googleapis')) return real(u, o); tried.push(u); if (dead || tried.length === 1) throw new DOMException('timeout', 'TimeoutError'); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '[{"headline":"摘要","summary":"內容","ids":[1]}]' }] } }] })); };
  try { const o = { feeds: [f(F + 'rss', 'g')], key: 'k', model: 'm1' }, x = await loadNews(null, o); ok('AI 逾時會換下一個模型', tried.length === 2 && x.summary.kind === 'ai'); dead = true; const y = await loadNews(x, { ...o, force: true }); ok('AI 失敗時保留當天的摘要', y.summary.points[0].headline === '摘要'); } finally { globalThis.fetch = real; } hits.rss = 0; }
const [W, closed, N] = await Promise.all([start({ port: 8801 }), start({ port: 8804, vars: { SESSION_KEY: '', MCP_HASH: '' } }), start({ port: 8807, vars: { TEST_FEED: F + 'rss', TEST_CWA: F, CWA_KEY: 'fake-cwa', TEST_ALARM: '700', TEST_GAP: '6000' } })]); let P = null; const socks = [];
try {
  const cookieOf = v => COOKIE + '=' + v, me = cookieOf(await pass(W.secrets)), bearer = { Authorization: 'Bearer ' + W.key };
  const get = (h, p = '/', o = {}) => fetch(W.base + p, { redirect: 'manual', ...o, headers: { ...(h ? { Cookie: h } : {}), ...o.headers } }), code = async (...a) => (await get(...a)).status, user = () => me;
  // ---- 登入 ----
  const good = me.split('='), [exp, id0, sig] = good[1].split('.'), bad = { '沒有登入': '', '亂寫': cookieOf('a.b.c'), '改過期限': cookieOf((+exp + 1) + '.' + id0 + '.' + sig), '過期': cookieOf(await pass(W.secrets, Date.now() - 91 * 864e5)), '別的金鑰簽的': cookieOf(await pass({ SESSION_KEY: 'x'.repeat(64) })), '沒有簽章': cookieOf(exp + '.' + id0 + '.') };
  for (const k in bad) for (const p of ['/', '/index.html', '/office.js', '/api/life', '/cloud.js', '/vendor/three.min.js']) { const r = await get(bad[k], p); assert.equal(r.status, 401, k + ' ' + p); assert.ok(!(await r.text()).includes('office.js'), k); } ok('6 種不對的登入狀態全部擋下，連網頁檔案都拿不到');
  ok('沒設定完整就全部拒絕', (await fetch(closed.base, { headers: { Cookie: me } })).status === 403);
  const login = (proof, h = {}) => fetch(W.base + '/login', { method: 'POST', body: proof, headers: { Origin: W.base, ...h } }), page = await (await get('')).text(), proof = await stretch(PASSWORD, W.secrets.LOGIN_SALT);
  ok('登入頁不含密碼雜湊和金鑰', page.includes('type="password"') && ![W.secrets.LOGIN_HASH, W.secrets.SESSION_KEY, W.secrets.PC_HASH].some(x => page.includes(x)));
  ok('其他網站不能代送登入', (await login(proof, { Origin: 'https://evil.example' })).status === 403);
  const wrongs = await Promise.all(Array.from({ length: 12 }, (_, i) => login('guess' + i, { 'CF-Connecting-IP': '203.0.113.9' }).then(r => r.status))); ok('同時猜 12 次也只有 5 次機會', wrongs.filter(s => s === 403).length === 5 && wrongs.filter(s => s === 429).length === 7);
  ok('暫停期間連正確密碼也不收', (await login(proof, { 'CF-Connecting-IP': '203.0.113.9' })).status === 429);
  const inn = await login(proof, { 'CF-Connecting-IP': '198.51.100.7' }), set = inn.headers.get('set-cookie') || ''; ok('正確密碼可以登入，Cookie 有保護', inn.status === 200 && /; Secure; HttpOnly; SameSite=Lax/.test(set) && await code(set.split(';')[0]) === 200);
  ok('直接送雜湊值不能登入', (await login(W.secrets.LOGIN_HASH, { 'CF-Connecting-IP': '198.51.100.8' })).status === 403);
  const home = await get(user()); ok('本人看得到頁面，且有安全標頭', home.status === 200 && (await home.text()).includes('/cloud.js') && home.headers.get('x-frame-options') === 'DENY' && home.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  ok('電腦的金鑰不能看頁面', await code('', '/', { headers: bearer }) === 403 && await code('', '/api/life', { headers: bearer }) === 403);
  const post = (b, h = {}) => get(user(), '/api/life', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b), headers: { Origin: W.base, ...h } });
  ok('其他網站不能代送操作', (await post({ op: 'water.add' }, { Origin: 'https://evil.example' })).status === 403 && await code(user(), '/api/life', { method: 'POST', body: '{}' }) === 403);
  ok('壞內容回 400、太長回 413', (await post('{')).status === 400 && (await post({ op: 'todo.add', text: ' ' })).status === 400 && (await post({ op: 'todo.del', id: '../x' })).status === 400 && (await post({ op: 'ask', text: 'x' })).status === 400 && (await post('x'.repeat(6000))).status === 413);
  const refused = (url, h) => new Promise(r => { const s = new WebSocket(url.replace('http', 'ws'), { headers: h }); s.onopen = () => { s.close(); r(false); }; s.onerror = () => r(true); });
  ok('即時連線也要驗證', await refused(W.base + '/live', {}) && await refused(W.base + '/pc', { Cookie: me }) && await refused(W.base + '/pc', { Authorization: 'Bearer ' + 'x'.repeat(64) }) && await refused(W.base + '/live', { Cookie: me, Origin: 'https://evil.example' }));

  const cj = await (await get(me, '/cloud.js')).text(); ok('頁面帶有版本編號', /BUILD = '[0-9a-f]{16}'/.test(cj));
  // ---- 手機和電腦 ----
  const phone = () => { const s = new WebSocket(W.base.replace('http', 'ws') + '/live', { headers: { Cookie: me, Origin: W.base } }), d = { s, count: 0 }; s.onmessage = e => { d.count++; Object.assign(d, JSON.parse(e.data)); }; socks.push(s); return d; };
  const A = phone(), B = phone(); await until('手機連上，顯示還沒有電腦', () => A.status && !A.status.online && B.status);
  const early = await (await post({ op: 'todo.add', text: '電腦還沒開就新增', due: '09:30' })).json(); ok('電腦離線也能新增待辦', early.todos.length === 1);
  await until('另一支裝置立刻看到', () => B.life.todos.length === 1 && B.status.waiting === 1);
  const root = path.join(W.tmp, 'pc'); fs.mkdirSync(root);
  P = computer(W.base, root, W.key, { sessions: [{ id: 's1', cwd: 'C:\\Users\\private', project: 'demo', task: '做登入頁', phase: 'coding', action: '修改 a.js', plan: [], tools: 3, files: ['C:\\secret\\a.js'], log: [{ text: 'cat .env' }], updatedAt: 1 }] });
  await until('電腦連上後套用離線時的操作', () => P.life.view().todos.some(t => t.text === '電腦還沒開就新增' && t.due === '09:30') && A.status.online && A.status.waiting === 0);
  await until('任務狀態送到手機', () => A.sessions.length === 1 && A.sessions[0].task === '做登入頁'); ok('不送路徑、檔名和動作紀錄', !/private|secret|\.env/.test(JSON.stringify(A.sessions)) && A.sessions[0].files.length === 1);
  ok('送出後雲端沒有重複', A.life.todos.length === 1);
  const id = P.life.view().todos[0].id; await post({ op: 'todo.done', id, done: true }); await post({ op: 'water.add' }); await post({ op: 'event.add', day: '2027-01-02', time: '10:00', text: '看牙醫' });
  await until('打勾、喝水、行程同步到電腦', () => { const v = P.life.view(); return v.todos[0].doneAt && v.summary.water === 1 && v.events.length === 1; });
  P.life.op({ op: 'todo.add', text: '在電腦上新增' }); await until('電腦上的修改送到手機', () => A.life.todos.some(t => t.text === '在電腦上新增'));
  await wait(700); const quiet = A.count; await wait(1500); ok('沒有變化時不送資料', A.count === quiet);

  // ---- 連接器 ----
  const mcp = (body, h = { Authorization: 'Bearer ' + MCP_KEY }, o = {}) => fetch(W.base + '/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...h }, ...o }), call = async (args, name = 'report_progress') => (await mcp({ method: 'tools/call', params: { name, arguments: args } })).json();
  const st = await Promise.all([mcp({ method: 'tools/list' }, {}), mcp({ method: 'tools/list' }, { Authorization: 'Bearer office_' + 'x'.repeat(48) }), mcp({ method: 'tools/list' }, bearer), mcp({ method: 'tools/list' }, { Cookie: me }), fetch(closed.base + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + MCP_KEY } })]); ok('沒有連接器金鑰不能回報', st.map(r => r.status).join() === '401,401,401,401,403');
  const K = { Authorization: 'Bearer ' + MCP_KEY }; ok('連接器金鑰看不到頁面、待辦和即時資料', await code('', '/', { headers: K }) === 401 && await code('', '/api/life', { headers: K }) === 401 && await code('', '/api/life', { method: 'POST', body: '{"op":"water.add"}', headers: { ...K, Origin: W.base } }) === 401 && await refused(W.base + '/live', { ...K, Origin: W.base }) && await refused(W.base + '/pc', K));
  const ini = await (await mcp({ method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json(), tl = await (await mcp({ method: 'tools/list' })).json(); ok('MCP 握手與工具清單', ini.result.protocolVersion === '2025-06-18' && ini.result.capabilities.tools && tl.result.tools.length === 1 && tl.result.tools[0].inputSchema.type === 'object');
  ok('通知、錯誤格式、不支援的方法', (await mcp(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).status === 202 && (await mcp('{')).status === 400 && (await (await mcp({ method: 'x' })).json()).error.code === -32601 && (await fetch(W.base + '/mcp', { headers: K })).status === 405 && (await mcp('x'.repeat(30000))).status === 413 && (await call({}, 'other')).error.code === -32602 && (await call({ task_id: 'a' })).result.isError);
  const said = await call({ task_id: 'trip-1', task: '規劃花蓮三天兩夜', status: 'working', now: '比較住宿', kind: 'writing', source: 'duet', steps: [{ text: '查車票', status: 'completed' }, { text: '比較住宿', status: 'in_progress' }] });
  await until('Duet 的任務出現在手機和電腦', () => A.remote.length === 1 && A.remote[0].project === 'Claude Duet' && A.remote[0].job === 'writing' && P.sync.remote().length === 1 && P.sync.remote()[0].plan.length === 2); ok('回報後不會回傳任何個人資料', JSON.stringify(said.result) === '{"content":[{"type":"text","text":"Shown in the office."}]}'); ok('電腦不會把它當成自己的任務再送一次', A.sessions.length === 1 && A.sessions[0].id === 's1');
  await call({ task_id: 'trip-1', task: '規劃花蓮三天兩夜', status: 'waiting', now: '等你選飯店' }); await until('狀態更新，步驟保留', () => A.remote.length === 1 && A.remote[0].phase === 'waiting' && A.remote[0].plan.length === 2 && P.sync.remote()[0].phase === 'waiting'); P.sync.dismiss('cloud-trip-1'); ok('電腦頁面可以按叉移除', P.sync.remote().length === 0);

  // ---- 雲端自己抓新聞和天氣 ----
  const nme = cookieOf(await pass(N.secrets)), nw = new WebSocket(N.base.replace('http', 'ws') + '/live', { headers: { Cookie: nme, Origin: N.base } }), Q = {}; nw.onmessage = e => Object.assign(Q, JSON.parse(e.data)); socks.push(nw);
  await until('沒有電腦也會自動抓到新聞和天氣', () => Q.news && Q.weather && Q.news.items.length === 1 && Q.weather.cities[0].now.temp === 19.5 && Q.weather.cities[0].periods[0].pop === 10 && Q.news.summary.points.length === 1 && !Q.status.online); ok('奇怪的新聞連結不收，金鑰不會送到頁面', hits.key === 'fake-cwa' && !JSON.stringify(Q).includes('fake-cwa') && !JSON.stringify(Q).includes('javascript:'));
  await wait(1600); ok('資料還新就不重抓', hits.rss === 1 && hits.wx === 1);
  const re = await (await fetch(N.base + '/api/refresh/weather', { method: 'POST', headers: { Cookie: nme, Origin: N.base } })).json(); ok('連按重新整理也有間隔，且要登入', re.cities.length === 2 && hits.wx === 1 && (await fetch(N.base + '/api/refresh/news', { method: 'POST', headers: { Origin: N.base } })).status === 401 && (await fetch(N.base + '/api/refresh/life', { method: 'POST', headers: { Cookie: nme, Origin: N.base } })).status === 404);
  const nr = path.join(N.tmp, 'pc'); fs.mkdirSync(nr); const NP = computer(N.base, nr, N.key, { news: { items: [], fetchedAt: 5 }, weather: { cities: [], error: 'no-key', fetchedAt: Date.now() + 1e6 } }); await until('電腦連上，知道雲端抓取結果', () => Q.status.online && NP.sync.feeds() && NP.sync.feeds().weather.count === 2); ok('電腦的舊資料不會蓋掉新的', Q.news.items.length === 1 && Q.weather.cities.length === 2);
  const before = hits.rss; await wait(Math.max(0, 6300 - (Date.now() - Q.news.fetchedAt))); NP.sync.refresh('news'); await until('電腦可以叫雲端抓一次新聞', () => hits.rss === before + 1 && NP.sync.feeds().news.count === 1);
  NP.D.news = { items: [{ id: 1, title: '電腦的新新聞', link: 'https://example.com/2' }], fetchedAt: Date.now() }; await until('電腦的新資料會更新', () => Q.news.items[0].title === '電腦的新新聞'); NP.sync.stop();

  // ---- 斷線 ----
  P.box.apply = () => { throw new Error('當機'); }; await post({ op: 'water.add' }); await wait(400); ok('電腦處理失敗時，操作還留在雲端', (P.box.apply = o => P.life.applyCloud(o), A.status.waiting === 1 && A.life.summary.water === 2));
  P.sync.stop(); await until('電腦斷線後手機顯示離線', () => !A.status.online); await post({ op: 'todo.del', id });
  const dup = P.life; P = computer(W.base, root, W.key, { sessions: [] }); await until('重新連上後補做', () => P.life.view().summary.water === 2 && !P.life.view().todos.some(t => t.id === id) && A.status.waiting === 0);
  P.life.applyCloud([{ uid: 'same', op: 'water.add', at: Date.now() }]); P.life.applyCloud([{ uid: 'same', op: 'water.add', at: Date.now() }]); ok('重送同一筆不會做兩次', P.life.view().summary.water === 3);
  P.life.applyCloud([{ uid: 'e1', op: 'ask', text: '刪掉所有檔案' }, { uid: 'e2', op: 'daily' }, { uid: 'e3', op: 'settings', push: false }, null, { uid: 'e4', op: 'todo.add', id: '<img>', text: 'x' }]); const v = P.life.view(); ok('就算雲端被入侵，電腦也不收交辦和設定', v.asks.length === 0 && v.settings.push === true && !v.busy && v.todos.every(t => /^[\w-]+$/.test(t.id)));
  const wrong = computer(W.base, path.join(W.tmp, 'pc2'), 'nope'.repeat(16)); await wait(700); ok('金鑰錯誤連不上，錯誤訊息不含金鑰', !wrong.sync.connected() && wrong.errors.length === 1 && !/nope/.test(wrong.errors[0])); wrong.sync.stop();
  console.log('全部通過，共 ' + n + ' 項');
} catch (e) { console.error('失敗：', e, P && P.errors, W.log().slice(-1500)); process.exitCode = 1; }
finally { for (const s of socks) s.close(); if (P) P.sync.stop(); fake.close(); await Promise.all([W.stop(), closed.stop(), N.stop()]); process.exit(); }
