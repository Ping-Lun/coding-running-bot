#!/usr/bin/env node
// Claude Code 的 statusLine 指令：Claude Code 會把 rate_limits（5 小時、7 天用量與重置時間）
// 從 stdin 傳進來。這支程式把它存到 ~/.claude/agent-studio/usage.json 給機器人頁面用，
// 並在終端機底部印出一行簡短的用量。
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(os.homedir(), '.claude', 'agent-studio');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let j = {};
  try { j = JSON.parse(raw || '{}'); } catch {}
  const rl = j.rate_limits || {};
  const win = w => (w && typeof w.used_percentage === 'number')
    ? { pct: w.used_percentage, resetsAt: w.resets_at ? w.resets_at * 1000 : null } : null;
  const usage = { fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day), updatedAt: Date.now() };

  if (usage.fiveHour || usage.sevenDay) {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      const f = path.join(ROOT, 'usage.json');
      fs.writeFileSync(f + '.tmp', JSON.stringify(usage));
      fs.renameSync(f + '.tmp', f);
    } catch {}
  }

  const t = ms => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const parts = [];
  if (j.model && j.model.display_name) parts.push(j.model.display_name);
  if (usage.fiveHour) parts.push('5h ' + Math.round(usage.fiveHour.pct) + '%' + (usage.fiveHour.resetsAt ? '（' + t(usage.fiveHour.resetsAt) + ' 重置）' : ''));
  if (usage.sevenDay) parts.push('7d ' + Math.round(usage.sevenDay.pct) + '%');
  process.stdout.write(parts.join(' · ') || 'Agent Studio');
});
