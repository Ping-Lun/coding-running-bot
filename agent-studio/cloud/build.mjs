// 把 ../public 複製到 dist，並在頁面裡加上雲端版的連線程式
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), pub = path.join(here, '..', 'public'), out = path.join(here, 'dist');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
for (const f of ['office.js', 'crew.js', 'life-ui.js', 'vendor/three.min.js']) fs.copyFileSync(path.join(pub, f), path.join(out, f));
const page = fs.readFileSync(path.join(pub, 'office.html'), 'utf8'), at = page.indexOf('</head>'); if (at < 0) throw new Error('office.html 沒有 </head>');
fs.writeFileSync(path.join(out, 'index.html'), page.slice(0, at) + '<meta name="apple-mobile-web-app-capable" content="yes">\n<script src="/cloud.js"></script>\n' + page.slice(at));
// 版本編號：任何頁面檔案有變就不同，手機發現不一樣會自己重新載入
const h = crypto.createHash('sha256'), src = fs.readFileSync(path.join(here, 'web', 'cloud.js'), 'utf8'); for (const f of ['index.html', 'office.js', 'crew.js', 'life-ui.js']) h.update(fs.readFileSync(path.join(out, f))); h.update(src);
fs.writeFileSync(path.join(out, 'cloud.js'), src.replace('__BUILD__', h.digest('hex').slice(0, 16)));
