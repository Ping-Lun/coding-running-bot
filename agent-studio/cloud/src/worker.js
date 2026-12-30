// Agent Studio 雲端版（第一階段）。每個請求（包含網頁檔案）都先驗證身分，沒設定好密碼就全部拒絕
import { DurableObject } from 'cloudflare:workers';
import { clean, overlay } from './view.js';
import { report, rpc } from './mcp.js';
import { CITIES, HEADLINE_TTL, WEATHER_TTL, loadNews, loadWeather } from '../../feeds.mjs';
import { COOKIE, DAYS, addr, allow, isConnector, loginPage, pass, ready, same, sha, whoIs } from './auth.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const HEAD = { 'Strict-Transport-Security': 'max-age=31536000', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' https://www.youtube.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
export default {
  async fetch(req, env) {
    const url = new URL(req.url), local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol === 'http:' && !local) return Response.redirect('https://' + url.host + '/', 308);
    const text = (t, status) => new Response(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (!ready(env)) return text('還沒設定密碼', 403);
    const office = () => env.OFFICE.get(env.OFFICE.idFromName('main')), ws = req.headers.get('Upgrade') === 'websocket';
    const cookie = (v, age) => COOKIE + '=' + v + '; Path=/; Max-Age=' + age + '; Secure; HttpOnly; SameSite=Lax';
    if (url.pathname === '/login' && req.method === 'POST') {
      if (req.headers.get('Origin') !== url.origin) return json({ error: 'forbidden' }, 403);
      const proof = (await req.text()).slice(0, 100), r = await office().fetch('https://do/login', { method: 'POST', body: JSON.stringify({ proof, ip: addr(req.headers.get('CF-Connecting-IP') || '') }) });
      if (!r.ok) return r; const out = json({ ok: true }); out.headers.set('Set-Cookie', cookie(await pass(env), DAYS * 86400)); return out;
    }
    if (url.pathname === '/mcp') {
      if (!await isConnector(req, env)) return json({ error: 'unauthorized' }, 401);
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      const t = await req.text(); if (t.length > 20000) return json({ error: 'too large' }, 413); let m; try { m = JSON.parse(t); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      const out = await rpc(m, async a => { const r = await office().fetch('https://do/report', { method: 'POST', body: JSON.stringify(a ?? null) }); if (!r.ok) throw new Error((await r.json()).error); });
      return out ? json(out) : new Response(null, { status: 202 });
    }
    const who = await whoIs(req, env);
    if (!who) {
      if (url.pathname !== '/' || req.method !== 'GET' || ws) return text('需要登入', 401);
      const n = crypto.randomUUID().replaceAll('-', ''); return new Response(loginPage(env, n), { status: 401, headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + n + "'; style-src 'nonce-" + n + "'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" } });
    }
    if (who === 'pc') return url.pathname === '/pc' && ws ? office().fetch(new Request('https://do/pc', req)) : json({ error: 'forbidden' }, 403);
    // 其他網站不能借用你的登入狀態
    if ((ws || req.method !== 'GET') && req.headers.get('Origin') !== url.origin) return json({ error: 'forbidden' }, 403);
    if (url.pathname === '/logout' && req.method === 'POST') { const out = json({ ok: true }); out.headers.set('Set-Cookie', cookie('', 0)); return out; }
    if (url.pathname === '/live' && ws) return office().fetch(new Request('https://do/live', req));
    const again = url.pathname.match(/^\/api\/refresh\/(news|weather)$/); if (again && req.method === 'POST') return office().fetch('https://do/refresh', { method: 'POST', body: again[1] });
    if (url.pathname === '/api/life' && req.method === 'POST') { const t = await req.text(); if (t.length > 5000) return json({ error: '內容太長' }, 413); return office().fetch('https://do/op', { method: 'POST', body: t }); }
    if (url.pathname.startsWith('/api/') || req.method !== 'GET') return json({ error: '雲端版還不能做這個，請在電腦上操作' }, 404);
    const r = await env.ASSETS.fetch(req), out = new Response(r.body, r); for (const k in HEAD) out.headers.set(k, HEAD[k]); out.headers.set('Cache-Control', 'private, no-cache'); return out;
  },
};

const newer = (a, b) => !b || (a.fetchedAt || 0) > (b.fetchedAt || 0) || (!(b.items || b.cities || []).length && (a.items || a.cities || []).length > 0);
const PARTS = ['sessions', 'usage', 'weather', 'news', 'life'], PC_ALIVE = 150000;
export class Office extends DurableObject {
  constructor(ctx, env) { super(ctx, env); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async read() { const m = await this.ctx.storage.get([...PARTS, 'ops', 'seenAt', 'remote']); return { ops: [], seenAt: 0, remote: [], ...Object.fromEntries(m) }; }
  online(except) { return this.ctx.getWebSockets('pc').some(w => w !== except && w.readyState === 1 && Date.now() - Math.max(+(this.ctx.getWebSocketAutoResponseTimestamp(w) || 0), (w.deserializeAttachment() || {}).at || 0) < PC_ALIVE); }
  send(tag, o) { const s = JSON.stringify(o); for (const w of this.ctx.getWebSockets(tag)) try { w.send(s); } catch {} }
  status(D, except) { return { online: this.online(except), seenAt: D.seenAt, waiting: D.ops.length, now: Date.now() }; }

  async fetch(req) {
    const kind = new URL(req.url).pathname;
    if (kind === '/login') {   // 先記一次再比對，同時送很多次也繞不過次數限制
      const { proof, ip } = await req.json(), now = Date.now(), a = allow((await this.ctx.storage.get('fails')) || [], ip, now); if (a.wait) return json({ error: '輸錯太多次，請 ' + a.wait + ' 分鐘後再試' }, 429);
      const me = { ip, t: now, id: crypto.randomUUID() }; await this.ctx.storage.put('fails', [...a.log, me]);
      if (!same(await sha(proof), this.env.LOGIN_HASH)) return json({ error: '密碼不對' }, 403);
      await this.ctx.storage.put('fails', ((await this.ctx.storage.get('fails')) || []).filter(x => x.ip !== ip)); return json({ ok: true });
    }
    if (kind === '/report') {
      const D = await this.read(); let remote; try { remote = report(D.remote, await req.json(), Date.now()); } catch (e) { return json({ error: e.message }, 400); }
      await this.ctx.storage.put('remote', remote); this.send('live', { remote }); this.send('pc', { remote }); return json({ ok: true });
    }
    if (kind === '/refresh') { const k = await req.text(); await this.refresh(k, true); return json((await this.ctx.storage.get(k)) || (k === 'news' ? { items: [], error: '新聞暫時抓不到' } : { cities: [], error: '雲端還沒有氣象署金鑰' })); }
    if (kind === '/op') {
      let o; try { o = clean(JSON.parse(await req.text()), Date.now(), crypto.randomUUID()); } catch (e) { return json({ error: e instanceof SyntaxError ? '格式不對' : e.message }, 400); }
      const D = await this.read(); if (D.ops.length >= 500) return json({ error: '等待同步的操作太多了，請先打開電腦' }, 429);
      D.ops.push(o); await this.ctx.storage.put('ops', D.ops); this.send('pc', { ops: [o] });
      const life = overlay(D.life, D.ops, Date.now()); this.send('live', { life, status: this.status(D) }); return json(life);
    }
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(this.every());
    const [client, server] = Object.values(new WebSocketPair()), D = await this.read();
    if (kind === '/pc') {
      for (const w of this.ctx.getWebSockets('pc')) try { w.close(4000, 'replaced'); } catch {}
      this.ctx.acceptWebSocket(server, ['pc']); server.serializeAttachment({ at: Date.now() }); D.seenAt = Date.now(); await this.ctx.storage.put('seenAt', D.seenAt);
      server.send(JSON.stringify({ hello: 1, ops: D.ops, remote: D.remote, feeds: await this.ctx.storage.get('feeds') })); this.send('live', { status: this.status(D) });
    } else { this.ctx.acceptWebSocket(server, ['live']); server.send(JSON.stringify({ ...this.all(D), status: this.status(D) })); }
    return new Response(null, { status: 101, webSocket: client });
  }
  all(D) { return { remote: D.remote, sessions: D.sessions || [], usage: D.usage || null, weather: D.weather || null, news: D.news || null, life: overlay(D.life, D.ops, Date.now()) }; }

  async webSocketMessage(ws, raw) {
    const pc = this.ctx.getTags(ws).includes('pc'), D = await this.read();
    if (!pc) { if (raw === 'status') ws.send(JSON.stringify({ status: this.status(D), life: overlay(D.life, D.ops, Date.now()) })); return; }
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.refresh === 'news' || m.refresh === 'weather') return this.refresh(m.refresh, true);   // 電腦要求雲端自己抓一次，用來確認雲端抓得到
    const put = { seenAt: Date.now() }, out = {}; D.seenAt = put.seenAt; ws.serializeAttachment({ at: Date.now() });
    // 電腦說「這些操作我套用好了」時，會同時送來套用後的資料，所以可以放心拿掉
    if (Array.isArray(m.ack) && m.life) { const a = new Set(m.ack); D.ops = put.ops = D.ops.filter(o => !a.has(o.uid)); }
    for (const k of PARTS) if (m[k] !== undefined) { if ((k === 'news' || k === 'weather') && D[k] && newer(D[k], m[k])) continue; D[k] = put[k] = m[k]; if (k !== 'life') out[k] = m[k]; }
    await this.ctx.storage.put(put); if (m.life) out.life = overlay(D.life, D.ops, Date.now());
    this.send('live', { ...out, status: this.status(D) });
  }
  // ---------- 資料太舊（電腦關著，或沒開辦公室頁面）就由雲端自己抓新聞和天氣 ----------
  every() { return Date.now() + (+this.env.TEST_ALARM || WEATHER_TTL); }
  async alarm() {
    await this.ctx.storage.setAlarm(this.every());   // 先排下一次，這次出錯也不會停掉
    await Promise.all([this.refresh('weather'), this.refresh('news')]);
  }
  refresh(k, manual) { this.busy ||= {}; return this.busy[k] ||= this.load(k, manual).catch(e => this.note(k, 0, [String(e.message).slice(0, 120)])).finally(() => { this.busy[k] = null; }); }
  async load(k, manual) {
    const E = this.env, old = await this.ctx.storage.get(k), age = Date.now() - ((old && old.fetchedAt) || 0), errors = [], onError = (w, e) => errors.push(w + ': ' + String(e && e.message || e).slice(0, 120));
    if (k === 'weather' && !E.CWA_KEY) return;
    if (manual ? age < (+E.TEST_GAP || 60000) : age < (k === 'news' ? HEADLINE_TTL : WEATHER_TTL) - 60000) return;   // 手動最多一分鐘一次
    const names = ((old && old.cities) || []).map(c => c.name), v = k === 'news' ? await loadNews(old, { key: E.GEMINI_KEY, model: E.GEMINI_MODEL, force: manual && !!E.GEMINI_KEY, onError, ...(E.TEST_FEED ? { feeds: [{ url: E.TEST_FEED, source: null, via: 'Google 新聞焦點', take: 15 }] } : {}) })
      : { ...await loadWeather(old, { key: E.CWA_KEY, cities: names.length ? names : CITIES, onError, ...(E.TEST_CWA ? { base: E.TEST_CWA } : {}) }) };
    v.by = 'cloud'; const now = await this.ctx.storage.get(k); if (now && now.fetchedAt > v.fetchedAt) return;   // 抓的途中電腦送來更新的
    await this.ctx.storage.put(k, v); this.send('live', { [k]: v }); await this.note(k, (v.items || v.cities).length, errors);
  }
  async note(k, count, errors) { const feeds = { ...(await this.ctx.storage.get('feeds')), [k]: { at: Date.now(), count, errors } }; await this.ctx.storage.put('feeds', feeds); this.send('pc', { feeds }); }
  async webSocketClose(ws) { if (this.ctx.getTags(ws).includes('pc')) this.send('live', { status: this.status(await this.read(), ws) }); }
  async webSocketError(ws) { return this.webSocketClose(ws); }
}
