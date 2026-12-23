// The playbook: 177 film techniques you can look up (158 from Scene, 19 added by TechVis), and the ones that are about
// where the camera goes can be built in the scan, on the right rig, around a person who is already standing there.
//
// The technique list, its groups and feelings, and the sample camera geometry (frame sizes, focal
// lengths, heights and paths for a 1.75 m figure) are adapted from Scene by p10node,
// https://scene.p10node.org, https://github.com/p10node/scene. Its code is under the MIT licence:
//
//   Copyright (c) 2026 p10node
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//   and associated documentation files (the "Software"), to deal in the Software without
//   restriction, including without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions: The above copyright notice
//   and this permission notice shall be included in all copies or substantial portions of the
//   Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
//   INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
//   PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR
//   ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
//   ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.
//
// What is new here: every recipe is written on a "stage" (the subject at the origin, facing +Z,
// 1.75 m tall), then scaled to the real person, turned to the way they face, and solved onto a
// real rig: tripod, slider, dolly on track, circle track, jib, crane, cable cam, Steadicam, drone. A shot said in words
// (shotparse.js) is turned into a recipe the same way (buildSpec), and a shot on one person can be matched on the other
// (matchOn).
import * as THREE from 'three';
import { A as APP, clamp, deg, rad, uid } from './core.js';
import * as SH from './shots.js';
import * as D from './data.js';
import { optics, sensorOf } from './items.js';
import { PB_GROUPS, PB_MOODS, PB_TECH, PB_OWN } from './playbook-data.js';

const SHORT = { 'Framing & Point of View': 'Framing & POV', 'Editing & Transitions': 'Editing', Color: 'Colour' };
export const GROUPS = PB_GROUPS.map(([id, name]) => [id, SHORT[name] || name]);
export const MOODS = PB_MOODS;
export const TECH = [...PB_TECH, ...PB_OWN].map(([id, g, name, abbr, al, moods, line]) => ({ id, g, name, abbr, al, moods, line }));
const BY = new Map(TECH.map((t) => [t.id, t]));
export const tech = (id) => BY.get(id);
export const SOURCE = 'https://scene.p10node.org';
export const articleUrl = (id) => `${SOURCE}/techniques/${id}`;
// TechVis's own techniques have no article on Scene, so their cards should not link to one.
const OWN = new Set(PB_OWN.map((r) => r[0]));
export const hasArticle = (id) => BY.has(id) && !OWN.has(id);

// ---------- the stage ----------
const D2R = Math.PI / 180, PI = Math.PI;
const lerp = (a, b, t) => a + (b - a) * t;
const mixV = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const BODY = { top: 1.77, eyes: 1.655, chin: 1.52, shoulder: 1.44, chest: 1.3, waist: 1.06, hip: 0.92, thigh: 0.68, knee: 0.48 };
const FACE = [0, 1.63, 0], HANDS = [0.22, 0.98, 0.22];
// The recipes' focal lengths are written for the default camera's picture, 27.99 mm wide (Alexa 35 open gate). On another
// camera they are scaled by its picture width, the way DPs convert lenses between formats, so the camera stands where the
// recipe meant and the perspective is the same. A fixed lens is then snapped to the kit; a zoom keeps its exact length.
// The kit is the project's lens kit (Scene panel, D.LENS_KITS): the nearest prime in a set, or inside a zoom's range.
// A lens far outside the kit, under half its widest or over twice its longest (a fisheye, a long telephoto), is a
// separate hire, so it stays as it is. With no kit chosen the kit is the common primes, and 10% outside them is far.
const REF_W = 27.99;
const snapLens = (f) => {
  const k = D.kitById(APP.S && APP.S.lensKit), M = D.kitMarks(k.id), lo = M[0], hi = M[M.length - 1];
  const far = k.id ? f < lo / 2 || f > hi * 2 : f < lo * 0.9 || f > hi * 1.1;
  return far ? Math.round(f) : D.kitSnap(k.id, f);
};
// The picture on the sensor for a camera, frame shape and squeeze, in mm: h tall, and w wide once unsqueezed. k scales a
// recipe lens to this camera, by the picture width but never less than the sensor's own width, so a tall or square frame
// cut from a sensor keeps that sensor's lenses. diag: the sensor's diagonal, the 'normal' focal length for it.
function gateOf(cam) {
  const c = { sw: 36, sh: 24, ...cam, aspect: cam.aspect || 2.39, squeeze: cam.squeeze || 1 }, o = optics(c, 50), b = sensorOf(c), w = o.uw * c.squeeze;
  return { h: o.uh, w, k: Math.max(w, b.w) / REF_W, diag: Math.hypot(b.w, b.h) };
}
const REF = gateOf({ body: 'alexa35', aspect: 2.39, squeeze: 1 }); // the default camera: what the drawings and card lines show
// Anamorphic squeeze for a sensor's shape: 2x on 4:3 and 6:5, 1.5x on a 3:2 Super 35 sensor and 1.8x on a bigger one, 1.33x on 16:9.
const scopeOf = (cam) => { const b = sensorOf({ sw: 36, sh: 24, ...cam }), r = b.w / b.h; return r < 1.4 ? 2 : r < 1.65 ? (b.w >= 30 ? 1.8 : 1.5) : 1.33; };
// `gate` is the picture on the sensor (gateOf), so a frame that is h metres tall at the subject is the same framing on
// whatever camera body and frame shape the shot uses. A frame can also ask to be w metres wide, and grows to fit both.
// Distances come from L(lens), the lens the build will really use, so snapping a lens to the kit keeps the frame.
function geo(gate, zoom) {
  const L = (lens) => { const f = clamp(lens * gate.k, 8, 400); return zoom ? f : snapLens(f); };
  const ar = gate.w / gate.h, tall = (h, w) => Math.max(h, (w || 0) / ar);
  const distFor = (h, lens) => (h * L(lens)) / gate.h, lensFor = (h, d) => (gate.h * d) / h / gate.k;
  const orbit = (at, dist, az = 0, el = 0) => { const a = az * D2R, e = el * D2R; return [at[0] + dist * Math.sin(a) * Math.cos(e), Math.max(0.05, at[1] + dist * Math.sin(e)), at[2] + dist * Math.cos(a) * Math.cos(e)]; };
  const frame = ({ at, h, w, lens, az = 0, el = 0, roll = 0 }) => ({ pos: orbit(at, distFor(tall(h, w), lens), az, el), look: at, lens, roll });
  const fromHeight = ({ at, h, w, lens, az = 0, roll = 0, camY }) => { const d = distFor(tall(h, w), lens), dy = camY - at[1], flat = Math.sqrt(Math.max(0.04, d * d - dy * dy)), a = az * D2R; return { pos: [at[0] + flat * Math.sin(a), camY, at[2] + flat * Math.cos(a)], look: at, lens, roll }; };
  return { L, k: gate.k, ar, gh: gate.h, diag: gate.diag, distFor, lensFor, orbit, frame, fromHeight }; // gh: the picture's height on the sensor, mm
}
const mixRig = (a, b, t) => ({ pos: mixV(a.pos, b.pos, t), look: mixV(a.look, b.look, t), lens: Math.exp(lerp(Math.log(a.lens), Math.log(b.lens), t)), roll: lerp(a.roll || 0, b.roll || 0, t), focus: a.focus != null && b.focus != null ? lerp(a.focus, b.focus, t) : undefined });
function spline(keys, t) { // Catmull-Rom through camera positions, for a long take
  const n = keys.length - 1, x = clamp(t, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i, k = (j) => keys[clamp(j, 0, n)];
  const cr = (a, b, c, d) => 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f);
  const v = (sel) => { const [a, b, c, d] = [sel(k(i - 1)), sel(k(i)), sel(k(i + 1)), sel(k(i + 2))]; return [cr(a[0], b[0], c[0], d[0]), cr(a[1], b[1], c[1], d[1]), cr(a[2], b[2], c[2], d[2])]; };
  return { pos: v((r) => r.pos), look: v((r) => r.look), lens: lerp(k(i).lens, k(i + 1).lens, f) };
}

// ---------- recipes ----------
// rig: the rig to try first. cam(u, g, c): the camera at u = 0..1 through the move, on the stage.
// c.d: how far the second person is (they stand on +Z, or on -Z for the `depth` recipes).
// keys: where keyframes go. aim / focusOn / follow: 'A' or 'B', the camera stays on that person.
// walk: the subject walks (straight ahead `len` metres, or through `pts`). need: other people.
// zoom: the lens changes in the shot, so its focal lengths are not snapped to the kit. virtual: not one camera travelling
// (bullet time), so no rig speed applies. room: indoors it fits the room (c.room), on rigIn if given. top: kept under the
// ceiling (c.top). seen: frames what is ahead of them (c.seen). scope: anamorphic, with the squeeze that suits the sensor.
// reveal: starts hidden behind what stands in front of them (c.rev), so only its last frame has to see them.
// c.B, c.C: where the other people stand on the stage, [x, z], when there are any. eyes: 'B' or 'C', a single on that
// person: its heights come from their own floor and eyes, not A's (see stageFor).
// rigP: settings for the rig, by rig type ({ drone: { size: 'fpv' } }). rigName: the rig as the card says it. says: what
// the move does, for the card. roomNote, inNote: said instead of the usual note indoors (inNote '' says nothing).
// keepSide: never built from the other side (a pan left is a pan left). exact: the lens as given, not snapped to the kit.
// half: indoors, the room is looked for on the camera's own side only (1). common: camera settings the recipe brings (a
// matched reverse). tech: the techniques the shot is tagged with, if not its own id. least: the shortest it runs, s.
// Lenses are for the default camera (see REF_W): g.L() gives the one this camera uses, g.k the scale.
const GAP = 1.4; // a stand-in for the second person: dialogue is staged 1.2 to 1.5 m apart, cheated close as on set
const still = (rig, cam, x = {}) => ({ rig, dur: 4, cam: (u, g, c) => cam(g, c), ...x });
const move = (rig, dur, a, b, x = {}) => ({ rig, dur, keys: [0, 1], cam: (u, g, c) => mixRig(a(g, c), b(g, c), u), ...x });
// How wide a row of people is across the frame seen from az, so a two-shot or a group fits side to side.
const spread = (pts, az) => { const a = az * D2R, v = pts.map(([x, z]) => x * Math.cos(a) - z * Math.sin(a)); return Math.max(...v) - Math.min(...v); };
// Over the shoulder: 1.25 m behind the near person and out to the side just enough to put their head and shoulder in the
// outer quarter of the frame, on the lens that makes the far one an MCU (0.6 m) whatever the gap. Both overs match.
const ots = (g, c) => { const x = clamp((1.25 * (0.21 * g.ar + 0.08)) / Math.max(0.5, c.d), 0.22, 0.6); return { x, lens: g.lensFor(0.6, Math.hypot(x + 0.08, c.d + 1.25)) }; };
const otsOnA = (g, c) => { const o = ots(g, c); return { pos: [o.x, 1.62, c.d + 1.25], look: [-0.08, 1.55, 0], lens: o.lens }; };
const otsOnB = (g, c) => { const o = ots(g, c); return { pos: [o.x, 1.62, -1.25], look: [-0.08, 1.55, c.d], lens: o.lens }; };
// A clean single: just in front of the other person and beside their head (about 13° off the line), on the overs' lens,
// so they are out of the frame. Tighter than the overs, as singles usually are.
const single = (g, c) => ({ pos: [Math.max(0.32, (c.d - 0.1) * Math.tan(13 * D2R)), 1.62, c.d - 0.1], look: [-0.03, 1.6, 0], lens: ots(g, c).lens });
const MS = (g) => g.frame({ at: [0, 1.45, 0], h: 0.86, lens: 50, az: 12 });
const CU = (g) => g.frame({ at: FACE, h: 0.4, lens: 85, az: 12 });
const master = (g, c) => g.frame({ at: [0, 1.25, c.d / 2], h: Math.max(3.3, c.d * 1.5), w: c.d + 1.5, lens: 32, az: 80, el: 3 });
const hands = (h, lens, el) => (g) => g.frame({ at: HANDS, h, lens, az: 28, el });
const lensAt = (lens) => still('tripod', (g) => g.frame({ at: [0, 1.5, 0], h: 0.82, lens, az: 14 }));
// Indoors a wide has to fit the room: on the longest clear line to them, as far back as it allows, with the lens widened
// to hold the frame but no wider than 14 mm.
const inRoom = (g, c, h, lens, camY, lookY) => { const back = Math.max(1.5, Math.min(c.room.far - 0.6, g.distFor(h, lens))), a = c.room.az * D2R; return { pos: [back * Math.sin(a), camY, back * Math.cos(a)], look: [0, lookY, 0], lens: clamp(g.lensFor(h, back), 14, lens) }; };
// A cutaway: what is in front of them, 1.5 to 6 m along their eyeline, from beside them so they are out of the frame.
const ahead = (g, c) => { const z = c.seen || 5; return { pos: [0.7, 1.55, 0.2], look: [0, 1.3, z], lens: g.lensFor(1.4, Math.hypot(0.7, 0.25, z - 0.2)) }; };
// An FPV line: in from 20 m and 4 m up, down past their left side at 1.25 m, and on 6 m behind them, looking where it
// flies once it is past. Indoors it is shrunk to the room's longest clear line (c.room), turned onto it, and kept under the ceiling.
const FPV = [[[-2.5, 4, 20], [0, 1.5, 0]], [[-1.6, 2.2, 9], [0, 1.4, 0]], [[1.8, 1.25, 0.5], [2.4, 1.3, -6]], [[2.6, 1.4, -6], [3, 1.3, -14]]];
const fpvPath = (c) => {
  const k = c.room ? clamp((c.room.far - 0.6) / 20, 0.25, 1) : 1, a = c.room ? c.room.az * D2R : 0, co = Math.cos(a), si = Math.sin(a), top = c.top != null ? c.top - 0.5 : 99;
  const P = ([x, y, z]) => [(x * co + z * si) * k, Math.min(top, 1.2 + (y - 1.2) * k), (-x * si + z * co) * k];
  return FPV.map(([p, l]) => ({ pos: P(p), look: P(l), lens: 15 }));
};
// A rise from behind what stands in front of them (c.rev: h metres away, clear above `top`): from 2.5 m beyond it, low,
// to just high enough to see them over it with half a metre to spare; with nothing in front, a plain rise from 0.6 to 6 m
// (on this side of c.wall, when something is in front that the drone cannot rise over, such as indoors).
// The drawings and the card use a wall 8 m away and 2.5 m tall.
const rise = (g, c, u) => {
  const r = c.rev === undefined ? { h: 8, top: 2.5 } : c.rev, cap = Math.min(40, c.top != null ? c.top - 0.5 : 40);
  // It starts at their chest height: on the line from their chest that met what stands in front of them, so that is what
  // hides it (from 1.5 m a car or a low wall, met at 1.3 m, let it look over).
  const back = r ? r.h + 2.5 : c.wall != null ? clamp(c.wall - 1, 1, 8) : 8, y1 = Math.min(cap, r ? Math.max(r.top + 2, 1.3 + ((r.top + 0.5 - 1.3) * back) / r.h) : 6), y0 = Math.min(r ? 1.3 : 0.6, y1);
  return { pos: [0, lerp(y0, y1, u), back], look: [0, 1.3, 0], lens: clamp(g.lensFor(4, Math.hypot(back, y1 - 1.3)), 18, 60) };
};

export const DEFS = {
  // shot sizes
  'extreme-wide-shot': still('tripod', (g, c) => (c.room ? inRoom(g, c, 30, 14, 2.0, 1.2) : g.frame({ at: [0, 4.5, -2], h: 30, lens: 24, az: 22, el: 5 })), { room: true }),
  'wide-shot': still('tripod', (g, c) => (c.room ? inRoom(g, c, 5.2, 28, 1.7, 1.2) : g.frame({ at: [0, 1.7, 0], h: 5.2, lens: 28, az: 14, el: 2 })), { room: true }),
  'full-shot': still('tripod', (g) => g.frame({ at: [0, 0.93, 0], h: 2.2, lens: 35, az: 12 })),
  'medium-wide-shot': still('tripod', (g) => g.frame({ at: [0, 1.15, 0], h: 1.48, lens: 40, az: 12 })),
  'cowboy-shot': still('tripod', (g) => g.fromHeight({ at: [0, 1.26, 0], h: 1.2, lens: 40, az: 10, camY: 1.0 })),
  'medium-shot': still('tripod', MS),
  'medium-close-up': still('tripod', (g) => g.frame({ at: [0, 1.56, 0], h: 0.58, lens: 65, az: 12 })),
  'close-up': still('tripod', CU),
  'choker-shot': still('tripod', (g) => g.frame({ at: [0, 1.645, 0.02], h: 0.22, lens: 100, az: 10 })),
  'extreme-close-up': still('tripod', (g) => g.frame({ at: [0.005, 1.658, 0.1], h: 0.085, lens: 100, az: 6 }), { T: 4, note: 'Use a 100 mm macro, or a +½ diopter on the lens, to focus this close.' }),
  'establishing-shot': move('drone', 8, (g, c) => (c.room ? inRoom(g, c, 26, 18, 2.2, 1.0) : g.frame({ at: [0, 5, -4], h: 36, lens: 24, az: 32, el: 11 })), (g, c) => (c.room ? inRoom(g, c, 26, 18, 2.2, 1.0) : g.frame({ at: [0, 4, -4], h: 26, lens: 24, az: 18, el: 7 })), { room: true, rigIn: 'tripod' }),
  'master-shot': still('tripod', master, { use: 'B' }),
  'insert-shot': still('tripod', hands(0.24, 85, 32), { T: 4, note: 'Insert on what is in their hands. Re-aim it at any detail in the scene.' }),
  // angles
  'eye-level': still('tripod', (g) => g.fromHeight({ at: [0, 1.45, 0], h: 0.95, lens: 50, az: 14, camY: 1.62 })),
  'low-angle': still('tripod', (g) => g.fromHeight({ at: [0, 1.4, 0], h: 1.0, lens: 27, az: 14, camY: 0.65 })), // a step below the eyes, tilting up about 18°; worm's eye has the floor
  'high-angle': still('tripod', (g) => g.fromHeight({ at: [0, 1.05, 0], h: 1.6, lens: 27, az: 14, camY: 2.35 })), // about 20° down, on tall legs and a riser
  'overhead-shot': still('jib', (g, c) => { const y = clamp((c.top || 99) - 0.5, 2, 4.2); return { pos: [0, y, 0.02], look: [0, 0, 0], lens: Math.max(12 / g.k, (18 * y) / 4.2) }; }, { top: true, note: 'On a jib or a crane with a remote head, looking straight down.' }),
  'worms-eye-view': still('tripod', () => ({ pos: [0.2, 0.07, 0.8], look: [0, 1.9, 0], lens: 16 })),
  'dutch-angle': still('tripod', (g) => ({ ...g.fromHeight({ at: [0, 1.4, 0], h: 1.1, lens: 32, az: 14, camY: 1.3 }), roll: 20 }), { note: 'Roll it on a Dutch head or a tilt plate, or on a three-axis remote head.' }),
  'shoulder-level': still('tripod', (g) => g.fromHeight({ at: [0, 1.42, 0], h: 1.0, lens: 50, az: 14, camY: 1.44 })),
  'hip-level': still('tripod', (g) => g.fromHeight({ at: [0, 1.0, 0], h: 1.35, lens: 40, az: 14, camY: 0.95 })),
  'knee-level': still('tripod', (g) => g.fromHeight({ at: [0, 0.8, 0], h: 1.75, lens: 32, az: 14, camY: 0.5 })),
  'ground-level': still('tripod', () => ({ pos: [2.4, 0.07, 3.2], look: [0, 0.32, 3.2], lens: 28 }), { walk: { len: 6.4, speed: 1.4 }, dur: 5.5 }),
  'aerial-shot': move('drone', 9, () => ({ pos: [-20, 24, 28], look: [0, 0, -4], lens: 28 }), () => ({ pos: [14, 21, 20], look: [0, 0, -4], lens: 28 })),
  // framing and point of view
  'single-shot': still('tripod', (g, c) => (c.has ? single(g, c) : g.frame({ at: [0, 1.56, 0], h: 0.58, lens: 65, az: 12 })), { use: 'B' }), // with nobody to talk to: an MCU
  'two-shot': still('tripod', (g, c) => g.frame({ at: [0, 1.4, c.d / 2], h: Math.max(1.3, c.d * 0.6), w: spread([[0, 0], [0, c.d]], 82) + 0.9, lens: 50, az: 82 }), { need: 'B' }),
  'group-shot': still('tripod', (g, c) => g.frame({ at: [-0.3, 1.3, c.d / 2], h: Math.max(2.4, c.d * 1.1), w: spread([[0, 0], [0, c.d], [-1.3, c.d / 2]], 78) + 0.9, lens: 35, az: 78, el: 4 }), { need: 'BC' }),
  'over-the-shoulder': still('tripod', otsOnA, { need: 'B' }),
  'over-the-hip': still('tripod', (g, c) => ({ pos: [0.36, 0.92, c.d + 1.1], look: [-0.1, 1.35, 0], lens: g.lensFor(0.95, Math.hypot(0.46, 0.43, c.d + 1.1)) }), { need: 'B' }),
  'point-of-view': still('handheld', (g, c) => ({ pos: [0, 1.655, 0.14], look: [0, 1.6, c.has ? c.d : 3], lens: 28 }), { use: 'B', follow: 'A', turn: true, shake: 25, dur: 5, note: 'The lens is at their eyes. Give them a walk and the shot goes with them.' }),
  'profile-shot': still('tripod', (g) => g.frame({ at: [0, 1.62, 0], h: 0.5, lens: 85, az: 90 })),
  'trunk-shot': still('tripod', () => ({ pos: [0, 0.75, 0.95], look: [0, 1.5, 0.1], lens: 16 }), { note: 'Camera low inside the boot or box, looking up at whoever opened it.' }), // a car boot floor is about 0.7 m up
  'mirror-shot': still('tripod', () => ({ pos: [0.62, 1.62, -1.3], look: [-0.06, 1.6, 1.7], lens: 40 }), { note: 'Over their shoulder toward where the mirror goes, about 1.7 m in front of them.' }),
  'direct-address': move('slider', 5, (g) => g.frame({ at: [0, 1.56, 0], h: 0.78, lens: 50 }), (g) => g.frame({ at: [0, 1.6, 0], h: 0.5, lens: 50 })),
  // movement
  'static-shot': still('tripod', (g) => g.frame({ at: [0, 1.3, 3.25], h: 2.7, lens: 35, az: 90 }), { walk: { len: 6.5, speed: 1.4 }, dur: 5.5 }),
  'pan': still('tripod', () => ({ pos: [6.2, 1.5, 3.25], look: [0, 1.3, 0], lens: 40 }), { walk: { len: 6.5, speed: 1.4 }, dur: 5.5, aim: 'A', part: 'chest' }),
  // whip pan: the camera close to the line and between them, so the swing is at least 90°; about 1.3 s on each person and a
  // whip of 4 frames, eased in and out
  'whip-pan': { rig: 'tripod', dur: 3, keys: [0, 0.46, 0.52, 1], need: 'B', far: 4.5, cam: (u, g, c) => { const x = Math.min(1.3, c.d / 2); return { pos: [x, 1.5, c.d / 2], look: u < 0.5 ? [0, 1.45, 0] : [0, 1.45, c.d], lens: g.lensFor(0.9, Math.hypot(x, c.d / 2)) }; }, note: 'The preview has no motion blur. A real whip pan smears the picture as it swings, and that hides the cut.' },
  'tilt': move('tripod', 4, () => ({ pos: [0, 1.2, 3.4], look: [0, 0.12, 0], lens: 40 }), () => ({ pos: [0, 1.2, 3.4], look: [0, 1.78, 0], lens: 40 })),
  // a slow push, MS to a close MCU, about 1.5 m of travel: the dramatic push in is 0.15 to 0.5 m/s
  'dolly-in': move('dolly', 7, (g) => g.fromHeight({ at: [0, 1.5, 0], h: 0.9, lens: 40, camY: 1.5 }), (g) => g.fromHeight({ at: [0, 1.6, 0], h: 0.45, lens: 40, camY: 1.55 })),
  // close-up to a full shot, about 5.3 m of travel (7.9 m of track with the dolly on it): a pull back a dolly grip can push
  'dolly-out': move('dolly', 8, (g) => g.fromHeight({ at: [0, 1.62, 0], h: 0.46, lens: 32, camY: 1.55 }), (g) => g.fromHeight({ at: [0, 1.1, 0], h: 2.4, lens: 32, camY: 1.55 })),
  'tracking-shot': { rig: 'dolly', dur: 6, sync: true, walk: { len: 7, speed: 1.4 }, aim: 'A', part: 'chest', cam: (u) => ({ pos: [5.2, 1.45, 7 * u], look: [0, 1.2, 7 * u], lens: 35 }) },
  'pedestal': move('dolly', 4.5, () => ({ pos: [0, 0.8, 3], look: [0, 0.8, 0], lens: 35 }), () => ({ pos: [0, 1.8, 3], look: [0, 1.8, 0], lens: 35 }), { note: 'Straight up on the arm of the dolly, with no tilt. For a rise of more than about 1.3 m, use a telescopic crane with its arm kept level.' }),
  'crane-shot': move('crane', 6, () => ({ pos: [1, 0.9, 2.6], look: [0, 1.4, 0], lens: 28 }), () => ({ pos: [4, 7, 9], look: [0, 0.8, 0], lens: 28 })),
  'zoom': move('tripod', 4.2, () => ({ pos: [0, 1.6, 7], look: [0, 1.6, 0], lens: 24 }), () => ({ pos: [0, 1.6, 7], look: [0, 1.6, 0], lens: 135 }), { zoom: true }),
  'crash-zoom': { rig: 'tripod', dur: 3, keys: [0, 0.46, 0.56, 1], zoom: true, cam: (u) => ({ pos: [0, 1.6, 7], look: [0, 1.62, 0], lens: u < 0.5 ? 28 : 160 }) },
  'dolly-zoom': { rig: 'dolly', dur: 4, keys: [0, 0.17, 0.33, 0.5, 0.67, 0.83, 1], zoom: true, cam: (u, g) => { const z = lerp(7.5, 1.7, u); return { pos: [0, 1.5, z], look: [0, 1.5, 0], lens: g.lensFor(1.05, z) }; } },
  // half way round on the rig's own 6 m circle of track, MS on a 32, eased in and out: about 1 m/s
  'arc-shot': { rig: 'circle', dur: 9, keys: [0, 0.25, 0.5, 0.75, 1], aim: 'A', part: 'chest', cam: (u, g) => g.frame({ at: [0, 1.4, 0], h: 1.1, lens: 32, az: lerp(-90, 90, u) }) },
  'camera-roll': { rig: 'gimbal', dur: 8, keys: [0, 1], lin: true, cam: (u) => ({ pos: [0, 1.5, 4.2], look: [0, 1.5, 0], lens: 24, roll: 360 * u }), note: 'The roll needs a head that turns right round: a gimbal or a remote head with 360° roll.' },
  'handheld': still('handheld', (g) => g.frame({ at: [0, 1.42, 0], h: 1.0, lens: 35, az: 10 }), { shake: 60, dur: 6 }),
  // Steadicam leads: walking backwards 2.4 m ahead of them, MS on a 32, turning with them so it stays in front
  'steadicam': still('steadicam', () => ({ pos: [0.15, 1.5, 2.4], look: [0, 1.4, 0], lens: 32 }), { walk: { len: 8, speed: 1.4 }, dur: 7, follow: 'A', turn: true, aim: 'A', part: 'chest', note: 'The operator walks backwards ahead of them, with a grip guiding from behind.' }),
  'drone-shot': move('drone', 7, () => ({ pos: [0, 1.8, 5], look: [0, 1.3, 0], lens: 24 }), () => ({ pos: [0, 16, 11], look: [0, 1.3, 0], lens: 24 }), { aim: 'A', part: 'chest' }),
  'long-take': { rig: 'steadicam', dur: 13, keys: [0, 0.25, 0.5, 0.75, 1], need: 'B', aim: 'A', part: 'head', cam: (u, g, c) => spline([g.frame({ at: FACE, h: 0.52, lens: 32, az: 10 }), { pos: [2.6, 1.5, c.d / 2 + 0.1], look: FACE, lens: 32 }, { pos: [0.5, 1.65, c.d + 1.7], look: FACE, lens: 32 }, { pos: [-2.5, 1.95, c.d + 2], look: FACE, lens: 28 }, { pos: [-5, 1.9, -1.5], look: FACE, lens: 28 }], u) },
  'snorricam': still('gimbal', () => ({ pos: [0, 1.62, 0.62], look: [0, 1.62, 0], lens: 20 }), { walk: { pts: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => { const a = (i / 8) * PI * 2; return [-2.2 + 2.2 * Math.cos(a), 2.2 * Math.sin(a)]; }), speed: 1.4 }, dur: 11, follow: 'A', turn: true, aim: 'A', part: 'head', note: 'In reality the camera is on a harness strapped to the actor.' }),
  // a ring of stills cameras, not one that moves: a free camera, so no rig speed slows it down
  'bullet-time': { rig: 'free', virtual: true, dur: 4.2, keys: Array.from({ length: 13 }, (_, i) => i / 12), aim: 'A', part: 'chest', cam: (u, g) => g.frame({ at: [0, 1.25, 0], h: 2.1, lens: 24, az: lerp(-115, 115, u), el: 4 }), note: 'Real bullet time is a ring of stills cameras along this arc, about one every 2° (some 115 of them), fired together while the person holds still.' },
  'follow-shot': still('handheld', () => ({ pos: [0.14, 1.6, -1.5], look: [0, 1.45, 2], lens: 32 }), { walk: { len: 8, speed: 1.4 }, dur: 7, follow: 'A', shake: 25 }),
  'reveal-shot': move('dolly', 7, (g) => g.frame({ at: [0, 1.56, 0], h: 0.5, lens: 35, az: 90 }), (g, c) => g.frame({ at: [0, 1.3, c.d / 2], h: Math.max(2.4, c.d * 1.1), w: c.d + 0.9, lens: 35, az: 90 }), { need: 'B' }),
  'double-dolly-shot': move('dolly', 6, () => ({ pos: [0, 1.55, 1.9], look: [0, 1.55, 0], lens: 35 }), () => ({ pos: [0, 1.55, 7.9], look: [0, 1.55, 6], lens: 35 }), { ride: true, note: 'Actor and camera are on the same dolly platform.' }),
  'motion-control': move('arm', 4, () => ({ pos: [-2.5, 1.5, 5.5], look: [0, 1.3, 0], lens: 35 }), () => ({ pos: [2.5, 1.5, 5.5], look: [0, 1.3, 0], lens: 35 }), { note: 'Shoot the same move twice with the actor in two places, then layer the passes.' }),
  // moves TechVis adds
  // the dolly 3 m ahead on track beside their path, so they walk toward the lens and never catch it: an MS on a 40
  'lead-tracking': { rig: 'dolly', dur: 6, sync: true, walk: { len: 7, speed: 1.4 }, aim: 'A', part: 'chest', says: 'it stays ahead of them as they walk toward it', cam: (u) => ({ pos: [0.9, 1.45, 3 + 7 * u], look: [0, 1.4, 7 * u], lens: 40 }), note: 'Lay the track beside their path. The dolly keeps about 3 m ahead of them all the way.' },
  // 1.2 m across on a slider, the subject held in the middle: what is near the lens slides past faster than they do
  'parallax-slide': move('slider', 6, (g) => ({ pos: [-0.6, 1.2, g.distFor(0.94, 40)], look: [0, 1.3, 0], lens: 40 }), (g) => ({ pos: [0.6, 1.2, g.distFor(0.94, 40)], look: [0, 1.3, 0], lens: 40 }), { aim: 'A', part: 'chest', says: 'it slides sideways past the foreground', note: 'Put something in the foreground, 0.5 to 1 m from the lens: a plant, a doorframe, a bottle. It slides past faster than they do.' }),
  // from 70 cm up, a medium wide to a medium on a 28, so they grow in the frame and over it
  'hero-push': move('dolly', 6, (g) => g.fromHeight({ at: [0, 1.25, 0], h: 1.5, lens: 28, az: 10, camY: 0.7 }), (g) => g.fromHeight({ at: [0, 1.5, 0], h: 0.8, lens: 28, az: 10, camY: 0.75 }), { says: 'it pushes in from low down', note: 'Keep the lens low, about 70 cm up, so they rise over the frame as it comes in.' }),
  // the second person's back fills the frame, then the camera slips past their shoulder and lands on A in an MS
  'push-past-reveal': { rig: 'dolly', dur: 6, keys: [0, 1], need: 'B', far: 3.5, aim: 'A', part: 'chest', says: 'it pushes past the second person to find them',
    cam: (u, g, c) => { const end = [0.75, 1.6, c.d - Math.min(1, c.d * 0.3)], lens = g.lensFor(0.86, Math.hypot(end[0], end[2])); return mixRig({ pos: [0.25, 1.6, c.d + 1.6], look: [0, 1.45, 0], lens }, { pos: end, look: [0, 1.45, 0], lens }, u); },
    note: 'It starts on the back of the second person and slips past their shoulder. A doorframe, a pillar or a plant in the foreground works the same way.' },
  // half way round them from the air, 12 m out and 6 m up; indoors a tight circle under the ceiling
  'drone-orbit': { rig: 'drone', dur: 20, keys: [0, 1, 2, 3, 4, 5, 6].map((i) => i / 6), top: true, aim: 'A', part: 'chest', says: 'it circles half way round them',
    cam: (u, g, c) => { const inn = c.top != null, R = inn ? 3.5 : 12, y = inn ? clamp(c.top - 0.8, 1.6, 6) : 6, a = lerp(-90, 90, u) * D2R; return { pos: [R * Math.sin(a), y, R * Math.cos(a)], look: [0, 1.2, 0], lens: inn ? 18 : 24 }; },
    inNote: 'Indoors, so it is a tight circle under the ceiling: a small drone with prop guards.', note: 'A licensed pilot flies it, with a spotter watching the people below.' },
  // straight down over them, rising from 4 m to 30 m as it turns a little; indoors from low under the ceiling to just under it
  'top-down-rise': { rig: 'drone', dur: 10, keys: [0, 0.5, 1], top: true, says: 'it looks straight down and rises',
    cam: (u, g, c) => { const inn = c.top != null, y0 = inn ? clamp(c.top - 1.6, 2, 4) : 4, y1 = inn ? Math.max(y0, c.top - 0.5) : 30, a = 60 * u * D2R; return { pos: [0.02 * Math.sin(a), lerp(y0, y1, u), 0.02 * Math.cos(a)], look: [0, 0, 0], lens: 24 }; },
    inNote: 'Indoors, so the rise stops just under the ceiling. Outdoors it climbs to 30 m.', note: 'A licensed pilot flies it straight up over them, turning slowly.' },
  // they walk 5 m in and stop; the crane comes down from 5 m and lands at their eye line in an MS as they do
  'crane-down-arrival': { rig: 'crane', dur: 8, sync: true, walk: { len: 5, speed: 1.2 }, top: true, aim: 'A', part: 'head', says: 'it comes down as they walk in',
    cam: (u, g, c) => { const d = 5 + g.distFor(0.86, 32), y0 = c.top != null ? clamp(c.top - 0.8, 1.9, 5) : 5; return mixRig({ pos: [1, y0, d + 4.2], look: [0, 1, 0], lens: 32 }, { pos: [0.3, 1.6, d], look: [0, 1.45, 5], lens: 32 }, u); },
    inNote: 'Indoors, so the crane starts just under the ceiling.', note: 'They walk in and stop on their mark as the crane lands at their eye line.' },
  // a small drone dives in from 20 m, skims past their left side and flies on; indoors shrunk onto the room's longest line
  'fpv-fly-through': { rig: 'drone', rigP: { drone: { size: 'fpv' } }, rigName: 'small FPV drone', dur: 6.5, keys: [0, 1 / 3, 2 / 3, 1], room: true, top: true, says: 'it dives in, past them and on',
    cam: (u, g, c) => spline(fpvPath(c), u), roomNote: 'Indoors, so the flight is shrunk to the room and comes in along its longest clear line.', inNote: '',
    note: 'An FPV pilot flies it close past them. Rehearse the line slowly first. The preview has no motion blur.' },
  // starts low behind what stands in front of them and rises until it sees over it, framing them wide
  'aerial-reveal': { rig: 'drone', dur: 8, keys: [0, 1], reveal: true, top: true, aim: 'A', part: 'chest', says: 'it rises over what stands in front of them', cam: (u, g, c) => rise(g, c, u),
    inNote: 'Indoors, so it rises only to just under the ceiling.', note: 'A licensed pilot flies it straight up from behind the wall, hedge or car in front of them.' },
  // straight down from 2.2 to 4.4 m up, travelling with them on a cable between two towers 1 m past each end of the walk
  'overhead-tracking': { rig: 'cable', dur: 8, sync: true, walk: { len: 8, speed: 1.2 }, top: true, focusOn: 'A', says: 'it looks straight down as it travels with them',
    cam: (u, g, c) => { const y = clamp((c.top || 99) - 0.7, 2.2, 4.4); return { pos: [0, y, 8 * u - 0.35], look: [0, 0, 8 * u], lens: Math.max(12 / g.k, (17 * y) / 4.4) }; },
    inNote: 'Indoors, so it runs just under the ceiling. A rail fixed to the ceiling with a remote head does the same job.', note: 'A cable cam runs on a line between two towers, 1 m past each end of their walk.' },
  // lens and focus
  'wide-angle-lens': lensAt(18), 'telephoto-lens': lensAt(135),
  // normal: the kit lens nearest the sensor's diagonal (35 mm on Super 35, 40 to 50 on full frame, 65 on 65 mm)
  'normal-lens': still('tripod', (g) => g.frame({ at: [0, 1.5, 0], h: 0.82, lens: g.diag / g.k, az: 14 })),
  'fisheye-lens': still('tripod', (g) => g.frame({ at: [0, 1.45, 0], h: 1.7, lens: 9, az: 10 }), { note: 'The picture bends straight lines into curves, as an 8 mm fisheye does. To see it straight, untick Fisheye lens in the Camera group. On the day, use an 8 mm fisheye or a fisheye zoom.' }),
  'macro-shot': still('tripod', hands(0.03, 100, 42), { T: 5.6, note: 'Macro, about half life size, on what is in their hands. Focus by moving the camera on a focus rail. The scan and the stand-ins do not hold detail this small.' }),
  'anamorphic-lens': still('tripod', (g) => g.frame({ at: [0.1, 1.56, 0], h: 0.66, lens: 75, az: 22 }), { T: 2, scope: true, aspect: 2.39, note: 'The squeeze suits the camera: 2× on a 4:3 or 6:5 sensor, 1.5× or 1.8× on 3:2, 1.33× on 16:9.' }),
  'tilt-shift': still('tripod', () => ({ pos: [6, 9, 10], look: [0, 0.5, 0], lens: 35 }), { note: 'Tilt-shift lens: tilt the focal plane so one band is sharp.' }),
  'deep-focus': still('tripod', () => ({ pos: [-0.15, 1.55, 1.3], look: [-0.2, 1.35, -5], lens: 22 }), { depth: true, need: 'BC', T: 16, focus: (c) => Math.max(2.5, c.d * 0.7) }),
  'shallow-focus': still('tripod', (g) => g.frame({ at: [0, 1.62, 0], h: 0.5, lens: 85, az: -14 }), { T: 1.4, focusOn: 'A' }),
  'rack-focus': { rig: 'tripod', dur: 3, keys: [0.2, 0.8], depth: true, need: 'B', T: 2, cam: (u, g, c) => { const pos = [0.95, 1.6, 1.9]; return { pos, look: [-0.15, 1.5, -c.d / 2], lens: 75, focus: lerp(Math.hypot(pos[0], pos[2]), Math.hypot(pos[0], pos[2] + c.d), u) }; } },
  // an insert on their hands on an 85, then a tilt up to their face (a tight close-up from there) as the focus follows
  'insert-rack': { rig: 'tripod', dur: 5, keys: [0, 0.4, 0.65, 1], T: 2.8, says: 'it tilts from their hands to their face with the focus',
    cam: (u, g) => ({ ...g.fromHeight({ at: HANDS, h: 0.25, lens: 85, az: 20, camY: 1.25 }), look: u < 0.5 ? HANDS : FACE }), note: 'Mark both points for the focus puller: their hands, then their eyes.' },
  'split-diopter': still('tripod', (g, c) => ({ pos: [0.3, 1.62, 0.78], look: [-0.25, 1.5, -c.d], lens: 40 }), { depth: true, need: 'B', note: 'Split diopter on the lens: near on one half, far on the other.' }),
  'soft-focus': still('tripod', (g) => g.frame({ at: FACE, h: 0.46, lens: 85, az: 14 }), { note: 'Diffusion filter on the lens.' }),
  'bokeh': still('tripod', (g) => g.frame({ at: FACE, h: 0.44, lens: 85, az: 12 }), { T: 1.4, focusOn: 'A', note: 'Put small lights far behind them.' }),
  // composition
  // placements from the real frame width (h × aspect), so they hold on any frame shape
  'rule-of-thirds': still('tripod', (g) => g.frame({ at: [-(1.6 * g.ar) / 6, 1.39, 0], h: 1.6, lens: 40 }), { guide: 'thirds' }),
  'center-framing': still('tripod', (g) => g.frame({ at: [0, 1.3, 0], h: 2.7, lens: 28 }), { guide: 'center' }),
  'one-point-perspective': still('tripod', () => ({ pos: [0, 1.45, 6], look: [0, 1.45, -30], lens: 18 }), { guide: 'center' }),
  'leading-lines': still('tripod', () => ({ pos: [1.5, 1.1, 8.5], look: [-0.2, 1.4, 0], lens: 24 })),
  'frame-within-frame': still('tripod', () => ({ pos: [0, 1.5, 5.6], look: [0, 1.25, 0], lens: 35 }), { note: 'Put a doorway, window or arch between the camera and them.' }),
  'negative-space': still('tripod', (g) => g.fromHeight({ at: [0.25 * 6.2 * g.ar, 2.7, 0], h: 6.2, lens: 35, camY: 0.9 })),
  'headroom-lead-room': still('tripod', (g) => g.frame({ at: [0, 1.6, 0.17 * 0.64 * g.ar], h: 0.64, lens: 65, az: 90 }), { guide: 'thirds' }),
  'depth-staging': still('tripod', () => ({ pos: [-0.3, 1.5, 1.7], look: [-0.2, 1.3, -5], lens: 28 }), { depth: true, need: 'BC', T: 8 }),
  'golden-ratio': still('tripod', (g) => g.frame({ at: [-0.118 * 1.6 * g.ar, 1.466, 0], h: 1.6, lens: 40 }), { guide: 'phi' }),
  'planimetric-composition': still('tripod', (g) => g.frame({ at: [0, 1.25, 0], h: 2.6, lens: 50 })),
  'diagonal-composition': still('tripod', () => ({ pos: [4.6, 3.4, 5.6], look: [0, 0.9, 0.6], lens: 35 }), { guide: 'diagonal' }),
  // lighting that is a picture too
  'silhouette': still('tripod', (g) => g.frame({ at: [0, 1.0, 0], h: 2.4, lens: 40, az: 30 }), { note: 'Light the background, not them. Expose for the background.' }),
};
// Several setups made together: the shots a cut is built from. When any part shows the second person, every part is
// built on the line between the two and on one side of it (see buildSetup).
const part = (name, def) => ({ name, ...def });
// Walking together (SETUP_X beside): every part walks A 9 m and travels with them, and B keeps pace at c.B.
const walking = (x) => ({ walk: { len: 9, speed: 1.2 }, dur: 9, follow: 'A', turn: true, ...x });
const besideAt = (c) => c.B || [0.8, 0];
const sgn = (x) => (x < 0 ? -1 : 1);
// Three people: C stands off the line between A and B (see cast), and the cameras keep to the open side, away from C.
const openSide = (c) => (c.C && c.C[0] > 0 ? -1 : 1);
const trio = (c) => [[0, 0], [0, c.d], c.C || [-1.3, c.d / 2]];
// Matched singles: in front of the other person and beside their head, on one lens that makes each of them an MCU.
const matched = (g, c) => { const x = Math.max(0.32, (c.d - 0.1) * Math.tan(13 * D2R)); return { x, lens: g.lensFor(0.58, Math.hypot(x, c.d - 0.1)) }; };
// Cross coverage: both singles rolling at once, the A camera on A and the B camera on B, side by side on one side of the
// line. Neither may see the other: a camera with its operator is taken as a ball 0.35 m round the lens. The search starts
// nearest the eyeline on the MCU lens and goes further round, then to a longer lens from further back, then to a close-up,
// and takes the first pair that is clear. If none is, the last one tried is used and the build says so (pairUp).
const CROSS = [[0.58, 65], [0.58, 85], [0.58, 135], [0.4, 85], [0.4, 135]];
const seesBall = (g, cam, p, r) => { // is a ball of radius r at p in this camera's frame? On the stage, with the real lens
  const P = new THREE.Vector3(...cam.pos), fw = new THREE.Vector3(...cam.look).sub(P).normalize(), rt = fw.clone().cross(UPV).normalize(), up = rt.clone().cross(fw);
  const v = new THREE.Vector3(...p).sub(P), z = v.dot(fw), f = g.L(cam.lens);
  return z > 0.2 && Math.abs(v.dot(rt)) - r < (z * g.gh * g.ar) / 2 / f && Math.abs(v.dot(up)) - r < (z * g.gh) / 2 / f;
};
function crossPair(g, c) {
  let last = null;
  for (const [h, lens] of CROSS) for (const az of [16, 20, 24, 28, 33, 38, 44]) {
    const a = g.frame({ at: [0, 1.56, 0], h, lens, az }), b = g.frame({ at: [0, 1.56, c.d], h, lens, az: 180 - az });
    if (!seesBall(g, a, b.pos, 0.35) && !seesBall(g, b, a.pos, 0.35)) return { a, b, clear: true };
    last = { a, b, clear: false };
  }
  return last;
}
// ---------- cars ----------
// The car techniques are built on a vehicle, not a person. Their stage is the car's own: its middle on the road at the
// origin, its front toward +Z and +X its left, so the driver of a right-hand drive car (as in the UK and India) sits at -X.
// Seats come from the car's size and body. These are approximate, from typical saloons: the front hip point about 0.95 m
// behind the foot of the windscreen and 0.34 of the car's height off the road, the back seat 0.85 m further back, each
// seat a fifth of the car's width out from the middle. A seated adult's eyes are 0.44 of their height over the hip point
// (props.js: eyes at 0.7 of their height, the seat at 0.26). The drawings use a 4.6 m saloon.
const HOOD = { hatch: 0.22, sedan: 0.24, suv: 0.24, van: 0.1, pickup: 0.24, bus: 0 }; // the bonnet's share of the length, as models.js draws each body
function carDims(car, env) {
  const p = (car && car.p) || {}, sz = car && env && env.size ? env.size(car.id) : null;
  const L = (sz && sz.z) || p.length || 4.6, W = (sz && sz.x) || p.width || 1.8, H = (sz && sz.y) || p.height || 1.45, hood = HOOD[p.shape] != null ? HOOD[p.shape] : 0.24;
  const zw = L / 2 - L * hood, zf = Math.max(-L / 2 + 0.7, zw - 0.95), zr = Math.max(-L / 2 + 0.45, zf - 0.85), hp = clamp(0.34 * H, 0.4, 1.2), eye = hp + 0.44 * 1.72;
  return { L, W, H, zw, zf, zr, hp, xs: clamp(0.21 * W, 0.28, 0.55), eye, eD: eye, eP: eye };
}
// From the car's stage to the scene. mirror: a left-hand drive car, so the driver's side is its left.
function carStage(car, mirror) {
  const r = rad(car.rotY || 0), co = Math.cos(r), si = Math.sin(r), P = car.pos, m = mirror ? -1 : 1;
  return { m, W: (p) => new THREE.Vector3(P[0] - p[0] * m * co - p[2] * si, P[1] + p[1], P[2] + p[0] * m * si - p[2] * co) };
}
const gap3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Where each car camera goes on the car's stage. c: carDims, with eD and eP the driver's and passenger's eye heights.
const CARCAM = {
  // where a hood mount goes on the bonnet, looking back through the windscreen at both of them
  two: (g, c) => { const pos = [0, Math.min(c.H * 0.62 + 0.3, c.H * 0.95), Math.max(0.34 * c.L, c.zw + 0.25)], at = [0, Math.max(c.eD, c.eP) - 0.05, c.zf]; return { pos, look: at, lens: g.lensFor(Math.max(0.7, (2 * c.xs + 0.8) / g.ar), gap3(pos, at)) }; },
  // a door mount outside their window and a little ahead of them, so the single is three-quarter on
  driver: (g, c) => { const pos = [-(c.W / 2 + 0.3), c.eD + 0.03, c.zf + 0.55], at = [-c.xs, c.eD, c.zf]; return { pos, look: at, lens: g.lensFor(0.58, gap3(pos, at)) }; },
  passenger: (g, c) => { const pos = [c.W / 2 + 0.3, c.eP + 0.03, c.zf + 0.55], at = [c.xs, c.eP, c.zf]; return { pos, look: at, lens: g.lensFor(0.58, gap3(pos, at)) }; },
  // behind the back seat on the passenger's side, over their shoulder onto the driver: a suction mount inside the car
  back: (g, c) => { const pos = [c.xs * 0.55, c.eP + 0.1, c.zr - 0.25], at = [-c.xs * 0.4, c.eD - 0.02, c.zf]; return { pos, look: at, lens: g.lensFor(0.75, gap3(pos, at)) }; },
  // a camera car with an arm, riding with the car: ahead and out on the driver's side, beside them, and behind
  front: (g, c) => { const pos = [-(c.W / 2 + 2.4), 1.25, c.L / 2 + 3.6], at = [0, c.H * 0.5, c.L * 0.1]; return { pos, look: at, lens: g.lensFor(Math.max(1.6 * c.H, (0.75 * c.L + 0.5 * c.W + 1) / g.ar), gap3(pos, at)) }; },
  side: (g, c) => { const pos = [-(c.W / 2 + 4.2), 1.2, 0], at = [0, c.H * 0.5, 0]; return { pos, look: at, lens: g.lensFor(Math.max(1.8 * c.H, (1.35 * c.L) / g.ar), gap3(pos, at)) }; },
  chase: (g, c) => { const pos = [-0.5, 1.6, -(c.L / 2 + 6.5)], at = [0, c.H * 0.6, -c.L * 0.2]; return { pos, look: at, lens: g.lensFor(Math.max(2 * c.H, (2.6 * c.W) / g.ar), gap3(pos, at)) }; },
};
export const SETUPS = {
  'shot-reverse-shot': [part('Over, on A', still('tripod', otsOnA, { need: 'B' })), part('Over, on B', still('tripod', otsOnB, { need: 'B' }))],
  // the master and both overs on one side, and the line of action drawn on the floor (lineOfAction)
  '180-degree-rule': [part('Master', still('tripod', master, { need: 'B' })), part('Over, on A', still('tripod', otsOnA, { need: 'B' })), part('Over, on B', still('tripod', otsOnB, { need: 'B' }))],
  'reaction-shot': [part('B speaks', still('tripod', otsOnB, { need: 'B' })), part('A reacts', still('tripod', CU))],
  'eyeline-match': [part('A looks', still('tripod', CU)), part('What A sees', DEFS['point-of-view'])],
  'axial-cut': [part('Medium', still('tripod', MS)), part('Close, same axis', still('tripod', CU))],
  '30-degree-rule': [part('First angle', still('tripod', (g) => g.frame({ at: [0, 1.45, 0], h: 0.9, lens: 50, az: 10 }))), part('38° round and tighter', still('tripod', (g) => g.frame({ at: [0, 1.56, 0], h: 0.6, lens: 65, az: 48 })))],
  'cutaway': [part('Main action', still('tripod', MS)), part('What they see (cutaway)', still('tripod', ahead, { seen: true }))],
  'prime-vs-zoom': [part('Zoom in', move('tripod', 4, () => ({ pos: [0, 1.5, 6], look: [0, 1.5, 0], lens: 27 }), () => ({ pos: [0, 1.5, 6], look: [0, 1.5, 0], lens: 85 }), { zoom: true })), part('Push in on a prime', move('dolly', 4, () => ({ pos: [0, 1.5, 6], look: [0, 1.5, 0], lens: 27 }), () => ({ pos: [0, 1.5, 6 * 27 / 85], look: [0, 1.5, 0], lens: 27 })))],
  'continuity-editing': [part('Master', still('tripod', master, { need: 'B' })), part('Over, on A', still('tripod', otsOnA, { need: 'B' })), part('Over, on B', still('tripod', otsOnB, { need: 'B' })), part('Single, A', still('tripod', CU)),
    part('Single, B', still('tripod', (g, c) => g.frame({ at: [0, 1.63, c.d], h: 0.4, lens: 85, az: 168 }), { need: 'B', eyes: 'B' }))],
  // setups TechVis adds
  // a Steadicam two-shot leading them, a single on each from in front, and a gimbal following behind, outside B
  'walk-and-talk': [
    part('Two-shot, leading', still('steadicam', (g, c) => { const b = besideAt(c); return { pos: [b[0] / 2 + 0.1 * sgn(b[0]), 1.5, 2.6 + b[1] / 2], look: [b[0] / 2, 1.35, b[1] / 2], lens: 32 }; }, walking({ focusOn: 'A', note: 'The operator walks backwards ahead of them, with a grip guiding from behind.' }))),
    part('Single, A', still('steadicam', (g, c) => { const b = besideAt(c), pos = [b[0] * 0.35, 1.55, 2.4]; return { pos, look: [0, 1.56, 0], lens: g.lensFor(0.58, Math.hypot(pos[0], pos[2])) }; }, walking({ aim: 'A', part: 'head' }))),
    part('Single, B', still('steadicam', (g, c) => { const b = besideAt(c), pos = [b[0] * 0.65, 1.55, b[1] + 2.4]; return { pos, look: [b[0], 1.56, b[1]], lens: g.lensFor(0.58, Math.hypot(b[0] - pos[0], 2.4)) }; }, walking({ aim: 'B', part: 'head' }))),
    part('Following, behind B', still('gimbal', (g, c) => { const b = besideAt(c); return { pos: [b[0] + 0.35 * sgn(b[0]), 1.62, Math.min(0, b[1]) - 1.2], look: [b[0] / 2, 1.5, 1.5], lens: 32 }; }, walking({ focusOn: 'A' })))],
  // the person asking sits just beside the lens, so the main camera's MCU has them looking just past it; a tighter
  // second camera from 50° round, on the same side
  'interview': [
    part('Main camera, medium close-up', still('tripod', (g, c) => { const pos = [0.35, 1.655, c.d + 0.2]; return { pos, look: [0, 1.56, 0], lens: g.lensFor(0.58, Math.hypot(pos[0], pos[2])) }; }, { need: 'B', far: 1.8 })),
    part('Second camera, close from the side', still('tripod', (g) => g.frame({ at: FACE, h: 0.4, lens: 85, az: 50 }), { need: 'B', far: 1.8 }))],
  'three-hander': [
    part('Master', still('tripod', (g, c) => { const o = openSide(c), p = trio(c); return g.frame({ at: [(p[0][0] + p[1][0] + p[2][0]) / 3, 1.3, (p[0][1] + p[1][1] + p[2][1]) / 3], h: Math.max(2.4, c.d * 1.1), w: spread(p, 80 * o) + 0.9, lens: 35, az: 80 * o, el: 4 }); }, { need: 'BC' })),
    part('Two-shot, A and B', still('tripod', (g, c) => { const o = openSide(c); return g.frame({ at: [0, 1.4, c.d / 2], h: Math.max(1.3, c.d * 0.6), w: spread([[0, 0], [0, c.d]], 82 * o) + 0.9, lens: 50, az: 82 * o }); }, { need: 'BC' })),
    part('Single, A', still('tripod', (g, c) => { const o = openSide(c), m = matched(g, c); return { pos: [o * m.x, 1.62, c.d - 0.1], look: [-0.03 * o, 1.6, 0], lens: m.lens }; }, { need: 'BC' })),
    part('Single, B', still('tripod', (g, c) => { const o = openSide(c), m = matched(g, c); return { pos: [o * m.x, 1.62, 0.1], look: [-0.03 * o, 1.6, c.d], lens: m.lens }; }, { need: 'BC', eyes: 'B' })),
    // from toward the middle of the group, the same size as the others
    part('Single, C', still('tripod', (g, c) => { const m = matched(g, c), p = trio(c)[2], dx = -p[0], dz = c.d / 2 - p[1], L = Math.hypot(dx, dz) || 1, dist = Math.min(Math.hypot(m.x, c.d - 0.1), Math.max(0.8, L - 0.3));
      return { pos: [p[0] + (dx / L) * dist, 1.62, p[1] + (dz / L) * dist], look: [p[0], 1.6, p[1]], lens: g.lensFor(0.58, dist) }; }, { need: 'BC', eyes: 'C' }))],
  // coverage for two: the 180° line kept, and the singles matched to the overs' lens
  'cover-two': [part('Master', still('tripod', master, { need: 'B' })), part('Over, on A', still('tripod', otsOnA, { need: 'B' })), part('Over, on B', still('tripod', otsOnB, { need: 'B' })),
    part('Single, A', still('tripod', single, { need: 'B' })), part('Single, B', still('tripod', (g, c) => { const s = single(g, c); return { pos: [s.pos[0], 1.62, 0.1], look: [-0.03, 1.6, c.d], lens: s.lens }; }, { need: 'B', eyes: 'B' })),
    part('Insert, A', still('tripod', hands(0.24, 85, 32), { T: 4 }))],
  // the size ladder on one person, every camera on the same side of them (indoors the wide finds room on that side too)
  'cover-one': [part('Wide', { ...DEFS['wide-shot'], half: 1 }), part('Medium', still('tripod', MS)), part('Medium close-up', DEFS['medium-close-up']), part('Close-up', still('tripod', CU)), part('Insert', DEFS['insert-shot'])],
  // both singles at once, an A camera and a B camera side by side on one side of the line (see crossPair). Each camera
  // is set at its own person's eye height (eyes), so the B camera is at B's eye level when B stands higher or lower than A.
  'cross-coverage': [part('Single, A', still('tripod', (g, c) => crossPair(g, c).a, { need: 'B' })), part('Single, B', still('tripod', (g, c) => crossPair(g, c).b, { need: 'B', eyes: 'B' }))],
  // built on a car (see buildCar). mount: the kind of vehicle mount. on: who the camera stays on, D the driver, P the passenger.
  // title: the shot's name. note: what the shot list says about it.
  'car-interior': [
    part('Two-shot through the windscreen', still('mount', CARCAM.two, { mount: 'hood', title: (car) => `Windscreen two-shot, ${car.name}`, note: 'On a hood mount, looking back through the windscreen. On a low-loader the actors need not drive: pick Low-loader under Mount.' })),
    part('Single on the driver', still('mount', CARCAM.driver, { mount: 'door', on: 'D', title: (car, dr) => `Single, ${dr.name}`, note: 'A door mount outside their window, a little ahead of them.' })),
    part('Single on the passenger', still('mount', CARCAM.passenger, { mount: 'door', on: 'P', title: (car, dr, ps) => `Single, ${ps.name}`, note: 'A door mount outside their window, a little ahead of them.' })),
    part('Back seat, over the passenger', still('mount', CARCAM.back, { mount: 'suction', on: 'D', inside: true, title: (car, dr, ps) => `Back seat over ${ps.name}`, note: 'A suction mount inside the car, on the back window behind the passenger.' }))],
  'camera-car': [
    part('Front three-quarter', still('mount', CARCAM.front, { mount: 'arm', drive: true, title: (car) => `Front three-quarter, ${car.name}` })),
    part('Alongside', still('mount', CARCAM.side, { mount: 'arm', drive: true, title: (car) => `Alongside, ${car.name}` })),
    part('Chase, from behind', still('mount', CARCAM.chase, { mount: 'arm', drive: true, title: (car) => `Chase, ${car.name}` }))],
};
// What some setups do beyond their shots. beside: B walks beside A, tied to them (someone already at their side, or a
// stand-in). lamps: a lamp plot also placed when asked (opts.lamps). keep: a part moved to see past something stays on
// the same side. pair: two cameras rolling together, lettered A and B (cross coverage). car: built on a vehicle, not a
// person (buildCar). says: added to the card's build line.
const SETUP_X = {
  'cross-coverage': { pair: true, says: ' Both roll at once: an A camera and a B camera on one side of the line, each out of the other\'s frame.' },
  'car-interior': { car: true, says: ' Built on a car: seated stand-ins go in the front seats unless someone sits there already, and every camera rides with the car. The driver sits on the right, as in the UK and India: Flip side puts them on the left.' },
  'camera-car': { car: true, says: ' Built on a vehicle: the cameras ride on a camera car beside it as it drives its path, or a straight drive ahead when it has none.' },
  'walk-and-talk': { beside: true, says: ' They walk side by side: the person already beside them, or a stand-in, is tied to them and keeps pace.' },
  'interview': { lamps: 'three-point-lighting', says: ' The person asking sits just beside the lens, so they look just past it.' },
  'three-hander': { says: ' Stand-ins are added for anyone missing, and every camera stays on the open side of the three.' },
  'cover-two': { says: ' All on one side of the line between them, so they cut together.' },
  'cover-one': { keep: true, says: ' All from one side of them, so they cut together.' },
};
// Lamps around the subject. az: degrees round from the line to the camera (from straight in front of them with no
// camera), toward the side of the face turned away from it, so a key at +az is short lighting. el: degrees up.
const lamp = (role, kind, az, el, p = {}) => ({ role, kind, az, el, p });
export const LAMPS = {
  'three-point-lighting': [lamp('Key', 'softbox', 44, 40), lamp('Fill', 'skypanel', -45, 12), lamp('Back light', 'fresnel', 168, 48, { size: 'small' })],
  'high-key-lighting': [lamp('Key', 'softbox', 28, 35), lamp('Fill', 'skypanel', -35, 15), lamp('Back light', 'fresnel', 170, 45, { size: 'small' })],
  'low-key-lighting': [lamp('Key', 'fresnel', 72, 34), lamp('Kicker', 'fresnel', 205, 40, { size: 'small' })],
  'chiaroscuro': [lamp('Hard key', 'fresnel', 98, 26)],
  'rembrandt-lighting': [lamp('Key', 'fresnel', 59, 45)],
  'butterfly-lighting': [lamp('Key', 'softbox', 14, 58)],
  'split-lighting': [lamp('Key', 'fresnel', 104, 8)],
  'top-lighting': [lamp('Top light', 'softbox', 14, 80, { shape: 'lantern' })],
  'under-lighting': [lamp('Under light', 'fresnel', 14, -50, { size: 'small' })],
  'backlight': [lamp('Back light', 'fresnel', 172, 36)],
  'hard-vs-soft-light': [lamp('Hard: small source', 'fresnel', 58, 38, { size: 'small' }), lamp('Soft: large source', 'softbox', -58, 38)],
  'colored-lighting': [lamp('Colour one', 'tube', 78, 20), lamp('Colour two', 'tube', -72, 10)],
};
export const kindOf = (id) => (DEFS[id] ? 'shot' : SETUPS[id] ? 'setup' : LAMPS[id] ? 'lamps' : 'ref');
export const buildable = (id) => kindOf(id) !== 'ref';
// The techniques built on a vehicle rather than a person (car interior, camera car): the app hands build() the car.
export const needsCar = (id) => !!(SETUP_X[id] && SETUP_X[id].car);
// Two cameras rolling together (cross coverage) are one setup, as a crew counts them, wherever the Playbook counts setups.
export const isPair = (id) => !!(SETUP_X[id] && SETUP_X[id].pair);
export const setupsSaid = (id) => (isPair(id) ? '1 setup, A and B cameras' : `${(SETUPS[id] || []).length} setups`);
// A vehicle: one from the library's Vehicles, or a model of your own brought in as one.
export const isVehicle = (pr, PR) => !!pr && (pr.kind === 'model' ? !!(pr.p && pr.p.role === 'vehicle') : PR.catEntry(pr.kind).group === 'Vehicles');
const RIG_NAME = { tripod: 'tripod', slider: 'slider', dolly: 'dolly on track', circle: 'dolly on a circle of track', jib: 'jib arm', crane: 'crane', cable: 'cable cam', handheld: 'handheld', steadicam: 'Steadicam', gimbal: 'gimbal', drone: 'drone', arm: 'motion control arm', free: 'free camera', mount: 'vehicle mount',
  spidercam: 'Spidercam', 'crane:track': 'crane on track', 'dolly:agito': 'Agito dolly', 'dolly:doorway': 'doorway dolly', 'steadicam:trinity': 'ARRI Trinity', 'handheld:easyrig': 'Easyrig' }; // 'type:version': a ready-made version of a rig (shots.js VARIANTS)
// How long a recipe really runs and how much track it needs, as the build makes it: a walk sets the length, and a move
// faster than its rig sensibly goes is slowed down as the build does (an eased move peaks at about 1.5 times its average
// speed over two keys, a third more than its middle speed over more). So the card says what the build will do.
// A camera kept in step with a walk (sync) travels from its start to its end, so it needs track too.
function moveOf(d, g, c) {
  let dur = d.dur, track = '';
  if (d.walk) { const p = d.walk.pts || [[0, 0], [0, d.walk.len]]; let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); dur = Math.max(d.dur, Math.ceil((START + L / d.walk.speed + RAMP + 0.4) * 2) / 2); }
  if (!d.keys && !d.sync) return { dur, track };
  const T = d.keys || [0, 1], n = T.length, uOf = (i) => (T[0] === 0 && T[n - 1] === 1 ? T[i] : i / (n - 1)), at = (u) => d.cam(u, g, c).pos;
  const len = (u0, u1) => { let s = 0, p = at(u0); for (let j = 1; j <= 8; j++) { const q = at(lerp(u0, u1, j / 8)); s += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); p = q; } return s; };
  const [rk, ver] = (d.rig || '').split(':'), type = rk === 'circle' ? 'dollycurve' : rk, rt = SH.RIGS[type]; // 'crane:track': a version of a rig
  if (!d.walk && !d.virtual && rt && !rt.free && n > 1) {
    let pk = 0;
    for (let i = 1; i < n; i++) { const dt = (T[i] - T[i - 1]) * dur; if (dt > 0) pk = Math.max(pk, (len(uOf(i - 1), uOf(i)) / dt) * (d.lin ? 1 : n === 2 ? 1.5 : i === 1 || i === n - 1 ? 4 / 3 : 1)); }
    const lim = SH.vmaxOf({ rig: { type, p: { ...SH.rigParams(type), ...SH.variantP(type, ver) } } });
    if (lim && pk > lim * 0.85) dur = Math.ceil((dur * pk) / (lim * 0.8) * 2) / 2;
  }
  const a = d.cam(0, g, c), b = d.cam(1, g, c);
  let lift = false; // a dolly that does not travel: only its arm moves
  if (rk === 'dolly') { const L = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]); lift = L < 0.05; track = lift ? '' : `${clamp(Math.ceil((L + 2.1) / 0.61) * 0.61, 1.83, 60).toFixed(1)} m of track`; }
  else if (d.rig === 'circle') track = `curved track on a ${(2 * Math.hypot(a.pos[0] - a.look[0], a.pos[2] - a.look[2])).toFixed(1)} m circle`;
  else if (d.rig === 'cable') track = `a ${Math.round(Math.max(4, Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) + 2))} m cable between two towers`;
  else if (d.rig === 'crane:track') track = `${(Math.ceil((Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) + 2.3) / 0.61) * 0.61).toFixed(1)} m of track under the crane`;
  return { dur, track, lift };
}
// One line on what pressing Build makes. cam (optional): the shot settings the build will use ({ body, aspect, squeeze }),
// for its real focal lengths; without it, the default camera.
export function buildLine(id, cam) {
  const k = kindOf(id);
  if (k === 'lamps') return `Places ${LAMPS[id].length === 1 ? 'one lamp' : LAMPS[id].length + ' lamps'} around the person you pick, at the right angle and height: ${LAMPS[id].map((l) => l.role.toLowerCase()).join(', ')}.`;
  if (k === 'setup') return `Makes ${isPair(id) ? setupsSaid(id) : `${SETUPS[id].length} setups you can cut between`}: ${SETUPS[id].map((s) => s.name).join(', ')}.${id === '180-degree-rule' ? ' The line of action is drawn on the floor as a measurement.' : ''}${(SETUP_X[id] && SETUP_X[id].says) || ''}`;
  if (k !== 'shot') return 'Not a camera position. Tag it on a shot and it is carried into the shot list.';
  const d = DEFS[id], g = geo(cam ? gateOf(cam) : REF, d.zoom), c = { d: d.far || GAP, has: false }, a = d.cam(0, g, c), b = d.cam(1, g, c), mv = !!d.keys || !!d.sync, la = g.L(a.lens), lb = g.L(b.lens), m = moveOf(d, g, c);
  const lens = Math.abs(la - lb) > 1 ? `${Math.round(la)} to ${Math.round(lb)} mm` : `${Math.round(la)} mm`;
  const bits = [`${mv ? 'A move on' : 'On'} a ${m.lift ? 'dolly with no track, only its arm moving' : d.rigName || RIG_NAME[d.rig]}`, lens, `${m.dur} s`];
  if (d.says) bits.push(d.says);
  if (m.track) bits.push(m.track);
  if (d.walk) bits.push('they walk');
  if (d.need) bits.push(d.need === 'BC' ? 'needs two more people' : 'needs a second person');
  if (d.room) bits.push('indoors it fits the room');
  return bits.join(', ') + '. If that rig cannot reach, the nearest one that can is used.';
}

// ---------- reading a shot: what size and angle is this? ----------
const SIZES = [[11, 'EWS', 'Extreme wide'], [3.6, 'WS', 'Wide'], [1.75, 'FS', 'Full'], [1.3, 'MWS', 'Medium wide'], [1.02, 'Cowboy', 'Cowboy'], [0.7, 'MS', 'Medium'], [0.47, 'MCU', 'Medium close-up'], [0.28, 'CU', 'Close-up'], [0.14, 'Choker', 'Choker'], [0, 'ECU', 'Extreme close-up']];
// pose: where the camera is and looks. subject: a point on the person's chest. H: their height.
// floorY: the floor they stand on. gate: picture height on the sensor, mm.
// A camera that is roughly level is read against their eyes (1.655 m on a 1.75 m person): within 15 cm is eye level, up
// to 60 cm over is slightly high, and higher than that looking down is a high angle, however gentle the tilt.
export function read(pose, subject, H, floorY, gate) {
  const s = (H || 1.75) / 1.75, dist = pose.pos.distanceTo(subject), frameH = (dist * gate) / pose.lens / s;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat), pitch = deg(Math.atan2(fwd.y, Math.hypot(fwd.x, fwd.z))), camY = (pose.pos.y - floorY) / s;
  const e = new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ'), roll = deg(e.z);
  const size = SIZES.find((x) => frameH > x[0]);
  let angle;
  if (camY > 12) angle = 'aerial'; else if (pitch < -68) angle = 'overhead'; else if (pitch < -14) angle = 'high angle'; else if (pitch > 55 && camY < 0.5) angle = "worm's eye";
  else if (pitch > 14) angle = 'low angle'; else if (camY < 0.25) angle = 'ground level'; else if (camY < 0.72) angle = 'knee level'; else if (camY < 1.18) angle = 'hip level'; else if (camY < 1.52) angle = 'shoulder level';
  else if (camY <= BODY.eyes + 0.15) angle = 'eye level'; else if (camY <= BODY.eyes + 0.6 || pitch > 2) angle = 'slightly high'; else angle = 'high angle';
  return { size: size[1], sizeName: size[2], angle, dutch: Math.abs(roll) > 7, frameH: frameH * s, dist };
}
export const readLine = (r) => `${r.size}, ${r.angle}${r.dutch ? ', dutch' : ''}`;

// ---------- from the stage to the scan ----------
const UPV = new THREE.Vector3(0, 1, 0);
const isPerson = (pr, PR) => !!PR.catEntry(pr.kind).isPerson || !!(pr.kind === 'model' && pr.p && pr.p.character);
const heightOf = (pr) => (pr && pr.p && pr.p.height) || 1.75;
const facing = (pr) => { const r = rad(pr.rotY); return [-Math.sin(r), -Math.cos(r)]; };
// The recipes are drawn for a standing figure. Someone sitting or crouching has their eyes lower (props.js eyeHeight:
// 0.7 and 0.55 of their height), so the stage's points come down by the difference: none at the floor, all of it from
// the hip up. In stage metres (a 1.75 m figure).
export const lowerBy = (pr) => { const k = { sit: 0.7, crouch: 0.55 }[pr && pr.p && pr.p.pose]; return k ? BODY.eyes - k * 1.75 : 0; };
// env: { S, PR, floor(x, z, y), ray(origin, dir), see(from, points), common(), mm(def) } from the app. ray: how far to
// something solid; see: the share of the points a camera there sees.
function stageFor(def, A, B, env, mirror, C) {
  const s = heightOf(A) / 1.75, PA = A.pos, dn = lowerBy(A);
  let fx, fz, d = (def.far || GAP) * s, has = false;
  if (B && (def.need || def.use)) { const dx = B.pos[0] - PA[0], dz = B.pos[2] - PA[2], L = Math.hypot(dx, dz); if (L > 0.3) { fx = dx / L * (def.depth ? -1 : 1); fz = dz / L * (def.depth ? -1 : 1); d = L; has = true; } }
  if (fx == null) [fx, fz] = facing(A);
  const th = Math.atan2(fx, fz), co = Math.cos(th), si = Math.sin(th), m = mirror ? -1 : 1;
  const W = (p) => { const x = p[0] * m * s, z = p[2] * s, y = p[1] - dn * clamp((p[1] - 0.3) / 0.6, 0, 1); return new THREE.Vector3(PA[0] + x * co + z * si, PA[1] + y * s, PA[2] - x * si + z * co); };
  // W for a camera on someone else (the B camera of cross coverage): the same place on the floor, but its heights taken
  // from their own floor, height and pose, so it sits at their eye level when they stand higher or lower than A, or sit
  const on = (pr) => (!pr || pr === A ? W : (p) => { const v = W(p), sp = heightOf(pr) / 1.75; v.y = pr.pos[1] + (p[1] - lowerBy(pr) * clamp((p[1] - 0.3) / 0.6, 0, 1)) * sp; return v; });
  // which side of the stage's centre line a point is on (with two people, the line of action): -1, 0 on it, or 1
  const side = (p) => { const X = (p.x - PA[0]) * co - (p.z - PA[2]) * si; return Math.abs(X) < 0.02 ? 0 : Math.sign(X); };
  // where someone stands on the stage, [x, z]: the inverse of W on the floor
  const onStage = (pr) => { const dx = pr.pos[0] - PA[0], dz = pr.pos[2] - PA[2]; return [((dx * co - dz * si) * m) / s, (dx * si + dz * co) / s]; };
  return { W, on, s, th, c: { d: d / s, has, B: B ? onStage(B) : null, C: C ? onStage(C) : null }, m, side };
}
// What the place allows, for the recipes that ask: the ceiling over the subject (c.top; none outdoors); indoors, the
// longest clear line of sight to their eyes within 60° of the stage's front (c.room; `half` keeps it to that side of the
// stage's centre line); how far they can see ahead (c.seen); what stands in front of them (c.rev, for a reveal).
// The longest clear line of sight to their eyes within 60° of the stage's front, nearest the front on a near tie.
function longest(def, A, env, st) {
  const s = st.s, o = new THREE.Vector3(A.pos[0], A.pos[1] + 1.6 * s, A.pos[2]);
  let best = null;
  for (const a of [0, 10, -10, 20, -20, 30, -30, 40, -40, 50, -50, 60, -60]) {
    if (def.half && a * st.m * def.half < 0) continue;
    const w = st.th + a * D2R, hit = env.ray(o.clone(), new THREE.Vector3(Math.sin(w), 0, Math.cos(w))), far = hit == null ? 60 : hit / s;
    if (!best || far > best.far + 0.5) best = { az: a * st.m, far };
  }
  return best;
}
function survey(def, A, env, st) {
  if (!def.room && !def.top && !def.seen && !def.reveal) return;
  const c = st.c, s = st.s, P = (y) => new THREE.Vector3(A.pos[0], A.pos[1] + y * s, A.pos[2]);
  if (def.room || def.top) {
    const up = env.ray(P(1.8), UPV.clone()), top = up == null ? null : 1.8 + up / s;
    if (def.top) c.top = top;
    if (def.room && top != null) c.room = longest(def, A, env, st);
  }
  if (def.seen) { const hit = env.ray(P(1.655), st.W([0, 1.655, 1]).sub(st.W([0, 1.655, 0])).normalize()); c.seen = hit == null ? 5 : clamp(hit / s - 0.3, 1.5, 6); }
  // a reveal: the first thing in front of them within 25 m, and the first height (under the ceiling) that sees past it;
  // null when nothing is there or nothing clears it
  if (def.reveal) {
    const dir = st.W([0, 0, 1]).sub(st.W([0, 0, 0])).normalize(), hit = env.ray(P(1.3), dir.clone()), h = hit == null ? null : hit / s;
    c.rev = null; c.wall = h != null && h < 25 ? h : null; // c.wall: something is there, even when nothing clears it
    // A scan is points, not a surface: one ray can slip between them (a hedge, a fence, a thin wall), so a height clears
    // only when rays a little to each side and a little higher get past too.
    const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const clears = (y) => [[0, 0], [-0.3, 0], [0.3, 0], [0, 0.4]].every(([dx, dy]) => { const q = env.ray(P(y + dy).addScaledVector(side, dx * s), dir.clone()); return q == null || q / s > h + 1.5; });
    // Under a ceiling the drone stops half a metre below it (rise): a height it cannot look over from there, 2.5 m behind,
    // is no reveal, only a climb into the ceiling and then a lens pulled in to where they see it coming.
    const need = (y) => 1.3 + ((y + 0.5 - 1.3) * (h + 2.5)) / Math.max(0.8, h);
    if (c.wall != null) for (const y of [2, 3, 4, 5, 6, 8, 10, 13, 16, 20, 25, 30]) {
      if (c.top != null && (y > c.top - 0.3 || need(y) > c.top - 0.5)) break;
      if (clears(y)) { c.rev = { h: Math.max(0.8, h), top: y }; break; }
    }
  }
}
const panTilt = (pos, look) => { const d = look.clone().sub(pos); return { pan: deg(Math.atan2(d.x, -d.z)), tilt: clamp(deg(Math.atan2(d.y, Math.hypot(d.x, d.z))), -89, 89), dist: d.length() }; };
const yawOf = (dx, dz) => deg(Math.atan2(dx, dz)); // rotY that turns a rig's own +Z onto this direction
const faceTo = (from, to) => deg(Math.atan2(-(to.x - from.x), -(to.z - from.z))); // rotY for a person or a lamp

// A jib or crane: find where to stand it so its arm reaches every camera position.
function fitArm(type, poses, floorOf, lookDir) {
  const cen = poses.reduce((a, p) => a.add(p.pos), new THREE.Vector3()).multiplyScalar(1 / poses.length);
  const opts = type === 'jib' ? [[2.5, 1.2], [3.5, 1.5], [5, 2], [7, 2.5], [9, 3]] : [[7, 2.1], [10, 2.6], [15, 3.5]];
  const lim = type === 'jib' ? [-35, 55] : [-20, 60];
  let best = null;
  for (const [R, col] of opts) for (let i = -12; i <= 12; i++) for (let j = -12; j <= 12; j++) {
    const bx = cen.x + (i / 12) * R, bz = cen.z + (j / 12) * R, fy = floorOf(bx, bz, cen.y), py = fy + col;
    let err = 0;
    for (const p of poses) {
      const vx = p.pos.x - bx, vy = p.pos.y + 0.45 - py, vz = p.pos.z - bz, L = Math.hypot(vx, vy, vz), lf = deg(Math.asin(clamp(vy / Math.max(L, 1e-6), -1, 1)));
      err += type === 'jib' ? Math.abs(L - R) : Math.max(0, Math.max(2, R * 0.35) - L) + Math.max(0, L - R);
      err += Math.max(0, lim[0] - lf, lf - lim[1]) * 0.05;
    }
    // keep the base out of the picture and off the subject
    const b0 = new THREE.Vector3(bx - poses[0].pos.x, 0, bz - poses[0].pos.z), ahead = b0.length() > 0.01 ? b0.normalize().dot(lookDir) : 0;
    if (ahead > 0.2) err += ahead * 0.6;
    err += R * 0.004;
    if (!best || err < best.err) best = { err, bx, bz, fy, R, col };
  }
  return best;
}

// Turn camera positions into one shot on a rig. Returns the shot, or null if that rig cannot do it.
function solve(type, common, poses, times, dur, env, opt) {
  // 'crane:track', 'dolly:doorway' and the like: a ready-made version of a rig. Its kit fills what the solve leaves unset.
  const [kind, ver] = type.split(':'), vp = ver ? SH.variantP(kind === 'circle' ? 'dollycurve' : kind, ver) : null;
  type = kind;
  // rigs stand on the level the subject is on; near a wall the scan can suggest a floor that is not one
  const floorOf = (x, z) => { const f = env.floor(x, z, opt.floorY + 0.3); return f != null && Math.abs(f - opt.floorY) < 0.6 ? f : opt.floorY; };
  const P0 = poses[0], P1 = poses[poses.length - 1], moving = poses.some((p) => p.pos.distanceTo(P0.pos) > 0.02);
  const aims = poses.map((p) => panTilt(p.pos, p.look));
  for (let i = 1; i < aims.length; i++) aims[i].pan = SH.nearAngle(aims[i].pan, aims[i - 1].pan);
  const chans = { pan: aims.map((a) => a.pan), tilt: aims.map((a) => a.tilt), lens: poses.map((p) => p.lens), focus: poses.map((p, i) => clamp(p.focus != null ? p.focus : aims[i].dist, 0.25, 500)), roll: poses.map((p) => p.roll || 0) };
  let rig = { pos: [P0.pos.x, floorOf(P0.pos.x, P0.pos.z, P0.pos.y), P0.pos.z], rotY: 0, p: {} };
  const hOf = (p) => p.pos.y - floorOf(p.pos.x, p.pos.z, p.pos.y), hs = poses.map(hOf);
  const line = () => { const d = P1.pos.clone().sub(P0.pos).setY(0), L = d.length(); if (L < 0.05) return null; d.normalize(); const mid = P0.pos.clone().add(P1.pos).multiplyScalar(0.5); return { d, L, mid, along: poses.map((p) => p.pos.clone().sub(mid).setY(0).dot(d)), off: Math.max(...poses.map((p) => { const v = p.pos.clone().sub(mid).setY(0); return v.sub(d.clone().multiplyScalar(v.dot(d))).length(); })) }; };
  if (type === 'tripod') {
    if (moving || hs[0] < 0.3 || hs[0] > 2.4) return null;
    rig.p.height = +hs[0].toFixed(3);
  } else if (type === 'slider') {
    const ln = line(); if ((ln && (ln.L > 2.7 || ln.off > 0.05)) || Math.max(...hs) - Math.min(...hs) > 0.04 || hs[0] < 0.2 || hs[0] > 2.2) return null;
    if (!ln) { // asked for on a slider but not moving: the rail across the lens, the camera in its middle
      const dir = P0.look.clone().sub(P0.pos);
      rig = { pos: [P0.pos.x, floorOf(P0.pos.x, P0.pos.z, P0.pos.y), P0.pos.z], rotY: yawOf(dir.z, -dir.x), p: { length: 1.2, height: +hs[0].toFixed(3) } };
      chans.slide = poses.map(() => 0);
    } else {
      rig = { pos: [ln.mid.x, floorOf(ln.mid.x, ln.mid.z, ln.mid.y), ln.mid.z], rotY: yawOf(ln.d.x, ln.d.z), p: { length: clamp(Math.ceil((ln.L + 0.4) * 10) / 10, 0.5, 3), height: +hs[0].toFixed(3) } };
      chans.slide = ln.along;
    }
  } else if (type === 'dolly') {
    const ln = line();
    if (ln && ln.off > 0.08) return null;
    if (!ln) { // straight up and down (the arm lifts, the dolly stays put), or not moving at all: no track laid
      const fy = floorOf(P0.pos.x, P0.pos.z, P0.pos.y), dir = P0.look.clone().sub(P0.pos);
      rig = { pos: [P0.pos.x, fy, P0.pos.z], rotY: yawOf(dir.x, dir.z), p: { length: 1.83 } }; // the shortest track, unused
      chans.travel = poses.map(() => 0); chans.boom = poses.map((p) => p.pos.y - fy);
    } else {
      const fy = floorOf(ln.mid.x, ln.mid.z, ln.mid.y);
      rig = { pos: [ln.mid.x, fy, ln.mid.z], rotY: yawOf(ln.d.x, ln.d.z), p: { length: clamp(Math.ceil((ln.L + 2.1) / 0.61) * 0.61, 1.83, 60) } };
      chans.travel = ln.along; chans.boom = poses.map((p) => p.pos.y - fy);
    }
    if (Math.min(...chans.boom) < 0.63) rig.p.head = 'under'; // a low lens hangs under the arm: set before the boom range is checked
    if (vp && vp.model === 'doorway') { // no boom: the tripod on its platform holds one height all the way
      const b = chans.boom; if (Math.max(...b) - Math.min(...b) > 0.04 || b[0] < SH.DOOR_H[0] || b[0] > SH.DOOR_H[1]) return null;
      rig.p.height = +b[0].toFixed(3); delete rig.p.head; delete chans.boom;
    }
  } else if (type === 'circle') {
    const c = opt.centre, R = Math.hypot(P0.pos.x - c.x, P0.pos.z - c.z); if (R < 1.5 || R > 15) return null;
    const fy = floorOf(c.x, c.z, c.y);
    let last = null; const ang = poses.map((p) => { let a = Math.atan2(p.pos.z - c.z, p.pos.x - c.x); if (last != null) a += 2 * PI * Math.round((last - a) / (2 * PI)); last = a; return a; });
    // part of a circle is laid from just before the first position to just after the last, for the dolly's own length
    // (a Fisher 10 is 1.41 m); most of the way round, a full circle. The rig turns so the track starts at travel END.
    const lo = Math.min(...ang), END = 0.75, arc = Math.max(30, Math.ceil(deg(Math.max(...ang) - lo + (2 * END) / R) / 15) * 15), full = arc >= 330;
    rig = { pos: [c.x, fy, c.z], rotY: full ? 0 : deg(END / R - lo), p: { diameter: +(2 * R).toFixed(2), arc: full ? 360 : arc } };
    chans.travel = ang.map((a) => (full ? a * R : (a - lo) * R + END));
    chans.boom = poses.map((p) => p.pos.y - fy);
    if (Math.min(...chans.boom) < 0.63) rig.p.head = 'under';
  } else if (type === 'crane' && ver === 'track') {
    // A crane on track: the track runs beside the move, 3.5 m back from it on the side away from the subject. The base
    // travels with the camera and the arm reaches out over the line, swinging, lifting and telescoping for the rest.
    // The smallest Technocrane whose arm covers every position is used.
    const ln = line(); if (!ln || ln.L < 1) return null;
    const side = P0.look.clone().add(P1.look).multiplyScalar(0.5).sub(ln.mid).setY(0); side.addScaledVector(ln.d, -side.dot(ln.d));
    if (side.lengthSq() < 1e-4) return null; side.normalize();
    const yaw = yawOf(ln.d.x, ln.d.z), t0 = ln.mid.clone().addScaledVector(side, -3.5), fy = floorOf(t0.x, t0.z, t0.y), track = Math.ceil((ln.L + 2.3) / 0.61) * 0.61;
    if (track > 30) return null;
    const arm = (col) => poses.map((p, i) => { const v = p.pos.clone().add(new THREE.Vector3(0, 0.45, 0)).sub(t0.clone().addScaledVector(ln.d, ln.along[i]).setY(fy + col)), L = v.length(); return { sw: deg(Math.atan2(-v.x, -v.z)) - yaw, lf: deg(Math.asin(clamp(v.y / L, -1, 1))), L }; });
    const model = Object.keys(SH.CRANES).find((k) => arm(SH.CRANES[k].col).every((a) => a.L >= SH.CRANES[k].min && a.L <= SH.CRANES[k].max)); if (!model) return null;
    const c = SH.CRANES[model], a = arm(c.col); let last = 0;
    rig = { pos: [t0.x, fy, t0.z], rotY: yaw, p: { model, maxReach: c.max, column: c.col, track: +track.toFixed(2) } };
    chans.travel = ln.along; chans.swing = a.map((x) => (last = SH.nearAngle(x.sw, last))); chans.lift = a.map((x) => x.lf); chans.reach = a.map((x) => x.L);
  } else if (type === 'spidercam') {
    // The field is centred on the move and turned along it, its towers 6 m past the furthest position each way and 3 m
    // over the highest one, so the cables and towers stay out of the picture.
    const ln = line(), dir = ln ? ln.d.clone() : P0.look.clone().sub(P0.pos).setY(0).normalize(), yaw = yawOf(dir.x, dir.z);
    const cen = poses.reduce((s, p) => s.add(p.pos), new THREE.Vector3()).multiplyScalar(1 / poses.length), fy = floorOf(cen.x, cen.z, cen.y);
    const loc = poses.map((p) => p.pos.clone().sub(cen).setY(0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -rad(yaw)));
    const wx = Math.max(...loc.map((v) => Math.abs(v.x))), wz = Math.max(...loc.map((v) => Math.abs(v.z))), top = Math.max(...poses.map((p) => p.pos.y - fy));
    rig = { pos: [cen.x, fy, cen.z], rotY: yaw, p: { width: clamp(Math.ceil(2 * wx + 12), 8, 200), length: clamp(Math.ceil(2 * wz + 12), 8, 250), towers: clamp(Math.ceil((top + 3) * 2) / 2, 5, 60) } };
    chans.cx = loc.map((v) => v.x); chans.cz = loc.map((v) => v.z); chans.cy = poses.map((p) => p.pos.y - fy);
  } else if (type === 'jib' || type === 'crane') {
    const look = P0.look.clone().sub(P0.pos).setY(0).normalize(), f = fitArm(type, poses, floorOf, look);
    if (!f || f.err > (type === 'jib' ? 0.12 * poses.length : 0.05) + f.R * 0.004 + 0.3) return null;
    const piv = new THREE.Vector3(f.bx, f.fy + f.col, f.bz), sw = [], lf = [], rc = [];
    for (const p of poses) { const v = p.pos.clone().add(new THREE.Vector3(0, 0.45, 0)).sub(piv), L = v.length(); sw.push(deg(Math.atan2(-v.x, -v.z))); lf.push(deg(Math.asin(clamp(v.y / L, -1, 1)))); rc.push(L); }
    for (let i = 1; i < sw.length; i++) sw[i] = SH.nearAngle(sw[i], sw[i - 1]);
    rig = { pos: [f.bx, f.fy, f.bz], rotY: +sw[0].toFixed(2), p: type === 'jib' ? { reach: f.R, column: f.col } : { model: 'custom', maxReach: f.R, column: f.col } };
    chans.swing = sw.map((a) => a - sw[0]); chans.lift = lf; if (type === 'crane') chans.reach = rc;
  } else if (type === 'cable') {
    // a straight run at least 1 m long, on a line between two towers 1 m past each end. The line sags in the middle as a
    // real one does (shots.js rigPose), so the tower heights are solved to put the lens where the first and last
    // positions are; any position in between more than 25 cm off the line means a cable cannot do it.
    const ln = line(); if (!ln || ln.L < 1 || ln.off > 0.1) return null;
    const lo = Math.min(...ln.along), hi = Math.max(...ln.along), span = Math.max(4, hi - lo + 2), pad = (span - (hi - lo)) / 2;
    const a0 = ln.mid.clone().addScaledVector(ln.d, lo - pad), fy = floorOf(a0.x, a0.z, a0.y), run = ln.along.map((x) => x - lo + pad);
    const sag = (u) => 0.08 * span * u * (1 - u), ua = run[0] / span, ub = run[run.length - 1] / span, det = ub - ua;
    const ya = P0.pos.y - fy + 0.55 + sag(ua), yb = P1.pos.y - fy + 0.55 + sag(ub);
    if (Math.abs(det) < 0.05) return null;
    const hA = (ya * ub - yb * ua) / det, hB = ((1 - ua) * yb - (1 - ub) * ya) / det;
    if (hA < 1 || hA > 40 || hB < 1 || hB > 40) return null;
    if (poses.some((p, i) => { const u = run[i] / span; return Math.abs(fy + hA + (hB - hA) * u - sag(u) - 0.55 - p.pos.y) > 0.25; })) return null;
    rig = { pos: [a0.x, fy, a0.z], rotY: yawOf(-ln.d.x, -ln.d.z), p: { span: +span.toFixed(2), hA: +hA.toFixed(2), hB: +hB.toFixed(2) } };
    chans.run = run;
  } else if (type === 'arm') {
    const ln = line(); if (!ln) return null;
    const look = P0.look.clone().add(P1.look).multiplyScalar(0.5).sub(ln.mid).setY(0).normalize(), reach = 1.4;
    const fy = floorOf(ln.mid.x, ln.mid.z, ln.mid.y), lift = deg(Math.asin(clamp((ln.mid.y - fy - 1.0) / reach, -0.7, 0.95))), rh = reach * Math.cos(rad(lift));
    const foot = ln.mid.clone().addScaledVector(look, -rh), yaw = yawOf(ln.d.x, ln.d.z), swW = deg(Math.atan2(-look.x, -look.z));
    rig = { pos: [foot.x, fy, foot.z], rotY: yaw, p: { reach: 2.0, track: clamp(Math.ceil((ln.L + 1) * 2) / 2, 0, 14) } };
    chans.travel = ln.along; chans.swing = poses.map(() => SH.nearAngle(swW - yaw, 0)); chans.lift = poses.map(() => lift); chans.reach = poses.map(() => reach);
  } else { // carried: handheld, Steadicam, gimbal, drone, or a free camera
    chans.pos = poses.map((p) => p.pos.toArray()); rig.pos = [0, 0, 0];
  }
  const realType = type === 'circle' ? 'dollycurve' : type;
  if (vp) for (const [k, v] of Object.entries(vp)) if (rig.p[k] == null) rig.p[k] = v; // the version's kit: a Trinity, an Agito's remote head
  if (opt.rigP && opt.rigP[realType]) Object.assign(rig.p, opt.rigP[realType]); // the recipe's own kit, such as a small FPV drone
  const base = {}; for (const [ch, v] of Object.entries(chans)) base[ch] = Array.isArray(v[0]) ? v[0].map((x) => +x.toFixed(4)) : +v[0].toFixed(4);
  const shot = SH.makeShot({ ...common, dur }, realType, { pos: rig.pos.map((x) => +x.toFixed(4)), rotY: +(((rig.rotY + 540) % 360) - 180).toFixed(2), p: rig.p, base });
  if (opt.shake != null && shot.rig.p.shake != null) shot.rig.p.shake = opt.shake;
  // does the rig allow these values? a dolly's boom range, a carried camera's height over the floor
  for (const [ch, v] of Object.entries(chans)) {
    if (SH.CH[ch].vec) { const lim = SH.heightLimits(shot); if (lim) for (const h of hs) if (h < lim[0] - 0.02 || h > lim[1] + 0.02) return null; continue; }
    const [lo, hi] = SH.limits(shot, ch); if (SH.CH[ch].dof) for (const x of v) if (x < lo - 0.02 || x > hi + 0.02) return null;
  }
  // a jib, crane or arm keeps its lens a hand's width over the floor (shots.js floorFit): a position lower than that is for another rig
  if (SH.FLOOR_RIGS[realType] && poses.some((p, i) => { const c = { ...shot.base }; for (const [ch, v] of Object.entries(chans)) c[ch] = v[i]; const at = SH.rigPose(shot, c).pos, g = SH.floorUnder(shot, at); return g != null && at.y < g + SH.FLOOR_GAP - 0.02; })) return null;
  for (const [ch, v] of Object.entries(chans)) {
    const same = v.every((x) => JSON.stringify(x) === JSON.stringify(v[0]) || (!Array.isArray(x) && Math.abs(x - v[0]) < (ch === 'lens' ? 0.3 : ch === 'focus' ? Math.abs(v[0]) * 0.03 : 0.02)));
    if (same || times.length < 2) continue;
    shot.tracks[ch] = [];
    SH.floorChecked(() => v.forEach((x, i) => SH.setKey(shot, ch, times[i], x))); // the floor was checked above, for the whole pose
    if (opt.lin) for (const k of shot.tracks[ch]) k.e = 'linear';
  }
  return shot;
}
const FALLBACK = { tripod: ['tripod', 'jib', 'crane', 'drone', 'free'], slider: ['slider', 'dolly', 'steadicam', 'gimbal', 'free'], dolly: ['dolly', 'steadicam', 'gimbal', 'crane', 'drone', 'free'], circle: ['circle', 'steadicam', 'gimbal', 'drone', 'free'], jib: ['jib', 'crane', 'gimbal', 'drone', 'free'], crane: ['crane', 'jib', 'drone', 'free'], cable: ['cable', 'drone', 'jib', 'crane', 'free'], arm: ['arm', 'dolly', 'steadicam', 'free'], handheld: ['handheld', 'gimbal', 'free'], steadicam: ['steadicam', 'gimbal', 'free'], gimbal: ['gimbal', 'free'], drone: ['drone', 'free'],
  // the new rigs and ready-made versions: each falls back to its plain rig, then on as that rig does. No older recipe uses them,
  // so every existing build stays the same.
  spidercam: ['spidercam', 'cable', 'drone', 'free'], 'crane:track': ['crane:track', 'crane', 'jib', 'drone', 'free'], 'dolly:agito': ['dolly:agito', 'dolly', 'steadicam', 'gimbal', 'free'],
  'dolly:doorway': ['dolly:doorway', 'dolly', 'steadicam', 'gimbal', 'free'], 'steadicam:trinity': ['steadicam:trinity', 'steadicam', 'gimbal', 'free'], 'handheld:easyrig': ['handheld:easyrig', 'handheld', 'gimbal', 'free'] };

// The second person: the one picked in the playbook if there is one, then the nearest within 12 m.
const others = (env, A) => env.S.props.filter((x) => x.id !== A.id && !x.hidden && isPerson(x, env.PR)).map((x) => ({ x, d: Math.hypot(x.pos[0] - A.pos[0], x.pos[2] - A.pos[2]), pick: x.id === env.other })).filter((o) => o.d > 0.3 && (o.pick || o.d < 12)).sort((a, b) => (b.pick - a.pick) || (a.d - b.d)).map((o) => o.x);
function standIn(env, at, rotY, made) {
  const PR = env.PR, same = env.S.props.filter((x) => isPerson(x, PR));
  const pr = { id: uid(), kind: 'person', name: env.name(same, 'Person'), pos: at.toArray().map((x) => +x.toFixed(4)), rotY: +rotY.toFixed(1), hidden: false, p: PR.defaultParams('person', same.length) };
  env.S.props.push(pr); made.props.push(pr); return pr;
}
// Other people the recipe needs: the nearest ones already in the scene, or new stand-ins.
function cast(def, A, env, made) {
  const near = others(env, A); let B = near[0] || null, C = near[1] || null;
  const want = def.need || '', s = heightOf(A) / 1.75, sign = def.depth ? -1 : 1, [fx, fz] = facing(A);
  const put = (x, z, face) => { const at = new THREE.Vector3(A.pos[0] + (x * fz + z * fx) * s, A.pos[1], A.pos[2] + (-x * fx + z * fz) * s); const f = env.floor(at.x, at.z, A.pos[1] + 0.3); if (f != null && Math.abs(f - A.pos[1]) < 0.6) at.y = f; return standIn(env, at, face ? faceTo(at, new THREE.Vector3(...A.pos)) : A.rotY, made); };
  if (want && !B) B = def.depth ? put(-0.75, -3.2, false) : put(0, def.far || GAP, true);
  if (want === 'BC' && !C) { const dx = B.pos[0] - A.pos[0], dz = B.pos[2] - A.pos[2], L = Math.hypot(dx, dz) || 1, at = def.depth ? new THREE.Vector3(B.pos[0] + dx / L * 4.5 + 0.6, A.pos[1], B.pos[2] + dz / L * 4.5) : new THREE.Vector3(A.pos[0] + dx / 2 - dz / L * 1.3, A.pos[1], A.pos[2] + dz / 2 + dx / L * 1.3); const f = env.floor(at.x, at.z, A.pos[1] + 0.3); if (f != null && Math.abs(f - A.pos[1]) < 0.6) at.y = f; C = standIn(env, at, def.depth ? A.rotY : faceTo(at, new THREE.Vector3((A.pos[0] + B.pos[0]) / 2, 0, (A.pos[2] + B.pos[2]) / 2)), made); }
  return { B, C };
}
const RAMP = 0.45, START = 0.2;
const pick = (who, A, B) => (who === 'B' ? B : A);
const WHY = ', to see past what is in the way'; // made.changed ends with it; the app shows "Changed to fit: <made.changed>."

// Adjust from the playbook: swing the camera round what it looks at, push in or pull back, raise or lower it, change the
// lens. A fixed lens lands on the nearest one in the kit and the camera moves with it, so the frame holds; a zoom does not.
function adj(q, x, zoom) {
  if (!x) return q;
  let k = x.dist || 1;
  if (x.lens && x.lens !== 1) { const f = clamp(q.lens * x.lens, 8, 400), sn = zoom ? f : snapLens(f); k *= sn / f; q.lens = sn; }
  const d = q.pos.clone().sub(q.look), a = (x.round || 0) * D2R, co = Math.cos(a), si = Math.sin(a);
  q.pos = new THREE.Vector3(q.look.x + (d.x * co + d.z * si) * k, q.look.y + d.y * k + (x.lift || 0), q.look.z + (-d.x * si + d.z * co) * k);
  if (q.focus != null) q.focus *= k;
  return q;
}
const join = (a, b) => (!a ? b || null : !b ? a : { round: (a.round || 0) + (b.round || 0), dist: (a.dist || 1) * (b.dist || 1), lift: (a.lift || 0) + (b.lift || 0), lens: (a.lens || 1) * (b.lens || 1) });

// Played backwards (opts.reverse): the same path from its end to its start, keys mirrored in time. Only a recipe whose
// camera moves by itself; one kept in step with a walk is not turned round, as the walk would not be.
const movesOn = (d) => !!(d.keys && d.keys.length > 1 && !d.walk && !d.sync);
const backwards = (d) => ({ ...d, keys: d.keys.map((k) => 1 - k).reverse(), cam: (u, g, c) => d.cam(1 - u, g, c) });
const tweak = (d, opts) => (opts.reverse && movesOn(d) ? backwards(d) : d);

// A recipe worked out around A before anything is made: the camera settings, the stage, and look(x): the camera positions
// with an extra adjustment x on top of the playbook's own (opts.adj), and how many of them cannot see A.
// line: 'B' builds on the line to B even if this part does not show B, so a setup keeps all its cameras on one side.
// C: the third person, if there is one. def.common: camera settings the recipe brings with it (a matched reverse).
function plan(def, A, B, env, opts, mirror, line, C) {
  const common = env.common();
  if (def.common) for (const [k, v] of Object.entries(def.common)) if (v != null) common[k] = v;
  if (def.aspect) common.aspect = def.aspect; if (def.squeeze) common.squeeze = def.squeeze; if (def.T) common.tstop = def.T;
  if (def.scope) common.squeeze = scopeOf(common);
  const fixed = def.zoom || def.exact, g = geo(gateOf(common), fixed), T = def.keys || [0], n = T.length;
  const st = stageFor(line && !def.need && !def.use ? { ...def, need: line } : def, A, B, env, mirror, C);
  survey(def, A, env, st);
  // eyes 'B' or 'C': a camera on that person (the B camera of cross coverage) is set at their own floor and eye height, and
  // has to see them, not A
  const sub = (def.eyes === 'B' && B) || (def.eyes === 'C' && C) || A, Wy = st.on(sub), cs = sub === A ? [0, 0] : sub === B ? st.c.B : st.c.C;
  const at = (u, x) => { const r = def.cam(u, g, st.c); return adj({ pos: Wy(r.pos), look: Wy(r.look), lens: g.L(r.lens), roll: (r.roll || 0) * st.m, focus: r.focus != null ? r.focus * st.s : def.focus ? def.focus(st.c) * st.s : undefined }, join(opts.adj, x), fixed); };
  const look = (x) => {
    const poses = T.map((t, i) => at(n > 1 ? (T[0] === 0 && T[n - 1] === 1 ? t : i / (n - 1)) : 0, x));
    let blocked = 0;
    // a reveal starts hidden on purpose: only its last frame has to see them
    if (!def.seen) for (const p of def.reveal ? [poses[n - 1]] : n > 1 ? [poses[0], poses[n - 1]] : poses) if (seen(p.pos) < 0.5) blocked++;
    return { poses, blocked, x };
  };
  // Nine points on them as a camera at `from` sees them: hips, chest and head, each in the middle and at both sides. A
  // camera that sees fewer than half of them is blocked: a table hiding their hips is not, a doorframe hiding half of
  // them is. The chest comes first (asked alone when there is no solid map).
  const body = (from) => {
    const mid = Wy([cs[0], 1.3, cs[1]]), f = mid.clone().sub(from), side = new THREE.Vector3(-f.z, 0, f.x);
    if (side.lengthSq() < 1e-9) side.set(1, 0, 0);
    side.normalize().multiplyScalar(0.17 * st.s);
    const out = [];
    for (const h of [1.3, 0.95, 1.6]) { const c = Wy([cs[0], h, cs[1]]); out.push(c, c.clone().sub(side), c.clone().add(side)); }
    return out;
  };
  // an env without see (the tests' own) asks one ray to the chest, as before the solid map
  const seen = (from) => {
    const pts = body(from);
    if (env.see) return env.see(from.clone(), pts);
    const d = pts[0].clone().sub(from), L = d.length(), hit = env.ray(from.clone(), d.normalize());
    return hit != null && hit < L - 0.5 ? 0 : 1;
  };
  return { def, common, g, st, T, n, sub, rig: st.c.room && def.rigIn ? def.rigIn : def.rig, at, look, speed: opts.speed > 0 ? opts.speed : 1 };
}

// When something in the scan is in the way, other ways to the same shot, in the order a DP tries them: a wider lens from
// closer in (the frame holds and the camera gets in front of what blocks it), a little way round them, then higher.
const DODGE = [{ x: { lens: 1 / 1.4, dist: 1 / 1.4 } }, { x: { lens: 0.5, dist: 0.5 } }, { x: { round: -25 }, say: 'moved 25° round to the left' }, { x: { round: 25 }, say: 'moved 25° round to the right' }, { x: { lift: 0.3 }, say: 'raised 30 cm' }];
const away = (v) => v.poses[0].pos.distanceTo(v.poses[0].look);
// The first of those that sees them, and what changed in a few words. keep: it must stay on the same side of the line.
function dodge(pl, v0, keep) {
  for (const o of DODGE) {
    const v = pl.look(o.x);
    if (v.blocked || (keep && pl.st.side(v.poses[0].pos) !== pl.st.side(v0.poses[0].pos))) continue;
    return { v, say: o.say || `a wider lens (${Math.round(v.poses[0].lens)} mm) from ${(away(v0) - away(v)).toFixed(1)} m closer` };
  }
  return null;
}

// One recipe, one shot. `made` collects everything added so the app can report and select it. If the scan blocks the
// view, the other side is tried first, then the DODGE ways round it; opts.fallback === false builds it as drawn.
// A recipe that keeps its side (keepSide) is never mirrored, and a way round something keeps to that side.
function buildShot(id, def0, A, env, opts, made, name) {
  const def = tweak(def0, opts), { B, C } = cast(def, A, env, made), keep = !!def.keepSide, auto = !keep && (opts.mirror == null || opts.mirror === 'auto');
  const p0 = plan(def, A, B, env, opts, !keep && opts.mirror === true, '', C), v0 = p0.look();
  let pl = p0, v = v0, say = '';
  if (v.blocked && auto) { const pm = plan(def, A, B, env, opts, true, '', C), vm = pm.look(); if (vm.blocked < v.blocked) { pl = pm; v = vm; } }
  // A reveal whose climb ends with them still hidden cannot rise over what is in front of them from here (beams, a low
  // ceiling over it): it is the plain rise on this side of it, as its notes then say. From closer in, the ways round would
  // have it in view from the first frame.
  if (v.blocked && def.reveal && pl.st.c.rev && opts.fallback !== false) { pl.st.c.rev = null; v = pl.look(); }
  if (v.blocked && opts.fallback !== false) {
    let d = dodge(pl, v, keep);
    if (!d && pl !== p0) { d = dodge(p0, v0, keep); if (d) pl = p0; }
    if (d) { v = d.v; say = d.say; }
  }
  // Still hidden, and a wide that fits a room: walls round them with no roof (a yard, a court), or something big in the
  // way of every usual place. It is framed as indoors, from the end of the longest clear line to them.
  if (v.blocked && def.room && !pl.st.c.room && opts.fallback !== false) {
    const c = pl.st.c, rig0 = pl.rig; c.room = longest(def, A, env, pl.st); c.walled = true; pl.rig = def.rigIn || pl.rig; // on the rig it has indoors, as plan picks
    const vy = pl.look();
    if (vy.blocked < v.blocked) { v = vy; say = 'from the end of the longest clear line to them'; } else { c.room = null; c.walled = false; pl.rig = rig0; }
  }
  const shot = place(id, pl, v, A, B, env, made, name);
  if (shot && say) made.changed = say + WHY;
  return shot;
}

// Make the shot from a plan and the camera positions chosen for it (v): the subject's walk, the rig that can do it, its
// speed, and what it aims and focuses on.
function place(id, pl, v, A, B, env, made, name) {
  const { def, st, T } = pl, fresh = env.common(), common = { ...pl.common, id: fresh.id, color: fresh.color, name }; // a setup's parts each get their own colour
  // the subject's walk in this shot, unless they already have one that plays in every shot. A slower take (pl.speed over 1)
  // walks them slower, from a stroll to a run.
  let walk = null, dur = def.dur;
  if (def.walk && !(A.walks || []).some((w) => w.shot === 'all')) {
    const raw = def.walk.pts ? def.walk.pts : [[0, 0], [0, def.walk.len / 2], [0, def.walk.len]], speed = +clamp(def.walk.speed / pl.speed, 0.5, 3.5).toFixed(2);
    const pts = raw.map(([x, z], i) => { if (i === 0) return A.pos.slice(); const p = st.W([x, 0, z]), f = env.floor(p.x, p.z, A.pos[1] + 0.3); return [+p.x.toFixed(3), +(f != null && Math.abs(f - A.pos[1]) < 0.8 ? f : A.pos[1]).toFixed(3), +p.z.toFixed(3)]; });
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
    walk = { id: uid(), shot: null, clock: 'shot', pts, start: START, speed }; walk.L = L; walk.T = L / speed + RAMP;
    dur = Math.max(def.dur, Math.ceil((START + walk.T + 0.4) * 2) / 2);
  }
  let times = T.map((t) => t * dur), useP = v.poses;
  if (def.sync && walk) { // the camera keeps pace with the walk: keys where they set off, reach pace, ease up and stop
    const vv = walk.speed, L = walk.L, fr = [0, (vv * RAMP) / 2 / L, 1 - (vv * RAMP) / 2 / L, 1];
    times = [START, START + RAMP, START + walk.T - RAMP, START + walk.T];
    useP = fr.map((u) => ({ ...pl.at(u, v.x), roll: 0 }));
  } else if (def.sync) { times = [0, dur]; useP = [0, 1].map((u) => ({ ...pl.at(u, v.x), roll: 0 })); }
  const fy = (pl.sub || A).pos[1], opt = { floorY: fy, centre: st.W([0, 0, 0]), shake: def.shake, lin: def.lin, rigP: def.rigP }; // a camera on B stands on B's level
  if (pl.rig === 'circle') { const r0 = def.cam(0, pl.g, st.c); opt.centre = st.W([r0.look[0], 0, r0.look[2]]); }
  let shot = null, used = null;
  const low = useP.every((p) => p.pos.y - fy < 0.3) && pl.rig === 'tripod';
  for (const type of low ? ['free'] : FALLBACK[pl.rig] || [pl.rig, 'free']) { shot = solve(type, common, useP, times, dur, env, opt); if (shot) { used = type; break; } }
  if (!shot) return null;
  // a slower or faster take of a move (pl.speed 1.5: half as long again), to the half second
  if (pl.speed !== 1 && movesOn(def)) SH.scaleTime(shot, Math.max(1, Math.round(shot.dur * pl.speed * 2) / 2));
  // too fast for the rig: slow the whole shot down (not bullet time, which is many cameras, not one moving)
  if (!walk && !def.virtual && !SH.isFree(shot)) { const lim = SH.vmaxOf(shot), pk = SH.motion(shot).peak; if (lim && pk > lim * 0.85) SH.scaleTime(shot, Math.ceil((shot.dur * pk) / (lim * 0.8) * 2) / 2); }
  const who = pick(def.aim, A, B);
  if (def.aim && who) shot.aim = { mode: 'target', target: useP[0].look.toArray().map((x) => +x.toFixed(3)), prop: who.id, part: def.part || 'chest' };
  if (def.focusOn && pick(def.focusOn, A, B)) shot.focusOn = pick(def.focusOn, A, B).id; else if (def.aim && who && (walk || def.follow)) shot.focusOn = who.id;
  if (shot.aim.mode === 'target') { delete shot.tracks.pan; delete shot.tracks.tilt; }
  if (shot.focusOn) delete shot.tracks.focus;
  if (def.follow && SH.isFree(shot)) shot.follow = def.turn ? { id: A.id, turn: true } : { id: A.id };
  if (def.guide) shot.guide = def.guide;
  shot.tech = def.tech ? def.tech.slice() : [id]; // a shot said in words carries the techniques it is made of, if any
  if (!shot.tech.length) delete shot.tech;
  const notes = [], legs = used === 'tripod' ? SH.rigKit(shot)[0] : '', rn = (r) => (r === pl.rig && def.rigName) || RIG_NAME[r];
  if (def.note) notes.push(def.note);
  if (st.c.room && st.c.walled) notes.push('Something in the scan hides them from the usual place for this shot (walls round a yard, say), so it is the widest view from the end of the longest clear line to them.');
  else if (st.c.room) notes.push(def.roomNote || 'Indoors, so this is the widest view the room allows, from the end of its longest clear line.');
  if (def.top && st.c.top != null) { if (def.inNote != null) { if (def.inNote) notes.push(def.inNote); } else if (st.c.top < 3.5) notes.push('The ceiling is low here. A speed rail or a rig on the ceiling may be easier than a jib.'); }
  if (def.reveal && st.c.rev === null) notes.push(st.c.wall != null ? 'There is no room to rise over what stands in front of them here, so it is a plain rise on this side of it.'
    : 'Nothing stands in front of them here, so it is a plain rise. Put a wall, a hedge or a car between them and the drone.');
  if (used !== pl.rig) notes.push(used === 'free' ? `Needs a ${rn(pl.rig)}${useP.some((p) => p.pos.y - fy < 0.3) ?' or a hi-hat on the floor' : ''}: placed as a free camera because no rig here reaches it.` : `Planned for a ${rn(pl.rig)}, put on a ${rn(used)} because of the height or the path.`);
  if (legs && legs !== 'Tripod, standard legs') notes.push(`Use ${/^hi-hat/i.test(legs) ? 'a ' : ''}${legs.toLowerCase().replace('tripod, ', '')}.`); // 'Use a hi-hat on an apple box ...'
  if (used === 'dolly' && !shot.tracks.travel) notes.push(shot.tracks.boom ? 'No track needed: the dolly stays put and only its arm moves up or down.' : 'No track needed: the dolly stays put.');
  shot.notes = notes.join(' ');
  env.S.shots.push(shot); made.shots.push(shot);
  if (walk) { const { L, T: _t, ...w } = walk; w.shot = shot.id; (A.walks || (A.walks = [])).push(w); made.walks.push([A, w]); }
  if (def.ride) { if (!A.link) { A.link = { t: 'shot', id: shot.id, turn: false, floor: true, face: 'keep', stride: false }; made.links.push(A); } else notes.push(`${A.name} is already tied to something, so they were not put on the dolly.`); shot.notes = notes.join(' '); }
  made.used.push(used); made.mirrored = made.mirrored || st.m < 0; made.blocked += v.blocked;
  return shot;
}

// A setup: every part around A. When any part shows the second person, all of them are built on the line between the two
// and on one side of it, so they cut together. If that side is blocked, the other side is used when it is clearer, and a
// part still blocked tries the DODGE ways that keep it on the same side.
// The other people come first: for a walk together, whoever walks beside A (see beside); otherwise those the parts need,
// or the nearest one. opts.lamps also places a setup's lamp plot (SETUP_X lamps), keyed from its first camera.
function buildSetup(id, A, env, opts, made, nm) {
  if (needsCar(id)) return buildCar(id, A, env, opts, made, nm);
  const x = SETUP_X[id] || {}, parts = SETUPS[id].map((p) => tweak(p, opts)), auto = opts.mirror == null || opts.mirror === 'auto';
  const want = parts.some((p) => p.need === 'BC') ? 'BC' : parts.some((p) => p.need) ? 'B' : '';
  let B = null, C = null;
  if (x.beside) B = beside(A, env, made);
  else if (want) { const cs = cast({ need: want, far: parts.find((p) => p.need).far }, A, env, made); B = cs.B; C = cs.C; }
  else B = others(env, A)[0] || null;
  const line = B && !x.beside && parts.some((p) => p.need || p.use) ? 'B' : '';
  const side = (mirror) => parts.map((p) => { const pl = plan(p, A, B, env, opts, mirror, line, C); return { pl, v: pl.look() }; });
  const lost = (ps) => ps.filter((q) => q.v.blocked).length;
  let ps = side(opts.mirror === true);
  if (auto && lost(ps)) { const pm = side(true); if (lost(pm) < lost(ps)) ps = pm; }
  const said = [], label = (p) => p.name.replace(/\bA\b/g, A.name).replace(/\bB\b/g, B ? B.name : 'B').replace(/\bC\b/g, C ? C.name : 'C');
  // a pair of cameras is placed as a pair: moving one round something on its own could put the other in its frame
  if (opts.fallback !== false && !x.pair) for (const q of ps) if (q.v.blocked) { const d = dodge(q.pl, q.v, !!line || !!x.keep); if (d) { q.v = d.v; said.push(`${label(q.pl.def)}: ${d.say}`); } }
  if (said.length) made.changed = said.join('; ') + WHY;
  const got = ps.map((q) => place(id, q.pl, q.v, A, B, env, made, nm(label(q.pl.def))));
  if (x.pair && got[0] && got[1]) pairUp(got[0], got[1], made);
  if (id === '180-degree-rule' && B) lineOfAction(A, B, env, made);
  if (x.beside && B) tie(B, A, env, made);
  if (x.lamps && opts.lamps && ps.length) buildLamps(x.lamps, A, env, made, ps[0].v.poses[0].pos.toArray());
}
// Cross coverage: the two cameras are one setup, lettered A and B (the cut and the shot list say "A cam" and "B cam"), with
// one pair id. Each is checked against the other as built, steps and all: a camera that still sees the other says so.
function pairUp(a, b, made) {
  const pair = uid(); a.unit = 'A'; b.unit = 'B'; a.pair = b.pair = pair;
  const sees = (s, o) => {
    const e = SH.evalShot(s, 0), v = SH.evalShot(o, 0).pos.clone().sub(e.pos).applyQuaternion(e.quat.clone().invert()), oc = optics(s, e.lens), z = -v.z;
    return z > 0.2 && Math.abs(v.x) - 0.35 < (z * oc.uw * s.squeeze) / 2 / e.lens && Math.abs(v.y) - 0.35 < (z * oc.uh) / 2 / e.lens;
  };
  const add = (s, t) => { s.notes = [s.notes, t].filter(Boolean).join(' '); };
  let seen = false;
  for (const [s, o] of [[a, b], [b, a]]) if (sees(s, o)) { seen = true; add(s, `The ${o.unit} camera is in this frame: try a longer lens, or swing it further round.`); } else add(s, `Rolls with the ${o.unit} camera, which is out of this frame.`);
  if (seen) made.say = 'One camera can see the other here: the shot notes say which.';
}
// A car technique on the vehicle `car`. Car interior: whoever sits in the front seats, or seated stand-ins, then a two-shot
// from the bonnet, a single on each from outside their window and an over the shoulder from the back seat. Camera car: three
// cameras on a camera car's arm, riding with the vehicle as it drives its path (a straight drive ahead when it has none).
// Every camera rides with the car and turns with it (follow). opts.mirror true: a left-hand drive car, and the camera car on
// its left. opts.adj: the Playbook's steps, as for any shot; opts.speed: a slower or faster drive.
function buildCar(id, car, env, opts, made, nm) {
  const parts = SETUPS[id], mirror = opts.mirror === true, st = carStage(car, mirror), c = carDims(car, env), g = geo(gateOf(env.common()));
  made.mirrored = mirror;
  let dr = null, ps = null; // the driver and the passenger
  if (id === 'car-interior') {
    const n0 = made.props.length, s = seatPeople(car, c, st, env, made), eyeOf = (pr) => pr.pos[1] - car.pos[1] + (env.PR.eyeHeight ? env.PR.eyeHeight(pr.p || {}) : heightOf(pr) * 0.7);
    dr = s.dr; ps = s.ps; c.eD = eyeOf(dr); c.eP = eyeOf(ps);
    made.say = `${dr.name} drives and ${ps.name} sits beside them, both tied to ${car.name} so they ride with it.${made.props.length > n0 ? ' Seated stand-ins fill the empty seats.' : ''}`;
  }
  const drive = parts.some((p) => p.drive) ? driveFor(car, c, st, env, opts) : null, dur = drive ? drive.dur : stillDur(car);
  for (const p of parts) {
    const r = p.cam(0, g, c), q = adj({ pos: st.W(r.pos), look: st.W(r.look), lens: g.L(r.lens) }, opts.adj, false);
    const on = p.on === 'D' ? dr : p.on === 'P' ? ps : p.drive ? car : null, side = p.on === 'P' || p.inside ? -st.m : st.m; // side: 1 the car's right (the stage's -X), as mountPose has it
    const notes = [p.note || ''];
    if (p.drive) {
      notes.push('On a camera car with a Russian Arm or a similar stabilised crane arm, driving with the vehicle. It rides with it as it goes.');
      if (drive.fresh) notes.push(`${car.name} drives ${Math.round(drive.ahead)} m straight ahead at ${Math.round(drive.tpl.speed * 3.6)} km/h: draw it a path of its own to change that.`);
    }
    const shot = rideOn(car, p.mount, side, q, env, made, nm(p.title(car, dr, ps)), { dur, on, part: p.drive ? 'chest' : 'head', note: notes.filter(Boolean).join(' '), p: p.mount === 'arm' ? { carYaw: 0 } : null });
    if (p.mount === 'arm') shot.rig.p.carYaw = Math.round(((((car.rotY || 0) + shot.base.pan) % 360) + 540) % 360 - 180); // which way the camera car points, against the camera
    if (drive && drive.tpl) { const w = { id: uid(), shot: shot.id, ...drive.tpl, pts: drive.tpl.pts.map((x) => x.slice()) }; (car.walks || (car.walks = [])).push(w); made.walks.push([car, w]); }
  }
}
// How long a still car shot runs: 4 s, or as long as the drive the car takes in every shot.
const stillDur = (car) => { const w = (car.walks || []).find((x) => x.shot === 'all'); return w ? driveDur(w) : 4; };
const driveDur = (w) => {
  let L = 0; for (let i = 1; i < w.pts.length; i++) L += Math.hypot(w.pts[i][0] - w.pts[i - 1][0], w.pts[i][2] - w.pts[i - 1][2]);
  const v = Math.max(0.2, w.speed), T = L >= v * RAMP ? L / v + RAMP : 2 * Math.sqrt((L * RAMP) / v);
  return Math.max(4, Math.ceil(((w.start || 0) + T + 0.4) * 2) / 2);
};
// Who sits in the front seats: whoever is there already (within 0.6 m of the seat), else a seated stand-in facing the way
// the car does. Everyone in a seat is tied to the car, so they ride with it (unless they walk or are tied to something).
function seatPeople(car, c, st, env, made) {
  const PR = env.PR;
  const sit = (x, base, not) => {
    const s = st.W([x, 0, c.zf]);
    let pr = env.S.props.find((p) => !p.hidden && p !== car && p !== not && isPerson(p, PR) && Math.hypot(p.pos[0] - s.x, p.pos[2] - s.z) < 0.6) || null;
    if (!pr) {
      const same = env.S.props.filter((p) => isPerson(p, PR)), p = { ...PR.defaultParams('person', same.length), pose: 'sit' };
      pr = { id: uid(), kind: 'person', name: env.name(same.filter((q) => String(q.name).startsWith(base)), base), pos: [s.x, car.pos[1] + c.hp - 0.26 * (p.height || 1.72), s.z].map((v) => +v.toFixed(4)), rotY: car.rotY || 0, hidden: false, p };
      env.S.props.push(pr); made.props.push(pr);
    }
    if (!pr.link && !(pr.walks || []).length) { pr.link = { t: 'prop', id: car.id, turn: true, floor: true, face: 'keep', stride: false }; made.links.push(pr); }
    return pr;
  };
  const dr = sit(-c.xs, 'Driver'); return { dr, ps: sit(c.xs, 'Passenger', dr) };
}
// The path the vehicle drives in each camera-car shot: the one it already drives in every shot, a copy of one it drives in
// another shot, or else a straight drive ahead at town speed (30 km/h), up to 45 m or as far as the scan is clear.
function driveFor(car, c, st, env, opts) {
  const ws = car.walks || [], all = ws.find((w) => w.shot === 'all');
  if (all) return { tpl: null, dur: driveDur(all) };
  if (ws.length) { const w = ws[0], tpl = { clock: 'shot', pts: w.pts.map((p) => p.slice()), start: w.start || 0, speed: w.speed }; return { tpl, dur: driveDur(tpl) }; }
  const o = st.W([0, 0.8, c.L / 2 + 0.2]), hit = env.ray(o.clone(), st.W([0, 0.8, c.L / 2 + 1.2]).sub(o).normalize()), far = clamp((hit == null ? 60 : hit) - 3, 6, 45);
  const pts = [0, far / 2, far].map((z, i) => { if (!i) return car.pos.slice(); const p = st.W([0, 0, z]), f = env.floor(p.x, p.z, car.pos[1] + 0.3); return [+p.x.toFixed(3), +(f != null && Math.abs(f - car.pos[1]) < 0.8 ? f : car.pos[1]).toFixed(3), +p.z.toFixed(3)]; });
  const tpl = { clock: 'shot', pts, start: START, speed: +clamp(8.3 / (opts.speed > 0 ? opts.speed : 1), 2, 22).toFixed(2) };
  return { tpl, dur: driveDur(tpl), ahead: far, fresh: true };
}
// One camera on a vehicle mount of this kind, riding with the car and turning with it. q: where it is and what it looks at,
// in the scene. x.on: who it stays aimed and focused on. x.p: more rig settings. side: 1 on the car's right, -1 its left.
function rideOn(car, kind, side, q, env, made, name, x = {}) {
  const pt = panTilt(q.pos, q.look), r4 = (v) => +v.toFixed(4);
  const shot = SH.makeShot({ ...env.common(), name, dur: x.dur || 4 }, 'mount', { p: { kind, side, ...(x.p || {}) }, base: { pos: q.pos.toArray().map(r4), pan: r4(pt.pan), tilt: r4(pt.tilt), lens: r4(q.lens), focus: r4(clamp(pt.dist, 0.25, 500)), roll: 0 } });
  shot.follow = { id: car.id, turn: true };
  if (x.on) { shot.aim = { mode: 'target', target: q.look.toArray().map((v) => +v.toFixed(3)), prop: x.on.id, part: x.part || 'head' }; shot.focusOn = x.on.id; }
  shot.tech = x.tech ? x.tech.slice() : [made.id]; if (!shot.tech.length) delete shot.tech;
  shot.notes = x.note || '';
  env.S.shots.push(shot); made.shots.push(shot); made.used.push('mount');
  const d = q.look.clone().sub(q.pos), L = d.length(), hit = env.ray(q.pos.clone(), d.normalize()); if (hit != null && hit < L - 0.5) made.blocked++;
  return shot;
}
// The vehicle a person sits in (tied to it) or stands beside (within `near` metres of its middle), for a typed shot on a mount.
function carNear(A, env, near = 4) {
  const PR = env.PR, by = (id) => env.S.props.find((p) => p.id === id) || null;
  const par = A.link && A.link.t === 'prop' ? by(A.link.id) : null; if (par && isVehicle(par, PR)) return par;
  return env.S.props.filter((p) => !p.hidden && p !== A && isVehicle(p, PR)).map((p) => ({ p, d: Math.hypot(p.pos[0] - A.pos[0], p.pos[2] - A.pos[2]) })).filter((o) => o.d < near).sort((a, b) => a.d - b.d).map((o) => o.p)[0] || null;
}
// Who walks beside A: the person picked to go with them, else someone already at their side (within 2.5 m, and less than
// 0.8 m ahead of or behind them), else a stand-in 0.8 m to their left, facing the same way.
function beside(A, env, made) {
  const s = heightOf(A) / 1.75, [fx, fz] = facing(A), near = others(env, A);
  const by = near.find((o) => o.id === env.other) || near.find((o) => { const dx = o.pos[0] - A.pos[0], dz = o.pos[2] - A.pos[2]; return Math.hypot(dx, dz) < 2.5 && Math.abs(dx * fx + dz * fz) < 0.8; });
  if (by) return by;
  const at = new THREE.Vector3(A.pos[0] + 0.8 * s * fz, A.pos[1], A.pos[2] - 0.8 * s * fx), f = env.floor(at.x, at.z, A.pos[1] + 0.3);
  if (f != null && Math.abs(f - A.pos[1]) < 0.6) at.y = f;
  return standIn(env, at, A.rotY, made);
}
// B keeps pace with A: tied to them, so they walk and turn with A in every shot (undoing the build unties them). Not when
// B already walks or is tied to something, or when A hangs off B, which would be a loop.
function tie(B, A, env, made) {
  let cur = A, loop = false;
  for (let n = 0; cur && cur.link && cur.link.t === 'prop' && n < 20; n++) { if (cur.link.id === B.id) { loop = true; break; } const id = cur.link.id; cur = env.S.props.find((p) => p.id === id); }
  if (!B.link && !(B.walks || []).length && !loop) { B.link = { t: 'prop', id: A.id, turn: true, floor: true, face: 'keep', stride: true }; made.links.push(B); return; }
  const sh = made.shots[0];
  if (sh) sh.notes = [sh.notes, `${B.name} already walks or is tied to something, so they do not walk with ${A.name} here. Tie ${B.name} to ${A.name} to walk them together.`].filter(Boolean).join(' ');
}
// The line of action on the floor, as a measurement: through both of them and 3 m past each, so it is clear which side
// the cameras stay on.
function lineOfAction(A, B, env, made) {
  const a = new THREE.Vector3(...A.pos), b = new THREE.Vector3(...B.pos), u = b.clone().sub(a).setY(0);
  if (u.length() < 0.3) return;
  u.normalize();
  const list = env.S.measures || (env.S.measures = []), p = a.clone().addScaledVector(u, -3), q = b.clone().addScaledVector(u, 3), r = (x) => +x.toFixed(3);
  const base = 'Line of action: keep the cameras on one side'; let name = base, i = 2;
  while (list.some((x) => x.name === name)) name = `${base} ${i++}`;
  const m = { id: uid(), name, a: [r(p.x), r(a.y + 0.02), r(p.z)], b: [r(q.x), r(b.y + 0.02), r(q.z)] };
  list.push(m); made.measures.push(m);
}

// Lamps round A, placed the way a gaffer measures them: from the line to the camera, with the key on the side of the face
// turned away from it (short lighting), or on the near side if broad. cam: [x, y, z] of the camera; without one, A's facing.
function buildLamps(id, A, env, made, cam, broad) {
  const PR = env.PR, s = heightOf(A) / 1.75, [fx, fz] = facing(A), face = Math.atan2(fx, fz), eye = A.pos[1] + 1.6 * s, dist = 2.3 * s;
  let th = face, m = 1;
  if (cam && Math.hypot(cam[0] - A.pos[0], cam[2] - A.pos[2]) > 0.3) { th = Math.atan2(cam[0] - A.pos[0], cam[2] - A.pos[2]); m = Math.atan2(Math.sin(face - th), Math.cos(face - th)) < -0.09 ? -1 : 1; } // which way they look off the lens
  if (broad) m = -m;
  for (const l of LAMPS[id]) {
    const el = l.el * D2R, a = th + m * l.az * D2R, flat = Math.max(0.7, dist * Math.cos(el));
    const at = new THREE.Vector3(A.pos[0] + flat * Math.sin(a), A.pos[1], A.pos[2] + flat * Math.cos(a));
    const f = env.floor(at.x, at.z, A.pos[1] + 0.3); if (f != null && Math.abs(f - A.pos[1]) < 0.6) at.y = f;
    const p = { ...PR.defaultParams(l.kind, 0), ...l.p }, hgt = clamp(eye + dist * Math.sin(el) - at.y, 0.3, 6);
    if ('height' in p) p.height = +hgt.toFixed(2);
    if ('tilt' in p) p.tilt = Math.round(clamp(deg(Math.atan2(eye - (at.y + hgt), flat)), -90, 90));
    const pr = { id: uid(), kind: l.kind, name: `${l.role}, ${tech(id).name.replace(/ Lighting$| Light$/, '').toLowerCase()}`, pos: at.toArray().map((v) => +v.toFixed(3)), rotY: +faceTo(at, new THREE.Vector3(...A.pos)).toFixed(1), hidden: false, p };
    env.S.props.push(pr); made.props.push(pr); made.lamps.push(pr);
  }
}

// Build a technique around person A. Changes env.S; the caller commits. Returns what was made.
// opts: mirror ('auto', true or false); adj ({ round, dist, lift, lens }, see adj); fallback (false: build it as drawn even
// if the view is blocked); cam ([x, y, z] of the camera, for lamps); broad (lamps: the key on the near side);
// reverse (true: the move played backwards, see canReverse); speed (how much longer the take is: 1.5 is half as long
// again and slower, 0.67 faster; a walk changes pace instead); lamps (true: a setup's lamp plot too, the interview's).
// made.changed: when a blocked view made the build change the shot, what changed, as a phrase with no full stop
// ("a wider lens (25 mm) from 1.2 m closer, to see past what is in the way"). made.measures: lines drawn on the floor.
// made.links: people tied to someone by the build (walk and talk, the seats of a car), untied again by undo. made.say: one
// more sentence for the app to show (who sits in the car, a camera that sees the other). For the car techniques (needsCar)
// A is the vehicle, and env.size(id), when the app gives it, is a prop's real size.
export function build(id, A, env, opts = {}) {
  const made = { id, shots: [], props: [], walks: [], links: [], lamps: [], used: [], blocked: 0, mirrored: false, measures: [] };
  const t = tech(id), k = kindOf(id), base = t.abbr && t.abbr.length <= 4 && k === 'shot' ? t.abbr : t.name;
  const nm = (x) => uniqueName(env, x);
  if (k === 'lamps') buildLamps(id, A, env, made, opts.cam, opts.broad);
  else if (k === 'setup') buildSetup(id, A, env, opts, made, nm);
  else if (k === 'shot') buildShot(id, DEFS[id], A, env, opts, made, nm(`${base}, ${A.name}`));
  return made;
}
const uniqueName = (env, x) => { let s = x, i = 2; while (env.S.shots.some((q) => q.name === s)) s = `${x} ${i++}`; return s; };
const partsOf = (id) => (DEFS[id] ? [DEFS[id]] : SETUPS[id] || []);
// Whether a technique moves (a camera move or a walk), so a slower or faster take means something; and whether it can be
// played backwards (a camera move not kept in step with a walk). False for anything that is not a recipe here.
export const hasMove = (id) => partsOf(id).some((d) => movesOn(d) || !!d.walk || !!d.drive); // drive: the vehicle drives (camera car)
export const canReverse = (id) => partsOf(id).some(movesOn);

// ---------- quick starts ----------
// Coverage in one go: the sets that cover a whole scene.
export const COVER = ['cover-two', 'cover-one', 'cross-coverage', 'walk-and-talk', 'three-hander', 'interview', 'car-interior'].filter(buildable);
// The techniques crews ask for most, in the order a shot list usually runs.
export const MOST_USED = ['wide-shot', 'medium-shot', 'medium-close-up', 'close-up', 'over-the-shoulder', 'two-shot', 'point-of-view', 'dolly-in', 'tracking-shot', 'steadicam', 'crane-shot', 'insert-shot'].filter((id) => BY.has(id));
// Starter sets by kind of scene: a wide, a medium, a close and a move, and the lamps where the look depends on them.
export const STARTERS = [
  { id: 'dialogue', name: 'Dialogue drama', line: 'Two people talking: a master, an over the shoulder, a close-up and a slow push in, lit from one side.', ids: ['master-shot', 'over-the-shoulder', 'close-up', 'dolly-in', 'rembrandt-lighting'] },
  { id: 'interview', name: 'Interview', line: 'One person talking to someone beside the lens, with a wide, an insert and a slow slide, lit three-point.', ids: ['wide-shot', 'interview', 'insert-shot', 'parallax-slide', 'three-point-lighting'] },
  { id: 'walk-talk', name: 'Walk and talk', line: 'Two people talking as they walk: a wide to open, then cameras that keep pace with them.', ids: ['establishing-shot', 'walk-and-talk', 'tracking-shot', 'follow-shot'] },
  { id: 'action', name: 'Action or chase', line: 'Pace and energy: a wide, handheld, a crash zoom, a follow from behind and a whip pan.', ids: ['wide-shot', 'handheld', 'crash-zoom', 'follow-shot', 'whip-pan'] },
  { id: 'horror', name: 'Horror and dread', line: 'Something is wrong: a wide, a tilted frame, the eyes, a dolly zoom and a light from below.', ids: ['wide-shot', 'dutch-angle', 'extreme-close-up', 'dolly-zoom', 'under-lighting'] },
  { id: 'romance', name: 'Romance', line: 'Two people together: a wide, a two-shot, a soft close-up, a move round them and a light behind.', ids: ['wide-shot', 'two-shot', 'soft-focus', 'arc-shot', 'backlight'] },
  { id: 'comedy', name: 'Comedy', line: 'The frame is the joke: a centred wide, a medium, a close-up for the reaction and a crash zoom, lit bright.', ids: ['wide-shot', 'center-framing', 'medium-shot', 'close-up', 'crash-zoom', 'high-key-lighting'] },
  { id: 'music', name: 'Music video', line: 'Movement and colour: a wide, a medium, a camera strapped to them, an FPV fly-through and coloured light.', ids: ['wide-shot', 'medium-shot', 'snorricam', 'fpv-fly-through', 'colored-lighting'] },
  { id: 'product', name: 'Product', line: 'A person and what is in their hands: a wide, a medium, an insert, a slow slide and a rack to their face, lit bright.', ids: ['wide-shot', 'medium-shot', 'insert-shot', 'parallax-slide', 'insert-rack', 'high-key-lighting'] },
  { id: 'recce', name: 'Location recce', line: 'What the place gives you: the widest view down to a close-up, from straight above and from the air.', ids: ['extreme-wide-shot', 'wide-shot', 'medium-shot', 'close-up', 'overhead-shot', 'establishing-shot'] },
].map((s) => ({ ...s, ids: s.ids.filter(buildable) }));

// ---------- a shot said in words ----------
// shotparse.js reads "slow push in to a close-up on Anna, low angle" into a spec; buildSpec makes it a recipe like the
// ones above, so it is built the same way, on the same rigs. Whatever is not said comes from the size's own recipe.
// Each size as its recipe frames it: the point the frame is on, its height, the lens, the camera's height (camY) or tilt
// (el) when no angle is asked for, and for the wide ones indoors, inRoom's h, lens, camY and lookY.
const FRAMES = {
  EWS: { at: [0, 4.5, -2], h: 30, lens: 24, el: 5, room: [30, 14, 2.0, 1.2] },
  WS: { at: [0, 1.7, 0], h: 5.2, lens: 28, el: 2, room: [5.2, 28, 1.7, 1.2] },
  FS: { at: [0, 0.93, 0], h: 2.2, lens: 35 },
  MWS: { at: [0, 1.15, 0], h: 1.48, lens: 40 },
  Cowboy: { at: [0, 1.26, 0], h: 1.2, lens: 40, camY: 1.0 },
  MS: { at: [0, 1.45, 0], h: 0.86, lens: 50 },
  MCU: { at: [0, 1.56, 0], h: 0.58, lens: 65 },
  CU: { at: FACE, h: 0.4, lens: 85 },
  Choker: { at: [0, 1.645, 0.02], h: 0.22, lens: 100 },
  ECU: { at: [0.005, 1.658, 0.1], h: 0.085, lens: 100, T: 4 },
  Insert: { at: HANDS, h: 0.24, lens: 85, el: 32, T: 4 },
};
const ORDER = ['EWS', 'WS', 'FS', 'MWS', 'Cowboy', 'MS', 'MCU', 'CU', 'Choker', 'ECU'];
const rank = (sz) => (sz === 'Insert' ? 7 : ORDER.indexOf(sz)); // an insert is as tight as a close-up
const stepSize = (sz, n) => ORDER[clamp(rank(sz) + n, 0, ORDER.length - 1)];
// the lens height for each angle, as the angle recipes put it on a 1.75 m person
const ANGLE_Y = { eye: 1.62, shoulder: 1.44, hip: 0.95, knee: 0.5, ground: 0.07, low: 0.65, high: 2.35 };
// how many sizes tighter (or wider) a move ends when only one end is said, and where it starts when neither is
const GROW = { push: 2, zoomIn: 2, crash: 3, craneDown: 3, pull: -2, zoomOut: -2 };
const FIRST = { crash: 'FS', craneDown: 'FS', pull: 'CU', zoomOut: 'CU' };
const TRAVEL = ['push', 'pull', 'trackL', 'trackR', 'craneUp', 'craneDown', 'arcL', 'arcR', 'orbit', 'follow', 'lead', 'dollyZoom'];
const CARRIED = ['handheld', 'steadicam', 'gimbal', 'drone'];
const SIZE_TAG = { EWS: 'extreme-wide-shot', WS: 'wide-shot', FS: 'full-shot', MWS: 'medium-wide-shot', Cowboy: 'cowboy-shot', MS: 'medium-shot', MCU: 'medium-close-up', CU: 'close-up', Choker: 'choker-shot', ECU: 'extreme-close-up', Insert: 'insert-shot' };
const ANGLE_TAG = { eye: 'eye-level', shoulder: 'shoulder-level', hip: 'hip-level', knee: 'knee-level', ground: 'ground-level', low: 'low-angle', high: 'high-angle', overhead: 'overhead-shot' };
const MOVE_TAG = { push: 'dolly-in', pull: 'dolly-out', zoomIn: 'zoom', zoomOut: 'zoom', crash: 'crash-zoom', trackL: 'tracking-shot', trackR: 'tracking-shot', panL: 'pan', panR: 'pan', tiltUp: 'tilt', tiltDown: 'tilt', craneUp: 'crane-shot', craneDown: 'crane-shot', arcL: 'arc-shot', arcR: 'arc-shot', orbit: 'drone-orbit', whip: 'whip-pan', rack: 'rack-focus', follow: 'follow-shot', dollyZoom: 'dolly-zoom' };
const RIG_TAG = { handheld: 'handheld', steadicam: 'steadicam', drone: 'drone-shot', arm: 'motion-control' };
// a direction turned a round the vertical, to the camera's left when a is positive
const turnV = (v, a) => { const r = a * D2R, co = Math.cos(r), si = Math.sin(r); return [v[0] * co + v[2] * si, v[1], -v[0] * si + v[2] * co]; };
// a rough look at a recipe on the default camera and a 1.75 m person, to choose its rig before the build
const est = (fn) => fn(geo(REF), { d: GAP, has: false });
const dist3 = (p) => Math.hypot(p.look[0] - p.pos[0], p.look[1] - p.pos[1], p.look[2] - p.pos[2]);

// The spec as a recipe, and the size it starts on (for its name).
function specDef(sp) {
  const mv = sp.move || 'still', n = GROW[mv] || 0;
  let a = FRAMES[sp.size] ? sp.size : null, b = FRAMES[sp.endSize] ? sp.endSize : null;
  if (!a && !b) a = sp.ots ? 'MCU' : FIRST[mv] || 'MS';
  if (!a) a = n ? stepSize(b, -n) : mv === 'craneUp' ? stepSize(b, 2) : b; // a crane up said by where it ends starts tighter
  if (!b) b = n ? stepSize(a, n) : a; // otherwise the size holds as it moves
  if (n && a === b) b = stepSize(a, Math.sign(n));
  const fa = FRAMES[a], fb = FRAMES[b], sg = sp.side === 'left' ? -1 : 1, az0 = sp.side === 'left' ? -35 : sp.side === 'right' ? 35 : 12;
  // straight down only holds still (on a jib, as the overhead recipe); with a move, overhead is a high angle
  const ang = sp.angle === 'overhead' && mv !== 'still' ? 'high' : sp.angle, yA = ANGLE_Y[ang], steep = ang === 'low' || ang === 'high';
  const roomy = mv === 'still' && !sp.side && !sp.lens && !sp.lensHint;
  const partOf = (f) => (rank(f === fb ? b : a) >= 7 ? 'head' : 'chest');
  // the lens for a frame: as said (exact), as hinted, or the size's own. A low or high angle takes a shorter one, so the
  // camera is close enough to look up or down about 20°, as the low and high angle recipes do.
  const lensOf = (f, g) => {
    if (sp.lens) return sp.lens / g.k;
    if (sp.lensHint === 'wide') return Math.min(f.lens, 18);
    if (sp.lensHint === 'long') return Math.max(f.lens, Math.min(135, 2 * f.lens));
    if (sp.lensHint === 'normal') return g.diag / g.k;
    if (steep) { const dy = Math.abs(f.at[1] - yA); return clamp(g.lensFor(f.h, Math.hypot(dy / Math.tan(20 * D2R), dy)), 16, f.lens); }
    return f.lens;
  };
  const said = !!(sp.lens || sp.lensHint);
  // the frame f on A from az round (el: tilted down that much, as at the top of a crane move), on lens0 if a move keeps one
  // lens, else on its own. Over the shoulder and point of view are framed as their recipes frame them.
  const at = (f, g, c, lens0, az = az0, el) => {
    const lens = lens0 || lensOf(f, g);
    if (sp.ots && el == null) { const o = ots(g, c), y = yA != null && ang !== 'eye' ? yA : 1.62; return { pos: [o.x * sg, y, c.d + 1.25], look: [-0.08 * sg, clamp(f.at[1], 1.2, 1.6), 0], lens: lens0 || (said ? lens : clamp(g.lensFor(f.h, Math.hypot(o.x + 0.08, c.d + 1.25)), 14, 200)) }; }
    if (sp.pov && el == null) return { ...DEFS['point-of-view'].cam(0, g, c), lens: lens0 || (said ? lens : 28) };
    if (el != null) return g.frame({ at: f.at, h: f.h, lens, az, el });
    if (yA != null) return g.fromHeight({ at: f.at, h: f.h, lens, az, camY: yA });
    if (f.room && c.room && roomy) return inRoom(g, c, f.room[0], f.room[1], f.room[2], f.room[3]);
    if (f.camY) return g.fromHeight({ at: f.at, h: f.h, lens, az, camY: f.camY });
    return g.frame({ at: f.at, h: f.h, lens, az, el: f.el || 0 });
  };
  const lensW = (g) => lensOf(rank(a) <= rank(b) ? fa : fb, g); // a move on one prime: the wider end's lens
  let d;
  if (mv === 'push' || mv === 'pull') { // on a dolly, one lens, so the frame changes by the camera moving
    d = sp.ots || sp.pov ? move('dolly', 6, (g, c) => at(fa, g, c), (g, c) => { const p = at(fa, g, c); return { ...p, pos: mixV(p.look, p.pos, fb.h / fa.h) }; })
      : move('dolly', 6, (g, c) => at(fa, g, c, lensW(g)), (g, c) => at(fb, g, c, lensW(g)));
  } else if (mv === 'zoomIn' || mv === 'zoomOut' || mv === 'crash') { // from where the first frame is, the lens alone changes
    const ends = (g, c) => { const p = at(fa, g, c), to = sp.ots || sp.pov ? p.look : fb.at; return [p, { ...p, look: to, lens: sp.endLens ? sp.endLens / g.k : g.lensFor(fb.h, Math.hypot(to[0] - p.pos[0], to[1] - p.pos[1], to[2] - p.pos[2])) }]; }; // a zoom said lens to lens ends on the lens said
    d = mv === 'crash' ? { rig: 'tripod', dur: 3, keys: [0, 0.46, 0.56, 1], zoom: true, cam: (u, g, c) => ends(g, c)[u < 0.5 ? 0 : 1] }
      : { rig: 'tripod', dur: 4, keys: [0, 1], zoom: true, cam: (u, g, c) => { const e = ends(g, c); return mixRig(e[0], e[1], u); } };
  } else if (mv === 'trackL' || mv === 'trackR') { // sideways along the camera's own left or right, the frame sliding with it
    const way = (p) => clamp(0.35 * dist3(p), 0.6, 4), go = mv === 'trackL' ? 1 : -1; // how far: a third of the way to them
    const slide = (p, u) => { const fx = p.look[0] - p.pos[0], fz = p.look[2] - p.pos[2], L = Math.hypot(fx, fz) || 1, k = go * (u - 0.5) * way(p), lx = fz / L, lz = -fx / L; return { ...p, pos: [p.pos[0] + lx * k, p.pos[1], p.pos[2] + lz * k], look: [p.look[0] + lx * k, p.look[1], p.look[2] + lz * k] }; };
    d = { rig: est((g, c) => way(at(fa, g, c))) < 1.5 ? 'slider' : 'dolly', dur: 5, keys: [0, 1], keepSide: true, cam: (u, g, c) => slide(at(fa, g, c), u) };
  } else if (mv === 'panL' || mv === 'panR') { // ends on them, from 40° the other way
    d = { rig: 'tripod', dur: 4, keys: [0, 1], keepSide: true, cam: (u, g, c) => { const p = at(fa, g, c), v = turnV([p.look[0] - p.pos[0], p.look[1] - p.pos[1], p.look[2] - p.pos[2]], (mv === 'panL' ? -40 : 40) * (1 - u)); return { ...p, look: [p.pos[0] + v[0], p.pos[1] + v[1], p.pos[2] + v[2]] }; } };
  } else if (mv === 'tiltUp' || mv === 'tiltDown') { // ends on them, from 25° below or above
    d = { rig: 'tripod', dur: 4, keys: [0, 1], cam: (u, g, c) => {
      const p = at(fa, g, c), dx = p.look[0] - p.pos[0], dy = p.look[1] - p.pos[1], dz = p.look[2] - p.pos[2], hl = Math.hypot(dx, dz), L = Math.hypot(hl, dy);
      const t = clamp(Math.atan2(dy, hl) + (mv === 'tiltUp' ? -25 : 25) * D2R * (1 - u), -85 * D2R, 85 * D2R), k = hl > 1e-6 ? (L * Math.cos(t)) / hl : 0;
      return { ...p, look: [p.pos[0] + dx * k, p.pos[1] + L * Math.sin(t), p.pos[2] + dz * k] }; } };
  } else if ((mv === 'craneUp' || mv === 'craneDown') && (sp.size || sp.endSize || mv === 'craneDown')) { // the top of the move looks down 20° (25° when the size changes)
    const el = a === b ? 20 : 25, low = (g, c) => at(mv === 'craneUp' ? fa : fb, g, c, lensW(g)), high = (g, c) => at(mv === 'craneUp' ? fb : fa, g, c, lensW(g), az0, el);
    const rig = est((g, c) => high(g, c).pos[1] - low(g, c).pos[1]) < 1.5 ? 'jib' : 'crane', x = { aim: 'A', part: partOf(fb) };
    d = mv === 'craneUp' ? move(rig, 6, low, high, x) : move(rig, 6, high, low, x);
  } else if (mv === 'craneUp') d = { ...DEFS['crane-shot'] };
  else if (mv === 'arcL' || mv === 'arcR') { // a quarter circle each way of the frame, round them on a circle of track
    d = { rig: 'circle', dur: 8, keys: [0, 0.25, 0.5, 0.75, 1], keepSide: true, aim: 'A', part: partOf(fa), cam: (u, g, c) => at(fa, g, c, null, az0 + (mv === 'arcL' ? 45 - 90 * u : -45 + 90 * u)) };
  } else if (mv === 'orbit' && !sp.size && !sp.endSize) d = { ...DEFS['drone-orbit'] };
  else if (mv === 'orbit') { // right round them at the size's distance, at no more than 1.5 m/s
    const R = est((g, c) => { const p = at(fa, g, c); return Math.hypot(p.pos[0] - p.look[0], p.pos[2] - p.look[2]); });
    d = { rig: 'drone', dur: 12, least: Math.ceil((2 * PI * R) / 1.5), keys: Array.from({ length: 13 }, (_, i) => i / 12), aim: 'A', part: partOf(fa), cam: (u, g, c) => at(fa, g, c, null, az0 - 360 * u) };
  } else if (mv === 'whip') d = { ...DEFS['whip-pan'] };
  else if (mv === 'rack') d = { ...(a === 'Insert' ? DEFS['insert-rack'] : DEFS['rack-focus']) };
  else if (mv === 'follow' || mv === 'lead') { // they walk; behind them, or ahead walking backwards, at the size's distance
    const speed = sp.pace === 'slow' ? 1.0 : sp.pace === 'fast' ? 2.4 : 1.4, walk = { len: sp.secs ? Math.max(2, speed * (sp.secs - 1)) : 8, speed };
    if (mv === 'follow' && !sp.size) d = { ...DEFS['follow-shot'], walk };
    else d = { rig: 'steadicam', dur: 4, walk, follow: 'A', turn: true, aim: 'A', part: partOf(fa), note: mv === 'lead' ? DEFS.steadicam.note : '',
      cam: (u, g) => { const lens = lensOf(fa, g), far = g.distFor(fa.h, lens), y = yA != null ? yA : clamp(fa.at[1] + 0.1, 1.1, 1.75); return { pos: [0.15 * sg, y, mv === 'lead' ? far : -far], look: fa.at, lens }; } };
  } else if (mv === 'dollyZoom') { // the size held while the camera pushes in from an 80 mm's distance to a 20's, zooming out
    d = { rig: 'dolly', dur: 4, keys: [0, 1, 2, 3, 4, 5, 6].map((i) => i / 6), zoom: true, cam: (u, g) => { const z = lerp(g.distFor(fa.h, 80), g.distFor(fa.h, 20), u), r = az0 * D2R; return { pos: [fa.at[0] + z * Math.sin(r), fa.at[1], fa.at[2] + z * Math.cos(r)], look: fa.at, lens: g.lensFor(fa.h, z) }; } };
  } else if (sp.angle === 'overhead') d = { ...DEFS['overhead-shot'] };
  else if (sp.pov) d = { ...DEFS['point-of-view'], cam: (u, g, c) => at(fa, g, c) };
  else d = { rig: 'tripod', dur: 4, room: roomy && !!fa.room, cam: (u, g, c) => at(fa, g, c) };
  d = { keepSide: !!sp.side, exact: !!sp.lens, T: fa.T, ...d };
  if (sp.ots) d.need = 'B';
  if (sp.pov) Object.assign(d, { use: 'B', follow: 'A', turn: true, shake: 25 });
  // the rig as said: a tripod cannot travel, and a walk needs a camera someone carries
  const notes = [d.note];
  if (sp.droneSize === 'fpv') { d.rigP = { drone: { size: 'fpv' } }; d.rigName = 'small FPV drone'; if (!sp.rig) d.rig = 'drone'; }
  if (sp.rig) {
    const r = sp.rig === 'dollycurve' ? 'circle' : sp.rig === 'mount' ? 'gimbal' : sp.rig, kind = r.split(':')[0]; // 'steadicam:trinity': a version of a rig
    if (!(kind === 'tripod' && TRAVEL.includes(mv)) && !(d.walk && !CARRIED.includes(kind))) d.rig = r;
    if (sp.rig === 'mount') notes.push('A vehicle mount needs a vehicle beside them or under them, so this is on a gimbal where the mount would be.');
  }
  // a remote head, on the rigs that take one: a jib, a crane or a dolly
  if (sp.head === 'remote') {
    const rh = { head: 'remote' }; d.rigP = { ...(d.rigP || {}), jib: rh, crane: rh, dolly: rh, dollycurve: rh };
    if (!['jib', 'crane', 'dolly', 'circle'].includes(String(d.rig).split(':')[0])) notes.push('A remote head was asked for: it goes on a jib, a crane or a dolly.');
  }
  if (sp.dutch) { const cam = d.cam; d.cam = (u, g, c) => ({ ...cam(u, g, c), roll: 20 }); notes.push(DEFS['dutch-angle'].note); }
  if (!d.note && (a === 'ECU' || a === 'Insert')) notes.push(a === 'ECU' ? DEFS['extreme-close-up'].note : DEFS['insert-shot'].note);
  d.note = notes.filter(Boolean).join(' ');
  // how long: as said, else the recipe's, longer when slow and shorter when fast (a walk's pace is set above)
  const pace = sp.pace === 'slow' ? 1.4 : sp.pace === 'fast' ? 0.7 : 1;
  if (d.walk) { if (sp.secs) d.dur = sp.secs; } else d.dur = Math.max(d.least || 0, sp.secs || Math.max(1, Math.round(d.dur * pace * 2) / 2));
  // the techniques it is made of, for the shot list
  d.tech = [SIZE_TAG[a], SIZE_TAG[b], ANGLE_TAG[ang], sp.dutch ? 'dutch-angle' : null, sp.ots ? 'over-the-shoulder' : null, sp.pov ? 'point-of-view' : null, mv === 'rack' && a === 'Insert' ? 'insert-rack' : MOVE_TAG[mv], RIG_TAG[String(d.rig).split(':')[0]]].filter((t, i, l) => t && BY.has(t) && l.indexOf(t) === i);
  return { def: d, size: a };
}
// A typed shot on a vehicle mount, on someone sitting in a car or standing by one: the camera goes where that kind of mount
// goes (as the app's mountPose puts them), framed to the size asked for, and rides with the car.
function mountSpec(sp, A, car, env, opts, made) {
  const c = carDims(car, env), st = carStage(car, false), r = rad(car.rotY || 0), dx = A.pos[0] - car.pos[0], dz = A.pos[2] - car.pos[2];
  const lx = -dx * Math.cos(r) + dz * Math.sin(r), lz = -dx * Math.sin(r) - dz * Math.cos(r), sd = lx < 0 ? -1 : 1; // where they are on the car's stage
  const eye = A.pos[1] - car.pos[1] + (env.PR.eyeHeight ? env.PR.eyeHeight(A.p || {}) : heightOf(A) * 0.88), at = [lx, eye, lz], kind = SH.MOUNTS[sp.mount] ? sp.mount : 'hood';
  const pos = kind === 'door' ? [sd * (c.W / 2 + 0.3), eye + 0.03, lz + 0.55] : kind === 'suction' ? [sd * (c.W / 2 + 0.12), c.H * 0.45, lz + 1.4] : kind === 'lowloader' ? [0, c.H * 0.72, c.L / 2 + 2.2]
    : kind === 'arm' ? [sd * (c.W / 2 + 4.2), 1.2, lz] : [lx * 0.5, Math.min(c.H * 0.62 + 0.3, c.H * 0.95), Math.max(0.34 * c.L, c.zw + 0.25)];
  const size = FRAMES[sp.size] ? sp.size : 'MCU', g = geo(gateOf(env.common())), lens = sp.lens || g.L(g.lensFor(FRAMES[size].h, gap3(pos, at)));
  const q = adj({ pos: st.W(pos), look: st.W(at), lens }, opts.adj, !!sp.lens), { def } = specDef({ ...sp, size });
  const moved = sp.move && sp.move !== 'still' ? ' A mount holds its place on the car, so the move is left out.' : '';
  const shot = rideOn(car, kind, sd < 0 ? 1 : -1, q, env, made, uniqueName(env, opts.name || `${size}, ${A.name}`), { on: A, part: 'head', tech: def.tech, dur: sp.secs || 4, note: `${SH.MOUNTS[kind].name} on ${car.name}: it rides with it.${moved}` });
  if (kind === 'arm') shot.rig.p.carYaw = Math.round(((((car.rotY || 0) + shot.base.pan) % 360) + 540) % 360 - 180); // the camera car drawn driving alongside, as buildCar has it
}

// Build one shot from a spec (shotparse.js): { size, endSize, angle, dutch, lens, lensHint, rig, droneSize, move, secs,
// pace, side, who, ots, pov, build, mount, head }, with env.other the person it plays against. opts as build(), and name:
// what to call it (else "<size>, <who>"). Returns what was made, as build() does; made.id is 'typed'.
// spec.build names a setup ("cross coverage", "car interior", "camera car"): that is built as the technique, the car ones on
// the vehicle A sits in or stands by. A mount (spec.rig 'mount', spec.mount its kind) goes on that vehicle too.
export function buildSpec(spec, A, env, opts = {}) {
  const sp = spec || {};
  if (sp.build && SETUPS[sp.build]) { const on = needsCar(sp.build) ? (isVehicle(A, env.PR) ? A : carNear(A, env, 12)) : A; if (on) return build(sp.build, on, env, opts); }
  const made = { id: 'typed', shots: [], props: [], walks: [], links: [], lamps: [], used: [], blocked: 0, mirrored: false, measures: [] };
  const car = sp.rig === 'mount' ? carNear(A, env) : null;
  if (car) { mountSpec(sp, A, car, env, opts, made); return made; }
  const { def, size } = specDef(sp);
  buildShot('typed', def, A, env, opts, made, uniqueName(env, opts.name || `${sp.ots ? 'OTS' : sp.pov ? 'POV' : size}, ${A.name}`));
  if (sp.rig === 'mount' && made.shots.length) made.say = `There is no vehicle by ${A.name}, so this is on a gimbal where the mount would be.`; /* the toast says so, not only the shot notes */
  return made;
}

// ---------- the reverse ----------
// The matching shot on B of a shot on A, so their eyelines meet: the same frame height, lens, lens height against the
// eyes, tilt and roll, with the camera mirrored across the line half way between them (at right angles to the line from
// A to B), so it stays on the same side of that line. A still, from the shot's first frame. Returns what was made.
export function matchOn(shot, A, B, env) {
  const made = { id: 'match', shots: [], props: [], walks: [], links: [], lamps: [], used: [], blocked: 0, mirrored: false, measures: [] };
  const dx = B.pos[0] - A.pos[0], dz = B.pos[2] - A.pos[2], L = Math.hypot(dx, dz);
  if (L < 0.3) return made;
  const pose = SH.evalShot(shot, 0), sA = heightOf(A) / 1.75, sB = heightOf(B) / 1.75, fx = dx / L, fz = dz / L;
  const r = read(pose, new THREE.Vector3(A.pos[0], A.pos[1] + BODY.chest * sA, A.pos[2]), heightOf(A), A.pos[1], optics(shot, pose.lens).uh);
  const look = pose.pos.clone().addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat), r.dist);
  // a point across (x) and along (z) the line from A, in metres, becomes the point across the other way and as far
  // along from B: on B's stage, with its height kept against the eyes
  const onB = (p) => { const px = p.x - A.pos[0], pz = p.z - A.pos[2]; return [-(px * fz - pz * fx) / sB, (BODY.eyes * sB + p.y - A.pos[1] - BODY.eyes * sA) / sB, (px * fx + pz * fz) / sB]; };
  const P = onB(pose.pos), Q = onB(look), roll = -deg(new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ').z);
  const def = { rig: CARRIED.includes(shot.rig.type) ? shot.rig.type : 'tripod', dur: shot.dur || 4, need: 'B', keepSide: true, exact: true, focusOn: shot.focusOn === A.id ? 'A' : undefined, tech: (shot.tech || []).slice(),
    common: { body: shot.body, aspect: shot.aspect, squeeze: shot.squeeze, sw: shot.sw, sh: shot.sh, tstop: shot.tstop, dof: shot.dof },
    cam: (u, g) => ({ pos: P, look: Q, lens: pose.lens / g.k, roll }) };
  const name = shot.name && A.name && shot.name.includes(A.name) ? shot.name.split(A.name).join(B.name) : `${r.size}, ${B.name}`;
  buildShot('match', def, B, { ...env, other: A.id }, { mirror: false }, made, uniqueName(env, name));
  return made;
}

// ---------- a small plan drawing of a recipe ----------
// Seen from above: the subject is the filled dot, the tick is the way they face, the wedge is what
// the lens covers, the dashed line is the camera's path and the dotted line is their walk.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GLYPH = {
  editing: 'M3 7h8v10H3zM13 7h8v10h-8zM12 4v16',
  color: 'M12 4a8 8 0 1 0 0 16a2 2 0 0 0 1.5-3.2a2 2 0 0 1 1.5-3.3H17a3 3 0 0 0 3-3A8 8 0 0 0 12 4z',
  time: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 8v4l3 2',
  sound: 'M4 10v4h3l4 3V7l-4 3zM14 9a4 4 0 0 1 0 6M16.5 6.5a8 8 0 0 1 0 11',
  lighting: 'M12 2v3M4.5 5.5l2 2M19.5 5.5l-2 2M8 13a4 4 0 1 1 8 0c0 1.5-1 2.2-1 3.5H9c0-1.3-1-2-1-3.5zM10 20h4',
  lens: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z',
  composition: 'M3 6h18v12H3zM9 6v12M15 6v12M3 10h18M3 14h18',
};
// cam (optional): the shot settings ({ body, aspect, squeeze }) for the real lenses and the width each one covers.
export function diagram(id, w = 240, hgt = 150, cam) {
  const k = kindOf(id), t = tech(id), ink = 'currentColor', acc = 'var(--acc, #F9982E)';
  const wrap = (inner, vb) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${hgt}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(t.name)}">${inner}</svg>`;
  if (k === 'ref') return wrap(`<path d="${(GLYPH[t.g] || GLYPH.composition)}" fill="none" stroke="${ink}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/>`, '-12 -3 48 30');
  const gate = cam ? gateOf(cam) : REF, g = geo(gate), pts = [], els = []; // els: functions of the scale, so marks stay readable on a 60 m move
  const f = (v) => v.toFixed(2);
  const person = (x, z, ry, main) => { pts.push([x, z]); const fx = Math.sin(ry), fz = Math.cos(ry); els.push((u) => { const r = Math.max(0.23, u * 3.4); return `<circle cx="${f(x)}" cy="${f(z)}" r="${f(r)}" fill="${main ? acc : 'none'}" stroke="${main ? 'none' : ink}" stroke-width="${f(u * 1.2)}" opacity="${main ? 1 : 0.75}"/><path d="M${f(x + fx * r)} ${f(z + fz * r)}L${f(x + fx * r * 2.1)} ${f(z + fz * r * 2.1)}" stroke="${main ? acc : ink}" stroke-width="${f(u * 1.5)}" stroke-linecap="round"/>`; }); };
  const camAt = (r, faint, gd = g) => {
    const dx = r.look[0] - r.pos[0], dz = r.look[2] - r.pos[2], L = Math.hypot(dx, dz), down = L < 0.3, a = Math.atan2(dz, dx), half = Math.atan(gate.w / 2 / gd.L(r.lens));
    pts.push([r.pos[0], r.pos[2]]);
    els.push((u) => { const len = down ? 0 : clamp(L, u * 16, Math.max(u * 46, 2.6)), bw = Math.max(0.44, u * 7), bh = bw * 0.62;
      const p1 = [r.pos[0] + Math.cos(a - half) * len, r.pos[2] + Math.sin(a - half) * len], p2 = [r.pos[0] + Math.cos(a + half) * len, r.pos[2] + Math.sin(a + half) * len];
      return (down ? `<circle cx="${f(r.pos[0])}" cy="${f(r.pos[2])}" r="${f(bw)}" fill="none" stroke="${ink}" stroke-width="${f(u)}" opacity=".5"/>` : `<path d="M${f(r.pos[0])} ${f(r.pos[2])}L${f(p1[0])} ${f(p1[1])}L${f(p2[0])} ${f(p2[1])}Z" fill="${ink}" opacity="${faint ? 0.07 : 0.16}"/>`)
        + `<rect x="${f(-bw / 2)}" y="${f(-bh / 2)}" width="${f(bw)}" height="${f(bh)}" rx="${f(bw * 0.1)}" transform="translate(${f(r.pos[0])} ${f(r.pos[2])}) rotate(${(a / D2R).toFixed(1)})" fill="${faint ? 'none' : ink}" stroke="${ink}" stroke-width="${f(u * 1.1)}" opacity="${faint ? 0.6 : 1}"/>`; });
  };
  const drawDef = (def, far, by) => { // by: where the person walking beside them is drawn, if anyone
    const fd = def.far || far, gd = geo(gate, def.zoom), c = { d: fd, has: true, B: by || [0, fd], C: [-1.3, fd / 2] }, n = def.keys || def.sync ? 24 : 0, path = []; // a camera kept in step with a walk moves too
    for (let i = 0; i <= n; i++) path.push(def.cam(n ? i / n : 0, gd, c));
    if (n) {
      for (const r of path) pts.push([r.pos[0], r.pos[2]]);
      if (path.some((r) => Math.hypot(r.pos[0] - path[0].pos[0], r.pos[2] - path[0].pos[2]) > 0.05)) els.push((u) => `<path d="${path.map((r, i) => `${i ? 'L' : 'M'}${f(r.pos[0])} ${f(r.pos[2])}`).join('')}" fill="none" stroke="${ink}" stroke-width="${f(u * 1.3)}" stroke-dasharray="${f(u * 4)} ${f(u * 3)}"/>`);
      camAt(path[n], true, gd);
    }
    camAt(path[0], false, gd);
    if (def.walk) { const wk = def.walk.pts || [[0, 0], [0, def.walk.len]]; for (const q of wk) pts.push(q); els.push((u) => `<path d="${wk.map((q, i) => `${i ? 'L' : 'M'}${f(q[0])} ${f(q[1])}`).join('')}" fill="none" stroke="${acc}" stroke-width="${f(u * 1.6)}" stroke-dasharray="${f(u * 0.5)} ${f(u * 3.5)}" stroke-linecap="round"/>`); }
  };
  let cap = '';
  if (k === 'lamps') {
    person(0, 0, 0, true);
    // the camera a little to their right and they look just past it, so the key's side is the short side, as built
    for (const l of LAMPS[id]) {
      const az = l.az - 14, a = az * D2R, d = Math.max(1.0, 2.3 * Math.cos(l.el * D2R)), x = d * Math.sin(a), z = d * Math.cos(a); pts.push([x * 1.45, z * 1.45]);
      els.push((u) => `<path d="M${f(x)} ${f(z)}L0 0" stroke="${ink}" stroke-width="${f(u)}" stroke-dasharray="${f(u * 3)} ${f(u * 3)}" opacity=".55"/><rect x="-.3" y="-.11" width=".6" height=".22" transform="translate(${f(x)} ${f(z)}) rotate(${(90 - az).toFixed(0)})" fill="${ink}"/><text x="${f(x * 1.36)}" y="${f(z * 1.36 + u * 3.5)}" font-size="${f(u * 10.5)}" text-anchor="middle" fill="${ink}">${esc(l.role.split(/[ ,:]/)[0])}</text>`);
    }
    camAt(g.frame({ at: [0, 1.58, 0], h: 0.66, lens: 65, az: -14 }), true);
    cap = LAMPS[id].map((l) => `${l.role.split(/[ ,:]/)[0].toLowerCase()} ${l.el}° ${l.el < 0 ? 'below' : 'up'}`).join(', ');
  } else if (needsCar(id)) {
    // the car from above, its front down the drawing (the way a person faces here) and the windscreen across it; inside,
    // the driver (filled) and the passenger; for a camera car, the way it drives
    const c = carDims(null, null), inside = id === 'car-interior';
    pts.push([-c.W / 2, -c.L / 2], [c.W / 2, c.L / 2]);
    els.push((u) => `<rect x="${f(-c.W / 2)}" y="${f(-c.L / 2)}" width="${f(c.W)}" height="${f(c.L)}" rx=".35" fill="none" stroke="${ink}" stroke-width="${f(u * 1.3)}"/><path d="M${f(-c.W / 2)} ${f(c.zw)}L${f(c.W / 2)} ${f(c.zw)}" stroke="${ink}" stroke-width="${f(u)}" opacity=".6"/>`);
    if (inside) { person(-c.xs, c.zf, 0, true); person(c.xs, c.zf, 0, false); }
    else { pts.push([0, c.L / 2 + 8]); els.push((u) => `<path d="M0 ${f(c.L / 2 + 0.6)}L0 ${f(c.L / 2 + 8)}" fill="none" stroke="${acc}" stroke-width="${f(u * 1.6)}" stroke-dasharray="${f(u * 0.5)} ${f(u * 3.5)}" stroke-linecap="round"/>`); }
    for (const p of SETUPS[id]) camAt(p.cam(0, g, c), false);
    cap = inside ? `${SETUPS[id].length} setups, all riding with the car` : `${SETUPS[id].length} setups on a camera car`;
  } else {
    const parts = k === 'setup' ? SETUPS[id] : [DEFS[id]], d0 = parts.find((p) => p.need || p.use) || parts[0], dep = !!d0.depth, far = d0.far || GAP;
    const by = k === 'setup' && SETUP_X[id] && SETUP_X[id].beside ? [0.8, 0] : null; // walking together: B at their side
    person(0, 0, 0, true);
    if (by) person(by[0], by[1], 0, false);
    if (parts.some((p) => p.need || p.use)) { if (dep) person(-0.75, -far, 0, false); else person(0, far, PI, false); }
    if (parts.some((p) => p.need === 'BC')) { if (dep) person(0.15, -far - 4.5, 0, false); else person(-1.3, far / 2, PI / 2, false); }
    // the line of action through both of them, edge to edge (its ends are left out of the fit so it does not shrink the drawing)
    if (id === '180-degree-rule') els.push((u) => `<path d="M0 ${f(-3)}L0 ${f(far + 3)}" stroke="${acc}" stroke-width="${f(u * 1.2)}" stroke-dasharray="${f(u * 6)} ${f(u * 4)}" opacity=".8"/>`);
    // the sample wall a reveal rises over, 8 m in front of them (see rise)
    if (id === 'aerial-reveal') { pts.push([-2.5, 8], [2.5, 8]); els.push((u) => `<path d="M-2.5 8L2.5 8" stroke="${ink}" stroke-width="${f(u * 4)}" stroke-linecap="round" opacity=".55"/>`); }
    for (const p of parts) drawDef(p, far, by);
    if (k === 'shot') {
      const d = parts[0], gd = geo(gate, d.zoom), c = { d: far, has: true }, a = d.cam(0, gd, c), b = d.cam(1, gd, c), la = gd.L(a.lens), lb = gd.L(b.lens), hy = (y) => (y < 1 ? y.toFixed(2) : y < 10 ? y.toFixed(1) : String(Math.round(y)));
      cap = (Math.abs(la - lb) > 1 ? `${Math.round(la)} to ${Math.round(lb)} mm` : `${Math.round(la)} mm`) + (Math.abs(a.pos[1] - b.pos[1]) > 0.15 ? `, lens ${hy(a.pos[1])} to ${hy(b.pos[1])} m up` : `, lens ${hy(a.pos[1])} m up`) + (d.keys || d.sync ? `, ${moveOf(d, gd, c).dur} s` : '');
    } else cap = setupsSaid(id);
  }
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), z0 = Math.min(...pts.map((p) => p[1])), z1 = Math.max(...pts.map((p) => p[1]));
  const pad = Math.max(0.9, (x1 - x0 + z1 - z0) * 0.09); x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
  const strip = 20, ar = w / (hgt - strip); let W = x1 - x0, H = z1 - z0; if (W / H < ar) { const nw = H * ar; x0 -= (nw - W) / 2; W = nw; } else { const nh = W / ar; z0 -= (nh - H) / 2; H = nh; }
  const u = W / w; H += strip * u; // stage metres per pixel; the caption has its own strip under the drawing
  return wrap(els.map((e) => e(u)).join('') + `<text x="${f(x0 + 7 * u)}" y="${f(z0 + H - 7 * u)}" font-size="${f(10.5 * u)}" fill="${ink}" opacity=".72">${esc(cap)}</text>`, `${f(x0)} ${f(z0)} ${f(W)} ${f(H)}`);
}
