// 手機送來的操作：檢查內容，並疊在電腦最後一次送來的資料上。電腦才是正本，這裡只負責「還沒同步的部分先看得到」
const WHO = ['dou', 'hu', 'lu', 'lin', 'lan', 'yun', 'wa', 'pi', 'bi'];
export const dayOf = t => new Date(t + 8 * 36e5).toISOString().slice(0, 10);   // 台灣時間
const text = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
const hm = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '', day = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) ? s : '';
const id = s => { if (typeof s !== 'string' || !/^[\w-]{1,60}$/.test(s)) throw new Error('編號不對'); return s; };

// 只有這些操作能從雲端進來。交辦、晨報、設定不在內：雲端帳號就算被盜，也不能叫電腦執行 Claude
const CLEAN = {
  'todo.add': (b, at, uid) => { const t = text(b.text, 120); if (!t) throw new Error('要寫內容'); return { id: 'c' + uid, text: t, who: WHO.includes(b.who) ? b.who : 'dou', due: hm(b.due), day: day(b.day) || dayOf(at) }; },
  'todo.done': b => ({ id: id(b.id), done: !!b.done }), 'todo.del': b => ({ id: id(b.id) }),
  'event.add': (b, at, uid) => { const t = text(b.text, 80), d = day(b.day); if (!t || !d) throw new Error('要有日期和內容'); return { id: 'c' + uid, text: t, day: d, time: hm(b.time) }; },
  'event.del': b => ({ id: id(b.id) }), 'water.add': (b, at) => ({ day: dayOf(at) }), 'water.undo': (b, at) => ({ day: dayOf(at) }), 'focus.start': () => ({}), 'focus.stop': () => ({}),
};
export function clean(b, at, uid) {
  if (!b || !Object.hasOwn(CLEAN, b.op)) throw new Error('雲端版還不能做這個，請在電腦上操作');
  return { op: b.op, uid, at, ...CLEAN[b.op](b, at, uid) };
}
export function overlay(life, ops, now) {
  const S = structuredClone(life || {}); for (const k of ['todos', 'events', 'notes', 'asks']) S[k] ||= []; S.water ||= {}; S.settings ||= { waterGoal: 8 }; S.holidays ||= {};
  for (const o of ops) {
    if (o.op === 'todo.add' && !S.todos.some(t => t.id === o.id)) S.todos.push({ id: o.id, who: o.who, text: o.text, due: o.due, day: o.day, src: 'me', at: o.at });
    if (o.op === 'todo.done') { const t = S.todos.find(x => x.id === o.id); if (t) { if (o.done) t.doneAt = o.at; else delete t.doneAt; } }
    if (o.op === 'todo.del') S.todos = S.todos.filter(x => x.id !== o.id);
    if (o.op === 'event.add' && !S.events.some(e => e.id === o.id)) S.events.push({ id: o.id, day: o.day, time: o.time, text: o.text });
    if (o.op === 'event.del') S.events = S.events.filter(x => x.id !== o.id);
    if (o.op === 'water.add') (S.water[o.day] ||= []).push(o.at);
    if (o.op === 'water.undo') (S.water[o.day] || []).pop();
    if (o.op === 'focus.start') S.focus = { start: o.at, end: o.at + 25 * 60000 };
    if (o.op === 'focus.stop') S.focus = null;
  }
  if (S.focus && now >= S.focus.end) S.focus = null;
  const d = dayOf(now), done = S.todos.filter(t => t.doneAt && dayOf(t.doneAt) === d);   // 電腦關著也會換日，所以每次重算
  if (S.today !== d) S.focusCount = 0; S.today = d;
  S.summary = { done: done.map(t => ({ who: t.who, text: t.text })), left: S.todos.filter(t => !t.doneAt && t.day <= d).length, water: (S.water[d] || []).length };
  return S;
}
