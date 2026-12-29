// Measurements: what one is, what it reads and how that is said. No screen and no scan in here; items.js draws them, main.js
// takes the clicks.
//
// A measurement: { id, name, a, b } and, where it needs them:
//   kind   'height' (a on the floor or below, b straight above it) or 'path' (point by point). Without one: a distance.
//   pts    a path's points; a and b are its first and last, so an older build still shows a line.
//   closed a path back to where it began: it has an area.
//   on     { a, b }: an end that holds on to a person, a thing or a camera ({ t, id, off }) and goes where it goes. off is
//          how far from it, turned with it. a and b keep the last place, for when it is gone.
//   by     from one object to another: 'near' (between their closest points) or 'mid' (middle to middle). Both ends hold on,
//          and the points are found again wherever the two are (nearest.js). It has no kind of its own, so an older build
//          shows it as a distance between the two; with one of them gone it is a distance here too.
//   hidden not drawn in the view.
import * as THREE from 'three';
import { A, V3, rad, deg, fmtLen } from './core.js';
import { csvField } from './schedule.js';

export const KINDS = [
  { id: 'line', name: 'Distance', icon: 'measure', tip: 'Click two points. Click a person, a camera or its name and that end stays with them', hint: ['Click where to measure from', 'Click where to measure to'] },
  { id: 'gap', name: 'Object to object', icon: 'between', tip: 'Click one person, thing or camera, then another: how far apart they are, wherever they go. Their names and the list on the left can be clicked too', hint: ['Click a person, a thing or a camera to measure from', 'Click what to measure to'] },
  { id: 'height', name: 'Height', icon: 'height', tip: 'One click: on anything, how high it is off the floor. On the floor, how much room there is above it', hint: ['Click anything for its height off the floor, or the floor for the room above it'] },
  { id: 'path', name: 'Path', icon: 'path', tip: 'Click point by point: each leg, the total, and the area if you end where you began', hint: ['Click the first point', 'Click the next point', 'Click the next point. Click the first one again for the area, or press Enter when done'] },
];
const UP = new THREE.Vector3(0, 1, 0);
export const where = { fn: () => null }; // (t, id) => { pos, rotY } or null: where a thing is now (items.js)
export const shape = { near: () => null, mid: () => null, name: () => '' }; // the closest points of two things, the middle of one, what one is called (items.js)
export const BY = [{ v: 'near', name: 'Closest points', title: 'The gap between them: from the nearest point of one to the nearest point of the other' }, { v: 'mid', name: 'Middle to middle', title: 'From the middle of one to the middle of the other. For a person it is their eyes, for a camera its lens' }];
export const kindOf = (m) => m.kind || (m.by && holds(m, 'a') && holds(m, 'b') ? 'gap' : 'line');
export const kindInfo = (id) => KINDS.find((k) => k.id === id) || KINDS[0];
export const same = (a, b) => !!a && !!b && a.t === b.t && a.id === b.id;

// Where the line between two things runs: [on the first, on the second], or null when one of them is not in the scene yet.
export function gapPts(a, b, by) {
  const n = by === 'mid' ? null : shape.near(a, b); if (n) return [n.a.clone(), n.b.clone()];
  const p = shape.mid(a.t, a.id), q = shape.mid(b.t, b.id); return p && q ? [p, q] : null;
}
export const isRough = (m) => { const n = m.by === 'near' && holds(m, 'a') && holds(m, 'b') ? shape.near(m.on.a, m.on.b) : null; return !!n && n.rough; };
export const pairName = (m) => (m.on && m.on.a && m.on.b ? `${shape.name(m.on.a.t, m.on.a.id)} to ${shape.name(m.on.b.t, m.on.b.id)}` : '');
// Its two points as they are now, written down: for the day one of the things is gone, and for a build that knows nothing of by.
export function settle(m) { const p = ptsOf(m); ['a', 'b'].forEach((k, i) => { m[k] = p[i].toArray(); const on = m.on && m.on[k]; if (on) on.off = offsetFrom(on.t, on.id, p[i]); }); return m; }

export const holds = (m, k) => { const on = m.on && m.on[k]; return on && where.fn(on.t, on.id) ? on : null; };
export function endAt(m, k) {
  const on = m.on && m.on[k], w = on && where.fn(on.t, on.id); if (!w) return V3(m[k]);
  return (on.off ? V3(on.off) : new THREE.Vector3()).applyAxisAngle(UP, rad(w.rotY || 0)).add(w.pos);
}
// How far a point is from a thing, turned the way the thing is, so the end stays on the same shoulder as they turn.
export function offsetFrom(t, id, p) { const w = where.fn(t, id); return w ? p.clone().sub(w.pos).applyAxisAngle(UP, -rad(w.rotY || 0)).toArray().map((v) => +v.toFixed(4)) : [0, 0, 0]; }
export function ptsOf(m) {
  const k = kindOf(m); if (k === 'path' && Array.isArray(m.pts) && m.pts.length > 1) return m.pts.map(V3);
  return (k === 'gap' && gapPts(m.on.a, m.on.b, m.by)) || [endAt(m, 'a'), endAt(m, 'b')];
}
// A thing it holds on to is about to go: the end stays where it is now.
export function letGoOf(list, t, id) { for (const m of list) if (m.on && m.by && (same(m.on.a, { t, id }) || same(m.on.b, { t, id }))) { settle(m); delete m.by; } for (const m of list) if (m.on) for (const k of ['a', 'b']) { const on = m.on[k]; if (on && on.t === t && on.id === id) { m[k] = endAt(m, k).toArray(); delete m.on[k]; } if (!m.on.a && !m.on.b) { delete m.on; break; } } }

// Everything there is to say about some points, in metres and degrees.
export function readPts(pts, kind = 'line', closed = false) {
  const legs = []; for (let i = 1; i < pts.length; i++) legs.push(pts[i].distanceTo(pts[i - 1]));
  if (closed && pts.length > 2) legs.push(pts[0].distanceTo(pts[pts.length - 1]));
  const a = pts[0], b = pts[pts.length - 1], total = legs.reduce((s, v) => s + v, 0), level = Math.hypot(b.x - a.x, b.z - a.z), rise = b.y - a.y;
  let climb = 0; for (let i = 1; i < pts.length; i++) climb += Math.max(0, pts[i].y - pts[i - 1].y);
  let area = 0; if (kind === 'path' && pts.length > 2) { const n = new THREE.Vector3(), o = pts[0]; for (let i = 1; i < pts.length - 1; i++) n.add(pts[i].clone().sub(o).cross(pts[i + 1].clone().sub(o))); area = n.length() / 2; } // of the shape as it lies: a wall or a window too, not only a floor
  return { kind, touch: kind === 'gap' && total < 0.005, closed: closed && pts.length > 2, legs, total, level, rise, climb, area, angle: level > 1e-4 || Math.abs(rise) > 1e-4 ? deg(Math.atan2(rise, level)) : 0, ahead: a.distanceTo(b) };
}
export const read = (m) => readPts(ptsOf(m), kindOf(m), !!m.closed);
export const fmtArea = (v) => (A.S.units === 'ft' ? `${(v * 10.7639).toFixed(v * 10.7639 < 100 ? 1 : 0)} ft²` : `${v.toFixed(v < 100 ? 2 : 1)} m²`);
export const fmtAngle = (v) => `${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)}°${Math.abs(v) < 0.05 ? '' : v > 0 ? ' up' : ' down'}`;
// The one number it is about.
export const headline = (r) => (r.touch ? 'Touching' : r.kind === 'height' ? fmtLen(Math.abs(r.rise)) : r.closed ? fmtArea(r.area) : fmtLen(r.total));
export const slopeWord = (r) => { const p = r.level > 0.02 ? Math.abs(r.rise) / r.level : 0; return p < 0.01 || p > 1.2 ? '' : `Slope ${Math.round(p * 100)}%, about 1 in ${(1 / p).toFixed(1 / p < 10 ? 1 : 0)}${p > 0.12 ? '. Steep for a dolly' : ''}`; };
// In a line of text: to paste in a message, and for the crew's table.
export function inWords(m) {
  const r = read(m), n = m.name || 'Measurement';
  if (r.kind === 'height') return `${n}: ${fmtLen(Math.abs(r.rise))} high`;
  if (r.kind === 'path') return `${n}: ${fmtLen(r.total)} ${r.closed ? `round, ${fmtArea(r.area)} inside` : `in ${r.legs.length} ${r.legs.length === 1 ? 'leg' : 'legs'} (${r.legs.map((v) => fmtLen(v)).join(', ')})`}`;
  const who = r.kind === 'gap' && !n.startsWith(pairName(m)) ? `${n} (${pairName(m)})` : n; if (r.touch) return `${who}: touching`;
  return `${who}: ${fmtLen(r.total)}${r.kind === 'gap' ? (m.by === 'mid' ? ' middle to middle' : ' between them') : ''}, ${fmtLen(r.level)} along the floor, ${fmtLen(Math.abs(r.rise))} ${r.rise < -0.005 ? 'down' : 'up'}`;
}
// For a spreadsheet: metres, whatever the units on screen.
export function csv(list) {
  const n = (v) => +v.toFixed(3);
  const rows = [['Name', 'Kind', 'Distance (m)', 'Along the floor (m)', 'Rise (m)', 'Angle (deg)', 'Area (m2)', 'Legs (m)', 'From X', 'From Y', 'From Z (up)', 'To X', 'To Y', 'To Z (up)']];
  for (const m of list) { const r = read(m), p = ptsOf(m), a = p[0], b = p[p.length - 1]; rows.push([m.name || '', kindInfo(r.kind).name + (r.kind === 'gap' ? `, ${BY.find((x) => x.v === m.by)?.name.toLowerCase() || 'closest points'}` : ''), n(r.kind === 'height' ? Math.abs(r.rise) : r.total), n(r.level), n(r.rise), n(r.angle), r.closed ? n(r.area) : '', r.kind === 'path' ? r.legs.map(n).join(' + ') : '', n(a.x), n(a.z), n(a.y), n(b.x), n(b.z), n(b.y)]); }
  return String.fromCharCode(0xFEFF) + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n'; // the mark at the front: Excel then reads names in any script right
}

// Kept level, or straight up, from the last point: whichever the pointer is nearer to.
export function straighten(from, p) { const lvl = Math.hypot(p.x - from.x, p.z - from.z), up = Math.abs(p.y - from.y); return up > lvl ? new THREE.Vector3(from.x, p.y, from.z) : new THREE.Vector3(p.x, from.y, p.z); }
