// 設定登入密碼：在終端機執行 node setup-login.mjs。密碼不會顯示、不會存檔，也不會送到雲端，雲端只收到雜湊
// 重新執行就是換密碼，所有裝置都要重新登入
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { spawn } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { sha, stretch } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url)), CONFIG = path.join(os.homedir(), '.claude', 'agent-studio', 'config.json'), URL_ = 'https://agent-studio.agent-studio-cloud.workers.dev';
const rnd = n => crypto.randomBytes(n).toString('base64url');
export const check = p => p.length < 12 ? '至少要 12 個字' : new Set(p).size < 5 ? '太多重複的字' : /^\d+$/.test(p) ? '不能只有數字' : '';
export async function makeSecrets(password) { const LOGIN_SALT = rnd(32), key = rnd(48); return { key, secrets: { LOGIN_SALT, LOGIN_HASH: await sha(await stretch(password, LOGIN_SALT)), SESSION_KEY: rnd(48), PC_HASH: await sha(key) } }; }
export const readConfig = file => { let t; try { t = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } try { return JSON.parse(t.replace(/^\uFEFF/, '')); } catch { throw new Error('config.json 的格式有錯，請先修好再執行一次'); } };
export function saveConfig(file, cloud) { const c = readConfig(file); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify({ ...c, cloud }, null, 2)); fs.renameSync(file + '.tmp', file); }
export function askHidden(q, input = process.stdin, output = process.stdout) {
  return new Promise((ok, bad) => { let s = ''; output.write(q); input.setRawMode(true); input.setEncoding('utf8'); input.resume();
    const end = f => { input.off('data', on); input.setRawMode(false); input.pause(); output.write('\n'); f(); };
    const on = d => { for (const c of d.replace(/\x1b\[[0-9;?]*[a-zA-Z~]/g, '')) { if (c === '\r' || c === '\n') return end(() => ok(s)); if (c === '\x03') return end(() => bad(new Error('已取消'))); if (c === '\b' || c === '\x7f') { if (s) { s = [...s].slice(0, -1).join(''); output.write('\b \b'); } } else if (c >= ' ') { s += c; output.write('*'); } } }; input.on('data', on); });
}
async function main() {
  if (!process.stdin.isTTY) throw new Error('請在終端機裡執行'); readConfig(CONFIG);
  console.log('設定雲端辦公室的登入密碼（至少 12 個字，建議用幾個不相關的英文單字；不要用其他網站的密碼）');
  let p; for (;;) { p = await askHidden('新密碼：'); const e = check(p); if (e) { console.log(e); continue; } if (await askHidden('再輸入一次：') === p) break; console.log('兩次不一樣，請重來'); }
  const { key, secrets } = await makeSecrets(p); console.log('正在設定到 Cloudflare…');
  const code = await new Promise(r => { const c = spawn(process.execPath, [path.join(here, 'node_modules/wrangler/bin/wrangler.js'), 'secret', 'bulk'], { cwd: here, stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } }); c.on('error', () => r(1)); c.on('exit', r); c.stdin.end(JSON.stringify(secrets)); });
  if (code) throw new Error('Cloudflare 沒有設定成功，電腦的設定沒有更動');
  saveConfig(CONFIG, { url: URL_, key }); console.log('\n完成！這台電腦會自動開始同步。手機打開 ' + URL_ + ' 輸入剛才的密碼。');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exitCode = 1; });
