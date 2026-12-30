// 電腦端同步：主動連到雲端版，把辦公室的現況送上去，並套用手機上的操作。
// 只在 config.json 有 "cloud": { "url", "key" } 時才會啟動；電腦不開任何對外的連接埠
const STEP = 3000, PING = 60000, DEAD = 150000;

// 只送頁面用得到的欄位：不送資料夾路徑、檔名和動作紀錄
const slim = s => ({ id: s.id, project: s.project, task: s.task, intro: s.intro, phase: s.phase, action: s.action, plan: s.plan, tools: s.tools, files: (s.files || []).map(() => 0),
  startedAt: s.startedAt, taskStartedAt: s.taskStartedAt, updatedAt: s.updatedAt, ended: s.ended });

function wsUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname); if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;   // 金鑰不走沒加密的連線
  return (u.protocol === 'https:' ? 'wss://' : 'ws://') + u.host + '/pc';
}

module.exports = function startCloudSync({ config, read, applyOps, logError, step = STEP }) {
  let ws = null, sent = {}, remote = [], feeds = null, heard = 0, pinged = 0, retryAt = 0, tries = 0, stopped = false, lastError = '';
  const fail = m => { if (m !== lastError) { lastError = m; logError('cloud', new Error(m)); } };   // 同樣的錯誤只記一次
  function connect() {
    const c = config().cloud || {}; if (!c.url || !c.key) return;
    const url = wsUrl(c.url); if (!url) return fail('cloud.url 要是 https:// 開頭的網址');
    retryAt = Date.now() + Math.min(300000, 5000 * 2 ** Math.min(tries++, 6));
    const s = ws = new WebSocket(url, { headers: { Authorization: 'Bearer ' + c.key } }); heard = Date.now();
    s.onopen = () => { heard = pinged = Date.now(); };
    s.onmessage = e => {
      heard = Date.now(); if (e.data === 'pong' || s !== ws) return;
      try {
        const m = JSON.parse(e.data); if (m.hello) { sent = {}; tries = 0; lastError = ''; s.ready = true; }
        if (m.feeds) feeds = m.feeds;
        if (Array.isArray(m.remote)) remote = m.remote.filter(x => x && /^cloud-[\w-]{1,40}$/.test(x.id) && typeof x.until === 'number').slice(0, 12);
        if (Array.isArray(m.ops) && m.ops.length) { applyOps(m.ops); const life = read().life; sent.life = JSON.stringify(life); s.send(JSON.stringify({ ack: m.ops.map(o => o.uid), life })); }
        if (m.hello) push();
      } catch (err) { logError('cloud', err); }
    };
    s.onerror = () => fail('連不到雲端版，會自動重試（網址、金鑰或網路有問題）');
    s.onclose = () => { if (s === ws) { ws = null; retryAt = Math.max(retryAt, Date.now() + 5000); } };
  }
  function push() {
    if (!ws || !ws.ready || ws.readyState !== 1) return;
    const now = read(), out = {}; now.sessions = now.sessions.map(slim);
    for (const k in now) { const j = JSON.stringify(now[k] ?? null); if (j !== sent[k]) { out[k] = now[k] ?? null; sent[k] = j; } }
    if (Object.keys(out).length) ws.send(JSON.stringify(out));
  }
  function tick() {
    if (stopped) return;
    if (!ws) { if (Date.now() >= retryAt) connect(); return; }
    if (Date.now() - heard > DEAD) { const s = ws; ws = null; try { s.close(); } catch {} return; }   // 睡眠醒來後的舊連線
    push(); if (ws.readyState === 1 && Date.now() - pinged > PING) { pinged = Date.now(); ws.send('ping'); }
  }
  const t = setInterval(() => { try { tick(); } catch (e) { logError('cloud', e); } }, step); t.unref(); tick();
  return { stop() { stopped = true; clearInterval(t); if (ws) ws.close(); }, connected: () => !!(ws && ws.ready), feeds: () => feeds, refresh(k) { if (!ws || !ws.ready) return false; ws.send(JSON.stringify({ refresh: k })); return true; },
    remote: () => remote.filter(x => x.until > Date.now()), dismiss(id) { remote = remote.filter(x => x.id !== id); } };
};
