// People on the move: a walk is a path on the floor that a stand-in follows at a set pace,
// timed against a shot (or against the whole cut). Positions come from the path and the clock
// alone, so scrubbing, playing and frame-by-frame export all show the same thing.
import { A, clamp } from './core.js';
import { floorAt, forSamplesIn, RT } from './viewer.js';
import { evalShot } from './shots.js';

export const PACES = [['stroll', 'Stroll', 0.9], ['walk', 'Walk', 1.4], ['brisk', 'Brisk walk', 1.9], ['jog', 'Jog', 2.8], ['run', 'Run', 4.5]];
export const paceName = (v) => { let best = PACES[0]; for (const p of PACES) if (Math.abs(p[2] - v) < Math.abs(best[2] - v)) best = p; return Math.abs(best[2] - v) < 0.06 ? best[1] : `${v.toFixed(1)} m/s`; };
const RAMP = 0.45; // seconds to get up to pace, and to settle on the mark
export const RUN_FROM = 2.4; // m/s where the stride changes from a walk to a run

export const walksOf = (pr) => pr.walks || [];
// The walk a person does in this shot: one made for the shot wins over one that plays in every shot.
export function walkFor(pr, shot) {
  const w = walksOf(pr); if (!w.length || !shot) return null;
  return w.find((x) => x.shot === shot.id) || w.find((x) => x.shot === 'all') || null;
}
// Seconds before this shot in the cut. A walk that runs through the cut is timed from the first frame of the cut.
export function cutOffset(shot) {
  let off = 0;
  for (const s of A.S.shots) { if (s.inCut === false) continue; if (s.id === shot.id) return off; off += s.dur; }
  return 0;
}
export const walkOffset = (w, shot) => (w.shot === 'all' && w.clock === 'cut' && shot ? cutOffset(shot) : 0);

// ---------- the path: a smooth line through the points, lying on the scan floor ----------
const cache = new Map();
function spline(p0, p1, p2, p3, u) { // centripetal Catmull-Rom: passes through every point, no loops at tight corners
  const d = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b[0] - a[0], b[2] - a[2])));
  const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3), t = t1 + (t2 - t1) * u;
  const L = (a, b, ta, tb) => { const k = (t - ta) / (tb - ta); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; };
  const a1 = L(p0, p1, 0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3);
  const b1 = L(a1, a2, 0, t2), b2 = L(a2, a3, t1, t3);
  return L(b1, b2, t1, t2);
}
export function pathOf(w) {
  const pts = w.pts; if (!pts || pts.length < 2) return null;
  const key = JSON.stringify(pts) + '|' + RT.size;
  let c = cache.get(key); if (c) return c;
  const out = [];
  const ext = (a, b) => [2 * a[0] - b[0], a[1], 2 * a[2] - b[2]];
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i], p2 = pts[i + 1], p0 = pts[i - 1] || ext(p1, p2), p3 = pts[i + 2] || ext(p2, p1);
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[2] - p1[2]) / 0.1));
    for (let k = i ? 1 : 0; k <= n; k++) { const q = spline(p0, p1, p2, p3, k / n); q[1] = p1[1] + (p2[1] - p1[1]) * (k / n); out.push(q); }
  }
  // feet stay on the scan floor between the points (ramps, steps, uneven ground)
  const ys = out.map((q) => { const g = floorAt(q[0], q[2], q[1] + 0.7); return g == null || Math.abs(g - q[1]) > 0.9 ? q[1] : g; });
  const n = out.length, W = 4;
  for (let i = 0; i < n; i++) { let s = 0, m = 0; for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) { s += ys[j]; m++; } out[i][1] = s / m; }
  const cum = new Float32Array(n); for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(out[i][0] - out[i - 1][0], out[i][2] - out[i - 1][2]);
  c = { P: out, cum, L: cum[n - 1] };
  if (cache.size > 200) cache.clear();
  cache.set(key, c);
  return c;
}
export function pointAt(path, s) {
  const { P, cum } = path, n = P.length; s = clamp(s, 0, path.L);
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const k = cum[hi] > cum[lo] ? (s - cum[lo]) / (cum[hi] - cum[lo]) : 0, a = P[lo], b = P[hi];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

// ---------- timing: up to pace, hold it, settle on the mark ----------
export function walkTime(w, L) { // seconds from first step to standing on the mark
  const v = Math.max(0.05, w.speed);
  return L >= v * RAMP ? L / v + RAMP : 2 * Math.sqrt((L * RAMP) / v);
}
export function distAt(w, L, tt) {
  const v = Math.max(0.05, w.speed), acc = v / RAMP, T = walkTime(w, L);
  if (tt <= 0) return 0; if (tt >= T) return L;
  if (L >= v * RAMP) {
    if (tt < RAMP) return (acc * tt * tt) / 2;
    if (tt < T - RAMP) return (v * RAMP) / 2 + v * (tt - RAMP);
    return L - (acc * (T - tt) * (T - tt)) / 2;
  }
  return tt < T / 2 ? (acc * tt * tt) / 2 : L - (acc * (T - tt) * (T - tt)) / 2;
}
// Speed that puts the arrival `T` seconds after the start.
export const speedFor = (L, T, max = 9) => clamp(L / Math.max(0.05, T - RAMP), 0.2, max);

// Where a person is, which way they face and where they are in their stride. null = standing where they were placed.
export function stateFor(pr, shot, t, preview) {
  let w, tt;
  if (preview && preview.prop === pr.id) { w = walksOf(pr).find((x) => x.id === preview.walk); tt = preview.t; }
  else { w = walkFor(pr, shot); if (w) tt = t + walkOffset(w, shot) - w.start; }
  if (!w) return null;
  const path = pathOf(w); if (!path || path.L < 0.05) return null;
  const s = distAt(w, path.L, tt), sp = (distAt(w, path.L, tt + 0.03) - distAt(w, path.L, tt - 0.03)) / 0.06;
  const p = pointAt(path, s), a = pointAt(path, Math.max(0, s - 0.2)), b = pointAt(path, Math.min(path.L, s + 0.2));
  const run = w.speed >= RUN_FROM, H = pr.p.height || 1.72, stride = (run ? 1.25 : 0.82) * H * clamp(0.75 + w.speed * (run ? 0.09 : 0.2), 0.8, 1.5);
  let rotY = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2]));
  if (w.face === 'cam' && shot) { // settling on the mark they turn to the lens
    const T = walkTime(w, path.L), u = clamp((tt - (T - 0.7)) / 0.7, 0, 1), k = u * u * (3 - 2 * u);
    if (k > 0) { const c = evalShot(shot, t / shot.dur).pos, want = Math.atan2(-(c.x - p[0]), -(c.z - p[2])); let d = want - rotY; d = Math.atan2(Math.sin(d), Math.cos(d)); rotY += d * k; }
  }
  return { x: p[0], y: p[1], z: p[2], rotY, phase: (s / stride) * Math.PI * 2, amt: clamp(sp / Math.max(0.3, w.speed * 0.85), 0, 1), run, s, L: path.L, done: tt >= walkTime(w, path.L) };
}
// Does the route clear the scan? Counts sampled scan points inside a body-width corridor along the
// path, between shin and head height. Like the kit fit check: a strong hint, not a survey.
const clearCache = new Map();
export function pathClear(w, H = 1.72) {
  const path = pathOf(w); if (!path) return null;
  const key = JSON.stringify(w.pts) + '|' + RT.size + '|' + H;
  if (clearCache.has(key)) return clearCache.get(key);
  const { P, cum } = path, R = 0.24, cell = 0.5, grid = new Map();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  P.forEach((q, i) => { const k = Math.floor(q[0] / cell) + ',' + Math.floor(q[2] / cell); (grid.get(k) || grid.set(k, []).get(k)).push(i); if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[2] < z0) z0 = q[2]; if (q[2] > z1) z1 = q[2]; });
  const hits = new Uint16Array(P.length);
  const ok = forSamplesIn(x0 - R, x1 + R, z0 - R, z1 + R, (x, y, z) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    let best = -1, bd = R * R;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const l = grid.get((cx + dx) + ',' + (cz + dz)); if (!l) continue; for (const i of l) { const q = P[i], d = (q[0] - x) * (q[0] - x) + (q[2] - z) * (q[2] - z); if (d < bd) { bd = d; best = i; } } }
    if (best >= 0 && y > P[best][1] + 0.3 && y < P[best][1] + H && hits[best] < 65535) hits[best]++;
  });
  let res = null;
  if (ok) { res = { clear: true, at: 0 }; for (let i = 0; i < P.length; i++) { let n = 0; for (let j = i; j < Math.min(P.length, i + 5); j++) n += hits[j]; if (n >= 6) { res = { clear: false, at: cum[Math.min(P.length - 1, i + 2)] }; break; } } }
  if (clearCache.size > 200) clearCache.clear();
  clearCache.set(key, res);
  return res;
}
export function walkLine(pr, w, shots, verb) { // one line for the shot list
  const path = pathOf(w); if (!path) return '';
  const T = walkTime(w, path.L);
  return `${pr.name}: ${verb || (w.speed >= RUN_FROM ? 'runs' : 'walks')} ${path.L.toFixed(1)} m at ${w.speed.toFixed(1)} m/s, from ${w.start.toFixed(1)} s to ${(w.start + T).toFixed(1)} s`;
}
