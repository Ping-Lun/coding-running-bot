// 辦公室的日常劇情：上工、開會、休息、老闆來了、悄悄話、下午茶、貓咪、節日布置。全部在頁面裡跑，不扣 token。
// office.js 負責畫面與 Claude 的即時狀態；Claude 真的在工作時，負責的員工一定回座位，其他人照劇情走。
const TAU = Math.PI * 2, pick = a => a[Math.floor(Math.random() * a.length)], rand = (a, b) => a + Math.random() * (b - a);
const DESK = ['hu', 'lu', 'lin', 'lan', 'yun', 'wa', 'pi', 'bi'], STAFF = ['dou', ...DESK];
export const SIZE = .64;   // 人物、貓、小幫手的大小；調小辦公室看起來就更大
// 房間格局：左後會議室、左前沙發區、中間三排長桌、右後懶骨頭區、右前吧台。只有後面和左邊有牆
export const ROOM = { x: 12, back: -8, front: 8.6 };
export const ROWS = [-4.6, -1.2, 2.2], COLS = [-.6, 1.8, 4.2], BENCH = { x: 2.3, w: 8.2, d: 1.2 }, TABLE = [-7.8, -5.3], NEST = [9.7, -3.3];
// 座位：第一排找資料和機房、第二排寫程式和檢查、第三排畫面和文件
const SEAT = { lu: [0, 0], lin: [1, 0], lan: [2, 0], hu: [0, 1], wa: [1, 1], bi: [2, 1], yun: [0, 2], pi: [1, 2] };
export const HOME = Object.fromEntries(Object.entries(SEAT).map(([k, [c, w]]) => [k, [COLS[c], ROWS[w] - 1.15, 0]]));
// 去找某位同事時站的地方：靠走道的站旁邊，中間的隔著桌子
export const BESIDE = Object.fromEntries(Object.entries(SEAT).map(([k, [c]]) => [k, c === 1 ? [HOME[k][0], HOME[k][1] + 2.3] : [c ? 6.95 : -2.65, HOME[k][1] + .3]]));
// 走路要繞開的東西 [x1, z1, x2, z2]
const BLOCK = [...ROWS.map(z => [BENCH.x - BENCH.w / 2, z - BENCH.d / 2, BENCH.x + BENCH.w / 2, z + BENCH.d / 2]), [-10.2, -6.05, -5.4, -4.55], [-3.56, -8, -3.44, -2.6], [-12, -2.66, -5.9, -2.54], [-4, -2.66, -3.44, -2.54],
  [-11.9, -.5, -10.2, 2.9], [-8.5, .5, -7.1, 1.9], [-8.5, -1.5, -7.1, -.3], [-6.0, .4, -4.8, 1.6], [7.1, -.8, 11.9, -.2], [7.4, 1.55, 11.9, 2.45], [7.2, 5.0, 11.0, 6.2], [6.3, -8, 7.5, -6.9], [-2.8, -8, -1.8, -7], [-12, 4.2, -11.2, 7.4], [-9.7, 7.0, -7.1, 8.0], [-5.3, 6.5, -3.5, 7.8], [9.4, -3.6, 10, -3]];
const ring = (ks, f) => Object.fromEntries(ks.map((k, i) => [k, f(i, ks.length)]));
const COFFEE = [8.6, .75], WATER = [-1.3, -6.7], DOOR = [5.6, 7.9], OPEN = [1, 5.7];
// 休息時分兩群：五個人坐懶骨頭，四個人圍著沙發區的茶几
const TEA = [-7.8, 1.2], NESTERS = ['lin', 'bi', 'dou', 'wa', 'lan'];
export const LOUNGE = { ...ring(NESTERS, (i, n) => { const t = i / n * TAU; return [NEST[0] + Math.sin(t) * 1.8, NEST[1] - Math.cos(t) * 1.75]; }), hu: [-9.6, 1.2], lu: [-6.4, 0], yun: [-8.9, 2.6], pi: [-6.7, 2.7] };
const FACE = k => NESTERS.includes(k) ? NEST : TEA;
const MEET = { dou: [-11.1, -5.3], hu: [-10.4, -6.95], lu: [-9.1, -6.95], lin: [-7.8, -6.95], lan: [-6.5, -6.95], yun: [-5.2, -6.95], wa: [-4.5, -5.3], pi: [-9.6, -3.7], bi: [-6.2, -3.7] };
const LINEUP = { dou: [-4.3, 5.6], ...ring(['yun', 'hu', 'wa', 'lu', 'lin', 'pi', 'lan', 'bi'], i => [-3.2 + i * 1.3, 4.2]) };
const CART = ring(['dou', 'lin', 'lan', 'pi', 'bi', '', 'yun', 'wa', 'hu', 'lu'], (i, n) => { const t = i / n * TAU; return [OPEN[0] + Math.sin(t) * 3.6, OPEN[1] - Math.cos(t) * 1.75]; });

// ---------- 找路：把地板切成小格，避開家具走最短的路，再把多餘的轉彎拉直 ----------
const CELL = .4, NX = Math.round(ROOM.x * 2 / CELL), NZ = Math.floor((ROOM.front - ROOM.back) / CELL), at = (i, j) => [-ROOM.x + (i + .5) * CELL, ROOM.back + (j + .5) * CELL];
const free = (x, z, m = .38) => Math.abs(x) < ROOM.x - .35 && z > ROOM.back + .35 && z < ROOM.front - .35 && !BLOCK.some(b => x > b[0] - m && x < b[2] + m && z > b[1] - m && z < b[3] + m);
const OPENED = Array.from({ length: NX * NZ }, (_, n) => free(...at(n % NX, Math.floor(n / NX))));
const clear = ([ax, az], [bx, bz]) => { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / .15); for (let i = 1; i < n; i++) if (!free(ax + (bx - ax) * i / n, az + (bz - az) * i / n)) return false; return true; };
function nearest(x, z) { let best = 0, bd = 1e9; OPENED.forEach((ok, n) => { if (!ok) return; const [a, b] = at(n % NX, Math.floor(n / NX)), d = Math.hypot(a - x, b - z); if (d < bd) { bd = d; best = n; } }); return best; }
export function route(from, to) {
  if (clear(from, to)) return [[...to]];
  const S = nearest(...from), G = nearest(...to), g = new Map([[S, 0]]), came = new Map(), open = new Set([S]), shut = new Set(), [gi, gj] = [G % NX, Math.floor(G / NX)], h = n => Math.hypot(n % NX - gi, Math.floor(n / NX) - gj);
  while (open.size) {
    let c = -1, f = 1e9; for (const n of open) { const v = g.get(n) + h(n); if (v < f) { f = v; c = n; } }
    if (c === G) break; open.delete(c); shut.add(c); const i = c % NX, j = Math.floor(c / NX);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj, n = b * NX + a; if ((!di && !dj) || a < 0 || b < 0 || a >= NX || b >= NZ || !OPENED[n] || shut.has(n) || !OPENED[j * NX + a] || !OPENED[b * NX + i]) continue; const v = g.get(c) + Math.hypot(di, dj); if (v < (g.get(n) ?? 1e9)) { g.set(n, v); came.set(n, c); open.add(n); } }
  }
  if (G !== S && !came.has(G)) return [[...to]];
  const pts = [[...to]]; for (let n = G; n !== undefined; n = came.get(n)) pts.unshift(at(n % NX, Math.floor(n / NX)));
  const out = []; let cur = from, i = 0; while (i < pts.length - 1) { let k = pts.length - 1; while (k > i && !clear(cur, pts[k])) k--; if (k === i && i) k = i + 1; out.push(pts[k]); cur = pts[k]; if (k <= i) i++; else i = k; }
  if (out.at(-1) !== pts.at(-1)) out.push(pts.at(-1)); return out;
}
const PHRASES = {
  dou: ['一步一步來，急不得', '這張單誰接？', '先喝口水再說'], hu: ['在我電腦上是好的', '再改一行就好', '這不是 bug，是特色'],
  lu: ['我記得有資料寫過這個', '出處呢？出處很重要', '書都要放回原位喔'], lin: ['先重開機試試', '機房溫度剛剛好', '備份了嗎？'],
  lan: ['我出去飛一圈', '包裹今天會到', '外面風好大'], yun: ['這個圓角再圓一點', '留白也是設計', '我調了三種藍色'], wa: ['抓到一隻蟲！呱', '這裡點一百次會怎樣？', '再測一次比較安心'],
  pi: ['標點要用全形喔', '這句話可以再短一點', '說明書寫好了'], bi: ['這行是誰寫的？', '我聞到怪怪的味道', '看過了，可以過'], boss: ['大家辛苦了', '這個今天可以好嗎？', '我只是路過看看', '不錯，繼續保持'],
};
const GOSSIP = [['聽說老闆昨天又忘記喝水', '難怪他一直說渴', '噓，小聲一點'], ['年糕剛剛又踩鍵盤了', '還幫我多打了三百個 j', '那段程式居然能跑'], ['今天下午茶會是什麼？', '希望是珍奶', '我投布丁一票'], ['黑糖在懶骨頭上打呼', '我有錄音', '快給我聽'], ['老闆的領帶是不是歪的', '沒人敢跟他說', '你去說，我掩護你']];

export function createCrew(X) {
  const { T, scene, cast, home, put, box, ball, cyl, cap, group, mat, fur, animate, canvasTex, robot, bakeParts, accent, tell } = X;
  const A = {}; let mode = 'auto', since = 0, step = 0, stepAt = 0, now = 0, data = { todos: [], lines: [] }, bossIn = false, bossTouch = -99, groupAt = 60, phraseAt = 12, onMode = () => {}, jobs = {};
  const F = k => k in jobs;   // 這位員工正在替 Claude 做某個任務
  for (const k in cast) { const c = cast[k]; A[k] = { k, c, path: [], look: null, pose: 'stand', until: 0, job: 'work', moving: false };
    const cup = c.items.cup = group(c.armR, [0, -.5, .1]); cyl(cup, .085, .065, .2, '#f3dcc0', [0, 0, 0]); cyl(cup, .09, .09, .03, '#fff7e6', [0, .11, 0]); cyl(cup, .012, .012, .2, '#e8605a', [.02, .18, 0]); cup.rotation.x = 1.4; cup.visible = false; }
  cast.boss.root.visible = false; cast.boss.root.position.set(DOOR[0], 0, DOOR[1]);

  // ---------- 會被劇情用到的東西：懶骨頭、可以被推倒的杯子、水漬、下午茶推車 ----------
  const nest = group(scene); [['lin', '#e2572f'], ['bi', '#3f7fe0'], ['dou', '#f0b93a'], ['wa', '#8a5fd0'], ['lan', '#3f9d5a']].forEach(([k, c]) => { const [x, z] = LOUNGE[k], a = Math.atan2(x - NEST[0], z - NEST[1]);
    ball(nest, .62, fur(c), [x, .24, z], { s: [1.08, .5, 1.08] }); ball(nest, .45, fur(c), [x + Math.sin(a) * .34, .5, z + Math.cos(a) * .34], { s: [1.05, .85, 1.05] }); });
  const MUG = [-.1, .985, -.95], mug = group(scene, MUG); cyl(mug, .085, .075, .16, '#fff3dc', [0, .08, 0]); put(mug, new T.TorusGeometry(.05, .016, 8, 16), mat('#fff3dc'), [.09, .08, 0]); cyl(mug, .07, .07, .01, '#5b3420', [0, .157, 0]);
  const spill = put(scene, new T.CircleGeometry(.45, 28), new T.MeshStandardMaterial({ color: '#6b3f26', transparent: true, opacity: .75, roughness: .2 }), [.3, .035, 0], { r: [-Math.PI / 2, 0, 0], s: [1.2, .8, 1], cast: false }); spill.visible = false;
  const cart = group(scene, [DOOR[0], 0, DOOR[1]]); box(cart, 1.3, .1, .8, '#eda054', [0, .92, 0]); box(cart, 1.2, .08, .72, '#eda054', [0, .42, 0]); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { cyl(cart, .035, .035, .85, '#fff7e6', [a * .55, .5, b * .32]); ball(cart, .09, '#51606e', [a * .55, .09, b * .32]); });
  [-.42, -.14, .14].forEach((x, i) => { cyl(cart, .1, .075, .26, ['#c98f5c', '#e9b9a0', '#b9cf9a'][i], [x, 1.1, .15]); cyl(cart, .012, .012, .24, '#e8605a', [x + .02, 1.3, .15]); }); cyl(cart, .24, .24, .16, '#f6d9a0', [.36, 1.05, -.12]); cyl(cart, .25, .25, .05, '#7a4526', [.36, 1.14, -.12]); ball(cart, .05, '#e8605a', [.36, 1.2, -.12]); for (let i = 0; i < 4; i++) ball(cart, .09, ['#f6a8c0', '#fff3dc', '#b9cf9a', '#f2b632'][i], [-.4 + i * .17, 1.03, -.2]);
  const waiter = robot(accent); cart.add(waiter.root); waiter.root.position.set(0, 0, -.85); cart.visible = false; let cartGo = null;

  // ---------- 貓：年糕（三花） ----------
  const cat = (() => { const root = group(scene, [-.4, 0, 2.2]), b = group(root), W = fur('#fff6e8'), O = fur('#e39a4a'), K = fur('#4a3b36');
    ball(b, .2, W, [0, .32, -.02], { s: [.95, .95, 1.55] }); ball(b, .13, O, [.08, .42, -.14], { s: [1, .7, 1.2] }); ball(b, .1, K, [-.09, .42, .08], { s: [1, .6, 1.1] });
    const head = group(b, [0, .5, .3]); ball(head, .2, W, [0, .06, 0], { s: [1.12, .95, .95] }); ball(head, .13, O, [.1, .15, -.03], { s: [1, .8, 1] }); ball(head, .12, K, [-.11, .15, -.04], { s: [1, .8, 1] });
    [-1, 1].forEach(s => { put(head, new T.ConeGeometry(.075, .15, 4), s > 0 ? O : K, [s * .12, .25, 0], { r: [0, Math.PI / 4, -s * .25] }); ball(head, .032, mat('#241a18', { roughness: .1 }), [s * .08, .07, .17], { s: [.9, 1.25, .5], cast: false }); });
    ball(head, .018, mat('#e58f7c'), [0, .02, .195], { cast: false });
    const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => { const l = group(b, [x * .1, .22, z * .19]); cap(l, .05, .12, W, [0, -.1, 0]); return l; });
    const tail = group(b, [0, .38, -.3]); for (let i = 0; i < 6; i++) ball(tail, .045, i % 2 ? O : K, [0, i * .07, -.03 - Math.sin(i * .5) * .1]); root.scale.setScalar(1.35 * SIZE * 1.1);
    const hit = put(root, new T.SphereGeometry(.45, 8, 6), new T.MeshBasicMaterial({ visible: false }), [0, .35, 0], { cast: false }); hit.userData.key = 'cat';
    return { root, b, head, legs, tail, hit, path: [], y: 0, act: 'sit', until: 6, next: null, run: false, at: 0 }; })();

  bakeParts(nest); bakeParts(cart); bakeParts(cat.root);

  // ---------- 走路 ----------
  let rescue = null;   // 正在收拾貓咪闖的禍的人，劇情先別叫他
  function go(a, x, z, look, pose, fast) {
    if (rescue === a.k && pose !== 'mop' && pose !== 'scold') return;
    if (a.dx !== x || a.dz !== z) { const p = a.c.root.position; a.path = route([p.x, p.z], [x, z]); a.dx = x; a.dz = z; }
    a.look = look; a.pose = pose; a.fast = fast;
  }
  const turn = (o, f, k) => { let r = (f - o.rotation.y) % TAU; if (r > Math.PI) r -= TAU; if (r < -Math.PI) r += TAU; o.rotation.y += r * k; };
  function walk(a, dt) {
    const p = a.c.root.position; a.moving = a.path.length > 0; if (!a.moving) return;
    let [x, z] = a.path[0], dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); const v = a.fast ? 4.6 : 2.6;
    if (d < v * dt + .03) { p.x = x; p.z = z; a.path.shift(); a.moving = a.path.length > 0; return; }
    let ux = dx / d, uz = dz / d;
    // 繞開其他人
    const dodge = (ox, oz, r) => { const ex = p.x - ox, ez = p.z - oz, e = Math.hypot(ex, ez); if (e < r && e > .01 && Math.hypot(x - ox, z - oz) > r * .8) { const s = ex * uz - ez * ux > 0 ? 1 : -1, w = (r - e) / r * 1.8; ux += (ex / e * .6 + s * uz) * w; uz += (ez / e * .6 - s * ux) * w; } };
    for (const o in A) if (o !== a.k && A[o].c.root.visible) dodge(A[o].c.root.position.x, A[o].c.root.position.z, .7);
    if (free(p.x, p.z, .2) && !free(p.x + ux * .25, p.z + uz * .25, .2)) { ux = dx / d; uz = dz / d; }   // 閃人的時候別撞進家具
    const n = Math.hypot(ux, uz) || 1; p.x += ux / n * v * dt; p.z += uz / n * v * dt; turn(a.c.root, Math.atan2(ux, uz), 1 - Math.exp(-10 * dt));
  }
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), bossPos = cast.boss.root.position, bossNear = (p, r) => bossIn && near(p, bossPos) < r;
  const desk = (k, fast) => { if (k === 'dou') go(A.dou, ...LOUNGE.dou, NEST, 'sleep', fast); else go(A[k], home[k][0], home[k][1], [home[k][0], 9], { hu: 'type', lu: 'read', lin: 'type', lan: 'type' }[k] || 'type', fast); };
  const say = (k, t, ms = 3800) => tell(k, t, ms);
  const set = m => { mode = m; since = now; step = 0; stepAt = now; if (m !== 'snack' && cart.visible) cartGo = 'out'; for (const k in A) A[k].until = now + rand(3, 40); onMode(m); };
  const arrived = ks => ks.every(k => F(k) || (!A[k].path.length));

  // ---------- 劇情 ----------
  let gang = [], talk = [];
  const SCENES = {
    work() { DESK.forEach(k => desk(k)); dousRound(); },
    auto() {
      for (const k of STAFF) { const a = A[k]; if (gang.includes(k) || F(k)) continue;
        if (now > a.until) { if (a.job === 'work') { a.job = pick(k === 'dou' ? ['round', 'round', 'coffee', 'lounge'] : ['coffee', 'water', 'lounge', 'visit', 'work']); a.until = now + rand(14, 24); if (a.job === 'coffee' && Math.random() < .5) say(k, '我去倒杯咖啡', 2600); if (a.job === 'water') say(k, '喝水喝水', 2400); a.pal = pick(DESK.filter(x => x !== k)); }
          else { a.job = 'work'; a.until = now + rand(35, 80); } }
        const same = STAFF.findIndex(o => o !== k && A[o].job === a.job && STAFF.indexOf(o) < STAFF.indexOf(k) && A[o].until > now) >= 0;
        if (a.job === 'work' || (same && a.job !== 'lounge' && a.job !== 'round')) desk(k);
        else if (a.job === 'coffee') go(a, ...COFFEE, [8.6, 9], 'drink'); else if (a.job === 'water') go(a, ...WATER, [-2.3, 0], 'drink'); else if (a.job === 'lounge') go(a, ...LOUNGE[k], FACE(k), 'sit');
        else if (a.job === 'visit') go(a, BESIDE[a.pal][0], BESIDE[a.pal][1] + (BESIDE[a.pal][0] === home[a.pal][0] ? 0 : .7), home[a.pal], 'talk'); else dousRound(); }
      if (now > groupAt && !gang.length) { gang = [...DESK].filter(k => !F(k)).sort(() => Math.random() - .5).slice(0, 3); talk = pick(GOSSIP); step = 0; stepAt = now; gang.spot = [[-1.5, 5.4], [2.4, 6.2], [-6.4, 3.9], [4.9, 5.2]].sort((p, q) => bossIn ? Math.hypot(q[0] - bossPos.x, q[1] - bossPos.z) - Math.hypot(p[0] - bossPos.x, p[1] - bossPos.z) : Math.random() - .5)[0]; }
      if (gang.length) whisper(() => { gang = []; groupAt = now + rand(70, 130); });
    },
    gossip() { if (!gang.length) { gang = DESK.filter(k => !F(k)).sort(() => Math.random() - .5).slice(0, 4); talk = [...pick(GOSSIP), ...pick(GOSSIP)]; gang.spot = bossIn && bossPos.x < 0 ? [3.4, 5.8] : [-1.2, 5.6]; } desk('dou'); whisper(() => { gang = []; groupAt = now + 90; set('auto'); }); },
    meet() {
      STAFF.forEach(k => go(A[k], ...MEET[k], TABLE, talk.who === k ? 'talk' : 'listen')); if (bossIn) go(A.boss, -7.9, -3.7, TABLE, 'listen');
      if (step === 0) { talk = []; if ((arrived(STAFF) && now - since > 1) || now - since > 16) { step = 1; stepAt = now; let idle = 0; talk = STAFF.filter(k => !F(k)).flatMap(k => { const l = data.todos.filter(t => t.who === k).slice(-2); return l.length ? l.map((t, i) => [k, (i ? '還有「' : '我這邊還沒做完的是「') + t.text + '」']) : idle++ < 2 ? [[k, pick(['我手上的都打勾了', '目前沒有待辦，可以接新的'])]] : []; }); talk.unshift(['dou', '開會囉，每人報告最近兩件']); talk.push(['dou', '好，散會，各自加油']); talk.i = 0; } }
      else if (now >= stepAt) { if (talk.i >= talk.length) return set('auto'); const [k, t] = talk[talk.i++]; talk.who = k; say(k, t, 3900); stepAt = now + 4.1; }
    },
    rest() {
      STAFF.forEach(k => go(A[k], ...LOUNGE[k], FACE(k), 'sit')); if (now - since > 240) return set('auto');
      if (now - since > 5 && now >= stepAt) { const l = data.lines; if (l.length) { const c = l[step++ % l.length]; if (!F(c.who)) say(c.who, c.text, 4600); } stepAt = now + 4.9; }
    },
    greet() {
      STAFF.forEach(k => go(A[k], ...LINEUP[k], step ? [bossPos.x, bossPos.z] : [1, 12], step === 1 ? 'bow' : 'stand', true));
      if (step === 0 && ((arrived(STAFF) && now - since > .5) || now - since > 8)) { enter(); go(A.boss, .9, 7.3, [1, 0], 'stand'); step = 1; stepAt = now + 1.2; talk = []; }
      if (step === 1 && now > stepAt && !talk.length) { talk = [1]; STAFF.forEach(k => !F(k) && say(k, k === 'dou' ? '老闆好！今天一切順利' : '老闆好！', 2800)); }
      if (step === 1 && !A.boss.path.length && now > stepAt + 1.5) { step = 2; stepAt = now + 4.5; say('boss', pick(PHRASES.boss), 4200); }
      if (step === 2 && now > stepAt) { talk = []; bossTouch = now - 50; set('work'); SCENES.work.end = now + 45; }
    },
    snack() {
      if (step === 0) { cart.visible = true; cart.position.set(DOOR[0], 0, DOOR[1]); cartGo = [...OPEN]; step = 1; stepAt = now + 5; say('lan', '下午茶來囉！', 3200); }
      STAFF.forEach(k => go(A[k], ...CART[k], OPEN, now > stepAt ? 'drink' : 'stand')); if (bossIn) go(A.boss, OPEN[0], OPEN[1] + 2, OPEN, now > stepAt ? 'drink' : 'stand');
      if (now > stepAt + step * 4 && step < 7) { say(pick(STAFF.filter(k => !F(k))), pick(['珍奶半糖剛剛好', '布丁是我的！', '這個蛋糕好鬆軟', '吃飽才有力氣寫程式', '留一塊給老闆', '再一杯就好']), 3400); step++; }
      if (now - since > 45) { cartGo = 'out'; set('auto'); }
    },
  };
  function dousRound() { const a = A.dou; if (!a.path.length && now > (a.next || 0)) { const k = pick(DESK); a.spot = [...BESIDE[k], home[k]]; a.next = now + rand(7, 12); } if (a.spot) go(a, a.spot[0], a.spot[1], a.spot[2], 'hold'); }
  function whisper(end) {
    const [x, z] = gang.spot; gang = Object.assign(gang.filter(k => !F(k)), { spot: gang.spot }); if (gang.length < 2) return end();
    if (bossNear({ x, z }, 3.1) && step > 0) { gang.forEach((k, i) => { say(k, ['咳咳…在忙在忙', '對，這個數據很重要', '我先回去工作了', '老闆好…'][i % 4], 2600); A[k].job = 'work'; A[k].until = now + 25; desk(k, true); }); return end(); }
    gang.forEach((k, i) => { const t = i / gang.length * TAU + .5; go(A[k], x + Math.sin(t) * 1.0, z + Math.cos(t) * .95, [x, z], 'gossip'); });
    if (step === 0 && (arrived(gang) || now - stepAt > 12)) { step = 1; stepAt = now; } if (step > 0 && now >= stepAt) { if (step > talk.length) return end(); say(gang[(step - 1) % gang.length], talk[step - 1], 3400); step++; stepAt = now + 3.7; }
  }
  function enter() { if (bossIn) return; bossIn = true; cast.boss.root.visible = true; bossPos.set(DOOR[0], 0, DOOR[1]); A.boss.path = []; A.boss.dx = null; A.boss.leaving = false; }
  function leave() { if (!bossIn) return; say('boss', '我先走了，辛苦啦', 2600); go(A.boss, DOOR[0], DOOR[1], [9, 9], 'stand'); A.boss.leaving = true; if (mode === 'greet') set('auto'); onMode(mode); }
  function bossLife() {
    const a = A.boss; if (!bossIn) return;
    if (a.leaving) { if (!a.path.length) { bossIn = false; cast.boss.root.visible = false; a.leaving = false; onMode(mode); setTimeout(() => say(pick(DESK), '呼，老闆走了', 2600), 600); } return; }
    if (['meet', 'snack', 'greet'].includes(mode)) return;
    if (!a.path.length && now - bossTouch > 45 && now > (a.next || 0)) { go(a, ...pick([[0, 4.6], [-2.65, -2], [6.95, -1.2], [3, 5.6], [-6.2, 3.6], [1, 6.6]]), [0, 12], pick(['stand', 'think'])); a.next = now + rand(10, 18); }
  }

  // ---------- 貓咪日常與闖禍 ----------
  const CATPOS = [[0, 5], [2.6, 6.8], [-6.4, 3.4], [-9, 3.4], [6.9, 3.6], [-2.6, -3.4], [-6.4, -3.4], [4.6, 4.2]], DESKSIDE = [-2.3, -1.2]; let trouble = null, troubleAt = 150;
  const catWay = (p, off) => { const q = cat.root.position; return off ? [DESKSIDE, ...route(DESKSIDE, p)] : route([q.x, q.z], p); };
  const catGo = (p, act, dur, y = 0, run, off) => Object.assign(cat, { path: catWay(p, off), act, until: dur, goY: y, run, arrived: false });
  const catDesk = (x, act, dur) => Object.assign(cat, { path: [...catWay(DESKSIDE), [x, -1.12]], act, until: dur, goY: 1.0, run: true, arrived: false });
  function mischief(kind = pick(['mug', 'keys'])) { if (trouble) return; trouble = { kind, step: 0, t: now }; catDesk(kind === 'mug' ? -.42 : -.75, 'paw', 99); }
  function catLife(dt) {
    const p = cat.root.position;
    if (cat.path.length) { const [x, z] = cat.path[0], d = Math.hypot(x - p.x, z - p.z), v = (cat.run ? 3.6 : 1.3) * dt; if (d <= v) { p.x = x; p.z = z; cat.path.shift(); } else { p.x += (x - p.x) / d * v; p.z += (z - p.z) / d * v; turn(cat.root, Math.atan2(x - p.x, z - p.z), 1 - Math.exp(-9 * dt)); } }
    else if (!cat.arrived) { cat.arrived = true; cat.at = now; }
    const onDesk = p.x > -1.95 && p.x < 1 && Math.abs(p.z + 1.2) < .55 && cat.goY; cat.y += ((onDesk ? cat.goY : cat.nap ? .72 : 0) - cat.y) * (1 - Math.exp(-9 * dt)); p.y = cat.y;
    if (trouble) return fixTrouble();
    if (mode === 'meet') { if (cat.goal !== 'meet') { cat.goal = 'meet'; cat.nap = 0; catGo([-7.9, -3.3], 'sit', 999, 0); } }
    else if (cat.goal === 'meet' || (cat.arrived && now - cat.at > cat.until)) { cat.goal = ''; cat.nap = 0; const r = Math.random();
      if (r < .16) catDesk(-1.2, 'sit', rand(8, 14)); else catGo(pick(CATPOS), pick(['sit', 'scratch', 'sleep', 'groom']), rand(5, 13)); }
    if (mode === 'auto' && now > troubleAt) { troubleAt = now + rand(200, 360); mischief(); }
  }
  function fixTrouble() {
    const q = trouble, by = ['hu', 'lin', 'lan', 'lu'].find(k => !F(k)) || 'hu'; rescue = q.step >= 2 ? by : null;
    if (q.step === 0 && cat.arrived && now - cat.at > 1.4) { q.step = 1; q.t = now; say('cat', q.kind === 'mug' ? '（推）' : 'asdfjkl;;;;', 3000); }
    if (q.step === 1 && q.kind === 'mug') { const f = Math.min(1, (now - q.t) / .55); mug.position.set(MUG[0] + .4 * f, MUG[1] * (1 - f * f) + .1 * f, MUG[2] + .95 * f); mug.rotation.z = -f * 1.6; if (f === 1) { spill.visible = true; spill.material.opacity = .75; } }
    if (q.step === 1 && now - q.t > 1.6) { q.step = 2; q.t = now; say(by, q.kind === 'mug' ? '年糕！我的咖啡！' : '年糕！那是我的鍵盤！', 3200); if (q.kind === 'mug') catGo([-2.6, 4.4], 'sit', 6, 0, true, true); }
    if (q.step === 2) { go(A[by], -.7, .02, q.kind === 'mug' ? [.3, 0] : [-.7, -1.2], q.kind === 'mug' ? 'mop' : 'scold', true); if (!A[by].path.length) { q.step = 3; q.t = now; if (q.kind === 'keys') say(by, '來，下來下來', 2600); } if (now - q.t > 9) { q.step = 3; q.t = now; } }
    if (q.step === 3) { if (q.kind === 'mug') spill.material.opacity = Math.max(0, .75 - (now - q.t) / 4 * .75); if (now - q.t > (q.kind === 'mug' ? 4 : 2)) { spill.visible = false; mug.position.set(...MUG); mug.rotation.z = 0; if (q.kind === 'keys') catGo([-2.6, 4.4], 'groom', 7, 0, true, true); say(by, pick(['好了，收拾乾淨', '算了，你可愛你說了算']), 2800); A[by].job = 'work'; A[by].until = now + 30; trouble = rescue = null; } }
  }
  function drawCat() {
    const mv = cat.path.length > 0, k = now * (cat.run ? 17 : 9), a = mv ? 'walk' : cat.act; const L = cat.legs, up = a === 'sit' || a === 'groom' || a === 'scratch' || a === 'paw';
    L.forEach((l, i) => l.rotation.x = mv ? Math.sin(k + (i % 3 ? 0 : Math.PI)) * .7 : 0); cat.b.rotation.x = up ? -.42 : 0; cat.b.position.y = a === 'sleep' ? -.14 : up ? .06 : mv ? Math.abs(Math.sin(k)) * .03 : 0; cat.b.scale.y = a === 'sleep' ? .82 + Math.sin(now * 1.6) * .02 : 1;
    if (up) { L[2].rotation.x = L[3].rotation.x = -1.0; L[0].rotation.x = L[1].rotation.x = .42; } if (a === 'sleep') L.forEach((l, i) => l.rotation.x = i < 2 ? -1.3 : 1.3);
    if (a === 'scratch') L[3].rotation.x = -1.9 + Math.sin(now * 28) * .35; if (a === 'groom') L[1].rotation.x = -1.5 + Math.sin(now * 6) * .25; if (a === 'paw') L[0].rotation.x = -1.3 + Math.sin(now * 9) * .5;
    cat.head.rotation.set(a === 'sleep' ? .5 : up ? .4 + (a === 'groom' ? Math.sin(now * 6) * .15 : 0) : 0, a === 'sit' ? Math.sin(now * .8) * .5 : 0, a === 'scratch' ? .45 : 0); cat.tail.rotation.z = Math.sin(now * (mv ? 5 : 1.8)) * .45;
  }

  // ---------- 節日布置 ----------
  let deco = null, decoId = null;
  const FEST = { xmas: ['聖誕快樂', ['#e8605a', '#7ea35c', '#f2c14e']], newyear: ['新年快樂', ['#f2c14e', '#fff3dc', '#5b8fd6']], lunar: ['春節快樂', ['#d9402f', '#f2b632', '#d9402f']], lantern: ['元宵快樂', ['#f2b632', '#e8605a', '#f6a8c0']], valentine: ['情人節快樂', ['#f6a8c0', '#e8605a', '#fff3dc']], children: ['兒童節快樂', ['#5b8fd6', '#f2b632', '#7ea35c']], dragon: ['端午安康', ['#7ea35c', '#f2b632', '#4fa79a']], moon: ['中秋快樂', ['#f2c14e', '#fff3dc', '#e9a83c']], national: ['國慶日', ['#d9402f', '#fff7e6', '#3f6fd0']], halloween: ['萬聖節', ['#ee8434', '#7a5cc9', '#ee8434']] };
  function decorate(id) {
    if (id === decoId) return; decoId = id; if (deco) { scene.remove(deco); deco = null; } const F = FEST[id]; if (!F) return; deco = group(scene);
    const glow = F[1].map(c => new T.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: .7 }));
    for (let i = 0; i <= 50; i++) { const u = i / 50; ball(deco, .07, glow[i % 3], [-11.7 + u * 23.4, 3.78 - Math.abs(Math.sin(u * Math.PI * 7)) * .28, -7.6], { cast: false }); if (i < 38) ball(deco, .07, glow[i % 3], [-11.75, 3.78 - Math.abs(Math.sin(i / 38 * Math.PI * 5)) * .28, -7.5 + i * .42], { cast: false }); }
    const g = group(deco, [-4.4, 0, 6.9]), lamp = (x, y, z, c, k = 1) => { ball(g, .3 * k, new T.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: .35 }), [x, y, z], { s: [1, .82, 1] }); [-1, 1].forEach(s => cyl(g, .13 * k, .13 * k, .06, '#f2b632', [x, y + s * .25 * k, z])); cap(g, .02, .2, '#f2b632', [x, y - .45 * k, z]); };
    if (id === 'xmas') { cyl(g, .16, .2, .5, '#95552b', [0, .25, 0]); [[1.0, 1.1, .95], [.8, .95, 1.6], [.56, .8, 2.2]].forEach(([r, h, y]) => put(g, new T.ConeGeometry(r, h, 24), mat('#5f8f4f'), [0, y, 0])); for (let i = 0; i < 20; i++) { const a = i * 2.4, y = .75 + i * .085, r = .92 * (1 - (y - .55) / 2.3); ball(g, .08, glow[i % 3], [Math.sin(a) * r, y, Math.cos(a) * r]); } ball(g, .14, glow[2], [0, 2.7, 0]); box(g, .5, .4, .5, '#e8605a', [.95, .2, .5]); box(g, .52, .1, .1, '#f2c14e', [.95, .3, .5]); }
    else if (id === 'halloween') [[0, .42, .5], [.85, .3, .36], [-.65, .28, .33]].forEach(([x, y, r], i) => { ball(g, r, '#ee8434', [x, y, i * .15], { s: [1.15, .85, 1.1] }); cap(g, .05, .1, '#5f8843', [x, y + r * .9, i * .15]); [-1, 1].forEach(s => put(g, new T.ConeGeometry(r * .2, r * .3, 3), mat('#ffdf6b', { emissive: '#ffcf40', emissiveIntensity: 1 }), [x + s * r * .4, y + r * .2, i * .15 + r * 1.02])); box(g, r * .8, r * .14, .05, mat('#ffdf6b', { emissive: '#ffcf40', emissiveIntensity: 1 }), [x, y - r * .25, i * .15 + r * 1.06]); });
    else if (id === 'moon') { box(g, 1.7, .6, 1.0, '#b8703a', [0, .3, 0]); [-.45, .05].forEach(x => { cyl(g, .26, .26, .16, '#c98440', [x, .68, .1]); cyl(g, .18, .18, .19, '#dd9d55', [x, .68, .1]); }); ball(g, .27, '#b9cf6a', [.55, .85, 0], { s: [1, 1.15, 1] }); ball(g, .55, mat('#fff0b0', { emissive: '#ffe28a', emissiveIntensity: .8 }), [0, 2.1, -.3], { cast: false }); }
    else if (id === 'dragon') { cap(g, .32, 1.6, '#4fa79a', [0, .4, 0], { r: [0, 0, Math.PI / 2] }); ball(g, .34, '#e8605a', [1.2, .75, 0]); [-1, 1].forEach(s => ball(g, .07, '#fff', [1.38, .85, s * .18])); [-.7, -.1, .5].forEach(x => { box(g, .06, .06, 1.6, '#eda054', [x, .6, 0]); put(g, new T.ConeGeometry(.2, .32, 3), mat('#6d9a4c'), [x, .95, 0]); }); }
    else if (id === 'valentine') [[0, 1.2, .42], [.7, 1.7, .3], [-.6, 1.9, .28]].forEach(([x, y, r]) => { [-1, 1].forEach(s => ball(g, r, '#e8607a', [x + s * r * .55, y, 0], { r: [0, 0, s * .7], s: [.8, 1.25, .6] })); cyl(g, .01, .01, y, '#8f7963', [x, y / 2, 0]); });
    else if (id === 'newyear') { [['#f2c14e', 0, 1.7], ['#5b8fd6', .65, 1.35], ['#e8605a', -.6, 1.4], ['#fff3dc', .25, 2.2]].forEach(([c, x, y]) => { ball(g, .34, c, [x, y, 0], { s: [1, 1.18, 1] }); cyl(g, .01, .01, y - .3, '#8f7963', [x, (y - .3) / 2, 0]); }); box(g, .5, .3, .5, '#7a5cc9', [0, .15, 0]); }
    else if (id === 'national') { [-.5, .1, .7].forEach((x, i) => { cyl(g, .025, .025, 1.7, '#fff7e6', [x, .85, 0]); box(g, .5, .32, .03, F[1][i], [x + .26, 1.5, 0]); }); box(g, 1.6, .2, .4, '#b8703a', [.1, .1, 0]); }
    else if (id === 'children') { [['#e8605a', 0, .3], ['#f2b632', .62, .3], ['#5b8fd6', .3, .88]].forEach(([c, x, y]) => box(g, .56, .56, .56, c, [x, y, 0])); ball(g, .3, '#7ea35c', [-.6, .3, .2]); }
    else { [-.8, 0, .8].forEach((x, i) => { cyl(g, .03, .03, 1.9 + (i % 2) * .4, '#95552b', [x, 1 + (i % 2) * .2, 0]); lamp(x, 1.75 + (i % 2) * .45, .25, id === 'lantern' ? F[1][i] : '#d9402f'); }); if (id === 'lunar') { cyl(g, .3, .22, .45, '#f2b632', [0, .22, .6]); ball(g, .42, '#6d9a4c', [0, .85, .6]); for (let i = 0; i < 10; i++) ball(g, .1, '#ee8434', [Math.sin(i * 2.4) * .36, .65 + i * .055, .6 + Math.cos(i * 2.4) * .36]); } }
    const sign = canvasTex(512, 200, (c, w, h) => { c.fillStyle = '#fffaf0'; c.beginPath(); c.roundRect(4, 4, w - 8, h - 8, 34); c.fill(); c.lineWidth = 12; c.strokeStyle = F[1][0]; c.stroke(); c.fillStyle = '#4b3426'; c.font = '900 78px "Noto Sans TC","Microsoft JhengHei"'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(F[0], w / 2, h / 2 + 5); });
    cyl(g, .04, .04, .5, '#95552b', [.1, .25, 1.05]); put(g, new T.PlaneGeometry(1.5, .59), new T.MeshStandardMaterial({ map: sign.tex, transparent: true, side: T.DoubleSide }), [.1, .68, 1.12], { r: [-.3, 0, 0], cast: false });
    bakeParts(deco);
  }

  // ---------- 每格更新 ----------
  function update(dt, time, S) {   // S: { jobs: { 員工: { act } } 正在替 Claude 工作的人, busy: Claude 有沒有在忙, party }
    now = time; jobs = S.jobs; if (mode === 'work' && SCENES.work.end && now > SCENES.work.end) { SCENES.work.end = 0; set('auto'); }
    if (S.party) { cat.goal = ''; } SCENES[mode](); bossLife();
    for (const k in A) { const a = A[k], c = a.c; if (k === 'dou' && S.busy) { a.dx = null; a.path = []; c.items.cup.visible = false; continue; } if (k === 'boss' && !bossIn) continue;
      const on = F(k); if (on) go(a, home[k][0], home[k][1], [home[k][0], 9], jobs[k].act, true); walk(a, dt); let pose = a.moving ? (a.fast ? 'walk' : 'stroll') : a.pose;
      if (S.party && k !== 'boss' && !on && !a.moving) pose = 'cheer'; if (!a.moving && a.look) turn(c.root, on || pose === 'type' || pose === 'read' ? (home[k] ? home[k][2] : 0) : Math.atan2(a.look[0] - c.root.position.x, a.look[1] - c.root.position.z), 1 - Math.exp(-8 * dt));
      const y = pose === 'sleep' ? .38 : pose === 'sit' ? (k === 'dou' ? .38 : .3) : 0; c.root.position.y += (y - c.root.position.y) * (1 - Math.exp(-8 * dt)); animate(c, pose, dt, X.calm); a.shown = pose; c.items.cup.visible = pose === 'drink'; }
    const lu = A.lu; cast.lu.items.book.visible = lu.shown === 'read'; cast.lu.items.glass.visible = lu.shown === 'search'; if (!S.busy) cast.dou.items.folder.visible = A.dou.shown === 'hold';
    if (cartGo) { const [x, z] = cartGo === 'out' ? DOOR : cartGo, p = cart.position, d = Math.hypot(x - p.x, z - p.z), v = 1.6 * dt; if (d <= v) { if (cartGo === 'out') cart.visible = false; cartGo = null; } else { p.x += (x - p.x) / d * v; p.z += (z - p.z) / d * v; turn(cart, Math.atan2(x - p.x, z - p.z), 1 - Math.exp(-5 * dt)); waiter.legs.forEach((l, i) => l.rotation.x = Math.sin(now * 10 + i * Math.PI) * .7); } }
    catLife(dt); drawCat();
    if (now > phraseAt) { phraseAt = now + rand(16, 32); if (['auto', 'work'].includes(mode) && !gang.length && !trouble) { const k = pick(bossIn ? [...STAFF, 'boss'] : STAFF); if (A[k].shown !== 'sleep') say(k, pick(PHRASES[k]), 3400); } }
  }
  return {
    update, decorate, mischief, route, cat, pos: k => k === 'cat' ? cat.root.position : cast[k].root.position, hits: [cat.hit],
    set mode(m) { gang = []; talk = []; SCENES.work.end = 0; set(SCENES[m] ? m : 'auto'); }, get mode() { return mode; }, get bossIn() { return bossIn && !A.boss.leaving; }, set onMode(f) { onMode = f; }, setData(d) { Object.assign(data, d); }, leave,
    bossTo(x, z) { if (!bossIn || A.boss.leaving) return false; bossTouch = now; if (!free(x, z)) { const n = nearest(x, z); [x, z] = at(n % NX, Math.floor(n / NX)); } go(A.boss, x, z, [x, z + 5], 'stand', true); return true; },
    shownOf: k => A[k] && A[k].shown,
    shown: () => Object.fromEntries(Object.entries(A).map(([k, a]) => [k, [a.shown, +a.c.root.position.x.toFixed(1), +a.c.root.position.z.toFixed(1)].join(' ')])), state: () => ({ mode, step, bossIn, trouble: trouble && trouble.kind + trouble.step, cat: cat.act, cart: cart.visible, gang: [...gang] }),
  };
}
