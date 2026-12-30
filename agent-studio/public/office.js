// 3D AI 辦公室：場景、角色、動畫。所有模型都是用程式捏出來的，沒有外部模型檔。
// 用法：const office = createOffice(stageEl, { onPoke }); office.setState([{ s: session, color }]); office.setQuota(剩餘%); office.setWeather('短暫雨')
import * as T from './vendor/three.min.js';
import { createCrew, ROOM, ROWS, COLS, BENCH, TABLE, NEST, HOME, BESIDE, LOUNGE, SIZE } from './crew.js';

const FONT = '"Noto Sans TC","Microsoft JhengHei",sans-serif';
const TAU = Math.PI * 2;
const lerp = (a, b, k) => a + (b - a) * k;
const damp = (a, b, speed, dt) => lerp(a, b, 1 - Math.exp(-speed * dt));

// ---------- 員工名單 ----------
export const STAFF = {
  dou:  { name: '黑糖', kind: '台灣黑熊', job: '主管', desc: '動手前先想清楚、把任務拆成步驟，再拿著資料夾到處盯進度。需要你確認時，他會走到前面跟你揮手。' },
  hu:   { name: '阿虎', kind: '石虎', job: '寫程式', desc: '新增和修改檔案都找他。他一開工，旁邊就會跳出程式碼螢幕。' },
  lu:   { name: '鹿鹿', kind: '梅花鹿', job: '找資料', desc: '讀檔案時捧著書，搜尋時拿放大鏡，坐在第一排找你要的內容。' },
  lin:  { name: '鱗鱗', kind: '穿山甲', job: '跑指令', desc: '顧機房的。執行指令和測試時會拉搖桿，窗邊的機櫃燈跟著閃。' },
  lan:  { name: '藍藍', kind: '台灣藍鵲', job: '上網、發布', desc: '上網查資料時轉地球儀，發布或推送成果時發射火箭。' },
  yun:  { name: '雲雲', kind: '雲豹', job: '做畫面', desc: '管網頁和版面的樣子。改到 HTML、CSS 或圖檔時換她上場，桌上永遠有一排色鉛筆。' },
  wa:   { name: '青青', kind: '台北樹蛙', job: '測試、抓蟲', desc: '跑測試和檢查的時候由他接手，抓到的 Bug 都收進桌上的玻璃罐。' },
  pi:   { name: '琵琵', kind: '黑面琵鷺', job: '寫文件', desc: '說明文件、筆記和報告都歸他管，用長長的嘴巴挑錯字。' },
  bi:   { name: '小鼻', kind: '白鼻心', job: '審查', desc: '比對修改內容、看紀錄的時候請他把關，鼻子很靈，哪裡怪怪的一聞就知道。' },
  boss: { name: '老闆', kind: '黑豹', job: '就是你', desc: '按「老闆來了」就會走進辦公室，大家列隊迎接。進來以後點地板，可以帶著他到處走、突襲聊八卦的員工。' },
  cat:  { name: '年糕', kind: '三花貓', job: '辦公室貓', desc: '散步、抓癢、跳上桌、跟著開會。偶爾推倒杯子或踩鍵盤，員工要來收拾。' },
  bots: { name: '小幫手', kind: '三台小機器人', job: '跑腿', desc: '工作太多時，Claude 會派出小幫手分頭處理。平常在左前方充電。' },
};
// 每個狀態由誰負責、黑糖站哪裡（x, z）、面向哪裡、擺什麼姿勢
const JOBS = {
  idle:       { at: LOUNGE.dou, look: NEST, pose: 'sleep', emote: 'Zzz' },
  thinking:   { at: [1, 5.2], look: [3, 14], pose: 'think', emote: '…' },
  planning:   { at: [-4.9, -6.7], look: [-4, 4], pose: 'point' },
  reading:    { who: 'lu', act: 'read', at: BESIDE.lu, look: HOME.lu, pose: 'hold' },
  searching:  { who: 'lu', act: 'search', at: BESIDE.lu, look: HOME.lu, pose: 'hold' },
  editing:    { who: 'hu', act: 'type', at: BESIDE.hu, look: HOME.hu, pose: 'hold' },
  running:    { who: 'lin', act: 'crank', at: BESIDE.lin, look: HOME.lin, pose: 'hold' },
  web:        { who: 'lan', act: 'globe', at: BESIDE.lan, look: HOME.lan, pose: 'hold' },
  publishing: { who: 'lan', act: 'launch', at: BESIDE.lan, look: HOME.lan, pose: 'cheer' },
  // 這四種是從「改哪種檔案、跑什麼指令」再細分出來的，見 jobKey
  styling:    { who: 'yun', act: 'type', at: BESIDE.yun, look: HOME.yun, pose: 'hold' },
  testing:    { who: 'wa', act: 'type', at: BESIDE.wa, look: HOME.wa, pose: 'hold' },
  writing:    { who: 'pi', act: 'type', at: BESIDE.pi, look: HOME.pi, pose: 'hold' },
  reviewing:  { who: 'bi', act: 'think', at: BESIDE.bi, look: HOME.bi, pose: 'hold' },
  delegating: { at: [1, 5.7], look: [3, 14], pose: 'point' },
  waiting:    { at: [1.4, 6.6], look: [5, 20], pose: 'wave', emote: '!' },
  done:       { at: [1, 5.4], look: [4, 20], pose: 'cheer' },
  working:    { at: [1, 5.2], look: [3, 14], pose: 'hold' },
};
function jobKey(s) {
  const a = String(s.action || '');
  if (s.job && Object.hasOwn(JOBS, s.job)) return s.job;   // 手機、Duet 的回報會直接指定
  if (s.phase === 'editing') return /\.(html?|css|scss|less|svg|png|jpe?g|vue)\b/i.test(a) ? 'styling' : /\.(md|mdx|txt|docx?|rst)\b/i.test(a) ? 'writing' : 'editing';
  if (s.phase === 'running') return /\btest|\bcheck|\bverify|\blint|測試|驗證/i.test(a) ? 'testing' : /\bdiff\b|\breview|\bgit (log|status|show)|\bcompare|審查|比對/i.test(a) ? 'reviewing' : 'running';
  return JOBS[s.phase] ? s.phase : 'working';
}

// 現在幾點（?hour=14 可以預覽不同時段的光線）
// 今天的日出日落（預設臺中，誤差幾分鐘內）
export function sunTimes(d = new Date(), lat = 24.15, lon = 120.67) {
  const n = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5), g = TAU / 365 * (n - 1), R = Math.PI / 180;
  const eq = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const dec = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g);
  const ha = Math.acos(Math.cos(90.833 * R) / (Math.cos(lat * R) * Math.cos(dec)) - Math.tan(lat * R) * Math.tan(dec)) / R, tz = -d.getTimezoneOffset();
  return { rise: (720 - 4 * (lon + ha) - eq + tz) / 60, set: (720 - 4 * (lon - ha) - eq + tz) / 60 };
}
// 0 = 全黑、1 = 大白天；warm = 日出日落的橘色程度
function light() {
  const h = hourNow(), { rise, set } = sunTimes(), ramp = (a, b) => Math.max(0, Math.min(1, (h - a) / (b - a)));
  const day = Math.min(ramp(rise - .5, rise + .7), 1 - ramp(set - .7, set + .5)), warm = Math.max(0, 1 - Math.min(Math.abs(h - rise - .1), Math.abs(h - set + .1)) / .9);
  return { h, rise, set, day, warm };
}
let forced = null;   // 使用者按了「切到白天／晚上」
const hourNow = () => { if (forced !== null) return forced; const q = new URLSearchParams(location.search).get('hour'), d = new Date(); return q ? +q : d.getHours() + d.getMinutes() / 60; };

// ---------- 小工具 ----------
const mats = new Map();
function mat(color, o = {}) {
  const key = color + JSON.stringify(o);
  if (!mats.has(key)) mats.set(key, new T.MeshStandardMaterial({ color, roughness: .72, metalness: 0, ...o }));
  return mats.get(key);
}
// 絨毛感：邊緣帶一圈柔光
const furs = new Map();
function fur(color) {
  if (!furs.has(color)) furs.set(color, new T.MeshPhysicalMaterial({ color, roughness: .85, sheen: .22, sheenRoughness: .5, sheenColor: new T.Color(color).lerp(new T.Color('#fff'), .45) }));
  return furs.get(color);
}
function put(parent, geo, material, [x = 0, y = 0, z = 0] = [], o = {}) {
  const m = new T.Mesh(geo, material);
  m.position.set(x, y, z);
  if (o.r) m.rotation.set(...o.r);
  if (o.s) m.scale.set(...(Array.isArray(o.s) ? o.s : [o.s, o.s, o.s]));
  m.castShadow = o.cast !== false; m.receiveShadow = o.receive !== false;
  parent.add(m); return m;
}
const box = (p, w, h, d, m, pos, o = {}) => put(p, new T.RoundedBoxGeometry(w, h, d, 2, Math.min(o.rad ?? .06, w / 2.01, h / 2.01, d / 2.01)), typeof m === 'string' ? mat(m) : m, pos, o);
const ball = (p, r, m, pos, o) => put(p, r < .1 ? new T.SphereGeometry(r, 12, 9) : r < .3 ? new T.SphereGeometry(r, 18, 13) : new T.SphereGeometry(r, 32, 22), typeof m === 'string' ? mat(m) : m, pos, r < .07 ? { cast: false, ...o } : o);
const cyl = (p, r1, r2, h, m, pos, o) => put(p, new T.CylinderGeometry(r1, r2, h, r1 > 1 ? 56 : 20), typeof m === 'string' ? mat(m) : m, pos, o);
const cap = (p, r, len, m, pos, o) => put(p, new T.CapsuleGeometry(r, len, 4, 12), typeof m === 'string' ? mat(m) : m, pos, o);
const group = (p, [x = 0, y = 0, z = 0] = [], ry = 0) => { const g = new T.Group(); g.position.set(x, y, z); g.rotation.y = ry; p.add(g); return g; };

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
  const redraw = (...a) => { g.clearRect(0, 0, w, h); draw(g, w, h, ...a); tex.needsUpdate = true; };
  redraw(); return { tex, redraw };
}

// 不會動的家具依材質合併，減少繪圖次數
// 角色身上同一個關節、同材質的零件也合併（關節本身還是能動）
function bakeParts(root) {
  const groups = []; root.traverse(o => { if (!o.isMesh) groups.push(o); });
  groups.forEach(g => {
    const by = new Map();
    g.children.forEach(m => { if (m.isMesh && !m.isInstancedMesh && m.visible && !m.children.length) { const k = m.material.uuid + m.castShadow; by.set(k, [...(by.get(k) || []), m]); } });
    by.forEach(l => { if (l.length < 2) return;
      const geo = T.mergeGeometries(l.map(m => { m.updateMatrix(); const x = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); return x.applyMatrix4(m.matrix); }));
      const n = new T.Mesh(geo, l[0].material); n.castShadow = l[0].castShadow; n.receiveShadow = true; l.forEach(m => g.remove(m)); g.add(n); });
  });
}
function mergeStatic(root, target) {
  root.updateMatrixWorld(true);
  const byMat = new Map();
  root.traverse(m => {
    if (!m.isMesh) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.applyMatrix4(m.matrixWorld);
    const key = m.material.uuid + m.castShadow;
    if (!byMat.has(key)) byMat.set(key, { m, list: [] });
    byMat.get(key).list.push(g);
  });
  byMat.forEach(({ m, list }) => {
    const mesh = new T.Mesh(T.mergeGeometries(list), m.material);
    mesh.castShadow = m.castShadow; mesh.receiveShadow = m.receiveShadow; target.add(mesh);
    list.forEach(g => g.dispose());
  });
}

// ---------- 角色 ----------
const PROFILE = [[.02, .2], [.27, .22], [.4, .38], [.43, .58], [.38, .82], [.27, 1.02], [.14, 1.1]];
const profileCurve = new T.SplineCurve(PROFILE.map(p => new T.Vector2(...p))).getPoints(26);
const radiusAt = y => { let b = profileCurve[0]; for (const p of profileCurve) if (Math.abs(p.y - y) < Math.abs(b.y - y)) b = p; return b.x; };
function lathe(parent, from, to, grow, material, gap = 0) {
  const pts = profileCurve.filter(p => p.y >= from && p.y <= to).map(p => new T.Vector2(p.x + grow, p.y));
  const m = material.clone(); m.side = T.DoubleSide;
  return put(parent, new T.LatheGeometry(pts, 40, gap, TAU - gap * 2), m);
}

function critter(o) {
  const root = new T.Group(); root.scale.setScalar((o.scale || 1.38) * SIZE);
  const hip = group(root);                       // 跳躍、呼吸
  const body = group(hip);
  const F = fur(o.fur), L = fur(o.light), D = fur(o.dark || o.fur);
  put(body, new T.LatheGeometry(profileCurve, 40), F, [], {});
  const limbs = {};
  for (const s of [-1, 1]) {
    const leg = group(hip, [s * .19, .32, 0]);
    cap(leg, o.bird ? .05 : .13, .12, o.bird ? mat(o.leg || '#e2622f') : D, [0, -.12, 0]);
    ball(leg, .15, o.bird ? mat(o.leg || '#e2622f') : D, [0, -.24, .05], { s: [.95, .55, 1.3] });
    const arm = group(body, [s * .33, .92, 0]);
    if (o.bird) ball(arm, .2, F, [s * .03, -.26, 0], { s: [.42, 1.45, .85] });
    else {
      cap(arm, .105, .24, o.sleeve ? fur(o.sleeve) : F, [0, -.18, 0]);
      ball(arm, .12, D, [0, -.4, .01]);
    }
    limbs[s < 0 ? 'legL' : 'legR'] = leg; limbs[s < 0 ? 'armL' : 'armR'] = arm;
  }
  const head = group(body, [0, 1.04, 0]);
  const skull = ball(head, .5, o.head ? fur(o.head) : F, [0, .4, 0], { s: [1.1, .95, .98] });
  // 臉
  const eyes = [], arcs = [];
  const eyeY = o.eyeY || .43, eyeX = o.eyeX || .2, eyeZ = o.eyeZ || .44;
  for (const s of [-1, 1]) {
    const e = group(head, [s * eyeX, eyeY, eyeZ]);
    if (o.eyeRing) ball(e, .115, fur(o.eyeRing), [0, 0, -.035], { s: [1, 1.15, .5] });
    if (o.iris) ball(e, .092, mat(o.iris, { roughness: .3 }), [0, 0, -.005], { s: [1, 1.1, .5] });
    ball(e, .072, mat('#241a18', { roughness: .12 }), [0, 0, .02], { s: [.95, 1.2, .55], cast: false });
    ball(e, .022, mat('#ffffff', { emissive: '#ffffff', emissiveIntensity: .7 }), [.022, .035, .062], { cast: false });
    eyes.push(e);
    const a = put(head, new T.TorusGeometry(.07, .018, 8, 18, Math.PI), mat(o.lineColor || '#241a18'), [s * eyeX, eyeY - .02, eyeZ + .045], { cast: false });
    a.visible = false; arcs.push(a);
    if (!o.bird && !o.noBlush) ball(head, .075, mat('#f08a7c', { transparent: true, opacity: .55 }), [s * .33, .27, .36], { s: [1, .65, .35], cast: false });
  }
  const c = { root, hip, body, head, skull, eyes, arcs, ...limbs, F, L, D, items: {}, pose: 'stand', t: Math.random() * 10, blink: 2 + Math.random() * 3, cur: {}, walk: 0 };
  o.build(c); bakeParts(root); return c;
}
const ears = (c, r, x, y, inner, sc = [1, 1, .5]) => [-1, 1].forEach(s => {
  ball(c.head, r, c.F, [s * x, y, -.02], { s: sc }); ball(c.head, r * .62, fur(inner), [s * x, y - .01, r * .32], { s: sc, cast: false }); });
const muzzle = (c, m, w = .2, y = .27, z = .43, nose = '#2b1d1b') => {
  ball(c.head, w, m, [0, y, z], { s: [1.15, .78, .75] });
  ball(c.head, .06, mat(nose, { roughness: .25 }), [0, y + .075, z + w * .72], { s: [1.25, .8, .7], cast: false });
  put(c.head, new T.TorusGeometry(.045, .011, 6, 14, Math.PI), mat('#4a2f2a'), [0, y - .01, z + w * .74], { r: [0, 0, Math.PI], cast: false }); };

const BUILD = {
  // 黑糖：台灣黑熊，胸前白 V，橘背心，戴耳機（天線燈會跟著狀態變色）
  dou(c, bulb) {
    ears(c, .16, .4, .77, '#8a6a63'); muzzle(c, fur('#e9cfa8'), .22);
    [-1, 1].forEach(s => { cap(c.body, .05, .22, fur('#fff3d8'), [s * .115, .87, .325], { r: [-.42, 0, -s * .8] });
      cap(c.head, .017, .06, mat('#d9b98c'), [s * .2, .585, .445], { r: [0, 0, Math.PI / 2 - s * .2], cast: false }); });
    lathe(c.body, .34, 1.0, .035, fur('#ee8434'), .62);
    [.5, .66].forEach(y => ball(c.body, .03, mat('#ffe2a8'), [.3, y, (radiusAt(y) + .02) * .8], { cast: false }));
    put(c.head, new T.TorusGeometry(.555, .035, 10, 40, Math.PI), mat('#fff3dc'), [0, .4, -.03]);
    [-1, 1].forEach(s => { cyl(c.head, .14, .14, .1, mat('#fff3dc'), [s * .555, .38, -.03], { r: [0, 0, Math.PI / 2] }); cyl(c.head, .09, .09, .03, mat('#7ea35c'), [s * .615, .38, -.03], { r: [0, 0, Math.PI / 2] }); });
    cyl(c.head, .014, .014, .2, mat('#fff3dc'), [.555, .58, -.03]); ball(c.head, .055, bulb, [.555, .71, -.03]);
    ball(c.body, .11, c.F, [0, .42, -.42]);
    const f = c.items.folder = group(c.armR, [-.05, -.42, .12]);
    box(f, .44, .56, .05, '#f6c65b', [0, 0, 0], { rad: .02 }); box(f, .38, .46, .055, '#fffaf0', [0, .03, .012], { rad: .01 }); box(f, .2, .06, .07, '#7ea35c', [0, .16, .015], { rad: .02 });
    f.rotation.x = 1.35;
  },
  // 阿虎：石虎，額頭兩條白紋、耳後白斑、身上斑點，藍帽 T、圓眼鏡
  hu(c) {
    ears(c, .17, .36, .8, '#f3d9b5', [1, 1.05, .5]); muzzle(c, fur('#fff6e6'), .19);
    [-1, 1].forEach(s => { cap(c.head, .035, .2, fur('#fff6e6'), [s * .1, .68, .4], { r: [-.75, 0, -s * .12], cast: false });
      cap(c.head, .022, .2, fur('#6b4527'), [s * .175, .69, .375], { r: [-.75, 0, -s * .2], cast: false });
      cap(c.head, .022, .12, fur('#6b4527'), [s * .46, .4, .25], { r: [0, 0, s * 1.2], cast: false });
      put(c.head, new T.TorusGeometry(.135, .017, 8, 28), mat('#d9553f'), [s * .2, .43, .49], { cast: false }); });
    cap(c.head, .03, .2, fur('#6b4527'), [0, .73, .37], { r: [-.8, 0, 0], cast: false });
    cap(c.head, .015, .06, mat('#d9553f'), [0, .44, .515], { r: [0, 0, Math.PI / 2], cast: false });
    [[.38, .66, -.2], [-.38, .66, -.2], [.18, .82, -.2], [-.18, .82, -.2], [0, .6, -.47], [.3, .42, -.38], [-.3, .42, -.38]].forEach(p => ball(c.head, .06, fur('#6b4527'), p, { s: [1, 1, .8], cast: false }));
    lathe(c.body, .3, 1.06, .035, fur('#5b8fd6'));
    put(c.body, new T.TorusGeometry(.27, .085, 12, 30), fur('#4a7bc0'), [0, 1.0, -.03], { r: [Math.PI / 2 + .12, 0, 0] });
    box(c.body, .34, .17, .06, fur('#4a7bc0'), [0, .5, .42], { rad: .03 });
    [-1, 1].forEach(s => cap(c.body, .012, .12, mat('#fff'), [s * .08, .84, .4], { r: [-.25, 0, 0], cast: false }));
    const t = c.tail = group(c.body, [0, .38, -.38]);
    [0, 1, 2, 3, 4].forEach(i => ball(t, .11, i % 2 ? fur('#6b4527') : c.F, [0, i * .13, -.08 - Math.sin(i * .6) * .16]));
  },
  // 鹿鹿：梅花鹿，白斑、小鹿角、大耳朵，青綠針織衫和領結
  lu(c) {
    [-1, 1].forEach(s => { const e = group(c.head, [s * .5, .62, -.04]); e.rotation.z = -s * 1.15; ball(e, .15, c.F, [0, .1, 0], { s: [.62, 1.35, .4] }); ball(e, .1, fur('#f7d9c0'), [0, .1, .04], { s: [.6, 1.3, .35], cast: false });
      const a = group(c.head, [s * .2, .82, -.02]); a.rotation.z = -s * .3; cap(a, .035, .26, mat('#ead2a6'), [0, .14, 0]); cap(a, .028, .12, mat('#ead2a6'), [s * .08, .2, .02], { r: [0, 0, -s * .9] });
      ball(a, .04, mat('#ead2a6'), [0, .3, 0]); });
    muzzle(c, fur('#fff2df'), .19, .25, .45);
    [[.12, .82, .22], [-.14, .8, .24], [0, .87, .02], [.3, .74, .08], [-.3, .74, .08], [.2, .76, -.26], [-.2, .76, -.26], [0, .62, -.45], [.33, .5, -.33], [-.33, .5, -.33]].forEach(p => ball(c.head, .042, fur('#fff6e6'), p, { cast: false }));
    lathe(c.body, .3, 1.05, .035, fur('#4fa79a'));
    lathe(c.body, .3, .37, .055, fur('#3d8c80'));
    [-1, 1].forEach(s => put(c.body, new T.ConeGeometry(.08, .15, 16), mat('#e8605a'), [s * .08, .97, .36], { r: [0, 0, s * Math.PI / 2], s: [1, 1, .55] }));
    ball(c.body, .035, mat('#c94a45'), [0, .97, .38]);
    ball(c.body, .1, fur('#fff6e6'), [0, .5, -.42]);
    const b = c.items.book = group(c.body, [0, .82, .66]); b.rotation.x = -.75;
    [-1, 1].forEach(s => { box(b, .36, .5, .035, '#c4553f', [s * .18, 0, 0], { rad: .015, r: [0, -s * .22, 0] }); box(b, .32, .45, .05, '#fffaf0', [s * .17, 0, .022], { rad: .01, r: [0, -s * .22, 0] }); });
    const page = c.items.page = group(b, [0, 0, .06]); box(page, .3, .43, .008, '#fff', [.16, 0, 0], { rad: .003, cast: false });
    const g = c.items.glass = group(c.armR, [0, -.5, .1]); cyl(g, .035, .035, .26, '#8a5230', [0, -.1, 0]);
    put(g, new T.TorusGeometry(.19, .035, 10, 30), mat('#e9a83c'), [0, -.4, 0]); put(g, new T.CircleGeometry(.18, 28), new T.MeshStandardMaterial({ color: '#bfeaf5', transparent: true, opacity: .45, side: T.DoubleSide, roughness: .1 }), [0, -.4, 0], { cast: false });
  },
  // 鱗鱗：穿山甲，頭背尾都是鱗片，黃色工作吊帶褲
  lin(c) {
    const scales = [];
    const addScales = (parent, centre, R, test, size) => {
      for (let r = 0; r < 7; r++) { const th = .1 + r * .3, n = Math.max(1, Math.round(Math.sin(th) * 13));
        for (let i = 0; i < n; i++) { const ph = (i + (r % 2) * .5) / n * TAU; const d = new T.Vector3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));
          if (!test(d)) continue; const p = d.clone().multiply(R).add(centre); const q = new T.Object3D(); q.position.copy(p); q.lookAt(p.clone().add(d)); q.rotateX(-.22); q.scale.set(size, size * 1.15, size * .35); q.updateMatrix(); scales.push([parent, q.matrix.clone()]); } } };
    addScales(c.head, new T.Vector3(0, .4, 0), new T.Vector3(.55, .485, .49), d => (d.z > .3 ? d.y > .66 : d.y > -.15 || d.z < -.2), .14);
    addScales(c.body, new T.Vector3(0, .62, 0), new T.Vector3(.44, .5, .45), d => d.z < -.35, .13);
    const t = c.tail = group(c.body, [0, .36, -.34]);
    for (let i = 0; i < 6; i++) ball(t, .21 - i * .028, i % 2 ? fur('#8f6238') : fur('#a8763f'), [0, -.03 - i * .015, -i * .15], { s: [1.1, .7, 1] });
    const geo = new T.SphereGeometry(1, 10, 8);
    [c.head, c.body].forEach(p => { const l = scales.filter(x => x[0] === p); const im = new T.InstancedMesh(geo, new T.MeshStandardMaterial({ roughness: .5 }), l.length);
      l.forEach((x, i) => { im.setMatrixAt(i, x[1]); im.setColorAt(i, new T.Color(['#a8763f', '#96683a', '#b98549'][i % 3])); }); im.castShadow = true; im.receiveShadow = true; p.add(im); });
    cap(c.head, .12, .18, c.F, [0, .26, .53], { r: [Math.PI / 2, 0, 0] }); ball(c.head, .05, mat('#5a3a34', { roughness: .3 }), [0, .29, .73], { cast: false });
    lathe(c.body, .24, .68, .04, fur('#f2b632'));
    box(c.body, .4, .34, .06, fur('#f2b632'), [0, .76, .37], { rad: .04, r: [-.16, 0, 0] }); box(c.body, .2, .13, .03, fur('#d99a1e'), [0, .74, .415], { rad: .02, r: [-.16, 0, 0] });
    [-1, 1].forEach(s => { cap(c.body, .035, .24, fur('#f2b632'), [s * .2, .97, .22], { r: [-.9, 0, 0] }); ball(c.body, .035, mat('#fff3dc'), [s * .15, .89, .37], { cast: false }); });
  },
  // 藍藍：台灣藍鵲，黑頭紅嘴、藍身體、長尾羽，斜背郵差包
  lan(c) {
    const beak = mat('#e8502e', { roughness: .4 });
    put(c.head, new T.ConeGeometry(.12, .34, 20), beak, [0, .3, .6], { r: [Math.PI / 2 + .12, 0, 0], s: [1, 1, .75] });
    lathe(c.body, .22, .62, .012, fur('#dcebf7'));
    c.tail = group(c.body, [0, .42, -.36]); c.tail.rotation.x = -.45;
    [[-.13, .62], [0, .95], [.13, .62]].forEach(([x, l]) => { box(c.tail, .13, .05, l, fur('#2f6fc4'), [x, 0, -l / 2], { rad: .025, r: [0, x * 1.4, 0] }); box(c.tail, .135, .055, .13, fur('#fff'), [x * (1 + l * .9), 0, -l + .02], { rad: .025, r: [0, x * 1.4, 0] }); });
    [-1, 0, 1].forEach(i => cap(c.head, .03, .12, fur('#20242f'), [i * .06, .9, -.08], { r: [-.5, 0, -i * .4] }));
    put(c.body, new T.TorusGeometry(.43, .028, 8, 40), mat('#8a5230'), [0, .68, 0], { r: [Math.PI / 2, .62, 0], s: [1.02, 1, 1] });
    box(c.body, .34, .27, .15, '#b56d3a', [.42, .42, .14], { rad: .05, r: [0, 1.15, 0] }); box(c.body, .35, .13, .165, '#95552b', [.425, .5, .145], { rad: .04, r: [0, 1.15, 0] });
    put(c.body, new T.TorusGeometry(.22, .06, 10, 28), fur('#f2c14e'), [0, 1.02, .02], { r: [Math.PI / 2, 0, 0] });
  },
  // 雲雲：雲豹，雲朵斑紋、長尾巴，紫色貝雷帽和圍裙
  yun(c) {
    const K = fur('#7d5c3e'), I = fur('#c79a5e');
    ears(c, .15, .38, .78, '#f3d9b5'); muzzle(c, fur('#fff3df'), .19);
    [[.3, .74, -.22, .13], [-.3, .74, -.22, .13], [.44, .46, -.2, .14], [-.44, .46, -.2, .14], [0, .55, -.45, .16], [.24, .3, -.42, .11], [-.24, .3, -.42, .11]].forEach(([x, y, z, q]) => { ball(c.head, q, K, [x, y, z], { s: [1, .85, .6], cast: false }); ball(c.head, q * .66, I, [x * 1.1, y + .01, z * 1.12], { s: [1, .85, .6], cast: false }); });
    [-1, 1].forEach(s => { cap(c.head, .02, .16, K, [s * .1, .72, .385], { r: [-.8, 0, -s * .15], cast: false }); cap(c.head, .02, .13, K, [s * .46, .38, .26], { r: [0, 0, s * 1.2], cast: false }); });
    const h = group(c.head, [-.12, .86, 0]); h.rotation.z = .22; ball(h, .4, fur('#8a63b8'), [0, .03, 0], { s: [1.1, .36, 1.05] }); cap(h, .03, .06, fur('#6d4a98'), [0, .2, 0]);
    lathe(c.body, .3, 1.02, .03, fur('#fff3dc')); lathe(c.body, .24, .8, .05, fur('#a583cf'), 1.9); box(c.body, .3, .16, .05, fur('#8a63b8'), [0, .52, -.44], { rad: .03 }); box(c.body, .46, .42, .06, fur('#a583cf'), [0, .62, .43], { rad: .06 }); box(c.body, .26, .15, .04, fur('#8a63b8'), [0, .56, .47], { rad: .03 });
    [['#e8605a', -.07], ['#5b8fd6', 0], ['#f2b632', .07]].forEach(([k, x]) => cap(c.body, .018, .12, mat(k), [x, .68, .48], { cast: false }));
    const t = c.tail = group(c.body, [0, .36, -.38]); for (let i = 0; i < 8; i++) ball(t, .1, i % 2 ? K : c.F, [0, i * .1, -.06 - Math.sin(i * .5) * .2]);
  },
  // 青青：台北樹蛙，眼睛長在頭頂，白色實驗袍、黃肚皮
  wa(c) {
    [-1, 1].forEach(s => ball(c.head, .2, c.F, [s * .27, .78, .12]));
    put(c.head, new T.TorusGeometry(.24, .016, 8, 28, Math.PI), mat('#3f6b2a'), [0, .34, .43], { r: [.25, 0, Math.PI], s: [1.15, .55, 1], cast: false }); ball(c.head, .3, fur('#f4eeb0'), [0, .14, .22], { s: [1.25, .5, .9] });
    [-1, 1].forEach(s => ball(c.head, .014, mat('#3f6b2a'), [s * .05, .5, .482], { cast: false }));
    lathe(c.body, .3, .98, .012, fur('#f4eeb0')); lathe(c.body, .22, 1.05, .045, fur('#fffdf6'), .5);
    box(c.body, .15, .13, .04, fur('#e6eef0'), [.29, .74, .32], { rad: .02, r: [0, .75, 0] }); [['#e8605a', 0], ['#5b8fd6', .05]].forEach(([k, x]) => cap(c.body, .014, .1, mat(k), [.27 + x, .82, .345 - x], { cast: false }));
    const g = group(c.head, [0, .62, 0]); put(g, new T.TorusGeometry(.5, .03, 8, 40), mat('#51606e'), [0, 0, 0], { r: [Math.PI / 2, 0, 0], s: [1.02, .95, 1] }); cyl(g, .08, .1, .09, mat('#ffe08a', { emissive: '#ffc84a', emissiveIntensity: .6 }), [0, 0, .5], { r: [Math.PI / 2, 0, 0] });
  },
  // 琵琵：黑面琵鷺，黑臉、湯匙嘴、黃色頸飾，圍巾
  pi(c) {
    const K = mat('#2a2628', { roughness: .5 });
    ball(c.head, .37, K, [0, .38, .19], { s: [1.12, .72, .85] });
    const b = group(c.head, [0, .3, .48]); b.rotation.x = .42; box(b, .13, .06, .44, K, [0, 0, .18], { rad: .03 }); ball(b, .14, K, [0, 0, .44], { s: [1.05, .3, 1.05] }); ball(b, .05, mat('#f2c14e'), [0, .035, .46], { s: [1, .3, 1], cast: false });
    [-2, -1, 0, 1, 2].forEach(i => cap(c.head, .03, .24, fur('#f6e3a0'), [i * .09, .78 - Math.abs(i) * .03, -.38], { r: [-1.0, 0, -i * .22] }));
    put(c.body, new T.TorusGeometry(.25, .075, 10, 28), fur('#c94f4a'), [0, 1.01, .01], { r: [Math.PI / 2, 0, 0] }); box(c.body, .15, .34, .06, fur('#c94f4a'), [.14, .82, .37], { rad: .03, r: [-.18, 0, .1] }); box(c.body, .155, .05, .065, fur('#fff3dc'), [.155, .7, .395], { rad: .02, r: [-.18, 0, .1] });
    c.tail = group(c.body, [0, .42, -.38]); [-1, 0, 1].forEach(i => box(c.tail, .13, .05, .3, c.F, [i * .1, 0, -.1], { rad: .025, r: [.3, i * .3, 0] }));
  },
  // 小鼻：白鼻心，黑臉中間一條白，綠背心、放大鏡掛脖子
  bi(c) {
    const W = fur('#fff8ec');
    ears(c, .14, .4, .76, '#c9a08c'); 
    cap(c.head, .055, .3, W, [0, .68, .385], { r: [-.72, 0, 0], cast: false }); cap(c.head, .05, .1, W, [0, .46, .48], { r: [-.12, 0, 0], cast: false });
    ball(c.head, .16, fur('#4a3e3b'), [0, .27, .45], { s: [1.15, .78, .8] }); ball(c.head, .062, mat('#f0a090', { roughness: .3 }), [0, .34, .57], { s: [1.25, .85, .7], cast: false });
    [-1, 1].forEach(s => { ball(c.head, .06, W, [s * .24, .285, .4], { s: [1.3, .8, .5], cast: false }); ball(c.head, .07, W, [s * .44, .56, .2], { s: [.7, 1.2, .7], cast: false }); });
    lathe(c.body, .32, 1.0, .035, fur('#5f8f6a'), .55); [.5, .66].forEach(y => ball(c.body, .03, mat('#f2c14e'), [.27, y, (radiusAt(y) + .02) * .85], { cast: false }));
    put(c.body, new T.TorusGeometry(.12, .022, 8, 24), mat('#e9a83c'), [0, .68, .46], { cast: false }); put(c.body, new T.CircleGeometry(.11, 20), mat('#cfeaf2', { roughness: .2 }), [0, .68, .465], { cast: false });
    [-1, 1].forEach(s => cap(c.body, .012, .28, mat('#8a5230'), [s * .12, .9, .37], { r: [-.45, 0, s * .4], cast: false }));
    const t = c.tail = group(c.body, [0, .36, -.38]); for (let i = 0; i < 7; i++) ball(t, .105 - i * .004, i > 3 ? fur('#3b3230') : c.F, [0, i * .1, -.06 - Math.sin(i * .5) * .18]);
  },
  // 老闆：黑豹，金色眼睛、壓低的眉眼，酒紅西裝配黑領片、金領帶夾，長尾巴
  boss(c) {
    const M = fur('#3b3b48'), G = mat('#e8b84a', { metalness: .5, roughness: .3 }), K = fur('#17171d');
    ears(c, .15, .36, .8, '#55505f', [1, 1.1, .5]); muzzle(c, M, .19, .26, .43, '#0f0f13');
    [-1, 1].forEach(s => { cap(c.head, .034, .17, K, [s * .2, .545, .475], { r: [0, 0, Math.PI / 2 + s * .32], cast: false });
      [0, 1].forEach(i => cap(c.head, .006, .2, mat('#c9c9d6'), [s * .29, .25 - i * .06, .5], { r: [0, s * -.5, Math.PI / 2 + s * (.12 - i * .24)], cast: false }));
      ball(c.head, .1, c.F, [s * .42, .22, .2], { s: [.9, .8, .9] }); });
    lathe(c.body, .3, 1.06, .02, fur('#f7f4ee')); lathe(c.body, .24, 1.06, .05, fur('#7d2437'), .4);
    [-1, 1].forEach(s => { cap(c.body, .045, .3, K, [s * .17, .82, .39], { r: [-.3, 0, s * .42], s: [1.1, 1, .5] }); ball(c.body, .026, G, [s * .2, .5, .43], { cast: false }); });
    cap(c.body, .05, .3, K, [0, .72, .42], { r: [-.12, 0, 0], s: [1, 1, .5] }); ball(c.body, .06, K, [0, .95, .37], { s: [1.15, .85, .6] }); box(c.body, .15, .026, .03, G, [0, .7, .465], { rad: .008 });
    box(c.body, .1, .07, .03, fur('#f7f4ee'), [.27, .77, .36], { r: [0, .6, .1], rad: .01 });
    const t = c.tail = group(c.body, [0, .34, -.38]); for (let i = 0; i < 12; i++) ball(t, .07 - i * .0015, c.F, [0, i * .085, -.06 - Math.sin(i * .42) * .26]);
  },
};

// 姿勢：手臂 x 往前、z 往外；head x 低頭
function poseOf(c, name, t) {
  const p = { aLx: .05, aLz: .16, aRx: .05, aRz: .16, hx: 0, hy: Math.sin(t * .5) * .22, hz: 0, by: Math.sin(t * 2.2) * .012, bx: 0, lL: 0, lR: 0, hop: 0, eye: 'open' };
  switch (name) {
    case 'type': { const k = t * 17; p.aLx = -1.15 + Math.sin(k) * .13; p.aRx = -1.15 + Math.sin(k + 2) * .13; p.aLz = p.aRz = -.12; p.hx = .16; p.hy = Math.sin(t * 1.4) * .12; p.bx = .06; break; }
    case 'read': p.aLx = p.aRx = -1.1; p.aLz = p.aRz = -.22; p.hx = .28; p.hy = Math.sin(t * 1.9) * .16; break;
    case 'search': p.aRx = -1.75 + Math.sin(t * 1.7) * .16; p.aRz = .1 + Math.sin(t * 1.3) * .35; p.aLz = .3; p.hy = Math.sin(t * 1.3) * .4; p.hx = .1; p.bx = .08; break;
    case 'crank': { const k = t * 6; p.aRx = -1.2 + Math.sin(k) * .4; p.aRz = .05 + Math.cos(k) * .2; p.aLx = -1.05; p.aLz = -.05; p.hx = .12; p.by = Math.sin(k) * .03; break; }
    case 'globe': p.aLx = -1.3 + Math.sin(t * 5) * .25; p.aRx = -1.1; p.aLz = -.1; p.hy = Math.sin(t * 1.6) * .25; p.hx = .12; break;
    case 'launch': p.aLx = -2.7; p.aRx = -2.7; p.aLz = p.aRz = .35 + Math.sin(t * 9) * .15; p.hx = -.3; p.eye = 'happy'; break;
    case 'think': p.aRx = -2.1; p.aRz = -.42; p.aLx = -.7; p.aLz = -.5; p.hz = .14; p.hy = -.2 + Math.sin(t * .8) * .12; p.hx = -.12; break;
    case 'hold': p.aRx = -1.05; p.aRz = -.1; p.aLz = .2; p.hy = Math.sin(t * .9) * .15; break;
    case 'point': p.aLx = -2.2 + Math.sin(t * 2.4) * .12; p.aLz = .55; p.aRx = -.4; p.hy = -.3 + Math.sin(t) * .2; break;
    case 'wave': p.aRx = -2.8; p.aRz = .35 + Math.sin(t * 9) * .3; p.hz = Math.sin(t * 3) * .07; p.hy = 0; p.hop = Math.abs(Math.sin(t * 3.2)) * .07; break;
    case 'cheer': p.aLx = p.aRx = -2.75; p.aLz = p.aRz = .4 + Math.sin(t * 8) * .12; p.hop = Math.abs(Math.sin(t * 4.2)) * .24; p.hy = 0; p.hx = -.1; p.eye = 'happy'; break;
    case 'sleep': p.lL = p.lR = -1.35; p.hop = -.02; p.bx = -.16; p.hx = .3; p.hz = .2; p.hy = 0; p.aLx = p.aRx = -.55; p.aLz = p.aRz = -.25; p.by = Math.sin(t * 1.4) * .02; p.eye = 'sleep'; break;
    case 'stroll': { const k = t * 8.5; p.lL = Math.sin(k) * .6; p.lR = -p.lL; p.aLx = -p.lL * .7; p.aRx = p.lL * .7; p.hop = Math.abs(Math.cos(k)) * .04; p.hy = 0; p.hz = Math.sin(k) * .03; p.bx = .04; break; }
    case 'drink': { const k = Math.max(0, Math.sin(t * 1.3)); p.aRx = -1.2 - k * .85; p.aRz = -.1 - k * .28; p.hx = -.16 * k; p.eye = k > .6 ? 'happy' : 'open'; break; }
    case 'sit': p.lL = p.lR = -1.4; p.aLx = p.aRx = -.45; p.aLz = p.aRz = -.1; p.hy = Math.sin(t * .7) * .4; p.bx = -.04; break;
    case 'talk': p.aRx = -1.1 + Math.sin(t * 5) * .35; p.aRz = .3 + Math.sin(t * 3.1) * .2; p.aLx = -.5 + Math.sin(t * 4.1) * .2; p.hx = Math.sin(t * 6) * .06; p.hy = Math.sin(t * 1.4) * .2; break;
    case 'listen': p.hx = Math.max(0, Math.sin(t * 1.9)) * .16; p.hy = Math.sin(t * .6) * .15; p.aLx = p.aRx = -.35; p.aLz = p.aRz = -.15; break;
    case 'bow': { const k = Math.max(0, Math.sin(t * 2)); p.bx = .5 * k; p.hx = .25 * k; p.hy = 0; p.eye = 'happy'; break; }
    case 'gossip': p.aRx = -2.0; p.aRz = -.35; p.aLx = -.3; p.hy = Math.sin(t * 1.7) * .3; p.hz = .1; p.bx = .12; p.eye = Math.sin(t * .9) > .5 ? 'happy' : 'open'; break;
    case 'mop': { const k = Math.sin(t * 7); p.bx = .5; p.hx = .2; p.hy = 0; p.aLx = p.aRx = -1.0; p.aLz = .1 + k * .3; p.aRz = .1 - k * .3; break; }
    case 'scold': p.aLx = p.aRx = -.4; p.aLz = p.aRz = .55; p.hx = .12; p.hz = Math.sin(t * 5) * .1; p.hy = 0; p.bx = .08; break;
    case 'walk': { const k = t * 10.5; p.lL = Math.sin(k) * .7; p.lR = -p.lL; p.aLx = -p.lL * .7; p.aRx = -1.05; p.aRz = -.1; p.hop = Math.abs(Math.cos(k)) * .05; p.hy = 0; p.hz = Math.sin(k) * .04; p.bx = .07; break; }
  }
  return p;
}
function animate(c, name, dt, calm) {
  c.t += dt * (calm ? .35 : 1);
  const p = poseOf(c, name, c.t), q = c.cur, sp = 13;
  for (const k in p) if (typeof p[k] === 'number') q[k] = q[k] === undefined ? p[k] : damp(q[k], p[k], sp, dt);
  c.armL.rotation.set(q.aLx, 0, -q.aLz); c.armR.rotation.set(q.aRx, 0, q.aRz);
  c.legL.rotation.x = q.lL; c.legR.rotation.x = q.lR;
  c.head.rotation.set(q.hx, q.hy + (c.lookX || 0), q.hz); c.body.rotation.x = q.bx;
  c.body.scale.y = 1 + q.by; c.poke = Math.max(0, (c.poke || 0) - dt * 1.7);
  c.hip.position.y = Math.max(-.05, q.hop) + Math.sin(c.poke * Math.PI) * .45;
  if (c.tail) c.tail.rotation.y = Math.sin(c.t * 2.4) * .22;
  c.blink -= dt; if (c.blink < -.13) c.blink = 2.2 + Math.random() * 3.5;
  const mode = c.poke > 0 ? 'happy' : p.eye;
  c.eyes.forEach(e => { e.visible = mode === 'open'; e.scale.y = c.blink < 0 ? .1 : 1; });
  c.arcs.forEach(a => { a.visible = mode !== 'open'; a.rotation.z = mode === 'sleep' ? Math.PI : 0; });
}

// ---------- 辦公室 ----------
function floorTex(kind) {
  const { tex } = canvasTex(512, 512, (g, w) => {
    if (kind === 'wood') { g.fillStyle = '#a8622f'; g.fillRect(0, 0, w, w); for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) { const o = (i % 2) * 85; g.fillStyle = `hsl(${24 + (i * 5 + j * 3) % 5} 58% ${44 + (i * 7 + j * 11) % 5 * 2.4}%)`; g.fillRect(j * 171 - o + 1, i * 64 + 1, 169, 62); if (j === 0) g.fillRect(3 * 171 - o + 1, i * 64 + 1, 169, 62); } return; }
    g.fillStyle = '#b9bac4'; g.fillRect(0, 0, w, w); for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = ['#d3d3da', '#cfcfd7', '#d6d6dc', '#d1d1d9'][i * 2 + j]; g.fillRect(i * 256 + 1.5, j * 256 + 1.5, 253, 253); }
  });
  tex.wrapS = tex.wrapT = T.RepeatWrapping; return tex;
}

function buildRoom(scene) {
  const S = new T.Group(), DEEP = ROOM.front - ROOM.back, MID = (ROOM.front + ROOM.back) / 2, nc = { cast: false };
  const WOOD = '#a5672f', WOOD2 = '#7c4a22', OAK = '#c98d4e', WHITE = '#eceaf0', FRAME = '#17181f', GREY = '#6d6f7c', STEEL = '#8b8e9c';
  const plane = (w, d, map, x, y, z, rep) => { map.repeat.set(...rep); put(S, new T.PlaneGeometry(w, d), new T.MeshStandardMaterial({ map, roughness: .75 }), [x, y, z], { r: [-Math.PI / 2, 0, 0], cast: false }); };
  plane(ROOM.x * 2, DEEP, floorTex(), 0, 0, MID, [6, 4]);
  box(S, ROOM.x * 2 + .5, .5, DEEP + .5, '#2b2d33', [0, -.27, MID], { rad: .05, cast: false });
  // 左邊和左後是白牆，其他是落地窗
  const wall = (len, x, z, ry) => { const g = group(S, [x, 0, z], ry); box(g, len, 4, .24, '#f1eee9', [0, 2, -.12], { ...nc, rad: .02 }); box(g, len, .16, .06, '#4a4b5a', [0, .08, .02], { ...nc, rad: .02 }); box(g, len + .1, .16, .4, FRAME, [0, 4.06, -.1], { ...nc, rad: .03 }); };
  wall(8.8, -7.6, ROOM.back, 0); wall(DEEP, -ROOM.x, MID, Math.PI / 2);
  box(S, 15.2, .34, .3, '#8a8c99', [4.4, .17, -7.9], nc); box(S, 15.3, .2, .42, FRAME, [4.4, 4.04, -7.9], nc);
  [-3.15, 1.85, 6.85, 11.8].forEach(x => box(S, .46, 4.0, .5, '#9a9ba6', [x, 2, -7.85], { rad: .02 }));
  [-.65, 4.35, 9.35].forEach(x => { [-1.55, -.78, 0, .78, 1.55].forEach(o => box(S, .06, 3.7, .08, FRAME, [x + o * 1.02, 2.1, -7.86], nc)); [1.3, 2.7].forEach(y => box(S, 4.6, .06, .08, FRAME, [x, y, -7.86], nc)); });
  // 植物：高的葉子往外垂
  const plant = (x, z, k = 1, y = 0, n = 11, pot = '#ecebf0') => { const g = group(S, [x, y, z]); g.scale.setScalar(k); cyl(g, .3, .22, .5, pot, [0, .25, 0]); cyl(g, .26, .26, .02, '#4b3426', [0, .5, 0]);
    for (let i = 0; i < n; i++) { const a = i / n * TAU * 1.6, t = .22 + (i % 3) * .34; const l = group(g, [0, .5, 0]); l.rotation.set(0, a, 0); ball(l, .15, ['#2f7d45', '#3f9450', '#276b3c'][i % 3], [Math.sin(t) * .6, Math.cos(t) * .78, 0], { s: [.6, 2.9, .22], r: [0, 0, -t] }); } };
  const lamp = (x, z) => { cyl(S, .24, .28, .06, FRAME, [x, .04, z]); cyl(S, .03, .03, 1.9, FRAME, [x, 1, z]); ball(S, .25, mat('#fff1d0', { emissive: '#ffd890', emissiveIntensity: 1 }), [x, 2.1, z], nc); };
  const mug = (g, x, y, z, col) => { cyl(g, .085, .075, .16, col, [x, y + .08, z]); cyl(g, .07, .07, .01, '#5b3420', [x, y + .157, z]); };
  const chair = (x, z, ry, c = FRAME) => { const g = group(S, [x, 0, z], ry); box(g, .72, .12, .66, c, [0, .56, 0], { rad: .05 }); box(g, .7, .72, .11, c, [0, 1.0, -.34], { rad: .05 }); cyl(g, .045, .045, .42, STEEL, [0, .32, 0]); [0, 1, 2, 3, 4].forEach(i => box(g, .06, .06, .36, FRAME, [Math.sin(i * TAU / 5) * .17, .1, Math.cos(i * TAU / 5) * .17], { r: [0, i * TAU / 5, 0], cast: false })); };
  const slats = (g, w, h, y, z) => { box(g, w, h, .06, WOOD2, [0, y, z]); const n = Math.round(w / .17); for (let i = 0; i < n; i++) box(g, .1, h, .06, i % 3 ? WOOD : OAK, [(i - (n - 1) / 2) * w / n, y, z + .05], { cast: false, rad: .015 }); };

  // --- 會議室 ---
  let g = group(S, [TABLE[0], 0, 0]); slats(g, 6.4, 3.3, 2.05, -7.95);
  box(S, 4.9, 2.6, .1, FRAME, [TABLE[0], 2.45, -7.82], { rad: .04 });
  g = group(S, [TABLE[0], 0, TABLE[1]]); box(g, 4.8, .12, 1.5, OAK, [0, .92, 0], { rad: .05 }); [-1.7, 1.7].forEach(x => box(g, .14, .86, 1.0, FRAME, [x, .43, 0])); [[-1.6, .2], [-.5, -.25], [.7, .3], [1.7, -.2]].forEach(([x, z], i) => { box(g, .4, .02, .52, '#fffdf6', [x, .99, z], { r: [0, i * .5 - .7, 0], rad: .005 }); if (i % 2) mug(g, x + .45, .98, z, ['#e2572f', '#ecebf0'][i >> 1]); }); box(g, .7, .05, .25, FRAME, [0, 1, 0]);
  [-10.1, -8.95, -7.8, -6.65, -5.5].forEach(x => chair(x, -6.75, 0)); [-9.6, -7.9, -6.2].forEach(x => chair(x, -3.75, Math.PI));
  // 黑框玻璃隔間，前面留門
  const glass = new T.MeshStandardMaterial({ color: '#bcd6f5', transparent: true, opacity: .1, roughness: .05, depthWrite: false });
  const pane = (x1, z1, x2, z2) => { const w = Math.hypot(x2 - x1, z2 - z1), q = group(S, [(x1 + x2) / 2, 0, (z1 + z2) / 2], -Math.atan2(z2 - z1, x2 - x1)); box(q, w, 2.8, .02, glass, [0, 1.45, 0], { cast: false, receive: false }); [.06, 2.9].forEach(y => box(q, w, .09, .09, FRAME, [0, y, 0], { rad: .01 })); const n = Math.max(1, Math.round(w / 1.6)); for (let i = 0; i <= n; i++) box(q, .08, 2.9, .08, FRAME, [-w / 2 + i * w / n, 1.45, 0], { rad: .01 }); };
  pane(-12, -2.6, -5.9, -2.6); pane(-4, -2.6, -3.5, -2.6); pane(-3.5, -2.6, -3.5, -7.9); box(S, 2, .09, .09, FRAME, [-4.95, 2.9, -2.6]);
  plant(-11.3, -7.3, 1.15); plant(-4.1, -7.3, .95);

  // --- 沙發區 ---
  plane(7.4, 6.2, floorTex('wood'), -8.1, .015, 1.0, [2.6, 2.2]); cyl(S, 2.25, 2.25, .04, '#e9e6e2', [-7.8, .03, 1.2], nc); cyl(S, 2.05, 2.05, .045, '#f6f4f1', [-7.8, .032, 1.2], nc);
  cyl(S, .72, .72, .1, '#2c2a30', [-7.8, .5, 1.2]); cyl(S, .16, .3, .45, FRAME, [-7.8, .25, 1.2]); box(S, .4, .04, .28, '#e2572f', [-7.95, .57, 1.1], { r: [0, .4, 0], rad: .01 }); mug(S, -7.5, .55, 1.35, '#f0b93a');
  const sofa = (x, z, ry, w, c, d) => { const q = group(S, [x, 0, z], ry), C = fur(c), D = fur(d); box(q, w, .42, 1.15, C, [0, .38, 0], { rad: .12 }); box(q, w, .72, .34, C, [0, .78, -.5], { rad: .14 }); [-1, 1].forEach(s => box(q, .3, .62, 1.15, D, [s * (w / 2 - .1), .5, 0], { rad: .12 })); const n = w > 2 ? 3 : 1; for (let i = 0; i < n; i++) box(q, (w - .5) / n - .04, .2, .8, D, [(i - (n - 1) / 2) * (w - .5) / n, .62, .1], { rad: .08 }); return q; };
  g = sofa(-11.0, 1.2, Math.PI / 2, 3.3, '#2b7a80', '#339099'); box(g, .5, .48, .16, fur('#f08a3c'), [-1.05, .92, -.22], { r: [-.3, .2, .1], rad: .08 }); box(g, .46, .44, .16, fur('#f0b93a'), [1.05, .9, -.22], { r: [-.3, -.2, -.1], rad: .08 });
  sofa(-7.8, -.95, 0, 1.25, '#7d5036', '#92603f'); sofa(-5.35, 1.0, -Math.PI / 2, 1.25, '#7d5036', '#92603f');
  cyl(S, .4, .42, .5, fur('#f0b93a'), [-8.9, .27, 3.5]); cyl(S, .4, .42, .5, fur('#e2472f'), [-7.7, .27, 3.8]); lamp(-11.3, -1.5); lamp(-5.0, 3.5); plant(-11.3, 3.6, 1.1);
  // 左牆：黑板、便利貼、書櫃
  g = group(S, [-ROOM.x, 0, 0], Math.PI / 2); box(g, 2.5, 1.7, .08, WOOD, [-3.6, 2.4, .05]); box(g, 2.3, 1.5, .04, '#23302c', [-3.6, 2.4, .1]); for (let i = 0; i < 6; i++) box(g, [1.5, 1.1, 1.7, .9, 1.4, 1.2][i], .05, .01, ['#f3f1ff', '#f0b93a', '#dfe6e2'][i % 3], [-3.95 + [1.5, 1.1, 1.7, .9, 1.4, 1.2][i] / 2 - .5, 2.95 - i * .21, .125], nc);
  box(g, 1.7, 1.5, .06, '#f7f5f0', [-1.4, 2.45, .05]); for (let i = 0; i < 9; i++) box(g, .34, .34, .02, ['#f7d154', '#f08a7c', '#8fd0a0', '#8fbdf0'][(i * 3) % 4], [-1.9 + (i % 3) * .5, 2.92 - Math.floor(i / 3) * .46, .09], { ...nc, r: [0, 0, (i % 3 - 1) * .07] });
  g = group(S, [-11.6, 0, 5.8], Math.PI / 2); box(g, 3.1, 2.5, .08, WOOD2, [0, 1.25, -.28]); [-1.5, 0, 1.5].forEach(x => box(g, .09, 2.5, .6, WOOD, [x, 1.25, 0])); [0, 1, 2, 3, 4].forEach(i => box(g, 3.1, .08, .6, WOOD, [0, .06 + i * .61, 0]));
  const cs = ['#d8664c', '#5b8fd6', '#f0b93a', '#3f9d5a', '#8a5fd0', '#ecebf0', '#2b7a80']; [0, 1, 2, 3].forEach(r => [-1.44, .06].forEach((x0, k) => { let x = x0; for (let i = 0; i < 9 + (r + k) % 3; i++) { const w = .08 + (i * 7 + r) % 4 * .02; box(g, w, .34 + (i * 5 + r) % 4 * .04, .34, cs[(i * 3 + r + k) % 7], [x + w / 2, .3 + r * .61, .04], { rad: .01 }); x += w + .008; } }));

  // --- 三排長桌 ---
  ROWS.forEach((z, r) => { const b = group(S, [BENCH.x, 0, z]); box(b, BENCH.w, .1, BENCH.d, WHITE, [0, .935, 0], { rad: .03 }); [-1, 0, 1].forEach(s => box(b, .1, .88, 1.0, '#d5d4de', [s * (BENCH.w / 2 - .15), .44, 0])); box(b, BENCH.w - .4, .4, .04, '#cfcedb', [0, .66, .42]); [-1, 1].forEach(s => { box(b, .6, .7, .85, '#dddce6', [s * (BENCH.w / 2 - .55), .45, 0]); [0, 1, 2].forEach(i => box(b, .2, .03, .02, STEEL, [s * (BENCH.w / 2 - .55), .25 + i * .22, .44], nc)); });
    COLS.forEach((x, c) => { const q = group(S, [x, .985, z]); [-1, 1].forEach(s => { const m = group(q, [s * .42, 0, .22], s * .16); box(m, .78, .46, .04, '#2a2b36', [0, .43, 0], { rad: .02 }); box(m, .72, .4, .01, mat('#9cc4ff', { emissive: '#7fb0ff', emissiveIntensity: .8 }), [0, .43, -.026], nc); box(m, .72, .4, .012, mat(['#cfe2ff', '#d9f2e0', '#efe0ff'][(r + c) % 3], { emissive: ['#8fb8ff', '#86d8a0', '#c0a0f0'][(r + c) % 3], emissiveIntensity: .55 }), [0, .43, .026], nc); [0, 1, 2, 3].forEach(i => box(m, [.4, .28, .46, .2][(i + c) % 4], .035, .006, '#4a5a86', [-.08, .55 - i * .08, .035], nc)); box(m, .06, .2, .05, STEEL, [0, .12, .0]); box(m, .3, .02, .18, STEEL, [0, .01, 0]); });
      box(q, .62, .03, .2, '#f7f7fa', [0, .02, -.28], { rad: .01 }); if ((r + c) % 2) mug(q, .72, 0, -.2, ['#f0b93a', '#e2572f', '#3f7fe0'][c]); });
    COLS.forEach((x, c) => chair(x, z - 1.95, 0, [['#3f9d5a', '#f0b93a', '#3f7fe0'], ['#8a5fd0', '#e2572f', '#8a5fd0'], ['#3a3b4c', '#3a3b4c', '#3a3b4c']][r][c])); });
  // 個人小物
  const top = .985, [r0, r1, r2] = ROWS; const pile = (x, z, l) => l.forEach((c, i) => box(S, .42, .06, .32, c, [x, top + .03 + i * .06, z], { r: [0, (i % 3 - 1) * .12, 0], rad: .01 }));
  pile(-1.45, r0, ['#d8664c', '#5b8fd6', '#f0b93a', '#2b7a80']);                                                                                             // 鹿鹿的書
  cyl(S, .14, .14, .3, new T.MeshStandardMaterial({ color: '#d8f0fa', transparent: true, opacity: .4, roughness: .1 }), [3.0, top + .15, r1 - .1], nc); cyl(S, .15, .15, .05, '#d8664c', [3.0, top + .32, r1 - .1]); [['#4a3b36', 0], ['#d9402f', .09], ['#5f8843', .17]].forEach(([c, y], i) => ball(S, .045, c, [2.95 + (i % 2) * .09, top + .06 + y, r1 - .1])); // 青青的抓蟲罐
  pile(5.7, r1, ['#5f8f6a', '#e9a83c', '#5b8fd6', '#d8664c']); cyl(S, .05, .07, .1, WOOD2, [5.7, top + .3, r1]); ball(S, .05, WOOD2, [5.7, top + .37, r1]);        // 小鼻的審查文件和印章
  cyl(S, .1, .09, .2, '#8a5fd0', [-1.45, top + .1, r2 - .1]); ['#e2572f', '#3f7fe0', '#f0b93a', '#3f9d5a'].forEach((c, i) => cap(S, .02, .22, c, [-1.51 + i * .04, top + .28, r2 - .13 + (i % 2) * .06], { r: [0, 0, (1.5 - i) * .13] })); // 雲雲的色鉛筆
  pile(3.0, r2, ['#fffdf6', '#f3e0b8', '#fffdf6']); plant(5.8, r2, .42, top, 9); plant(.55, r2 + .1, .3, top, 7);

  // --- 懶骨頭區 ---
  box(S, 4.75, .05, 5.0, fur('#e8b23c'), [9.6, .03, -3.45], { ...nc, rad: .02 }); box(S, 4.35, .055, 4.6, fur('#f2c14e'), [9.6, .032, -3.45], { ...nc, rad: .02 });
  cyl(S, .42, .42, .07, OAK, [NEST[0], .42, NEST[1]]); cyl(S, .05, .16, .4, FRAME, [NEST[0], .21, NEST[1]]); box(S, .26, .03, .2, '#ecebf0', [NEST[0], .47, NEST[1]], { r: [0, .4, 0], rad: .01 });
  box(S, 4.8, .46, .55, WOOD, [9.5, .24, -.5], { rad: .03 }); box(S, 4.6, .04, .4, '#4b3426', [9.5, .47, -.5], nc); for (let i = 0; i < 9; i++) plant(7.45 + i * .51, -.5, .5, .24, 7, '#4b3426');
  lamp(6.9, .3); plant(11.3, -7.1, 1.35); plant(8.2, -7.2, .9);
  // 小機櫃（鱗鱗的）
  box(S, 1.1, 2.7, .9, '#3a3d4c', [6.9, 1.35, -7.3], { rad: .06 }); box(S, .94, 2.45, .05, '#22242f', [6.9, 1.35, -6.84]); for (let i = 0; i < 6; i++) box(S, .84, .3, .05, '#343747', [6.9, .4 + i * .38, -6.82], { rad: .02 });

  // --- 吧台和中島 ---
  g = group(S, [9.65, 0, 2.0]); box(g, 4.5, 1.0, .75, WOOD2, [0, .5, -.02]); slats(g, 4.5, .95, .5, .36); box(g, 4.7, .1, .95, OAK, [0, 1.05, 0], { rad: .03 });
  box(g, .8, .6, .5, '#3a3d4c', [-1.5, 1.4, -.05], { rad: .06 }); box(g, .5, .16, .1, '#e2572f', [-1.5, 1.55, .21]); box(g, .7, .05, .3, FRAME, [-1.5, 1.13, .25]); mug(g, -1.5, 1.15, .28, '#ecebf0'); ['#3f9d5a', '#f0b93a', '#e2572f', '#8a5fd0', '#3f7fe0'].forEach((c, i) => mug(g, -.7 + i * .22, 1.1, 0, c)); cyl(g, .3, .2, .12, '#ecebf0', [1.0, 1.16, 0]); [['#e2572f', -.1], ['#f0b93a', .08], ['#3f9d5a', 0]].forEach(([c, x], i) => ball(g, .1, c, [1.0 + x, 1.27, (i - 1) * .08]));
  const stool = (x, z) => { cyl(S, .27, .27, .09, WOOD, [x, .8, z]); cyl(S, .035, .035, .75, FRAME, [x, .4, z]); cyl(S, .22, .24, .04, FRAME, [x, .03, z]); }; [8.1, 9.1, 10.1, 11.1].forEach(x => stool(x, 3.05));
  g = group(S, [9.1, 0, 5.6]); box(g, 3.7, .95, 1.1, WOOD2, [0, .48, 0]); slats(g, 3.7, .92, .48, .53); box(g, 3.9, .1, 1.3, WHITE, [0, 1.0, 0], { rad: .03 }); box(g, .8, .03, .55, '#9a9ba6', [.3, 1.05, 0], { rad: .02 }); box(g, .66, .02, .42, '#5c5e6b', [.3, 1.066, 0], { rad: .02 }); cyl(g, .03, .03, .35, STEEL, [.3, 1.2, -.36]); box(g, .05, .05, .25, STEEL, [.3, 1.38, -.26]);
  cyl(g, .26, .16, .12, '#8fbdf0', [-1.1, 1.1, 0]); [['#e2572f', -.09], ['#f08a3c', .09], ['#3f9d5a', 0]].forEach(([c, x], i) => ball(g, .1, c, [-1.1 + x, 1.2, (i - 1) * .08]));
  [1.1, 1.4, 1.65].forEach(x => plant(9.1 + x, 5.55, .28, 1.04, 7)); cyl(S, .6, .6, .07, WHITE, [11.3, .85, 7.6]); cyl(S, .05, .3, .82, FRAME, [11.3, .42, 7.6]); plant(11.3, 7.6, .32, .88, 7); plant(6.7, 7.5, 1.15);
  // 小幫手充電站
  g = group(S, [-8.4, 0, 7.4]); box(g, 2.5, .16, .9, '#3a3d4c', [0, .08, 0]); box(g, 2.5, .8, .12, '#8a8fd0', [0, .5, -.42]); [-1, 0, 1].forEach(i => { cyl(g, .3, .32, .06, '#ecebf0', [i * .78, .19, 0]); box(g, .5, .08, .05, mat('#ffe08a', { emissive: '#ffc84a', emissiveIntensity: .7 }), [i * .78, .78, -.34]); });
  // 飲水機底座
  box(S, .72, 1.15, .66, '#f4f3f7', [-2.3, .58, -7.4], { rad: .1 }); box(S, .44, .34, .1, '#4a4b5a', [-2.3, .72, -7.06]); [['#e2572f', -.1], ['#3f7fe0', .1]].forEach(([c, x]) => box(S, .07, .1, .1, c, [-2.3 + x, .84, -7.0], { rad: .02 }));
  mergeStatic(S, scene);
}

function robot(accent) {
  const root = new T.Group(); const b = group(root);
  box(b, .46, .4, .4, '#fff7e6', [0, .72, 0], { rad: .14 }); box(b, .36, .24, .06, '#33404c', [0, .72, .19], { rad: .06 });
  [-1, 1].forEach(s => ball(b, .035, accent, [s * .085, .73, .225], { s: [1, 1.4, .5], cast: false }));
  box(b, .36, .34, .3, '#8fb0a0', [0, .34, 0], { rad: .1 }); cyl(b, .012, .012, .12, '#7b8590', [0, .97, 0]); ball(b, .04, accent, [0, 1.05, 0]);
  const legs = [-1, 1].map(s => { const l = group(b, [s * .1, .2, 0]); cap(l, .055, .08, '#51606e', [0, -.08, 0]); return l; });
  box(b, .3, .22, .22, '#e3b27a', [0, .4, .26], { rad: .02 });
  bakeParts(root); return { root, b, legs };
}

// ---------- 主程式 ----------
export function createOffice(stage, { onPoke = () => {}, inset = () => ({ right: 0, top: 0, bottom: 0 }) } = {}) {
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
  stage.prepend(renderer.domElement);
  const labels = document.createElement('div'); labels.className = 'labels'; stage.append(labels);

  const scene = new T.Scene(); scene.background = new T.Color('#e9c79a');
  const pm = new T.PMREMGenerator(renderer); scene.environment = pm.fromScene(new T.RoomEnvironment(), .04).texture; scene.environmentIntensity = .3;
  const hemi = new T.HemisphereLight('#f4f0ff', '#8f8aa8', .75); scene.add(hemi);
  const sun = new T.DirectionalLight('#ffe3b5', 2.5); sun.position.set(9, 18, 12); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 14, bottom: -14, near: 2, far: 46 }); sun.target.position.set(0, 0, 0); scene.add(sun.target); sun.shadow.normalBias = .035; sun.shadow.bias = -.0004; sun.shadow.radius = 5; scene.add(sun);
  const lamps = [[-7.8, 3.6, -5], [-8, 2.6, 1.4], [8.8, 3.2, 3.6], [8.6, 3.2, -2.6]].map(p => { const l = new T.PointLight('#ffb866', 0, 12, 1.5); l.position.set(...p); scene.add(l); return l; });

  buildRoom(scene);
  const accent = new T.MeshStandardMaterial({ color: '#7ea35c', emissive: '#7ea35c', emissiveIntensity: 1.1, roughness: .4 });

  // --- 角色就位 ---
  const cast = {
    dou: critter({ fur: '#37313a', light: '#fff3d8', dark: '#2c272f', lineColor: '#f3dcb4', eyeRing: '#6b5a55', scale: 1.5, build: c => BUILD.dou(c, accent) }),
    hu:  critter({ fur: '#d3a062', light: '#fff6e6', sleeve: '#5b8fd6', eyeRing: '#fff6e6', build: BUILD.hu }),
    lu:  critter({ fur: '#bd7a45', light: '#fff2df', dark: '#8d5632', sleeve: '#4fa79a', build: BUILD.lu }),
    lin: critter({ fur: '#e6c39a', light: '#f5dfc0', dark: '#c99a68', eyeZ: .455, build: BUILD.lin }),
    boss: critter({ fur: '#2a2a34', light: '#3b3b48', dark: '#1f1f27', sleeve: '#7d2437', iris: '#ffc83d', lineColor: '#ffd36b', noBlush: true, scale: 1.56, build: BUILD.boss }),
    yun: critter({ fur: '#d8b07a', light: '#fff3df', dark: '#b98d58', sleeve: '#fff3dc', eyeRing: '#fff3df', build: BUILD.yun }),
    wa:  critter({ fur: '#8bbf4d', light: '#f4eeb0', dark: '#77a83f', sleeve: '#fffdf6', eyeY: .82, eyeX: .27, eyeZ: .27, iris: '#f6c945', scale: 1.3, build: BUILD.wa }),
    pi:  critter({ fur: '#fbf8f0', light: '#fff', bird: true, leg: '#3b3431', iris: '#d9402f', eyeZ: .485, lineColor: '#f6e3a0', build: BUILD.pi }),
    bi:  critter({ fur: '#9a7c5c', light: '#fff8ec', dark: '#4a3e3b', head: '#4a3e3b', eyeRing: '#6b5a52', lineColor: '#fff3dc', build: BUILD.bi }),
    lan: critter({ fur: '#3f86dc', light: '#fff', head: '#20242f', bird: true, iris: '#f6c945', lineColor: '#f6c945', build: BUILD.lan }),
  };
  const home = HOME;
  for (const k in cast) { const c = cast[k]; c.key = k; scene.add(c.root); if (home[k]) { c.root.position.set(home[k][0], 0, home[k][1]); c.root.rotation.y = home[k][2]; }
    c.hit = put(c.root, new T.SphereGeometry(.75, 8, 6), new T.MeshBasicMaterial({ visible: false }), [0, 1, 0], { s: [1, 1.5, 1], cast: false }); c.hit.userData.key = k;
    c.label = document.createElement('div'); c.label.className = 'tag'; c.label.innerHTML = '<i></i><b></b>'; c.label.lastChild.textContent = STAFF[k].name; labels.append(c.label); }
  const dou = cast.dou; dou.root.position.set(...[JOBS.idle.at[0], 0, JOBS.idle.at[1]]);
  const emote = document.createElement('div'); emote.className = 'emote'; labels.append(emote);
  // 每個角色各有一個對話泡泡，才能同時講話
  const bubbles = {}; for (const k of [...Object.keys(cast), 'cat']) { const b = document.createElement('div'); b.className = 'say'; labels.append(b); bubbles[k] = { el: b, until: 0 }; }
  bubbles.dou.el.setAttribute('role', 'status');
  const tell = (k, t, ms = 4000) => { const b = bubbles[k]; b.el.textContent = t; b.el.classList.add('show'); b.until = Math.max(prev, performance.now()) + ms; };

  // --- 會動的東西 ---
  const rings = {}; for (const k of ['dou', ...Object.keys(home)]) rings[k] = put(scene, new T.RingGeometry(.92, 1.1, 48), new T.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: .85 }), [0, .075, 0], { r: [-Math.PI / 2, 0, 0], cast: false, receive: false });
  // 白板：真的任務步驟
  const clip = (g, s, w) => { s = String(s || ''); if (g.measureText(s).width <= w) return s; while (s && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  const board = canvasTex(1024, 540, (g, w, h, all = []) => {
    g.fillStyle = '#1b2233'; g.fillRect(0, 0, w, h);
    if (all.length > 1) {   // 好幾個任務：一行一個，附進度條
      g.fillStyle = '#ffffff'; g.font = '800 50px ' + FONT; g.fillText('任務進度', 44, 76); g.textAlign = 'right'; g.fillText(all.length + ' 個任務', w - 44, 76); g.textAlign = 'left';
      all.slice(0, 5).forEach((x, i) => { const y = 150 + i * 80, pl = x.s.plan || [], dn = pl.filter(p => p.status === 'completed').length, f = x.ph === 'done' ? 1 : pl.length ? dn / pl.length : 0; g.fillStyle = x.color; g.beginPath(); g.arc(62, y - 13, 14, 0, TAU); g.fill();
        g.fillStyle = x.ph === 'done' ? '#93a0ba' : '#f3f1ff'; g.font = '700 36px ' + FONT; g.fillText(clip(g, nameOf(x.s), w - 330), 94, y); g.textAlign = 'right'; g.fillText(x.ph === 'done' ? '完成' : pl.length ? dn + ' / ' + pl.length : '', w - 44, y); g.textAlign = 'left';
        g.fillStyle = '#39445c'; g.beginPath(); g.roundRect(94, y + 14, w - 138, 14, 7); g.fill(); if (f) { g.fillStyle = x.color; g.beginPath(); g.roundRect(94, y + 14, (w - 138) * f, 14, 7); g.fill(); } });
      return; }
    const s = all[0] && all[0].s, plan = (s && s.plan) || [], done = plan.filter(p => p.status === 'completed').length;
    g.fillStyle = '#ffffff'; g.font = '800 50px ' + FONT; g.fillText('任務進度', 44, 76); g.textAlign = 'right'; g.fillText(plan.length ? done + ' / ' + plan.length : '', w - 44, 76); g.textAlign = 'left';
    g.fillStyle = '#39445c'; g.beginPath(); g.roundRect(44, 98, w - 88, 20, 10); g.fill(); if (done) { g.fillStyle = '#7ea35c'; g.beginPath(); g.roundRect(44, 98, (w - 88) * done / plan.length, 20, 10); g.fill(); }
    if (!plan.length) { g.fillStyle = '#a08a72'; g.font = '600 42px ' + FONT; g.fillText(s && s.task ? clip(g, s.task.replace(/\s+/g, ' '), w - 100) : '等你丟任務過來', 48, 220); return; }
    const cur = plan.findIndex(p => p.status !== 'completed'), start = Math.max(0, Math.min((cur < 0 ? plan.length : cur) - 2, plan.length - 5));
    plan.slice(start, start + 5).forEach((p, i) => { const y = 182 + i * 76, ok = p.status === 'completed', on = p.status === 'in_progress';
      if (on) { g.fillStyle = '#34415f'; g.beginPath(); g.roundRect(30, y - 40, w - 60, 66, 16); g.fill(); }
      g.lineWidth = 6; g.strokeStyle = ok ? '#7ea35c' : on ? '#ee8434' : '#7a88a6'; g.beginPath(); g.roundRect(50, y - 28, 40, 40, 9); g.stroke();
      if (ok) { g.lineWidth = 8; g.lineCap = 'round'; g.beginPath(); g.moveTo(58, y - 8); g.lineTo(68, y + 3); g.lineTo(88, y - 26); g.stroke(); }
      g.fillStyle = ok ? '#93a0ba' : '#f3f1ff'; g.font = (on ? '800' : '600') + ' 38px ' + FONT; g.fillText(clip(g, (start + i + 1) + '. ' + p.content, w - 170), 116, y + 6); });
  });
  put(scene, new T.PlaneGeometry(4.7, 2.44), new T.MeshBasicMaterial({ map: board.tex, toneMapped: false }), [TABLE[0], 2.45, -7.765], { cast: false });
  document.fonts?.ready.then(() => board.redraw(list));
  // 牆上的鐘
  const clock = canvasTex(256, 256, (g, w) => { const d = new Date(); g.fillStyle = '#fffdf6'; g.beginPath(); g.arc(128, 128, 126, 0, TAU); g.fill(); g.strokeStyle = '#5a3d2b'; g.lineCap = 'round';
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; g.lineWidth = i % 3 ? 5 : 10; g.beginPath(); g.moveTo(128 + Math.sin(a) * 100, 128 - Math.cos(a) * 100); g.lineTo(128 + Math.sin(a) * 112, 128 - Math.cos(a) * 112); g.stroke(); }
    const hand = (a, l, lw) => { g.lineWidth = lw; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.sin(a) * l, 128 - Math.cos(a) * l); g.stroke(); };
    hand((d.getHours() % 12 + d.getMinutes() / 60) / 12 * TAU, 54, 14); hand(d.getMinutes() / 60 * TAU, 86, 9); });
  put(scene, new T.CircleGeometry(.39, 40), new T.MeshStandardMaterial({ map: clock.tex }), [-11.9, 3.1, 1.2], { cast: false, r: [0, Math.PI / 2, 0] });
  // 牆上的月曆：點了打開行事曆
  let calData = {}; const calendar = canvasTex(400, 480, (g, w, h) => { const d = new Date(), y = d.getFullYear(), m = d.getMonth(); g.fillStyle = '#fffdf6'; g.beginPath(); g.roundRect(0, 0, w, h, 20); g.fill(); g.fillStyle = '#d8664c'; g.beginPath(); g.roundRect(0, 0, w, 96, 20); g.fill(); g.fillRect(0, 60, w, 36);
    g.fillStyle = '#fff'; g.font = '900 54px ' + FONT; g.textAlign = 'center'; g.fillText((m + 1) + ' 月', w / 2, 68); const first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate(); g.font = '800 32px ' + FONT;
    for (let i = 1; i <= n; i++) { const c = (first + i - 1) % 7, r = Math.floor((first + i - 1) / 7), x = 34 + c * 55, yy = 144 + r * 60, k = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(i).padStart(2, '0'), o = calData[k] || {}; if (i === d.getDate()) { g.fillStyle = '#ffd98a'; g.beginPath(); g.arc(x, yy - 11, 27, 0, TAU); g.fill(); } g.fillStyle = (o.off ?? (c === 0 || c === 6)) ? '#c93f2c' : '#5a3d2b'; g.fillText(i, x, yy); if (o.ev) { g.fillStyle = '#2f7fd6'; g.beginPath(); g.arc(x, yy + 16, 5, 0, TAU); g.fill(); } } });
  box(scene, .06, 1.76, 1.48, '#17181f', [-11.95, 2.4, 3.1], { rad: .02 }); const calMesh = put(scene, new T.PlaneGeometry(1.36, 1.64), new T.MeshStandardMaterial({ map: calendar.tex, roughness: .6 }), [-11.91, 2.4, 3.1], { cast: false, r: [0, Math.PI / 2, 0] }); calMesh.userData.key = 'calendar';
  const cooler = put(scene, new T.BoxGeometry(.9, 2.2, .9), new T.MeshBasicMaterial({ visible: false }), [-2.3, 1.1, -7.4], { cast: false }); cooler.userData.key = 'water';
  // 窗外：白天、傍晚、晚上、下雨
  let wx = '';
  const mix = (a, b, k) => '#' + new T.Color(a).lerp(new T.Color(b), k).getHexString();
  const sky = canvasTex(1536, 380, (g, w, h) => { const E = light(), wet = /雨|雷/.test(wx), grey = wet || /陰/.test(wx), night = E.day < .35, warm = E.warm * (grey ? .35 : 1);
    const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, mix(mix('#0c0f38', grey ? '#9fb0bd' : '#6db8f0', E.day), '#d9694e', warm * .6)); l.addColorStop(1, mix(mix('#2c2f78', grey ? '#d5dde0' : '#dff3fb', E.day), '#ffc27a', warm * .9)); g.fillStyle = l; g.fillRect(0, 0, w, h);
    // 太陽沿著當天的軌跡走；晚上換月亮和星星
    const u = (E.h - E.rise) / (E.set - E.rise); if (!grey && u > -.04 && u < 1.04) { g.fillStyle = warm > .3 ? '#ffb45e' : '#fff3b0'; g.beginPath(); g.arc(60 + u * (w - 120), 220 - Math.sin(Math.max(0, Math.min(1, u)) * Math.PI) * 160, 30, 0, TAU); g.fill(); }
    if (night) { if (!grey) { g.fillStyle = '#fff6cf'; for (let i = 0; i < 50; i++) g.fillRect((i * 197) % w, (i * 53) % 170, 3, 3); g.beginPath(); g.arc(1240, 70, 26, 0, TAU); g.fill(); } }
    else { g.fillStyle = grey ? '#e6ebee' : '#ffffffdd'; [[140, 90, 1], [560, 130, .8], [980, 80, 1.1], [1350, 140, .8]].forEach(([x, y, k]) => { g.beginPath(); g.arc(x, y, 30 * k, 0, TAU); g.arc(x + 36 * k, y - 14 * k, 38 * k, 0, TAU); g.arc(x + 78 * k, y, 28 * k, 0, TAU); g.fill(); }); }
    // 城市天際線：遠近兩層，晚上亮窗
    [0, 1].forEach(layer => { for (let i = 0, x = -10; x < w; i++) { const bw = 46 + (i * 29 + layer * 17) % 48, bh = (layer ? 60 : 120) + (i * 67 + layer * 41) % 100; g.fillStyle = night ? (layer ? '#141641' : '#20235a') : layer ? ['#8d9bb8', '#a3aec6', '#98a4c0'][i % 3] : '#bccadd'; g.fillRect(x, h - bh, bw - 4, bh);
      for (let a = 8; a < bw - 14; a += 14) for (let b = 12; b < bh - 8; b += 20) if (!night || (i * 7 + a * 3 + b * 5 + layer) % 5 < 2) { g.fillStyle = night ? ['#ffd98a', '#ffe9b8', '#a9c4ff'][(a + b + i) % 3] : '#ffffff66'; g.fillRect(x + a, h - bh + b, 6, 9); } x += bw; } });
    if (wet) { g.strokeStyle = '#ffffff99'; g.lineWidth = 2.5; const o = performance.now() / 6; for (let i = 0; i < 150; i++) { const x = (i * 83) % w, y = (i * 131 + o) % (h + 40) - 20; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 5, y + 20); g.stroke(); } }
  });
  put(scene, new T.PlaneGeometry(15, 3.7), new T.MeshBasicMaterial({ map: sky.tex, toneMapped: false }), [4.4, 2.1, -7.95], { cast: false, receive: false });
  // 飲水機：水位就是 5 小時額度剩餘
  const glassMat = new T.MeshPhysicalMaterial({ color: '#d8f0fa', transparent: true, opacity: .32, roughness: .08, depthWrite: false });
  const waterMat = new T.MeshStandardMaterial({ color: '#4aa9e6', emissive: '#2f8fd0', emissiveIntensity: .25, roughness: .2 });
  put(scene, new T.CapsuleGeometry(.28, .46, 8, 24), glassMat, [-2.3, 1.66, -7.4], { cast: false }); cyl(scene, .2, .2, .08, '#eaf6fb', [-2.3, 1.18, -7.4]);
  const water = group(scene, [-2.3, 1.24, -7.4]); cyl(water, .245, .245, 1, waterMat, [0, .5, 0], { cast: false }); let quota = null, level = 0; water.visible = false;
  const quotaTag = document.createElement('div'); quotaTag.className = 'tag quota'; quotaTag.hidden = true; labels.append(quotaTag);
  // 全息螢幕：阿虎的程式碼、鱗鱗的終端機
  const holo = (x, y, z, ry, draw) => { const c = canvasTex(384, 256, draw); const m = put(scene, new T.PlaneGeometry(1.65, 1.1), new T.MeshBasicMaterial({ map: c.tex, transparent: true, opacity: 0, side: T.DoubleSide, toneMapped: false }), [x, y, z], { r: [-.12, ry, 0], cast: false, receive: false }); return { ...c, m, last: 0 }; };
  const panel = (g, w, h, c) => { g.fillStyle = '#20303cf0'; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 24); g.fill(); g.strokeStyle = c; g.lineWidth = 5; g.stroke(); };
  const code = holo(-1.75, 2.75, ROWS[1] - .5, .35, (g, w, h, t = 0) => { panel(g, w, h, '#8fd6a0'); const cs = ['#8fd6a0', '#7fb8f0', '#f6a8c0', '#f6c65b', '#cfd8de']; for (let i = 0; i < 7; i++) { const n = Math.floor(t * 1.6) + i, ind = (n * 5 % 3) * 26; let x = 34 + ind; const full = i < 6 ? 1 : t * 1.6 % 1; [70, 110, 50].forEach((l, j) => { const len = (l + (n * 37 + j * 19) % 40) * full; g.fillStyle = cs[(n + j) % 5]; g.beginPath(); g.roundRect(x, 30 + i * 30, len, 13, 6); g.fill(); x += len + 12; }); } });
  const term = holo(3.05, 3.0, ROWS[0] - .9, .1, (g, w, h, t = 0) => { panel(g, w, h, '#f6c65b'); g.font = '600 23px Consolas,monospace'; const ls = ['$ run task', '  loading…', '  ok', '$ check', '  running…', '  ok']; for (let i = 0; i < 6; i++) { const s = ls[(Math.floor(t * 2) + i) % 6]; g.fillStyle = s[0] === '$' ? '#f6c65b' : '#dfe8ec'; g.fillText(s, 32, 52 + i * 34); } if (t * 2 % 1 < .5) { g.fillStyle = '#f6c65b'; g.fillRect(210, 205, 13, 22); } });
  // 機櫃燈
  const leds = new T.InstancedMesh(new T.SphereGeometry(.034, 8, 6), new T.MeshBasicMaterial({ toneMapped: false }), 6 * 5); { const q = new T.Object3D(); let i = 0; [6.9].forEach(x => { for (let r = 0; r < 6; r++) for (let k = 0; k < 5; k++) { q.position.set(x - .3 + k * .1, .4 + r * .38, -6.78); q.updateMatrix(); leds.setMatrixAt(i, q.matrix); leds.setColorAt(i++, new T.Color('#5a6a76')); } }); scene.add(leds); }
  // 搖桿
  const crank = group(scene, [2.95, 1.25, ROWS[0]]); cyl(crank, .2, .2, .1, '#e9a83c', [0, 0, 0], { r: [Math.PI / 2, 0, 0] }); box(crank, .07, .36, .06, '#fff3dc', [0, .16, .07]); ball(crank, .075, '#e8605a', [0, .34, .1]);
  // 地球儀
  const globe = group(scene, [5.15, 1.5, ROWS[0]]); globe.scale.setScalar(.85); globe.rotation.z = .35;
  const earth = canvasTex(512, 256, (g, w, h) => { g.fillStyle = '#5fb2e6'; g.fillRect(0, 0, w, h); g.fillStyle = '#8bbf62'; [[90, 90, 48, 36], [130, 170, 26, 44], [270, 80, 40, 30], [285, 150, 34, 46], [370, 85, 68, 40], [430, 180, 30, 20]].forEach(([x, y, a, b]) => { g.beginPath(); g.ellipse(x, y, a, b, .3, 0, TAU); g.fill(); }); g.fillStyle = '#e8605a'; g.beginPath(); g.arc(415, 112, 9, 0, TAU); g.fill(); });
  const orb = put(globe, new T.SphereGeometry(.36, 32, 24), new T.MeshStandardMaterial({ map: earth.tex, roughness: .4 })); put(globe, new T.TorusGeometry(.43, .025, 8, 40, Math.PI * 1.1), mat('#e9a83c'), [0, 0, 0], { r: [0, 0, -Math.PI * .55] });
  // 火箭
  const rocket = group(scene, [5.95, 1.12, ROWS[0]]); put(rocket, new T.LatheGeometry([[0, 0], [.13, 0], [.17, .2], [.15, .46], [.07, .66], [0, .72]].map(p => new T.Vector2(...p)), 24), mat('#fff7e6', { side: T.DoubleSide })); put(rocket, new T.ConeGeometry(.1, .2, 20), mat('#e8605a'), [0, .66, 0]); ball(rocket, .06, '#5b8fd6', [0, .38, .14], { s: [1, 1, .5] });
  [0, 1, 2].forEach(i => { const f = group(rocket, [0, 0, 0], i / 3 * TAU); box(f, .05, .2, .16, '#e8605a', [0, .08, .19], { rad: .02 }); }); const flame = put(rocket, new T.ConeGeometry(.1, .4, 16), new T.MeshBasicMaterial({ color: '#ffb340', toneMapped: false }), [0, -.2, 0], { r: [Math.PI, 0, 0], cast: false });
  // 小幫手
  const bots = [-1, 0, 1].map(i => { const b = robot(accent); b.i = i; b.root.scale.multiplyScalar(.75); b.home = [-8.4 + i * .78, 7.4]; b.root.position.set(b.home[0], .22, b.home[1]); b.root.rotation.y = .3; scene.add(b.root); return b; });
  // 彩帶
  const N = 130, conf = new T.InstancedMesh(new T.PlaneGeometry(.13, .2), new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false }), N), bits = [];
  for (let i = 0; i < N; i++) { bits.push({ x: (Math.random() - .5) * 22, y: Math.random() * 7, z: (Math.random() - .5) * 15, v: 1.2 + Math.random() * 1.3, r: Math.random() * 6 }); conf.setColorAt(i, new T.Color(['#e8605a', '#f2b632', '#5b8fd6', '#7ea35c', '#f6a8c0'][i % 5])); }
  conf.visible = false; conf.frustumCulled = false; scene.add(conf);

  // --- 日常劇情 ---
  const crew = createCrew({ T, scene, cast, home, put, box, ball, cyl, cap, group, mat, fur, animate, canvasTex, robot, bakeParts, accent, tell, calm });
  const catTag = document.createElement('div'); catTag.className = 'tag'; catTag.innerHTML = '<b></b>'; catTag.firstChild.textContent = STAFF.cat.name; labels.append(catTag);
  const mark = put(scene, new T.RingGeometry(.22, .32, 32), new T.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0 }), [0, .08, 0], { r: [-Math.PI / 2, 0, 0], cast: false, receive: false });

  // --- 鏡頭 ---
  const camera = new T.PerspectiveCamera(24, 1, .5, 140); const ctl = new T.OrbitControls(camera, renderer.domElement);
  const dir = new T.Vector3(.16, .95, 1).normalize(); ctl.target.set(0, .75, 0);
  Object.assign(ctl, { enablePan: false, enableDamping: true, dampingFactor: .08, minAzimuthAngle: -.35, maxAzimuthAngle: 1.0, minPolarAngle: .45, maxPolarAngle: 1.25 });
  let W = 0, H = 0;
  function resize(reset) {
    W = stage.clientWidth; H = stage.clientHeight; if (!W || !H) return; const I = inset(), vw = Math.max(200, W - I.right), vh = Math.max(200, H - I.top - I.bottom);
    renderer.setSize(W, H); camera.aspect = W / H; camera.setViewOffset(W, H, I.right / 2, (I.bottom - I.top) / 2, W, H);
    // 讓整間辦公室剛好放進沒被面板蓋住的範圍：試著拉遠到每個角都看得到，每次都先置中
    const probe = new T.PerspectiveCamera(camera.fov, W / H, .5, 200), q = new T.Vector3(), t = new T.Vector3(), side = new T.Vector3(dir.z, 0, -dir.x).normalize(), X = ROOM.x + .3, F = ROOM.front + .3, K = ROOM.back;
    const corners = [[X, 0, F], [-X, -.3, F], [X, -.5, F], [X, 4.1, K], [-X, 4.1, K], [-X, 4.1, F]], half = Math.tan(camera.fov * Math.PI / 360); let dist = 18;
    for (; dist < 130; dist += .5) { let box; for (let i = 0; i < 6; i++) { probe.position.copy(t).addScaledVector(dir, dist); probe.lookAt(t); probe.updateMatrixWorld(); box = corners.map(c => q.set(...c).project(probe).clone());
        const mid = a => (Math.max(...box.map(b => b[a])) + Math.min(...box.map(b => b[a]))) / 2, mx = mid('x'), my = mid('y'); t.addScaledVector(side, mx * half * dist * W / H); t.y += my * half * dist / Math.hypot(dir.x, dir.z); }
      if (box.every(b => Math.abs(b.x) <= vw / W * .985 && Math.abs(b.y) <= vh / H * .985)) break; }
    if (reset || !ctl.moved) ctl.target.copy(t);
    ctl.minDistance = dist * .4; ctl.maxDistance = dist * 1.12;
    const d = reset ? dir.clone() : camera.position.clone().sub(ctl.target).normalize(); camera.position.copy(ctl.target).addScaledVector(d, dist); ctl.update();
  }
  camera.position.copy(ctl.target).add(dir); resize(true); new ResizeObserver(() => resize(false)).observe(stage);

  // --- 點角色 ---
  const ray = new T.Raycaster(), ptr = new T.Vector2(), hits = [...Object.values(cast).map(c => c.hit), ...crew.hits, calMesh, cooler], ground = new T.Plane(new T.Vector3(0, 1, 0), 0), spot = new T.Vector3(); let down = null, hover = null;
  const pick = e => { const r = renderer.domElement.getBoundingClientRect(); ptr.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ptr, camera); return ray.intersectObjects(hits, false).find(x => x.object.userData.key !== 'boss' || crew.bossIn)?.object.userData.key || null; };
  renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const k = pick(e); if (k) { poke(k); onPoke(k, jobOf(k)); } else if (ray.ray.intersectPlane(ground, spot) && Math.abs(spot.x) < ROOM.x && spot.z > ROOM.back && spot.z < ROOM.front && crew.bossTo(spot.x, spot.z)) { mark.position.set(spot.x, .08, spot.z); mark.material.opacity = 1; } } down = null; });
  renderer.domElement.addEventListener('pointermove', e => { if (down) return; hover = pick(e); renderer.domElement.style.cursor = hover ? 'pointer' : 'grab'; });
  renderer.domElement.addEventListener('dblclick', () => resize(true));

  // --- 狀態 ---
  // 所有對話的任務都在同一間辦公室：每個任務由一位員工負責，撞到同一位就請有空的人接手；黑糖跟著主要的那一個
  let list = [], lead = null, phase = 'idle', color = new T.Color('#7ea35c'), boardKey = '', doneAt = -99, time = 0, jobs = {}, first = true; const doneOf = new Map(), seat = new Map();
  const busy = () => phase !== 'idle' && !(phase === 'done' && time - doneAt > 12);   // Claude 收工一陣子後，辦公室回到日常
  const has = ph => list.some(x => x.ph === ph), nameOf = s => String(s.task || s.project || '任務').replace(/\s+/g, ' ').trim();
  function setState(items) {
    list = items.map(x => ({ ...x, ph: jobKey(x.s) }));
    const ids = new Set(list.map(x => x.s.id)); for (const m of [doneOf, seat]) for (const id of m.keys()) if (!ids.has(id)) m.delete(id);
    for (const x of list) { if (x.ph !== 'done') doneOf.delete(x.s.id); else if (!doneOf.has(x.s.id)) { doneOf.set(x.s.id, first && list.length > 1 ? -99 : time); if (!first || list.length === 1) doneAt = time; } }
    if (items.length) first = false;
    const on = list.filter(x => x.ph !== 'idle' && x.ph !== 'done');
    // 主要任務：等你確認的優先，其次維持原本那個，才不會一直換來換去
    lead = on.find(x => x.ph === 'waiting') || on.find(x => lead && x.s.id === lead.s.id) || on[0] || list.find(x => x.ph === 'done') || null;
    phase = lead ? lead.ph : 'idle'; color.set(lead ? lead.color : '#7ea35c');
    // 分配座位：同一個任務盡量留在同一個人手上
    const prevSeat = new Map(seat), taken = {}, desks = ['hu', 'lu', 'lin', 'lan', 'wa', 'pi', 'yun', 'bi']; seat.clear(); jobs = {};
    const give = (x, k, act) => { taken[k] = 1; seat.set(x.s.id, k); jobs[k] = { act, x }; }, order = [...on].sort((a, b) => (a.s.startedAt || 0) - (b.s.startedAt || 0) || (a.s.id < b.s.id ? -1 : 1)), rest = [];
    for (const x of order) { const J = JOBS[x.ph]; if (J.who && !taken[J.who]) give(x, J.who, J.act); else if (x === lead && !J.who) seat.set(x.s.id, 'dou'); else rest.push(x); }
    for (const x of rest) { const old = prevSeat.get(x.s.id), k = desks.includes(old) && !taken[old] ? old : desks.find(d => !taken[d]); if (k) give(x, k, { thinking: 'think', waiting: 'wave', reading: 'read', searching: 'read' }[x.ph] || 'type'); }
    const key = JSON.stringify(list.map(x => [x.s.id, x.s.task, x.ph, (x.s.plan || []).map(p => [p.content, p.status])])); if (key !== boardKey) { boardKey = key; board.redraw(list); }
    for (const k in cast) { const w = jobOf(k), L = cast[k].label; L.classList.toggle('on', !!w); L.style.setProperty('--dot', w ? w.color : ''); }
  }
  // 這位員工現在替 Claude 做哪個任務；細節列在右邊的員工名單
  const jobOf = k => jobs[k] ? jobs[k].x : k === 'dou' && lead && !JOBS[phase].who && busy() ? lead : null;
  function poke(k = 'dou') { if (cast[k]) cast[k].poke = 1; }
  const say = (text, ms = 7000, who = 'dou') => tell(who, text, ms);

  let calDay = 0;
  // 員工大頭照：把角色暫時搬進小攝影棚拍一張，再放回原位
  function portraits(px = 320) {
    const studio = new T.Scene(); studio.background = new T.Color('#fbe3b8'); studio.environment = scene.environment; studio.environmentIntensity = .45;
    studio.add(new T.HemisphereLight('#fff4dd', '#d9a878', .8)); const key = new T.DirectionalLight('#ffeccb', 2.2); key.position.set(3, 5, 6); studio.add(key);
    const cam = new T.PerspectiveCamera(24, 1, .1, 50), out = {}, pr = renderer.getPixelRatio();
    renderer.setPixelRatio(1); renderer.setSize(px, px, false);
    const shoot = (k, root, y, dist) => { const pos = root.position.clone(), rot = root.rotation.y; studio.add(root); root.position.set(0, 0, 0); root.rotation.y = .16;
      const seen = root.visible; root.visible = true; cam.position.set(0, y + dist * .05, dist); cam.lookAt(0, y, 0); renderer.shadowMap.needsUpdate = true; renderer.render(studio, cam); out[k] = renderer.domElement.toDataURL('image/png'); scene.add(root); root.position.copy(pos); root.rotation.y = rot; root.visible = seen; };
    for (const k in cast) { const c = cast[k], cur = c.cur, b = c.blink; c.cur = {}; c.blink = 2; for (const i in c.items) c.items[i].visible = false; animate(c, 'stand', 0, true); c.head.rotation.set(0, 0, 0); shoot(k, c.root, c.root.scale.x * 1.145, 7.3 * c.root.scale.x / 1.38); c.cur = cur; c.blink = b; }
    shoot('cat', crew.cat.root, .6 * SIZE * 1.1, 4.3 * SIZE * 1.1); shoot('bots', bots[0].root, .62 * .75, 3.4 * .75);
    renderer.setPixelRatio(pr); renderer.setSize(W, H); renderer.render(scene, camera); return out;
  }

  // 背景：顏色由頁面的選單決定，晚上深、白天淺；中間亮、四周暗，加一點細顆粒避免出現色階
  let tone = [216, 38]; const shade = (night, day, d) => mix(`hsl(${tone[0]}, ${tone[1]}%, ${night}%)`, `hsl(${tone[0]}, ${tone[1] * .6}%, ${day}%)`, d);
  const backdrop = canvasTex(640, 360, (g, w, h) => { const d = light().day, l = g.createRadialGradient(w * .4, h * .46, 0, w * .4, h * .46, w * .68);
    l.addColorStop(0, shade(25, 78, d)); l.addColorStop(.55, shade(16, 67, d)); l.addColorStop(1, shade(9, 52, d)); g.fillStyle = l; g.fillRect(0, 0, w, h);
    const im = g.getImageData(0, 0, w, h), a = im.data; for (let i = 0; i < a.length; i += 4) { const n = (Math.random() - .5) * 5; a[i] += n; a[i + 1] += n; a[i + 2] += n; } g.putImageData(im, 0, 0); });
  backdrop.tex.colorSpace = T.SRGBColorSpace; scene.background = backdrop.tex;
  function daylight() { const E = light(), n = 1 - E.day, wet = /雨|雷|陰/.test(wx) ? .75 : 1; sun.intensity = lerp(1.35, 2.2 * wet, E.day); sun.color.set(mix(mix('#e6e2ff', '#fff0d8', E.day), '#ffae70', E.warm * .7)); hemi.intensity = lerp(.55, .5, E.day); lamps.forEach(l => l.intensity = 7 * n); backdrop.redraw(); sky.redraw(); clock.redraw(); const k = new Date().getDate(); if (k !== calDay) { calDay = k; calendar.redraw(); } }
  daylight(); setInterval(daylight, 30000);

  const v = new T.Vector3();
  const place = (el, x, y, z) => { v.set(x, y, z).project(camera); el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`; };
  let douKey = null, douPath = [], prev = performance.now(), skyT = 0, frames = 0;
  // 電腦跟不上時自動降畫質：先降解析度，再讓陰影隔格更新（分頁在背景被瀏覽器降速的不算）
  let last = 0, slow = 0, ratio = renderer.getPixelRatio(), halfShadow = false;
  const loop = now => { requestAnimationFrame(loop); const g = now - last; last = now;
    if (phase !== 'idle' && document.hasFocus() && g < 120) { slow = Math.max(0, slow + (g > 27 ? 1 : -1)); if (slow > 60) { slow = 0; if (ratio > .85) { ratio = Math.max(.8, ratio * .8); renderer.setPixelRatio(ratio); renderer.setSize(W, H); } else halfShadow = true; } }
    renderer.shadowMap.autoUpdate = !halfShadow; if (halfShadow && frames % 2) renderer.shadowMap.needsUpdate = true;
    frame(now); };
  function frame(now) {
    const gap = now - prev; if (!busy() && gap < 30) return;      // 待命時降到約 30fps 省電
    if (gap <= 0) return; const dt = Math.min(.05, gap / 1000); prev = now; time += dt; frames++;
    const B = busy(), J = JOBS[B ? phase : 'idle'];
    // 黑糖走路（Claude 忙的時候跟著任務走，其他時候照劇情）
    const p = dou.root.position, d = Math.hypot(J.at[0] - p.x, J.at[1] - p.z), key = B ? phase : ''; let face, pose = J.pose;
    if (key !== douKey) { douKey = key; douPath = B ? crew.route([p.x, p.z], J.at) : []; }
    if (B) {
    let st = dt * (d > 3 ? 5.2 : 3.6); while (douPath.length && st > 0) { const [x, z] = douPath[0], ex = x - p.x, ez = z - p.z, e = Math.hypot(ex, ez); if (e <= st) { p.x = x; p.z = z; douPath.shift(); st -= e; } else { p.x += ex / e * st; p.z += ez / e * st; st = 0; } face = e > .01 ? Math.atan2(ex, ez) : face; pose = 'walk'; }
    if (face === undefined) face = Math.atan2(J.look[0] - p.x, J.look[1] - p.z);
    let da = (face - dou.root.rotation.y) % TAU; if (da > Math.PI) da -= TAU; if (da < -Math.PI) da += TAU; dou.root.rotation.y += da * (1 - Math.exp(-9 * dt));
    p.y = damp(p.y, pose === 'sleep' ? .38 : 0, 8, dt);
    animate(dou, pose, dt, calm); dou.items.folder.visible = !['idle', 'done', 'waiting', 'thinking', 'publishing'].includes(phase); }
    // 其他員工
    const party = time - doneAt < 9 && doneAt >= 0;
    crew.update(dt, time, { jobs, busy: B, party });
    const lu = cast.lu; lu.items.page.rotation.y = -((time * .7) % 1) * Math.PI;
    if (lu.items.glass.visible) lu.root.position.x = damp(lu.root.position.x, home.lu[0] + Math.sin(time * 1.1) * .8, 5, dt);
    mark.material.opacity = Math.max(0, mark.material.opacity - dt * 1.4); mark.visible = mark.material.opacity > 0;
    // 光環
    for (const k in rings) { const m = rings[k], w = jobOf(k), q = cast[k].root.position; m.visible = !!w; if (w) { m.position.set(q.x, .075, q.z); m.scale.setScalar(SIZE * 1.1 + Math.sin(time * 4) * .04); m.material.color.set(w.color); } }
    accent.color.lerp(color, .15); accent.emissive.copy(accent.color);
    // 設備
    const fade = (h, on) => { h.m.material.opacity = damp(h.m.material.opacity, on ? 1 : 0, 9, dt); h.m.visible = h.m.material.opacity > .02; if (h.m.visible && time - h.last > .09) { h.last = time; h.redraw(time); } };
    fade(code, has('editing')); fade(term, has('running'));
    if (frames % (has('running') ? 5 : 40) === 0) { const cc = new T.Color(); for (let i = 0; i < leds.count; i++) leds.setColorAt(i, cc.set(Math.random() < (has('running') ? .65 : .3) ? ['#8fe36b', '#ffc94d', '#6cc7ff'][i % 3] : '#5a6a76')); leds.instanceColor.needsUpdate = true; }
    if (has('running')) crank.rotation.z -= dt * 6; orb.rotation.y += dt * (has('web') ? 4 : .25);
    const L = has('publishing') ? (time % 2.8) / 2.8 : 0; rocket.position.y = 1.12 + (L > .2 ? Math.pow((L - .2) / .8, 2) * 8 : 0); rocket.position.x = 5.95 + (L && L < .2 ? Math.sin(time * 60) * .015 : 0); flame.visible = L > 0; flame.scale.y = .8 + Math.random() * .5;
    bots.forEach((b, n) => { const go = has('delegating'); let tx = b.home[0], tz = b.home[1], ty = .22; if (go) { const a = time * .75 + n * 2.1; tx = 1 + Math.sin(a) * 2.7; tz = 5.7 + Math.cos(a) * 1.5; ty = .05; } const q = b.root.position, ex = tx - q.x, ez = tz - q.z, e = Math.hypot(ex, ez), st = Math.min(e, dt * 4.2); if (e > .01) { q.x += ex / e * st; q.z += ez / e * st; } q.y = damp(q.y, e < .4 ? ty : .05, 8, dt);
      const mv = e > .03; const f = mv ? Math.atan2(ex, ez) : .3; let r = (f - b.root.rotation.y) % TAU; if (r > Math.PI) r -= TAU; if (r < -Math.PI) r += TAU; b.root.rotation.y += r * (1 - Math.exp(-8 * dt)); b.b.position.y = mv ? Math.abs(Math.sin(time * 11 + n)) * .07 : 0; b.legs.forEach((l, i) => l.rotation.x = mv ? Math.sin(time * 11 + n + i * Math.PI) * .8 : 0); });
    conf.visible = party; if (party) { const q = new T.Object3D(); bits.forEach((b, i) => { b.y -= b.v * dt; if (b.y < 0) b.y += 7; q.position.set(b.x + Math.sin(time * 2 + b.r) * .2, b.y, b.z); q.rotation.set(time * 2 + b.r, time * 3 + b.r, 0); q.updateMatrix(); conf.setMatrixAt(i, q.matrix); }); conf.instanceMatrix.needsUpdate = true; }
    if (quota !== null) { level = damp(level, quota, 2, dt); water.scale.y = Math.max(.01, level / 100 * .84); }
    if (/雨|雷/.test(wx) && time - skyT > .1) { skyT = time; sky.redraw(); }
    ctl.update(); renderer.render(scene, camera);
    // 名牌與對話泡泡
    for (const k in cast) { const c = cast[k]; c.label.hidden = !c.root.visible; if (c.root.visible) place(c.label, c.root.position.x, 0, c.root.position.z + .55); c.label.classList.toggle('hover', hover === k); }
    const cq = crew.cat.root.position; place(catTag, cq.x, cq.y, cq.z + .5); catTag.hidden = hover !== 'cat';
    const low = !B && crew.shownOf('dou') === 'sleep'; if (!B) { emote.textContent = 'Zzz'; emote.dataset.k = 'Zzz'; } else { emote.textContent = J.emote || ''; emote.dataset.k = J.emote || ''; }
    for (const k in bubbles) { const b = bubbles[k]; if (now > b.until) { b.el.classList.remove('show'); continue; } const q = k === 'cat' ? cq : cast[k].root.position; place(b.el, q.x, k === 'cat' ? q.y + .95 : 2.0 + (crew.shownOf(k) === 'sit' || (k === 'dou' && low) ? -.3 : 0), q.z); b.el.style.zIndex = Math.round(q.z * 10 + 100); }
    place(emote, p.x + .4, low ? 1.95 : 2.05, p.z); emote.hidden = (B ? !J.emote || d > .06 : !low) || bubbles.dou.el.classList.contains('show');
    if (quota !== null) place(quotaTag, -2.3, 2.5, -7.4);
  }
  // 把鏡頭拉近的動作交給使用者：滾輪縮放、拖曳轉角度、雙擊復原
  setState([]); requestAnimationFrame(loop);

  return {
    setState, poke, say, tell, portraits, jobOf, active: () => [...Object.keys(jobs), ...(busy() && !JOBS[phase].who ? [phase === 'delegating' ? 'bots' : 'dou'] : []), ...(has('delegating') ? ['bots'] : [])], seatOf: id => seat.get(id) || null, leadId: () => lead && lead.s.id, resize: () => resize(false), resetView: () => resize(true),
    setQuota(left) { quota = left == null ? null : Math.max(0, Math.min(100, left)); water.visible = quota !== null; quotaTag.hidden = quota === null; if (quota !== null) { quotaTag.textContent = '額度剩 ' + Math.round(quota) + '%'; waterMat.color.set(quota < 10 ? '#e8605a' : quota < 30 ? '#f2b632' : '#4aa9e6'); waterMat.emissive.copy(waterMat.color); } },
    setWeather(t) { wx = String(t || ''); daylight(); },
    setTheme(h, sat) { tone = [h, sat]; backdrop.redraw(); },
    // 白天／晚上：null 是照實際時間
    setNight(on) { forced = on === null ? null : on ? 21 : 12; daylight(); }, isNight: () => light().day < .35,
    setCalendar(d) { calData = d; calendar.redraw(); },
    crew, light,
    stats: () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, frames, phase, ratio, halfShadow }),
    // 測試用：快轉幾秒、拉近看某個角色
    where: () => crew.shown(),
    advance(sec) { for (let i = 0; i < sec * 30; i++) frame(prev + 33.4); },
    closeup(k) { const q = cast[k].root.position; ctl.target.set(q.x, 1.5, q.z); ctl.minDistance = 1; camera.position.set(q.x + .8, 3.2, q.z + 7.4); ctl.update(); },
    bench(n = 40) { const gl = renderer.getContext(), px = new Uint8Array(4), t = performance.now(); for (let i = 0; i < n; i++) { renderer.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - t) / n; },
  };
}
