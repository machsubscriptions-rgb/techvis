// Renderer, splat scans, navigation, picking.
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { A, $, uid, clamp, commit, handlePut } from './core.js';
import { inspectPly, guessUp, knownUp, rankUp, UPS, makePlyStream } from './ply.js';
import { createFx } from './fx.js';
import { createFinalPass } from './grade.js';

export const canvas = $('#gl');
export const stage = $('#stage');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x191e23, 1);
export const scene = new THREE.Scene();
export const cam = new THREE.PerspectiveCamera(60, 1, 0.05, 4000);
cam.rotation.order = 'YXZ';
cam.position.set(0, 1.65, 4);
scene.add(cam);

let dirty = true;
export const invalidate = () => { dirty = true; };
export const spark = new SparkRenderer({ renderer, accumExtSplats: true, onDirty: invalidate });
// Splat edges drawn the way scans are trained: standard 3DGS adds a small fixed blur to every splat without fading it,
// so drawing them the same way keeps thin things (rails, cables, leaves) solid instead of see-through.
spark.preBlurAmount = 0.3; spark.blurAmount = 0;
scene.add(spark);
// plain lighting for people and kit; splats are not affected by scene lights
scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4f55, 2.0));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.6); keyLight.position.set(3, 8, 5); scene.add(keyLight);
export const fx = createFx();
const finalPass = createFinalPass(renderer); // the grade and the fisheye, over the whole frame (grade.js)
export const RT = new Map(); // scan id -> { mesh, root, samples }
export const view = { w: 1, h: 1, gate: null, fps: 0, slow: false, crop: null }; // slow: the picture keeps drawing slowly (see pace); crop: see cropGate

// ---------- scans ----------
const UPQ = {
  zup: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  ydown: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI),
  yup: new THREE.Quaternion(),
  zdown: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  xup: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2),
  xdown: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2),
};
// "Scan on its side? Turn it": the next likeliest way up, from the shape of the scan, round all six and back.
export function turnScan(sc) {
  const rt = RT.get(sc.id);
  if (rt && !rt.upRank) rt.upRank = rankUp(rt.samples, sc.up);
  const list = rt && rt.upRank ? rt.upRank : UPS, i = list.indexOf(sc.up);
  sc.up = list[(i + 1) % list.length];
  applyScan(sc);
  return sc.up;
}
export function applyScan(sc) {
  const rt = RT.get(sc.id);
  if (!rt) return;
  placeRoot(rt, sc);
  rt.root.visible = sc.visible;
  rt.up = sc.up; // the way up it stands now, so an Undo that turns it back can frame it again
  if (rt.solid && !solidFits(rt, rt.solid)) resolid(rt); // scaled since its map was made
  invalidate();
}
function placeRoot(rt, sc) {
  rt.root.position.fromArray(sc.pos);
  rt.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(sc.rotY)).multiply(UPQ[sc.up] || UPQ.yup);
  rt.root.scale.setScalar(sc.scale);
  rt.root.updateMatrixWorld(true);
}
export function applyAllScans() { for (const sc of A.S.scans) applyScan(sc); }

// Robust extents from sampled positions (ignores stray floaters).
export function scanStats(sc) {
  const rt = RT.get(sc.id);
  if (!rt || !rt.samples || rt.samples.length < 30) return null;
  const n = rt.samples.length / 3;
  const m = rt.root.matrixWorld;
  const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.set(rt.samples[i * 3], rt.samples[i * 3 + 1], rt.samples[i * 3 + 2]).applyMatrix4(m);
    xs[i] = v.x; ys[i] = v.y; zs[i] = v.z;
  }
  xs.sort(); ys.sort(); zs.sort();
  const q = (a, p) => a[clamp(Math.floor(p * (n - 1)), 0, n - 1)];
  return {
    min: new THREE.Vector3(q(xs, 0.02), q(ys, 0.02), q(zs, 0.02)),
    max: new THREE.Vector3(q(xs, 0.98), q(ys, 0.98), q(zs, 0.98)),
    mid: new THREE.Vector3(q(xs, 0.5), q(ys, 0.5), q(zs, 0.5)),
    ground: q(ys, 0.08),
  };
}

export function frameScan(sc) {
  const st = scanStats(sc);
  if (!st) return;
  const size = st.max.clone().sub(st.min);
  const span = Math.max(size.x, size.z);
  A.U.look = null; A.U.plan = false;
  // Start at standing height near the densest area, looking along the longer side.
  const along = size.x >= size.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  // A room is entered near its middle; a small capture (a prop, a car, a statue) is seen from outside it.
  cam.position.copy(st.mid).addScaledVector(along, span < 8 ? -Math.max(span * 1.2, 2.5) : -Math.min(span * 0.15, 6));
  cam.position.y = st.ground + A.U.eye;
  cam.rotation.set(0, Math.atan2(-along.x, -along.z), 0);
  A.U.speed = clamp(span / 40, 1.5, 12);
  invalidate();
}

import * as SC from './scancache.js';
export const applyQualityNow = () => applyQuality(true);
export const scanCache = SC;
export const loadState = { active: false, title: '', sub: '', p: 0, busy: false };
export const viewerHooks = { loading: () => {}, scansChanged: () => {}, error: (m) => console.error(m), roof: () => {} };
// How much of a scan to load. A browser tab holds roughly 10 to 12 million splats before the detail build runs out of
// memory, so a bigger scan is thinned on the way in (every Nth splat, made a little bigger so surfaces stay solid).
// Full detail: the most that fits. Faster for laptops: about 3 million splats. Colour detail (the sheen and reflections
// that shift as you move) follows the size: in full while the scan is small enough, lighter on big ones.
export const LOAD_BUDGET = 10e6;
const LAPTOP_BUDGET = 3e6;
export function loadPlan(info, fast) {
  const count = (info && info.count) || 0, shares = [1, 2, 4, 8, 16, 32, 64].filter((s, i, a) => s === 1 || count / a[i - 1] > 2.5e6);
  const fit = (cap) => shares.find((s) => count / s <= cap) || shares[shares.length - 1];
  const stride = fit(fast ? LAPTOP_BUDGET : LOAD_BUDGET), strong = (navigator.hardwareConcurrency || 4) >= 10;
  const sh = !(info && info.shRest > 0) ? 'off' : fast || count > LOAD_BUDGET ? 'light' : count / stride <= 4e6 || strong ? 'full' : 'light';
  return { stride, sh, fast: !!fast };
}
// A machine that looks light on graphics loads big scans the faster way unless told otherwise.
export const weakMachine = () => guessLevel() === 'fast';

export async function loadScan(file, opts, handle) {
  const S = A.S, p0 = cam.position.clone(), q0 = cam.quaternion.clone(); // where the view was when the load began
  let info = null;
  const isPly = /\.ply$/i.test(file.name);
  if (isPly) { try { info = await inspectPly(file); } catch { info = null; } }
  // The entry this file is loaded into: only the one named (opts.target), chosen by main.js linkScan from what is in the
  // file, never by its name (TV-01). No target: a new scan.
  const fp = opts.fp || null;
  let sc = opts.target ? S.scans.find((s) => s.id === opts.target && !RT.has(s.id)) : null;
  if (opts.target && !sc) return null; // gone meanwhile (an undo, another project)
  const fresh = !sc;
  if (!sc) {
    sc = { id: uid(), name: file.name.replace(/\.[^.]+$/, ''), file: file.name, bytes: file.size, fp, up: opts.up || guessUp(info), pos: [0, 0, 0], rotY: 0, scale: 1, visible: true, count: 0, load: { stride: opts.stride || 1, sh: opts.sh || 'off', fast: !!opts.fast } };
  } else {
    opts = { ...sc.load, up: sc.up, target: sc.id, fp, noCache: opts.noCache };
    if (fp) { sc.fp = fp; sc.bytes = file.size; sc.file = file.name; } // the scan it was made from, perhaps renamed
  }
  Object.assign(loadState, { active: true, title: `Reading ${file.name}`, sub: `${(file.size / 1e9).toFixed(2)} GB`, p: 0, busy: false });
  viewerHooks.loading();
  const samples = [];
  let stream, length, count = null, fileType;
  const simple = !!(info && info.simple && info.isSplat), shMode = opts.sh === true ? 'full' : opts.sh || 'off';
  // opened before with these settings? then its ready-to-draw copy is on this computer
  const ckey = simple && !opts.noCache ? SC.keyFor(file, opts.stride || 1, shMode) : null;
  let saved = null, savedSolid = null;
  if (ckey && await SC.has(ckey)) {
    Object.assign(loadState, { title: `Opening ${file.name}`, sub: 'From the copy saved on this computer the last time it was loaded.', p: 0, busy: false }); viewerHooks.loading();
    saved = await SC.get(ckey, (p) => { loadState.p = p; viewerHooks.loading(); });
  }
  if (saved) {
    count = saved.info.count;
  } else if (simple) {
    const r = makePlyStream(file, info, {
      sh: shMode, stride: opts.stride || 1,
      onSample: (x, y, z) => samples.push(x, y, z),
      onProgress: (p) => {
        loadState.p = p;
        if (p >= 1) Object.assign(loadState, { title: 'Building detail levels', sub: 'Large scans take a minute or two. This happens once: the result is saved on this computer.', busy: true });
        viewerHooks.loading();
      },
    });
    stream = r.stream; length = r.length; count = r.count; fileType = 'ply';
  } else {
    stream = file.stream(); length = file.size;
    Object.assign(loadState, { busy: true });
  }
  const root = new THREE.Group();
  scene.add(root);
  let mesh;
  try {
    if (saved) {
      const probe = new SplatMesh({ extSplats: true }), Ext = probe.extSplats.constructor; try { probe.dispose(); } catch { /* empty */ }
      const { ext0, ext1, samples: sm, solidKeys, solidBits, solidMeta, ...extra } = saved.arrays;
      savedSolid = unpackSolid(solidKeys, solidBits, solidMeta);
      const lodSplats = new Ext({ extArrays: [ext0, ext1], numSplats: saved.info.lodCount, extra });
      mesh = new SplatMesh({ extSplats: new Ext({ lod: true, lodSplats }), worldModifier: fx.modifier });
      root.add(mesh);
      await mesh.initialized;
      for (let i = 0; i < sm.length; i++) samples.push(sm[i]);
    } else {
      mesh = new SplatMesh({
        stream, streamLength: length, fileName: file.name, fileType,
        extSplats: true, lod: count == null || count > 250000,
        worldModifier: fx.modifier,
      });
      root.add(mesh);
      await mesh.initialized;
    }
  } catch (err) {
    scene.remove(root);
    loadState.active = false; viewerHooks.loading();
    if (saved) { await SC.remove(ckey); return loadScan(file, { ...opts, noCache: true }, handle); } // a saved copy that will not open is thrown away and the file is read again
    const why = String(err && err.message ? err.message : err);
    // "unreachable" is the detail builder giving up: it ran out of memory
    if (/unreachable|out of memory|allocation|Array buffer|invalid array length|memory access/i.test(why)) viewerHooks.error(`${file.name} is too big for the browser's memory at this setting. Reload the page, add it again and choose Faster for laptops.`);
    else viewerHooks.error(`Could not load ${file.name}. ${why}`);
    return null;
  }
  // TV-07: a SPLAT, SPZ, KSPLAT or SOG file is decoded by the splat library, which keeps it as detail levels: the scan's
  // own splats are the leaves of that tree, not mesh.numSplats (0 there). Its count and its samples come from the leaves.
  const leaves = leafSplats(mesh);
  sc.count = (saved && saved.info.count) || count || leaves.count || mesh.numSplats || 0;
  const rt = { mesh, root, samples: new Float32Array(samples) };
  if (!samples.length && leaves.src) {
    try {
      const out = [], step = Math.max(1, Math.floor(leaves.n / 800000));
      for (let i = 0; i < leaves.n; i += step) { if (leaves.tree && leaves.tree[i * 4 + 2] !== 0) continue; const c = leaves.src.getSplat(i).center; if (Number.isFinite(c.x + c.y + c.z)) out.push(c.x, c.y, c.z); }
      rt.samples = new Float32Array(out);
    } catch { /* no samples: said below */ }
  }
  if (!rt.samples.length) viewerHooks.error(`No points could be read from ${file.name}: it shows, but its floor, which way is up and the fit checks cannot be worked out. Try the scan as a PLY file.`);
  // A new scan stands the way its header says, or else the way its shape says: the floor at the bottom.
  if (fresh && !opts.up && !knownUp(info)) { rt.upRank = rankUp(rt.samples, sc.up); sc.up = rt.upRank[0]; }
  rt.file = file; rt.fp = sc.fp || fp; rt.load = { ...sc.load }; rt.count = sc.count; rt.ckey = ckey; // kept to load it again at another detail, and to say what was loaded
  // The solid map (see buildSolid), under the same bar and before the scan joins the project, so an Undo meanwhile has
  // nothing to lose, and the scan shows only once it is ready. It is made at the size the scan will stand at.
  placeRoot(rt, sc); root.visible = false;
  if (savedSolid && solidFits(rt, savedSolid)) rt.solid = savedSolid; // kept with the scan's copy
  else {
    Object.assign(loadState, { title: 'Finding what is solid', sub: 'So the Playbook knows where a camera can see. A few seconds for a big scan.', p: 0, busy: false }); viewerHooks.loading();
    try { rt.solid = await buildSolid(rt, (p) => { loadState.p = p; viewerHooks.loading(); }); } catch { rt.solid = null; }
    // a copy kept before there was a map, or at another size, gets this one, so the next opening skips this
    if (saved && rt.solid) SC.addArrays(ckey, packSolid(rt.solid)).catch(() => { /* it is built again next time */ });
  }
  RT.set(sc.id, rt);
  if (fresh) A.S.scans.push(sc); // the project as it is now: an undo or a new project may have swapped it during the load
  applyScan(sc);
  if (handle) handlePut(sc.id, handle);
  loadState.active = false; viewerHooks.loading();
  // A scan just added is what the user wants to see: the first one always, a later one only if the view was not moved meanwhile.
  if (fresh && !A.U.look && !A.U.plan && (A.S.scans.length === 1 || (cam.position.distanceTo(p0) < 1e-3 && cam.quaternion.angleTo(q0) < 1e-3))) frameScan(sc);
  if (fresh) commit();
  viewerHooks.scansChanged();
  invalidate();
  cacheState.set(sc.id, saved ? { state: 'saved', bytes: saved.bytes, key: ckey, from: true } : { state: 'none', key: ckey });
  // first time: keep the ready-to-draw copy, in the background
  const L = !saved && ckey && mesh.extSplats && mesh.extSplats.lodSplats;
  if (L && L.extArrays && L.extArrays[0].length) {
    const cs = { state: 'saving', p: 0, key: ckey }; cacheState.set(sc.id, cs);
    // the arrays are allocated with room to spare: keep only the part in use
    const cap = L.extArrays[0].length / 4, n = L.numSplats;
    const trim = (a) => (cap > n && a.length % cap === 0 ? a.subarray(0, (a.length / cap) * n) : a);
    const arrays = { ext0: trim(L.extArrays[0]), ext1: trim(L.extArrays[1]), samples: rt.samples instanceof Float32Array ? rt.samples : new Float32Array(rt.samples), ...(rt.solid ? packSolid(rt.solid) : {}) };
    for (const [k, a] of Object.entries(L.extra || {})) if (a && ArrayBuffer.isView(a) && a.length) arrays[k] = k === 'lodTree' ? a : trim(a);
    const full = { ext0: L.extArrays[0].length, ext1: L.extArrays[1].length };
    for (const k of Object.keys(arrays)) if (!full[k] && L.extra && L.extra[k]) full[k] = L.extra[k].length;
    const info = { count: sc.count, lodCount: n, full, file: file.name, stride: opts.stride || 1, sh: shMode };
    const save = () => SC.put(ckey, info, arrays, (p) => { cs.p = p; });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch { /* not offered */ }
    save()
      .catch(async (err) => { // short of room: let go of the other saved scans and try once more
        if (!/quota/i.test(String(err && (err.name || err.message)))) throw err;
        for (const m of await SC.list()) if (m.key !== ckey) await SC.remove(m.key);
        return save();
      })
      .then((m) => { cs.state = 'saved'; cs.bytes = m.bytes; viewerHooks.scansChanged(); })
      .catch((err) => { cs.state = 'failed'; cs.why = String(err && (err.name || err.message) || err); viewerHooks.scansChanged(); });
  }
  return sc;
}
export const cacheState = new Map(); // scan id -> { state: none | saving | saved | failed, bytes, key }
export async function forgetSaved(id) { const cs = cacheState.get(id); if (cs && cs.key) { await SC.remove(cs.key); cacheState.set(id, { state: 'none', key: cs.key }); viewerHooks.scansChanged(); } }
// Every copy kept on this computer goes, this project's or not, except one still being written.
export async function forgetAllSaved() {
  const busy = new Set([...cacheState.values()].filter((cs) => cs.state === 'saving').map((cs) => cs.key));
  for (const m of await SC.list()) if (!busy.has(m.key)) await SC.remove(m.key);
  for (const [id, cs] of cacheState) if (cs.state === 'saved') cacheState.set(id, { state: 'none', key: cs.key });
  viewerHooks.scansChanged();
}
// Load a scan again at another detail: the same entry, where it stands, from the file it came from.
export async function reloadScan(sc, load, file) {
  const rt = RT.get(sc.id);
  if (rt) { scene.remove(rt.root); try { rt.mesh.dispose(); } catch { /* already gone */ } RT.delete(sc.id); }
  sc.load = { ...load }; invalidate();
  return loadScan(file, { target: sc.id, fp: sc.fp });
}

export function removeScan(id) {
  const rt = RT.get(id);
  if (rt) { scene.remove(rt.root); try { rt.mesh.dispose(); } catch { /* already gone */ } RT.delete(id); }
  A.S.scans = A.S.scans.filter((s) => s.id !== id);
  invalidate();
}
export function totalSplats() { let n = 0; for (const s of A.S.scans) if (RT.has(s.id)) n += s.count; return n; }
export function touchSplats() { for (const rt of RT.values()) rt.mesh.updateVersion(); invalidate(); }

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
export function castRay(origin, dir, { precise = true, far = 3000, clip = false } = {}) {
  raycaster.set(origin, dir);
  raycaster.near = 0.03; raycaster.far = far;
  const hits = [];
  for (const [id, rt] of RT) {
    const sc = A.S.scans.find((s) => s.id === id);
    if (!sc || !sc.visible) continue;
    const m = rt.mesh;
    const saved = m.raycastIndices;
    if (precise) m.raycastIndices = undefined;
    try { m.raycast(raycaster, hits); } catch { /* not ready */ }
    m.raycastIndices = saved;
  }
  if (clip) { // a click lands on what is drawn: whatever the roof cut hides is not there to hit
    const cy = roofCut();
    if (cy != null) for (let i = hits.length - 1; i >= 0; i--) if (origin.y + dir.y * hits[i].distance > cy + 0.02) hits.splice(i, 1);
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.distance - b.distance);
  // First place along the ray where several splats agree: skips thin floaters in front of real surfaces.
  let best = hits[0];
  for (let i = 0; i < hits.length && i < 400; i++) {
    const d = hits[i].distance, tol = 0.06 + d * 0.012;
    let c = 0;
    for (let j = i + 1; j < hits.length && hits[j].distance - d < tol; j++) c++;
    if (c >= 2) { best = hits[i]; break; }
  }
  const point = origin.clone().addScaledVector(dir, best.distance);
  return { point, distance: best.distance };
}

// ---------- the solid map ----------
// Which 10 cm boxes of a scan are filled. The Playbook asks "can this camera see them?" and "how far is the wall?" many
// times for each shot. A ray into the splats is exact for a click but slow on a big scan (a fifth of a second through
// 4.5 million of them), and it can slip through the gaps between them. This map is built once, as the scan loads, and
// answers in microseconds with the gaps closed. Each box adds up how opaque the splats around it get inside it (each at
// the point of the box nearest to it, by its own size, shape and soft edge, the way they are drawn); a box is solid when that comes to at least half opaque and two
// splats agree, or one big one (15 cm or more) does, so a lone speck floating in the air is not a wall. It is kept in the
// scan's own space, so it moves, turns and scales with the scan.
const SOLID = 0.1, BOFF = 32768, BMUL = 65536;
const DEPTH = 16, SOLID_DEPTH = 11; // opacity kept as -ln(1 - a) in 1/16ths, up to 63; half opaque is ln 2 = 11/16
const FALL = new Float32Array(257); // exp(-m2 / 2) for m2 from 0 to 4 (2 sigma), the soft edge of a splat
for (let i = 0; i <= 256; i++) FALL[i] = Math.exp(-((i / 256) * 4) / 2);
const bkey = (bx, by, bz) => ((bx + BOFF) * BMUL + (by + BOFF)) * BMUL + (bz + BOFF);
// The scan's own splats as the library holds them: the flat list, or with detail levels the tree's leaves (lodTree: 4 numbers
// a node, the third 0 for a leaf). n: how many entries to walk; count: how many are the scan's own.
function leafSplats(mesh) {
  const ex = mesh && mesh.extSplats, L = ex && ex.lodSplats, src = ex && ex.numSplats ? ex : L && L.numSplats ? L : null;
  if (!src || typeof src.getSplat !== 'function') return { src: null, n: 0, count: 0, tree: null };
  const tree = src === L && L.extra ? L.extra.lodTree : null, n = src.numSplats;
  let count = n; if (tree) { count = 0; for (let i = 0; i < n; i++) if (tree[i * 4 + 2] === 0) count++; }
  return { src, n, count, tree };
}
async function buildSolid(rt, onP) {
  const { src, tree } = leafSplats(rt.mesh); // with detail levels, only the leaves are the scan's own splats
  if (!src) return null;
  const ws = worldScale(rt);
  // in the scan's own units: a box; a quarter box, the least thickness a splat is given (a flat one still reaches a box
  // beside it on a slant); a big splat; a splat too wide to be anything but sky or haze (it counts only in the box it sits in)
  const cell = SOLID / ws, inv = 1 / cell, thin = cell / 4, big = 0.15 / ws, cap = 1 / ws;
  // per box, one byte: how opaque (low 6 bits) and how many splats agree (top 2 bits, a big splat counts as two)
  const boxes = new Map();
  let ck = NaN, ca = null;
  const add = (ix, iy, iz, a, n) => {
    if (a < 0.05) return;
    const bx = ix >> 3, by = iy >> 3, bz = iz >> 3;
    if (bx < -BOFF || bx >= BOFF || by < -BOFF || by >= BOFF || bz < -BOFF || bz >= BOFF) return;
    const k = bkey(bx, by, bz);
    if (k !== ck) { ck = k; ca = boxes.get(k); if (!ca) { ca = new Uint8Array(512); boxes.set(k, ca); } }
    const j = (ix & 7) | ((iy & 7) << 3) | ((iz & 7) << 6), v = ca[j];
    const d = (v & 63) + Math.max(1, Math.round(-Math.log(1 - a) * DEPTH)), m = (v >> 6) + n;
    ca[j] = (d > 63 ? 63 : d) | ((m > 3 ? 3 : m) << 6);
  };
  const N = src.numSplats, CH = 100000;
  for (let i0 = 0; i0 < N; i0 += CH) {
    for (let i = i0, i1 = Math.min(N, i0 + CH); i < i1; i++) {
      if (tree && tree[i * 4 + 2] !== 0) continue;
      const g = src.getSplat(i), o = Math.min(0.99, g.opacity);
      if (!(o >= 0.2)) continue; // what a ray into the splats skips too
      const c = g.center, s = g.scales, sm = Math.max(s.x, s.y, s.z);
      if (sm > cap) { add(Math.floor(c.x * inv), Math.floor(c.y * inv), Math.floor(c.z * inv), o, 1); continue; }
      const n = sm >= big ? 2 : 1, sx = Math.max(s.x, thin), sy = Math.max(s.y, thin), sz = Math.max(s.z, thin);
      const q = g.quaternion, q0 = q.x ?? q[0], q1 = q.y ?? q[1], q2 = q.z ?? q[2], q3 = q.w ?? q[3]; // a THREE.Quaternion
      const ql = Math.hypot(q0, q1, q2, q3);
      if (!(ql > 0)) continue;
      const qx = q0 / ql, qy = q1 / ql, qz = q2 / ql, qw = q3 / ql;
      const r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy - qz * qw), r02 = 2 * (qx * qz + qy * qw);
      const r10 = 2 * (qx * qy + qz * qw), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qx * qw);
      const r20 = 2 * (qx * qz - qy * qw), r21 = 2 * (qy * qz + qx * qw), r22 = 1 - 2 * (qx * qx + qy * qy);
      // the boxes within two sigma of it (its axes are the columns of r), each given the splat's opacity at the box's point
      // nearest its centre: a wall along the face of a box is in that box, not 5 cm away at its middle
      const hx = 2 * Math.hypot(r00 * sx, r01 * sy, r02 * sz), hy = 2 * Math.hypot(r10 * sx, r11 * sy, r12 * sz), hz = 2 * Math.hypot(r20 * sx, r21 * sy, r22 * sz);
      const x0 = Math.floor((c.x - hx) * inv), x1 = Math.floor((c.x + hx) * inv), y0 = Math.floor((c.y - hy) * inv), y1 = Math.floor((c.y + hy) * inv);
      const z0 = Math.floor((c.z - hz) * inv), z1 = Math.floor((c.z + hz) * inv);
      for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
        const px = Math.min((ix + 1) * cell, Math.max(ix * cell, c.x)) - c.x, py = Math.min((iy + 1) * cell, Math.max(iy * cell, c.y)) - c.y;
        const pz = Math.min((iz + 1) * cell, Math.max(iz * cell, c.z)) - c.z;
        const u = (px * r00 + py * r10 + pz * r20) / sx, v = (px * r01 + py * r11 + pz * r21) / sy, w = (px * r02 + py * r12 + pz * r22) / sz;
        const m2 = u * u + v * v + w * w;
        if (m2 <= 4) add(ix, iy, iz, o * FALL[(m2 * 64) | 0], n);
      }
    }
    if (onP) onP(Math.min(1, (i0 + CH) / N));
    await new Promise((r) => setTimeout(r, 0)); // let the page draw the progress
  }
  // keep one bit a box, and only the bricks (8 x 8 x 8 boxes) with something solid in them
  const bits = new Map(), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const [k, arr] of boxes) {
    let bb = null;
    for (let j = 0; j < 512; j++) if ((arr[j] & 63) >= SOLID_DEPTH && arr[j] >> 6 >= 2) { if (!bb) bb = new Uint32Array(16); bb[j >> 5] |= 1 << (j & 31); }
    if (!bb) continue;
    bits.set(k, bb);
    const bz = (k % BMUL) - BOFF, r = (k - (bz + BOFF)) / BMUL, by = (r % BMUL) - BOFF, bx = (r - (by + BOFF)) / BMUL - BOFF;
    const bc = [bx, by, bz];
    for (let i = 0; i < 3; i++) { if (bc[i] < lo[i]) lo[i] = bc[i]; if (bc[i] > hi[i]) hi[i] = bc[i]; }
  }
  if (!bits.size) return null;
  return { cell, ws, bits, lo: lo.map((x) => x * 8), hi: hi.map((x) => x * 8 + 8) }; // lo, hi: the boxes it spans, hi not included; ws: the size it was made at
}
// The map as arrays to keep with the scan's copy, and back. SOLID_VER: bump when the map is made differently, so an old
// one is built again.
const SOLID_VER = 3;
function packSolid(m) {
  const keys = new Float64Array(m.bits.size), bits = new Uint32Array(m.bits.size * 16);
  let i = 0;
  for (const [k, b] of m.bits) { keys[i] = k; bits.set(b, i * 16); i++; }
  return { solidKeys: keys, solidBits: bits, solidMeta: new Float64Array([SOLID_VER, m.cell, ...m.lo, ...m.hi, m.ws]) };
}
function unpackSolid(keys, bits, meta) {
  if (!keys || !bits || !meta || meta[0] !== SOLID_VER || meta.length < 9 || bits.length < keys.length * 16) return null;
  const map = new Map();
  for (let i = 0; i < keys.length; i++) map.set(keys[i], bits.subarray(i * 16, i * 16 + 16));
  return { cell: meta[1], ws: meta[8], bits: map, lo: [meta[2], meta[3], meta[4]], hi: [meta[5], meta[6], meta[7]] };
}
let sk = NaN, sb = null, smap = null;
function solidAt(m, ix, iy, iz) {
  const k = bkey(ix >> 3, iy >> 3, iz >> 3);
  if (k !== sk || m !== smap) { sk = k; smap = m; sb = m.bits.get(k) || null; }
  if (!sb) return false;
  const j = (ix & 7) | ((iy & 7) << 3) | ((iz & 7) << 6);
  return ((sb[j >> 5] >>> (j & 31)) & 1) === 1;
}
const NEAR = 0.05, SKIP = 1, mInv = new THREE.Matrix4(), vO = new THREE.Vector3(), vD = new THREE.Vector3();
// Where a line from `origin` along `dir` (world, length 1) first enters a solid box of this scan, in metres; null: none.
// Something the line starts in (a camera at floor level, a person against a hedge) does not count until it is out of it,
// up to a metre: the map thickens every surface by up to 10 cm, and a low line climbs out of a floor slowly.
function marchSolid(rt, origin, dir, far) {
  const m = rt.solid;
  mInv.copy(rt.mesh.matrixWorld).invert();
  vO.copy(origin).applyMatrix4(mInv); vD.copy(origin).add(dir).applyMatrix4(mInv).sub(vO);
  const o = [vO.x / m.cell, vO.y / m.cell, vO.z / m.cell], d = [vD.x / m.cell, vD.y / m.cell, vD.z / m.cell]; // boxes per metre along the line
  let t0 = NEAR, t1 = far;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < m.lo[k] || o[k] >= m.hi[k]) return null; continue; }
    let a = (m.lo[k] - o[k]) / d[k], b = (m.hi[k] - o[k]) / d[k];
    if (a > b) { const x = a; a = b; b = x; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
  }
  if (t0 > t1) return null;
  const cellOf = (k) => Math.min(m.hi[k] - 1, Math.max(m.lo[k], Math.floor(o[k] + d[k] * (t0 + 1e-9))));
  let ix = cellOf(0), iy = cellOf(1), iz = cellOf(2), t = t0;
  const sx = d[0] > 0 ? 1 : -1, sy = d[1] > 0 ? 1 : -1, sz = d[2] > 0 ? 1 : -1;
  const next = (i, k, s) => (d[k] === 0 ? Infinity : (i + (s > 0 ? 1 : 0) - o[k]) / d[k]);
  const step = (k) => (d[k] === 0 ? Infinity : Math.abs(1 / d[k]));
  let tx = next(ix, 0, sx), ty = next(iy, 1, sy), tz = next(iz, 2, sz);
  const dx = step(0), dy = step(1), dz = step(2);
  let inside = t0 <= NEAR; // it starts inside the map's bounds, so perhaps in something solid
  for (let n = 0; n < 200000 && t <= t1; n++) {
    if (solidAt(m, ix, iy, iz)) { if (!inside || t > NEAR + SKIP) return Math.max(t, NEAR); } else inside = false;
    if (tx <= ty && tx <= tz) { t = tx; tx += dx; ix += sx; } else if (ty <= tz) { t = ty; ty += dy; iy += sy; } else { t = tz; tz += dz; iz += sz; }
  }
  return null;
}
// The scan's size in the world (its scale): a map is made for one size, its boxes 10 cm at that size.
function worldScale(rt) { rt.mesh.updateMatrixWorld(true); return new THREE.Vector3().setFromMatrixScale(rt.mesh.matrixWorld).x || 1; }
const solidFits = (rt, m) => !!m && Math.abs(worldScale(rt) / (m.ws || 1) - 1) < 0.02;
// A scan scaled since its map was made gets a new one, quietly, while the Playbook asks the exact ray. It is kept with the
// scan's copy, as its size is the one the project uses.
function resolid(rt) {
  rt.solid = null;
  if (rt.solidBusy) return; // the build under way checks the size again when it ends
  rt.solidBusy = true;
  (async () => {
    let m = null;
    do { try { m = await buildSolid(rt); } catch { m = null; } } while (m && !solidFits(rt, m) && [...RT.values()].includes(rt));
    rt.solidBusy = false;
    if (![...RT.values()].includes(rt)) return; // removed meanwhile
    rt.solid = m;
    if (m && rt.ckey) SC.addArrays(rt.ckey, packSolid(m)).catch(() => { /* built again next time */ });
  })();
}
// Every visible scan has its map (one that could not be built is asked with the exact ray instead).
const solidReady = () => [...RT].every(([id, rt]) => rt.solid || !(A.S.scans.find((s) => s.id === id) || {}).visible);
// How far a line goes before something solid, in metres (null: nothing within `far`).
export function solidRay(origin, dir, far = 200) {
  const d = dir.clone().normalize();
  if (!solidReady()) { const h = castRay(origin.clone(), d, { far }); return h ? h.distance : null; }
  let best = null;
  for (const [id, rt] of RT) {
    const sc = A.S.scans.find((s) => s.id === id);
    if (!sc || !sc.visible || !rt.solid) continue;
    const t = marchSolid(rt, origin, d, far);
    if (t != null && (best == null || t < best)) best = t;
  }
  return best;
}
// The share of `pts` a camera at `from` sees: lines that get to within `slack` of the point. Without the map, the exact
// ray to the first point alone (as the Playbook asked before the map).
export function seenShare(from, pts, slack = 0.5) {
  if (!solidReady()) { const d = pts[0].clone().sub(from), L = d.length(), h = castRay(from.clone(), d.normalize()); return h && h.distance < L - slack ? 0 : 1; }
  let n = 0;
  for (const p of pts) {
    const d = p.clone().sub(from), L = d.length();
    if (L < 1e-6) { n++; continue; }
    const h = solidRay(from, d.divideScalar(L), L);
    if (h == null || h > L - slack) n++;
  }
  return n / pts.length;
}
export function solidInfo(id) { const rt = RT.get(id); return rt && rt.solid ? { cell: rt.solid.cell, bricks: rt.solid.bits.size } : null; }
export function pickAt(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  cam.updateMatrixWorld();
  raycaster.setFromCamera(ndc, cam);
  return castRay(raycaster.ray.origin.clone(), raycaster.ray.direction.clone(), { clip: true });
}
const DOWN = new THREE.Vector3(0, -1, 0);
// Floor lookup: sampled splat positions binned on a horizontal grid. Instant, so it can run
// while walking; falls back to a ray into the scan where the samples are too thin.
let floorIdx = null, overAt = null, overOpen = true; // overAt, overOpen: the last answer of openAbove (the roof cut)
export function buildFloorIndex() {
  floorIdx = null; overAt = null;
  let total = 0;
  for (const sc of A.S.scans) { const rt = RT.get(sc.id); if (rt && sc.visible && rt.samples) total += rt.samples.length / 3; }
  if (total < 100) return;
  const xs = new Float32Array(total), ys = new Float32Array(total), zs = new Float32Array(total);
  const v = new THREE.Vector3(); let k = 0;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const sc of A.S.scans) {
    const rt = RT.get(sc.id); if (!rt || !sc.visible || !rt.samples) continue;
    const m = rt.root.matrixWorld, sm = rt.samples;
    for (let i = 0; i < sm.length; i += 3) {
      v.set(sm[i], sm[i + 1], sm[i + 2]).applyMatrix4(m);
      xs[k] = v.x; ys[k] = v.y; zs[k] = v.z; k++;
      if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.z < z0) z0 = v.z; if (v.z > z1) z1 = v.z;
    }
  }
  let cell = 0.5;
  while ((x1 - x0) / cell > 2048 || (z1 - z0) / cell > 2048) cell *= 2;
  const nx = Math.floor((x1 - x0) / cell) + 1, nz = Math.floor((z1 - z0) / cell) + 1;
  const start = new Int32Array(nx * nz + 1);
  const cellOf = new Int32Array(total);
  for (let i = 0; i < total; i++) { const c = Math.floor((xs[i] - x0) / cell) + Math.floor((zs[i] - z0) / cell) * nx; cellOf[i] = c; start[c + 1]++; }
  for (let c = 0; c < nx * nz; c++) start[c + 1] += start[c];
  const fill = start.slice(0, nx * nz), sy = new Float32Array(total), sx = new Float32Array(total), sz = new Float32Array(total);
  for (let i = 0; i < total; i++) { const j = fill[cellOf[i]]++; sy[j] = ys[i]; sx[j] = xs[i]; sz[j] = zs[i]; }
  floorIdx = { x0, z0, cell, nx, nz, start, sy, sx, sz };
}
// Heights of the scan samples around a point, as a histogram: the raw material for finding floors.
// A floor is a height where many samples agree. Samples within half a metre are used when there
// are enough of them, so a step or a mezzanine edge is picked up when you reach it, not a metre late.
const BIN = 0.1, NB = 96, bins = new Uint16Array(NB);
function gather(x, z, lo, hi) {
  const f = floorIdx; if (!f) return 0;
  const ix = Math.floor((x - f.x0) / f.cell), iz = Math.floor((z - f.z0) / f.cell);
  const nb = Math.min(NB, Math.ceil((hi - lo) / BIN));
  for (const R of [0.3, 0.5, 0]) { // near samples first; the whole 3 x 3 block of cells if those are too few
    bins.fill(0); let n = 0; const R2 = R * R;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx, cz = iz + dz;
      if (cx < 0 || cz < 0 || cx >= f.nx || cz >= f.nz) continue;
      const c = cx + cz * f.nx;
      for (let i = f.start[c]; i < f.start[c + 1]; i++) {
        const y = f.sy[i]; if (y >= hi || y <= lo) continue;
        if (R && (f.sx[i] - x) * (f.sx[i] - x) + (f.sz[i] - z) * (f.sz[i] - z) > R2) continue;
        const b = Math.floor((y - lo) / BIN); if (b < nb) { bins[b]++; n++; }
      }
    }
    if (n >= (R ? 40 : 12)) return nb;
  }
  return 0;
}
// Dense layers in the histogram, each { y, n }: the count is two neighbouring bins together.
function layersIn(nb, lo) {
  let mx = 0; for (let b = 0; b < nb; b++) if (bins[b] > mx) mx = bins[b];
  const need = Math.max(3, mx * 0.18) * 1.6, out = [];
  for (let b = 0; b < nb - 1; b++) {
    const n = bins[b] + bins[b + 1]; if (n < need) continue;
    if ((b > 0 && bins[b - 1] + bins[b] > n) || (b < nb - 2 && bins[b + 1] + bins[b + 2] > n)) continue; // keep the peak of a run
    out.push({ y: lo + (bins[b] >= bins[b + 1] ? b + 0.5 : b + 1.5) * BIN, n });
  }
  return out;
}
// The floor you are standing on: the layer nearest `y`, up a step or down a drop, on whatever
// level that is. Something placed on a first floor stays on the first floor.
export function floorNear(x, z, y) {
  const lo = y - 1.35, nb = gather(x, z, lo, y + 0.75);
  if (nb) {
    let best = null, bs = 0;
    for (const l of layersIn(nb, lo)) { const d = Math.abs(l.y - y) / 0.45, sc = l.n / (1 + d * d); if (sc > bs) { bs = sc; best = l; } }
    if (best) return best.y;
  }
  return floorBelow(x, z, y - 1.3);
}
// The first floor under a height: the highest layer below it, not the lowest one in the building.
export function floorBelow(x, z, yTop) {
  const lo = yTop - NB * BIN, nb = gather(x, z, lo, yTop);
  if (!nb) return null;
  const ls = layersIn(nb, lo);
  return ls.length ? ls[ls.length - 1].y : null;
}
// Kept for callers that pass "a bit above my feet": the floor under the level you are on.
export function floorAt(x, z, yTop) { return floorNear(x, z, yTop - 0.7); }
// Visit sampled scan points inside a horizontal rectangle (used by the kit fit check).
export function forSamplesIn(minX, maxX, minZ, maxZ, cb, cap = 250000) {
  const f = floorIdx; if (!f) return false;
  const ix0 = Math.max(0, Math.floor((minX - f.x0) / f.cell)), ix1 = Math.min(f.nx - 1, Math.floor((maxX - f.x0) / f.cell));
  const iz0 = Math.max(0, Math.floor((minZ - f.z0) / f.cell)), iz1 = Math.min(f.nz - 1, Math.floor((maxZ - f.z0) / f.cell));
  let n = 0;
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const c = ix + iz * f.nx;
    for (let i = f.start[c]; i < f.start[c + 1]; i++) { cb(f.sx[i], f.sy[i], f.sz[i]); if (++n > cap) return true; }
  }
  return true;
}
export function groundBelow(pos, precise = true) {
  const g = floorBelow(pos.x, pos.z, pos.y - 0.15);
  if (g != null) return g;
  const hit = castRay(pos.clone(), DOWN, { precise, far: 200 });
  return hit ? hit.point.y : null;
}

// ---------- navigation ----------
const keys = new Set();
const vel = new THREE.Vector3();
let drag = null;
let pivot = null;

export const navHooks = { moved: () => {}, moveEnd: () => {}, click: () => {}, dblclick: () => {}, blocked: () => false, zoomLens: () => {}, focusPull: () => {} };
let moveEndTimer = 0;
function notifyMoved() {
  markMotion();
  navHooks.moved();
  clearTimeout(moveEndTimer);
  moveEndTimer = setTimeout(() => navHooks.moveEnd(), 350);
  invalidate();
}
// Keys drive the camera only when they are not going into a text box, and never from behind a dialog or the shot list.
// A slider takes its own arrow keys. While a job borrows the view (#app.busy: the floor plan, the shot list) no key moves it.
const typing = (e) => { const t = e.target; return t && ((t.tagName === 'INPUT' && (t.type === 'range' ? /^(Arrow|Page|Home|End)/.test(e.code) : !/^(checkbox|radio|color|button|file)$/.test(t.type))) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
const viewBusy = () => { const a = document.getElementById('app'); return !!(a && a.classList.contains('busy')); };
const covered = () => { const m = document.getElementById('modal'), s = document.getElementById('sheet'); return !!((m && !m.hidden) || (s && !s.hidden)) || viewBusy(); };
export const isKeyDown = (code) => keys.has(code);
window.addEventListener('keydown', (e) => { if (typing(e) || e.metaKey || e.ctrlKey || covered()) { keys.clear(); return; } keys.add(e.code); });
window.addEventListener('keyup', (e) => { keys.delete(e.code); });
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  // Leave a box being typed in first, so what it applies (and the gizmo redrawn for it) is in place before the press
  // is read: the gizmo then drags from where the item now is.
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (navHooks.blocked(e)) return;
  canvas.setPointerCapture(e.pointerId);
  const kind = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : e.altKey ? 'orbit' : 'look';
  drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, kind, moved: false, button: e.button };
  if (kind === 'orbit') { const hit = pickAt(e.clientX, e.clientY); pivot = hit ? hit.point : cam.position.clone().add(cam.getWorldDirection(new THREE.Vector3()).multiplyScalar(5)); }
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
  drag.moved = true;
  if (navLocked()) return;
  const k = (cam.fov / 60) * 0.0032;
  if (A.U.plan) {
    const s = (cam.position.y - planBase()) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * 2 / view.h; // the floor the plan is of, so the floor stays under the pointer upstairs too
    if (drag.kind === 'pan' || drag.kind === 'look') { cam.translateX(-dx * s); cam.translateY(dy * s); }
    else cam.rotation.z -= dx * 0.005;
  } else if (drag.kind === 'look') {
    cam.rotation.y -= dx * k; cam.rotation.x = clamp(cam.rotation.x - dy * k, -1.55, 1.55);
  } else if (drag.kind === 'pan') {
    const s = A.U.speed * 0.004;
    cam.translateX(-dx * s); cam.position.y += dy * s;
  } else if (drag.kind === 'orbit' && pivot) {
    const off = cam.position.clone().sub(pivot);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta -= dx * 0.006; sph.phi = clamp(sph.phi - dy * 0.006, 0.05, Math.PI - 0.05);
    cam.position.copy(pivot).add(off.setFromSpherical(sph));
    const roll = cam.rotation.z;
    cam.lookAt(pivot); cam.rotation.z = roll;
  }
  notifyMoved();
});
canvas.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.moved && d.button === 0) navHooks.click(e);
});
canvas.addEventListener('dblclick', (e) => navHooks.dblclick(e));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (navLocked()) return;
  if (e.altKey && A.U.look) { navHooks.focusPull(-e.deltaY); return; }
  if ((e.ctrlKey || e.metaKey) && A.U.look) { navHooks.zoomLens(-e.deltaY); return; }
  const amt = -e.deltaY * 0.0022 * A.U.speed * (e.shiftKey ? 4 : 1);
  if (A.U.plan) cam.position.y = Math.max(planBase() + 1, cam.position.y * (1 - clamp(amt * 0.08, -0.3, 0.3)));
  else cam.translateZ(-amt);
  notifyMoved();
}, { passive: false });

export function planFloor() { let g = 0, n = 0; for (const s of A.S.scans) { const st = statCache.get(s.id); if (st) { g += st.ground; n++; } } return n ? g / n : 0; }
// The floor of the level the plan is of (upstairs when the plan was drawn there): what the Plan's scale bar measures from.
export function planBase() { return A.U.planLevel ?? planFloor(); }
const statCache = new Map();
export function refreshStats() { statCache.clear(); for (const s of A.S.scans) { const st = scanStats(s); if (st) statCache.set(s.id, st); } buildFloorIndex(); }
export const getStats = (id) => statCache.get(id);

// While scrubbing or playing a move the pose comes from the timeline, not from the keyboard.
export function navLocked() {
  if (A.U.cutPlaying || A.U.recording || A.U.cutOpen) return true; // the review screen is for watching
  if (A.U.pbPreview || viewBusy()) return true; // a Playbook picture, the floor plan or the shot list has the view
  return !!A.U.look && (A.U.playing || A.U.lock);
}

const fwd = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3();
function updateNav(dt) {
  if (navLocked()) { vel.set(0, 0, 0); return; }
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const u = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  // With a shot's timeline open the left and right arrows step frames, so they must not also turn the camera.
  const tl = A.U.look || (A.U.sel && (A.U.sel.t === 'shot' || (A.U.sel.t === 'prop' && A.U.keepShot)));
  const yaw = tl ? 0 : (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
  const pit = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
  const boost = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 4 : 1) * (keys.has('AltLeft') || keys.has('AltRight') ? 0.2 : 1);
  const sp = A.U.speed * boost;
  const target = tmp.set(0, 0, 0);
  if (A.U.plan) {
    cam.getWorldDirection(fwd);
    right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    const upv = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const scale = Math.max(1, (cam.position.y - planBase()) * 0.25);
    target.addScaledVector(upv, f * sp * scale * 0.4).addScaledVector(right, r * sp * scale * 0.4);
    target.y = 0;
    cam.position.y = Math.max(planBase() + 1, cam.position.y * (1 - u * dt * 0.9));
  } else {
    cam.getWorldDirection(fwd);
    right.set(1, 0, 0).applyQuaternion(cam.quaternion); right.y = 0; right.normalize();
    target.addScaledVector(fwd, f * sp).addScaledVector(right, r * sp);
    target.y += u * sp;
  }
  vel.lerp(target, 1 - Math.exp(-dt * 12));
  let moved = false;
  if (vel.lengthSq() > 1e-5) { cam.position.addScaledVector(vel, dt); moved = true; } else vel.set(0, 0, 0);
  if (yaw || pit) {
    if (A.U.plan) cam.rotation.z += yaw * dt * 1.2;
    else { cam.rotation.y += yaw * dt * 1.4; cam.rotation.x = clamp(cam.rotation.x + pit * dt * 1.0, -1.55, 1.55); }
    moved = true;
  }
  if (moved) notifyMoved();
}

// resume: back from a job that stepped out of the plan (the Cut, the shot list): the plan as the user left it.
export function enterPlan(on, resume) {
  A.U.plan = on;
  if (on) {
    A.U.look = null;
    refreshStats();
    let mn = new THREE.Vector3(Infinity, Infinity, Infinity), mx = new THREE.Vector3(-Infinity, -Infinity, -Infinity), any = false;
    for (const st of statCache.values()) { mn.min(st.min); mx.max(st.max); any = true; }
    planSaved = { p: cam.position.clone(), r: cam.rotation.clone() };
    { // the plan is of the level you are on: standing upstairs gives the upstairs plan, sliced just above head height
      const p = cam.position, fl = floorBelow(p.x, p.z, p.y + 0.2);
      A.U.planLevel = fl != null && p.y - fl < 2.6 && fl - planFloor() > 1.2 ? fl : planFloor();
      A.U.planCutY = A.U.planLevel + roofHeight();
    }
    cam.fov = 22;
    const cx = any ? (mn.x + mx.x) / 2 : cam.position.x, cz = any ? (mn.z + mx.z) / 2 : cam.position.z;
    // The stage is measured now: the layout may have just changed (a camera left, the Cut closed) and view only follows at the next resize.
    const sr = stage.getBoundingClientRect(), asp = Math.max(1, sr.width) / Math.max(1, sr.height);
    const span = any ? Math.max(mx.x - mn.x, (mx.z - mn.z) * asp) : 30;
    const hgt = (span * 0.6) / Math.tan(THREE.MathUtils.degToRad(11)) / Math.max(1, asp);
    cam.position.set(cx, (any ? mn.y : 0) + Math.max(8, hgt), cz);
    cam.rotation.set(-Math.PI / 2, 0, 0);
    if (resume && planLeft) { cam.position.copy(planLeft.p); cam.rotation.copy(planLeft.r); A.U.planLevel = planLeft.level; A.U.planCutY = planLeft.cutY; }
    planLeft = null;
  } else if (planSaved) {
    planLeft = { p: cam.position.clone(), r: cam.rotation.clone(), level: A.U.planLevel, cutY: A.U.planCutY };
    cam.position.copy(planSaved.p); cam.rotation.copy(planSaved.r); planSaved = null;
  }
  invalidate();
}
let planSaved = null, planLeft = null;
// Cut away the roof: one setting for the Scene and the Plan. The scan above a height (measured from the floor of the
// level the plan is of) is not drawn, so you can see inside from above. In the Plan it always cuts; in the Scene only
// once the view rises above that height and out from under the scan, so a ceiling seen from inside stays (upstairs, or
// high in a tall hall, the room is not sliced away round you). A camera's own picture (looking through it, the Cut,
// videos, frames, Playbook pictures) always has the whole scan: no real camera can take a roof away.
export const roofHeight = () => { const L = A.S.look; return L && Number.isFinite(L.roofH) ? L.roofH : 2.3; };
export function roofCut() {
  const L = A.S.look, U = A.U;
  if (!L || L.roofOn === false || U.look || U.cutOpen || U.recording || U.pbPreview) return null;
  const y = (U.planLevel ?? planFloor()) + roofHeight();
  if (U.plan) U.planCutY = y;
  return U.plan || (cam.position.y > y && openAbove()) ? y : null;
}
// Whether the view is out in the open, with no scan over it within a metre round: asked again only once the view moves
// (or the scans change, see buildFloorIndex).
function openAbove() {
  const p = cam.position, f = floorIdx; if (!f) return true;
  if (overAt && overAt.distanceToSquared(p) < 0.01) return overOpen;
  overAt = (overAt || new THREE.Vector3()).copy(p);
  const ix = Math.floor((p.x - f.x0) / f.cell), iz = Math.floor((p.z - f.z0) / f.cell); let n = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const cx = ix + dx, cz = iz + dz; if (cx < 0 || cz < 0 || cx >= f.nx || cz >= f.nz) continue;
    const c = cx + cz * f.nx;
    for (let i = f.start[c]; i < f.start[c + 1]; i++) if (f.sy[i] > p.y + 0.3 && (f.sx[i] - p.x) ** 2 + (f.sz[i] - p.z) ** 2 < 1) n++;
  }
  return (overOpen = n < 12);
}
let roofWas = null;

// ---------- frame loop ----------
export const frameHooks = { pre: () => {}, post: () => {}, picture: () => null }; // picture: what the final pass does to this frame (main.js)
// Quality follows what you are doing: lighter while the camera moves, everything the scan has
// once it stops. `auto` trims the moving resolution further if the frame rate drops.
const QUALITY = {
  fast: { moveRes: 0.5, stillRes: 0.75, moveDetail: 0.7, stillDetail: 1.5 },
  balanced: { moveRes: 0.7, stillRes: 1, moveDetail: 1.1, stillDetail: 2.6 },
  best: { moveRes: 1, stillRes: 1, moveDetail: 2.4, stillDetail: 4.5 },
};
let lastMotion = 0, still = false, autoScale = 1, autoDetail = 1, stillMul = 1, stillProbe = 0, curRatio = 0, curDetail = 0;
export const markMotion = () => { lastMotion = performance.now(); };
// Picture quality Auto (the default): it starts from what this computer's graphics look able to do, and steps down a
// level when the picture keeps drawing slowly while you move. It never climbs back to a level that was too slow.
const LEVELS = ['fast', 'balanced', 'best'];
let autoQ = null, autoTop = null, gpuName = null; const autoBad = new Set();
function guessLevel() {
  if (gpuName == null) { gpuName = ''; try { const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); gpuName = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''); } catch { /* the browser does not say */ } }
  const g = gpuName, cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
  if (/swiftshader|llvmpipe|software|basic render/i.test(g)) return 'fast';
  if (/rtx\s*(20[78]0|30[789]0|40[789]0|50[789]0|a[456]000)|rx\s*(6[789]\d0|7[789]\d0|90[67]0)|apple m\d+ (max|ultra)/i.test(g)) return 'best';
  if (/nvidia|geforce|quadro|rtx|radeon (rx|pro)|apple m\d/i.test(g)) return 'balanced';
  if (/intel|uhd|iris|radeon|adreno|mali|powervr/i.test(g)) return 'fast'; // graphics built into the processor
  return cores >= 8 && mem >= 8 ? 'balanced' : 'fast';
}
export function qualityNow() {
  if (A.U.quality !== 'auto') return QUALITY[A.U.quality] ? A.U.quality : 'balanced';
  if (!autoQ) autoQ = autoTop = guessLevel();
  return autoQ;
}
// Choosing a quality by hand starts the frame-rate watch again.
export function setQuality(v) { A.U.quality = v; slowFor = okFor = fastFor = 0; view.slow = false; applyQuality(true); }
// "Running slowly": the picture stays under about 18 frames a second for 3 seconds while it is changing. Auto first
// steps down; the warning shows once there is nothing left to step down to. Fixed by about 6 seconds of smooth drawing.
let slowFor = 0, okFor = 0, fastFor = 0;
function pace() {
  if ((still && !A.U.playing) || A.U.recording || A.U.recRatio || A.U.pbPreview || viewBusy() || document.hidden) return; // judged only while the picture is changing
  const fps = view.fps, auto = A.U.quality === 'auto', lv = LEVELS.indexOf(qualityNow());
  if (fps < 18) { slowFor += 0.5; okFor = fastFor = 0; } else if (fps >= 26) { okFor += 0.5; slowFor = Math.max(0, slowFor - 0.5); fastFor = fps > 50 ? fastFor + 0.5 : 0; }
  if (slowFor >= 3) {
    slowFor = 0;
    if (auto && lv > 0) { autoBad.add(autoQ); autoQ = LEVELS[lv - 1]; autoScale = autoDetail = 1; applyQuality(true); }
    else view.slow = true;
  }
  if (okFor >= 6) view.slow = false;
  if (auto && fastFor >= 10 && lv < LEVELS.indexOf(autoTop) && !autoBad.has(LEVELS[lv + 1])) { fastFor = 0; autoQ = LEVELS[lv + 1]; applyQuality(true); }
}
let crop = null; // { px }: only the frame is drawn, px on its longer side (cropGate)
function applyQuality(force) {
  const q = QUALITY[qualityNow()] || QUALITY.balanced;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ratio = A.U.recRatio ? A.U.recRatio : dpr * (still ? q.stillRes * Math.max(0.7, stillMul) : q.moveRes * autoScale);
  const detail = (A.U.recRatio ? q.stillDetail : still ? q.stillDetail * stillMul : q.moveDetail * autoDetail) * (A.U.detailMul || 1);
  if (crop && view.gate) { // the canvas takes the frame's shape and the camera draws only the frame: see cropGate
    const g = view.gate, gl = renderer.getContext(), vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const lim = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), vp[0], vp[1], renderer.capabilities.maxTextureSize);
    const s = Math.min(crop.px / Math.max(1, g.w, g.h), lim / Math.max(1, g.w, g.h), Math.sqrt(36e6 / Math.max(1, g.w * g.h)));
    const W = Math.max(1, Math.round(g.w * s)), H = Math.max(1, Math.round(g.h * s));
    if (force || canvas.width !== W || canvas.height !== H || renderer.getPixelRatio() !== 1) { renderer.setPixelRatio(1); renderer.setSize(W, H, false); invalidate(); }
    cam.setViewOffset(view.w, view.h, g.x, g.y, g.w, g.h); view.crop = { x: g.x, y: g.y, w: g.w, h: g.h }; curRatio = 0;
  } else if (force || Math.abs(ratio - curRatio) > 0.02) { curRatio = ratio; renderer.setPixelRatio(ratio); renderer.setSize(view.w, view.h, false); invalidate(); }
  if (Math.abs(detail - curDetail) > 0.01) { curDetail = detail; spark.lodSplatScale = detail; invalidate(); }
}
function resize() {
  const r = stage.getBoundingClientRect();
  view.w = Math.max(1, r.width); view.h = Math.max(1, r.height);
  applyQuality(true);
}
// Splat edges are fixed to the trained look (see the top of this file). 'fine' is kept only for comparing, from the console.
export function applyFilter() { const fine = A.U.filter === 'fine'; spark.preBlurAmount = fine ? 0 : 0.3; spark.blurAmount = fine ? 0.3 : 0; touchSplats(); }
new ResizeObserver(resize).observe(stage);
export const applyResolution = resize;

let last = performance.now(), lastRender = 0, fpsAcc = 0, fpsN = 0;
// A held picture: while a frame is drawn on its own (a saved frame, the video, the paused Cut monitor building its motion
// blur) the loop leaves the view alone and asks hold(now) instead; false ends the hold and the loop carries on as usual.
let hold = null;
export function holdView(fn) { hold = fn || null; if (!hold) invalidate(); }
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (hold) { const fn = hold; let keep = false; try { keep = fn(now); } catch (err) { console.warn(err); } if (keep) return; if (hold === fn) hold = null; dirty = true; if (hold) return; }
  updateNav(dt);
  frameHooks.pre(dt);
  const nowStill = !A.U.playing && now - lastMotion > 260;
  // The sharp frame drawn when the camera stops must not freeze the app: if the last one took long, the next is lighter.
  if (stillProbe && now > stillProbe) { const gap = now - stillProbe; stillProbe = 0; if (qualityNow() !== 'best') { if (gap > 220) stillMul = Math.max(0.35, stillMul * 0.75); else if (gap < 70 && stillMul < 1) stillMul = Math.min(1, stillMul * 1.1); } }
  if (nowStill !== still) { still = nowStill; applyQuality(false); if (still) stillProbe = -1; }
  { const rc = roofCut(); if (rc !== roofWas) { roofWas = rc; viewerHooks.roof(); } } // the view rose above the roof, or came back down
  if (!still && qualityNow() !== 'best' && fpsN === 0 && view.fps) { // once per fps sample while moving
    if (view.fps < 26) { if (autoScale > 0.5) autoScale *= 0.85; else if (autoDetail > 0.35) autoDetail *= 0.85; applyQuality(false); }
    else if (view.fps > 50) { if (autoDetail < 1) autoDetail = Math.min(1, autoDetail * 1.1); else if (autoScale < 1) autoScale = Math.min(1, autoScale * 1.08); applyQuality(false); }
  }
  if (dirty || now - lastRender > 400) {
    dirty = false; lastRender = now;
    cam.aspect = view.w / view.h;
    cam.updateProjectionMatrix();
    renderer.render(scene, cam); finalPass.apply(frameHooks.picture());
    if (stillProbe === -1) stillProbe = now;
    frameHooks.post();
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { view.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; pace(); }
  }
}
export function start() { resize(); requestAnimationFrame(loop); }

// Render now and return the canvas, for frame grabs taken in the same tick.
export function renderNow() { renderRaw(); finalPass.apply(frameHooks.picture()); return canvas; }
// The scene as drawn, before the final pass: one moment of a motion blur.
export function renderRaw() { cam.aspect = view.w / view.h; cam.updateProjectionMatrix(); renderer.render(scene, cam); return canvas; }

// ---------- frames drawn on their own ----------
// Spark sorts the splats for the view on a worker, a frame or more behind the camera, so a frame drawn the moment the
// camera has moved can have its splats in the order meant for the last view. A frame drawn on its own (a saved frame, a
// frame of the video, each moment of a motion blur) waits until the sort is for where the camera is now: sortReady asks
// for that sort (as drawing a frame would) and says whether it has landed, with Spark's own test for "the camera moved".
const _sp = new THREE.Vector3(), _sd = new THREE.Vector3();
export function sortReady() {
  if (!RT.size || !spark.sortedCenter) return true; // no scan: nothing to sort
  cam.updateMatrixWorld(); cam.getWorldPosition(_sp); cam.getWorldDirection(_sd);
  if (!spark.sorting && !spark.sortDirty && spark.sortedCenter.distanceTo(_sp) <= 0.0011 && spark.sortedDir.dot(_sd) >= 0.9989) return true;
  spark.updateInternal({ scene, camera: cam, autoUpdate: true }).catch(() => {});
  return false;
}
// Waits for that sort, up to ms (a slow computer still gets its frame); abort() is asked as it waits. True once sorted.
export async function sortSettled(ms = 800, abort) {
  const t0 = performance.now();
  while (!sortReady()) {
    if ((abort && abort()) || performance.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 4)); // the sort runs on a worker and a GPU read-back, not on the frame clock
  }
  return true;
}
// Keeps drawing for ms so the scan's detail catches up with a new view while the loop is held (the picture on screen is
// the frozen one, see cropGate).
export async function settleView(ms, abort) {
  const t0 = performance.now();
  do { renderRaw(); await new Promise((r) => requestAnimationFrame(r)); } while (performance.now() - t0 < ms && !(abort && abort()));
}
// The frame alone, px pixels on its longer side: the canvas takes the frame's shape and the camera draws only what is
// inside the frame (a view offset over the gate), so a tall 9:16 frame gets its full 3840 pixels where drawing the whole
// wide view that big would not fit the graphics card. The picture on screen is frozen meanwhile (a copy laid over the
// canvas), and the grade and the fisheye run on the frame as they do live (main.js reads view.crop). uncrop puts the
// view back exactly. Call again for a new frame shape (each shot of a video).
const fz = document.createElement('canvas');
fz.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none';
canvas.after(fz);
export function cropGate(px) {
  if (!view.gate) return null;
  if (!crop) { renderNow(); fz.width = canvas.width; fz.height = canvas.height; fz.getContext('2d').drawImage(canvas, 0, 0); fz.style.display = 'block'; }
  crop = { px }; applyQuality(true);
  return { w: canvas.width, h: canvas.height };
}
export function uncrop() { // true if there was a crop to undo (the view is then at its live size again)
  if (!crop) return false;
  crop = null; view.crop = null; cam.clearViewOffset(); applyQuality(true);
  renderNow(); // the live picture is on the canvas before the frozen one is lifted: no blank frame between
  fz.style.display = 'none'; fz.width = fz.height = 1;
  return true;
}
// While a video is made, each finished frame is shown in its place on the frozen picture, so the screen follows along.
export function freezeShow() {
  const g = view.gate; if (!crop || !g || fz.style.display === 'none') return;
  const k = fz.width / view.w; fz.getContext('2d').drawImage(canvas, 0, 0, canvas.width, canvas.height, g.x * k, g.y * k, g.w * k, g.h * k);
}
// Motion blur, drawn by main.js moment by moment (grade.js keeps the sum): can, start an empty sum, add the frame just
// drawn with renderRaw, show the average graded as this frame would be, free the memory.
export const blur = {
  can: () => finalPass.canBlur(),
  start: () => finalPass.blurStart(),
  add: () => finalPass.blurAdd(),
  show: () => finalPass.blurShow(frameHooks.picture()),
  free: () => finalPass.blurFree(),
};
