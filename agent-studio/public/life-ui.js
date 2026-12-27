// 辦公室日常的介面：劇情按鈕、待辦、日常、行事曆、音樂、通知卡、節日。資料來自 /api/life。
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const pad = n => String(n).padStart(2, '0'), dayOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hm = t => new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
const WHO = { dou: '黑糖', hu: '阿虎', lu: '鹿鹿', lin: '鱗鱗', lan: '藍藍', yun: '雲雲', wa: '青青', pi: '琵琵', bi: '小鼻' };

// 今天該布置什麼節日（農曆節日用瀏覽器內建的農曆換算）
export function festivalOf(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' }).formatToParts(d).map(x => [x.type, x.value]));
  const lm = /bis/.test(p.month) ? 0 : parseInt(p.month), ld = parseInt(p.day), m = d.getMonth() + 1, a = d.getDate();
  if ((lm === 12 && ld >= 20) || (lm === 1 && ld <= 9)) return 'lunar'; if (lm === 1 && ld <= 15) return 'lantern';
  if (lm === 5 && ld <= 5) return 'dragon'; if (lm === 8 && ld >= 9 && ld <= 15) return 'moon';
  if (m === 12 && a >= 10 && a <= 26) return 'xmas'; if ((m === 12 && a >= 27) || (m === 1 && a <= 3)) return 'newyear';
  if (m === 2 && a >= 10 && a <= 14) return 'valentine'; if (m === 4 && a <= 5) return 'children'; if (m === 10 && a >= 5 && a <= 10) return 'national'; if (m === 10 && a >= 20) return 'halloween';
  return null;
}
// YouTube Music 沒有嵌入播放器，但歌曲和公開歌單的 ID 跟 YouTube 共用
export function embedOf(url) {
  try { const u = new URL(url), v = u.searchParams.get('v'), l = u.searchParams.get('list'); return 'https://www.youtube.com/embed/' + (v ? v + (l ? '?list=' + l : '') : 'videoseries?list=' + l); } catch { return ''; }
}

export function startLife(office, openPane) {
  let L = null, news = [], keys = {}, calM = new Date(), seen = Math.max(+localStorage.getItem('as-note') || 0, Date.now() - 10 * 60000), musicUrl = null;
  const crew = office && office.crew;
  const changed = (k, v) => { const j = JSON.stringify(v); if (keys[k] === j) return false; keys[k] = j; return true; };
  const link = (text, url) => { const a = el('a', '', text); if (/^https:\/\//.test(url)) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; };
  const btn = (cls, text, fn, label) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; if (label) b.setAttribute('aria-label', label); return b; };

  async function op(body, errAt) {
    try { const r = await fetch('/api/life', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error || '沒有成功'); if (errAt) errAt.textContent = ''; L = j; draw(); return true; }
    catch (e) { const m = e instanceof TypeError ? '連不到伺服器' : e.message; if (errAt) errAt.textContent = m; else card({ title: '沒有成功', body: m, t: Date.now() }); return false; }
  }
  async function poll() { try { const r = await fetch('/api/life', { cache: 'no-store' }); if (r.ok) { L = await r.json(); draw(); } } catch {} }

  // ---------- 劇情按鈕 ----------
  const dock = $('dock');
  if (!crew) dock.hidden = true;
  else {
    const show = m => dock.querySelectorAll('button[data-m]').forEach(b => { const boss = b.dataset.m === 'greet', on = boss ? crew.bossIn : b.dataset.m === m; b.setAttribute('aria-pressed', on); if (boss) b.textContent = on ? '老闆離開' : '老闆來了'; });
    dock.querySelectorAll('button[data-m]').forEach(b => b.onclick = () => { const m = b.dataset.m; if (m === 'greet' && crew.bossIn) crew.leave(); else crew.mode = m; });
    $('mischief').onclick = () => { crew.mischief(); };
    crew.onMode = show; show('auto');
    const fest = () => crew.decorate(new URLSearchParams(location.search).get('fest') || festivalOf()); fest(); setInterval(fest, 10 * 60000);
  }
  // 沒有 Claude 寫的閒聊時，直接聊今天的新聞標題（不扣 token）
  function feedCrew() {
    if (!crew) return; const fresh = L && L.chat && Date.now() - L.chat.at < 36 * 36e5, ks = ['lan', 'lu', 'pi', 'hu', 'yun', 'lin', 'wa', 'bi'];
    const plain = news.slice(0, 6).flatMap((n, i) => [{ who: ks[i % 8], text: '你們有看到嗎？「' + n.title.slice(0, 44) + '」' }, { who: ks[(i + 1) % 8], text: ['真的假的，我等等去看', '出處是' + n.source + '，可以點新聞面板看原文', '休息時間聊這個剛好', '喔，這則我早上有看到'][i % 4] }]);
    crew.setData({ todos: L ? L.todos.filter(t => !t.doneAt) : [], lines: fresh ? L.chat.lines : plain });
  }

  // ---------- 通知卡 ----------
  function card(n) {
    const c = el('div', 'card ' + (n.kind || '')); c.append(el('b', '', n.title), el('p', '', n.body)); const row = el('div', 'row'), close = () => c.remove();
    if (n.todo) row.append(btn('mini go', '打勾', () => { op({ op: 'todo.done', id: n.todo, done: true }); close(); }));
    if (n.kind === 'water') row.append(btn('mini go', '喝了一杯', () => { op({ op: 'water.add' }); close(); }));
    if (n.kind === 'off') row.append(btn('mini go', '看結算', () => { openPane('day'); close(); }));
    if (n.kind === 'ask') row.append(btn('mini go', '看回覆', () => { openPane('todo'); close(); }));
    if (n.kind === 'brief') row.append(btn('mini go', '看晨報', () => { openPane('day'); close(); }));
    row.append(btn('mini', '關閉', close)); c.append(row); $('cards').prepend(c); while ($('cards').children.length > 4) $('cards').lastChild.remove();
    if (!n.todo) setTimeout(close, 20000);
  }
  function fresh() {
    const list = L.notes.filter(n => n.t > seen); if (!list.length) return; seen = Math.max(...list.map(n => n.t)); localStorage.setItem('as-note', seen);
    list.forEach(n => { card(n); if (crew && WHO[n.who]) office.tell(n.who, { lunch: '吃飯囉！', water: '該喝水了', due: '這件還沒打勾喔', off: '準備下班囉', focus: '專注完成！', ask: '老闆，交辦處理好了' }[n.kind] || n.title, 5000); if (n.kind === 'snack' && crew) crew.mode = 'snack'; if (n.kind === 'lunch' && crew) crew.mode = 'rest'; });
  }

  // ---------- 待辦與交辦 ----------
  function todoRow(t) {
    const li = el('li', t.doneAt ? 'done' : ''), lab = el('label'), c = el('input'); c.type = 'checkbox'; c.checked = !!t.doneAt; c.onchange = () => op({ op: 'todo.done', id: t.id, done: c.checked });
    const late = !t.doneAt && (t.day < L.today || (t.day === L.today && t.due && t.due <= hm(Date.now()))), when = [t.day !== L.today ? t.day.slice(5).replace('-', '/') : '', t.due].filter(Boolean).join(' ');
    const tx = el('span', 'tx', t.text); tx.append(el('small', late ? 'late' : '', WHO[t.who] + (when ? '・' + when : '') + (late ? '・時間到了' : '') + (t.src === 'daily' ? '・Claude 排的' : t.src === 'ask' ? '・交辦' : '')));
    lab.append(c, tx); li.append(lab, btn('x', '✕', () => op({ op: 'todo.del', id: t.id }), '刪除 ' + t.text)); return li;
  }
  function drawTodos() {
    if (!changed('todos', [L.todos, L.today, hm(Date.now())])) return; const open = L.todos.filter(t => !t.doneAt).sort((a, b) => (a.day + (a.due || '99')).localeCompare(b.day + (b.due || '99'))), done = L.todos.filter(t => t.doneAt && dayOf(new Date(t.doneAt)) === L.today).reverse();
    const f = document.activeElement?.closest?.('#todoList'); if (f) keys.todos = '';
    $('todoCount').textContent = open.length ? '還有 ' + open.length + ' 件' : ''; $('todoList').replaceChildren(...(open.length ? open.map(todoRow) : [el('li', 'empty', '沒有待辦，寫一件交給員工吧')])); $('doneList').replaceChildren(...done.map(todoRow)); $('doneBox').hidden = !done.length; $('doneSum').textContent = '今天打勾 ' + done.length + ' 件';
  }
  function drawAsks() {
    $('askBusy').textContent = L.busy ? 'Claude 正在' + L.busy + '…' : ''; if (!changed('asks', L.asks)) return;
    $('askList').replaceChildren(...L.asks.slice(-5).reverse().map(a => { const li = el('li'); li.append(el('b', '', a.text)); const p = el('p', a.error ? 'err' : ''); if (!a.doneAt) p.textContent = '處理中，查資料可能要一兩分鐘'; else if (a.error) p.textContent = '沒完成：' + a.error; else String(a.reply).split(/(https:\/\/[^\s）)」，。、]+)/).forEach(x => p.append(/^https:/.test(x) ? link(new URL(x).hostname, x) : x)); li.append(p); if (a.made) li.append(el('small', '', '排了 ' + a.made + ' 個提醒或行程')); return li; }));
  }
  $('todoForm').onsubmit = async e => { e.preventDefault(); if (await op({ op: 'todo.add', text: $('todoIn').value, who: $('todoWho').value, due: $('todoDue').value }, $('todoErr'))) $('todoIn').value = ''; };
  $('askForm').onsubmit = async e => { e.preventDefault(); if (await op({ op: 'ask', text: $('askIn').value }, $('askErr'))) $('askIn').value = ''; };

  // ---------- 日常 ----------
  function drawBrief() {
    if (!changed('brief', [L.brief, L.today, L.busy])) return; const b = L.brief, box = $('brief'); box.textContent = ''; const old = !b || b.day !== L.today;
    $('briefAt').textContent = old ? '' : hm(b.at) + (b.by === 'claude' ? ' Claude 整理' : ' 簡易版'); $('briefGo').disabled = !!L.busy; $('briefGo').textContent = L.busy ? '整理中…' : '現在整理一次';
    if (old) return box.append(el('p', 'empty', '今天的簡報還沒整理。每天 ' + L.settings.briefAt + ' 自動做一次。'));
    [['天氣', b.weather], ['行程', b.schedule], ['要帶', b.bring.join('、') || '沒有特別要帶的']].forEach(([k, v]) => { const d = el('div', 'kv'); d.append(el('b', '', k), el('span', '', v)); box.append(d); }); if (b.why) box.append(el('p', 'note', 'Claude 沒跑成功，先用簡易版：' + b.why));
  }
  function drawWater() {
    const l = L.water[L.today] || [], g = L.settings.waterGoal; if (!changed('water', [l, g])) return; const c = $('cups'); c.textContent = ''; for (let i = 0; i < Math.max(g, l.length); i++) c.append(el('i', i < l.length ? 'on' : '')); c.setAttribute('aria-label', '喝了 ' + l.length + ' 杯，目標 ' + g + ' 杯');
    $('waterN').textContent = l.length + ' / ' + g + ' 杯'; $('waterLog').textContent = l.length ? '打卡：' + l.map(hm).join('、') : '今天還沒打卡'; $('waterUndo').hidden = !l.length;
  }
  $('waterAdd').onclick = () => op({ op: 'water.add' }); $('waterUndo').onclick = () => op({ op: 'water.undo' }); $('briefGo').onclick = () => op({ op: 'daily' });
  function drawFocus() { if (!L) return; const f = L.focus, s = f ? Math.max(0, Math.ceil((f.end - Date.now()) / 1000)) : 1500; $('focusT').textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60); $('focusGo').textContent = f ? '停止' : '開始專注'; $('focusN').textContent = L.focusCount ? '今天完成 ' + L.focusCount + ' 次' : ''; $('focusBar').style.width = f ? (1 - s / 1500) * 100 + '%' : '0'; }
  $('focusGo').onclick = async () => { const on = !L || !L.focus; await op({ op: on ? 'focus.start' : 'focus.stop' }); if (crew) crew.mode = on ? 'work' : 'auto'; drawFocus(); }; setInterval(drawFocus, 1000);
  function drawSum() { const s = L.summary; if (!changed('sum', s)) return; $('sumText').textContent = '打勾 ' + s.done.length + ' 件，喝水 ' + s.water + ' 杯' + (s.left ? '，還有 ' + s.left + ' 件沒做完' : ''); $('sumList').replaceChildren(...s.done.map(t => el('li', '', t.text + '（' + WHO[t.who] + '）'))); }
  const SET = ['briefAt', 'workAt', 'lunchAt', 'snackAt', 'offAt', 'waterEvery', 'waterGoal', 'push', 'daily'];
  function drawSettings() { if ($('setForm').contains(document.activeElement)) return; for (const k of SET) { const i = $('s-' + k); if (i.type === 'checkbox') i.checked = L.settings[k]; else i.value = L.settings[k]; } }
  $('setForm').onchange = e => { const i = e.target, k = i.id.slice(2); op({ op: 'settings', [k]: i.type === 'checkbox' ? i.checked : i.type === 'number' ? parseInt(i.value) : i.value }); }; $('setForm').onsubmit = e => e.preventDefault();
  $('pushTest').onclick = () => op({ op: 'push.test' });

  // ---------- 音樂 ----------
  function drawMusic() { if (L.music === musicUrl) return; musicUrl = L.music; const b = $('player'); b.textContent = ''; $('musicOpen').hidden = !musicUrl; if (!musicUrl) return; $('musicOpen').href = musicUrl; const f = el('iframe'); f.title = 'YouTube 播放器'; f.allow = 'autoplay; encrypted-media; picture-in-picture'; f.referrerPolicy = 'strict-origin-when-cross-origin'; f.src = embedOf(musicUrl); b.append(f); }
  $('musicForm').onsubmit = async e => { e.preventDefault(); if (await op({ op: 'music', url: $('musicIn').value }, $('musicErr'))) $('musicIn').value = ''; };

  // ---------- 行事曆 ----------
  let calSel = null;
  function drawCal() {
    if (!L) return; const y = calM.getFullYear(), m = calM.getMonth(), g = $('calGrid'); $('calT').textContent = y + ' 年 ' + (m + 1) + ' 月'; g.textContent = ''; calSel = calSel || L.today;
    '日一二三四五六'.split('').forEach(x => g.append(el('span', 'wk', x))); for (let i = 0; i < new Date(y, m, 1).getDay(); i++) g.append(el('span'));
    for (let i = 1; i <= new Date(y, m + 1, 0).getDate(); i++) { const d = new Date(y, m, i), k = dayOf(d), h = L.holidays[k], off = h ? !!h[1] : [0, 6].includes(d.getDay()), ev = L.events.filter(e => e.day === k); const b = btn('day' + (off ? ' off' : '') + (k === L.today ? ' today' : '') + (k === calSel ? ' sel' : ''), '', () => { calSel = k; $('evDay').value = k; drawCal(); }, (m + 1) + ' 月 ' + i + ' 日' + (h && h[0] ? ' ' + h[0] : '') + (ev.length ? '，' + ev.length + ' 個行程' : '')); b.append(el('b', '', i), el('small', '', h ? h[0] || (h[1] ? '放假' : '補班') : '')); if (ev.length) b.append(el('i')); g.append(b); }
    const items = [...L.events.filter(e => e.day === calSel).sort((a, b) => a.time.localeCompare(b.time)).map(e => { const li = el('li'); li.append(el('span', '', (e.time ? e.time + '　' : '') + e.text), btn('x', '✕', async () => { await op({ op: 'event.del', id: e.id }); }, '刪除 ' + e.text)); return li; }), ...L.todos.filter(t => t.day === calSel && !t.doneAt).map(t => el('li', '', '待辦：' + (t.due ? t.due + ' ' : '') + t.text))];
    const h = L.holidays[calSel]; $('calDay').textContent = calSel.slice(5).replace('-', '/') + (h && h[0] ? '　' + h[0] : ''); $('calList').replaceChildren(...(items.length ? items : [el('li', 'empty', '這天沒有行程')]));
  }
  function openCal() { calM = new Date(); calSel = null; drawCal(); $('evDay').value = L ? L.today : ''; $('cal').showModal(); }
  $('openCal').onclick = openCal; $('calClose').onclick = () => $('cal').close(); $('calPrev').onclick = () => { calM = new Date(calM.getFullYear(), calM.getMonth() - 1, 1); drawCal(); }; $('calNext').onclick = () => { calM = new Date(calM.getFullYear(), calM.getMonth() + 1, 1); drawCal(); };
  $('cal').addEventListener('click', e => { if (e.target === $('cal')) $('cal').close(); });
  $('evForm').onsubmit = async e => { e.preventDefault(); if (await op({ op: 'event.add', day: $('evDay').value, time: $('evTime').value, text: $('evIn').value }, $('evErr'))) { calSel = $('evDay').value; calM = new Date(calSel + 'T00:00'); $('evIn').value = ''; drawCal(); } };

  function drawChat() { if (!changed('chat', L.chat)) return; const c = L.chat; $('crewChatBox').hidden = !c; if (c) $('crewChat').replaceChildren(...c.lines.map(x => { const li = el('li'); li.append(el('b', '', WHO[x.who] + '：'), x.text); if (x.link) li.append(' ', link('看新聞', x.link)); return li; })); }
  function draw() {
    drawTodos(); drawAsks(); drawBrief(); drawWater(); drawFocus(); drawSum(); drawSettings(); drawMusic(); drawChat(); feedCrew(); fresh();
    if (changed('cal', [L.events, L.holidays, L.today, L.todos])) { const o = {}; for (const [k, h] of Object.entries(L.holidays)) o[k] = { off: !!h[1] }; for (const e of L.events) (o[e.day] = o[e.day] || {}).ev = 1; office && office.setCalendar(o); if ($('cal').open) drawCal(); }
  }
  poll(); setInterval(poll, 8000);
  return { openCal, water: () => op({ op: 'water.add' }), setNews(items) { news = items || []; feedCrew(); }, refresh: poll };
}
