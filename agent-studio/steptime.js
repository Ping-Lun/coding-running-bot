// 步驟時間：記錄每一步實際花多久，並用過往紀錄估算還沒做的步驟。
// 紀錄放在 ~/.claude/agent-studio/step-times.jsonl，只存「類別、秒數、時間」，不存步驟內容。
const fs = require('fs');
const path = require('path');
const os = require('os');

const FILE = path.join(os.homedir(), '.claude', 'agent-studio', 'step-times.jsonl');
const RECENT = 400;        // 只看最近幾筆
const MIN_SAMPLES = 3;     // 少於這個數就不估，避免亂猜
const MIN_MS = 1000, MAX_MS = 2 * 3600 * 1000;

const KINDS = [
  ['ship', /commit|push|提交|推送|部署|發布|上線|\bPR\b/i],
  ['test', /測試|驗證|檢查|確認|重啟|試跑|\b(test|verify|check|validate|build)\b/i],
  ['write', /加上|加入|新增|修改|修正|修好|改|寫|做|建立|實作|產生|製作|更新|顯示|記錄|整理|\b(add|write|fix|edit|implement|create|update|build|refactor)\b/i],
  ['read', /看|讀|查|找|了解|分析|研究|搜尋|\b(read|look|find|search|inspect|review|explore|investigate)\b/i],
];
// 「看…怎麼記錄」這種以看、查開頭的，算閱讀類
const kindOf = text => {
  const t = String(text || '').trim();
  if (/^(先)?(看|讀|查|找|了解|分析|研究|搜尋)/.test(t)) return 'read';
  const k = KINDS.find(([, re]) => re.test(t));
  return k ? k[0] : 'other';
};

function record(text, ms, at = Date.now()) {
  if (!(ms >= MIN_MS && ms <= MAX_MS)) return;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.appendFileSync(FILE, JSON.stringify({ k: kindOf(text), s: Math.round(ms / 1000), t: at }) + '\n');
  } catch {}
}

const median = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
let cache = { key: '', rows: [] };
function rows() {
  try {
    const st = fs.statSync(FILE), key = st.mtimeMs + ':' + st.size;
    if (key !== cache.key) {
      const out = [];
      for (const l of fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).slice(-RECENT)) { try { out.push(JSON.parse(l)); } catch {} }
      cache = { key, rows: out };
    }
    return cache.rows;
  } catch { return []; }
}
// 回傳預估毫秒數；同類紀錄不夠就用全部步驟的中位數，還是不夠就回傳 null
function estimate(text) {
  const all = rows(), k = kindOf(text), same = all.filter(r => r.k === k);
  const pick = same.length >= MIN_SAMPLES ? same : all.length >= MIN_SAMPLES ? all : null;
  return pick ? Math.round(median(pick.map(r => r.s)) * 1000) : null;
}

module.exports = { FILE, kindOf, record, estimate };
