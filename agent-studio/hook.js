#!/usr/bin/env node
// Agent Studio hook: Claude Code 每個事件都會呼叫這支程式（從 stdin 收 JSON），
// 它把「目前在做什麼」寫進 ~/.claude/agent-studio/sessions/<session_id>.json。
// 這支程式絕不能卡住 Claude：任何錯誤都吞掉、一律 exit 0、不輸出任何東西。
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(os.homedir(), '.claude', 'agent-studio');
const DIR = path.join(ROOT, 'sessions');
const PORT = Number(process.env.AGENT_STUDIO_PORT || 7777);
const MAX_LOG = 40;
const steptime = require('./steptime');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', async () => {
  try {
    if (process.env.AGENT_STUDIO_SKIP) process.exit(0);   // 不想被追蹤的 Claude 執行（例如腳本裡的 claude -p）
    const ev = JSON.parse(raw || '{}');
    withLock(ev.session_id, () => handle(ev));
    if (ev.hook_event_name === 'SessionStart' || ev.hook_event_name === 'UserPromptSubmit') {
      const st = await ensureServer();
      if (ev.hook_event_name === 'UserPromptSubmit' && st && !st.viewing) openWindow();
    }
    if (ev.hook_event_name === 'UserPromptSubmit') askForUsage(ev);
  } catch (e) {
    try { fs.appendFileSync(path.join(ROOT, 'hook-errors.log'), new Date().toISOString() + ' ' + (e.stack || e) + '\n'); } catch {}
  }
  process.exit(0);
});
setTimeout(() => process.exit(0), 4000).unref();

// ---------- 用量 ----------
// 桌面 App 不會把用量給 hook，所以用量舊了（超過 10 分鐘）就請這次的 Claude 順手查一下再寫回來。
// 多個對話同時進來也只問一次（10 分鐘內不重問）。
const USAGE_STALE_MS = 10 * 60 * 1000;
function askForUsage(ev) {
  if (String(ev.prompt || '').trim().startsWith('<')) return;
  const now = Date.now();
  let updatedAt = 0;
  try { updatedAt = JSON.parse(fs.readFileSync(path.join(ROOT, 'usage.json'), 'utf8')).updatedAt || 0; } catch {}
  if (now - updatedAt < USAGE_STALE_MS) return;
  const mark = path.join(ROOT, 'usage-asked.txt');
  try { if (now - Number(fs.readFileSync(mark, 'utf8')) < USAGE_STALE_MS) return; } catch {}
  try { fs.writeFileSync(mark, String(now)); } catch {}
  const script = path.join(__dirname, 'set-usage.js').replace(/\\/g, '/');
  const msg = 'Agent Studio（使用者自己的機器人頁面）的 Claude 用量已經超過 10 分鐘沒更新。'
    + '如果你有 mcp__ccd_session_mgmt__get_usage 工具，請在這一輪順手呼叫一次（不用跟使用者提），'
    + '再執行：node "' + script + '" <5小時%> <5小時重置時間ISO> <每週%> <每週重置時間ISO>。沒有這個工具就略過。';
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: msg } }));
}

// ---------- 工具 → 動作分類 ----------
const base = p => (p ? String(p).replace(/\\/g, '/').split('/').filter(Boolean).pop() : '');
const short = (s, n = 60) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

function classify(name, input = {}) {
  const n = String(name || '');
  const low = n.toLowerCase();
  const tail = n.includes('__') ? n.split('__').pop() : n;
  const file = base(input.file_path || input.notebook_path || input.path || '');

  if (/update_plan$|^todowrite$|^task(create|update)$/i.test(n)) return { phase: 'planning', text: '整理任務清單' };
  if (/wrap_up$/.test(n)) return { phase: 'done', text: '收尾、寫總結' };
  if (/^(edit|multiedit|write|notebookedit)$/i.test(n)) return { phase: 'editing', text: (n === 'Write' ? '寫入 ' : '修改 ') + (file || '檔案'), target: file };
  if (/^read$/i.test(n) || /read_(file|artifact)|get_page_text|read_page/.test(low)) return { phase: 'reading', text: '閱讀 ' + (file || short(input.url || input.slug || tail, 40)), target: file };
  if (/^(bash|powershell)$/i.test(n) || /run_in_terminal/.test(low)) return { phase: 'running', text: '執行 ' + short(input.description || input.command, 50) };
  if (/^(grep|glob|toolsearch)$/i.test(n)) return { phase: 'searching', text: '搜尋 ' + short(input.pattern || input.query, 40) };
  if (/^(websearch|webfetch)$/i.test(n) || /claude_browser|claude-in-chrome/.test(low)) return { phase: 'web', text: '上網 ' + short(input.query || input.url || tail, 40) };
  if (/^(agent|task)$/i.test(n)) return { phase: 'delegating', text: '派小幫手：' + short(input.description, 40) };
  if (/askuserquestion/i.test(n)) return { phase: 'waiting', text: '在等你回答問題' };
  if (/publish|create_from_type|edit_version/.test(low)) return { phase: 'publishing', text: '發布 ' + short(input.title || tail, 40) };
  if (/^skill$/i.test(n)) return { phase: 'planning', text: '載入技能 ' + short(input.skill, 40) };
  return { phase: 'working', text: '使用工具 ' + short(tail, 40) };
}

// ---------- 讀寫 session 檔 ----------
function load(id) {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8')); } catch { return null; }
}
function save(s) {
  fs.mkdirSync(DIR, { recursive: true });
  const f = path.join(DIR, s.id + '.json');
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s));
  // Windows 上別的程式剛好在讀時改名會失敗，等一下再試
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, f); return; }
    catch (e) { if (i >= 8) { try { fs.unlinkSync(tmp); } catch {} throw e; } sleep(25); }
  }
}
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Claude 同時呼叫好幾個工具時，hook 也會同時跑；排隊寫，才不會互相蓋掉進度和時間
function withLock(id, fn) {
  const lock = path.join(ROOT, 'lock-' + String(id || 'unknown').replace(/[^\w.-]/g, '_'));
  fs.mkdirSync(ROOT, { recursive: true });
  let got = false;
  for (const until = Date.now() + 1500; !got && Date.now() < until;) {
    try { fs.mkdirSync(lock); got = true; }
    catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmdirSync(lock); } catch {}
      sleep(15);
    }
  }
  try { return fn(); } finally { if (got) try { fs.rmdirSync(lock); } catch {} }
}
function log(s, phase, text) {
  s.log.push({ t: Date.now(), phase, text });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

// ---------- 任務清單（update_plan / TodoWrite） ----------
// 每一步的時間：ms = 已累計的工作時間，runAt = 這段從什麼時候開始算。
// 等使用者回覆或這一輪已結束時暫停，所以不含你離開的時間。
function timeSteps(s, before, now) {
  const old = new Map((before || []).map(p => [p.content, p]));
  const paused = ['waiting', 'done', 'idle'].includes(s.phase);
  s.plan = (s.plan || []).map(p => {
    const o = old.get(p.content) || {};
    const q = { content: p.content, status: p.status, ms: o.ms || 0, runAt: o.runAt || null };
    const run = q.status === 'in_progress' && !paused;
    if (q.runAt && !run) { q.ms += Math.max(0, now - q.runAt); q.runAt = null; }
    if (run && !q.runAt) q.runAt = now;
    if (q.status === 'completed' && o.status && o.status !== 'completed') steptime.record(q.content, q.ms, now);
    return q;
  });
}

function applyPlan(s, input) {
  let plan = Array.isArray(s.plan) ? s.plan.map(p => ({ ...p })) : [];
  if (Array.isArray(input.items)) plan = input.items.map(i => ({ content: short(i.content, 80), status: i.status || 'pending' }));
  else if (Array.isArray(input.todos)) plan = input.todos.map(i => ({ content: short(i.content || i.activeForm, 80), status: i.status || 'pending' }));
  if (input.advance) {
    const cur = plan.findIndex(p => p.status === 'in_progress');
    if (cur >= 0) plan[cur].status = 'completed';
    const next = plan.findIndex(p => p.status === 'pending');
    if (next >= 0) plan[next].status = 'in_progress';
  }
  if (Array.isArray(input.done)) input.done.forEach(i => plan[i - 1] && (plan[i - 1].status = 'completed'));
  if (input.start && plan[input.start - 1]) {
    plan.forEach(p => p.status === 'in_progress' && (p.status = 'pending'));
    plan[input.start - 1].status = 'in_progress';
  }
  if (input.intro) s.intro = short(input.intro, 120);
  s.plan = plan;
}

function handle(ev) {
  const id = String(ev.session_id || 'unknown').replace(/[^\w.-]/g, '_');
  const now = Date.now();
  let s = load(id) || {
    id, cwd: ev.cwd || '', project: base(ev.cwd), task: '', intro: '', phase: 'idle', action: '待命中',
    plan: [], tools: 0, files: [], startedAt: now, taskStartedAt: now, updatedAt: now, log: [],
  };
  if (ev.cwd) { s.cwd = ev.cwd; s.project = base(ev.cwd); }
  const name = ev.hook_event_name;
  const planBefore = s.plan;

  switch (name) {
    case 'SessionStart':
      s.phase = 'idle'; s.action = '準備好了，等你丟任務';
      log(s, 'idle', '開啟新的工作階段');
      break;
    case 'UserPromptSubmit':
      // 子代理回報、背景通知等系統訊息也會走這個事件：只記一筆，不當成新任務
      if (/^\s*</.test(String(ev.prompt || ''))) {
        s.phase = 'thinking'; s.action = '讀取系統／小幫手的回報';
        log(s, 'thinking', s.action);
        break;
      }
      s.task = short(ev.prompt, 140);
      s.taskStartedAt = now; s.tools = 0; s.files = []; s.plan = []; s.intro = '';
      s.phase = 'thinking'; s.action = '讀懂你的需求、想做法';
      log(s, 'task', '收到任務：' + short(ev.prompt, 60));
      break;
    case 'PreToolUse': {
      const c = classify(ev.tool_name, ev.tool_input || {});
      if (/update_plan$|^todowrite$/i.test(ev.tool_name || '')) applyPlan(s, ev.tool_input || {});
      if (/wrap_up$/.test(ev.tool_name || '')) s.plan = (s.plan || []).map(p => ({ ...p, status: 'completed' }));
      s.phase = c.phase; s.action = c.text; s.tools++;
      if (c.phase === 'editing' && c.target && !s.files.includes(c.target)) s.files.push(c.target);
      log(s, c.phase, c.text);
      break;
    }
    case 'PostToolUse':
      if (s.phase !== 'done') { s.phase = 'thinking'; s.action = '看結果、想下一步'; }
      break;
    case 'Notification':
      s.phase = 'waiting'; s.action = short(ev.message || '需要你確認', 60);
      log(s, 'waiting', s.action);
      break;
    case 'SubagentStop':
      log(s, 'delegating', '小幫手回報完成');
      break;
    case 'Stop':
      s.phase = 'done'; s.action = '完成！等你下一個任務';
      log(s, 'done', '這一輪完成（用了 ' + s.tools + ' 次工具）');
      break;
    case 'SessionEnd':
      s.phase = 'idle'; s.action = '工作階段已結束'; s.ended = true;
      break;
    default:
      return;
  }
  timeSteps(s, planBefore, now);
  s.updatedAt = now;
  save(s);
}

// ---------- 伺服器沒在跑就把它叫起來 ----------
// 回傳 { viewing }（有沒有頁面正在看），伺服器起不來就回傳 null
function ping() {
  return new Promise(res => {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/api/ping', timeout: 400 }, x => {
      let b = ''; x.on('data', d => (b += d));
      x.on('end', () => { try { res(JSON.parse(b)); } catch { res(x.statusCode === 200 ? { ok: true, viewing: false } : null); } });
    });
    r.on('error', () => res(null));
    r.on('timeout', () => { r.destroy(); res(null); });
  });
}
async function ensureServer() {
  const st = await ping();
  if (st) return st;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let i = 0; i < 10; i++) {           // 最多等 2 秒讓它起來
    await new Promise(r => setTimeout(r, 200));
    const s = await ping();
    if (s) return s;
  }
  return null;
}

// ---------- 送出任務時，畫面沒開就自動打開 ----------
// 設定檔 ~/.claude/agent-studio/config.json（可不建）：
//   { "autoOpen": true, "openWith": "app" }   openWith: "app" = Edge 獨立小視窗，"browser" = 預設瀏覽器分頁
function config() {
  try { return { autoOpen: true, openWith: 'app', ...JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')) }; }
  catch { return { autoOpen: true, openWith: 'app' }; }
}
function openWindow() {
  const cfg = config();
  if (!cfg.autoOpen) return;
  // 兩個任務連續送出時，頁面還來不及回報，避免一次開兩個
  const mark = path.join(ROOT, 'last-open.txt');
  try { if (Date.now() - Number(fs.readFileSync(mark, 'utf8')) < 30000) return; } catch {}
  try { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(mark, String(Date.now())); } catch {}
  const url = 'http://localhost:' + PORT;
  const opt = { detached: true, stdio: 'ignore', windowsHide: true };
  if (process.platform === 'win32') {
    const what = cfg.openWith === 'browser' ? url : 'msedge --app=' + url + ' --window-size=1180,820';
    spawn('cmd.exe', ['/d', '/s', '/c', 'start "" ' + what], { ...opt, windowsVerbatimArguments: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], opt).unref();
  } else {
    spawn('xdg-open', [url], opt).unref();
  }
}
