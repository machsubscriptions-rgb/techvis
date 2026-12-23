// Shots, people and kit, notes and measurements: maths, 3D helpers, labels, gizmo.
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { A, $, h, V3, Q4, deg, rad, clamp, commit, fmtLen } from './core.js';
import * as D from './data.js';
import { scene, cam, canvas, view, fx, spark, invalidate, touchSplats, RT } from './viewer.js';
const hasScan = () => RT.size > 0;
import { buildProp, catEntry, animatePerson } from './props.js';
import * as WK from './walks.js';
import * as LK from './links.js';
import * as VWX from './viewer.js';
import * as SH from './shots.js';
export { evalShot, pathPoints, travel } from './shots.js';

// The review screen and the export show the frame as the audience would: no outlines, labels or guides.
export const cutView = () => !!(A.U.cutOpen || A.U.cutPlaying || A.U.recording || A.U.pbPreview);
export const find = (t, id) => (A.S[t + 's'] || []).find((x) => x.id === id);
export const selected = () => (A.U.sel ? find(A.U.sel.t, A.U.sel.id) : null);
export const lookShot = () => (A.U.look ? find('shot', A.U.look) : null);

// ---------- optics ----------
export function sensorOf(shot) { return shot.body === 'custom' ? { w: shot.sw || 36, h: shot.sh || 24 } : D.bodyById(shot.body); }
export function optics(shot, lens) {
  const b = sensorOf(shot);
  const need = shot.aspect / shot.squeeze; // aspect of the sensor area actually used
  let uw, uh;
  if (need >= b.w / b.h) { uw = b.w; uh = b.w / need; } else { uh = b.h; uw = b.h * need; }
  return { uw, uh, hf: 2 * Math.atan((uw * shot.squeeze) / (2 * lens)), vf: 2 * Math.atan(uh / (2 * lens)), diag: Math.hypot(uw, uh) };
}
export function dofLimits(shot, lens, focus) {
  const o = optics(shot, lens);
  const c = o.diag / 1500, f = lens, N = shot.tstop * ((D.bodyById(shot.body) || {}).nx || 1), s = focus * 1000; // nx: a phone modelled at its 35 mm equivalent
  const H = (f * f) / (N * c) + f;
  const near = (s * (H - f)) / (H + s - 2 * f);
  const far = s < H ? (s * (H - f)) / (H - s) : Infinity;
  return { near: near / 1000, far: far / 1000, hyper: H / 1000 };
}

// ---------- which shot the timeline is working on ----------
// Looking through a shot, or having one selected. Selecting a person while a shot's timeline is open
// keeps that shot active (U.keepShot), so their walk can be timed against the camera move.
export const activeShot = () => lookShot() || (A.U.sel && A.U.sel.t === 'shot' ? selected() : A.U.sel && A.U.sel.t === 'prop' && A.U.keepShot ? find('shot', A.U.keepShot) || null : null);
export const shotTime = (shot) => { const a = activeShot(); return a && a.id === shot.id ? A.U.t : 0; };
export const poseOf = (shot) => SH.evalShot(shot, shotTime(shot));

// ---------- 3D helpers ----------
const helpers = new THREE.Group();
helpers.renderOrder = 900;
scene.add(helpers);
const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
function lines(points, color, opacity) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const l = new THREE.LineSegments(g, lineMat(color, opacity));
  l.renderOrder = 900; l.frustumCulled = false;
  return l;
}
function polyline(points, color, opacity) {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), lineMat(color, opacity));
  l.renderOrder = 900; l.frustumCulled = false;
  return l;
}
function camHelper(color, sel) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const c = [V(-1, 1, -1), V(1, 1, -1), V(1, -1, -1), V(-1, -1, -1)], O = V(0, 0, 0), pts = [];
  for (let i = 0; i < 4; i++) pts.push(O, c[i], c[i], c[(i + 1) % 4]);
  pts.push(V(-0.35, 1, -1), V(0, 1.3, -1), V(0, 1.3, -1), V(0.35, 1, -1)); // "up" tab
  const g = new THREE.Group();
  const fr = lines(pts, color, sel ? 1 : 0.75); g.add(fr);
  const q = [V(-1, 1, -1), V(1, 1, -1), V(1, -1, -1), V(-1, -1, -1)];
  const fp = lines([q[0], q[1], q[1], q[2], q[2], q[3], q[3], q[0], V(-0.08, 0, -1), V(0.08, 0, -1), V(0, -0.14, -1), V(0, 0.14, -1)], 0xffffff, 0.75); // plane of sharp focus
  fp.visible = sel; g.add(fp);
  return { g, fr, fp, len: sel ? 1.6 : 1.1 };
}
const unitBox = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
function circle(r, axis, seg = 40) {
  const pts = [];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const p = (a) => axis === 'y' ? new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r) : axis === 'x' ? new THREE.Vector3(0, Math.cos(a) * r, Math.sin(a) * r) : new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0);
    pts.push(p(a0), p(a1));
  }
  return pts;
}

export function rebuildHelpers() {
  for (const c of [...helpers.children]) { helpers.remove(c); c.traverse((o) => { if (o.geometry && o.geometry !== unitBox) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
  const { S, U } = A;
  helpers.visible = hasScan() && !cutView();
  const isSel = (t, id) => U.sel && U.sel.t === t && U.sel.id === id;
  camHelpers.clear(); ties.length = 0;
  for (const shot of S.shots) {
    if (shot.hidden) continue;
    const live = U.look === shot.id, sel = isSel('shot', shot.id), col = new THREE.Color(shot.color);
    if (U.look) continue; // through the lens only real kit shows, not other cameras' outlines
    { const ch = camHelper(col, sel); helpers.add(ch.g); camHelpers.set(shot.id, ch); }
    if (SH.moves(shot)) helpers.add(polyline(SH.pathPoints(shot), col, 0.9));
    if (sel && shot.aim.mode === 'target') helpers.add(lines(circle(0.12, 'y', 20).map((q) => q.add(V3(shot.aim.target))), 0xffffff, 0.9));
  }
  syncRigs(); updateRigs();
  syncProps();
  selWire = null;
  { // walks: the line a person follows on the floor, with a T mark where they stop
    const shotA = activeShot(), up = new THREE.Vector3(0, 0.03, 0);
    for (const pr of S.props) {
      if (pr.hidden) continue;
      const sel = isSel('prop', pr.id), cur = WK.walkFor(pr, shotA);
      for (const w of WK.walksOf(pr)) {
        const edit = U.tool === 'path' && U.pathEdit && U.pathEdit.walk === w.id;
        if (!(edit || sel || (w === cur && !U.look) || U.plan)) continue; // the plan shows every route, like a camera plot
        const col = new THREE.Color(pr.p.color || '#7cc4ff'), strong = edit || w === cur || (sel && !shotA);
        const path = WK.pathOf(w);
        if (path) {
          const pts = path.P.map((q) => new THREE.Vector3(q[0], q[1], q[2]).add(up));
          helpers.add(polyline(pts, col, strong ? 0.95 : 0.35));
          const n = pts.length, e = pts[n - 1], d = e.clone().sub(pts[Math.max(0, n - 4)]).setY(0); if (d.lengthSq() < 1e-6) d.set(0, 0, -1); d.normalize();
          const side = new THREE.Vector3(-d.z, 0, d.x);
          helpers.add(lines([e.clone().addScaledVector(side, -0.16), e.clone().addScaledVector(side, 0.16), e.clone(), e.clone().addScaledVector(d, -0.22)], 0xffffff, strong ? 0.95 : 0.4));
        }
        if (edit || sel) for (const q of w.pts) helpers.add(lines(circle(edit ? 0.09 : 0.06, 'y', 14).map((c) => c.add(new THREE.Vector3(q[0], q[1] + 0.03, q[2]))), edit ? 0xffffff : col, 0.95));
      }
    }
  }
  if (U.sel && !U.recording && !U.look) { // the tie between a follower and what it follows
    const tied = U.sel.t === 'prop' ? S.props.filter((x) => x.id === U.sel.id || (x.link && x.link.t === 'prop' && x.link.id === U.sel.id)) : S.props.filter((x) => x.link && x.link.t === 'shot' && x.link.id === U.sel.id);
    for (const pr of tied) {
      if (!pr.link || pr.hidden) continue;
      const l = polyline([new THREE.Vector3(), new THREE.Vector3()], 0xf9b86d, 0.95);
      helpers.add(l); ties.push({ pr, l });
    }
  }
  updateTies();
  if (U.sel && U.sel.t === 'prop' && !U.recording) {
    const pr = find('prop', U.sel.id), rt = pr && propRT.get(pr.id);
    if (rt) {
      const bb = rt.group.userData.bb, size = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
      const outer = new THREE.Group(); outer.position.fromArray(pr.pos); outer.rotation.y = rad(pr.rotY);
      const wire = new THREE.LineSegments(unitBox, lineMat(0xf9982e, 0.9)); wire.renderOrder = 900; wire.frustumCulled = false;
      wire.position.copy(c); wire.scale.set(Math.max(size.x, 0.02), Math.max(size.y, 0.02), Math.max(size.z, 0.02));
      outer.add(wire); helpers.add(outer);
      selWire = { outer, rt };
      outer.position.copy(rt.group.position); outer.rotation.y = rt.group.rotation.y;
    }
  }
  for (const m of S.measures) {
    const a = V3(m.a), b = V3(m.b);
    helpers.add(polyline([a, b], 0xffffff, 0.95));
    const t = 0.06;
    helpers.add(lines([a.clone().add(new THREE.Vector3(0, t, 0)), a.clone().add(new THREE.Vector3(0, -t, 0)), b.clone().add(new THREE.Vector3(0, t, 0)), b.clone().add(new THREE.Vector3(0, -t, 0))], 0xffffff, 0.95));
  }
  if (pendingA) helpers.add(lines(circle(0.08, 'y', 16).map((p) => p.add(pendingA)), 0xffffff, 1));
  invalidate();
}
// ---------- people and kit: real meshes in the scene, hidden behind splats that are in front ----------
const propRoot = new THREE.Group();
scene.add(propRoot);
const propRT = new Map();
function syncProps() {
  const seen = new Set();
  for (const pr of A.S.props) {
    seen.add(pr.id);
    const sig = pr.kind + JSON.stringify(pr.p);
    let rt = propRT.get(pr.id);
    if (!rt || rt.sig !== sig) {
      if (rt) { propRoot.remove(rt.group); rt.group.traverse((o) => o.geometry && o.geometry.dispose()); }
      rt = { group: buildProp(pr), sig, fit: null, at: '' };
      propRoot.add(rt.group); propRT.set(pr.id, rt);
    }
    rt.group.position.fromArray(pr.pos); rt.group.rotation.y = rad(pr.rotY); rt.group.visible = !pr.hidden;
    { // a lamp's beam outline shows by itself when the lamp is selected, and for every lamp in the Plan; never in the cut
      const picked = A.U.sel && A.U.sel.t === 'prop' && A.U.sel.id === pr.id, show = !cutView() && (picked || (!!A.U.plan && !A.U.look));
      rt.group.traverse((o) => { if (o.userData.guide) o.visible = show; });
    }
    rt.group.updateMatrixWorld(true);
    rt.walkKey = null;
  }
  for (const [id, rt] of propRT) if (!seen.has(id)) { propRoot.remove(rt.group); rt.group.traverse((o) => o.geometry && o.geometry.dispose()); propRT.delete(id); }
  propRoot.visible = hasScan();
  updatePeople();
}
const ties = [];
function updateTies() {
  for (const { pr, l } of ties) {
    const a = l.geometry.attributes.position, p = livePos(pr);
    const q = pr.link.t === 'shot' ? shotPos.get(pr.link.id) : (() => { const o = find('prop', pr.link.id); return o ? livePos(o).clone().add(new THREE.Vector3(0, 0.9, 0)) : null; })();
    if (!q) { l.visible = false; continue; }
    a.setXYZ(0, p.x, p.y + 0.9, p.z); a.setXYZ(1, q.x, q.y, q.z); a.needsUpdate = true;
  }
}
// Runs every frame: people and kit that walk, drive or follow something stand where the clock puts them.
let selWire = null;
export function updatePeople() {
  const U = A.U, shot = U.cutPlaying || U.recording ? lookShot() : activeShot(), t = shot ? U.t * shot.dur : 0;
  let any = false;
  for (const pr of A.S.props) {
    const rt = propRT.get(pr.id); if (!rt) continue;
    if (!pr.link && !(pr.walks && pr.walks.length)) { if (rt.walkKey === 'home') continue; }
    const ps = LK.propState(pr, shot, t, U.walkPrev), st = ps.st;
    const key = ps.home && !ps.walk ? 'home' : `${ps.x.toFixed(4)},${ps.y.toFixed(4)},${ps.z.toFixed(4)},${ps.rotY.toFixed(4)},${st ? st.phase.toFixed(3) + ',' + st.amt.toFixed(3) : ''}`;
    if (rt.walkKey === key) continue;
    rt.walkKey = key; rt.walking = !!ps.walk || !ps.home; any = true;
    if (ps.home && !ps.walk) { rt.group.position.fromArray(pr.pos); rt.group.rotation.y = rad(pr.rotY); }
    else { rt.group.position.set(ps.x, ps.y, ps.z); rt.group.rotation.y = ps.rotY; }
    animatePerson(rt.group, st);
    rt.group.updateMatrixWorld(true);
    if (selWire && selWire.rt === rt) { selWire.outer.position.copy(rt.group.position); selWire.outer.rotation.y = rt.group.rotation.y; }
  }
  if (any) { updateTies(); invalidate(); }
}
LK.sizeOf.fn = (id) => { const rt = propRT.get(id); return rt ? rt.group.userData.size.y : null; };
// What sits under the pointer: a person, a piece of kit or a camera rig, whichever is nearest. The scan is not asked here.
const pickRay = new THREE.Raycaster();
const shownAll = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
export function pickItem(clientX, clientY) {
  if (!hasScan() || cutView()) return null;
  const r = canvas.getBoundingClientRect();
  cam.updateMatrixWorld();
  pickRay.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), cam);
  pickRay.near = 0.03; pickRay.far = 3000;
  let best = null;
  const test = (t, id, group) => {
    if (!group || !shownAll(group)) return;
    let hits = [];
    try { hits = pickRay.intersectObject(group, true); } catch { return; }
    for (const hit of hits) {
      if (!hit.object.isMesh || hit.object.userData.guide || !shownAll(hit.object)) continue;
      if (!best || hit.distance < best.distance) best = { t, id, distance: hit.distance, point: hit.point.clone() };
      break;
    }
  };
  for (const [id, rt] of propRT) test('prop', id, rt.group);
  for (const [id, rt] of rigRT) if (id !== A.U.look) test('shot', id, rt.rig.group);
  return best;
}
export const livePos = (pr) => { const rt = propRT.get(pr.id); return rt ? rt.group.position : V3(pr.pos); };
export const onWalk = (pr) => { const rt = propRT.get(pr.id); return !!(rt && rt.walking); };
export function propSize(id) { const rt = propRT.get(id); return rt ? rt.group.userData.size : null; }
export function invalidateProp(id) { const rt = propRT.get(id); if (rt) rt.sig = ''; }
// How many sampled scan points sit inside the solid parts of an item, floor excluded.
// A handful or more means it is pushing into a wall, a machine or the ceiling.
const _inv = new THREE.Matrix4(), _p = new THREE.Vector3();
function fitOfGroup(group, floorY) {
  const parts = [];
  group.updateMatrixWorld(true);
  group.traverse((o) => { if (o.isMesh && o.visible && !o.userData.guide) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); parts.push({ inv: new THREE.Matrix4().copy(o.matrixWorld).invert(), bb: o.geometry.boundingBox.clone().expandByScalar(0.015) }); } });
  const wb = new THREE.Box3().setFromObject(group);
  let n = 0;
  const ok = VWX.forSamplesIn(wb.min.x, wb.max.x, wb.min.z, wb.max.z, (x, y, z) => {
    if (y < floorY || y > wb.max.y) return;
    for (const part of parts) { _p.set(x, y, z).applyMatrix4(part.inv); if (part.bb.containsPoint(_p)) { n++; return; } }
  });
  return ok ? { n, clear: n < 4 } : null;
}
export function fitCheck(pr) {
  const rt = propRT.get(pr.id); if (!rt) return null;
  const at = pr.pos.join() + pr.rotY + rt.sig;
  if (rt.at === at && rt.fit) return rt.fit;
  // measured where the item was placed, not part-way along a walk
  const g = rt.group, keepP = g.position.clone(), keepR = g.rotation.y;
  g.position.fromArray(pr.pos); g.rotation.y = rad(pr.rotY);
  rt.at = at; rt.fit = fitOfGroup(g, pr.pos[1] + 0.12);
  g.position.copy(keepP); g.rotation.y = keepR; g.updateMatrixWorld(true);
  return rt.fit;
}
// ---------- camera rigs: the kit each shot's camera is mounted on ----------
const camHelpers = new Map();
const rigRoot = new THREE.Group();
scene.add(rigRoot);
const rigRT = new Map();
const shotPos = new Map();
function syncRigs() {
  const seen = new Set();
  for (const shot of A.S.shots) {
    seen.add(shot.id);
    const sig = SH.rigSig(shot);
    let rt = rigRT.get(shot.id);
    if (!rt || rt.sig !== sig || rt.shot !== shot) {
      if (rt) { rigRoot.remove(rt.rig.group); rt.rig.group.traverse((o) => o.geometry && o.geometry.dispose()); }
      rt = { rig: SH.buildRig(shot), sig, shot, fit: null, at: '' };
      rigRoot.add(rt.rig.group); rigRT.set(shot.id, rt);
    }
  }
  for (const [id, rt] of rigRT) if (!seen.has(id)) { rigRoot.remove(rt.rig.group); rt.rig.group.traverse((o) => o.geometry && o.geometry.dispose()); rigRT.delete(id); shotPos.delete(id); }
  rigRoot.visible = hasScan();
}
// Runs every frame: puts each rig, its camera and the frustum outline where the timeline says.
export function updateRigs() {
  for (const shot of A.S.shots) {
    const rt = rigRT.get(shot.id); if (!rt) continue;
    const pose = poseOf(shot), live = A.U.look === shot.id;
    // Through a lens and in the cut, the other cameras are out of the way unless Show other cameras is on (one setting for both).
    rt.rig.group.visible = !shot.hidden && (live || !(cutView() || A.U.look) || !!A.S.cut.rigs);
    rt.rig.update(pose, live || shot.rig.type === 'free' || (shot.rig.type === 'mount' && !SH.MOUNTS[shot.rig.p.kind]), pose.t); // a mount of a known kind draws its hardware and camera
    shotPos.set(shot.id, pose.pos);
    const ch = camHelpers.get(shot.id);
    if (ch) {
      const o = optics(shot, pose.lens);
      ch.g.position.copy(pose.pos); ch.g.quaternion.copy(pose.quat);
      ch.fr.scale.set(Math.tan(o.hf / 2) * ch.len, Math.tan(o.vf / 2) * ch.len, ch.len);
      ch.fp.scale.set(Math.tan(o.hf / 2) * pose.focus, Math.tan(o.vf / 2) * pose.focus, pose.focus);
    }
  }
}
export const shotPosition = (id) => shotPos.get(id);
export const rigShown = (id) => { const rt = rigRT.get(id); return !!(rt && rt.rig.group.visible); };
export function rigFit(shot) {
  const rt = rigRT.get(shot.id); if (!rt || shot.rig.type === 'free' || shot.rig.type === 'mount') return null;
  const carried = SH.isFree(shot), pose = carried ? poseOf(shot) : null;
  const at = shot.rig.pos.join() + shot.rig.rotY + rt.sig + A.U.t.toFixed(2) + (pose ? pose.pos.toArray().map((v) => v.toFixed(2)).join() : '');
  if (rt.at === at && rt.fit) return rt.fit;
  rt.fit = fitOfRig(shot, rt); rt.at = at;
  return rt.fit;
}
function fitOfRig(shot, rt) {
  const vis = []; rt.rig.group.traverse((o) => { if (!o.visible) { vis.push(o); o.visible = true; } }); // measured whole, even when you are looking through it
  const floor = SH.isFree(shot) ? (shot.rig.type === 'drone' ? -1e6 : (rt.rig.floorY == null ? -1e6 : rt.rig.floorY + 0.14)) : shot.rig.pos[1] + 0.14;
  const f = fitOfGroup(rt.rig.group, floor);
  for (const o of vis) o.visible = false;
  return f;
}
// Run the whole move and report the first moment the rig, its camera or its operator runs into the scan.
export function moveCheck(shot, steps) {
  const rt = rigRT.get(shot.id); if (!rt || shot.rig.type === 'free' || shot.rig.type === 'mount' || !hasScan()) return null;
  const n = steps || Math.min(48, Math.max(8, Math.ceil(shot.dur * 6)));
  let hit = null;
  for (let i = 0; i <= n && !hit; i++) {
    const pose = SH.evalShot(shot, i / n); rt.rig.update(pose, false, pose.t);
    const f = fitOfRig(shot, rt); if (!f) { hit = { unknown: true }; break; }
    if (!f.clear) hit = { t: pose.t, n: f.n };
  }
  const now = poseOf(shot); rt.rig.update(now, A.U.look === shot.id, now.t); rt.at = '';
  return hit ? (hit.unknown ? null : { clear: false, t: hit.t }) : { clear: true };
}
let pendingA = null;
export const setPendingA = (p) => { pendingA = p; rebuildHelpers(); };
export const getPendingA = () => pendingA;

// ---------- push the ceiling cut into the splat pass ----------
export function syncFx() {
  const roof = VWX.roofCut(); // one roof cut for the Scene and the Plan (viewer.js)
  fx.setLook({ clipOn: roof != null, clipY: roof ?? 0 }); // exposure is in the final picture now (grade.js), with the rest of the colour
  touchSplats();
}

// ---------- labels ----------
const labRoot = $('#labels');
const labEls = new Map();
export const labelHooks = { click: () => {}, dbl: () => {} };
export const visibleLabels = () => [...labEls.values()].filter((el) => el.style.display !== 'none').map((el) => ({ x: el._x, y: el._y, w: el.offsetWidth, h: el.offsetHeight, text: el._text, color: el._w.dim ? '#14171a' : el._w.color, ink: el._w.dim ? '#ece8df' : '#0b0d0f' }));
const _v = new THREE.Vector3();
export function updateLabels() {
  const { S, U } = A;
  const want = new Map();
  const on = hasScan() && !cutView();
  if (U.labels && on) {
    for (const s of S.shots) if (!s.hidden && !U.look) { const sp = shotPos.get(s.id); if (sp) want.set('shot:' + s.id, { t: 'shot', id: s.id, pos: sp.toArray(), text: s.name, color: s.color, dy: -26 }); }
    for (const pr of S.props) { if (pr.hidden) continue; const sz = propSize(pr.id); const person = catEntry(pr.kind).isPerson; const lp = livePos(pr); want.set('prop:' + pr.id, { t: 'prop', id: pr.id, pos: [lp.x, lp.y + (sz ? sz.y : 1) + 0.12, lp.z], text: pr.name, color: person ? pr.p.color : '#ffd166', dim: !person, dy: -22 }); }
    for (const n of S.notes) want.set('note:' + n.id, { t: 'note', id: n.id, pos: n.pos, text: n.title || 'Note', color: D.catById(n.cat).color, pin: true });
  }
  for (const m of on ? S.measures : []) {
    const a = V3(m.a), b = V3(m.b);
    want.set('measure:' + m.id, { t: 'measure', id: m.id, pos: a.clone().lerp(b, 0.5).toArray(), text: fmtLen(a.distanceTo(b)), dim: true, dy: -10, center: true });
  }
  for (const [k, el] of labEls) if (!want.has(k)) { el.remove(); labEls.delete(k); }
  for (const [k, w] of want) {
    let el = labEls.get(k);
    if (!el) {
      el = h('div', { class: 'lab', onclick: (e) => { e.stopPropagation(); labelHooks.click(el._w); }, ondblclick: (e) => { e.stopPropagation(); labelHooks.dbl(el._w); } });
      labRoot.append(el); labEls.set(k, el);
    }
    el._w = w;
    if (el._text !== w.text) { el.textContent = w.text; el._text = w.text; }
    const sel = U.sel && U.sel.t === w.t && U.sel.id === w.id;
    const cls = 'lab' + (w.pin ? ' pin' : '') + (w.dim ? ' dim' : '') + (sel ? ' sel' : '') + (w.ghost ? ' ghost' : '');
    if (el.className !== cls) el.className = cls;
    if (!w.dim) { el.style.background = w.color; el.style.setProperty('--c', w.color); }
    _v.fromArray(w.pos).project(cam);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { el.style.display = 'none'; continue; }
    el.style.display = '';
    const x = (_v.x * 0.5 + 0.5) * view.w, y = (-_v.y * 0.5 + 0.5) * view.h;
    const ox = w.center ? -el.offsetWidth / 2 : w.pin ? 0 : -el.offsetWidth / 2;
    const oy = w.pin ? -el.offsetHeight - 10 : (w.dy || 0);
    el._x = x + ox; el._y = y + oy;
    el.style.transform = `translate(${Math.round(x + ox)}px, ${Math.round(y + oy)}px)`;
  }
}

// ---------- gizmo ----------
// Arrows to move the selected thing and a ring round them to turn it, shown together: there is no mode to switch.
// The ring is drawn bigger than the arrows reach, so a press can only ever land on one of them.
export const tc = new TransformControls(cam, canvas);
tc.setSize(0.85);
const tr = new TransformControls(cam, canvas);
tr.setSize(1.5); tr.setMode('rotate'); tr.showE = false; tr.showXYZE = false;
const TCS = [tc, tr];
for (const c of TCS) { const hp = c.getHelper(); hp.traverse((o) => { o.renderOrder = 950; }); scene.add(hp); }
const handle = new THREE.Object3D();
scene.add(handle);
export const gizmoHooks = { changed: () => {} };
let gizmoFor = null, gizmoOn = true;
const benched = new Set(); // the handle not pressed sits the press out, so one press never drags both

export function setupGizmo() {
  const { U } = A;
  const it = selected();
  // Redrawn mid-drag for the same item: the arrow or ring being dragged stays held. A hovered one is found again by the
  // next move, or by gizmoAt() at the next press.
  const was = gizmoFor, held = TCS.map((c) => (c.dragging ? c.axis : null));
  for (const c of TCS) c.detach();
  gizmoFor = null;
  tr.showX = tr.showZ = false; tr.showY = true;
  if (!it || !U.sel || !gizmoOn || !hasScan() || cutView()) { invalidate(); return; }
  const t = U.sel.t;
  handle.scale.set(1, 1, 1); handle.quaternion.identity();
  let ring = true;
  if (t === 'shot') {
    if (U.look === it.id) return invalidate();
    if (SH.isFree(it)) { // the camera itself: moving it edits the position at the playhead, its rings pan and tilt it
      const pose = poseOf(it);
      handle.position.copy(pose.pos); handle.quaternion.copy(pose.quat);
      ring = it.aim.mode !== 'target'; tr.showX = true; // an aim locked on something decides where it points
    } else { handle.position.fromArray(it.rig.pos); handle.rotation.set(0, rad(it.rig.rotY), 0); } // the rig: place it on the floor and turn it
  } else if (t === 'prop') {
    if (onWalk(it) || U.tool === 'path') return invalidate(); // mid-walk the path decides where they are
    handle.position.fromArray(it.pos); handle.rotation.set(0, rad(it.rotY), 0);
  } else if (t === 'note') { handle.position.fromArray(it.pos); ring = false; }
  else return invalidate();
  handle.updateMatrixWorld(true);
  tc.setSpace('world'); tr.setSpace('local');
  tc.attach(handle); if (ring) tr.attach(handle);
  gizmoFor = { t, id: it.id };
  if (was && was.t === t && was.id === it.id) TCS.forEach((c, i) => { if (held[i] != null && c.dragging && c.object) c.axis = held[i]; });
  invalidate();
}

// Slid along the floor, a thing rides it: up a ramp, onto a step. Its height off the floor when the drag began (given
// with the up arrow, or a box on a table) is kept as it goes. There is no way to drag things through the floor.
let ride = null;
const rideFrom = (p) => { const g = VWX.floorAt(p.x, p.z, p.y + 0.7); return { y: g == null ? p.y : g, lift: g == null ? 0 : Math.max(0, p.y - g) }; };
function rideFloor() {
  const p = handle.position;
  if (!ride) ride = rideFrom(p);
  const g = VWX.floorAt(p.x, p.z, ride.y + 0.7);
  if (g != null) ride.y = g;
  p.y = ride.y + ride.lift;
}
function gizmoChanged(c) {
  const it = gizmoFor && find(gizmoFor.t, gizmoFor.id);
  if (!it) return;
  const turn = c === tr, slide = !turn && !!c.axis && !c.axis.includes('Y');
  if (gizmoFor.t === 'shot') {
    const t = shotTime(it) * it.dur;
    if (SH.isFree(it)) {
      const un = it.follow && SH.ext.uncarry ? SH.ext.uncarry(it, t, handle.position) : null;
      if (!turn) SH.setChan(it, 'pos', t, (un ? un.pos : handle.position).toArray());
      else { const e = new THREE.Euler().setFromQuaternion(handle.quaternion, 'YXZ'); SH.setChan(it, 'pan', t, SH.nearAngle(-deg(e.y - (un ? un.dyaw : 0)), SH.chan(it, 'pan', t))); SH.setChan(it, 'tilt', t, deg(e.x)); }
    } else {
      if (slide) rideFloor();
      it.rig.pos = handle.position.toArray();
      it.rig.rotY = deg(new THREE.Euler().setFromQuaternion(handle.quaternion, 'YXZ').y);
    }
  } else if (gizmoFor.t === 'prop') {
    if (slide) rideFloor();
    it.pos = handle.position.toArray();
    it.rotY = deg(new THREE.Euler().setFromQuaternion(handle.quaternion, 'YXZ').y);
  } else if (gizmoFor.t === 'note') {
    it.pos = handle.position.toArray();
  }
  rebuildHelpers();
  gizmoHooks.changed();
}
for (const c of TCS) {
  c.addEventListener('change', invalidate);
  c.addEventListener('objectChange', () => gizmoChanged(c));
  c.addEventListener('dragging-changed', (e) => { ride = e.value ? rideFrom(handle.position) : null; if (!e.value) { commit(); gizmoHooks.changed(true); } });
}
const unbench = () => setTimeout(() => { for (const c of benched) c.enabled = gizmoOn; benched.clear(); }, 0);
window.addEventListener('pointerup', unbench, true);
window.addEventListener('pointercancel', unbench, true);
export const gizmoBusy = () => gizmoOn && TCS.some((c) => c.dragging || c.axis != null);
// A free camera's gizmo goes where the camera is at the playhead: moving the playhead, playing, or a Pan or a
// position typed in the timeline moves the camera without redrawing the gizmo. Not mid-drag: the drag moves it then.
export function syncGizmo() {
  if (TCS.some((c) => c.dragging) || !gizmoFor || gizmoFor.t !== 'shot' || !tc.object) return;
  const it = find('shot', gizmoFor.id); if (!it || !SH.isFree(it) || A.U.look === it.id) return;
  const p = poseOf(it); if (handle.position.equals(p.pos) && handle.quaternion.equals(p.quat)) return;
  handle.position.copy(p.pos); handle.quaternion.copy(p.quat); handle.updateMatrixWorld(true); invalidate();
}
// Whether a press lands on the gizmo, tested at the press itself: the box the press has just applied may have moved
// the gizmo, or redrawn it and dropped the arrow the pointer was resting on. The arrows are asked first.
export function gizmoAt(e) {
  const live = TCS.filter((c) => c.enabled && c.object);
  if (!gizmoOn || !live.length) return false;
  if (live.some((c) => c.dragging)) return true;
  if (e.button > 0) return false; // the gizmo drags with the left button only: a right or middle drag over it pans the view
  syncGizmo();
  const r = canvas.getBoundingClientRect(), at = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button: e.button };
  let hit = null;
  for (const c of live) {
    if (hit) { c.axis = null; continue; }
    c.getHelper().updateMatrixWorld(true);
    c.pointerHover(at);
    // The plane the drag slides on is built for the arrow found: a touch has no hover before it to build it.
    if (c.axis != null) { hit = c; c.getHelper().updateMatrixWorld(true); }
  }
  if (hit) for (const c of live) if (c !== hit) { c.enabled = false; benched.add(c); }
  return !!hit;
}
export function setGizmoEnabled(on) { gizmoOn = on; benched.clear(); for (const c of TCS) c.enabled = on; if (on) setupGizmo(); else { for (const c of TCS) c.detach(); invalidate(); } }

// ---------- frame gate ----------
// One guide choice per shot. Older projects named them center, phi and diagonal; a shot with none takes the old
// Frame guides setting of this browser (thirds unless it was turned off).
export const GUIDES = [{ v: 'off', name: 'Off' }, { v: 'thirds', name: 'Thirds' }, { v: 'centre', name: 'Centre' }, { v: 'golden', name: 'Golden' }, { v: 'diagonals', name: 'Diagonals' }];
const GUIDE_WAS = { center: 'centre', phi: 'golden', diagonal: 'diagonals' };
export const guideOf = (shot) => { const g = shot && shot.guide; return GUIDE_WAS[g] || (GUIDES.some((x) => x.v === g) ? g : A.U.guides === false ? 'off' : 'thirds'); };
// A shot tagged as a fisheye is drawn bent unless it says otherwise (shot.fisheye).
export const fisheyeOf = (shot) => (shot.fisheye != null ? !!shot.fisheye : (shot.tech || []).includes('fisheye-lens'));
const gateEl = $('#gate'), frameEl = $('#frame');
const masks = [...gateEl.querySelectorAll('.mask')];
let liveLens = 35, liveFocus = 4;
export const getLiveLens = () => liveLens;
export const getLiveFocus = () => liveFocus;
export function applyView() {
  const { U } = A;
  const shot = lookShot();
  if (!shot) {
    gateEl.hidden = true; view.gate = null;
    if (!U.plan) cam.fov = U.fov;
    spark.apertureAngle = 0;
    return;
  }
  // The view always shows what the timeline says. Navigation is absorbed into the channels first.
  const pose = SH.evalShot(shot, U.t);
  liveLens = pose.lens; liveFocus = pose.focus;
  cam.position.copy(pose.pos); cam.quaternion.copy(pose.quat);
  if (U.playing || U.cutPlaying || U.recording) { // the operator's body, only while the shot runs: editing stays rock steady
    const k = SH.shakeAt(shot, pose.t);
    if (k) { cam.quaternion.multiply(_shakeQ.setFromEuler(_shakeE.set(rad(k.pitch), rad(k.yaw), rad(k.roll), 'YXZ'))); cam.position.y += k.bob; }
  }
  const o = optics(shot, pose.lens);
  const availW = view.w - 48, availH = view.h - 48;
  let gw = availW, gh = gw / shot.aspect;
  if (gh > availH) { gh = availH; gw = gh * shot.aspect; }
  // Gate stays centred on the optical axis; reserve room for the timeline by shrinking, not shifting.
  const gx = (view.w - gw) / 2, gy = (view.h - gh) / 2;
  cam.fov = deg(2 * Math.atan(Math.tan(o.vf / 2) * (view.h / gh)));
  view.gate = { x: gx, y: gy, w: gw, h: gh };
  gateEl.hidden = false;
  const g = guideOf(shot);
  gateEl.classList.toggle('noguides', g === 'off' || cutView());
  if (frameEl.dataset.g !== g) frameEl.dataset.g = g;
  Object.assign(frameEl.style, { left: gx + 'px', top: gy + 'px', width: gw + 'px', height: gh + 'px' });
  Object.assign(masks[0].style, { left: 0, top: 0, width: '100%', height: gy + 'px' });
  Object.assign(masks[1].style, { left: 0, top: gy + gh + 'px', width: '100%', bottom: 0 });
  Object.assign(masks[2].style, { left: 0, top: gy + 'px', width: gx + 'px', height: gh + 'px' });
  Object.assign(masks[3].style, { left: gx + gw + 'px', top: gy + 'px', right: 0, height: gh + 'px' });
  if (shot.dof && U.dofPreview) {
    spark.focalDistance = pose.focus;
    spark.apertureAngle = 2 * Math.atan(((pose.lens / shot.tstop) / 1000 / 2) / Math.max(0.05, pose.focus));
  } else spark.apertureAngle = 0;
}
const _shakeQ = new THREE.Quaternion(), _shakeE = new THREE.Euler();
export function tiltPanRoll(quat) {
  const e = new THREE.Euler().setFromQuaternion(Q4(quat), 'YXZ');
  return { pan: ((-deg(e.y) % 360) + 360) % 360, tilt: deg(e.x), roll: deg(e.z) };
}
