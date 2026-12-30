// 產生「辦公室」連接器的金鑰：node setup-connector.mjs。金鑰只放進剪貼簿，不顯示也不存檔；雲端只存雜湊
// 重新執行就是換金鑰，舊的立刻失效
import path from 'node:path'; import crypto from 'node:crypto'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import { sha } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url)), key = 'office_' + crypto.randomBytes(36).toString('base64url');
const run = (cmd, args, input, o = {}) => new Promise(r => { const c = spawn(cmd, args, { cwd: here, stdio: ['pipe', 'inherit', 'inherit'], ...o }); c.on('error', () => r(1)); c.on('exit', r); c.stdin.end(input); });
console.log('正在設定到 Cloudflare…');
if (await run(process.execPath, [path.join(here, 'node_modules/wrangler/bin/wrangler.js'), 'secret', 'bulk'], JSON.stringify({ MCP_HASH: await sha(key) }), { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } })) { console.error('Cloudflare 沒有設定成功，請再試一次'); process.exit(1); }
if (await run('clip.exe', [], key)) { console.error('金鑰沒有放進剪貼簿，請再執行一次'); process.exit(1); }
console.log('\n完成！金鑰已複製到剪貼簿，直接到連接器的 API key 欄位貼上（Ctrl+V）。\n網址：https://agent-studio.agent-studio-cloud.workers.dev/mcp\n貼好後，隨便複製一段別的文字，把金鑰從剪貼簿蓋掉。');
