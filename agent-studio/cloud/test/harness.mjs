// 在本機跑真正的 worker，用測試密碼登入
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url'; import { makeSecrets } from '../setup-login.mjs'; import { sha } from '../src/auth.js';
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
export const PASSWORD = 'local-test-only', MCP_KEY = 'office_' + 'local-test'.repeat(5).slice(0, 48);
export async function start({ port, vars = {} }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-')), { key, secrets } = await makeSecrets(PASSWORD), V = { ...secrets, MCP_HASH: await sha(MCP_KEY), ...vars };
  const envFile = path.join(tmp, 'vars.env'); fs.writeFileSync(envFile, Object.entries(V).filter(([, v]) => v).map(([k, v]) => k + "='" + v + "'").join('\n'));
  const p = spawn(process.execPath, [path.join(here, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', path.join(tmp, 'state'), '--env-file', envFile, '--show-interactive-dev-session=false'],
    { cwd: here, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, windowsHide: true });
  let log = ''; p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; ; i++) { try { await fetch(base); break; } catch { if (i > 120 || p.exitCode !== null) { p.kill(); throw new Error('worker 沒有啟動：\n' + log.slice(-3000)); } await new Promise(r => setTimeout(r, 250)); } }
  return { base, key, secrets, tmp, log: () => log, async stop() { p.kill(); await new Promise(r => p.exitCode !== null || p.signalCode ? r() : p.on('exit', r)); await new Promise(r => setTimeout(r, 300)); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} } };
}
// 一台「電腦」：真正的 life.js 加真正的 cloud-sync.js，資料放在暫存資料夾
export function computer(front, root, key, { sessions = [], news = null, weather = null, usage = null } = {}) {
  process.env.AGENT_STUDIO_NO_TOAST = '1'; const errors = [], logError = (w, e) => errors.push(w + ': ' + e.message);
  const life = require(path.join(here, '..', 'life.js'))({ root, config: () => ({}), weatherText: () => '', getNews: () => null, getSessions: () => [], logError }), D = { sessions, news, weather, usage };
  const applyOps = ops => life.applyCloud(ops), box = { apply: applyOps };
  const sync = require(path.join(here, '..', 'cloud-sync.js'))({ step: 300, config: () => ({ cloud: { url: front, key } }), logError, applyOps: o => box.apply(o), read: () => ({ ...D, life: life.view() }) });
  return { life, D, box, errors, sync };
}
