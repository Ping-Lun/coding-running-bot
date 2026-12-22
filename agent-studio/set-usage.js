#!/usr/bin/env node
// 把用量寫進 ~/.claude/agent-studio/usage.json，讓機器人頁面顯示。
// 用法：node set-usage.js <5小時%> <5小時重置ISO時間> <7天%> <7天重置ISO時間>
// 例：  node set-usage.js 34 2026-12-22T11:10:00Z 39 2026-12-26T23:00:00Z
// 桌面 App 的 Claude 會在 hook 提醒時，用內建的 get_usage 查到數字後執行這支。
const fs = require('fs');
const path = require('path');
const os = require('os');

const [p5, r5, p7, r7] = process.argv.slice(2);
const win = (p, r) => {
  const pct = Number(p), t = Date.parse(r);
  return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? { pct, resetsAt: Number.isFinite(t) ? t : null } : null;
};
const out = { fiveHour: win(p5, r5), sevenDay: win(p7, r7), updatedAt: Date.now(), source: 'app' };
if (!out.fiveHour && !out.sevenDay) {
  console.error('用法：node set-usage.js <5小時%> <重置時間> <7天%> <重置時間>');
  process.exit(1);
}
const file = path.join(os.homedir(), '.claude', 'agent-studio', 'usage.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file + '.tmp', JSON.stringify(out));
fs.renameSync(file + '.tmp', file);
console.log('已更新機器人頁面的用量');
