// 讓雲端在電腦關著時也能抓天氣和做新聞摘要：node setup-keys.mjs
// 把 config.json 裡的氣象署和 Gemini 金鑰複製到你自己的 Cloudflare（加密保存）。畫面不會顯示金鑰
import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import { readConfig } from './setup-login.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), c = readConfig(path.join(os.homedir(), '.claude', 'agent-studio', 'config.json')), out = {};
if (c.cwaApiKey) out.CWA_KEY = c.cwaApiKey; if (c.geminiApiKey) { out.GEMINI_KEY = c.geminiApiKey; if (c.geminiModel) out.GEMINI_MODEL = c.geminiModel; }
if (!Object.keys(out).length) { console.error('config.json 裡沒有氣象署或 Gemini 金鑰'); process.exit(1); }
console.log('要複製到 Cloudflare：' + [out.CWA_KEY && '氣象署金鑰（天氣）', out.GEMINI_KEY && 'Gemini 金鑰（新聞摘要）'].filter(Boolean).join('、'));
const code = await new Promise(r => { const p = spawn(process.execPath, [path.join(here, 'node_modules/wrangler/bin/wrangler.js'), 'secret', 'bulk'], { cwd: here, stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } }); p.on('error', () => r(1)); p.on('exit', r); p.stdin.end(JSON.stringify(out)); });
if (code) { console.error('沒有設定成功，請再試一次'); process.exit(1); } console.log('\n完成！電腦關著時，雲端會每 30 分鐘更新天氣、每小時更新新聞。');
