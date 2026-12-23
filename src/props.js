// People and physical kit: a catalogue of real-size stand-ins built from simple solids, so a
// dolly, a track run or a 12x12 frame can be dropped into the scan to see whether it fits.
// Sizes marked `ref` come from manufacturer or rental-house data; the rest are nominal and
// every dimension that matters can be edited per item.
import * as THREE from 'three';
import { A } from './core.js';
import { library } from './models.js';

const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.1, ...o });
const MAT = {
  dark: M(0x2b2e33), black: M(0x131415), steel: M(0x9aa1a8, { metalness: 0.5, roughness: 0.45 }), rubber: M(0x1b1b1c, { roughness: 0.95 }),
  lamp: M(0xfff3d6, { emissive: 0xfff0cc, emissiveIntensity: 0.9 }), diff: M(0xf4f2ec, { transparent: true, opacity: 0.82, side: THREE.DoubleSide }),
  solid: M(0x0c0c0d, { side: THREE.DoubleSide }), bounce: M(0xfafafa, { side: THREE.DoubleSide }), wood: M(0xb08a5a), orange: M(0xff8a2a), glass: M(0x10151a, { roughness: 0.2, metalness: 0.4 }),
};
const FT = 0.3048;
const rad = THREE.MathUtils.degToRad;

function box(w, h, d, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; }
function cyl(r, h, mat, x = 0, y = 0, z = 0, r2 = r, seg = 16) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, seg), mat); m.position.set(x, y, z); return m; }
function sph(r, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat); m.position.set(x, y, z); return m; }
function bar(a, b, r, mat) { // cylinder between two points
  const d = new THREE.Vector3().subVectors(b, a); const len = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// three-leg stand with a riser up to `h`
function stand(h, foot = 0.5, mat = MAT.steel) {
  const g = new THREE.Group();
  const hub = Math.min(0.45, h * 0.3);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.5; g.add(bar(V(0, hub, 0), V(Math.cos(a) * foot, 0.02, Math.sin(a) * foot), 0.016, mat)); }
  g.add(cyl(0.02, h, mat, 0, h / 2, 0));
  return g;
}
function cameraBlock(mat = MAT.dark) {
  const g = new THREE.Group();
  g.add(box(0.16, 0.18, 0.3, mat, 0, 0.09, 0.02));
  g.add(cyl(0.055, 0.2, MAT.black, 0, 0.09, -0.23).rotateX(Math.PI / 2));
  g.add(box(0.12, 0.09, 0.03, MAT.glass, 0, 0.16, 0.21));
  return g;
}
function beamGuide(angle, len = 3) {
  const r = Math.tan(rad(Math.min(170, angle) / 2)) * len, pts = [];
  for (let i = 0; i < 32; i++) { const a0 = (i / 32) * Math.PI * 2, a1 = ((i + 1) / 32) * Math.PI * 2; pts.push(V(Math.cos(a0) * r, Math.sin(a0) * r, -len), V(Math.cos(a1) * r, Math.sin(a1) * r, -len)); }
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; pts.push(V(0, 0, 0), V(Math.cos(a) * r, Math.sin(a) * r, -len)); }
  const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.8, depthTest: false }));
  l.renderOrder = 890; l.userData.guide = true;
  return l;
}
// lamp head on a stand: head faces -Z, tilts about X at height h. The beam outline is a guide: it shows by itself when
// the lamp is selected and in the Plan (items.js), never in the picture.
function onStand(head, p, foot = 0.5) {
  const g = new THREE.Group();
  g.add(stand(Math.max(0.3, p.height - 0.12), foot));
  const piv = new THREE.Group(); piv.position.y = p.height; piv.rotation.x = rad(p.tilt || 0);
  piv.add(head);
  piv.add(beamGuide(p.beamAngle || 60, Math.min(2.5, Math.max(1.2, p.height * 0.7))));
  g.add(piv);
  return g;
}

// ---------- people ----------
const POSES = {
  stand: { hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, shL: 0.06, shR: -0.06, elL: 0.12, elR: 0.12, lean: 0 },
  walk: { hipL: 0.45, hipR: -0.3, kneeL: 0.15, kneeR: 0.5, shL: -0.4, shR: 0.4, elL: 0.3, elR: 0.3, lean: 0.04 },
  run: { hipL: 0.95, hipR: -0.5, kneeL: 0.9, kneeR: 1.3, shL: -0.9, shR: 0.8, elL: 1.5, elR: 1.5, lean: 0.22 },
  // Seated on an ordinary chair: thighs a little down from level so the feet reach the floor, which puts the seat about
  // 0.26 of their height up (45 cm for 1.72 m) and the eyes about 0.7 of it (1.2 m). Knees forward, hands in the lap.
  sit: { hipL: 1.31, hipR: 1.31, kneeL: 1.31, kneeR: 1.31, shL: 0.35, shR: 0.35, elL: 0.9, elR: 0.9, lean: 0 },
  crouch: { hipL: 1.9, hipR: 1.9, kneeL: 2.3, kneeR: 2.3, shL: 0.9, shR: 0.9, elL: 0.9, elR: 0.9, lean: 0.55 },
  point: { hipL: 0.1, hipR: -0.05, kneeL: 0.05, kneeR: 0, shL: 0.06, shR: 1.5, elL: 0.12, elR: 0.05, lean: 0 },
  armsup: { hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, shL: 2.8, shR: 2.8, elL: 0.2, elR: 0.2, lean: 0 },
  lie: { hipL: 0, hipR: 0.05, kneeL: 0, kneeR: 0.1, shL: 0.1, shR: -0.1, elL: 0.1, elR: 0.1, lean: 0, lying: true },
};
function person(p) {
  const H = p.height, pose = POSES[p.pose] || POSES.stand;
  const mat = M(new THREE.Color(p.color || '#7cc4ff'), { roughness: 0.85 });      // T-shirt: the costume colour that tells people apart
  const pants = M(new THREE.Color(p.pants || '#2f3640'), { roughness: 0.9 });
  const skin = M(new THREE.Color(p.skin || '#c99a77'), { roughness: 0.9 });
  const hair = M(new THREE.Color(p.hair || '#2a211c'), { roughness: 1 });
  const up = 0.245 * H, lo = 0.245 * H, torso = 0.3 * H, armU = 0.165 * H, armL = 0.15 * H, hipW = 0.085 * H, shW = 0.115 * H * (p.build === 'broad' ? 1.2 : 1);
  const limb = (len, r, m) => { const g = new THREE.Group(); const c = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 10), m); c.position.y = -len / 2; g.add(c); return g; };
  const body = new THREE.Group();
  const pelvis = new THREE.Group(); body.add(pelvis);
  const J = { legs: [], arms: [] }; // joints, kept so the stand-in can be posed frame by frame
  const leg = (side, hip, knee) => {
    const t = limb(up, 0.048 * H, pants); t.position.set(side * hipW, 0, 0); t.rotation.x = hip;
    const s = limb(lo, 0.038 * H, pants); s.position.y = -up; s.rotation.x = -knee;
    const foot = box(0.055 * H, 0.03 * H, 0.14 * H, MAT.dark, 0, -lo + 0.015 * H, -0.04 * H); s.add(foot);
    t.add(s); pelvis.add(t); J.legs.push({ t, s });
  };
  leg(-1, pose.hipL, pose.kneeL); leg(1, pose.hipR, pose.kneeR);
  const spine = new THREE.Group(); spine.rotation.x = -pose.lean; pelvis.add(spine);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.085 * H, torso - 0.12 * H, 4, 12), mat); chest.scale.set(1.25 * (p.build === 'broad' ? 1.15 : 1), 1, 0.8); chest.position.y = torso / 2; spine.add(chest);
  const arm = (side, sh, el) => {
    const u = limb(armU, 0.03 * H, skin); u.position.set(side * shW, torso - 0.03 * H, 0); u.rotation.x = side < 0 ? pose.shL : pose.shR; u.rotation.z = side * 0.08;
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.038 * H, armU * 0.38, 4, 10), mat); sleeve.position.y = -armU * 0.3; u.add(sleeve); // short sleeve
    const f = limb(armL, 0.027 * H, skin); f.position.y = -armU; f.rotation.x = el;
    u.add(f); spine.add(u); J.arms.push({ u, f });
  };
  arm(-1, pose.shL, pose.elL); arm(1, pose.shR, pose.elR);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.062 * H, 16, 12), skin); head.scale.set(0.9, 1.12, 1); head.position.y = torso + 0.095 * H; spine.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.066 * H, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.46), hair); cap.scale.set(0.93, 1.1, 1.03); cap.position.set(0, torso + 0.097 * H, 0.006 * H); cap.rotation.x = 0.62; spine.add(cap); // hair sits back so the face reads
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * H, 0.105 * H, 0.06 * H, 14), mat); hem.scale.set(1.2 * (p.build === 'broad' ? 1.15 : 1), 1, 0.78); hem.position.y = 0.02 * H; spine.add(hem);
  spine.add(box(0.02 * H, 0.02 * H, 0.03 * H, skin, 0, torso + 0.09 * H, -0.065 * H)); // nose: shows which way they face
  spine.add(cyl(0.028 * H, 0.04 * H, skin, 0, torso + 0.02 * H, 0));
  if (pose.lying) body.rotation.x = -Math.PI / 2;
  const g = new THREE.Group(); g.add(body);
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  body.position.y -= bb.min.y; // feet (or back) on the floor
  if (pose.lying) body.position.z -= (bb.min.z + bb.max.z) / 2;
  g.userData.rig = { ...J, spine, body, H, up, lo, y0: body.position.y, z0: body.position.z, rest: pose, applied: null };
  return g;
}
// Eye height above the floor, for framing: standing, seated (about 1.2 m for an adult), crouched or lying down.
export const eyeHeight = (p = {}) => (p.height || 1.72) * ({ sit: 0.7, crouch: 0.55, lie: 0.12 }[p.pose] || 0.88);
// How far the ankles sit below the hips for a pose: keeps the lower foot on the floor through a stride.
const legDrop = (r, q) => Math.max(r.up * Math.cos(q.hipL) + r.lo * Math.cos(q.hipL - q.kneeL), r.up * Math.cos(q.hipR) + r.lo * Math.cos(q.hipR - q.kneeR));
const STAND = POSES.stand;
// Pose a built person for a point in a walk or run. `st` = { phase, amt, run }; null puts the set pose back.
export function animatePerson(g, st) {
  const r = g.userData.rig; if (!r) return;
  const key = st ? `${st.phase.toFixed(3)}|${st.amt.toFixed(3)}|${st.run ? 1 : 0}` : '';
  if (r.applied === key) return;
  r.applied = key;
  let q = r.rest;
  if (st) {
    const base = r.rest.lying || r.rest === POSES.walk || r.rest === POSES.run || r.rest === POSES.sit || r.rest === POSES.crouch ? STAND : r.rest; // between moves they stand
    const a = st.amt, ph = st.phase, run = st.run;
    const A = run ? 0.85 : 0.42, k0 = run ? 0.3 : 0.06, k1 = run ? 1.45 : 0.7, As = run ? 0.8 : 0.36, el = run ? 1.45 : 0.28, lean = run ? 0.2 : 0.04;
    const sw = (p) => Math.max(0, Math.cos(p));
    const cyc = { hipL: A * Math.sin(ph), hipR: -A * Math.sin(ph), kneeL: k0 + k1 * sw(ph), kneeR: k0 + k1 * sw(ph + Math.PI), shL: -As * Math.sin(ph), shR: As * Math.sin(ph), elL: el, elR: el, lean };
    q = {}; for (const k of Object.keys(cyc)) q[k] = base[k] + (cyc[k] - base[k]) * a;
  }
  r.legs[0].t.rotation.x = q.hipL; r.legs[0].s.rotation.x = -q.kneeL;
  r.legs[1].t.rotation.x = q.hipR; r.legs[1].s.rotation.x = -q.kneeR;
  r.arms[0].u.rotation.x = q.shL; r.arms[0].f.rotation.x = q.elL;
  r.arms[1].u.rotation.x = q.shR; r.arms[1].f.rotation.x = q.elR;
  r.spine.rotation.x = -q.lean;
  if (st) { r.body.rotation.x = 0; r.body.position.z = 0; r.body.position.y = legDrop(r, q) + 0.006 * r.H; }
  else { r.body.rotation.x = r.rest.lying ? -Math.PI / 2 : 0; r.body.position.y = r.y0; r.body.position.z = r.z0 || 0; }
}

// ---------- camera support: the dollies the rigs are drawn with (shots.js), and track ----------
// L and W: the chassis. min and max: the camera plate's lowest and highest in one setup (the lens is a head's height above it).
const DOLLIES = {
  fisher10: { L: 1.41, W: 0.673, post: 0.98, min: 0.35, max: 1.6 },   // J.L. Fisher Model 10: plate 35 to 160 cm (Panavision)
  fisher11: { L: 1.01, W: 0.52, post: 0.9, min: 0.35, max: 1.31 },    // J.L. Fisher Model 11: 101 cm long, 52 cm wide, plate 35 to 131 cm (Panavision)
  hybrid4: { L: 1.17, W: 0.69, post: 0.95, min: 0.48, max: 1.57 },    // Chapman Hybrid IV: plate 48 to 157 cm (Panavision)
  peewee4: { L: 1.09, W: 0.62, post: 0.89, min: 0.69, max: 1.53 },    // Chapman Super PeeWee IV/V, arm at 90°: plate 69 to 153 cm, 84 cm of travel
  peewee4low: { L: 1.09, W: 0.62, post: 0.89, min: 0.48, max: 1.3 },  // the same with the arm in its low position: 48 to 130 cm
  platform: { L: 1.22, W: 0.76, post: 0.95, min: 0.5, max: 1.7 },     // nominal doorway-style platform dolly
  // Added for the camera rigs (shots.js). Sizes and plate ranges here are approximate, not from the makers' sheets.
  hustler: { L: 1.12, W: 0.69, post: 0.95, min: 0.5, max: 1.25 },     // Chapman Hustler IV/V, a smaller hydraulic arm dolly
  agito: { L: 0.95, W: 0.66, post: 0.5, min: 0.25, max: 1.3 },        // Agito modular remote dolly, low deck, with its column
  doorway: { L: 1.22, W: 0.76, post: 0.95, min: 0.45, max: 2.2 },     // doorway dolly: a tripod on the platform sets the lens
};
const GAUGE = 0.62; // ref: 24.5 in centre-to-centre
// The two track widths a key grip books: standard (62 cm) and the wide 880 mm (35 in) track. p.gauge in metres.
export const GAUGES = [[0.62, 'Standard, 62 cm (24.5 in)'], [0.88, 'Wide, 88 cm (35 in)']];
const gaugeOf = (p) => (p && p.gauge > 0.3 ? p.gauge : GAUGE);
// Rail radius, sleeper height, depth and overhang. Wide 880 mm track, and the track a crane runs on (p.heavy), is heavier kit
// with stouter rails and sleepers (approximate), so it reads from across the set. The rail tops stay 8 cm up, where wheels ride.
const railOf = (p, G) => (G > 0.75 || p.heavy ? { r: 0.03, h: 0.05, d: 0.1, o: 0.16 } : { r: 0.02, h: 0.035, d: 0.06, o: 0.12 });
function trackStraight(p) {
  const g = new THREE.Group(), L = p.length, G = gaugeOf(p), k = railOf(p, G);
  for (const sx of [-1, 1]) g.add(cyl(k.r, L, MAT.steel, sx * G / 2, 0.08 - k.r, 0).rotateX(Math.PI / 2));
  const n = Math.max(2, Math.round(L / 0.61) + 1);
  for (let i = 0; i < n; i++) g.add(box(G + k.o, k.h, k.d, MAT.dark, 0, k.h / 2 + 0.0025, -L / 2 + (i / (n - 1)) * L));
  return g;
}
function trackCurved(p) {
  const g = new THREE.Group(), R = (p.diameter > 0 ? p.diameter : 6.1) / 2, arc = rad(THREE.MathUtils.clamp(p.arc || 90, 10, 360)), G = gaugeOf(p), k = railOf(p, G);
  for (const s of [-1, 1]) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(R + s * G / 2, k.r, 8, Math.max(12, Math.round(arc * 20)), arc), MAT.steel);
    t.rotation.x = Math.PI / 2; t.position.y = 0.08 - k.r; g.add(t);
  }
  const n = Math.max(2, Math.round((arc * R) / 0.61) + (p.arc >= 359 ? 0 : 1));
  for (let i = 0; i < n; i++) { const a = (i / (p.arc >= 359 ? n : n - 1)) * arc; const s = box(G + k.o, k.h, k.d, MAT.dark, Math.cos(a) * R, k.h / 2 + 0.0025, Math.sin(a) * R); s.rotation.y = -a; g.add(s); }
  return g;
}

// ---------- lighting ----------
const SKY = { // body W x H x D in metres. S60-C ref: 645 x 300 mm aperture, fixture 688 x 433 x 133 mm, 826 mm over the yoke
  s30: { w: 0.4, h: 0.33, d: 0.13, yoke: 0.54, name: 'S30' }, s60: { w: 0.688, h: 0.33, d: 0.133, yoke: 0.826, name: 'S60' },
  s120: { w: 1.34, h: 0.33, d: 0.13, yoke: 1.48, name: 'S120' }, s360: { w: 1.33, h: 0.9, d: 0.17, yoke: 1.5, name: 'S360' },
};
function panelHead(w, h, d, yoke) {
  const g = new THREE.Group();
  g.add(box(w, h, d, MAT.dark, 0, 0, 0)); g.add(box(w - 0.04, h - 0.03, 0.01, MAT.lamp, 0, 0, -d / 2 - 0.004));
  for (const s of [-1, 1]) g.add(box(0.02, h * 0.75, 0.05, MAT.steel, s * (yoke / 2 - 0.01), -h * 0.2, 0));
  g.add(box(yoke, 0.02, 0.05, MAT.steel, 0, -h * 0.58, 0));
  return g;
}
function skypanel(p) { const s = SKY[p.size] || SKY.s60; return onStand(panelHead(s.w, s.h, s.d, s.yoke), p, s.w > 1 ? 0.65 : 0.55); }
// Fresnels and HMIs by the names a gaffer books them. lens: front lens across, in metres; kw: power drawn. An HMI gives
// roughly four times the light of a tungsten lamp of the same power. Lens sizes: 2K and 5K from the Mole Junior (8 in)
// and Senior (10 in) and the ARRI T2 and T5; the HMI heads are approximate, for blocking.
const FRESNEL = {
  '2k': { lens: 0.2, kw: 2, hmi: false, name: '2K tungsten Fresnel' }, '5k': { lens: 0.25, kw: 5, hmi: false, name: '5K tungsten Fresnel' },
  m18: { lens: 0.3, kw: 1.8, hmi: true, name: 'M18 HMI' }, '4k': { lens: 0.3, kw: 4, hmi: true, name: '4K HMI Fresnel' }, // approximate
  '6k': { lens: 0.35, kw: 6, hmi: true, name: '6K HMI Fresnel' }, '12k': { lens: 0.42, kw: 12, hmi: true, name: '12K HMI Fresnel' }, // approximate
  '18k': { lens: 0.5, kw: 18, hmi: true, name: '18K HMI Fresnel' }, // approximate
};
// Earlier builds had small, medium and large heads (24, 40 and 54 cm across): each becomes the lamp nearest its size.
const FRESNEL_WAS = { small: '2k', medium: '4k', large: '12k' };
const fresnelOf = (size) => FRESNEL[size] || FRESNEL[FRESNEL_WAS[size]] || FRESNEL['2k'];
function fresnel(p) {
  const head = new THREE.Group(), r = fresnelOf(p.size).lens * 0.65, len = r * 2.3; // the housing is wider than its lens
  head.add(cyl(r, len, MAT.dark, 0, 0, 0).rotateX(Math.PI / 2)); head.add(cyl(r * 0.92, 0.01, MAT.lamp, 0, 0, -len / 2 - 0.006).rotateX(Math.PI / 2));
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; const f = box(i % 2 ? 0.01 : r * 1.6, i % 2 ? r * 1.6 : 0.01, r * 1.1, MAT.black, Math.cos(a) * r * 1.15, Math.sin(a) * r * 1.15, -len / 2 - r * 0.5); head.add(f); }
  return onStand(head, p, 0.55);
}
function softbox(p) {
  const head = new THREE.Group(), R = p.diameter / 2;
  head.add(cyl(0.09, 0.3, MAT.dark, 0, 0, 0.2).rotateX(Math.PI / 2));
  if (p.shape === 'lantern') head.add(sph(R, MAT.diff, 0, -R * 0.4, 0));
  else { const cone = new THREE.Mesh(new THREE.ConeGeometry(R, R * 1.1, 16, 1, true), MAT.solid); cone.rotation.x = -Math.PI / 2; cone.position.z = -R * 0.45; head.add(cone); head.add(cyl(R, 0.01, MAT.diff, 0, 0, -R).rotateX(Math.PI / 2)); }
  return onStand(head, p, 0.55);
}
function tube(p) {
  const g = new THREE.Group();
  const t = cyl(0.021, p.length, MAT.lamp, 0, 0, 0);
  if (p.mount === 'floor') { t.rotation.z = Math.PI / 2; t.position.y = 0.03; g.add(t); return g; }
  g.add(stand(Math.max(0.3, p.height - (p.mount === 'vertical' ? p.length / 2 : 0.05)), 0.4));
  if (p.mount === 'horizontal') t.rotation.z = Math.PI / 2;
  t.position.y = p.height; g.add(t);
  return g;
}
// Newer LED fixtures. Sizes are for blocking: approximate where marked.
const SKYX = { // one module is about 64 × 37 cm (approximate); the X22 is two side by side, the X23 three
  x21: { w: 0.64, h: 0.37, n: 1, name: 'SkyPanel X21' }, x22: { w: 1.28, h: 0.37, n: 2, name: 'SkyPanel X22' }, x23: { w: 1.92, h: 0.37, n: 3, name: 'SkyPanel X23' },
};
function skypanelX(p) { const s = SKYX[p.size] || SKYX.x21; return onStand(panelHead(s.w, s.h, 0.16, s.w + 0.15), p, s.n > 1 ? 0.65 : 0.55); }
function orbiter(p) { // ARRI Orbiter: a round head about 35 cm across (approximate), with its optic in front
  const head = new THREE.Group();
  head.add(cyl(0.17, 0.3, MAT.dark, 0, 0, 0.05).rotateX(Math.PI / 2));
  if (p.optic === 'dome') { head.add(sph(0.3, MAT.diff, 0, 0, -0.35)); }
  else if (p.optic === 'fresnel') { head.add(cyl(0.16, 0.18, MAT.dark, 0, 0, -0.18).rotateX(Math.PI / 2), cyl(0.15, 0.01, MAT.lamp, 0, 0, -0.28).rotateX(Math.PI / 2)); }
  else { const c = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.18, 20, 1, true), MAT.dark); c.rotation.x = Math.PI / 2; c.position.z = -0.18; head.add(c, cyl(0.15, 0.01, MAT.lamp, 0, 0, -0.12).rotateX(Math.PI / 2)); }
  return onStand(head, p, 0.55);
}
function storm(p) { // Aputure STORM 1200x: a point-source head about 30 cm across (approximate), with a reflector or a dome
  const head = new THREE.Group();
  head.add(box(0.3, 0.3, 0.32, MAT.dark, 0, 0, 0.12));
  if (p.shape === 'dome') { const R = 0.6, cone = new THREE.Mesh(new THREE.ConeGeometry(R, R * 1.1, 16, 1, true), MAT.solid); cone.rotation.x = -Math.PI / 2; cone.position.z = -R * 0.45; head.add(cone, cyl(R, 0.01, MAT.diff, 0, 0, -R).rotateX(Math.PI / 2)); }
  else { const c = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.2, 20, 1, true), MAT.steel); c.rotation.x = Math.PI / 2; c.position.z = -0.14; head.add(c, cyl(0.06, 0.02, MAT.lamp, 0, 0, -0.05).rotateX(Math.PI / 2)); }
  return onStand(head, p, 0.6);
}
const VORTEX = { v8: { w: 1.02, h: 0.52, name: 'Vortex8' }, v24: { w: 1.55, h: 1.02, name: 'Vortex24' } }; // approximate
function vortex(p) { const s = VORTEX[p.size] || VORTEX.v8; return onStand(panelHead(s.w, s.h, 0.13, s.w + 0.12), p, s.w > 1.2 ? 0.7 : 0.6); }
// A spacelight hangs from the grid over the set and lights straight down through a silk skirt. Approximate sizes.
const SPACE = { '6k': { d: 0.55, len: 1.0, name: '6K spacelight' }, '12k': { d: 0.9, len: 1.5, name: '12K spacelight' } };
function spacelight(p) {
  const s = SPACE[p.size] || SPACE['6k'], g = new THREE.Group(), y = p.height;
  g.add(bar(V(0, y + s.len / 2, 0), V(0, y + s.len / 2 + 1.2, 0), 0.008, MAT.steel)); // the line it hangs from
  g.add(cyl(s.d / 2, s.len, p.skirt === 'black' ? MAT.solid : MAT.diff, 0, y, 0), cyl(s.d / 2, 0.01, MAT.lamp, 0, y - s.len / 2, 0));
  return g;
}
// A balloon light glows all round from a tall stand. Sizes across, approximate.
const BALLOON = { b12: { d: 1.2, name: 'Balloon light, 1.2 m' }, b16: { d: 1.6, name: 'Balloon light, 1.6 m' }, b25: { d: 2.5, name: 'Balloon light, 2.5 m' } };
function balloon(p) {
  const s = BALLOON[p.size] || BALLOON.b16, g = new THREE.Group();
  g.add(stand(Math.max(0.5, p.height - s.d / 2), 0.8));
  g.add(sph(s.d / 2, MAT.lamp, 0, p.height, 0));
  return g;
}

// ---------- grip and set ----------
function frame(p) {
  const g = new THREE.Group(), S = p.size * FT, mat = MAT[p.fabric] || MAT.diff;
  const cy = p.height;
  for (const sx of [-1, 1]) { const s = stand(Math.max(0.5, cy), 0.65); s.position.x = sx * (S / 2 + 0.06); g.add(s); }
  const piv = new THREE.Group(); piv.position.y = cy; piv.rotation.x = rad(p.tilt || 0);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(S, S), mat); piv.add(m);
  for (const [a, b] of [[V(-S / 2, -S / 2, 0), V(S / 2, -S / 2, 0)], [V(S / 2, -S / 2, 0), V(S / 2, S / 2, 0)], [V(S / 2, S / 2, 0), V(-S / 2, S / 2, 0)], [V(-S / 2, S / 2, 0), V(-S / 2, -S / 2, 0)]]) piv.add(bar(a, b, 0.016, MAT.steel));
  g.add(piv);
  return g;
}
function flag(p) { // a C-stand with a flag on its arm, or the bare stand (size none)
  if (p.size === 'none') return cstand(p);
  const g = new THREE.Group(); g.add(stand(p.height, 0.45));
  const w = p.size === 'floppy' ? 1.22 : 0.61, h = p.size === 'floppy' ? 1.22 : 0.91;
  g.add(bar(V(0, p.height, 0), V(0.5, p.height, 0), 0.012, MAT.steel));
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), MAT.solid); m.position.set(0.5 + w / 2, p.height, 0); g.add(m);
  return g;
}
function cstand(p) { const g = stand(p.height, 0.45); g.add(bar(V(0, p.height, 0), V(0.9, p.height + 0.15, 0), 0.012, MAT.steel)); return g; }
function village(p) {
  const g = new THREE.Group();
  g.add(box(1.0, 0.04, 0.6, MAT.dark, 0, 0.95, 0), box(1.0, 0.04, 0.6, MAT.dark, 0, 0.25, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.02, 0.95, MAT.steel, sx * 0.47, 0.5, sz * 0.27), cyl(0.06, 0.05, MAT.rubber, sx * 0.47, 0.06, sz * 0.27).rotateZ(Math.PI / 2));
  for (const sx of [-0.27, 0.27]) { g.add(box(0.5, 0.31, 0.04, MAT.black, sx, 1.55, 0), box(0.46, 0.27, 0.005, MAT.glass, sx, 1.55, -0.024), cyl(0.015, 0.45, MAT.steel, sx, 1.2, 0.02)); }
  return g;
}
function chair() {
  const g = new THREE.Group();
  g.add(box(0.55, 0.03, 0.42, MAT.solid, 0, 0.78, 0), box(0.55, 0.2, 0.02, MAT.solid, 0, 1.08, 0.2));
  for (const sx of [-1, 1]) { g.add(bar(V(sx * 0.27, 0, -0.2), V(sx * 0.27, 1.18, 0.2), 0.015, MAT.wood), bar(V(sx * 0.27, 0, 0.2), V(sx * 0.27, 0.95, -0.2), 0.015, MAT.wood), box(0.04, 0.02, 0.42, MAT.wood, sx * 0.27, 0.95, 0)); }
  return g;
}
function blockBox(p) { return box(p.width, p.height, p.depth, M(new THREE.Color(p.color || '#8a9096'), { transparent: true, opacity: 0.85 }), 0, p.height / 2, 0); }
function applebox(p) { const h = { full: 0.203, half: 0.102, quarter: 0.051 }[p.size] || 0.203; return box(0.508, h, 0.305, MAT.wood, 0, h / 2, 0); }
function table(p) { const g = new THREE.Group(); g.add(box(p.width, 0.04, p.depth, MAT.wood, 0, p.height, 0)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.05, p.height, 0.05, MAT.dark, sx * (p.width / 2 - 0.05), p.height / 2, sz * (p.depth / 2 - 0.05))); return g; }

const N = (label, def, min, max, step = 0.05, unit = 'm') => ({ label, def, min, max, step, unit });
const O = (label, def, options) => ({ label, def, options });
const B = (label, def) => ({ label, def, bool: true });
// The beam outline shows by itself when a lamp is selected and in the Plan, so there is no switch for it.
const lightParams = (h = 2.2, beamAngle = 60) => ({ height: N('Lamp height', h, 0.3, 6), tilt: N('Tilt', -15, -90, 90, 1, '°'), beamAngle: N('Beam', beamAngle, 5, 160, 1, '°') });
const PEOPLE_COLORS = ['#7cc4ff', '#e58fce', '#7bd389', '#ffd166', '#b59cff', '#ff8a2a', '#5fd3c4', '#ff5d5d'];
const kw = (k) => (k < 1 ? `${Math.round(k * 1000)} W` : `${+k.toFixed(1)} kW`);
// Param keys a person keeps under More: the costume colour tells people apart, the rest rarely matters for blocking.
export const MORE = new Set(['pants', 'skin', 'hair', 'build']);

// variants: the choices shown on the library card (label, kind, params), so one card stands for every size or type.
// inCard: an older kind that is now one of those choices; it is not a card of its own but still builds and opens.
export const CATALOGUE = [
  { id: 'person', group: 'People', name: 'Person', build: person, isPerson: true, tags: 'actor cast extra stand-in adult child kid',
    variants: [['Adult', 'person'], ['Child', 'child']],
    params: { height: N('Height', 1.72, 0.9, 2.1, 0.01), pose: O('Pose', 'stand', [['stand', 'Standing'], ['walk', 'Walking'], ['run', 'Running'], ['sit', 'Sitting'], ['crouch', 'Crouching'], ['point', 'Pointing'], ['armsup', 'Arms up'], ['lie', 'Lying down']]),
      color: { label: 'Colour', def: PEOPLE_COLORS[0], color: true, swatches: PEOPLE_COLORS, tip: 'Their T-shirt, label and path. Each new person gets one nobody else is wearing.' },
      pants: { label: 'Trousers', def: '#2f3640', color: true, swatches: ['#2f3640', '#1c1d1f', '#3b5375', '#7a6a55', '#c9c2b2'] },
      skin: { label: 'Skin tone', def: '#c99a77', color: true, swatches: ['#f3d6c1', '#e3b891', '#c99a77', '#a9764f', '#7d5236', '#4f3222'] },
      hair: { label: 'Hair', def: '#2a211c', color: true, swatches: ['#17120f', '#2a211c', '#5a3a22', '#a47a45', '#d8c08a', '#9a9a9a'] },
      build: O('Build', 'regular', [['regular', 'Regular'], ['broad', 'Broad']]) } },
  { id: 'child', group: 'People', name: 'Child', build: person, isPerson: true, base: 'person', defaults: { height: 1.2 }, inCard: 'person' },

  // Camera support as kit is track only: cameras stand on rigs (shots.js). Older projects' tripods, dollies, jibs and
  // sliders placed as kit become camera rigs as they open (OLD_CAMERA_KIT below).
  { id: 'track', group: 'Camera support', name: 'Straight track', build: trackStraight, note: 'Standard 62 cm or wide 88 cm (35 in) track', tags: 'dolly rail', params: { length: N('Length', 4.88, 0.6, 60, 0.61), gauge: O('Track width', 0.62, GAUGES) } },
  { id: 'trackcurve', group: 'Camera support', name: 'Curved track', build: trackCurved, note: 'Up to a full 360° circle', tags: 'dolly rail circle round', params: { diameter: N('Circle diameter', 6.1, 2, 30, 0.1), arc: N('Arc', 90, 15, 360, 15, '°'), gauge: O('Track width', 0.62, GAUGES) } },

  { id: 'skypanel', group: 'Lighting', name: 'SkyPanel S', build: skypanel, note: 'S60-C: 645 × 300 mm aperture, 826 mm over the yoke', tags: 'arri led soft panel s30 s60 s120 s360',
    variants: [['S30', 'skypanel', { size: 's30' }], ['S60', 'skypanel', { size: 's60' }], ['S120', 'skypanel', { size: 's120' }], ['S360', 'skypanel', { size: 's360', height: 2.6 }]],
    params: { size: O('Size', 's60', [['s30', 'S30'], ['s60', 'S60'], ['s120', 'S120'], ['s360', 'S360']]), ...lightParams(2.2, 115) } },
  { id: 'skypanelx', group: 'Lighting', name: 'SkyPanel X', build: skypanelX, note: 'One, two or three panels side by side. Sizes approximate', tags: 'arri led panel x21 x22 x23',
    variants: [['X21', 'skypanelx', { size: 'x21' }], ['X22', 'skypanelx', { size: 'x22' }], ['X23', 'skypanelx', { size: 'x23' }]],
    params: { size: O('Size', 'x21', Object.entries(SKYX).map(([k, s]) => [k, s.name])), ...lightParams(2.4, 110) } },
  { id: 'fresnel', group: 'Lighting', name: 'Fresnel or HMI', build: fresnel, note: 'An HMI gives about four times the light of tungsten for the same power', tags: 'tungsten hmi 2k 5k m18 4k 6k 12k 18k mole arri',
    params: { size: { ...O('Lamp', '2k', Object.entries(FRESNEL).map(([k, f]) => [k, `${f.name}, ${kw(f.kw)}`])), legacy: FRESNEL_WAS }, ...lightParams(2.4, 40) } },
  { id: 'orbiter', group: 'Lighting', name: 'ARRI Orbiter', build: orbiter, note: 'About 500 W LED point source with changeable optics', tags: 'arri led point source',
    params: { optic: O('Optic', 'open', [['open', 'Open face'], ['fresnel', 'Fresnel'], ['dome', 'Dome']]), ...lightParams(2.4, 60) } },
  { id: 'storm', group: 'Lighting', name: 'Aputure STORM 1200x', build: storm, note: '1200 W LED point source. Sizes approximate', tags: 'aputure led cob point source',
    params: { shape: O('Modifier', 'reflector', [['reflector', 'Reflector'], ['dome', 'Light dome']]), ...lightParams(2.4, 55) } },
  { id: 'vortex', group: 'Lighting', name: 'Creamsource Vortex', build: vortex, note: 'Vortex8 about 650 W, Vortex24 about 1.9 kW. Sizes approximate', tags: 'creamsource led panel vortex8 vortex24',
    variants: [['Vortex8', 'vortex', { size: 'v8' }], ['Vortex24', 'vortex', { size: 'v24' }]],
    params: { size: O('Size', 'v8', Object.entries(VORTEX).map(([k, s]) => [k, s.name])), ...lightParams(2.6, 100) } },
  { id: 'softbox', group: 'Lighting', name: 'COB light with softbox', build: softbox, params: { shape: O('Modifier', 'dome', [['dome', 'Octa dome'], ['lantern', 'Lantern']]), diameter: N('Diameter', 0.9, 0.4, 2.4), ...lightParams(2.2, 90) } },
  { id: 'tube', group: 'Lighting', name: 'LED tube', build: tube, params: { length: N('Length', 1.03, 0.3, 2.4, 0.01), mount: O('Mount', 'vertical', [['vertical', 'Vertical on stand'], ['horizontal', 'Horizontal on stand'], ['floor', 'On the floor']]), height: N('Height', 1.6, 0.2, 5) } },
  { id: 'spacelight', group: 'Lighting', name: 'Spacelight', build: spacelight, note: 'Hangs over the set and lights straight down. Sizes approximate', tags: 'overhead soft top light space light',
    variants: [['6K', 'spacelight', { size: '6k' }], ['12K', 'spacelight', { size: '12k' }]],
    params: { size: O('Size', '6k', Object.entries(SPACE).map(([k, s]) => [k, s.name])), skirt: O('Skirt', 'silk', [['silk', 'Silk, all round'], ['black', 'Black, light goes down only']]), height: N('Hangs at', 4.5, 2, 12) } },
  { id: 'balloon', group: 'Lighting', name: 'Balloon light', build: balloon, note: 'Soft light all round, on a tall stand. Sizes approximate', tags: 'airstar helium night exterior',
    variants: [['1.2 m', 'balloon', { size: 'b12' }], ['1.6 m', 'balloon', { size: 'b16' }], ['2.5 m', 'balloon', { size: 'b25', height: 6 }]],
    params: { size: O('Size', 'b16', Object.entries(BALLOON).map(([k, s]) => [k, s.name])), height: N('Height', 4.5, 2, 12) } },

  { id: 'frame', group: 'Grip', name: 'Butterfly frame', build: frame, tags: 'overhead 12x12 8x8 6x6 20x20 silk solid',
    variants: [['6 × 6', 'frame', { size: 6, height: 2.0 }], ['8 × 8', 'frame', { size: 8, height: 2.0 }], ['12 × 12', 'frame', { size: 12 }], ['20 × 20', 'frame', { size: 20, height: 3.5 }]],
    params: { size: O('Size', 12, [[4, '4 × 4 ft'], [6, '6 × 6 ft'], [8, '8 × 8 ft'], [12, '12 × 12 ft'], [20, '20 × 20 ft']]), fabric: O('Fabric', 'diff', [['diff', 'Diffusion'], ['bounce', 'Bounce'], ['solid', 'Solid black']]), height: N('Centre height', 2.6, 0.8, 9), tilt: N('Tilt', 0, -90, 90, 1, '°') } },
  { id: 'flag', group: 'Grip', name: 'C-stand', build: flag, tags: 'flag floppy grip arm',
    variants: [['With a floppy', 'flag', { size: 'floppy' }], ['24 × 36 flag', 'flag', { size: '24x36' }], ['Bare stand', 'flag', { size: 'none', height: 1.8 }]],
    params: { size: O('Flag', 'floppy', [['floppy', '4 × 4 floppy'], ['24x36', '24 × 36 in'], ['none', 'None, a bare stand']]), height: N('Height', 1.9, 0.5, 3.3) } },
  { id: 'applebox', group: 'Grip', name: 'Apple box', build: applebox, params: { size: O('Size', 'full', [['full', 'Full'], ['half', 'Half'], ['quarter', 'Quarter']]) } },

  { id: 'village', group: 'Production', name: 'Video village', build: village, params: {} },
  { id: 'chair', group: 'Production', name: "Director's chair", build: chair, params: {} },
  { id: 'table', group: 'Furniture', name: 'Table', build: table, params: { width: N('Width', 1.8, 0.4, 6), depth: N('Depth', 0.75, 0.3, 3), height: N('Height', 0.74, 0.3, 1.5) } },
  { id: 'box', group: 'Set build', name: 'Block-out box', build: blockBox, params: { width: N('Width', 1, 0.05, 30), depth: N('Depth', 1, 0.05, 30), height: N('Height', 1, 0.05, 15), color: { label: 'Colour', def: '#8a9096', color: true } } },
  { id: 'model', group: 'Props', name: 'Imported 3D model', build: null, params: { scale: N('Scale', 1, 0.001, 1000, 0.01, '×') }, hidden: true },
];
// The blocking library (models.js) joins the catalogue, before the imported-model entry.
CATALOGUE.splice(CATALOGUE.findIndex((c) => c.id === 'model'), 0, ...library({ box, cyl, sph, bar, M, MAT, V, N, O, B }));
for (const c of CATALOGUE) if (c.base) { const b = CATALOGUE.find((x) => x.id === c.base); c.params = b.params; }
// Kinds that older projects may hold which are now a size or type of another card: opened as that card.
const WAS = { skypanel360: 'skypanel', frame8: 'frame', cstand: 'flag', track360: 'trackcurve' };
// Camera supports older projects placed as kit (a tripod, dollies, a jib or telescopic crane, a slider). openProject turns
// each into a camera rig (shots.js kitToRigs), so they are left as they are here.
export const OLD_CAMERA_KIT = ['tripod', 'fisher10', 'peewee4', 'platform', 'jib', 'telecrane', 'slider'];
// A kind this build does not know (from a newer build, or one removed) opens as a plain half-metre box under its own name.
const known = (kind) => CATALOGUE.some((c) => c.id === kind) || !!WAS[kind];
export function migrateProp(pr) {
  if (!pr || !pr.p || OLD_CAMERA_KIT.includes(pr.kind)) return pr;
  if (!known(pr.kind)) { pr.p = { ...defaultParams('box'), width: 0.5, depth: 0.5, height: 0.5 }; pr.kind = 'box'; return pr; }
  const to = WAS[pr.kind];
  if (to) { if (pr.kind === 'cstand') pr.p.size = 'none'; if (pr.kind === 'track360') pr.p.arc = 360; pr.kind = to; }
  if (pr.kind === 'fresnel' && FRESNEL_WAS[pr.p.size]) pr.p.size = FRESNEL_WAS[pr.p.size];
  delete pr.p.beam; // the beam shows by itself now
  // A Type or Item once changed in the panel (a motorbike made a scooter) becomes the card for that type, as that list is gone.
  const c = catEntry(pr.kind), fam = c.base || c.id;
  for (const [k, d] of Object.entries(c.params || {})) {
    if (!d.fixed || pr.p[k] == null) continue;
    const own = (x) => (x.defaults && k in x.defaults ? x.defaults[k] : d.def);
    if (pr.p[k] === own(c)) continue;
    const to = CATALOGUE.find((x) => (x.id === fam || x.base === fam) && own(x) === pr.p[k]);
    if (to) pr.kind = to.id;
  }
  return pr;
}
export const catEntry = (kind) => CATALOGUE.find((c) => c.id === kind) || CATALOGUE.find((c) => c.id === WAS[kind]) || CATALOGUE.find((c) => c.id === 'box');
export const GROUPS = ['People', 'Vehicles', 'Animals', 'Furniture', 'Set build', 'Street', 'Props', 'Production', 'Lighting', 'Grip', 'Camera support'];
export function defaultParams(kind, index = 0) {
  const c = catEntry(kind), p = {};
  for (const [k, d] of Object.entries(c.params || {})) p[k] = d.def;
  Object.assign(p, c.defaults || {});
  if (c.isPerson) { // a costume colour nobody in the scene is wearing yet, so each person reads apart at a glance
    const used = new Set(((A.S && A.S.props) || []).filter((x) => x.p && catEntry(x.kind).isPerson).map((x) => String(x.p.color).toLowerCase())), n = PEOPLE_COLORS.length;
    p.color = PEOPLE_COLORS[index % n];
    for (let i = 0; i < n; i++) { const col = PEOPLE_COLORS[(index + i) % n]; if (!used.has(col)) { p.color = col; break; } }
  }
  return p;
}

const assets = new Map(); // asset id -> THREE.Object3D template
export const setAsset = (id, obj) => assets.set(id, obj);
export const hasAsset = (id) => assets.has(id);
// Which way an imported model faces, as the turn (degrees) that brings its front round to -Z, where every TechVis
// stand-in faces. glTF puts a front at +Z, which suits people and set pieces. Vehicles are often modelled another way
// round, so a vehicle's front is read from its shape: its long side runs nose to tail, and the nose is the lower end
// (a bonnet), the tail the taller (a boot lid, a hatch, a box body). When both ends are about as high, glTF's
// convention decides. Turn round in the panel fixes one it gets wrong.
export function autoFront(asset, role) {
  const tpl = assets.get(asset);
  if (!tpl || role !== 'vehicle') return 180;
  tpl.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(tpl); if (bb.isEmpty()) return 180;
  const sz = bb.getSize(new THREE.Vector3()), alongX = sz.x > sz.z * 1.1, L = (alongX ? sz.x : sz.z) || 1, a0 = alongX ? bb.min.x : bb.min.z;
  const top = [bb.min.y, bb.min.y], v = new THREE.Vector3(); // the highest point near each end
  tpl.traverse((o) => {
    const pos = o.isMesh && o.geometry && o.geometry.attributes.position; if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 5000));
    for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); const u = ((alongX ? v.x : v.z) - a0) / L; if (u < 0.15) top[0] = Math.max(top[0], v.y); else if (u > 0.85) top[1] = Math.max(top[1], v.y); }
  });
  const nosePlus = Math.abs(top[0] - top[1]) > sz.y * 0.08 ? top[1] < top[0] : true; // is the nose at the + end of the long side?
  return alongX ? (nosePlus ? 90 : -90) : (nosePlus ? 180 : 0);
}

export function buildProp(prop) {
  const c = catEntry(prop.kind);
  let g;
  if (prop.kind === 'model') {
    const tpl = assets.get(prop.p.asset);
    if (tpl) { // turned so its front is at -Z (yaw, set on import), and round again if Turn round was used; then stood on the floor, centred
      g = new THREE.Group(); const inst = tpl.clone(true); inst.scale.multiplyScalar(prop.p.scale || 1);
      const turn = new THREE.Group(); turn.rotation.y = rad(prop.p.yaw || 0) + (prop.p.back ? Math.PI : 0); turn.add(inst); g.add(turn); g.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(g); turn.position.set(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
    }
    else { g = new THREE.Group(); g.add(box(0.6, 0.6, 0.6, M(0xff5d5d, { wireframe: true }), 0, 0.3, 0)); }
  } else { const made = c.build(known(prop.kind) ? prop.p : { ...defaultParams(c.id), ...prop.p }); g = made.isGroup ? made : new THREE.Group().add(made); } // a kind it does not know is drawn as a box
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3();
  g.traverse((o) => { if (o.isMesh && !o.userData.guide) { o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
  g.userData.size = bb.isEmpty() ? new THREE.Vector3(0.5, 0.5, 0.5) : bb.getSize(new THREE.Vector3());
  g.userData.bb = bb;
  return g;
}

export function kitLine(prop) {
  const c = catEntry(prop.kind), p = prop.p, wide = p.gauge > 0.7 ? ', wide 880 mm track' : '';
  if (prop.kind === 'track' || (c.base === 'track')) return `Straight track, ${p.length.toFixed(1)} m (${Math.ceil(p.length / 2.44)} × 8 ft sections)${wide}`;
  if (c.build === trackCurved) return `Curved track, ${(p.diameter / FT).toFixed(0)} ft circle, ${p.arc}°${wide}`;
  if (c.build === skypanel) return `SkyPanel ${(SKY[p.size] || SKY.s60).name}`;
  if (c.build === skypanelX) return `ARRI ${(SKYX[p.size] || SKYX.x21).name}`;
  if (c.build === fresnel) { const f = fresnelOf(p.size); return `${f.name}, ${kw(f.kw)}`; }
  if (c.build === orbiter) return `ARRI Orbiter, ${{ open: 'open face', fresnel: 'Fresnel optic', dome: 'dome' }[p.optic] || 'open face'}`;
  if (c.build === storm) return `Aputure STORM 1200x${p.shape === 'dome' ? ' with light dome' : ''}`;
  if (c.build === vortex) return `Creamsource ${(VORTEX[p.size] || VORTEX.v8).name}`;
  if (c.build === spacelight) return (SPACE[p.size] || SPACE['6k']).name;
  if (c.build === balloon) return (BALLOON[p.size] || BALLOON.b16).name;
  if (c.build === flag) return p.size === 'none' ? 'C-stand' : `C-stand with ${p.size === 'floppy' ? '4 × 4 floppy' : '24 × 36 flag'}`;
  if (c.build === frame) return `Frame ${p.size} × ${p.size} ft, ${{ diff: 'diffusion', bounce: 'bounce', solid: 'solid' }[p.fabric]}`;
  if (c.build === softbox) return `COB light with ${p.shape === 'lantern' ? 'lantern' : 'dome'}, ${p.diameter.toFixed(1)} m`;
  if (c.build === tube) return `LED tube, ${p.length.toFixed(2)} m`;
  if (prop.kind === 'model') return prop.name;
  return c.name;
}
export { box, cyl, bar, stand, cameraBlock, MAT, trackStraight, trackCurved, DOLLIES, GAUGE };
