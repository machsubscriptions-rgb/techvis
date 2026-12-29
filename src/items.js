// Shots, people and kit, notes and measurements: maths, 3D helpers, labels, gizmo.
import * as THREE from 'three';
import { A, $, h, V3, Q4, deg, rad, clamp, commit, fmtLen } from './core.js';
import * as D from './data.js';
import { scene, cam, canvas, view, fx, spark, invalidate, touchSplats, RT } from './viewer.js';
const hasScan = () => RT.size > 0;
import { buildProp, catEntry, animatePerson, eyeHeight } from './props.js';
import { createGizmo, AXIS_COLOR } from './gizmo.js';
import * as MS from './measure.js';
import * as NR from './nearest.js';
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
const UPV = new THREE.Vector3(0, 1, 0);
const helpers = new THREE.Group();
helpers.renderOrder = 900;
scene.add(helpers);
// One material for each colour, kept: throwing the last one away threw the compiled shader away with it, and the next line
// drawn waited for the graphics card to compile it again.
const lineMats = new Map();
const lineMat = (color, opacity = 1) => { const c = new THREE.Color(color), k = c.getHex() + '|' + opacity; let m = lineMats.get(k); if (!m) lineMats.set(k, m = new THREE.LineBasicMaterial({ color: c, transparent: true, opacity, depthTest: false, depthWrite: false })); return m; };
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
  for (const c of [...helpers.children]) { helpers.remove(c); c.traverse((o) => { if (o.geometry && o.geometry !== unitBox) o.geometry.dispose(); }); }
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
      rt = { group: buildProp(pr), sig, fit: null, at: '', size: (pr.p && pr.p.scale) || 1 };
      propRoot.add(rt.group); propRT.set(pr.id, rt);
    }
    rt.group.position.fromArray(pr.pos); rt.group.rotation.y = rad(pr.rotY); rt.group.scale.setScalar(1); rt.group.visible = !pr.hidden;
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
// One shot's picture drawn on the side (viewer.js sidePicture): people, kit and rigs stand where its first frame has them,
// with no outline, guide or handle in sight, while fn draws; then everything is put back. The screen is not drawn meanwhile.
export function asPictured(shot, fn) {
  const U = A.U, keep = { look: U.look, t: U.t, walkPrev: U.walkPrev, playing: U.playing }, off = [];
  const hide = (o) => { if (o && o.visible) { o.visible = false; off.push(o); } };
  try {
    U.look = shot.id; U.t = 0; U.walkPrev = null; U.playing = false;
    hide(helpers); hide(measRoot); for (const o of gizmoParts()) hide(o);
    for (const rt of propRT.values()) if (rt.group.visible) rt.group.traverse((o) => { if (o.userData.guide) hide(o); });
    updateRigs(); updatePeople();
    return fn();
  } finally { Object.assign(U, keep); for (const o of off) o.visible = true; updateRigs(); updatePeople(); }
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

// ---------- measurements in the view ----------
// Lines as thick on the screen near and far, with a dot at each point. The one selected, or being made, is orange and
// shows its legs along the floor and up. They are placed every frame: an end can be on someone who is walking.
MS.where.fn = (t, id) => { if (t === 'shot') { const p = shotPos.get(id); return p ? { pos: p, rotY: 0 } : null; } const pr = find('prop', id), rt = pr && propRT.get(id); return rt ? { pos: rt.group.position, rotY: deg(rt.group.rotation.y) } : null; };
export const bodyOf = (t, id) => { const rt = t === 'shot' ? rigRT.get(id) : propRT.get(id); return rt ? (t === 'shot' ? rt.rig.group : rt.group) : null; };
// The middle of one of them, for measuring: a camera's lens, a person's eyes, else the middle of the thing.
export function middleOf(t, id) {
  if (t === 'shot') { const p = shotPos.get(id); return p ? p.clone() : null; }
  const pr = find('prop', id), rt = pr && propRT.get(id); if (!rt) return null; const g = rt.group, bb = g.userData.bb;
  if (catEntry(pr.kind).isPerson) return g.position.clone().add(new THREE.Vector3(0, eyeHeight(pr.p), 0));
  return (bb && !bb.isEmpty() ? bb.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0.5, 0)).applyQuaternion(g.quaternion).add(g.position);
}
MS.shape.near = (a, b) => { const p = bodyOf(a.t, a.id), q = bodyOf(b.t, b.id); return p && q ? NR.between(p, q) : null; };
MS.shape.mid = middleOf;
MS.shape.name = (t, id) => (find(t, id) || {}).name || '';
export const measuring = { pts: [], hover: null, over: null, kind: 'line', words: '' }; // the one being made (main.js); over: in Object to object, what the pointer is on
export const measShow = { on: true };
const measRoot = new THREE.Group(); scene.add(measRoot);
const measBar = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), measDot = new THREE.SphereGeometry(1, 14, 10), measMats = new Map(), measPool = { bar: [], dot: [] };
const measMat = (c, o) => { const k = c + '|' + o; let m = measMats.get(k); if (!m) measMats.set(k, m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthTest: false, depthWrite: false, toneMapped: false })); return m; };
const measUsed = { bar: 0, dot: 0 }, _ma = new THREE.Vector3(), _mb = new THREE.Vector3();
function measPart(kind, color, opacity, order) {
  const list = measPool[kind]; let o = list[measUsed[kind]]; if (!o) { o = new THREE.Mesh(kind === 'bar' ? measBar : measDot, measMat(color, opacity)); o.frustumCulled = false; measRoot.add(o); list.push(o); }
  measUsed[kind]++; o.visible = true; o.material = measMat(color, opacity); o.renderOrder = order; return o;
}
const pxAt = (p) => (2 * Math.tan(rad(cam.fov) / 2) * Math.max(0.15, _ma.copy(p).sub(cam.position).dot(_mb.set(0, 0, -1).applyQuaternion(cam.quaternion)))) / view.h; // how big a pixel is, that far away
function measLine(a, b, color, px, opacity = 1) {
  const d = b.clone().sub(a), l = d.length(); if (l < 1e-4) return;
  const o = measPart('bar', color, opacity, 940), n = d.clone().divideScalar(l), k = clamp(_ma.copy(cam.position).sub(a).dot(n), 0, l), r = (pxAt(a.clone().addScaledVector(n, k).lerp(a.clone().lerp(b, 0.5), 0.35)) * px) / 2;
  o.position.copy(a).lerp(b, 0.5); o.quaternion.setFromUnitVectors(UPV, n); o.scale.set(r, l, r);
}
function measPoint(p, color, px) { const s = pxAt(p) / 2, o = measPart('dot', 0x14181c, 0.9, 941); o.position.copy(p); o.scale.setScalar(s * (px + 4)); const i = measPart('dot', color, 1, 942); i.position.copy(p); i.scale.setScalar(s * px); }
const measLabels = []; // what updateLabels writes beside them this frame
const MEAS = 0xf4f6f7, MEAS_ON = 0xf9982e;
function drawMeasure(pts, kind, closed, on, id, words) {
  const r = MS.readPts(pts, kind, closed), col = on ? MEAS_ON : MEAS, lab = (key, p, text, o = {}) => measLabels.push({ key: `measure:${id}${key}`, t: 'measure', id, pos: p, text, dim: true, center: true, ...o });
  for (let i = 1; i < pts.length; i++) measLine(pts[i - 1], pts[i], col, on ? 3.2 : 2.2);
  if (r.closed) measLine(pts[pts.length - 1], pts[0], col, on ? 3.2 : 2.2);
  for (const p of pts) measPoint(p, col, on ? 9 : 6);
  const mid = (a, b) => a.clone().lerp(b, 0.5);
  if (kind === 'path') {
    if (on && r.legs.length > 1) for (let i = 1; i < pts.length; i++) lab(':' + i, mid(pts[i - 1], pts[i]), fmtLen(r.legs[i - 1]), { small: true });
    if (on && r.closed) lab(':' + pts.length, mid(pts[0], pts[pts.length - 1]), fmtLen(r.legs[r.legs.length - 1]), { small: true });
    const c = r.closed ? pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length) : r.legs.length > 1 ? pts[pts.length - 1] : mid(pts[0], pts[1]);
    lab('', c, words || (r.closed ? `${MS.fmtArea(r.area)}` : r.legs.length > 1 ? `${fmtLen(r.total)} in all` : fmtLen(r.total)), { dy: r.closed || r.legs.length < 2 ? -10 : -40, on });
  } else {
    const [a, b] = pts, c0 = mid(a, b); lab('', c0, words || MS.headline(r), { dy: Math.hypot(r.level, r.rise) / pxAt(c0) < 110 ? -36 : -12, on }); // over a short line, not on it
    if (on && kind !== 'height' && r.level > 0.06 && Math.abs(r.rise) > 0.06) { // the way there along the floor, and the climb
      const c = new THREE.Vector3(a.y < b.y ? b.x : a.x, Math.min(a.y, b.y), a.y < b.y ? b.z : a.z), low = a.y < b.y ? a : b, high = a.y < b.y ? b : a;
      measLine(low, c, MEAS, 1.4, 0.75); measLine(c, high, 0x3b8cf5, 1.6, 0.95); lab(':l', mid(low, c), `${fmtLen(r.level)} along`, { small: true }); lab(':r', mid(c, high), `${fmtLen(Math.abs(r.rise))} up`, { small: true });
    }
  }
}
// Object to object: a box round the one it is measured from, and round the one under the pointer.
const measBox = [0, 1].map(() => { const l = new THREE.LineSegments(unitBox, lineMat(MEAS_ON, 0.95)); l.renderOrder = 939; l.frustumCulled = false; l.visible = false; measRoot.add(l); return l; });
function boxRound(l, o) {
  const g = o && bodyOf(o.t, o.id); l.visible = !!g; if (!g) return;
  const bb = g.userData.bb; if (bb && !bb.isEmpty()) { bb.getSize(l.scale); bb.getCenter(l.position).applyQuaternion(g.quaternion).add(g.position); l.quaternion.copy(g.quaternion); }
  else { NR.boxOf(g, _mbb); _mbb.getSize(l.scale); _mbb.getCenter(l.position); l.quaternion.identity(); }
  l.scale.addScalar(0.06);
}
const _mbb = new THREE.Box3();
function drawGap(M) {
  const a = M.on[0], b = M.over, pts = a && b && !MS.same(a, b) ? MS.gapPts(a, b, M.by) : null; boxRound(measBox[0], a); boxRound(measBox[1], b && !MS.same(a, b) ? b : null);
  if (pts) { drawMeasure(pts, 'gap', false, true, 'new'); return; }
  const o = a || b, p = o && middleOf(o.t, o.id); if (!p) return; measPoint(p, MEAS_ON, 9); measLabels.push({ key: 'measure:new', t: 'measure', id: 'new', pos: p, text: `${a ? 'From ' : ''}${MS.shape.name(o.t, o.id)}`, dim: true, center: true, dy: -38 });
}
export function updateMeasures() {
  const { S, U } = A, live = hasScan() && !cutView(), M = measuring, making = live && U.tool === 'measure' && (M.pts.length || M.hover);
  measUsed.bar = measUsed.dot = 0; measLabels.length = 0; measRoot.visible = live && (measShow.on || U.tool === 'measure') && (S.measures.length > 0 || !!making);
  for (const l of measBox) l.visible = false;
  if (measRoot.visible) {
    for (const m of S.measures) { const on = !!U.sel && U.sel.t === 'measure' && U.sel.id === m.id; if (m.hidden && !on) continue; drawMeasure(MS.ptsOf(m), MS.kindOf(m), !!m.closed, on, m.id); }
    if (making && M.kind === 'gap') drawGap(M);
    else if (making) { const pts = M.hover && !(M.kind === 'height' && M.pts.length) ? [...M.pts, M.hover] : M.pts; if (pts.length > 1) drawMeasure(pts, M.kind, false, true, 'new'); else { measPoint(pts[0], MEAS_ON, 9); if (M.words) measLabels.push({ key: 'measure:new', t: 'measure', id: 'new', pos: pts[0], text: M.words, dim: true, center: true, dy: -38 }); } }
  }
  for (const k of ['bar', 'dot']) for (let i = measUsed[k]; i < measPool[k].length; i++) measPool[k][i].visible = false;
}
// The end of the selected measurement under the pointer, if any: { m, i } with i its place among the points.
export function measEndAt(clientX, clientY, reach = 14) {
  if (!A.U.sel || A.U.sel.t !== 'measure' || !measRoot.visible) return null; const m = selected(); if (!m) return null;
  const q = canvas.getBoundingClientRect(); let best = null, bd = reach;
  MS.ptsOf(m).forEach((p, i) => { _ma.copy(p).project(cam); if (_ma.z > 1 || _ma.z < -1) return; const d = Math.hypot(q.left + (_ma.x * 0.5 + 0.5) * q.width - clientX, q.top + (-_ma.y * 0.5 + 0.5) * q.height - clientY); if (d < bd) { bd = d; best = { m, i }; } });
  return best;
}

// ---------- push the ceiling cut into the splat pass ----------
export function syncFx() {
  const roof = VWX.roofCut(); // one roof cut for the Scene and the Plan (viewer.js)
  fx.setLook({ clipOn: roof != null, clipY: roof ?? 0 }); // exposure is in the final picture now (grade.js), with the rest of the colour
  touchSplats();
}

// ---------- labels ----------
const labRoot = $('#labels');
const labEls = new Map();
export const labelHooks = { click: () => {}, dbl: () => {}, over: () => {} };
// Where each one is and how big, read only when a picture of the view wants them drawn into it (the floor plan).
export const visibleLabels = () => [...labEls.values()].filter((el) => !el._off).map((el) => { const w = el.offsetWidth, h = el.offsetHeight; return { x: el._x - (el._w.pin ? 0 : w / 2), y: el._y - (el._w.pin ? h + 10 : 0), w, h, text: el._text, color: el._w.dim ? '#14171a' : el._w.color, ink: el._w.dim ? '#ece8df' : '#0b0d0f' }; });
const _v = new THREE.Vector3();
// Every frame. The browser is told only what is different, and is never asked how big a name is: reading that back in the
// middle of a frame makes it lay the page out there and then. Names are centred by the style sheet instead.
export function updateLabels() {
  updateMeasures();
  const { S, U } = A, on = hasScan() && !cutView(), hm = gizmoFor && gizmoFor.t === 'shot' ? gz.middle() : null; // a selected camera's name goes over its handles, not on them
  let n = 0; labTick++;
  const put = (key, w) => {
    n++; _v.copy(w.pos).project(cam);
    const off = _v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2; let el = labEls.get(key);
    if (!el) {
      el = h('div', { class: 'lab', onclick: (e) => { e.stopPropagation(); labelHooks.click(el._w); }, ondblclick: (e) => { e.stopPropagation(); labelHooks.dbl(el._w); }, onpointerenter: () => labelHooks.over(el._w) });
      labRoot.append(el); labEls.set(key, el);
    }
    el._w = w; el._tick = labTick; if (el._off !== off) { el._off = off; el.style.display = off ? 'none' : ''; } if (off) return;
    if (el._text !== w.text) { el.textContent = w.text; el._text = w.text; }
    const cls = 'lab' + (!w.small && !w.on && (w.t === 'prop' || w.t === 'shot') ? ' who' : '') + (w.pin ? ' pin' : '') + (w.dim ? ' dim' : '') + (w.small ? ' small' : '') + (w.on ? ' hot' : '') + (U.sel && U.sel.t === w.t && U.sel.id === w.id && !w.small && !w.on ? ' sel' : ''); if (el._cls !== cls) { el._cls = cls; el.className = cls; }
    if (!w.dim && el._col !== w.color) { el._col = w.color; el.style.background = w.color; el.style.setProperty('--c', w.color); } else if (w.dim && el._col) { el._col = ''; el.style.background = ''; }
    const x = Math.round((_v.x * 0.5 + 0.5) * view.w), y = Math.round((-_v.y * 0.5 + 0.5) * view.h + (w.pin ? 0 : w.dy || 0)); if (el._x === x && el._y === y) return;
    el._x = x; el._y = y; el.style.transform = w.pin ? `translate(${x}px, ${y - 10}px) translateY(-100%)` : `translate(${x}px, ${y}px) translateX(-50%)`;
  };
  if (U.labels && on) {
    if (!U.look) for (const s of S.shots) if (!s.hidden) { const sp = shotPos.get(s.id); if (sp) put('shot:' + s.id, { t: 'shot', id: s.id, pos: sp, text: s.name, color: s.color, dy: hm && gizmoFor.id === s.id && SH.isFree(s) ? -hm.reach - 34 : -26 }); }
    for (const pr of S.props) { if (pr.hidden) continue; const sz = propSize(pr.id), person = catEntry(pr.kind).isPerson, lp = livePos(pr); put('prop:' + pr.id, { t: 'prop', id: pr.id, pos: _lp.set(lp.x, lp.y + (sz ? sz.y : 1) + 0.12, lp.z), text: pr.name, color: person ? pr.p.color : '#ffd166', dim: !person, dy: -22 }); }
    for (const nt of S.notes) put('note:' + nt.id, { t: 'note', id: nt.id, pos: _lp.fromArray(nt.pos), text: nt.title || 'Note', color: D.catById(nt.cat).color, pin: true });
  }
  if (on) for (const m of measLabels) put(m.key, m);
  if (labEls.size > n) for (const [k, el] of labEls) if (el._tick !== labTick) { el.remove(); labEls.delete(k); }
}
let labTick = 0; const _lp = new THREE.Vector3();

// ---------- gizmo ----------
// gizmo.js draws the handles and works out the drag; here is what is held, and what a drag does to it. Nothing goes to
// the floor by itself: Snap to ground is a choice, off until it is turned on, and so are the grid and the angle steps.
export const gizmoSet = { space: 'world', gridOn: false, grid: 0.25, angleOn: false, angle: 15, scaleOn: false, scale: 0.25, ground: false };
export const gizmoHooks = { changed: () => {}, duplicate: () => {}, undup: () => {}, readout: () => {} };
let gizmoFor = null, gizmoOn = true, grab = null;
const gz = createGizmo({ scene, cam, canvas, view, invalidate, hooks: {
  snap: (e) => { const flip = !!(e && (e.ctrlKey || e.metaKey)), s = gizmoSet, on = (v) => v !== flip; return { grid: on(s.gridOn) ? s.grid : 0, angle: on(s.angleOn) ? s.angle * Math.PI / 180 : 0, scale: on(s.scaleOn) ? s.scale : 0, flat: s.ground && groundable() }; }, // Ctrl held: snapping the other way round, for as long as it is held
  start: (alt) => { grab = grabOf(); if (grab) grab.alt = alt; },
  move: ({ delta, part }) => { if (!begin()) return; const g = grab, it = g.it, p = g.pos.clone().add(delta); if (gizmoSet.ground && part !== 'z' && groundable()) onGround(p); putAt(it, p); say(it, 'move', { delta: p.clone().sub(g.pos), part }); },
  turn: ({ ring, angle }) => {
    if (!begin()) return; const g = grab, it = g.it, a = deg(angle);
    if (ring === 'yaw') { const v = wrap(g.rotY + a); if (g.t === 'prop') it.rotY = v; else it.rig.rotY = v; } // a turn to the left, seen from above, is plus here and minus on a camera's Pan
    else SH.setChan(it, ring, g.time, ring === 'tilt' ? clamp(g.ch.tilt + a, -90, 90) : g.ch[ring] - a);
    shown(it); say(it, 'turn', { ring, a: ring === 'tilt' || ring === 'yaw' ? a : -a });
  },
  size: ({ factor }) => { if (!begin()) return; const it = grab.it; it.p.scale = clamp(+(grab.scale * factor).toFixed(4), 0.001, 1000); shown(it); say(it, 'size', { f: it.p.scale / grab.scale }); },
  end: (cancelled) => {
    const g = grab; grab = null; gizmoHooks.readout(null); if (!g || !g.went) return;
    if (cancelled) { if (g.dup) gizmoHooks.undup(g.it.id, g.t, g.from); else { for (const k of Object.keys(g.it)) delete g.it[k]; Object.assign(g.it, JSON.parse(g.was)); } }
    rebuildHelpers(); setupGizmo(); commit(); gizmoHooks.changed(true);
  },
} });
export const gizmo = gz;
const gizmoParts = () => [gz.root];
const wrap = (v) => ((((v + 180) % 360) + 360) % 360) - 180;
const held = () => (gizmoFor ? find(gizmoFor.t, gizmoFor.id) : null);
// Things that stand on something: people, kit and rigs. A camera in the hand and a note have a height of their own.
const groundable = () => { const it = held(); return !!it && (gizmoFor.t === 'prop' || (gizmoFor.t === 'shot' && !SH.isFree(it))); };
export const canGround = groundable;
export const canSize = (it, t) => t === 'prop' && it.kind === 'model';
function grabOf() {
  const it = held(); if (!it) return null; const t = gizmoFor.t, g = { it, t, was: JSON.stringify(it), pos: gz.held.pos.clone(), time: 0, went: false, floor: null };
  if (t === 'prop') { g.rotY = it.rotY || 0; g.scale = (it.p && it.p.scale) || 1; }
  else if (t === 'shot') { g.time = shotTime(it) * it.dur; if (SH.isFree(it)) g.ch = { pan: SH.chan(it, 'pan', g.time), tilt: SH.chan(it, 'tilt', g.time), roll: SH.chan(it, 'roll', g.time) }; else g.rotY = it.rig.rotY || 0; }
  return g;
}
// The drag has really begun: with Alt a copy is made now, and it is the copy that goes along, as in Unreal.
function begin() {
  if (!grab) return false; if (grab.went) return !!held();
  grab.went = true;
  if (grab.alt) { const from = grab.it.id; gizmoHooks.duplicate(); const g = grabOf(); if (!g) return false; Object.assign(g, { went: true, dup: g.it.id !== from, from }); grab = g; }
  return true;
}
// Standing on the floor under it as it goes: up a ramp, onto a step. The floor it was on is remembered past the scan's edge.
function onGround(p) { const g = VWX.floorAt(p.x, p.z, (grab.floor ?? grab.pos.y) + 0.7); if (g != null) grab.floor = g; if (grab.floor != null) p.y = grab.floor; }
function putAt(it, p) {
  const t = gizmoFor.t;
  if (t === 'shot') {
    if (SH.isFree(it)) { const un = it.follow && SH.ext.uncarry ? SH.ext.uncarry(it, grab.time, p) : null; SH.setChan(it, 'pos', grab.time, (un ? un.pos : p).toArray()); } else it.rig.pos = p.toArray();
  } else it.pos = p.toArray();
  gz.place(p); shown(it);
}
// The thing itself, where the drag has it now. Only it is touched while the pointer moves; the rest is redrawn at the end.
function shown(it) {
  const t = gizmoFor.t;
  if (t === 'prop') {
    const rt = propRT.get(it.id);
    if (rt) {
      rt.group.position.fromArray(it.pos); rt.group.rotation.y = rad(it.rotY); if (canSize(it, t)) rt.group.scale.setScalar((it.p.scale || 1) / rt.size); // built again at that size when the drag ends
      rt.walkKey = null; rt.group.updateMatrixWorld(true);
      if (selWire && selWire.rt === rt) { selWire.outer.position.copy(rt.group.position); selWire.outer.rotation.y = rt.group.rotation.y; selWire.outer.scale.copy(rt.group.scale); }
    }
    updateTies();
  } else if (t === 'shot' && (!SH.isFree(it) || SH.moves(it))) rebuildHelpers(); // its path goes with it
  gizmoHooks.changed(); invalidate();
}
// What the drag has done so far, in words, beside the handle.
const signed = (v, s) => (v < 0 ? '−' : '+') + s, deg1 = (v) => `${Math.abs(v).toFixed(Math.abs(v) < 100 && Math.abs(v - Math.round(v)) > 0.04 ? 1 : 0)}°`;
function say(it, kind, o) {
  let big = '', small = '', axis = '';
  if (kind === 'move') {
    const d = o.delta, A3 = gz.held.axes; axis = o.part.length === 1 ? o.part : '';
    if (axis) { const v = d.dot(A3[axis]); big = signed(v, fmtLen(Math.abs(v))); small = axis === 'z' ? (v < 0 ? 'down' : 'up') : gizmoSet.space === 'local' ? (axis === 'x' ? (v < 0 ? 'back' : 'forward') : v < 0 ? 'left' : 'right') : `along ${axis.toUpperCase()}`; } else { big = fmtLen(Math.hypot(d.x, d.z)); small = Math.abs(d.y) > 0.005 ? `${signed(d.y, fmtLen(Math.abs(d.y)))} ${d.y < 0 ? 'down' : 'up'}` : 'moved'; }
  } else if (kind === 'turn') { axis = { yaw: 'z', pan: 'z', tilt: 'y', roll: 'x' }[o.ring]; big = signed(o.a, deg1(o.a)); small = o.ring === 'yaw' ? `facing ${Math.round(gizmoFor.t === 'prop' ? it.rotY : it.rig.rotY)}°`.replace('-', '−') : `${o.ring} ${SH.chan(it, o.ring, grab.time).toFixed(1).replace('-', '−')}°`; }
  else { big = `${o.f.toFixed(2)}×`; const sz = propSize(it.id); small = sz ? `${fmtLen(sz.y * o.f)} high` : ''; }
  gizmoHooks.readout({ big, small, axis });
}

// The handles' directions. x (red) and y (green) lie flat, z (blue) is up. World: the scan's own. Local: x the way it
// faces, y to its right; a camera in the hand tips with its lens.
function axesOf(it, t) {
  if (gizmoSet.space !== 'local' || t === 'note') return { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, 1), z: UPV.clone() };
  if (t === 'shot' && SH.isFree(it)) { const q = poseOf(it).quat; return { x: new THREE.Vector3(0, 0, -1).applyQuaternion(q), y: new THREE.Vector3(1, 0, 0).applyQuaternion(q), z: new THREE.Vector3(0, 1, 0).applyQuaternion(q) }; }
  const a = rad(t === 'prop' ? it.rotY : it.rig.rotY); return { x: new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a)), y: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), z: UPV.clone() };
}
let heldKey = '';
const keyNow = () => { const { U } = A, it = gizmoOn && hasScan() && !cutView() ? selected() : null; return !it ? '' : `${U.sel.t}|${it.id}|${U.look === it.id}|${it.hidden}|${U.tool === 'path'}|${U.sel.t === 'prop' && onWalk(it)}`; };
export function setupGizmo() {
  const { U } = A, it = selected(), t = U.sel && U.sel.t; heldKey = keyNow();
  const none = () => { gizmoFor = null; gz.hold(null); };
  if (!it || !gizmoOn || !hasScan() || cutView() || it.hidden) return none();
  const o = { pos: new THREE.Vector3(), axes: null, rings: [], can: { move: true, turn: false, size: canSize(it, t) } };
  if (t === 'shot') {
    if (U.look === it.id) return none();
    if (SH.isFree(it)) { // the camera itself: moving it edits the position at the playhead, its arcs pan, tilt and roll it
      const pose = poseOf(it), e = new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ'); o.pos.copy(pose.pos);
      if (it.aim.mode !== 'target') o.rings.push({ id: 'pan', axis: UPV.clone(), color: AXIS_COLOR.z }, { id: 'tilt', axis: new THREE.Vector3(Math.cos(e.y), 0, -Math.sin(e.y)), color: AXIS_COLOR.y }); // an aim locked on something decides where it points
      if (SH.canRoll(it)) o.rings.push({ id: 'roll', axis: new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat), color: AXIS_COLOR.x });
    } else { o.pos.fromArray(it.rig.pos); o.rings.push({ id: 'yaw', axis: UPV.clone(), color: AXIS_COLOR.z, whole: true }); } // the rig: where it stands and which way it is turned
  } else if (t === 'prop') {
    if (onWalk(it) || U.tool === 'path') return none(); // mid-walk the path decides where they are
    o.pos.fromArray(it.pos); o.rings.push({ id: 'yaw', axis: UPV.clone(), color: AXIS_COLOR.z, whole: true });
  } else if (t === 'note') o.pos.fromArray(it.pos);
  else return none();
  o.axes = axesOf(it, t); o.can.turn = o.rings.length > 0;
  gizmoFor = { t, id: it.id }; gz.hold(o);
}
export const gizmoHeld = () => (gizmoFor && gz.held ? { ...gizmoFor, can: gz.held.can, mode: gz.nowMode() } : null);
export const gizmoBusy = () => gz.busy || !!gz.hot;
// Every frame: a free camera's handles go where the camera is at the playhead (moving it, playing, or a Pan typed in the
// timeline), someone setting off on a path lets go of theirs, and the drag is worked out from where the pointer is now.
export function syncGizmo() {
  if (!gz.busy) {
    if (keyNow() !== heldKey) setupGizmo();
    else if (gizmoFor && gizmoFor.t === 'shot' && gz.held) { const it = held(); if (it && SH.isFree(it)) { const p = poseOf(it), s = p.pos.toArray().join() + p.quat.toArray().join(); if (s !== syncGizmo.at) { syncGizmo.at = s; setupGizmo(); } } }
  }
  gz.tick();
}
// A press on the view: true if it took hold of a handle.
export function gizmoAt(e) { if (!gizmoOn) return false; if (!gz.busy) syncGizmo(); return gz.press(e); }
export function setGizmoEnabled(on) { gizmoOn = on; gz.enable(on); setupGizmo(); }
// Down (or up) onto the floor under it: the Drop to ground button.
export function dropToGround() {
  const it = held(); if (!it || !groundable()) return null; const p = gizmoFor.t === 'prop' ? it.pos : it.rig.pos, g = VWX.groundBelow(new THREE.Vector3(p[0], p[1] + 0.7, p[2])); if (g == null) return null;
  const by = p[1] - g; if (Math.abs(by) < 0.002) return 0; p[1] = g; rebuildHelpers(); setupGizmo(); commit(); gizmoHooks.changed(true); return by;
}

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
