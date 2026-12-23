// Links: who travels with whom. A person or a piece of kit can be attached to a camera or to
// another item and then keeps its place beside it as that parent moves. A camera can keep its aim
// or its focus on someone, and a free camera can travel with them.
//
// Nothing here is simulated. Where a linked item stands is worked out from the parent's position at
// that moment and at its reference moment (the start of the shot for a camera, where it was placed
// for an item), so scrubbing, playing, the cut and the export all agree.
import * as THREE from 'three';
import { A, clamp, rad, deg } from './core.js';
import { floorAt, floorBelow } from './viewer.js';
import { catEntry } from './props.js';
import * as WK from './walks.js';
import * as SH from './shots.js';

const Y = new THREE.Vector3(0, 1, 0);
export const propById = (id) => A.S.props.find((x) => x.id === id) || null;
export const shotById = (id) => A.S.shots.find((x) => x.id === id) || null;
export const isPerson = (pr) => !!catEntry(pr.kind).isPerson;
// A character: a stand-in person, or a model of your own that you cast as one. Shots can be built on it, aimed at it and focused on it.
export const isChar = (pr) => isPerson(pr) || !!(pr.kind === 'model' && pr.p && pr.p.character);
// Can be given a path to walk or drive: people, vehicles and animals, and models of your own brought in as a person or a vehicle.
export const canMove = (pr) => { const c = catEntry(pr.kind); return !!(c.isPerson || c.mover || isChar(pr) || (pr.kind === 'model' && pr.p && pr.p.role === 'vehicle')); };
export const parentOf = (pr) => (pr.link ? (pr.link.t === 'shot' ? shotById(pr.link.id) : propById(pr.link.id)) : null);
export const childrenOf = (t, id) => A.S.props.filter((x) => x.link && x.link.t === t && x.link.id === id);
export const linkName = (pr) => { const p = parentOf(pr); return p ? p.name : ''; };
// Would attaching `pr` to this parent make a loop?
export function loops(pr, t, id) {
  if (t === 'prop') { let cur = propById(id), n = 0; while (cur && n++ < 20) { if (cur.id === pr.id) return true; if (!cur.link) return false; if (cur.link.t === 'shot') { t = 'shot'; id = cur.link.id; break; } cur = propById(cur.link.id); } if (t !== 'shot') return false; }
  const sh = shotById(id); if (!sh) return false;
  // a camera that travels with X, aims at X or focuses on X cannot have X (or what X follows) hanging off it
  for (const dep of [sh.follow && sh.follow.id, sh.aim && sh.aim.prop, sh.focusOn]) {
    let cur = dep && propById(dep), n = 0;
    while (cur && n++ < 20) { if (cur.id === pr.id) return true; cur = cur.link && cur.link.t === 'prop' ? propById(cur.link.id) : null; }
  }
  return false;
}
// Would this camera depending on `prId` make a loop? (the item, or something it follows, hangs off this camera)
export function camLoops(shot, prId) {
  let cur = propById(prId), n = 0;
  while (cur && n++ < 20) { if (!cur.link) return false; if (cur.link.t === 'shot') return cur.link.id === shot.id; cur = propById(cur.link.id); }
  return false;
}

const yawOf = (quat) => new THREE.Euler().setFromQuaternion(quat, 'YXZ').y;
const busy = new Set();
function camFrame(shot, t) { // where the camera is and which way it points, flat
  if (busy.has(shot.id)) return null;
  busy.add(shot.id);
  try { const e = SH.evalShot(shot, shot.dur > 0 ? t / shot.dur : 0); return { x: e.pos.x, y: e.pos.y, z: e.pos.z, yaw: yawOf(e.quat) }; }
  finally { busy.delete(shot.id); }
}

// ---------- how far a follower has gone, for the stride ----------
const distCache = new Map();
function strideAt(pr, shot, t) {
  const par = parentOf(pr);
  const sig = JSON.stringify([shot.tracks, shot.base, shot.rig, shot.aim, shot.follow, shot.dur, pr.pos, pr.rotY, pr.link, par && par.pos, par && par.walks, par && par.link]);
  const key = pr.id + '|' + shot.id;
  let c = distCache.get(key);
  if (!c || c.sig !== sig) {
    const n = Math.max(2, Math.ceil(shot.dur * 12) + 1), cum = new Float32Array(n); let prev = null;
    for (let i = 0; i < n; i++) { const s = propState(pr, shot, (i / (n - 1)) * shot.dur, null, 0, true); if (prev) cum[i] = cum[i - 1] + Math.hypot(s.x - prev.x, s.z - prev.z); prev = s; }
    c = { sig, cum, n }; if (distCache.size > 300) distCache.clear(); distCache.set(key, c);
  }
  const f = clamp(t / shot.dur, 0, 1) * (c.n - 1), i = Math.min(c.n - 2, Math.floor(f)), k = f - i, step = shot.dur / (c.n - 1);
  return { s: c.cum[i] + (c.cum[i + 1] - c.cum[i]) * k, v: (c.cum[i + 1] - c.cum[i]) / step };
}

// Where an item is at `t` seconds into `shot`. `home` is true when it stands where it was placed.
export function propState(pr, shot, t, preview, depth = 0, bare = false) {
  const home = { x: pr.pos[0], y: pr.pos[1], z: pr.pos[2], rotY: rad(pr.rotY), st: null, home: true };
  if (WK.walksOf(pr).length) {
    const st = WK.stateFor(pr, shot, t, preview);
    if (st) return { x: st.x, y: st.y, z: st.z, rotY: st.rotY, st: isPerson(pr) ? st : null, home: false, walk: true };
  }
  const L = pr.link; if (!L || depth > 8) return home;
  let ref, live, pst = null;
  if (L.t === 'shot') {
    if (!shot || shot.id !== L.id) return home; // attached to one camera: in other shots they stand where placed
    ref = camFrame(shot, 0); live = camFrame(shot, t);
  } else {
    const par = propById(L.id); if (!par) return home;
    const ps = propState(par, shot, t, preview, depth + 1, bare);
    ref = { x: par.pos[0], y: par.pos[1], z: par.pos[2], yaw: rad(par.rotY) }; live = { x: ps.x, y: ps.y, z: ps.z, yaw: ps.rotY }; pst = ps;
  }
  if (!ref || !live) return home;
  const dyaw = L.turn === false ? 0 : live.yaw - ref.yaw;
  const d = new THREE.Vector3(home.x - ref.x, 0, home.z - ref.z).applyAxisAngle(Y, dyaw);
  const x = live.x + d.x, z = live.z + d.z;
  if (Math.hypot(x - home.x, z - home.z) < 1e-5 && Math.abs(dyaw) < 1e-6 && Math.abs(live.y - ref.y) < 1e-5 && L.face !== 'parent') return home; // the parent is where it was: so are they
  // Carried along, it always rides the floor, keeping the height off it that it was placed at: feet on the ground, a
  // rider on the seat. Where there is no floor to read, or it jumps by more than a storey, it rises and falls with what it follows.
  let y = home.y + (live.y - ref.y);
  { const g0 = floorAt(home.x, home.z, home.y + 0.7), g = g0 == null ? null : floorAt(x, z, g0 + 0.7); if (g != null && Math.abs(g - g0) <= 1.2) y = g + (home.y - g0); }
  let rotY = home.rotY + dyaw, st = null;
  const moved = Math.hypot(x - home.x, z - home.z) > 1e-4 || Math.abs(dyaw) > 1e-5 || Math.abs(y - home.y) > 1e-4;
  if (!bare) {
    if (L.face === 'parent') rotY = Math.atan2(-(live.x - x), -(live.z - z));
    else if (L.face === 'move' && shot) { const b = propState(pr, shot, Math.max(0, t - 0.12), preview, depth, true), a = propState(pr, shot, Math.min(shot.dur, t + 0.12), preview, depth, true); if (Math.hypot(a.x - b.x, a.z - b.z) > 0.01) rotY = Math.atan2(-(a.x - b.x), -(a.z - b.z)); }
    if (isPerson(pr) && L.stride !== false) {
      if (pst && pst.st) st = { ...pst.st, phase: pst.st.phase + 2.1 }; // walking with someone: same pace, out of step
      else if (shot && (L.t === 'shot' || (pst && !pst.home && !pst.rider))) {
        const g = strideAt(pr, shot, t), H = pr.p.height || 1.72, run = g.v >= WK.RUN_FROM;
        const stride = (run ? 1.25 : 0.82) * H * clamp(0.75 + g.v * (run ? 0.09 : 0.2), 0.8, 1.5);
        if (g.v > 0.05) st = { phase: (g.s / stride) * Math.PI * 2, amt: clamp(g.v / 0.7, 0, 1), run };
      }
    }
  }
  const rider = L.t === 'prop' && pst && !isPerson(propById(L.id)); // on or in a vehicle: carried, not walking
  if (rider) st = null;
  return { x, y, z, rotY, st, home: !moved, link: true, rider };
}

// ---------- what cameras ask of the people they are tied to ----------
const sizeY = (pr) => (sizeOf.fn && sizeOf.fn(pr.id)) || pr.p.height || 1;
export const sizeOf = { fn: null };
export const PARTS = [['head', 'Head', 0.93], ['chest', 'Chest', 0.72], ['waist', 'Waist', 0.52], ['feet', 'Feet', 0.03]];
export function pointOn(pr, shot, t, part = 'head') {
  const s = propState(pr, shot, t, null), k = (PARTS.find((x) => x[0] === part) || PARTS[0])[2];
  return new THREE.Vector3(s.x, s.y + sizeY(pr) * (isChar(pr) ? k : Math.min(k, 0.6)), s.z);
}
SH.ext.floorBelow = floorBelow;
// A camera that travels with someone keeps its keyed place relative to them. With `turn` (a camera
// mounted on a vehicle) it also swings round as they turn.
function carried(shot, t) {
  const pr = propById(shot.follow.id); if (!pr || busy.has('f' + shot.id)) return null;
  busy.add('f' + shot.id);
  try { const s = propState(pr, shot, t, null); return s.home ? null : { pr, s, dyaw: shot.follow.turn ? s.rotY - rad(pr.rotY) : 0 }; }
  finally { busy.delete('f' + shot.id); }
}
SH.ext.carry = (shot, t, pos) => {
  const c = carried(shot, t); if (!c) return null;
  const d = new THREE.Vector3(pos.x - c.pr.pos[0], pos.y - c.pr.pos[1], pos.z - c.pr.pos[2]).applyAxisAngle(Y, c.dyaw);
  return { pos: new THREE.Vector3(c.s.x + d.x, c.s.y + d.y, c.s.z + d.z), dyaw: c.dyaw };
};
SH.ext.uncarry = (shot, t, pos) => {
  const c = carried(shot, t); if (!c) return null;
  const d = new THREE.Vector3(pos.x - c.s.x, pos.y - c.s.y, pos.z - c.s.z).applyAxisAngle(Y, -c.dyaw);
  return { pos: new THREE.Vector3(c.pr.pos[0] + d.x, c.pr.pos[1] + d.y, c.pr.pos[2] + d.z), dyaw: c.dyaw };
};
SH.ext.aimPoint = (shot, t) => {
  const pr = propById(shot.aim.prop); if (!pr || busy.has('a' + shot.id)) return null;
  busy.add('a' + shot.id);
  try { return pointOn(pr, shot, t, shot.aim.part || 'head'); } finally { busy.delete('a' + shot.id); }
};
SH.ext.focusDist = (shot, t, from) => {
  const pr = propById(shot.focusOn); if (!pr || busy.has('c' + shot.id)) return null;
  busy.add('c' + shot.id);
  try { return clamp(pointOn(pr, shot, t, 'head').distanceTo(from), 0.3, 500); } finally { busy.delete('c' + shot.id); }
};

// Housekeeping when something is deleted: nothing may point at what is gone.
export function unlinkAll(t, id) {
  for (const pr of A.S.props) if (pr.link && pr.link.t === t && pr.link.id === id) delete pr.link;
  if (t === 'prop') for (const sh of A.S.shots) {
    if (sh.follow && sh.follow.id === id) delete sh.follow;
    if (sh.focusOn === id) delete sh.focusOn;
    if (sh.aim && sh.aim.prop === id) { delete sh.aim.prop; }
  }
}
// One line for the shot list.
export function linkLine(pr) {
  const p = parentOf(pr); if (!p) return '';
  return `${pr.name} ${pr.link.t === 'shot' ? 'moves with the camera' : `stays with ${p.name}`}`;
}
export { deg };
