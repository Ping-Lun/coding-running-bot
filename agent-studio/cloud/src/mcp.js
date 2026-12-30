// 「辦公室」連接器：給手機、網頁版的 Claude 和 Claude Duet 回報進度用（MCP，Streamable HTTP，不留連線）
// 只有一個工具，只能送進度，不能讀待辦、行程或任務，也不能叫電腦做事
export const LIVE = 30 * 60000, AFTER = 10 * 60000;   // 30 分鐘沒消息就當作結束，做完 10 分鐘後消失
const KIND = { research: ['searching'], web: ['web'], reading: ['reading'], writing: ['working', 'writing'], coding: ['editing'], design: ['working', 'styling'], running: ['running'], checking: ['working', 'testing'], planning: ['planning'], sending: ['publishing'], other: ['working'] };
const FROM = { chat: 'Claude App', duet: 'Claude Duet', other: 'Claude' };
const text = (s, n) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n) : '';

export const TOOL = {
  name: 'report_progress', title: '回報進度到 AI 辦公室',
  description: "Show the user's current task in their private 3D office page. Call it when a multi-step task starts, when it moves to a new step, when it needs the user, and when it is done. Keep the same task_id for the whole task. Skip it for quick one-answer questions. Never put passwords, keys, or private details of other people in any field. It only displays progress: it returns no user data.",
  inputSchema: { type: 'object', additionalProperties: false, required: ['task_id', 'task', 'status', 'now'], properties: {
    task_id: { type: 'string', description: 'Short id you make up for this task, for example trip-plan-0412. Letters, digits, - and _.', maxLength: 40, pattern: '^[A-Za-z0-9_-]+$' },
    task: { type: 'string', description: "What the user asked for, in the user's language, under 60 characters.", maxLength: 120 },
    status: { type: 'string', enum: ['working', 'waiting', 'done'], description: 'waiting = needs an answer or approval from the user.' },
    now: { type: 'string', description: "What is happening right now, in the user's language, under 40 characters.", maxLength: 120 },
    kind: { type: 'string', enum: Object.keys(KIND), description: 'Kind of work now. It picks which staff member works on it.' },
    steps: { type: 'array', maxItems: 12, description: 'The whole plan in order, if there is one.', items: { type: 'object', additionalProperties: false, required: ['text', 'status'], properties: { text: { type: 'string', maxLength: 80 }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } } } },
    source: { type: 'string', enum: Object.keys(FROM), description: 'chat = Claude app or claude.ai, duet = Claude Duet.' } } },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const INFO = 'This connector shows progress of multi-step tasks in the user\'s own office page. When a task takes several steps, call report_progress at the start, at each new step, and at the end with status done.';

// 把回報轉成辦公室看得懂的任務
export function report(list, a, now) {
  if (!a || typeof a !== 'object') throw new Error('arguments must be an object');
  const id = text(a.task_id, 40), task = text(a.task, 120), action = text(a.now, 120); if (!/^[\w-]{1,40}$/.test(id)) throw new Error('task_id must be 1-40 letters, digits, - or _'); if (!task || !action) throw new Error('task and now are required');
  if (!['working', 'waiting', 'done'].includes(a.status)) throw new Error('status must be working, waiting or done');
  const key = 'cloud-' + id, old = list.find(s => s.id === key && s.until > now), kind = Object.hasOwn(KIND, a.kind) ? KIND[a.kind] : KIND.other, done = a.status === 'done';
  let plan = Array.isArray(a.steps) ? a.steps.slice(0, 12).map(p => ({ content: text(p && p.text, 80), status: ['in_progress', 'completed'].includes(p && p.status) ? p.status : 'pending' })).filter(p => p.content) : old ? old.plan : [];
  if (done) plan = plan.map(p => ({ ...p, status: 'completed' }));
  const phase = done ? 'done' : a.status === 'waiting' ? 'waiting' : kind[0], start = old && old.phase !== 'done' ? old.taskStartedAt : now;
  const s = { id: key, remote: true, project: Object.hasOwn(FROM, a.source) ? FROM[a.source] : FROM.other, task, intro: '', phase, action, plan, tools: (old ? old.tools : 0) + 1, files: [], startedAt: start, taskStartedAt: start, updatedAt: now, until: now + (done ? AFTER : LIVE) };
  if (a.status === 'working' && kind[1]) s.job = kind[1];
  return [s, ...list.filter(x => x.id !== key && x.until > now)].slice(0, 12);
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
// send(args) 負責存檔；回傳 null 代表是通知，不用回答
export async function rpc(m, send) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  if (m.id === undefined || m.id === null) return null;
  const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), bad = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } }), p = m.params || {};
  if (m.method === 'initialize') return ok({ protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'ai-office', title: 'AI 辦公室', version: '1.0.0' }, instructions: INFO });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: [TOOL] });
  if (m.method === 'tools/call') {
    if (p.name !== TOOL.name) return bad(-32602, 'Unknown tool');
    const say = (t, isError) => ok({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });
    try { await send(p.arguments); return say('Shown in the office.'); } catch (e) { return say(String(e.message).slice(0, 200), true); }
  }
  return bad(-32601, 'Method not found');
}
