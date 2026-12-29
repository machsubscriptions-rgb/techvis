// The closest points of two things, from their real shapes: a hand held out counts, the empty corner of a box does not.
//
// Each mesh gets a tree of balls: a ball round all of it, two round its halves, and so on down to a few triangles. A ball
// stays a ball however the thing is moved or turned, so a person can walk and nothing is made again. A ball is halved only
// when somebody looks into it, so a model of a hundred thousand triangles costs next to nothing where it is far away.
// Two trees are gone down together, nearer balls first, leaving out every pair that is already further than the best.
import * as THREE from 'three';

const LEAF = 4;          // triangles in the smallest balls
const MOST = 150000;     // triangles in one mesh: above that the box round the mesh is used, and the answer says so
const trees = new WeakMap(), bodies = new WeakMap(), pairs = new Map();
const _v = new THREE.Vector3(), _boxG = new THREE.BoxGeometry(1, 1, 1);

function trisOf(mesh, boxed) { // nine numbers a triangle, in the mesh's own space
  const g = mesh.geometry;
  if (boxed) {
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, s = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3()), p = _boxG.attributes.position, ix = _boxG.index, out = new Float32Array(ix.count * 3);
    for (let i = 0; i < ix.count; i++) { const k = ix.getX(i); out[i * 3] = p.getX(k) * s.x + c.x; out[i * 3 + 1] = p.getY(k) * s.y + c.y; out[i * 3 + 2] = p.getZ(k) * s.z + c.z; }
    return out;
  }
  const p = g.attributes.position, ix = g.index, n = Math.floor((ix ? ix.count : p.count) / 3) * 3, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = ix ? ix.getX(i) : i;
    if (mesh.isSkinnedMesh) { mesh.getVertexPosition(k, _v); out[i * 3] = _v.x; out[i * 3 + 1] = _v.y; out[i * 3 + 2] = _v.z; }
    else { out[i * 3] = p.getX(k); out[i * 3 + 1] = p.getY(k); out[i * 3 + 2] = p.getZ(k); }
  }
  return out;
}
function treeOf(mesh) {
  const g = mesh.geometry, p = g.attributes.position, key = mesh.isSkinnedMesh ? mesh : g, ver = p.version ?? 0, was = trees.get(key);
  if (was && was.p === p && was.ver === ver) return was;
  const rough = Math.floor((g.index ? g.index.count : p.count) / 3) > MOST, T = trisOf(mesh, rough), n = T.length / 9, order = new Uint32Array(n); for (let i = 0; i < n; i++) order[i] = i;
  const tree = { p, ver, T, n, order, balls: [], left: [], right: [], start: [], many: [], rough }; if (n) ballOf(tree, 0, n); // left: 0 not halved yet
  trees.set(key, tree); return tree;
}
function ballOf(t, from, to) { // a new ball round some of the triangles; its number
  const T = t.T, order = t.order, me = t.left.length; let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, r2 = 0;
  for (let i = from; i < to; i++) { const o = order[i] * 9; for (let k = o; k < o + 9; k += 3) { const x = T[k], y = T[k + 1], z = T[k + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; } }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  for (let i = from; i < to; i++) { const o = order[i] * 9; for (let k = o; k < o + 9; k += 3) { const x = T[k] - cx, y = T[k + 1] - cy, z = T[k + 2] - cz, d = x * x + y * y + z * z; if (d > r2) r2 = d; } }
  t.left.push(0); t.right.push(0); t.start.push(from); t.many.push(to - from); t.balls.push(cx, cy, cz, Math.sqrt(r2)); return me;
}
function halve(t, me) {
  const T = t.T, order = t.order, from = t.start[me], to = from + t.many[me], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], mid = (q, a) => T[q * 9 + a] + T[q * 9 + 3 + a] + T[q * 9 + 6 + a]; // three times the middle of a triangle
  for (let i = from; i < to; i++) for (let a = 0; a < 3; a++) { const v = mid(order[i], a); if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  let a = 0; if (hi[1] - lo[1] > hi[a] - lo[a]) a = 1; if (hi[2] - lo[2] > hi[a] - lo[a]) a = 2;
  const at = (lo[a] + hi[a]) / 2; let i = from, j = to - 1;
  while (i <= j) { if (mid(order[i], a) < at) i++; else { const q = order[i]; order[i] = order[j]; order[j] = q; j--; } }
  if (i === from || i === to) i = (from + to) >> 1; // all in one spot: halved as they come
  t.left[me] = ballOf(t, from, i); t.right[me] = ballOf(t, i, to);
}

// What a thing is made of now, and where each part is. rev goes up when anything of it has moved or changed.
function bodyOf(root) {
  root.updateWorldMatrix(true, true);
  const list = []; const go = (o) => { if (o !== root && !o.visible) return; if (o.isMesh && !o.userData.guide && o.geometry && o.geometry.attributes.position) list.push(o); for (const c of o.children) go(c); }; go(root);
  let b = bodies.get(root); if (!b) bodies.set(root, b = { id: root.id, rev: 0, parts: [], rough: false });
  let moved = false; const parts = [];
  for (const o of list) {
    const tree = treeOf(o); if (!tree.n) continue;
    const e = o.matrixWorld.elements, was = b.parts[parts.length]; let part = was && was.mesh === o && was.tree === tree ? was : null, same = !!part;
    if (part) for (let i = 0; i < 16; i++) if (part.m[i] !== e[i]) { same = false; break; }
    if (!part) part = { mesh: o, tree, m: new Float64Array(16), s: 1, moves: 0, kept: new Map() };
    if (!same) { moved = true; part.moves++; part.m.set(e); part.s = o.matrixWorld.getMaxScaleOnAxis(); }
    parts.push(part);
  }
  if (moved || parts.length !== b.parts.length) { b.rev++; b.parts = parts; b.rough = parts.some((p) => p.tree.rough); }
  return b;
}

// ---------- two triangles ----------
const best = { d2: Infinity, p: [0, 0, 0], q: [0, 0, 0], at: null }; // the closest so far: p on the first thing, q on the second
let here = null; // the pair of small balls being looked at
function take(d2, px, py, pz, qx, qy, qz, flip) {
  if (!(d2 < best.d2)) return; best.d2 = d2; best.at = here; const p = flip ? best.q : best.p, q = flip ? best.p : best.q;
  p[0] = px; p[1] = py; p[2] = pz; q[0] = qx; q[1] = qy; q[2] = qz;
}
const _q = new Float64Array(3);
function onTri(px, py, pz, t, o) { // the point of a triangle nearest to a point, into _q; how far, squared
  const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8], abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz; let v = 0, w = 0;
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3 || 1);
      else {
        const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) w = 1;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6 || 1);
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); v = 1 - w; }
            else { const k = 1 / (va + vb + vc || 1); v = vb * k; w = vc * k; }
          }
        }
      }
    }
  }
  const qx = ax + abx * v + acx * w, qy = ay + aby * v + acy * w, qz = az + abz * v + acz * w, x = px - qx, y = py - qy, z = pz - qz;
  _q[0] = qx; _q[1] = qy; _q[2] = qz; return x * x + y * y + z * z;
}
function pointTri(px, py, pz, t, flip) { const d = onTri(px, py, pz, t, 0); if (d < best.d2) take(d, px, py, pz, _q[0], _q[1], _q[2], flip); }
const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function edgeEdge(A, i, i2, B, j, j2) { // the nearest points of two edges
  const px = A[i], py = A[i + 1], pz = A[i + 2], ux = A[i2] - px, uy = A[i2 + 1] - py, uz = A[i2 + 2] - pz, qx = B[j], qy = B[j + 1], qz = B[j + 2], vx = B[j2] - qx, vy = B[j2 + 1] - qy, vz = B[j2 + 2] - qz;
  const rx = px - qx, ry = py - qy, rz = pz - qz, a = ux * ux + uy * uy + uz * uz, e = vx * vx + vy * vy + vz * vz, f = vx * rx + vy * ry + vz * rz; let s = 0, t = 0;
  if (a <= 1e-14) t = e <= 1e-14 ? 0 : c01(f / e);
  else {
    const c = ux * rx + uy * ry + uz * rz;
    if (e <= 1e-14) s = c01(-c / a);
    else { const b = ux * vx + uy * vy + uz * vz, den = a * e - b * b; s = den > 1e-12 * a * e ? c01((b * f - c * e) / den) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = c01(-c / a); } else if (t > 1) { t = 1; s = c01((b - c) / a); } }
  }
  const x1 = px + ux * s, y1 = py + uy * s, z1 = pz + uz * s, x2 = qx + vx * t, y2 = qy + vy * t, z2 = qz + vz * t, x = x1 - x2, y = y1 - y2, z = z1 - z2;
  take(x * x + y * y + z * z, x1, y1, z1, x2, y2, z2, false);
}
const h = new Float64Array(3);
function crosses(E, t) { // an edge of one goes through the face of the other: they are in each other
  const ax = t[0], ay = t[1], az = t[2], ux = t[3] - ax, uy = t[4] - ay, uz = t[5] - az, vx = t[6] - ax, vy = t[7] - ay, vz = t[8] - az, nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  for (let k = 0; k < 3; k++) h[k] = (E[k * 3] - ax) * nx + (E[k * 3 + 1] - ay) * ny + (E[k * 3 + 2] - az) * nz;
  if ((h[0] > 0 && h[1] > 0 && h[2] > 0) || (h[0] < 0 && h[1] < 0 && h[2] < 0)) return false;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, D = uu * vv - uv * uv; if (D <= 0) return false;
  for (let k = 0; k < 3; k++) {
    const l = (k + 1) % 3; if (h[k] === h[l] || h[k] * h[l] > 0) continue; const s = h[k] / (h[k] - h[l]), i = k * 3, j = l * 3;
    const x = E[i] + (E[j] - E[i]) * s, y = E[i + 1] + (E[j + 1] - E[i + 1]) * s, z = E[i + 2] + (E[j + 2] - E[i + 2]) * s, wx = x - ax, wy = y - ay, wz = z - az, wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz;
    const m = (vv * wu - uv * wv) / D, n = (uu * wv - uv * wu) / D; if (m >= 0 && n >= 0 && m + n <= 1) { take(0, x, y, z, x, y, z, false); return true; }
  }
  return false;
}
// The triangles of a small ball, where they are now, and the boxes round them. Kept with the part until it moves: going down
// the two trees asks for the same few again and again.
const ta = new Float64Array(9), tb = new Float64Array(9);
function load(P, node) {
  let s = P.kept.get(node); if (s && s.moves === P.moves) return s;
  if (!s && P.kept.size > 4000) P.kept.clear(); // a very detailed model, looked at from all sides
  if (!s) P.kept.set(node, s = { moves: 0, n: 0, t: new Float64Array(P.tree.many[node] * 9), box: new Float64Array(P.tree.many[node] * 6) });
  const t = P.tree, m = P.m, n = t.many[node], from = t.start[node], out = s.t; s.moves = P.moves; s.n = n;
  for (let i = 0; i < n; i++) { const o = t.order[from + i] * 9; for (let k = 0; k < 9; k += 3) { const x = t.T[o + k], y = t.T[o + k + 1], z = t.T[o + k + 2]; out[i * 9 + k] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[i * 9 + k + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; out[i * 9 + k + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; } }
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { const u = out[i * 9 + a], v = out[i * 9 + 3 + a], w = out[i * 9 + 6 + a]; s.box[i * 6 + a] = Math.min(u, v, w); s.box[i * 6 + 3 + a] = Math.max(u, v, w); }
  return s;
}
function boxes(p, i, q, j) { // how far apart the boxes round two triangles are, squared: the triangles are no nearer
  let d = 0; for (let a = 0; a < 3; a++) { const g = Math.max(p[i + a] - q[j + 3 + a], q[j + a] - p[i + 3 + a]); if (g > 0) d += g * g; } return d;
}
function leaf(A, i, B, j) {
  here = [A, i, B, j]; const a = load(A, i), b = load(B, j);
  for (let x = 0; x < a.n; x++) {
    for (let k = 0; k < 9; k++) ta[k] = a.t[x * 9 + k];
    for (let y = 0; y < b.n; y++) {
      const gap = boxes(a.box, x * 6, b.box, y * 6); if (gap > 0 && gap >= best.d2) continue;
      for (let k = 0; k < 9; k++) tb[k] = b.t[y * 9 + k];
      if (gap === 0 && (crosses(ta, tb) || crosses(tb, ta))) return;
      for (let k = 0; k < 9; k += 3) { pointTri(ta[k], ta[k + 1], ta[k + 2], tb, false); pointTri(tb[k], tb[k + 1], tb[k + 2], ta, true); }
      for (let k = 0; k < 3; k++) for (let l = 0; l < 3; l++) edgeEdge(ta, k * 3, ((k + 1) % 3) * 3, tb, l * 3, ((l + 1) % 3) * 3);
      if (best.d2 === 0) return;
    }
  }
}
const isSmall = (P, i) => P.tree.many[i] <= LEAF, worth = (d) => (d <= 0 ? best.d2 > 0 : d * d < best.d2), _c = new Float64Array(8);
function ball(P, i, at) { const B = P.tree.balls, m = P.m, k = i * 4, x = B[k], y = B[k + 1], z = B[k + 2]; _c[at] = m[0] * x + m[4] * y + m[8] * z + m[12]; _c[at + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; _c[at + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; _c[at + 3] = B[k + 3] * P.s; }
function toFaces(P, i, at) { const s = load(P, i); let d = Infinity; for (let k = 0; k < s.n; k++) d = Math.min(d, onTri(_c[at], _c[at + 1], _c[at + 2], s.t, k * 9)); return Math.sqrt(d) - _c[at + 3]; }
// No two points in these two balls are nearer than this. Of a small ball the faces themselves are asked: a wall is two big
// triangles, and the ball round them says next to nothing about what is near the wall.
function apart(A, i, B, j) {
  ball(A, i, 0); ball(B, j, 4); const x = _c[0] - _c[4], y = _c[1] - _c[5], z = _c[2] - _c[6]; let d = Math.sqrt(x * x + y * y + z * z) - _c[3] - _c[7]; if (!worth(d)) return d;
  if (isSmall(A, i)) d = Math.max(d, toFaces(A, i, 4)); if (isSmall(B, j) && worth(d)) d = Math.max(d, toFaces(B, j, 0)); return d;
}
function down(A, i, B, j) {
  const sa = isSmall(A, i), sb = isSmall(B, j); if (sa && sb) return leaf(A, i, B, j);
  if (sb || (!sa && A.tree.balls[i * 4 + 3] * A.s >= B.tree.balls[j * 4 + 3] * B.s)) {
    const t = A.tree; if (!t.left[i]) halve(t, i); const l = t.left[i], r = t.right[i], d = apart(A, l, B, j), e = apart(A, r, B, j);
    if (d <= e) { if (worth(d)) down(A, l, B, j); if (worth(e)) down(A, r, B, j); } else { if (worth(e)) down(A, r, B, j); if (worth(d)) down(A, l, B, j); }
  } else {
    const t = B.tree; if (!t.left[j]) halve(t, j); const l = t.left[j], r = t.right[j], d = apart(A, i, B, l), e = apart(A, i, B, r);
    if (d <= e) { if (worth(d)) down(A, i, B, l); if (worth(e)) down(A, i, B, r); } else { if (worth(e)) down(A, i, B, r); if (worth(d)) down(A, i, B, l); }
  }
}

// The box round all of a thing, square to the room.
export function boxOf(root, out) { out.makeEmpty(); for (const p of bodyOf(root).parts) { const g = p.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox(); out.union(_b.copy(g.boundingBox).applyMatrix4(p.mesh.matrixWorld)); } return out; }
const _b = new THREE.Box3();

// The closest points of two things in the scene: { a, b, rough }, a on the first and b on the second; the same point when
// they touch or are in each other. rough: one was too detailed, and the box round a part of it was used. Null if either has
// no shape. Asked again with nothing moved, it answers from memory; after a small move, it begins where it ended before.
export function between(rootA, rootB) {
  const A = bodyOf(rootA), B = bodyOf(rootB); if (!A.parts.length || !B.parts.length) return null;
  const key = A.id + '|' + B.id, was = pairs.get(key); if (was && was.ra === A.rev && was.rb === B.rev) return was.out;
  best.d2 = Infinity; best.at = null;
  if (was && was.at && A.parts.includes(was.at[0]) && B.parts.includes(was.at[2])) leaf(...was.at);
  const todo = []; for (const a of A.parts) for (const b of B.parts) todo.push([apart(a, 0, b, 0), a, b]); todo.sort((x, y) => x[0] - y[0]);
  for (const [d, a, b] of todo) if (worth(d)) down(a, 0, b, 0);
  const out = { a: new THREE.Vector3(...best.p), b: new THREE.Vector3(...best.q), rough: A.rough || B.rough };
  if (pairs.size > 60) pairs.clear(); pairs.set(key, { ra: A.rev, rb: B.rev, at: best.at, out }); return out;
}
