// TechVis: actions, panels, keyboard, project files.
import * as THREE from 'three';
import { A, $, h, icon, uid, clamp, deg, rad, V3, Q4, fmtLen, commit, undo, redo, canUndo, canRedo, resetHistory, hooks, edits, blankProject, download, handleGet, dbPut, dbGet } from './core.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as PR from './props.js';
import * as SH from './shots.js';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import * as D from './data.js';
import { inspectPly } from './ply.js';
import * as VW from './viewer.js';
import { cam, canvas, stage, view, RT, invalidate, spark } from './viewer.js';
import { gradeUniforms, paintPixels } from './grade.js';
import * as IT from './items.js';
import * as MS from './measure.js';
import * as OUT from './outbox.js';
import { fileSafe } from './outbox.js';
import { storyboard, webPage } from './handout.js';
import * as WK from './walks.js';
import * as LK from './links.js';
import * as TH from './thumbs.js';
import * as PB from './playbook.js';
import * as SP from './shotparse.js';
import * as ST from './store.js';
import * as MG from './merge.js';
import * as SUN from './sun.js';
import * as SCH from './schedule.js';
import * as ED from './editorial.js';
import { practiceFile, PRACTICE_FILE } from './practice.js';
import { createTour } from './tour.js';
import { find, selected, lookShot, optics, dofLimits, evalShot, travel, pathPoints, rebuildHelpers, syncFx, setupGizmo, updateLabels, applyView, tiltPanRoll } from './items.js';

const S = () => A.S;
const U = A.U;
// Where the project is kept: see "where the project is kept (store.js)" further down.
// ---------- the app's own errors (Phase 2.6): sent to the server this page came from, where its admin sees them on
// /server.html; in the static edition kept in this browser only (Settings, Advanced), never sent anywhere ----------
const ERR_KEY = 'techvis103.errors', errSeen = new Set(), errWaiting = [];
let errWhere = null, errSent = 0; // null until the boot knows whether there is a server
function reportError(message, stack, where) {
  message = String(message || ''); if (!message || /^Script error\.?$|ResizeObserver loop/.test(message)) return; // a cross-origin script's, and a browser notice that is not an error
  const key = message + '|' + String(stack || '').slice(0, 200); if (errSeen.has(key) || errSeen.size > 100) return; errSeen.add(key);
  const e = { at: Date.now(), message: message.slice(0, 500), stack: String(stack || '').slice(0, 4000), where: String(where || '').slice(0, 300), build: '1.0.3' };
  if (errWhere === null) { errWaiting.push(e); return; }
  if (errWhere === 'server') { if (errSent++ < 30) fetch('api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(e) }).catch(() => {}); return; }
  try { const list = JSON.parse(localStorage.getItem(ERR_KEY) || '[]'); list.unshift(e); localStorage.setItem(ERR_KEY, JSON.stringify(list.slice(0, 50))); } catch { /* private window */ }
}
const localErrors = () => { try { return JSON.parse(localStorage.getItem(ERR_KEY) || '[]'); } catch { return []; } };
function errorsGoTo(where) { errWhere = where; for (const e of errWaiting.splice(0)) reportError(e.message, e.stack, e.where); }
window.addEventListener('error', (ev) => reportError(ev.message, ev.error && ev.error.stack, ev.filename ? `${ev.filename.split('/').pop()}:${ev.lineno}` : ''));
window.addEventListener('unhandledrejection', (ev) => { const r = ev.reason; reportError(r && r.message ? r.message : String(r), r && r.stack, 'a promise'); });
const store = { repo: ST.browserRepo, server: null, me: null, base: null, page: null, review: null, reviewData: null, readOnly: false, pid: '', rev: 0, savedAt: 0, last: '', extra: false, adopt: false, state: 'idle', why: '', when: 0, job: null, again: false, timer: 0, fileAt: -1 };
const newPid = () => 'p-' + Date.now().toString(36) + '-' + uid();
store.pid = newPid();
let inspLive = []; // callbacks that refresh inspector readouts without rebuilding inputs
// While a camera or a thing is being moved the panel keeps up: the plain numbers (f.quick) on every frame, the ones that take
// working out (the speed of the move, room for the rig) as often as this computer has time for.
let inspMoving = false, inspSlowAt = 0, inspCost = 0;
function inspFollow() {
  inspMoving = true;
  try {
    for (const f of inspLive) if (f.quick) f();
    const now = performance.now(); if (now - inspSlowAt < Math.max(140, inspCost * 15)) return;
    inspSlowAt = now; for (const f of inspLive) if (!f.quick) f(); inspCost = performance.now() - now;
  } finally { inspMoving = false; }
}
// A row of figures with a word under each: set(i, text) changes only what is different.
function figures(...names) {
  const b = names.map(() => h('b')), w = names.map((n) => h('span', null, n)), el = h('div', { class: 'readout' }, names.map((n, i) => h('div', null, b[i], w[i])));
  return { el, word: (i, v) => { if (w[i].textContent !== v) w[i].textContent = v; }, set: (i, v) => { if (b[i].textContent !== v) b[i].textContent = v; } };
}

// ---------- small UI kit ----------
// A message over the view. With `act` it carries one button (Undo, mostly) and stays a little longer.
function toast(msg, ms = 2600, act) {
  const t = $('#toast'); toast.undo = false;
  t.replaceChildren(...[h('span', null, msg), act ? h('button', { class: 'btn sm', onclick: () => { t.hidden = true; act.fn(); } }, act.label) : null].filter(Boolean));
  t.classList.toggle('act', !!act);
  t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, act ? Math.max(ms, 7000) : ms);
}
// An Undo toast belongs to the change it names: the next change, undo or redo takes it away (dropUndoToast), and
// it does nothing while a video is being made or a Playbook picture has the scene.
// Over the Playbook, the pictures it was taking are of the scene before the Undo, so they are taken again.
const undoToast = (msg) => { toast(msg, 7000, { label: 'Undo', fn: () => { if (!U.recording) afterPreview(() => { undo(); if (pbOpen && modalOpen() && $('#modal .pbx')) playbookMenu(pbOpen, true); }); } }); toast.undo = true; };
// One way out for every exported file: named the same way, saved in the folder chosen in Export (or in Downloads), and said
// the same way, with a Share button on the message.
const namedFor = () => ({ version: ui.xp.names === 'version' ? Math.max(1, S().cut.version || 1) : 0, date: ui.xp.names === 'date' ? new Date().toLocaleDateString('sv-SE') : '' });
const outName = (what, ext, o) => OUT.fileName(S().name, what, ext, { ...namedFor(), ...o });
// What a file is, said when it is made: the project may be another one, or have more shots, by the time it is shared.
const stamped = (f, said = '') => Object.assign(f, { of: S().name, said: said || f.name }), cutWords = () => `${pl(cutShots().length, 'shot')}, ${runFmt(cutRuntime())} long`;
async function sendOut(name, data, type, what, more = '', ms = 5000) {
  const f = stamped(await OUT.save(name, data, type));
  toast(`${what} saved ${OUT.whereWords(f)}.${more ? ` ${more}` : ''}`, ms, { label: 'Share', fn: () => passOn([f]) });
  return f;
}
function field(label, ...ctl) { return h('div', { class: 'f' }, h('label', null, label), h('div', { class: 'ctl' }, ...ctl)); }
function live() { rebuildHelpers(); syncFx(); for (const f of inspLive) f(); invalidate(); }
function done() { if (commit()) { renderLeft(); renderSeq(); } }
function num(obj, key, { min, max, step = 0.1, scale = 1, digits = 2, onset, width } = {}) {
  const el = h('input', { type: 'number', step, min, max, value: +(obj[key] * scale).toFixed(digits), style: width ? { width } : null });
  el.addEventListener('input', () => { const v = parseFloat(el.value); if (!Number.isFinite(v)) return; obj[key] = clamp(v, min ?? -1e9, max ?? 1e9) / scale; onset && onset(); live(); });
  el.addEventListener('change', () => { el.value = +(obj[key] * scale).toFixed(digits); done(); }); // the box shows what was kept, limits included
  return el;
}
function vecNum(obj, key, i, opts = {}) {
  const proxy = { get v() { return obj[key][i]; }, set v(x) { obj[key][i] = x; } };
  return num(proxy, 'v', opts);
}
function slider(obj, key, { min, max, step = 0.01, fmt = (v) => v.toFixed(2), onset } = {}) {
  const val = h('span', { class: 'val' }, fmt(obj[key]));
  const el = h('input', { type: 'range', min, max, step, value: obj[key] });
  el.addEventListener('input', () => { obj[key] = parseFloat(el.value); onset && onset(); val.textContent = fmt(obj[key]); live(); }); // the value kept, if onset stopped it short
  el.addEventListener('change', () => { el.value = obj[key]; done(); });
  el.sync = () => { if (document.activeElement !== el) { el.value = obj[key]; val.textContent = fmt(obj[key]); } }; // for values that change under it, with the playhead
  return [el, val];
}
function seg(options, get, set) {
  const el = h('div', { class: 'seg' });
  const draw = () => { el.replaceChildren(...options.map((o) => h('button', { class: get() === o.v ? 'on' : '', title: o.title, onclick: () => { set(o.v); draw(); } }, o.name))); };
  draw();
  return el;
}
// Options with a `g` are grouped under that heading, in the order the groups first appear.
function selectEl(options, value, onchange) {
  const opt = (o) => h('option', { value: o.v, selected: String(o.v) === String(value) }, o.name);
  const groups = []; for (const o of options) { let gr = groups.find((x) => x.g === o.g); if (!gr) groups.push(gr = { g: o.g, list: [] }); gr.list.push(o); }
  const el = h('select', { onchange: () => onchange(el.value) }, groups.map((gr) => (gr.g ? h('optgroup', { label: gr.g }, gr.list.map(opt)) : gr.list.map(opt))));
  return el;
}
// Number lists in a menu: the value comes back as a number, and a value not in the list still shows.
function numSelect(list, get, set, name = String) {
  const v = get(), all = list.some((x) => Math.abs(x - v) < 1e-3) ? list : [...list, v].sort((a, b) => a - b);
  return selectEl(all.map((x) => ({ v: x, name: name(x) })), all.find((x) => Math.abs(x - v) < 1e-3), (x) => set(Number(x)));
}
function check(label, get, set, title) {
  const i = h('input', { type: 'checkbox', checked: get(), onchange: () => set(i.checked) });
  return h('label', { class: 'chk', title }, i, label);
}
// Where something is, as three boxes that keep up with a drag in the view: X and Y along the floor, Z up, in the colours of
// the arrows. The world's own axes are x, z along the floor and y up, so the order here is 0, 2, 1.
function xyzRow(pos, onset, label = 'Position') {
  const boxes = [['x', 0], ['y', 2], ['z', 1]].map(([n, i]) => { const p = { get v() { return pos()[i]; }, set v(x) { pos()[i] = x; } }; return [n, num(p, 'v', { step: 0.05, onset }), i]; });
  const f = () => { for (const [, el, i] of boxes) if (document.activeElement !== el) { const v = String(+pos()[i].toFixed(2)); if (el.value !== v) el.value = v; } }; f.quick = true; inspLive.push(f); f();
  return h('div', { class: 'f xyz' }, h('label', null, label), h('div', { class: 'ctl' }, boxes.map(([n, el]) => h('label', { class: 'ax a' + n, title: { x: 'X, along the floor, in metres', y: 'Y, along the floor, in metres', z: 'Z, up, in metres' }[n] }, h('b', null, n.toUpperCase()), el))));
}
function turnRow(label, obj, onset) {
  const s = slider(obj, 'rotY', { min: -180, max: 180, step: 1, fmt: (v) => `${v.toFixed(0)}°`, onset }), f = () => s[0].sync(); f.quick = true; inspLive.push(f); return field(label, ...s);
}
function text(obj, key, { cls, placeholder, area, keep } = {}) {
  const el = h(area ? 'textarea' : 'input', { type: area ? null : 'text', class: cls, placeholder, value: obj[key] || '', spellcheck: !!area });
  let last = obj[key] || '';
  el.addEventListener('input', () => { obj[key] = el.value; });
  el.addEventListener('change', () => { if (keep && !el.value.trim()) obj[key] = el.value = last; last = obj[key] || ''; done(); renderLeft(); }); // a name cannot be left blank
  return el;
}
function btn(label, onclick, cls = '', title) { return h('button', { class: 'btn ' + cls, onclick, title }, label); }
const xBtn = (fn) => h('button', { class: 'btn ghost x', title: 'Close (Esc)', onclick: fn }, icon('close'));
function menu(anchor, build) {
  closeMenu();
  const m = h('div', { class: 'menu' });
  build(m);
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = clamp(r.left, 8, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.max(8, r.bottom + m.offsetHeight + 8 > innerHeight ? r.top - m.offsetHeight - 4 : r.bottom + 4) + 'px'; // a tall menu (Settings on a small screen) stays on screen, and scrolls
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  // The button that opened it toggles it itself, even when the header was redrawn while it was open.
  const own = (t) => anchor.contains(t) || (anchor.dataset.menu && t.closest && t.closest(`[data-menu="${anchor.dataset.menu}"]`));
  function outside(e) { if (!m.contains(e.target) && !own(e.target)) closeMenu(); }
  menu.close = () => { m.remove(); document.removeEventListener('pointerdown', outside, true); menu.close = null; };
}
function closeMenu() { if (menu.close) menu.close(); }
function mitem(m, label, fn, ic, key) { m.append(h('button', { onclick: () => { closeMenu(); fn(); } }, ic ? icon(ic) : null, h('span', null, label), key ? h('kbd', null, key) : null)); }
// One dialog at a time. onClose runs however it goes away (a button, Esc, a click outside, another dialog), so nothing waits for ever.
let modalClose = null;
function modal(content, { onClose } = {}) {
  const m = $('#modal');
  if (!m.hidden) closeModal();
  closeMenu();
  m.replaceChildren(content); m.hidden = false; modalClose = onClose || null;
}
function closeModal() {
  const m = $('#modal'); if (m.hidden) return;
  m.hidden = true; m.replaceChildren(); pbStopPreview();
  // a Playbook picture still being taken has the scene on loan: nothing is touched until it is handed back
  if (pbBusy) { const app = $('#app'); app.classList.add('settling'); pbBusy.then(() => { app.classList.remove('settling'); refresh(); }); }
  const f = modalClose; modalClose = null; if (f) f();
}
$('#modal').addEventListener('pointerdown', (e) => { if (e.target === e.currentTarget) closeModal(); });
const modalOpen = () => !$('#modal').hidden;
const sheetOpen = () => !$('#sheet').hidden;
// A yes or no question in the app's own words. Resolves false on Cancel, Esc or a click outside.
function confirmBox({ title, body, yes = 'OK', no = 'Cancel' }) {
  return new Promise((resolve) => {
    let ans = false;
    const fin = (v) => { ans = v; closeModal(); };
    const ok = btn(yes, () => fin(true), 'pri');
    modal(h('div', { class: 'dlg' }, h('span', { class: 'eyebrow' }, 'Check first'), h('h2', null, title), h('p', { class: 'sub' }, body), h('div', { class: 'foot' }, btn(no, () => fin(false)), ok)), { onClose: () => resolve(ans) });
    ok.focus();
  });
}
// A slider, a tick box or a list must not keep the keyboard after it is used: Space, K and W A S D belong to the view.
document.addEventListener('change', (e) => { const t = e.target; if (t && (t.tagName === 'SELECT' || (t.tagName === 'INPUT' && /^(checkbox|color)$/.test(t.type)))) t.blur(); }, true);
document.addEventListener('pointerup', (e) => { const t = e.target; if (t && t.tagName === 'INPUT' && t.type === 'range') setTimeout(() => t.blur(), 0); }, true);

// ---------- selection and view modes ----------
function select(t, id) {
  if (U.pbPick && t === 'prop') { // a Playbook pick: the person to shoot, or for the car techniques the vehicle
    const p = find('prop', id), car = !!U.pbPick.car;
    if (p && (car ? PB.isVehicle(p, PR) : LK.isChar(p) || p.kind === 'model')) { const back = U.pbPick.open; U.pbPick = null; if (car) pbCar = id; else { pbWho = id; pbNew = false; } setTimeout(() => playbookMenu(back || undefined, car || undefined), 0); }
  }
  if (U.tool === 'path' && !(t === 'prop' && U.pathEdit && U.pathEdit.prop === id)) setTool('select'); // picking something else ends the path being drawn
  if (t && U.sel && U.sel.t === t && U.sel.id === id) return;
  const was = activeShot(), pr = t === 'prop' ? find('prop', id) : null;
  U.keepShot = was && pr ? was.id : null; // a person or item picked while a shot is open: the shot's timeline stays
  U.sel = t ? { t, id } : null;
  const now = activeShot();
  if ((was && was.id) !== (now && now.id)) { U.t = 0; U.keySel = null; U.playing = false; }
  else if (t && t !== 'shot') U.keySel = null; // keys picked on the timeline do not stay armed for Delete once a person or item is picked
  refresh();
}
const NEEDS_SCAN = new Set(['note', 'measure', 'place', 'rig', 'path', 'focus', 'aimpick', 'scalepick']);
function toolHint(tool) {
  const ed = tool === 'path' ? editWalk() : null, veh = ed && !PR.catEntry(ed.pr.kind).isPerson;
  return ({ note: 'Click the scan to drop a note', measure: measHint(), place: `Click the floor to place: ${U.placeKind ? PR.catEntry(U.placeKind).name : ''}. To place several, press Place another below, or Shift-click`, focus: 'Click the subject to set focus', aimpick: 'Click the point the camera should stay locked on', scalepick: 'Click the first of two points whose real distance you know', rig: `Click the floor to place: ${U.placeRig ? U.placeRig.name : 'rig'}`,
    path: `Click the floor, point by point, to lay out the ${veh ? 'route' : 'walk'}. Drag a point to move it, right-click one to remove it. Enter when done` })[tool] || '';
}
function setTool(tool) {
  if (tool !== 'select') U.pbPick = null; // picking a tool ends a pending Playbook pick
  if (NEEDS_SCAN.has(tool) && !RT.size) { toast(S().scans.length ? 'Load the scan first.' : 'Add a scan first, then you can work in it.', 3500); tool = 'select'; }
  const leavingPath = U.tool === 'path' && tool !== 'path';
  U.tool = tool;
  IT.setPendingA(null); measClear();
  canvas.classList.toggle('tooling', tool !== 'select');
  IT.setGizmoEnabled(tool === 'select'); renderGizmoBar(); renderMeasBar();
  const hint = $('#hint'), words = toolHint(tool); hint.hidden = !words; hint.textContent = words;
  renderTools(); renderFoot();
  if (leavingPath) finishPath();
}
function enterLook(id) {
  const shot = find('shot', id); if (!shot) return;
  if (U.plan) VW.enterPlan(false);
  if (!U.look) U.freePose = { p: cam.position.clone(), q: cam.quaternion.clone() };
  const a = activeShot();
  if (!a || a.id !== id) { U.t = 0; U.keySel = null; }
  U.look = id; U.playing = false;
  U.sel = { t: 'shot', id };
  refresh();
  scheduleThumb(900);
}
function exitLook() {
  if (!U.look) return;
  if (U.tool === 'focus' || U.tool === 'aimpick') setTool('select'); // a pick that belonged to this camera goes with it
  scheduleThumb(900);
  U.look = null; U.playing = false; U.lock = false;
  { // step back a little so the camera you just left is visible, but never through a wall
    const back = new THREE.Vector3(0, 0.25, 1.4).applyQuaternion(cam.quaternion), len = back.length(), dir = back.clone().normalize();
    const hit = RT.size ? VW.castRay(cam.position.clone(), dir, { precise: false, far: len + 0.5 }) : null;
    cam.position.addScaledVector(dir, hit ? clamp(hit.distance - 0.35, 0, len) : len);
  }
  refresh();
}

// ---------- shot time and channel edits ----------
const activeShot = IT.activeShot;
const tSec = (shot) => IT.shotTime(shot) * shot.dur; // the open shot's playhead; any other shot is edited at its start, as its panel shows it
function setTime(shot, t) { U.t = clamp(t / shot.dur, 0, 1); U.playing = false; seqTick(); for (const f of inspLive) f(); invalidate(); }
function endEdit() {
  commit(); scheduleThumb(500); renderLeft(); renderSeq();
  if (setCh.swapped) { setCh.swapped = false; undoToast('New lens for the whole shot. To zoom instead, move the playhead later in the shot and change the lens there.'); }
}
// Every value change on a shot goes through here. A channel that has keyframes takes a key at
// the playhead; one that has none simply changes.
function setCh(shot, ch, v, { final = true } = {}) {
  const had = SH.keysOf(shot, ch).length, ks = ch === 'lens' ? SH.keysOf(shot, 'lens') : [];
  // A new lens at the start of a shot whose lens keys all match is a lens swap, not a zoom: every key takes it.
  // Later in the shot a new lens is keyed at the playhead as usual, which is how a zoom is made.
  const swap = ks.length > 1 && tSec(shot) <= ks[0].t + 1e-6 && ks.every((k) => Math.abs(k.v - ks[0].v) < 1e-6);
  if (swap) { for (const k of [...ks]) SH.setKey(shot, 'lens', k.t, v); setCh.swapped = true; }
  else SH.setChan(shot, ch, tSec(shot), v);
  for (const f of inspLive) f();
  seqTick(); rebuildHelpers(); invalidate();
  if (final) endEdit(); else if (SH.keysOf(shot, ch).length !== had || U.seqMode === 'curves') renderSeq();
}
function keyAllHere(shot) {
  const first = !SH.hasKeys(shot);
  SH.keyAll(shot, tSec(shot)); commit(); renderSeq(); rebuildHelpers();
  if (first) toast('Keyframe added. Now drag the timeline to another time and move the camera: the move is recorded from here on.', 6500);
}
function toggleKey(shot, ch) {
  const t = tSec(shot), i = SH.keyAt(shot, ch, t);
  if (i >= 0) SH.removeKey(shot, ch, i); else SH.setKey(shot, ch, t, SH.chan(shot, ch, t));
  U.keySel = null; commit(); renderSeq(); rebuildHelpers(); for (const f of inspLive) f(); scheduleThumb(500); invalidate();
}
// Looking through a shot, navigation is turned into what the rig can physically do: the attempted
// move is projected onto the rig's own axes (rail, track, boom, arm), then pan and tilt are read off.
function absorbNav() {
  const shot = lookShot(); if (!shot || VW.navLocked()) return;
  const t = tSec(shot), c = SH.channels(shot, t), rp = SH.rigPose(shot, c);
  let changed = false;
  const put = (ch, v) => { const b = SH.keysOf(shot, ch).length; SH.setChan(shot, ch, t, v); changed = true; if (SH.keysOf(shot, ch).length !== b || U.seqMode === 'curves') U.seqStale = true; };
  let dyaw = 0;
  if (SH.isFree(shot)) { // a camera travelling with someone keys its place relative to them
    const un = shot.follow && SH.ext.uncarry ? SH.ext.uncarry(shot, t, cam.position) : null, want = un ? un.pos : cam.position;
    if (un) dyaw = un.dyaw;
    if (want.distanceToSquared(rp.pos) > 1e-10) put('pos', want.toArray());
  }
  else {
    const want = cam.position.clone();
    if (want.distanceToSquared(rp.pos) > 1e-10) for (const ch of SH.rigOf(shot).channels) {
      const def = SH.CH[ch]; if (!def.dof || def.vec) continue;
      const at = SH.rigPose(shot, c).pos, d = want.clone().sub(at); // what is left once the channels before have moved: a crane on track travels and swings without doing the same move twice
      const J = SH.rigPose(shot, { ...c, [ch]: c[ch] + def.eps }).pos.sub(at).divideScalar(def.eps), jj = J.lengthSq();
      if (jj < 1e-10) continue;
      const [lo, hi] = SH.limits(shot, ch), step = d.dot(J) / jj, cap = def.unit === '\u00b0' ? 20 : Infinity; /* an angle moves at most 20 degrees a frame, so a camera far from its arm cannot spin the swing round many turns */
      const nv = clamp(c[ch] + clamp(step, -cap, cap), lo, hi);
      if (Math.abs(nv - c[ch]) > 1e-5) { put(ch, nv); c[ch] = SH.chan(shot, ch, t); } /* what was kept: an arm's lens stops over the floor (shots.js floorFit) */
    }
  }
  if (shot.aim.mode !== 'target') {
    const pan = SH.nearAngle(-deg(cam.rotation.y - dyaw), c.pan), tilt = deg(cam.rotation.x);
    if (Math.abs(pan - c.pan) > 0.01) put('pan', pan);
    if (Math.abs(tilt - c.tilt) > 0.01) put('tilt', tilt);
  }
  if (changed) { U.poseDirty = true; seqTick(); inspFollow(); }
}

// ---------- creating things ----------
function nextName(list, base) { let n = list.length + 1; while (list.some((x) => x.name === `${base} ${n}`)) n++; return `${base} ${n}`; }
function shotCommon() { // a new shot is on the project camera (see cameraPackageGroup)
  const src = lookShot();
  return { id: uid(), name: nextName(S().shots, 'Shot'), color: D.SHOT_COLORS[S().shots.length % D.SHOT_COLORS.length],
    ...projCam(), tstop: src ? src.tstop : 2.8, dof: src ? src.dof : true };
}
function newShot() { // a free camera at the current view
  if (!RT.size) return toast(S().scans.length ? 'Load the scan first.' : 'Add a scan first.');
  if (U.plan) { U.placeRig = { type: 'free', name: 'Free camera' }; setTool('rig'); return toast('Click where the camera stands. It faces up the plan; turn it after.', 4500); } // from above there is no view to save
  const src = lookShot(), e = cam.rotation;
  const shot = SH.makeShot({ ...shotCommon(), ...(src && src.ownCam ? { ...camSpec(src), ownCam: true } : {}) }, 'free', { base: { pos: cam.position.toArray(), pan: -deg(e.y), tilt: deg(e.x), lens: 35, focus: 4 } }); // saved from a shot with its own camera: the same camera
  shot.base.roll = +deg(e.z).toFixed(2);
  if (src) { shot.base.lens = IT.getLiveLens(); shot.base.focus = IT.getLiveFocus(); }
  else {
    // choose the lens in the project's kit whose horizontal view is closest to what the free view shows now
    const hfNow = 2 * Math.atan(Math.tan(rad(cam.fov) / 2) * cam.aspect);
    let best = 35, err = 1e9;
    for (const mm of D.kitMarks(S().lensKit)) { const er = Math.abs(optics(shot, mm).hf - hfNow * 0.8); if (er < err) { err = er; best = mm; } }
    shot.base.lens = best;
    const hit = VW.castRay(cam.position.clone(), cam.getWorldDirection(new THREE.Vector3()));
    if (hit) shot.base.focus = +clamp(hit.distance, 0.3, 200).toFixed(2);
  }
  S().shots.push(shot);
  commit();
  enterLook(shot.id);
  toast(`${shot.name} saved as a free camera. You are looking through it: move to reframe it, Esc steps out.`, 5000);
}
const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
// Where a click lands is the floor of the level you clicked on: ground, a mezzanine, a first floor,
// a stair tread. Nothing is sent down to the lowest floor in the building.
function onFloor(point) { const g = VW.floorNear(point.x, point.z, point.y); if (g != null && Math.abs(g - point.y) < 0.3) point.y = g; return point; }
function camFloor() { const g = VW.floorBelow(cam.position.x, cam.position.z, cam.position.y - 0.9); return g == null ? cam.position.y - 1.6 : g; }
function aheadOnFloor(dist = 3) { const at = cam.position.clone().add(cam.getWorldDirection(new THREE.Vector3()).setY(0).normalize().multiplyScalar(dist)), f = camFloor(), g = VW.floorNear(at.x, at.z, f); at.y = g == null ? f : g; return at; }
// Where each kind of vehicle mount puts the camera on its vehicle, from the vehicle's size and the side the camera is on
// (s: 1 the vehicle's right, the driver's side in the UK; -1 its left). Pan is in the world, as the vehicle was placed.
function mountPose(v, kind, s) {
  const sz = IT.propSize(v.id) || new THREE.Vector3(1.8, 1.5, 4.5), Y = new THREE.Vector3(0, 1, 0), fw = new THREE.Vector3(0, 0, -1).applyAxisAngle(Y, rad(v.rotY)), rt = new THREE.Vector3(1, 0, 0).applyAxisAngle(Y, rad(v.rotY)), back = fw.clone().negate(), at = V3(v.pos);
  let pos, look = back, lens = 24, tilt = -3, focus;
  if (kind === 'door') { pos = at.clone().addScaledVector(rt, s * (sz.x / 2 + 0.3)).setY(v.pos[1] + sz.y * 0.72); look = rt.clone().multiplyScalar(-s); lens = 18; tilt = -2; focus = sz.x * 0.7; } // beside the window, looking in at the driver
  else if (kind === 'suction') { pos = at.clone().addScaledVector(rt, s * (sz.x / 2 + 0.12)).addScaledVector(fw, sz.z * 0.3).setY(v.pos[1] + sz.y * 0.45); look = back.clone().applyAxisAngle(Y, rad(-s * 8)); lens = 18; tilt = 2; focus = sz.z * 0.4; } // low on the front wing, looking back along the side
  else if (kind === 'lowloader') { pos = at.clone().addScaledVector(fw, sz.z / 2 + 2.2).setY(v.pos[1] + sz.y * 0.72); lens = 40; tilt = -2; focus = sz.z * 0.2 + 2.2; } // on the tow vehicle in front, at the driver's eye height
  else if (kind === 'arm') { pos = at.clone().addScaledVector(rt, s * (sz.x / 2 + 3.2)).setY(v.pos[1] + 1.3); look = rt.clone().multiplyScalar(-s); lens = 32; tilt = -2; focus = sz.x / 2 + 3.2; } // a camera car alongside, its arm out level with the windows
  else { pos = at.clone().addScaledVector(fw, sz.z * 0.34).setY(v.pos[1] + Math.min(sz.y * 0.62 + 0.3, sz.y * 0.95)); tilt = -4; focus = sz.z * 0.34; } // hood: on the bonnet, looking back through the windscreen
  return { pos: pos.toArray().map((x) => +x.toFixed(4)), pan: wrap180(-deg(Math.atan2(-look.x, -look.z))), tilt, lens, focus: +focus.toFixed(2) };
}
const mountSide = (v, x, z) => Math.sign((x - v.pos[0]) * Math.cos(rad(v.rotY)) - (z - v.pos[2]) * Math.sin(rad(v.rotY))) || 1; // which side of the vehicle a point is on
// Picking another kind of mount puts the camera where that mount goes on the vehicle it rides. One Undo puts it back.
function placeMount(shot, kind) {
  const v = shot.follow && LK.propById(shot.follow.id), m0 = SH.MOUNTS[kind]; if (!m0) return;
  if (!v || !LK.canMove(v) || LK.isPerson(v)) return toast(`Choose the vehicle under Mounted on, then pick the ${m0.name.toLowerCase()} again to put the camera on it.`, 5000);
  const s = mountSide(v, shot.base.pos[0], shot.base.pos[2]), m = mountPose(v, kind, s);
  delete shot.tracks.pos; shot.base.pos = m.pos; shot.rig.p.side = s;
  if (kind === 'arm') shot.rig.p.carYaw = Math.round(wrap180(v.rotY + m.pan)); // the camera car drawn driving the way the vehicle does
  if (shot.aim.mode !== 'target') { delete shot.tracks.pan; delete shot.tracks.tilt; shot.base.pan = m.pan; shot.base.tilt = m.tilt; }
  if (!SH.keysOf(shot, 'lens').length) shot.base.lens = m.lens;
  if (!shot.focusOn && !SH.keysOf(shot, 'focus').length) shot.base.focus = m.focus;
  scheduleThumb(800);
  toast(`${m0.name} on ${v.name}: ${m0.tip.toLowerCase()}.`, 4500);
}
SH.ext.placeMount = placeMount;
// A camera that arrives on its rig: tripod, slider, dolly on track, jib, crane and the rest. `variant`: a ready-made
// version of the rig from the Library (SH.VARIANTS), such as a Trinity or a crane on track.
function newRigShot(type, point, variant) {
  const yaw = deg(cam.rotation.y), p = SH.variantP(type, variant), base = { pan: -yaw, tilt: 0, lens: 32, focus: 4 };
  let rotY = yaw, aim = null;
  if (type === 'slider') rotY = yaw + 90; // the rail runs across your view
  if (type === 'crane' && p.track > 0) { rotY = yaw + 90; base.swing = -90; } // the track runs across your view and the arm reaches out the way you look
  if (type === 'spidercam') { base.cy = 6; base.tilt = -35; } // the field is centred where you click, the camera 6 m over it
  if (type === 'dollycurve') {
    if (variant === '360') p.arc = 360;
    const R = SH.RIGS.dollycurve.params.diameter.def / 2, arc = rad(p.arc || 90);
    const d = cam.position.clone().sub(point), th = Math.atan2(d.z, d.x);
    const mid = p.arc === 360 ? 0 : arc / 2;
    rotY = deg(mid - th); base.travel = mid * R; base.focus = +R.toFixed(2);
    aim = { mode: 'target', target: [point.x, point.y + 1.4, point.z] }; // the point you clicked is the subject at the centre
  }
  const def = SH.RIGS[type];
  if (def.free) { // carried: the lens goes over the point you clicked, at the height that rig works at
    const lensH = type === 'steadicam' && variant === 'low' ? 0.5 : def.lens || 1.6;
    base.pos = [point.x, point.y + lensH, point.z]; base.lens = type === 'drone' ? 24 : type === 'gimbal' ? 24 : 32;
    if (type === 'drone') base.tilt = -20;
  }
  if (type === 'cable') { base.run = 2; base.tilt = -15; }
  if (type === 'arm') base.lens = 50;
  let follow = null;
  if (type === 'mount') { // onto the vehicle nearest the click, where that kind of mount goes: a hood mount unless asked otherwise
    const veh = S().props.filter((x) => LK.canMove(x) && !LK.isPerson(x)).map((x) => ({ x, d: Math.hypot(x.pos[0] - point.x, x.pos[2] - point.z) })).sort((a, b) => a.d - b.d)[0];
    if (!veh || veh.d > 8) { toast('Click on or beside a vehicle. Add one from the library first if there is none.', 5000); return null; }
    const v = veh.x; p.kind = p.kind || 'hood'; p.side = mountSide(v, point.x, point.z); // a door or suction mount goes on the side you clicked
    const m = mountPose(v, p.kind, p.side); Object.assign(base, { pos: m.pos, pan: m.pan, tilt: m.tilt, lens: m.lens, focus: m.focus });
    follow = { id: v.id, turn: true };
  }
  const shot = SH.makeShot(shotCommon(), type, { pos: point.toArray(), rotY: wrap180(rotY), p, base });
  if (follow) shot.follow = follow;
  if (aim) shot.aim = aim;
  if (type === 'jib' || type === 'crane' || type === 'dolly' || type === 'spidercam') { const ev = SH.evalShot(shot, 0), h = VW.castRay(ev.pos, new THREE.Vector3(0, 0, -1).applyQuaternion(ev.quat)); if (h) shot.base.focus = +clamp(h.distance, 0.3, 200).toFixed(2); } // focus on what its own lens meets
  S().shots.push(shot); commit();
  if (U.look) { U.look = null; }
  U.sel = null; select('shot', shot.id);
  const label = (SH.VARIANTS[`${type}:${variant}`] || def).name;
  toast(type === 'mount' ? `${SH.MOUNTS[shot.rig.p.kind].name} on ${LK.propById(shot.follow.id).name}. It rides and turns with it; pick another mount in the panel. Press Enter to look through.` : def.op ? `${label} placed with its operator. Drag the arrows to move the camera, then press Enter to look through.` : type === 'free' ? `Camera placed, facing ${U.plan ? 'up the plan' : 'the way you are looking'}. Drag its arrows to move it, then press Enter to look through and frame it.` : `${label} placed with its camera. Drag the arrows to position it, then press Enter to look through.`, 6000);
  return shot;
}
function clampToRig(shot) {
  SH.tidyRig(shot); // a doorway dolly's boom follows its tripod
  for (const ch of SH.rigOf(shot).channels) {
    if (SH.CH[ch].vec) continue;
    const [lo, hi] = SH.limits(shot, ch);
    shot.base[ch] = clamp(shot.base[ch], lo, hi);
    for (const k of SH.keysOf(shot, ch)) k.v = clamp(k.v, lo, hi);
  }
}
// Put the same camera on a different rig, keeping it roughly where it is.
function changeRig(shot, type) {
  if (type === shot.rig.type) return;
  const pose = IT.poseOf(shot), a = tiltPanRoll(pose.quat.toArray());
  const g = VW.groundBelow(pose.pos.clone()), floor = g == null ? pose.pos.y - 1.5 : g, h = clamp(pose.pos.y - floor, 0.3, 3);
  const yaw = -a.pan, fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad(yaw));
  const keep = {}; for (const ch of ['pan', 'tilt', 'lens', 'focus', 'roll']) keep[ch] = SH.chan(shot, ch, tSec(shot));
  const tracks = {}; for (const ch of ['pan', 'tilt', 'lens', 'focus', 'roll']) if (shot.tracks[ch]) tracks[ch] = shot.tracks[ch];
  let pos = [pose.pos.x, floor, pose.pos.z], rotY = yaw; const p = {}, base = { ...keep };
  const toFree = SH.RIGS[type].free, wasFree = SH.isFree(shot);
  const rides = shot.follow && LK.propById(shot.follow.id), onVehicle = !!(rides && LK.canMove(rides) && !LK.isPerson(rides));
  if (toFree) { // one carried rig to another keeps the whole move
    if (wasFree) { base.pos = shot.base.pos; if (shot.tracks.pos) tracks.pos = shot.tracks.pos; for (const ch of ['pan', 'tilt', 'lens', 'focus', 'roll']) base[ch] = shot.base[ch]; }
    else base.pos = pose.pos.toArray();
    if (type === 'mount' && !onVehicle) { toast('A vehicle mount needs a vehicle. Choose it under Mounted on.', 5000); }
    if (type === 'mount') p.kind = ''; // the camera stays where it is until a kind of mount is picked, which puts it in that mount's place
  }
  if (type === 'spidercam') { base.cx = 0; base.cz = 0; base.cy = pose.pos.y - floor; } // the field is centred under the camera
  const lost = Object.keys(shot.tracks).filter((ch) => !tracks[ch] && shot.tracks[ch].length > 1).map((ch) => SH.CH[ch].name.toLowerCase());
  if (type === 'cable') { p.hA = p.hB = clamp(h + 0.55, 1, 40); base.run = 2; const b = pose.pos.clone().addScaledVector(fwd, -2); pos = [b.x, floor, b.z]; }
  if (type === 'arm') { const b = pose.pos.clone().addScaledVector(fwd, -1.4); pos = [b.x, floor, b.z]; base.reach = 1.5; base.lift = clamp(deg(Math.asin(clamp((h - 1.0) / 1.5, -0.7, 0.95))), -50, 85); base.swing = 0; base.travel = 0; }
  if (type === 'tripod') p.height = h;
  if (type === 'slider') { p.height = h; rotY = yaw + 90; }
  if (type === 'dolly') base.boom = h;
  if (type === 'dollycurve') { base.boom = h; const R = SH.RIGS.dollycurve.params.diameter.def / 2; const c = pose.pos.clone().addScaledVector(fwd, R); pos = [c.x, floor, c.z]; const d = pose.pos.clone().sub(c), th = Math.atan2(d.z, d.x), mid = Math.PI / 4; rotY = deg(mid - th); base.travel = mid * R; }
  if (type === 'jib' || type === 'crane') { const reach = type === 'crane' ? 5 : SH.RIGS.jib.params.reach.def; const b = pose.pos.clone().addScaledVector(fwd, -reach * Math.cos(rad(15))); pos = [b.x, floor, b.z]; }
  const { rig, aim, base: _b, tracks: _t, ...common } = shot;
  const next = SH.makeShot(common, type, { pos, rotY: wrap180(rotY), p, base });
  next.tracks = tracks; next.aim = aim;
  const keepFollow = toFree && shot.follow && (type !== 'mount' || onVehicle); // a mount rides vehicles only
  if (keepFollow) next.follow = type === 'mount' ? { ...shot.follow, turn: true } : shot.follow;
  else { delete next.follow; delete shot.follow; }
  Object.assign(shot, next);
  clampToRig(shot);
  U.keySel = null; commit(); refresh(); scheduleThumb(800);
  if (lost.length) undoToast(`The ${SH.RIGS[type].name.toLowerCase()} cannot do the old rig's move, so its keyframes for ${lost.join(', ')} were left behind.`);
}
function addProp(kind, point, opts = {}) {
  const c = PR.catEntry(kind);
  const same = S().props.filter((x) => PR.catEntry(x.kind).isPerson === c.isPerson);
  const pr = { id: uid(), kind, name: opts.name || nextName(S().props.filter((x) => x.kind === kind), c.isPerson ? (kind === 'child' ? 'Child' : 'Person') : c.name), pos: point.toArray(), rotY: 0, hidden: false, p: { ...PR.defaultParams(kind, same.length), ...(opts.p || {}) } };
  if (c.isPerson) { const d = cam.position.clone().sub(point); pr.rotY = deg(Math.atan2(-d.x, -d.z)); } // people face the camera
  // Furniture, set pieces and your own models show you their front; lamps and vehicles point where you look. A model from
  // before the import asked what it is (no yaw) still has glTF's front, towards you, as it came in.
  else pr.rotY = opts.rotY != null ? opts.rotY : wrap180(deg(cam.rotation.y) + (/^(Vehicles|Lighting|Grip|Camera support)$/.test(c.group) || (kind === 'model' && (pr.p.yaw == null || pr.p.role === 'vehicle')) ? 0 : 180));
  S().props.push(pr); commit(); select('prop', pr.id);
  return pr;
}
// A .glb is kept in this browser, not inside the project file. Bringing the same file in again relinks any copy that lost it.
async function importModel(file) {
  if (!RT.size) return toast(S().scans.length ? 'Load the scan first, then bring in your 3D model.' : 'Add a scan first, then bring in your 3D model.', 4500);
  try {
    const buf = await file.arrayBuffer(), base = file.name.replace(/\.[^.]+$/, '');
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    const lost = S().props.filter((p) => p.kind === 'model' && p.p.asset && !PR.hasAsset(p.p.asset) && (p.p.file === file.name || p.name === base || p.name.startsWith(base + ' ')));
    if (lost.length) {
      const ids = new Set(lost.map((p) => p.p.asset));
      for (const id of ids) { PR.setAsset(id, gltf.scene.clone(true)); dbPut('assets', id, new Blob([buf])); sendModelToServer(id, file); }
      for (const p of S().props) if (p.kind === 'model' && ids.has(p.p.asset)) { p.p.file = file.name; IT.invalidateProp(p.id); }
      commit(); refresh();
      return toast(`${file.name} is back in place.`, 4000);
    }
    const role = await askModelRole(base);
    if (!role) return toast(`${file.name} was not added.`, 2500); // Cancel or Esc: nothing comes in (TV-15)
    const id = 'asset-' + uid();
    PR.setAsset(id, gltf.scene);
    dbPut('assets', id, new Blob([buf]));
    const p = { asset: id, scale: 1, file: file.name, role, yaw: PR.autoFront(id, role) };
    if (role === 'person') { p.character = true; p.height = +new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3()).y.toFixed(3); } // framed at its real height
    if (U.cutOpen) { cutSettle(); applyView(); } // the card drawing hands the camera back: "in front of you" is the shot on the monitor
    addProp('model', aheadOnFloor(3), { name: base, p });
    sendModelToServer(id, file);
    if (U.cutOpen) scheduleFrames(1500); // the card drawing stopped for it: it carries on, with the model in the frames
    toast('Model added in front of you. Set its scale in the panel if it comes in the wrong size.', 5000);
  } catch (err) { toast(`Could not read ${file.name}. Use an uncompressed .glb file.`, 6000); }
}
// Asked once when a model comes in: what it is decides how it can be used and which way its front is. Cancel, Esc or a
// click outside: null, and the model is not added (TV-15: Esc used to add it as a set piece).
function askModelRole(name) {
  return new Promise((resolve) => {
    let ans = null;
    const opt = (v, title, sub) => h('button', { class: 'role-opt', onclick: () => { ans = v; closeModal(); } }, h('b', null, title), h('span', null, sub));
    const first = opt('person', 'A person', 'Shots can be built on it, aimed at it and focused on it');
    modal(h('div', { class: 'dlg' }, h('span', { class: 'eyebrow' }, 'Your model'), h('h2', null, `What is ${name}?`),
      h('p', { class: 'sub' }, 'This decides how it can be used and which way it faces. You can change it in its panel later.'),
      h('div', { class: 'role-opts' }, first, opt('vehicle', 'A vehicle', 'It can drive a path, nose first, and carry people'), opt('set', 'A set piece', 'Furniture, a prop, a building: it stays where you put it')),
      h('div', { class: 'foot' }, btn('Cancel', () => { ans = null; closeModal(); }))),
    { onClose: () => resolve(ans) });
    first.focus();
  });
}
// On a TechVis server a model is also kept there, named by its SHA-256 (p.sha), so the project has it in any browser.
async function sendModelToServer(id, file) {
  if (!store.server) return;
  try {
    const { sha } = await uploadToServer(file, () => {});
    let any = false; for (const p of S().props) if (p.kind === 'model' && p.p.asset === id && p.p.sha !== sha) { p.p.sha = sha; any = true; }
    if (any) saveLocal();
  } catch (err) { toast(`${file.name} could not be copied to the TechVis server: ${err.message} It is still here, in this browser.`, 8000); }
}
async function serverModel(sha) {
  if (!store.server || !sha) return null;
  const r = await fetch(assetUrl(sha), { credentials: 'same-origin' }).catch(() => null);
  return r && r.ok ? r.blob() : null;
}
async function restoreAssets() {
  let any = false; const gone = new Set();
  for (const pr of S().props) if (pr.kind === 'model' && pr.p.asset && !PR.hasAsset(pr.p.asset)) {
    let blob = await dbGet('assets', pr.p.asset).catch(() => null);
    if (!blob && pr.p.sha) { blob = await serverModel(pr.p.sha); if (blob) await dbPut('assets', pr.p.asset, blob); } // kept here from now on
    if (!blob) { gone.add(pr.p.file || pr.name); continue; }
    try { const gltf = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), ''); PR.setAsset(pr.p.asset, gltf.scene); IT.invalidateProp(pr.id); any = true; } catch { gone.add(pr.p.file || pr.name); }
  }
  if (any) refresh();
  if (gone.size) toast(`${gone.size === 1 ? 'A 3D model is' : `${gone.size} 3D models are`} not on this computer: ${[...gone].slice(0, 3).join(', ')}${gone.size > 3 ? ' and more' : ''}. Drop the .glb file on the view to put it back.`, 9000);
}
function addNote(hit) {
  const n = { id: uid(), title: '', text: '', cat: U.lastCat || 'general', pos: hit.point.toArray() };
  n.title = nextName(S().notes.map((x) => ({ name: x.title })), 'Note');
  S().notes.push(n); commit(); select('note', n.id);
  const t = $('#right input.title'); if (t) { t.focus(); t.select(); }
}
// Deleting says what went and offers it back. A scan asks first: it cannot be undone, the file has to be loaded again.
async function removeSel() {
  if (!U.sel) return;
  const { t, id } = U.sel, it = find(t, id); if (!it) return;
  if (t === 'scan') {
    if (RT.has(id) && !(await confirmBox({ title: `Remove ${it.name}?`, body: 'The scan is taken out of this project. Your shots, people and notes stay where they are, and you will need to load the scan file again to see them in place.', yes: 'Remove the scan' }))) return;
    if (!find('scan', id)) return;
    VW.removeScan(id); VW.refreshStats();
    U.sel = null; commit(); refresh(); checkHandles();
    return;
  }
  if (t === 'prop' && U.tool === 'path') setTool('select');
  if (t === 'shot' && U.look === id) { U.look = null; }
  MS.letGoOf(S().measures, t, id);
  if (MD.on.some((o) => MS.same(o, { t, id }))) { measClear(); measWords(); } // it was being measured from
  A.S[t + 's'] = A.S[t + 's'].filter((x) => x.id !== id);
  if (t === 'shot') for (const pr of S().props) if (pr.walks) pr.walks = pr.walks.filter((w) => w.shot !== id); // walks made for that shot go with it
  if (t === 'shot' || t === 'prop') LK.unlinkAll(t, id);
  U.sel = null; commit(); refresh();
  undoToast(`${it.name || it.title || 'Item'} deleted.`);
}
function duplicateSel({ here } = {}) { // here: in the same place and not kept yet, for a copy that is being dragged away (Alt and a handle)
  const it = selected(); if (!it || !U.sel) return;
  const t = U.sel.t; if (t === 'scan' || t === 'measure') return;
  const c = JSON.parse(JSON.stringify(it)); c.id = uid(); c.name = c.name ? c.name + ' copy' : c.name; if (c.title) c.title += ' copy';
  if (t === 'prop') { c.name = nextName(S().props.filter((x) => x.kind === it.kind), it.name.replace(/ \d+$/, '')); const sz = IT.propSize(it.id), dx = here ? 0 : (sz ? Math.max(sz.x, 0.5) : 0.6) + 0.2; c.pos[0] += dx; for (const w of c.walks || []) { w.id = uid(); for (const q of w.pts) q[0] += dx; } }
  if (t === 'note' && !here) c.pos[0] += 0.3;
  if (t === 'shot' && A.T[it.id]) A.T[c.id] = A.T[it.id];
  if (t === 'shot') { let k = 2; while (S().shots.some((x) => x.name === c.name)) c.name = `${it.name} copy ${k++}`; c.color = D.SHOT_COLORS[S().shots.length % D.SHOT_COLORS.length]; if (!SH.isFree(c) && !here) { const side = new THREE.Vector3(1.2, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad(c.rig.rotY)); c.rig.pos[0] += side.x; c.rig.pos[2] += side.z; } }
  A.S[t + 's'].push(c);
  if (t === 'shot') for (const pr of S().props) for (const w of [...WK.walksOf(pr)]) if (w.shot === it.id) pr.walks.push({ ...JSON.parse(JSON.stringify(w)), id: uid(), shot: c.id }); // same action, another angle
  if (!here) commit();
  if (t === 'shot' && U.look && !here) enterLook(c.id); else select(t, c.id);
}
let travels = 0; // for the tutorial's Travel step
function flyTo(point, dist = 3) {
  travels++;
  if (U.look) exitLook();
  const wasPlan = U.plan; if (wasPlan) { VW.enterPlan(false); refresh(); } // tabs, roof cut and view tag follow
  const dir = point.clone().sub(cam.position); const d = dir.length(); if (d < 1e-3) return;
  dir.normalize();
  cam.position.copy(point).addScaledVector(dir, -Math.min(dist, d));
  const roll = cam.rotation.z; cam.lookAt(point); cam.rotation.z = roll;
  invalidate();
}
function itemPos(t, it) { return t === 'shot' ? (IT.shotPosition(it.id) || SH.evalShot(it, 0).pos).clone() : t === 'prop' ? IT.livePos(it).clone().add(new THREE.Vector3(0, 0.9, 0)) : t === 'note' ? V3(it.pos) : t === 'measure' ? MS.ptsOf(it).reduce((s, p, i, l) => s.addScaledVector(p, 1 / l.length), new THREE.Vector3()) : null; }
function goToSel() { const it = selected(); if (!it) return; if (U.sel.t === 'scan') { VW.frameScan(it); refresh(); } else { const p = itemPos(U.sel.t, it); if (p) flyTo(p, 4); } }

// ---------- focus ----------
const FOCUS_MIN = 0.25, FOCUS_MAX = 150;
function setFocus(shot, dist, { final = true } = {}) { if (shot.focusOn && LK.propById(shot.focusOn)) { delete shot.focusOn; renderRight(); } setCh(shot, 'focus', dist, { final }); }

// ---------- thumbnails and frame grabs ----------
// A grab is the shot's frame, `size` wide: every thumbnail the same width, whichever job drew it (the outline, the Cut's
// cards and the shot list share them). With long, a saved frame: as big as the picture drawn, up to `size` on its longer side.
// ready: the canvas already holds the finished frame (a motion blur), so it is not drawn again.
const THUMB_W = 640;
function grabFrame(size = THUMB_W, type = 'image/jpeg', long = false, ready = false, q = 0.82) {
  const g = view.gate; if (!g) return null;
  const cv = ready ? canvas : VW.renderNow(), cr = view.crop; // cropped: the canvas is the frame alone (VW.cropGate)
  const k = cv.width / (cr ? cr.w : view.w), sc = long ? Math.min(k * 1.01, size / Math.max(g.w, g.h)) : size / g.w; // 1%: the canvas is whole pixels, so 3840 is not missed by one
  const w = Math.round(g.w * sc), hh = Math.round(g.h * sc);
  const out = h('canvas', { width: w, height: hh });
  out.getContext('2d').drawImage(cv, cr ? 0 : g.x * k, cr ? 0 : g.y * k, cr ? cv.width : g.w * k, cr ? cv.height : g.h * k, 0, 0, w, hh);
  return out.toDataURL(type, q);
}
// Every shot has a picture of its first frame, whether or not anyone has looked through it: the ones missing, or showing
// how the shot used to be, are drawn on the side while the view rests (viewer.js sidePicture). The screen does not change
// and nothing waits. thumbSig: what each picture shows; thumbKept: pictures that came with the project, taken as they are.
const thumbSig = new Map(), thumbKept = new Set();
let thumbTimer = 0, thumbBusy = false, thumbFails = 0, thumbAsked = 0;
const thumbCalm = () => (VW.softwareDrawn() ? 2200 : 400); // no change for this long first; without a graphics card a picture takes the page a moment, so longer
function scheduleThumb(ms = 700) { thumbAsked = performance.now(); clearTimeout(thumbTimer); thumbTimer = setTimeout(drawThumbs, Math.max(ms, thumbCalm())); }
function thumbEl(sh) {
  const through = (e) => { e.stopPropagation(); select('shot', sh.id); enterLook(sh.id); };
  return A.T[sh.id] ? h('img', { src: A.T[sh.id], 'data-shot': sh.id, alt: '', title: 'Look through this camera', onclick: through }) : h('div', { class: 'noimg' + (RT.size ? ' soon' : ''), title: 'Look through this camera', onclick: through }, icon('camera'));
}
function setThumb(sh, url, sig) {
  thumbSig.set(sh.id, sig); thumbKept.delete(sh.id); if (!url || url === A.T[sh.id]) return;
  A.T[sh.id] = url; const row = document.querySelector(`#left [data-id="shot:${sh.id}"]`), old = row && row.querySelector('img, .noimg');
  if (old) { if (old.tagName === 'IMG') old.src = url; else old.replaceWith(thumbEl(sh)); }
}
function thumbsDue() {
  if (!RT.size || VW.loadState.active) return [];
  const scene = sceneSig(), sel = U.sel && U.sel.t === 'shot' ? U.sel.id : U.look, due = [];
  for (const id of [...thumbSig.keys()]) if (!find('shot', id)) thumbSig.delete(id);
  for (const sh of S().shots) {
    const sig = frameSig(sh, scene);
    if (A.T[sh.id] && thumbKept.has(sh.id)) { thumbKept.delete(sh.id); thumbSig.set(sh.id, sig); }
    if (!A.T[sh.id] || thumbSig.get(sh.id) !== sig) due.push({ sh, sig, first: (A.T[sh.id] ? 2 : 0) + (sh.id === sel ? 0 : 1) }); // the ones with none first, and the shot in hand before the rest
  }
  return due.sort((a, b) => a.first - b.first);
}
// Not while the view is in someone's hands, or borrowed (a Playbook picture, the Cut, a video, a saved frame).
const thumbsWait = () => !VW.sideReady() || press.down || handsOff() || frameBusy || U.cutOpen || document.hidden;
async function sideFrame(sh, W = THUMB_W, abort) {
  const w = W, hh = Math.max(2, Math.round(W / sh.aspect)), p = SH.evalShot(sh, 0), o = optics(sh, p.lens), g = gradeOf(sh), fish = fisheyeOf(sh);
  const got = await VW.sidePicture({ w, h: hh, borrow: (fn) => IT.asPictured(sh, fn), abort: abort || (() => press.down || !VW.atRest() || handsOff() || U.cutOpen || frameBusy),
    pose: { pos: p.pos, quat: p.quat, fov: deg(o.vf), focus: p.focus, aperture: sh.dof && U.dofPreview ? 2 * Math.atan(((p.lens / sh.tstop) / 1000 / 2) / Math.max(0.05, p.focus)) : 0 } });
  if (!got) return null;
  let pic = fish || graded(g) ? gradeUniforms(g) : null;
  if (fish) { const f = hh / 2 / Math.tan(o.vf / 2), R = Math.hypot(w, hh) / 2; pic.fish = { cx: w / 2, cy: hh / 2, f, R, fp: R / (2 * Math.sin(Math.atan(R / f) / 2)) }; }
  const cv = h('canvas', { width: w, height: hh }), cx = cv.getContext('2d'), img = cx.createImageData(w, hh);
  paintPixels(got.data, w, hh, pic, img.data); cx.putImageData(img, 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.82)); if (!blob) return null;
  return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(null); f.readAsDataURL(blob); });
}
async function drawThumbs() {
  if (thumbBusy) return; if (!thumbsDue().length) return;
  if (thumbsWait() || performance.now() - thumbAsked < thumbCalm() - 50) return scheduleThumb(600);
  thumbBusy = true; let drew = 0;
  try {
    for (let due = thumbsDue(); due.length && !thumbsWait() && performance.now() - thumbAsked >= thumbCalm() - 50; due = thumbsDue()) {
      const { sh, sig } = due[0], url = await sideFrame(sh);
      if (!url) { if (++thumbFails > 40) { console.warn('Shot pictures cannot be drawn on the side here'); return; } break; } // called off, or it cannot be done: tried again at the next rest
      if (find('shot', sh.id) !== sh) continue;
      thumbFails = 0; drew++; setThumb(sh, url, sig); // changed meanwhile: its sign no longer fits, so it is drawn again
      await sleep(VW.softwareDrawn() ? 250 : 30);
    }
  } catch (err) { thumbFails += 10; console.warn('Shot picture:', err); }
  finally { thumbBusy = false; if (drew) saveLocal(); }
  if (thumbFails <= 40 && thumbsDue().length) scheduleThumb(700);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// keep rendering for a moment so the splat sort and detail catch up with a new view
const settle = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------- workspaces, tools and the chips beside them ----------
// Scene is where the work happens. Plan is the same scene from straight above. Cut plays the shots in order.
const TABS = [
  { id: 'scene', name: 'Scene', tip: 'Move around the scan and add cameras, people and kit' },
  { id: 'plan', name: 'Plan', tip: 'The same scene from straight above (P)' },
  { id: 'cut', name: 'Cut', tip: 'Every shot in order: play it, reorder it, export the video (X)' },
];
const tabNow = () => (U.cutOpen || U.recording ? 'cut' : U.plan ? 'plan' : 'scene');
function goTab(id) {
  letGo(); // redraws held from the press that got here are drawn first, so the plan is framed for the layout it will have
  if (U.recording || U.pbPreview || id === tabNow()) return; // a Playbook picture has the camera: the plan would be framed from it
  if (id !== 'scene' && !RT.size) return toast(S().scans.length ? 'Load the scan first.' : 'Add a scan first.', 3000);
  if (U.cutOpen) closeCut();
  if (U.plan && id !== 'plan' && U.tool === 'rig' && U.placeRig && U.placeRig.type === 'free') setTool('select'); // "click where the camera stands" belongs to the plan
  if (id === 'cut') return openCut();
  if (id === 'plan') { if (U.look) exitLook(); if (!U.plan) VW.enterPlan(true); } else if (U.plan) VW.enterPlan(false); // closing the Cut may already be back in the plan // exitLook also drops Lock framing and a focus pick
  refresh();
}
// The Cut tab says how many shots are in the cut and how long it runs: "Cut · 6 shots · 1:24".
function renderTabs() {
  const now = tabNow(), n = cutShots().length, run = n ? runFmt(cutRuntime()) : '';
  $('#tabs').replaceChildren(...TABS.map((t) => { const cut = t.id === 'cut' && n; return h('button', { class: 'tab' + (t.id === now ? ' on' : ''), title: cut ? `${t.tip}. ${pl(n, 'shot')} in the cut, running ${run} (minutes and seconds)` : t.tip, disabled: !!U.recording && t.id !== now, onclick: () => goTab(t.id) }, t.name, cut ? h('span', { class: 'tabmeta' }, `· ${pl(n, 'shot')} · ${run}`) : null); }));
}
const TOOLS = [
  { id: 'select', name: 'Look around', key: 'V', icon: 'nav', tip: 'Move around the scan and select things. Esc always brings you back here' },
  { id: 'place', name: 'Library', key: 'L', icon: 'shelf', tip: 'Cameras on rigs, stand-in people, vehicles, furniture, lights, grip and your own 3D models. C saves the view you are in as a camera', action: () => openLibrary() },
  { id: 'playbook', name: 'Playbook', key: 'T', icon: 'book', tip: `${PB.TECH.length} film techniques, scene coverage and starter sets. Pick one, or type the shot you want, and it is built for you`, action: () => playbookMenu() },
  { id: 'note', name: 'Note', key: 'N', icon: 'note', tip: 'Pin a note for the crew to a spot in the scan' },
  { id: 'measure', name: 'Measure', key: 'M', icon: 'measure', tip: 'Distances, heights, paths and areas in the scan, and from one object to another' },
];
const toolOn = (t) => (t.id === 'place' ? U.tool === 'place' || U.tool === 'rig' : U.tool === t.id); // a camera, a person or kit being placed all came from the Library
// p: the size or type picked on the library card. Each pick places one, unless Place another is pressed (or Shift-click).
function armPlace(kind, p) { U.placeKind = kind; U.placeP = p ? { kind, p } : null; U.placeMore = false; setTool('place'); }
function renderTools() { // tools that work in a scan are greyed out, with the reason as their tip, until one is loaded
  const why = !RT.size && (S().scans.length ? 'Load the scan first' : 'Add a scan first: drop the file on the window');
  $('#tools').replaceChildren(...TOOLS.map((t) => { const off = why && NEEDS_SCAN.has(t.id); return h('button', { class: 'tool' + (toolOn(t) ? ' on' : '') + (off ? ' off' : ''), 'aria-disabled': off ? 'true' : null, title: off ? `${t.name}. ${why}.` : t.tip + (t.key ? ` (${t.key})` : ''),
    onclick: () => { if (off) return toast(`${why}.`, 3500); if (t.id !== 'select' && toolOn(t)) return setTool('select'); if (t.action) t.action(); else setTool(t.id); } }, icon(t.icon), h('span', null, t.name)); }));
}
const runFmt = (sec) => { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// The Library opens where it was left, so the next camera or the next chair is one click away. The outline's + buttons
// open it on their own page.
function cameraMenu() { openLibrary('Cameras on rigs'); }
function openLibrary(cat) { if (cat) libCat = cat; libQ = ''; libraryMenu(); }
// ---------- library: cameras on rigs, people, and every model, with pictures ----------
let libCat = 'all', libQ = '';
const LIB_NAMES = { 'Camera support': 'Track and rails' };
function libraryMenu() {
  closeMenu();
  const RTAGS = { handheld: 'shoulder easyrig hand held', steadicam: 'steady cam stabiliser vest sled trinity', gimbal: 'ronin movi stabiliser handheld', drone: 'uav aerial fpv quadcopter', mount: 'car rig hood bonnet hostess tray suction door low loader process trailer vehicle', tripod: 'sticks legs lock off hi hat baby legs', slider: 'rail', dolly: 'trolley track fisher peewee hybrid hustler chapman agito doorway', dollycurve: 'trolley circular track', jib: 'crane arm', crane: 'technocrane supertechno telescopic track', cable: 'wirecam flying line', spidercam: 'cable cam four point flying stadium skycam overhead', arm: 'bolt robot moco motion control mrmc' };
  const VTAGS = { 'handheld:easyrig': 'easy rig vest support', 'steadicam:trinity': 'arri trinity stabiliser', 'dolly:agito': 'agito motion impossible remote', 'dolly:doorway': 'doorway platform tripod', 'crane:track': 'technocrane track travelling' }; // ready-made versions: Trinity, Easyrig, Agito and the rest
  const rigs = [{ key: 'rig:free', name: 'Camera at my view', note: U.plan ? 'No rig. Click where it stands' : 'No rig. Saves the view you are in (C)', go: () => newShot(), icon: true, tags: 'view free camera' }];
  for (const [type, r] of Object.entries(SH.RIGS)) {
    if (type === 'free') continue;
    rigs.push({ key: 'rig:' + type, name: r.name, note: r.note, tags: RTAGS[type] || '', go: () => { U.placeRig = { type, name: r.name }; setTool('rig'); } }); // the vehicle mount's picture is the camera on a car's bonnet (thumbs.js)
    for (const [k, v] of Object.entries(SH.VARIANTS)) { const [vt, variant] = k.split(':'); if (vt === type) rigs.push({ key: 'rig:' + k, name: v.name, note: v.note, tags: `${RTAGS[type] || ''} ${VTAGS[k] || ''}`, go: () => { U.placeRig = { type, variant, name: v.name }; setTool('rig'); } }); }
  }
  const items = [...rigs.map((r) => ({ ...r, group: 'Cameras on rigs', tags: 'camera rig ' + (r.tags || '') })),
    // one card per thing: its sizes or types (variants) are chips on the card, and the kinds they stand for have no card of their own
    ...PR.CATALOGUE.filter((c) => !c.hidden && !c.inCard).map((c) => ({ key: c.id, name: c.name, note: c.note || '', group: LIB_NAMES[c.group] || c.group, tags: [c.tags, ...(c.variants || []).map((v) => v[0])].filter(Boolean).join(' '), variants: c.variants, go: () => armPlace(c.id) }))];
  const mine = new Map(); for (const pr of S().props) if (pr.kind === 'model' && pr.p.asset && PR.hasAsset(pr.p.asset) && !mine.has(pr.p.asset)) mine.set(pr.p.asset, pr);
  for (const pr of mine.values()) items.push({ key: 'asset:' + pr.p.asset, name: pr.name.replace(/ copy$/, ''), note: 'Your model. Place another', group: 'Your models', tags: 'import glb', icon: true, go: () => { const at = aheadOnFloor(3); addProp('model', at, { name: pr.name, p: { ...pr.p } }); } }); // what it is, its front and its size come too
  const groups = ['Cameras on rigs', ...PR.GROUPS.map((g) => LIB_NAMES[g] || g), ...(mine.size ? ['Your models'] : [])];
  const grid = h('div', { class: 'libx-grid' }), nav = h('div', { class: 'libx-nav' }), count = h('span', { class: 'libx-count' });
  const search = h('input', { type: 'search', placeholder: 'Search: sofa, police car, chroma, ladder', value: libQ, spellcheck: false });
  const pick = (it) => { closeModal(); if (!RT.size) return toast(S().scans.length ? 'Load the scan first, then place things in it.' : 'Add a scan first, then place things in it.', 4000); it.go(); };
  const draw = () => {
    const q = libQ.trim().toLowerCase();
    const show = items.filter((it) => (q ? (it.name + ' ' + it.group + ' ' + it.tags + ' ' + it.note).toLowerCase().includes(q) : libCat === 'all' || it.group === libCat));
    nav.replaceChildren(...[['all', 'Everything', items.length], ...groups.map((g) => [g, g, items.filter((x) => x.group === g).length])].map(([v, name, n]) => h('button', { class: !q && libCat === v ? 'on' : '', onclick: () => { libCat = v; libQ = ''; search.value = ''; draw(); } }, h('span', null, name), h('i', null, n))));
    count.textContent = q ? `${show.length} for "${libQ.trim()}"` : '';
    const bySec = new Map(); for (const it of show) (bySec.get(it.group) || bySec.set(it.group, []).get(it.group)).push(it);
    const order = (g) => { const i = groups.indexOf(g); return i < 0 ? groups.length : i; }; // sections in the same order as the list on the left
    grid.replaceChildren(...(show.length ? [...bySec].sort((a, b) => order(a[0]) - order(b[0])).flatMap(([g, list]) => [
      (q || libCat === 'all') ? h('h3', null, g) : null,
      h('div', { class: 'libx-cards' }, list.map((it) => h('div', { class: 'libx-card', role: 'button', tabindex: 0, title: it.note || it.name, onclick: () => pick(it), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pick(it); } } },
        h('div', { class: 'ph' + (it.icon ? ' ic' : '') }, it.icon ? icon(it.key.startsWith('asset') ? 'box' : 'camera') : h('img', { 'data-thumb': it.key, src: TH.cached(it.key) || null, alt: '' })),
        h('b', null, it.name), it.note ? h('span', null, it.note) : null,
        // a click on the card places the usual one; a chip places that size or type
        it.variants ? h('div', { class: 'libx-vars' }, it.variants.map(([label, kind, p]) => h('button', { title: `Place: ${label}`, onclick: (e) => { e.stopPropagation(); pick({ go: () => armPlace(kind, p) }); } }, label))) : null))),
    ]).filter(Boolean) : [h('p', { class: 'libx-none' }, 'Nothing by that name. Try another word, or bring in your own model with Import.')]));
    grid.querySelectorAll('img[src]').forEach((i) => i.parentElement.classList.add('has'));
    grid.scrollTop = 0;
    TH.fill(grid);
  };
  search.addEventListener('input', () => { libQ = search.value; draw(); });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeModal(); if (e.key === 'Enter') { const b = grid.querySelector('.libx-card'); if (b) b.click(); } });
  modal(h('div', { class: 'libx' },
    h('div', { class: 'libx-top' }, h('div', { class: 'ttl' }, h('span', { class: 'eyebrow' }, 'Cameras, people and kit'), h('h2', null, 'Library')), search, count, h('span', { class: 'sp' }),
      h('button', { class: 'btn', title: 'A .glb file: a character, a vehicle, a set piece', onclick: () => { closeModal(); pickFile('model'); } }, 'Import 3D model'),
      xBtn(closeModal)),
    h('div', { class: 'libx-body' }, nav, grid),
    h('div', { class: 'libx-foot' }, RT.size ? 'Pick one, or a size on its card, then click the floor where it goes. To place several, press Place another at the bottom of the window. Everything is real size and can be resized after.' : 'Add a scan first. Then pick something here and click the floor where it goes.')));
  draw();
  search.focus();
}
// ---------- playbook: 158 film techniques, and the ones about the camera build themselves ----------
// pbTurn: a person alone with their back to the view is turned to face it before a build (see pbAutoTurn); off only while
// a shot is built again or from a person's own buttons. pbCar: the vehicle picked for the car techniques ('' the nearest).
let pbCat = 'quick', pbQ = '', pbOpen = null, pbWho = '', pbWith = '', pbMirror = 'auto', pbTurn = true, pbCar = '';
let pbRev = false, pbPace = 0; // the move run backwards; pace in steps, +1 half as long again, -1 two thirds the time
let pbNew = false, pbFlip = false, pbHome = null; // pbNew: "New stand-in" was chosen on purpose. pbFlip: the side was flipped by hand. pbHome: where the user was when the pictures began
const people = () => S().props.filter((x) => !x.hidden && LK.isChar(x));
// Anything a shot can be built on: stand-in people, and your own models (cast as a character when chosen).
const castable = () => S().props.filter((x) => !x.hidden && (LK.isChar(x) || x.kind === 'model'));
function castAs(pr) { // a model of yours becomes a character: its real height is what the framings are scaled to
  if (!pr || pr.kind !== 'model') return pr;
  const sz = IT.propSize(pr.id);
  pr.p.character = true; if (sz) pr.p.height = +sz.y.toFixed(3);
  if (!pr.p.role) pr.p.role = 'person'; // its front stays as it was: Turn round in its panel fixes it if shots end up behind it
  return pr;
}
const techName = (id) => (PB.tech(id) ? PB.tech(id).name : id);
// Who a shot is of: the person it is aimed at, focused on or travels with, else whoever is nearest the middle of frame.
function subjectOf(shot, pose) {
  const by = (id) => { const p = id && LK.propById(id); return p && LK.isChar(p) ? p : null; };
  let pr = by(shot.aim && shot.aim.mode === 'target' && shot.aim.prop) || by(shot.focusOn) || by(shot.follow && shot.follow.id);
  if (pr) return pr;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat); let best = null, bs = 0.9;
  for (const p of people()) for (const part of ['head', 'chest', 'waist']) { const c = LK.pointOn(p, shot, pose.t, part).sub(pose.pos), d = c.length(); if (d < 0.15 || d > 60) continue; const k = c.normalize().dot(fwd) - d * 0.0015; if (k > bs) { bs = k; best = p; } }
  return best;
}
// What a camera operator would call this frame: its size and angle on the person it is of.
function shotReading(shot, pose) {
  const pr = subjectOf(shot, pose); if (!pr) return null;
  const st = LK.propState(pr, shot, pose.t, null), o = optics(shot, pose.lens);
  return { ...PB.read(pose, LK.pointOn(pr, shot, pose.t, 'chest'), pr.p.height || 1.75, st.y - PB.lowerBy(pr) * (pr.p.height || 1.75) / 1.75, o.uh), on: pr.name }; /* seated: read against their lower eyes */
}
// A preview borrows the scene for its pictures. Anything that saves the scene waits for it to be handed back.
function afterPreview(fn) { if (pbBusy) { pbStopPreview(); return pbBusy.then(fn); } return fn(); }
const tagTarget = () => activeShot() || (U.sel && U.sel.t === 'shot' ? find('shot', U.sel.id) : null);
// While a preview takes its pictures, U.look is its temporary shot. What the user is on is kept in pbHome.
const pbAt = () => (U.pbPreview && pbHome ? pbHome : U);
const pbHomeShot = () => { // as activeShot: the shot looked through, the shot selected, or the one kept with a selected person
  const o = pbAt();
  return (o.look && find('shot', o.look)) || (o.sel && o.sel.t === 'shot' ? find('shot', o.sel.id) : o.sel && o.sel.t === 'prop' && U.keepShot ? find('shot', U.keepShot) || null : null);
};
function tagShot(id) { // the target is read once the preview has handed the scene back, never its temporary shot
  return afterPreview(() => {
    const shot = tagTarget();
    if (!shot) return toast('Select a camera first, then tag it.', 4000);
    shot.tech = [...new Set([...(shot.tech || []), id])];
    commit(); refresh(); toast(`${techName(id)} added to ${shot.name}. It goes into the shot list.`, 4000);
  });
}
function untagShot(id) {
  return afterPreview(() => {
    const shot = tagTarget(); if (!shot) return;
    shot.tech = (shot.tech || []).filter((x) => x !== id); if (!shot.tech.length) delete shot.tech;
    const changed = commit(); refresh(); if (changed) undoToast(`${techName(id)} taken off ${shot.name}.`); // nothing taken off: no Undo that would undo something else
  });
}
const pbAdj = { round: 0, dist: 1, lift: 0, lens: 1 }; let pbAdjFor = null;
const pbAdjOn = (a = pbAdj) => a.round !== 0 || a.dist !== 1 || a.lift !== 0 || a.lens !== 1;
// Changing a shot before it is built is a choice between pictures, not a set of dials: each option is one step
// from where the camera is now, and pbStep counts the steps taken from the original.
const pbStep = { size: 0, side: 0, height: 0, lens: 0 };
const PB_LIM = { size: [-5, 5], side: [-7, 7], height: [-4, 8], lens: [-3, 3] };
const PB_VARS = [
  { k: 'size', d: 1, name: 'Closer', tip: 'The camera comes a fifth closer.' },
  { k: 'side', d: -1, name: 'From the left', tip: 'The camera swings 25° round to its left.' },
  { k: 'height', d: 1, name: 'Higher', tip: 'The lens goes up 30 cm.' },
  { k: 'lens', d: -1, name: 'Wider lens', tip: 'A wider lens from closer in. They stay the same size in the frame and you see more of the place.' },
  { k: 'size', d: -1, name: 'Further back', tip: 'The camera pulls back a quarter.' },
  { k: 'side', d: 1, name: 'From the right', tip: 'The camera swings 25° round to its right.' },
  { k: 'height', d: -1, name: 'Lower', tip: 'The lens comes down 30 cm.' },
  { k: 'lens', d: 1, name: 'Longer lens', tip: 'A longer lens from further back. They stay the same size in the frame, with less of the place behind them.' },
];
const adjOf = (s) => ({ round: s.side * 25, dist: +(Math.pow(0.8, s.size) * Math.pow(1.4, s.lens)).toFixed(4), lift: +(s.height * 0.3).toFixed(2), lens: +Math.pow(1.4, s.lens).toFixed(4) });
const stepped = (s, v) => { const n = s[v.k] + v.d; return n < PB_LIM[v.k][0] || n > PB_LIM[v.k][1] ? null : { ...s, [v.k]: n }; };
const pbMoved = () => !!(pbStep.size || pbStep.side || pbStep.height || pbStep.lens);
const pbTag = (id) => `${id}|${pbWho}|${pbWith}`;
// A technique opened afresh, or another character, starts from the original again.
function pbFresh(id) { if (pbAdjFor === pbTag(id)) return; pbAdjFor = pbTag(id); Object.assign(pbStep, { size: 0, side: 0, height: 0, lens: 0 }); Object.assign(pbAdj, adjOf(pbStep)); pbMirror = 'auto'; pbFlip = false; pbRev = false; pbPace = 0; }
function pbGo(s) { Object.assign(pbStep, s); Object.assign(pbAdj, adjOf(pbStep)); }
let pbEye = null; // where the user was looking from, while the preview borrows the camera
// ray and see ask the solid map (viewer.js): quick, and blind to the gaps between splats
const pbEnv = (other) => ({ S: S(), PR, other: other ? other.id : null, floor: (x, z, y) => VW.floorNear(x, z, y), ray: (o, d) => VW.solidRay(o, d), see: (from, pts) => VW.seenShare(from, pts), common: shotCommon, name: nextName, size: (id) => IT.propSize(id) });
// Who a build is pointed at: a person standing alone with their back to where you are looking is turned to face you first,
// so the shot sees their face. Never someone in a scene: anyone else within 8 m, on a path, tied to something or carrying
// someone, or already in a shot. Returns their new rotY, or null to leave them as they are.
function pbAutoTurn(who) {
  if (!pbTurn || !who || !LK.isChar(who) || pbAt().look || WK.walksOf(who).length || who.link) return null;
  const near = (p) => p !== who && Math.hypot(p.pos[0] - who.pos[0], p.pos[2] - who.pos[2]) < 8;
  if (people().some(near) || S().props.some((p) => p.link && p.link.id === who.id)) return null;
  if (S().shots.some((s) => (s.aim && s.aim.prop === who.id) || s.focusOn === who.id || (s.follow && s.follow.id === who.id) || (s.pb && s.pb.who === who.id))) return null;
  const d = (pbEye ? pbEye.p : cam.position).clone().sub(V3(who.pos)); if (Math.hypot(d.x, d.z) < 0.5) return null;
  const want = deg(Math.atan2(-d.x, -d.z));
  return Math.abs(wrap180(want - who.rotY)) > 90 ? +want.toFixed(1) : null;
}
const vehicles = () => S().props.filter((x) => !x.hidden && PB.isVehicle(x, PR));
// The vehicle the car techniques are built on: the one picked, else the vehicle picked as the person, else the one the
// person sits in, else the nearest within 40 m of them (or of the view). null: there is none, and a car is added.
function carFor() {
  const v = pbCar && LK.propById(pbCar); if (v && !v.hidden && PB.isVehicle(v, PR)) return v;
  const w = pbWho && LK.propById(pbWho); if (w && PB.isVehicle(w, PR)) return w;
  const par = w && w.link && w.link.t === 'prop' ? LK.propById(w.link.id) : null; if (par && PB.isVehicle(par, PR)) return par;
  const from = w ? V3(w.pos) : pbEye ? pbEye.p : cam.position;
  return vehicles().map((p) => ({ p, d: Math.hypot(p.pos[0] - from.x, p.pos[2] - from.z) })).filter((o) => o.d < 40).sort((a, b) => a.d - b.d).map((o) => o.p)[0] || null;
}
// Everything a build needs, and how to take it back out again (the preview builds, takes its pictures and undoes itself).
function pbSetup(id, adj = pbAdjOn() ? { ...pbAdj } : null, mirror = pbMirror) {
  if (pbEye) { cam.position.copy(pbEye.p); cam.quaternion.copy(pbEye.q); } // "in front of me" means in front of the user, not of the last preview
  if (PB.needsCar(id)) return pbCarSetup(adj, mirror);
  let who = pbWho && LK.propById(pbWho), added = null, turned = false;
  const was = who ? { rotY: who.rotY, character: who.p.character, height: who.p.height } : null;
  if (who) castAs(who);
  const o0 = pbWith && pbWith !== pbWho ? LK.propById(pbWith) : null, owas = o0 ? { character: o0.p.character, height: o0.p.height } : null;
  const other = o0 ? castAs(o0) : null;
  if (!who) { // nobody to shoot yet: a stand-in in front of the view, facing it
    const at = aheadOnFloor(3.5), d = cam.position.clone().sub(at), same = people();
    who = added = { id: uid(), kind: 'person', name: nextName(same, 'Person'), pos: at.toArray(), rotY: deg(Math.atan2(-d.x, -d.z)), hidden: false, p: PR.defaultParams('person', same.length) };
    S().props.push(who);
  } else { const r = pbAutoTurn(who); if (r != null) { who.rotY = r; turned = true; } }
  const env = pbEnv(other);
  const home = pbHomeShot(), hp = home ? IT.poseOf(home) : null; // lamps are set from the camera the user is on, else from where they stand
  const byHand = !!(adj && pbAdjOn(adj)); // a framing picked by hand is shown as picked: no moving round something in the way
  const opts = { mirror: mirror === 'auto' ? 'auto' : mirror === 'mirror', adj: byHand ? adj : null, cam: (hp ? hp.pos : cam.position).toArray(), fallback: byHand ? false : undefined,
    reverse: pbRev && PB.canReverse && PB.canReverse(id) ? true : undefined, speed: pbPace ? Math.pow(1.5, pbPace) : undefined };
  const back = (made) => {
    const s = S(), gone = new Set([...(made ? made.shots : []), ...(made ? made.props : [])].map((x) => x.id)); if (added) gone.add(added.id);
    s.shots = s.shots.filter((x) => !gone.has(x.id)); s.props = s.props.filter((x) => !gone.has(x.id));
    if (made && made.measures && made.measures.length) { const ms = new Set(made.measures.map((m) => m.id)); s.measures = s.measures.filter((m) => !ms.has(m.id)); } // the line of action a setup draws
    if (made) { for (const [pr, w] of made.walks) pr.walks = (pr.walks || []).filter((x) => x !== w && x.id !== w.id); for (const pr of made.links) delete pr.link; }
    const put = (pr, w) => { if (!pr || !w) return; if (w.rotY !== undefined) pr.rotY = w.rotY; if (w.character === undefined) delete pr.p.character; else pr.p.character = w.character; if (w.height === undefined) delete pr.p.height; else pr.p.height = w.height; };
    if (!added) put(who, was); put(o0, owas);
  };
  return { who, env, opts, back, turned };
}
// The same for the car techniques: the vehicle is the subject. With none in the scene, a saloon car goes 6 m in front of
// the view, side on to it, and stays after a build (as a stand-in person does).
function pbCarSetup(adj, mirror) {
  let car = carFor(), added = null;
  if (!car) {
    const at = aheadOnFloor(6), d = cam.position.clone().sub(at);
    car = added = { id: uid(), kind: 'car', name: nextName(vehicles(), 'Car'), pos: at.toArray(), rotY: +wrap180(deg(Math.atan2(-d.x, -d.z)) + 90).toFixed(1), hidden: false, p: PR.defaultParams('car', 0) };
    S().props.push(car);
  }
  const byHand = !!(adj && pbAdjOn(adj));
  const opts = { mirror: mirror === 'mirror', adj: byHand ? adj : null, speed: pbPace ? Math.pow(1.5, pbPace) : undefined };
  const back = (made) => {
    const s = S(), gone = new Set([...(made ? made.shots : []), ...(made ? made.props : [])].map((x) => x.id)); if (added) gone.add(added.id);
    s.shots = s.shots.filter((x) => !gone.has(x.id)); s.props = s.props.filter((x) => !gone.has(x.id));
    if (made) { for (const [pr, w] of made.walks) pr.walks = (pr.walks || []).filter((x) => x !== w && x.id !== w.id); for (const pr of made.links) delete pr.link; }
  };
  return { who: car, env: pbEnv(null), opts, back, turned: false };
}
// A typed shot read back in words anyone on set knows: the size abbreviations spelled out.
const SIZE_WORDS = { EWS: 'extreme wide', WS: 'wide', FS: 'full shot', MWS: 'medium wide', MS: 'medium', MCU: 'medium close-up', CU: 'close-up', ECU: 'extreme close-up' };
const sayShot = (label) => { const s = String(label || '').replace(/\b(EWS|WS|FS|MWS|MS|MCU|CU|ECU)\b/g, (m) => SIZE_WORDS[m]); return s.charAt(0).toUpperCase() + s.slice(1); };
function playbookBuild(id, typed) { // typed: a shot described in words ({ spec, label } from shotparse.js), built by PB.buildSpec
  if (!RT.size) return toast('Add a scan first, then build shots in it.');
  if (pbBusy) { // a preview is mid-picture: let it put the scene back first. One build waits, however often Build is clicked.
    pbStopPreview(); if (playbookBuild.queued) return null; playbookBuild.queued = true;
    return pbBusy.then(() => { playbookBuild.queued = false; return playbookBuild(id, typed); });
  }
  pbStopPreview();
  if (U.cutOpen) closeCut();
  if (U.tool !== 'select') setTool('select');
  pbFresh(id);
  const t = typed ? { name: sayShot(typed.label) } : PB.tech(id);
  const { who, env, opts, turned } = pbSetup(id), onCar = PB.needsCar(id);
  const onWho = typed && typed.spec.who ? '' : ` on ${who.name}`; // a typed shot already says who it is on, and on what
  let made;
  try { made = typed ? PB.buildSpec(typed.spec, who, env, opts) : PB.build(id, who, env, opts); } catch (err) { console.error(err); undoSoft(); return toast(`Could not build ${t.name} here.`, 5000); }
  if (!made.shots.length && !made.lamps.length) { commit(); refresh(); return toast(`${t.name} could not be placed on any rig here. Try a person with more room around them.`, 6000); }
  pbRecord(made, typed ? 'typed' : id, who, typed && typed.spec); // so "Adjust this shot" can build it again
  closeModal(); pbOpen = null; pbAdjFor = null; // the next time it opens, it starts from the original again
  U.look = null; U.keySel = null;
  commit(); refresh();
  if (made.lamps.length && !made.shots.length) { select('prop', made.lamps[0].id); toast(`${t.name}: ${made.lamps.length === 1 ? 'one lamp' : made.lamps.length + ' lamps'} placed around ${who.name}. They are kit: move, raise and tilt them like any lamp.`, 7000); return made; }
  const first = made.shots[0];
  IT.rebuildHelpers(); IT.updateRigs(); IT.updatePeople();
  let trouble = '';
  for (const sh of made.shots) {
    if (sh.rig.type === 'free') continue;
    const fit = IT.rigFit(sh), mv = SH.moves(sh) && !SH.isFree(sh) ? IT.moveCheck(sh, 24) : null;
    if ((fit && !fit.clear) || (mv && !mv.clear)) { trouble = ` ${made.shots.length > 1 ? sh.name + ': the' : 'The'} rig touches the scan${mv && !mv.clear ? ` at ${mv.t.toFixed(1)} s` : ''}. Turn ${who.name} or drag the rig.`; break; }
  }
  if (!trouble && made.blocked) trouble = ` Something in the scan sits between the lens and ${who.name}. Try the other side, or turn them.`;
  enterLook(first.id);
  if (SH.moves(first) || made.walks.length || first.tracks.lens || first.tracks.focus || first.tracks.roll || first.tracks.pan || first.tracks.tilt) { U.t = 0; U.playing = true; renderSeq(); invalidate(); }
  const rigs = [...new Set(made.shots.map((s) => SH.rigOf(s).short.toLowerCase()))].join(', ');
  const tied = onCar ? [] : (made.links || []).filter((p) => p.id !== who.id && p.link && p.link.t === 'prop').map((p) => p.name); // walk and talk: the second person walks with the first (a car's riders are in made.say)
  if (tied.length) trouble += ` ${tied.join(' and ')} ${tied.length === 1 ? 'walks' : 'walk'} beside ${who.name}, tied to them.`;
  if (made.lamps.length) trouble += ` ${made.lamps.length === 1 ? 'One lamp' : made.lamps.length + ' lamps'} placed too.`;
  const sets = new Set(made.shots.map((s) => s.pair || s.id)).size, ab = made.shots.some((s) => s.pair); // an A and a B camera rolling together are one setup
  toast(`${t.name}${onWho}${made.shots.length > 1 ? `: ${sets} ${sets === 1 ? 'setup' : 'setups'}${ab ? ', A and B cameras' : ''}` : ''}${typed && typed.spec.rig ? '' : ` (${rigs})`}${made.mirrored ? (onCar ? (id === 'car-interior' ? ', for a left-hand drive car' : ', from its left') : ', from the side with a clear view') : ''}.${turned ? ` ${who.name} was turned to face you.` : ''}${!onCar && made.props.filter((p) => p.kind === 'person' && p.id !== who.id).length ? ' Stand-ins were added for the other people.' : ''}${made.say ? ` ${made.say}` : ''}${made.changed ? ` Changed to fit: ${made.changed}.` : ''}${made.measures && made.measures.length ? ' The line of action is drawn on the floor as a measurement.' : ''}${trouble}`, trouble || made.changed ? 9000 : 6000);
  return made;
}
// Several shots in one go (a starter set, or shots typed with ; between them): built one after another on the same
// person, then one commit, so a single Undo takes them all away.
function playbookBuildMany(items, title) {
  if (!RT.size) return toast('Add a scan first, then build shots in it.');
  if (pbBusy) { // as playbookBuild: one build waits, however often it is asked for
    pbStopPreview(); if (playbookBuildMany.queued) return null; playbookBuildMany.queued = true;
    return pbBusy.then(() => { playbookBuildMany.queued = false; return playbookBuildMany(items, title); });
  }
  pbStopPreview();
  if (U.cutOpen) closeCut();
  if (U.tool !== 'select') setTool('select');
  const all = [], missed = [], names = new Set(), keepWith = pbWith;
  for (const it of items) {
    if (it.who) { pbWho = it.who; pbNew = false; }
    else if (it.other && it.other === pbWho) { // "over Anna's shoulder" with no one named: the shot is on whoever faces Anna
      const o = LK.propById(it.other), n = (keepWith && keepWith !== it.other && LK.propById(keepWith)) || (o && nearestOther(o));
      pbWho = n ? n.id : ''; pbNew = !n;
    }
    pbWith = it.other && it.other !== pbWho ? it.other : keepWith; // each shot pairs with its own person, then the choice is put back
    pbAdjFor = null; pbFresh(it.id || 'typed'); // each one as the recipe frames it
    const st = pbSetup(it.id || 'typed');
    if (pbWho !== st.who.id && !PB.needsCar(it.id || '')) { pbWho = st.who.id; pbNew = false; } // a stand-in added by the first build is the one the rest are built on (a car is not a person)
    try {
      const made = it.spec ? PB.buildSpec(it.spec, st.who, st.env, st.opts) : PB.build(it.id, st.who, st.env, st.opts);
      if (made.shots.length || made.lamps.length) { all.push(made); names.add(st.who.name); pbRecord(made, it.spec ? 'typed' : it.id, st.who, it.spec); } else missed.push(it.label || techName(it.id));
    } catch (err) { console.error(err); missed.push(it.label || techName(it.id)); }
  }
  pbAdjFor = null; pbWith = keepWith;
  if (!all.length) { commit(); refresh(); return toast(`${title} could not be placed here. Try a person with more room around them.`, 6000); }
  closeModal(); pbOpen = null;
  U.look = null; U.keySel = null;
  commit(); refresh();
  IT.rebuildHelpers(); IT.updateRigs(); IT.updatePeople();
  const shots = all.flatMap((m) => m.shots), lamps = all.reduce((n, m) => n + m.lamps.length, 0);
  if (shots.length) enterLook(shots[0].id); else select('prop', all[0].lamps[0].id);
  toast(`${title}: ${shots.length} ${shots.length === 1 ? 'shot' : 'shots'}${lamps ? ` and ${lamps} ${lamps === 1 ? 'lamp' : 'lamps'}` : ''} on ${[...names].join(' and ')}.${shots.length ? ' They are in the shot list.' : ''} One Undo takes them all away.${missed.length ? ` No room here for: ${missed.join(', ')}.` : ''}`, 8000);
  return all;
}
// ---------- playbook preview: the recipe built for real in the scan, photographed, and taken out again ----------
// Every picture is kept by what made it (technique, who, side, steps, scene), so stepping back is instant and an
// option you click is on screen before its sharper retake arrives.
let pbJob = 0, pbBusy = null, pbLive = null, pbScene = '', pbAr = 16 / 9; // pbAr: the shape of the frame, so pictures sit without bars
const pbCache = new Map(); // key -> { frames: [{ name, part, sub, url }], of, who, note, mirrored, quick }
const pbKeyOf = (id, step, mirror) => JSON.stringify([id, pbWho, pbWith, mirror, pbTurn, step.size, step.side, step.height, step.lens, pbScene, pbRev, pbPace, PB.needsCar(id) ? pbCar : '']);
const pbPut = (key, e) => { pbCache.delete(key); pbCache.set(key, e); while (pbCache.size > 140) pbCache.delete(pbCache.keys().next().value); };
// where the user stands matters when a stand-in or a car is put in front of them, or someone is turned to face them
const pbSceneNow = () => { const needsEye = !LK.propById(pbWho) || pbAutoTurn(LK.propById(pbWho)) != null || (pbOpen && PB.needsCar(pbOpen) && !carFor()), e = pbEye || { p: cam.position }, c = S().defaults; return sceneSig() + '|' + S().shots.length + '|' + RT.size + '|' + [c.body, c.aspect, c.squeeze, S().lensKit].join(',') + (needsEye ? '|' + e.p.toArray().map((x) => x.toFixed(1)).join(',') : ''); };
function pbStopPreview() { pbJob++; }
// One build, its pictures, and the scene put back. full: every frame of every angle, sharp. Otherwise the first frame only, quickly.
async function pbShoot(id, step, mirror, full, job, onFrame) {
  if (pbHome) { U.look = pbHome.look; U.t = pbHome.t; } // every build starts from where the user is, not from the last picture taken
  const st = pbSetup(id, adjOf(step), mirror); let made = null;
  try {
    made = PB.build(id, st.who, st.env, st.opts);
    IT.rebuildHelpers(); IT.updateRigs(); IT.updatePeople();
    const plan = made.shots.flatMap((sh) => (shotMoves(sh) ? [[sh, 0], [sh, 1]] : [[sh, 0]]));
    const e = { frames: [], of: plan.length, who: st.who.name, mirrored: !!made.mirrored, quick: !full, note: '' };
    if (!plan.length) e.note = 'This one could not be placed on any rig here. Try more room around the character.';
    else if (made.blocked) e.note = `Something in the scan sits between the lens and ${st.who.name}. Try Flip side, or one of the options below.`;
    else if (made.changed) e.note = `Changed to fit: ${made.changed}.`;
    if (onFrame) onFrame(e);
    for (const [sh, tn] of full ? plan : plan.slice(0, 1)) {
      U.look = sh.id; U.t = tn;
      await settle(full ? (tn ? 420 : 650) : 300);
      if (job !== pbJob) return null;
      applyView(); IT.updateRigs(); IT.updatePeople();
      const pose = IT.poseOf(sh), rd = pose ? shotReading(sh, { ...pose, t: tn * sh.dur }) : null, moves = shotMoves(sh);
      e.frames.push({ name: made.shots.length > 1 ? sh.name : moves ? (tn ? 'End of the move' : 'Start of the move') : 'The frame', part: moves && made.shots.length > 1 ? (tn ? 'end' : 'start') : '',
        sub: [rd ? PB.readLine(rd) : '', `${Math.round(SH.chan(sh, 'lens', tn * sh.dur))} mm`, rd ? `${fmtLen(rd.dist, undefined, 1)} away` : '', SH.rigOf(sh).short.toLowerCase(), moves ? `${sh.dur} s` : ''].filter(Boolean).join(', '), url: grabFrame(520) });
      if (view.gate) pbAr = +(view.gate.w / view.gate.h).toFixed(3);
      if (onFrame) onFrame(e);
    }
    return e;
  } catch (err) { console.error(err); return { frames: [], of: 0, who: st.who.name, mirrored: false, quick: false, note: 'Could not preview this one here.' }; }
  finally { st.back(made); }
}
async function pbPreview(id, onChange) {
  if (!RT.size || VW.loadState.active || PB.kindOf(id) === 'ref' || PB.kindOf(id) === 'lamps' || planBusy || sheetBusy || U.recording) return;
  const job = ++pbJob; if (pbBusy) await pbBusy; if (job !== pbJob) return;
  let finish; pbBusy = new Promise((r) => { finish = r; });
  const keep = { look: U.look, t: U.t, playing: U.playing, sel: U.sel, keySel: U.keySel };
  pbEye = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
  pbHome = { look: keep.look, t: keep.t, sel: keep.sel, props: new Set(S().props.map((x) => x.id)) };
  pbScene = pbSceneNow();
  U.pbPreview = true; U.playing = false;
  try {
    // the frames themselves
    let key = pbKeyOf(id, pbStep, pbMirror), e = pbCache.get(key);
    onChange();
    if (!e || e.quick || e.frames.length < e.of) {
      const fresh = await pbShoot(id, { ...pbStep }, pbMirror, true, job, (part) => { pbLive = { key, e: part }; onChange(); });
      if (!fresh) return;
      pbPut(key, fresh); e = fresh;
    }
    // the side it settled on stays put, so the options and the build match what is on screen
    if (pbMirror === 'auto') { pbMirror = e.mirrored ? 'mirror' : 'asdrawn'; key = pbKeyOf(id, pbStep, pbMirror); pbPut(key, e); }
    pbLive = null; onChange();
    if (!e.of) return;
    // the options round it: one step each way
    for (const v of PB_VARS) {
      if (job !== pbJob) return;
      const s2 = stepped(pbStep, v); if (!s2) continue;
      const k2 = pbKeyOf(id, s2, pbMirror); if (pbCache.has(k2)) continue;
      const t = await pbShoot(id, s2, pbMirror, false, job); if (!t) return;
      pbPut(k2, t); onChange();
    }
  } finally {
    U.pbPreview = false; U.look = keep.look && find('shot', keep.look) ? keep.look : null; U.t = keep.t; U.sel = keep.sel; U.keySel = keep.keySel;
    if (!U.look) { cam.position.copy(pbEye.p); cam.quaternion.copy(pbEye.q); cam.fov = pbEye.fov; cam.updateProjectionMatrix(); } // the plan keeps its own field of view
    pbEye = null; pbLive = null; pbHome = null;
    IT.rebuildHelpers(); IT.updateRigs(); IT.updatePeople(); applyView(); invalidate();
    finish(); pbBusy = null;
    if (job === pbJob) onChange();
  }
}
const pbState = () => { // for tests and for anyone asking what the playbook is showing
  const id = pbOpen, key = id ? pbKeyOf(id, pbStep, pbMirror) : '', C = pbCache.get(key) || null, sharp = !!(C && !C.quick && C.frames.length >= C.of);
  const vars = PB_VARS.map((v) => { const s2 = stepped(pbStep, v), e = s2 && id ? pbCache.get(pbKeyOf(id, s2, pbMirror)) : null; return { name: v.name, ok: !!s2, url: e && e.frames[0] ? e.frames[0].url : null }; });
  return { id, key, step: { ...pbStep }, mirror: pbMirror, busy: !!pbBusy, sharp, done: sharp && !pbBusy, frames: C ? C.frames : [], of: C ? C.of : 0, note: C ? C.note : '', who: C ? C.who : '', vars };
};
// Puts the project back as it was last committed, with no step lost. quietUndo: nothing is framed or loaded again for it.
let quietUndo = false;
function undoSoft() { quietUndo = true; try { if (undo()) redo(); } catch { /* nothing to restore */ } finally { quietUndo = false; } }
// again: the same Playbook coming back (after an Undo, or a Pick that was cancelled). The person chosen, the steps,
// the search and the category stay as they were; only a fresh open takes the selected person.
function playbookMenu(openId, again) {
  if (U.pbPick) { U.pbPick = null; renderFoot(); } // opening it again ends a pick that was left hanging
  if (!openId && !again && !$('#modal').hidden && $('#modal .pbx')) return closeModal();
  closeMenu();
  if (openId && !again) { pbOpen = openId; pbQ = ''; if (PB.tech(openId)) pbCat = (PB.buildable(openId) ? '' : 'learn:') + PB.tech(openId).g; }
  else if (openId) pbOpen = openId;
  if (!pbBusy) pbScene = pbSceneNow(); // pictures kept from before only count if the scene is still the same
  const sel = selected();
  if (again) { /* keep the person chosen */ }
  else if (sel && U.sel.t === 'prop' && PB.isVehicle(sel, PR)) pbCar = sel.id;
  else if (sel && U.sel.t === 'prop' && (LK.isChar(sel) || sel.kind === 'model')) { pbWho = sel.id; pbNew = false; }
  else if (!LK.propById(pbWho) && !pbNew) { const ls = lookShot(), pose = ls ? IT.poseOf(ls) : null, s = ls && pose ? subjectOf(ls, { ...pose, t: tSec(ls) }) : null; pbWho = s ? s.id : (people()[0] || {}).id || ''; }
  const body = h('div', { class: 'libx-grid pbx-grid' }), nav = h('div', { class: 'libx-nav' }), count = h('span', { class: 'libx-count' });
  const search = h('input', { type: 'search', placeholder: 'Search, or type a shot: low angle MCU, push in', value: pbQ, spellcheck: false });
  const camNow = (({ body, aspect, squeeze }) => ({ body, aspect, squeeze }))(shotCommon()); // the drawings and lines use the lenses this camera will get
  const pic = (id, w, hh) => { const d = h('div', { class: 'pb-pic' }); d.innerHTML = PB.diagram(id, w, hh, camNow); return d; };
  const badge = (id) => { const k = PB.kindOf(id); if (k === 'shot') return null; return h('i', { class: 'pb-k ' + k }, k === 'setup' ? `Builds ${PB.setupsSaid(id)}` : k === 'lamps' ? 'Places lamps' : 'Learn only'); };
  const cast = h('div', { class: 'pb-cast' });
  const drawCast = () => {
    if (pbOpen && PB.needsCar(pbOpen)) return drawCar();
    const list = castable().filter((p) => !U.pbPreview || !pbHome || pbHome.props.has(p.id)), cur = LK.propById(pbWho) ? pbWho : ''; // never a preview's stand-in
    if (pbWith && (!LK.propById(pbWith) || pbWith === cur)) pbWith = '';
    const chip = (v, name, pr) => h('button', { class: 'pb-chip' + (cur === v ? ' on' : ''), title: pr ? (pr.kind === 'model' && !pr.p.character ? 'Your model. Building on it casts it as a character.' : 'Build the shots on ' + pr.name) : 'Adds a stand-in person in front of the view', onclick: () => { pbWho = v; pbNew = !v; drawCast(); if (pbOpen) draw(); } },
      pr ? h('i', { class: 'dot', style: { background: (pr.p && pr.p.color) || '#ffd166' } }) : null, name);
    cast.replaceChildren(...[
      h('span', { class: 'pb-cl' }, 'Shoot'),
      ...list.map((p) => chip(p.id, p.name, p)), chip('', list.length ? 'New stand-in' : 'A new stand-in in front of me'),
      RT.size && list.length ? h('button', { class: 'btn sm', title: 'Close this, click a character in the scan, and come back here with them chosen', onclick: () => { const open = pbOpen; closeModal(); afterPreview(() => { if (U.cutOpen) closeCut(); if (U.tool !== 'select') setTool('select'); U.pbPick = { open }; refresh(); toast('Click the character in the scan.', 5000); }); } }, 'Pick in the scan') : null,
      list.length > 2 && cur ? h('span', { class: 'pb-cl two' }, 'With') : null, // with two people it is always the other one
      list.length > 2 && cur ? selectEl([{ v: '', name: 'Nearest person' }, ...list.filter((p) => p.id !== cur).map((p) => ({ v: p.id, name: p.name }))], pbWith, (v) => { pbWith = v; if (pbOpen) draw(); }) : null,
      !cur ? h('span', { class: 'pb-ch' }, 'A stand-in is added where you are looking.') : null].filter(Boolean));
  };
  // The car techniques are built on a vehicle: the one picked here, else the nearest, else a new car in front of the view.
  const drawCar = () => {
    const list = vehicles().filter((p) => !U.pbPreview || !pbHome || pbHome.props.has(p.id)), cur = pbCar && list.some((p) => p.id === pbCar) ? pbCar : '', near = cur ? null : carFor();
    const chip = (v, name, pr) => h('button', { class: 'pb-chip' + (cur === v ? ' on' : ''), title: pr ? 'Build on ' + pr.name : list.length ? 'The vehicle nearest you, or nearest the person picked' : 'Puts a saloon car 6 m in front of the view, side on to it', onclick: () => { pbCar = v; pbMirror = 'auto'; pbFlip = false; drawCast(); if (pbOpen) draw(); } },
      pr ? h('i', { class: 'dot', style: { background: (pr.p && pr.p.color) || '#59626b' } }) : null, name);
    cast.replaceChildren(...[
      h('span', { class: 'pb-cl' }, 'Car'),
      ...list.map((p) => chip(p.id, p.name, p)), chip('', list.length ? 'Nearest' : 'A new car in front of me'),
      RT.size && list.length ? h('button', { class: 'btn sm', title: 'Close this, click a vehicle in the scan, and come back here with it chosen', onclick: () => { const open = pbOpen; closeModal(); afterPreview(() => { if (U.cutOpen) closeCut(); if (U.tool !== 'select') setTool('select'); U.pbPick = { open, car: true }; refresh(); toast('Click the vehicle in the scan.', 5000); }); } }, 'Pick in the scan') : null,
      near ? h('span', { class: 'pb-ch' }, `On ${near.name}.`) : !cur ? h('span', { class: 'pb-ch' }, 'A car is added where you are looking.') : null].filter(Boolean));
  };
  // The pictures are patched in place, never rebuilt: a frame that has not changed does not blink when another arrives.
  const setPic = (fig, url) => { if (fig._url === url) return; fig._url = url; const old = fig.firstChild; if (url && old && old.tagName === 'IMG') old.src = url; else fig.replaceChild(url ? h('img', { src: url, alt: '' }) : h('div', { class: 'ph' }), old); };
  const sb = { head: h('h5', { class: 'pb-h5' }), frames: h('div', { class: 'pb-frames' }), note: h('p', { class: 'pb-leg warn', hidden: true }), opts: h('div', { class: 'pb-opts' }), leg: h('p', { class: 'pb-leg' }), flip: null, again: null, tiles: [] };
  sb.flip = h('button', { class: 'btn sm ghost', title: 'The same setup built on the other side of them', onclick: () => { const C = pbCache.get(pbKeyOf(pbOpen, pbStep, pbMirror)); pbMirror = (C ? C.mirrored : pbMirror === 'mirror') ? 'asdrawn' : 'mirror'; pbFlip = !pbFlip; rePreview(20); } }, 'Flip side');
  sb.again = h('button', { class: 'btn sm', title: 'Back to the shot as the playbook first framed it', onclick: () => { pbGo({ size: 0, side: 0, height: 0, lens: 0 }); pbRev = false; pbPace = 0; if (pbFlip) { pbFlip = false; pbMirror = 'auto'; } rePreview(20); } }, 'Start again');
  sb.rev = h('button', { class: 'btn sm ghost', title: 'The same move run the other way round: it starts where it used to end', onclick: () => { pbRev = !pbRev; rePreview(20); } }, 'Reverse');
  sb.slow = h('button', { class: 'btn sm ghost', title: 'The same move, half as long again', onclick: () => { if (pbPace < 2) { pbPace++; rePreview(20); } } }, 'Slower');
  sb.fast = h('button', { class: 'btn sm ghost', title: 'The same move in two thirds of the time', onclick: () => { if (pbPace > -2) { pbPace--; rePreview(20); } } }, 'Faster');
  sb.time = h('div', { class: 'pb-time' }, h('span', { class: 'pb-cl' }, 'The move'), sb.rev, sb.slow, sb.fast);
  sb.tiles = PB_VARS.map((v) => h('button', { class: 'pb-var wait', 'data-var': v.name, onclick: () => { const s2 = stepped(pbStep, v); if (s2) { pbGo(s2); rePreview(20); } } }, h('div', { class: 'ph' }), h('b', null, v.name)));
  sb.opts.append(h('div', { class: 'pb-opts-h' }, h('b', null, 'Not quite it? Pick the one that is.'), h('span', { class: 'sp' }), sb.flip, sb.again), h('div', { class: 'pb-vars' }, sb.tiles), sb.time, sb.leg);
  const shotsBox = h('div', { class: 'pb-shots' }, sb.head, sb.frames, sb.note, sb.opts);
  let reT = 0;
  const drawShots = () => {
    const t = pbOpen && PB.tech(pbOpen); if (!t || !shotsBox.isConnected) return;
    const key = pbKeyOf(t.id, pbStep, pbMirror), C = pbCache.get(key), L = pbLive && pbLive.key === key ? pbLive.e : null, E = L || C;
    const of = E ? E.of : 1, frames = Array.from({ length: Math.max(of, E ? 0 : 1) }, (_, i) => (L && L.frames[i]) || (C && C.frames[i]) || null);
    const sharp = !!(C && !C.quick && C.frames.length >= C.of) && !L, got = frames.filter(Boolean).length;
    shotsBox.style.setProperty('--ar', pbAr);
    // the frames
    while (sb.frames.children.length > frames.length) sb.frames.lastChild.remove();
    while (sb.frames.children.length < frames.length) sb.frames.append(h('figure', null, h('div', { class: 'ph' }), h('figcaption', null, h('b'), h('span'))));
    sb.frames.classList.toggle('one', frames.length === 1);
    frames.forEach((f, i) => {
      const fig = sb.frames.children[i], cap = fig.lastChild;
      fig.classList.toggle('wait', !f); setPic(fig, f ? f.url : null);
      cap.firstChild.replaceChildren(f ? f.name : ' ', f && f.part ? h('em', null, ' ' + f.part) : '');
      cap.lastChild.textContent = f ? f.sub : ' ';
    });
    sb.note.hidden = !(E && E.note); sb.note.textContent = E && E.note ? E.note : '';
    // the options round it
    let waiting = 0;
    sb.opts.hidden = !!(E && !E.of);
    PB_VARS.forEach((v, i) => {
      const s2 = stepped(pbStep, v), e2 = s2 ? pbCache.get(pbKeyOf(t.id, s2, pbMirror)) : null, f = e2 && e2.frames[0], el = sb.tiles[i];
      el.disabled = !s2; el.title = s2 ? v.tip : 'As far as this goes';
      el.className = 'pb-var' + (s2 ? (f ? '' : ' wait') : ' end');
      setPic(el, f ? f.url : null); if (s2 && !f) waiting++;
    });
    sb.again.hidden = !pbMoved() && !pbFlip && !pbRev && !pbPace;
    sb.time.hidden = !(PB.hasMove && PB.hasMove(t.id)); sb.rev.hidden = !(PB.canReverse && PB.canReverse(t.id)); sb.rev.classList.toggle('on', pbRev);
    sb.slow.disabled = pbPace >= 2; sb.fast.disabled = pbPace <= -2;
    const said = [pbStep.size ? `${pbStep.size > 0 ? 'closer' : 'further back'}${Math.abs(pbStep.size) > 1 ? ' ×' + Math.abs(pbStep.size) : ''}` : '', pbStep.side ? `${Math.abs(pbStep.side) * 25}° round to the ${pbStep.side > 0 ? 'right' : 'left'}` : '',
      pbStep.height ? `${fmtLen(Math.abs(pbStep.height) * 0.3)} ${pbStep.height > 0 ? 'higher' : 'lower'}` : '', pbStep.lens ? `${pbStep.lens > 0 ? 'longer' : 'wider'} lens${Math.abs(pbStep.lens) > 1 ? ' ×' + Math.abs(pbStep.lens) : ''}` : '',
      pbRev ? 'reversed' : '', pbPace ? `${pbPace > 0 ? 'slower' : 'faster'}${Math.abs(pbPace) > 1 ? ' ×' + Math.abs(pbPace) : ''}` : ''].filter(Boolean);
    sb.leg.textContent = (said.length ? `From the original: ${said.join(', ')}. ` : '') + 'Every picture is a real frame from your scan. Build makes the one at the top.';
    sb.head.replaceChildren('In your scan', E && E.who ? h('em', null, ' on ' + E.who) : '', !sharp ? h('i', null, !E ? 'setting up' : of > 1 ? `taking picture ${Math.min(got + 1, of)} of ${of}` : 'taking the picture') : waiting ? h('i', null, 'taking the options') : '');
  };
  // A new choice stops the picture of the old one first, so it is not filed under the new one's name.
  const rePreview = (wait = 350) => { clearTimeout(reT); pbStopPreview(); const id = pbOpen; reT = setTimeout(() => { if (pbOpen === id && id && !$('#modal').hidden && $('#modal .pbx')) pbPreview(id, drawShots); }, wait); drawShots(); };
  const detail = (t) => {
    pbFresh(t.id);
    const k = PB.kindOf(t.id), can = k !== 'ref', shot = U.pbPreview ? pbHomeShot() : activeShot() || (U.sel && U.sel.t === 'shot' ? find('shot', U.sel.id) : null), tagged = shot && (shot.tech || []).includes(t.id);
    const live = can && k !== 'lamps' && RT.size > 0; // it can be framed in the scan right now
    const plan = [h('h5', { class: 'pb-h5' }, can ? 'Plan, from above' : 'Diagram'), pic(t.id, 520, 330), can ? h('p', { class: 'pb-leg' }, k === 'lamps' ? 'The filled dot is the person, facing the tick. Bars are lamps, the outline box is a camera in front.' : PB.needsCar(t.id) ? 'The car from above, its front down the page. Filled dot: the driver. Wedges: what each lens covers. Dots: the way it drives.' : 'Filled dot: the person, facing the tick. Wedge: what the lens covers. Dashes: the camera path. Dots: their walk.') : null];
    return h('div', { class: 'pb-detail' + (live ? ' live' : '') },
      h('div', { class: 'pb-back' }, h('button', { class: 'btn sm', onclick: () => { pbOpen = null; draw(); } }, '‹ All techniques'), h('span', { class: 'pb-g' }, (PB.GROUPS.find((g) => g[0] === t.g) || [])[1] || '')),
      h('div', { class: 'pb-two' },
        h('div', { class: 'pb-big' }, live ? shotsBox : [plan, can && k !== 'lamps' ? h('p', { class: 'pb-leg' }, 'Add a scan to see this shot framed in it before you build.') : null]),
        h('div', { class: 'pb-info' },
          h('h2', null, t.name, t.abbr ? h('em', null, t.abbr) : null),
          t.al.length ? h('p', { class: 'pb-al' }, 'Also: ' + t.al.join(', ')) : null,
          h('p', { class: 'pb-line' }, t.line),
          // the buttons sit straight under the description, so Build is on screen however small the window is
          h('div', { class: 'btns' },
            can ? btn(k === 'lamps' ? 'Place the lamps' : k === 'setup' ? (PB.isPair(t.id) ? 'Build this setup' : 'Build these setups') : 'Build this shot', () => playbookBuild(t.id), 'pri') : null,
            // a shot you already have can carry the technique too (a build tags its own shots): the main button on a card that
            // only explains, a quieter one beside Build
            btn(tagged ? 'Added to this shot' : shot ? 'Add to this shot' : 'Add to a shot', async () => { await (tagged ? untagShot(t.id) : tagShot(t.id)); draw(); }, tagged ? 'on' : can ? 'ghost' : 'pri',
              tagged ? `${t.name} is written against ${shot.name} in the shot list. Click to take it off` : shot ? `Writes ${t.name} against ${shot.name} in the shot list` : 'Select a camera first, then add it')),
          h('p', { class: 'pb-build' }, PB.buildLine(t.id, camNow)),
          h('div', { class: 'pb-moods' }, t.moods.map((mo) => h('button', { class: 'pb-mood', title: 'More techniques for this feeling', onclick: () => { pbCat = 'mood:' + mo; pbOpen = null; pbQ = ''; search.value = ''; draw(); } }, (PB.MOODS.find((x) => x[0] === mo) || [0, mo])[1]))),
          live ? h('div', { class: 'pb-plan' }, plan) : null,
          PB.hasArticle(t.id) ? h('p', { class: 'pb-src' }, h('a', { href: PB.articleUrl(t.id), target: '_blank', rel: 'noopener' }, 'Full article with film examples on Scene'), ' (opens in the browser, needs the internet).')
            : h('p', { class: 'pb-src' }, 'A TechVis recipe: there is no Scene article for it.'))));
  };
  // A card opens the technique. The ones that build in the scan also carry a Build control: one click, no page in between.
  const techCard = (t) => {
    const open = () => { pbOpen = t.id; draw(); }, canGo = PB.buildable(t.id) && RT.size > 0;
    return h('div', { class: 'libx-card pb-card' + (canGo ? ' can' : ''), role: 'button', tabindex: 0, title: t.line, onclick: open,
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } } },
      h('div', { class: 'ph' }, pic(t.id, 200, 124)), h('b', null, t.name, t.abbr ? h('em', null, t.abbr) : null), h('span', null, t.line), badge(t.id),
      canGo ? h('button', { class: 'btn sm pb-go', title: 'Build it now, without opening it', onclick: (e) => { e.stopPropagation(); playbookBuild(t.id); } }, PB.kindOf(t.id) === 'lamps' ? 'Place' : 'Build') : null);
  };
  // A starter set: the shots a kind of scene usually needs, built together on the chosen person.
  const starterCard = (st) => {
    const ids = (st.ids || []).filter((id) => PB.buildable(id)), canGo = RT.size > 0 && ids.length > 0;
    return h('div', { class: 'libx-card pb-card pb-starter' + (canGo ? ' can' : ''), title: st.line },
      h('div', { class: 'ph pb-mosaic' }, ids.slice(0, 4).map((id) => pic(id, 100, 62))),
      h('b', null, st.name, h('em', null, (() => { const lit = ids.filter((id) => (PB.tech(id) || {}).g === 'lighting').length, n = ids.length - lit; return `${n} ${n === 1 ? 'shot' : 'shots'}${lit ? ' and lighting' : ''}`; })())), h('span', null, st.line),
      h('div', { class: 'pb-ids' }, ids.map((id) => h('button', { class: 'pb-id', title: 'Open this one on its own', onclick: () => { pbOpen = id; draw(); } }, techName(id)))),
      canGo ? h('button', { class: 'btn sm pb-go', title: 'Builds every shot in the set on the chosen person. One Undo takes them all away', onclick: () => playbookBuildMany(ids.map((id) => ({ id })), st.name) }, 'Build all') : null);
  };
  // Every list on a page is a dropdown: its name, how many are in it and the first few by name. It stays the way it was left.
  // Its cards are drawn when it is first opened, so a page of a hundred opens at once.
  const pbFolds = ui.pbFold || (ui.pbFold = {});
  const isOpen = (f) => (f.force ? true : pbFolds[f.key] != null ? pbFolds[f.key] : !!f.open);
  const fold = (f) => {
    const list = f.list, card = f.card || techCard, box = h('div', { class: 'libx-cards pb-cards', hidden: true }); let drawn = false;
    const head = h('button', { class: 'pb-fold-h' }, icon('down'), h('b', null, f.name), h('i', null, list.length), h('span', null, list.slice(0, 6).map((t) => t.name).join(', ') + (list.length > 6 ? ' and more' : '')));
    const el = h('section', { class: 'pb-fold' + (f.learn ? ' learn' : ''), 'data-fold': f.key }, head, f.learn ? h('p', { class: 'pb-fold-p' }, 'To read about. Nothing is built from these: they are choices for the edit, the sound or the grade, or a way of looking at a frame.') : null, box);
    el.set = (on, keep) => { if (on && !drawn) { drawn = true; box.append(...list.map(card)); } box.hidden = !on; el.classList.toggle('open', on); head.setAttribute('aria-expanded', String(on)); if (keep) { pbFolds[f.key] = on; saveUi(); } };
    head.addEventListener('click', () => { el.set(box.hidden, !f.force); all(); });
    const all = () => { const b = el.parentNode && el.parentNode.querySelector('.pb-all'); if (b) b.say(); };
    el.set(isOpen(f)); return el;
  };
  const folds = (list) => {
    const els = list.filter((f) => f.list.length).map(fold); if (els.length < 2) return els;
    const b = h('button', { class: 'btn sm ghost pb-all', onclick: () => { const on = els.some((e) => !e.classList.contains('open')); for (const e of els) e.set(on, true); b.say(); } });
    b.say = () => { b.textContent = els.some((e) => !e.classList.contains('open')) ? 'Open all' : 'Close all'; }; b.say();
    return [h('div', { class: 'pb-tools' }, b), ...els];
  };
  const quickPage = () => {
    const techs = (list) => (list || []).map((id) => PB.tech(id)).filter(Boolean);
    const cover = techs(PB.COVER), most = techs(PB.MOST_USED), starters = (PB.STARTERS || []).filter((st) => (st.ids || []).some((id) => PB.buildable(id)));
    return [
      h('p', { class: 'pb-hint' }, h('b', null, 'Type the shot you want'), ' in the search box and press Enter, for example ', h('em', null, 'low angle close-up, slow push in on a dolly'), ' or ', h('em', null, 'wide shot from the left, crane up'), '. Put ; between shots to build several.'),
      ...folds([
        { key: 'q:cover', name: 'Cover a scene', list: cover }, { key: 'q:sets', name: 'Starter sets: a whole scene in one click', list: starters, card: starterCard },
        { key: 'q:most', name: 'Most used shots', list: most, open: true }]),
    ].flat().filter(Boolean);
  };
  // What was typed, read as a shot: the words understood, the ones left out, and one Build.
  // Only people's names are read as names: a model called "car" or "crane" must not take that word from the shot.
  let typedNow = [];
  const SHOT_KEYS = ['size', 'endSize', 'move', 'angle', 'dutch', 'lens', 'lensHint', 'rig', 'pov', 'ots', 'build'];
  const idOf = (name) => { const n = name && String(name.name || name).toLowerCase(), pr = n && people().find((p) => p.name.toLowerCase() === n); return pr ? pr.id : null; };
  const whoOf = (r) => idOf(r.spec.who);
  const castOf = (r) => { // who a typed shot is on: "over Anna's shoulder" with no one named is on whoever faces Anna
    const w = whoOf(r), o = idOf(r.spec.other);
    if (w || !o || o !== pbWho) return { who: w, other: o };
    const n = (pbWith && pbWith !== o && LK.propById(pbWith)) || nearestOther(LK.propById(o));
    return { who: n ? n.id : null, other: o, fresh: !n };
  };
  const buildTyped = (list) => {
    if (list.length === 1) {
      const c = castOf(list[0]), keep = pbWith;
      if (c.who) { pbWho = c.who; pbNew = false; } else if (c.fresh) { pbWho = ''; pbNew = true; }
      if (c.other && c.other !== pbWho) pbWith = c.other;
      const sb = list[0].spec.build, made = sb && PB.buildable(sb) ? playbookBuild(sb) : playbookBuild('typed', list[0]), back = () => { pbWith = keep; }; // "cross coverage on Asha": the technique itself
      if (made && typeof made.then === 'function') made.then(back, back); else back();
      return made;
    }
    return playbookBuildMany(list.map((r) => ({ ...(r.spec.build && PB.buildable(r.spec.build) ? { id: r.spec.build } : { spec: r.spec }), label: sayShot(r.label), who: whoOf(r), other: idOf(r.spec.other) })), 'Your shots');
  };
  const typedBox = (list) => {
    const cs = list.map(castOf), unk = [...new Set(list.flatMap((r) => r.unknown || []))];
    const unused = [...new Set(list.flatMap((r) => r.unused || []))]; // understood, but one move and one lens change a shot (TV-10)
    const w = (cs.find((c) => c.who) || {}).who || (!cs[0].fresh && LK.propById(pbWho) ? pbWho : null);
    return h('div', { class: 'pb-typed' },
      h('div', { class: 'pb-typed-t' }, h('span', { class: 'eyebrow' }, list.length > 1 ? `${list.length} shots, as you typed them` : 'The shot you typed'),
        h('b', null, list.map((r) => sayShot(r.label)).join('   ·   ')),
        h('span', null, list.some((r) => r.spec.build) ? 'Built as the whole technique, every setup saved as a camera.' : list.some((r) => r.spec.who) ? 'Built on the rig the move needs and saved as a camera.' : `On ${w ? LK.propById(w).name : 'a new stand-in in front of you'}, on the rig the move needs, saved as a camera.`),
        unk.length ? h('span', { class: 'unk' }, `Not understood, left out: ${unk.join(', ')}`) : null,
        unused.length ? h('span', { class: 'unk' }, `Understood but not built: ${unused.join(', ')}. One move a shot: type the next as its own line.`) : null),
      RT.size ? btn(list.length > 1 ? `Build these ${list.length}` : 'Build it', () => buildTyped(list), 'pri', 'Enter does the same') : h('span', { class: 'pb-ch' }, 'Add a scan to build it.'));
  };
  const draw = () => {
    drawCast(); // a car technique asks for a car, the rest for a person
    const q = pbQ.trim().toLowerCase(), all = PB.TECH, learn = (t) => !PB.buildable(t.id);
    const inCat = (t) => pbCat === 'all' || (pbCat === 'build' ? !learn(t) : pbCat === 'learn' ? learn(t) : pbCat.startsWith('learn:') ? learn(t) && t.g === pbCat.slice(6) : pbCat.startsWith('mood:') ? t.moods.includes(pbCat.slice(5)) : t.g === pbCat);
    // the ones that build come first in every list; those that only explain are in a dropdown of their own
    const show = all.filter((t) => (q ? (t.name + ' ' + t.abbr + ' ' + t.al.join(' ') + ' ' + t.line + ' ' + t.id).toLowerCase().includes(q) : inCat(t))).map((t, i) => [t, i]).sort((a, b) => learn(a[0]) - learn(b[0]) || a[1] - b[1]).map((x) => x[0]);
    const go = (v) => { pbCat = v; pbQ = ''; search.value = ''; pbOpen = null; draw(); };
    const nb = (v, name, n, cls) => h('button', { class: (!q && pbCat === v ? 'on' : '') + (cls ? ' ' + cls : ''), onclick: () => go(v) }, h('span', null, name), h('i', null, n));
    // The side list: three dropdowns. Opening one also shows its page; closing it leaves the page alone.
    const navFold = (key, name, n, page, kids, first) => {
      const has = !q && (pbCat === key || kids.some((k) => k.classList.contains('on'))), on = pbFolds['nav:' + key] != null ? pbFolds['nav:' + key] || has && pbCat !== key : first || has;
      return h('div', { class: 'pb-nav' + (on ? ' open' : '') }, h('button', { class: 'pb-nav-h' + (page && !q && pbCat === page ? ' on' : ''), 'aria-expanded': String(!!on), onclick: () => { pbFolds['nav:' + key] = !on; saveUi(); if (!on && page) go(page); else draw(); } }, icon('down'), h('span', null, name), h('i', null, n)), on ? h('div', { class: 'pb-nav-b' }, kids) : null);
    };
    const inG = (id, l) => all.filter((t) => t.g === id && learn(t) === l).length, builds = all.filter((t) => !learn(t)).length, keepNav = nav.scrollTop;
    nav.replaceChildren(nb('quick', 'Quick start', ''), nb('all', 'Everything', all.length),
      navFold('build', 'Build in the scan', builds, 'build', PB.GROUPS.filter(([id]) => inG(id, false)).map(([id, name]) => nb(id, name, inG(id, false))), true),
      navFold('mood', 'By feeling', PB.MOODS.length, null, PB.MOODS.map(([id, name, hint]) => { const b = nb('mood:' + id, name, all.filter((t) => t.moods.includes(id)).length); b.title = hint; return b; })),
      navFold('learn', 'Learn', all.length - builds, 'learn', PB.GROUPS.filter(([id]) => inG(id, true)).map(([id, name]) => nb('learn:' + id, name, inG(id, true)))));
    nav.scrollTop = keepNav;
    const open = pbOpen && PB.tech(pbOpen);
    count.textContent = open ? '' : q ? `${show.length} for "${pbQ.trim()}"` : pbCat.startsWith('mood:') ? (PB.MOODS.find((x) => x[0] === pbCat.slice(5)) || [])[2] || '' : '';
    if (open) { typedNow = []; const keepY = body.querySelector('.pb-detail') ? body.scrollTop : 0; body.replaceChildren(detail(open)); body.scrollTop = keepY; rePreview(200); return; }
    pbStopPreview();
    const names = people().map((p) => p.name);
    typedNow = q && SP.isShotText(pbQ, names) ? SP.parseShots(pbQ, names).filter((r) => r && r.spec && SHOT_KEYS.some((k) => r.spec[k])) : []; // a line that names nothing to build is left out
    if (show.length && typedNow.length === 1 && !SHOT_KEYS.some((k) => k !== 'rig' && k !== 'build' && typedNow[0].spec[k])) typedNow = []; // "steadicam" or "cross coverage" alone: the technique card says it better
    if (typedNow.length) count.textContent = show.length ? `and ${show.length} ${show.length === 1 ? 'technique' : 'techniques'} by that name` : '';
    if (!q && pbCat === 'quick') { body.replaceChildren(...quickPage()); body.scrollTop = 0; return; }
    const make = show.filter((t) => !learn(t)), read = show.filter(learn), craft = (list, pre) => PB.GROUPS.map(([id, name]) => ({ key: pre + id, name, list: list.filter((t) => t.g === id) })).filter((f) => f.list.length).map((f, i) => ({ ...f, open: !i })); // the first one open, to show what is in them
    const said = (PB.GROUPS.find((x) => x[0] === pbCat.replace('learn:', '')) || PB.MOODS.find((x) => 'mood:' + x[0] === pbCat) || [])[1];
    const list = q ? [{ key: 's:build', name: 'Build in the scan', list: make, force: true }, { key: 's:learn', name: 'Learn only', list: read, force: true, learn: true }]
      : pbCat === 'learn' ? craft(read, 'l:') : pbCat.startsWith('learn:') ? [{ key: 'one', name: said, list: read, force: true }]
        : [...(pbCat === 'build' || pbCat === 'all' ? craft(make, 'b:') : [{ key: 'one', name: said, list: make, force: true }]), { key: 'learn', name: 'Learn only', list: read, learn: true, open: !make.length }];
    body.replaceChildren(...(typedNow.length ? [typedBox(typedNow)] : []), ...(show.length ? folds(list) : typedNow.length ? [] : [h('p', { class: 'libx-none' }, 'Nothing by that name. Try another word, or describe the shot: low angle close-up, push in.')]));
    body.scrollTop = 0;
  };
  search.addEventListener('input', () => { pbQ = search.value; pbOpen = null; draw(); });
  search.addEventListener('paste', (e) => { // a shot list pasted from a script or a doc: one line per shot becomes one shot each
    const t = e.clipboardData ? e.clipboardData.getData('text') : ''; if (!/\n/.test(t.trim())) return;
    e.preventDefault(); search.value = pbQ = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('; '); pbOpen = null; draw();
  });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeModal(); if (e.key === 'Enter') {
    if (typedNow.length && RT.size) return buildTyped(typedNow);
    const b = body.querySelector('.pb-card[role=button]'); if (b) b.click();
  } });
  modal(h('div', { class: 'libx pbx' },
    h('div', { class: 'libx-top' }, h('div', { class: 'ttl' }, h('span', { class: 'eyebrow' }, `${PB.TECH.length} film techniques`), h('h2', null, 'Playbook')), search, count, h('span', { class: 'sp' }), xBtn(closeModal)),
    cast,
    h('div', { class: 'libx-body' }, nav, body),
    h('div', { class: 'libx-foot' }, 'Technique list and sample camera geometry adapted from Scene by p10node (scene.p10node.org, MIT and CC BY 4.0).')));
  drawCast(); draw();
  if (!pbOpen) search.focus();
}
const BUILD_NAME = 'Build 1.0.3';
$('.brand .build').textContent = BUILD_NAME;
function renderBarRight() {
  const busy = !!U.recording;
  $('#barRight').replaceChildren(...[ // a null child would be written as the word "null"
    h('button', { class: 'btn ghost icon', title: 'Undo (Ctrl+Z)', disabled: busy || !canUndo(), onclick: () => undo() }, icon('undo')),
    h('button', { class: 'btn ghost icon', title: 'Redo (Ctrl+Shift+Z)', disabled: busy || !canRedo(), onclick: () => redo() }, icon('redo')),
    h('button', { class: 'btn ghost icon', title: 'How to get around, and every key (?)', onclick: showHelp }, icon('help')),
    store.review ? null : h('button', { class: 'btn', id: 'tourBtn', disabled: busy, 'aria-label': 'Tutorial', title: 'Tutorial: learn TechVis by doing, from the beginning or one part at a time', onclick: () => tour.open() }, icon('learn'), h('span', null, 'Tutorial')),
    h('button', { class: 'btn' + (store.state === 'failed' ? ' dirty' : ''), disabled: busy, 'data-menu': 'file', title: store.state === 'failed' ? 'New, open and save the project. The dot: the latest changes are not saved' : 'New, open, recent projects and a copy as a file', onclick: (e) => fileMenu(e.currentTarget) }, 'File', icon('down')),
    h('button', { class: 'btn', disabled: busy, title: 'Video, shot list, floor plan and frames', onclick: exportDialog }, icon('export'), 'Export'),
    store.me ? h('button', { class: 'btn ghost icon', id: 'accountBtn', 'aria-label': 'Account', title: `${store.me.user.name} (${store.me.user.email}): your teams, invitations and sign out. Opens in a new tab.`, onclick: () => window.open('/account.html', '_blank', 'noopener') }, icon('person')) : null,
    h('button', { class: 'btn ghost icon', 'data-menu': 'settings', 'aria-label': 'Settings', title: 'Settings: units, labels, text size, explanations, picture quality', onclick: (e) => settingsMenu(e.currentTarget) }, icon('gear'))].filter(Boolean));
  const pn = $('#projName'); if (document.activeElement !== pn) pn.value = S().name;
  pn.disabled = busy;
  if (settingsOpen()) drawSettings(settingsMenu.el); // Settings, while open, keeps up: the units after an undo, a scan's copy saved
  if (presence.others.size) renderPresenceDots(); // the dots of who else is here, drawn again with the bar
}
// After a newer change, an undo or a redo, the Undo toast no longer names what its Undo would do: it goes.
function dropUndoToast() { if (toast.undo) { toast.undo = false; $('#toast').hidden = true; } }
hooks.history = () => { scheduleThumb(900);
  const b = $('#barRight').children; if (b.length > 1 && !U.recording) { b[0].disabled = !canUndo(); b[1].disabled = !canRedo(); }
  dropUndoToast();
  tourSaw();
};
// The project file this window saves a copy to once it has been saved (Chrome asks where the first time). The project
// itself is kept in the project store a moment after every change (see "where the project is kept").
let projHandle = null;
function fileMenu(anchor) {
  if (menu.close) return closeMenu();
  if (store.review) return menu(anchor, (m) => { mitem(m, 'Comments and approvals', () => reviewDialog(), 'list'); });
  menu(anchor, (m) => {
    m.append(h('div', { class: 'menu-note', title: store.server ? 'This page came from a TechVis server: projects are kept there and open in any browser that can reach it. A local development server, not a cloud deployment.' : 'This page keeps projects in this browser, on this computer. Save a copy as a file to take one elsewhere.' },
      store.server ? `Kept on the TechVis server${store.server.name ? `: ${store.server.name}` : ''}` : 'Kept in this browser'));
    mitem(m, 'New project', newProject, 'newdoc');
    mitem(m, 'Open a project file', () => pickFile('project'), 'folder');
    mitem(m, 'Recent projects', recentDialog, 'list');
    mitem(m, 'Bring in projects', () => bringInDialog(), 'down');
    if (!store.server) mitem(m, 'Save all projects as one file', exportAllProjects, 'export');
    if (store.rev) mitem(m, 'Earlier versions of this one', versionsDialog, 'undo');
    if (store.me && store.readOnly) mitem(m, 'Make my own copy', ownCopy, 'dup');
    else if (store.me) mitem(m, 'Share this project', shareDialog, 'person');
    if (store.server && store.rev) mitem(m, 'Comments and approvals', () => reviewDialog(), 'list');
    mitem(m, 'Plan the shooting day', dayDialog, 'sun');
    mitem(m, projHandle ? `Save a copy to ${projHandle.name}` : 'Save a copy as a file', () => saveProject(), 'save', 'Ctrl+S');
    if (projHandle) mitem(m, 'Save a copy as a new file', () => saveProject(true), 'save');
  });
}
// ---------- settings: the things set once, or now and then ----------
// The gear at the top right. Units, labels, text size and the explanations, then an Advanced part: picture quality,
// the copies of big scans kept on this computer, and the curve editor in the timeline.
// 1.0.3 keeps its own settings (techvis103.*) so it never changes an older build's on the same site. 1.0.2's, or else 1.0.1's, are read as a start.
const ADV_KEY = 'techvis103.advanced';
const readOld = (...ks) => { try { for (const k of ks) { const v = localStorage.getItem(k); if (v != null) return v; } } catch { /* private window */ } return null; };
const QNAME = { fast: 'Smooth', balanced: 'Balanced', best: 'Sharp' };
const SOFT_TIP = 'Your browser is drawing without the graphics card, so moving through a scan cannot be smooth. In the browser\'s settings, under System, turn on graphics acceleration (also called hardware acceleration), then restart the browser. On a remote desktop, open TechVis on your own computer instead.';
const SLOW_TIP = 'The picture is drawing slowly on this computer. What helps: load the scan with Faster for laptops (select the scan, then Detail), or set Picture quality to Smooth in Settings. Closing other browser tabs and plugging a laptop in help too.';
function settingsMenu(anchor) {
  if (menu.close) return closeMenu();
  menu(anchor, (m) => { m.classList.add('settings'); settingsMenu.el = m; drawSettings(m); });
}
const settingsOpen = () => !!(settingsMenu.el && settingsMenu.el.isConnected);
function drawSettings(m) {
  const line = (label, ctl, tip) => h('div', { class: 'set-row' }, h('span', { class: 'set-l' }, label), ctl, tip ? h('p', { class: 'tip' }, tip) : null);
  const plys = S().scans.filter((sc) => RT.has(sc.id) && /\.ply$/i.test(sc.file) && !sc.load.fast);
  const copies = S().scans.filter((sc) => RT.has(sc.id) && VW.cacheState.get(sc.id) && VW.cacheState.get(sc.id).state !== 'none');
  const store = h('p', { class: 'tip' });
  m.replaceChildren(...flat([ /* the DOM's own replaceChildren would write a null or a list out as text */
    h('div', { class: 'mhead' }, 'Settings'),
    VW.view.slow ? h('div', { class: 'set-slow' }, h('b', null, 'Running slowly'), h('p', null, VW.softwareDrawn() ? SOFT_TIP : SLOW_TIP),
      plys.length ? h('div', { class: 'btns' }, plys.map((sc) => btn(`Load ${sc.name} faster`, () => { closeMenu(); setScanDetail(sc, true); }, 'sm', 'Loads the scan again with fewer splats: Faster for laptops'))) : null) : null,
    line('Units', seg([{ v: 'm', name: 'Metres' }, { v: 'ft', name: 'Feet' }], () => S().units, (v) => { S().units = v; commit(); refresh(); })),
    h('div', { class: 'set-checks' },
      check('Labels in the view', () => U.labels, (v) => { keepUi('labels', v); invalidate(); }, 'Names over the cameras, people, kit and notes in the scan'),
      check('Larger text', () => !!ui.big, (v) => { ui.big = v; saveUi(); document.documentElement.classList.toggle('big', v); refresh(); }, 'Bigger words and buttons everywhere'),
      check('Show the explanations', () => ui.tips !== false, (v) => { ui.tips = v; saveUi(); renderRight(); renderCut(); }, 'The grey lines under the controls in the side panels that say what each one does')),
    h('div', { class: 'mhead' }, 'Advanced'),
    line('Picture quality', seg([{ v: 'auto', name: 'Auto', title: 'Picks for this computer' }, { v: 'fast', name: 'Smooth', title: 'Lightest' }, { v: 'balanced', name: 'Balanced' }, { v: 'best', name: 'Sharp', title: 'More detail while moving. Needs a strong graphics card' }], () => U.quality, (v) => { VW.setQuality(v); ui.quality = v; saveUi(); drawSettings(m); }),
      U.quality === 'auto' ? `Auto picks for this computer. Now: ${QNAME[VW.qualityNow()]}. Moving always stays smooth: detail eases off while you move if it has to, and sharpens when you stop.` : 'The most detail to use. Moving always stays smooth: detail eases off while you move if it has to, and sharpens when you stop.'),
    h('div', { class: 'set-checks' }, check('Curve editor in the timeline', () => !!U.advanced, (v) => { U.advanced = v; try { localStorage.setItem(ADV_KEY, String(v)); } catch { /* private window */ } refresh(); }, 'Adds the Keys / Curves switch to the timeline, to shape a move as curves')),
    h('div', { class: 'set-sub' }, 'Errors'),
    errorsLine(m),
    h('div', { class: 'set-sub' }, 'Saved copies of big scans'),
    copies.map((sc) => { const cs = VW.cacheState.get(sc.id);
      if (cs.state === 'saved') return h('p', { class: 'tip keep' }, `${sc.name}: ${cs.from ? 'opened from' : 'kept as'} a ready-to-draw copy (${(cs.bytes / 1e9).toFixed(2)} GB), so it reopens in seconds. `, h('button', { class: 'linkbtn', onclick: () => VW.forgetSaved(sc.id).then(() => { if (settingsOpen()) drawSettings(m); }) }, 'Forget the copy'));
      if (cs.state === 'saving') return h('p', { class: 'tip keep' }, `Saving a ready-to-draw copy of ${sc.name} so it reopens in seconds next time. Keep the tab open for a moment.`);
      return h('p', { class: 'tip keep' }, `Could not keep a copy of ${sc.name} (the browser is short of storage). It loads the slow way.`); }),
    store]));
  // every copy kept, this project's or not: what they take, and one click to free the room
  VW.scanCache.list().then((all) => {
    const done = all.filter((x) => x.done), gb = done.reduce((a, x) => a + (x.bytes || 0), 0) / 1e9;
    store.replaceChildren(done.length ? `${done.length} ${done.length === 1 ? 'copy' : 'copies'} kept on this computer, ${gb.toFixed(2)} GB. They never leave it. ` : 'Big scans are kept on this computer in a ready-to-draw form, so they open in seconds next time. None are kept now.',
      ...(done.length ? [h('button', { class: 'linkbtn', onclick: () => VW.forgetAllSaved().then(() => { if (settingsOpen()) drawSettings(m); }) }, done.length > 1 ? 'Forget them all' : 'Forget it')] : []));
  });
}
// What Settings says of errors: on a server, where its admin sees them; here, the ones this browser kept, to copy for a report.
function errorsLine(m) {
  if (store.server) {
    const admin = store.server.auth !== 'accounts' || !!(store.me && store.me.user && store.me.user.admin);
    return h('p', { class: 'tip' }, 'Errors in the app are sent to this server. ', admin ? h('a', { href: 'server.html', target: '_blank', rel: 'noopener' }, 'The server: its state, errors and backups') : 'Its admin sees them.');
  }
  const list = localErrors();
  if (!list.length) return h('p', { class: 'tip' }, 'None kept. Errors in the app are kept in this browser only, never sent anywhere.');
  return h('p', { class: 'tip' }, `${list.length} kept in this browser (never sent anywhere), the last ${new Date(list[0].at).toLocaleString()}. `,
    h('button', { class: 'linkbtn', onclick: (e) => navigator.clipboard.writeText(list.map((x) => `${new Date(x.at).toISOString()} ${x.message}${x.where ? ` (${x.where})` : ''}\n${x.stack}`).join('\n\n')).then(() => { e.target.textContent = 'Copied'; }, () => {}) }, 'Copy them for a report'), ' · ',
    h('button', { class: 'linkbtn', onclick: () => { try { localStorage.removeItem(ERR_KEY); } catch { /* private window */ } if (settingsOpen()) drawSettings(m); } }, 'Clear'));
}
// Everything that leaves the app, in one place.
let xpWhat = 'cut'; // which video: the whole cut, every shot, or one shot's id
function exportDialog() {
  if (U.recording) return;
  if (U.cutOpen) { // playback pauses and the card drawing hands the monitor back, so "Current frame" is the frame it names
    if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; U.cutHold = false; U.cutHoldUntil = 0; renderCut(); }
    cutSettle();
  }
  const s = S(), seq = cutShots(), n = seq.length, someOut = n > 0 && n < s.shots.length, has = RT.size > 0, shot = lookShot() || (U.sel && U.sel.t === 'shot' ? find('shot', U.sel.id) : null);
  const go = (fn) => () => { closeModal(); fn(); };
  const B = (label, fn, off, cls = '', title = '') => h('button', { class: 'btn ' + cls, disabled: !!off, title, onclick: go(fn) }, label);
  const card = (title, body, ctl, off, wide) => h('div', { class: 'xp-card' + (off ? ' off' : '') + (wide ? ' wide' : '') }, h('h3', null, title), h('p', null, body), h('div', { class: 'btns' }, ctl));
  const group = (name) => h('h4', { class: 'xp-g' }, name);
  // Motion blur from each shot's shutter, for the video and saved frames. A browser without WebCodecs records the cut as it
  // plays, and that cannot draw it; nor can graphics without floating-point pictures (the check is then off and greyed).
  const canBlur = VW.blur.can(), liveRec = !window.VideoEncoder, blurText = (on) => (on ? ', with its motion blur' : '');
  const frameNote = h('span', null, blurText(canBlur && blurWanted()));
  const blurChk = check('Motion blur from each shot\'s shutter', () => canBlur && blurWanted(), (v) => { if (v) delete s.cut.blur; else s.cut.blur = false; commit(); frameNote.textContent = blurText(v); },
    canBlur ? 'Each moving frame is drawn 8 times across the moment its shutter is open and blended, as a real camera blurs movement. The video takes several times longer to make. Saved frames get it too.' : 'This computer\'s graphics cannot draw motion blur, so frames are sharp.');
  if (!canBlur) blurChk.querySelector('input').disabled = true;
  // ---- the video
  if (xpWhat !== 'cut' && xpWhat !== 'each' && !seq.some((x) => x.id === xpWhat)) xpWhat = 'cut';
  const about = h('span', { class: 'xp-about' });
  const picked = () => (xpWhat === 'cut' || xpWhat === 'each' ? seq : seq.filter((x) => x.id === xpWhat));
  const tell = () => { const g = picked(), secs = g.reduce((a, x) => a + screenDur(x), 0), z = videoFrame(xpWhat === 'each' ? g.slice(0, 1) : g); about.textContent = g.length ? `${xpWhat === 'each' ? `${pl(g.length, 'file')}, ${runFmt(secs)} in all` : `${runFmt(secs)} long`}, ${z.W} × ${z.H}, about ${fmtMB((videoBits() * secs) / 8)}.${(videoBits() * secs) / 8 > 1.2e9 ? ' That is very big: choose a smaller size or quality if it cannot be made.' : ''}` : ''; };
  const pick = (label, el, title) => { el.title = title; return h('label', { class: 'xp-f' }, h('span', null, label), el); };
  const setCut = (k, v) => { s.cut[k] = v; commit(); tell(); };
  const mark = h('input', { type: 'text', value: s.cut.mark || '', placeholder: 'For example: Draft, not for sharing', maxLength: 60, hidden: !s.cut.mark, 'aria-label': 'Watermark text', onchange: (e) => setCut('mark', e.target.value.trim()) });
  const markChk = check('Watermark', () => !!s.cut.mark, (v) => { mark.hidden = !v; if (v) { mark.value = mark.value || 'Draft'; setCut('mark', mark.value); mark.focus(); mark.select(); } else setCut('mark', ''); }, 'Faint words across the middle of the video');
  const videoCtl = [h('div', { class: 'xp-set' },
    liveRec ? null : pick('Which shots', selectEl([{ v: 'cut', name: n === 1 ? 'The whole cut' : `The whole cut, ${n} shots` }, ...(n > 1 ? [{ v: 'each', name: 'Every shot, a file each' }, ...seq.map((x) => ({ v: x.id, name: slated(x), g: 'Only one shot' }))] : [])], xpWhat, (v) => { xpWhat = v; tell(); }), 'The whole cut as one video, every shot as a file of its own, or one shot'),
    pick('Size', selectEl(VIDEO_SIZES, videoTall(), (v) => setCut('size', Number(v))), 'Size of the video'),
    pick('Quality', selectEl(VIDEO_QUALITY, s.cut.quality || 'good', (v) => setCut('quality', v)), 'Better quality makes a bigger file'),
    pick('Frame', selectEl([{ v: 'wide', name: 'Wide, 16:9' }, { v: 'shot', name: 'The shot\'s own shape' }], s.cut.shape || 'wide', (v) => setCut('shape', v)), 'Wide has black bars where a shot is another shape. The shot\'s own shape has none: a 9:16 shot fills a phone')),
  h('div', { class: 'xp-checks' }, check('Shot name, lens and timecode', () => s.cut.burn, (v) => { s.cut.burn = v; commit(); invalidate(); }, 'In the corners of the picture, on screen and in the video'), blurChk, markChk, mark),
  h('div', { class: 'xp-go' }, B('Export video', () => exportCut({ what: xpWhat }), !n || !has, 'pri'), about)];
  tell();
  // ---- the pack
  const packs = PACK.map((p) => { const can = p.can(), c = check(p.name, () => can && ui.xp.pack[p.id] !== false, (v) => { ui.xp.pack[p.id] = v; saveUi(); }, can ? p.about : p.not); if (!can) c.querySelector('input').disabled = true; return c; });
  modal(h('div', { class: 'dlg wide export' }, xBtn(closeModal),
    h('span', { class: 'eyebrow' }, 'Export'), h('h2', null, 'Take it to the crew'),
    h('p', { class: 'sub' }, `${s.name}: ${pl(s.shots.length, 'shot')}${n ? (n < s.shots.length ? `, ${n} of them in the cut (${runFmt(cutRuntime())})` : `, ${runFmt(cutRuntime())} in the cut`) : ''}.`),
    saveToBar(),
    h('div', { class: 'xp' },
      card('Previs video', !has ? 'Load the scan to render the video.' : !n ? 'Add a camera first. Every shot you make lines up in the Cut tab, and this renders them as one video.' : liveRec ? 'The cut as one video, recorded as it plays, so it has no motion blur. Chrome and Edge render it frame by frame, with motion blur.' : 'Your shots as MP4 video, rendered frame by frame at 24 frames a second, each in its own colour. Shots filmed faster play in slow motion.', videoCtl, !n || !has, true),
      group('To show people'),
      card('Web page for stakeholders', has && n ? `One file with ${window.VideoEncoder ? 'the video, ' : ''}every shot${someOut ? ' in the cut' : ''} and the floor plan inside it. It opens in any browser, on a phone too. Nobody needs TechVis.${window.VideoEncoder ? '' : ' This browser cannot put the video in it: Chrome and Edge can.'}` : 'Load the scan and add a camera first.', [B('Make the web page', tried('The web page', saveWebPage), !n || !has, '', 'An HTML file to send, or to put on a drive')], !n || !has),
      card('Storyboard', s.shots.length ? `${someOut ? `The ${pl(n, 'shot')} in the cut` : 'Every shot'} on paper, six to a page: the picture, the lens, the move and your notes. A PDF to print or send.` : 'Add a camera first.', [B('Save as PDF', tried('The storyboard', saveBoard), !s.shots.length || !has)], !s.shots.length || !has),
      card('Current frame', !has ? 'Load the scan to save frames.' : shot ? [`What ${slated(shot)} sees, 3840 pixels on its longer side, in its own colour`, frameNote, '.'] : 'Look through a camera, or select one, to save what it sees.', [B('Save as PNG', saveFramePng, !shot || !has), B('Copy picture', () => saveFramePng(true), !shot || !has, '', 'To paste into a message, a mail or a document'), store.server && store.rev && !store.readOnly ? B('Draw it on the server', () => serverStill(shot), !shot, '') : null], !shot || !has),
      card('A picture of every shot', has && n ? `How each shot${someOut ? ' in the cut' : ''} starts, and how it ends where something moves. 3840 pixels on the longer side, together in a ZIP.` : 'Load the scan and add a camera first.', [B('Save the pictures', tried('The pictures', saveStills), !n || !has || liveRec)], !n || !has),
      group('For the shooting day'),
      card('Shot list', 'A frame of every shot with its slate, lens, frame rate, height, rig and move, then the floor plan, the kit list and your notes.', [B('Print or save as PDF', () => openSheet().then(() => { if (sheetOpen()) setTimeout(() => window.print(), 400); })), B('Spreadsheet (CSV)', exportCsv, !s.shots.length)]),
      card('Shooting day', n ? `The ${n === 1 ? 'setup' : `${countSetups()} setups`} in the order to shoot them, on the clock from the call to the wrap, with the sun at each. A call sheet to print, a spreadsheet, or a calendar.` : 'Add a camera first: every shot in the cut is a setup on the day.', [B('Plan the day', dayDialog), B('Calendar (.ics)', saveDayIcs, !n)]),
      card('Floor plan', has ? 'The scan from straight above, with every camera, person and note labelled.' : 'Load the scan to draw the floor plan.', [B('Save as PNG', savePlanPng, !has)], !has),
      card('Measurements', s.measures.length ? `${pl(s.measures.length, 'measurement')} with the distance, the rise and the slope of each.` : 'Measure something first: the Measure tool, or M.', [B('Spreadsheet (CSV)', saveMeasures, !s.measures.length), B('Copy as text', () => measCopy(s.measures), !s.measures.length)], !s.measures.length),
      group('For the edit, and to keep'),
      card('For the editor', n ? `The cut as an edit list for Premiere, Resolve, Avid or Final Cut, lined up with the previs video at 24 frames a second, each shot's camera details as notes.` : 'Add a camera first. The edit list follows the shots in the Cut.', [B('EDL', () => saveEditorial('edl'), !n), B('Final Cut XML', () => saveEditorial('fcpxml'), !n), B('Camera notes', () => saveEditorial('notes'), !n)], !n),
      card('Project file', 'The whole project, to open in TechVis on another computer. The scan is a file of its own: send it along.', [B('Save a copy', () => saveProject(true))]),
      group('All of it at once'),
      h('div', { class: 'xp-card wide' }, h('h3', null, 'Crew pack'), h('p', null, 'One ZIP with what you tick, ready to send or to put on a drive.'), h('div', { class: 'xp-pack' }, packs), h('div', { class: 'btns' }, B('Make the crew pack', tried('The crew pack', crewPack)))),
      OUT.recent.length ? [group('Exported since you opened TechVis'), h('div', { class: 'xp-card wide xp-recent' }, OUT.recent.map((f) => h('div', { class: 'xp-was' }, h('b', null, f.name), h('span', null, `${fmtMB(f.size)}, ${f.folder || 'Downloads'}, ${new Date(f.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`), h('button', { class: 'btn sm', onclick: () => passOn([f]) }, 'Share'), h('button', { class: 'btn sm', title: 'Save another copy, anywhere', onclick: () => keepCopy(f) }, 'Save as…'))))] : null)),
  { onClose: () => { if (U.cutOpen && !U.recording) scheduleFrames(800); } }); // the cards carry on drawing
}
// Where the files go and what they are called, at the top of Export. It redraws itself, the window stays as it is.
function saveToBar() {
  const el = h('div', { class: 'xp-to' });
  const draw = () => {
    const dir = OUT.folderName(), v = Math.max(1, S().cut.version || 1);
    const choose = async () => { try { if (await OUT.pickFolder()) draw(); } catch (err) { toast(`That folder cannot be used: ${err.message}`, 6000); } };
    const names = selectEl([{ v: 'plain', name: 'Project and what it is' }, { v: 'date', name: 'With today\'s date' }, { v: 'version', name: 'With a version number' }], ui.xp.names, (x) => { ui.xp.names = x; saveUi(); draw(); });
    names.title = 'How exported files are named';
    el.replaceChildren(
      h('div', { class: 'xp-where' }, icon('folder'), h('div', null, h('span', null, 'Files are saved to'), h('b', null, dir || 'Your Downloads folder')),
        OUT.canFolder() ? btn(dir ? 'Change…' : 'Choose a folder…', choose, '', 'Every export goes there from now on, until you change it') : null,
        dir ? btn('Use Downloads', async () => { await OUT.useDownloads(); draw(); }, 'ghost') : null,
        OUT.canFolder() ? null : h('em', null, 'To choose another folder, open TechVis in Chrome or Edge.')),
      h('div', { class: 'xp-where' }, h('div', null, h('span', null, 'File names'), h('b', null, outName('previs', 'mp4'))), names,
        ui.xp.names === 'version' ? h('input', { type: 'number', min: 1, max: 999, step: 1, value: v, title: 'The version of this project', 'aria-label': 'Version number', onchange: (e) => { S().cut.version = clamp(Math.round(+e.target.value) || 1, 1, 999); commit(); draw(); } }) : null));
  };
  draw(); OUT.loadFolder().then((d) => { if (d) draw(); });
  return el;
}
// ---------- after a file is made: look at it, share it, save another copy ----------
async function keepCopy(f) { try { const to = await OUT.saveAs(f); if (to) toast(`Another copy saved: ${to}.`, 4000); } catch (err) { toast(`It could not be saved there: ${err.message}`, 6000); } }
const shareWords = (files) => `${files[0].of || S().name}: ${files.length > 1 ? `${pl(files.length, 'video')}, one for each shot` : files[0].said || files[0].name}.`;
// Straight to the computer's own share window where the browser can pass the file on; else the window with the other ways.
async function passOn(files) {
  if (OUT.canShare(files)) { const did = await OUT.share(files, { title: files[0].of || S().name, text: shareWords(files) }); if (did !== 'refused') return; }
  madeWindow(files, { title: 'Pass it on' });
}
function madeWindow(files, { title, note = '' }) {
  const can = OUT.canShare(files), urls = [], url = (f) => { const u = URL.createObjectURL(f.blob); urls.push(u); return u; }, one = files[0];
  const words = h('textarea', { rows: 2, value: shareWords(files), 'aria-label': 'Message' });
  const link = (label, make, tip) => h('a', { class: 'btn', target: '_blank', rel: 'noopener', title: tip, href: make(), onclick: (e) => { e.currentTarget.href = make(); } }, label); // the words as they are when it is clicked
  const video = files.find((f) => /^video\//.test(f.blob.type)), pic = !video && files.find((f) => /^image\//.test(f.blob.type));
  const play = video ? h('video', { src: url(video), controls: true, muted: true, loop: true, autoplay: true, playsInline: true }) : null;
  const row = (f) => h('div', { class: 'xp-was' }, h('b', null, f.name), h('span', null, [f.secs ? `${runFmt(f.secs)} long` : '', f.W ? `${f.W} × ${f.H}` : '', fmtMB(f.size)].filter(Boolean).join(', ')),
    play && files.length > 1 ? h('button', { class: 'btn sm', onclick: () => { play.src = url(f); play.play().catch(() => {}); } }, 'Play') : null, h('button', { class: 'btn sm', title: 'Save another copy, anywhere', onclick: () => keepCopy(f) }, 'Save as…'));
  modal(h('div', { class: 'dlg made' }, xBtn(closeModal), h('span', { class: 'eyebrow' }, 'Export'), h('h2', null, title),
    h('p', { class: 'sub' }, `Saved ${OUT.whereWords(one)}.${note ? ` ${note}` : ''}`),
    play || (pic ? h('img', { src: url(pic), alt: '' }) : null),
    h('div', { class: 'xp-recent' }, files.map(row)),
    h('label', { class: 'xp-msg' }, h('span', null, 'Message to go with it'), words),
    h('div', { class: 'btns' },
      can ? btn('Share…', async () => { if ((await OUT.share(files, { title: one.of || S().name, text: words.value })) === 'refused') toast(`This browser would not pass ${files.length > 1 ? 'them' : 'it'} on. Attach ${files.length > 1 ? 'the files' : 'the file'} in the app instead.`, 6000); }, 'pri', 'Opens this computer\'s share window: WhatsApp, Mail, Teams, nearby devices and whatever else is installed') : null,
      link('WhatsApp', () => OUT.whatsappLink(words.value), 'Opens WhatsApp with the message written'), link('Email', () => OUT.mailLink(one.of || S().name, words.value), 'Opens your mail app with the message written'),
      btn('Copy message', async () => toast((await copyText(words.value)) ? 'Message copied.' : 'This browser would not copy it.', 2500))),
    h('p', { class: 'tip' }, `${can ? 'Share… passes the file on by itself. ' : ''}WhatsApp and Email open with the message written: attach ${files.length > 1 ? 'the files' : one.name} there from ${one.folder ? `the folder ${one.folder}` : 'your Downloads folder'}.`)),
  { onClose: () => { if (play) { play.pause(); play.removeAttribute('src'); } for (const u of urls) URL.revokeObjectURL(u); if (U.cutOpen && !U.recording) scheduleFrames(800); } });
}
const videoDone = (files, note) => madeWindow(files, { title: files.length > 1 ? `${files.length} videos are ready` : 'Your video is ready', note });
// ---------- the makers: each gives finished files, for the card of its own and for the crew pack ----------
// The view is borrowed for a moment to draw what is missing; nothing is pressed meanwhile.
async function borrowed(fn) {
  sheetBusy = true; $('#app').classList.add('busy');
  try { return await outsideCut(fn); } finally { sheetBusy = false; if (!U.recording) $('#app').classList.remove('busy'); renderFoot(); }
}
const shotWords = (r) => [`${r.lens}, ${r.tstop}, ${r.frame}, ${r.height} high`, r.move && r.move[0].toUpperCase() + r.move.slice(1), r.action].filter(Boolean);
async function makeBoard() {
  if (U.tool !== 'select') setTool('select');
  await borrowed(ensureThumbs);
  const list = cutShots().length ? cutShots() : S().shots, pages = await storyboard({ title: S().name, sub: `Storyboard, scene ${sceneNo()}. ${pl(list.length, 'shot')}, ${runFmt(cutRuntime())}. ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`,
    cards: list.map((sh) => { const r = shotRow(sh); return { picture: A.T[sh.id], slate: r.slate, name: r.name, lines: shotWords(r), note: r.notes }; }) });
  const jpegs = await Promise.all(pages.map(async (cv) => ({ w: cv.width, h: cv.height, jpeg: new Uint8Array(await (await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.9))).arrayBuffer()) })));
  return OUT.pdf(jpegs, { title: `${S().name} storyboard` });
}
async function makeStills() { // null when it was cancelled or could not be done
  const seq = cutShots(), files = [], add = async (shot, tn, end) => { if (!(await shutterFrame(shot, tn, blurWanted() && VW.blur.can() ? BLUR_N.frame : 1, { wait: 1000, abort: () => !!U.stopRec }))) return; const url = grabFrame(FRAME_PX, 'image/jpeg', true, true, 0.92); VW.freezeShow(); if (url) files.push({ name: `${fileSafe(`${slated(shot)}${end}`)}.jpg`, blob: await picBlob(url) }); };
  const { err, stopped } = await studio(seq[0], async () => {
    rec = { offline: true, what: 'the pictures' };
    for (let i = 0; i < seq.length && !U.stopRec; i++) {
      studioAt(i / seq.length); await studioShot(seq[i], FRAME_PX, FRAME_PX); await add(seq[i], 0, '');
      if (!U.stopRec && shotMoves(seq[i])) { U.t = 1; poseAt(1); await VW.settleView(900, () => U.stopRec); await add(seq[i], 1, ', end'); }
    }
  });
  if (stopped) { toast('Export cancelled. Nothing was saved.', 4000); return null; }
  if (err || files.length < seq.length) { console.warn('Pictures:', err); toast('The pictures could not be drawn. Try again.', 6000); return null; }
  return files;
}
let pageMovie = null; // the small video in the web page, kept until something changes
async function makeWebPage() {
  const seq = cutShots(), split = frameSplit(seq, 24); let at = 0;
  const now = JSON.stringify([store.pid, S(), [...RT.keys()]]); // the project itself, not a count of edits: an earlier version, or someone else's save, is another video
  if (!pageMovie || pageMovie.now !== now) {
    const made = window.VideoEncoder ? await makeVideos([seq], { size: 720, quality: 'small' }) : false;
    if (made === null) return null;
    pageMovie = { now, blob: made ? made[0].blob : null };
  }
  await borrowed(ensureThumbs);
  const plan = await capturePlan();
  return webPage({ title: S().name, sub: `Scene ${sceneNo()}. ${pl(seq.length, 'shot')}, ${runFmt(cutRuntime())}. ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`, video: pageMovie.blob, plan, foot: 'Made with TechVis. A preview for planning: check measurements on site.',
    shots: seq.map((sh, i) => { const r = shotRow(sh), o = { picture: A.T[sh.id], slate: r.slate, name: r.name, lines: shotWords(r), note: r.notes, at: at / 24 }; at += split[i]; return o; }) });
}
const canStudio = () => !U.recording && !planBusy && !sheetBusy && !frameBusy && !VW.loadState.active;
const tried = (what, fn) => async () => { try { await fn(); } catch (err) { console.warn(what, err); toast(`${what} could not be made: ${err.message}`, 7000); } };
async function saveBoard() { if (!canStudio()) return; await OUT.ready(); toast('Drawing the storyboard…', 8000); await sendOut(outName('storyboard', 'pdf'), await makeBoard(), 'application/pdf', 'The storyboard'); }
async function saveStills() { if (!canStudio()) return; await OUT.ready(); const files = await makeStills(); if (files) madeWindow([stamped(await OUT.save(outName('frames', 'zip'), await OUT.zip(files)), 'a picture of every shot')], { title: `${pl(files.length, 'picture')} saved` }); }
async function saveWebPage() { if (!canStudio()) return; await OUT.ready(); const page = await makeWebPage(); if (page) { const film = !!pageMovie.blob; $('#toast').hidden = true; madeWindow([stamped(await OUT.save(outName('web page', 'html'), page), film ? `the previs as a web page, ${cutWords()}` : `the shots as a web page, ${pl(cutShots().length, 'shot')}`)], { title: 'Your web page is ready', note: `${film ? '' : 'There is no video in it: this browser could not make one. Chrome and Edge can. '}Open it to see what they will see.` }); } }
async function saveMeasures() { await OUT.ready(); await sendOut(outName('measurements', 'csv'), MS.csv(S().measures), 'text/csv;charset=utf-8', 'The measurements', 'It opens in Excel, Numbers or Google Sheets.'); }
// The crew pack: what can go in it. make gives [{ name, blob }], or null to stop (cancelled, and it has said so).
const inCut = () => cutShots().length > 0, asFile = (name, data, type) => ({ name, blob: data instanceof Blob ? data : new Blob([data], { type }) });
const PACK = [
  { id: 'video', name: 'Previs video', about: 'With the settings above', not: 'Needs the scan and a camera, in Chrome or Edge', can: () => inCut() && RT.size > 0 && !!window.VideoEncoder, make: async () => { const m = await makeVideosFit([cutShots()]); if (m === false) return []; if (!m) return null; const name = outName('previs', 'mp4'); lastMovie = { pid: store.pid, name }; return [asFile(name, m[0].blob)]; } },
  { id: 'board', name: 'Storyboard', about: 'A PDF, six shots to a page', not: 'Needs the scan and a camera', can: () => S().shots.length > 0 && RT.size > 0, make: async () => [asFile(outName('storyboard', 'pdf'), await makeBoard())] },
  { id: 'frames', name: 'A picture of every shot', about: '3840 pixels on the longer side', not: 'Needs the scan and a camera', can: () => inCut() && RT.size > 0, make: async () => { const f = await makeStills(); return f && f.map((x) => ({ ...x, name: `Frames/${x.name}` })); } },
  { id: 'list', name: 'Shot list', about: 'A spreadsheet', not: 'Add a camera first', can: () => S().shots.length > 0, make: () => [asFile(outName('shot list', 'csv'), shotCsv(), 'text/csv;charset=utf-8')] },
  { id: 'day', name: 'Shooting day', about: 'A spreadsheet and a calendar', not: 'Add a camera first', can: inCut, make: () => { const p = dayPlan(); return p.day.length ? [asFile(dayFile(p, 'csv'), dayCsv(p), 'text/csv;charset=utf-8'), asFile(dayFile(p, 'ics'), dayIcs(p), 'text/calendar;charset=utf-8')] : []; } },
  { id: 'plan', name: 'Floor plan', about: 'A picture from above', not: 'Load the scan first', can: () => RT.size > 0, make: async () => { const u = await capturePlan('image/png'); return u ? [asFile(outName('floor plan', 'png'), await picBlob(u))] : []; } },
  { id: 'measures', name: 'Measurements', about: 'A spreadsheet', not: 'Measure something first', can: () => S().measures.length > 0, make: () => [asFile(outName('measurements', 'csv'), MS.csv(S().measures), 'text/csv;charset=utf-8')] },
  { id: 'editor', name: 'For the editor', about: 'EDL, Final Cut XML and camera notes', not: 'Add a camera first', can: inCut, make: () => { const c = cutForEditor(); return Object.values(EDITORIAL).map((k) => asFile(outName(k.what, k.ext), k.make(c), k.type)); } },
  { id: 'project', name: 'Project file', about: 'To open in TechVis. The scan is not in it', not: '', can: () => true, make: () => [asFile(`${fileSafe(S().name)}.techvis.json`, projectJson(true), 'application/json')] },
];
async function crewPack() {
  if (!canStudio()) return;
  const want = PACK.filter((p) => p.can() && ui.xp.pack[p.id] !== false), files = [], left = [];
  if (!want.length) return toast('Tick what should go in the pack first.', 3500);
  await OUT.ready();
  if (U.tool !== 'select') setTool('select');
  for (const p of want) { toast(`Crew pack: ${p.name.toLowerCase()}…`, 60000); const got = await p.make(); if (!got) return; if (!got.length) left.push(p.name.toLowerCase()); files.push(...got); }
  const someOut = inCut() && cutShots().length < S().shots.length, has = (re) => files.some((f) => re.test(f.name)), lines = [[/\.mp4$/, 'previs .mp4: the shots in order, as they will be cut'], [/storyboard/, `storyboard .pdf: every shot${someOut ? ' in the cut' : ''} on paper`], [/^Frames\//, `Frames: a picture of every shot${someOut ? ' in the cut' : ''}`], [/shot list/, `shot list .csv: every shot with its camera${someOut ? ', also those left out of the cut' : ''}, for Excel, Numbers or Google Sheets`], [/shooting day.*csv/, 'shooting day .csv and .ics: the order of the day, as a spreadsheet and for a calendar'], [/floor plan/, 'floor plan .png: the location from above'], [/measurements/, 'measurements .csv: distances and heights read from the scan'], [/\.edl$/, 'cut .edl, .fcpxml and camera notes .json: for the editor'], [/techvis\.json$/, '.techvis.json: the project, to open in TechVis (the scan is a separate file)']].filter(([re]) => has(re)).map(([, t]) => `- ${t}`);
  files.push(asFile('Read me.txt', [S().name, `Scene ${sceneNo()}, ${new Date().toLocaleString()}`, '', 'In this pack:', ...lines, '', 'Heights and distances are read from the scan. Verify critical clearances on site.', ''].join('\r\n'), 'text/plain;charset=utf-8'));
  $('#toast').hidden = true;
  madeWindow([stamped(await OUT.save(outName('crew pack', 'zip'), await OUT.zip(files)), 'the crew pack')], { title: 'The crew pack is ready', note: `${pl(files.length, 'file')} in one ZIP.${left.length ? ` Not in it, because it could not be made here: ${left.join(', ')}.` : ''}` });
}
$('#projName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

$('#projName').addEventListener('change', (e) => { S().name = e.target.value.trim() || 'Untitled recce'; e.target.value = S().name; commit(); });

// ---------- left: outline ----------
function section(title, count, onAdd, rows, emptyText, addTitle, extra) {
  return h('div', { class: 'sec' },
    h('div', { class: 'sec-h' }, h('h3', null, title), h('span', { class: 'count' }, count || ''), extra || null, onAdd ? h('button', { class: 'add', title: addTitle || 'Add', onclick: onAdd }, '+') : null),
    rows.length ? h('div', { class: 'rows' }, rows) : emptyText ? h('div', { class: 'none' }, emptyText) : null);
}
// A row clicked: selected; or, while measuring from one object to another, picked for that.
const rowPick = (t, id) => (U.tool === 'measure' && MD.kind === 'gap' && (t === 'prop' || t === 'shot') ? measPick({ t, id }) : select(t, id));
function rowEl(t, it, { label, meta, color, cls = '', extra, dbl } = {}) {
  const sel = U.sel && U.sel.t === t && U.sel.id === it.id;
  return h('div', { class: `row ${cls}${sel ? ' sel' : ''}`, 'data-id': t + ':' + it.id, onclick: () => rowPick(t, it.id), ondblclick: dbl },
    color ? h('i', { class: 'dot', style: { background: color } }) : null,
    h('span', { class: 'nm' }, label), meta ? h('span', { class: 'meta' }, meta) : null, extra);
}
const eyeBtn = (on, fn) => h('button', { class: 'ic' + (on ? '' : ' keep'), title: on ? 'Hide' : 'Show', onclick: (e) => { e.stopPropagation(); fn(); } }, icon(on ? 'eye' : 'eyeoff'));
function renderLeft() {
  const s = S();
  const missing = s.scans.filter((x) => !RT.has(x.id));
  const scans = s.scans.map((sc) => {
    const loaded = RT.has(sc.id), renamed = sc.name !== sc.file.replace(/\.[^.]+$/, ''); // the file name, and the name given to it if it was renamed
    return rowEl('scan', sc, { label: renamed ? sc.name : sc.file, meta: !loaded ? 'missing' : renamed ? sc.file : '', cls: (sc.visible ? '' : 'off ') + (loaded ? '' : 'missing'),
      extra: loaded ? eyeBtn(sc.visible, () => { sc.visible = !sc.visible; VW.applyScan(sc); VW.refreshStats(); commit(); renderLeft(); }) : null, dbl: () => { if (loaded) { VW.frameScan(sc); refresh(); } } });
  });
  const shots = s.shots.map((sh) => {
    const sel = U.sel && U.sel.t === 'shot' && U.sel.id === sh.id;
    // Show only this camera, as a button you can see (Alt-click on the eye still does it). Pressed again, they all come back.
    const solo = s.shots.length > 1 && !sh.hidden && s.shots.every((x) => x === sh || x.hidden);
    const soloBtn = s.shots.length > 1 ? h('button', { class: 'ic cam-solo' + (solo ? ' keep' : ''), 'aria-label': solo ? 'Show every camera' : 'Show only this camera', title: solo ? 'Show every camera again' : 'Show only this camera in the scan. The others hide; their shots stay.', onclick: (e) => { e.stopPropagation(); for (const x of s.shots) x.hidden = solo ? false : x !== sh; commit(); refresh(); invalidate(); } }, 'Only') : null;
    return h('div', { class: `row shot${sel ? ' sel' : ''}${U.look === sh.id ? ' live' : ''}${sh.hidden ? ' off' : ''}`, 'data-id': 'shot:' + sh.id, onclick: () => rowPick('shot', sh.id), ondblclick: () => enterLook(sh.id), title: 'Click the picture, or double-click, to look through' },
      thumbEl(sh),
      h('div', { class: 'two' }, h('span', { class: 'nm' }, sh.name), h('span', { class: 'meta' }, `${Math.round(SH.chan(sh, 'lens', 0))}mm  ${SH.rigOf(sh).short}${SH.animated(sh).length ? ', keyed' : ''}  ${sh.dur}s`)),
      soloBtn,
      h('button', { class: 'ic cam-eye' + (sh.hidden ? ' keep' : ''), title: sh.hidden ? 'Show this camera in the scan' : 'Hide this camera in the scan. The shot stays. Alt-click: show only this one.', onclick: (e) => { e.stopPropagation(); if (e.altKey) { for (const x of s.shots) x.hidden = x !== sh; } else sh.hidden = !sh.hidden; commit(); refresh(); invalidate(); } }, icon(sh.hidden ? 'eyeoff' : 'eye')),
      h('i', { class: 'dot', style: { background: sh.color } }));
  });
  const anyCam = s.shots.some((x) => !x.hidden);
  const camsBtn = s.shots.length > 1 ? h('button', { class: 'ic all-eye' + (anyCam ? '' : ' keep'), title: anyCam ? 'Hide every camera in the scan' : 'Show every camera', onclick: () => { for (const x of s.shots) x.hidden = anyCam; commit(); refresh(); invalidate(); } }, icon(anyCam ? 'eye' : 'eyeoff')) : null;
  const propRow = (pr) => { const c = PR.catEntry(pr.kind); const fit = RT.size ? IT.fitCheck(pr) : null; const par = pr.link && LK.parentOf(pr); return rowEl('prop', pr, { label: pr.name, meta: fit && !fit.clear ? 'touching' : par ? `with ${par.name}` : c.isPerson ? (WK.walksOf(pr).length ? pl(pr.walks.length, 'walk') : (PR.catEntry('person').params.pose.options.find((o) => o[0] === pr.p.pose) || ['', ''])[1]) : '', color: c.isPerson ? pr.p.color : '#F9B86D', cls: (pr.hidden ? 'off ' : '') + (fit && !fit.clear ? 'warn' : ''), extra: eyeBtn(!pr.hidden, () => { pr.hidden = !pr.hidden; commit(); refresh(); }), dbl: () => flyTo(itemPos('prop', pr), 4) }); };
  const people = s.props.filter((x) => PR.catEntry(x.kind).isPerson).map(propRow);
  const gear = s.props.filter((x) => !PR.catEntry(x.kind).isPerson).map(propRow);
  const notes = s.notes.map((n) => rowEl('note', n, { label: n.title || 'Note', meta: D.catById(n.cat).name, color: D.catById(n.cat).color, dbl: () => flyTo(V3(n.pos)) }));
  const meas = s.measures.map((m) => rowEl('measure', m, { label: m.name, meta: MS.headline(MS.read(m)), cls: m.hidden ? 'off ' : '', extra: eyeBtn(!m.hidden, () => { m.hidden = !m.hidden; if (!m.hidden) delete m.hidden; commit(); renderLeft(); invalidate(); }), dbl: () => flyTo(itemPos('measure', m)) }));
  const measBtn = s.measures.length ? [h('button', { class: 'ic', title: 'Copy them all, to paste in a message', onclick: () => measCopy(s.measures) }, icon('copy')), h('button', { class: 'ic' + (IT.measShow.on ? '' : ' keep'), title: IT.measShow.on ? 'Hide every measurement in the view' : 'Show the measurements in the view', onclick: () => { IT.measShow.on = !IT.measShow.on; ui.measShow = IT.measShow.on; saveUi(); renderLeft(); invalidate(); } }, icon(IT.measShow.on ? 'eye' : 'eyeoff'))] : null;
  // Only what the project has: an empty People or Notes heading is one more thing to read.
  $('#left').replaceChildren(...[
    section('Scans', '', () => pickFile('scan'), scans, 'No scan yet. Drop a .ply file anywhere in this window.', 'Add a scan'),
    missing.length ? h('div', { class: 'none' }, h('span', { class: 'missing' }, `${pl(missing.length, 'scan file')} not loaded. `), U.hasHandles ? h('button', { class: 'btn sm', onclick: reopenScans }, missing.length > 1 ? 'Reopen them' : 'Reopen it') : 'Drop the file on the view to bring it back.') : null,
    section('Shots', s.shots.length, () => cameraMenu(), shots, RT.size ? 'No shots yet. Move to a good view and press Add a camera here, below. C does the same.' : '', 'Add a camera', camsBtn),
    people.length || RT.size ? section('People', people.length || '', () => armPlace('person'), people, 'No one yet. + adds a stand-in: click the floor where they stand.', 'Add a person, then click the floor') : null,
    gear.length ? section('Set and kit', gear.length, () => openLibrary(libCat === 'Cameras on rigs' || libCat === 'People' ? 'all' : null), gear, '', 'Open the library (L): vehicles, furniture, lights, grip, your own models') : null,
    notes.length ? section('Notes', s.notes.length, () => setTool('note'), notes, '', 'Add a note (N)') : null,
    meas.length ? section('Measurements', s.measures.length, () => setTool('measure'), meas, '', 'Measure (M)', measBtn) : null,
  ].filter(Boolean));
}

// ---------- right: inspector ----------
const flat = (a) => [a].flat(Infinity).filter((x) => x != null && x !== false);
let rightKey = '';
function renderRight() {
  inspLive = [];
  const it = selected(), el = $('#right');
  const key = it && U.sel ? U.sel.t + U.sel.id : 'scene', top = key === rightKey ? el.scrollTop : 0; rightKey = key;
  if (!it || !U.sel) {
    if (!RT.size) { // no scan yet: say what this panel is for, and let the DP set up the camera package before the scan arrives
      el.replaceChildren(h('div', { class: 'insp-h' }, h('span', { class: 'kind' }, 'Settings'), h('div', { class: 'title static' }, 'Nothing selected'),
        h('p', { class: 'lead' }, S().scans.length ? 'Load the scan, then select a camera, a person or a note: its settings show here.' : 'Add a scan to begin. Whatever you select shows its settings here.')),
        cameraPackageGroup());
      tidyPanel(el); el.scrollTop = top;
      return;
    }
    el.replaceChildren(...flat(scenePanel()));
  }
  else el.replaceChildren(...flat({ shot: shotPanel, prop: propPanel, note: notePanel, measure: measurePanel, scan: scanPanel }[U.sel.t](it)));
  tidyPanel(el); el.scrollTop = top;
}
// The panel shows what you need first. The rest folds away under its heading and stays how you left it.
const UI_KEY = 'techvis103.ui';
const ui = (() => { try { return JSON.parse(readOld(UI_KEY, 'techvis102.ui', 'techvis.ui')) || {}; } catch { return {}; } })();
ui.fold = ui.fold || {};
ui.xp = { names: 'plain', ...(ui.xp || {}) }; ui.xp.pack = ui.xp.pack || {}; // Export: how files are named, and what goes in the crew pack
for (const k of ['stick', 'guides', 'labels']) if (ui[k] != null) U[k] = ui[k]; // how you like to work is remembered between visits
document.documentElement.classList.toggle('big', !!ui.big);
if (ui.quality) U.quality = ui.quality; // picture quality belongs to this computer, not to the project: Auto until chosen
U.advanced = readOld(ADV_KEY, 'techvis102.advanced', 'techvis.advanced') === 'true'; // Settings, Curve editor in the timeline
const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* private window */ } };
const keepUi = (k, v) => { U[k] = v; ui[k] = v; saveUi(); };
const FOLDED = new Set(['Adjust scan', 'Body', 'Moves with','Position', 'Camera', 'Techniques', 'Notes for this shot']);
function tidyPanel(el) {
  const tips = ui.tips !== false; // explanations show until you turn them off
  el.classList.toggle('notips', !tips);
  for (const g of el.querySelectorAll(':scope > .grp')) {
    const h4 = g.querySelector(':scope > h4'); if (!h4) continue;
    const name = (h4.firstChild && h4.firstChild.nodeType === 3 ? h4.firstChild.textContent : h4.textContent).trim();
    const shut = ui.open === 'all' ? false : name in ui.fold ? ui.fold[name] : FOLDED.has(name) && !g.dataset.open; // data-open: folded only while it is empty
    g.classList.add('fold'); g.classList.toggle('shut', shut);
    h4.title = 'Click to fold or open';
    h4.addEventListener('click', (e) => { if (e.target.closest('button, input, select, a')) return; const s = !g.classList.contains('shut'); g.classList.toggle('shut', s); ui.fold[name] = s; saveUi(); });
  }
  // the explanations are turned off and on in Settings (the gear, top right)
}
// Choices that are rarely needed sit behind one More line inside a group. Open or shut is remembered, like a folded group.
function moreFold(key, kids) {
  const body = h('div', { class: 'more-body', hidden: ui.fold[key] !== false }, kids);
  const b = h('button', { class: 'more-btn', 'aria-expanded': String(!body.hidden), title: 'Show or hide the other choices', onclick: () => { body.hidden = !body.hidden; b.setAttribute('aria-expanded', String(!body.hidden)); ui.fold[key] = body.hidden; saveUi(); } }, 'More');
  return h('div', { class: 'more' }, b, body);
}
function head(kind, it, key = 'name', extra) {
  return h('div', { class: 'insp-h' }, h('span', { class: 'kind' }, kind), text(it, key, { cls: 'title', keep: true }), extra);
}
function footButtons(...extra) {
  const scan = U.sel && U.sel.t === 'scan';
  return h('div', { class: 'grp acts' }, h('div', { class: 'btns' }, ...extra, btn(scan ? 'Remove scan' : 'Delete', removeSel, 'danger', scan ? null : 'Delete (Del)')));
}
const paceWord = (v) => (v < 0.4 ? 'a slow creep' : v < 1.1 ? 'a stroll' : v < 1.8 ? 'walking pace' : v < 2.6 ? 'a brisk walk' : v < 4 ? 'a jog' : v < 7 ? 'a run' : v < 14 ? 'bicycle speed' : 'vehicle speed');
function heightOf(pos) { const g = VW.groundBelow(V3(pos)); return g == null ? null : pos[1] - g; }
// Lens height is measured from the floor the rig stands on, whichever level that is.
// The same while the camera moves, off the floor map alone (a ray into a big scan takes too long for every frame): past the
// edge of the floor the last ground seen holds until the camera stops.
function lensHeightNow(shot, pose, last) { if (!SH.isFree(shot) && shot.rig.type !== 'cable' && shot.rig.type !== 'spidercam') return lensHeight(shot, pose); const g = VW.floorBelow(pose.pos.x, pose.pos.z, pose.pos.y - 0.15); if (g != null) last.g = g; return last.g == null ? null : pose.pos.y - last.g; }
function lensHeight(shot, pose) { return !SH.isFree(shot) && shot.rig.type !== 'cable' && shot.rig.type !== 'spidercam' ? pose.pos.y - shot.rig.pos[1] : heightOf(pose.pos.toArray()); }

// The ring marks the project's lens kit. With a set of primes a drag steps from one lens in the set to the next; with a
// zoom it stays inside the zoom's range. A length typed in the box beside it is kept exactly as typed.
function lensRing(get, set, end) {
  const PX = 230, x = (f) => Math.log2(f / 10) * PX, kit = D.kitById(S().lensKit), [lo, hi] = kit.zoom || [8, 400];
  const strip = h('div', { class: 'strip' });
  for (const f of [8, 10, 14, 20, 24, 28, 30, 45, 60, 70, 90, 120, 150, 200, 250, 300, 400]) if (f >= lo && f <= hi) strip.append(h('i', { class: 'tick', style: { left: x(f) + 'px' } }));
  let last = -1e9; // a number too close to the one before it (27 between 25 and 29) keeps its tick and loses its figure
  for (const f of D.kitMarks(kit.id)) { const near = x(f) - last < 26; if (!near) last = x(f); strip.append(...[h('i', { class: 'tick major', style: { left: x(f) + 'px' } }), near ? null : h('span', { class: 'num', style: { left: x(f) + 'px' }, 'data-mm': f }, f)].filter(Boolean)); }
  const el = h('div', { class: 'ring', title: !kit.id ? 'Drag to zoom, click a mark for that prime' : kit.zoom ? `Drag to zoom the ${kit.name}, click a mark for that length` : `Drag to step through the ${kit.name} set, click a mark for that lens` }, strip, h('i', { class: 'index' }), h('i', { class: 'knurl' }));
  const draw = () => { strip.style.transform = `translateX(${-x(get())}px)`; };
  let d = null;
  el.addEventListener('pointerdown', (e) => { leaveTyping(e); el.setPointerCapture(e.pointerId); d = { x: e.clientX, f: get(), moved: false, mm: e.target.dataset && e.target.dataset.mm, was: get() }; });
  el.addEventListener('pointermove', (e) => {
    if (!d) return;
    const dx = e.clientX - d.x; if (Math.abs(dx) > 3) d.moved = true; if (!d.moved) return;
    let f = d.f * Math.pow(2, -dx / PX); f = clamp(f, lo, hi); f = kit.id && !kit.zoom ? D.kitSnap(kit.id, f) : f < 30 ? Math.round(f * 2) / 2 : Math.round(f);
    if (Math.abs(f - d.was) < 1e-6) return; // a prime set: still on the same lens
    d.was = f; set(f); draw();
  });
  el.addEventListener('pointerup', () => { if (!d) return; if (!d.moved && d.mm) { set(+d.mm); draw(); } d = null; end(); });
  draw();
  return { el, draw };
}

// ---------- the whole move checked for room, by itself ----------
// A moment after the move last changed (a drag is checked once it stops), the rig is stepped along the whole move. The
// answer is kept for that shot and that move (U.moveChk) and shown as a line in the shot panel (roomDraw).
const moveSig = (shot) => JSON.stringify([shot.tracks, shot.base, shot.rig, shot.dur]);
let roomTimer = 0, roomFor = '', roomDraw = null;
function roomCheckSoon(id, sig) {
  if (roomFor === id + sig) return; // already waiting for this very move
  roomFor = id + sig; clearTimeout(roomTimer);
  roomTimer = setTimeout(() => {
    roomFor = '';
    if (U.recording || U.pbPreview || pbBusy) return roomCheckSoon(id, sig); // the scene is on loan: ask again in a moment
    const s = find('shot', id); if (!s || moveSig(s) !== sig) return;
    const moving = s.rig.type !== 'free' && s.rig.type !== 'mount' && SH.moves(s);
    U.moveChk = { id, sig, r: RT.size && moving ? IT.moveCheck(s) : null, dip: RT.size ? SH.floorDip(s) : null }; // dip: when an arm's lens is under the floor
    if (roomDraw) roomDraw();
    invalidate();
  }, 700);
}

// ---------- frame guides: one choice per shot, and G steps through them ----------
const GUIDE_TIPS = { off: 'No lines over the frame', thirds: 'The frame in thirds, both ways, with the centre marked', centre: 'Lines through the middle, for a symmetrical frame', golden: 'The golden ratio lines, a little inside the thirds', diagonals: 'Corner to corner, for diagonal compositions' };
function setGuide(shot, v) { shot.guide = v; commit(); invalidate(); renderRight(); }
function cycleGuide() {
  const s = activeShot(); if (!s) return toast('Select or look through a camera first. Then G changes its frame guides.', 3500);
  const i = IT.GUIDES.findIndex((g) => g.v === IT.guideOf(s)), n = IT.GUIDES[(i + 1) % IT.GUIDES.length];
  setGuide(s, n.v); toast(`Frame guides on ${s.name}: ${n.name}.`, 1800);
}

// ---------- the project camera: one body, frame, squeeze and lens kit for every shot without a camera of its own ----------
const camSpec = (x) => ({ body: x.body, aspect: x.aspect, squeeze: x.squeeze || 1, ...(x.body === 'custom' ? { sw: x.sw ?? 36, sh: x.sh ?? 24 } : {}) }); // a sensor size only for a custom body
const projCam = () => camSpec(S().defaults);
const camKey = (x) => JSON.stringify([x.body, +(+x.aspect).toFixed(3), x.squeeze || 1, x.body === 'custom' ? [x.sw ?? 36, x.sh ?? 24] : 0]);
const sameCam = (a, b) => camKey(a) === camKey(b);
const aspectName = (v) => { const a = D.ASPECTS.find((x) => Math.abs(x.v - v) < 1e-3); return a ? a.name : `${(+v).toFixed(2)}:1`; };
const camName = (c) => `${c.body === 'custom' ? `Custom sensor, ${c.sw} × ${c.sh} mm` : D.bodyById(c.body).name}, ${aspectName(c.aspect)}${(c.squeeze || 1) !== 1 ? `, ${c.squeeze}× anamorphic` : ''}`;
// Every shot that follows the project camera takes it again. A shot with a camera of its own (shot.ownCam) keeps it.
function followProjectCam() { const c = projCam(); for (const x of S().shots) if (!x.ownCam && !sameCam(x, c)) { Object.assign(x, c); delete A.T[x.id]; } }
// A built shot that came out on another camera (a recipe that asks for anamorphic, the reverse of a shot with its own) keeps it.
function ownIfOther(shots) { const c = projCam(); for (const x of shots) if (!sameCam(x, c)) x.ownCam = true; }
function setProjectCam(ch) {
  const d = S().defaults; Object.assign(d, ch);
  if (d.body === 'custom' && d.sw == null) { d.sw = 36; d.sh = 24; }
  followProjectCam(); live(); commit(); refresh(); scheduleThumb();
}
// The old "Use this camera on every shot": this shot's camera becomes the project's, and every shot following it changes.
function makeProjectCam(shot) {
  Object.assign(S().defaults, camSpec(shot)); delete shot.ownCam;
  followProjectCam(); live(); commit(); refresh(); scheduleThumb();
  const own = S().shots.filter((x) => x.ownCam).length;
  undoToast(`${camName(projCam())} is now the project camera.${own ? ` ${own === 1 ? 'One shot keeps its own camera' : `${own} shots keep their own cameras`}.` : ' Every shot uses it.'}`);
}
// Anamorphic lenses are shot squeezed and spherical ones are not, so the project's squeeze follows the kit chosen.
function setLensKit(id) {
  const k = D.kitById(id), d = S().defaults, was = d.squeeze || 1; S().lensKit = k.id;
  const sq = k.anamorphic && was === 1 ? 2 : k.id && !k.anamorphic && was !== 1 ? 1 : was;
  if (sq !== was) { d.squeeze = sq; followProjectCam(); live(); }
  commit(); refresh(); scheduleThumb();
  toast(`Lens kit: ${k.id ? k.name : 'any lens'}.${sq !== was ? ` The squeeze is now ${sq === 1 ? 'none (spherical lenses)' : `${sq}× anamorphic`}, to match.` : ''}${k.id ? ' Shots the Playbook builds use its lenses.' : ''}`, 5000);
}
// Before Final Build 1.0.1 each shot had its own camera. On opening such a project, the camera most of its shots use becomes
// the project camera, and a shot on any other keeps that one as its own. Old guide names become today's.
function adoptProjectCam(s) {
  const n = new Map(); for (const x of s.shots) { const k = camKey(x), e = n.get(k); if (e) e.n++; else n.set(k, { c: camSpec(x), n: 1 }); }
  const top = [...n.values()].sort((a, b) => b.n - a.n)[0];
  if (top) Object.assign(s.defaults, top.c);
  const c = camSpec(s.defaults); for (const x of s.shots) { if (sameCam(x, c)) delete x.ownCam; else x.ownCam = true; }
}
function shotsOnOpen(s, proj) { if (!('lensKit' in proj)) adoptProjectCam(s); for (const x of s.shots) if (x.guide) x.guide = IT.guideOf(x); }
function bodySelect(v, set) { // the closed menu cuts long names short: the whole name is on hover
  const s = selectEl(D.BODIES.map((b) => ({ v: b.id, g: b.g, name: b.id === 'custom' ? b.name : `${b.name}${b.hint ? ', ' + b.hint : ''}  (${b.w} × ${b.h} mm)` })), v, set);
  s.title = D.bodyById(v).name; return s;
}
const frameSelect = (get, set) => numSelect(D.ASPECTS.map((a) => a.v), get, set, (v) => { const a = D.ASPECTS.find((x) => Math.abs(x.v - v) < 1e-3); return a ? a.name + (a.hint ? `  (${a.hint})` : '') : `${v.toFixed(2)}:1`; });
const squeezeSelect = (get, set) => numSelect(D.SQUEEZES, get, set, (q) => (q === 1 ? 'None (spherical lenses)' : `${q}× anamorphic`));
// The Scene panel's first group: the camera package every shot uses unless it has its own.
function cameraPackageGroup() {
  const d = S().defaults, c = projCam(), kit = D.kitById(S().lensKit), all = S().shots.length, own = S().shots.filter((x) => x.ownCam).length;
  return h('div', { class: 'grp' }, h('h4', null, 'Project camera'),
    field('Body', bodySelect(c.body, (v) => setProjectCam({ body: v }))),
    c.body === 'custom' && d.sw != null ? field('Sensor', num(d, 'sw', { min: 4, max: 80, step: 0.01, onset: followProjectCam }), h('span', { class: 'unit' }, '×'), num(d, 'sh', { min: 3, max: 60, step: 0.01, onset: followProjectCam }), h('span', { class: 'unit' }, 'mm')) : null,
    field('Frame', frameSelect(() => c.aspect, (v) => setProjectCam({ aspect: v }))),
    field('Squeeze', squeezeSelect(() => c.squeeze, (v) => setProjectCam({ squeeze: v }))),
    field('Lens kit', selectEl(D.LENS_KITS.map((k) => ({ v: k.id, name: D.kitLabel(k) })), kit.id, setLensKit)),
    h('p', { class: 'tip' }, !all ? 'Every new shot uses this camera. A shot can have a camera of its own, in its Camera settings.'
      : own ? `${all - own} of the ${pl(all, 'shot')} use it. ${own === 1 ? 'One has a camera of its own' : `${own} have cameras of their own`}.` : 'Every shot uses it: change it here and they all change.'),
    kit.id ? h('p', { class: 'tip' }, `${kit.zoom ? `The lens ring stays between ${kit.zoom[0]} and ${kit.zoom[1]} mm, and so do the shots the Playbook builds`
      : `The lens ring steps through the ${kit.lenses.length} lenses in the set, and the shots the Playbook builds use them`}, unless a recipe needs a specialty lens such as a fisheye. A length you type is kept as typed.`) : null);
}

// ---------- adjust a built shot: the Playbook's own steps, rebuilt in place ----------
// A shot the Playbook builds remembers how (shot.pb: the technique or the typed spec, who it is on and with, the steps
// taken from the recipe's framing, the side, reversed and pace). One more step builds it again where it is in the project:
// the same id, name, colour, notes and place in the cut, with a new rig and keys. One Undo takes it back.
function pbRecord(made, id, who, spec) {
  made.shots.forEach((x, i) => { x.pb = { id, who: who.id, with: pbWith || '', step: { ...pbStep }, mirror: !!made.mirrored, rev: !!pbRev, pace: pbPace || 0, ...(spec ? { spec } : {}), ...(i ? { part: i } : {}), notes: x.notes || '' }; });
  ownIfOther(made.shots);
  for (const x of made.shots) if (x.guide) x.guide = IT.guideOf(x);
}
const ADJUST = [['size', 1, 'Closer'], ['size', -1, 'Wider'], ['height', 1, 'Higher'], ['height', -1, 'Lower'], ['lens', 1, 'Longer lens'], ['lens', -1, 'Wider lens']].map(([k, d, name]) => ({ ...PB_VARS.find((v) => v.k === k && v.d === d), name }));
const canAdjust = (shot) => !!(shot.pb && (shot.pb.spec || PB.buildable(shot.pb.id)) && LK.propById(shot.pb.who));
function adjustShot(shot, v) {
  if (!canAdjust(shot)) return;
  return afterPreview(() => {
    const s = S(), cur = find('shot', shot.id); if (!cur || !RT.size) return;
    const pb = cur.pb, s0 = { size: 0, side: 0, height: 0, lens: 0, ...pb.step }, step = v.flip ? s0 : stepped(s0, v);
    if (!step) return toast(`${cur.name} cannot go any further that way.`, 3500);
    const mirror = v.flip ? !pb.mirror : !!pb.mirror, snap = JSON.stringify(s), at = s.shots.indexOf(cur), old = JSON.parse(JSON.stringify(cur));
    const putBack = (msg) => { A.S = JSON.parse(snap); refresh(); toast(msg, 5000); };
    // out with the shot and what belonged to it alone: the walk its person takes in it, and anyone riding on it
    s.shots.splice(at, 1);
    const walks = [], rides = [];
    for (const pr of s.props) { for (const w of pr.walks || []) if (w.shot === old.id) walks.push([pr, w]); if (pr.link && pr.link.t === 'shot' && pr.link.id === old.id) { rides.push([pr, pr.link]); delete pr.link; } }
    for (const [pr, w] of walks) pr.walks = pr.walks.filter((x) => x !== w);
    const keep = [pbWho, pbWith, pbRev, pbPace, pbTurn, pbCar];
    pbWho = pb.who; pbWith = pb.with && LK.propById(pb.with) ? pb.with : ''; pbRev = !!pb.rev; pbPace = pb.pace || 0; pbTurn = false; pbCar = ''; // a car technique: pb.who is the vehicle
    let made = null;
    try {
      const st = pbSetup(pb.id, adjOf(step), mirror ? 'mirror' : 'asdrawn');
      st.env.common = () => ({ ...shotCommon(), ...camSpec(old), tstop: old.tstop, dof: old.dof }); // framed for this shot's own camera
      made = pb.spec ? PB.buildSpec(pb.spec, st.who, st.env, st.opts) : PB.build(pb.id, st.who, st.env, st.opts);
    } catch (err) { console.error(err); made = null; } finally { [pbWho, pbWith, pbRev, pbPace, pbTurn, pbCar] = keep; }
    const nu = made && made.shots[pb.part || 0];
    if (!nu) return putBack(`No room to build ${old.name} that way here, so it stays as it was.`);
    // a setup builds every part and draws its line again: only this part is kept
    const extra = new Set(made.shots.filter((x) => x !== nu).map((x) => x.id)), lamps = new Set(made.lamps), lines = new Set(made.measures || []);
    s.shots = s.shots.filter((x) => x !== nu && !extra.has(x.id));
    s.props = s.props.filter((x) => !lamps.has(x));
    s.measures = (s.measures || []).filter((x) => !lines.has(x));
    for (const pr of s.props) {
      if (pr.walks) pr.walks = pr.walks.filter((w) => !extra.has(w.shot));
      for (const w of pr.walks || []) if (w.shot === nu.id) w.shot = old.id;
      if (pr.link && pr.link.t === 'shot' && pr.link.id === nu.id) pr.link.id = old.id;
      else if (pr.link && pr.link.t === 'shot' && extra.has(pr.link.id)) delete pr.link;
    }
    // a walk or a rider the new build did not bring back is put back as it was
    for (const [pr, w] of walks) if (!(pr.walks || []).some((x) => x.shot === old.id)) (pr.walks || (pr.walks = [])).push(w);
    for (const [pr, l] of rides) if (!pr.link) pr.link = l;
    const fresh = { ...old, rig: nu.rig, aim: nu.aim, base: nu.base, tracks: nu.tracks, dur: nu.dur, notes: !old.notes || old.notes === pb.notes ? nu.notes : old.notes,
      pb: { ...pb, step, mirror: !!made.mirrored, notes: nu.notes || '' } }; // notes typed by hand stay; the Playbook's own are written again
    for (const k of ['focusOn', 'follow']) { if (nu[k]) fresh[k] = nu[k]; else delete fresh[k]; }
    if (JSON.stringify([fresh.rig, fresh.base, fresh.tracks]) === JSON.stringify([old.rig, old.base, old.tracks])) return putBack(v.flip ? `${old.name} keeps to its side of the line, so there is no other side to build it from.` : `${v.name} makes no difference to ${old.name} here.`);
    s.shots.splice(at, 0, fresh); delete A.T[old.id];
    U.keySel = null; commit();
    if (U.look === old.id) { U.t = 0; refresh(); scheduleThumb(900); } else enterLook(old.id);
    if (SH.moves(fresh) || made.walks.length) { U.t = 0; U.playing = true; renderSeq(); invalidate(); }
    undoToast(`${old.name}: ${v.flip ? 'from the other side' : v.name.toLowerCase()}.${made.changed ? ` Changed to fit: ${made.changed}.` : ''}${v.flip && PB.kindOf(pb.id) === 'setup' ? ' The rest of its setup stays on the first side: flip those too, so they cut together.' : ''}`);
  });
}
function adjustGroup(shot) {
  if (!canAdjust(shot)) return null;
  const pb = shot.pb, s0 = { size: 0, side: 0, height: 0, lens: 0, ...pb.step };
  return h('div', { class: 'grp' }, h('h4', null, 'Adjust this shot'),
    h('div', { class: 'adj' }, ADJUST.map((v) => h('button', { class: 'btn sm', title: v.tip, disabled: !stepped(s0, v), onclick: () => adjustShot(shot, v) }, v.name)),
      h('button', { class: 'btn sm wide', title: 'The same shot from the other side of them', onclick: () => adjustShot(shot, { flip: true, name: 'Flip side' }) }, 'Flip side')),
    h('p', { class: 'tip' }, `Built by the Playbook${pb.spec ? '' : ` as ${techName(pb.id)}`} on ${LK.propById(pb.who).name}. Each button builds it again one step that way, in the same place in the cut.`));
}

function shotPanel(shot) {
  const looking = U.look === shot.id, rig = SH.rigOf(shot);
  const lensNow = () => SH.chan(shot, 'lens', tSec(shot)), focusNow = () => SH.chan(shot, 'focus', tSec(shot));
  const mmIn = h('input', { type: 'number', min: 8, max: 400, step: 1, value: +lensNow().toFixed(1) });
  const fovEl = h('div', { class: 'fov' }), txt = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  const ring = lensRing(lensNow, (f) => setCh(shot, 'lens', f, { final: false }), endEdit);
  mmIn.addEventListener('input', () => { const v = parseFloat(mmIn.value); if (v >= 8 && v <= 400) setCh(shot, 'lens', v, { final: false }); });
  mmIn.addEventListener('change', endEdit);
  const ro = figures('lens height', 'tilt', 'heading'), dofRo = figures('near', 'far', 'in focus'), fovA = h('div'), fovB = h('div'), fitEl = h('p', { class: 'tip' }), speedEl = h('p', { class: 'tip' }), checkEl = h('p', { class: 'tip' });
  // Drones: the highest the move goes above the ground under it, checked along the whole move, once per change.
  let airSig = '', airPk = null;
  const airPeak = () => {
    const sig = JSON.stringify([shot.base.pos, shot.tracks.pos, shot.dur, shot.follow]); if (sig === airSig) return airPk;
    airSig = sig; let best = { h: 0, t: 0 }, g = null;
    for (let i = 0; i <= 24; i++) {
      const p = SH.evalShot(shot, i / 24).pos; g = VW.groundBelow(p.clone(), false) ?? g; // past the edge of the scan: the last ground seen
      if (g != null && p.y - g > best.h) best = { h: p.y - g, t: (i / 24) * shot.dur };
      if (!SH.hasKeys(shot)) break;
    }
    return (airPk = best);
  };
  // How far and how fast the camera moves, said once, here: in the warning colour when it is faster than the rig takes.
  let distSig = '', distV = 0;
  const distOf = () => { const s = JSON.stringify([shot.tracks, shot.base, shot.rig, shot.dur]); if (s !== distSig) { distSig = s; distV = SH.travel(shot); } return distV; };
  const drawSpeed = () => {
    const m = SH.moves(shot) || shot.follow ? SH.motion(shot) : null, vmax = SH.vmaxOf(shot);
    // Drones: over 120 m (400 ft) above the ground needs a waiver in most countries.
    const pk = rig.drone ? airPeak() : null, air = pk ? pk.h : 0;
    speedEl.hidden = (!m || m.peak < 0.03) && air <= 120;
    if (!speedEl.hidden) {
      const over = m && vmax && m.peak > vmax * 1.02, dist = m && m.peak >= 0.03 ? distOf() : 0;
      speedEl.className = 'tip keep ' + (over || air > 120 ? 'bad' : '');
      speedEl.textContent = (m && m.peak >= 0.03 ? `${dist > 0.01 ? `The camera travels ${fmtLen(dist)}. ` : ''}Fastest point: ${m.peak.toFixed(1)} m/s at ${m.peakT.toFixed(1)} s, ${paceWord(m.peak)}.` + (over ? ` More than this rig takes (about ${vmax} m/s). Give the move more time, or shorten it.` : '') : '')
        + (air > 120 ? ` ${SH.hasKeys(shot) ? `Climbs to ${Math.round(air)} m above the ground at ${pk.t.toFixed(1)} s` : `${Math.round(air)} m above the ground`}: above the 120 m (400 ft) drone ceiling in most countries. Plan for a waiver.` : '');
    }
    drawRoom();
  };
  // The whole move is checked for room by itself a moment after it changes (see roomCheckSoon), and the answer is a line here.
  const drawRoom = () => {
    const moving = shot.rig.type !== 'free' && shot.rig.type !== 'mount' && SH.moves(shot);
    if (!moving && !SH.FLOOR_RIGS[shot.rig.type]) { checkEl.hidden = true; return; } // a jib, crane or arm that stays put is still checked for the floor
    const sig = moveSig(shot), c = U.moveChk && U.moveChk.id === shot.id ? U.moveChk : null;
    if (!c || c.sig !== sig) roomCheckSoon(shot.id, sig);
    const dip = !!c && c.dip != null; // an arm's lens under the floor (an older shot) is said first
    checkEl.hidden = !c || (!moving && !dip); if (checkEl.hidden) return;
    checkEl.className = 'tip keep ' + (dip ? 'bad' : c.r ? (c.r.clear ? 'ok' : 'bad') : '');
    checkEl.replaceChildren(...(dip ? (moving ? [`The lens goes below the floor at ${c.dip.toFixed(1)} s. `, h('button', { class: 'linkbtn', onclick: () => setTime(shot, c.dip) }, 'Show me')] : ['The lens is below the floor: raise the arm until it clears.'])
      : !c.r ? ['The room check along the move needs a loaded scan.'] : c.r.clear ? ['Room along the whole move: the rig is clear from the first frame to the last.']
      : [`The rig runs into the scan at ${c.r.t.toFixed(1)} s. `, h('button', { class: 'linkbtn', onclick: () => setTime(shot, c.r.t) }, 'Show me')]));
  };
  roomDraw = drawRoom;
  // Focus: one slider, near to far, with the distance written on it.
  const toS = (d) => Math.log(d / FOCUS_MIN) / Math.log(FOCUS_MAX / FOCUS_MIN), fromS = (x) => FOCUS_MIN * Math.pow(FOCUS_MAX / FOCUS_MIN, x);
  const held = !!(shot.focusOn && LK.propById(shot.focusOn)); // the subject sets the distance
  const focusSl = h('input', { type: 'range', class: 'focus', min: 0, max: 1, step: 0.001, value: toS(focusNow()), disabled: held, title: held ? 'Focus is held on the person chosen above' : 'Focus distance: drag from near (left) to far (right). The arrow keys fine-tune it.' });
  const focusVal = h('span', { class: 'fval' }, fmtLen(focusNow()));
  const focusBar = h('div', { class: 'focusbar' + (held ? ' off' : '') }, focusVal, focusSl);
  focusSl.addEventListener('input', () => setCh(shot, 'focus', fromS(parseFloat(focusSl.value)), { final: false }));
  focusSl.addEventListener('change', endEdit);
  // Dutch roll is the timeline's Roll row: the slider keys it at the playhead the way the row does, and the diamond beside
  // it sets or removes a roll keyframe there.
  const rollNow = () => clamp(SH.chan(shot, 'roll', tSec(shot)), -45, 45);
  const rollIn = h('input', { type: 'range', min: -45, max: 45, step: 0.5, value: rollNow(), title: 'Tilts the frame sideways. With roll keyframes, it keys the roll at the playhead' }), rollVal = h('span', { class: 'val' });
  const rollKb = h('button', { class: 'kb', title: 'Set or remove a roll keyframe at the playhead (the Roll row of the timeline)', onclick: () => toggleKey(shot, 'roll') });
  rollIn.addEventListener('input', () => setCh(shot, 'roll', parseFloat(rollIn.value), { final: false }));
  rollIn.addEventListener('change', endEdit);
  const drawRoll = () => {
    const v = rollNow(), n = SH.keysOf(shot, 'roll').length, cls = 'kb' + (SH.keyAt(shot, 'roll', tSec(shot)) >= 0 ? ' on' : '') + (n ? ' some' : '');
    if (document.activeElement !== rollIn) rollIn.value = v;
    rollVal.textContent = `${v.toFixed(1)}°`; if (rollKb.className !== cls) rollKb.className = cls;
  };
  drawRoll.quick = true; drawRoll(); inspLive.push(drawRoll);
  const cache = { h: undefined, at: '', g: null, lens: 0 };
  fovEl.append(fovA, fovB);
  function drawOptics() {
    const pose = IT.poseOf(shot), o = optics(shot, pose.lens);
    txt(fovA, `H ${deg(o.hf).toFixed(1)}°  V ${deg(o.vf).toFixed(1)}°`); txt(fovB, `uses ${o.uw.toFixed(1)} × ${o.uh.toFixed(1)} mm`);
    if (inspMoving) { cache.at = ''; cache.h = lensHeightNow(shot, pose, cache); }
    else { const sig = pose.pos.toArray().map((v) => v.toFixed(2)).join(); if (cache.at !== sig) { cache.at = sig; cache.h = lensHeight(shot, pose); cache.g = cache.h == null ? null : pose.pos.y - cache.h; } }
    const a = tiltPanRoll(pose.quat.toArray());
    ro.set(0, cache.h == null ? 'n/a' : fmtLen(cache.h)); ro.set(1, `${a.tilt >= 0 ? '+' : ''}${a.tilt.toFixed(1)}°`); ro.set(2, `${(a.pan % 360).toFixed(1)}°`);
    const dl = dofLimits(shot, pose.lens, pose.focus), inf = !Number.isFinite(dl.far);
    dofRo.set(0, fmtLen(dl.near)); dofRo.set(1, inf ? '∞' : fmtLen(dl.far)); dofRo.set(2, inf ? '∞' : fmtLen(dl.far - dl.near));
    if (document.activeElement !== mmIn && +mmIn.value !== +pose.lens.toFixed(1)) mmIn.value = +pose.lens.toFixed(1);
    if (cache.lens !== pose.lens) { cache.lens = pose.lens; ring.draw(); }
    txt(focusVal, fmtLen(pose.focus));
    if (document.activeElement !== focusSl) { const v = toS(pose.focus); if (Math.abs(focusSl.value - v) > 5e-4) focusSl.value = v; }
  }
  drawOptics.quick = true;
  function drawFit() {
    if (shot.rig.type === 'free' || shot.rig.type === 'mount') { fitEl.hidden = true; return; }
    const fit = RT.size ? IT.rigFit(shot) : null;
    fitEl.className = 'tip ' + (fit ? (fit.clear ? 'ok' : 'bad') : '');
    fitEl.textContent = !fit ? 'Fit check needs a loaded scan.' : fit.clear ? (rig.op ? 'The operator and rig fit here.' : rig.drone ? 'The aircraft has room here.' : 'The rig fits where it stands.') : (rig.op ? 'No room for the operator here: they run into the scan. Move the camera or change the rig.' : 'The rig runs into the scan here (walls, machines or ceiling). Move it or change its size.');
  }
  drawOptics(); drawFit(); drawSpeed();
  let fitAt = 0; // the fit line follows a drag, a few times a second
  inspLive.push(drawOptics); inspLive.push(drawSpeed); inspLive.push(() => { const now = performance.now(); if (now - fitAt > 250) { fitAt = now; drawFit(); } });
  const custom = shot.body === 'custom';
  const rigEdit = () => { clampToRig(shot); rebuildHelpers(); setupGizmo(); drawOptics(); drawFit(); invalidate(); };
  // A jib's arm length, a pivot height or a crane's longest reach stops where an arm's lens would go through the floor at
  // the playhead (shots.js paramFit); the slider's own value catches up as the drag ends.
  const floorEdit = (k) => { let was = shot.rig.p[k]; return () => { shot.rig.p[k] = SH.paramFit(shot, k, was, shot.rig.p[k], tSec(shot)); was = shot.rig.p[k]; rigEdit(); }; };
  const aimMode = () => (shot.aim.mode === 'target' ? (shot.aim.prop && LK.propById(shot.aim.prop) ? 'prop' : 'target') : 'keys');
  const subjects = () => S().props.filter((x) => !LK.camLoops(shot, x.id));
  const nearestSubject = () => { // whoever sits closest to the middle of the frame
    const pose = IT.poseOf(shot), f = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat); let best = null, bd = -2;
    for (const x of subjects()) { const d = LK.pointOn(x, shot, tSec(shot), 'chest').sub(pose.pos).normalize().dot(f) + (PR.catEntry(x.kind).isPerson ? 0.05 : 0); if (d > bd) { bd = d; best = x; } }
    return best;
  };
  const aimOn = (x, part) => { shot.aim = { mode: 'target', target: LK.pointOn(x, shot, tSec(shot), part || shot.aim.part || 'head').toArray(), prop: x.id, part: part || shot.aim.part || 'head' }; delete shot.tracks.pan; delete shot.tracks.tilt; commit(); refresh(); scheduleThumb(600); };
  const setAim = (mode) => {
    if (mode === aimMode()) return;
    if (mode === 'prop') { const x = nearestSubject(); if (!x) return toast('Place a person or an item first, then the camera can stay on them.'); return aimOn(x); }
    if (mode === 'target') {
      const pose = IT.poseOf(shot); // lock on whatever sits at the focus distance right now
      shot.aim = { mode, target: pose.pos.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat).multiplyScalar(pose.focus)).toArray() };
      delete shot.tracks.pan; delete shot.tracks.tilt;
    } else {
      const a = tiltPanRoll(IT.poseOf(shot).quat.toArray());
      shot.base.pan = SH.nearAngle(a.pan, shot.base.pan); shot.base.tilt = a.tilt; shot.aim.mode = 'keys'; delete shot.aim.prop;
    }
    commit(); refresh();
  };
  return [
    head('Shot', shot),
    h('div', { class: 'grp' },
      looking ? h('div', { class: 'opts' },
        check('Lock framing', () => U.lock, (v) => { U.lock = v; renderFoot(); }, 'While this is on, moving around in the view does not move the camera'),
        S().shots.length > 1 ? check('Show other cameras in this frame', othersOn, setOthers, OTHERS_TIP) : null) : null,
      h('div', { class: 'lensline' }, mmIn, h('span', { class: 'unit' }, 'mm'), fovEl),
      ring.el,
      ro.el,
      h('div', { class: 'f stack' }, h('label', null, 'Frame guides', h('kbd', { title: 'G steps through them' }, 'G')), h('div', { class: 'ctl' }, seg(IT.GUIDES.map((g) => ({ ...g, title: GUIDE_TIPS[g.v] })), () => IT.guideOf(shot), (v) => setGuide(shot, v))))),
    adjustGroup(shot),
    h('div', { class: 'grp' }, h('h4', null, 'Rig'),
      field('Camera on', selectEl(Object.entries(SH.RIGS).map(([v, r]) => ({ v, name: r.name })), shot.rig.type, (v) => changeRig(shot, v))),
      h('p', { class: 'tip', style: { margin: '0 0 6px' } }, rig.note),
      Object.entries(rig.params).filter(([, d]) => !d.show || d.show(shot.rig.p)).map(([k, d]) => d.options
        ? field(d.label, (() => { // a value the list does not have (from an older project) shows as itself, so any real pick changes it
          const known = d.options.some(([v]) => v === shot.rig.p[k]), crane = k === 'model' && shot.rig.type === 'crane';
          const opts = known || crane ? d.options : [['', k === 'model' && shot.rig.type === 'arm' ? `Another arm, ${SH.reachOf(shot.rig.p).toFixed(1)} m reach` : 'Choose'], ...d.options];
          return selectEl(opts.map(([v, name]) => ({ v, name })), known ? shot.rig.p[k] : crane ? 'custom' : '', (v) => { if (v === '') return; shot.rig.p[k] = v; if (d.set) d.set(shot.rig.p, v, shot); clampToRig(shot); commit(); refresh(); });
        })())
        : field(d.label, ...slider(shot.rig.p, k, { min: d.min, max: d.max, step: d.step, fmt: (v) => (d.unit === 'm' ? fmtLen(v) : `${+v.toFixed(1)}${d.unit}`), onset: floorEdit(k) }))),
      !SH.isFree(shot) ? [xyzRow(() => shot.rig.pos, rigEdit, 'Rig stands at'), turnRow('Turn the rig', shot.rig, rigEdit)] : null,
      rig.hgt && rig.hgt[1] < 100 ? h('p', { class: 'tip', style: { margin: '0 0 4px' } }, (() => { const l = SH.heightLimits(shot); return `Lens works from ${fmtLen(l[0])} to ${fmtLen(l[1])} over the floor it is on.`; })()) : null,
      fitEl, speedEl, checkEl,
      field('Aim', seg([{ v: 'keys', name: 'By hand', title: 'The operator pans and tilts the head: key it, or use the quick moves' }, { v: 'target', name: 'Point', title: 'Locked on one point in the location, wherever the camera goes' }, { v: 'prop', name: 'Follow', title: 'The operator keeps someone, or something, in frame as they move' }], aimMode, setAim)),
      aimMode() === 'target' ? h('div', { class: 'btns', style: { marginTop: '2px' } }, btn('Pick the point', () => setTool('aimpick'), 'sm')) : null,
      aimMode() === 'prop' ? [field('Stays on', selectEl(subjects().map((x) => ({ v: x.id, name: x.name })), shot.aim.prop, (v) => aimOn(LK.propById(v)))),
        field('Framed on', seg(LK.PARTS.map(([v, name]) => ({ v, name })), () => shot.aim.part || 'head', (v) => aimOn(LK.propById(shot.aim.prop), v)))] : null,
      SH.isFree(shot) ? field(rig.mount ? 'Mounted on' : 'Travels with', selectEl([{ v: '', name: rig.mount ? 'Choose a vehicle' : 'Nobody' }, ...subjects().filter((x) => !rig.mount || (LK.canMove(x) && !LK.isPerson(x))).map((x) => ({ v: x.id, name: x.name }))], shot.follow && LK.propById(shot.follow.id) ? shot.follow.id : '', (v) => { if (v) shot.follow = { id: v, turn: !!rig.mount }; else delete shot.follow; commit(); refresh(); scheduleThumb(600); })) : null,
      SH.isFree(shot) && shot.follow && LK.propById(shot.follow.id) ? h('p', { class: 'tip' }, rig.mount ? `The camera is fixed to ${LK.propById(shot.follow.id).name}: it goes where it goes and turns when it turns. Give the vehicle a path and the shot drives itself.` : `The camera keeps its distance from ${LK.propById(shot.follow.id).name} as they go. Your own keyframes add on top.`) : null,
      shot.rig.type === 'free' && SH.moves(shot) ? h('div', { class: 'btns' }, btn('Lay track under the move', () => layTrack(shot), 'sm')) : null,
      !SH.isFree(shot) && !looking ? h('p', { class: 'tip' }, 'Drag the arrows in the view to place the rig: the camera rides on it. Snap to ground, over the view, keeps it on the floor as it moves.') : null),
    h('div', { class: 'grp' }, h('h4', null, 'Focus'),
      field('Focus on', selectEl([{ v: '', name: 'Set by hand' }, ...subjects().map((x) => ({ v: x.id, name: `Hold on ${x.name}` }))], shot.focusOn && LK.propById(shot.focusOn) ? shot.focusOn : '', (v) => { if (v) { shot.focusOn = v; } else { const d = IT.poseOf(shot).focus; delete shot.focusOn; if (!SH.keysOf(shot, 'focus').length) shot.base.focus = +d.toFixed(2); } commit(); refresh(); scheduleThumb(600); })),
      h('div', { class: 'focusline' }, focusBar, btn('Pick in frame', () => { if (!looking) enterLook(shot.id); setTool('focus'); }, 'sm', 'Then click the subject in the view. Double-clicking the subject does the same.')),
      field('T-stop', numSelect(D.TSTOPS, () => shot.tstop, (v) => { shot.tstop = v; live(); done(); renderRight(); scheduleThumb(); }, (v) => `T${v}`)),
      dofRo.el,
      h('div', { style: { marginTop: '8px' } }, check('Show depth of field in the frame', () => shot.dof, (v) => { shot.dof = v; done(); invalidate(); scheduleThumb(); renderRight(); })),
      shot.dof ? h('p', { class: 'tip' }, 'Only the scan goes soft. Stand-ins and kit stay sharp: check them against the near and far distances above.') : null),
    h('div', { class: 'grp' }, h('h4', null, 'Camera'),
      shot.ownCam ? null : h('p', { class: 'tip keep camline' }, 'Project camera: ', h('b', null, camName(projCam())), ' ',
        h('button', { class: 'linkbtn', title: 'The project camera is set with nothing selected, at the top of the panel', onclick: () => { ui.fold['Project camera'] = false; saveUi(); select(null); } }, 'Change')),
      h('div', { class: 'opts' }, check('Use a different camera for this shot', () => !!shot.ownCam, (v) => { if (v) shot.ownCam = true; else { delete shot.ownCam; Object.assign(shot, projCam()); delete A.T[shot.id]; } live(); commit(); refresh(); scheduleThumb(); }, 'This shot keeps its own body, frame and squeeze when the project camera changes')),
      shot.ownCam ? [
        field('Body', bodySelect(shot.body, (v) => { shot.body = v; live(); done(); renderRight(); scheduleThumb(); })),
        custom ? field('Sensor', num(shot, 'sw', { min: 4, max: 80, step: 0.01 }), h('span', { class: 'unit' }, '×'), num(shot, 'sh', { min: 3, max: 60, step: 0.01 }), h('span', { class: 'unit' }, 'mm')) : null,
        field('Frame', frameSelect(() => shot.aspect, (v) => { shot.aspect = v; live(); done(); renderRight(); scheduleThumb(); })),
        field('Squeeze', squeezeSelect(() => shot.squeeze, (v) => { shot.squeeze = v; live(); done(); renderRight(); scheduleThumb(); })),
        h('div', { class: 'btns', style: { marginTop: '6px' } }, btn('Make this the project camera', () => makeProjectCam(shot), 'sm', 'Every shot that follows the project camera changes to this one. Shots with a camera of their own keep it')),
      ] : null,
      h('div', { class: 'opts' }, check('Fisheye lens: bend straight lines', () => IT.fisheyeOf(shot), (v) => { shot.fisheye = v; commit(); invalidate(); renderRight(); scheduleThumb(); }, 'A fisheye bows straight lines toward the edges of the frame. On by itself for a shot tagged Fisheye Lens')),
      field('Dutch roll', rollKb, rollIn, rollVal),
      (() => { const t = h('p', { class: 'tip keep' }), d = () => { const s = SH.rollNote(shot); if (t.textContent !== s) t.textContent = s; t.hidden = !s; }; d(); inspLive.push(d); return t; })()), // a head that cannot roll says so
    h('div', { class: 'grp' }, h('h4', null, 'Techniques'),
      (() => { const r = shotReading(shot, { ...IT.poseOf(shot), t: tSec(shot) }); return r ? h('p', { class: 'tip', style: { margin: '0 0 6px' } }, `Reads as ${PB.readLine(r)} on ${r.on}.`) : null; })(),
      (shot.tech || []).length ? h('div', { class: 'chips' }, shot.tech.map((id) => h('span', { class: 'chip' }, h('button', { class: 'chip-n', title: 'Open in the playbook', onclick: () => playbookMenu(id) }, techName(id)), h('button', { class: 'chip-x', title: 'Remove the tag', onclick: () => { shot.tech = shot.tech.filter((x) => x !== id); commit(); refresh(); } }, '×')))) : h('p', { class: 'tip', style: { margin: '0 0 6px' } }, 'None tagged. Tags are carried into the shot list.'),
      h('div', { class: 'btns', style: { marginTop: '6px' } }, btn('Open the playbook', () => playbookMenu(), 'sm'), (() => { // the matching shot of the person they are talking to
        if (!PB.matchOn) return null;
        const pose = IT.poseOf(shot), a = pose && subjectOf(shot, { ...pose, t: tSec(shot) }), b = a && nearestOther(a);
        return b ? btn(`Reverse on ${b.name}`, () => matchShot(shot, a, b), 'sm', `The matching shot of ${b.name}: the same size, lens and height as this one on ${a.name}, from the same side of the line, so their eyelines meet`) : null;
      })())),
    store.server && (store.rev || store.review) ? reviewGroup(shot) : null,
    h('div', { class: 'grp', 'data-open': shot.notes ? '1' : null }, h('h4', null, 'Notes for this shot'), text(shot, 'notes', { area: true, placeholder: 'Blocking, rigging, lens swaps, time of day' })),
    footButtons(btn('Measure from here', () => measFrom('shot', shot.id), '', 'How far it is to another person, thing or camera: click the other one'), btn('Duplicate', () => duplicateSel(), '', 'Duplicate (Ctrl+D)')),
  ];
}
// A quick move keys from the playhead to the end of the shot, then plays it.
function runPreset(shot, p, amount) {
  const t0 = SH.applyPreset(shot, p.id, amount, tSec(shot));
  if (t0 == null) return toast(p.id === 'dzIn' ? 'Too close to the subject for a dolly zoom. Focus on something further away first.' : `${p.name} cannot move any further here.`, 5000);
  U.keySel = null; U.seqGuard = performance.now(); commit(); refresh();
  U.t = t0 / shot.dur; U.playing = true; renderSeq();
}
function quickMenu(anchor, shot) {
  menu(anchor, (m) => {
    for (const p of SH.presetsFor(shot, tSec(shot))) {
      const inp = p.unit ? h('input', { type: 'number', value: p.def, step: p.unit === 'm' ? 0.5 : p.unit === '×' ? 0.5 : 5, min: p.unit === '×' ? 1 : null, style: { width: '58px' }, onclick: (e) => e.stopPropagation(), onkeydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') go(); } }) : null;
      const go = () => { closeMenu(); runPreset(shot, p, inp ? parseFloat(inp.value) || p.def : 0); };
      m.append(h('div', { class: 'mrow' }, h('button', { style: { flex: 1 }, title: p.tip || null, onclick: go }, p.name), inp, h('span', { class: 'unit', style: { width: '22px' } }, p.unit)));
    }
  });
}
function propPanel(pr) {
  const c = PR.catEntry(pr.kind);
  const dims = h('div', { class: 'readout', style: { marginTop: 0 } }), fitEl = h('p', { class: 'tip' });
  const drawDims = () => {
    const sz = IT.propSize(pr.id); if (!sz) return;
    dims.replaceChildren(h('div', null, h('b', null, fmtLen(sz.x)), h('span', null, 'wide')), h('div', null, h('b', null, fmtLen(sz.z)), h('span', null, 'deep')), h('div', null, h('b', null, fmtLen(sz.y)), h('span', null, 'high')));
    const fit = IT.fitCheck(pr);
    fitEl.className = 'tip ' + (fit ? (fit.clear ? 'ok' : 'bad') : '');
    fitEl.textContent = !fit ? 'Fit check needs a loaded scan.' : fit.clear ? 'Fits: nothing in the scan is inside this item.' : 'Does not fit here: it runs into the scan (walls, machines or ceiling). Move it or change its size.';
  };
  const reb = () => { rebuildHelpers(); drawDims(); };
  drawDims();
  inspLive.push(drawDims);
  const ctl = (k, d) => {
    if (d.options) return field(d.label, selectEl(d.options.map(([v, name]) => ({ v, name })), (d.legacy && d.legacy[pr.p[k]]) || pr.p[k], (v) => { pr.p[k] = typeof d.def === 'number' ? Number(v) : v; commit(); refresh(); }));
    if (d.bool) return h('div', { style: { margin: '4px 0' } }, check(d.label, () => !!pr.p[k], (v) => { pr.p[k] = v; commit(); refresh(); }));
    if (d.color) {
      const i = h('input', { type: 'color', value: pr.p[k] || d.def, oninput: () => { pr.p[k] = i.value; live(); }, onchange: () => { done(); refresh(); } });
      return field(d.label, i, h('div', { class: 'sw' }, (d.swatches || []).map((c) => h('button', { style: { background: c }, title: c, class: (pr.p[k] || d.def) === c ? 'on' : '', onclick: () => { pr.p[k] = c; commit(); refresh(); } }))));
    }
    return field(d.label, ...slider(pr.p, k, { min: d.min, max: d.max, step: d.step, fmt: (v) => d.unit === 'm' ? fmtLen(v) : `${+v.toFixed(2)}${d.unit}`, onset: reb }));
  };
  const isTrack = pr.kind === 'track';
  // A Type list the card already decides is not shown (fixed). A person's colour leads; trousers, skin, hair and build are under More.
  const params = Object.entries(c.params || {}).filter(([, d]) => !d.fixed), more = c.isPerson ? params.filter(([k]) => PR.MORE.has(k)) : [];
  const role = pr.p.role || (pr.p.character ? 'person' : 'set');
  const setRole = (v) => { pr.p.role = v; pr.p.yaw = PR.autoFront(pr.p.asset, v); pr.p.back = false; if (v === 'person') castAs(pr); else delete pr.p.character; rebuildHelpers(); commit(); refresh(); };
  return [
    head(c.isPerson ? 'Person' : LIB_NAMES[c.group] || c.group, pr),
    h('div', { class: 'grp' }, dims, fitEl, c.note ? h('p', { class: 'tip' }, `${c.note}.`) : null),
    params.length ? h('div', { class: 'grp' }, h('h4', null, c.isPerson ? 'Body' : 'Setup'), params.filter((x) => !more.includes(x)).map(([k, d]) => ctl(k, d)),
      c.isPerson && pr.p.pose === 'sit' ? h('p', { class: 'tip' }, `Seated: eyes about ${fmtLen(PR.eyeHeight(pr.p))} up, on a seat about ${fmtLen((pr.p.height || 1.72) * 0.26)} high.`) : null,
      more.length ? moreFold('Person more', more.map(([k, d]) => ctl(k, d))) : null,
      isTrack ? h('p', { class: 'tip' }, `${Math.ceil(pr.p.length / 2.44)} × 8 ft sections cover this run.`) : null) : null,
    // Your own model: what it is was asked on import, and its front worked out from that. Turn round fixes one that is wrong.
    pr.kind === 'model' ? h('div', { class: 'grp' }, h('h4', null, 'Your model'),
      field('It is', seg([{ v: 'person', name: 'Person' }, { v: 'vehicle', name: 'Vehicle' }, { v: 'set', name: 'Set piece' }], () => role, setRole)),
      field('Front', btn('Turn round', () => { pr.p.back = !pr.p.back; rebuildHelpers(); commit(); refresh(); }, 'sm', 'If it faces the wrong way, turn it round: paths and shots go by its front')),
      h('p', { class: 'tip', style: { margin: '0 0 6px' } }, role === 'person' ? 'A person can be chosen in the Playbook, and shots can aim at it, focus on it and travel with it.' : role === 'vehicle' ? 'A vehicle can drive a path nose first, and carry anyone tied to it.' : 'A set piece stays where you put it.'),
      role === 'person' ? shotChips(pr) : null) : null,
    c.isPerson ? h('div', { class: 'grp' }, h('h4', null, 'Character'), shotChips(pr)) : null,
    PB.isVehicle(pr, PR) ? carChips(pr) : null,
    LK.canMove(pr) ? walkGroup(pr) : null,
    linkGroup(pr),
    h('div', { class: 'grp' }, h('h4', null, 'Position'),
      xyzRow(() => pr.pos, () => { setupGizmo(); reb(); }),
      IT.onWalk(pr) ? h('p', { class: 'tip', style: { margin: '0 0 6px' } }, pr.link && !WK.walkFor(pr, activeShot()) ? 'Being carried along right now. The position below is where it starts from: go to the start of the shot to move it.' : 'On a path in this shot. Edit the path to change where it goes; the position below is where it stands in shots without one.') : null,
      turnRow('Facing', pr, () => { setupGizmo(); reb(); }),
      (() => { // height is read off the floor under it, whichever level that is
        const under = () => (RT.size ? VW.groundBelow(V3(pr.pos).add(new THREE.Vector3(0, 0.7, 0))) : null), floor = under(); let g0 = floor == null ? 0 : floor;
        const lift = { get v() { return pr.pos[1] - g0; }, set v(x) { pr.pos[1] = +(g0 + x).toFixed(3); } }, box = num(lift, 'v', { min: -50, max: 200, step: 0.05, onset: () => { setupGizmo(); reb(); } });
        const drop = floor != null ? btn('Drop to ground', dropGround, 'sm', `Put it down on the ground under it${activeShot() ? '' : ' (End)'}`) : null; const see = () => { if (floor != null) { const g = under(); if (g != null) g0 = g; } if (document.activeElement !== box) box.value = +lift.v.toFixed(2); if (drop) drop.disabled = Math.abs(lift.v) < 0.005; };
        see(); inspLive.push(see);
        return field(floor == null ? 'Height' : 'Off the ground', box, h('span', { class: 'unit' }, 'm'), drop);
      })(),
      h('p', { class: 'tip' }, 'Drag the arrows in the view, or type here. It goes exactly where you put it: turn on Snap to ground, over the view, to keep it on the floor as it moves.')),
    footButtons(btn('Go to', goToSel, '', 'Fly the view to it'), btn('Measure from here', () => measFrom('prop', pr.id), '', 'How far it is to another person, thing or camera: click the other one'), btn('Duplicate', () => duplicateSel(), '', 'Duplicate (Ctrl+D)')),
  ];
}
// One click, one shot: the same build as the Playbook's, on this person, with the nearest other person (within 8 m) as the second one.
function nearestOther(pr) {
  let best = null, bd = 8;
  for (const o of people()) { if (o.id === pr.id) continue; const d = V3(o.pos).distanceTo(V3(pr.pos)); if (d < bd) { bd = d; best = o; } }
  return best;
}
function shootOn(pr, id) {
  if (!PB.buildable(id)) return;
  const turn = pbTurn, other = nearestOther(pr);
  pbWho = pr.id; pbNew = false; pbWith = other ? other.id : ''; pbAdjFor = null; pbTurn = false; // they are not turned round for a one-click shot
  if (PB.needsCar(id)) pbCar = ''; // the car they sit in
  try { return playbookBuild(id); } finally { pbTurn = turn; }
}
function matchShot(shot, a, b) {
  return afterPreview(() => {
    if (!RT.size) return;
    let made;
    try { made = PB.matchOn(shot, a, b, pbEnv(a)); } catch (err) { console.error(err); undoSoft(); return toast(`Could not build the reverse on ${b.name} here.`, 5000); }
    if (!made || !made.shots.length) { commit(); refresh(); return toast(`No clear spot for the reverse on ${b.name}. Try moving them apart a little.`, 6000); }
    ownIfOther(made.shots); // the reverse of a shot with a camera of its own is on that camera too
    U.keySel = null; commit(); refresh();
    enterLook(made.shots[0].id);
    toast(`Reverse on ${b.name}: the same size and lens as ${shot.name}, from the same side of the line.${made.blocked ? ` Something in the scan sits between the lens and ${b.name}: try moving the camera.` : ''}`, 6500);
    return made;
  });
}
function shotChips(pr) {
  const other = nearestOther(pr), walks = WK.walksOf(pr).length > 0;
  const car = pr.link && pr.link.t === 'prop' ? LK.propById(pr.link.id) : null, inCar = !!car && PB.isVehicle(car, PR); // sitting in a car: its coverage too
  const list = [
    inCar ? ['car-interior', `Cover the car scene in ${car.name}`] : null,
    ['wide-shot', 'Wide'], ['full-shot', 'Full'], ['medium-shot', 'Medium'], ['medium-close-up', 'Medium close'], ['close-up', 'Close-up'],
    other ? ['over-the-shoulder', `Over ${other.name}'s shoulder`] : null, other ? ['two-shot', `Two-shot with ${other.name}`] : null,
    ['low-angle', 'Low angle'], ['high-angle', 'High angle'], ['dolly-in', 'Push in'], walks ? ['tracking-shot', 'Track alongside'] : null, walks ? ['steadicam', 'Steadicam with them'] : null,
  ].filter((x) => x && PB.buildable(x[0]));
  const cover = other && PB.buildable('cover-two') ? 'cover-two' : PB.buildable('cover-one') ? 'cover-one' : null;
  return h('div', { class: 'shoot' },
    h('div', { class: 'lbl' }, `Shoot ${pr.name}`),
    h('div', { class: 'chips' }, list.map(([id, name]) => h('button', { class: 'pb-chip', title: `${techName(id)}: built on the right rig and saved as a camera. You see it straight away.`, onclick: () => shootOn(pr, id) }, name))),
    h('div', { class: 'btns', style: { marginTop: '8px' } },
      cover ? btn(other ? `Cover the scene with ${other.name}` : 'Cover the scene', () => shootOn(pr, cover), 'pri sm', other ? 'A master, both overs, both singles and an insert, all on one side of the line' : 'A wide, a medium, a medium close-up, a close-up and an insert') : null,
      btn('More in the Playbook', () => { pbWho = pr.id; pbNew = false; playbookMenu(); }, 'sm', 'All the techniques, with pictures of each before you build')));
}
// A vehicle's own buttons: the car techniques built on it in one click, as a person has theirs.
function carChips(v) {
  const ids = ['car-interior', 'camera-car'].filter((id) => PB.buildable(id));
  if (!ids.length) return null;
  const go = (id) => { pbCar = v.id; pbAdjFor = null; return playbookBuild(id); };
  return h('div', { class: 'grp' }, h('h4', null, 'Shoot this vehicle'),
    h('div', { class: 'shoot' }, h('div', { class: 'chips' }, ids.map((id) => h('button', { class: 'pb-chip', title: `${techName(id)}: ${PB.tech(id).line} Built on ${v.name} and saved as cameras.`, onclick: () => go(id) }, techName(id)))),
      h('div', { class: 'btns', style: { marginTop: '8px' } }, btn('More in the Playbook', () => { pbCar = v.id; playbookMenu(); }, 'sm', 'All the techniques, with pictures of each before you build'))));
}
// ---------- people on the move ----------
const editWalk = () => { const pe = U.pathEdit, pr = pe && find('prop', pe.prop), w = pr && WK.walksOf(pr).find((x) => x.id === pe.walk); return w ? { pr, w } : null; };
function floorPoint(p) { const g = VW.floorAt(p.x, p.z, p.y + 0.7); return [p.x, g != null && Math.abs(g - p.y) < 0.6 ? g : p.y, p.z].map((v) => +v.toFixed(3)); }
function startWalk(pr) {
  if (!RT.size) return toast('Load the scan first.');
  if (U.tool === 'path') setTool('select'); // a path still being drawn is finished first
  const shot = activeShot(), at = IT.livePos(pr);
  if (!pr.walks) pr.walks = [];
  const w = { id: uid(), shot: shot && !pr.walks.some((x) => x.shot === shot.id) ? shot.id : 'all', clock: 'shot', pts: [[at.x, at.y, at.z].map((v) => +v.toFixed(3))], start: shot ? +SH.snapT(tSec(shot)).toFixed(4) : 0, speed: 1.4 };
  pr.walks.push(w);
  U.pathEdit = { prop: pr.id, walk: w.id }; setTool('path'); refresh();
}
function editPath(pr, w) { if (U.tool === 'path') setTool('select'); U.pathEdit = { prop: pr.id, walk: w.id }; setTool('path'); refresh(); }
function finishPath() {
  const e = editWalk(); U.pathEdit = null;
  if (e && e.w.pts.length < 2) { e.pr.walks = e.pr.walks.filter((x) => x !== e.w); toast(`A ${PR.catEntry(e.pr.kind).isPerson ? 'walk' : 'path'} needs at least two points. Nothing was added.`, 4000); }
  commit(); refresh();
}
function previewWalk(pr, w) { U.walkPrev = { prop: pr.id, walk: w.id, t: -0.4 }; invalidate(); }
// ---------- who travels with whom ----------
function linkGroup(pr) {
  const c = PR.catEntry(pr.kind), L = pr.link, who = c.isPerson ? 'They' : 'It';
  const opts = [{ v: '', name: 'Nothing' },
    ...S().shots.filter((x) => !LK.loops(pr, 'shot', x.id)).map((x) => ({ v: 'shot:' + x.id, name: `Camera: ${x.name}` })),
    ...S().props.filter((x) => x.id !== pr.id && !LK.loops(pr, 'prop', x.id)).map((x) => ({ v: 'prop:' + x.id, name: x.name }))];
  const set = (v) => {
    if (!v) delete pr.link;
    else { // sensible defaults: turns with a person or a vehicle, not with a panning camera; a person faces the way they go, and a rider in a vehicle the way they sat
      const i = v.indexOf(':'), t = v.slice(0, i), id = v.slice(i + 1), to = t === 'prop' ? LK.propById(id) : null, rider = !!(to && !LK.isChar(to) && LK.canMove(to));
      pr.link = { t, id, turn: t === 'prop', face: c.isPerson && !rider ? 'move' : 'keep' }; if (t === 'shot' && !lookShot()) { U.keepShot = id; U.t = 0; }
    }
    commit(); refresh();
  };
  const par = L && LK.parentOf(pr), kids = LK.childrenOf('prop', pr.id);
  const upd = () => { rebuildHelpers(); invalidate(); };
  return h('div', { class: 'grp' }, h('h4', null, 'Moves with'),
    field('Follows', selectEl(opts, par ? L.t + ':' + L.id : '', set)),
    par ? [
      // It always rides the floor. The rest has sensible defaults when the link is made, so it sits under More.
      moreFold('Link more', [
        h('div', { style: { margin: '4px 0' } }, check(L.t === 'shot' ? 'Swings round as the camera pans' : 'Turns when it turns', () => L.turn !== false, (v) => { L.turn = v; commit(); upd(); })),
        c.isPerson ? field('Faces', seg([{ v: 'keep', name: 'As placed' }, { v: 'move', name: 'Ahead', title: 'The way they are going' }, { v: 'parent', name: L.t === 'shot' ? 'Camera' : par.name.slice(0, 10), title: 'Always turned to what they follow' }], () => L.face || 'keep', (v) => { L.face = v; commit(); upd(); })) : null,
        c.isPerson ? h('div', { style: { margin: '4px 0' } }, check('Walks while moving', () => L.stride !== false, (v) => { L.stride = v; commit(); upd(); })) : null]),
      h('p', { class: 'tip' }, L.t === 'shot'
        ? `${who} keep the place you gave them at the start of ${par.name}, then hold that distance from the lens through the move. In other shots they stand where placed.`
        : `${who} keep the place you gave them beside ${par.name} and go wherever ${par.name} goes: a walk, a drive, or something it follows in turn.`),
    ] : h('p', { class: 'tip' }, `Tie ${c.isPerson ? 'this person' : 'this'} to a camera or to someone else and ${who.toLowerCase()} travel${c.isPerson ? '' : 's'} with it, keeping the same distance. A tracking shot, a group walking together, riders in a car.`),
    kids.length ? h('p', { class: 'tip' }, `Carries: ${kids.map((x) => x.name).join(', ')}.`) : null);
}
const VPACES = [['crawl', 'Walking pace, 5 km/h', 1.4], ['slow', 'Slow, 15 km/h', 4.2], ['town', 'Town, 30 km/h', 8.3], ['road', 'Road, 50 km/h', 13.9], ['fast', 'Fast, 80 km/h', 22.2]];
// One Pace menu, in the walk card and on the timeline row: the usual paces by name, and Custom, which shows the speed
// to type (m/s for people, km/h for vehicles). A speed set by dragging the bar's end that is none of the paces is Custom.
const paceCustom = new Set(); // walks with Custom picked while their speed is still one of the paces
function paceCtl(pr, w, compact) {
  const veh = !PR.catEntry(pr.kind).isPerson, PL = veh ? VPACES : WK.PACES, top = veh ? 30 : 9, k = veh ? 3.6 : 1, unit = veh ? 'km/h' : 'm/s';
  const preset = PL.find((x) => Math.abs(x[2] - w.speed) < 1e-6), custom = !preset || paceCustom.has(w.id);
  const opts = [...PL.map(([, name, v]) => ({ v: String(v), name: compact ? name.replace(/,.*$/, '') : veh ? name : `${name}, ${v} m/s` })), { v: 'custom', name: 'Custom' }];
  const sel = selectEl(opts, custom ? 'custom' : String(preset[2]), (v) => { if (v === 'custom') { paceCustom.add(w.id); renderRight(); renderSeq(); return; } paceCustom.delete(w.id); w.speed = Number(v); commit(); refresh(); });
  sel.title = veh ? 'How fast it drives' : 'How fast they go';
  if (!custom) return compact ? h('span', { class: 'seq-pace' }, sel) : sel;
  const box = h('input', { type: 'number', class: compact ? 'seq-v' : null, step: veh ? 1 : 0.1, min: +(0.2 * k).toFixed(1), max: top * k, value: +(w.speed * k).toFixed(veh ? 0 : 2), title: `Speed in ${unit}` });
  box.addEventListener('change', () => { const v = parseFloat(box.value); if (Number.isFinite(v)) { w.speed = +clamp(v / k, 0.2, top).toFixed(3); commit(); refresh(); } else box.value = +(w.speed * k).toFixed(veh ? 0 : 2); });
  return compact ? h('span', { class: 'seq-pace' }, sel, box) : [sel, box, h('span', { class: 'unit' }, unit)];
}
function walkGroup(pr) {
  const veh = !PR.catEntry(pr.kind).isPerson;
  const ws = WK.walksOf(pr), shotNow = activeShot(), inUse = WK.walkFor(pr, shotNow);
  const shotOpts = [{ v: 'all', name: 'Every shot' }, ...S().shots.map((s) => ({ v: s.id, name: s.name }))];
  const cards = ws.map((w) => {
    const info = h('p', { class: 'tip', style: { margin: '2px 0 0' } }), clearEl = h('p', { class: 'tip', style: { margin: '2px 0 0' } });
    const drawInfo = () => {
      const p = WK.pathOf(w); info.textContent = p ? `${fmtLen(p.L)} along the floor. Sets off at ${w.start.toFixed(1)} s, on the mark at ${(w.start + WK.walkTime(w, p.L)).toFixed(1)} s.` : 'No path yet. Click the floor to lay it out.';
      const c = p && RT.size ? WK.pathClear(w, pr.p.height) : null;
      clearEl.hidden = !c; if (c) { clearEl.className = 'tip ' + (c.clear ? 'ok' : 'bad'); clearEl.textContent = c.clear ? 'The route is clear of the scan.' : `The route runs into the scan about ${fmtLen(c.at, undefined, 1)} along. Move a point to go around.`; }
    };
    drawInfo(); inspLive.push(drawInfo);
    const editing = U.tool === 'path' && U.pathEdit && U.pathEdit.walk === w.id;
    const edit = () => { rebuildHelpers(); renderSeq(); };
    // Preview and Reverse are also in the "…" menu, for a tidy row; the buttons stay, as many people work from buttons.
    const moreMenu = h('button', { class: 'btn sm more-dots', title: 'More: preview, reverse', 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, (m) => {
      mitem(m, veh ? 'Preview the drive' : 'Preview the walk', () => previewWalk(pr, w), 'play');
      mitem(m, 'Reverse the path', () => { w.pts.reverse(); commit(); refresh(); });
    }) }, icon('more'));
    return h('div', { class: 'walk' + (w === inUse ? ' live' : ''), 'data-id': w.id },
      field('Plays in', selectEl(shotOpts, w.shot, (v) => { w.shot = v; commit(); refresh(); })),
      // the clock only matters when the walk plays in more than one shot
      w.shot === 'all' && S().shots.length > 1 ? field('Clock', seg([{ v: 'shot', name: 'Restarts each shot' }, { v: 'cut', name: 'Runs through the cut' }], () => w.clock || 'shot', (v) => { w.clock = v; commit(); refresh(); })) : null,
      field('Pace', paceCtl(pr, w)),
      field('Sets off at', num(w, 'start', { min: 0, max: 3600, step: 0.1, onset: edit }), h('span', { class: 'unit' }, 's')),
      veh ? null : field('Ends facing', seg([{ v: 'path', name: 'Ahead', title: 'Stops facing the way they walked' }, { v: 'cam', name: 'Camera', title: 'Turns to the lens as they land on the mark' }], () => w.face || 'path', (v) => { w.face = v; commit(); rebuildHelpers(); invalidate(); })),
      info, clearEl,
      h('div', { class: 'btns' }, btn(editing ? 'Done' : 'Edit path', () => (editing ? setTool('select') : editPath(pr, w)), 'sm' + (editing ? ' on' : '')), btn('Preview', () => previewWalk(pr, w), 'sm'),
        btn('Reverse', () => { w.pts.reverse(); commit(); refresh(); }, 'sm'), btn('Remove', () => { if (editing) { U.pathEdit = null; setTool('select'); } pr.walks = pr.walks.filter((x) => x !== w); commit(); refresh(); }, 'sm danger'), moreMenu));
  });
  return h('div', { class: 'grp' }, h('h4', null, veh ? 'Path' : 'Walk'), cards,
    h('div', { class: 'btns', style: { marginTop: cards.length ? '8px' : 0 } }, btn(ws.length ? (veh ? 'Add another path' : 'Add another walk') : (veh ? 'Draw a path on the floor' : 'Draw a walk on the floor'), () => startWalk(pr), 'sm')),
    h('p', { class: 'tip' }, ws.length ? `Each ${veh ? 'path' : 'walk'} plays in one shot, or in every shot. Its bar sits in the shot timeline under the camera rows: drag it to retime, drag its end to change the pace.` : veh ? 'Click the floor point by point. It follows the line during the shot and stops on the last point. Anyone tied to it rides along.' : 'Click the floor point by point. They walk the line during the shot and stop on the last point, their mark.'));
}
// Dragging a point of the path being edited: it slides along the floor under the pointer.
function pathGrab(e) {
  if (U.tool !== 'path' || !e) return false;
  const ed = editWalk(); if (!ed) return false;
  const w = ed.w, r = canvas.getBoundingClientRect(), v = new THREE.Vector3();
  let best = -1, bd = 14;
  w.pts.forEach((q, i) => { v.set(q[0], q[1], q[2]).project(cam); if (v.z > 1) return; const d = Math.hypot(r.left + (v.x * 0.5 + 0.5) * r.width - e.clientX, r.top + (-v.y * 0.5 + 0.5) * r.height - e.clientY); if (d < bd) { bd = d; best = i; } });
  if (best < 0) return false;
  const redraw = () => { rebuildHelpers(); for (const f of inspLive) f(); renderSeq(); };
  if (e.button === 2) { if (w.pts.length > 2) { w.pts.splice(best, 1); commit(); redraw(); } return true; }
  if (e.button !== 0) return false;
  canvas.setPointerCapture(e.pointerId);
  const y0 = w.pts[best][1];
  const mv = (ev) => {
    const ndc = new THREE.Vector3(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(cam), dir = ndc.sub(cam.position).normalize();
    if (Math.abs(dir.y) < 1e-4) return;
    const k = (y0 - cam.position.y) / dir.y; if (k <= 0 || k > 500) return;
    w.pts[best] = floorPoint(cam.position.clone().addScaledVector(dir, k)); redraw();
  };
  const up = () => { canvas.removeEventListener('pointermove', mv); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); commit(); redraw(); };
  canvas.addEventListener('pointermove', mv); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  return true;
}

function notePanel(n) {
  return [
    head('Note', n, 'title'),
    h('div', { class: 'grp' },
      field('Department', selectEl(D.NOTE_CATS.map((c) => ({ v: c.id, name: c.name })), n.cat, (v) => { n.cat = v; U.lastCat = v; commit(); refresh(); })),
      h('div', { class: 'f col' }, text(n, 'text', { area: true, placeholder: 'What the crew needs to know about this spot' })),
      h('p', { class: 'tip' }, 'Notes show in the view, on the floor plan and in the shot list.')),
    footButtons(btn('Go to', goToSel, '', 'Fly the view to it'), btn('Duplicate', () => duplicateSel(), '', 'Duplicate (Ctrl+D)')),
  ];
}
function measurePanel(m) {
  const kind = MS.kindOf(m), big = h('b'), flat = kind === 'line' || kind === 'gap', ro = flat ? figures('along floor', 'rise', 'angle') : kind === 'path' ? figures('length', m.closed ? 'area' : 'end to end', 'climb') : null, note = h('p', { class: 'tip', style: { margin: '8px 0 0' } }), legs = h('div', { class: 'legs' }), ends = h('div');
  const draw = () => {
    const r = MS.read(m), t = MS.headline(r); if (big.textContent !== t) big.textContent = t;
    if (flat) { ro.set(0, fmtLen(r.level)); ro.set(1, fmtLen(Math.abs(r.rise))); ro.word(1, r.rise < -0.005 ? 'down' : r.rise > 0.005 ? 'up' : 'rise'); ro.set(2, MS.fmtAngle(r.angle).split(' ')[0]); }
    if (kind === 'path') { ro.set(0, fmtLen(r.total)); ro.set(1, r.closed ? MS.fmtArea(r.area) : fmtLen(r.ahead)); ro.set(2, fmtLen(r.climb)); const w = r.legs.map((v, i) => `${i + 1}  ${fmtLen(v)}`).join('|'); if (legs.dataset.w !== w) { legs.dataset.w = w; legs.replaceChildren(...r.legs.map((v, i) => h('span', null, h('i', null, i + 1), fmtLen(v)))); } }
    const s = kind === 'line' ? MS.slopeWord(r) : kind === 'gap' ? (r.touch ? 'They touch, or one is in the other.' : MS.isRough(m) ? 'One of them is very detailed, so this is to the box round it.' : '') : kind === 'height' ? 'Straight up from the floor.' : ''; if (note.textContent !== s) note.textContent = s; note.hidden = !s;
  };
  draw(); draw.quick = true; inspLive.push(draw);
  if (kind === 'line') for (const [k, word] of [['a', 'From'], ['b', 'To']]) { const on = MS.holds(m, k); if (on) ends.append(field(word, h('span', { class: 'holds' }, find(on.t, on.id).name), btn('Let go', () => { m[k] = MS.endAt(m, k).toArray(); delete m.on[k]; if (!m.on.a && !m.on.b) delete m.on; commit(); refresh(); }, 'sm', 'This end stays where it is now, and no longer goes with them'))); }
  if (kind === 'gap') {
    ends.append(h('div', { class: 'gapby' }, seg(MS.BY, () => m.by, (v) => { m.by = MD.by = ui.measBy = v; saveUi(); MS.settle(m); commit(); refresh(); })));
    for (const [k, word, o] of [['a', 'From', 'b'], ['b', 'To', 'a']]) ends.append(field(word, selectEl([
      ...S().props.map((p) => ({ v: 'prop:' + p.id, name: p.name, g: PR.catEntry(p.kind).isPerson ? 'People' : 'Things' })), ...S().shots.map((s) => ({ v: 'shot:' + s.id, name: s.name, g: 'Cameras' })),
    ].filter((x) => x.v !== `${m.on[o].t}:${m.on[o].id}`), `${m.on[k].t}:${m.on[k].id}`, (v) => { const auto = m.name.startsWith(MS.pairName(m)), i = v.indexOf(':'); m.on[k] = { t: v.slice(0, i), id: v.slice(i + 1) }; MS.settle(m); if (auto) m.name = measName(m); commit(); refresh(); })));
  }
  return [
    head(MS.kindInfo(kind).name === 'Path' && m.closed ? 'Area' : MS.kindInfo(kind).name, m),
    h('div', { class: 'grp' },
      h('div', { class: 'bignum' }, big, btn([icon('copy'), 'Copy'], () => measCopy([m]), 'sm', 'Copy it in words, to paste in a message')),
      ro ? ro.el : null, kind === 'path' ? legs : null, note, ends,
      kind === 'path' && m.pts && m.pts.length > 2 ? h('div', { class: 'opts' }, check('Back to the start, for the area inside', () => !!m.closed, (v) => { if (v) m.closed = true; else delete m.closed; commit(); refresh(); })) : null,
      h('div', { class: 'opts' }, check('Show it in the view', () => !m.hidden, (v) => { if (v) delete m.hidden; else m.hidden = true; commit(); renderLeft(); invalidate(); })),
      h('p', { class: 'tip keep' }, `${kind === 'gap' ? 'It follows them wherever they go. Pick another here, or drag an end onto it in the view' : `Drag ${kind === 'path' ? 'its points' : 'its ends'} in the view to change it${kind === 'line' ? '. An end put on someone goes where they go' : ''}`}. Accuracy follows the scan: check critical clearances on site.`)),
    footButtons(btn('Measure another', () => setTool('measure'), '', 'Measure (M)'), btn('Go to', goToSel, '', 'Fly the view to it')),
  ];
}
function scanPanel(sc) {
  const loaded = RT.has(sc.id), ply = /\.ply$/i.test(sc.file);
  const re = () => { VW.applyScan(sc); VW.refreshStats(); };
  return [
    head('Scan', sc),
    h('div', { class: 'grp' },
      h('div', { class: 'readout', style: { marginTop: 0 } },
        h('div', null, h('b', null, sc.bytes >= 1e9 ? `${(sc.bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(sc.bytes / 1e6))} MB`), h('span', null, 'file'))),
      h('p', { class: 'tip keep' }, loaded ? sc.file : `${sc.file} is not loaded. Drop it on the view, or choose it again.`),
      loaded && sc.load.stride > 1 ? h('p', { class: 'tip bad' }, `Part of this scan was left out so it fits in the browser: 1 in ${sc.load.stride} of its splats is drawn, each made a little bigger so surfaces stay solid. Fit checks, heights and measurements still work.`) : null,
      loaded ? null : h('div', { class: 'btns' }, btn('Choose the file', () => pickFile('scan'), 'sm')),
      loaded && ply ? field('Detail', seg([{ v: false, name: 'Full detail', title: 'As much of the scan as the browser can hold' }, { v: true, name: 'Faster for laptops', title: 'Fewer splats, so the picture moves smoothly on a lighter computer' }], () => !!sc.load.fast, (v) => setScanDetail(sc, v))) : null,
      loaded && ply ? h('p', { class: 'tip' }, 'Faster for laptops draws fewer splats, so the picture moves smoothly on a lighter computer. Changing it loads the scan again.') : null,
      convertGroup(sc, ply),
      loaded ? h('div', { class: 'btns' },
        btn('Scan on its side? Turn it', () => turnScanUp(sc), 'sm', 'Stands the scan the next likeliest way up. Press again to keep turning'),
        btn('Set the scale from a measurement', () => startScalePick(sc), 'sm', 'Click two points in the scan whose real distance you know, then type it')) : null,
      loaded ? h('p', { class: 'tip' }, 'The scan is stood up by itself, floor at the bottom. If it lies on its side or upside down, press Turn it until it stands. If a length reads wrong against one you know on site (a door, a table), set the scale from it.') : null,
      h('p', { class: 'tip keep' }, 'Removing the scan cannot be undone: the file has to be loaded again.')),
    h('div', { class: 'grp' }, h('h4', null, 'Adjust scan'),
      field('Position', vecNum(sc, 'pos', 0, { step: 0.1, onset: re }), vecNum(sc, 'pos', 1, { step: 0.1, onset: re }), vecNum(sc, 'pos', 2, { step: 0.1, onset: re })),
      field('Heading', ...slider(sc, 'rotY', { min: -180, max: 180, step: 0.5, fmt: (v) => v.toFixed(1) + '°', onset: re })),
      field('Scale', num(sc, 'scale', { min: 0.001, max: 1000, step: 0.01, digits: 3, onset: re })),
      h('p', { class: 'tip' }, 'Moves, turns or resizes the whole scan. Position is in metres across, up and along; 1 is the scale it was captured at.')),
    footButtons(loaded ? btn('Go to', goToSel, '', 'Bring the whole scan into view') : null),
  ];
}
// ---------- scans made lighter on the server (Phase 3): a job of the server's own, then a new scan to load ----------
// Thin keeps a share of the splats (the ones that matter most for the picture: services/convert.mjs); SPZ keeps them all
// in a much smaller file. Either is a new scan on the server: the one in the project is not changed until you load it.
const convJobs = new Map(); // scan id -> { state, progress, error, result, kind, name }
let convShare = 0.25;
function convertGroup(sc, ply) {
  if (!store.server || store.review || store.readOnly || !sc.asset || !ply) return null;
  const c = convJobs.get(sc.id), busy = !!c && (c.state === 'queued' || c.state === 'running');
  const share = selectEl([{ v: '0.5', name: 'Half the splats' }, { v: '0.25', name: 'A quarter' }, { v: '0.1', name: 'A tenth' }], String(convShare), (v) => { convShare = Number(v); });
  share.disabled = busy; share.setAttribute('aria-label', 'How much of the scan to keep');
  const done = c && c.state === 'done' && c.result && c.result.assets[0];
  return h('div', { class: 'conv' },
    field('On the server', share, (() => { const b = btn('Make a lighter copy', () => convertOnServer(sc, 'thin', convShare), 'sm', 'The server makes a new scan with fewer splats, keeping the ones that matter most. This one stays as it is.'); b.disabled = busy; return b; })()),
    h('div', { class: 'btns' }, (() => { const b = btn('Make an SPZ', () => convertOnServer(sc, 'spz'), 'sm', 'Every splat in a file about a tenth of the size, quicker to send to other browsers'); b.disabled = busy; return b; })(),
      done ? btn(`Load ${done.name}`, () => loadConverted(done), 'sm pri', 'Adds the new scan to this project') : null),
    busy ? h('p', { class: 'tip keep' }, `${c.kind === 'spz' ? 'Making the SPZ' : 'Making the lighter copy'} on the server: ${c.state === 'queued' ? 'waiting its turn' : `${Math.floor(c.progress || 0)}%`}. You can carry on meanwhile.`)
      : c && c.state === 'failed' ? h('p', { class: 'tip bad' }, `It was not made: ${c.error}`)
      : done ? h('p', { class: 'tip keep' }, `${done.name}: ${fmtMB(done.size)}, ${done.count.toLocaleString()} splats, from ${fmtMB(c.result.from.size)}.`) : null);
}
const fmtMB = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);
async function convertOnServer(sc, kind, fraction) {
  if (!store.server || !sc.asset) return;
  const id = sc.id, set = (o) => { convJobs.set(id, { ...(convJobs.get(id) || {}), ...o }); if (U.sel && U.sel.t === 'scan' && U.sel.id === id) renderRight(); srvWorkSoon(); };
  set({ state: 'queued', progress: 0, kind, name: sc.file, error: null, result: null });
  try {
    let j = await sendJson('POST', 'api/jobs', { type: 'convert-scan', asset: sc.asset, kind, fraction });
    if (!j.id) throw new Error(j.error || 'The server did not take the job.');
    while (j.state === 'queued' || j.state === 'running') {
      set({ state: j.state, progress: j.progress || 0 });
      await sleep(800);
      const r = await fetch(`api/jobs/${j.id}`, { cache: 'no-store', credentials: 'same-origin' }); j = await r.json(); if (!r.ok) throw new Error(j.error || `The server said ${r.status}.`);
    }
    if (j.state !== 'done') throw new Error(j.error || 'The job did not finish.');
    const a = j.result.assets[0];
    set({ state: 'done', progress: 100, result: j.result });
    toast(`${a.name} is ready on the server: ${fmtMB(a.size)}, ${a.count.toLocaleString()} splats, from ${fmtMB(j.result.from.size)}.`, 10000, { label: 'Load it', fn: () => loadConverted(a) });
  } catch (err) { set({ state: 'failed', error: err.message }); toast(`${sc.file} was not converted: ${err.message}`, 7000); }
}
// The same frame drawn by the app on the server (jobs.mjs, render-still): for a computer whose own graphics are slow.
// The project is saved first, so the server draws what is on screen here.
async function serverStill(shot) {
  if (!store.server || !shot) return;
  try {
    await OUT.ready(); await flush();
    let j = await sendJson('POST', 'api/jobs', { type: 'render-still', project: store.pid, shot: shot.id, t: U.t });
    if (!j.id) throw new Error(j.error || 'The server did not take the job.');
    toast(`The server is drawing ${slated(shot)}…`, 120000);
    while (j.state === 'queued' || j.state === 'running') { await sleep(1000); const r = await fetch(`api/jobs/${j.id}`, { cache: 'no-store', credentials: 'same-origin' }); j = await r.json(); if (!r.ok) throw new Error(j.error || `The server said ${r.status}.`); }
    if (j.state !== 'done') throw new Error(j.error || 'The job did not finish.');
    const r = await fetch(`api/jobs/${j.id}/result`, { credentials: 'same-origin' }); if (!r.ok) throw new Error(`The server said ${r.status}.`);
    await sendOut(j.result.name || outName(slated(shot), 'png'), await r.blob(), 'image/png', `Frame of ${slated(shot)}, drawn on the server${j.result.gl ? ` (${j.result.gl})` : ''},`);
  } catch (err) { toast(`The server did not draw the frame: ${err.message}`, 7000); }
}
async function loadConverted(a) {
  const r = await loadServerScan(a.sha256, a.name);
  if (r && r.ok === false) toast(`${a.name} could not be loaded: ${r.error}`, 6000);
}
// "Scan on its side? Turn it": the next likeliest way up (viewer.js), one Undo step a press.
function turnScanUp(sc) { VW.turnScan(sc); VW.refreshStats(); if (!U.look && !U.plan) VW.frameScan(sc); commit(); refresh(); }
// Full detail or Faster for laptops: the scan is loaded again from its file, with the share of splats that choice keeps.
async function setScanDetail(sc, fast) {
  if (!!sc.load.fast === !!fast || !RT.has(sc.id)) return;
  const no = (m) => { toast(m, 4500); renderRight(); }; // the Detail switch goes back to what is loaded
  if (VW.loadState.active) return no('A scan is still loading. Try again when it is done.');
  const file = RT.get(sc.id).file, info = file ? await inspectPly(file).catch(() => null) : null;
  if (!info || !info.simple || !info.isSplat) return no(`${sc.file} loads in one way only: it has no lighter version.`);
  await VW.reloadScan(sc, VW.loadPlan(info, fast), file);
  commit(); refresh();
  if (RT.has(sc.id)) toast(fast ? `${sc.name} loaded faster for laptops.` : `${sc.name} loaded in full detail.`, 3000);
}
// Undo and Redo bring a scan's Detail back too. A scan loaded at another detail than the project now says is loaded again
// to match, a moment later (quickly when it was loaded that way before: the copy kept on this computer). One that cannot
// be keeps what is loaded, and its Detail switch and splat count say so.
function matchScanDetail() {
  const again = [];
  for (const sc of S().scans) {
    const rt = RT.get(sc.id); if (!rt || !rt.load) continue;
    if (!!(sc.load && sc.load.fast) !== !!rt.load.fast && rt.file && !quietUndo) again.push(sc.id);
    else { sc.load = { ...rt.load }; if (rt.count) sc.count = rt.count; }
  }
  if (again.length) setTimeout(() => reloadDetail(again), 0);
}
async function reloadDetail(ids) {
  const now = (id) => { const sc = find('scan', id), rt = RT.get(id); return sc && rt && rt.load && rt.file && !!(sc.load && sc.load.fast) !== !!rt.load.fast ? { sc, rt } : null; }; // still wrong: no later Undo put it back
  for (const id of ids) {
    let o = now(id); if (!o) continue;
    const info = VW.loadState.active ? null : await inspectPly(o.rt.file).catch(() => null);
    o = now(id); if (!o) continue; // put back while the file was read
    if (!info || !info.simple || !info.isSplat || VW.loadState.active) { o.sc.load = { ...o.rt.load }; if (o.rt.count) o.sc.count = o.rt.count; refresh(); continue; }
    const fast = !!(o.sc.load && o.sc.load.fast);
    await VW.reloadScan(o.sc, VW.loadPlan(info, fast), o.rt.file);
    if (RT.has(id) && find('scan', id)) toast(`${o.sc.name} is back to ${fast ? 'Faster for laptops' : 'full detail'}.`, 3000);
  }
  matchScanDetail(); refresh(); // an Undo or Redo pressed while it loaded is matched in turn
}
// Set the scale from a measurement: click two points in the scan, then type the real distance between them.
let scaleFor = null;
function startScalePick(sc) { scaleFor = sc.id; setTool('scalepick'); }
function scalePick(point) {
  const a = IT.getPendingA();
  if (!a) { IT.setPendingA(point.clone()); $('#hint').textContent = 'Now click the second point'; return; }
  IT.setPendingA(null); setTool('select');
  const sc = find('scan', scaleFor), d = a.distanceTo(point);
  if (!sc) return;
  if (d < 0.02) return toast('Those two points are in the same place. Try two points further apart.', 4000);
  const ft = S().units === 'ft', inp = h('input', { type: 'number', min: 0.01, step: ft ? 0.1 : 0.01, value: +(ft ? d / 0.3048 : d).toFixed(2), 'aria-label': 'Real distance' });
  const go = () => { const v = parseFloat(inp.value); if (!(v > 0)) return inp.focus(); closeModal(); setTimeout(() => calibrate(sc, a, (ft ? v * 0.3048 : v) / d), 0); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  modal(h('div', { class: 'dlg' }, xBtn(closeModal), h('span', { class: 'eyebrow' }, 'Set the scale'), h('h2', null, 'How far apart are they really?'),
    h('p', { class: 'sub' }, `In the scan the two points are ${fmtLen(d)} apart. Type the distance measured on site, or known from the real thing (a standard door is about 2 m tall).`),
    field(ft ? 'Real distance, feet' : 'Real distance, metres', inp),
    h('div', { class: 'foot' }, btn('Cancel', closeModal), btn('Set the scale', go, 'pri'))));
  inp.focus(); inp.select();
}
// A new scale for a scan that already has things placed on it asks what they should do (TV-12): move with the scan, so
// each stays on the spot of the scan it was on (and keeps its real size: a person stays 1.8 m, a track 4.9 m), or stay
// where they are in the world, or neither. Either way it is one change, one Undo.
async function calibrate(sc, a, k) {
  const placed = S().shots.length + S().props.length + S().notes.length + S().measures.length;
  if (!placed || Math.abs(k - 1) < 0.0005) return applyScale(sc, a, k, false);
  const pct = `${Math.round(Math.abs(k - 1) * 1000) / 10}% ${k > 1 ? 'bigger' : 'smaller'}`;
  const ans = await choose({ title: `The scan becomes ${pct}`, body: `${placed} ${placed === 1 ? 'thing is' : 'things are'} placed on it: cameras, people, kit, notes and measurements. Move them with the scan and each stays on the same spot of it, at its real size. Or leave them where they are, if they were placed for the real size already.`,
    options: [{ v: 'scan', label: 'Resize the scan only' }, { v: 'all', label: 'Move them with the scan', pri: true }] });
  if (ans) applyScale(sc, a, k, ans === 'all');
}
// The scan grows or shrinks about the first point picked, so that point stays where it is. withItems: everything placed
// keeps its spot on the scan. A camera, a person or a piece of kit moves as a whole by where it stands (the floor under
// it), so its size, its rig and its move stay as they were; notes, measurements, aim points and walk routes are spots on
// the scan and move with it.
function applyScale(sc, a, k, withItems) {
  // With more than one scan, what is placed on another scan stays where it is: only what stands within this scan's extent
  // (a metre beyond it, on the ground plan) moves with it.
  const st = S().scans.length > 1 ? VW.getStats(sc.id) : null;
  const onIt = (x, z) => !st || (x >= st.min.x - 1 && x <= st.max.x + 1 && z >= st.min.z - 1 && z <= st.max.z + 1);
  const was = sc.scale; sc.scale = +clamp(sc.scale * k, 0.001, 1000).toFixed(5); k = sc.scale / was;
  const map = (p) => p.map((v, i) => +(a.getComponent(i) + (v - a.getComponent(i)) * k).toFixed(4));
  const floorAt = (x, y, z) => { const f = VW.floorBelow(x, z, y + 0.5); return Number.isFinite(f) ? f : y; };
  const shift = (arr, d) => { if (Array.isArray(arr) && arr.length >= 3) for (let i = 0; i < 3; i++) arr[i] = +(arr[i] + d[i]).toFixed(4); };
  if (withItems) {
    for (const sh of S().shots) {
      const c0 = SH.evalShot(sh, 0).pos; if (!onIt(c0.x, c0.z)) continue;
      const foot = [c0.x, floorAt(c0.x, c0.y, c0.z), c0.z], d = map(foot).map((v, i) => v - foot[i]);
      shift(sh.rig.pos, d); shift(sh.base.pos, d);
      for (const q of (sh.tracks && sh.tracks.pos) || []) shift(q.v, d);
      if (sh.aim && Array.isArray(sh.aim.target)) sh.aim.target = map(sh.aim.target);
    }
    for (const pr of S().props) {
      if (pr.link || !onIt(pr.pos[0], pr.pos[2])) continue; // tied to something: it keeps its place beside it
      const foot = [pr.pos[0], floorAt(pr.pos[0], pr.pos[1], pr.pos[2]), pr.pos[2]], d = map(foot).map((v, i) => v - foot[i]);
      shift(pr.pos, d);
      for (const w of pr.walks || []) if (Array.isArray(w.pts)) w.pts = w.pts.map(map);
    }
    for (const nt of S().notes) if (onIt(nt.pos[0], nt.pos[2])) nt.pos = map(nt.pos);
    for (const m of S().measures) if (onIt(m.a[0], m.a[2]) && onIt(m.b[0], m.b[2])) { m.a = map(m.a); m.b = map(m.b); if (Array.isArray(m.pts)) m.pts = m.pts.map(map); }
  }
  sc.pos = map(sc.pos);
  VW.applyScan(sc); VW.refreshStats(); if (withItems) { for (const pr of S().props) IT.invalidateProp(pr.id); rebuildHelpers(); } commit(); refresh();
  undoToast(`Scale set: the scan is now ${Math.abs(k - 1) < 0.0005 ? 'the same size' : `${Math.round(Math.abs(k - 1) * 1000) / 10}% ${k > 1 ? 'bigger' : 'smaller'}`}${withItems ? ', and everything placed moved with it' : ''}. Scale ${sc.scale.toFixed(3)} is under Adjust scan.`);
}
// Cut away the roof: the same setting as the Plan's Roof button, so the two never disagree (viewer.js roofCut).
function roofGroup() {
  const L = S().look, on = L.roofOn !== false;
  return h('div', { class: 'grp' }, h('h4', null, 'Roof'),
    check('Cut away the roof', () => on, (v) => { L.roofOn = v; live(); done(); renderRight(); renderViewTag(); }, 'Hides the scan above a height, so you can see inside from above'),
    on ? field('Height', ...slider(L, 'roofH', { min: 0.5, max: 30, step: 0.1, fmt: (v) => fmtLen(v, undefined, 1), onset: () => { if (U.plan) renderViewTag(); } })) : null,
    h('p', { class: 'tip' }, 'The height is above the floor. In the Plan the roof is cut away at that height; here in the Scene, once you fly up out over the roof. Inside a room it stays whole. The Plan\'s Roof button is the same switch. Cameras always see the whole scan.'));
}
function scenePanel() {
  return [
    h('div', { class: 'insp-h' }, h('span', { class: 'kind' }, 'Nothing selected'), h('div', { class: 'title static' }, 'View settings')),
    cameraPackageGroup(), // the project camera (shot panel)
    roofGroup(), // frame guides are chosen per shot now, in the shot panel (G steps through them)
  ];
}

// ---------- shot timeline: one row per thing the rig can do, keyframes as diamonds or as curves ----------
const SX = (frac) => `calc(10px + (100% - 20px) * ${frac})`;
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? 'Cmd' : 'Ctrl';
const seqRow = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--seq-row')) || 28; // row height lives in the stylesheet
function setDock() { $('#app').classList.toggle('with-cut', !$('#seq').hidden || !$('#cut').hidden); }
const FRAME = 1 / SH.FPS;
const copyVal = (v) => (Array.isArray(v) ? v.slice() : v);
// Selected keyframes: U.keySel is a list of { ch, k }, k being the key itself.
const selKeys = (shot) => (U.keySel || []).filter((s) => (shot.tracks[s.ch] || []).includes(s.k));
const isKeySel = (k) => !!(U.keySel && U.keySel.some((s) => s.k === k));
function setKeySel(list) { U.keySel = list && list.length ? list : null; }
function toggleKeySel(ch, k) { const cur = U.keySel || []; setKeySel(isKeySel(k) ? cur.filter((s) => s.k !== k) : [...cur, { ch, k }]); }
const allKeys = (shot) => [...SH.keyable(shot), ...(SH.rigOf(shot).mount && shot.tracks.pos ? ['pos'] : [])].flatMap((ch) => SH.keysOf(shot, ch).map((k) => ({ ch, k }))); // a mount's old position keys can still be selected and deleted
// Rows that take no new keys: focus held on a person, pan and tilt held by the aim, and a hard mount's position.
const chLocked = (shot, ch) => (ch === 'focus' && !!(shot.focusOn && LK.propById(shot.focusOn))) || (shot.aim.mode === 'target' && (ch === 'pan' || ch === 'tilt')) || (ch === 'pos' && !!SH.rigOf(shot).mount && !SH.keysOf(shot, 'pos').length);
function afterKeys() { rebuildHelpers(); renderSeq(); for (const f of inspLive) f(); invalidate(); }
function deleteKeys(shot, list) {
  const now = SH.channels(shot, tSec(shot)), had = new Set(Object.keys(shot.tracks));
  for (const s of list) { const i = (shot.tracks[s.ch] || []).indexOf(s.k); if (i >= 0) SH.removeKey(shot, s.ch, i); }
  for (const ch of had) if (!shot.tracks[ch] && now[ch] !== undefined) shot.base[ch] = now[ch]; // a row left with no keys holds what the frame showed
  setKeySel(null); commit(); afterKeys(); scheduleThumb(500);
}
function copyKeys(shot, cut) {
  const sel = selKeys(shot); if (!sel.length) return false;
  const t0 = Math.min(...sel.map((s) => s.k.t));
  U.clip = sel.map((s) => ({ ch: s.ch, dt: s.k.t - t0, v: copyVal(s.k.v), e: s.k.e }));
  if (cut) deleteKeys(shot, sel); else renderSeq();
  toast(`${pl(sel.length, 'keyframe')} ${cut ? 'cut' : 'copied'}. Move the playhead and paste with ${MOD}+V.`, 3500);
  return true;
}
// Pastes at the playhead, keeping the spacing between the copied keys. Works across shots for the channels both rigs have.
function pasteKeys(shot) {
  if (!U.clip || !U.clip.length) return false;
  const t0 = SH.snapT(tSec(shot)), ok = new Set(SH.keyable(shot)), made = []; let skipped = 0;
  for (const c of U.clip) {
    const t = SH.snapT(t0 + c.dt);
    if (!ok.has(c.ch) || t > shot.dur + 1e-6) { skipped++; continue; }
    SH.setKey(shot, c.ch, t, copyVal(c.v));
    const k = shot.tracks[c.ch][SH.keyAt(shot, c.ch, t)]; k.e = c.e || 'auto'; made.push({ ch: c.ch, k });
  }
  if (!made.length) { toast('Nothing pasted: those keyframes are for moves this rig cannot do, or they fall past the end of the shot.', 4500); return true; }
  setKeySel(made); commit(); afterKeys(); scheduleThumb(500);
  toast(`${pl(made.length, 'keyframe')} pasted at ${t0.toFixed(2)} s${skipped ? `. ${skipped} left out: not on this rig, or past the end of the shot` : ''}.`, 4000);
  return true;
}
// Moving a group of keys in time. Keys they land on are replaced, and come back if the group moves off again.
function beginMove(shot) {
  const sel = selKeys(shot), orig = {};
  for (const [ch, ks] of Object.entries(shot.tracks)) orig[ch] = ks.slice();
  return { sel: sel.map((s) => ({ ch: s.ch, k: s.k, t0: s.k.t, v0: copyVal(s.k.v) })), orig, tmin: Math.min(...sel.map((s) => s.k.t)), tmax: Math.max(...sel.map((s) => s.k.t)) };
}
function applyMove(shot, mv, dt) {
  dt = SH.snapT(clamp(dt, -mv.tmin, shot.dur - mv.tmax));
  const moving = new Set(mv.sel.map((s) => s.k)), fr = (t) => Math.round(t * SH.FPS);
  for (const s of mv.sel) s.k.t = SH.snapT(s.t0 + dt);
  for (const [ch, ks] of Object.entries(mv.orig)) {
    const taken = new Set(mv.sel.filter((s) => s.ch === ch).map((s) => fr(s.k.t)));
    shot.tracks[ch] = ks.filter((k) => moving.has(k) || !taken.has(fr(k.t))).sort((a, b) => a.t - b.t);
  }
  return dt;
}
function nudgeKeys(shot, frames) {
  const sel = selKeys(shot); if (!sel.length) return false;
  applyMove(shot, beginMove(shot), frames * FRAME); commit(); afterKeys(); return true;
}
// A drag that survives the timeline being redrawn under the pointer.
function dragSession(e, onMove, onUp, host = $('#seq')) {
  try { host.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  const mv = (ev) => onMove(ev);
  const up = (ev) => {
    window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
    try { host.releasePointerCapture(e.pointerId); } catch { /* released */ }
    onUp(ev);
  };
  window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
}
const laneWidth = () => { const r = $('#seq .seq-right'); return r ? Math.max(50, r.getBoundingClientRect().width - 20) : 400; };
// Press on a keyframe: click selects (Shift or Cmd adds), drag retimes the selection. In the curve
// view (comp given) dragging up and down also changes the value.
function keyPointer(e, shot, ch, k, comp) {
  if (e.button !== 0) return;
  leaveTyping(e);
  e.stopPropagation(); e.preventDefault();
  const add = e.shiftKey || e.metaKey || e.ctrlKey, x0 = e.clientX, y0 = e.clientY;
  let mv = null, g = null;
  dragSession(e, (ev) => {
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!mv) {
      if (Math.hypot(dx, dy) < 4) return;
      letGo(); // this drag redraws the timeline as it goes, from the data, so redraws held for its press can run now
      if (!isKeySel(k)) setKeySel(add ? [...(U.keySel || []), { ch, k }] : [{ ch, k }]);
      mv = beginMove(shot);
      g = comp !== undefined && renderSeq.ui ? renderSeq.ui.graph : null;
      if (g) U.graphHold = { ch, lo: g.lo, hi: g.hi };
    }
    let ddx = dx, ddy = dy;
    if (g && ev.shiftKey) { if (!mv.axis && Math.hypot(dx, dy) > 8) mv.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; if (mv.axis === 'x') ddy = 0; else ddx = 0; } // Shift holds time or value
    applyMove(shot, mv, (ddx / laneWidth()) * shot.dur);
    if (g) {
      const dv = (-ddy / (g.H - 2 * g.pad)) * (g.hi - g.lo), [lo, hi] = SH.limits(shot, ch);
      for (const s of mv.sel) if (s.ch === ch) s.k.v = Array.isArray(s.v0) ? s.v0.map((x, i) => (i === comp ? +(x + dv).toFixed(4) : x)) : +clamp(SH.floorFit(shot, ch, clamp(g.inv(g.f(s.v0) + dv), lo, hi), s.k.t), lo, hi).toFixed(4); // an arm's lens stops over the floor
    }
    U.t = clamp(k.t / shot.dur, 0, 1); U.playing = false;
    afterKeys();
  }, () => {
    U.graphHold = null;
    if (!mv) { if (add) toggleKeySel(ch, k); else setKeySel([{ ch, k }]); U.t = clamp(k.t / shot.dur, 0, 1); U.playing = false; }
    else { commit(); scheduleThumb(500); renderLeft(); }
    afterKeys();
  });
}
// How a key eases into the next one. The same three choices sit in the bar over the timeline and on a key's right-click menu.
const EASES = [{ v: 'auto', name: 'Smooth', title: 'Eases in and out of this keyframe' }, { v: 'linear', name: 'Linear', title: 'Straight to the next keyframe, no easing' }, { v: 'hold', name: 'Hold', title: 'Stays put, then jumps at the next keyframe' }];
function setEase(list, v) { for (const s of list) s.k.e = v; commit(); rebuildHelpers(); renderSeq(); }
// Right-click a keyframe: ease, copy, paste and delete, for the selected keys, or for this one when it is not among them.
// The playhead goes to it, as a click does, so Paste lands there.
function keyMenu(e, shot, ch, k) {
  e.preventDefault(); e.stopPropagation();
  if (!isKeySel(k)) setKeySel([{ ch, k }]);
  const list = selKeys(shot), one = list.length === 1, ease = list.every((s) => (s.k.e || 'auto') === (list[0].k.e || 'auto')) ? list[0].k.e || 'auto' : null;
  const at = { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }), contains: () => false, dataset: {} }; // the menu sits at the pointer: the key itself is redrawn
  U.t = clamp(k.t / shot.dur, 0, 1); U.playing = false; renderSeq(); for (const f of inspLive) f(); invalidate();
  menu(at, (m) => {
    m.append(h('div', { class: 'mhead' }, one ? `${SH.CH[list[0].ch].name} key at ${list[0].k.t.toFixed(2)} s` : `${list.length} keys`));
    for (const o of EASES) { mitem(m, o.name, () => setEase(list, o.v), ease === o.v ? 'check' : null); m.lastChild.title = o.title; if (ease === o.v) m.lastChild.classList.add('on'); }
    m.append(h('hr'));
    mitem(m, one ? 'Copy' : `Copy ${list.length} keys`, () => copyKeys(shot), null, `${MOD}+C`);
    if (U.clip && U.clip.length) mitem(m, `Paste ${pl(U.clip.length, 'key')} here`, () => pasteKeys(shot), null, `${MOD}+V`);
    m.append(h('hr'));
    mitem(m, one ? 'Delete key' : `Delete ${list.length} keys`, () => { deleteKeys(shot, list); undoToast(`${pl(list.length, 'keyframe')} deleted.`); }, 'trash', 'Del');
  });
}
function keyDiamond(shot, ch, k) {
  const el = h('button', { class: 'kd' + (isKeySel(k) ? ' sel' : '') + (k.e && k.e !== 'auto' ? ' ' + k.e : ''), style: { left: SX(k.t / shot.dur) }, title: `${SH.CH[ch].name} at ${k.t.toFixed(2)} s. Drag to retime, Shift-click to add to the selection, right-click for Smooth, Linear, Hold, Copy, Paste and Delete` });
  el._key = { ch, k };
  el.addEventListener('pointerdown', (e) => keyPointer(e, shot, ch, k));
  el.addEventListener('contextmenu', (e) => keyMenu(e, shot, ch, k));
  return el;
}

// ---------- curve view: one channel drawn as value over time ----------
const XYZ = ['X', 'Z', 'Y'], XYZ_C = [0, 2, 1]; // kept as x, up, z; shown as the arrows in the view are: X red, Y green, Z blue and up
function curveChannel(shot) {
  const ok = SH.keyable(shot);
  if (ok.includes(U.curveCh)) return U.curveCh;
  const an = SH.animated(shot).filter((c) => ok.includes(c));
  return an[0] || ok.find((c) => SH.keysOf(shot, c).length) || ok[0];
}
function curveRange(shot, ch) {
  const def = SH.CH[ch], f = def.log ? Math.log : (x) => x, inv = def.log ? Math.exp : (x) => x;
  const ks = SH.keysOf(shot, ch), vals = (ks.length ? ks.map((k) => k.v) : [shot.base[ch]]).flat().map(f);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 1e-6) { const d = def.log ? 0.35 : Math.max(Math.abs(lo) * 0.1, (def.step || 0.05) * 10, def.vec ? 0.5 : 0); lo -= d; hi += d; }
  else { const m = (hi - lo) * 0.14; lo -= m; hi += m; }
  return { f, inv, lo, hi };
}
function curveGraph(shot, H) {
  const ch = curveChannel(shot), def = SH.CH[ch], dur = shot.dur, pad = 12;
  const r = curveRange(shot, ch);
  if (U.graphHold && U.graphHold.ch === ch) { r.lo = U.graphHold.lo; r.hi = U.graphHold.hi; } // range stays put while a key is dragged
  const Y = (fv, q = r) => pad + (1 - (fv - q.lo) / (q.hi - q.lo)) * (H - 2 * pad);
  const times = (c) => { const ts = []; for (let i = 0; i <= 200; i++) ts.push((i / 200) * dur); for (const k of SH.keysOf(shot, c)) ts.push(k.t, Math.max(0, k.t - 1e-4)); return ts.sort((a, b) => a - b); };
  const line = (c, get, q) => times(c).map((t, i) => `${i ? 'L' : 'M'}${((t / dur) * 1000).toFixed(1)} ${Y(q.f(get(SH.chan(shot, c, t))), q).toFixed(1)}`).join('');
  const svg = h('svg', { class: 'cv', viewBox: `0 0 1000 ${H}`, preserveAspectRatio: 'none' });
  const grid = [0, 0.5, 1].map((u) => r.lo + (r.hi - r.lo) * u);
  svg.append(h('path', { class: 'grid', d: grid.map((gv) => `M0 ${Y(gv).toFixed(1)}L1000 ${Y(gv).toFixed(1)}`).join('') }));
  for (const c of SH.animated(shot)) { // the other moving channels, faint, each scaled to fill the height: shows how the timing lines up
    if (c === ch || SH.CH[c].vec || !SH.keyable(shot).includes(c)) continue;
    svg.append(h('path', { class: 'ctx', d: line(c, (v) => v, curveRange(shot, c)) }));
  }
  const el = h('div', { class: 'seq-graph', style: { height: H + 'px' }, 'data-ch': ch }, svg);
  const comps = def.vec ? [0, 1, 2] : [-1];
  for (const cI of comps) svg.append(h('path', { class: 'cur' + (cI >= 0 ? ' c' + XYZ_C[cI] : ''), d: line(ch, (v) => (cI >= 0 ? v[cI] : v), r) }));
  const fmt = (fv) => `${+r.inv(fv).toFixed(def.digits ?? 2)}${def.unit === '°' ? '°' : ' ' + (def.unit || 'm')}`;
  for (const gv of grid) el.append(h('span', { class: 'cv-lab', style: { top: Y(gv) - 7 + 'px' } }, fmt(gv)));
  el.append(h('span', { class: 'cv-name' }, def.name, def.vec ? ['X', 'Y', 'Z'].map((n, i) => h('b', { class: 'c' + i }, n)) : null));
  for (const k of SH.keysOf(shot, ch)) for (const cI of comps) {
    const v = cI >= 0 ? k.v[cI] : k.v;
    const dot = h('button', { class: 'ck' + (cI >= 0 ? ' c' + XYZ_C[cI] : '') + (isKeySel(k) ? ' sel' : '') + (k.e && k.e !== 'auto' ? ' ' + k.e : ''), style: { left: SX(k.t / dur), top: Y(r.f(v)) + 'px' }, title: `${def.name}${cI >= 0 ? ' ' + XYZ[cI] : ''} ${+v.toFixed(def.digits ?? 2)} at ${k.t.toFixed(2)} s. Drag sideways to retime, up and down to change the value` });
    dot._key = { ch, k };
    dot.addEventListener('pointerdown', (e) => keyPointer(e, shot, ch, k, cI));
    dot.addEventListener('contextmenu', (e) => keyMenu(e, shot, ch, k));
    el.append(dot);
  }
  return { el, graph: { ch, H, pad, lo: r.lo, hi: r.hi, f: r.f, inv: r.inv } };
}

// ---------- people in the shot: one bar per walk, from setting off to landing on the mark ----------
function walkPointer(e, shot, pr, w, edge) {
  if (e.button !== 0) return;
  leaveTyping(e);
  e.stopPropagation(); e.preventDefault();
  const x0 = e.clientX, start0 = w.start, path = WK.pathOf(w), T0 = path ? WK.walkTime(w, path.L) : 1, top = PR.catEntry(pr.kind).isPerson ? 9 : 30;
  let moved = false;
  dragSession(e, (ev) => {
    if (!moved && Math.abs(ev.clientX - x0) < 3) return;
    if (!moved) letGo(); // as a keyframe drag: it redraws as it goes
    moved = true;
    const dt = ((ev.clientX - x0) / laneWidth()) * shot.dur;
    if (edge && path) w.speed = +WK.speedFor(path.L, Math.max(0.3, T0 + dt), top).toFixed(2); // stretch the bar: same path, different pace
    else w.start = +Math.max(0, SH.snapT(start0 + dt)).toFixed(4);
    renderSeq(); for (const f of inspLive) f(); invalidate();
  }, () => { if (moved) { commit(); renderRight(); } else if (!(U.sel && U.sel.t === 'prop' && U.sel.id === pr.id)) select('prop', pr.id); });
}
function peopleRows(shot, left, right) {
  const dur = shot.dur;
  for (const pr of S().props) {
    if (!LK.canMove(pr)) continue;
    const w = WK.walkFor(pr, shot), path = w && WK.pathOf(w); if (!w || !path) continue;
    const veh = !PR.catEntry(pr.kind).isPerson, top = veh ? 30 : 9, col = (pr.p && pr.p.color) || '#F9B86D';
    const off = WK.walkOffset(w, shot), a = w.start - off, T = WK.walkTime(w, path.L);
    left.append(h('div', { class: 'seq-l who' + (U.sel && U.sel.t === 'prop' && U.sel.id === pr.id ? ' cur' : '') },
      h('i', { class: 'dot', style: { background: col } }), h('span', { class: 'nm', title: veh ? 'Select this vehicle' : 'Select this person', onclick: () => select('prop', pr.id) }, pr.name), paceCtl(pr, w, true)));
    const bar = h('div', { class: 'wbar' + (a + T > dur + 1e-3 ? ' over' : ''), style: { left: SX(a / dur), width: `calc((100% - 20px) * ${T / dur})` }, title: `${pr.name} ${veh ? 'drives' : w.speed >= WK.RUN_FROM ? 'runs' : 'walks'} ${fmtLen(path.L)}: sets off at ${a.toFixed(2)} s, ${veh ? 'stops' : 'on the mark'} at ${(a + T).toFixed(2)} s${a + T > dur + 1e-3 ? ', after the shot ends' : ''}. Drag to retime, drag the right end to change the pace` },
      h('span', null, `${fmtLen(path.L)}  ${veh ? `${(w.speed * 3.6).toFixed(0)} km/h` : WK.paceName(w.speed)}`), h('i', { class: 'wend' }));
    bar.style.setProperty('--c', col);
    bar.addEventListener('pointerdown', (e) => walkPointer(e, shot, pr, w, !!e.target.closest('.wend')));
    right.append(h('div', { class: 'seq-t walk' }, bar));
  }
}

function renderSeq() {
  const el = $('#seq'), shot = activeShot();
  const show = !!shot && !U.cutOpen && !U.recording && !U.cutPlaying;
  el.hidden = !show; setDock();
  if (!show) { renderSeq.ui = null; return; }
  U.seqStale = false;
  // The curve view is for those who ask for it: Settings, Advanced, "Curve editor in the timeline" (U.advanced).
  const rig = SH.rigOf(shot), dur = shot.dur, adv = !!U.advanced, curves = adv && U.seqMode === 'curves', cch = curves ? curveChannel(shot) : null;
  const right = h('div', { class: 'seq-right' }), ruler = h('div', { class: 'seq-ruler', title: 'Drag here to scrub' });
  const step = dur <= 6 ? 0.5 : dur <= 16 ? 1 : dur <= 40 ? 2 : dur <= 120 ? 5 : 20;
  for (let t = 0; t <= dur + 1e-6; t += step) { const whole = Math.abs(t - Math.round(t)) < 1e-6; ruler.append(h('i', { class: 'tk' + (whole ? ' major' : '') + (t + step > dur + 1e-6 ? ' last' : ''), style: { left: SX(t / dur) } }, whole ? h('span', null, `${Math.round(t)}s`) : null)); }
  right.append(ruler);
  const left = h('div', { class: 'seq-left' }, h('div', { class: 'seq-corner' }, rig.name));
  const rows = [], RH = seqRow();
  // The rig's own rows show: what it travels on (track, boom, arm, position), pan, tilt, lens and focus, and any row with
  // keyframes. Under one More channels link: roll while the shot does not roll, and pan, tilt or position while the aim or
  // a vehicle mount holds them (they take no keys then).
  const extra = rig.channels.filter((ch) => !SH.keysOf(shot, ch).length && (ch === 'roll' ? Math.abs(shot.base.roll || 0) < 0.05 : ch !== 'focus' && chLocked(shot, ch)));
  const lean = !curves && !(ui.allCh || ui.open === 'all'), shownCh = rig.channels.filter((ch) => !lean || !extra.includes(ch));
  for (const ch of curves ? rig.channels : shownCh) {
    const def = SH.CH[ch], fLock = ch === 'focus' && !!(shot.focusOn && LK.propById(shot.focusOn)), mLock = ch === 'pos' && rig.mount && !SH.keysOf(shot, 'pos').length, locked = chLocked(shot, ch);
    const kb = h('button', { class: 'kb', title: fLock ? 'Held on the person you chose' : mLock ? 'A hard mount rides with the vehicle: move the vehicle instead' : locked ? 'Follows what the aim is locked on' : 'Set or remove a keyframe at the playhead', disabled: locked, onclick: () => toggleKey(shot, ch) });
    const inp = def.vec ? h('span', { class: 'seq-v ro' }) : h('input', { class: 'seq-v', type: 'number', step: def.step, disabled: locked });
    // A typed value is applied at once, so Ctrl+S and Ctrl+Z see it. Tab is handled here: applying redraws the rows,
    // so the next box is found again after the redraw, by channel, and the keys keep typing into the timeline.
    if (!def.vec) {
      const apply = () => { const v = parseFloat(inp.value); if (!Number.isFinite(v) || inp.value === inp.dataset.was) return; inp.dataset.was = inp.value; setCh(shot, ch, v); };
      inp.addEventListener('focus', () => { inp.dataset.was = inp.value; });
      inp.addEventListener('change', apply); // a click or Tab away waits for its redraw (steadyDraw), so the next box keeps the focus
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { inp.blur(); return; }
        if (e.key !== 'Tab') return;
        const box = (rows, c) => { const r = rows.find((x) => x.ch === c); return r && r.inp && r.inp.tagName === 'INPUT' && !r.inp.disabled ? r.inp : null; };
        const rows0 = renderSeq.ui ? renderSeq.ui.rows : [], order = rows0.map((r) => r.ch), at = order.indexOf(ch), dir = e.shiftKey ? -1 : 1;
        let next = null; for (let i = at + dir; at >= 0 && i >= 0 && i < order.length && !next; i += dir) if (box(rows0, order[i])) next = order[i];
        if (!next) return; // the first or last box: Tab leaves the rows as usual
        e.preventDefault();
        apply();
        const to = box(renderSeq.ui ? renderSeq.ui.rows : [], next); if (to) { to.focus(); to.select(); }
      });
    }
    left.append(h('div', { class: 'seq-l' + (locked ? ' off' : '') + (def.vec ? ' vec' : '') + (ch === cch ? ' cur' : '') }, kb,
      h('span', { class: 'nm', title: locked ? null : curves ? 'Show this curve' : SH.keysOf(shot, ch).length ? 'Select every keyframe in this row' : null, onclick: locked ? null : curves ? () => { U.curveCh = ch; renderSeq(); } : () => { const ks = SH.keysOf(shot, ch); if (ks.length) { setKeySel(ks.map((k) => ({ ch, k }))); renderSeq(); } } }, def.name), inp, def.vec ? null : h('span', { class: 'unit' }, def.unit)));
    if (!curves) {
      const lane = h('div', { class: 'seq-t' + (locked ? ' off' : ''), 'data-ch': locked ? null : ch }), ks = SH.keysOf(shot, ch);
      if (ks.length > 1) lane.append(h('i', { class: 'span', style: { left: SX(ks[0].t / dur), width: `calc((100% - 20px) * ${(ks[ks.length - 1].t - ks[0].t) / dur})` } }));
      for (const k of ks) lane.append(keyDiamond(shot, ch, k));
      right.append(lane);
    }
    rows.push({ ch, kb, inp, def, locked });
  }
  if (!curves && extra.length && ui.open !== 'all') {
    left.append(h('div', { class: 'seq-l seq-more' }, h('button', { class: 'linkbtn', title: lean ? 'Show the rows this shot does not use yet' : 'Back to the rows this rig uses', onclick: () => { ui.allCh = lean; saveUi(); renderSeq(); } },
      lean ? `More channels: ${extra.map((ch) => SH.CH[ch].name).join(', ')}` : 'Fewer channels')));
    right.append(h('div', { class: 'seq-t more' }));
  }
  let graph = null;
  if (curves) { const g = curveGraph(shot, Math.max(rig.channels.length * RH, 168)); right.append(g.el); graph = g.graph; left.append(h('div', { class: 'seq-fill', style: { height: Math.max(0, 168 - rig.channels.length * RH) + 'px' } })); }
  peopleRows(shot, left, right);
  const headEl = h('i', { class: 'seq-head' }); right.append(headEl);
  const timeAt = (e) => { const r = right.getBoundingClientRect(); return SH.snapT(clamp((e.clientX - r.left - 10) / (r.width - 20), 0, 1) * dur); };
  const scrub = (e) => {
    let t = timeAt(e);
    const px = (dur / laneWidth()) * 5; // snap to a nearby key
    for (const ch of rig.channels) for (const k of SH.keysOf(shot, ch)) if (Math.abs(k.t - t) < px) t = k.t;
    U.t = clamp(t / dur, 0, 1); U.playing = false; seqTick(); for (const f of inspLive) f(); invalidate();
  };
  // The ruler scrubs. In the rows a click sets the time and a drag boxes keyframes.
  right.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.kd, .ck, .wbar')) return;
    leaveTyping(e);
    const add = e.shiftKey || e.metaKey || e.ctrlKey, x0 = e.clientX, y0 = e.clientY;
    if (e.target.closest('.seq-ruler')) { scrub(e); dragSession(e, scrub, () => {}); return; }
    let box = null, rc = null;
    dragSession(e, (ev) => {
      const rr = right.getBoundingClientRect();
      if (!box) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; box = h('i', { class: 'seq-box' }); right.append(box); }
      const x1 = clamp(ev.clientX, rr.left, rr.right), y1 = clamp(ev.clientY, rr.top + ruler.offsetHeight, rr.bottom);
      rc = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
      Object.assign(box.style, { left: rc[0] - rr.left + 'px', top: rc[1] - rr.top + 'px', width: rc[2] - rc[0] + 'px', height: rc[3] - rc[1] + 'px' });
    }, (ev) => {
      if (!box) { scrub(ev); if (!add && U.keySel) { setKeySel(null); renderSeq(); } return; }
      const cur = add ? [...(U.keySel || [])] : [], seen = new Set(cur.map((s) => s.k));
      for (const kd of right.querySelectorAll('.kd, .ck')) {
        const q = kd.getBoundingClientRect(), cx = q.left + q.width / 2, cy = q.top + q.height / 2;
        if (kd._key && cx >= rc[0] && cx <= rc[2] && cy >= rc[1] && cy <= rc[3] && !seen.has(kd._key.k)) { cur.push(kd._key); seen.add(kd._key.k); }
      }
      setKeySel(cur); renderSeq();
    });
  });
  const tcEl = h('div', { class: 'tc' });
  const sel = selKeys(shot), one = sel.length === 1 ? sel[0] : null;
  const ease = sel.length && sel.every((s) => (s.k.e || 'auto') === (sel[0].k.e || 'auto')) ? sel[0].k.e || 'auto' : null;
  const durIn = h('input', { type: 'number', min: 0.5, max: 600, step: 0.5, value: shot.dur, title: 'Length of the shot in seconds. Keyframes keep their place in it.' });
  durIn.addEventListener('change', () => { const t = tSec(shot); SH.scaleTime(shot, clamp(parseFloat(durIn.value) || shot.dur, 0.5, 600)); U.t = clamp(t / shot.dur, 0, 1); U.keySel = null; commit(); refresh(); });
  durIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') durIn.blur(); });
  // With keyframes selected the bar turns into the tools for them; otherwise it shows the shot's own controls.
  const playEl = h('button', { class: 'play' + (U.playing ? ' on' : ''), title: 'Play the shot (Space)', onclick: togglePlay }, icon(U.playing ? 'pause' : 'play'));
  const pasteBtn = () => (U.clip && U.clip.length ? h('button', { class: 'btn sm', title: `Paste ${pl(U.clip.length, 'keyframe')} at the playhead (${MOD}+V)`, onclick: () => pasteKeys(shot) }, 'Paste') : null);
  const top = h('div', { class: 'seq-top' },
    playEl,
    tcEl,
    h('button', { class: 'btn sm keybtn', title: 'Keyframe the whole camera at the playhead (K)', onclick: () => keyAllHere(shot) }, icon('key'), 'Add keyframe'),
    adv && (SH.hasKeys(shot) || curves) ? seg([{ v: 'keys', name: 'Keys', title: 'Keyframes as diamonds, one row per channel' }, { v: 'curves', name: 'Curves', title: 'One channel as a curve: drag keys in time and value' }], () => (curves ? 'curves' : 'keys'), (v) => { U.seqMode = v; renderSeq(); }) : null,
    sel.length ? [
      h('span', { class: 'unit' }, one ? `${SH.CH[one.ch].name} key` : `${sel.length} keys`),
      seg(EASES, () => ease, (v) => setEase(sel, v)),
      h('button', { class: 'btn sm', title: `Copy the selected keyframes (${MOD}+C)`, onclick: () => copyKeys(shot) }, 'Copy'),
      pasteBtn(),
      btn(one ? 'Delete key' : 'Delete keys', () => deleteKeys(shot, sel), 'sm danger', 'Delete (Del)'),
      h('span', { class: 'sp' }),
      h('button', { class: 'btn sm ghost', title: 'Clear the selection (Esc)', onclick: () => { setKeySel(null); renderSeq(); } }, 'Done'),
    ] : [
      h('button', { class: 'btn sm', title: 'Ready-made moves for this rig: push in, track, crane up and more. They start at the playhead', onclick: (e) => quickMenu(e.currentTarget, shot) }, 'Quick move', icon('down')),
      h('button', { class: 'btn sm' + (U.loop ? ' on' : ''), title: 'Play the shot round and round', onclick: () => { U.loop = !U.loop; renderSeq(); } }, 'Loop'),
      h('span', { class: 'sp' }),
      pasteBtn(),
      SH.hasKeys(shot) ? btn('Clear keys', () => { const c = SH.channels(shot, tSec(shot)); shot.tracks = {}; for (const [ch, v] of Object.entries(c)) shot.base[ch] = v; U.keySel = null; commit(); refresh(); scheduleThumb(500); undoToast('Every keyframe of this shot was cleared. The camera stays as this frame shows it.'); }, 'sm', 'Remove every keyframe of this shot') : null,
      h('span', { class: 'unit' }, 'Length'), durIn, h('span', { class: 'unit' }, 's'),
    ]);
  // With no keyframes the lanes are empty: say there how to start, where there is room for it.
  // With no keyframes the lanes are empty: the rig's main moves go there, one click each. K and reframing still work as before.
  if (!SH.hasKeys(shot)) {
    const tops = SH.presetsFor(shot, tSec(shot)).filter((p) => p.top).slice(0, 6);
    right.append(h('div', { class: 'seq-empty' }, h('b', null, 'Make a move: '),
      h('span', { class: 'mv-chips', onpointerdown: (e) => e.stopPropagation() /* a press here is a click, not a scrub of the lanes under it */ }, tops.map((p) => h('button', { class: 'btn sm', title: `${p.tip ? p.tip + '. ' : ''}${p.unit ? `${p.def}${p.unit === '×' ? '×' : ' ' + p.unit}, ` : ''}from the playhead to the end of the shot. Change it after with Quick move or the keyframes.`, onclick: () => runPreset(shot, p, p.def) }, p.name))),
      h('span', { class: 'mv-or' }, ' or press K, move the playhead, then reframe.')));
  }
  el.replaceChildren(top, h('div', { class: 'seq-body' }, left, right));
  renderSeq.ui = { rows, headEl, tcEl, shot, graph, playEl, playOn: !!U.playing };
  seqTick();
}
// Double-click a row (or the curve) to put a keyframe there.
$('#seq').addEventListener('dblclick', (e) => {
  if (performance.now() - (U.seqGuard || 0) < 600) return; // the second half of a double-click on a move chip, which has already made the keys
  const shot = activeShot(), at = document.elementFromPoint(e.clientX, e.clientY);
  if (!shot || !at || at.closest('.kd, .ck, .wbar, .seq-ruler')) return;
  const lane = at.closest('.seq-t[data-ch], .seq-graph[data-ch]'), right = $('#seq .seq-right'); if (!lane || !right) return;
  const ch = lane.dataset.ch, r = right.getBoundingClientRect();
  if (chLocked(shot, ch)) return;
  const t = SH.snapT(clamp((e.clientX - r.left - 10) / (r.width - 20), 0, 1) * shot.dur);
  SH.setKey(shot, ch, t, copyVal(SH.chan(shot, ch, t)));
  setKeySel([{ ch, k: shot.tracks[ch][SH.keyAt(shot, ch, t)] }]); U.t = clamp(t / shot.dur, 0, 1);
  commit(); afterKeys();
});
// Cheap per-frame update of the timeline: playhead, time readout, row values and key buttons.
function seqTick() {
  const ui = renderSeq.ui; if (!ui) return;
  const shot = ui.shot, t = tSec(shot);
  if (U.seqStale) return renderSeq();
  ui.headEl.style.left = SX(U.t);
  if (ui.playOn !== !!U.playing) { ui.playOn = !!U.playing; ui.playEl.className = 'play' + (ui.playOn ? ' on' : ''); ui.playEl.replaceChildren(icon(ui.playOn ? 'pause' : 'play')); }
  ui.tcEl.replaceChildren(t.toFixed(2), h('small', null, ` / ${shot.dur.toFixed(1)} s`));
  const ev = ui.rows.some((r) => r.locked) ? SH.evalShot(shot, U.t) : null, pose = ev ? tiltPanRoll(ev.quat.toArray()) : null;
  for (const r of ui.rows) {
    const v = r.locked ? (r.ch === 'focus' ? ev.focus : r.ch === 'pos' ? ev.pos.toArray() : r.ch === 'pan' ? pose.pan : pose.tilt) /* a mounted camera's position rides with the vehicle */ : SH.chan(shot, r.ch, t), n = SH.keysOf(shot, r.ch).length;
    const cls = 'kb' + (SH.keyAt(shot, r.ch, t) >= 0 ? ' on' : '') + (n ? ' some' : '');
    if (r.kb.className !== cls) r.kb.className = cls;
    if (r.def.vec) r.inp.textContent = [v[0], v[2], v[1]].map((x) => x.toFixed(2)).join('  ');
    else if (document.activeElement !== r.inp) r.inp.value = +v.toFixed(r.def.digits);
  }
}
function togglePlay() {
  const shot = activeShot(); if (!shot) return;
  if (!U.playing && U.t >= 0.999) U.t = 0;
  U.playing = !U.playing;
  renderSeq(); invalidate();
}

// ---------- previs cut: a review screen ----------
// Opening the cut clears the desk: panels away, a clean monitor, every shot as a card with its
// first frame (and last frame when the camera or a person moves), one timeline for the whole cut.
// Nothing can be nudged by accident here; "Edit this shot" goes back to blocking.
const cutShots = () => S().shots.filter((x) => x.inCut !== false);
// Slow motion: a shot filmed faster than the 24 frames a second it plays at runs longer on screen (48 fps plays twice
// as long). shot.dur stays the time the action takes on set; the Cut, the video and every running time use screen time.
const FPS_LIST = [24, 25, 30, 48, 50, 60, 72, 96, 100, 120, 150, 200, 240], SHUTTERS = [11.25, 22.5, 45, 90, 144, 172.8, 180, 270, 360];
const fpsOf = (sh) => clamp(+sh.fps || SH.FPS, 1, 1000), shutterOf = (sh) => clamp(+sh.shutter || 180, 1, 360);
const screenDur = (sh) => (sh.dur * fpsOf(sh)) / SH.FPS;
const fpsLine = (sh) => `${+fpsOf(sh).toFixed(3)} fps, ${+shutterOf(sh).toFixed(2)}°`;
const slowLine = (sh) => { const k = fpsOf(sh) / SH.FPS; return Math.abs(k - 1) < 1e-3 ? '' : k > 1 ? `plays ${+k.toFixed(2)}× slower` : `plays ${+(1 / k).toFixed(2)}× faster`; };
const cutRuntime = () => cutShots().reduce((a, x) => a + screenDur(x), 0);
const tcFmt = (s) => { const f = Math.round(s * SH.FPS), ss = Math.floor(f / SH.FPS); return `${String(Math.floor(ss / 60)).padStart(2, '0')}:${String(ss % 60).padStart(2, '0')}:${String(f % SH.FPS).padStart(2, '0')}`; };
// Where the cut stands: the shot on the monitor, when that shot starts, and the time on the cut clock (screen time).
function cutPos(lookId = U.look, tn = U.t) {
  const seq = cutShots(), shot = lookId ? find('shot', lookId) : null, idx = shot ? seq.indexOf(shot) : -1;
  let t0 = 0; for (let i = 0; i < idx; i++) t0 += screenDur(seq[i]);
  return { seq, idx, t0, total: seq.reduce((a, x) => a + screenDur(x), 0), now: idx < 0 ? null : t0 + tn * screenDur(seq[idx]) };
}
// Slates as a call sheet writes them: the scene number, then a letter for each camera setup in cut order. I and O are
// skipped (they read as 1 and 0) and after Z the letters double (AA, BB). A and B cameras rolling together on one
// setup (shots that share shot.pair) share its letter, and their badge says which camera each is. Only shots in the cut
// are slated: one left out has no slate (it shows "not in the cut" where that needs saying), and the letters close up.
const SETUP_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const sceneNo = () => String(S().sceneNo ?? 1).trim() || '1';
function slates() {
  const out = new Map(), setups = new Map(), no = sceneNo();
  for (const sh of cutShots()) {
    const key = sh.pair ? 'p:' + sh.pair : 's:' + sh.id;
    if (!setups.has(key)) { const n = setups.size; setups.set(key, SETUP_ABC[n % 24].repeat(Math.floor(n / 24) + 1)); }
    out.set(sh.id, no + setups.get(key));
  }
  return out;
}
const slateOf = (sh) => (sh && slates().get(sh.id)) || '';
const camOf = (sh) => (sh && sh.pair && (sh.unit === 'A' || sh.unit === 'B') ? `${sh.unit} cam` : '');
const slateName = (sh) => [slateOf(sh), sh.name, camOf(sh)].filter(Boolean).join('  ');
const slated = (sh) => [slateOf(sh), sh.name].filter(Boolean).join(' '); // in a sentence: "4B Push in", or the name alone
// One Show other cameras setting, for looking through a shot and for the Cut (so for the video too).
const othersOn = () => !!S().cut.rigs;
const OTHERS_TIP = 'Show the other cameras and their rigs when they are in frame: through a shot and in the Cut alike';
function setOthers(v) { S().cut.rigs = !!v; commit(); invalidate(); if (U.cutOpen) { renderCut(); scheduleFrames(600); } else renderRight(); }
// Colour. The project's base grade (S().look, "All shots") is on everything, the Scene and the Plan too, so a dark scan
// can be brightened to work in. A shot's own grade (shot.grade) adds to it wherever the picture is that shot's: looking
// through it, in the Cut, and in the video, frames, thumbnails and shot list made from it. Contrast, saturation and
// warmth run from -1 to 1 and show as -100 to +100.
const pctFmt = (v) => (Math.abs(v) < 0.005 ? '0' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}`);
const GRADE = [
  { k: 'exposure', name: 'Exposure', min: -4, max: 4, step: 0.1, fmt: (v) => (Math.abs(v) < 0.05 ? '0 stops' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} stop${Math.abs(v) === 1 ? '' : 's'}`), tip: 'Brighter or darker, in stops of light. Double-click to set it back to 0.' },
  { k: 'contrast', name: 'Contrast', min: -1, max: 1, step: 0.02, fmt: pctFmt, tip: 'Flatter or punchier: how far the darks and the brights are apart. Double-click to set it back to 0.' },
  { k: 'saturation', name: 'Saturation', min: -1, max: 1, step: 0.02, fmt: pctFmt, tip: 'How strong the colours are. All the way down is black and white. Double-click to set it back to 0.' },
  { k: 'warmth', name: 'Warmth', min: -1, max: 1, step: 0.02, fmt: pctFmt, tip: 'White balance: cooler (bluer) to the left, warmer (more orange) to the right. Double-click to set it back to 0.' },
];
const gradeOf = (sh) => { const b = S().look || {}, g = (sh && sh.grade) || {}, o = {}; for (const d of GRADE) o[d.k] = (+b[d.k] || 0) + (+g[d.k] || 0); return o; };
const graded = (g) => !!g && GRADE.some((d) => Math.abs(+g[d.k] || 0) > 1e-4);
// In words, for the shot list: "exposure +1.0 stops, warmth +20"; '' when it is as scanned.
const gradeLine = (g) => (graded(g) ? GRADE.filter((d) => Math.abs(+g[d.k] || 0) > 1e-4).map((d) => `${d.name.toLowerCase()} ${d.fmt(+g[d.k])}`).join(', ') : '');
const fisheyeOf = (sh) => !!sh && (sh.fisheye != null ? !!sh.fisheye : (sh.tech || []).includes('fisheye-lens'));
// What the final pass does to the frame being drawn: the grade, and for a fisheye shot the bend inside its frame.
function finalPicture() {
  const sh = U.plan ? null : lookShot(), g = gradeOf(sh), gt = view.gate, fish = !!(gt && fisheyeOf(sh));
  if (!fish && !graded(g)) return null;
  const p = gradeUniforms(g);
  if (fish) { // in device pixels; the frame is centred on the lens axis, and its corners keep the straight lens's view
    const cr = view.crop, k = canvas.width / Math.max(1, cr ? cr.w : view.w), ox = cr ? cr.x : 0, oy = cr ? cr.y : 0; // cropped: the canvas is the frame alone (VW.cropGate)
    const f = (cr ? view.h * k : canvas.height) / 2 / Math.tan(rad(cam.fov) / 2), R = (Math.hypot(gt.w, gt.h) / 2) * k, a = Math.atan(R / f);
    p.fish = { cx: (gt.x - ox + gt.w / 2) * k, cy: canvas.height - (gt.y - oy + gt.h / 2) * k, f, fp: R / (2 * Math.sin(a / 2)), R };
  }
  return p;
}
VW.frameHooks.picture = finalPicture;
// ---------- motion blur from the shutter ----------
// A camera exposes each frame for (shutter / 360) / fps seconds of the action, from the moment the frame starts. Where
// anything in frame moves in that time (the camera and its zoom, the operator's body, people and kit on their walks), the
// frame is drawn at several moments across the exposure and the light averaged (grade.js), as film or a sensor does. Each
// moment waits for the splat sort to catch up with the camera, as a sharp frame does. A frame in which nothing moves is
// drawn once. Used by the video (8 moments a frame), saved frames and the paused Cut monitor (32).
const BLUR_N = { video: 8, frame: 32, monitor: 32 };
const exposureOf = (sh) => shutterOf(sh) / 360 / fpsOf(sh); // seconds of action
const blurWanted = () => S().cut.blur !== false; // Export, "Motion blur from each shot's shutter": on unless unticked
// The moments across the exposure from tn (0 to 1 of the shot), in bit-reversed order so that the first few already span
// the whole exposure and the paused monitor builds the blur up evenly. n is a power of two. On a shot's last frame the
// shutter closes as the shot ends instead (nothing is known after it), so that frame is blurred like the ones before.
function shutterTimes(sh, tn, n) {
  const e = exposureOf(sh) / Math.max(1e-3, sh.dur), t0 = Math.max(0, Math.min(tn, 1 - e)), bits = Math.round(Math.log2(n)), out = [];
  for (let k = 0; k < n; k++) { let r = 0; for (let b = 0; b < bits; b++) if (k & (1 << b)) r |= 1 << (bits - 1 - b); out.push(Math.min(1, t0 + ((r + 0.5) / n) * e)); }
  return out;
}
// Everything that moves, posed at tn of the shot on the monitor as the frame loop would pose it. U.t is put back at once,
// so the timeline and its readouts never see the moment being drawn.
function poseAt(tn) { const keep = U.t; U.t = tn; applyView(); IT.updateRigs(); IT.updatePeople(); U.t = keep; }
const poseSig = () => [...cam.position.toArray(), ...cam.quaternion.toArray(), cam.fov, IT.getLiveFocus(), ...S().props.flatMap((pr) => (pr.link || (pr.walks && pr.walks.length) ? IT.livePos(pr).toArray() : []))].map((v) => v.toFixed(4)).join();
// Whether anything in frame moves across these moments (the first, middle and last compared); things are left posed at back.
function movesIn(ts, back) { const s = [...ts].sort((a, b) => a - b), seen = new Set(); for (const t of [s[0], s[s.length >> 1], s[s.length - 1]]) { poseAt(t); seen.add(poseSig()); } poseAt(back); return seen.size > 1; }
// The frame at tn of the shot on the monitor as its shutter exposes it, left graded on the canvas and the scene posed at tn:
// n moments where something moves, one where nothing does or where the graphics cannot blend floating-point pictures.
// abort() is asked between moments (false is then returned, the canvas part-built). show: the average so far goes on the
// canvas after each moment (the paused monitor); step(i) hears of each moment drawn. The frame loop must be held meanwhile
// (VW.holdView), or it would pose the scene back at the playhead between moments.
async function shutterFrame(sh, tn, n, { abort = () => false, show = false, wait = 600, step } = {}) {
  const ts = n > 1 && VW.blur.can() ? shutterTimes(sh, tn, n) : null;
  if (ts && movesIn(ts, tn) && VW.blur.start()) {
    for (let i = 0; i < ts.length; i++) {
      poseAt(ts[i]);
      await VW.sortSettled(wait, abort);
      if (abort()) return false;
      VW.renderRaw(); if (!VW.blur.add()) break; // the canvas changed size under it: the sharp frame instead
      if (show) VW.blur.show();
      if (step) step(i + 1);
      if (i === ts.length - 1) { poseAt(tn); VW.blur.show(); return true; }
    }
  }
  poseAt(tn); await VW.sortSettled(wait * 2, abort);
  if (abort()) return false;
  VW.renderNow(); return true;
}
// The paused Cut monitor: about 300 ms after the picture last changed, the frame on it builds up its motion blur (the
// average shown as it grows) and stays until anything changes. Playback stays sharp: there is no time to draw each frame
// 32 times. The picture is held meanwhile (VW.holdView), so the frame loop does not draw over it.
const cutBlur = { sig: '', s: null, since: 0, tried: false, job: null };
const cutBlurSig = (sh) => [U.look, U.t, view.w, view.h, canvas.width, canvas.height, RT.size, U.dofPreview, JSON.stringify(sh), JSON.stringify(S().look), !!S().cut.rigs].join('|');
const cutBlurCan = (sh) => !!sh && U.cutOpen && !U.cutPlaying && !U.recording && !U.cutBoard && !frameBusy && !planBusy && !sheetBusy && !framingNow() && !modalOpen() && RT.size > 0 && !VW.loadState.active && shotMoves(sh) && VW.blur.can() && blurWanted(); /* the Export switch "Motion blur from each shot's shutter" covers the paused monitor too */
function cutBlurWatch(now) {
  const sh = lookShot();
  if (!cutBlurCan(sh)) { cutBlur.sig = ''; return; }
  const sig = cutBlurSig(sh);
  if (sig !== cutBlur.sig || S() !== cutBlur.s) { cutBlur.sig = sig; cutBlur.s = S(); cutBlur.since = now; cutBlur.tried = false; }
  else if (!cutBlur.tried && !cutBlur.job && now - cutBlur.since > 300) { cutBlur.tried = true; setTimeout(() => cutBlurRun(sh, sig), 0); } // after this frame: the moments are posed outside the frame loop
}
async function cutBlurRun(sh, sig) {
  if (cutBlur.job || lookShot() !== sh || !cutBlurCan(sh) || cutBlurSig(sh) !== sig) return;
  const tn = U.t, job = { s: S(), n: 0, done: false };
  if (!movesIn(shutterTimes(sh, tn, BLUR_N.monitor), tn)) return; // nothing moves while this frame is exposed: it is already right
  const live = () => cutBlur.job === job && S() === job.s && lookShot() === sh && cutBlurCan(sh) && cutBlurSig(sh) === sig;
  cutBlur.job = job;
  VW.holdView(() => { if (live()) return true; cutBlurEnd(job); return false; });
  renderViewTag();
  const ok = await shutterFrame(sh, tn, BLUR_N.monitor, { abort: () => !live(), show: true, wait: 400, step: (i) => { job.n = i; if (i % 4 === 0) renderViewTag(); } });
  if (ok && cutBlur.job === job) { job.done = true; renderViewTag(); }
}
function cutBlurEnd(job) { if (cutBlur.job !== job) return; cutBlur.job = null; poseAt(U.t); invalidate(); renderViewTag(); }
// Anything that takes the monitor (a seek, Play, a saved frame, the video) ends the blur first, the live view back as it was.
function cutBlurStop() { const j = cutBlur.job; cutBlur.sig = ''; if (!j) return; VW.holdView(null); cutBlurEnd(j); }
// A new grade changes the shot's picture: its thumbnail is dropped and drawn again (the Cut does it as it redraws its cards).
function regraded(shots) { for (const sh of shots) delete A.T[sh.id]; }
const boardEl = h('div', { id: 'board', hidden: true }); // every card at once, over the monitor
// A card's seconds box being typed in is not swapped out by a redraw (renderCut skips and marks itself stale); leaving it catches up.
for (const host of [$('#cut'), boardEl]) host.addEventListener('focusout', () => { if (renderCut.stale) { holdDraws(); renderCut(); } }); // after the click that left the box, not under it
stage.append(boardEl);
function cutLook(id) { // switch camera without the single-shot extras
  const shot = find('shot', id); if (!shot) return;
  if (U.plan) VW.enterPlan(false);
  U.look = id; U.sel = { t: 'shot', id }; U.keySel = null; U.t = 0;
  refresh();
}
function openCut() {
  if (U.cutOpen) return;
  letGo();
  if (U.tool !== 'select') setTool('select');
  closeMenu();
  const wasPlan = U.plan; if (wasPlan) VW.enterPlan(false);
  const cur = activeShot(), seq = cutShots();
  U.cutPrev = { plan: wasPlan, look: U.look, sel: U.sel, keepShot: U.keepShot, t: U.t, pose: U.look ? null : { p: cam.position.clone(), q: cam.quaternion.clone() } };
  U.cutOpen = true; U.cutBoard = false; U.playing = false; U.walkPrev = null; U.keySel = null; U.pbPick = null;
  const start = cur && seq.includes(cur) ? cur : seq[0];
  if (start && RT.size) { U.cutIdx = seq.indexOf(start); if (start !== cur) U.t = 0; U.look = start.id; U.sel = { t: 'shot', id: start.id }; }
  refresh(); scheduleFrames(350);
}
// Back to blocking. With a shot id, straight into that shot with its timeline; otherwise to where you were.
function closeCut(editId) {
  if (!U.cutOpen) return;
  letGo();
  cutSettle();
  U.cutOpen = false; U.cutPlaying = false; U.playing = false; U.cutHold = false; U.cutHoldUntil = 0;
  const p = U.cutPrev; U.cutPrev = null;
  if (editId && find('shot', editId)) { const same = U.look === editId, t = U.t; U.look = null; enterLook(editId); if (same) { U.t = t; refresh(); } return; }
  if (p && p.look && find('shot', p.look)) { U.look = p.look; U.sel = { t: 'shot', id: p.look }; U.t = p.t; }
  else {
    U.look = null; U.sel = p && p.sel && find(p.sel.t, p.sel.id) ? p.sel : null; U.keepShot = p ? p.keepShot : null; U.t = p && U.sel ? p.t : 0;
    if (p && p.pose) { cam.position.copy(p.pose.p); cam.quaternion.copy(p.pose.q); }
  }
  refresh();
  if (p && p.plan && !U.look) { VW.enterPlan(true, true); refresh(); } // opened from the plan: back to the plan, framed as it was left
}
function cutSeek(time) {
  const seq = cutShots(); if (!seq.length || !RT.size) return;
  cutSettle();
  if (U.cutBoard) { U.cutBoard = false; renderCut(); }
  time = clamp(time, 0, cutRuntime());
  let i = 0, t0 = 0; while (i < seq.length - 1 && time >= t0 + screenDur(seq[i]) - 1e-6) { t0 += screenDur(seq[i]); i++; }
  U.cutIdx = i;
  if (U.look !== seq[i].id) cutLook(seq[i].id);
  U.t = clamp((time - t0) / screenDur(seq[i]), 0, 1);
  cutTick(); invalidate();
}
function cutShow(shot) { // a card was clicked: that shot, first frame, on the monitor
  if (!RT.size) return toast('Load the scan first.');
  if (U.look === shot.id && U.t === 0 && !U.cutPlaying && !framingNow()) { if (U.cutBoard) { U.cutBoard = false; renderCut(); } return; }
  cutSettle(); U.cutBoard = false;
  U.cutPlaying = false; U.playing = false;
  const i = cutShots().indexOf(shot); if (i >= 0) U.cutIdx = i;
  cutLook(shot.id); scheduleFrames(1500);
}
function playCut(from = 0) {
  const seq = cutShots(); if (!seq.length) return toast('No shots in the cut yet. Press C to save a view as a shot.');
  if (!RT.size) return toast('Load the scan first.');
  if (!U.cutOpen) openCut();
  cutSettle(); U.cutBoard = false;
  U.cutIdx = clamp(from, 0, seq.length - 1); U.cutPlaying = true; U.playing = true;
  cutLook(seq[U.cutIdx].id);
}
function cutBoardSet(on) { if (on && U.cutPlaying) { U.cutPlaying = false; U.playing = false; } cutSettle(); U.cutBoard = !!on; refresh(); if (!on) scheduleFrames(1200); }
function cutToggle() { // play from where the cut stands, or pause there
  if (U.cutPlaying) return stopCut();
  cutSettle();
  const p = cutPos(); if (!p.seq.length) return toast('No shots in the cut yet.');
  if (!RT.size) return toast('Load the scan first.');
  if (p.idx < 0 || (p.idx === p.seq.length - 1 && U.t >= 0.999)) return playCut(0);
  cutSettle(); U.cutBoard = false;
  U.cutIdx = p.idx; U.cutPlaying = true; U.playing = true; refresh();
}
function nextInCut() {
  const seq = cutShots();
  if (rec) rec.done += seq[U.cutIdx] ? screenDur(seq[U.cutIdx]) : 0;
  if (U.cutIdx + 1 >= seq.length) { U.t = 1; return rec ? finishRec() : stopCut(); }
  U.cutIdx++;
  cutLook(seq[U.cutIdx].id);
  if (rec) holdCut(1100); // let detail settle on the new angle, off the record
}
// Holds are timed from the frame loop, not timers, so they stay accurate under heavy rendering.
function holdCut(ms) { U.cutHold = true; U.cutHoldUntil = performance.now() + ms; if (rec && rec.mr.state === 'recording') rec.mr.pause(); }
function tickCut() {
  if (rec && rec.offline) return;
  if (rec && U.stopRec) return finishRec();
  if (U.cutHold && performance.now() >= U.cutHoldUntil) {
    U.cutHold = false;
    if (rec) { if (rec.mr.state === 'inactive' && !rec.started) { rec.started = true; rec.mr.start(500); } else if (rec.mr.state === 'paused') rec.mr.resume(); }
  }
}
function stopCut() { U.cutPlaying = false; U.playing = false; U.cutHold = false; U.cutHoldUntil = 0; refresh(); if (U.cutOpen) scheduleFrames(800); }

// Frames for the cards: each shot's first frame, and its last when something moves. Rendered on the
// monitor when the cut opens and again for any shot that has changed since.
const cutFrames = new Map(); // shot id -> { sig, a, b }
let framesJob = 0, framesTimer = 0;
const strHash = (s) => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return x; };
const sceneSig = () => strHash(JSON.stringify([S().props, S().look, S().scans.map((x) => [x.id, x.visible, RT.has(x.id), x.up]), !!S().cut.rigs]));
const shotMoves = (sh) => SH.animated(sh).length > 0 || !!sh.follow || !!sh.aim.prop || !!sh.focusOn || S().props.some((pr) => !pr.hidden && ((LK.canMove(pr) && WK.walkFor(pr, sh)) || pr.link));
const frameSig = (sh, scene) => `${strHash(JSON.stringify([sh.rig, sh.base, sh.tracks, sh.aim, sh.body, sh.sw, sh.sh, sh.aspect, sh.squeeze, sh.roll, sh.dur, sh.tstop, sh.dof, sh.follow, sh.focusOn, sh.grade, fisheyeOf(sh)]))}:${scene}`;
const framingNow = () => (U.framing && U.framing.job === framesJob ? U.framing : null);
// The cards' frames are drawn on the monitor itself. Anything the user does stops that first and puts the cut back where they left it.
function cutSettle() { cutBlurStop(); const fr = framingNow(); framesJob++; clearTimeout(framesTimer); if (!fr) return; U.framing = null; if (fr.look && find('shot', fr.look)) U.look = fr.look; U.t = fr.t; }
function scheduleFrames(ms = 500) { clearTimeout(framesTimer); framesTimer = setTimeout(buildCutFrames, ms); }
async function buildCutFrames() {
  if (!U.cutOpen || U.cutPlaying || U.recording || frameBusy || !RT.size || VW.loadState.active) return; // a frame being saved asks again when done
  for (const id of [...cutFrames.keys()]) if (!find('shot', id)) cutFrames.delete(id);
  const scene = sceneSig(), need = S().shots.filter((sh) => { const f = cutFrames.get(sh.id); return !f || f.sig !== frameSig(sh, scene); });
  if (!need.length) return;
  cutBlurStop(); // the cards are drawn on the monitor: its held motion blur gives way
  const prev = framingNow(), job = ++framesJob, keep = prev ? { look: prev.look, t: prev.t } : { look: U.look, t: U.t }; // a pass still drawing holds the user's place, U.look does not
  const mine = () => job === framesJob && U.cutOpen && !U.cutPlaying && !U.recording;
  U.framing = { job, n: 0, of: need.length, look: keep.look, t: keep.t };
  renderViewTag();
  for (const sh of need) {
    const out = { sig: frameSig(sh, scene) };
    for (const tn of shotMoves(sh) ? [0, 1] : [0]) {
      U.look = sh.id; U.t = tn;
      await settle(tn ? 450 : 700);
      if (!mine()) { if (U.framing && U.framing.job === job) { U.framing = null; renderViewTag(); } return; }
      applyView(); IT.updateRigs(); IT.updatePeople();
      out[tn ? 'b' : 'a'] = grabFrame(THUMB_W); // thumbnail width: a shot that has no thumbnail yet takes this one (below)
    }
    cutFrames.set(sh.id, out);
    if (out.a && !A.T[sh.id]) setThumb(sh, out.a, out.sig); // the outline and the shot list get a frame too
    U.framing.n++;
    renderCut(); renderViewTag();
  }
  U.framing = null;
  U.look = keep.look && find('shot', keep.look) ? keep.look : U.look; U.t = keep.t;
  refresh(); saveLocal();
}
// One line on what happens in the shot.
function moveText(sh) {
  const an = SH.animated(sh), dist = travel(sh);
  const parts = an.filter((ch) => ch !== 'lens' && ch !== 'focus').map((ch) => {
    if (ch === 'pos') return `moves ${fmtLen(dist)}`;
    const k = SH.keysOf(sh, ch), d = k[k.length - 1].v - k[0].v, u = SH.CH[ch].unit;
    return `${SH.CH[ch].name.toLowerCase()} ${d >= 0 ? '+' : '−'}${u === 'm' ? fmtLen(Math.abs(d)) : Math.abs(d).toFixed(0) + '°'}`;
  });
  if (an.includes('lens')) parts.push('zoom');
  if (an.includes('focus')) parts.push('focus pull');
  const who = S().props.filter((pr) => LK.canMove(pr) && WK.walkFor(pr, sh)).map((pr) => pr.name);
  if (who.length) parts.push(`${who.join(', ')} ${who.length > 1 ? 'move' : 'moves'}`);
  const s = parts.join(', ');
  return s ? s[0].toUpperCase() + s.slice(1) : 'Static';
}
function renderCut() {
  const el = $('#cut');
  el.hidden = !U.cutOpen; setDock();
  $('#app').classList.toggle('cutmode', !!(U.cutOpen || U.recording));
  boardEl.hidden = !(U.cutOpen && U.cutBoard);
  renderCutSide();
  if (!U.cutOpen) { renderCut.ui = null; boardEl.replaceChildren(); return; }
  const ae = document.activeElement; // a card's seconds box being typed in is not redrawn under the keys (a checkbox in the bar is)
  if (ae && ae.tagName === 'INPUT' && (ae.type === 'number' || ae.type === 'text') && (el.contains(ae) || boardEl.contains(ae))) { renderCut.stale = true; return; }
  renderCut.stale = false;
  const old = el.querySelector('.cut-strip'), keepScroll = old ? old.scrollLeft : 0;
  const all = S().shots, seq = cutShots(), total = cutRuntime(), fr = framingNow();
  const curId = fr ? fr.look : U.look, cur = curId ? find('shot', curId) : null;
  // Changing the order or the line-up stops playback first, then finds the shot on the monitor again in the new order.
  const pause = () => { if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; U.cutHold = false; } cutSettle(); };
  const reidx = () => { const i = cutShots().findIndex((x) => x.id === U.look); if (i >= 0) U.cutIdx = i; };
  const move = (sh, d) => { const i = all.indexOf(sh), j = i + d; if (j < 0 || j >= all.length) return; pause(); all.splice(i, 1); all.splice(j, 0, sh); commit(); reidx(); refresh(); scheduleFrames(1200); };
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const mm = (v) => `${v < 30 ? +v.toFixed(1) : Math.round(v)}`;
  const slate = slates();
  const cards = all.map((sh) => {
    const on = sh.inCut !== false, f = cutFrames.get(sh.id), moves = shotMoves(sh), l0 = SH.chan(sh, 'lens', 0), l1 = SH.chan(sh, 'lens', sh.dur);
    const fps = fpsOf(sh), slow = slowLine(sh), cam = camOf(sh);
    const frame = (src, tag) => h('div', { class: 'cc-f', style: { aspectRatio: String(clamp(sh.aspect, 1, 2.4)) } }, src ? h('img', { src, alt: '', ondragstart: (e) => e.preventDefault() }) : null, tag ? h('i', null, tag) : null);
    const durIn = h('input', { type: 'number', min: 0.5, max: 600, step: 0.5, value: sh.dur, title: slow ? `Seconds of action on set. At ${fps} fps it ${slow}: ${+screenDur(sh).toFixed(2)} s on screen. Keyframes keep their place in the shot.` : 'Seconds on screen. Keyframes keep their place in the shot.', onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation(),
      onchange: () => { SH.scaleTime(sh, clamp(parseFloat(durIn.value) || sh.dur, 0.5, 600)); commit(); refresh(); scheduleFrames(800); }, onkeydown: (e) => { if (e.key === 'Enter') durIn.blur(); } });
    return h('div', { class: 'cutcard' + (curId === sh.id ? ' live' : '') + (on ? '' : ' off'), 'data-id': sh.id, title: 'Click to put this shot on the monitor. Drag it to another place in the cut. Double-click to edit it.', onclick: () => { if (!cardDrag.just) cutShow(sh); }, onpointerdown: (e) => cardPress(e, sh) },
      h('div', { class: 'cc-fr' }, frame((f && f.a) || A.T[sh.id], moves ? 'start' : ''), moves ? [h('span', { class: 'cc-to' }, '→'), frame(f && f.b, 'end')] : null),
      h('div', { class: 'cc-n' }, on ? h('b', { style: { color: sh.color }, title: 'Slate: the scene number and this setup\'s letter' }, slate.get(sh.id)) : null, h('span', { class: 'nm' }, sh.name), // left out: no slate, the letters close up
        cam ? h('span', { class: 'cc-cam', title: 'A and B cameras roll together on this setup' }, cam) : null,
        h('span', { class: 'du' + (slow ? ' slow' : ''), title: slow ? `On screen. Filmed at ${fps} fps, it ${slow}.` : 'On screen' }, `${+screenDur(sh).toFixed(2)} s`)),
      h('div', { class: 'cc-m' }, `${SH.rigOf(sh).short}  ·  ${Math.abs(l1 - l0) > 0.5 ? `${mm(l0)} to ${mm(l1)}` : mm(l0)}mm  ·  T${sh.tstop}${fps !== SH.FPS ? `  ·  ${+fps.toFixed(3)} fps` : ''}`),
      h('div', { class: 'cc-d' + (moves ? ' mv' : '') }, graded(sh.grade) ? h('i', { class: 'cc-gr', title: 'This shot has its own colour' }) : null, moveText(sh)),
      h('div', { class: 'cc-c' },
        h('button', { class: 'ic', title: 'Earlier in the cut', disabled: all.indexOf(sh) === 0, onclick: stop(() => move(sh, -1)) }, icon('left')),
        durIn, h('span', { class: 'unit' }, 's'),
        h('button', { class: 'ic', title: 'Later in the cut', disabled: all.indexOf(sh) === all.length - 1, onclick: stop(() => move(sh, 1)) }, icon('right')),
        h('span', { class: 'sp' }),
        h('button', { class: 'ic' + (on ? '' : ' out'), title: on ? 'In the cut. Click to leave it out' : 'Left out of the cut. Click to put it back', onclick: stop(() => { pause(); sh.inCut = !on; commit(); reidx(); refresh(); }) }, icon(on ? 'check' : 'add')),
        h('button', { class: 'tx', title: 'Back to the Scene, looking through this shot', onclick: stop(() => closeCut(sh.id)) }, 'Edit')));
  });
  // the whole cut on one line: a block per shot, as wide as it is long
  const tl = h('div', { class: 'cut-tl', title: 'Drag to scrub through the cut' });
  seq.forEach((sh, i) => {
    const b = h('div', { class: 'ct-b' + (curId === sh.id ? ' live' : ''), style: { flex: `${screenDur(sh)} 0 0`, borderTopColor: sh.color } }, h('span', null, h('b', null, slate.get(sh.id) || String(i + 1)), ` ${sh.name}`));
    const ts = new Set(); for (const [, k] of SH.ownTracks(sh)) if (k.length > 1) for (const q of k) ts.add(q.t); // keys the rig no longer uses move nothing
    for (const t of ts) b.append(h('i', { class: 'ct-k', style: { left: `${clamp(t / sh.dur, 0, 1) * 100}%` } }));
    for (const pr of S().props) {
      const w = LK.canMove(pr) ? WK.walkFor(pr, sh) : null, path = w && WK.pathOf(w); if (!path) continue;
      const a = w.start - WK.walkOffset(w, sh), l = clamp(a / sh.dur, 0, 1), r = clamp((a + WK.walkTime(w, path.L)) / sh.dur, 0, 1);
      if (r > l) b.append(h('i', { class: 'ct-w', style: { left: `${l * 100}%`, width: `${(r - l) * 100}%`, background: (pr.p && pr.p.color) || '#F9B86D' } }));
    }
    tl.append(b);
  });
  const head = h('i', { class: 'ct-head' }); tl.append(head);
  tl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !seq.length || !RT.size) return;
    // Read against the blocks as drawn: the press lands on the shot under the pointer, at that point of it, even while
    // a length just typed into a card is applied and its strip is still to be drawn.
    const at = (ev) => {
      const q = $('#cut .cut-tl'); if (!q) return;
      const s = cutShots(), bs = [...q.querySelectorAll('.ct-b')];
      if (bs.length !== s.length) { const r = q.getBoundingClientRect(); cutSeek(clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1) * cutRuntime()); return; }
      let i = bs.findIndex((b) => ev.clientX < b.getBoundingClientRect().right); if (i < 0) i = bs.length - 1;
      const r = bs[i].getBoundingClientRect(); let t = 0; for (let j = 0; j < i; j++) t += screenDur(s[j]);
      cutSeek(t + clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1) * screenDur(s[i]));
    };
    if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; renderCut(); }
    at(e); dragSession(e, at, () => scheduleFrames(1500), el);
  });
  const tcEl = h('b');
  const bar = h('div', { class: 'cut-bar' },
    h('button', { class: 'play' + (U.cutPlaying ? ' on' : ''), title: 'Play or pause the cut (Space)', onclick: cutToggle }, icon(U.cutPlaying ? 'pause' : 'play')),
    h('div', { class: 'tc' }, tcEl, h('small', null, ` / ${tcFmt(total)}`)),
    cur ? h('span', { class: 'now' }, h('i', { class: 'dot', style: { background: cur.color } }), slateName(cur)) : null,
    h('span', { class: 'info' }, !RT.size ? 'Load the scan to see the frames.' : `${pl(seq.length, 'shot')} in the cut${all.length > seq.length ? `, ${all.length - seq.length} left out` : ''}`),
    h('span', { class: 'sp' }),
    (() => { const i = h('input', { type: 'text', class: 'scene-no', value: sceneNo(), maxLength: 6, spellcheck: false, 'aria-label': 'Scene number', title: 'The scene number on the slates: scene 4 gives 4A, 4B, 4C',
      onkeydown: (e) => { if (e.key === 'Enter') i.blur(); }, onchange: () => { const v = i.value.trim().replace(/\s+/g, ''); S().sceneNo = /^\d{1,5}$/.test(v) ? Number(v) : v || 1; i.value = sceneNo(); commit(); refresh(); } });
      return h('label', { class: 'scene', title: i.title }, 'Scene', i); })(),
    seg([{ v: false, name: 'Monitor', title: 'One shot on the monitor, the others in a strip' }, { v: true, name: 'Board', title: 'Every shot at once, as a storyboard (B)' }], () => !!U.cutBoard, (v) => cutBoardSet(v)),
    check('Burn-in', () => S().cut.burn, (v) => { S().cut.burn = v; commit(); invalidate(); }, 'Slate and shot name, lens, timecode and project name in the corners, on screen and in the video'),
    check('Show other cameras', othersOn, setOthers, OTHERS_TIP),
    h('button', { class: 'btn' + (ui.cutSide !== false ? ' on' : ''), title: 'Colour and frame rate of the shot on the monitor, and the colour of every shot', onclick: () => setCutSide(ui.cutSide === false) }, 'Colour and frame rate'),
    (() => { const s = selectEl(VIDEO_SIZES, videoTall(), (v) => { S().cut.size = Number(v); commit(); }); s.title = 'Size of the exported video'; return s; })());
  const noShots = () => h('div', { class: 'none' }, 'No shots yet. Go to the Scene tab and add a camera: every shot you make lines up here.');
  const strip = h('div', { class: 'cut-strip' }, U.cutBoard ? null : cards.length ? cards : noShots());
  if (U.cutBoard) { const sc = boardEl.scrollTop; boardEl.replaceChildren(...(cards.length ? cards : [noShots()])); boardEl.scrollTop = sc; el.replaceChildren(...(seq.length ? [bar, tl] : [bar])); }
  else { boardEl.replaceChildren(); el.replaceChildren(...(seq.length ? [bar, tl, strip] : [bar, strip])); }
  strip.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false }); // a mouse wheel runs along the strip
  strip.scrollLeft = keepScroll;
  const live = strip.querySelector('.cutcard.live');
  if (live) { const a = live.offsetLeft - strip.offsetLeft, b = a + live.offsetWidth; if (a < strip.scrollLeft) strip.scrollLeft = Math.max(0, a - 12); else if (b > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = b - strip.clientWidth + 12; }
  renderCut.ui = { tcEl, head, last: '', ids: seq.map((x) => x.id), durs: seq.map(screenDur) };
  cutTick();
}
// Cheap per-frame update: cut timecode and playhead.
function cutTick() {
  const ui = renderCut.ui; if (!ui || !U.cutOpen) return;
  const fr = framingNow(), p = fr ? cutPos(fr.look, fr.t) : cutPos(), key = p.now == null ? 'x' : p.now.toFixed(3) + '/' + p.total;
  if (key === ui.last) return;
  ui.last = key;
  ui.tcEl.textContent = tcFmt(p.now || 0);
  ui.head.hidden = p.now == null;
  if (p.now != null) { // on the strip as drawn: a length typed into a card is drawn when the press that applied it ends
    let f = p.now / Math.max(1e-6, p.total);
    if (p.idx >= 0 && ui.ids.length === p.seq.length && ui.ids.every((id, i) => id === p.seq[i].id)) {
      let a = 0, all = 0; ui.durs.forEach((d, i) => { if (i < p.idx) a += d; all += d; });
      f = (a + clamp((p.now - p.t0) / Math.max(1e-6, screenDur(p.seq[p.idx])), 0, 1) * ui.durs[p.idx]) / Math.max(1e-6, all);
    }
    ui.head.style.left = `${f * 100}%`;
  }
}
// Double-click a card to edit that shot (delegated: the first click redraws the strip).
for (const host of [$('#cut'), boardEl]) host.addEventListener('dblclick', (e) => {
  const at = document.elementFromPoint(e.clientX, e.clientY), card = at && at.closest('.cutcard');
  if (card && !at.closest('input, button')) closeCut(card.dataset.id);
});
// Cards are dragged to a new place in the cut; the arrows on each card still move it one step at a time.
// The drop is read from the cards as drawn when the pointer lets go, so a redraw during the drag loses nothing.
const cardDrag = { on: false, just: false };
function cardPress(e, sh) {
  if (e.button !== 0 || e.target.closest('input, button, select, a')) return;
  const card = e.currentTarget, x0 = e.clientX, y0 = e.clientY, host = () => (U.cutBoard ? boardEl : $('#cut .cut-strip'));
  let ghost = null, gx = 0, gy = 0;
  const clear = () => { for (const c of document.querySelectorAll('.cutcard.drop-a, .cutcard.drop-b')) c.classList.remove('drop-a', 'drop-b'); };
  const place = (ev) => { // the card nearest the pointer in its row, and which side of it
    const hs = host(); if (!hs) return null;
    const r = hs.getBoundingClientRect(); if (ev.clientX < r.left - 40 || ev.clientX > r.right + 40 || ev.clientY < r.top - 60 || ev.clientY > r.bottom + 60) return null;
    let best = null, bd = Infinity;
    for (const c of hs.querySelectorAll('.cutcard')) {
      const q = c.getBoundingClientRect(), dy = ev.clientY < q.top ? q.top - ev.clientY : ev.clientY > q.bottom ? ev.clientY - q.bottom : 0, d = dy * 4 + Math.abs(ev.clientX - (q.left + q.width / 2));
      if (d < bd) { bd = d; best = { id: c.dataset.id, c, after: ev.clientX > q.left + q.width / 2 }; }
    }
    return best;
  };
  const mv = (ev) => {
    if (!cardDrag.on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      cardDrag.on = true;
      if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; U.cutHold = false; }
      cutSettle();
      const r = card.getBoundingClientRect(); gx = x0 - r.left; gy = y0 - r.top;
      ghost = card.cloneNode(true); ghost.classList.add('cc-ghost'); ghost.classList.remove('live'); Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px' });
      document.body.append(ghost); card.classList.add('dragging'); document.body.classList.add('cc-dragging');
    }
    ghost.style.transform = `translate(${ev.clientX - gx}px, ${ev.clientY - gy}px)`;
    const hs = host();
    if (hs) { const r = hs.getBoundingClientRect(); if (U.cutBoard) { if (ev.clientY < r.top + 40) hs.scrollTop -= 12; else if (ev.clientY > r.bottom - 40) hs.scrollTop += 12; } else if (ev.clientX < r.left + 50) hs.scrollLeft -= 14; else if (ev.clientX > r.right - 50) hs.scrollLeft += 14; }
    clear(); const d = place(ev); if (d && d.id !== sh.id) d.c.classList.add(d.after ? 'drop-a' : 'drop-b');
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
    if (!cardDrag.on) return;
    cardDrag.on = false; cardDrag.just = true; setTimeout(() => { cardDrag.just = false; }, 0); // the click that ends a drag does not also pick the card
    ghost.remove(); document.body.classList.remove('cc-dragging'); clear();
    const d = ev.type === 'pointerup' ? place(ev) : null;
    if (!d || !cutReorder(sh.id, d.id, d.after)) { renderCut(); scheduleFrames(1200); }
  };
  window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
}
// One shot to just before or after another in the cut. One Undo step; false when nothing moved.
function cutReorder(id, toId, after) {
  const all = S().shots, sh = find('shot', id); if (!sh || id === toId || !find('shot', toId)) return false;
  const was = all.indexOf(sh); all.splice(was, 1);
  let j = all.findIndex((x) => x.id === toId); if (after) j++;
  all.splice(j, 0, sh);
  if (!commit()) return false;
  if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; U.cutHold = false; }
  cutSettle(); const i = cutShots().findIndex((x) => x.id === U.look); if (i >= 0) U.cutIdx = i;
  refresh(); scheduleFrames(1200);
  return true;
}

// The Cut's side panel: the colour and the frame rate of the shot on the monitor, and the colour of every shot.
const cutSide = h('aside', { id: 'cutside', 'aria-label': 'Colour and frame rate', hidden: true });
$('#app').append(cutSide);
let gradeAll = false; // what the colour sliders set: the shot on the monitor (false) or every shot's base grade
// A click on a colour slider's track moves it there, so a double-click (back to 0) begins with a change of its own. A
// change waits a moment before it becomes an Undo step: a double-click that follows takes it over, one step in all. A
// key or a press anywhere else makes the step at once, so an Undo straight after takes back that change.
let gradeWait = null;
function gradeFlush() { const w = gradeWait; if (!w) return; gradeWait = null; clearTimeout(w.t); w.fn(); }
window.addEventListener('keydown', gradeFlush, true);
window.addEventListener('pointerdown', (e) => { if (gradeWait && e.target !== gradeWait.el) gradeFlush(); }, true);
function setCutSide(on) { ui.cutSide = !!on; saveUi(); renderCut(); }
function renderCutSide() {
  const show = !!(U.cutOpen || U.recording) && ui.cutSide !== false;
  cutSide.hidden = !show; $('#app').classList.toggle('cutside', show);
  if (!show || U.recording) return; // while the video is made the panel stays as it was
  const ae = document.activeElement, fr = framingNow(), cur = find('shot', fr ? fr.look : U.look), all = gradeAll || !cur, made = cutSide.made;
  if (ae && ae.type === 'range' && cutSide.contains(ae)) { // the slider in use stays: a drag, and both clicks of a double-click, land on it
    if (made && made.cur === cur && made.all === all && made.look === S().look) return made.sync();
    if (press.down) return;
  }
  const now = all ? S().look : cur.grade || {}, tgt = () => (all ? S().look : cur.grade || (cur.grade = {}));
  const after = () => { // one drag, one double-click or one button is one Undo step
    if (!all && cur.grade && !graded(cur.grade)) delete cur.grade;
    regraded(all ? S().shots : [cur]); commit(); renderCut(); scheduleFrames(1200);
  };
  const sl = GRADE.map((d) => {
    const v0 = +now[d.k] || 0, val = h('span', { class: 'val' }, d.fmt(v0));
    const el = h('input', { type: 'range', min: d.min, max: d.max, step: d.step, value: v0, title: d.tip, 'aria-label': d.name });
    const wait = () => { if (gradeWait && gradeWait.el !== el) gradeFlush(); if (gradeWait) clearTimeout(gradeWait.t); gradeWait = { el, fn: after, t: setTimeout(gradeFlush, 600) }; };
    const mine = () => !!gradeWait && gradeWait.el === el;
    el.addEventListener('pointerdown', () => { cutSettle(); if (mine()) clearTimeout(gradeWait.t); }); // the card drawing hands the monitor back first; a second click holds the step
    el.addEventListener('pointerup', () => { if (mine()) wait(); });
    el.addEventListener('input', () => { cutSettle(); const v = parseFloat(el.value); tgt()[d.k] = v; val.textContent = d.fmt(v); invalidate(); });
    el.addEventListener('change', wait);
    el.addEventListener('dblclick', () => { if (mine()) { clearTimeout(gradeWait.t); gradeWait = null; } tgt()[d.k] = 0; after(); });
    return { d, el, val, row: field(d.name, el, val) };
  });
  const rows = sl.map((x) => x.row);
  const has = graded(now), others = cur ? S().shots.filter((x) => x !== cur) : [];
  const reset = btn('Reset', () => { if (all) for (const d of GRADE) S().look[d.k] = 0; else delete cur.grade; after(); }, 'sm', all ? 'Every shot back to the scan as it was' : 'This shot back to the All shots colour');
  reset.disabled = !has;
  const copy = all ? null : btn('Copy to every shot', () => {
    for (const x of others) x.grade = { ...cur.grade };
    regraded(others); if (commit()) undoToast(`The colour of ${slated(cur)} is now on ${pl(others.length, 'other shot')}.`);
    renderCut(); scheduleFrames(1200);
  }, 'sm', 'Give every other shot this shot\'s colour');
  if (copy) copy.disabled = !has || !others.length;
  const sunBtn = all ? null : btn('Match the sun', () => matchSun(cur), 'sm', whereOf() ? 'A grade for the light at the time this setup is shot on the shooting day: warmer near sunrise and sunset, darker and bluer after. The scan itself is not relit.' : 'Set the place first: File, Plan the shooting day');
  const sync = () => { // the values again, in the same controls
    const g = all ? S().look : cur.grade || {};
    for (const x of sl) if (!(press.down && document.activeElement === x.el)) { x.el.value = +g[x.d.k] || 0; x.val.textContent = x.d.fmt(+g[x.d.k] || 0); }
    reset.disabled = !graded(g); if (copy) copy.disabled = !graded(g) || !others.length;
  };
  cutSide.made = { cur, all, look: S().look, sync };
  const speed = (sh) => { const slow = slowLine(sh); return `${fpsLine(sh)}: each frame is exposed for 1/${Math.round((fpsOf(sh) * 360) / shutterOf(sh))} s. ${slow ? `It ${slow}: ${+sh.dur.toFixed(2)} s of action fills ${+screenDur(sh).toFixed(2)} s on screen.` : 'It plays at normal speed.'}`; };
  cutSide.classList.toggle('notips', ui.tips === false);
  cutSide.replaceChildren(...flat([ /* no shot on the monitor: no Frame rate group, and no "null" written in its place */
    h('div', { class: 'insp-h' }, h('span', { class: 'kind' }, cur ? `Shot ${[slateOf(cur) || 'not in the cut', camOf(cur)].filter(Boolean).join(', ')}` : 'No shot on the monitor'), h('div', { class: 'title static' }, cur ? cur.name : 'Colour'),
      h('button', { class: 'btn ghost cs-x', title: 'Hide this panel. Colour and frame rate in the bar brings it back.', onclick: () => setCutSide(false) }, icon('close'))),
    h('div', { class: 'grp' }, h('h4', null, 'Colour'),
      cur ? field('Set for', seg([{ v: false, name: 'This shot', title: 'Only the shot on the monitor' }, { v: true, name: 'All shots', title: 'Every shot, and the Scene and the Plan too' }], () => all, (v) => { gradeAll = v; renderCutSide(); })) : null,
      rows, h('div', { class: 'btns' }, reset, copy, sunBtn),
      h('p', { class: 'tip' }, all ? 'On every shot, and in the Scene and the Plan too: brighten a dark scan here. Each shot\'s own colour adds to this.' : `Only ${cur.name}: through this shot, in the Cut, the video, saved frames and the shot list. It adds to the All shots colour.`)),
    cur ? h('div', { class: 'grp' }, h('h4', null, 'Frame rate'),
      field('Frame rate', numSelect(FPS_LIST, () => fpsOf(cur), (v) => { cur.fps = v; commit(); refresh(); scheduleFrames(800); }, (x) => `${x} fps`)),
      field('Shutter', numSelect(SHUTTERS, () => shutterOf(cur), (v) => { cur.shutter = v; commit(); renderCut(); }, (x) => `${x}°`)),
      h('p', { class: 'tip keep' }, speed(cur)),
      h('p', { class: 'tip' }, 'Film faster than 24 frames a second and the shot plays in slow motion: 48 fps runs twice as long on screen, 120 fps five times. The shutter angle sets the motion blur: 180° looks natural, less is crisper and more staccato (as in battle scenes), more is smoother. You see it in the video, in saved frames and on the monitor when paused; playback stays sharp.')) : null]));
}

// Records the cut as it plays, composited into a 16:9 frame with optional burn-ins.
let rec = null;
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
function drawRec(shot, tSec) {
  const { ctx, W, H } = rec, g = view.gate || { x: 0, y: 0, w: view.w, h: view.h }, k = canvas.width / view.w;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  let dw = W, dh = W / shot.aspect; if (dh > H) { dh = H; dw = H * shot.aspect; }
  const dx = (W - dw) / 2, dy = (H - dh) / 2;
  if (view.crop) ctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, dx, dy, dw, dh); // the canvas is the frame alone (VW.cropGate)
  else ctx.drawImage(canvas, g.x * k, g.y * k, g.w * k, g.h * k, dx, dy, dw, dh);
  const mark = (S().cut.mark || '').trim();
  if (mark) { // across the middle, faint, so the picture still reads
    ctx.save(); ctx.translate(dx + dw / 2, dy + dh / 2); ctx.rotate(-Math.atan2(dh, dw) * 0.6); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let ms = Math.min(dw, dh) / 7; ctx.font = `700 ${ms}px Inter, "Segoe UI", system-ui, sans-serif`; const wide = ctx.measureText(mark).width, room = Math.min(dw, dh * 1.6) * 0.86; if (wide > room) { ms *= room / wide; ctx.font = `700 ${ms}px Inter, "Segoe UI", system-ui, sans-serif`; }
    ctx.lineWidth = Math.max(1, ms / 30); ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.strokeText(mark, 0, 0); ctx.fillText(mark, 0, 0); ctx.restore();
  }
  if (!S().cut.burn) return;
  const fs = Math.round(Math.min(H, W * 0.75) / 36), pad = fs * 0.8;
  ctx.font = `600 ${fs}px Inter, "Segoe UI", system-ui, sans-serif`; ctx.textBaseline = 'top'; ctx.shadowColor = 'rgba(0,0,0,.9)'; ctx.shadowBlur = 6; ctx.fillStyle = '#EEF1F3';
  const lens = IT.getLiveLens();
  ctx.textAlign = 'left'; ctx.fillText(slateName(shot), dx + pad, dy + pad);
  ctx.textAlign = 'right'; ctx.fillText(`${lens < 30 ? +lens.toFixed(1) : Math.round(lens)}mm  T${shot.tstop}${fpsOf(shot) !== SH.FPS ? `  ${+fpsOf(shot).toFixed(3)} fps` : ''}`, dx + dw - pad, dy + pad);
  const f = Math.floor((tSec % 1) * 24 + 1e-6);
  ctx.textBaseline = 'bottom'; ctx.textAlign = 'left'; ctx.fillText(`${String(Math.floor(tSec / 60)).padStart(2, '0')}:${String(Math.floor(tSec % 60)).padStart(2, '0')}:${String(f).padStart(2, '0')}`, dx + pad, dy + dh - pad);
  ctx.textAlign = 'right'; ctx.fillText(S().name, dx + dw - pad, dy + dh - pad);
  ctx.shadowBlur = 0;
}
function recFrame() { // real-time fallback path
  if (!rec || rec.offline || (U.cutHold && !rec.ending) || !rec.started || !view.gate) return;
  const shot = lookShot(); if (!shot) return;
  drawRec(shot, rec.done + U.t * screenDur(shot));
  if (rec.track && rec.track.requestFrame) rec.track.requestFrame();
}
// Renders the cut frame by frame at 24 fps and encodes it to MP4, so the file runs exactly as
// long as the cut whatever the speed of the machine. Falls back to live capture without WebCodecs.
// Sizes are the longer side of a wide frame; quality is how much room the picture gets, in megabits a second.
const VIDEO_SIZES = [{ v: 2160, name: '4K, 3840 × 2160' }, { v: 1080, name: 'Full HD, 1920 × 1080' }, { v: 720, name: 'HD, 1280 × 720' }];
const VIDEO_MBITS = { 2160: { small: 18, good: 45, best: 80 }, 1080: { small: 5, good: 14, best: 24 }, 720: { small: 2.5, good: 8, best: 14 } };
const VIDEO_QUALITY = [{ v: 'small', name: 'Small, for messages' }, { v: 'good', name: 'Good' }, { v: 'best', name: 'Best, for a big screen' }];
const videoTall = (o = S().cut) => (VIDEO_MBITS[o.size] ? o.size : 1080);
const videoBits = (o = S().cut) => Math.round((VIDEO_MBITS[videoTall(o)][o.quality] || VIDEO_MBITS[videoTall(o)].good) * 1e6);
// The frame: 16:9 with bars, or the first shot's own shape (Export, "The shot's own shape"), so a tall 9:16 cut fills a phone.
function videoFrame(seq, o) {
  const H = videoTall(o), W = Math.round((H * 16) / 9), a = seq.length ? seq[0].aspect : 16 / 9, even = (v) => Math.max(2, Math.round(v / 2) * 2);
  if (S().cut.shape !== 'shot') return { W, H };
  return a >= 1 ? { W, H: even(W / a) } : { W: even(W * a), H: W };
}
async function videoConfig({ W, H }, o) {
  const cfg = { width: W, height: H, bitrate: videoBits(o), framerate: 24 };
  for (const codec of ['avc1.640028', 'avc1.640033', 'vp09.00.40.08', 'vp09.00.51.08']) { // plays everywhere first; the second of each allows bigger pictures
    const sup = await VideoEncoder.isConfigSupported({ ...cfg, codec }).catch(() => null);
    if (sup && sup.supported) return { cfg: { ...cfg, codec }, mux: codec.startsWith('avc') ? 'avc' : 'vp9' };
  }
  return null;
}
// The view stands aside while frames are drawn into files (the video, a picture of every shot): nothing else can be
// pressed, each shot is drawn alone at the size it is wanted, and whatever happens the app comes back whole.
async function studio(first, work, back = true) { // back: to the tab it was started from; the video itself ends on the Cut
  const was = document.title, inCutNow = U.cutOpen; let err = null, stopped = false, awake = null;
  if (!U.cutOpen) openCut();
  cutSettle();
  U.recording = true; U.stopRec = false; U.cutOpen = false; U.recProgress = 0; U.recFrom = performance.now(); $('#toast').hidden = true; // an Undo toast must not be pressed while the frames are drawn
  $('#app').classList.remove('clean'); $('#app').classList.add('busy'); // nothing else can be pressed while the frames are drawn
  IT.setGizmoEnabled(false);
  VW.holdView(() => true); // every frame is drawn here, the frame loop stands aside
  try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { if (U.recording) awake = w; else w.release(); }, () => {}); } catch { /* the computer may sleep, as before */ }
  try {
    letGo(); cutLook(first.id); // the Cut strip goes (now, not after a box just ticked) and the view grows taller: the view takes
    VW.applyResolution(); applyView(); // its new size before the frozen picture is taken, or that picture would be stretched and each new frame drawn in the wrong place
    updateBurn(); // the paused monitor's slate and timecode leave the screen now: the held frame loop would not clear them
    U.recRatio = 1; // the scan's full detail, as for a still frame; the size is the frame's own (below)
    U.cutPlaying = true; U.playing = true; U.cutHold = true; U.cutHoldUntil = Infinity;
    await work();
    stopped = !!U.stopRec;
  } catch (e) { err = e; stopped = !!U.stopRec; }
  finally { // whatever happened, the app comes back whole, on the Cut tab, at the first shot
    U.recording = false; U.recRatio = 0; rec = null; U.stopRec = false; if (!VW.uncrop()) VW.applyQualityNow(); VW.holdView(null); VW.blur.free(); IT.setGizmoEnabled(true);
    $('#app').classList.remove('busy'); document.title = was; if (awake) awake.release().catch(() => {});
    U.cutOpen = true; U.cutBoard = false;
    const top = cutShots()[0]; if (top) { U.cutIdx = 0; U.look = top.id; U.sel = { t: 'shot', id: top.id }; U.t = 0; }
    stopCut(); if (back && !inCutNow) closeCut();
  }
  return { err, stopped };
}
// The studio turns to a shot. Only the frame is drawn, at the size it is wanted: a tall shot is not drawn as a wide picture many times its size.
async function studioShot(shot, W, H) {
  U.cutIdx = Math.max(0, cutShots().indexOf(shot)); cutLook(shot.id); U.t = 0; poseAt(0);
  let dw = W, dh = W / shot.aspect; if (dh > H) { dh = H; dw = H * shot.aspect; }
  const g = view.gate, px = Math.round(Math.max(dw, dh));
  VW.cropGate(U.maxRecRatio && g ? Math.min(px, Math.round(Math.max(g.w, g.h) * U.maxRecRatio)) : px);
  await VW.settleView(1400, () => U.stopRec); // detail settles on the new angle
}
function studioAt(k) { U.recProgress = k; renderViewTag(); document.title = `${Math.round(k * 100)}%, ${S().name}`; } // the tab says how far it is
// Renders groups of shots frame by frame at 24 fps, one MP4 a group, so each file runs exactly as long as the shots do
// whatever the speed of the machine. Gives [{ blob, n, W, H }], or null after saying what happened.
async function makeVideos(groups, o, back = true) {
  const FPS = 24, sizes = groups.map((g) => videoFrame(g, o)), cfgs = []; let encErr = null, done = 0, enc = null; const made = [];
  for (const z of sizes) { const c = await videoConfig(z, o); if (!c) return false; cfgs.push(c); }
  if (U.recording) return null; // a second press while the encoder was being checked
  const splits = groups.map((seq) => frameSplit(seq, FPS)), total = splits.flat().reduce((a, b) => a + b, 0);
  const { err, stopped } = await studio(groups[0][0], async () => {
    const blurN = blurWanted() && VW.blur.can() ? BLUR_N.video : 1; // motion blur from each shot's shutter (the Export dialog's check)
    for (let k = 0; k < groups.length && !U.stopRec && !encErr; k++) {
      const { W, H } = sizes[k], out = h('canvas', { width: W, height: H });
      const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: cfgs[k].mux, width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
      enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { encErr = e; } });
      enc.configure(cfgs[k].cfg);
      rec = { ctx: out.getContext('2d'), W, H, done: 0, offline: true };
      let n = 0;
      for (let i = 0; i < groups[k].length && !U.stopRec && !encErr; i++) {
        const shot = groups[k][i], frames = splits[k][i]; // slow motion: more frames for the same action
        await studioShot(shot, W, H);
        for (let f = 0; f < frames && !U.stopRec && !encErr; f++) {
          const tn = frames > 1 ? f / (frames - 1) : 0; U.t = tn;
          if (!(await shutterFrame(shot, tn, blurN, { abort: () => !!U.stopRec }))) break; // waits for the splat sort, as every frame does
          drawRec(shot, n / FPS); VW.freezeShow();
          const vf = new VideoFrame(out, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
          enc.encode(vf, { keyFrame: n % (FPS * 2) === 0 }); vf.close();
          n++; done++;
          if (done % 6 === 0) studioAt(done / total);
          await sleep(0); // Esc and the progress get their turn
          while (enc.encodeQueueSize > 6) await nextFrame();
        }
      }
      if (!U.stopRec && !encErr) { await enc.flush(); muxer.finalize(); made.push({ blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), n, W, H }); }
      enc.close(); enc = null;
    }
  }, back);
  try { if (enc) enc.close(); } catch { /* already closed */ }
  if (stopped) { toast('Export cancelled. Nothing was saved.', 4000); return null; }
  if (err || encErr || made.length < groups.length || made.some((m) => !m.blob.size)) { console.warn('Video:', err || encErr); toast('The video could not be made on this computer. Try HD, 1280 × 720 in Export.', 7000); return null; }
  return made;
}
// At the size asked for, or the biggest below it this computer can make (a square 4K frame is too big for most): made.note
// then says so. Gives false when it can make none, null when it was cancelled or went wrong.
async function makeVideosFit(groups, back) {
  let made = await makeVideos(groups, undefined, back);
  for (const z of VIDEO_SIZES.filter((x) => x.v < videoTall())) {
    if (made !== false) break;
    made = await makeVideos(groups, { size: z.v, quality: S().cut.quality }, back);
    if (made) made.note = `This computer cannot make it at ${VIDEO_SIZES.find((x) => x.v === videoTall()).name.split(',')[0]} in this shape, so it is ${z.name.split(',')[0]}.`;
  }
  return made;
}
// Export, Previs video: the whole cut, one shot of it, or every shot as a file of its own. Gives the first video's blob.
async function exportCut({ what = 'cut' } = {}) {
  const seq = cutShots();
  if (!seq.length) return toast('No shots in the cut yet. Add a camera first.', 3500);
  if (!RT.size) return toast('Load the scan first.');
  if (U.recording || VW.loadState.active) return;
  closeModal(); closeMenu();
  if (U.tool !== 'select') setTool('select');
  await OUT.ready(); // may ask about the folder: only possible straight after the click, not when the video is done
  if (!window.VideoEncoder) return exportCutLive();
  const groups = what === 'each' ? seq.map((x) => [x]) : seq.some((x) => x.id === what) ? [seq.filter((x) => x.id === what)] : [seq];
  const names = groups.map((g) => outName(what === 'cut' || groups[0].length > 1 ? 'previs' : slated(g[0]), 'mp4'));
  const made = await makeVideosFit(groups, false);
  if (made === false && what !== 'cut') { toast('This browser can only make a video of the whole cut. Chrome and Edge can make one of each shot.', 7000); return null; }
  if (made === false) return exportCutLive();
  if (!made) return null;
  const files = [];
  for (let i = 0; i < made.length; i++) files.push(Object.assign(stamped(await OUT.save(names[i], made[i].blob, 'video/mp4'), groups[i].length === 1 && what !== 'cut' ? `${slated(groups[i][0])}, ${runFmt(made[i].n / 24)} long` : `the previs, ${cutWords()}`), { secs: made[i].n / 24, W: made[i].W, H: made[i].H }));
  if (what === 'cut') lastMovie = { pid: store.pid, name: files[0].name };
  videoDone(files, made.note);
  return made[0].blob;
}
let lastMovie = null; // the previs last made of this project: the edit list points at it by name
// How many video frames each shot of the cut gets. The cuts fall on the frame nearest to where each shot ends on the
// running clock, so the rounding never adds up: four 0.5 s shots shot at 25 fps (0.52 s each on screen at 24 fps) make
// 13, 12, 13 and 12 frames, 50 in all, 2.083 s as the cut runs, not 4 × 13 = 52 (TV-08). Every shot keeps one frame at least.
function frameSplit(seq, fps) {
  const out = []; let clock = 0, prev = 0;
  for (const sh of seq) { clock += screenDur(sh); const cut = Math.max(prev + 1, Math.round(clock * fps)); out.push(cut - prev); prev = cut; }
  return out;
}
function exportCutLive() {
  const seq = cutShots();
  if (!window.MediaRecorder) return toast('This browser cannot record video. Use Chrome.');
  const { W, H } = videoFrame(seq);
  const out = h('canvas', { width: W, height: H });
  const ctx = out.getContext('2d');
  const stream = out.captureStream(0);
  const mime = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBits() });
  const chunks = []; mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  return new Promise((resolve) => {
    rec = { ctx, W, H, done: 0, track: stream.getVideoTracks()[0], mr, mime, chunks, resolve, started: false, ending: false };
    if (!U.cutOpen) openCut();
    cutSettle();
    U.recording = true; U.stopRec = false; U.cutOpen = false; $('#toast').hidden = true;
    $('#app').classList.remove('clean'); $('#app').classList.add('busy');
    IT.setGizmoEnabled(false);
    cutLook(seq[0].id); applyView();
    // render the frame gate at (at least) output resolution
    U.recRatio = Math.min(U.maxRecRatio || 3, clamp(W / Math.max(200, view.gate ? view.gate.w : view.w), 1, 3)); VW.applyQualityNow();
    U.cutIdx = 0; U.cutPlaying = true; U.playing = true; U.t = 0;
    holdCut(1600);
    refresh();
  });
}
function finishRec() {
  const r = rec; if (!r || r.ending) return;
  r.ending = true;
  recFrame();
  const doneAll = () => {
    const stopped = !!U.stopRec;
    U.recording = false; U.recRatio = 0; rec = null; U.stopRec = false; VW.applyQualityNow(); IT.setGizmoEnabled(true);
    $('#app').classList.remove('busy');
    U.cutOpen = true; stopCut();
    const ext = r.mime.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(r.chunks, { type: r.mime.split(';')[0] });
    if (stopped) { toast('Export cancelled. Nothing was saved.', 4000); return r.resolve(null); }
    if (blob.size) OUT.save(outName('previs', ext), blob).then((f) => videoDone([{ ...stamped(f, `the previs, ${cutWords()}`), secs: cutRuntime(), W: r.W, H: r.H }], blurWanted() ? 'It was recorded as the cut played, so it has no motion blur.' : '')); // this browser cannot draw the video frame by frame
    else toast('Nothing was recorded.');
    r.resolve(blob);
  };
  r.mr.onstop = doneAll;
  U.cutHold = true; U.cutHoldUntil = Infinity;
  if (r.mr.state === 'inactive') doneAll(); else r.mr.stop();
}

// ---------- plan capture, kit list, track under a move ----------
let planBusy = false;
async function capturePlan(type = 'image/jpeg') {
  if (planBusy || U.recording || !RT.size) return null;
  planBusy = true; $('#app').classList.add('busy'); // nothing is pressed while the plan has the view
  const cutKeep = U.cutOpen ? { board: U.cutBoard, look: (framingNow() || U).look, t: (framingNow() || U).t } : null;
  if (cutKeep) closeCut(); // the plan needs outlines and labels, and the camera to itself
  if (U.tool !== 'select') setTool('select');
  const keep = { look: U.look, plan: U.plan, sel: U.sel, labels: U.labels, t: U.t };
  let url = null;
  try {
    U.sel = null; U.labels = true;
    if (U.look) { U.look = null; }
    if (!U.plan) { refresh(); VW.enterPlan(true); } // the panels first, so the plan is framed for the view it is drawn in
    U.recRatio = Math.min(U.maxRecRatio || 3, 2); VW.applyQualityNow(); // drawn at twice the screen, so the plan prints sharp
    refresh();
    await settle(2600);
    applyView();
    const cv = VW.renderNow(); updateLabels();
    const k = cv.width / view.w;
    const out = h('canvas', { width: cv.width, height: cv.height }), ctx = out.getContext('2d');
    ctx.drawImage(cv, 0, 0);
    ctx.font = `600 ${13.5 * k}px Inter, "Segoe UI", system-ui, sans-serif`; ctx.textBaseline = 'middle';
    for (const l of IT.visibleLabels()) { ctx.fillStyle = l.color; ctx.fillRect(l.x * k, l.y * k, l.w * k, l.h * k); ctx.fillStyle = l.ink; ctx.fillText(l.text, (l.x + 8) * k, (l.y + l.h / 2 + 1) * k); }
    drawScaleBar(ctx, k, out.height); // the plan printed or sent on keeps its scale
    url = out.toDataURL(type, 0.92);
  } finally { // everything goes back as it was: the view, the selection, the playhead, the cut
    U.recRatio = 0; VW.applyQualityNow();
    if (!keep.plan && U.plan) VW.enterPlan(false);
    U.sel = keep.sel && find(keep.sel.t, keep.sel.id) ? keep.sel : null; U.labels = keep.labels;
    if (keep.look && find('shot', keep.look)) { U.look = keep.look; U.t = keep.t; }
    if (cutKeep) {
      openCut();
      if (cutKeep.look && find('shot', cutKeep.look)) { U.look = cutKeep.look; U.sel = { t: 'shot', id: cutKeep.look }; U.t = cutKeep.t; const i = cutShots().findIndex((x) => x.id === cutKeep.look); if (i >= 0) U.cutIdx = i; }
      U.cutBoard = cutKeep.board;
    }
    planBusy = false; if (!U.recording) $('#app').classList.remove('busy');
    refresh();
  }
  return url;
}
const picBlob = async (dataUrl) => (await fetch(dataUrl)).blob();
async function savePlanPng() {
  if (!RT.size) return toast('Load the scan first.');
  if (planBusy) return;
  toast('Drawing the floor plan…', 5000);
  await OUT.ready();
  const url = await capturePlan('image/png'); if (!url) return;
  await sendOut(outName('floor plan', 'png'), await picBlob(url), 'image/png', 'Floor plan');
}
function kitList() {
  const m = new Map();
  for (const pr of S().props) {
    const line = PR.catEntry(pr.kind).isPerson ? 'People (stand-ins)' : PR.kitLine(pr);
    const e = m.get(line) || { line, n: 0, bad: 0 }; e.n++;
    const fit = RT.size ? IT.fitCheck(pr) : null; if (fit && !fit.clear) e.bad++;
    m.set(line, e);
  }
  // Camera rigs (TV-13). Setups are shot one after another, so a tripod used by four shots is one tripod: what is needed is
  // the most in use at once, in one setup (an A and a B camera rolling together are one setup). Shots left out of the cut
  // are not shot and not counted. uses: how many shots use it, and which.
  const sl = slates(), rigs = new Map();
  for (const sh of cutShots()) {
    const fit = RT.size ? IT.rigFit(sh) : null, setup = sh.pair || sh.id, here = new Map();
    for (const line of SH.rigKit(sh)) here.set(line, (here.get(line) || 0) + 1);
    for (const [line, k] of here) {
      const e = rigs.get(line) || { line, per: new Map(), uses: 0, on: [], bad: 0 };
      e.per.set(setup, (e.per.get(setup) || 0) + k); e.uses++; e.on.push(sl.get(sh.id) || sh.name); if (fit && !fit.clear) e.bad++;
      rigs.set(line, e);
    }
  }
  for (const r of rigs.values()) { const e = m.get(r.line) || { line: r.line, n: 0, bad: 0 }; e.n += Math.max(...r.per.values()); e.bad += r.bad; e.uses = r.uses; e.on = r.on; m.set(r.line, e); }
  // A frame rate or a shutter other than 24 fps and 180°: the camera has to be set for it, and able to do it.
  const speeds = new Map();
  for (const sh of S().shots) if (fpsOf(sh) !== SH.FPS || shutterOf(sh) !== 180) { const k = `Camera at ${fpsLine(sh)} shutter`, e = speeds.get(k) || { k, n: 0, bad: 0, noFit: true, on: [] }; e.n++; e.on.push(sl.get(sh.id) || sh.name); speeds.set(k, e); }
  for (const e of speeds.values()) m.set(e.k, { ...e, line: `${e.k} (${e.on.join(', ')})` });
  return [...m.values()];
}
// Put real track under a camera move: straight if the path is straight, otherwise the circle that fits it.
function layTrack(shot) {
  const pts = pathPoints(shot, 40), last = pts.length - 1;
  let run = 0; for (let i = 1; i <= last; i++) run += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  { // straight first, judged on every point: a push in and back out ends where it began and is still a straight track
    const a0 = pts[0]; let far = a0, fd = 0;
    for (const p of pts) { const d = Math.hypot(p.x - a0.x, p.z - a0.z); if (d > fd) { fd = d; far = p; } }
    const ux = fd ? (far.x - a0.x) / fd : 0, uz = fd ? (far.z - a0.z) / fd : 0;
    if (fd >= 0.3 && pts.every((p) => Math.abs((p.x - a0.x) * uz - (p.z - a0.z) * ux) < 0.05 * fd)) {
      let lo = 0, hi = 0; for (const p of pts) { const s = (p.x - a0.x) * ux + (p.z - a0.z) * uz; lo = Math.min(lo, s); hi = Math.max(hi, s); }
      const span = hi - lo, c = new THREE.Vector3(a0.x + (ux * (lo + hi)) / 2, (a0.y + far.y) / 2, a0.z + (uz * (lo + hi)) / 2), g = VW.groundBelow(c);
      addProp('track', new THREE.Vector3(c.x, g == null ? c.y - 1.2 : g, c.z), { p: { length: Math.ceil((span + 1.2) / 0.61) * 0.61 }, rotY: deg(Math.atan2(ux, uz)) });
      return toast(`Straight track laid: ${fmtLen(span)} of travel plus run-off.`);
    }
  }
  const loop = run > 1 && Math.hypot(pts[last].x - pts[0].x, pts[last].z - pts[0].z) < run * 0.08; // ends where it began: all the way round
  const a = pts[0], b = loop ? pts[Math.round((last * 2) / 3)] : pts[last], mid = loop ? pts[Math.round(last / 3)] : pts[Math.round(last / 2)];
  const floor = (p) => { const g = VW.groundBelow(p); return g == null ? p.y - 1.2 : g; };
  const chord = new THREE.Vector3(b.x - a.x, 0, b.z - a.z), L = chord.length();
  if (L < 0.3) return toast('This move does not travel along the floor, so there is no track to lay.', 4000);
  const sag = Math.abs(chord.x * (mid.z - a.z) - chord.z * (mid.x - a.x)) / L; // how far the middle of the move sits off the straight line
  const det = 2 * (a.x * (mid.z - b.z) + mid.x * (b.z - a.z) + b.x * (a.z - mid.z)); // 0: the three points are in a line, there is no circle
  if ((!loop && sag < 0.05 * L) || Math.abs(det) < 1e-6) {
    // the track spans every point of the move along that line, so a push in and back out is covered to its far end
    const dir = chord.clone().normalize(); let lo = 0, hi = 0;
    for (const p of pts) { const s = (p.x - a.x) * dir.x + (p.z - a.z) * dir.z; lo = Math.min(lo, s); hi = Math.max(hi, s); }
    const span = hi - lo, c = new THREE.Vector3(a.x + (dir.x * (lo + hi)) / 2, (a.y + b.y) / 2, a.z + (dir.z * (lo + hi)) / 2);
    addProp('track', new THREE.Vector3(c.x, floor(c), c.z), { p: { length: Math.ceil((span + 1.2) / 0.61) * 0.61 }, rotY: deg(Math.atan2(chord.x, chord.z)) });
    toast(`Straight track laid: ${fmtLen(span)} of travel plus run-off.`);
  } else {
    // circle through start, middle and end in plan
    const ax = a.x, az = a.z, bx = mid.x, bz = mid.z, cx = b.x, cz = b.z;
    const d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
    const ux = ((ax * ax + az * az) * (bz - cz) + (bx * bx + bz * bz) * (cz - az) + (cx * cx + cz * cz) * (az - bz)) / d;
    const uz = ((ax * ax + az * az) * (cx - bx) + (bx * bx + bz * bz) * (ax - cx) + (cx * cx + cz * cz) * (bx - ax)) / d;
    const R = Math.hypot(ax - ux, az - uz);
    const a0 = Math.atan2(az - uz, ax - ux), a1 = Math.atan2(cz - uz, cx - ux);
    let sweep = a1 - a0; const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross > 0 && sweep < 0) sweep += Math.PI * 2; if (cross < 0 && sweep > 0) sweep -= Math.PI * 2;
    const arc = loop ? 360 : clamp(Math.ceil(deg(Math.abs(sweep)) / 15) * 15, 15, 360);
    const start = loop || sweep >= 0 ? a0 : a1;
    addProp('trackcurve', new THREE.Vector3(ux, floor(a), uz), { p: { diameter: +(R * 2).toFixed(2), arc }, rotY: deg(-start) });
    toast(`Curved track laid on a ${fmtLen(R * 2)} circle.`);
  }
}

// ---------- the bar over the view: move, rotate, scale, and what snaps ----------
// Laid out as Unreal's is. It is there while something that can be moved is selected. Everything on it has a word or a
// tip, and nothing snaps until it is switched on here.
Object.assign(IT.gizmoSet, ui.gizmo || {});
IT.gizmo.mode = ui.gizmoMode === 'turn' ? 'turn' : 'move';
const gizBar = h('div', { id: 'gizbar', role: 'toolbar', 'aria-label': 'Move, rotate and scale', hidden: true }), gizRead = h('div', { id: 'gizread', 'aria-hidden': 'true', hidden: true }, h('b'), h('span'));
stage.append(gizBar, gizRead);
const GRID_M = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5], GRID_FT = [1 / 12, 0.25, 0.5, 1, 2, 5, 10].map((v) => v * 0.3048), ANGLES = [1, 5, 10, 15, 30, 45, 90], SIZES = [0.1, 0.25, 0.5];
const gridWord = (v) => (S().units === 'ft' ? (v < 0.3 ? `${Math.round(v / 0.0254)} in` : `${+(v / 0.3048).toFixed(1)} ft`) : v < 1 ? `${Math.round(v * 100)} cm` : `${v} m`);
function setGizmo(o) { Object.assign(IT.gizmoSet, o); ui.gizmo = { ...IT.gizmoSet }; saveUi(); setupGizmo(); renderGizmoBar(); }
function gizmoMode(m) {
  const held = IT.gizmoHeld(); if (!held) return;
  if (m === 'size' && !held.can.size) return toast('Only your own 3D models can be resized here. Everything else is its real size: change it in the panel on the right.', 4500);
  if (m === 'turn' && !held.can.turn) return toast('This one has nothing to turn.', 2500);
  IT.gizmo.mode = m; if (m !== 'size') { ui.gizmoMode = m; saveUi(); } renderGizmoBar(); invalidate();
}
function dropGround() { const d = IT.dropToGround(); if (d == null) return toast('There is no floor under it in the scan.', 3000); toast(Math.abs(d) < 0.005 ? 'It is on the ground already.' : `${d > 0 ? 'Down' : 'Up'} ${fmtLen(Math.abs(d))}, onto the ground.`, 2500); }
let gizSig = '';
function renderGizmoBar() {
  const held = !U.cutOpen && !U.recording && !U.pbPreview ? IT.gizmoHeld() : null, s = IT.gizmoSet, sig = held ? JSON.stringify([held.mode, held.can, held.t, IT.canGround(), s, S().units, !!activeShot()]) : '';
  if (sig === gizSig) return; gizSig = sig; gizBar.hidden = !held; if (!held) return;
  const b = (ic, label, on, go, title, cls = '') => h('button', { class: `gb${on ? ' on' : ''} ${cls}`, 'aria-pressed': on == null ? null : String(!!on), title, 'aria-label': label, onclick: go }, icon(ic), h('span', { class: 'lb' }, label));
  const mode = (m, ic, name, key, tip, can = true) => b(ic, name, held.mode === m, () => gizmoMode(m), `${name} (${key}). ${tip}`, can ? '' : 'off');
  const step = (ic, name, on, word, list, words, put, tip) => h('div', { class: 'gsplit' + (on ? ' on' : '') }, b(ic, name, on, () => put({ on: !on }), `${tip} ${on ? 'On' : 'Off'}: click to turn it ${on ? 'off' : 'on'}. Hold Ctrl in a drag to do the opposite for a moment`),
    h('button', { class: 'gb gv', title: `${name}: how far each step is`, 'data-menu': 'giz' + ic, onclick: (e) => { const a = e.currentTarget; if (menu.close) return closeMenu(); menu(a, (m) => { for (const v of list) mitem(m, words(v), () => put({ on: true, v }), Math.abs(v - word) < 1e-6 ? 'check' : null); mitem(m, 'Off', () => put({ on: false }), on ? null : 'check'); }); } }, words(word), icon('down')));
  const grid = S().units === 'ft' ? GRID_FT : GRID_M;
  gizBar.replaceChildren(...[
    h('div', { class: 'gg' }, mode('move', 'move', 'Move', 'W', 'Drag an arrow, a square between two arrows, or the ball in the middle'), mode('turn', 'rotate', 'Rotate', 'E', 'Drag an arc to turn it', held.can.turn), mode('size', 'scale', 'Scale', 'R', held.can.size ? 'Drag to make it bigger or smaller' : 'For your own 3D models only: everything else is its real size', held.can.size)),
    h('div', { class: 'gg' }, b(s.space === 'local' ? 'box' : 'globe', s.space === 'local' ? 'Local' : 'World', null, () => setGizmo({ space: s.space === 'local' ? 'world' : 'local' }), s.space === 'local' ? 'Local: the arrows follow the way it faces. Click for World' : 'World: the arrows follow the scan. Click for Local, the way it faces')),
    h('div', { class: 'gg' },
      step('grid', 'Grid', s.gridOn, s.grid, grid, gridWord, (o) => setGizmo({ gridOn: o.on, ...(o.v ? { grid: o.v } : {}) }), 'Move in even steps.'),
      step('angle', 'Angle', s.angleOn, s.angle, ANGLES, (v) => `${v}°`, (o) => setGizmo({ angleOn: o.on, ...(o.v ? { angle: o.v } : {}) }), 'Turn in even steps.'),
      held.can.size ? step('scale', 'Size', s.scaleOn, s.scale, SIZES, (v) => `${v}×`, (o) => setGizmo({ scaleOn: o.on, ...(o.v ? { scale: o.v } : {}) }), 'Resize in even steps.') : null),
    IT.canGround() ? h('div', { class: 'gg' },
      b('ground', 'Snap to ground', s.ground, () => { setGizmo({ ground: !s.ground }); }, `Snap to ground: ${s.ground ? 'on. It stays standing on the floor as you move it, up ramps and steps. Click to turn it off' : 'off. It goes exactly where you drag it. Click to keep it standing on the floor as it moves'}`),
      b('drop', 'Drop to ground', null, dropGround, `Put it down on the ground under it, once${activeShot() ? '' : ' (End)'}`)) : null].filter(Boolean));
}
// The numbers of the drag, beside the handles.
IT.gizmoHooks.readout = (o) => { gizRead.hidden = !o; if (!o) return; gizRead.className = o.axis ? 'r' + o.axis : ''; const [a, c] = gizRead.children; if (a.textContent !== o.big) a.textContent = o.big; if (c.textContent !== o.small) c.textContent = o.small; };
function placeRead() { if (gizRead.hidden) return; const m = IT.gizmo.middle(); if (!m) return; gizRead.style.transform = `translate(${Math.round(clamp(m.x + 26, 8, view.w - 190))}px, ${Math.round(clamp(m.y + 22, 8, view.h - 60))}px)`; }
IT.gizmoHooks.duplicate = () => { const t = U.t, shot = U.sel && U.sel.t === 'shot'; duplicateSel({ here: true }); if (shot && U.t !== t) { U.t = t; refresh(); } }; // the playhead stays: the copy goes from where the camera is now
IT.gizmoHooks.undup = (id, t, from) => { A.S[t + 's'] = A.S[t + 's'].filter((x) => x.id !== id); if (t === 'shot') for (const pr of S().props) if (pr.walks) pr.walks = pr.walks.filter((w) => w.shot !== id); U.sel = { t, id: from }; };

// ---------- measuring ----------
// Distance, Height, or a path with its area (measure.js). The number shows while the pointer moves, before the second
// click. An end put on a person, a thing or a camera stays with it. Shift, or Straight, keeps it level or straight up.
const MD = IT.measuring; MD.on = []; MD.by = ui.measBy === 'mid' ? 'mid' : 'near'; MD.straight = false; MD.kind = MS.KINDS.some((k) => k.id === ui.measKind) ? ui.measKind : 'line';
IT.measShow.on = ui.measShow !== false;
let measAsk = null, measNext = 0; // where the pointer last was, and when it may be looked up again
const measBarEl = h('div', { id: 'measbar', class: 'viewbar', role: 'toolbar', 'aria-label': 'Measure', hidden: true }); stage.append(measBarEl);
const measCan = () => S().props.length + S().shots.length > 1; // is there another to measure to
const measHint = () => { const k = MS.kindInfo(MD.kind), n = MD.pts.length; if (MD.kind === 'gap') return !measCan() && !n ? 'Add two people, things or cameras first, then measure between them' : n ? `From ${MS.shape.name(MD.on[0].t, MD.on[0].id)}. ${k.hint[1]}` : k.hint[0]; return k.hint[Math.min(n, k.hint.length - 1)]; };
function measWords() { const el = $('#hint'); if (U.tool !== 'measure') return; el.hidden = false; el.textContent = measHint(); }
function measClear() { measAsk = null; MD.pts = []; MD.on = []; MD.hover = null; MD.over = null; MD.words = ''; canvas.style.cursor = ''; invalidate(); }
function measKind(k) { MD.kind = k; ui.measKind = k; saveUi(); measClear(); renderMeasBar(); measWords(); if (U.tool !== 'measure') setTool('measure'); }
function renderMeasBar() {
  canvas.classList.toggle('naming', U.tool === 'measure' && MD.kind !== 'path'); // the names of people, things and cameras can be clicked then
  const on = U.tool === 'measure' && RT.size > 0; measBarEl.hidden = !on; if (!on) return;
  const gap = MD.kind === 'gap', b = (ic, label, is, go, title, off) => h('button', { class: 'gb' + (is ? ' on' : '') + (off ? ' off' : ''), disabled: !!off, 'aria-pressed': is == null ? null : String(!!is), title, 'aria-label': label, onclick: go }, ic ? icon(ic) : null, h('span', { class: 'lb' }, label));
  measBarEl.replaceChildren(
    h('div', { class: 'gg' }, MS.KINDS.map((k) => b(k.icon, k.name, MD.kind === k.id, () => measKind(k.id), k.tip))),
    h('div', { class: 'gg' }, b('ground', 'Straight', MD.straight && !gap, () => { MD.straight = !MD.straight; renderMeasBar(); }, gap ? 'For Distance and Path. From one object to another the line runs between the two' : 'Keeps the line level, or straight up, whichever is nearer. Holding Shift does the same', gap)),
    h('div', { class: 'gg' }, b(null, S().units === 'ft' ? 'Feet' : 'Metres', null, () => { S().units = S().units === 'ft' ? 'm' : 'ft'; commit(); refresh(); renderMeasBar(); }, 'Metres or feet and inches, for the whole project')),
    h('div', { class: 'gg' }, b('check', 'Done', null, () => setTool('select'), 'Stop measuring (Esc)')));
}
// What is under the pointer: a person, a thing or a rig if it is nearer than the scan, else the scan. quick: while the
// pointer moves, from a sample of the scan; a click asks all of it.
function measUnder(e, quick) {
  const it = IT.pickItem(e.clientX, e.clientY), hit = VW.pickAt(e.clientX, e.clientY, { precise: !quick, beside: quick ? 4 : 12 });
  if (it && (!hit || it.distance <= hit.distance + 0.05)) return { p: it.point, on: { t: it.t, id: it.id } };
  return hit ? { p: hit.point.clone(), on: null } : null;
}
// Object to object: only people, things and cameras answer. Near is near enough, for a thin stand or a finger; not through a wall.
function measObject(e, quick) {
  const r = e.pointerType === 'touch' ? 18 : 8; let it = null;
  for (const [x, y] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if ((it = IT.pickItem(e.clientX + x, e.clientY + y))) break;
  if (!it) return null; const hit = VW.pickAt(e.clientX, e.clientY, { precise: !quick, beside: quick ? 4 : 12 });
  return hit && hit.distance < it.distance - 0.3 ? null : { t: it.t, id: it.id };
}
function measName(m) { const base = MS.pairName(m), used = (n) => S().measures.some((x) => x !== m && x.name === n); if (!used(base)) return base; let n = 2; while (used(`${base} ${n}`)) n++; return `${base} ${n}`; }
function measPick(o, e) { // from the view, a name in it, the list on the left, or Measure from here
  if (!o) return toast(measCan() ? 'Click a person, a thing or a camera. For a spot in the scan, use Distance.' : measHint(), 3500);
  if (MD.on[0] && !find(MD.on[0].t, MD.on[0].id)) measClear(); // it was removed meanwhile: this one is the first then
  const from = MD.on[0]; if (MS.same(from, o)) return e && toast('That is where it is measured from. Click another one.', 3000);
  const p = IT.middleOf(o.t, o.id); if (!p) return toast('That one is not in the scene yet.', 2500);
  if (!from) { MD.on = [{ t: o.t, id: o.id }]; MD.pts = [p]; MD.hover = null; MD.over = null; measWords(); invalidate(); renderFoot(); return; }
  const m = MS.settle({ id: uid(), name: '', a: MD.pts[0].toArray(), b: p.toArray(), by: MD.by, on: { a: { t: from.t, id: from.id }, b: { t: o.t, id: o.id } } }); m.name = measName(m); measKeep(m);
}
function measFrom(t, id) { MD.kind = 'gap'; setTool('measure'); if (U.tool === 'measure') measPick({ t, id }); } // the button in the panel of a person, a thing or a camera
const straightNow = (e) => MD.straight || !!(e && e.shiftKey);
// How high something is off the floor under it; or, clicked on the floor itself, how much room there is above it.
function measHeight(p) {
  const near = VW.floorNear(p.x, p.z, p.y);
  if (near != null && Math.abs(near - p.y) < 0.12) { const up = VW.castRay(new THREE.Vector3(p.x, near + 0.25, p.z), new THREE.Vector3(0, 1, 0), { far: 200 }); return up ? { a: new THREE.Vector3(p.x, near, p.z), b: up.point.clone().setX(p.x).setZ(p.z) } : null; }
  const g = VW.groundBelow(p.clone()); return g == null ? null : { a: new THREE.Vector3(p.x, g, p.z), b: p.clone() };
}
function measKeep(m) { // made: kept, selected, and ready for the next one
  S().measures.push(m); measClear(); commit(); select('measure', m.id); measWords();
}
function measTake(w, e) { // a point, from a click on the view or on a name in it
  const kind = MD.kind; let p = w.p.clone();
  if (kind === 'height') { const r = measHeight(p); if (!r) return toast('Nothing above or below that spot to measure to.', 3000); return measKeep({ id: uid(), name: nextName(S().measures, 'Height'), kind, a: r.a.toArray(), b: r.b.toArray() }); }
  if (MD.pts.length && straightNow(e)) p = MS.straighten(MD.pts[MD.pts.length - 1], p);
  if (kind === 'path') {
    if (MD.pts.length > 2 && e && nearPx(MD.pts[0], e, 16)) return measPath(true);
    MD.pts.push(p); MD.hover = null; measWords(); invalidate(); renderFoot(); return;
  }
  MD.on.push(w.on && !(MD.pts.length && straightNow(e)) ? { ...w.on, off: MS.offsetFrom(w.on.t, w.on.id, p) } : null); MD.pts.push(p); MD.hover = null; measWords(); invalidate(); renderFoot();
  if (MD.pts.length < 2) return;
  const [a, b] = MD.pts, m = { id: uid(), name: nextName(S().measures, 'Measure'), a: a.toArray(), b: b.toArray() }, on = {}; if (MD.on[0]) on.a = MD.on[0]; if (MD.on[1]) on.b = MD.on[1]; if (on.a || on.b) m.on = on;
  if (on.a && on.b && on.a.t === on.b.t && on.a.id === on.b.id) delete m.on; // both on the same thing: its own size
  measKeep(m);
}
function measPath(closed) { // Enter, a double click, or a click on the first point
  if (MD.pts.length < 2) return measClear();
  const p = MD.pts.map((v) => v.toArray()); measKeep({ id: uid(), name: nextName(S().measures, closed ? 'Area' : 'Path'), kind: 'path', a: p[0], b: p[p.length - 1], pts: p, ...(closed ? { closed: true } : {}) });
}
const nearPx = (v, e, px) => { const r = canvas.getBoundingClientRect(), q = v.clone().project(cam); return q.z < 1 && Math.hypot(r.left + (q.x * 0.5 + 0.5) * r.width - e.clientX, r.top + (-q.y * 0.5 + 0.5) * r.height - e.clientY) < px; };
// While the pointer moves: the line to where it is, as often as this computer can look into the scan without the view waiting for it.
canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; if (U.tool === 'measure') { if (!e.buttons) measAsk = e; } else if (U.sel && U.sel.t === 'measure' && !e.buttons) { const g = !!IT.measEndAt(e.clientX, e.clientY); if (g !== !!measHot) { measHot = g; canvas.style.cursor = g ? 'grab' : ''; } } });
canvas.addEventListener('pointerleave', () => { measAsk = null; if (MD.hover) { MD.hover = null; MD.over = null; MD.words = ''; invalidate(); } });
let measHot = false;
function measFollow() { // every frame
  if (!measAsk || U.tool !== 'measure') return; const now = performance.now(); if (now < measNext || VW.inMotion()) return;
  const e = measAsk; measAsk = null;
  if (MD.kind === 'gap') {
    const o = measObject(e, true); measNext = performance.now() + clamp((performance.now() - now) * 5, 0, 400); canvas.style.cursor = o ? 'pointer' : '';
    if (o ? !MS.same(o, MD.over) : MD.over) { MD.over = o; MD.hover = o && IT.middleOf(o.t, o.id); invalidate(); } return;
  }
  const w = measUnder(e, true); measNext = performance.now() + clamp((performance.now() - now) * 5, 0, 400);
  if (!w) { if (MD.hover) { MD.hover = null; MD.words = ''; invalidate(); } return; }
  let p = w.p; if (MD.pts.length && straightNow(e)) p = MS.straighten(MD.pts[MD.pts.length - 1], p);
  MD.hover = p; MD.words = ''; if (!MD.pts.length) { const g = VW.floorNear(p.x, p.z, p.y), f = g != null && Math.abs(g - p.y) < 0.12 ? 0 : (() => { const q = VW.floorBelow(p.x, p.z, p.y - 0.05); return q == null ? null : p.y - q; })(); MD.words = w.on ? find(w.on.t, w.on.id).name : f == null ? '' : f === 0 ? 'Floor' : `${fmtLen(f)} up`; }
  invalidate();
}
// The ends of the selected measurement are dragged to where they should be.
function measGrab(e) {
  if (!e || e.button > 0 || !(U.tool === 'select' || U.tool === 'measure') || MD.pts.length) return false;
  const g = IT.measEndAt(e.clientX, e.clientY, e.pointerType === 'touch' ? 26 : 14); if (!g) return false;
  const m = g.m, i = g.i, k = i === 0 ? 'a' : 'b', kind = MS.kindOf(m), was = JSON.stringify(m); let last = e, due = true, raf = 0, moved = false;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic press */ } canvas.style.cursor = 'grabbing';
  const put = (quick) => {
    if (kind === 'gap') { const o = measObject(last, quick), was = MS.pairName(m); if (!o || MS.same(o, m.on.a) || MS.same(o, m.on.b)) return; const auto = m.name.startsWith(was); m.on[k] = o; MS.settle(m); if (auto) m.name = measName(m); for (const f of inspLive) f(); invalidate(); return; } // onto another one
    const pts = MS.ptsOf(m), other = pts[kind === 'path' ? (i ? i - 1 : 1) : 1 - i]; let p = null, on = null;
    if (kind === 'height') { // up and down its own line
      const r = canvas.getBoundingClientRect(), o = cam.position, d = new THREE.Vector3(((last.clientX - r.left) / r.width) * 2 - 1, -((last.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(cam).sub(o).normalize(), w = pts[i].clone().sub(o), den = 1 - d.y * d.y; if (den < 1e-3) return;
      p = pts[i].clone(); p.y += (d.y * w.dot(d) - w.y) / den;
    } else { const w = measUnder(last, quick); if (!w) return; p = straightNow(last) && other ? MS.straighten(other, w.p) : w.p.clone(); on = straightNow(last) ? null : w.on; }
    if (kind === 'path') { m.pts[i] = p.toArray(); m.a = m.pts[0]; m.b = m.pts[m.pts.length - 1]; }
    else { m[k] = p.toArray(); if (m.on) { delete m.on[k]; if (!m.on.a && !m.on.b) delete m.on; } if (on && kind === 'line') m.on = { ...(m.on || {}), [k]: { ...on, off: MS.offsetFrom(on.t, on.id, p) } }; }
    for (const f of inspLive) f(); invalidate();
  };
  const step = () => { raf = 0; if (!due) return; due = false; const t = performance.now(); put(true); measNext = performance.now() + (performance.now() - t) * 3; };
  const mv = (ev) => { if (ev.pointerId !== e.pointerId) return; last = ev; if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return; moved = true; due = true; if (!raf && performance.now() >= measNext) raf = requestAnimationFrame(step); };
  const up = (ev) => {
    if (ev.pointerId !== e.pointerId) return; for (const [n, f] of [['pointermove', mv], ['pointerup', up], ['pointercancel', up]]) canvas.removeEventListener(n, f); cancelAnimationFrame(raf); canvas.style.cursor = ''; if (!moved && ev.type === 'pointerup') { if (U.tool === 'measure' && MD.kind === 'gap') measPick(measObject(ev) || (m.on && m.on[k]), ev); else if (U.tool === 'measure') measTake({ p: MS.ptsOf(m)[i], on: (m.on && m.on[k]) || null }, ev); return; } // only clicked: the next one begins at that very point
    if (ev.type === 'pointercancel') { for (const x of Object.keys(m)) delete m[x]; Object.assign(m, JSON.parse(was)); } else if (moved) { last = ev; put(false); }
    commit(); renderLeft(); renderRight(); invalidate();
  };
  canvas.addEventListener('pointermove', mv); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  return true;
}
const copyText = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { const a = h('textarea', { style: { position: 'fixed', opacity: 0 } }); a.value = t; document.body.append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { /* not allowed */ } a.remove(); return ok; } };
async function measCopy(list) { toast(await copyText(list.map(MS.inWords).join('\n')) ? (list.length > 1 ? `${list.length} measurements copied. Paste them anywhere.` : 'Copied. Paste it anywhere.') : 'This browser would not copy it.', 2500); }

// ---------- overlays ----------
function timeLeft() { // from how long it took so far
  const k = U.recProgress || 0, s = k ? ((performance.now() - U.recFrom) / 1000 / k) * (1 - k) : 0;
  return s < 50 ? `about ${Math.max(5, Math.ceil(s / 5) * 5)} seconds left` : `about ${pl(Math.max(1, Math.round(s / 60)), 'minute')} left`;
}
function renderViewTag() {
  const el = $('#viewTag'), shot = lookShot(), kids = [];
  if (U.recording) { const pct = Math.round((U.recProgress || 0) * 100), off = rec && rec.offline; kids.push(h('span', { class: 'vtag live' }, h('i', { class: 'dot' }), h('b', null, off ? `Making ${rec.what || 'the video'}  ${pct}%` : 'Recording the video'), off ? h('i', { class: 'meter' }, h('i', { style: { width: pct + '%' } })) : null, off && pct >= 3 ? h('span', null, timeLeft()) : null)); }
  else if (U.cutOpen) {
    const f = framingNow(), b = cutBlur.job;
    if (f) kids.push(h('span', { class: 'vtag' }, h('b', null, 'Drawing the cards'), h('span', null, `${Math.min(f.of, f.n + 1)} of ${f.of}`)));
    else if (b && shot) kids.push(h('span', { class: 'vtag', title: 'The paused frame as the shutter blurs what moves. Playback stays sharp.' }, h('b', null, 'Motion blur'), h('span', null, b.done ? `${+shutterOf(shot).toFixed(2)}° shutter` : `${b.n} of ${BLUR_N.monitor}`)));
  }
  else if (U.plan && !shot) kids.push(h('span', { class: 'vtag' }, h('b', null, 'Plan')),
    // the same Cut away the roof setting as in the Scene panel: one switch, one height
    h('button', { class: 'btn' + (S().look.roofOn !== false ? ' on' : ''), title: 'Cut away the roof so you can see inside. Its height is under Roof in the panel on the right, with nothing selected', onclick: () => { S().look.roofOn = S().look.roofOn === false; commit(); refresh(); } }, S().look.roofOn !== false ? `Roof off at ${fmtLen(VW.roofHeight(), undefined, 1)}${(U.planLevel ?? VW.planFloor()) - VW.planFloor() > 1.2 ? ', upper level' : ''}` : 'Roof on'));
  el.replaceChildren(...kids); renderGizmoBar();
}
// The Plan's scale bar, bottom left: a round length (1, 2 or 5 times a power of ten; feet and inches when Units are feet)
// about 80 to 160 pixels long. The plan camera looks straight down, so at the floor of the level the plan is of, one
// pixel of the view is 2 h tan(fov / 2) / view height metres, h the camera's height over that floor. It follows every
// zoom and slide (checked each frame drawn), and the drawn plan carries the same bar (capturePlan).
const SCALE_M = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
const SCALE_FT = [1 / 12, 2 / 12, 3 / 12, 6 / 12, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
function planScale() {
  const hgt = cam.position.y - (U.planLevel ?? VW.planFloor()); if (!(hgt > 0.01)) return null;
  const mpp = (2 * hgt * Math.tan(rad(cam.fov) / 2)) / Math.max(1, view.h), ft = S().units === 'ft', u = ft ? 0.3048 : 1;
  let v = 0; for (const x of ft ? SCALE_FT : SCALE_M) if (!v || (x * u) / mpp <= 160) v = x;
  return { px: (v * u) / mpp, text: ft ? (v < 1 ? `${Math.round(v * 12)} in` : `${v} ft`) : v < 1 ? `${Math.round(v * 100)} cm` : `${v} m` };
}
const scaleEl = h('div', { id: 'planScale', hidden: true }, h('span'), h('i'));
stage.append(scaleEl);
let scaleSig = '';
function updateScaleBar() {
  const sc = U.plan && !U.look && !U.cutOpen && !U.recording && !U.pbPreview ? planScale() : null, sig = sc ? `${sc.text} ${Math.round(sc.px)}` : '';
  if (sig === scaleSig) return;
  scaleSig = sig; scaleEl.hidden = !sc; if (!sc) return;
  scaleEl.firstChild.textContent = sc.text; scaleEl.lastChild.style.width = `${Math.round(sc.px)}px`;
}
// The same bar in a drawn plan, as it sits over the live one (style.css #planScale), k picture pixels to a view pixel.
function drawScaleBar(ctx, k, H) {
  const sc = planScale(); if (!sc) return;
  ctx.save();
  ctx.font = `600 ${12 * k}px "IBM Plex Mono", Consolas, "Cascadia Mono", monospace`; ctx.textBaseline = 'top';
  const len = sc.px * k, bw = Math.max(len, ctx.measureText(sc.text).width) + 22 * k, bh = 41 * k, x = 14 * k, y = H - 14 * k - bh;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x + k / 2, y + k / 2, bw - k, bh - k, 5 * k); else ctx.rect(x + k / 2, y + k / 2, bw - k, bh - k);
  ctx.fillStyle = 'rgba(32, 38, 44, .9)'; ctx.fill(); ctx.lineWidth = k; ctx.strokeStyle = '#445059'; ctx.stroke();
  ctx.fillStyle = '#FAFBF6'; ctx.fillText(sc.text, x + 11 * k, y + 8 * k);
  const l = x + 11 * k, top = y + 25 * k, bot = y + 32 * k;
  ctx.beginPath(); ctx.moveTo(l + k, top); ctx.lineTo(l + k, bot - k); ctx.lineTo(l + len - k, bot - k); ctx.lineTo(l + len - k, top);
  ctx.lineWidth = 2 * k; ctx.strokeStyle = '#FAFBF6'; ctx.lineJoin = 'miter'; ctx.stroke();
  ctx.restore();
}
function updateBurn() {
  const shot = lookShot(); if (!shot) return;
  const lens = IT.getLiveLens();
  if (IT.cutView()) { // on the review monitor: the same four corners the exported video carries, or nothing
    const on = S().cut.burn && !U.recording && !framingNow(), p = on ? cutPos() : null, set = (id, v) => { const el = $(id); if (el.textContent !== v) el.textContent = v; };
    set('#burnTL', on ? slateName(shot) : ''); set('#burnTR', on ? `${lens < 30 ? +lens.toFixed(1) : Math.round(lens)}mm  T${shot.tstop}${fpsOf(shot) !== SH.FPS ? `  ${+fpsOf(shot).toFixed(3)} fps` : ''}` : '');
    set('#burnBL', on && p.now != null ? tcFmt(p.now) : ''); set('#burnBR', on ? S().name : '');
    return;
  }
  const b = IT.sensorOf(shot);
  const body = shot.body === 'custom' ? `Custom ${b.w} × ${b.h}` : D.bodyById(shot.body).name;
  const a = tiltPanRoll(cam.quaternion.toArray());
  const asp = (D.ASPECTS.find((x) => Math.abs(x.v - shot.aspect) < 1e-3) || { name: shot.aspect.toFixed(2) }).name;
  $('#burnTL').replaceChildren(h('span', { class: 'big' }, shot.name), '\n' + body);
  $('#burnTR').replaceChildren(h('span', { class: 'big' }, `${lens < 30 ? lens.toFixed(1).replace('.0', '') : Math.round(lens)}mm`), `\nT${shot.tstop}${shot.squeeze > 1 ? `  ${shot.squeeze}× ana` : ''}`);
  const rd = shotReading(shot, { pos: cam.position, quat: cam.quaternion, lens, t: tSec(shot) });
  $('#burnBL').textContent = `${rd ? PB.readLine(rd).toUpperCase() : ''}${Math.abs(a.roll) > 0.4 ? `   ROLL ${a.roll.toFixed(0)}°` : ''}`;
  const br = $('#burnBR');
  const fo = `FOCUS ${fmtLen(IT.getLiveFocus())}`;
  if (U.playing) br.replaceChildren(h('span', { class: 'rec' }, `● ${(U.t * shot.dur).toFixed(1)}s`), `\n${fo}`); else br.textContent = `${asp}\n${fo}`;
}
// ---------- footer: where you stand, and the one thing to do next ----------
let statusT = 0, statEls = null, footSig = '';
const TOOL_WORDS = { note: 'Adding a note: click the spot it is about.', measure: 'Measuring. The number shows as you move; click to keep it. Esc when you are done.', focus: 'Setting the focus: click what should be sharp.', aimpick: 'Click what the camera should stay on.', path: 'Drawing a path: click the floor, point by point.', scalepick: 'Setting the scale: click two points whose real distance you know.' };
const ADD_TIP = 'Saves the view you are standing in as a camera (C). Then pick its rig (tripod, dolly, crane and more) under Camera on, or start from the Library (L).';
// One click makes a camera of the view you are in. From the plan there is no such view, so the rig picker opens instead.
const addCamAct = (act, cls) => (U.plan ? act('Add a camera', cameraMenu, cls, 'Pick a rig, then click where it stands') : act('Add a camera here', newShot, cls, ADD_TIP));
function cancelPick() { if (!U.pbPick) return; const back = U.pbPick.open; U.pbPick = null; renderFoot(); playbookMenu(back || undefined, true); }
function footState() {
  const s = S(), shot = lookShot();
  const act = (label, fn, cls = '', title = '', off = false) => ({ label, fn, cls, title, off });
  if (U.recording) return { dot: 'live', msg: `Making ${(rec && rec.what) || 'the video'}. Keep this tab in front until it is done.`, acts: [act('Cancel', () => { U.stopRec = true; }, '', 'Stop, and save nothing (Esc)')] };
  if (planBusy || sheetBusy) return { dot: 'go', msg: planBusy ? 'Drawing the floor plan…' : 'Getting the shot list ready…', acts: [] }; // hands off: the view is borrowed
  if (VW.loadState.active) return { dot: 'go', msg: 'Loading the scan. A big one can take a minute or two.', acts: [] };
  if (U.pbPick) return { dot: 'go', msg: U.pbPick.car ? 'Click the vehicle to build on.' : 'Click the character this shot is for.', acts: [act('Cancel', cancelPick, '', 'Back to the Playbook (Esc)')] };
  if (U.tool !== 'select') {
    const words = U.tool === 'place' ? `Placing: ${U.placeKind ? PR.catEntry(U.placeKind).name : 'item'}${U.placeMore ? '. One per click, until you press Done' : ''}` : U.tool === 'rig' ? `Placing: ${U.placeRig ? U.placeRig.name : 'camera rig'}` : TOOL_WORDS[U.tool] || '';
    // Placing from the library: Place another keeps the tool after each click (Shift-click does the same for one click)
    if (U.tool === 'place') return { dot: 'go', msg: words, acts: [act('Place another', () => { U.placeMore = !U.placeMore; renderFoot(); }, U.placeMore ? 'on' : '', 'Keep placing more of these, one per click'), act(U.placeMore ? 'Done' : 'Cancel', () => setTool('select'), U.placeMore ? 'pri' : '', 'Esc')] };
    return { dot: 'go', msg: words, acts: [U.tool === 'path' ? act('Done', () => setTool('select'), 'pri', 'Finish the path (Enter)') : act(U.tool === 'measure' ? 'Done' : 'Cancel', () => setTool('select'), '', 'Esc')] };
  }
  if (U.cutOpen) {
    const n = cutShots().length, fr = framingNow(), id = fr ? fr.look : U.look;
    return { dot: n ? 'ok' : '', msg: !n ? 'No shots in the cut yet.' : U.cutPlaying ? 'Playing the cut.' : 'Space plays the cut. Drag the timeline to scrub. Drag a card to move it in the cut, double-click it to edit the shot.',
      acts: [id && find('shot', id) ? act('Edit this shot', () => { const f = framingNow(), cur = f ? f.look : U.look; if (cur) closeCut(cur); }, '', 'Back to the Scene, looking through this shot (Enter)') : null,
        act('Export video', () => exportCut(), 'pri', `Render the cut to an MP4 video${blurWanted() && window.VideoEncoder && VW.blur.can() ? ', with each shot\'s motion blur' : ''}`, !n || !RT.size)] };
  }
  if (!RT.size) return { dot: '', msg: s.scans.length ? 'Load the scan to carry on.' : 'Add a scan to begin.', acts: [] };
  if (shot) return { dot: 'live', msg: U.lock ? `Looking through ${shot.name}. The framing is locked.` : `Looking through ${shot.name}. Move as usual to reframe it.`,
    acts: [act(U.lock ? 'Unlock framing' : 'Lock framing', () => { U.lock = !U.lock; renderFoot(); renderRight(); }, U.lock ? 'on' : '', U.lock ? 'Moving around moves the camera again' : 'Moving around the view leaves this camera where it is'),
      act('Save frame', saveFramePng, '', 'Save what this camera sees as a PNG'), act('Exit camera', exitLook, 'pri', 'Back to the free view (Esc)')] };
  const sel = U.sel && U.sel.t === 'shot' ? find('shot', U.sel.id) : null;
  if (sel) return { dot: 'ok', msg: `${sel.name} is selected. Drag its arrows to move it, or turn it with Rotate, over the view.`,
    acts: [addCamAct(act, ''), act('Look through', () => { const x = U.sel && U.sel.t === 'shot' ? find('shot', U.sel.id) : null; if (x) enterLook(x.id); }, 'pri', 'See what this camera sees (Enter)')] };
  const msg = U.plan ? 'Plan: the scene from straight above. Drag to slide it, scroll to zoom.' : s.shots.length ? 'W A S D to move, drag to look, double-click to travel there.' : 'Scan loaded. Move around with W A S D and drag to look, then add your first camera.';
  return { dot: 'ok', msg, acts: [addCamAct(act, 'pri')] };
}
// Rebuilt only when what it says changes, so a button is never swapped out from under the pointer.
function renderFoot() {
  const st = footState(), acts = st.acts.filter(Boolean);
  const sig = JSON.stringify([st.dot, st.msg, acts.map((a) => [a.label, a.cls, a.off])]);
  if (sig === footSig) return;
  footSig = sig;
  $('#statusMsg').replaceChildren(h('i', { class: 'dot ' + st.dot }), h('span', { class: 'msg' }, st.msg));
  $('#statusAct').replaceChildren(...acts.map((a) => h('button', { class: 'btn ' + a.cls, title: a.title, disabled: a.off, onclick: a.fn }, a.label)));
}
// What the server is doing for this page, in the status line: a scan going up, one coming down, one being made lighter.
// Drawn at once, not on the next frame: a frame of a big scan on a slow computer can take seconds, and this is a few words.
const srvWorkSoon = () => renderSrvWork();
function renderSrvWork() {
  let el = $('#srvWork');
  if (!el) { el = h('div', { id: 'srvWork', role: 'status', hidden: true }); $('#statusInfo').before(el); }
  const parts = [];
  if (U.upPct != null) parts.push(`Copying ${U.upName || 'the scan'} to the server: ${Math.floor(U.upPct * 100)}%`);
  if (serverScans.busy > 0) parts.push(`Fetching ${serverScans.fetching || 'the scans'} from the server…`);
  for (const [, c] of convJobs) if (c.state === 'queued' || c.state === 'running') parts.push(`${c.kind === 'spz' ? 'Making an SPZ of' : 'Making a lighter copy of'} ${c.name} on the server: ${c.state === 'queued' ? 'waiting' : `${Math.floor(c.progress || 0)}%`}`);
  const text = parts.join(' · ');
  if (el.textContent !== text) el.textContent = text;
  if (el.hidden !== !text) el.hidden = !text;
}
function renderStatus() {
  renderFoot(); renderSrvWork();
  const host = $('#statusInfo');
  if (!statEls) {
    const speedBy = (f) => { U.speed = clamp(U.speed * f, 0.3, 30); renderStatus(); };
    statEls = { mode: h('span', { title: 'How fast you move. The [ and ] keys do the same' }) };
    statEls.slower = h('button', { class: 'spd', title: 'Move slower ([)', 'aria-label': 'Move slower', onclick: () => speedBy(1 / 1.3) }, '−');
    statEls.faster = h('button', { class: 'spd', title: 'Move faster (])', 'aria-label': 'Move faster', onclick: () => speedBy(1.3) }, '+');
    // In place of the frame rate: a warning only when the picture keeps drawing slowly, with what helps one click away.
    statEls.slow = h('button', { class: 'slowly', hidden: true, 'data-menu': 'settings', title: SLOW_TIP + ' Click for those settings.', onclick: (e) => settingsMenu(e.currentTarget) }, icon('slow'), 'Running slowly');
    host.replaceChildren(statEls.slow, h('span', { class: 'spdw' }, statEls.slower, statEls.mode, statEls.faster));
  }
  const on = RT.size > 0; if (host.hidden === on) host.hidden = !on; if (!on) return;
  const set = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  const cut = !!(U.cutOpen || U.recording), slow = !!VW.view.slow && !U.recording;
  set(statEls.mode, cut ? 'Cut' : `${lookShot() ? 'Camera' : U.plan ? 'Plan' : 'Speed'} ${U.speed.toFixed(1)} m/s`);
  if (statEls.slower.hidden !== cut) statEls.slower.hidden = statEls.faster.hidden = cut; // the Cut has no view to move
  if (statEls.slow.hidden === slow) { statEls.slow.hidden = !slow; if (settingsOpen()) drawSettings(settingsMenu.el); }
}
function toggleClean() { const on = $('#app').classList.toggle('clean'); if (on) toast('Panels hidden. Press H to bring them back.', 3000); invalidate(); }
function renderEmpty() {
  const el = $('#empty');
  if (RT.size || VW.loadState.active) { el.replaceChildren(); return; }
  const missing = S().scans.filter((x) => !RT.has(x.id)), again = missing.length && U.hasHandles;
  const mark = $('.brand .mark').cloneNode(true); mark.setAttribute('class', 'watermark');
  el.replaceChildren(h('div', { class: 'card' }, mark,
    h('span', { class: 'eyebrow' }, missing.length ? 'Welcome back' : 'Start here'),
    h('h1', null, missing.length ? S().name : 'Recce the location before the trucks roll.'),
    h('p', null, missing.length
      ? `Your shots, people and notes are saved. Load ${missing.map((m) => m.file).join(', ')} again to see them in place.`
      : 'Load a 3D scan of the location, move through it, and plan every shot with real lenses and real rigs.'),
    missing.length ? null : h('ol', { class: 'steps' },
      h('li', null, h('span', null, h('b', null, 'Add your scan'), ' and move around it with W A S D.')),
      h('li', null, h('span', null, h('b', null, 'Add cameras and people'), ', or pick a shot from the Playbook, or type it in words, and it is built for you.')),
      h('li', null, h('span', null, h('b', null, 'Play the cut'), ' and export the video, the shot list and the floor plan.'))),
    h('div', { class: 'dropbox' },
      h('div', { class: 'txt' }, h('b', null, 'Drop a scan here'), h('span', null, 'PLY, SPZ, SPLAT, KSPLAT or SOG. Files stay on this computer.')),
      again ? btn(missing.length > 1 ? 'Reopen the scans' : 'Reopen the scan', reopenScans, 'pri') : null,
      btn('Choose a file', () => pickFile('scan'), again ? '' : 'pri')),
    missing.length ? null : h('div', { class: 'firsttime' }, h('span', null, 'First time, or no scan to hand?'),
      h('button', { class: 'btn', onclick: () => tour.open() }, icon('learn'), 'Take the tutorial'),
      h('button', { class: 'btn', id: 'practiceBtn', title: 'A small made-up loft that comes with the app, to try things in', onclick: () => openPractice() }, icon('box'), 'Open the practice room'))));
}
function renderLoading() {
  const el = $('#loading'); const L = VW.loadState;
  el.hidden = !L.active;
  if (L.active) el.replaceChildren(h('b', null, L.title), h('div', { class: 'sub' }, L.sub), h('div', { class: 'bar' + (L.busy ? ' busy' : '') }, h('i', { style: L.busy ? null : { width: Math.round(L.p * 100) + '%' } })));
  renderEmpty();
}
function showHelp() {
  const G = [
    ['Getting around', [['W A S D', 'Move'], ['Q  E', 'Down, up'], ['Drag', 'Look around'], ['Right-drag or Shift-drag', 'Slide sideways and up'], ['Alt-drag', 'Orbit the point under the pointer'], ['Scroll', 'Push in and out'], ['Shift, Alt', 'Faster, slower'], ['[  ]', 'Change speed'], ['Double-click the scan', 'Travel to that spot'], ['P', 'Plan: the scene from above'], ['F', 'Go to the selected item'], ['H', 'Hide or show the panels']]],
    ['Cameras', [['C', 'Save the view you are in as a camera'], ['Click a camera, person or item', 'Select it'], ['Double-click a camera', 'Look through it'], ['Enter', 'Look through the selected camera'], ['Esc', 'Step out of the camera, or cancel a tool'], [',  .', 'Previous, next shot'], [`${MOD} + scroll`, 'Zoom the lens, while in a camera'], ['Alt + scroll', 'Pull focus, while in a camera'], ['F, or double-click the subject', 'Focus on it, while in a camera'], ['G', 'Frame guides: off, thirds, centre, golden, diagonals']]],
    ['Tools', [['V', 'Look around and select'], ['L', 'Library'], ['T', 'Playbook: pick a technique, or type the shot you want'], ['N', 'Note'], ['M', 'Measure: a distance, a height, or a path and its area. Shift keeps it straight, Backspace takes back a point'], ['W  E  R', 'With something selected, a tap: Move, Rotate, Scale (or 1, 2, 3). Held, W and E still fly'], ['Alt-drag an arrow', 'Drag a copy away'], ['Ctrl while dragging', 'Snap for a moment, or stop snapping'], ['End', 'Drop the selected item to the ground'], ['F', 'Go to the selected item'], ['Delete', 'Delete the selected item'], [`${MOD} + D`, 'Duplicate it'], [`${MOD} + Z`, 'Undo'], [`${MOD} + Shift + Z`, 'Redo'], [`${MOD} + S`, 'Save the project file']]],
    ['Timeline', [['K', 'Add a keyframe at the playhead'], ['Space', 'Play the shot'], ['←  →', 'Step one frame (Shift: jump to the next keyframe)'], ['Home  End', 'Start and end of the shot'], ['Double-click a row', 'Add a keyframe there'], ['Shift-click, or drag a box', 'Select several keyframes'], [`${MOD} + C  X  V`, 'Copy, cut and paste keyframes'], [`${MOD} + A`, 'Select every keyframe'], ['Alt + ←  →', 'Slide the selected keyframes one frame'], ['Right-click a keyframe', 'Smooth, linear or hold, copy, paste, delete'], ['Delete', 'Delete the selected keyframes']]],
    ['Cut', [['X', 'Open the Cut, and leave it'], ['Space', 'Play or pause'], ['←  →', 'Step a frame'], [',  .', 'Previous, next shot'], ['B', 'Board: every shot at once'], ['Enter', 'Edit the shot on the monitor']]],
  ];
  modal(h('div', { class: 'dlg wide' }, xBtn(closeModal), h('span', { class: 'eyebrow' }, 'Help'), h('h2', null, 'Keys and mouse'),
    h('p', { class: 'sub' }, 'Everything can be done with the mouse. These shortcuts make it quicker. ', store.review ? null : h('button', { class: 'linkbtn', onclick: () => { closeModal(); tour.open(); } }, 'Or learn it by doing: open the tutorial.')),
    h('div', { class: 'keys' }, G.map(([name, rows]) => [h('h3', null, name), rows.map(([k, v]) => [h('kbd', null, k), h('span', null, v)])]))));
}

// ---------- refresh ----------
const scanRecs = new Map(); // the record of every loaded scan, so an undo can never leave one on screen with no entry
function keepScanRecs() { for (const sc of S().scans) if (RT.has(sc.id)) scanRecs.set(sc.id, JSON.stringify(sc)); for (const id of [...scanRecs.keys()]) if (!RT.has(id)) scanRecs.delete(id); }
function refresh() {
  keepScanRecs();
  sunSync();
  rebuildHelpers(); syncFx(); setupGizmo();
  renderTabs(); renderTools(); renderBarRight(); renderLeft(); renderRight(); renderSeq(); renderCut(); renderViewTag(); renderEmpty(); renderStatus();
  invalidate(); scheduleThumb(900);
}
// ---------- redraws that would pull a control out from under the user ----------
// A box's change fires on the press that leaves it, or in the middle of a Tab. Redrawing the panels right then
// replaces the button being clicked or the box being tabbed to: the click is lost and the keys fall through to
// the shortcuts. The change itself is applied at once (Ctrl+S and Ctrl+Z see it); only the redraws wait, until the
// press is let go or the focus has landed. A drag begun by that press (the ruler, a box select, the Cut's timeline)
// measures the markup it started on, so that markup stays until the drag ends. A control redrawn while it has the
// focus gets it back in its new copy (see focusToKeep).
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=button]):not([type=file]), select, textarea';
const FOCUSABLE = 'input, select, textarea, button, [tabindex]';
const press = { down: false, key: false };
let holding = false; const held = [];
function letGo() { if (!holding) return; holding = false; for (const f of held.splice(0)) { try { f(); } catch (err) { console.error(err); } } }
function holdDraws() { if (holding) return; holding = true; if (!press.down) setTimeout(letGo, 0); }
// A box typed in and not applied yet. The browser applies it (fires its change) when it loses the focus, and also when
// a redraw removes it while it has the focus: half a number would be applied under the keys. While a redraw replaces
// the focused box, its removal sends nothing; its copy gets the typed text instead (see focusToKeep).
const edited = new WeakSet();
let replacing = null;
for (const ev of ['change', 'blur', 'focusout']) window.addEventListener(ev, (e) => { if (replacing && e.target === replacing) e.stopImmediatePropagation(); }, true);
window.addEventListener('input', (e) => { if (e.target instanceof Element && e.target.matches(TYPED)) edited.add(e.target); }, true);
window.addEventListener('change', (e) => { edited.delete(e.target); }, true);
// The browser does not count text put into a copy as typed, so the copy's change is sent here when it loses the focus.
window.addEventListener('blur', (e) => { const t = e.target; if (t instanceof Element && edited.has(t)) { edited.delete(t); t.dispatchEvent(new Event('change', { bubbles: true })); } }, true);
window.addEventListener('pointerdown', () => { press.down = true; press.key = false; }, true);
// A press the app cancels (a keyframe, a walk bar) keeps the browser from taking the focus out of the box being typed
// in, and the timeline's own presses (the ruler, a box select) and the lens ring read the playhead or the lens before
// the browser does it. Those presses call this first: what was typed is applied at the time and on
// the item it was typed for, the keys leave the box, and the redraws it brings wait for the press. The view does the
// same in its own press. Every other press keeps the browser's own order.
function leaveTyping(e) {
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae.matches && ae.matches(TYPED) && !ae.contains(e.target)) ae.blur();
}
const pressEnded = () => { if (!press.down) return; press.down = false; if (holding) setTimeout(letGo, 0); };
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, pressEnded, true);
window.addEventListener('blur', pressEnded);
window.addEventListener('keydown', () => { press.key = true; }, true);
window.addEventListener('change', () => { if (press.down || document.activeElement === document.body) holdDraws(); }, true);
const PANELS = '#left, #right, #seq, #cut, #board, #cutside, #status, #bar, #toolrow';
const ROWS = '.seq-l, .cutcard, .walk, .f, .row';
// What a control is: its panel and the item that panel shows, its row (a timeline channel, a card, a walk, a labelled
// field) and its words. Never where it sits, so a redraw that adds or drops a control above it cannot send the focus,
// or a typed value, to its neighbour, and a panel that now shows another item lets the focus go.
function controlId(el) {
  const host = el.closest(PANELS), row = el.closest(ROWS);
  const rowName = row ? row.dataset.id || ((row.querySelector(':scope > label, .nm') || {}).textContent || '') : '';
  const words = el.getAttribute('aria-label') || el.title || el.placeholder || (el.tagName === 'BUTTON' ? el.textContent.trim().slice(0, 40) : '');
  return [host ? host.id + ':' + (host.dataset.shows || '') : '', el.tagName, el.type || '', words, rowName].join('#');
}
// The focused control, if a redraw is about to replace it: the copy drawn in its place gets the focus back. A box
// keeps a value typed and not yet applied, and where the caret was. A button keeps the focus only when the keyboard
// put it there (else Space would press it); if it went, or is now disabled, the nearest control in its card does.
function focusToKeep() {
  const ae = document.activeElement;
  if (!ae || ae === document.body || !ae.matches || !ae.matches(FOCUSABLE)) return null;
  const host = ae.closest(PANELS); if (!host) return null;
  const typed = ae.matches(TYPED); if (!typed && !press.key) return null;
  const id = controlId(ae), same = () => [...host.querySelectorAll(FOCUSABLE)].filter((x) => controlId(x) === id);
  const was = same(), nth = was.indexOf(ae); if (nth < 0) return null;
  const shows = host.dataset.shows || '', row = ae.closest(ROWS), rowId = row && row.dataset.id;
  const rowAt = rowId ? [...row.querySelectorAll(FOCUSABLE)].indexOf(ae) : -1;
  let caret = null; try { caret = ae.selectionStart == null ? null : [ae.selectionStart, ae.selectionEnd]; } catch { /* no caret */ }
  const usable = (x) => x && !x.disabled && x.getClientRects().length > 0;
  return () => {
    if (ae.isConnected) return;
    const now = same();
    let n = now.length === was.length && usable(now[nth]) ? now[nth] : null; // a different count: no telling which is which
    if (!n && !typed && rowId && (host.dataset.shows || '') === shows) {
      const r2 = [...host.querySelectorAll(ROWS)].find((x) => x.dataset.id === rowId), list = r2 ? [...r2.querySelectorAll(FOCUSABLE)] : [];
      for (let d = 0; !n && d < list.length; d++) n = [list[rowAt + d], list[rowAt - d]].find((x) => usable(x) && !x.matches(TYPED)) || null; // never into a box the keys would type in
    }
    const dirty = typed && (edited.has(ae) || (ae.dataset.was !== undefined && ae.value !== ae.dataset.was)); // typed in, not applied yet
    if (!n) { if (dirty) { edited.delete(ae); ae.dispatchEvent(new Event('change', { bubbles: true })); } return; } // no copy to carry it: applied, as a click away would
    n.focus({ preventScroll: true });
    if (!typed || !n.matches(TYPED)) return;
    if (dirty) { edited.delete(ae); n.value = ae.value; if (ae.dataset.was !== undefined) n.dataset.was = ae.dataset.was; edited.add(n); }
    try { if (caret && n.value === ae.value) n.setSelectionRange(caret[0], caret[1]); else if (!dirty && n.select) n.select(); } catch { /* not selectable */ } // typing carries on where it was
  };
}
// host: the panel the draw fills; shows: which item it is showing, where that decides what the controls mean
function steadyDraw(fn, host, shows) {
  const drawn = function () {
    if (holding) { if (!held.includes(drawn)) held.push(drawn); return; }
    const keep = focusToKeep();
    replacing = keep ? document.activeElement : null; // its removal must not apply half a value: the copy carries it
    let r; try { r = fn.apply(this, arguments); } finally { replacing = null; }
    if (shows) { const el = document.querySelector(host); if (el) el.dataset.shows = shows(); }
    if (keep) keep();
    return r;
  };
  return drawn;
}
const seqShows = () => { const sh = activeShot(); return (sh ? sh.id : '') + '|' + (U.sel ? U.sel.t + U.sel.id : ''); };
renderTabs = steadyDraw(renderTabs, '#bar'); renderTools = steadyDraw(renderTools, '#toolrow'); renderBarRight = steadyDraw(renderBarRight, '#bar');
renderLeft = steadyDraw(renderLeft, '#left'); renderRight = steadyDraw(renderRight, '#right', () => rightKey); renderSeq = steadyDraw(renderSeq, '#seq', seqShows); renderCut = steadyDraw(renderCut, '#cut');
renderStatus = steadyDraw(renderStatus, '#status'); renderFoot = steadyDraw(renderFoot, '#status');
hooks.restored = () => {
  dropUndoToast();
  U.keySel = null; U.walkPrev = null;
  if (U.tool === 'path') { U.tool = 'select'; U.pathEdit = null; canvas.classList.remove('tooling'); $('#hint').hidden = true; IT.setGizmoEnabled(true); }
  for (const id of RT.keys()) if (!S().scans.some((x) => x.id === id) && scanRecs.has(id)) S().scans.push(JSON.parse(scanRecs.get(id)));
  const turned = quietUndo ? [] : S().scans.filter((sc) => RT.has(sc.id) && RT.get(sc.id).up && RT.get(sc.id).up !== sc.up); // an Undo or Redo of Turn it frames the scan again, as the turn did
  matchScanDetail(); // and brings its Detail back, loading it again to match
  if (U.sel && !find(U.sel.t, U.sel.id)) U.sel = null; if (U.look && !find('shot', U.look)) U.look = null;
  if (U.cutOpen) { cutSettle(); U.cutPlaying = false; U.playing = false; const i = cutShots().findIndex((x) => x.id === U.look); U.cutIdx = Math.max(0, i); scheduleFrames(900); }
  VW.applyAllScans(); VW.refreshStats(); fixOldRoof(); if (!U.look && !U.plan) for (const sc of turned) VW.frameScan(sc);
  refresh(); saveLocal();
};
hooks.saved = () => saveLocal();
VW.viewerHooks.loading = renderLoading;
VW.viewerHooks.roof = syncFx; // the view rose above the roof cut, or came down below it
// A scan finishing its load must not pull a name box out from under someone typing in it.
VW.viewerHooks.scansChanged = () => {
  VW.refreshStats(); fixOldRoof();
  const a = document.activeElement;
  if (a && $('#right').contains(a) && isTyping(a)) { keepScanRecs(); rebuildHelpers(); syncFx(); renderTabs(); renderTools(); renderLeft(); renderEmpty(); renderStatus(); invalidate(); }
  else refresh();
};
VW.viewerHooks.error = (m) => toast(m, 12000);
IT.gizmoHooks.changed = (end) => { if (end) for (const f of inspLive) f(); else inspFollow(); if (U.seqMode === 'curves') U.seqStale = true; seqTick(); if (end) { renderLeft(); renderRight(); renderSeq(); } };
const handsOff = () => planBusy || sheetBusy || U.pbPreview || U.recording; // the view is borrowed: labels in it are not buttons
const measSpot = (w) => IT.middleOf(w.t, w.id);
IT.labelHooks.over = (w) => { if (handsOff() || U.tool !== 'measure' || !(w.t === 'prop' || w.t === 'shot') || MD.kind === 'path') return; measAsk = null; MD.hover = measSpot(w); MD.over = MD.kind === 'gap' ? { t: w.t, id: w.id } : null; MD.words = MD.pts.length ? '' : find(w.t, w.id).name; invalidate(); };
IT.labelHooks.click = (w) => {
  if (handsOff() || w.id === 'new') return;
  if (U.tool === 'measure' && (w.t === 'prop' || w.t === 'shot') && MD.kind === 'gap') return measPick({ t: w.t, id: w.id }, true);
  if (U.tool === 'measure' && (w.t === 'prop' || w.t === 'shot') && MD.kind !== 'path') { // measured from or to them: a camera's lens, a person's eyes, the middle of a thing
    return measTake({ p: measSpot(w), on: { t: w.t, id: w.id } });
  }
  select(w.t, w.id);
};
IT.labelHooks.dbl = (w) => { if (handsOff()) return; if (w.t === 'shot') enterLook(w.id); else { const it = find(w.t, w.id); if (it) flyTo(itemPos(w.t, it)); } };

// ---------- navigation hooks ----------
VW.navHooks.blocked = (e) => (e ? IT.gizmoAt(e) : IT.gizmoBusy()) || pathGrab(e) || measGrab(e);
VW.navHooks.dragging = () => IT.gizmo.busy; // the keys wait until it is let go
VW.navHooks.tapped = () => !!IT.gizmoHeld(); // W and E mean Move and Rotate when tapped with something selected, as in Unreal
VW.navHooks.tap = (code) => gizmoMode(code === 'KeyW' ? 'move' : 'turn');
VW.navHooks.moved = absorbNav;
hooks.settle = VW.endMove;
VW.navHooks.moveEnd = () => {
  if (U.poseDirty) { U.poseDirty = false; rebuildHelpers(); commit(); for (const f of inspLive) f(); renderSeq(); scheduleThumb(300); }
  renderStatus();
};
let lensT = 0, lensAcc = null; // the wheel adds up unrounded, so slow scrolling still zooms
VW.navHooks.zoomLens = (d) => {
  const shot = lookShot(); if (!shot || VW.navLocked()) return;
  const cur = SH.chan(shot, 'lens', tSec(shot));
  if (!lensAcc || lensAcc.id !== shot.id || Math.abs(lensAcc.shown - cur) > 0.01) lensAcc = { id: shot.id, f: cur, shown: cur };
  lensAcc.f = clamp(lensAcc.f * Math.pow(2, d * 0.0015), 8, 400);
  setCh(shot, 'lens', lensAcc.f < 30 ? Math.round(lensAcc.f * 2) / 2 : Math.round(lensAcc.f), { final: false });
  lensAcc.shown = SH.chan(shot, 'lens', tSec(shot));
  clearTimeout(lensT); lensT = setTimeout(() => { lensAcc = null; endEdit(); }, 450);
};
// What is under the pointer: a camera, a person or a piece of kit if it is nearer than the scan behind it.
function pickUnder(e) {
  const it = IT.pickItem(e.clientX, e.clientY), hit = RT.size ? VW.pickAt(e.clientX, e.clientY) : null;
  return { it: it && (!hit || it.distance <= hit.distance + 0.05) ? it : null, hit };
}
VW.navHooks.click = (e) => {
  if (U.recording || planBusy || sheetBusy || U.pbPreview) return;
  if (U.cutOpen) return cutToggle(); // on the review monitor a click plays or pauses
  const tool = U.tool;
  if (tool === 'select') {
    const { it } = pickUnder(e);
    if (it) return select(it.t, it.id);
    if (U.pbPick) return toast(U.pbPick.car ? 'Click a car, a van or any other vehicle.' : 'Click a person, or a 3D model you marked as a character.', 3500);
    if (U.look) { if (!(U.sel && U.sel.t === 'shot' && U.sel.id === U.look)) select('shot', U.look); } // back to the camera you are in
    else if (U.sel) select(null);
    return;
  }
  if (tool === 'focus') { // the subject can be a person or a prop as well as the scan
    const shot = lookShot(), { it, hit } = pickUnder(e), d = it ? it.distance : hit ? hit.distance : null;
    if (d == null) return toast('Nothing there. Click on the subject.');
    if (shot) { setFocus(shot, d); toast(`Focus pulled to ${fmtLen(d)}`); }
    setTool('select'); refresh(); return;
  }
  if (tool === 'measure' && MD.kind === 'gap') return measPick(measObject(e, false), e);
  if (tool === 'measure') { const w = measUnder(e, false); return w ? measTake(w, e) : toast('Nothing there. Click on the scan.'); }
  const hit = VW.pickAt(e.clientX, e.clientY);
  if (!hit) return toast('Nothing there. Click on the scan.');
  if (tool === 'path') {
    const ed = editWalk(); if (!ed) return setTool('select');
    ed.w.pts.push(floorPoint(hit.point)); commit(); rebuildHelpers(); for (const f of inspLive) f(); renderSeq();
  } else if (tool === 'note') { addNote(hit); setTool('select'); }
  else if (tool === 'place') { addProp(U.placeKind || 'person', onFloor(hit.point), U.placeP && U.placeP.kind === U.placeKind ? { p: { ...U.placeP.p } } : {}); if (!e.shiftKey && !U.placeMore) setTool('select'); }
  else if (tool === 'rig') { if (newRigShot(U.placeRig.type, onFloor(hit.point), U.placeRig.variant)) setTool('select'); } // a miss keeps the tool, to try again
  else if (tool === 'aimpick') { const sh = activeShot(); if (sh) { sh.aim = { mode: 'target', target: hit.point.toArray() }; delete sh.tracks.pan; delete sh.tracks.tilt; commit(); scheduleThumb(600); } setTool('select'); refresh(); }
  else if (tool === 'scalepick') scalePick(hit.point); // the scan's scale from a known distance
};
VW.navHooks.dblclick = (e) => {
  if (U.tool === 'path') { // double-click lands the last point and finishes
    const ed = editWalk(), p = ed && ed.w.pts;
    if (p && p.length > 2 && Math.hypot(p[p.length - 1][0] - p[p.length - 2][0], p[p.length - 1][2] - p[p.length - 2][2]) < 0.25) p.pop();
    return setTool('select');
  }
  if (U.tool === 'measure' && MD.kind === 'path' && MD.pts.length > 1) { const p = MD.pts, n = p.length; if (n > 2 && p[n - 1].distanceTo(p[n - 2]) < 0.15) p.pop(); return measPath(false); }
  if (U.tool !== 'select' || U.cutOpen || U.recording || U.pbPick) return;
  const { it, hit } = pickUnder(e), shot = lookShot();
  if (shot) { // inside a camera: focus on what was clicked
    const d = it ? it.distance : hit ? hit.distance : null;
    if (d != null && !U.playing) { setFocus(shot, d); toast(`Focus pulled to ${fmtLen(d)}`); }
    return;
  }
  if (it) { // a camera: look through it. Anything else: go and stand by it
    if (it.t === 'shot') return enterLook(it.id);
    const x = find(it.t, it.id); if (x) { select(it.t, it.id); flyTo(itemPos(it.t, x), 4); }
    return;
  }
  if (hit) flyTo(hit.point, Math.max(1.5, hit.distance * 0.25));
};
let focusT = 0;
VW.navHooks.focusPull = (d) => {
  const shot = lookShot(); if (!shot || VW.navLocked()) return;
  setFocus(shot, SH.chan(shot, 'focus', tSec(shot)) * Math.pow(2, d * 0.0012), { final: false });
  clearTimeout(focusT); focusT = setTimeout(endEdit, 500);
};

VW.frameHooks.pre = (dt) => {
  liveFrame = true; queueMicrotask(() => { liveFrame = false; }); // only the render that follows in this frame is the live view's (presence outlines may show); a picture drawn later is not
  if (store.page && Date.now() - presence.at > 500) presenceSay();
  if (U.cutPlaying) tickCut();
  const shot = U.cutPlaying || U.recording ? lookShot() : activeShot();
  if (U.playing && shot) {
    if (!U.cutHold) U.t += dt / (U.cutPlaying || U.recording ? screenDur(shot) : shot.dur); // the Cut plays slow motion at its screen length
    if (U.t >= 1 && !(rec && rec.offline)) {
      if (U.cutPlaying) nextInCut();
      else if (U.loop) U.t = 0;
      else { U.t = 1; U.playing = false; renderSeq(); }
    }
    seqTick(); for (const f of inspLive) f();
    invalidate();
  } else if (U.playing && !U.recording) U.playing = false;
  if (U.cutOpen) { cutTick(); cutBlurWatch(performance.now()); } // the paused monitor's motion blur, once the picture keeps still
  if (U.walkPrev) { // a walk played on its own from the person's panel
    const ed = find('prop', U.walkPrev.prop), w = ed && WK.walksOf(ed).find((x) => x.id === U.walkPrev.walk), path = w && WK.pathOf(w);
    U.walkPrev.t += dt;
    if (!path || U.walkPrev.t > WK.walkTime(w, path.L) + 0.8) U.walkPrev = null;
    invalidate();
  }
  applyView();
  IT.updateRigs();
  IT.updatePeople();
  IT.syncGizmo();
  measFollow(); // here, not after a picture is drawn: a view at rest draws none
};
VW.frameHooks.post = () => {
  if (U.recording) recFrame();
  updateLabels(); placeRead();
  if (U.look) updateBurn();
  updateScaleBar(); // the Plan's scale follows its zoom; out of the Plan it hides
  const now = performance.now();
  if (now - statusT > 250) { statusT = now; renderStatus(); renderGizmoBar(); } // the bar goes when whoever is selected sets off on a path
};

// ---------- keyboard ----------
const isTyping = (t) => !!t && ((t.tagName === 'INPUT' && !/^(range|checkbox|radio|color|button|file)$/.test(t.type)) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
function closeSheet() { const el = $('#sheet'); el.hidden = true; el.replaceChildren(); }
window.addEventListener('keydown', (e) => {
  const t = e.target, typing = isTyping(t), mod = e.metaKey || e.ctrlKey;
  // A dialog or the shot list is up: the keys belong to it. Esc closes it, and in the Library and the Playbook typing goes to the search box.
  if (modalOpen() || sheetOpen()) {
    if (e.code === 'Escape') { e.preventDefault(); if (menu.close) return closeMenu(); return modalOpen() ? closeModal() : closeSheet(); }
    if (mod && (e.code === 'KeyS' || (e.code === 'KeyA' && !typing))) e.preventDefault();
    if (!typing && !mod && !e.altKey && e.key && e.key.length === 1 && e.key !== ' ') { const q = $('#modal input[type=search]'); if (q) q.focus(); }
    return;
  }
  if (IT.gizmo.busy) { if (e.code === 'Escape' || (mod && e.code === 'KeyZ')) { e.preventDefault(); IT.gizmo.cancel(); } else if (!mod) e.preventDefault(); return; } // in the middle of a drag only Esc means anything: it puts the thing back
  if (U.recording) { if (e.code === 'Escape') U.stopRec = true; if (e.code === 'Space' || (mod && /^Key[ZYSDA]$/.test(e.code))) e.preventDefault(); return; } // only Cancel while the video is made
  if (U.pbPreview || planBusy || sheetBusy || frameBusy) { if (mod || e.code === 'Space') e.preventDefault(); return; } // a Playbook picture, the floor plan, the shot list or a saved frame has the view: a moment
  if (mod && (e.code === 'KeyZ' || e.code === 'KeyY')) { e.preventDefault(); if (typing) t.blur(); const back = e.code === 'KeyZ' && !e.shiftKey; if (!(back ? undo() : redo())) toast(back ? 'Nothing to undo.' : 'Nothing to redo.', 1500); return; }
  if (mod && e.code === 'KeyS') { e.preventDefault(); if (typing) t.blur(); if (!e.repeat) saveProject(); return; }
  if (mod && e.code === 'KeyD' && !typing) { e.preventDefault(); if (!e.repeat && !U.cutOpen) duplicateSel(); return; }
  if (mod && !typing && !U.cutOpen) { // keyframes: copy, cut, paste, select all
    const s = $('#seq').hidden ? null : activeShot();
    if (s && (e.code === 'KeyC' || e.code === 'KeyX') && selKeys(s).length) { e.preventDefault(); copyKeys(s, e.code === 'KeyX'); return; }
    if (s && e.code === 'KeyV' && U.clip && U.clip.length) { e.preventDefault(); pasteKeys(s); return; }
    if (e.code === 'KeyA') { e.preventDefault(); if (s) { setKeySel(allKeys(s)); renderSeq(); } return; } // never the page's own text
  }
  if (e.code === 'Escape') {
    if (menu.close) return closeMenu();
    if (typing) return t.blur();
    if (U.pbPick) return cancelPick();
    if (U.cutPlaying) return stopCut();
    if (U.cutOpen) return closeCut();
    if (U.tool === 'measure' && MD.pts.length) { measClear(); measWords(); return renderFoot(); } // first the one being made, then the tool
    if (U.tool !== 'select') return setTool('select');
    if (U.keySel) { U.keySel = null; return renderSeq(); }
    if (U.look) return exitLook();
    if (U.plan) { VW.enterPlan(false); return refresh(); }
    if (U.sel) return select(null);
    return;
  }
  if (typing || mod) return;
  if (t && t.tagName === 'BUTTON' && (e.code === 'Space' || e.code === 'Enter')) return; // a button that has the keyboard takes its own key
  if (t && t.tagName === 'INPUT' && t.type === 'range' && /^Arrow/.test(e.code)) return;
  if (e.repeat && !/^(Arrow|Bracket)/.test(e.code)) return; // a held key acts once
  if (U.cutOpen) { // the review screen takes transport keys only, so nothing gets moved or deleted from here
    if (/^(Space|ArrowLeft|ArrowRight|Comma|Period|Home|End|Enter|KeyB|KeyX)$/.test(e.code)) cutSettle();
    const p = cutPos(), now = p.now || 0, pause = () => { if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; renderCut(); } };
    const seek = (time) => { pause(); cutSeek(time); scheduleFrames(1500); };
    const jump = (d) => { if (p.idx < 0) return seek(0); if (d < 0) return seek(now - p.t0 > 0.2 || p.idx === 0 ? p.t0 : p.t0 - screenDur(p.seq[p.idx - 1])); if (p.idx < p.seq.length - 1) seek(p.t0 + screenDur(p.seq[p.idx])); };
    switch (e.code) {
      case 'Space': e.preventDefault(); cutToggle(); break;
      case 'ArrowLeft': case 'ArrowRight': { e.preventDefault(); const d = e.code === 'ArrowRight' ? 1 : -1; if (e.shiftKey) jump(d); else seek(Math.round(now * SH.FPS + d) / SH.FPS); break; }
      case 'Comma': jump(-1); break;
      case 'Period': jump(1); break;
      case 'Home': e.preventDefault(); seek(0); break;
      case 'End': e.preventDefault(); seek(p.total); break;
      case 'Enter': if (U.look) closeCut(U.look); break;
      case 'KeyX': closeCut(); break;
      case 'KeyP': goTab('plan'); break;
      case 'KeyB': cutBoardSet(!U.cutBoard); break;
      case 'KeyH': toggleClean(); break;
      case 'Slash': showHelp(); break;
    }
    return;
  }
  switch (e.code) {
    case 'KeyC': newShot(); break;
    case 'KeyV': setTool('select'); break;
    case 'KeyL': e.preventDefault(); if (U.tool === 'place') setTool('select'); else openLibrary(); break;
    case 'KeyX': goTab('cut'); break;
    case 'KeyT': e.preventDefault(); playbookMenu(); break;
    case 'KeyN': setTool(U.tool === 'note' ? 'select' : 'note'); break;
    case 'KeyM': setTool(U.tool === 'measure' ? 'select' : 'measure'); break;
    case 'KeyP': goTab(U.plan ? 'scene' : 'plan'); break;
    case 'KeyH': toggleClean(); break;
    case 'KeyG': cycleGuide(); break; // the shot's frame guides: off, thirds, centre, golden, diagonals
    case 'KeyK': { const s = activeShot(); if (s) keyAllHere(s); else toast('Select a camera first. Then K adds a keyframe at the playhead.', 3500); break; }
    case 'Enter': { if (U.tool === 'path') { setTool('select'); break; } if (U.tool === 'measure') { if (MD.kind === 'path' && MD.pts.length > 1) measPath(false); else setTool('select'); break; } const s = activeShot(); if (s && !U.look) enterLook(s.id); break; }
    case 'Home': { const s = activeShot(); if (s) { e.preventDefault(); setTime(s, 0); } break; }
    case 'End': { const s = activeShot(); if (s) { e.preventDefault(); setTime(s, s.dur); } else if (IT.gizmoHeld() && IT.canGround()) { e.preventDefault(); dropGround(); } break; } // with no timeline open: down onto the ground, as in Unreal
    case 'ArrowLeft': case 'ArrowRight': { // step a frame, or jump between keyframes with Shift
      const s = activeShot(); if (!s) break; e.preventDefault();
      const tt = tSec(s), dir = e.code === 'ArrowRight' ? 1 : -1;
      if (e.altKey) { nudgeKeys(s, dir); break; } // slide the selected keyframes a frame
      if (e.shiftKey) {
        const ts = [...new Set(SH.ownTracks(s).flatMap(([, k]) => k.map((q) => q.t)))].sort((a, b) => a - b); // only keys the sequencer shows
        const nx = dir > 0 ? ts.find((x) => x > tt + 1e-4) : [...ts].reverse().find((x) => x < tt - 1e-4);
        setTime(s, nx == null ? (dir > 0 ? s.dur : 0) : nx);
      } else setTime(s, SH.snapT(tt) + dir / SH.FPS);
      break;
    }
    case 'KeyF': { if (U.look) { setTool(U.tool === 'focus' ? 'select' : 'focus'); break; } goToSel(); break; }
    case 'Space': e.preventDefault(); if (U.cutPlaying) stopCut(); else togglePlay(); break;
    case 'Digit1': gizmoMode('move'); break;
    case 'Digit2': gizmoMode('turn'); break;
    case 'Digit3': case 'KeyR': gizmoMode('size'); break; // W and E, tapped, come from the view (navHooks.tap): held, they fly
    case 'BracketLeft': U.speed = clamp(U.speed / 1.3, 0.3, 30); renderStatus(); break;
    case 'BracketRight': U.speed = clamp(U.speed * 1.3, 0.3, 30); renderStatus(); break;
    case 'Comma': case 'Period': {
      const list = S().shots; if (!list.length) break;
      const i = list.findIndex((s) => s.id === (U.look || (U.sel && U.sel.id)));
      const n = (i + (e.code === 'Period' ? 1 : -1) + list.length) % list.length;
      enterLook(list[i < 0 ? 0 : n].id); break;
    }
    case 'Delete': case 'Backspace': {
      if (U.tool === 'measure' && MD.pts.length) { MD.pts.pop(); MD.on.pop(); measWords(); invalidate(); break; } // step back one point
      const s = activeShot(), ed = U.tool === 'path' ? editWalk() : null;
      if (ed) { if (ed.w.pts.length > 1) { ed.w.pts.pop(); commit(); rebuildHelpers(); for (const f of inspLive) f(); renderSeq(); } } // step back one point of the path
      else if (s && selKeys(s).length) deleteKeys(s, selKeys(s));
      else if (U.sel) removeSel();
      break;
    }
    case 'Slash': showHelp(); break;
  }
});
// A button pressed with the mouse hands the keyboard straight back, so Space plays the shot and does not press that button again.
document.addEventListener('click', (e) => { const b = e.detail > 0 && e.target.closest ? e.target.closest('button') : null; if (b && !b.closest('#modal, #sheet, .menu')) b.blur(); }, true);

// ---------- files ----------
const ACCEPT = { scan: '.ply,.spz,.splat,.ksplat,.sog,.rad', project: '.json', model: '.glb,.gltf' };
const SCAN_EXT = /\.(ply|spz|splat|ksplat|sog|rad)$/i;
let pickWant = 'scan';
// One way in for every file: a scan, a project file or a 3D model. The chooser only offers the kind that was asked for.
async function pickFile(mode = 'scan') {
  if (mode === 'scan' && VW.loadState.active) return toast('A scan is still loading. Add the next one when it is done.', 4000);
  if (mode === 'scan' && window.showOpenFilePicker) {
    try {
      const hs = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'Gaussian splat scans', accept: { 'application/octet-stream': ['.ply', '.spz', '.splat', '.ksplat', '.sog', '.rad'] } }] });
      for (const hd of hs) await intake(await hd.getFile(), hd, 'scan');
      return;
    } catch (err) { if (err && err.name === 'AbortError') return; } // any other failure falls back to the plain chooser
  }
  const fp = $('#filePick'); pickWant = mode; fp.accept = ACCEPT[mode] || ''; fp.multiple = mode === 'scan'; fp.click();
}
$('#filePick').addEventListener('change', async (e) => {
  const files = [...e.target.files], want = pickWant; e.target.value = ''; pickWant = 'scan';
  for (const f of files) await intake(f, null, want);
});
async function intake(file, handle, want) {
  const name = file.name, isProj = /\.json$/i.test(name), isModel = /\.(glb|gltf)$/i.test(name);
  if (want === 'project' && !isProj) return toast('That is not a TechVis project file. Project files end in .techvis.json.', 5000);
  if (want === 'model' && !isModel) return toast('That is not a 3D model. Choose a .glb file.', 5000);
  if (isProj) { let data = null; try { data = JSON.parse(await file.text()); } catch { return toast(`${name} could not be read as a project file.`, 5000); } if (data && data.format === BUNDLE) return bringInDialog([file]); return openProjectAsk(data); }
  if (isModel) return importModel(file);
  if (!SCAN_EXT.test(name)) return toast(`TechVis cannot open ${name}. Scans are PLY, SPZ, SPLAT, KSPLAT or SOG files.`, 6000);
  if (VW.loadState.active) return toast('A scan is still loading. Add the next one when it is done.', 4000);
  const fp = await ST.fingerprint(file).catch(() => null), link = await linkScan(file, fp);
  if (!link) return; // cancelled
  const relink = link.target ? find('scan', link.target) : null, before = new Set(S().scans.map((s) => s.id));
  let opts = { stride: 1, sh: 'full' };
  if (!relink && /\.ply$/i.test(name)) {
    const info = await inspectPly(file).catch(() => null);
    if (info && info.simple && info.isSplat) { opts = await askLoadOptions(file, info); if (!opts) return; }
    else if (info && info.vertex && !info.isSplat) return toast(`${name} is a point cloud or a mesh, not a Gaussian splat scan.`, 6000);
  }
  await VW.loadScan(file, { ...opts, target: relink ? relink.id : null, fp }, handle);
  checkHandles();
  if (store.server) { const e = relink || S().scans.find((s) => !before.has(s.id)); if (e && RT.has(e.id)) sendScanToServer(e, file); }
  // A scan that has just come in is selected, so "Scan on its side? Turn it" is on screen if it landed on its side.
  const made = relink ? null : S().scans.find((s) => !before.has(s.id) && RT.has(s.id));
  if (made && !U.sel && !U.look && !U.cutOpen && U.tool === 'select') select('scan', made.id);
}
// Which entry of the project a scan file is for, decided by what is in the file and never by its name alone (TV-01).
// An entry made from this very file (its fingerprint), renamed or not, is joined without a word. An entry of the same name
// whose file was something else is not joined unless the user says so. only: the one entry it may be for (reopening).
// Resolves { target } (an entry id, or null for a new scan), or null when cancelled.
async function linkScan(file, fp, only) {
  const waiting = S().scans.filter((s) => !RT.has(s.id) && (!only || s.id === only));
  const same = fp && waiting.find((s) => s.fp === fp);
  if (same) return { target: same.id };
  const sc = waiting.find((s) => s.file === file.name) || (only ? waiting[0] : null);
  if (!sc) return { target: null };
  if (ST.sameScan(sc, file, fp) !== 'no') return { target: sc.id }; // the same size, or an entry from before sizes were kept
  const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);
  const ans = await choose({ title: `This is not the ${sc.file} this project was made with`,
    body: `The project's ${sc.file} was ${sc.bytes != null ? gb(sc.bytes) : 'another file'}${sc.count ? `, ${sc.count.toLocaleString()} splats` : ''}. This ${file.name} is ${gb(file.size)}. If it is a new capture of the same place, use it in its place: everything placed stays where it is, so check it lines up. Otherwise add it as another scan.`,
    options: only ? [{ v: 'use', label: `Use it in place of ${sc.name}`, pri: true }] : [{ v: 'new', label: 'Add it as another scan' }, { v: 'use', label: `Use it in place of ${sc.name}`, pri: true }] });
  return ans === 'use' ? { target: sc.id } : ans === 'new' ? { target: null } : null;
}
// A question with a few answers in the app's own words. Resolves the chosen value, or null on Cancel, Esc or a click outside.
function choose({ title, body, options }) {
  return new Promise((resolve) => {
    let ans = null;
    const fin = (v) => { ans = v; closeModal(); };
    const bs = options.map((o) => btn(o.label, () => fin(o.v), o.pri ? 'pri' : ''));
    modal(h('div', { class: 'dlg' }, h('span', { class: 'eyebrow' }, 'Check first'), h('h2', null, title), h('p', { class: 'sub' }, body), h('div', { class: 'foot' }, btn('Cancel', () => fin(null)), h('span', { class: 'sp' }), bs)), { onClose: () => resolve(ans) });
    (bs.find((b) => b.classList.contains('pri')) || bs[0]).focus();
  });
}
// A small scan just loads. A big one asks one thing: Full detail, or Faster for laptops. Which way is up and how much
// colour detail to keep are worked out from the file (ply.js rankUp, viewer.js loadPlan).
function askLoadOptions(file, info) {
  return new Promise((resolve) => {
    const big = info.count > 4e6, huge = info.count > VW.LOAD_BUDGET;
    if (!big && !window.__techvisAsk) return resolve(VW.loadPlan(info, false));
    let fast = big && VW.weakMachine(), ans = null; // a machine light on graphics starts on the faster way
    const M = (n) => `${(n / 1e6).toFixed(1)} million`, tip = h('p', { class: 'tip' });
    const say = () => {
      const p = VW.loadPlan(info, fast), kept = M(info.count / p.stride);
      tip.textContent = (fast ? `Loads about ${kept} splats, so the picture moves smoothly on a laptop or a lighter computer. Blocking, fit checks and lens work are the same.`
        : huge ? `This scan is bigger than a browser tab can hold in one piece, so it loads ${kept} of its splats, spread evenly and made a little bigger so surfaces stay solid. Blocking, fit checks and lens work are unaffected.`
          : big ? 'The best picture: reflections and sheen shift as you move, as on location. It needs a few GB of memory and a minute or two to load. Choose Faster for laptops if this computer struggles.' : 'The whole scan, as captured.')
        + ' You can change this later in the scan\'s panel. Which way is up is worked out from the scan.';
    };
    const finish = (v) => { ans = v; closeModal(); };
    modal(h('div', { class: 'dlg' },
      h('span', { class: 'eyebrow' }, 'Add a scan'), h('h2', null, big ? 'This is a big scan' : 'How should it load?'),
      h('p', { class: 'sub' }, `${file.name}, ${(file.size / 1e9).toFixed(2)} GB, ${M(info.count)} splats${info.source ? ', from ' + info.source : ''}`),
      field('Detail', seg([{ v: false, name: 'Full detail', title: 'As much of the scan as the browser can hold' }, { v: true, name: 'Faster for laptops', title: 'Fewer splats, so the picture moves smoothly on a lighter computer' }], () => fast, (v) => { fast = v; say(); })),
      tip,
      h('div', { class: 'foot' }, btn('Cancel', () => finish(null)), btn('Load scan', () => finish(VW.loadPlan(info, fast)), 'pri'))), { onClose: () => resolve(ans) });
    say();
  });
}
// A file can be dropped anywhere in the window, over a dialog too.
let dragDepth = 0;
const dragsFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (!dragsFiles(e)) return; e.preventDefault(); dragDepth++; stage.classList.add('dragover'); });
window.addEventListener('dragover', (e) => { if (!dragsFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = U.recording || planBusy || sheetBusy ? 'none' : 'copy'; });
window.addEventListener('dragleave', (e) => { if (!dragsFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) stage.classList.remove('dragover'); });
window.addEventListener('drop', async (e) => {
  e.preventDefault(); dragDepth = 0; stage.classList.remove('dragover');
  if (U.recording || planBusy || sheetBusy) return; // the floor plan or the shot list has the view: nothing comes in mid-capture
  const items = [...((e.dataTransfer && e.dataTransfer.items) || [])].filter((i) => i.kind === 'file');
  const pairs = items.map((i) => ({ file: i.getAsFile(), hp: i.getAsFileSystemHandle ? i.getAsFileSystemHandle().catch(() => null) : null }));
  if (!pairs.length) return;
  if (modalOpen()) closeModal();
  if (sheetOpen()) closeSheet();
  if (pbBusy) await pbBusy; // a Playbook picture still has the scene: nothing is added until it is handed back
  for (const p of pairs) { const hd = p.hp ? await p.hp : null; if (p.file) await intake(p.file, hd && hd.kind === 'file' ? hd : null); }
});
async function checkHandles() {
  let any = false;
  for (const sc of S().scans) if (!RT.has(sc.id) && await handleGet(sc.id)) any = true;
  if (U.hasHandles !== any) { U.hasHandles = any; renderLeft(); renderEmpty(); }
}
async function reopenScans() {
  if (VW.loadState.active) return;
  for (const sc of [...S().scans]) {
    if (RT.has(sc.id)) continue;
    const hd = await handleGet(sc.id); if (!hd) continue;
    try {
      if ((await hd.requestPermission({ mode: 'read' })) !== 'granted') { toast('Permission to read the scan was not given.'); continue; }
      const file = await hd.getFile(), fp = await ST.fingerprint(file).catch(() => null), link = await linkScan(file, fp, sc.id); // the file may have been changed since
      if (!link || !link.target) continue;
      await VW.loadScan(file, { target: link.target, fp }, hd);
      if (store.server && RT.has(link.target)) sendScanToServer(find('scan', link.target), file);
    } catch (err) { toast(`Could not reopen ${sc.file}. Drop the file on the view instead.`, 5000); }
  }
  checkHandles();
}

// ---------- scans on the TechVis server (UploadService), only when this page is served by one ----------
// A scan brought in from this computer is copied to the server in the background, in pieces that carry on from where
// they stopped after a dropped connection, and the project names it by the SHA-256 of its bytes (scan.asset). A scan the
// server has already (the same fingerprint) is not sent again. When the project is opened anywhere else, its scans come
// from the server: nothing to find or drop.
const serverScans = { busy: 0, up: new Map(), byId: new Map() }; // byId: what each scan entry was copied as, for an Undo that takes the name off
const PIECE_UP = 8 << 20;
async function sendJson(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), cache: 'no-store', credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 409) throw new Error(j.error || `The server said ${r.status}.`);
  return j;
}
// The whole file is hashed, so the server is never told "I have it" for a file that only samples the same. A file the
// server has (these exact bytes) is not sent again; one it has lost, or a different file, is. Resolves { sha, sent }.
async function uploadToServer(file, onPct = (f) => { U.upPct = f; U.upName = file.name; srvWorkSoon(); }) {
  const sha = await ST.sha256File(file);
  const r = await fetch(`api/assets?sha=${sha}`, { cache: 'no-store' });
  if (r.ok && (await r.json()).asset) return { sha, sent: false };
  const up = await sendJson('POST', 'api/uploads', { name: file.name, size: file.size });
  let offset = up.offset || 0, tries = 0;
  while (offset < file.size) {
    try {
      const r = await fetch(`api/uploads/${up.id}?offset=${offset}`, { method: 'PUT', body: file.slice(offset, Math.min(file.size, offset + PIECE_UP)), cache: 'no-store' });
      const j = await r.json(); if (!r.ok && r.status !== 409) throw new Error(j.error || `The server said ${r.status}.`);
      offset = j.offset; tries = 0; onPct(offset / file.size);
    } catch (err) {
      if (++tries > 5) throw err;
      await sleep(800 * tries);
      const s = await fetch(`api/uploads/${up.id}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null); if (s && s.offset >= 0) offset = s.offset;
    }
  }
  const done = await sendJson('POST', `api/uploads/${up.id}/complete`);
  if (!done.ok) throw new Error('The copy on the server is not complete.');
  if (done.asset.sha256 !== sha) throw new Error('The copy on the server does not match the file.');
  return { sha, sent: true };
}
async function sendScanToServer(sc, file) {
  if (!store.server || !sc || serverScans.up.has(sc.id)) return;
  const was = sc.asset;
  const job = uploadToServer(file);
  serverScans.up.set(sc.id, job);
  try {
    const { sha, sent } = await job;
    serverScans.byId.set(sc.id, { sha, fp: sc.fp });
    const e = S().scans.find((x) => x.id === sc.id);
    if (e && e.asset !== sha) { e.asset = sha; saveLocal(); }
    if (sent || sha !== was) toast(`${sc.file} is on the TechVis server: this project opens with it in any browser.`, 4000);
  } catch (err) {
    toast(`${sc.file} could not be copied to the TechVis server: ${err.message} It is still open here. Drop the file again to try again.`, 8000);
  } finally { serverScans.up.delete(sc.id); U.upPct = null; srvWorkSoon(); }
}
// The project's scans that are on the server and not open here: fetched and loaded, one after another.
async function fetchServerScans() {
  if (!store.server) return;
  const want = S().scans.filter((sc) => sc.asset && !RT.has(sc.id));
  if (!want.length) return;
  serverScans.busy++; srvWorkSoon();
  try {
    for (const sc of want) {
      serverScans.fetching = sc.file; srvWorkSoon();
      while (VW.loadState.active) await sleep(200);
      if (!S().scans.includes(sc) || RT.has(sc.id)) continue;
      let file;
      try {
        const r = await fetch(assetUrl(sc.asset), { credentials: 'same-origin' });
        if (!r.ok) throw new Error(r.status === 404 ? 'the server does not have it' : `the server said ${r.status}`);
        file = new File([await r.blob()], sc.file);
      } catch (err) { toast(`${sc.file} could not be fetched from the TechVis server: ${err.message}.`, 7000); continue; }
      if (!S().scans.includes(sc) || RT.has(sc.id)) continue; // another project, or it came in meanwhile
      serverScans.byId.set(sc.id, { sha: sc.asset, fp: sc.fp });
      await VW.loadScan(file, { target: sc.id, fp: sc.fp || (await ST.fingerprint(file).catch(() => null)) });
    }
  } finally { serverScans.busy--; serverScans.fetching = null; srvWorkSoon(); checkHandles(); refresh(); }
}
// For a render session (server/services/render.mjs): load a scan the server has, as a new scan of the open project.
async function loadServerScan(sha, name) {
  const r = await fetch(assetUrl(sha), { credentials: 'same-origin' }); if (!r.ok) return { ok: false, error: `The server said ${r.status}.` };
  const file = new File([await r.blob()], name || 'scan.ply'), fp = await ST.fingerprint(file).catch(() => null);
  const link = await linkScan(file, fp); if (!link) return { ok: false, error: 'Cancelled.' };
  const before = new Set(S().scans.map((s) => s.id));
  await VW.loadScan(file, { stride: 1, sh: 'full', target: link.target || null, fp });
  for (const e of S().scans) if (!before.has(e.id) || e.id === link.target) { e.asset = sha; serverScans.byId.set(e.id, { sha, fp: e.fp }); }
  saveLocal();
  return { ok: RT.size > 0, scans: S().scans.length };
}

// ---------- where the project is kept (store.js) ----------
// Every project lives in the project store: on the TechVis server when the page comes from one, otherwise in this
// browser. It is written a moment after each change. Each write names the revision it was made from, so a window
// holding an older copy can never write over newer work, another window's or another computer's (TV-02): its own
// changes are kept as a copy instead. The store keeps each project's last 20 revisions. A project file (File, Save a
// copy as a file) is a copy to keep or send; opening one brings it into the store.
const hasWork = () => { const s = S(); return !!(s.shots.length || s.props.length || s.notes.length || s.measures.length); };
// Worth a place in the store: anything at all done, a scan only included (its scale, its place: TV-03), or already there.
const worthKeeping = () => store.rev > 0 || hasWork() || S().scans.length > 0 || S().name !== 'Untitled recce';
const storeDirty = () => edits.n !== store.savedAt || store.extra;
function projectData(withThumbs = true) {
  for (const sc of S().scans) { const k = serverScans.byId.get(sc.id); if (!sc.asset && k && k.fp === sc.fp) sc.asset = k.sha; } // an Undo took it off
  const ids = new Set(S().shots.map((x) => x.id)), thumbs = {};
  if (withThumbs) for (const [k, v] of Object.entries(A.T)) if (ids.has(k)) thumbs[k] = v; // pictures of shots that are gone stay behind
  // picture quality is this computer's (Settings), so it is not saved: an older build would not know 'auto'
  return JSON.parse(JSON.stringify({ ...S(), pid: store.pid, view: { pos: cam.position.toArray(), quat: cam.quaternion.toArray(), speed: U.speed }, thumbs }));
}
const projectJson = (withThumbs = true) => JSON.stringify(projectData(withThumbs));
const storeWhere = () => (store.server ? 'on the TechVis server' : 'in this browser');
function setStoreState(state, why = '') {
  const was = store.state; store.state = state; store.why = why;
  const el = $('#saveState'); if (!el) return;
  const t = store.when ? new Date(store.when).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  el.className = state;
  el.textContent = state === 'viewonly' ? 'View only' : state === 'saving' ? 'Saving…' : state === 'saved' ? (store.server ? 'Saved' : 'Saved in this browser') : state === 'failed' ? 'Not saved' : '';
  el.title = state === "saved" ? `Saved ${storeWhere()}${t ? ` at ${t}` : ""}. Every change is saved a moment after you make it.${store.server ? '' : ' This copy is on this computer only: File, Save a copy as a file, to move it.'}`
    : state === 'viewonly' ? 'You can look at this project but not change it: what you do here is not saved. File, Make my own copy, to work on it.'
    : state === 'failed' ? `Not saved: ${why} Choose File, Save a copy as a file, so nothing is lost.` : state === 'saving' ? `Saving ${storeWhere()}` : '';
  const b = $('#barRight [data-menu="file"]'); if (b) b.classList.toggle('dirty', state === 'failed');
  if (state === 'failed' && was !== 'failed') toast(`Your changes are not saved: ${why} Choose File, then Save a copy as a file, so nothing is lost.`, 12000); // TV-05: never silent
}
const storeWhy = (err) => {
  const s = String(err && (err.name || '') + ' ' + (err.message || '') || err);
  if (err && err.signedOut) return 'you are signed out of the TechVis server. Sign in again in another tab (Account, top right), then make any change and it is saved.';
  if (err && err.forbidden) return `${err.message}`.replace(/\.?$/, '.');
  return /quota/i.test(s) ? 'the storage this browser gives the page is full.' : err && err.offline ? 'there is no connection to the TechVis server.' : /blocked|denied|security/i.test(s) ? 'this browser does not let the page keep anything (a private window, or a setting).' : `${(err && err.message) || s}`.replace(/\.?$/, '.');
};
// One write at a time. The change count is read before the write begins, so a change made while it is being written
// is still waiting afterwards and is written next (TV-06).
function storeSave() {
  if (store.job) { store.again = true; return store.job; }
  if (U.pbPreview || U.recording) { clearTimeout(store.timer); store.timer = setTimeout(storeSave, 1500); return Promise.resolve(false); } // the scene is on loan: written once it is back
  if (store.readOnly) { store.savedAt = edits.n; store.extra = false; setStoreState('viewonly'); return Promise.resolve(true); } // looked at, not changed: File, Make my own copy
  if (!storeDirty()) return Promise.resolve(true);
  if (!worthKeeping()) { store.savedAt = edits.n; store.extra = false; return Promise.resolve(true); }
  const at = edits.n;
  store.extra = false;
  store.job = (async () => {
    setStoreState('saving');
    let data = projectData(true), r = null;
    // Nothing different from what this window saved last: no new version. Another window's next save would otherwise be
    // refused as stale for a version with nothing in it (a shot's picture drawn again, the same, was enough).
    const same = (json) => json === store.last && store.rev > 0;
    if (same(JSON.stringify(data))) { store.savedAt = at; setStoreState('saved'); return true; }
    try {
      try { r = await store.repo.save(store.pid, store.rev, data); }
      catch (err) { if (!/quota/i.test(String(err && (err.name || err.message)))) throw err; data = projectData(false); r = await store.repo.save(store.pid, store.rev, data); } // short of room: without the pictures
      if (r.conflict && store.adopt) r = await store.repo.save(store.pid, r.rev, data); // a file opened on purpose becomes the newest revision; the one before stays in its history
      // Saved elsewhere since this window had it: the two are put together thing by thing (merge.js) and that is saved
      // as the newest. Only when this window knows the version it started from; otherwise what it did becomes a copy.
      let merged = null;
      for (let i = 0; i < 3 && r.conflict && store.base && !store.adopt; i++) {
        const newest = await store.repo.load(store.pid).catch(() => null);
        if (!newest || !newest.data) break;
        const mg = MG.merge3(store.base, data, newest.data);
        r = await store.repo.save(store.pid, newest.head || newest.rev, mg.data);
        if (r.ok) merged = { mg, mine: data, theirs: newest.data };
      }
      if (merged) data = merged.mg.data;
      if (r.conflict) {
        // Another window or computer saved this project since this one had it. What was done here becomes a copy.
        const from = S().name;
        store.pid = newPid(); store.rev = 0; data = { ...data, pid: store.pid, name: `${from} (copy)` };
        r = await store.repo.save(store.pid, 0, data);
        if (r.ok) { A.S.name = data.name; commit(); renderBarRight(); toast(`${from} was changed in another window or on another computer. What you did here is kept as ${data.name}: File, Recent projects has both.`, 12000); }
      }
      if (!r || !r.ok) throw new Error('The store did not take the project.');
      if (merged && !canReloadNow()) {
        // Not now (a recording, a picture being made): the merged version is saved, and this window catches up at its next
        // save, which is put together with it the same way. Until then it keeps the version it started from.
        store.extra = true; clearTimeout(store.timer); store.timer = setTimeout(storeSave, 2000); setStoreState('saving'); return true;
      }
      store.rev = r.rev; store.adopt = false; store.when = r.updated || Date.now(); store.last = JSON.stringify(data); store.base = data;
      store.savedAt = at;
      if (merged) afterMerge(merged, at);
      store.repo.setMeta('last', store.pid);
      tellOthers();
      setStoreState(storeDirty() ? 'saving' : 'saved');
      return true;
    } catch (err) {
      store.extra = true; setStoreState('failed', storeWhy(err));
      return false;
    }
  })().finally(() => { store.job = null; if (store.again) { store.again = false; clearTimeout(store.timer); store.timer = setTimeout(storeSave, 50); } else if (storeDirty() && store.state !== 'failed') { clearTimeout(store.timer); store.timer = setTimeout(storeSave, 300); } });
  return store.job;
}
// Write soon (after a change), or now. saveLocal is the name the rest of the app calls it by.
function saveLocal() { store.extra = store.extra || edits.n === store.savedAt; clearTimeout(store.timer); store.timer = setTimeout(storeSave, 400); }
// Write everything still waiting, and say whether it is all in the store.
async function flush() {
  clearTimeout(store.timer);
  for (let i = 0; i < 6; i++) {
    if (store.job) await store.job;
    if (!storeDirty() || !worthKeeping()) return true;
    if (!(await storeSave()) && store.state === 'failed') return false;
  }
  return !storeDirty();
}
// Other windows of this browser hear when a project is saved, so one showing an older copy can say so.
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('techvis103') : null;
function tellOthers() { try { if (chan) chan.postMessage({ pid: store.pid, rev: store.rev }); } catch { /* one window only */ } }
function savedElsewhere(m, where) {
  if (!m || m.pid !== store.pid || !(m.rev > store.rev)) return;
  store.newer = Math.max(store.newer || 0, m.rev);
  followNewer(m.by ? `by ${m.by}` : where);
}
// Another window's or person's save is brought in as it happens (Phase 4): the view, what is selected, the tab and the
// camera looked through stay as they were. While this window has changes of its own not yet saved, its next save puts the
// two together (merge3) instead. While something needs the scene as it is (a recording, a picture being made, a dialog,
// a path being drawn) it waits and tries again.
let following = null;
function canReloadNow() { return !(U.recording || U.pbPreview || U.playing || U.cutPlaying || U.pathEdit || modalOpen() || frameBusy || planBusy || sheetBusy || pointerHeld || IT.gizmoBusy()); }
let pointerHeld = false; // a press on the view: something may be being moved
window.addEventListener('pointerdown', () => { pointerHeld = true; }, true);
for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, () => { pointerHeld = false; }, true);
function followNewer(who) {
  if (following) return following;
  following = (async () => {
    for (let tries = 0; tries < 200; tries++) {
      if (!(store.newer > store.rev)) return;
      if (store.job) { await store.job; continue; }
      if (storeDirty()) { clearTimeout(store.timer); store.timer = setTimeout(storeSave, 50); return; } // the save merges
      if (!canReloadNow()) { await new Promise((r) => setTimeout(r, 1500)); continue; }
      const p = await store.repo.load(store.pid).catch(() => null);
      if (!p || !p.data || (p.head || p.rev) <= store.rev) return;
      if (storeDirty() || store.job || !canReloadNow()) continue;
      const said = MG.describeChanges(store.base, p.data);
      reloadInPlace(p.data, p.head || p.rev, p.role === 'viewer' || store.readOnly);
      if (said.length) toast(`${S().name} changed ${who}: ${said.slice(0, 3).join(', ')}${said.length > 3 ? ` and ${said.length - 3} more` : ''}.`, 6000);
      return;
    }
  })().finally(() => { following = null; });
  return following;
}
// The project as saved, put on screen without moving anyone: the open scans stay loaded (openProject keeps them).
function reloadInPlace(data, rev, viewOnly) {
  const keep = { tab: tabNow(), sel: U.sel, look: U.look, t: U.t, plan: U.plan, view: { pos: cam.position.toArray(), quat: cam.quaternion.toArray(), speed: U.speed } };
  if (!openProject({ ...data, view: keep.view }, { pid: store.pid, rev, silent: true, viewOnly })) return false;
  if (keep.sel && find(keep.sel.t, keep.sel.id)) U.sel = keep.sel;
  if (keep.look && find('shot', keep.look)) { enterLook(keep.look); U.t = keep.t; }
  else if (keep.tab === 'plan' && !U.plan && RT.size) VW.enterPlan(true);
  if (keep.tab === 'cut' && RT.size) openCut();
  refresh(); invalidate();
  return true;
}
// After a save that was put together with one from elsewhere: the merged project on screen, and a word about any clash.
// Changes made here while it was being saved are put on top (a second merge), and saved next.
function afterMerge({ mg, mine, theirs }, at) {
  let data = mg.data, later = false;
  if (edits.n !== at) { data = MG.merge3(mine, projectData(true), data).data; later = true; }
  const said = MG.describeChanges(mine, theirs);
  reloadInPlace(data, store.rev, store.readOnly);
  store.base = mg.data;
  if (later) { store.savedAt = -1; saveLocal(); }
  const clash = mg.clashes.length ? ` ${mg.clashes.length === 1 ? 'One thing was' : `${mg.clashes.length} things were`} changed on both sides (${mg.clashes.slice(0, 2).map((c) => `${c.name || c.where}${c.field ? ` ${c.field}` : ''}`).join(', ')}): yours is kept, theirs is in Earlier versions.` : '';
  toast(`${S().name} was also changed elsewhere${said.length ? ` (${said.slice(0, 2).join(', ')})` : ''}. Both are kept.${clash}`, mg.clashes.length ? 12000 : 6000);
}
if (chan) chan.onmessage = (e) => savedElsewhere(e.data, 'in another window');
// With a server, every browser on the project hears of a save (CollaborationService, first form: server-sent events).
function listenToServer() {
  if (!store.server || typeof EventSource === 'undefined') return;
  const es = new EventSource('api/events');
  es.onmessage = (e) => {
    let m = null; try { m = JSON.parse(e.data); } catch { return; }
    if (m.hello) { store.page = m.hello.id; presence.color = m.hello.color; presence.pid = null; presenceSay(true); return; } // also after a reconnection: say again where we are
    if (m.presence) return presenceHeard(m.presence);
    if (m.review) { if (m.review === store.pid) loadReview(); return; }
    setTimeout(() => savedElsewhere(m, 'elsewhere'), 300);
  };
}
// ---------- reviews: comments and approvals, and review links (Phase 5) ----------
// On a server only. A review link opens one project, view only, for someone without an account; they and everyone who
// can open the project comment (on a shot or the whole project) and approve shots or ask for changes. Who can change the
// project makes and withdraws links and resolves comments. Not part of the project's data: no new version is made.
const assetUrl = (sha) => (store.review ? `api/review/${encodeURIComponent(store.review.token)}/assets/${sha}` : `api/assets/${sha}`);
const REVIEW_NAME = 'techvis103.reviewName';
const reviewName = () => { try { return localStorage.getItem(REVIEW_NAME) || ''; } catch { return ''; } };
const reviewBase = () => (store.review ? `api/review/${encodeURIComponent(store.review.token)}` : `api/projects/${encodeURIComponent(store.pid)}`);
async function reviewCall(method, path, body) {
  const r = await fetch(`${reviewBase()}${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `The server said ${r.status}.`); return j;
}
let reviewLoading = null, reviewDraw = null;
function loadReview() {
  if (!store.server || !(store.rev || store.review)) return Promise.resolve(null);
  if (reviewLoading) return reviewLoading;
  reviewLoading = reviewCall('GET', store.review ? '/review' : '/reviews').then((d) => { store.reviewData = d; if (reviewDraw) reviewDraw(); if (U.sel && U.sel.t === 'shot') renderRight(); return d; }).catch(() => null).finally(() => { reviewLoading = null; });
  return reviewLoading;
}
const canEditReview = () => !store.review && !store.readOnly;
const approvalWord = (s) => (s === 'approved' ? 'Approved' : 'Changes asked');
function approvalsOf(shotId) { return ((store.reviewData && store.reviewData.approvals) || []).filter((a) => a.shot === (shotId || null)); }
function commentsOf(shotId) { return ((store.reviewData && store.reviewData.comments) || []).filter((c) => c.shot === (shotId || null)); }
function myApprovalKey() { return store.me && store.me.user ? `u:${store.me.user.id}` : null; }
function approvalChips(shotId) {
  return approvalsOf(shotId).map((a) => h('span', { class: `appr ${a.state}`, title: `${a.author}: ${approvalWord(a.state)}${a.note ? ` (${a.note})` : ''}, ${new Date(a.at).toLocaleString()}${a.via ? ', by a review link' : ''}` }, `${a.state === 'approved' ? '✓' : '✎'} ${a.author}`));
}
// In the shot's panel: its approvals and comments in one line, and the way in.
function reviewGroup(shot) {
  if (!store.reviewData) loadReview();
  const n = commentsOf(shot.id).filter((c) => !c.resolved).length;
  return h('div', { class: 'grp' }, h('h4', null, 'Review'),
    h('div', { class: 'appr-line' }, ...approvalChips(shot.id), approvalsOf(shot.id).length ? null : h('span', { class: 'tip' }, 'Not approved yet.'), n ? h('span', { class: 'tip' }, ` · ${n} open ${n === 1 ? 'comment' : 'comments'}`) : null),
    h('div', { class: 'btns', style: { marginTop: '6px' } }, btn('Approve', () => setApproval(shot.id, 'approved'), 'sm'), btn('Ask for changes', () => reviewDialog(shot.id, 'changes'), 'sm'), btn('Comments', () => reviewDialog(shot.id), 'sm')));
}
async function setApproval(shotId, state, note = '') {
  if (store.review && !reviewName()) return reviewDialog(shotId, 'name'); // who it is, first
  try { await reviewCall('POST', '/approvals', { shot: shotId || null, state, note, author: reviewName(), rev: store.rev }); await loadReview(); toast(state === 'none' ? 'Your approval is taken back.' : `${shotId ? slateOf(find('shot', shotId)) || 'The shot' : 'The project'}: ${approvalWord(state).toLowerCase()} by you.`, 3000); }
  catch (err) { toast(`Not saved: ${err.message}`, 6000); }
}
async function reviewDialog(shotId = null, want = '') {
  await loadReview();
  const shots = S().shots;
  let filter = shotId || 'all';
  const name = h('input', { value: reviewName(), placeholder: 'Your name', 'aria-label': 'Your name', maxlength: 80, class: 'rv-name' });
  name.addEventListener('change', () => { try { localStorage.setItem(REVIEW_NAME, name.value.trim()); } catch { /* private window */ } });
  const where = h('select', { 'aria-label': 'About' }, h('option', { value: '' }, 'The whole project'), shots.map((s) => h('option', { value: s.id }, `${slateOf(s)} ${s.name}`.trim())));
  where.value = shotId || '';
  const text = h('textarea', { rows: 3, placeholder: want === 'changes' ? 'What should change?' : 'Your comment', 'aria-label': 'Comment', maxlength: 2000 });
  const msg = h('p', { class: 'tip', role: 'status' });
  const list = h('div', { class: 'recent-list rv-list' }), table = h('div', { class: 'rv-shots' }), links = h('div', { class: 'rv-links' });
  const show = h('select', { 'aria-label': 'Show' }, h('option', { value: 'all' }, 'All comments'), h('option', { value: 'open' }, 'Open comments'), h('option', { value: '' }, 'The whole project'), shots.map((s) => h('option', { value: s.id }, `${slateOf(s)} ${s.name}`.trim())));
  show.value = filter; show.onchange = () => { filter = show.value; draw(); };
  const post = async (state) => {
    if (store.review && !name.value.trim()) { msg.textContent = 'Say who you are first: your name.'; name.focus(); return; }
    if (store.review) try { localStorage.setItem(REVIEW_NAME, name.value.trim()); } catch { /* private window */ }
    try {
      if (state) await reviewCall('POST', '/approvals', { shot: where.value || null, state, note: text.value.trim(), author: name.value.trim(), rev: store.rev });
      if (text.value.trim()) await reviewCall('POST', '/comments', { shot: where.value || null, text: text.value.trim(), author: name.value.trim(), rev: store.rev });
      text.value = ''; msg.textContent = state ? `${approvalWord(state)}.` : 'Comment added.'; await loadReview();
    } catch (err) { msg.textContent = err.message; }
  };
  const draw = () => {
    const d = store.reviewData || { comments: [], approvals: [] };
    table.replaceChildren(...[null, ...shots.map((s) => s.id)].map((id) => { const s = id && find('shot', id); const chips = approvalChips(id);
      return h('div', { class: 'rv-row' }, h('b', null, s ? `${slateOf(s)} ${s.name}`.trim() : 'The whole project'), h('span', { class: 'appr-line' }, ...(chips.length ? chips : [h('span', { class: 'tip' }, '—')])),
        h('span', { class: 'rv-acts' }, btn('Approve', () => setApproval(id, 'approved'), 'sm'), btn('Changes', () => { where.value = id || ''; text.placeholder = 'What should change?'; text.focus(); want = 'changes'; }, 'sm'))); }));
    const cs = d.comments.filter((c) => filter === 'all' || (filter === 'open' ? !c.resolved : (c.shot || '') === filter)).slice().reverse();
    list.replaceChildren(...(cs.length ? cs.map((c) => { const s = c.shot && find('shot', c.shot);
      return h('div', { class: 'recent-row rv-c' + (c.resolved ? ' done' : '') },
        h('b', null, c.author), h('span', { class: 'tip' }, ` ${s ? `on ${slateOf(s) || s.name}` : c.shot ? 'on a shot that is gone' : 'on the project'} · ${new Date(c.at).toLocaleString()}${c.via ? ' · by a review link' : ''}${c.resolved ? ` · resolved by ${c.resolvedBy || 'someone'}` : ''}`),
        h('p', null, c.text),
        h('span', { class: 'rv-acts' }, s ? btn('Show the shot', () => { closeModal(); select('shot', s.id); }, 'sm') : null,
          canEditReview() ? btn(c.resolved ? 'Open again' : 'Resolve', async () => { try { await reviewCall('PUT', `/comments/${c.id}`, { resolved: !c.resolved }); await loadReview(); } catch (err) { msg.textContent = err.message; } }, 'sm') : null,
          canEditReview() || (myApprovalKey() && c.user === store.me.user.id) ? btn('Remove', async () => { try { await reviewCall('DELETE', `/comments/${c.id}`); await loadReview(); } catch (err) { msg.textContent = err.message; } }, 'sm') : null)); })
      : [h('p', { class: 'tip' }, 'No comments here yet.')]));
    if (canEditReview()) {
      const live = (d.links || []).filter((l) => l.live), label = h('input', { placeholder: 'Who it is for (e.g. the client)', 'aria-label': 'Who the link is for', maxlength: 80 });
      const days = h('select', { 'aria-label': 'Works for' }, [[3, '3 days'], [7, 'a week'], [14, 'two weeks'], [30, 'a month'], [90, '3 months']].map(([v, t]) => h('option', { value: v }, `Works for ${t}`))); days.value = '14';
      const out = h('div', { class: 'share-link', hidden: true });
      links.replaceChildren(h('h3', null, 'Review links'), h('p', { class: 'tip' }, 'Someone with a review link sees this project as it is now, view only, without an account, and can comment and approve. Nothing else on the server.'),
        h('div', { class: 'share-add' }, label, days, btn('Make a review link', async () => {
          try { const r = await reviewCall('POST', '/reviews', { label: label.value.trim(), days: +days.value }); const inp = h('input', { readonly: true, value: r.link, 'aria-label': 'Review link' });
            out.replaceChildren(h('p', { class: 'tip' }, `A link for ${r.review.label}, until ${new Date(r.review.expires).toLocaleDateString()}. It is shown once: copy it now.`), h('div', { class: 'share-copy' }, inp, btn('Copy', () => navigator.clipboard.writeText(r.link).then(() => { msg.textContent = 'Link copied.'; }, () => inp.select()))));
            out.hidden = false; inp.select(); await loadReview(); } catch (err) { msg.textContent = err.message; }
        }, 'pri')), out,
        ...live.map((l) => h('div', { class: 'recent-row' }, h('b', null, l.label), h('span', { class: 'tip' }, ` · made by ${l.by || 'someone'} · works until ${new Date(l.expires).toLocaleDateString()}`), btn('Withdraw', async () => { try { await reviewCall('DELETE', `/reviews/${l.id}`); await loadReview(); msg.textContent = `${l.label}: withdrawn. It no longer opens.`; } catch (err) { msg.textContent = err.message; } }, 'sm'))));
    } else links.replaceChildren();
  };
  reviewDraw = draw; draw();
  modal(h('div', { class: 'dlg wide review' }, xBtn(closeModal), h('span', { class: 'eyebrow' }, S().name), h('h2', null, 'Comments and approvals'),
    store.review ? h('p', { class: 'sub' }, 'You are reviewing this project by a link: look around, then approve the shots or say what should change.') : null,
    h('h3', null, 'Shots'), table,
    h('h3', null, 'Comments'), h('div', { class: 'rv-filter' }, show), list,
    h('div', { class: 'rv-new' }, store.review ? name : null, where, text, h('div', { class: 'btns' }, btn('Add the comment', () => post(''), 'pri'), btn('Approve', () => post('approved')), btn('Ask for changes', () => post('changes')))),
    msg, links,
    h('div', { class: 'foot' }, h('span', { class: 'sp' }), btn('Done', closeModal, 'pri'))), { onClose: () => { reviewDraw = null; } });
  if (want === 'changes') text.focus(); else if (want === 'name') { msg.textContent = 'Say who you are first: your name.'; name.focus(); }
}
// Opened by a review link: the project, view only; its comments kept up to date every 20 seconds.
async function openReview(token) {
  store.review = { token };
  let p = null;
  try { p = await store.repo.load(); } catch (err) { $('#app').classList.remove('busy'); return toast(`This review link does not open: ${err.message}`, 15000); }
  store.review.link = p.link; store.reviewData = p.review; store.when = p.updated || null;
  if (openProject(p.data, { silent: true, pid: p.pid, rev: p.rev, viewOnly: true })) {
    document.documentElement.dataset.review = '1';
    toast(`You are reviewing ${S().name}: look around, then approve the shots or say what should change.`, 12000, { label: 'Comments and approvals', fn: () => reviewDialog() });
  }
  setInterval(() => { if (document.visibilityState === 'visible') loadReview(); }, 20000);
}

// ---------- presence: who else has this project open, and where they are looking from (Phase 4) ----------
// Each person is a camera outline in their colour in the scene (never in a picture, a frame or a movie) and a dot at the
// top. Only with a server; nothing is sent in the static edition.
const presence = { pid: null, last: '', at: 0, timer: 0, color: '', others: new Map(), ghosts: new THREE.Group() };
presence.ghosts.name = 'others';
VW.scene.add(presence.ghosts);
const ghostShown = () => !(U.look || U.cutOpen || U.recording || U.pbPreview || frameBusy || planBusy || sheetBusy);
let liveFrame = false; // true only in the live view's own render: a picture, a frame or a movie never has the outlines
{ const was = VW.scene.onBeforeRender; VW.scene.onBeforeRender = function (...a) { presence.ghosts.visible = liveFrame && ghostShown() && presence.others.size > 0; sunMark.visible = liveFrame && ghostShown() && sunMark.children.length > 0; liveFrame = false; if (was) was.apply(this, a); }; }
function presenceView() { return { pos: cam.position.toArray().map((v) => +v.toFixed(3)), quat: cam.quaternion.toArray().map((v) => +v.toFixed(4)), fov: +cam.fov.toFixed(1) }; }
// Say where this page is: at once when the project changes, else at most twice a second while the view moves.
function presenceSay(now = false) {
  if (!store.server || !store.page) return;
  const pid = store.rev > 0 || store.base ? store.pid : null, msg = JSON.stringify({ id: store.page, pid, cam: presenceView(), look: U.look || null });
  if (msg === presence.last && !now) return;
  const wait = now ? 0 : Math.max(0, 500 - (Date.now() - presence.at));
  clearTimeout(presence.timer);
  presence.timer = setTimeout(async () => {
    const body = { id: store.page, pid, cam: presenceView(), look: U.look || null }, text = JSON.stringify(body);
    if (text === presence.last && !now) return;
    presence.last = text; presence.at = Date.now();
    const moved = presence.pid !== pid; presence.pid = pid;
    if (moved) { presence.others.clear(); drawGhosts(); }
    try {
      const r = await fetch('api/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
      if (r.ok) { const j = await r.json(); for (const o of j.here || []) presenceHeard(o); }
    } catch { /* offline: the events stream reconnects and says hello again */ }
  }, wait);
}
function presenceHeard(p) {
  if (!p || p.id === store.page) return;
  if (p.gone || p.pid !== store.pid) presence.others.delete(p.id); else presence.others.set(p.id, p);
  drawGhosts();
}
function drawGhosts() {
  for (const c of [...presence.ghosts.children]) { presence.ghosts.remove(c); c.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
  for (const p of presence.others.values()) {
    if (!p.cam) continue;
    const t = Math.tan(rad(p.cam.fov / 2)) * 0.6, w = t * 1.6, d = 0.6, V = (x, y, z) => new THREE.Vector3(x, y, z);
    const c = [V(-w, t, -d), V(w, t, -d), V(w, -t, -d), V(-w, -t, -d)], O = V(0, 0, 0), pts = [];
    for (let i = 0; i < 4; i++) pts.push(O, c[i], c[i], c[(i + 1) % 4]);
    pts.push(V(-w * 0.35, t, -d), V(0, t * 1.4, -d), V(0, t * 1.4, -d), V(w * 0.35, t, -d));
    const g = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.95, depthTest: false }));
    g.renderOrder = 999; g.position.fromArray(p.cam.pos); g.quaternion.fromArray(p.cam.quat); g.userData.who = p.name;
    presence.ghosts.add(g);
  }
  renderPresenceDots(); invalidate();
}
function renderPresenceDots() {
  let el = $('#presence');
  if (!el) { const bar = $('#barRight'); if (!bar) return; el = h('div', { id: 'presence', role: 'status', 'aria-live': 'polite' }); bar.prepend(el); }
  const list = [...presence.others.values()];
  el.replaceChildren(...[...list.slice(0, 6).map((p) => h('span', { class: 'who', style: `--who:${p.color}`, title: `${p.name} has this project open${p.look ? ', looking through a camera' : ''}` }, (p.name || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())),
    list.length > 6 ? h('span', { class: 'who more' }, `+${list.length - 6}`) : null].filter(Boolean));
  el.hidden = !list.length;
}
// Before this window moves to another project, the one open is written to the store first: nothing is lost and there
// is nothing to ask (TV-03). Only if that fails is there a question, and it says what would be lost.
async function beforeLeaving(title, yes) {
  if (await flush()) return true;
  return confirmBox({ title, body: `${S().name} could not be saved: ${store.why} Its latest changes would be lost. To keep them, choose Cancel, then File, Save a copy as a file.`, yes: `${yes} anyway` });
}
// Where the picker exists (Chrome, Edge), the first save asks where and later saves write to the same file.
// Elsewhere the file goes to the Downloads folder.
function saveProject(asNew = false) {
  return afterPreview(async () => {
    const at = edits.n, json = projectJson(true), first = !projHandle || asNew;
    storeSave();
    const keep = ` The scan is not inside it: keep the scan file${S().props.some((p) => p.kind === 'model') ? ' and your 3D model files' : ''} with it.`;
    if (window.showSaveFilePicker) {
      try {
        if (first) projHandle = await window.showSaveFilePicker({ suggestedName: `${fileSafe(S().name)}.techvis.json`, types: [{ description: 'TechVis project', accept: { 'application/json': ['.json'] } }] });
        const w = await projHandle.createWritable(); await w.write(json); await w.close();
        store.fileAt = at; renderBarRight(); // the copy has what was there when it was made, not what came after
        return toast(`Saved a copy to ${projHandle.name}.${first ? keep + ' Ctrl+S saves to this file from now on.' : ''}`, first ? 7000 : 2500);
      } catch (err) {
        if (err && err.name === 'AbortError') return; // the user closed the picker
        projHandle = null; // no permission or the file went away: fall back to a download
      }
    }
    download(`${fileSafe(S().name)}.techvis.json`, json, 'application/json');
    store.fileAt = at; renderBarRight();
    toast(`A copy of the project is in your Downloads folder.${keep}`, 6500);
  });
}
async function openProjectAsk(data) {
  if (!data || data.app !== 'techvis') return toast('That file is not a TechVis project.', 4000);
  if (!(await beforeLeaving(`Open ${data.name || 'this project'}?`, 'Open it'))) return;
  openProject(data, { file: true });
}
// Open a project from the store: its newest revision, or an earlier one (which then becomes the newest; the one it
// replaces stays in the history).
async function openStored(id, rev) {
  if (id === store.pid && !rev && !(store.newer > store.rev)) return closeModal();
  if (!(await beforeLeaving('Open this project?', 'Open it'))) return;
  let p = null;
  try { p = await store.repo.load(id, rev); } catch (err) { return toast(`It could not be opened: ${storeWhy(err)}`, 6000); }
  if (!p || !p.data) return toast('That project is no longer there.', 4000);
  closeModal();
  store.when = p.updated || null;
  if (openProject(p.data, { pid: id, rev: p.head || p.rev, old: !!rev, viewOnly: p.role === 'viewer' })) {
    if (store.readOnly) viewOnlyToast();
    if (rev && rev !== p.head) { store.savedAt = -1; storeSave(); toast(`${S().name} is back as it was at ${new Date(p.updated).toLocaleString()}. The later version is still in Earlier versions.`, 8000); }
  }
}
// ---------- with accounts: sharing, and a viewer's own copy ----------
function viewOnlyToast() { toast(`You can look at ${S().name}, not change it. File, Make my own copy, to work on it.`, 7000); }
function ownCopy() {
  const from = S().name;
  store.pid = newPid(); store.rev = 0; store.readOnly = false; store.last = ''; store.adopt = false; store.base = null; presenceSay(true);
  A.S.name = `${from} (my copy)`; commit(); renderBarRight(); refresh();
  store.savedAt = -1; storeSave().then((ok) => toast(ok ? `${A.S.name} is yours: it is saved in your projects.` : `The copy is not saved: ${store.why}`, 6000));
}
async function shareDialog() {
  await flush();
  const call = async (method, url, body) => {
    const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `The server said ${r.status}.`); return j;
  };
  const base = `api/projects/${encodeURIComponent(store.pid)}/access`;
  let acc; try { acc = await call('GET', base); } catch (err) { return toast(`Who has this project could not be read: ${err.message}`, 6000); }
  const msg = h('p', { class: 'tip', role: 'status' }), out = h('div', { class: 'share-link', hidden: true });
  const email = h('input', { type: 'email', placeholder: 'Their email', 'aria-label': 'Their email', class: 'share-email' });
  const role = h('select', { 'aria-label': 'What they can do' }, h('option', { value: 'editor' }, 'Can change it'), h('option', { value: 'viewer' }, 'Can look'));
  const people = h('div', { class: 'recent-list' });
  const draw = () => people.replaceChildren(...(acc.people.length ? acc.people.map((p) => h('div', { class: 'recent-row share-row' },
    h('b', null, p.name), h('span', null, `${p.email} · ${p.role === 'editor' ? 'can change it' : 'can look'}`),
    acc.canShare ? btn('Remove', async () => { try { await call('DELETE', `${base}/${encodeURIComponent(p.id)}`); acc.people = acc.people.filter((x) => x.id !== p.id); draw(); msg.textContent = `${p.name} no longer has it.`; } catch (err) { msg.textContent = err.message; } }, 'ghost') : null)) : [h('p', { class: 'tip' }, 'No one else yet.')]));
  draw();
  const share = async () => {
    msg.textContent = ''; out.hidden = true;
    try {
      const r = await call('POST', base, { email: email.value.trim(), role: role.value });
      if (r.shared) { acc.people = acc.people.filter((x) => x.id !== r.shared.id).concat(r.shared); draw(); msg.textContent = `${r.shared.name} has it now.`; email.value = ''; }
      else if (r.invite) {
        const link = h('input', { readonly: true, value: r.invite.link, 'aria-label': 'Invitation link' });
        out.replaceChildren(h('p', { class: 'tip' }, `No one with that address has an account here yet. Send them this link: it works once, for 14 days.`), h('div', { class: 'share-copy' }, link, btn('Copy', () => navigator.clipboard.writeText(r.invite.link).then(() => { msg.textContent = 'Link copied.'; }, () => link.select()))));
        out.hidden = false; link.select();
      }
    } catch (err) { msg.textContent = err.message; }
  };
  email.addEventListener('keydown', (e) => { if (e.key === 'Enter') share(); });
  modal(h('div', { class: 'dlg recent' }, h('span', { class: 'eyebrow' }, S().name), h('h2', null, 'Share this project'),
    h('p', { class: 'sub' }, acc.team ? `Everyone in ${acc.team.name} (${acc.team.members} ${acc.team.members === 1 ? 'person' : 'people'}) has it. Share it with someone else here.` : 'Share it with someone by their email.'),
    people,
    acc.canShare ? h('div', { class: 'share-add' }, email, role, btn('Share', share, 'pri')) : h('p', { class: 'tip' }, 'Only the team\'s owners and editors share this project.'),
    out, msg,
    h('div', { class: 'foot' }, h('span', { class: 'sp' }), btn('Done', closeModal, 'pri'))));
  if (acc.canShare) email.focus();
}
// ---------- moving projects: from a browser to a TechVis server, or to another computer (Phase 2.4) ----------
// A browser keeps its projects and 3D models in its own storage, for its own site only: a server on another address
// cannot read them. So the browser edition writes them all into one file (File, Save all projects as one file), and
// File, Bring in projects reads that file, on a server or in another browser. On a server it also offers this browser's
// own projects (those kept here while the server could not be reached). A browser never keeps scans (only the
// drawing-ready copies of the last few), so the scan files are asked for, matched by fingerprint and sent once each.
const BUNDLE = 'techvis-projects';
const b64of = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
const blobOf = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u]); };
const modelIds = (data) => [...new Set((data.props || []).filter((p) => p.kind === 'model' && p.p && p.p.asset).map((p) => p.p.asset))];
const gbOf = (b) => (b == null ? '' : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);
async function exportAllProjects() {
  await flush();
  let list;
  try { list = await ST.browserRepo.list(); } catch (err) { return toast(`The projects could not be listed: ${storeWhy(err)}`, 6000); }
  if (!list.length) return toast('Nothing is saved in this browser yet.', 4000);
  const projects = [], models = {}; let missing = 0;
  for (const p of list) {
    const r = await ST.browserRepo.load(p.id).catch(() => null); if (!r || !r.data) continue;
    projects.push({ id: p.id, name: r.data.name, updated: r.updated, data: r.data });
    for (const id of modelIds(r.data)) if (!models[id]) { const b = await dbGet('assets', id); if (b) models[id] = { b64: await b64of(b) }; else missing++; }
  }
  const nm = Object.keys(models).length;
  const f = await OUT.save(`TechVis projects ${new Date().toISOString().slice(0, 10)}.techvis-projects.json`, new Blob([JSON.stringify({ format: BUNDLE, version: 1, made: new Date().toISOString(), projects, models })], { type: 'application/json' }));
  toast(`${pl(projects.length, 'project')}${nm ? ` and ${nm} 3D model${nm === 1 ? '' : 's'}` : ''} saved as one file ${OUT.whereWords(f)}. Where they go, choose File, Bring in projects, then this file. Scans are not in it: keep their files.${missing ? ` ${missing} model${missing === 1 ? ' was' : 's were'} not in this browser and ${missing === 1 ? 'is' : 'are'} not in the file.` : ''}`, 12000);
  return { projects: projects.length, models: nm };
}
// What chosen files hold: files of all projects, or single projects' files. Each project: { key, id, name, data, models, from }.
async function readProjectFiles(files) {
  const found = [], bad = [];
  for (const f of files) {
    let j = null; try { j = JSON.parse(await f.text()); } catch { /* below */ }
    if (j && j.format === BUNDLE && Array.isArray(j.projects)) {
      for (const p of j.projects) { const c = p && ST.checkProject(p.data); if (c && c.ok) found.push({ key: `f:${f.name}:${p.id}`, id: p.id || '', name: c.project.name, updated: p.updated, data: c.project, models: j.models || {}, from: f.name }); }
    } else { const c = j && ST.checkProject(j); if (c && c.ok) found.push({ key: `f:${f.name}`, id: j.pid || '', name: c.project.name, updated: f.lastModified, data: c.project, models: {}, from: f.name }); else bad.push(f.name); }
  }
  return { found, bad };
}
// Those kept in this browser and not moved to the server yet (the server's own address only).
async function browserLeft() {
  if (!store.server) return [];
  const moved = (await ST.browserRepo.getMeta('moved')) || {};
  return (await ST.browserRepo.list().catch(() => [])).filter((p) => !moved[p.id]);
}
// One project into the store: its models with it (sent to the server, and kept in this browser), its scans named at once
// when the server already has them for you (the same fingerprint and size), under its own id unless that is taken.
async function moveProject(item, have, cache) {
  const data = JSON.parse(JSON.stringify(item.data));
  for (const id of modelIds(data)) {
    if (!cache.has(id)) cache.set(id, (async () => {
      const m = item.models && item.models[id];
      const blob = m && m.b64 ? blobOf(m.b64) : await dbGet('assets', id);
      if (!blob) return null;
      if (m) await dbPut('assets', id, blob);
      if (!store.server) return null;
      const pr = data.props.find((p) => p.p && p.p.asset === id);
      return (await uploadToServer(new File([blob], (pr && pr.p.file) || 'model.glb'), () => {})).sha;
    })().catch(() => null));
    const sha = await cache.get(id);
    if (sha) for (const p of data.props) if (p.kind === 'model' && p.p && p.p.asset === id) p.p.sha = sha;
  }
  if (store.server) for (const sc of data.scans) if (!sc.asset && sc.fp) {
    const a = await fetch(`api/assets?fp=${encodeURIComponent(sc.fp)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (a && a.asset && (sc.bytes == null || a.asset.size === sc.bytes)) sc.asset = a.asset.sha256;
  }
  let id = item.id && !have.has(item.id) ? item.id : newPid();
  for (let i = 0; i < 3; i++) {
    data.pid = id;
    const r = await store.repo.save(id, 0, data);
    if (r && r.ok) { have.add(id); return { id, rev: r.rev, data, name: data.name }; }
    id = newPid(); // that id is taken: by one moved before, or by someone else's project
  }
  throw new Error('the store would not keep it.');
}
// The scans the moved projects need and the server does not have: one entry a file, with each project entry it is for.
function scansWanted(moved) {
  const want = new Map();
  for (const m of moved) for (const sc of m.data.scans) if (!sc.asset) {
    const k = sc.fp || `${sc.file}|${sc.bytes}`;
    if (!want.has(k)) want.set(k, { key: k, file: sc.file, bytes: sc.bytes, fp: sc.fp, need: [], state: 'waiting' });
    want.get(k).need.push({ id: m.id, sid: sc.id });
  }
  return [...want.values()];
}
async function nameScan(w, sha) {
  const by = new Map(); for (const n of w.need) { if (!by.has(n.id)) by.set(n.id, []); by.get(n.id).push(n.sid); }
  for (const [id, sids] of by) {
    if (id === store.pid) { for (const sc of S().scans) if (sids.includes(sc.id)) sc.asset = sha; saveLocal(); fetchServerScans(); continue; }
    for (let tries = 0; tries < 3; tries++) { // another window may save it meanwhile: read it again and name the scan in that
      const p = await store.repo.load(id); if (!p || !p.data) break;
      for (const sc of p.data.scans || []) if (sids.includes(sc.id)) sc.asset = sha;
      const r = await store.repo.save(id, p.rev, p.data); if (r.ok) break;
    }
  }
}
async function bringInDialog(files) {
  await flush();
  let have;
  try { have = new Set((await store.repo.list()).map((p) => p.id)); } catch (err) { return toast(`The projects could not be listed: ${storeWhy(err)}`, 6000); }
  const items = [], pick = new Set();
  for (const p of await browserLeft()) { items.push({ key: `b:${p.id}`, id: p.id, name: p.name || 'Untitled recce', updated: p.updated, shots: p.shots, scans: p.scans, from: 'this browser', browser: true }); pick.add(`b:${p.id}`); }
  const msg = h('p', { class: 'tip', role: 'status' }), listEl = h('div', { class: 'recent-list' }), body = h('div');
  const add = async (fs) => {
    const { found, bad } = await readProjectFiles(fs);
    for (const f of found) if (!items.some((i) => i.key === f.key)) { items.push(f); pick.add(f.key); }
    msg.textContent = bad.length ? `${bad.join(', ')}: not a TechVis project file.` : found.length ? '' : 'There are no projects in that file.';
    draw();
  };
  const fileIn = h('input', { type: 'file', multiple: true, accept: '.json,application/json', hidden: true, onchange: () => { const fs = [...fileIn.files]; fileIn.value = ''; add(fs); } });
  const shotsOf = (i) => (i.data ? i.data.shots.length : i.shots || 0), scansOf = (i) => (i.data ? i.data.scans.map((s) => s.file) : i.scans || []);
  const row = (i) => {
    const box = h('input', { type: 'checkbox', checked: pick.has(i.key), disabled: !!i.done, 'aria-label': `Bring in ${i.name}`, onchange: () => { if (box.checked) pick.add(i.key); else pick.delete(i.key); draw(); } });
    return h('label', { class: 'recent-row move-row' + (i.done ? ' on' : '') }, box, h('b', null, i.name), h('span', null, [i.done ? 'Brought in' : '', `from ${i.from}`, pl(shotsOf(i), 'shot'), scansOf(i).join(', ') || 'no scan', !i.done && i.id && have.has(i.id) ? 'already here: comes in as a copy' : '', i.updated ? ago(i.updated) : ''].filter(Boolean).join(' · ')));
  };
  const go = btn('Bring them in', () => run(), 'pri');
  const draw = () => {
    listEl.replaceChildren(...(items.length ? items.map(row) : [h('p', { class: 'tip' }, store.server ? 'Choose the file saved in the other browser (File, Save all projects as one file there), or projects\' own files.' : 'Choose the file saved in the other browser (File, Save all projects as one file there).')]));
    const n = items.filter((i) => pick.has(i.key) && !i.done).length;
    go.textContent = n ? `Bring in ${pl(n, 'project')}` : 'Bring them in'; go.disabled = !n;
  };
  const run = async () => {
    const todo = items.filter((i) => pick.has(i.key) && !i.done); if (!todo.length) return;
    go.disabled = true; const done = [], failed = [], cache = new Map();
    const moved = store.server ? (await ST.browserRepo.getMeta('moved')) || {} : {};
    for (const [k, i] of todo.entries()) {
      msg.textContent = `Bringing in ${i.name} (${k + 1} of ${todo.length})…`;
      try {
        if (!i.data) { const r = await ST.browserRepo.load(i.id); if (!r || !r.data) throw new Error('it is no longer in this browser.'); i.data = r.data; }
        const m = await moveProject(i, have, cache); done.push(m); i.done = m.id; pick.delete(i.key);
        if (i.browser) { moved[i.id] = m.id; await ST.browserRepo.setMeta('moved', moved); }
      } catch (err) { failed.push(`${i.name} (${storeWhy(err)})`); if (err.signedOut) break; }
    }
    scansStep(done, failed);
  };
  // After: the scans they need, then open one.
  const scansStep = (done, failed) => {
    const want = store.server ? scansWanted(done) : [];
    const wl = h('div', { class: 'recent-list' }), note = h('p', { class: 'tip', role: 'status' });
    const drawWant = () => wl.replaceChildren(...want.map((w) => h('div', { class: 'recent-row' + (w.state === 'done' ? ' on' : '') }, h('b', null, w.file),
      h('span', null, [gbOf(w.bytes), `for ${pl(new Set(w.need.map((n) => n.id)).size, 'project')}`, w.state === 'done' ? 'on the server' : w.state === 'sending' ? `sending ${Math.round((w.pct || 0) * 100)}%` : w.state === 'failed' ? `not sent: ${w.why}` : 'not chosen yet'].filter(Boolean).join(' · ')))));
    const scanIn = h('input', { type: 'file', multiple: true, accept: '.ply,.spz,.splat,.ksplat,.sog,.rad', hidden: true, onchange: async () => {
      const fs = [...scanIn.files]; scanIn.value = ''; const strays = [];
      for (const f of fs) {
        const fp = await ST.fingerprint(f).catch(() => null);
        const w = want.find((x) => x.state !== 'done' && (x.fp ? x.fp === fp : x.file === f.name && x.bytes === f.size));
        if (!w) { strays.push(f.name); continue; }
        w.state = 'sending'; w.pct = 0; drawWant();
        try { const { sha } = await uploadToServer(f, (p) => { w.pct = p; drawWant(); }); await nameScan(w, sha); w.state = 'done'; }
        catch (err) { w.state = 'failed'; w.why = err.message; }
        drawWant();
      }
      const left = want.filter((x) => x.state !== 'done').length;
      note.textContent = [strays.length ? `${strays.join(', ')}: not a scan of these projects (they are matched by what is in the file, not its name).` : '', left ? `${left} still to send.` : 'Every scan is on the server.'].filter(Boolean).join(' ');
    } });
    drawWant();
    body.replaceChildren(...[ // the DOM's own replaceChildren writes a null as the word
      h('span', { class: 'eyebrow' }, 'Bring in projects'), h('h2', null, done.length ? `${pl(done.length, 'project')} brought in` : 'Nothing brought in'),
      h('p', { class: 'sub' }, [done.length ? `${done.length === 1 ? 'It is' : 'They are'} kept ${storeWhere()} now.` : '', failed.length ? `Not brought in: ${failed.join('; ')}.` : ''].filter(Boolean).join(' ')),
      want.length ? h('div', null, h('p', { class: 'sub' }, `A browser does not keep scans, so ${want.length === 1 ? 'this one comes' : 'these come'} from this computer. Choose the files: each is checked by what is in it and sent once.`), wl, h('div', { class: 'share-add' }, btn('Choose the scan files', () => scanIn.click(), 'pri')), note, scanIn)
        : store.server && done.some((m) => m.data.scans.length) ? h('p', { class: 'tip' }, 'Their scans are on the server already.') : !store.server && done.some((m) => m.data.scans.length) ? h('p', { class: 'tip' }, 'Their scans stay on this computer: open a project and drop its scan file on it.') : null,
      done.length ? h('div', { class: 'recent-list' }, done.map((m) => h('button', { class: 'recent-row', onclick: () => openStored(m.id) }, h('b', null, m.name), h('span', null, 'Open it')))) : null,
      h('div', { class: 'foot' }, want.length ? h('span', { class: 'tip' }, 'A scan not sent now can be dropped on its project later.') : null, h('span', { class: 'sp' }), btn('Done', closeModal, done.length ? '' : 'pri'))].filter(Boolean));
  };
  body.replaceChildren(h('span', { class: 'eyebrow' }, 'Projects'), h('h2', null, 'Bring in projects'),
    h('p', { class: 'sub' }, store.server ? 'Projects from a browser come in to the TechVis server, with their 3D models, and their scans after.' : 'Projects saved in another browser come in to this one, with their 3D models.'),
    listEl, h('div', { class: 'share-add' }, btn('Choose a file', () => fileIn.click())), msg, fileIn,
    h('div', { class: 'foot' }, btn('Cancel', closeModal), h('span', { class: 'sp' }), go));
  draw();
  modal(h('div', { class: 'dlg recent move' }, body));
  if (files && files.length) await add(files);
}
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
async function recentDialog() {
  await flush();
  let list = [];
  try { list = await store.repo.list(); } catch (err) { return toast(`The projects could not be listed: ${storeWhy(err)}`, 6000); }
  const row = (p) => h('button', { class: 'recent-row' + (p.id === store.pid ? ' on' : ''), onclick: () => openStored(p.id) },
    h('b', null, p.name || 'Untitled recce'), h('span', null, [p.id === store.pid ? 'Open now' : '', `${pl(p.shots || 0, 'shot')}`, (p.scans || []).join(', ') || 'no scan', ago(p.updated)].filter(Boolean).join(' · ')));
  modal(h('div', { class: 'dlg recent' }, h('span', { class: 'eyebrow' }, 'Projects'), h('h2', null, 'Recent projects'),
    h('p', { class: 'sub' }, store.server ? 'Kept on the TechVis server. Any browser that opens TechVis from it sees them.' : 'Kept in this browser, on this computer only. To move them to another computer or to a TechVis server: File, Save all projects as one file, then File, Bring in projects there.'),
    list.length ? h('div', { class: 'recent-list' }, list.slice(0, 30).map(row)) : h('p', { class: 'tip' }, 'Nothing saved yet. A project is kept as soon as it has a scan or anything placed in it.'),
    h('div', { class: 'foot' }, store.rev ? btn('Earlier versions of this one', versionsDialog) : null, h('span', { class: 'sp' }), btn('Close', closeModal, 'pri'))));
}
async function versionsDialog() {
  await flush();
  let list = [];
  try { list = await store.repo.history(store.pid); } catch (err) { return toast(`The versions could not be listed: ${storeWhy(err)}`, 6000); }
  modal(h('div', { class: 'dlg recent' }, h('span', { class: 'eyebrow' }, S().name), h('h2', null, 'Earlier versions'),
    h('p', { class: 'sub' }, `The last ${ST.KEEP} saves of this project. Opening one makes it the newest; nothing is thrown away.`),
    h('div', { class: 'recent-list' }, list.map((v, i) => h('button', { class: 'recent-row' + (i === 0 ? ' on' : ''), onclick: () => (i === 0 ? closeModal() : openStored(store.pid, v.rev)) },
      h('b', null, i === 0 ? 'Now' : new Date(v.updated).toLocaleString()), h('span', null, `${v.name || ''} · revision ${v.rev} · ${ago(v.updated)}`)))),
    h('div', { class: 'foot' }, h('span', { class: 'sp' }), btn('Close', closeModal, 'pri'))));
}
// Everything that belongs to the session rather than the project goes back to rest.
// An older project's ceiling cut was a height in the world. Once a scan of it is loaded the floor is known, and it becomes
// the height above the floor the Scene's roof is measured from, so the project shows the same cut it was saved with.
function fixOldRoof() {
  const L = S().look; if (!Number.isFinite(L.roofAt) || !S().scans.some((x) => VW.getStats(x.id))) return;
  L.roofH = clamp(+(L.roofAt - VW.planFloor()).toFixed(2), 0.5, 30); delete L.roofAt;
}
function resetSession() {
  closeModal(); closeMenu(); if (sheetOpen()) closeSheet(); // a shot list of the old project does not stay up
  U.pathEdit = null; U.pbPick = null; if (U.tool !== 'select') setTool('select');
  if (U.plan) VW.enterPlan(false);
  U.sel = null; U.look = null; U.t = 0; U.keySel = null; U.keepShot = null; U.walkPrev = null; U.playing = false; U.lock = false;
  U.cutOpen = false; U.cutPlaying = false; U.cutBoard = false; U.cutPrev = null; U.framing = null; cutFrames.clear(); framesJob++; clearTimeout(framesTimer);
  scanRecs.clear(); U.planLevel = undefined; // the roof is measured from the ground floor again until a plan of another level is drawn
}
// What became of an older project's camera supports placed as kit, said once as it opens (with a space before it).
function kitNote(k) {
  if (!k || !k.n) return '';
  const j = k.joined, a = k.added, one = k.n === 1;
  const what = one ? (j ? 'it joined its camera' : 'it is a new shot left out of the cut')
    : [j ? `${j === k.n ? 'all ' : ''}${j} joined ${j === 1 ? 'its camera' : 'their cameras'}` : '', a ? `${a === k.n ? 'all ' : ''}${a} ${a === 1 ? 'is a new shot' : 'are new shots'} left out of the cut` : ''].filter(Boolean).join(', ');
  return ` This project had ${one ? 'a camera support' : `${k.n} camera supports`} placed as kit. ${one ? 'It is a camera rig now' : 'They are camera rigs now'}: ${what}.`;
}
// A scan already on screen stays on screen for the project being opened only if it is the same scan: the same contents
// (its fingerprint), or for an entry from before fingerprints the same name, size and splat count. Never by name alone (TV-01).
function sameLoaded(sc, o) {
  if (sc.fp && o.rt.fp) return sc.fp === o.rt.fp;
  if (sc.file !== o.sc.file) return false;
  if (sc.bytes != null && o.sc.bytes != null && sc.bytes !== o.sc.bytes) return false;
  const st = (x) => (x.load && x.load.stride) || 1;
  return !(sc.count && o.sc.count && st(sc) === st(o.sc) && sc.count !== o.sc.count);
}
// The project is checked and filled out first (store.js checkProject), then put together in place of the open one. If
// anything goes wrong on the way, the open project is put back as it was: never half of one and half of the other (TV-04).
// pid and rev: where it is in the store. file: it came from a project file (or 1.0.1's copy), so it is written to the store.
function openProject(raw, { silent, pid, rev, file, viewOnly } = {}) {
  const chk = ST.checkProject(raw);
  if (!chk.ok) { toast(`That project could not be opened. ${chk.problems[0]}`, 6000); return false; }
  const data = chk.project, keep = { S: A.S, T: A.T };
  let kit;
  resetSession();
  const old = []; // scans that are already loaded
  for (const sc of S().scans) if (RT.has(sc.id)) old.push({ sc, rt: RT.get(sc.id) });
  const { view: v, thumbs, pid: filePid, ...proj } = data;
  try {
    A.S = { ...blankProject(), ...proj, look: { ...blankProject().look, ...(proj.look || {}) }, defaults: { ...blankProject().defaults, ...(proj.defaults || {}) }, cut: { ...blankProject().cut, ...(proj.cut || {}) } };
    // earlier builds had relighting fixtures; keep them as kit so nothing placed is lost
    for (const l of A.S.lights || []) A.S.props.push({ id: l.id, kind: l.type === 'spot' ? 'fresnel' : 'softbox', name: l.name, pos: [l.pos[0], l.pos[1] - 2.2, l.pos[2]], rotY: 0, hidden: false, p: { ...PR.defaultParams(l.type === 'spot' ? 'fresnel' : 'softbox'), height: 2.2 } });
    delete A.S.lights;
    // Earlier builds' exposure only scaled the scan's screen values; now it is real stops of light on the whole picture
    // (the base grade, with contrast and the rest). The same brightening is 2.2 times as many stops of light.
    if (proj.look && proj.look.contrast == null && +proj.look.exposure) A.S.look.exposure = clamp(+(proj.look.exposure * 2.2).toFixed(1), -4, 4);
    delete A.S.objects; // cut-outs were removed in build 9.5 and their code in 1.0: an older file's list is ignored, the scan shows as scanned
    A.S.props.forEach(PR.migrateProp); // kit whose card was merged into another (a bare C-stand, an 8 × 8 frame, a 360 track) and the old lamp sizes
    A.S.shots = (A.S.shots || []).filter((x) => x && (x.rig || (x.keys && x.keys.length))).map(SH.migrateShot);
    shotsOnOpen(A.S, proj); // the project camera from the shots' own, and today's guide names
    // The Scene's ceiling cut (on or off, at a height in the world) and the Plan's roof (always cut, 2.3 m over the floor) are
    // now one Cut away the roof, with a height above the floor. A ceiling cut that was on keeps its height: until the scan is
    // loaded and its floor known, the world height waits in look.roofAt (fixOldRoof). One that was off leaves the roof cut at
    // 2.3 m as the Plan had it, since the Scene only cuts once the view is above the roof and outside the scan.
    const ol = proj.look || {};
    if (ol.clipOn != null && ol.roofOn == null) { A.S.look.roofOn = true; if (ol.clipOn && Number.isFinite(ol.clipY)) { A.S.look.roofAt = ol.clipY; A.S.look.roofH = clamp(ol.clipY, 0.5, 30); } }
    delete A.S.look.clipOn; delete A.S.look.clipY;
    if (!Number.isFinite(A.S.look.roofH)) A.S.look.roofH = 2.3;
    A.T = thumbs && typeof thumbs === 'object' ? thumbs : {}; thumbSig.clear(); thumbKept.clear(); for (const k of Object.keys(A.T)) thumbKept.add(k);
    // Tripods, dollies, jibs and sliders an older project placed as kit become camera rigs (shots.js kitToRigs), on the project
    // camera; a camera that took one gets a new picture.
    kit = SH.kitToRigs(A.S, (name) => ({ id: uid(), name, color: D.SHOT_COLORS[A.S.shots.length % D.SHOT_COLORS.length], ...projCam() }));
    for (const id of kit.ids) delete A.T[id];
    JSON.stringify(A.S); // it must be one that can be saved
  } catch (err) {
    A.S = keep.S; A.T = keep.T; refresh();
    toast(`That project could not be opened: part of it is not readable (${String(err && err.message || err).slice(0, 80)}). ${keep.S.name} is still open, unchanged.`, 9000);
    return false;
  }
  RT.clear();
  for (const sc of A.S.scans) { const i = old.findIndex((o) => sameLoaded(sc, o)); if (i >= 0) { RT.set(sc.id, old[i].rt); if (!sc.fp && old[i].rt.fp) sc.fp = old[i].rt.fp; old.splice(i, 1); } }
  for (const o of old) VW.freeScan(o.rt);
  if (v && Array.isArray(v.pos) && Array.isArray(v.quat)) { cam.position.fromArray(v.pos); cam.quaternion.fromArray(v.quat); U.speed = v.speed || 3; VW.applyQualityNow(); } // picture quality is this computer's (Settings), not the file's
  // where it is kept: a project from the store carries on where it is; one from a file goes into the store, as the newest
  // revision of the same project if the store has it
  store.pid = pid || filePid || newPid(); store.rev = pid ? rev || 0 : 0; store.adopt = !pid; store.newer = 0;
  store.base = pid ? JSON.parse(JSON.stringify(data)) : null; // the version this window starts from, for merge3
  if (presence.pid !== store.pid) presenceSay(true);
  VW.applyAllScans(); VW.refreshStats(); fixOldRoof(); resetHistory(); projHandle = null; store.fileAt = -1;
  store.savedAt = pid ? edits.n : -1; store.extra = false; store.readOnly = !!viewOnly;
  setStoreState(store.readOnly ? 'viewonly' : pid ? 'saved' : 'idle');
  refresh(); checkHandles(); restoreAssets(); fetchServerScans(); practiceBack();
  if (!pid || kit.n) saveLocal(); // into the store, and the saved copy has the rigs from now on
  const left = chk.problems.length ? ` ${pl(chk.problems.length, 'thing')} in it could not be read and ${chk.problems.length === 1 ? 'was' : 'were'} left out: ${chk.problems.slice(0, 2).join(' ')}` : '';
  if (!silent) { const lost = A.S.scans.filter((x) => !RT.has(x.id) && !isPractice(x)); toast((lost.length ? `Opened ${A.S.name}. Now load its scan: ${lost.map((x) => x.file).join(', ')}.` : `Opened ${A.S.name}.`) + kitNote(kit) + left, kit.n || left ? 10000 : lost.length ? 7000 : 3000); }
  else if (kit.n || left) toast((kitNote(kit) + left).trim(), 9000);
  return true;
}
async function newProject() {
  if (!(await beforeLeaving('Start a new project?', 'Start new'))) return;
  const was = worthKeeping() ? S().name : '';
  resetSession();
  for (const [, rt] of RT) VW.freeScan(rt);
  RT.clear(); A.S = blankProject(); for (const k of Object.keys(A.T)) delete A.T[k];
  store.pid = newPid(); store.rev = 0; store.adopt = false; store.newer = 0; store.fileAt = -1; store.base = null; presenceSay(true);
  VW.refreshStats(); resetHistory(); projHandle = null; store.savedAt = edits.n; store.extra = false; store.readOnly = false; setStoreState('idle'); refresh(); checkHandles();
  toast(was ? `New project. ${was} is kept: File, Recent projects.` : 'New project. Add a scan to begin.', 4000);
}
// A saved frame is drawn again bigger than the screen: 3840 pixels on the frame's longer side whatever its shape, in the
// shot's colour and with its motion blur (the grade and the fisheye run on the bigger picture as they do live). Only the
// frame is drawn (VW.cropGate), so a tall 9:16 or square frame gets its full size too, where drawing the whole wide view
// that big would not fit the graphics card. The size stays within what the card can hold.
const FRAME_PX = 3840;
let frameBusy = false;
async function saveFramePng(copy = false) {
  if (frameBusy || planBusy || sheetBusy || U.recording) return;
  if (U.cutOpen) { if (U.cutPlaying) { U.cutPlaying = false; U.playing = false; U.cutHold = false; U.cutHoldUntil = 0; renderCut(); } cutSettle(); } // the shot on the monitor, held still, not one the cards are being drawn from
  const shot = lookShot();
  if (!shot) { const s = selected(); if (s && U.sel.t === 'shot' && RT.size) { enterLook(s.id); setTimeout(() => saveFramePng(copy), 1200); return; } return toast('Look through a camera first.'); }
  if (U.playing) { U.playing = false; renderSeq(); } // the frame on screen now is the one saved
  const tn = U.t, blurN = blurWanted() && VW.blur.can() ? BLUR_N.frame : 1; // motion blur: the Export dialog's check
  frameBusy = true; $('#app').classList.add('busy');
  let url = null;
  if (copy !== true) await OUT.ready();
  try {
    applyView(); IT.updateRigs(); IT.updatePeople();
    const moving = blurN > 1 && movesIn(shutterTimes(shot, tn, blurN), tn);
    toast(`${copy === true ? 'Drawing' : 'Saving'} the frame${moving ? ' with its motion blur' : ''}…`, 4000);
    VW.holdView(() => true); // the frame is drawn here, the frame loop stands aside
    if (view.gate) { U.recRatio = 1; VW.cropGate(FRAME_PX); } // the scan's full detail, and only the frame drawn, at full size
    await VW.settleView(900); // the scan's detail catches up with the bigger picture
    if (lookShot() === shot && view.crop && (await shutterFrame(shot, tn, moving ? blurN : 1, { wait: 1000 }))) url = grabFrame(FRAME_PX, 'image/png', true, true);
  } finally {
    U.recRatio = 0; poseAt(U.t); if (!VW.uncrop()) VW.applyQualityNow(); VW.holdView(null); VW.blur.free(); frameBusy = false;
    if (!U.recording) $('#app').classList.remove('busy');
    if (U.cutOpen) scheduleFrames(1500);
  }
  if (!url) return toast('The frame could not be saved. Try again.');
  const png = await picBlob(url);
  if (copy === true) { if (await OUT.copyPicture(png)) return toast(`${slated(shot)} copied. Paste it into a message, a mail or a document.`, 4500); await sendOut(outName(slated(shot), 'png'), png, 'image/png', `This browser would not copy the picture, so the frame of ${slated(shot)} was`); return; }
  await sendOut(outName(slated(shot), 'png'), png, 'image/png', `Frame of ${slated(shot)}`);
}

// ---------- shot list ----------
function shotRow(sh) {
  const s0 = SH.evalShot(sh, 0), s1 = SH.evalShot(sh, 1), a = tiltPanRoll(s0.quat.toArray()), o = optics(sh, s0.lens);
  const hgt = lensHeight(sh, s0), b = IT.sensorOf(sh), an = SH.animated(sh), dist = travel(sh);
  const mm = (v) => `${+v.toFixed(1)}mm`;
  const parts = an.filter((ch) => ch !== 'lens' && ch !== 'focus').map((ch) => {
    if (ch === 'pos') return `moves ${fmtLen(dist)}`;
    const k = SH.keysOf(sh, ch), d = k[k.length - 1].v - k[0].v, u = SH.CH[ch].unit;
    return `${SH.CH[ch].name.toLowerCase()} ${d >= 0 ? '+' : '−'}${u === 'm' ? fmtLen(Math.abs(d)) : Math.abs(d).toFixed(0) + '°'}`;
  });
  if (sh.aim.mode === 'target') parts.push(sh.aim.prop && LK.propById(sh.aim.prop) ? `aim stays on ${LK.propById(sh.aim.prop).name}` : 'aim locked on a point');
  if (sh.follow && LK.propById(sh.follow.id)) parts.push(`travels with ${LK.propById(sh.follow.id).name}`);
  if (sh.focusOn && LK.propById(sh.focusOn)) parts.push(`focus held on ${LK.propById(sh.focusOn).name}`);
  const slow = slowLine(sh);
  return {
    slate: slateOf(sh), cam: camOf(sh), fps: `${fpsLine(sh)} shutter${slow ? `, ${slow}` : ''}`,
    // TV-14: the colour as the shot is seen is the project's base grade plus the shot's own; all three are given
    grade: gradeLine(gradeOf(sh)), gradeBase: gradeLine(S().look), gradeShot: gradeLine(sh.grade),
    name: sh.name, body: sh.body === 'custom' ? `Custom ${b.w} × ${b.h} mm` : D.bodyById(sh.body).name,
    lens: an.includes('lens') ? `${mm(s0.lens)} to ${mm(s1.lens)}` : mm(s0.lens), tstop: `T${sh.tstop}`,
    frame: (D.ASPECTS.find((x) => Math.abs(x.v - sh.aspect) < 1e-3) || { name: sh.aspect.toFixed(2) }).name + (sh.squeeze > 1 ? `, ${sh.squeeze}× anamorphic` : ''),
    height: hgt == null ? 'n/a' : fmtLen(hgt), tilt: `${a.tilt >= 0 ? '+' : ''}${a.tilt.toFixed(0)}°`, heading: `${a.pan.toFixed(0)}°`, hfov: `${deg(o.hf).toFixed(1)}°`,
    focus: an.includes('focus') ? `${fmtLen(s0.focus)} racking to ${fmtLen(s1.focus)}` : fmtLen(s0.focus),
    rig: SH.rigLabel(sh),
    action: [...S().props.filter((pr) => LK.canMove(pr)).map((pr) => { const w = WK.walkFor(pr, sh); return w ? WK.walkLine(pr, w, null, PR.catEntry(pr.kind).isPerson ? '' : 'drives') : ''; }), ...S().props.filter((pr) => pr.link && (pr.link.t === 'prop' || pr.link.id === sh.id)).map(LK.linkLine)].filter(Boolean).join('; '),
    move: (parts.length || an.length ? `${parts.join(', ') || 'lens and focus only'}, over ${sh.dur}s` : `Static, holds ${sh.dur}s`) + (slow ? ` (${+screenDur(sh).toFixed(2)}s on screen)` : ''), notes: sh.notes || '',
    type: (() => { const r = shotReading(sh, { ...s0, t: 0 }); return r ? `${PB.readLine(r)} on ${r.on}` : ''; })(), tech: (sh.tech || []).map(techName).join(', '),
  };
}
async function ensureThumbs() {
  if (!RT.size) return;
  // Every frame on the list the same width: one an older build drew narrower (from the Cut's cards) is drawn again.
  const wide = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = u; });
  const scene = sceneSig(); let need = []; for (const s of S().shots) if (!A.T[s.id] || (await wide(A.T[s.id])) !== THUMB_W || (thumbSig.has(s.id) && thumbSig.get(s.id) !== frameSig(s, scene))) need.push(s);
  while (thumbBusy) await sleep(30);
  thumbBusy = true; // on the side, without moving the view; only where that cannot be done is the view borrowed
  try { for (const s of [...need]) { toast(`Drawing the frame for ${s.name}`, 4000); for (let i = 0; i < 100 && !VW.sideReady(); i++) await sleep(30); const url = await sideFrame(s, THUMB_W, () => false); if (url) { setThumb(s, url, frameSig(s, scene)); need = need.filter((x) => x !== s); } } } catch (err) { console.warn('Shot picture:', err); } finally { thumbBusy = false; saveLocal(); }
  if (!need.length) return;
  const wasPlan = U.plan; if (wasPlan) VW.enterPlan(false); // remember the walking view, not the plan's, and go back to the plan after
  const keep = { look: U.look, sel: U.sel, t: U.t, keepShot: U.keepShot, p: cam.position.clone(), q: cam.quaternion.clone() };
  for (const s of need) { toast(`Drawing the frame for ${s.name}`, 4000); enterLook(s.id); await settle(1600); const url = grabFrame(); if (url) setThumb(s, url, frameSig(s, scene)); }
  U.look = keep.look && find('shot', keep.look) ? keep.look : null; U.sel = keep.sel && find(keep.sel.t, keep.sel.id) ? keep.sel : null; U.keepShot = keep.keepShot; U.t = keep.t;
  if (!U.look) { cam.position.copy(keep.p); cam.quaternion.copy(keep.q); }
  refresh();
  if (wasPlan && !U.look) { VW.enterPlan(true, true); refresh(); } // after the panels are back as they were: the plan as the user left it
}
// Some jobs need the scene view to themselves: they step out of the Cut, and put it back exactly as it was.
async function outsideCut(fn) {
  const fr = framingNow(), keep = U.cutOpen ? { board: U.cutBoard, look: fr ? fr.look : U.look, t: fr ? fr.t : U.t } : null;
  if (keep) closeCut();
  try { return await fn(); }
  finally {
    if (keep) {
      openCut();
      if (keep.look && find('shot', keep.look)) { U.look = keep.look; U.sel = { t: 'shot', id: keep.look }; U.t = keep.t; const i = cutShots().findIndex((x) => x.id === keep.look); if (i >= 0) U.cutIdx = i; }
      U.cutBoard = keep.board; refresh();
    }
  }
}
let sheetBusy = false;
async function openSheet() {
  if (sheetBusy || U.recording || sheetOpen()) return;
  sheetBusy = true; closeModal(); $('#app').classList.add('busy'); // the frames and the plan are drawn from the view: hands off until done
  let planUrl = null;
  try {
    if (U.tool !== 'select') setTool('select');
    if (RT.size) toast('Getting the shot list ready…', 8000);
    planUrl = await outsideCut(async () => { await ensureThumbs(); return RT.size ? capturePlan() : null; });
  } finally { sheetBusy = false; if (!U.recording) $('#app').classList.remove('busy'); renderFoot(); }
  $('#toast').hidden = true;
  const s = S();
  const dl = (pairs) => h('dl', null, pairs.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
  const el = $('#sheet');
  el.replaceChildren(
    h('div', { class: 'sheet-bar' }, h('b', null, 'Shot list'), h('span', { class: 'sp' }), s.shots.length ? btn('Spreadsheet (CSV)', exportCsv) : null, btn('Print or save as PDF', () => window.print(), 'pri'), btn('Close', closeSheet, '', 'Close (Esc)')),
    h('div', { class: 'sheet-body' },
      h('h1', null, s.name),
      h('div', { class: 'sub' }, `Scene ${sceneNo()}. Tech recce, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. ${pl(s.shots.length, 'shot')}, runtime ${cutRuntime().toFixed(0)}s, ${pl(s.props.length, 'item')} of people and kit, ${pl(s.notes.length, 'note')}. Scan: ${s.scans.map((x) => x.file).join(', ') || 'none'}.`),
      s.shots.length ? h('h2', null, 'Shots') : null,
      s.shots.map((sh) => { const r = shotRow(sh); return h('div', { class: 'shotcard' }, A.T[sh.id] ? h('img', { src: A.T[sh.id], alt: '' }) : h('div'),
        h('div', null, h('h3', null, r.slate ? h('span', { class: 'slate' }, r.slate) : null, r.name, r.cam ? h('span', { class: 'cam' }, r.cam) : null, r.slate ? null : h('span', { class: 'cam out' }, 'Not in the cut')), dl([['Lens', r.lens], ['Stop', r.tstop], ['Frame', r.frame], ['Frame rate', r.fps], ['Horizontal view', r.hfov], ['Lens height', r.height], ['Tilt', r.tilt], ['Heading', r.heading], ['Focus', r.focus]]), dl([['Camera', r.body], ['Rig', r.rig], ['Move', r.move], ...(r.action ? [['Action', r.action]] : []), ...(r.type ? [['Shot type', r.type]] : []), ...(r.tech ? [['Techniques', r.tech]] : []), ...(r.grade ? [['Colour', r.gradeBase && r.gradeShot ? `${r.grade} (all shots: ${r.gradeBase}; this shot: ${r.gradeShot})` : r.grade]] : [])]), r.notes ? h('p', null, r.notes) : null)); }),
      planUrl ? [h('h2', null, 'Floor plan'), h('img', { src: planUrl, alt: 'Floor plan', style: { width: '100%', borderRadius: '3px' } })] : null,
      kitList().length ? [h('h2', null, 'People and kit'), h('p', { class: 'sub' }, 'Needed: the most in use at once (setups are shot one after another; an A and a B camera together count as one setup). Shots left out of the cut are not counted.'), h('table', null, h('tr', null, ['Item', 'Needed', 'Used in', 'Fit'].map((x) => h('th', null, x))), kitList().map((k) => h('tr', null, [k.line, String(k.n), k.uses ? `${pl(k.uses, 'shot')}: ${k.on.join(', ')}` : '', k.noFit ? '' : !RT.size ? 'Not checked: scan not loaded' : k.bad ? `${k.bad} touching the scan` : 'Clear'].map((x) => h('td', null, x)))))] : null,
      s.notes.length ? [h('h2', null, 'Location notes'), h('table', null, h('tr', null, ['Department', 'Note', 'Detail'].map((x) => h('th', null, x))), [...s.notes].sort((a, b) => a.cat.localeCompare(b.cat)).map((n) => h('tr', null, h('td', null, D.catById(n.cat).name), h('td', null, h('b', null, n.title)), h('td', { style: { whiteSpace: 'pre-wrap' } }, n.text))))] : null,
      s.measures.length ? [h('h2', null, 'Measurements'), h('table', null, h('tr', null, ['Name', 'Measures', 'Along floor', 'Rise', 'Note'].map((x) => h('th', null, x))), s.measures.map((m) => { const r = MS.read(m); return h('tr', null, [m.name, MS.headline(r), r.kind === 'height' ? '' : fmtLen(r.level), fmtLen(Math.abs(r.rise)), r.kind === 'path' ? `${r.legs.length} legs, ${fmtLen(r.total)} in all` : r.kind === 'height' ? 'Straight up' : r.kind === 'gap' ? (m.by === 'mid' ? 'Middle to middle' : 'Closest points') : MS.slopeWord(r)].map((x) => h('td', null, x))); }))] : null,
      h('p', { class: 'sub', style: { marginTop: '24px' } }, 'Heights and distances are read from the scan. Verify critical clearances on site.')));
  el.hidden = false;
}
function shotCsv() {
  const rows = S().shots.map(shotRow);
  const cols = [['slate', 'Slate'], ['name', 'Shot'], ['cam', 'A or B camera'], ['body', 'Camera'], ['lens', 'Lens'], ['tstop', 'Stop'], ['frame', 'Frame'], ['fps', 'Frame rate'], ['hfov', 'Horizontal view'], ['height', 'Lens height'], ['tilt', 'Tilt'], ['heading', 'Heading'], ['focus', 'Focus'], ['rig', 'Rig'], ['move', 'Move'], ['action', 'Action'], ['type', 'Shot type'], ['tech', 'Techniques'], ['grade', 'Colour as seen'], ['gradeBase', 'Colour, all shots'], ['gradeShot', 'Colour, this shot'], ['notes', 'Notes']];
  const esc = (v) => `"${SCH.csvSafe(v).replace(/"/g, '""')}"`;
  // The mark at the front tells Excel the file is UTF-8, so degree signs and names in any script come through.
  return String.fromCharCode(0xFEFF) + [cols.map((c) => esc(c[1])).join(','), ...rows.map((r) => cols.map((c) => esc(r[c[0]])).join(','))].join('\r\n');
}
async function exportCsv() {
  if (!S().shots.length) return toast('No shots yet. Add a camera first.');
  await OUT.ready();
  await sendOut(outName('shot list', 'csv'), shotCsv(), 'text/csv;charset=utf-8', 'Shot list', 'It opens in Excel, Numbers or Google Sheets.');
}

// ---------- the shooting day (Phase 4): where and when, the order to shoot the setups in, the day on the clock, the sun ----------
// The order and the clock come from schedule.js, the sun from sun.js: neither needs a page or a network. The place and the
// day are saved with the project (S().where, S().day). The sun is worked out here, from the date and the place: nothing
// is looked up online. Times are clock times at the place: its offset from UTC is set in the dialog, else this computer's.
const pad2 = (n) => String(n).padStart(2, '0');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const whereOf = () => { const w = S().where; return w && Number.isFinite(w.lat) && Number.isFinite(w.lon) ? w : null; };
const dayOf = () => ({ date: todayIso(), start: '08:00', wrap: '19:00', meal: true, keep: false, tz: null, sun: false, sunAt: null, ...(S().day || {}) });
const tzOf = (d) => (Number.isFinite(d.tz) ? d.tz : -new Date(`${d.date}T12:00:00`).getTimezoneOffset());
const ymd = (d) => d.date.split('-').map(Number);
const atClock = (d, minutes) => { const [y, m, dd] = ymd(d); return new Date(Date.UTC(y, m - 1, dd) + (minutes - tzOf(d)) * 60000); };
const clockOf = (d, date) => (date ? SCH.clock(Math.round((+date - +atClock(d, 0)) / 60000)) : '');
const tzName = (m) => `UTC${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? ':' + pad2(Math.abs(m) % 60) : ''}`;
// The shots in the cut, as schedule.js reads them: a setup is a slate (A and B cameras rolling together share one).
const countSetups = () => new Set(cutShots().map(slateOf)).size;
function planShots() {
  return cutShots().map((sh) => {
    const s0 = SH.evalShot(sh, 0), a = tiltPanRoll(s0.quat.toArray());
    return { id: sh.id, slate: slateOf(sh), setup: slateOf(sh), name: sh.name, cam: camOf(sh), rig: SH.rigLabel(sh), lens: s0.lens, heading: a.pan, dur: sh.dur };
  });
}
// Where the sun is at a clock time of the day, and what that means for a setup facing heading (the plan's degrees).
function sunFor(d, w, minutes, heading) {
  const p = SUN.sunPosition(atClock(d, minutes), w.lat, w.lon), out = { ...p, words: SUN.describeSun(p.azimuth, p.elevation), warn: '' };
  if (p.elevation < -0.5) out.warn = p.elevation < -6 ? 'after dark' : 'after sunset';
  else if (heading != null && Number.isFinite(heading)) {
    const off = Math.abs((((heading - (w.north || 0) - p.azimuth) % 360) + 540) % 360 - 180); // 0: the camera faces the sun
    if (off < 35 && p.elevation < 25) out.warn = 'facing into a low sun';
    else if (off > 145 && p.elevation < 15) out.warn = 'low sun behind the camera: crew shadows may show';
  }
  return out;
}
function dayPlan() {
  const d = dayOf(), w = whereOf(), order = SCH.shootingOrder(planShots(), { keep: d.keep });
  let day; try { day = SCH.daySchedule(order, { start: d.start, wrap: d.wrap || null, meal: d.meal ? {} : false }); } catch { day = SCH.daySchedule(order, {}); }
  const by = new Map(order.map((s) => [s.setup, s]));
  if (w) for (const e of day) if (e.kind === 'setup') { e.sun = sunFor(d, w, e.from, by.get(e.setup) && by.get(e.setup).heading); if (e.sun.warn) e.note = [e.note, e.sun.warn].filter(Boolean).join(', '); }
  const [y, m, dd] = ymd(d), times = w ? SUN.sunTimes(y, m, dd, w.lat, w.lon, tzOf(d)) : null;
  return { d, w, order, day, by, times };
}
function sunLine(p) {
  if (!p.w) return 'Set where the shoot is (latitude and longitude) to see the sun.';
  const t = p.times, c = (x) => clockOf(p.d, x);
  if (t.polar === 'day') return 'The sun does not set at this place on this day.';
  if (t.polar === 'night') return 'The sun does not rise at this place on this day.';
  return [t.sunrise && `Sunrise ${c(t.sunrise)}`, t.goldenMorningEnd && `golden hour until ${c(t.goldenMorningEnd)}`, t.goldenEveningStart && `golden hour from ${c(t.goldenEveningStart)}`, t.sunset && `sunset ${c(t.sunset)}`, t.civilDusk && `dark ${c(t.civilDusk)}`].filter(Boolean).join(', ') + ` (${tzName(tzOf(p.d))}).`;
}
const dayTitle = (p) => `${S().name}: shooting day ${new Date(`${p.d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`;
const placeLine = (w) => (w ? [w.place, `${w.lat.toFixed(4)}, ${w.lon.toFixed(4)}`].filter(Boolean).join(', ') : '');
function setDay(k, v) { S().day = { ...dayOf(), [k]: v }; commit(); drawSun(); }
function setWhere(k, v) { const w = { lat: null, lon: null, north: 0, place: '', ...(S().where || {}) }; w[k] = v; S().where = w; commit(); drawSun(); }
function dayDialog() {
  if (U.recording) return;
  const body = h('div');
  const num = (get, set, attrs) => { const i = h('input', { type: 'number', step: 'any', value: get() ?? '', ...attrs }); i.onchange = () => { const v = i.value.trim() === '' ? null : Number(i.value); set(Number.isFinite(v) ? v : null); draw(); }; return i; };
  const txt = (type, get, set, attrs) => { const i = h('input', { type, value: get() ?? '', ...attrs }); i.onchange = () => { set(i.value); draw(); }; return i; };
  const tzOpts = [{ v: '', name: 'This computer\'s' }]; for (let m = -720; m <= 840; m += 30) tzOpts.push({ v: String(m), name: tzName(m) });
  function draw() {
    const p = dayPlan(), d = p.d, w = S().where || {};
    const tz = selectEl(tzOpts, d.tz == null ? '' : String(d.tz), (v) => { setDay('tz', v === '' ? null : Number(v)); draw(); }); tz.title = 'The clocks at the place: hours from UTC, summer time included';
    const rows = p.day.map((e) => e.kind === 'meal'
      ? h('tr', { class: 'meal' }, h('td', null, `${e.start}–${e.end}`), h('td', { colspan: 5 }, 'Meal break'))
      : h('tr', { class: e.over ? 'over' : '' }, h('td', null, `${e.start}–${e.end}`), h('td', null, h('b', null, e.setup)), h('td', null, (e.shots || []).join(', ')), h('td', null, e.rig || ''), h('td', null, `${e.minutes} min`),
        h('td', null, [p.by.get(e.setup) ? p.by.get(e.setup).reason : '', e.sun ? `sun ${e.sun.words}` : '', e.sun && e.sun.warn ? h('b', { class: 'warn' }, e.sun.warn) : '', e.over ? h('b', { class: 'warn' }, 'runs past wrap') : ''].filter(Boolean).flatMap((x, i) => (i ? ['; ', x] : [x])))));
    const n = p.order.length, last = p.day.length ? p.day[p.day.length - 1].end : d.start;
    body.replaceChildren(...[ // a null child would be written as the word "null"
      h('div', { class: 'dp-grid' },
        h('div', null, h('h4', null, 'Where'),
          field('Place', txt('text', () => w.place, (v) => setWhere('place', v.trim()), { placeholder: 'Name, for the call sheet', maxLength: 80 })),
          field('Latitude', num(() => w.lat, (v) => setWhere('lat', v == null ? null : clamp(v, -90, 90)), { min: -90, max: 90, placeholder: '51.5074', 'aria-label': 'Latitude' })),
          field('Longitude', num(() => w.lon, (v) => setWhere('lon', v == null ? null : clamp(v, -180, 180)), { min: -180, max: 180, placeholder: '-0.1278', 'aria-label': 'Longitude' })),
          field('North', num(() => w.north || 0, (v) => setWhere('north', ((v || 0) % 360 + 360) % 360), { min: 0, max: 359, step: 1, 'aria-label': 'North' }), h('span', { class: 'unit' }, '° clockwise from the top of the plan')),
          h('p', { class: 'tip keep' }, 'Copy the latitude and longitude from any map (right-click a place). North: turn the plan until its top faces the way the scan\'s top does on the map.')),
        h('div', null, h('h4', null, 'When'),
          field('Date', txt('date', () => d.date, (v) => setDay('date', v || todayIso()))),
          field('Call', txt('time', () => d.start, (v) => setDay('start', v || '08:00'))),
          field('Wrap', txt('time', () => d.wrap, (v) => setDay('wrap', v || null))),
          field('Time zone', tz),
          check('A meal break after 6 hours', () => d.meal, (v) => { setDay('meal', v); draw(); }),
          check('Keep the order of the cut', () => d.keep, (v) => { setDay('keep', v); draw(); }, 'Off: TechVis orders the setups to save time (one direction at a time, one rig at a time, the wide first). On: as the shots stand in the cut.'))),
      h('p', { class: 'sun-line' }, icon('sun'), ' ', sunLine(p)),
      n ? h('table', { class: 'day-t' }, h('tr', null, ['Time', 'Setup', 'Shots', 'Rig', 'Takes', 'Why, and the sun'].map((x) => h('th', null, x))), rows)
        : h('p', { class: 'sub' }, 'No shots in the cut yet. Add a camera: every shot in the Cut is one row here.'),
      n ? h('p', { class: 'sub' }, `${pl(n, 'setup')}, done at ${last}${d.wrap ? ` (wrap ${d.wrap})` : ''}. Times are estimates from each rig, the takes and the turnarounds: change them on the day as the crew needs.`) : null,
      h('div', { class: 'btns' },
        btn('Print the call sheet', () => { closeModal(); callSheet(); }, 'pri', 'A page with the day on the clock, the sun, and the kit, to print or save as PDF'),
        btn('Spreadsheet (CSV)', () => saveDayCsv(), '', 'The day as a spreadsheet'),
        btn('Calendar (.ics)', () => saveDayIcs(), '', 'Each setup as an event, for Google Calendar, Outlook or Apple Calendar'),
        check('Show the sun in the scene', () => !!d.sun, (v) => { setDay('sun', v); if (v && !whereOf()) toast('Set the latitude and longitude first.', 4000); draw(); }, 'An arrow towards the sun and its shadow line on the floor, in the Scene and the Plan, at the time below'),
        txt('time', () => d.sunAt || d.start, (v) => setDay('sunAt', v || null), { 'aria-label': 'Sun at', title: 'The time the sun in the scene is shown at' }))].filter(Boolean));
    for (const b of body.querySelectorAll('.btns button')) b.disabled = !n && b.textContent !== 'Print the call sheet' ? true : b.disabled;
  }
  draw();
  modal(h('div', { class: 'dlg wide day-dlg' }, xBtn(closeModal), h('span', { class: 'eyebrow' }, 'Plan'), h('h2', null, 'The shooting day'),
    h('p', { class: 'sub' }, 'The order to shoot the setups in, the day on the clock and where the sun is, worked out on this computer.'), body));
}
const dayCsv = (p) => SCH.scheduleCsv(p.day, p.order);
// A time zone the calendar can name exactly is only known for this computer's own; else floating times (the clock at the place).
const dayIcs = (p) => SCH.scheduleIcs(p.day, { date: p.d.date, tz: (p.d.tz == null ? Intl.DateTimeFormat().resolvedOptions().timeZone : null) || null, title: dayTitle(p), location: placeLine(p.w), uidSeed: store.pid || S().name });
const dayFile = (p, ext) => outName(`shooting day ${p.d.date}`, ext, { date: '' }); // it has its own date
async function saveDayCsv() { const p = dayPlan(); if (!p.day.length) return toast('No shots in the cut yet.'); await OUT.ready(); await sendOut(dayFile(p, 'csv'), dayCsv(p), 'text/csv;charset=utf-8', 'The shooting day', 'It opens in Excel, Numbers or Google Sheets.'); }
async function saveDayIcs() { const p = dayPlan(); if (!p.day.length) return toast('No shots in the cut yet.'); await OUT.ready(); await sendOut(dayFile(p, 'ics'), dayIcs(p), 'text/calendar;charset=utf-8', 'The shooting day', 'Open it to add the setups to your calendar.', 6000); }
function callSheet() {
  if (U.recording || sheetOpen()) return;
  const p = dayPlan(), s = S(), el = $('#sheet'), kit = kitList();
  el.replaceChildren(
    h('div', { class: 'sheet-bar' }, h('b', null, 'Call sheet'), h('span', { class: 'sp' }), btn('Calendar (.ics)', saveDayIcs), btn('Spreadsheet (CSV)', saveDayCsv), btn('Print or save as PDF', () => window.print(), 'pri'), btn('Close', closeSheet, '', 'Close (Esc)')),
    h('div', { class: 'sheet-body' },
      h('h1', null, s.name),
      h('div', { class: 'sub' }, [dayTitle(p).replace(`${s.name}: s`, 'S') + '.', `Scene ${sceneNo()}.`, `Call ${p.d.start}${p.d.wrap ? `, wrap ${p.d.wrap}` : ''}.`, p.w ? `${placeLine(p.w)}.` : ''].filter(Boolean).join(' ')),
      h('p', null, h('b', null, 'Sun: '), sunLine(p)),
      h('h2', null, 'The day'),
      p.day.length ? h('table', null, h('tr', null, ['Time', 'Setup', 'Shots', 'Rig', 'Minutes', 'Notes'].map((x) => h('th', null, x))),
        p.day.map((e) => e.kind === 'meal' ? h('tr', null, h('td', null, `${e.start}–${e.end}`), h('td', { colspan: 5 }, h('b', null, 'Meal break')))
          : h('tr', null, h('td', null, `${e.start}–${e.end}`), h('td', null, h('b', null, e.setup)), h('td', null, (e.shots || []).join(', ')), h('td', null, e.rig || ''), h('td', null, String(e.minutes)),
            h('td', null, [p.by.get(e.setup) ? p.by.get(e.setup).reason : '', e.sun ? `sun ${e.sun.words}` : '', e.sun && e.sun.warn ? e.sun.warn.toUpperCase() : '', e.over ? 'RUNS PAST WRAP' : ''].filter(Boolean).join('; ')))))
        : h('p', { class: 'sub' }, 'No shots in the cut yet.'),
      kit.length ? [h('h2', null, 'People and kit'), h('table', null, h('tr', null, ['Item', 'Needed'].map((x) => h('th', null, x))), kit.map((k) => h('tr', null, h('td', null, k.line), h('td', null, String(k.need ?? k.n ?? '')))))] : null,
      s.notes.length ? [h('h2', null, 'Location notes'), h('table', null, [...s.notes].sort((a, b) => a.cat.localeCompare(b.cat)).map((n) => h('tr', null, h('td', null, D.catById(n.cat).name), h('td', null, h('b', null, n.title)), h('td', { style: { whiteSpace: 'pre-wrap' } }, n.text || ''))))] : null,
      h('p', { class: 'sub', style: { marginTop: '24px' } }, 'Times are estimates from each rig, the takes and the turnarounds. The sun is worked out from the date and the place, without weather or the buildings around.')));
  el.hidden = false;
}

// The sun in the scene: a line from the middle of the scan towards the sun, a disc at its end, and the way shadows fall
// on the floor. In the live view only (as the presence outlines), never in a picture, frame or video.
const sunMark = new THREE.Group(); sunMark.name = 'sun'; sunMark.visible = false; VW.scene.add(sunMark);
let sunInfo = null;
let sunSig = '';
function sunSync() { const d = S().day, sig = d && d.sun ? JSON.stringify([S().where, d, S().scans.map((x) => [x.id, !!VW.getStats(x.id)])]) : ''; if (sig !== sunSig) { sunSig = sig; drawSun(); } }
function drawSun() {
  for (const c of [...sunMark.children]) { sunMark.remove(c); c.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
  sunInfo = null;
  const d = dayOf(), w = whereOf();
  if (!d.sun || !w) { invalidate(); return; }
  let at; try { at = SCH.minutesAt(d.sunAt || d.start); } catch { at = 720; }
  const p = SUN.sunPosition(atClock(d, at), w.lat, w.lon), dir = new THREE.Vector3(...SUN.sunDirection(p.azimuth, p.elevation, w.north || 0));
  let mid = new THREE.Vector3(), size = 6, n = 0, ground = VW.planFloor() || 0;
  for (const sc of S().scans) { const st = VW.getStats(sc.id); if (st) { mid.add(st.mid); size = Math.max(size, st.max.distanceTo(st.min)); n++; } }
  if (n) mid.divideScalar(n); mid.y = ground;
  const len = size * 0.45, col = p.elevation > -0.5 ? 0xFAB219 : 0x7A8FB8, line = (pts, c, op = 0.95) => { const g = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: op, depthTest: false })); g.renderOrder = 998; return g; };
  const top = mid.clone().addScaledVector(dir, len);
  sunMark.add(line([mid, top], col));
  const disc = new THREE.Mesh(new THREE.SphereGeometry(size * 0.025, 16, 12), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: col, roughness: 1, metalness: 0, depthTest: false, transparent: true, opacity: 0.95 }));
  disc.position.copy(top); disc.renderOrder = 998; sunMark.add(disc);
  if (p.elevation > -0.5) { const flat = new THREE.Vector3(-dir.x, 0, -dir.z); if (flat.lengthSq() > 1e-6) { flat.normalize(); sunMark.add(line([mid, mid.clone().addScaledVector(flat, len * Math.min(3, 1 / Math.max(0.15, Math.tan(rad(Math.max(1, p.elevation))))) * 0.5)], 0x222D34, 0.9)); } }
  const nd = new THREE.Vector3(...SUN.sunDirection(0, 0, w.north || 0)); // north on the floor, short
  sunMark.add(line([mid, mid.clone().addScaledVector(nd, size * 0.12)], 0xEEF1F3, 0.8));
  sunInfo = { ...p, at: SCH.clock(at), dir: dir.toArray() };
  invalidate();
}
// "Match the sun": a grade for one shot that suggests the light at the time its setup is shot. It is a grade on the
// picture, not relighting: the scan keeps the light it was captured in, and the tip says so.
function sunGrade(el) {
  if (el < -6) return { exposure: -2, warmth: -0.45, saturation: -0.35 };
  if (el < -0.5) return { exposure: -1, warmth: -0.35, saturation: -0.1 };
  if (el < 6) return { exposure: -0.3, warmth: 0.45, saturation: 0.12 };
  if (el < 15) return { exposure: 0, warmth: 0.2, saturation: 0.05 };
  return { exposure: 0, warmth: 0, saturation: 0 };
}
function matchSun(sh) {
  const p = dayPlan(); if (!p.w) { toast('Set where the shoot is first: File, Plan the shooting day.', 5000); return false; }
  const e = p.day.find((x) => x.kind === 'setup' && x.setup === slateOf(sh));
  if (!e) { toast('Only a shot in the cut has a time on the shooting day.', 4000); return false; }
  const mid = Math.round((e.from + e.to) / 2), s = sunFor(p.d, p.w, mid, null), g = sunGrade(s.elevation);
  sh.grade = { ...(sh.grade || {}), ...g }; if (!graded(sh.grade)) delete sh.grade;
  regraded([sh]); if (commit()) undoToast(`${slated(sh)} is graded for ${SCH.clock(mid)}, the sun ${s.words}. A grade that suggests that light: the scan itself is not relit.`);
  renderCut(); scheduleFrames(1200);
  return true;
}

// ---------- the cut for an editor (Phase 4): EDL, FCPXML and the camera notes, lined up with the previs video ----------
// The video is 24 frames a second, the shots in cut order, each as long as it plays on screen (editorial.js). The editor
// links the MP4 from Export, Previs video, as the one source clip.
function cutForEditor() {
  const s = S(), z = videoFrame(cutShots());
  return { title: s.name, movie: lastMovie && lastMovie.pid === store.pid ? lastMovie.name : outName('previs', 'mp4'), fps: 24, start: '01:00:00:00', width: z.W, height: z.H,
    shots: cutShots().map((sh) => ({ ...shotRow(sh), dur: screenDur(sh) })) };
}
const EDITORIAL = { edl: { what: 'cut', ext: 'edl', type: 'text/plain;charset=utf-8', name: 'The EDL', make: (c) => ED.edl(c) }, fcpxml: { what: 'cut', ext: 'fcpxml', type: 'application/xml;charset=utf-8', name: 'The Final Cut XML', make: (c) => ED.fcpxml(c) }, notes: { what: 'cut camera notes', ext: 'json', type: 'application/json', name: 'The camera notes', make: (c) => JSON.stringify(ED.sidecar(c), null, 2) } };
async function saveEditorial(kind) {
  if (!cutShots().length) return toast('No shots in the cut yet.');
  const c = cutForEditor(), k = EDITORIAL[kind];
  await OUT.ready();
  await sendOut(outName(k.what, k.ext), k.make(c), k.type, k.name, `Link it to ${c.movie} from Export, Previs video.`);
}

// ---------- the practice room (practice.js) and the tutorial (tour.js) ----------
const isPractice = (sc) => sc.file === PRACTICE_FILE;
// The room is made here, never fetched. A project made in it gets it back by itself when it is opened again (practiceBack).
async function openPractice(target) {
  if (VW.loadState.active) { toast('A scan is still loading. Try again when it is done.', 4000); return false; }
  if (!target && !hasWork() && !S().scans.length && S().name === 'Untitled recce') { S().name = 'Practice'; renderBarRight(); }
  const file = practiceFile(), fp = await ST.fingerprint(file).catch(() => null);
  await VW.loadScan(file, { stride: 1, sh: 'off', up: 'zup', target: target || null, fp });
  return RT.size > 0;
}
async function practiceBack() {
  const pid = store.pid;
  for (const sc of S().scans.filter((x) => isPractice(x) && !RT.has(x.id))) { while (VW.loadState.active) await sleep(200); if (store.pid === pid && S().scans.includes(sc) && !RT.has(sc.id)) await openPractice(sc.id); }
}
// What the tutorial has to remember: what was there before it, what was added while it ran, and the project to go back to.
const TG = { on: false, pid: '', known: new Set(), made: new Set(), pose: null, grades: '', back: null };
const LISTS = ['shots', 'props', 'notes', 'measures'];
const gradeNow = () => JSON.stringify([S().look, S().shots.map((x) => [x.id, x.grade || null])]);
function tourSaw() { if (!TG.on || TG.pid !== store.pid) return; for (const k of LISTS) for (const x of S()[k]) if (!TG.known.has(x.id)) { TG.known.add(x.id); TG.made.add(x.id); } }
const tourHere = () => TG.on && TG.pid === store.pid; // still in the project it began in
const tourMade = () => LISTS.flatMap((k) => S()[k]).filter((x) => TG.made.has(x.id));
async function tourBegin() {
  if (U.recording || planBusy || sheetBusy || VW.loadState.active) { toast(VW.loadState.active ? 'A scan is still loading. Start the tutorial when it is done.' : 'Something is still being made. Start the tutorial when it is done.', 4000); return false; }
  if (U.pbPreview || pbBusy) { closeModal(); if (pbBusy) await pbBusy; }
  if (store.readOnly || (!RT.size && worthKeeping())) { // nothing to practise in here: a project of its own, and the way back is kept
    const was = { id: store.pid, name: S().name, kept: store.rev > 0 || worthKeeping() };
    await newProject(); if (store.pid === was.id) return false;
    TG.back = was.kept ? was : null; TG.on = false;
  }
  if (!TG.on || TG.pid !== store.pid) {
    if (TG.back && TG.pid && TG.pid !== store.pid && RT.size) TG.back = null; // another project was opened since
    Object.assign(TG, { on: true, pid: store.pid, known: new Set(LISTS.flatMap((k) => S()[k]).map((x) => x.id)), made: new Set(), pose: { p: cam.position.clone(), q: cam.quaternion.clone() }, grades: gradeNow() });
  }
  return true;
}
// Takes away what was added while the tutorial ran, and puts back the colours and the view it found. One Undo step.
function tourTidy() {
  tourScene(); const ids = new Set(tourMade().map((x) => x.id)), [look, grades] = JSON.parse(TG.grades), g = new Map(grades);
  U.look = null; U.sel = null; U.keySel = null; U.keepShot = null;
  for (const id of ids) for (const t of ['shot', 'prop']) if (find(t, id)) LK.unlinkAll(t, id);
  for (const k of LISTS) S()[k] = S()[k].filter((x) => !ids.has(x.id));
  for (const pr of S().props) if (pr.walks) pr.walks = pr.walks.filter((w) => !ids.has(w.shot));
  Object.assign(S().look, look); for (const sh of S().shots) if (g.has(sh.id)) { const v = g.get(sh.id); if (v) sh.grade = v; else delete sh.grade; }
  regraded(S().shots); cam.position.copy(TG.pose.p); cam.quaternion.copy(TG.pose.q);
  if (commit()) undoToast('What you added in the tutorial is gone.'); refresh();
}
function tourFinish(why, early) {
  if (why === 'stopped') { TG.on = false; return toast('Tutorial closed. The Tutorial button, top right, brings it back.', 4500); }
  tourScene(); const n = tourMade().length, free = () => { TG.on = false; if (U.look) exitLook(); }, back = TG.back;
  if (S().scans.some(isPractice)) return { text: 'The practice room is yours to play in. It is kept under File, Recent projects.', esc: free, other: { name: 'Stay in the practice room', go: free },
    main: back ? { name: `Back to ${back.name}`, go: () => { TG.on = false; TG.back = null; return openStored(back.id); } } : { name: 'Start my own project', tip: 'An empty project, ready for your scan', go: () => { TG.on = false; return newProject(); } } };
  if (!tourHere() || (!n && gradeNow() === TG.grades)) return { text: '', esc: free, main: { name: 'Done', go: free } };
  return { text: `You practised in your own project, ${S().name}${n ? `, and added ${pl(n, 'thing')} to it` : ''}. Shall I take ${n === 1 ? 'it' : n ? 'them' : 'the changes'} out again?`, esc: free,
    other: { name: n ? 'Keep what I added' : 'Keep the changes', go: free }, main: { name: 'Put it back as it was', tip: 'Takes out what was added while the tutorial ran. One Undo brings it back', go: () => { TG.on = false; tourTidy(); } } };
}
// Where a step can be done. Each does nothing when it is so already.
function tourScene() { if (modalOpen()) closeModal(); closeMenu(); $('#app').classList.remove('clean'); if (U.tool !== 'select') setTool('select'); if (tabNow() !== 'scene') goTab('scene'); }
const tourRoom = async () => { if (!RT.size) await openPractice(); tourScene(); };
const tourFree = async () => { await tourRoom(); if (U.look) exitLook(); };
const tourLast = (k) => S()[k].filter((x) => TG.made.has(x.id)).pop() || (S().scans.some(isPractice) ? S()[k][S()[k].length - 1] : null) || null; // in your own project, only what the tutorial made is touched
async function tourShot() { await tourRoom(); let s = tourLast('shots'); if (!s) { if (U.look) exitLook(); newShot(); s = lookShot(); } return s; }
const tourLook = async () => { const s = await tourShot(); if (U.look !== s.id) enterLook(s.id); };
const tourCut = async () => { const s = await tourShot(); goTab('cut'); if (U.cutPlaying) stopCut(); if (U.cutBoard) cutBoardSet(false); if (!S().scans.some(isPractice) || !U.look) cutShow(s); };
const tourThing = async () => { await tourFree(); let p = tourLast('props'); if (!p) p = addProp('person', aheadOnFloor(3)); if (!U.sel || U.sel.id !== p.id) select('prop', p.id); };
// Moves the view for "Do it for me" the way a hand would, over a moment.
function tourGlide(ms, by) {
  return new Promise((done) => { const t0 = performance.now(); let was = 0;
    const f = () => { const k = clamp((performance.now() - t0) / ms, 0, 1), e = k * k * (3 - 2 * k); by(e - was); was = e; VW.navHooks.moved(); invalidate(); if (k < 1) requestAnimationFrame(f); else { VW.navHooks.moveEnd(); done(); } };
    requestAnimationFrame(f); });
}
const byText = (sel, re) => [...document.querySelectorAll(sel)].find((x) => re.test(x.textContent)) || null;
const fieldOf = (side, name) => { const l = byText(`${side} .f > label`, new RegExp(`^${name}$`)); return l ? l.parentElement : null; };
const viewPose = () => ({ p: cam.position.clone(), q: cam.quaternion.clone() });
const touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
const started = (get) => ({ base: () => ({ was: get() }), done: (b) => { const now = get(), yes = now && !b.was; b.was = now; return yes; } }); // it has just begun to play
const TOUR_PARTS = [
  { id: 'around', name: 'Getting around', about: 'Look, move and travel in a scan' },
  { id: 'scene', name: 'Setting the scene', about: 'The Library, people, settings, Undo, measuring' },
  { id: 'shots', name: 'Making shots', about: 'Cameras, lenses, moves and the Playbook' },
  { id: 'cut', name: 'Plan and Cut', about: 'See it from above, play the shots, grade them' },
  { id: 'out', name: 'Taking it away', about: 'Export, saving and Settings' }];
const TOUR_STEPS = [
  { id: 'room', ch: 'around', when: () => !RT.size, title: 'Start with a location', act: 'Click Open the practice room.', why: 'Everything in TechVis happens inside a 3D scan of a real place. For your own you drop the scan file on this window. For now, use the small one that comes with the app.',
    target: () => $('#practiceBtn'), prep: tourScene, done: () => RT.size > 0 && !VW.loadState.active, auto: () => openPractice() },
  { id: 'look', ch: 'around', view: true, dock: 'bl', title: 'Look around', act: touch ? 'Drag the view with one finger.' : 'Press on the view and drag.', why: 'You are standing in the scan, at eye height.',
    prep: tourFree, base: viewPose, done: (b) => cam.quaternion.angleTo(b.q) > 0.2, auto: () => tourGlide(900, (d) => { cam.rotation.y += d * 0.5; }) },
  { id: 'move', ch: 'around', view: true, dock: 'bl', title: 'Move', act: touch ? 'Spread two fingers to go forward, or slide them to go sideways.' : 'Hold W, A, S or D to walk. Or scroll to go forward and back.', why: touch ? 'The speed is at the bottom of the window.' : 'Q and E go down and up. Hold Shift to go faster. The speed is at the bottom of the window.',
    prep: tourFree, base: viewPose, done: (b) => cam.position.distanceTo(b.p) > 0.6, auto: () => { const f = cam.getWorldDirection(new THREE.Vector3()).setY(0).normalize(); return tourGlide(900, (d) => cam.position.addScaledVector(f, d * 0.9)); } },
  { id: 'travel', ch: 'around', view: true, dock: 'bl', title: 'Travel', act: touch ? 'Double-tap something further away.' : 'Double-click something further away.', why: 'You go straight there. It is the quickest way across a big location.',
    prep: tourFree, base: () => travels, done: (b) => travels > b, auto: () => { const d = cam.getWorldDirection(new THREE.Vector3()), hit = VW.castRay(cam.position.clone(), d); flyTo(hit ? hit.point : cam.position.clone().addScaledVector(d, 4), Math.max(1.5, hit ? hit.distance * 0.4 : 2)); } },
  // The travel before this can end with your nose against a wall, so it goes back to the middle of the practice room.
  { id: 'library', ch: 'scene', title: 'The Library', act: 'Click Library.', why: 'Everything you can put in the location is here, at real size: people, vehicles, furniture, lights, grip, and cameras on real rigs.',
    target: () => byText('#tools .tool', /^Library$/), prep: async () => { await tourFree(); if (modalOpen()) closeModal(); const sc = S().scans.find(isPractice); if (sc && RT.has(sc.id)) { VW.frameScan(sc); refresh(); } }, done: () => !!$('#modal .libx:not(.pbx)'), auto: () => openLibrary() },
  { id: 'pick', ch: 'scene', dock: 'br', title: 'Pick a person', act: 'Click the Person card.', why: 'The list on the left sorts the Library, and the search box finds anything by name.',
    target: () => { const c = [...document.querySelectorAll('#modal .libx-card')].find((x) => $('b', x).textContent === 'Person'); return c || byText('#modal .libx-nav button', /^People/); },
    prep: async () => { if (!RT.size || U.look || tabNow() !== 'scene') await tourFree(); if (!$('#modal .libx:not(.pbx)')) openLibrary('People'); }, done: () => !modalOpen() && U.tool === 'place', auto: () => { closeModal(); armPlace('person'); } },
  { id: 'place', ch: 'scene', view: true, dock: 'bl', title: 'Put them in the scene', act: 'Click the floor where they should stand.', why: 'They land on the floor you click, facing you. The + beside People, on the left, does the same.',
    prep: async () => { if (U.tool === 'place' && !modalOpen()) return; await tourFree(); armPlace('person'); }, base: () => S().props.length, done: (b) => S().props.length > b, auto: () => { addProp('person', aheadOnFloor(3)); setTool('select'); } },
  { id: 'drag', clear: true, ch: 'scene', view: true, dock: 'bl', title: 'Move them', act: `${touch ? 'Drag' : 'Press on and drag'} one of the coloured arrows.`, why: 'Red and green go along the floor, blue goes up. The bar over the view turns things, snaps to steps, and puts them back on the ground.',
    prep: async () => { await tourThing(); IT.gizmo.mode = 'move'; invalidate(); }, base: () => (tourLast('props') || selected()).pos.slice(), done: (b) => { const p = tourLast('props'); return !!p && !press.down && !IT.gizmo.busy && Math.hypot(...p.pos.map((v, i) => v - b[i])) > 0.05; },
    auto: () => { const p = tourLast('props'); if (p) { p.pos = [p.pos[0] + 0.6, p.pos[1], p.pos[2]]; commit(); refresh(); } } },
  { id: 'settings', clear: true, ch: 'scene', title: 'Change something', act: () => { const f = fieldOf('#right', 'Pose'); return f && f.offsetParent ? 'Now choose another Pose.' : innerWidth > 640 ? 'On the right, open Body, then choose another Pose.' : 'Open Body, then choose another Pose.'; }, why: () => (innerWidth > 640 ? 'Whatever you select shows its settings on the right. Click anything in the view, or in the list on the left, to select it.' : 'Whatever you select shows its settings under the lists. Tap anything in the view, or its name in a list, to select it.'),
    target: () => fieldOf('#right', 'Pose') && fieldOf('#right', 'Pose').offsetParent ? fieldOf('#right', 'Pose') : byText('#right .grp > h4', /^Body/), prep: tourThing, base: () => JSON.stringify(S().props), done: (b) => JSON.stringify(S().props) !== b && !press.down,
    auto: () => { const p = U.sel && find('prop', U.sel.id); if (p) { p.p.pose = p.p.pose === 'sit' ? 'stand' : 'sit'; commit(); refresh(); } } },
  { id: 'undo', ch: 'scene', title: 'Changed your mind?', act: 'Click Undo.', why: 'Every change can be taken back, one step at a time. Redo is beside it.',
    target: () => $('#barRight button[title^="Undo"]'), prep: async () => { await tourFree(); if (!canUndo()) await tourThing(); }, base: () => edits.n, done: (b) => edits.n > b && canRedo(), auto: () => undo() },
  { id: 'measure', clear: true, ch: 'scene', view: () => U.tool === 'measure', dock: () => (U.tool === 'measure' ? 'bl' : null), title: 'Measure', act: 'Click Measure, then click two points in the view.', why: 'Will the crane fit? Is the door wide enough? The scan is real size. The bar over the view also measures from one object to another, a height, or a path and the area inside it.',
    target: () => (U.tool === 'measure' ? canvas : byText('#tools .tool', /^Measure$/)), prep: async () => { await tourFree(); MD.kind = 'line'; renderMeasBar(); }, // two points: a distance, whatever was used last
    base: () => S().measures.length, done: (b) => S().measures.length > b,
    auto: () => { const a = aheadOnFloor(2.5), r = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).setY(0).normalize(), m = { id: uid(), name: nextName(S().measures, 'Measure'), a: a.toArray(), b: a.clone().addScaledVector(r, 1.5).toArray() }; S().measures.push(m); commit(); select('measure', m.id); setTool('select'); } },
  { id: 'camera', clear: true, ch: 'shots', title: 'Your first shot', act: 'Find a view you like, then click Add a camera here.', why: 'The view you are in becomes a camera, with a real body and lens.',
    target: () => byText('#statusAct .btn', /^Add a camera here$/), prep: tourFree, base: () => S().shots.length, done: (b) => S().shots.length > b && !!U.look, auto: () => newShot() },
  { id: 'frame', ch: 'shots', view: true, dock: 'bl', title: 'Frame it', act: 'Look and move as before, until the frame is right.', why: 'You are looking through the camera now, so it moves with you.',
    prep: tourLook, base: viewPose, done: (b) => (cam.quaternion.angleTo(b.q) > 0.05 || cam.position.distanceTo(b.p) > 0.15) && !press.down, auto: () => tourGlide(900, (d) => { cam.rotation.y -= d * 0.12; }) },
  { id: 'lens', clear: true, ch: 'shots', title: 'Change the lens', act: 'Click another number on the lens ring.', why: 'The frame shows what that lens sees on this camera. Its stop, height and rig are in the same panel.',
    target: () => $('#right .ring'), prep: tourLook, base: () => SH.chan(lookShot(), 'lens', 0), done: (b) => Math.abs(SH.chan(lookShot(), 'lens', 0) - b) > 0.3 && !press.down, auto: () => { const s = lookShot(); setCh(s, 'lens', SH.chan(s, 'lens', 0) > 40 ? 28 : 50, { final: false }); endEdit(); refresh(); } },
  { id: 'move-it', clear: true, ch: 'shots', title: 'Make it move', hold: 2600, act: () => ($('#seq .mv-chips') ? 'Click a move, such as Push in.' : 'Click Quick move and choose one.'), why: 'This is the shot\'s timeline. A ready-made move sets the keyframes for you, and you can drag them after.',
    target: () => $('#seq .mv-chips') || byText('#seq .btn', /^Quick move/), prep: tourLook, base: () => ({ was: JSON.stringify(lookShot().tracks) }), done: (b) => b.ok || (SH.hasKeys(lookShot()) && JSON.stringify(lookShot().tracks) !== b.was), auto: (b) => { const c = $('#seq .mv-chips button'); if (c) c.click(); else b.ok = true; } },
  { id: 'play', clear: true, ch: 'shots', title: 'Play it', act: 'Click the play button.', why: 'Space does the same.', hold: 2400, target: () => $('#seq .play'), prep: async () => { await tourLook(); if (U.playing || U.t > 0) { U.playing = false; U.t = 0; renderSeq(); invalidate(); } }, ...started(() => U.playing), auto: () => { if (!U.playing) togglePlay(); } },
  { id: 'exit', clear: true, ch: 'shots', title: 'Step out of the camera', act: 'Click Exit camera.', why: 'The shot is kept. It is in the list on the left: click its picture to look through it again.',
    target: () => byText('#statusAct .btn', /^Exit camera$/), prep: tourLook, done: () => !U.look, auto: () => exitLook() },
  { id: 'playbook', ch: 'shots', title: 'The Playbook', act: 'Click Playbook.', why: `It builds shots for you: ${PB.TECH.length} film techniques, on the right rig, around the person you choose.`,
    target: () => byText('#tools .tool', /^Playbook$/), prep: tourFree, done: () => !!$('#modal .pbx'), auto: () => { pbOpen = null; playbookMenu(); } },
  { id: 'type', ch: 'shots', dock: 'br', title: 'Say it in words', act: () => ($('#modal .pb-typed') ? 'Now click Build it.' : 'Type: low angle close-up, push in'), why: 'Describe the shot as you would to a camera operator. Or pick a technique from its picture.', hold: 2800,
    target: () => $('#modal .pb-typed .btn.pri') || $('#modal .pbx input[type=search]'), prep: async () => { if ($('#modal .pbx')) return; await tourFree(); pbOpen = null; playbookMenu(); }, base: () => S().shots.length, done: (b) => S().shots.length > b && !modalOpen() && !pbBusy,
    auto: async () => { const i = $('#modal .pbx input[type=search]'); if (!i) return; i.value = 'low angle close-up, push in'; i.dispatchEvent(new Event('input')); await sleep(1100); const g = $('#modal .pb-typed .btn.pri'); if (g) g.click(); } },
  { id: 'plan', ch: 'cut', title: 'From above', act: 'Click Plan.', why: 'The location from straight above, with every camera and person on it. Drag them there to move them.', hold: 1600,
    target: () => byText('#tabs .tab', /^Plan/), prep: async () => { await tourShot(); tourScene(); }, done: () => U.plan, auto: () => goTab('plan') },
  { id: 'cut', ch: 'cut', title: 'The Cut', act: 'Click Cut.', why: 'Every shot you make lines up there, in order.', hold: 1200,
    target: () => byText('#tabs .tab', /^Cut/), prep: async () => { if (!tourLast('shots')) await tourShot(); if (modalOpen()) closeModal(); closeMenu(); $('#app').classList.remove('clean'); if (U.cutOpen) goTab('scene'); }, done: () => U.cutOpen, auto: () => goTab('cut') },
  { id: 'playcut', clear: true, ch: 'cut', title: 'Watch it', act: 'Click the play button.', why: 'The shots play one after another. Drag a card to change the order, type its length, or press its tick to leave it out.', hold: 2800,
    target: () => $('#cut .play'), prep: tourCut, ...started(() => U.cutPlaying), auto: () => { if (!U.cutPlaying) cutToggle(); } },
  { id: 'colour', clear: true, ch: 'cut', title: 'Colour each shot', act: 'Drag Exposure a little.', why: 'Every shot has its own colour. All shots, above it, grades the whole cut at once.',
    target: () => fieldOf('#cutside', 'Exposure'), prep: async () => { await tourCut(); if (ui.cutSide === false) setCutSide(true); }, base: gradeNow, done: (b) => gradeNow() !== b && !press.down && !gradeWait,
    auto: () => { const i = $('#cutside .f input[type=range]'); i.value = Number(i.value) > 0.2 ? 0 : 0.5; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); } },
  { id: 'export', ch: 'out', title: 'Give it to the crew', act: 'Click Export.', why: 'Everything the crew needs comes from here.', target: () => byText('#barRight .btn', /^Export$/), prep: async () => { await tourShot(); tourScene(); }, done: () => !!$('#modal .xp'), auto: () => exportDialog() },
  { id: 'exported', ch: 'out', dock: 'br', title: 'What you can take', act: 'Have a look, then close it with the cross.', why: 'At the top you choose the folder and the file names. Below: the video, a web page to send to anyone, a storyboard, the shot list, and all of it in one crew pack. Each can be shared from here.',
    target: () => $('#modal .dlg > .x'), prep: () => { if (!$('#modal .xp')) { tourScene(); exportDialog(); } }, done: () => !modalOpen(), auto: () => closeModal() },
  { id: 'file', ch: 'out', title: 'Your projects', act: 'Click File.', why: () => `Your work saves itself, ${storeWhere()}. File has your recent projects, earlier versions, and a copy to send to someone.`, hold: 2800,
    target: () => $('#barRight [data-menu=file]'), prep: tourRoom, done: () => !!menu.close && !settingsOpen(), auto: () => fileMenu($('#barRight [data-menu=file]')) },
  { id: 'gear', ch: 'out', title: 'Make it yours', act: 'Click the gear.', why: 'Metres or feet, larger text, and the picture quality.', hold: 2400,
    target: () => $('#barRight [data-menu=settings]'), prep: () => { if (menu.close) closeMenu(); }, done: () => settingsOpen(), auto: () => settingsMenu($('#barRight [data-menu=settings]')) },
];
const tour = createTour({ ui, saveUi, steps: TOUR_STEPS, chapters: TOUR_PARTS, begin: tourBegin, elsewhere: () => modalOpen() || VW.loadState.active || U.recording, finish: tourFinish, cleanup: () => tourHere() && !S().scans.some(isPractice) && (tourMade().length > 0 || gradeNow() !== TG.grades) });
// Offered by itself once: to a browser that holds no settings and no projects from this or an earlier build.
const newHere = readOld(UI_KEY, 'techvis102.ui', 'techvis.ui') === null;
async function welcomeNew(opened) {
  if (!newHere || opened || ui.tour || store.review || store.readOnly || /host=render/.test(location.search)) return;
  try { if ((await store.repo.list()).length) return; } catch { return; }
  if (!edits.n && !S().scans.length && !VW.loadState.active && !modalOpen()) tour.open(true);
}

// ---------- boot ----------
// A window with nothing waiting goes without a word and writes nothing (TV-02: a clean window never writes an old copy).
// One with changes still being written asks the browser to hold the page a moment.
window.addEventListener('beforeunload', (e) => {
  if (!storeDirty() || !worthKeeping()) return;
  storeSave(); e.preventDefault(); e.returnValue = '';
});
// Moving about is not a change to the project, so it writes nothing to the store; where the view was is kept on the side.
const VIEW_KEY = (pid) => `techvis103.view.${pid}`;
window.addEventListener('pagehide', () => { try { if (store.rev) localStorage.setItem(VIEW_KEY(store.pid), JSON.stringify({ pos: cam.position.toArray(), quat: cam.quaternion.toArray(), speed: U.speed })); } catch { /* private window */ } });
VW.start();
refresh();
renderLoading();
// The project this window opens: the one named in the address (?project=), or the one last saved (the first time 1.0.3
// runs in a browser that had 1.0.2, 1.0.2's, see store.js), or in a browser that only had 1.0.1, a copy of 1.0.1's project.
const booted = (async () => {
  const pick = await ST.pickRepo(); store.repo = pick.repo; store.server = pick.server; errorsGoTo(store.server && !pick.review ? 'server' : 'local');
  if (pick.review) return openReview(pick.review);
  if (store.server && store.server.auth === 'accounts') { try { const r = await fetch('api/me', { cache: 'no-store' }); if (r.ok) { store.me = await r.json(); renderBarRight(); } } catch { /* the server will say */ } }
  document.documentElement.dataset.store = store.repo.kind;
  const untouched = () => edits.n === 0 && !S().scans.length && !VW.loadState.active; // nothing done while this was looked up
  let opened = false;
  try {
    const id = new URLSearchParams(location.search).get('project') || (await store.repo.getMeta('last'));
    const p = id ? await store.repo.load(id) : null;
    if (p && p.data && untouched()) {
      store.when = p.updated || null;
      opened = openProject(p.data, { silent: true, pid: id, rev: p.rev, viewOnly: p.role === 'viewer' });
      if (opened && store.readOnly && !/host=render/.test(location.search)) viewOnlyToast();
      try { const v = JSON.parse(readOld(VIEW_KEY(id), `techvis102.view.${id}`)); if (opened && v && v.pos) { cam.position.fromArray(v.pos); cam.quaternion.fromArray(v.quat); U.speed = v.speed || U.speed; invalidate(); } } catch { /* none kept */ }
    } else if (!p && store.repo.kind === 'browser' && untouched() && !(await store.repo.getMeta('took101'))) {
      let old = null; try { old = localStorage.getItem('techvis.project'); } catch { /* private window */ }
      if (old) { const d = JSON.parse(old); delete d.pid; opened = openProject(d, { silent: true, file: true }); if (opened) toast('Your project from TechVis 1.0.1 in this browser is here as a copy. 1.0.1 keeps its own.', 8000); }
      store.repo.setMeta('took101', true);
    }
    if (store.repo.kind === 'browser') { const n = await store.repo.getMeta('from102'); if (n) { store.repo.setMeta('from102', 0); toast(`${n === 1 ? 'Your project' : `Your ${n} projects`} from TechVis 1.0.2 in this browser ${n === 1 ? 'is' : 'are'} here as ${n === 1 ? 'a copy' : 'copies'}. 1.0.2 keeps its own.`, 8000); } }
  } catch (err) { toast(`The last project could not be opened: ${storeWhy(err)}`, 7000); }
  if (!opened) { checkHandles(); restoreAssets(); } // opening the project has already done both
  welcomeNew(opened);
  if (store.server) {
    listenToServer();
    if (!/host=render/.test(location.search)) {
      const left = await browserLeft();
      toast(left.length ? `${pl(left.length, 'project')} ${left.length === 1 ? 'is' : 'are'} kept in this browser only, not on the server. File, Bring in projects, moves ${left.length === 1 ? 'it' : 'them'} there.` : `Projects are kept on the TechVis server${store.server.name ? ` (${store.server.name})` : ''}.`, left.length ? 9000 : 3500);
    }
  }
})();
window.__techvis = { A, VW, IT, PR, SH, LK, TH, PB, SP, openProject, playbookMenu, playbookBuild, pbSettled: async () => { while (pbBusy) await pbBusy; }, tagShot, shotReading, pbAdj, pbStep, pbGo, pbPreview, pbState, setPlaybook: (o) => { if (o.who !== undefined) pbWho = o.who; if (o.with !== undefined) pbWith = o.with; if (o.mirror) pbMirror = o.mirror; if (o.cat) pbCat = o.cat; if (o.turn !== undefined) pbTurn = !!o.turn; if (o.car !== undefined) pbCar = o.car; }, libraryMenu, newRigShot, changeRig, setCh, keyAllHere, togglePlay, renderSeq, exitLook, enterLook, newShot, addProp, addNote, select, refresh, goTab, exportDialog, pickFile, newProject, saveProject, openSheet, setTool, playCut, exportCut, capturePlan, layTrack, openCut, closeCut, cutSeek, cutToggle, cutPos, cutFrames, renderCut, slateOf, camOf, slates, screenDur, cutRuntime, cutReorder, setOthers, othersOn, gradeOf, fisheyeOf, finalPicture, setCutSide, shotRow, kitList, exportCsv, WK, setKeySel, selKeys, allKeys, copyKeys, pasteKeys, nudgeKeys, startWalk, previewWalk, editPath, cameraPackageGroup, setProjectCam, makeProjectCam, setLensKit, adjustShot, ADJUST, cycleGuide, setGuide, keyMenu, D, settingsMenu, turnScanUp, setScanDetail, startScalePick, scalePick, applyScale, askLoadOptions, kitNote };
Object.assign(window.__techvis, { MS, measPath }); // measuring (test/measure.mjs)
Object.assign(window.__techvis, { grabFrame, sideFrame, drawThumbs, thumbsDue, thumbSig }); // shot pictures (test/thumbs.mjs)
Object.assign(window.__techvis, { exportAllProjects, bringInDialog, readProjectFiles, browserLeft, restoreAssets }); // moving projects (Phase 2.4)
Object.assign(window.__techvis, { reportError, localErrors }); // errors (Phase 2.6)
Object.assign(window.__techvis, { commit, presence, followNewer, reloadInPlace, MG, reviewDialog, loadReview }); // working together (Phase 4)
Object.assign(window.__techvis, { convertOnServer, convJobs, loadConverted, renderSrvWork, serverStill });
Object.assign(window.__techvis, { dayDialog, dayPlan, sunFor, matchSun, callSheet, cutForEditor, saveEditorial, drawSun, sunMark, sunInfo: () => sunInfo, SUN, SCH, ED }); // the shooting day and the cut for an editor (Phase 4)
Object.assign(window.__techvis, { OUT, madeWindow, passOn, makeVideos, makeBoard, makeStills, makeWebPage, crewPack, videoFrame, videoBits, outName, storyboard, webPage, saveMeasures }); // Export (1.0.3)
Object.assign(window.__techvis, { exportCut, cutShots, loadServerScan, fetchServerScans, sendScanToServer, serverLoading: () => serverScans.busy > 0 || serverScans.up.size > 0 }); // the server (1.0.2)
Object.assign(window.__techvis, { tour, openPractice, practiceFile, TG }); // the tutorial (test/tour.mjs)
Object.assign(window.__techvis, { store, storeSave, flush, booted, frameSplit, calibrate, choose, recentDialog, versionsDialog, openStored, ST, edits, newPid }); // the project store (1.0.2)
Object.assign(window.__techvis, { saveFramePng, shutterTimes, exposureOf, movesIn, poseAt, shutterFrame, cutBlur, cutBlurStop, blurWanted, BLUR_N, closeModal }); // motion blur and full-size frames (test/cut-export.mjs)
