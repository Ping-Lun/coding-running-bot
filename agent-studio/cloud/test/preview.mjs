// 在本機看雲端版的樣子：http://localhost:8788（測試密碼、假資料，不碰你真正的待辦）。按 Ctrl+C 結束
// 開 http://localhost:8789/off 或 /on 可以切換「電腦」離線或上線，/duet 會假裝 Duet 回報一件任務
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { MCP_KEY, PASSWORD, start, computer } from './harness.mjs';
const W = await start({ port: 8788 }), now = Date.now(), root = path.join(W.tmp, 'pc'); fs.mkdirSync(root);
const make = () => computer(W.base, root, W.key, { usage: { fiveHour: { pct: 19, resetsAt: now + 72e5 }, sevenDay: { pct: 18, resetsAt: now + 3e8 }, updatedAt: now }, weather: { ok: true, fetchedAt: now, cities: [] }, news: { items: [], fetchedAt: now },
  sessions: [{ id: 's1', project: 'demo', task: '幫我做一個登入頁面', intro: '', phase: 'coding', action: '修改 login.js', plan: [{ content: '看現有路由', status: 'completed' }, { content: '寫登入表單', status: 'in_progress' }, { content: '加測試', status: 'pending' }], tools: 12, files: [1, 2], startedAt: now - 9e4, taskStartedAt: now - 9e4, updatedAt: now }] });
let P = make(); if (!P.life.view().todos.length) { P.life.op({ op: 'todo.add', text: '回信給教授', due: '23:50' }); P.life.op({ op: 'todo.add', text: '買牛奶' }); P.life.op({ op: 'water.add' }); }
http.createServer((q, r) => { if (q.url === '/off') P.sync.stop(); if (q.url === '/duet') fetch(W.base + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + MCP_KEY }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'report_progress', arguments: { task_id: 't1', task: '規劃花蓮三天兩夜', status: 'working', now: '整理行程表', kind: 'writing', source: 'duet', steps: [{ text: '查車票', status: 'completed' }, { text: '比較住宿', status: 'completed' }, { text: '整理行程表', status: 'in_progress' }] } } }) });
  if (q.url === '/on') { P.sync.stop(); P = make(); } r.end(JSON.stringify(P.life.view().todos.map(t => [t.text, !!t.doneAt]))); }).listen(8789, '127.0.0.1');
console.log('打開 http://localhost:8788 ，測試密碼：' + PASSWORD);
const bye = async () => { P.sync.stop(); await W.stop(); process.exit(); }; process.on('SIGINT', bye); process.on('SIGTERM', bye); setTimeout(bye, 30 * 60000);
