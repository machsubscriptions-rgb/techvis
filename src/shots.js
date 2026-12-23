// Shots as a camera on a rig, animated by keyframes.
// A rig (tripod, slider, dolly on track, jib, crane, or a free camera) decides which channels
// exist and how they turn into a camera position, so the camera can only do what that piece of
// kit can do. Each channel holds its own keyframes; values between keys follow a smooth curve
// that eases in and out and never overshoots.
import * as THREE from 'three';
import { clamp, rad, deg, V3 } from './core.js';
import { box, cyl, bar, stand, cameraBlock, MAT, trackStraight, trackCurved, DOLLIES, buildProp, animatePerson } from './props.js';

export const FPS = 24;
const UP = new THREE.Vector3(0, 1, 0);
const P = (label, def, min, max, step = 0.05, unit = 'm') => ({ label, def, min, max, step, unit });
// Dollies by what a key grip orders. Their camera-plate heights are in props.js DOLLIES; the lens sits above the plate on an
// upright head, or below it on an underslung (drop-down) one.
// An Agito is driven by remote, so nobody rides it to operate a head: picking it puts a remote head on. A doorway dolly
// has no boom: the camera stands on a tripod on its platform, so its lens height is a setting, not a move.
const MODEL = { label: 'Dolly', def: 'fisher10', options: [['fisher10', 'Fisher 10'], ['fisher11', 'Fisher 11, narrow for doorways'], ['hybrid4', 'Chapman Hybrid IV'], ['hustler', 'Chapman Hustler IV or V'], ['peewee4', 'Super PeeWee IV or V, arm up'], ['peewee4low', 'Super PeeWee IV or V, arm low'], ['agito', 'Agito, remote dolly'], ['doorway', 'Doorway dolly, tripod on a platform']],
  set: (p, v, shot) => {
    if (v === 'agito' && p.head !== 'under') p.head = 'remote';
    if (p.surface == null) p.surface = 'track'; if (p.run == null) p.run = p.length || 4.88; if (p.gauge == null) p.gauge = GAUGE_STD;
    if (v === 'doorway') p.height = +clamp(shot ? chan(shot, 'boom', 0) ?? 1.4 : p.height ?? 1.4, DOOR_H[0], DOOR_H[1]).toFixed(2); // the tripod goes where the lens was
  } };
const DOLLY_HEAD = { label: 'Head', def: 'up', options: [['up', 'Upright'], ['under', 'Underslung, for low shots'], ['remote', 'Remote head: pans, tilts and rolls']], show: (p) => p.model !== 'doorway' };
export const HEAD_OFF = { up: 0.3, under: -0.15, remote: 0.3 }; // lens above the plate: an upright fluid, geared or remote head and a camera (estimate)
export const DOLLY_NAMES = { fisher10: 'Fisher 10 dolly', fisher11: 'Fisher 11 dolly', hybrid4: 'Chapman Hybrid IV dolly', hustler: 'Chapman Hustler IV/V dolly', peewee4: 'Super PeeWee IV/V dolly, arm up', peewee4low: 'Super PeeWee IV/V dolly, arm in the low position', agito: 'Agito modular dolly', doorway: 'Doorway dolly', platform: 'Platform dolly' };
// Track width, centre to centre: the usual 24.5 in (62 cm) track, or the wider 880 mm (35 in) track.
export const GAUGE_STD = 0.62, GAUGE_WIDE = 0.88;
const GAUGE_P = { label: 'Track width', def: GAUGE_STD, options: [[GAUGE_STD, '62 cm (24.5 in), the usual track'], [GAUGE_WIDE, '880 mm (35 in), wide track']], set: (p, v) => { p.gauge = +v; } };
export const DOOR_H = [0.45, 2.2]; // doorway dolly lens height: a hi-hat on the platform up to tall legs on it (approximate)
const onFloor = (p) => (p.model === 'agito' || p.model === 'doorway') && p.surface === 'floor'; // an Agito or a doorway dolly on the floor, with no track
// How fast each dolly sensibly goes, m/s, where it differs from the dolly rig's own: an Agito drives itself; a doorway
// dolly is pushed by hand on soft wheels. Both approximate.
const DOLLY_V = { agito: 4, doorway: 1.5 };
// Telescopic cranes as crews book them: shortest and longest front arm (m), pivot height, counterweight arm.
// Technocrane 15 and 22 are named for their longest arm in feet; Supertechno 30 from Panavision's sheet (2.65 m retracted, 6.9 m telescope, 2.4 m rear arm).
export const CRANES = {
  tc15: { name: 'Technocrane 15', min: 2.08, max: 4.57, col: 1.9, tail: 1.8 },
  tc22: { name: 'Technocrane 22', min: 1.98, max: 6.71, col: 2.1, tail: 2.0 },
  st30: { name: 'Supertechno 30', min: 2.65, max: 9.55, col: 2.35, tail: 2.4 },
  st50: { name: 'Supertechno 50', min: 3.84, max: 15.24, col: 2.6, tail: 3.0 },
};
// Motion control arms (MRMC): reach from the rotate centre and the arm's top speed.
export const ARMS = { boltjr: { name: 'MRMC Bolt Jr+', reach: 1.5, v: 11, vt: 11 }, bolt: { name: 'MRMC Bolt', reach: 2.0, v: 12, vt: 12 }, boltx: { name: 'MRMC Bolt X', reach: 3.2, v: 10, vt: 14 } }; // vt: arm and track together
// Drone classes: size across the props (for the fit check) and top speed in m/s from the makers' sheets.
export const AIRCRAFT = { fpv: { name: 'FPV cinewhoop (Avata class)', S: 0.25, v: 18 }, mid: { name: 'Folding drone (Mavic class)', S: 0.35, v: 25 }, cine: { name: 'Cinema drone (Inspire class)', S: 0.7, v: 26 }, heavy: { name: 'Heavy lift with a cinema camera', S: 1.2, v: 16 } };
const ARM_HEAD = { label: 'Head', def: 'under', options: [['under', 'Underslung'], ['over', 'Overslung, for extra height'], ['remote', 'Remote head that rolls (three-axis)']] };
export const reachOf = (p) => (ARMS[p.model] ? ARMS[p.model].reach : p.reach || 2);
// Mounts on a vehicle. Each puts the camera where that mount goes on the vehicle it rides (main.js placeMount).
export const MOUNTS = {
  hood: { name: 'Hood mount', label: 'Hood mount, on the bonnet', kit: 'Hood mount: suction plate on the bonnet, hi-hat and safety straps', tip: 'On the bonnet, looking back through the windscreen' },
  door: { name: 'Door mount', label: 'Door mount, by the window', kit: 'Door mount on the window frame, with safety straps', tip: 'Beside the window, looking in at the driver' },
  suction: { name: 'Suction mount', label: 'Suction mount, low on the side', kit: 'Suction mount: suction cups, speed rail and safety straps', tip: 'Low on the side of the car, looking back along it' },
  lowloader: { name: 'Low-loader', label: 'Low-loader: the car on a trailer', kit: 'Low-loader (process trailer) towed by a camera car, with a camera platform', tip: 'The car rides on a low trailer; the camera is on the tow vehicle in front' },
  // a camera car driving beside the vehicle: the camera on a stabilised arm on its roof (p.carYaw: which way the camera car
  // points, against the camera, so it is drawn driving alongside)
  arm: { name: 'Camera car', label: 'Camera car with a Russian Arm', kit: 'Camera car with a Russian Arm or similar: a stabilised crane arm on the roof, with a remote head', tip: 'Beside the vehicle on a camera car, riding with it' },
};

export const CH = {
  pos: { name: 'Position', vec: true, dof: true },
  slide: { name: 'Slide', unit: 'm', step: 0.01, eps: 0.01, dof: true, digits: 2 },
  travel: { name: 'Track travel', unit: 'm', step: 0.05, eps: 0.01, dof: true, digits: 2 },
  boom: { name: 'Boom height', unit: 'm', step: 0.01, eps: 0.01, dof: true, digits: 2 },
  swing: { name: 'Arm swing', unit: '°', step: 1, eps: 0.25, dof: true, digits: 1 },
  lift: { name: 'Arm lift', unit: '°', step: 1, eps: 0.25, dof: true, digits: 1 },
  reach: { name: 'Arm reach', unit: 'm', step: 0.05, eps: 0.01, dof: true, digits: 2 },
  run: { name: 'Cable run', unit: 'm', step: 0.1, eps: 0.02, dof: true, digits: 2 },
  cx: { name: 'Fly across', unit: 'm', step: 0.1, eps: 0.02, dof: true, digits: 2 }, // a Spidercam inside its four towers
  cz: { name: 'Fly along', unit: 'm', step: 0.1, eps: 0.02, dof: true, digits: 2 },
  cy: { name: 'Fly height', unit: 'm', step: 0.05, eps: 0.02, dof: true, digits: 2 },
  pan: { name: 'Pan', unit: '°', step: 1, digits: 1 },
  tilt: { name: 'Tilt', unit: '°', step: 1, digits: 1 },
  lens: { name: 'Lens', unit: 'mm', step: 1, log: true, digits: 1 },
  focus: { name: 'Focus', unit: 'm', step: 0.05, log: true, digits: 2 },
  roll: { name: 'Roll', unit: '°', step: 1, digits: 1 },
};
const AIM = ['pan', 'tilt', 'lens', 'focus', 'roll'];
const SHAKE = (def, label = 'Movement') => ({ label, def, min: 0, max: 100, step: 5, unit: '%' });
// `free`: the camera is carried, so it has a position you key anywhere. `hgt`: how low and high the
// lens can sit above the floor it is over. `vmax`: the fastest that rig sensibly travels, in m/s.
export const RIGS = {
  free: { name: 'Free camera', short: 'Free', note: 'No rig. Moves anywhere, for a view you have not decided how to get yet.', channels: ['pos', ...AIM], params: {}, free: true },
  handheld: { name: 'Handheld', short: 'Handheld', note: 'On the shoulder or in the hands. Breathes with the operator when the shot plays.', channels: ['pos', ...AIM], params: { support: { label: 'Support', def: 'shoulder', options: [['shoulder', 'On the shoulder or in the hands'], ['easyrig', 'Easyrig: a vest and arm take the weight']], set: (p, v) => { if (v === 'easyrig' && p.shake === 35) p.shake = 25; else if (v === 'shoulder' && p.shake === 25) p.shake = 35; } }, shake: SHAKE(35, 'Handheld movement') }, free: true, hgt: [0.25, 2.05], lens: 1.6, vmax: 2.6, op: 'shoulder' },
  steadicam: { name: 'Steadicam', short: 'Steadicam', note: 'Operator in a vest with an arm and sled. Smooth at a walk or a run. Low mode works near the floor; an ARRI Trinity goes from the floor to above head height in one move.', channels: ['pos', ...AIM], params: { mode: { label: 'Mode', def: 'high', options: [['high', 'High mode'], ['low', 'Low mode'], ['trinity', 'ARRI Trinity: floor to above head']] }, shake: SHAKE(8, 'Float') }, free: true, hgt: [1.05, 2.0], lens: 1.5, vmax: 3.8, op: 'sled' },
  gimbal: { name: 'Gimbal', short: 'Gimbal', note: 'Handheld three-axis gimbal. From the floor to overhead, and through gaps a dolly cannot.', channels: ['pos', ...AIM], params: { shake: SHAKE(4, 'Float') }, free: true, hgt: [0.12, 2.5], lens: 1.3, vmax: 4.5, op: 'ring' },
  drone: { name: 'Drone', short: 'Drone', note: 'Flies wherever there is room for it. The fit check tells you if there is.', channels: ['pos', ...AIM], params: { size: { label: 'Aircraft', def: 'mid', options: Object.entries(AIRCRAFT).map(([k, a]) => [k, a.name]) } }, free: true, hgt: [0.4, 1e6], lens: 3, vmax: 16, drone: true },
  mount: { name: 'Vehicle mount', short: 'Mount', note: 'Hard mount or camera car. The camera rides on a vehicle and turns with it.', channels: ['pos', ...AIM], params: { kind: { label: 'Mount', def: 'hood', options: Object.entries(MOUNTS).map(([k, m]) => [k, m.label]), set: (p, v, shot) => { if (shot && ext.placeMount) ext.placeMount(shot, v); } } }, free: true, mount: true },
  tripod: { name: 'Tripod', short: 'Tripod', note: 'Fixed position. Pan, tilt, zoom and focus.', channels: [...AIM], params: { height: P('Lens height', 1.5, 0.3, 2.4) } },
  slider: { name: 'Slider', short: 'Slider', note: 'Slides along its rail, with pan and tilt.', channels: ['slide', ...AIM], params: { length: P('Rail length', 1.2, 0.5, 3), height: P('Lens height', 1.2, 0.2, 2.2) } },
  dolly: { name: 'Dolly on straight track', short: 'Dolly', note: 'Travels along the track and booms up and down.', channels: ['travel', 'boom', ...AIM], params: { model: MODEL, surface: null, head: DOLLY_HEAD, height: null, length: P('Track length', 4.88, 1.8, 60, 0.61), run: null, gauge: null } },
  dollycurve: { name: 'Dolly on curved track', short: 'Dolly, curve', note: 'Travels around the curve and booms up and down.', channels: ['travel', 'boom', ...AIM], params: { model: MODEL, surface: null, head: DOLLY_HEAD, height: null, diameter: P('Circle diameter', 6.1, 3, 30, 0.1), arc: P('Arc', 90, 30, 360, 15, '°'), gauge: null } },
  jib: { name: 'Jib arm', short: 'Jib', note: 'Arm swings and lifts around its pivot. The head pans and tilts.', channels: ['swing', 'lift', ...AIM], params: { reach: P('Arm reach', 3.5, 1.2, 12, 0.1), column: P('Pivot height', 1.5, 0.8, 3), head: ARM_HEAD } },
  crane: { name: 'Telescopic crane', short: 'Crane', note: 'Arm swings, lifts and telescopes in and out. On track, the whole crane travels too.', channels: ['swing', 'lift', 'reach', ...AIM], params: { model: { label: 'Crane', def: 'tc22', options: [...Object.entries(CRANES).map(([k, c]) => [k, `${c.name}, ${c.min.toFixed(1)} to ${c.max.toFixed(1)} m`]), ['custom', 'Another crane']], set: (p, v) => { if (CRANES[v]) { p.maxReach = CRANES[v].max; p.column = CRANES[v].col; } } }, maxReach: P('Longest reach', 6.71, 3.5, 25, 0.1), column: P('Pivot height', 2.1, 1.5, 3.5), head: ARM_HEAD, track: P('Track under it, 0 for none', 0, 0, 30, 0.61), gauge: { ...GAUGE_P, show: (p) => p.track > 0 } }, vmax: 3.5 },
  cable: { name: 'Cable cam', short: 'Cable', note: 'Runs along a line between two towers, over anything in between.', channels: ['run', ...AIM], params: { span: P('Span', 20, 4, 250, 0.5), hA: P('Height at the start', 5, 1, 40, 0.1), hB: P('Height at the end', 5, 1, 40, 0.1) }, vmax: 12 },
  // Four winches, one on each tower, pay out cables to a camera dolly: it flies anywhere over the area between them, under
  // the tower tops. Field sizes and speed are approximate: each system is rigged to the venue.
  spidercam: { name: 'Spidercam', short: 'Spidercam', note: 'Four-point cable camera. Flies anywhere over the area between its four towers, at any height under them.', channels: ['cx', 'cz', 'cy', ...AIM], params: { width: P('Width between towers', 24, 8, 200, 1), length: P('Length between towers', 32, 8, 250, 1), towers: P('Tower height', 12, 5, 60, 0.5) }, vmax: 8 },
  arm: { name: 'Motion control arm', short: 'Moco', note: 'Robot arm on a pedestal, with or without track. Fast, exact and repeatable inside its reach.', channels: ['travel', 'swing', 'lift', 'reach', ...AIM], params: { model: { label: 'Arm', def: 'bolt', options: Object.entries(ARMS).map(([k, a]) => [k, `${a.name}, ${a.reach.toFixed(1)} m reach`]), set: (p, v) => { if (ARMS[v]) p.reach = ARMS[v].reach; } }, track: P('Track length', 0, 0, 14, 0.5) }, vmax: 4 },
};
// A setting that only applies to the "another crane" choice stays out of the way otherwise.
RIGS.crane.params.maxReach.show = (p) => !CRANES[p.model];
// Settings a dolly shows only for the model they belong to: where an Agito runs, how high the doorway dolly's tripod is,
// how far an Agito drives with no track, and the track width wherever there is track.
for (const t of ['dolly', 'dollycurve']) Object.assign(RIGS[t].params, {
  surface: { label: 'Runs on', def: 'track', options: [['track', 'Track'], ['floor', 'The floor, on its own wheels']], show: (p) => p.model === 'agito' || p.model === 'doorway' },
  height: { ...P('Lens height', 1.4, DOOR_H[0], DOOR_H[1]), show: (p) => p.model === 'doorway' },
  gauge: { ...GAUGE_P, show: (p) => !onFloor(p) },
});
RIGS.dolly.params.run = { ...P('Driving distance', 4.88, 1, 60, 0.1), show: onFloor };
RIGS.dolly.params.length.show = (p) => !onFloor(p);
// The fastest the rig sensibly travels, in m/s: by model for moco arms, drones and some dollies.
export const vmaxOf = (shot) => { const r = rigOf(shot), p = shot.rig.p; if (shot.rig.type === 'arm' && ARMS[p.model]) return p.track > 0 ? ARMS[p.model].vt : ARMS[p.model].v; if (r.drone && AIRCRAFT[p.size]) return AIRCRAFT[p.size].v; if ((shot.rig.type === 'dolly' || shot.rig.type === 'dollycurve') && DOLLY_V[p.model]) return DOLLY_V[p.model]; return r.vmax; };
RIGS.slider.vmax = 0.8; RIGS.dolly.vmax = 2.2; RIGS.dollycurve.vmax = 2.0; RIGS.jib.vmax = 2.5;
export const isFree = (shot) => !!rigOf(shot).free;
// Some settings change what a rig can do, so they change its channels: a crane on track also travels, and a doorway
// dolly has no boom (the lens height is its tripod's, set in the panel). Old projects have neither, so nothing changes for them.
const CRANE_ON_TRACK = { ...RIGS.crane, channels: ['travel', ...RIGS.crane.channels] };
const DOORWAY = { dolly: { ...RIGS.dolly, channels: ['travel', ...AIM] }, dollycurve: { ...RIGS.dollycurve, channels: ['travel', ...AIM] } };
export const rigOf = (shot) => {
  const t = shot.rig.type, p = shot.rig.p || {};
  if (t === 'crane' && p.track > 0) return CRANE_ON_TRACK;
  if (DOORWAY[t] && p.model === 'doorway') return DOORWAY[t];
  return RIGS[t] || RIGS.free;
};
// Which rigs can roll the camera: carried rigs, a moco arm's wrist, a cable camera's stabilised head, or a remote head.
// A tripod's fluid head, a slider and a dolly or jib with an ordinary head cannot: a Dutch head does it for them.
const ROLLS = { free: 1, handheld: 1, steadicam: 1, gimbal: 1, drone: 1, arm: 1, cable: 1, spidercam: 1 };
const headOn = (shot) => { const d = rigOf(shot).params.head; return !!d && (!d.show || d.show(shot.rig.p)); }; // a doorway dolly's tripod has its own head
const remoteHead = (shot) => headOn(shot) && shot.rig.p.head === 'remote';
export const canRoll = (shot) => !!ROLLS[shot.rig.type] || remoteHead(shot);
// A head with a roll axis of its own, drawn with a ring round the lens: a remote head, a Trinity's, a Spidercam's.
export const rollHead = (shot) => remoteHead(shot) || shot.rig.type === 'spidercam' || (shot.rig.type === 'steadicam' && shot.rig.p.mode === 'trinity');
export const rollUsed = (shot) => Math.abs(shot.base.roll || 0) > 0.05 || keysOf(shot, 'roll').some((k) => Math.abs(k.v) > 0.05);
export const needsDutch = (shot) => !canRoll(shot) && rollUsed(shot);
// What the shot panel says by the roll when the head cannot roll.
export function rollNote(shot) {
  if (!needsDutch(shot)) return '';
  const t = shot.rig.type, remote = headOn(shot) && rigOf(shot).params.head.options.some(([v]) => v === 'remote');
  return `${t === 'tripod' || t === 'slider' ? 'A fluid head' : t === 'mount' ? 'A hard mount' : 'This head'} cannot roll, so the kit list asks for a Dutch head.${remote ? ' Or set Head to the remote head, which pans, tilts and rolls.' : ''}`;
}
export const rigParams = (type) => { const p = {}; for (const [k, d] of Object.entries(RIGS[type].params)) p[k] = d.def; return p; };
// Ready-made versions of a rig, as the Library offers them: the settings they start with.
export const VARIANTS = {
  'handheld:easyrig': { name: 'Handheld on an Easyrig', note: 'A vest and an arm over the head carry the camera, for long handheld takes', p: { support: 'easyrig', shake: 25 } },
  'steadicam:low': { name: 'Steadicam, low mode', note: 'Sled inverted, lens from 25 cm to a metre off the floor', p: { mode: 'low' } },
  'steadicam:trinity': { name: 'Steadicam, ARRI Trinity', note: 'Lens from near the floor to above head height, and the rise between them in one move', p: { mode: 'trinity' } },
  'dolly:agito': { name: 'Agito remote dolly', note: 'Modular dolly driven by remote, on track or on the floor, with a remote head', p: { model: 'agito', head: 'remote' } },
  'dolly:doorway': { name: 'Doorway dolly', note: 'Narrow platform with the camera on a tripod. Travels, but has no boom', p: { model: 'doorway', height: 1.4 } },
  'dollycurve:360': { name: 'Dolly on 360 track', note: 'Full circle around the point you click', p: { arc: 360 } },
  'crane:track': { name: 'Technocrane on track', note: 'The whole crane travels along a track as the arm swings and telescopes', p: { track: 7.32 } },
};
export const variantP = (type, variant) => ({ ...((VARIANTS[`${type}:${variant}`] || {}).p || {}) });
// After a rig setting changes: a doorway dolly keeps the boom in step with its tripod, so a boom dolly picked after it starts at
// the same lens height. A crane always has a travel value to use once it is put on track.
export function tidyRig(shot) {
  const p = shot.rig.p, t = shot.rig.type;
  if ((t === 'dolly' || t === 'dollycurve') && p.model === 'doorway' && p.height != null && !keysOf(shot, 'boom').length) shot.base.boom = p.height;
  if (t === 'crane' && shot.base.travel == null) shot.base.travel = 0;
}
// The rig in a few words for the shot list: its name and the version of it, where it has one.
export function rigLabel(shot) {
  const p = shot.rig.p || {}, t = shot.rig.type, name = rigOf(shot).name;
  if (t === 'mount' && MOUNTS[p.kind]) return `${name}, ${MOUNTS[p.kind].name.toLowerCase()}`;
  if (t === 'handheld' && p.support === 'easyrig') return `${name}, on an Easyrig`;
  if (t === 'steadicam' && p.mode === 'trinity') return `${name}, ARRI Trinity`;
  if ((t === 'dolly' || t === 'dollycurve') && (p.model === 'agito' || p.model === 'doorway' || p.model === 'hustler')) return `${name}, ${DOLLY_NAMES[p.model]}${onFloor(p) ? ' driving on the floor' : ''}`;
  if (t === 'crane' && p.track > 0) return `${name} on track`;
  return name;
}

export function limits(shot, ch) {
  const p = shot.rig.p, t = shot.rig.type;
  switch (ch) {
    case 'slide': return [-(p.length / 2 - 0.1), p.length / 2 - 0.1];
    case 'travel': {
      const half = (DOLLIES[p.model] || DOLLIES.fisher10).L / 2;
      if (t === 'arm') return [-p.track / 2, p.track / 2];
      if (t === 'crane') { const m = Math.max(0, (p.track || 0) / 2 - 1.15); return [-m, m]; } // the crane's base is about 2.3 m long
      if (t === 'dolly') { const m = Math.max(0, (onFloor(p) ? p.run ?? p.length : p.length) / 2 - half); return [-m, m]; }
      const R = p.diameter / 2; return p.arc >= 359 ? [-1e6, 1e6] : [Math.min(half, rad(p.arc) * R / 2), Math.max(rad(p.arc) * R - half, rad(p.arc) * R / 2)];
    }
    case 'boom': { const d = DOLLIES[p.model] || DOLLIES.fisher10, o = p.head == null ? 0 : HEAD_OFF[p.head] ?? HEAD_OFF.up; /* no head: an older project's own range */ return [+(d.min + o).toFixed(3), +(d.max + o).toFixed(3)]; }
    case 'lift': return t === 'arm' ? [-50, 85] : t === 'crane' ? [-20, 60] : [-35, 55];
    case 'reach': { if (t === 'arm') return [0.6, reachOf(p)]; const c = CRANES[p.model]; return c ? [c.min, c.max] : [Math.max(2, p.maxReach * 0.35), p.maxReach]; }
    case 'run': return [0.4, Math.max(0.5, p.span - 0.4)];
    case 'cx': return [-Math.max(0, p.width / 2 - 1), Math.max(0, p.width / 2 - 1)]; // a metre in from the towers
    case 'cz': return [-Math.max(0, p.length / 2 - 1), Math.max(0, p.length / 2 - 1)];
    case 'cy': return [0.8, Math.max(1, p.towers - 1.5)]; // lens height over the ground the towers stand on; the dolly hangs under the cables
    case 'tilt': return [-89, 89];
    case 'lens': return [8, 400];
    case 'focus': return [0.25, 500];
    default: return [-1e7, 1e7];
  }
}

// ---------- keyframes ----------
const EPS_T = 0.5 / FPS;
export const snapT = (t) => Math.round(t * FPS) / FPS;
function tangent(keys, i, get) { // monotone: smooth through a key, flat at a turning point and at both ends
  if (i === 0 || i === keys.length - 1) return 0;
  const a = keys[i - 1], b = keys[i], c = keys[i + 1];
  const h0 = b.t - a.t, h1 = c.t - b.t;
  const d0 = (get(b) - get(a)) / h0, d1 = (get(c) - get(b)) / h1;
  if (d0 * d1 <= 0) return 0;
  return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
}
function interp(keys, t, log) {
  const n = keys.length;
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys[n - 1].t) return keys[n - 1].v;
  let i = 0; while (i < n - 2 && keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[i + 1], hh = b.t - a.t, u = (t - a.t) / hh;
  if (a.e === 'hold') return a.v;
  const f = log ? Math.log : (x) => x, g = log ? Math.exp : (x) => x;
  const comp = (get) => {
    const fa = f(get(a)), fb = f(get(b));
    if (a.e === 'linear') return g(fa + (fb - fa) * u);
    const fg = (k) => f(get(k));
    const ma = tangent(keys, i, fg), mb = tangent(keys, i + 1, fg), u2 = u * u, u3 = u2 * u;
    return g((2 * u3 - 3 * u2 + 1) * fa + (u3 - 2 * u2 + u) * hh * ma + (-2 * u3 + 3 * u2) * fb + (u3 - u2) * hh * mb);
  };
  return Array.isArray(a.v) ? [0, 1, 2].map((k) => comp((q) => q.v[k])) : comp((q) => q.v);
}
export const keysOf = (shot, ch) => shot.tracks[ch] || [];
export function chan(shot, ch, t) { const k = shot.tracks[ch]; return k && k.length ? interp(k, t, CH[ch].log) : shot.base[ch]; }
export function channels(shot, t) { const c = {}; for (const ch of rigOf(shot).channels) c[ch] = chan(shot, ch, t); return c; }
export function keyAt(shot, ch, t) { const k = shot.tracks[ch]; return k ? k.findIndex((q) => Math.abs(q.t - t) < EPS_T) : -1; }
// A carried camera keeps to the heights its rig allows over the floor it is above. If the scan has
// no believable floor there (a gap, a thin deck), the height is left alone.
// An ARRI Trinity takes the lens from near the floor to above head height (approximate: it depends on the post and the operator).
export const TRINITY_H = [0.2, 2.2];
export function heightLimits(shot) { const d = rigOf(shot); if (!d.hgt) return null; const m = shot.rig.type === 'steadicam' ? shot.rig.p.mode : ''; return m === 'low' ? [0.25, 1.05] : m === 'trinity' ? TRINITY_H : d.hgt; }
function fitPos(shot, v) {
  const lim = heightLimits(shot);
  if (lim && ext.floorBelow) {
    const g = ext.floorBelow(v[0], v[2], v[1] + 0.25);
    if (g != null) { const hh = v[1] - g; if (hh < lim[0] && hh > -0.6) v = [v[0], g + lim[0], v[2]]; else if (hh > lim[1] && hh < lim[1] + 0.9) v = [v[0], g + lim[1], v[2]]; }
  }
  return v.map((x) => +x.toFixed(4));
}
function fit(shot, ch, v, t = 0) { if (CH[ch].vec) return fitPos(shot, v); const [a, b] = limits(shot, ch); return +clamp(floorFit(shot, ch, clamp(v, a, b), t), a, b).toFixed(4); }
// ---------- an arm's lens and the floor ----------
// A jib, crane or moco arm lowered a long way can take the lens through the floor. Wherever its lift, reach, swing or
// travel is set (the panel, the timeline, a drag through the lens, a quick move, the Playbook) the lens is kept a hand's
// width (FLOOR_GAP) over the floor under it at that moment. A lens an older shot already has under the floor is not
// raised on its own: it just cannot go any lower, and the shot panel says where it dips (floorDip).
export const FLOOR_RIGS = { jib: 1, crane: 1, arm: 1 };
export const FLOOR_GAP = 0.1;
// The floor under a point: the highest layer of the scan below it (the viewer's, through ext), looked for from at least
// the floor the rig stands on, so a lens that has gone through the floor still finds it. null with no scan loaded.
export function floorUnder(shot, pos) { return ext.floorBelow ? ext.floorBelow(pos.x, pos.z, Math.max(pos.y, shot.rig.pos[1] + 0.3) + 0.25) : null; }
const clearOf = (shot, pos) => { const g = floorUnder(shot, pos); return g == null || pos.y - g >= FLOOR_GAP - 1e-4; };
// Keys written one channel at a time from positions already checked against the floor (the Playbook's solve) skip the
// stop: halfway through, the lift keyed before the reach would be judged with the old reach.
let floorLoose = false;
export function floorChecked(fn) { const was = floorLoose; floorLoose = true; try { return fn(); } finally { floorLoose = was; } }
export function floorFit(shot, ch, v, t = 0) {
  if (floorLoose || !FLOOR_RIGS[shot.rig.type] || !ext.floorBelow || !(ch === 'lift' || ch === 'reach' || ch === 'swing' || ch === 'travel')) return v;
  const c = channels(shot, t), cur = c[ch], at = (x) => rigPose(shot, { ...c, [ch]: x });
  if (cur == null) return v; // not a channel this rig has
  const rp = at(v); if (clearOf(shot, rp.pos)) return v;
  const was = clearOf(shot, at(cur).pos); // the lens was clear of the floor before this change
  if (ch === 'swing' || ch === 'travel') { // the lens keeps its height and the floor under it rises, as at a step: it goes as far as it can
    if (!was) return v;
    let ok = cur, bad = v;
    for (let i = 0; i < 10; i++) { const m = (ok + bad) / 2; if (clearOf(shot, at(m).pos)) ok = m; else bad = m; }
    return ok;
  }
  // lift and reach: the lens is reach × sin(lift) over the pivot, plus the head under the arm's tip
  const y0 = rp.pivot.y + rp.pos.y - rp.tip.y, s = Math.sin(rp.lf);
  const solve = (g) => (ch === 'lift' ? deg(Math.asin(clamp((g + FLOOR_GAP - y0) / rp.reach, -1, 1))) : s < -1e-3 ? (y0 - g - FLOOR_GAP) / -s : null);
  const g = floorUnder(shot, rp.pos); let lim = solve(g);
  if (!was) return lim == null ? v : ch === 'lift' ? Math.max(v, cur) : Math.min(v, cur);
  if (lim != null) {
    const g2 = floorUnder(shot, at(lim).pos); if (g2 != null && g2 > g) lim = solve(g2) ?? lim; // the floor where the lens ends up
    lim = clamp(lim, Math.min(cur, v), Math.max(cur, v)); // never past the value asked for, nor back past the one it had
    if (clearOf(shot, at(lim).pos)) return lim;
  }
  // a floor that is not flat there (a step, a stage) or an arm that is level: as far as the lens stays clear, as swing and travel go
  let ok = cur, bad = v;
  for (let i = 0; i < 12; i++) { const m = (ok + bad) / 2; if (clearOf(shot, at(m).pos)) ok = m; else bad = m; }
  return ok;
}
// A rig setting that moves the lens (a jib's arm length, the pivot height, the longest reach) stops where the lens is a
// hand's width over the floor at the playhead, between the value it had (`from`) and the one asked for (`to`).
export function paramFit(shot, k, from, to, t = 0) {
  if (!FLOOR_RIGS[shot.rig.type] || !ext.floorBelow || typeof from !== 'number' || typeof to !== 'number' || from === to) return to;
  const p = shot.rig.p, keep = p[k];
  const lensAt = (x) => { p[k] = x; const c = channels(shot, t); for (const ch of Object.keys(c)) if (!CH[ch].vec && c[ch] != null) c[ch] = clamp(c[ch], ...limits(shot, ch)); return rigPose(shot, c).pos; };
  try {
    if (!clearOf(shot, lensAt(from))) return to;
    /* walk the way there, not just the end: an arm run out past the scan's edge ends over no floor at all, yet dips under it on the way */
    let ok = from, bad = null;
    for (let i = 1; i <= 16 && bad == null; i++) { const x = from + (to - from) * i / 16; if (clearOf(shot, lensAt(x))) ok = x; else bad = x; }
    if (bad == null) return to;
    for (let i = 0; i < 12; i++) { const m = (ok + bad) / 2; if (clearOf(shot, lensAt(m))) ok = m; else bad = m; }
    return +ok.toFixed(3);
  } finally { p[k] = keep; }
}
// The first moment an arm's lens is under the floor (an older shot, or a rig changed after), in seconds, or null.
// Checked along the whole move, as the room check is, or once for a shot that stays put.
export function floorDip(shot, steps) {
  if (!FLOOR_RIGS[shot.rig.type] || !ext.floorBelow) return null;
  const n = moves(shot) ? steps || Math.min(48, Math.max(8, Math.ceil(shot.dur * 6))) : 0;
  for (let i = 0; i <= n; i++) { const e = evalShot(shot, n ? i / n : 0), g = floorUnder(shot, e.pos); if (g != null && e.pos.y < g + 0.02) return e.t; }
  return null;
}
export function setKey(shot, ch, t, v) {
  t = clamp(snapT(t), 0, shot.dur); v = fit(shot, ch, v, t);
  const k = shot.tracks[ch] || (shot.tracks[ch] = []);
  const i = keyAt(shot, ch, t);
  if (i >= 0) k[i].v = v; else { k.push({ t, v, e: 'auto' }); k.sort((x, y) => x.t - y.t); }
}
// Editing a value at the playhead: a channel that already has keys gets a key there, one without just changes.
export function setChan(shot, ch, t, v) {
  const k = shot.tracks[ch];
  if (k && k.length) setKey(shot, ch, t, v); else shot.base[ch] = fit(shot, ch, v, t);
}
export function removeKey(shot, ch, i) {
  const k = shot.tracks[ch]; if (!k || !k[i]) return;
  const v = k[i].v; k.splice(i, 1);
  if (!k.length) { delete shot.tracks[ch]; shot.base[ch] = v; }
}
// A hard mount cannot travel on the vehicle during a take: where it sits is placement, never a keyframe.
export const keyable = (shot) => rigOf(shot).channels.filter((ch) => !(shot.aim.mode === 'target' && (ch === 'pan' || ch === 'tilt')) && !(shot.focusOn && ch === 'focus') && !(ch === 'pos' && rigOf(shot).mount));
export function keyAll(shot, t) { for (const ch of keyable(shot)) setKey(shot, ch, t, chan(shot, ch, t)); }
// Keys left on a channel the rig no longer has (a dolly made a doorway dolly keeps its boom keys for the way back, a crane
// taken off its track keeps its travel keys) move nothing, so they do not make the shot keyed: its one-click moves still show.
export const ownTracks = (shot) => { const own = rigOf(shot).channels; return Object.entries(shot.tracks).filter(([ch, k]) => own.includes(ch) && k.length > 0); };
export const hasKeys = (shot) => ownTracks(shot).length > 0;
export const animated = (shot) => ownTracks(shot).filter(([, k]) => k.length > 1 && k.some((q) => JSON.stringify(q.v) !== JSON.stringify(k[0].v))).map(([ch]) => ch);
export const moves = (shot) => animated(shot).some((ch) => CH[ch] && CH[ch].dof);
export function scaleTime(shot, newDur) { // keys keep their place in the shot when its length changes
  const f = newDur / shot.dur;
  for (const [ch, k] of Object.entries(shot.tracks)) {
    for (const q of k) q.t = snapT(q.t * f);
    // two keys squeezed onto one frame would leave the curve with nothing between them: the later one stays
    shot.tracks[ch] = k.filter((q, i) => i === k.length - 1 || Math.round(k[i + 1].t * FPS) !== Math.round(q.t * FPS));
  }
  shot.dur = newDur;
}
export const nearAngle = (v, ref) => v + 360 * Math.round((ref - v) / 360);

// ---------- from channel values to a camera ----------
export function rigPose(shot, c) {
  const r = shot.rig, p = r.p, base = V3(r.pos), yaw = rad(r.rotY);
  const L = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(UP, yaw).add(base);
  switch (r.type) {
    case 'tripod': return { pos: L(0, p.height, 0) };
    case 'slider': return { pos: L(0, p.height, c.slide) };
    case 'dolly': { const y = p.model === 'doorway' ? p.height : c.boom; return { pos: L(0, y, c.travel), chassis: L(0, 0, c.travel), heading: yaw }; } // a doorway dolly: its tripod's height
    case 'dollycurve': { const R = p.diameter / 2, a = c.travel / R, y = p.model === 'doorway' ? p.height : c.boom; return { pos: L(Math.cos(a) * R, y, Math.sin(a) * R), chassis: L(Math.cos(a) * R, 0, Math.sin(a) * R), heading: yaw - a }; }
    case 'jib': case 'crane': {
      const reach = r.type === 'crane' ? c.reach : p.reach, sw = yaw + rad(c.swing), lf = rad(c.lift);
      const foot = r.type === 'crane' && p.track > 0 ? L(0, 0, c.travel || 0) : base.clone(); // on track, the whole crane travels along its own Z
      const pivot = foot.clone().add(new THREE.Vector3(0, p.column, 0));
      const dir = new THREE.Vector3(-Math.sin(sw) * Math.cos(lf), Math.sin(lf), -Math.cos(sw) * Math.cos(lf));
      const tip = pivot.clone().addScaledVector(dir, reach);
      return { pos: tip.clone().add(new THREE.Vector3(0, p.head === 'over' ? 0.25 : -0.45, 0)), pivot, tip, sw, lf, reach, chassis: foot, heading: yaw }; // a remote head hangs under the arm
    }
    case 'spidercam': return { pos: L(c.cx, c.cy, c.cz), dolly: L(c.cx, c.cy + 0.55, c.cz) };
    case 'cable': { const u = clamp(c.run / p.span, 0, 1), y = p.hA + (p.hB - p.hA) * u - 4 * p.span * 0.02 * u * (1 - u); return { pos: L(0, y - 0.55, -c.run), line: L(0, y, -c.run), a: L(0, p.hA, 0), b: L(0, p.hB, -p.span) }; }
    case 'arm': {
      const sw = yaw + rad(c.swing), lf = rad(c.lift), foot = L(0, 0, c.travel), pivot = foot.clone().add(new THREE.Vector3(0, 1.0, 0));
      const dir = new THREE.Vector3(-Math.sin(sw) * Math.cos(lf), Math.sin(lf), -Math.cos(sw) * Math.cos(lf)), tip = pivot.clone().addScaledVector(dir, c.reach);
      return { pos: tip.clone(), pivot, tip, sw, lf, reach: c.reach, chassis: foot, heading: yaw };
    }
    default: return { pos: V3(c.pos) };
  }
}
const _m = new THREE.Matrix4();
// Links to people and kit (links.js fills these in): a free camera that travels with someone,
// an aim that stays on them, a focus distance that holds on them.
// `carry` moves a keyed position (and heading) to where the thing the camera travels with has taken it;
// `uncarry` is the way back, used when the camera is moved by hand. The floor lookups come from the viewer.
// `placeMount(shot, kind)` (main.js) puts a vehicle mount's camera where that kind of mount goes on its vehicle.
export const ext = { carry: null, uncarry: null, aimPoint: null, focusDist: null, floorBelow: null, placeMount: null };
export function evalShot(shot, tn) {
  const t = clamp(tn, 0, 1) * shot.dur, c = channels(shot, t), rp = rigPose(shot, c);
  let dyaw = 0;
  if (shot.follow && isFree(shot) && ext.carry) { const o = ext.carry(shot, t, rp.pos); if (o) { rp.pos = o.pos; dyaw = o.dyaw; } }
  let quat;
  if (shot.aim.mode === 'target') {
    const tg = (shot.aim.prop && ext.aimPoint && ext.aimPoint(shot, t)) || V3(shot.aim.target);
    quat = new THREE.Quaternion().setFromRotationMatrix(_m.lookAt(rp.pos, tg, UP));
    if (c.roll) quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rad(c.roll)));
  } else quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(c.tilt), -rad(c.pan) + dyaw, rad(c.roll || 0), 'YXZ'));
  let focus = c.focus;
  if (shot.focusOn && ext.focusDist) { const d = ext.focusDist(shot, t, rp.pos); if (d) focus = d; }
  return { pos: rp.pos, quat, lens: c.lens, focus, c, rp, t };
}
// How the camera travels through the shot: distance covered, speed and heading at a time, and the
// fastest it goes. Drives the operator's stride and the speed check. Tabulated 12 times a second.
const motionCache = new Map();
export function motion(shot) {
  const sig = JSON.stringify([shot.tracks, shot.base, shot.rig, shot.dur, shot.follow]);
  let m = motionCache.get(shot.id);
  if (m && m.sig === sig) return m;
  const n = Math.max(2, Math.ceil(shot.dur * 12) + 1), cum = new Float32Array(n), hx = new Float32Array(n), hz = new Float32Array(n), step = shot.dur / (n - 1);
  let prev = null, peak = 0, peakT = 0;
  for (let i = 0; i < n; i++) { const p = evalShot(shot, i / (n - 1)).pos; if (prev) { const dx = p.x - prev.x, dz = p.z - prev.z, d3 = p.distanceTo(prev); cum[i] = cum[i - 1] + Math.hypot(dx, dz); hx[i] = dx; hz[i] = dz; if (d3 / step > peak) { peak = d3 / step; peakT = (i - 0.5) * step; } } prev = p; }
  hx[0] = hx[1]; hz[0] = hz[1];
  m = { sig, n, cum, hx, hz, step, peak, peakT }; if (motionCache.size > 200) motionCache.clear(); motionCache.set(shot.id, m);
  return m;
}
export function motionAt(shot, t) {
  const m = motion(shot), f = clamp(t / shot.dur, 0, 1) * (m.n - 1), i = Math.min(m.n - 2, Math.floor(f)), k = f - i;
  return { s: m.cum[i] + (m.cum[i + 1] - m.cum[i]) * k, v: (m.cum[i + 1] - m.cum[i]) / m.step, hx: m.hx[i + 1], hz: m.hz[i + 1] };
}
// What the operator's body adds while the shot plays: a slow breathing drift, a little faster with
// the stride. Angles in degrees, the same for every playback and for the export.
export function shakeAt(shot, t) {
  const amt = ((shot.rig.p && shot.rig.p.shake) || 0) / 100; if (!amt || !isFree(shot)) return null;
  const w = (f, ph) => Math.sin(Math.PI * 2 * f * t + ph), v = motionAt(shot, t).v, walk = clamp(v / 1.4, 0, 1.6);
  const A = amt * (1.1 + 0.9 * walk);
  return { yaw: A * (0.55 * w(0.29, 1.3) + 0.3 * w(0.77, 0.4) + 0.14 * w(1.9, 2.2)), pitch: A * (0.5 * w(0.23, 0.2) + 0.28 * w(0.91, 1.9) + 0.16 * w(1.7 + walk * 0.4, 0.7) * (0.4 + walk)), roll: A * 0.35 * (w(0.19, 2.6) + 0.5 * w(0.63, 0.9)), bob: amt * walk * 0.018 * w(1.8, 0) };
}
export function pathPoints(shot, steps = 80) { const out = []; for (let i = 0; i <= steps; i++) out.push(evalShot(shot, i / steps).pos); return out; }
export function travel(shot) { if (!moves(shot)) return 0; const p = pathPoints(shot); let d = 0; for (let i = 1; i < p.length; i++) d += p[i].distanceTo(p[i - 1]); return d; }

// ---------- making and converting shots ----------
export function makeShot(common, type, { pos = [0, 0, 0], rotY = 0, p = {}, base = {} } = {}) {
  const b = { pan: 0, tilt: 0, lens: 32, focus: 4, roll: +(common.roll || 0) };
  if (RIGS[type].free) b.pos = [0, RIGS[type].lens || 1.6, 0];
  if (type === 'cable') b.run = 2;
  if (type === 'arm') { b.travel = 0; b.swing = 0; b.lift = 20; b.reach = 1.5; }
  if (type === 'slider') b.slide = 0;
  if (type === 'dolly' || type === 'dollycurve') { b.travel = 0; b.boom = 1.2; }
  if (type === 'jib' || type === 'crane') { b.swing = 0; b.lift = 15; }
  if (type === 'crane') { b.reach = 5; b.travel = 0; } // travel counts only once the crane is put on track
  if (type === 'spidercam') { b.cx = 0; b.cz = 0; b.cy = 5; b.tilt = -30; }
  const shot = { tstop: 2.8, dof: true, dur: 4, notes: '', hidden: false, inCut: true, sw: 36, sh: 24, ...common,
    rig: { type, pos, rotY, p: { ...rigParams(type), ...p } }, aim: { mode: 'keys', target: [0, 0, 0] }, base: { ...b, ...base }, tracks: {} };
  for (const ch of rigOf(shot).channels) if (!CH[ch].vec) shot.base[ch] = fit(shot, ch, shot.base[ch]);
  return shot;
}
// Projects saved by earlier builds stored whole camera poses per key.
export function migrateShot(old) {
  if (old.rig && old.tracks) {
    old.aim = old.aim || { mode: 'keys', target: [0, 0, 0] }; if (old.base.roll == null) old.base.roll = +(old.roll || 0); // roll became a channel in build 9
    const p = old.rig.p || {};
    // Before Final Beta 1.0.0 a dolly had no head setting and its boom was the plate height. Pick the head that keeps
    // every height the shot uses; when neither does, it stays without one and keeps the old range (see limits).
    if ((old.rig.type === 'dolly' || old.rig.type === 'dollycurve') && p.head == null) {
      const hs = [old.base.boom, ...(old.tracks.boom || []).map((k) => k.v)].filter((v) => typeof v === 'number'), lo = Math.min(...hs), hi = Math.max(...hs);
      if (p.model === 'peewee4' && lo < DOLLIES.peewee4.min - 1e-6) p.model = 'peewee4low'; // the PeeWee's low arm position
      const d = DOLLIES[p.model] || DOLLIES.fisher10, fits = (o) => lo >= d.min + o - 1e-6 && hi <= d.max + o + 1e-6;
      if (!hs.length || fits(HEAD_OFF.up)) p.head = 'up'; else if (fits(HEAD_OFF.under)) p.head = 'under';
    }
    // Motion control arms were a reach slider; now they are models. A reach that matches one becomes it.
    if (old.rig.type === 'arm' && !ARMS[p.model]) { const m = Object.keys(ARMS).find((id) => Math.abs(ARMS[id].reach - (p.reach || 2)) < 0.05); if (m) p.model = m; }
    // Settings added later start as the kit the shot always had: the usual track width, a crane with no track, a handheld on the shoulder.
    if ((old.rig.type === 'dolly' || old.rig.type === 'dollycurve') && p.gauge == null) p.gauge = GAUGE_STD;
    if (old.rig.type === 'crane') { if (p.track == null) p.track = 0; if (p.gauge == null) p.gauge = GAUGE_STD; if (old.base.travel == null) old.base.travel = 0; }
    if (old.rig.type === 'handheld' && p.support == null) p.support = 'shoulder';
    return old;
  }
  const { keys, ease, focus, ...rest } = old;
  const eul = (k) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion().fromArray(k.quat), 'YXZ');
  const e0 = eul(keys[0]);
  const s = makeShot({ ...rest, roll: deg(e0.z) }, 'free', { base: { pos: keys[0].pos, pan: -deg(e0.y), tilt: deg(e0.x), lens: keys[0].lens, focus: keys[0].focus != null ? keys[0].focus : (focus || 4) } });
  if (keys.length > 1) {
    let lastPan = s.base.pan;
    keys.forEach((k, i) => {
      const t = snapT((i / (keys.length - 1)) * s.dur), e = eul(k);
      lastPan = nearAngle(-deg(e.y), lastPan);
      const vals = { pos: k.pos, pan: lastPan, tilt: deg(e.x), lens: k.lens, focus: k.focus != null ? k.focus : (focus || 4) };
      for (const [ch, v] of Object.entries(vals)) (s.tracks[ch] = s.tracks[ch] || []).push({ t, v, e: ease === 'linear' ? 'linear' : 'auto' });
    });
    for (const ch of Object.keys(s.tracks)) if (s.tracks[ch].every((q) => JSON.stringify(q.v) === JSON.stringify(s.tracks[ch][0].v))) delete s.tracks[ch];
  }
  return s;
}

// ---------- old camera supports placed as kit ----------
// Before cameras stood on rigs, a tripod, a dolly, a jib or a slider could only be placed as kit, with a free camera stood
// on it. An older project that has them gets camera rigs instead as it opens (main.js openProject), and its cut stays as
// it was. A free camera that rode the kit (it travels with it, the kit moves with it, or it stands within about 0.6 m of
// the kit's camera) goes onto the matching rig there, its lens where it was, keeping its aim, lens, focus and their keys,
// its name and its place in the cut. Kit nobody rode, or a move that rig cannot make, becomes a new shot on the rig,
// left out of the cut. The sizes are the ones the old kit was drawn at (props.js OLD_CAMERA_KIT).
function kitOf(pr) {
  const p = pr.p || {}, k = pr.kind;
  if (k === 'tripod') { const h = p.height ?? 1.5; return { type: 'tripod', name: 'Tripod', at: [0, h, 0] }; }
  if (k === 'slider') return { type: 'slider', name: 'Slider', at: [0, (p.height ?? 1.1) + 0.23, 0], length: p.length ?? 1.2, face: 90 }; // the camera sat across the rail
  if (k === 'fisher10' || k === 'peewee4' || k === 'platform') { // a platform dolly had a tripod on it: a doorway dolly now
    const m = k === 'fisher10' ? p.model || 'fisher10' : k, plat = m === 'platform', d = DOLLIES[m] || DOLLIES.fisher10;
    const h = plat ? clamp(p.height ?? 1.2, d.min, d.max) : clamp(p.height ?? 1.2, d.min - 0.15, d.max + 0.3);
    return { type: 'dolly', name: 'Dolly', model: plat ? 'doorway' : DOLLIES[m] ? m : 'fisher10', at: [0, h, plat ? -0.1 : -d.L * 0.2] };
  }
  if (k === 'jib' || k === 'telecrane') {
    const tele = k === 'telecrane' || p.model === 'telescopic', col = tele ? 2.1 : 1.5, R = p.reach ?? 3.5, a = rad(p.tilt ?? 15);
    return { type: tele ? 'crane' : 'jib', name: tele ? 'Crane' : 'Jib', at: [0, col + Math.sin(a) * R - 0.45, -Math.cos(a) * R], col };
  }
  return null;
}
const off180 = (d) => { const m = ((d % 180) + 180) % 180; return Math.min(m, 180 - m); };
// The rig at the kit's place and heading that puts the lens at each of `pts` (world positions), as its own channel
// values; null when it cannot (a tripod cannot travel, a jib cannot telescope). `force` takes the nearest it can do.
function kitRig(S, pr, kit, pts, force) {
  const P0 = V3(pr.pos), rotY = pr.rotY || 0, yaw = rad(rotY), TOL = 0.05, no = (bad) => bad && !force;
  const loc = pts.map((v) => v.clone().sub(P0).applyAxisAngle(UP, -yaw)), xs = loc.map((v) => v.x), ys = loc.map((v) => v.y), zs = loc.map((v) => v.z);
  const at = (x, z) => new THREE.Vector3(x, 0, z).applyAxisAngle(UP, yaw).add(P0).toArray().map((q) => +q.toFixed(4));
  const spread = (vs) => Math.max(...vs) - Math.min(...vs);
  if (kit.type === 'tripod') {
    if (no(spread(xs) > TOL || spread(ys) > TOL || spread(zs) > TOL || ys[0] < 0.3 || ys[0] > 2.4)) return null; // a tripod stays put
    return { pos: at(xs[0], zs[0]), rotY, p: { height: +clamp(ys[0], 0.3, 2.4).toFixed(3) }, ch: {} };
  }
  if (kit.type === 'slider') { // along the rail, at one height; a longer rail if the move needs it
    if (no(spread(xs) > TOL || spread(ys) > TOL || ys[0] < 0.2 || ys[0] > 2.2)) return null;
    const lo = Math.min(...zs), hi = Math.max(...zs); let L = clamp(kit.length, 0.5, 3), zc = 0;
    if (Math.max(-lo, hi) > L / 2 - 0.1) { if (no(hi - lo + 0.2 > 3)) return null; zc = (lo + hi) / 2; L = clamp(Math.ceil((hi - lo + 0.2) * 10) / 10, L, 3); }
    return { pos: at(xs[0], zc), rotY, p: { length: L, height: +clamp(ys[0], 0.2, 2.2).toFixed(3) }, ch: { slide: zs.map((z) => z - zc) } };
  }
  if (kit.type === 'dolly') {
    const door = kit.model === 'doorway'; let model = kit.model, head = null, run = null;
    // on the straight track the dolly stood on, if there is one and the lens runs along it; else on its own track under the move
    const tr = S.props.find((t) => { if (t.kind !== 'track' || !t.p || !(t.p.length > 0) || !t.pos || Math.abs(t.pos[1] - P0.y) > 0.3 || off180(rotY - (t.rotY || 0)) > 15) return false; const l = P0.clone().sub(V3(t.pos)).applyAxisAngle(UP, -rad(t.rotY || 0)); return Math.abs(l.x) < 0.35 && Math.abs(l.z) < t.p.length / 2; });
    if (tr) {
      const ry = nearAngle((tr.rotY || 0) + (Math.abs(nearAngle(rotY - (tr.rotY || 0), 0)) > 90 ? 180 : 0), 0), o = V3(tr.pos), half = tr.p.length / 2 - (DOLLIES[model] || DOLLIES.fisher10).L / 2;
      const rl = pts.map((v) => v.clone().sub(o).applyAxisAngle(UP, -rad(ry)));
      if (rl.every((v) => Math.abs(v.x) <= TOL && Math.abs(v.z) <= half + 1e-3)) run = { pos: tr.pos.map((q) => +q.toFixed(4)), rotY: ry, length: clamp(tr.p.length, 1.8, 60), gauge: tr.p.gauge || GAUGE_STD, travel: rl.map((v) => v.z), hs: pts.map((v) => v.y - o.y), trackId: tr.id };
    }
    if (!run) {
      if (no(spread(xs) > TOL)) return null; // off the line the dolly runs on
      const lo = Math.min(...zs), hi = Math.max(...zs), zc = (lo + hi) / 2, L = clamp(Math.ceil((hi - lo + (DOLLIES[model] || DOLLIES.fisher10).L + 0.3) / 0.61) * 0.61, 1.83, 60);
      run = { pos: at(xs[0], zc), rotY, length: +L.toFixed(2), gauge: GAUGE_STD, travel: zs.map((z) => z - zc), hs: ys };
    }
    const hs = run.hs;
    if (door) { if (no(spread(hs) > 0.04 || hs[0] < DOOR_H[0] || hs[0] > DOOR_H[1])) return null; }
    else {
      const fits = (m, o) => hs.every((y) => y >= DOLLIES[m].min + o - 0.01 && y <= DOLLIES[m].max + o + 0.01);
      for (const m of model === 'peewee4' ? ['peewee4', 'peewee4low'] : [model]) for (const hd of ['up', 'under']) if (!head && fits(m, HEAD_OFF[hd])) { head = hd; model = m; }
      if (!head) { if (!force) return null; head = hs[0] < DOLLIES[model].min + HEAD_OFF.up ? 'under' : 'up'; }
    }
    return { pos: run.pos, rotY: run.rotY, p: { model, ...(door ? { height: +clamp(hs[0], DOOR_H[0], DOOR_H[1]).toFixed(3) } : { head }), length: run.length, gauge: run.gauge }, ch: { travel: run.travel, ...(door ? {} : { boom: hs }) }, trackId: run.trackId };
  }
  // a jib or a crane: the arm from its pivot to each position, the head hanging under the tip
  const arms = (col) => pts.map((v) => { const w = v.clone().sub(P0); w.y += 0.45 - col; const L = w.length(); return { L, lf: deg(Math.asin(clamp(w.y / L, -1, 1))), sw: deg(Math.atan2(-w.x, -w.z)) }; });
  const chans = (a, reach) => { let last = 0; return { swing: a.map((x) => (last = nearAngle(x.sw - rotY, last))), lift: a.map((x) => x.lf), ...(reach ? { reach: a.map((x) => x.L) } : {}) }; };
  if (kit.type === 'jib') { // a jib's arm does not telescope: one arm length for every position
    const a = arms(kit.col), Lm = a.reduce((s, x) => s + x.L, 0) / a.length;
    if (no(a.some((x) => Math.abs(x.L - Lm) > TOL || x.lf < -35.5 || x.lf > 55.5) || Lm < 1.2 || Lm > 12)) return null;
    return { pos: at(0, 0), rotY, p: { reach: +clamp(Lm, 1.2, 12).toFixed(3), column: kit.col, head: 'under' }, ch: chans(a) };
  }
  // a crane: the smallest that reaches every position, or another crane with that reach
  const ok = (a, lo, hi) => a.every((x) => x.L >= lo - 0.01 && x.L <= hi + 0.01 && x.lf >= -20.5 && x.lf <= 60.5);
  for (const [m, c] of Object.entries(CRANES)) { const a = arms(c.col); if (ok(a, c.min, c.max)) return { pos: at(0, 0), rotY, p: { model: m, maxReach: c.max, column: c.col, head: 'under', track: 0 }, ch: chans(a, true) }; }
  const a = arms(2.1), R = clamp(Math.max(...a.map((x) => x.L)), 3.5, 25);
  if (no(!ok(a, Math.max(2, R * 0.35), R))) return null;
  return { pos: at(0, 0), rotY, p: { model: 'custom', maxReach: +R.toFixed(2), column: 2.1, head: 'under', track: 0 }, ch: chans(a, true) };
}
const toLimits = (s) => { for (const ch of rigOf(s).channels) { if (CH[ch].vec) continue; const [lo, hi] = limits(s, ch); if (s.base[ch] != null) s.base[ch] = +clamp(s.base[ch], lo, hi).toFixed(4); for (const k of keysOf(s, ch)) k.v = +clamp(k.v, lo, hi).toFixed(4); } };
// A new shot is named after the kit ("Tripod 1"), and never takes the name of a shot already there.
function kitName(S, pr, kit) {
  const name = String(pr.name || `${kit.name} 1`).replace(/^Tripod and camera\b/, 'Tripod').trim() || `${kit.name} 1`;
  if (!S.shots.some((s) => s.name === name)) return name;
  const base = name.replace(/\s*\d+$/, '') || kit.name; let i = 1; while (S.shots.some((s) => s.name === `${base} ${i}`)) i++;
  return `${base} ${i}`;
}
// `common(name)` gives a new shot its id, name, colour and camera. Returns how many kit items there were and what became
// of them, and the ids of the shots that took a rig (their pictures are taken again).
export function kitToRigs(S, common) {
  const out = { n: 0, joined: 0, added: 0, ids: [] }, used = new Set();
  for (const pr of S.props.filter((x) => x && x.pos && kitOf(x))) {
    const kit = kitOf(pr), mount = new THREE.Vector3(...kit.at).applyAxisAngle(UP, rad(pr.rotY || 0)).add(V3(pr.pos));
    // who rode it: a free camera that travels with it, one it moves with, or one standing on its camera
    // (a camera that travels with someone else moves with them, not on the kit, so it stays as it is)
    const free = S.shots.filter((s) => s.rig && s.rig.type === 'free' && !used.has(s.id) && (!s.follow || s.follow.id === pr.id));
    let rider = free.find((s) => (s.follow && s.follow.id === pr.id) || (pr.link && pr.link.t === 'shot' && pr.link.id === s.id)) || null;
    if (!rider) { let best = 0.6; for (const s of free) { const d = evalShot(s, 0).pos.distanceTo(mount); if (d <= best) { best = d; rider = s; } } }
    const keys = rider && (rider.tracks.pos || []).length > 1 ? rider.tracks.pos : null;
    const r = rider ? kitRig(S, pr, kit, (keys ? keys.map((k) => k.t) : [0]).map((t) => evalShot(rider, t / rider.dur).pos), false) : null;
    // anything held on the kit lets go of it: a camera that stayed on it keeps the focus it had
    for (const s of S.shots) {
      if (s.focusOn === pr.id) { if (!keysOf(s, 'focus').length) s.base.focus = +evalShot(s, 0).focus.toFixed(2); delete s.focusOn; }
      if (s.follow && s.follow.id === pr.id) delete s.follow;
      if (s.aim && s.aim.prop === pr.id) delete s.aim.prop;
    }
    let shot, f0 = null;
    if (r) { // the camera goes onto the rig, with its own aim, lens and focus and their keys
      shot = rider; delete shot.base.pos; delete shot.tracks.pos; delete shot.follow;
      shot.rig = { type: kit.type, pos: r.pos, rotY: r.rotY, p: { ...rigParams(kit.type), ...r.p } };
      for (const [ch, vs] of Object.entries(r.ch)) {
        shot.base[ch] = +vs[0].toFixed(4);
        if (keys && vs.some((v) => Math.abs(v - vs[0]) > CH[ch].eps)) shot.tracks[ch] = keys.map((k, i) => ({ t: k.t, v: +vs[i].toFixed(4), e: k.e || 'auto' }));
      }
      tidyRig(shot); toLimits(shot);
      used.add(shot.id); out.ids.push(shot.id); out.joined++;
    } else { // a shot of its own, facing the way the kit's camera did, left out of the cut so the cut runs as it did
      const f = f0 = kitRig(S, pr, kit, [mount], true), base ={ pan: nearAngle(-((pr.rotY || 0) + (kit.face || 0)), 0), tilt: 0, lens: 32, focus: 4 };
      for (const [ch, vs] of Object.entries(f.ch)) base[ch] = +vs[0].toFixed(4);
      shot = makeShot({ ...common(kitName(S, pr, kit)), inCut: false, hidden: !!pr.hidden }, kit.type, { pos: f.pos, rotY: f.rotY, p: f.p, base });
      tidyRig(shot); toLimits(shot); S.shots.push(shot); out.added++;
    }
    // the kit goes; anyone who rode on it rides with the camera that took its place
    S.props = S.props.filter((x) => x !== pr && !(x.id && x.id === (r || f0 || {}).trackId)); /* a dolly on the old track draws that track itself, so the track item goes with the kit */
    // A link to a camera swings round as it pans, which a rig does not: it only does if it turned with this camera before.
    const turned = !!pr.link && pr.link.t === 'shot' && pr.link.id === shot.id && pr.link.turn !== false;
    for (const x of S.props) if (x.link && x.link.t === 'prop' && x.link.id === pr.id) { if (r) x.link = { ...x.link, t: 'shot', id: shot.id, ...(turned ? {} : { turn: false }) }; else delete x.link; }
    out.n++;
  }
  return out;
}

// ---------- quick moves ----------
// Named as a DP says them, with the other names in the tooltip. `top`: offered as a one-click chip in a shot with no keys yet.
// Which way a track runs past the camera: across the view (a tracking shot) or toward it (a push in).
const onTrackRig = (shot) => { const t = shot.rig.type; return t === 'dolly' || t === 'dollycurve' || (t === 'crane' && shot.rig.p.track > 0); };
// How far a Trinity rise (dir 1) or sink (-1) takes the lens: to a hand's width inside the top or bottom of its range over the
// floor below. null when it is there already, unless `any` asks for the way to that end wherever the lens is.
function trinityTo(shot, t, dir, any = false) {
  const at = evalShot(shot, t / shot.dur).pos, g = ext.floorBelow ? ext.floorBelow(at.x, at.z, at.y + 0.25) : null, f = g == null ? at.y - 1.5 : g;
  const dy = f + (dir > 0 ? TRINITY_H[1] - 0.1 : TRINITY_H[0] + 0.1) - at.y;
  return any || dir * dy > 0.15 ? dy : null;
}
function travelDir(shot, ch, t) { const c0 = channels(shot, t), c1 = { ...c0, [ch]: c0[ch] + 0.05 }; return rigPose(shot, c1).pos.sub(rigPose(shot, c0).pos).setY(0).normalize(); }
export function trackAcross(shot, t = 0) {
  if (!onTrackRig(shot)) return false;
  const pose = evalShot(shot, t / shot.dur), f = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat).setY(0);
  return f.lengthSq() < 1e-4 ? false : Math.abs(f.normalize().dot(travelDir(shot, 'travel', t))) < Math.SQRT1_2;
}
export function presetsFor(shot, t = 0) {
  const type = shot.rig.type, r = RIGS[type], out = [], drone = !!r.drone, p = shot.rig.p || {};
  const add = (id, name, unit, def, top = false, tip = '') => out.push({ id, name, unit, def, top, tip });
  if (type === 'steadicam' && p.mode === 'trinity') { // the Trinity's own moves first. The rise always starts low, so it is always there; the sink only while it can still go down
    const lo = trinityTo(shot, t, -1);
    add('trinUp', 'Rise from low to high, holding the subject', '', 0, true, 'The lens starts just off the floor and the Trinity lifts it to above head height in one move, the head tilting to keep the subject in frame');
    if (lo != null) add('trinDown', 'Sink from high to low, holding the subject', '', 0, true, 'The lens comes down to just off the floor in one move, still on the subject');
  }
  if (r.free && !r.mount) {
    add('dollyIn', drone ? 'Fly in' : 'Push in', 'm', drone ? 5 : 2, true, 'Dolly in: the camera travels toward what it looks at');
    add('dollyOut', drone ? 'Fly back' : 'Pull out', 'm', drone ? 5 : 2, true, 'Dolly out: the camera backs away');
    if (drone) {
      add('orbit', 'Orbit the subject', '°', 360, true, 'A full circle round what the lens is focused on, still looking at it');
      add('dronie', 'Dronie', 'm', 30, true, 'Flies back and up, holding the subject in frame');
      add('rocket', 'Rocket', 'm', 30, true, 'Climbs straight up, tilting down to hold the subject');
      add('pedUp', 'Climb', 'm', 3, true); add('pedDown', 'Descend', 'm', 3);
      add('truckL', 'Fly left', 'm', 5, false, 'Flies sideways, facing the same way: a fly-by'); add('truckR', 'Fly right', 'm', 5, false, 'Flies sideways, facing the same way: a fly-by');
    } else {
      add('truckL', 'Track left', 'm', 2, true, 'Crab or truck left, facing the same way'); add('truckR', 'Track right', 'm', 2, true, 'Crab or truck right, facing the same way');
      add('arcL', 'Arc left round the subject', '°', 45, true, 'Travels round what the lens is focused on, still looking at it'); add('arcR', 'Arc right round the subject', '°', 45);
      add('pedUp', 'Boom up', 'm', 0.5, false, 'Pedestal up: the lens rises, the head stays level'); add('pedDown', 'Boom down', 'm', 0.5, false, 'Pedestal down');
    }
    add('craneUp', 'Rise, holding the subject', 'm', drone ? 6 : 0.6, false, 'The lens rises and tilts down to keep the subject in frame');
    if (!drone) { add('dzIn', 'Dolly zoom, push in', 'm', 1.5, false, 'Vertigo or zolly: push in while zooming out, so the subject stays the same size and the background stretches'); add('dzOut', 'Dolly zoom, pull out', 'm', 1.5, false, 'Pull out while zooming in: the background closes in behind the subject'); }
  }
  if (type === 'cable') { add('runBy', 'Run down the line', 'm', 10, true); add('runBack', 'Run back up the line', 'm', 10, true); }
  if (type === 'arm') { add('swingL', 'Swing left', '°', 60, true); add('swingR', 'Swing right', '°', 60, true); add('liftUp', 'Lift', '°', 30, true); add('liftDown', 'Lower', '°', 30); if (chan(shot, 'reach', t) < limits(shot, 'reach')[1] - 0.05) add('reachOut', 'Extend', 'm', 0.8, true); if (chan(shot, 'reach', t) > limits(shot, 'reach')[0] + 0.05) add('reachIn', 'Retract', 'm', 0.8); if (shot.rig.p.track > 0) add('travelBy', 'Travel along the track', 'm', 2, true); }
  if (type === 'slider') { add('slideEnd', 'Slide to the far end', '', 0, true); add('parallax', 'Parallax slide, holding the subject', '', 0, true, 'Slides the whole rail while the head pans to keep the subject still in the frame'); }
  if (type === 'dolly' || type === 'dollycurve') {
    const across = trackAcross(shot, t);
    if (across) { add('trkL', 'Track left', 'm', 2, true, 'The dolly runs along the track to the left of frame'); add('trkR', 'Track right', 'm', 2, true, 'The dolly runs along the track to the right of frame'); }
    else { add('trkIn', 'Push in', 'm', 2, true, 'Dolly in along the track'); add('trkOut', 'Pull out', 'm', 2, true, 'Dolly out along the track'); }
    if (p.model !== 'doorway') { add('boomUp', 'Boom up', 'm', 0.5, true); add('boomDown', 'Boom down', 'm', 0.5); } // a doorway dolly has no boom
    if (!across) { add('dzIn', 'Dolly zoom, push in', 'm', 1.5, true, 'Vertigo or zolly: push in while zooming out, so the subject stays the same size'); add('dzOut', 'Dolly zoom, pull out', 'm', 1.5, false, 'Pull out while zooming in'); }
  }
  if (type === 'crane' && p.track > 0) { // on track: the whole crane travels as well
    if (trackAcross(shot, t)) { add('trkL', 'Track left', 'm', 2, true, 'The crane runs along its track to the left of frame'); add('trkR', 'Track right', 'm', 2, true, 'The crane runs along its track to the right of frame'); }
    else { add('trkIn', 'Travel in', 'm', 2, true, 'The crane runs along its track toward the subject'); add('trkOut', 'Travel out', 'm', 2, false, 'The crane runs back along its track'); }
  }
  if (type === 'spidercam') {
    add('spIn', 'Fly in', 'm', 5, true, 'Flies toward what it looks at, at the same height'); add('spOut', 'Fly back', 'm', 5, true, 'Flies back away from what it looks at');
    add('spUp', 'Rise, holding the subject', 'm', 3, true, 'Climbs on its cables and tilts down to keep the subject in frame'); add('spDown', 'Descend, holding the subject', 'm', 3, true);
    add('spL', 'Fly left', 'm', 5, true, 'Flies sideways, facing the same way'); add('spR', 'Fly right', 'm', 5, false, 'Flies sideways, facing the same way');
    add('spOver', 'Fly over the subject', '', 0, true, 'Passes over what the lens is focused on and on to the far side, facing the same way');
  }
  if (type === 'jib' || type === 'crane') {
    add('armUp', 'Crane up, holding the subject', 'm', type === 'crane' ? 2 : 1, true, 'The arm lifts the lens and the head tilts to keep the subject in frame');
    add('armDown', 'Crane down, holding the subject', 'm', type === 'crane' ? 2 : 1, true);
    if (type === 'crane') { // only the way the arm can still go
      const [a, b] = limits(shot, 'reach'), v = chan(shot, 'reach', t);
      if (v < b - 0.05) add('teleOut', 'Telescope out, holding the subject', 'm', 2, true, 'The arm extends and the head keeps the subject in frame');
      if (v > a + 0.05) add('teleIn', 'Telescope in, holding the subject', 'm', 2, v >= b - 0.05);
    }
    add('swingL', 'Swing the arm left', '°', 40, true); add('swingR', 'Swing the arm right', '°', 40);
  }
  if (shot.aim.mode !== 'target') {
    add('panL', 'Pan left', '°', 30, true); add('panR', 'Pan right', '°', 30, type === 'tripod' || r.mount); add('tiltUp', 'Tilt up', '°', 15, type === 'tripod'); add('tiltDown', 'Tilt down', '°', 15);
    add('whipL', 'Whip pan left', '°', 90, type === 'tripod', 'A pan so fast it blurs, a third of a second'); add('whipR', 'Whip pan right', '°', 90, false, 'A pan so fast it blurs, a third of a second');
  }
  if (canRoll(shot) && !r.free) { add('rollL', 'Roll left', '°', 15, false, 'The head rolls the camera over to the left: a Dutch angle that grows'); add('rollR', 'Roll right', '°', 15, false, 'The head rolls the camera over to the right'); } // a remote head, a moco wrist, a cable camera's head
  add('zoomIn', 'Zoom in', '×', 2, true, 'Zooms to a longer lens over the rest of the shot'); add('zoomOut', 'Zoom out', '×', 2, false, 'Zooms to a wider lens over the rest of the shot');
  add('crash', 'Crash zoom in', '×', 3, false, 'A snap zoom in a quarter of a second');
  if (!shot.focusOn) add('rack', 'Rack focus to', 'm', 2, false, 'Pulls focus to this distance over the rest of the shot'); // focus held on a person ignores focus keys
  return out;
}
// Keys the start where the playhead is and the result at the end of the shot.
export function applyPreset(shot, id, amount, t0) {
  const t1 = shot.dur;
  if (t0 > t1 - 0.25) t0 = 0;
  const K = (ch, v, t = t1) => { if (keyAt(shot, ch, t0) < 0) setKey(shot, ch, t0, chan(shot, ch, t0)); setKey(shot, ch, t, v); };
  const by = (ch, d) => K(ch, chan(shot, ch, t0) + d);
  // A camera that travels with someone keys its position before the carry, so the move is worked out there too.
  const pose = evalShot(shot, t0 / shot.dur), un = (v) => (shot.follow && RIGS[shot.rig.type].free && ext.uncarry && ext.uncarry(shot, t0, v)) || null;
  const pos = (un(pose.pos) || { pos: pose.pos }).pos.clone();
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quat);
  const fh = f.clone().setY(0); if (fh.lengthSq() < 1e-4) fh.set(0, 0, -1); fh.normalize();
  const rt = new THREE.Vector3(1, 0, 0).applyQuaternion(pose.quat).setY(0).normalize();
  const pw = pose.pos.clone().addScaledVector(f, pose.focus), pivot = (un(pw) || { pos: pw }).pos.clone();
  const P3 = (v, t) => K('pos', v.toArray(), t);
  // After the rig's own channels are keyed: pan and tilt keyed through the move so the subject (what the lens is focused on) stays in frame.
  const N = 6, tt = (i) => t0 + ((t1 - t0) * i) / N;
  const hold = (from = 1) => { // from 0 when the move also puts the camera somewhere else at the playhead
    if (shot.aim.mode === 'target') return; // the aim already holds it
    let prev = pose.c.pan;
    for (let i = from; i <= N; i++) {
      const t = tt(i), at = rigPose(shot, channels(shot, t)).pos, d = pivot.clone().sub(at);
      prev = nearAngle(deg(Math.atan2(d.x, -d.z)), prev); K('pan', prev, t); K('tilt', clamp(deg(Math.atan2(d.y, Math.hypot(d.x, d.z))), -89, 89), t);
    }
  };
  const snap = (ch, v, secs) => { const tw = Math.min(t1, t0 + secs); K(ch, v, tw); const i = keyAt(shot, ch, t0); if (i >= 0) shot.tracks[ch][i].e = 'linear'; }; // whip and crash: constant speed, then hold
  const along = (ch, want) => Math.sign(travelDir(shot, ch, t0).dot(want)) || 1; // which way along a track or rail goes toward `want`
  // an arm whose lens is already as low as the floor lets it go: the move is refused before anything is keyed
  const floorStops = (ch, v) => { const v0 = chan(shot, ch, t0); return !!FLOOR_RIGS[shot.rig.type] && Math.abs(v - v0) > 0.05 && Math.abs(floorFit(shot, ch, clamp(v, ...limits(shot, ch)), t1) - v0) < 0.05; };
  switch (id) {
    case 'dollyIn': P3(pos.addScaledVector(fh, amount)); break;
    case 'dollyOut': P3(pos.addScaledVector(fh, -amount)); break;
    case 'truckL': P3(pos.addScaledVector(rt, -amount)); break;
    case 'truckR': P3(pos.addScaledVector(rt, amount)); break;
    case 'pedUp': P3(pos.addScaledVector(UP, amount)); break;
    case 'pedDown': P3(pos.addScaledVector(UP, -amount)); break;
    case 'arcL': case 'arcR': { // camera travels around the point it is focused on, and keeps facing it
      const sign = id === 'arcL' ? -1 : 1, steps = Math.max(1, Math.ceil(Math.abs(amount) / 15)), pan0 = pose.c.pan;
      for (let i = 1; i <= steps; i++) {
        const a = (sign * amount * i) / steps, t = t0 + ((t1 - t0) * i) / steps;
        P3(pos.clone().sub(pivot).applyAxisAngle(UP, rad(a)).add(pivot), t);
        if (shot.aim.mode !== 'target') K('pan', pan0 - a, t);
      }
      break;
    }
    case 'craneUp': P3(pos.clone().addScaledVector(UP, amount)); hold(); break;
    case 'trinDown': { const dy = trinityTo(shot, t0, -1); if (dy == null) return null; P3(pos.clone().addScaledVector(UP, dy)); hold(); break; }
    case 'trinUp': { // the low-to-high move a Trinity is booked for: from just off the floor at the playhead, wherever the lens was, to above head height
      const lo = trinityTo(shot, t0, -1, true), hi = trinityTo(shot, t0, 1, true);
      P3(pos.clone().addScaledVector(UP, lo), t0); P3(pos.clone().addScaledVector(UP, hi)); hold(0); break;
    }
    case 'spIn': case 'spOut': case 'spL': case 'spR': case 'spUp': case 'spDown': case 'spOver': { // a Spidercam: a move in the world, worked back into its across, along and height
      const d = id === 'spIn' ? fh.clone().multiplyScalar(amount) : id === 'spOut' ? fh.clone().multiplyScalar(-amount) : id === 'spL' ? rt.clone().multiplyScalar(-amount) : id === 'spR' ? rt.clone().multiplyScalar(amount)
        : id === 'spUp' ? UP.clone().multiplyScalar(amount) : id === 'spDown' ? UP.clone().multiplyScalar(-amount) : pivot.clone().sub(pos).setY(0).multiplyScalar(2); // over: as far past the subject as it is short of them
      if (d.lengthSq() < 0.09) return null;
      const l = d.clone().applyAxisAngle(UP, -rad(shot.rig.rotY));
      if (Math.abs(l.x) > 1e-4) by('cx', l.x); if (Math.abs(l.z) > 1e-4) by('cz', l.z); if (Math.abs(d.y) > 1e-4) by('cy', d.y);
      if (id === 'spUp' || id === 'spDown') hold();
      break;
    }
    case 'orbit': { // a full circle: one key every 15°, at an even speed
      const steps = Math.max(2, Math.ceil(Math.abs(amount) / 15)), pan0 = pose.c.pan;
      for (let i = 1; i <= steps; i++) {
        const a = (amount * i) / steps, t = t0 + ((t1 - t0) * i) / steps;
        P3(pos.clone().sub(pivot).applyAxisAngle(UP, rad(a)).add(pivot), t);
        if (shot.aim.mode !== 'target') K('pan', pan0 - a, t);
      }
      for (const ch of ['pos', 'pan']) for (const k of shot.tracks[ch] || []) if (k.t >= t0 - 1e-6) k.e = 'linear';
      break;
    }
    case 'dronie': P3(pos.clone().addScaledVector(fh, -amount).addScaledVector(UP, amount * 0.5)); hold(); break;
    case 'rocket': P3(pos.clone().addScaledVector(UP, amount)); hold(); break;
    case 'dzIn': case 'dzOut': { // the lens follows the distance, so the subject keeps its size
      const into = id === 'dzIn' ? 1 : -1, d0 = Math.max(0.3, pose.focus), amt = into > 0 ? Math.min(amount, d0 - 0.4) : amount, lens0 = pose.c.lens;
      if (amt <= 0.05) return null; // too close to the subject: nothing to push
      if (RIGS[shot.rig.type].free) P3(pos.clone().addScaledVector(f, into * amt)); // along the line to the subject, even looking down a stairwell
      else { const ch = shot.rig.type === 'slider' ? 'slide' : 'travel'; by(ch, along(ch, fh) * into * amt); }
      for (let i = 1; i <= N; i++) { const t = tt(i), d = rigPose(shot, channels(shot, t)).pos.distanceTo(pivot); K('lens', clamp((lens0 * d) / d0, 8, 400), t); if (!shot.focusOn) K('focus', clamp(d, 0.25, 500), t); }
      hold();
      break;
    }
    case 'parallax': { const [a, b] = limits(shot, 'slide'), v = pose.c.slide; K('slide', Math.abs(b - v) >= Math.abs(a - v) ? b : a); hold(); break; }
    case 'trkIn': by('travel', along('travel', fh) * amount); break;
    case 'trkOut': by('travel', -along('travel', fh) * amount); break;
    case 'trkL': by('travel', -along('travel', rt) * amount); break;
    case 'trkR': by('travel', along('travel', rt) * amount); break;
    case 'armUp': case 'armDown': { // amount: metres of lens rise; the arm's lift is what gives it
      const reach = shot.rig.type === 'crane' ? pose.c.reach : shot.rig.p.reach, s0 = Math.sin(rad(pose.c.lift)), s1 = clamp(s0 + ((id === 'armUp' ? 1 : -1) * amount) / Math.max(0.5, reach), -1, 1);
      if (floorStops('lift', deg(Math.asin(s1)))) return null;
      K('lift', deg(Math.asin(s1))); hold(); break;
    }
    case 'teleOut': if (floorStops('reach', chan(shot, 'reach', t0) + amount)) return null; by('reach', amount); hold(); break;
    case 'teleIn': by('reach', -amount); hold(); break;
    case 'whipL': snap('pan', pose.c.pan - amount, 0.33); break;
    case 'whipR': snap('pan', pose.c.pan + amount, 0.33); break;
    case 'zoomIn': K('lens', clamp(pose.c.lens * Math.max(1, amount), 8, 400)); break;
    case 'zoomOut': K('lens', clamp(pose.c.lens / Math.max(1, amount), 8, 400)); break;
    case 'crash': snap('lens', clamp(pose.c.lens * Math.max(1, amount), 8, 400), 0.25); break;
    case 'slideEnd': { const [a, b] = limits(shot, 'slide'), v = pose.c.slide; K('slide', Math.abs(b - v) >= Math.abs(a - v) ? b : a); break; }
    case 'runBy': by('run', amount); break;
    case 'runBack': by('run', -amount); break;
    case 'travelBy': by('travel', -amount); break;
    case 'travelBack': by('travel', amount); break;
    case 'boomUp': by('boom', amount); break;
    case 'boomDown': by('boom', -amount); break;
    case 'swingL': by('swing', amount); break;
    case 'swingR': by('swing', -amount); break;
    case 'liftUp': by('lift', amount); break;
    case 'liftDown': if (floorStops('lift', chan(shot, 'lift', t0) - amount)) return null; by('lift', -amount); break;
    case 'reachOut': if (floorStops('reach', chan(shot, 'reach', t0) + amount)) return null; by('reach', amount); break;
    case 'reachIn': by('reach', -amount); break;
    case 'rollL': by('roll', amount); break;
    case 'rollR': by('roll', -amount); break;
    case 'panL': by('pan', -amount); break;
    case 'panR': by('pan', amount); break;
    case 'tiltUp': by('tilt', amount); break;
    case 'tiltDown': by('tilt', -amount); break;
    case 'zoom': K('lens', amount); break;
    case 'rack': K('focus', amount); break;
  }
  return t0;
}

// ---------- the rig as a real-size model, moved by the same numbers as the camera ----------
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// A bar whose ends are set every frame: one unit long down its Z, so it is aimed and stretched between two points.
function strut(th, mat) { const g = new THREE.Group(); g.add(box(th, th, 1, mat, 0, 0, 0.5)); return g; }
function spanTo(s, a, b) { s.position.copy(a); s.lookAt(b); s.scale.z = Math.max(1e-3, a.distanceTo(b)); }
// A tower for a cable camera: a mast on a base plate with three guy wires.
function tower(hh) { const g = new THREE.Group(); g.add(cyl(0.05, hh + 0.4, MAT.steel, 0, (hh + 0.4) / 2, 0), box(0.9, 0.06, 0.9, MAT.dark, 0, 0.03, 0)); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; g.add(bar(V(0, hh * 0.7, 0), V(Math.cos(a) * hh * 0.35, 0.02, Math.sin(a) * hh * 0.35), 0.012, MAT.steel)); } return g; }
// A Spidercam tower: a square truss mast on a ballast base, with the pulley its cable runs over at the top, 20 cm over the
// tower height. Sizes are approximate: in a stadium the cables run from the roof instead.
function mast(hh) { const g = new THREE.Group(); g.add(box(1.1, 0.2, 1.1, MAT.dark, 0, 0.1, 0), box(0.3, hh, 0.3, MAT.steel, 0, hh / 2, 0), box(0.4, 0.1, 0.4, MAT.dark, 0, hh + 0.05, 0), cyl(0.12, 0.08, MAT.black, 0, hh + 0.2, 0).rotateX(Math.PI / 2)); return g; }
// Tripod legs `h` tall to the top casting, with a head on top: for a tripod standing on something, such as a doorway dolly.
function legs(h) { const g = new THREE.Group(), foot = Math.min(0.32, 0.14 + h * 0.22); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + Math.PI / 6; g.add(bar(V(0, h, 0), V(Math.cos(a) * foot, 0.02, Math.sin(a) * foot), 0.02, MAT.dark)); } g.add(cyl(0.07, 0.1, MAT.black, 0, h + 0.04, 0)); return g; }
function dollyChassis(model) {
  const s = DOLLIES[model] || DOLLIES.fisher10, g = new THREE.Group();
  if (model === 'doorway') { // a flat platform on four soft wheels with a push bar; the rig stands a tripod on it
    const deck = 0.2;
    g.add(box(s.W, 0.04, s.L, MAT.wood, 0, deck, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.1, 0.07, MAT.rubber, sx * (s.W / 2 - 0.05), 0.1, sz * (s.L / 2 - 0.13)).rotateZ(Math.PI / 2));
    g.add(bar(V(-s.W / 2 + 0.06, deck, s.L / 2), V(-s.W / 2 + 0.06, s.post, s.L / 2 + 0.14), 0.015, MAT.steel), bar(V(s.W / 2 - 0.06, deck, s.L / 2), V(s.W / 2 - 0.06, s.post, s.L / 2 + 0.14), 0.015, MAT.steel), bar(V(-s.W / 2 + 0.06, s.post, s.L / 2 + 0.14), V(s.W / 2 - 0.06, s.post, s.L / 2 + 0.14), 0.015, MAT.steel));
    g.userData.deck = deck + 0.02;
    return g;
  }
  const agito = model === 'agito', deck = agito ? 0.16 : 0.3, wr = agito ? 0.06 : 0.085; // an Agito is low, on small wheels
  g.add(box(s.W - 0.1, agito ? 0.12 : 0.2, s.L - 0.12, MAT.dark, 0, deck, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(wr, 0.07, MAT.rubber, sx * (s.W / 2 - 0.035), wr, sz * (s.L / 2 - 0.1)).rotateZ(Math.PI / 2));
  if (agito) g.add(box(0.36, 0.1, 0.24, MAT.black, 0, deck + 0.11, s.L / 2 - 0.2)); // drive and batteries: nobody rides it
  else {
    g.add(bar(V(-s.W / 2 + 0.08, deck, s.L / 2 - 0.03), V(-s.W / 2 + 0.08, s.post, s.L / 2 + 0.04), 0.015, MAT.steel), bar(V(s.W / 2 - 0.08, deck, s.L / 2 - 0.03), V(s.W / 2 - 0.08, s.post, s.L / 2 + 0.04), 0.015, MAT.steel), bar(V(-s.W / 2 + 0.08, s.post, s.L / 2 + 0.04), V(s.W / 2 - 0.08, s.post, s.L / 2 + 0.04), 0.015, MAT.steel));
    g.add(box(0.3, 0.05, 0.3, MAT.black, s.W / 2 - 0.05, deck + 0.45, 0.25), cyl(0.02, 0.45, MAT.steel, s.W / 2 - 0.05, deck + 0.22, 0.25));
  }
  const col = cyl(0.05, 1, MAT.steel, 0, 0, 0); col.userData.col = true; g.add(col);
  g.userData.deck = deck + (agito ? 0.06 : 0.1);
  return g;
}
export const rigSig = (shot) => shot.rig.type + JSON.stringify(shot.rig.p);
export function buildRig(shot) {
  const r = shot.rig, p = r.p, type = r.type;
  const root = new THREE.Group(), baseG = new THREE.Group(), camPivot = new THREE.Group();
  const cb = cameraBlock(); cb.position.y = -0.09; camPivot.add(cb);
  if (rollHead(shot)) { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.016, 6, 28), MAT.steel); ring.position.z = 0.02; camPivot.add(ring); } // the roll axis, round the lens
  root.add(baseG, camPivot);
  let move = () => {};
  if (type === 'tripod') {
    const h = p.height, foot = 0.22 + h * 0.32;
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + Math.PI / 6; baseG.add(bar(new THREE.Vector3(0, h - 0.2, 0), new THREE.Vector3(Math.cos(a) * foot, 0.02, Math.sin(a) * foot), 0.022, MAT.dark)); }
    baseG.add(cyl(0.07, 0.1, MAT.black, 0, h - 0.15, 0));
  } else if (type === 'slider') {
    const h = p.height;
    for (const sz of [-1, 1]) { const s = stand(Math.max(0.15, h - 0.2), 0.4, MAT.dark); s.position.z = sz * (p.length / 2 - 0.08); baseG.add(s); }
    baseG.add(box(0.2, 0.05, p.length, MAT.steel, 0, h - 0.17, 0));
    const car = box(0.18, 0.07, 0.22, MAT.black, 0, h - 0.12, 0); baseG.add(car);
    move = (pose) => { car.position.z = pose.c.slide; };
  } else if (type === 'dolly' || type === 'dollycurve') {
    const gauge = p.gauge || GAUGE_STD, floor = onFloor(p), lift = floor ? 0 : 0.08; // on track the wheels ride the rails
    if (!floor) baseG.add(type === 'dolly' ? trackStraight({ length: p.length, gauge }) : trackCurved({ diameter: p.diameter, arc: p.arc, gauge }));
    const ch = dollyChassis(p.model); root.add(ch);
    const col = ch.children.find((o) => o.userData.col);
    if (p.model === 'doorway') { const tri = legs(Math.max(0.12, p.height - 0.2 - lift - ch.userData.deck)); tri.position.set(0, ch.userData.deck, 0); ch.add(tri); }
    move = (pose) => {
      ch.position.copy(pose.rp.chassis); ch.position.y += lift; ch.rotation.y = pose.rp.heading;
      if (col) { const len = Math.max(0.05, pose.c.boom - lift + 0.08 - (p.head == null ? 0 : HEAD_OFF[p.head] ?? HEAD_OFF.up) - ch.userData.deck + 0.04); col.scale.y = len; col.position.y = ch.userData.deck + len / 2; } // up to the camera plate
    };
  } else if (type === 'jib' || type === 'crane') {
    const tele = type === 'crane', th = tele ? 0.3 : 0.09, onTrack = tele && p.track > 0, G = p.gauge || GAUGE_STD;
    const carriage = new THREE.Group(); // a crane's base, which travels when it is on track
    if (tele) {
      carriage.add(box(1.3, 0.45, 2.3, MAT.dark, 0, 0.42, 0)); carriage.add(cyl(0.16, p.column - 0.6, MAT.steel, 0, 0.6 + (p.column - 0.6) / 2, 0)); root.add(carriage);
      // on its own tyres, or on track wheels that sit on the rails (rail tops are 8 cm up, where the base is lifted to)
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) carriage.add(onTrack ? cyl(0.12, 0.09, MAT.steel, sx * G / 2, 0.12, sz * 0.9).rotateZ(Math.PI / 2) : cyl(0.2, 0.16, MAT.rubber, sx * 0.62, 0.2, sz * 0.9).rotateZ(Math.PI / 2));
    } else baseG.add(stand(p.column, 0.85, MAT.dark), cyl(0.05, p.column, MAT.dark, 0, p.column / 2, 0));
    if (onTrack) baseG.add(trackStraight({ length: p.track, gauge: G, heavy: true }));
    const arm = new THREE.Group(); arm.rotation.order = 'YXZ'; root.add(arm);
    // A telescopic arm is drawn as the sections it is made of, so it reads from across the set: a fixed outer section from the
    // pivot, a middle one and the tip section, each narrower, sliding out as it telescopes. A jib is one thin arm.
    const sect = (w) => { const g = new THREE.Group(); g.add(box(w, w, 1, MAT.steel, 0, 0, -0.5)); arm.add(g); return g; };
    const front = sect(tele ? 0.16 : th), mid = tele ? sect(0.23) : null, outer = tele ? sect(th) : null, rmin = tele ? limits(shot, 'reach')[0] || 2 : 0;
    const tail = tele ? (CRANES[p.model] ? CRANES[p.model].tail : 2.0) : Math.min(1.8, 0.6 + (p.reach || 3) * 0.22);
    arm.add(box(th, th, tail, MAT.steel, 0, 0, tail / 2), tele ? box(0.55, 0.55, 0.7, MAT.black, 0, -0.06, tail - 0.35) : box(0.35, 0.35, 0.4, MAT.black, 0, -0.05, tail - 0.2)); // counterweight
    if (tele) arm.add(box(0.42, 0.45, 0.6, MAT.dark, 0, 0, 0)); // the pivot the arm tilts on, on top of the column
    const over = p.head === 'over', hd = tele ? (over ? [0.3, 0.12, 0.3, 0.1] : [0.3, 0.34, 0.3, -0.22]) : [0.24, 0.3, 0.1, over ? 0.12 : -0.2]; // the head between arm and camera: size, and height off the arm's tip
    const head = box(hd[0], hd[1], hd[2], MAT.black, 0, 0, 0); root.add(head);
    move = (pose, hideCam) => {
      if (tele) { carriage.position.copy(pose.rp.chassis); carriage.position.y += onTrack ? 0.08 : 0; carriage.rotation.y = pose.rp.heading; }
      const R = pose.rp.reach; arm.position.copy(pose.rp.pivot); arm.rotation.set(pose.rp.lf, pose.rp.sw, 0); front.scale.z = R;
      if (tele) { const s0 = Math.min(rmin, R) * 0.95; outer.scale.z = s0; mid.scale.z = s0 + (R - s0) * 0.55; } // never past the tip, even for an older project's shorter arm
      head.position.copy(pose.rp.tip); head.position.y += hd[3]; head.visible = !hideCam;
    };
  } else if (type === 'spidercam') { // four towers at the corners, a cable from each top to the flying dolly the camera hangs under
    const W = p.width / 2, Lh = p.length / 2, tops = [[-W, -Lh], [W, -Lh], [W, Lh], [-W, Lh]].map(([x, z]) => { const tw = mast(p.towers); tw.position.set(x, 0, z); tw.userData.part = 'tower'; baseG.add(tw); return V(x, p.towers + 0.2, z); });
    const fly = new THREE.Group(); fly.add(box(0.7, 0.22, 0.7, MAT.dark, 0, 0, 0), cyl(0.035, 0.4, MAT.steel, 0, -0.3, 0)); fly.userData.part = 'fly'; root.add(fly);
    // the parts are named so the Library card (thumbs.js) can draw them bolder than real size
    const lines = tops.map(() => { const s = strut(0.02, MAT.black); s.userData.part = 'cable'; root.add(s); return s; }), w = V(0, 0, 0);
    camPivot.userData.part = 'cam';
    move = (pose, hideCam) => {
      fly.position.copy(pose.rp.dolly); fly.rotation.y = rad(r.rotY); fly.visible = !hideCam;
      tops.forEach((t, i) => { w.copy(t).applyAxisAngle(UP, rad(r.rotY)).add(V3(r.pos)); spanTo(lines[i], w, pose.rp.dolly); });
    };
  } else if (type === 'mount' && MOUNTS[p.kind]) { // the mount's hardware round the camera; older mounts without a kind draw none
    const gear = new THREE.Group(); root.add(gear);
    const sd = p.side || 1, k = p.kind;
    if (k === 'hood') { gear.add(box(0.4, 0.03, 0.34, MAT.dark, 0, -0.27, 0), cyl(0.05, 0.12, MAT.black, 0, -0.19, 0)); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; gear.add(cyl(0.08, 0.04, MAT.rubber, Math.cos(a) * 0.22, -0.3, Math.sin(a) * 0.22)); } } // hi-hat on a plate of suction cups
    if (k === 'suction') { gear.add(bar(V(0, -0.15, 0), V(sd * 0.42, -0.15, 0), 0.02, MAT.steel), bar(V(sd * 0.42, -0.15, -0.22), V(sd * 0.42, -0.15, 0.22), 0.02, MAT.steel)); for (const z of [-0.22, 0.22]) gear.add(cyl(0.08, 0.04, MAT.rubber, sd * 0.46, -0.15, z).rotateZ(Math.PI / 2)); } // speed rail out to cups on the panel
    if (k === 'door') gear.add(bar(V(0, -0.15, 0), V(0, -0.15, -0.38), 0.02, MAT.steel), bar(V(0, -0.15, -0.38), V(0, -0.42, -0.42), 0.02, MAT.steel), box(0.5, 0.05, 0.07, MAT.dark, 0, -0.44, -0.44)); // an arm out from the window frame
    const deck = new THREE.Group(), riser = cyl(0.05, 1, MAT.steel, 0, 0, 0);
    if (k === 'lowloader') { deck.add(box(2.2, 0.08, 1.8, MAT.dark, 0, 0, 0.75)); for (const x of [-1.05, 1.05]) deck.add(bar(V(x, 0, -0.1), V(x, 1, -0.1), 0.02, MAT.steel), bar(V(x, 1, -0.1), V(x, 1, 1.6), 0.02, MAT.steel)); gear.add(deck, riser); } // the camera car's platform, the camera at its back edge
    // camera car: the arm reaches 2.5 m back from the lens to a post on the roof of an estate car on the road below, which
    // points the way the vehicle drives (approximate sizes)
    const car = new THREE.Group(), body = box(1.9, 1, 4.6, MAT.dark, 0, 0, 2.5), post = cyl(0.09, 1, MAT.black, 0, 0, 2.5);
    if (k === 'arm') { car.rotation.y = rad(p.carYaw || 0); car.add(bar(V(0, 0, 0), V(0, 0, 2.5), 0.05, MAT.dark), body, post); gear.add(car); }
    let fkey = '', fy = 0;
    move = (pose, hideCam) => {
      gear.position.copy(pose.pos); gear.rotation.y = new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ').y; gear.visible = !hideCam;
      if (k !== 'lowloader' && k !== 'arm') return;
      const key = `${pose.pos.x.toFixed(2)},${pose.pos.y.toFixed(2)},${pose.pos.z.toFixed(2)}`;
      if (key !== fkey) { fkey = key; const g = ext.floorBelow ? ext.floorBelow(pose.pos.x, pose.pos.z, pose.pos.y + 0.25) : null; fy = g != null && pose.pos.y - g < 4 ? g : pose.pos.y - 1.6; }
      if (k === 'arm') { const lo = fy + 0.3 - pose.pos.y, top = Math.max(lo + 0.3, Math.min(-0.3, lo + 1.2)); body.scale.y = top - lo; body.position.y = (top + lo) / 2; post.scale.y = Math.max(0.01, -top); post.position.y = top / 2; return; } // the body from 30 cm off the road
      const dy = Math.min(-0.3, fy + 0.6 - pose.pos.y); deck.position.y = dy; riser.scale.y = -dy - 0.12; riser.position.y = (dy - 0.12) / 2; // a bed about 60 cm off the road (approximate)
    };
  } else if (type === 'cable') {
    const tb = tower(p.hB); tb.position.z = -p.span; baseG.add(tower(p.hA), tb);
    const N = 16, pts = []; for (let i = 0; i <= N; i++) { const u = i / N; pts.push(new THREE.Vector3(0, p.hA + (p.hB - p.hA) * u - 4 * p.span * 0.02 * u * (1 - u), -p.span * u)); }
    for (let i = 0; i < N; i++) baseG.add(bar(pts[i], pts[i + 1], 0.008, MAT.black));
    const trolley = new THREE.Group(); trolley.add(box(0.28, 0.1, 0.5, MAT.dark, 0, 0, 0), cyl(0.012, 0.42, MAT.steel, 0, -0.26, 0)); root.add(trolley);
    move = (pose, hideCam) => { trolley.position.copy(pose.rp.line); trolley.rotation.y = rad(r.rotY); trolley.visible = !hideCam; };
  } else if (type === 'arm') {
    if (p.track > 0) baseG.add(trackStraight({ length: p.track + 1.2 }));
    const ped = new THREE.Group(); ped.add(box(0.74, 0.62, 0.74, MAT.dark, 0, 0.41, 0), cyl(0.2, 0.3, MAT.steel, 0, 0.86, 0)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) ped.add(cyl(0.07, 0.06, MAT.rubber, sx * 0.37, 0.07, sz * 0.3).rotateZ(Math.PI / 2)); root.add(ped);
    const bone = (th) => { const g = new THREE.Group(); g.add(box(th, th, 1, MAT.orange, 0, 0, 0.5)); return g; };
    const upper = bone(0.16), fore = bone(0.12), elbow = cyl(0.1, 0.2, MAT.black, 0, 0, 0).rotateZ(Math.PI / 2), wrist = box(0.2, 0.2, 0.12, MAT.black, 0, 0, 0); root.add(upper, fore, elbow, wrist);
    const e = new THREE.Vector3(), mid = new THREE.Vector3(), side = new THREE.Vector3(), upv = new THREE.Vector3();
    move = (pose, hideCam) => {
      const a = pose.rp.pivot, b = pose.rp.tip, L1 = reachOf(p) * 0.52 + 0.05, d = Math.min(a.distanceTo(b), 2 * L1 - 0.001), hgt = Math.sqrt(Math.max(0, L1 * L1 - (d * d) / 4));
      mid.copy(a).lerp(b, 0.5); side.copy(b).sub(a).normalize(); upv.set(0, 1, 0).addScaledVector(side, -side.y).normalize(); // elbow rises in the plane of the arm
      e.copy(mid).addScaledVector(upv, hgt);
      ped.position.copy(pose.rp.chassis); ped.rotation.y = pose.rp.sw;
      upper.position.copy(a); upper.lookAt(e); upper.scale.z = a.distanceTo(e);
      fore.position.copy(e); fore.lookAt(b); fore.scale.z = e.distanceTo(b);
      elbow.position.copy(e); elbow.rotation.y = pose.rp.sw; wrist.position.copy(b); wrist.position.y += 0.02; wrist.visible = !hideCam;
    };
  } else if (RIGS[type].drone) {
    const S = (AIRCRAFT[p.size] || AIRCRAFT.mid).S, body = new THREE.Group();
    body.add(box(S * 0.42, S * 0.16, S * 0.6, MAT.dark, 0, S * 0.2, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const tip = new THREE.Vector3(sx * S * 0.5, S * 0.24, sz * S * 0.5); body.add(bar(new THREE.Vector3(0, S * 0.2, 0), tip, S * 0.03, MAT.black), cyl(S * 0.3, 0.012, MAT.glass, tip.x, tip.y + S * 0.06, tip.z, S * 0.3, 18), cyl(S * 0.03, S * 0.28, MAT.steel, tip.x * 0.8, S * 0.02, tip.z * 0.8)); }
    root.add(body); cb.scale.setScalar(S < 0.3 ? 0.45 : S < 1 ? 0.6 : 1);
    move = (pose, hideCam) => { body.position.copy(pose.pos); body.rotation.y = new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ').y; body.visible = !hideCam; };
  } else if (RIGS[type].op) {
    // Someone carries this camera. The operator is a real-size stand-in: they have to fit through the
    // door too, and they show up in any other camera that looks their way.
    const kind = RIGS[type].op, crew = { height: 1.78, build: 'regular', color: '#1c1d1f', pants: '#1c1d1f', skin: '#c99a77', hair: '#2a211c' };
    const up = buildProp({ kind: 'person', p: { ...crew, pose: 'stand' } }), low = buildProp({ kind: 'person', p: { ...crew, pose: 'crouch' } });
    const op = new THREE.Group(); op.add(up, low); root.add(op);
    const gear = new THREE.Group(); root.add(gear);
    const lowMode = type === 'steadicam' && p.mode === 'low', trin = type === 'steadicam' && p.mode === 'trinity', easy = type === 'handheld' && p.support === 'easyrig';
    let sleds = [];
    if (kind === 'sled') {
      // the post runs down from the camera in high mode, up from it in low mode. A Trinity has both and swaps as the lens passes waist height.
      const sledOf = (dir) => { const g = new THREE.Group(); g.add(cyl(0.02, 0.72, MAT.steel, 0, dir * 0.42, 0), box(0.16, 0.12, 0.26, MAT.black, 0, dir * 0.8, 0.04), box(0.2, 0.13, 0.03, MAT.glass, 0, dir * 0.62, -0.12), cyl(0.05, 0.07, MAT.dark, 0, dir * 0.36, 0)); gear.add(g); return g; };
      sleds = trin ? [sledOf(-1), sledOf(1)] : [sledOf(lowMode ? 1 : -1)];
      up.add(box(0.4, 0.42, 0.27, MAT.dark, 0, 1.22, 0)); // vest
    } else if (kind === 'ring') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.014, 6, 24), MAT.steel); ring.position.set(0, 0.02, 0.02); gear.add(ring);
      gear.add(bar(new THREE.Vector3(-0.24, 0.22, 0.02), new THREE.Vector3(0.24, 0.22, 0.02), 0.014, MAT.black), box(0.12, 0.1, 0.1, MAT.dark, 0, -0.2, 0.05));
    } else gear.add(box(0.1, 0.03, 0.2, MAT.black, 0.04, -0.12, 0.14), bar(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(-0.14, -0.26, -0.2), 0.012, MAT.steel), bar(new THREE.Vector3(0.1, -0.1, -0.1), new THREE.Vector3(0.14, -0.26, -0.2), 0.012, MAT.steel));
    const armBar = kind === 'sled' ? (() => { const g = new THREE.Group(); g.add(box(0.05, 0.05, 1, MAT.steel, 0, 0, 0.5)); root.add(g); return g; })() : null;
    const a0 = new THREE.Vector3(), a1 = new THREE.Vector3();
    // An Easyrig: a vest with a post up the back and an arm over the head; a line from its end carries the camera.
    let eArm = null, eLine = null;
    if (easy) { up.add(box(0.4, 0.42, 0.27, MAT.dark, 0, 1.22, 0), cyl(0.02, 0.8, MAT.steel, 0, 1.6, 0.2)); eArm = strut(0.03, MAT.steel); eLine = strut(0.008, MAT.black); root.add(eArm, eLine); }
    const e0 = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    let fkey = '', fy = 0;
    move = (pose, hideCam, tSec) => {
      const cy = new THREE.Euler().setFromQuaternion(pose.quat, 'YXZ').y, x = pose.pos.x, y = pose.pos.y, z = pose.pos.z;
      const k = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (k !== fkey) { fkey = k; const g = ext.floorBelow ? ext.floorBelow(x, z, y + 0.25) : null; fy = g != null && y - g < 2.7 && y - g > -0.3 ? g : y - RIGS[type].lens; }
      api.floorY = fy;
      const m = tSec != null ? motionAt(shot, tSec) : { s: 0, v: 0, hx: 0, hz: 0 };
      // walking, the operator faces where they are going and the camera turns on the rig; standing, they are behind the lens
      let face = cy;
      if (kind !== 'shoulder' && m.v > 0.15) { const w = clamp((m.v - 0.15) / 0.45, 0, 1), th = Math.atan2(-m.hx, -m.hz); let d = th - cy; d = Math.atan2(Math.sin(d), Math.cos(d)); face = cy + d * w; }
      const back = kind === 'shoulder' ? 0.2 : kind === 'ring' ? 0.5 : 0.55, sideways = kind === 'shoulder' ? -0.17 : kind === 'sled' ? -0.2 : 0;
      const fx = -Math.sin(face), fz = -Math.cos(face);
      op.position.set(x - fx * back + fz * -sideways, fy, z - fz * back - fx * -sideways); op.rotation.y = face;
      const lensH = y - fy, crouch = lensH < (kind === 'shoulder' ? 1.15 : 0.75) && !lowMode && !trin, lowNow = lowMode || (trin && lensH < 1.05); // a Trinity operator stays on their feet
      up.visible = !crouch; low.visible = crouch; op.visible = !hideCam; gear.visible = !hideCam;
      if (trin) { sleds[0].visible = !lowNow; sleds[1].visible = lowNow; }
      const run = m.v >= 2.4, H = 1.78, stride = (run ? 1.25 : 0.82) * H * clamp(0.75 + m.v * (run ? 0.09 : 0.2), 0.8, 1.5);
      animatePerson(up, m.v > 0.08 ? { phase: (m.s / stride) * Math.PI * 2, amt: clamp(m.v / 0.7, 0, 1), run } : null);
      const rg = up.userData.rig, reach = kind === 'shoulder' ? [1.25, 1.9] : [clamp(0.55 + (lensH - 0.9) * 0.7, 0.2, 1.5), 0.55];
      for (const arm of rg.arms) { arm.u.rotation.x = reach[0]; arm.f.rotation.x = reach[1]; }
      gear.position.copy(pose.pos); gear.rotation.y = cy;
      if (armBar) { a0.set(op.position.x + fz * -0.16, fy + 1.12, op.position.z - fx * -0.16); a1.set(x, y + (lowNow ? 0.36 : -0.36), z); armBar.position.copy(a0); armBar.lookAt(a1); armBar.scale.z = a0.distanceTo(a1); armBar.visible = !hideCam; }
      if (eArm) { // from the top of the post, over the head to above the camera, and the line down to it
        e0.set(0, 2.0, 0.2).applyAxisAngle(UP, face).add(op.position); e1.set(x, e0.y, z); e2.set(x, y + 0.12, z);
        spanTo(eArm, e0, e1); spanTo(eLine, e1, e2); eArm.visible = eLine.visible = !hideCam && !crouch;
      }
    };
  }
  const api = {
    group: root, sig: rigSig(shot), floorY: null,
    update(pose, hideCam, tSec) {
      baseG.position.fromArray(r.pos); baseG.rotation.y = rad(r.rotY);
      move(pose, hideCam, tSec);
      camPivot.position.copy(pose.pos); camPivot.quaternion.copy(pose.quat); camPivot.visible = !hideCam;
      root.updateMatrixWorld(true);
    },
  };
  return api;
}
// Legs for a lens height, as a grip names them: the lens sits about 0.3 m over the top casting.
const legsFor = (lh) => (lh <= 0.45 ? 'Hi-hat' : lh <= 0.65 ? 'Hi-hat on an apple box or low riser' : lh <= 1.15 ? 'Tripod, baby legs' : lh <= 1.85 ? 'Tripod, standard legs' : lh <= 2.1 ? 'Tripod, tall legs' : 'Tall legs on a riser, parallel or scaffold');
// A run of straight track: the usual 24.5 in track comes in 8 ft sections; wide track is named by its width.
const trackLine = (L, gauge) => (gauge > 0.75 ? `Wide straight track (880 mm), ${L.toFixed(1)} m` : `Straight track, ${L.toFixed(1)} m (${Math.ceil(L / 2.44)} × 8 ft sections)`);
const REMOTE = ', remote head (pan, tilt, roll)';
export function rigKit(shot) { // lines for the kit list; a shot that rolls on a head that cannot gets a Dutch head
  const lines = rigLines(shot);
  if (needsDutch(shot)) lines.push('Dutch head, to roll the camera');
  return lines;
}
function rigLines(shot) {
  const p = shot.rig.p, d = (x) => `${DOLLY_NAMES[x.model] || DOLLY_NAMES.fisher10}${x.model === 'doorway' ? '' : x.head === 'under' ? ', underslung head' : x.head === 'remote' ? REMOTE : ''}`;
  const over = p.head === 'over' ? ', overslung head' : p.head === 'remote' ? REMOTE : '';
  const floor = onFloor(p) ? `No track: ${p.model === 'agito' ? 'the Agito drives' : 'it rolls on its own wheels'} on the floor (a smooth floor, or lay boards)` : '';
  const door = p.model === 'doorway' ? [legsFor(p.height - 0.22 - (floor ? 0 : 0.08))] : []; // the tripod on its platform
  switch (shot.rig.type) {
    case 'tripod': return [legsFor(p.height)];
    case 'slider': return [`Slider, ${p.length.toFixed(1)} m`];
    case 'dolly': return [d(p), ...door, floor || (p.model !== 'doorway' && !keysOf(shot, 'travel').length && keysOf(shot, 'boom').length ? 'No track needed: the dolly stays put and the arm lifts' : trackLine(p.length, p.gauge))];
    case 'dollycurve': return [d(p), ...door, floor || `${p.gauge > 0.75 ? 'Wide curved track (880 mm)' : 'Curved track'}, ${(p.diameter / 0.3048).toFixed(0)} ft circle, ${p.arc}°${p.gauge > 0.75 ? '' : ` (about ${Math.max(1, Math.ceil((rad(p.arc) * p.diameter / 2) / 2.44))} × 8 ft curved sections)`}`];
    case 'jib': return [`Jib arm, ${p.reach.toFixed(1)} m reach${over}`];
    case 'crane': {
      const c = CRANES[p.model], fit = Object.values(CRANES).find((x) => x.max >= p.maxReach - 0.05), track = p.track > 0 ? [trackLine(p.track, p.gauge)] : [];
      return [c ? `${c.name}, ${c.min.toFixed(1)} to ${c.max.toFixed(1)} m arm${over}` : `Telescopic crane, ${p.maxReach.toFixed(1)} m reach${fit ? ` (${fit.name} or bigger)` : ''}${over}`, ...track];
    }
    case 'handheld': return [p.support === 'easyrig' ? 'Easyrig vest and support arm, with shoulder pad and handles' : 'Handheld kit: shoulder pad and handles'];
    case 'steadicam': return [p.mode === 'trinity' ? 'ARRI Trinity 2 with vest and arm' : `Steadicam with vest and arm${p.mode === 'low' ? ', low mode bracket' : ''}`];
    case 'gimbal': return ['Handheld gimbal'];
    case 'drone': return [(AIRCRAFT[p.size] || AIRCRAFT.mid).name];
    case 'mount': return [MOUNTS[p.kind] ? MOUNTS[p.kind].kit : 'Vehicle mount: suction or hostess tray, safety straps'];
    case 'cable': return [`Cable cam, ${p.span.toFixed(0)} m span, two towers`];
    case 'spidercam': return [`Spidercam: four towers ${p.width.toFixed(0)} × ${p.length.toFixed(0)} m, ${p.towers.toFixed(1)} m high${REMOTE}`];
    case 'arm': return [`${ARMS[p.model] ? ARMS[p.model].name : 'Motion control arm'}, ${reachOf(p).toFixed(1)} m reach${p.track > 0 ? `, ${p.track.toFixed(1)} m track` : ''}`];
    default: return [];
  }
}
