// 密碼登入。瀏覽器先用 PBKDF2 算 60 萬次才送出，雲端只存那個結果的雜湊，所以拿到雲端設定也反推不出密碼
export const ROUNDS = 600000, DAYS = 90, COOKIE = '__Host-office';
const te = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const sha = async s => hex(await crypto.subtle.digest('SHA-256', te.encode(s)));
export const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export async function stretch(password, salt) {
  const k = await crypto.subtle.importKey('raw', te.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(salt), iterations: ROUNDS }, k, 256));
}
const sign = async (key, s) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', te.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), te.encode(s)));
export const ready = env => ['LOGIN_HASH', 'LOGIN_SALT', 'SESSION_KEY', 'PC_HASH'].every(k => typeof env[k] === 'string' && env[k].length >= 32);
export async function pass(env, now = Date.now()) { const s = (now + DAYS * 864e5) + '.' + crypto.randomUUID(); return s + '.' + await sign(env.SESSION_KEY, s); }
// 連接器用自己的金鑰，只在 /mcp 有效；跟登入、電腦的金鑰互不相通
export async function isConnector(req, env) { const k = (req.headers.get('Authorization') || '').match(/^Bearer (office_[\w-]{48})$/); return !!k && typeof env.MCP_HASH === 'string' && env.MCP_HASH.length === 64 && same(await sha(k[1]), env.MCP_HASH); }
// 回傳 'user'（本人）、'pc'（家裡的電腦）或 null
export async function whoIs(req, env) {
  if (!ready(env)) return null;
  const key = (req.headers.get('Authorization') || '').match(/^Bearer ([\w-]{40,100})$/); if (key) return same(await sha(key[1]), env.PC_HASH) ? 'pc' : null;
  const c = (req.headers.get('Cookie') || '').split(/;\s*/).find(x => x.startsWith(COOKIE + '=')), p = c ? c.slice(COOKIE.length + 1).split('.') : [];
  if (p.length !== 3 || !/^\d{13}$/.test(p[0]) || +p[0] < Date.now()) return null;
  return same(p[2], await sign(env.SESSION_KEY, p[0] + '.' + p[1])) ? 'user' : null;
}
// 同一個網路位址 15 分鐘內錯 5 次、全部加起來 1 小時錯 60 次，就暫停登入
export const addr = ip => ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
export function allow(log, ip, now) {
  const L = log.filter(x => now - x.t < 36e5), mine = L.filter(x => x.ip === ip && now - x.t < 9e5);
  const until = mine.length >= 5 ? mine[mine.length - 5].t + 9e5 : L.length >= 60 ? L[L.length - 60].t + 36e5 : 0; return { log: L.slice(-200), wait: Math.max(0, Math.ceil((until - now) / 60000)) };
}
export function loginPage(env, nonce) {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#16202f"><title>登入 · AI 辦公室</title>
<style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#16202f;color:#eef3fb;font:16px/1.6 system-ui,"Noto Sans TC","PingFang TC",sans-serif}
form{width:100%;max-width:340px;background:#24344f;border-radius:22px;padding:28px 24px;display:grid;gap:14px}h1{font-size:22px;margin:0}label{display:grid;gap:6px;font-weight:700;font-size:14px}
input{font:inherit;color:inherit;background:#16202f;border:1px solid #5d7397;border-radius:12px;padding:12px 14px;width:100%}button{font:inherit;font-weight:800;color:#1c1503;background:#f6b32f;border:0;border-radius:12px;padding:12px;cursor:pointer}button:disabled{opacity:.6}
:focus-visible{outline:3px solid #9cc4ff;outline-offset:2px}p{margin:0;min-height:26px;color:#ffd08a;font-size:14px}.u{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}</style></head>
<body><form id="f"><h1>AI 辦公室</h1><input class="u" name="username" autocomplete="username" value="office" tabindex="-1" aria-hidden="true" readonly><label>密碼<input id="p" type="password" autocomplete="current-password" required autofocus></label><button id="b">登入</button><p id="m" role="status"></p></form>
<script nonce="${nonce}">const $=i=>document.getElementById(i),te=new TextEncoder();
$('f').onsubmit=async e=>{e.preventDefault();$('b').disabled=true;$('m').textContent='登入中…';try{
const k=await crypto.subtle.importKey('raw',te.encode($('p').value.normalize('NFKC')),'PBKDF2',false,['deriveBits']),d=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:te.encode(${JSON.stringify(env.LOGIN_SALT)}),iterations:${ROUNDS}},k,256);
const r=await fetch('/login',{method:'POST',body:[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('')});if(r.ok)return location.replace('/');$('m').textContent=(await r.json()).error;$('p').select()}catch{$('m').textContent='連不上，請檢查網路再試一次'}$('b').disabled=false}</script></body></html>`;
}
