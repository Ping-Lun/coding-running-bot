// 雲端版專用：頁面原本每 0.7 秒問一次本機伺服器，這裡改成由一條即時連線供應資料，不會一直消耗請求額度
(() => {
  const D = {}, first = {}, ready = new Promise(ok => { first.ok = ok; }), real = window.fetch.bind(window);
  let ws = null, tries = 0, status = null, linked = false, bar = null;
  const wait = ms => new Promise(r => setTimeout(r, ms)), reply = (o, code = 200) => new Response(JSON.stringify(o), { status: code, headers: { 'Content-Type': 'application/json' } });
  const when = t => new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  function draw() {
    if (!bar) { if (!document.body) return; bar = document.createElement('div'); bar.className = 'cloudbar'; bar.setAttribute('role', 'status'); document.body.append(bar); }
    const n = status && status.waiting ? '，' + status.waiting + ' 筆等電腦同步' : '';
    bar.textContent = !linked ? (D.life ? '連線中斷，正在重新連線' : '連線中，請稍候') : !status || status.online ? '' : status.seenAt ? '電腦離線，資料停在 ' + when(status.seenAt) + n : '還沒有電腦連上來'; bar.hidden = !bar.textContent;
  }
  // 部署新版時連線會斷一次，重新連上就檢查版本；正在打字就等下次
  const BUILD = '__BUILD__';
  async function update() {
    try { const r = await real('/cloud.js', { cache: 'no-store' }); if (r.ok && !(await r.text()).includes(BUILD) && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) location.reload(); } catch {}
  }
  async function connect() {
    ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/live');
    const s = ws; setTimeout(() => { if (s.readyState === 0) s.close(); }, 10000);   // 網路不好時不要一直卡在連線中
    ws.onopen = () => { linked = true; tries = 0; draw(); update(); };
    ws.onmessage = e => { if (e.data === 'pong') return; const m = JSON.parse(e.data); if (m.status) status = m.status; for (const k of ['sessions', 'remote', 'usage', 'weather', 'news', 'life']) if (m[k] !== undefined) D[k] = m[k]; if (D.life) first.ok(); draw(); };
    ws.onclose = async () => { linked = false; draw(); if (++tries === 3) { try { const r = await real('/cloud.js', { redirect: 'manual', cache: 'no-store' }); if (r.status === 401) return location.reload(); } catch {} } await wait(Math.min(30000, 1000 * 2 ** Math.min(tries, 5))); connect(); };
  }
  setTimeout(draw, 2500); connect(); setInterval(() => { if (!document.hidden && ws.readyState === 1) ws.send('status'); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ws.readyState === 1) { ws.send('status'); update(); } });
  // 電腦離線時任務不會再動，不要讓員工看起來還在忙
  const sessions = () => [...(D.remote || []).filter(s => s.until > Date.now()), ...(D.sessions || []).map(s => status && status.online ? s : { ...s, phase: 'idle', action: '電腦離線，最後在做：' + (s.action || s.task || '') })].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  window.fetch = async (u, o = {}) => {
    const p = typeof u === 'string' ? u : '', post = (o.method || 'GET') === 'POST'; if (!p.startsWith('/api/')) return real(u, o);
    await Promise.race([ready, wait(8000)]);
    if (!linked && (post || p === '/api/state')) throw new TypeError('offline');
    if (p === '/api/state') return reply({ now: status ? Date.now() : 0, sessions: sessions() });
    if (p === '/api/usage') return reply({ now: Date.now(), usage: D.usage, ai: false });
    const again = post && p.match(/^\/api\/(news|weather)\/refresh$/); if (again) { const r = await real('/api/refresh/' + again[1], { method: 'POST' }); if (r.ok) { D[again[1]] = await r.clone().json(); return r; } }
    if (p === '/api/weather' || p === '/api/weather/refresh') return reply(D.weather || { cities: [], error: '還沒有天氣資料' });
    if (p === '/api/news' || p === '/api/news/refresh') return reply({ items: [], ...D.news, loading: false });
    if (p === '/api/life' && !post) return reply(D.life);
    if (p === '/api/chat') return reply({ reply: '雲端版的聊天還沒開放，先在電腦上找我聊吧。', error: '' });
    return real(u, o);
  };
  document.addEventListener('DOMContentLoaded', () => { const f = document.getElementById('setForm'), b = document.createElement('button'); if (!f) return; b.type = 'button'; b.className = 'mini'; b.textContent = '登出這支裝置'; b.style.marginTop = '12px';
    b.onclick = async () => { b.disabled = true; try { await real('/logout', { method: 'POST' }); location.reload(); } catch { b.disabled = false; } }; f.after(b); });
  const css = document.createElement('style');
  css.textContent = '.cloudbar{position:fixed;left:50%;transform:translateX(-50%);bottom:6px;z-index:30;background:#4a3d1e;color:#ffdf9e;border-radius:999px;padding:5px 14px;font-size:12.5px;font-weight:700;white-space:nowrap}.job-h .x,#openMap,#goAsk,#askForm,#briefGo,#briefGo+.note,#musicForm,#setForm button{display:none!important}body:has(.cloudbar:not([hidden])) .side{padding-bottom:34px}';
  document.head.append(css);
})();
