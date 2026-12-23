// The blocking library: the things that most often stand in a frame or in the way of one.
// Vehicles, furniture, set build, street dressing, production base and hand props, all at real
// size and all made from simple solids so they read as stand-ins, not as finished art.
// Every model faces -Z (the same way a person faces), so a path or a link turns it nose first.
import * as THREE from 'three';

export function library({ box, cyl, sph, bar, M, MAT, V, N, O, B }) {
  const G = (...parts) => { const g = new THREE.Group(); for (const p of parts.flat()) if (p) g.add(p); return g; };
  const col = (c, o) => M(new THREE.Color(c), o);
  const C = (label, def) => ({ label, def, color: true });
  // A Type or Item list whose every choice has a card of its own: the card sets it, so the panel does not show it.
  const F = (label, def, options) => ({ ...O(label, def, options), fixed: true });
  const wheel = (r, w, x, z) => { const g = new THREE.Group(); const t = cyl(r, w, MAT.rubber, 0, 0, 0, r, 20); t.rotation.z = Math.PI / 2; const hub = cyl(r * 0.55, w + 0.01, MAT.steel, 0, 0, 0, r * 0.55, 14); hub.rotation.z = Math.PI / 2; g.add(t, hub); g.position.set(x, r, z); return g; };
  const lampM = M(0xfff3d6, { emissive: 0xffe9b8, emissiveIntensity: 0.6 }), tailM = M(0xc8302a, { emissive: 0x7a1410, emissiveIntensity: 0.5 });
  const paint = (c) => col(c, { roughness: 0.55, metalness: 0.12 });
  const lean = (m, rx) => { m.rotation.x = rx; return m; };
  // A car's windows are see-through, so a door or hood mount shows who sits inside (car interior coverage).
  const carGlass = M(0x1b232b, { transparent: true, opacity: 0.3, roughness: 0.15, metalness: 0.3, depthWrite: false });

  // ---------- vehicles ----------
  // One body builder: a lower shell, a cabin set back from the nose, glass, lamps and wheels.
  const SHAPES = {
    hatch: { hood: 0.22, boot: 0.02, belt: 0.52, rake: 0.1, wr: 0.3 }, sedan: { hood: 0.24, boot: 0.2, belt: 0.55, rake: 0.1, wr: 0.32 },
    suv: { hood: 0.24, boot: 0.03, belt: 0.56, rake: 0.06, wr: 0.38 }, van: { hood: 0.1, boot: 0.0, belt: 0.5, rake: 0.04, wr: 0.36 },
    pickup: { hood: 0.24, boot: 0.34, belt: 0.52, rake: 0.05, wr: 0.4 }, bus: { hood: 0.0, boot: 0.0, belt: 0.36, rake: 0.01, wr: 0.5 },
  };
  function vehicle(p) {
    const s = SHAPES[p.shape] || SHAPES.sedan, L = p.length, W = p.width, H = p.height, mat = paint(p.color), wr = Math.min(s.wr, H * 0.24), clear = wr * 0.55;
    const beltY = clear + (H - clear) * s.belt, g = G();
    g.add(box(W, beltY - clear, L, mat, 0, (beltY + clear) / 2, 0));
    const cabL = L * (1 - s.hood - s.boot), cabZ = -L / 2 + L * s.hood + cabL / 2, cabH = H - beltY;
    g.add(box(W * 0.94, cabH, cabL, carGlass, 0, beltY + cabH / 2, cabZ));
    g.add(box(W * 0.96, cabH * 0.12, cabL * (1 - s.rake * 2), mat, 0, H - cabH * 0.06, cabZ)); // roof
    for (const sx of [-1, 1]) for (const k of [0.02, 0.98, p.shape === 'bus' || p.shape === 'van' ? 0.5 : 0.52]) g.add(box(0.06, cabH, 0.07, mat, sx * W * 0.47, beltY + cabH / 2, cabZ - cabL / 2 + cabL * k)); // pillars
    if (p.shape === 'pickup') { const bl = L * s.boot; for (const sx of [-1, 1]) g.add(box(0.05, 0.28, bl, mat, sx * (W / 2 - 0.025), beltY + 0.14, L / 2 - bl / 2)); g.add(box(W, 0.28, 0.05, mat, 0, beltY + 0.14, L / 2 - 0.025)); }
    const axF = -L / 2 + Math.max(wr * 1.6, L * 0.17), axR = L / 2 - Math.max(wr * 1.6, L * 0.19);
    for (const sx of [-1, 1]) { g.add(wheel(wr, 0.2, sx * (W / 2 - 0.09), axF), wheel(wr, 0.2, sx * (W / 2 - 0.09), axR)); if (L > 9) g.add(wheel(wr, 0.2, sx * (W / 2 - 0.09), axR - wr * 2.3)); }
    for (const sx of [-1, 1]) g.add(box(W * 0.2, 0.09, 0.03, lampM, sx * W * 0.34, beltY - 0.14, -L / 2 - 0.005), box(W * 0.2, 0.09, 0.03, tailM, sx * W * 0.34, beltY - 0.14, L / 2 + 0.005));
    g.add(box(W * 0.3, 0.1, 0.02, MAT.dark, 0, clear + 0.16, -L / 2 - 0.006));
    if (p.bar) { g.add(box(W * 0.6, 0.09, 0.22, MAT.dark, 0, H + 0.045, cabZ)); for (const [sx, m] of [[-1, M(0x2a5bd7, { emissive: 0x1a3fa8, emissiveIntensity: 0.8 })], [1, M(0xd7302a, { emissive: 0xa81a1a, emissiveIntensity: 0.8 })]]) g.add(box(W * 0.27, 0.11, 0.2, m, sx * W * 0.16, H + 0.07, cabZ)); }
    if (p.stripe) g.add(box(W + 0.01, 0.16, L * 0.8, col(p.stripe), 0, beltY - 0.1, 0));
    return g;
  }
  const vp = (shape, L, W, H, color = '#59626b') => ({ shape: F('Body', shape, [['hatch', 'Hatchback'], ['sedan', 'Saloon'], ['suv', 'SUV'], ['van', 'Van'], ['pickup', 'Pickup'], ['bus', 'Bus or coach']]), length: N('Length', L, 2.4, 18), width: N('Width', W, 1.2, 2.8), height: N('Height', H, 1, 4.2), color: C('Colour', color) });
  function truck(p) {
    const L = p.length, W = p.width, H = p.height, cab = Math.min(2.2, L * 0.28), g = G(), mat = paint(p.color);
    g.add(box(W * 0.96, 1.7, cab, mat, 0, 0.95 + 0.85, -L / 2 + cab / 2), box(W * 0.9, 0.7, 0.04, MAT.glass, 0, 2.2, -L / 2 - 0.005));
    g.add(box(W, H - 1.05, L - cab - 0.12, col(p.box || '#e8e6e0', { roughness: 0.7 }), 0, 1.05 + (H - 1.05) / 2, -L / 2 + cab + 0.12 + (L - cab - 0.12) / 2));
    g.add(box(W * 0.7, 0.22, L * 0.92, MAT.dark, 0, 0.82, 0));
    for (const sx of [-1, 1]) g.add(wheel(0.48, 0.28, sx * (W / 2 - 0.14), -L / 2 + cab * 0.55), wheel(0.48, 0.28, sx * (W / 2 - 0.14), L / 2 - L * 0.2), box(0.26, 0.1, 0.03, lampM, sx * W * 0.32, 1.1, -L / 2 - 0.005));
    return g;
  }
  function rickshaw(p) {
    const mat = paint(p.color), top = col(p.top || '#1c1c1e', { roughness: 0.9 }), g = G();
    g.add(box(1.28, 0.5, 1.5, mat, 0, 0.55, 0.45), box(0.7, 0.6, 0.75, mat, 0, 0.6, -0.72), box(0.5, 0.45, 0.25, mat, 0, 0.5, -1.18));
    g.add(lean(box(1.0, 0.62, 0.03, MAT.glass, 0, 1.25, -0.98), -0.2));
    g.add(box(1.3, 0.06, 1.95, top, 0, 1.68, 0.2), box(1.28, 0.75, 0.04, top, 0, 1.3, 1.19));
    for (const sx of [-1, 1]) g.add(cyl(0.02, 0.85, MAT.dark, sx * 0.62, 1.25, -0.72), cyl(0.02, 0.85, MAT.dark, sx * 0.62, 1.25, 0.25), wheel(0.2, 0.11, sx * 0.56, 0.85));
    g.add(wheel(0.2, 0.11, 0, -1.05), box(1.1, 0.12, 0.45, MAT.dark, 0, 0.82, 0.8), box(0.1, 0.1, 0.03, lampM, 0, 0.78, -1.31));
    return g;
  }
  function twoWheeler(p) {
    const mat = paint(p.color), g = G(), k = p.kind, r = k === 'cycle' ? 0.34 : k === 'scooter' ? 0.2 : 0.3, wb = k === 'cycle' ? 1.05 : k === 'scooter' ? 1.25 : 1.4, w = k === 'cycle' ? 0.035 : 0.12;
    g.add(wheel(r, w, 0, -wb / 2), wheel(r, w, 0, wb / 2));
    const seatY = k === 'cycle' ? 0.95 : 0.8;
    if (k === 'cycle') g.add(bar(V(0, r, wb / 2), V(0, seatY, 0.18), 0.015, mat), bar(V(0, seatY - 0.05, 0.18), V(0, 0.85, -wb / 2 + 0.12), 0.015, mat), bar(V(0, r, 0.0), V(0, 0.85, -wb / 2 + 0.12), 0.015, mat), bar(V(0, r, 0), V(0, seatY, 0.18), 0.015, mat), bar(V(0, r, 0), V(0, r, wb / 2), 0.012, mat));
    else if (k === 'scooter') g.add(box(0.34, 0.3, 0.75, mat, 0, 0.48, 0.3), box(0.3, 0.06, 0.45, mat, 0, 0.27, -0.2), lean(box(0.36, 0.62, 0.06, mat, 0, 0.6, -0.5), 0.2));
    else g.add(box(0.26, 0.3, 0.55, MAT.steel, 0, 0.45, 0), lean(box(0.3, 0.2, 0.5, mat, 0, 0.78, -0.2), 0.08), box(0.2, 0.08, 0.5, MAT.dark, 0, 0.55, 0.52));
    g.add(box(k === 'cycle' ? 0.16 : 0.3, 0.07, k === 'cycle' ? 0.26 : 0.62, MAT.black, 0, seatY, k === 'cycle' ? 0.2 : 0.3));
    g.add(bar(V(0, r, -wb / 2), V(0, 1.02, -wb / 2 + 0.2), 0.02, MAT.steel), bar(V(-0.3, 1.04, -wb / 2 + 0.2), V(0.3, 1.04, -wb / 2 + 0.2), 0.014, MAT.dark));
    if (k !== 'cycle') g.add(sph(0.07, lampM, 0, 0.9, -wb / 2 + 0.08));
    return g;
  }
  // ---------- animals: read as a size and a direction, nothing more ----------
  function quadruped(p) {
    const Hh = p.height, Lb = p.length, mat = col(p.color, { roughness: 0.95 }), leg = Hh * 0.52, r = Hh * (p.kind === 'dog' ? 0.17 : 0.2), g = G();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.05, Lb - 2 * r), 4, 12), mat); body.rotation.x = Math.PI / 2; body.position.y = leg + r * 0.8; g.add(body);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(r * 0.26, leg, mat, sx * r * 0.6, leg / 2, sz * (Lb / 2 - r * 0.8), r * 0.34, 8));
    const neck = p.kind === 'horse' ? 0.75 : p.kind === 'cow' ? 0.35 : 0.3, top = V(0, leg + r * 1.2 + Hh * neck * 0.55, -Lb / 2 - Hh * neck * 0.35);
    g.add(bar(V(0, leg + r, -Lb / 2 + r * 0.6), top, r * 0.5, mat));
    const head = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.42, r * 0.9, 4, 8), mat); head.rotation.x = Math.PI / 2 - 0.5; head.position.copy(top).add(V(0, -r * 0.1, -r * 0.6)); g.add(head);
    g.add(bar(V(0, leg + r * 1.3, Lb / 2 - r * 0.3), V(0, leg + (p.kind === 'dog' ? r * 2 : r * 0.1), Lb / 2 + r * (p.kind === 'dog' ? 0.6 : 0.2)), r * 0.12, mat));
    return g;
  }
  // ---------- furniture ----------
  function sofa(p) {
    const w = p.width, d = 0.9, mat = col(p.color, { roughness: 0.95 }), g = G();
    g.add(box(w, 0.22, d, mat, 0, 0.31, 0), box(w, 0.5, 0.2, mat, 0, 0.65, d / 2 - 0.1));
    for (const sx of [-1, 1]) g.add(box(0.18, 0.42, d, mat, sx * (w / 2 - 0.09), 0.41, 0));
    const n = Math.max(1, Math.round((w - 0.36) / 0.62)), cw = (w - 0.36) / n;
    for (let i = 0; i < n; i++) g.add(box(cw - 0.03, 0.13, d - 0.26, col(p.color, { roughness: 1 }), -w / 2 + 0.18 + cw * (i + 0.5), 0.48, -0.06));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.025, 0.2, MAT.dark, sx * (w / 2 - 0.1), 0.1, sz * (d / 2 - 0.1)));
    return g;
  }
  function bed(p) {
    const w = p.width, L = 2.0, g = G(), sheet = col(p.color, { roughness: 1 });
    g.add(box(w, 0.28, L, MAT.wood, 0, 0.2, 0), box(w - 0.04, 0.22, L - 0.04, M(0xf2efe8, { roughness: 1 }), 0, 0.45, 0), box(w, 0.85, 0.06, MAT.wood, 0, 0.55, L / 2));
    g.add(box(w - 0.02, 0.06, L * 0.62, sheet, 0, 0.58, -L * 0.17));
    const n = w > 1.3 ? 2 : 1; for (let i = 0; i < n; i++) g.add(box(0.6, 0.12, 0.38, M(0xffffff, { roughness: 1 }), n === 2 ? (i ? 0.36 : -0.36) * (w / 1.5) : 0, 0.62, L / 2 - 0.3));
    return g;
  }
  const legs4 = (w, d, hgt, r = 0.02, mat = MAT.dark, inset = 0.05) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => cyl(r, hgt, mat, sx * (w / 2 - inset), hgt / 2, sz * (d / 2 - inset))));
  function seat(p) {
    const k = p.kind, g = G(), mat = col(p.color, { roughness: 0.9 });
    if (k === 'office') { g.add(cyl(0.03, 0.4, MAT.steel, 0, 0.26, 0)); for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; g.add(bar(V(0, 0.08, 0), V(Math.cos(a) * 0.3, 0.05, Math.sin(a) * 0.3), 0.018, MAT.dark)); } g.add(box(0.48, 0.08, 0.46, mat, 0, 0.48, 0), lean(box(0.44, 0.55, 0.06, mat, 0, 0.82, 0.24), 0.12)); for (const sx of [-1, 1]) g.add(box(0.05, 0.03, 0.28, MAT.dark, sx * 0.27, 0.68, 0.02)); }
    else if (k === 'stool') { const hh = p.height || 0.75; g.add(cyl(0.17, 0.05, mat, 0, hh, 0)); for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.78; g.add(bar(V(Math.cos(a) * 0.1, hh, Math.sin(a) * 0.1), V(Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2), 0.014, MAT.steel)); } g.add((() => { const t = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.01, 6, 20), MAT.steel); t.rotation.x = Math.PI / 2; t.position.y = hh * 0.35; return t; })()); }
    else if (k === 'arm') { g.add(box(0.8, 0.24, 0.8, mat, 0, 0.3, 0), box(0.8, 0.5, 0.18, mat, 0, 0.62, 0.31)); for (const sx of [-1, 1]) g.add(box(0.16, 0.4, 0.8, mat, sx * 0.32, 0.42, 0)); g.add(...legs4(0.8, 0.8, 0.18, 0.025, MAT.dark, 0.08)); }
    else if (k === 'bench') { const w = p.width || 1.6; g.add(box(w, 0.05, 0.4, MAT.wood, 0, 0.45, 0), lean(box(w, 0.4, 0.04, MAT.wood, 0, 0.72, 0.2), 0.15)); for (const sx of [-1, 1]) g.add(box(0.06, 0.45, 0.42, MAT.dark, sx * (w / 2 - 0.12), 0.225, 0)); }
    else { g.add(box(0.44, 0.04, 0.44, mat, 0, 0.46, 0), box(0.44, 0.44, 0.03, mat, 0, 0.72, 0.2), ...legs4(0.44, 0.44, 0.46, 0.017, MAT.dark, 0.03)); }
    return g;
  }
  function desk(p) { const w = p.width, d = p.depth, hh = p.height, g = G(box(w, 0.04, d, MAT.wood, 0, hh, 0)); for (const sx of [-1, 1]) g.add(box(0.04, hh, d - 0.06, MAT.dark, sx * (w / 2 - 0.04), hh / 2, 0)); g.add(box(w - 0.1, 0.3, 0.02, MAT.dark, 0, hh - 0.2, d / 2 - 0.06)); if (p.monitor) g.add(box(0.56, 0.33, 0.02, MAT.black, 0, hh + 0.34, 0.1), cyl(0.012, 0.16, MAT.steel, 0, hh + 0.1, 0.11), box(0.2, 0.012, 0.14, MAT.steel, 0, hh + 0.026, 0.11), box(0.4, 0.012, 0.13, MAT.dark, 0, hh + 0.026, -0.14)); return g; }
  function cabinet(p) {
    const w = p.width, d = p.depth, hh = p.height, mat = p.kind === 'fridge' ? M(0xdcdfe2, { metalness: 0.5, roughness: 0.4 }) : col(p.color, { roughness: 0.8 }), g = G();
    if (p.kind === 'shelf') { g.add(box(w, hh, 0.02, mat, 0, hh / 2, d / 2 - 0.01)); for (const sx of [-1, 1]) g.add(box(0.025, hh, d, mat, sx * (w / 2 - 0.0125), hh / 2, 0)); const n = Math.max(2, Math.round(hh / 0.36)); for (let i = 0; i <= n; i++) g.add(box(w, 0.022, d, mat, 0, 0.011 + (i / n) * (hh - 0.022), 0)); for (let i = 0; i < n; i++) g.add(box(w * 0.7, 0.36 * 0.6, d * 0.6, col(['#7d5a4a', '#3d5a73', '#a0a48a', '#70455a'][i % 4], { roughness: 1 }), -w * 0.1 * ((i % 3) - 1), (i / n) * (hh - 0.022) + 0.13, 0)); }
    else { g.add(box(w, hh, d, mat, 0, hh / 2, 0)); if (p.kind === 'counter') g.add(box(w + 0.04, 0.04, d + 0.04, M(0x3a3d41, { roughness: 0.4 }), 0, hh + 0.02, 0)); else { g.add(box(0.008, hh * 0.92, 0.005, MAT.black, 0, hh / 2, -d / 2 - 0.003)); for (const sx of [-1, 1]) g.add(box(0.02, 0.22, 0.03, MAT.steel, sx * 0.05, hh * 0.52, -d / 2 - 0.02)); } }
    return g;
  }
  function tv(p) { const s = p.size * 0.0254, w = s * 0.872, hh = s * 0.49, g = G(), y = p.mount === 'stand' ? 1.25 : 0.55 + hh / 2; g.add(box(w, hh, 0.04, MAT.black, 0, y, 0), box(w - 0.03, hh - 0.03, 0.005, MAT.glass, 0, y, -0.022)); if (p.mount === 'stand') { g.add(cyl(0.03, y, MAT.steel, 0, y / 2, 0.05)); for (const sx of [-1, 1]) g.add(bar(V(0, 0.04, 0.05), V(sx * 0.4, 0.04, -0.25), 0.02, MAT.dark), bar(V(0, 0.04, 0.05), V(sx * 0.4, 0.04, 0.35), 0.02, MAT.dark)); } else g.add(box(w * 1.1, 0.5, 0.4, MAT.wood, 0, 0.25, 0), box(w * 0.3, 0.05, 0.2, MAT.dark, 0, 0.52, 0)); return g; }
  // ---------- set build ----------
  function flat(p) {
    const w = p.width, hh = p.height, t = 0.1, mat = col(p.color, { roughness: 0.95, side: THREE.DoubleSide }), g = G();
    if (p.kind === 'wall') g.add(box(w, hh, t, mat, 0, hh / 2, 0));
    else {
      const ow = p.kind === 'door' ? 0.9 : Math.min(w - 0.6, 1.4), oh = p.kind === 'door' ? 2.05 : 1.2, oy = p.kind === 'door' ? 0 : 0.95, side = (w - ow) / 2;
      for (const sx of [-1, 1]) g.add(box(side, hh, t, mat, sx * (ow / 2 + side / 2), hh / 2, 0));
      g.add(box(ow, hh - oy - oh, t, mat, 0, oy + oh + (hh - oy - oh) / 2, 0)); if (oy > 0) g.add(box(ow, oy, t, mat, 0, oy / 2, 0));
      if (p.kind === 'door') { const leaf = new THREE.Group(); leaf.add(box(ow - 0.02, oh - 0.02, 0.04, MAT.wood, (ow - 0.02) / 2, oh / 2, 0), sph(0.03, MAT.steel, ow - 0.1, 1.0, -0.05)); leaf.position.set(-ow / 2, 0, 0); leaf.rotation.y = THREE.MathUtils.degToRad(p.open || 0); g.add(leaf); }
      else g.add(box(ow, oh, 0.01, M(0x9fc4d8, { transparent: true, opacity: 0.28, roughness: 0.1 }), 0, oy + oh / 2, 0), box(0.03, oh, 0.05, MAT.wood, 0, oy + oh / 2, 0), box(ow, 0.03, 0.05, MAT.wood, 0, oy + oh / 2, 0));
    }
    for (const sx of [-1, 1]) g.add(bar(V(sx * (w / 2 - 0.3), hh * 0.7, t / 2), V(sx * (w / 2 - 0.3), 0, hh * 0.38), 0.02, MAT.wood)); // braces at the back
    return g;
  }
  function screen(p) { // chroma or LED wall
    const w = p.width, hh = p.height, led = p.kind === 'led', mat = led ? M(0x0d1014, { roughness: 0.3, emissive: 0x1c2b3a, emissiveIntensity: 0.5 }) : col(p.color === 'blue' ? '#1f4fd0' : '#19b24b', { roughness: 0.95, side: THREE.DoubleSide }), g = G();
    const curve = led ? THREE.MathUtils.degToRad(p.curve || 0) : 0, n = curve > 0.01 ? Math.max(4, Math.round(w / 0.5)) : 1;
    if (n === 1) g.add(box(w, hh, led ? 0.09 : 0.02, mat, 0, (led ? 0.08 : 0.1) + hh / 2, 0));
    else { const R = w / curve; for (let i = 0; i < n; i++) { const a = -curve / 2 + curve * ((i + 0.5) / n), m = box(w / n + 0.005, hh, 0.09, mat, Math.sin(a) * R, 0.08 + hh / 2, R - Math.cos(a) * R - 0.0); m.rotation.y = -a; g.add(m); } }
    if (!led) { for (const sx of [-1, 1]) { g.add(cyl(0.025, hh + 0.2, MAT.steel, sx * (w / 2 + 0.03), (hh + 0.2) / 2, 0)); g.add(bar(V(sx * (w / 2 + 0.03), 0.02, -0.5), V(sx * (w / 2 + 0.03), 0.02, 0.5), 0.02, MAT.steel)); } g.add(bar(V(-w / 2, hh + 0.12, 0), V(w / 2, hh + 0.12, 0), 0.02, MAT.steel)); if (p.floor) g.add(box(w, 0.012, p.floor, mat, 0, 0.006, -p.floor / 2)); }
    return g;
  }
  function stairs(p) { const n = Math.max(1, Math.round(p.height / 0.175)), rise = p.height / n, go = 0.27, w = p.width, mat = col('#8b8f94', { roughness: 0.9 }), g = G(); for (let i = 0; i < n; i++) g.add(box(w, rise * (i + 1), go, mat, 0, (rise * (i + 1)) / 2, n * go / 2 - go * (i + 0.5))); return g; }
  function riser(p) { const g = G(box(p.width, 0.04, p.depth, MAT.dark, 0, p.height - 0.02, 0)); g.add(...legs4(p.width, p.depth, p.height - 0.04, 0.024, MAT.steel, 0.06)); if (p.ramp) g.add((() => { const L = Math.hypot(p.ramp, p.height), m = box(p.width, 0.03, L, MAT.dark, 0, p.height / 2, -p.depth / 2 - p.ramp / 2); m.rotation.x = -Math.atan2(p.height, p.ramp); return m; })()); return g; }
  function pillar(p) { const mat = col(p.color, { roughness: 0.95 }); return p.round ? G(cyl(p.width / 2, p.height, mat, 0, p.height / 2, 0, p.width / 2, 24)) : G(box(p.width, p.height, p.width, mat, 0, p.height / 2, 0)); }
  function truss(p) { const w = p.width, hh = p.height, g = G(); const run = (a, b) => { const d = 0.145; for (const [dx, dy] of [[-d, -d], [d, -d], [-d, d], [d, d]]) { const o = a.x === b.x ? V(dx, 0, dy) : V(0, dx, dy); g.add(bar(a.clone().add(o), b.clone().add(o), 0.025, MAT.steel)); } }; for (const sx of [-1, 1]) { run(V(sx * w / 2, 0, 0), V(sx * w / 2, hh, 0)); g.add(box(0.6, 0.02, 0.6, MAT.dark, sx * w / 2, 0.01, 0)); } run(V(-w / 2, hh, 0), V(w / 2, hh, 0)); return g; }
  // ---------- street and outdoors ----------
  function tree(p) { const hh = p.height, g = G(cyl(hh * 0.035, hh * 0.45, col('#5a4636', { roughness: 1 }), 0, hh * 0.225, 0, hh * 0.022, 8)), leaf = col(p.color || '#3f6b3a', { roughness: 1 }); if (p.kind === 'palm') { g.children[0].scale.y = 2; g.children[0].position.y = hh * 0.45; for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; g.add(bar(V(0, hh * 0.9, 0), V(Math.cos(a) * hh * 0.28, hh * 0.78, Math.sin(a) * hh * 0.28), hh * 0.02, leaf)); } } else if (p.kind === 'conifer') { const c = new THREE.Mesh(new THREE.ConeGeometry(hh * 0.22, hh * 0.75, 12), leaf); c.position.y = hh * 0.62; g.add(c); } else { for (const [x, y, z, r] of [[0, 0.68, 0, 0.3], [0.16, 0.6, 0.1, 0.22], [-0.15, 0.62, -0.08, 0.22], [0, 0.82, 0.05, 0.2]]) g.add(sph(hh * r, leaf, hh * x, hh * y, hh * z)); } return g; }
  function street(p) {
    const k = p.kind, g = G();
    if (k === 'lamp') { const hh = p.height || 7; g.add(cyl(0.07, hh, MAT.steel, 0, hh / 2, 0, 0.045, 10), bar(V(0, hh, 0), V(0, hh + 0.15, -1.3), 0.035, MAT.steel), box(0.22, 0.08, 0.55, MAT.dark, 0, hh + 0.12, -1.4), box(0.16, 0.02, 0.4, lampM, 0, hh + 0.07, -1.4)); }
    else if (k === 'signal') { g.add(cyl(0.06, 3.4, MAT.dark, 0, 1.7, 0), box(0.3, 0.9, 0.24, MAT.black, 0, 3.4, -0.02)); [[0xd7302a, 3.7], [0xe8a020, 3.4], [0x2fae4f, 3.1]].forEach(([c, y]) => g.add(sph(0.09, M(c, { emissive: c, emissiveIntensity: 0.6 }), 0, y, -0.14))); }
    else if (k === 'cone') { const c = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.7, 14), M(0xf06a1c)); c.position.y = 0.37; g.add(box(0.38, 0.03, 0.38, M(0xf06a1c), 0, 0.015, 0), c, cyl(0.085, 0.1, M(0xf4f4f4), 0, 0.42, 0, 0.065, 14)); }
    else if (k === 'barrier') { const w = p.width || 2; g.add(box(w, 0.22, 0.04, M(0xf2c230), 0, 0.95, 0), box(w, 0.22, 0.04, M(0xf2c230), 0, 0.55, 0)); for (const sx of [-1, 1]) g.add(cyl(0.02, 1.1, MAT.steel, sx * (w / 2 - 0.08), 0.55, 0), bar(V(sx * (w / 2 - 0.08), 0.02, -0.3), V(sx * (w / 2 - 0.08), 0.02, 0.3), 0.02, MAT.steel)); }
    else if (k === 'crowd') { const w = 2.3; for (const y of [0.05, 1.08]) g.add(bar(V(-w / 2, y + 0.02, 0), V(w / 2, y + 0.02, 0), 0.018, MAT.steel)); for (let i = 0; i <= 14; i++) g.add(cyl(0.008, 1.03, MAT.steel, -w / 2 + (w * i) / 14, 0.585, 0)); for (const sx of [-1, 1]) g.add(bar(V(sx * (w / 2 - 0.2), 0.02, -0.3), V(sx * (w / 2 - 0.2), 0.02, 0.3), 0.018, MAT.steel)); }
    else if (k === 'jersey') { const w = p.width || 3; g.add(box(w, 0.25, 0.6, M(0xb9bcbf, { roughness: 1 }), 0, 0.125, 0), box(w, 0.56, 0.24, M(0xb9bcbf, { roughness: 1 }), 0, 0.53, 0)); }
    else if (k === 'bin') { g.add(cyl(0.26, 0.9, M(0x2f5f3a), 0, 0.45, 0, 0.3, 14), cyl(0.31, 0.05, MAT.dark, 0, 0.93, 0, 0.31, 14)); }
    else if (k === 'stall') { const w = 2.2; g.add(box(w, 0.05, 1.0, MAT.wood, 0, 0.85, 0), ...legs4(w, 1.0, 0.85, 0.025, MAT.wood, 0.05), lean(box(w + 0.3, 0.02, 1.5, col(p.color || '#c8452f', { roughness: 1, side: THREE.DoubleSide }), 0, 2.15, -0.1), 0.14)); for (const sx of [-1, 1]) g.add(cyl(0.02, 2.2, MAT.wood, sx * (w / 2 - 0.05), 1.1, 0.45)); for (const [x, c] of [[-0.6, '#d9a441'], [0, '#8cb04a'], [0.6, '#c95d3a']]) g.add(box(0.5, 0.14, 0.6, col(c, { roughness: 1 }), x, 0.95, 0)); }
    else if (k === 'shelter') { const w = 3.6; g.add(box(w, 0.06, 1.5, MAT.dark, 0, 2.5, 0), box(w, 2.2, 0.03, M(0x9fc4d8, { transparent: true, opacity: 0.3 }), 0, 1.25, 0.7), box(w * 0.7, 0.05, 0.38, MAT.steel, 0, 0.48, 0.45)); for (const sx of [-1, 1]) g.add(cyl(0.04, 2.5, MAT.steel, sx * (w / 2 - 0.08), 1.25, 0.7)); }
    else if (k === 'sign') { const w = p.width || 3, hh = p.height || 4.5; g.add(box(w, w * 0.5, 0.08, col(p.color || '#e9e6dd', { roughness: 0.8 }), 0, hh - w * 0.25, 0)); for (const sx of [-1, 1]) g.add(cyl(0.05, hh - w * 0.5, MAT.steel, sx * w * 0.3, (hh - w * 0.5) / 2, 0.05)); }
    return g;
  }
  // ---------- production base ----------
  function tent(p) { const w = p.size, hh = 2.1, g = G(), fab = col(p.color || '#f1f1ee', { roughness: 1, side: THREE.DoubleSide }); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.02, hh, MAT.steel, sx * (w / 2 - 0.03), hh / 2, sz * (w / 2 - 0.03))); const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.72, 0.85, 4), fab); roof.rotation.y = Math.PI / 4; roof.position.y = hh + 0.42; g.add(roof, box(w, 0.22, 0.01, fab, 0, hh - 0.1, w / 2), box(w, 0.22, 0.01, fab, 0, hh - 0.1, -w / 2), box(0.01, 0.22, w, fab, w / 2, hh - 0.1, 0), box(0.01, 0.22, w, fab, -w / 2, hh - 0.1, 0)); return g; }
  function prod(p) {
    const k = p.kind, g = G();
    if (k === 'genny') { g.add(box(1.1, 0.95, 2.1, M(0xd9b21c, { roughness: 0.6 }), 0, 0.95, 0), box(1.0, 0.1, 2.6, MAT.dark, 0, 0.42, -0.2), bar(V(0, 0.45, -1.5), V(0, 0.45, -2.3), 0.03, MAT.steel)); for (const sx of [-1, 1]) g.add(wheel(0.3, 0.18, sx * 0.62, 0.15)); }
    else if (k === 'cart') { g.add(box(0.62, 0.03, 1.2, MAT.steel, 0, 0.4, 0), box(0.62, 0.03, 1.2, MAT.steel, 0, 1.0, 0)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.015, 0.75, MAT.steel, sx * 0.29, 0.66, sz * 0.57)); for (const sx of [-1, 1]) g.add(wheel(0.13, 0.07, sx * 0.34, 0.42), wheel(0.1, 0.05, sx * 0.3, -0.5)); g.add(box(0.4, 0.3, 0.45, MAT.black, 0, 1.17, 0.2), box(0.3, 0.2, 0.35, MAT.dark, 0, 0.52, -0.2), bar(V(-0.29, 1.0, 0.6), V(-0.29, 1.25, 0.72), 0.015, MAT.steel), bar(V(0.29, 1.0, 0.6), V(0.29, 1.25, 0.72), 0.015, MAT.steel)); }
    else if (k === 'monitor') { g.add(box(0.6, 0.36, 0.06, MAT.black, 0, 1.45, 0), box(0.56, 0.32, 0.005, MAT.glass, 0, 1.45, -0.032), cyl(0.02, 1.3, MAT.steel, 0, 0.65, 0.02)); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; g.add(bar(V(0, 0.3, 0.02), V(Math.cos(a) * 0.42, 0.01, Math.sin(a) * 0.42 + 0.02), 0.012, MAT.steel)); } for (const sx of [-1, 1]) g.add(lean(box(0.02, 0.36, 0.22, MAT.black, sx * 0.31, 1.45, -0.12), 0)); }
    else if (k === 'makeup') { g.add(box(1.1, 0.04, 0.5, MAT.wood, 0, 0.78, 0), ...legs4(1.1, 0.5, 0.78), box(0.9, 0.7, 0.03, M(0xc9d6dc, { metalness: 0.7, roughness: 0.15 }), 0, 1.25, 0.22)); for (const sx of [-1, 1]) for (const y of [1.0, 1.25, 1.5]) g.add(sph(0.03, lampM, sx * 0.48, y, 0.2)); }
    else if (k === 'ladder') { const hh = p.height || 2.4, sp = hh * 0.28; for (const sx of [-1, 1]) g.add(bar(V(sx * 0.28, 0, -sp), V(sx * 0.2, hh, 0), 0.02, M(0xd98a1e)), bar(V(sx * 0.28, 0, sp), V(sx * 0.2, hh, 0), 0.018, M(0xd98a1e))); const n = Math.round(hh / 0.3); for (let i = 1; i < n; i++) { const k2 = i / n; g.add(box(0.56 - 0.16 * k2, 0.025, 0.08, MAT.steel, 0, hh * k2, -sp * (1 - k2))); } g.add(box(0.36, 0.04, 0.16, MAT.steel, 0, hh, 0)); }
    else if (k === 'cases') { for (const [x, y, z, w, hh, d] of [[0, 0.2, 0, 0.8, 0.4, 0.55], [0.03, 0.56, 0.02, 0.62, 0.32, 0.5], [-0.75, 0.3, 0.05, 0.55, 0.6, 0.45]]) { g.add(box(w, hh, d, MAT.black, x, y, z), box(w + 0.01, 0.02, d + 0.01, MAT.steel, x, y + hh * 0.25, z)); } }
    return g;
  }
  // ---------- hand props and dressing ----------
  function thing(p) {
    const k = p.kind, g = G();
    if (k === 'suitcase') g.add(box(0.46, 0.68, 0.27, col(p.color || '#3d4f73', { roughness: 0.6 }), 0, 0.4, 0), bar(V(-0.12, 0.74, 0.1), V(-0.12, 1.02, 0.1), 0.01, MAT.steel), bar(V(0.12, 0.74, 0.1), V(0.12, 1.02, 0.1), 0.01, MAT.steel), bar(V(-0.12, 1.02, 0.1), V(0.12, 1.02, 0.1), 0.014, MAT.dark), cyl(0.03, 0.04, MAT.dark, -0.18, 0.03, 0.08), cyl(0.03, 0.04, MAT.dark, 0.18, 0.03, 0.08));
    else if (k === 'crate') { const s = p.size || 0.6; g.add(box(s, s, s, MAT.wood, 0, s / 2, 0)); for (const y of [0.12, 0.5, 0.88]) g.add(box(s + 0.02, s * 0.1, s + 0.02, M(0x8f6c41), 0, s * y, 0)); }
    else if (k === 'carton') { const s = p.size || 0.45; g.add(box(s * 1.2, s, s, M(0xb48c5c, { roughness: 1 }), 0, s / 2, 0), box(s * 1.21, 0.004, 0.06, M(0xd8c8a0), 0, s + 0.002, 0)); }
    else if (k === 'drum') g.add(cyl(0.29, 0.88, col(p.color || '#2c5f8a', { roughness: 0.5, metalness: 0.4 }), 0, 0.44, 0, 0.29, 20), cyl(0.3, 0.03, MAT.dark, 0, 0.3, 0, 0.3, 20), cyl(0.3, 0.03, MAT.dark, 0, 0.6, 0, 0.3, 20));
    else if (k === 'wheelchair') { for (const sx of [-1, 1]) { g.add(wheel(0.3, 0.035, sx * 0.3, 0.1), wheel(0.09, 0.03, sx * 0.24, -0.4), bar(V(sx * 0.24, 0.5, 0.2), V(sx * 0.24, 0.95, 0.28), 0.014, MAT.steel), bar(V(sx * 0.24, 0.5, 0.2), V(sx * 0.24, 0.5, -0.25), 0.014, MAT.steel), bar(V(sx * 0.24, 0.5, -0.25), V(sx * 0.24, 0.12, -0.4), 0.014, MAT.steel)); } g.add(box(0.46, 0.03, 0.42, MAT.black, 0, 0.5, 0), box(0.46, 0.4, 0.02, MAT.black, 0, 0.74, 0.22), box(0.36, 0.02, 0.14, MAT.dark, 0, 0.16, -0.48)); }
    else if (k === 'gurney') { g.add(box(0.62, 0.08, 1.95, M(0xe9ecee, { roughness: 1 }), 0, 0.82, 0), box(0.6, 0.03, 1.9, MAT.steel, 0, 0.76, 0), box(0.5, 0.08, 0.35, M(0xffffff), 0, 0.9, 0.72)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cyl(0.015, 0.68, MAT.steel, sx * 0.27, 0.42, sz * 0.8), wheel(0.06, 0.03, sx * 0.27, sz * 0.8)); }
    else if (k === 'trolley') { g.add(box(0.5, 0.42, 0.8, M(0xaeb4b9, { transparent: true, opacity: 0.45, metalness: 0.6 }), 0, 0.72, 0), bar(V(-0.25, 1.0, 0.48), V(0.25, 1.0, 0.48), 0.014, M(0xd7302a))); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(wheel(0.05, 0.03, sx * 0.22, sz * 0.36), cyl(0.01, 0.42, MAT.steel, sx * 0.22, 0.3, sz * 0.36)); }
    else if (k === 'pram') { g.add(box(0.5, 0.3, 0.8, col(p.color || '#3d4a5a', { roughness: 1 }), 0, 0.72, 0), bar(V(-0.24, 0.85, 0.4), V(-0.24, 1.02, 0.62), 0.012, MAT.steel), bar(V(0.24, 0.85, 0.4), V(0.24, 1.02, 0.62), 0.012, MAT.steel), bar(V(-0.24, 1.02, 0.62), V(0.24, 1.02, 0.62), 0.014, MAT.dark)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(wheel(0.11, 0.03, sx * 0.27, sz * 0.3), bar(V(sx * 0.27, 0.11, sz * 0.3), V(sx * 0.2, 0.58, sz * 0.15), 0.01, MAT.steel)); }
    else if (k === 'lectern') g.add(box(0.5, 1.05, 0.4, MAT.wood, 0, 0.525, 0), lean(box(0.6, 0.03, 0.46, MAT.wood, 0, 1.1, 0), 0.25), bar(V(0.1, 1.1, 0), V(0.1, 1.32, -0.12), 0.006, MAT.dark), sph(0.02, MAT.black, 0.1, 1.33, -0.13));
    else if (k === 'micstand') { g.add(cyl(0.012, 1.5, MAT.dark, 0, 0.75, 0), cyl(0.14, 0.02, MAT.dark, 0, 0.01, 0, 0.14, 16), bar(V(0, 1.5, 0), V(0, 1.6, -0.12), 0.01, MAT.dark), sph(0.028, MAT.steel, 0, 1.62, -0.15)); }
    else if (k === 'plant') { g.add(cyl(0.16, 0.35, M(0xb86a45, { roughness: 1 }), 0, 0.175, 0, 0.2, 14)); for (const [x, y, z, r] of [[0, 0.75, 0, 0.3], [0.14, 0.6, 0.1, 0.22], [-0.14, 0.62, -0.06, 0.22]]) g.add(sph(r, M(0x3f6b3a, { roughness: 1 }), x, y, z)); }
    else if (k === 'laptop') g.add(box(0.33, 0.015, 0.23, MAT.steel, 0, 0.0075, 0), lean(box(0.33, 0.22, 0.008, MAT.black, 0, 0.115, 0.13), 0.25));
    return g;
  }

  const E = (id, group, name, build, o = {}) => ({ id, group, name, build, params: {}, ...o });
  const T = (...t) => t.join(' ');
  const veh = (id, name, shape, L, W, H, color, o = {}) => E(id, 'Vehicles', name, vehicle, { params: vp(shape, L, W, H, color), mover: true, ...o });
  return [
    veh('car', 'Saloon car', 'sedan', 4.6, 1.8, 1.45, '#59626b', { note: '4.6 × 1.8 m', tags: 'sedan car' }),
    veh('hatch', 'Hatchback', 'hatch', 3.85, 1.74, 1.52, '#b4322c', { note: '3.85 × 1.74 m', base: 'car', defaults: { shape: 'hatch', length: 3.85, width: 1.74, height: 1.52, color: '#b4322c' }, tags: 'small car' }),
    veh('suv', 'SUV', 'suv', 4.7, 1.9, 1.75, '#1d2023', { note: '4.7 × 1.9 m', base: 'car', defaults: { shape: 'suv', length: 4.7, width: 1.9, height: 1.75, color: '#1d2023' }, tags: 'jeep 4x4' }),
    veh('van', 'Van or people carrier', 'van', 5.4, 2.0, 2.3, '#e9e9e6', { note: '5.4 × 2.0 m', base: 'car', defaults: { shape: 'van', length: 5.4, width: 2.0, height: 2.3, color: '#e9e9e6' }, tags: 'tempo traveller minibus' }),
    veh('pickup', 'Pickup', 'pickup', 5.3, 1.86, 1.8, '#8a8f94', { note: '5.3 × 1.86 m', base: 'car', defaults: { shape: 'pickup', length: 5.3, width: 1.86, height: 1.8, color: '#8a8f94' }, tags: 'truck ute' }),
    veh('bus', 'Bus or coach', 'bus', 12, 2.55, 3.2, '#c9382c', { note: '12 × 2.55 m', base: 'car', defaults: { shape: 'bus', length: 12, width: 2.55, height: 3.2, color: '#c9382c' }, tags: 'coach' }),
    veh('police', 'Police car', 'sedan', 4.6, 1.8, 1.45, '#f2f2f0', { base: 'car', defaults: { color: '#f2f2f0', bar: true, stripe: '#1f3f8f' }, tags: 'cop patrol' }),
    veh('ambulance', 'Ambulance', 'van', 5.6, 2.0, 2.5, '#f4f4f2', { base: 'car', defaults: { shape: 'van', length: 5.6, width: 2.0, height: 2.5, color: '#f4f4f2', bar: true, stripe: '#d7302a' }, tags: 'emergency' }),
    E('truck', 'Vehicles', 'Box truck', truck, { mover: true, note: 'Grip or lighting truck, 7.5 m', params: { length: N('Length', 7.5, 4.5, 13), width: N('Width', 2.4, 1.9, 2.6), height: N('Height', 3.4, 2.4, 4.2), color: C('Cab colour', '#e6e6e3'), box: C('Box colour', '#e8e6e0') }, tags: 'lorry grip truck' }),
    E('rickshaw', 'Vehicles', 'Auto rickshaw', rickshaw, { mover: true, note: '2.64 × 1.3 m', params: { color: C('Colour', '#e7c21a'), top: C('Hood', '#1c1c1e') }, tags: 'auto tuk tuk three wheeler' }),
    E('motorbike', 'Vehicles', 'Motorbike', twoWheeler, { mover: true, params: { kind: F('Type', 'bike', [['bike', 'Motorbike'], ['scooter', 'Scooter'], ['cycle', 'Bicycle']]), color: C('Colour', '#1d2023') }, tags: 'motorcycle bike' }),
    E('scooter', 'Vehicles', 'Scooter', twoWheeler, { mover: true, base: 'motorbike', defaults: { kind: 'scooter', color: '#d9d4c7' }, tags: 'scooty moped' }),
    E('bicycle', 'Vehicles', 'Bicycle', twoWheeler, { mover: true, base: 'motorbike', defaults: { kind: 'cycle', color: '#2f6fb0' }, tags: 'cycle' }),

    E('dog', 'Animals', 'Dog', quadruped, { mover: true, params: { kind: F('Animal', 'dog', [['dog', 'Dog'], ['horse', 'Horse'], ['cow', 'Cow']]), height: N('Height at the back', 0.6, 0.2, 2), length: N('Body length', 0.7, 0.2, 2.6), color: C('Coat', '#8a6a4a') }, tags: 'pet animal' }),
    E('horse', 'Animals', 'Horse', quadruped, { mover: true, base: 'dog', defaults: { kind: 'horse', height: 1.6, length: 1.7, color: '#5a3a26' }, tags: 'animal' }),
    E('cow', 'Animals', 'Cow', quadruped, { mover: true, base: 'dog', defaults: { kind: 'cow', height: 1.4, length: 1.8, color: '#e6ded0' }, tags: 'cattle animal' }),

    E('sofa', 'Furniture', 'Sofa', sofa, { params: { width: N('Width', 2.1, 1.2, 3.6), color: C('Fabric', '#6f7a86') }, tags: 'couch settee' }),
    E('armchair', 'Furniture', 'Armchair', seat, { params: { kind: F('Type', 'arm', [['arm', 'Armchair'], ['dining', 'Dining chair'], ['office', 'Office chair'], ['stool', 'Stool'], ['bench', 'Bench']]), color: C('Colour', '#7a6a58') }, tags: 'chair seat' }),
    E('diningchair', 'Furniture', 'Dining chair', seat, { base: 'armchair', defaults: { kind: 'dining', color: '#8b6a48' }, tags: 'chair seat' }),
    E('officechair', 'Furniture', 'Office chair', seat, { base: 'armchair', defaults: { kind: 'office', color: '#26292d' }, tags: 'chair swivel' }),
    E('stool', 'Furniture', 'Bar stool', seat, { base: 'armchair', defaults: { kind: 'stool', color: '#3a3d41' }, tags: 'seat' }),
    E('bed', 'Furniture', 'Bed', bed, { params: { width: N('Width', 1.5, 0.9, 2.0), color: C('Cover', '#7d8fa3') }, note: 'Single 0.9, double 1.5, king 1.8 m', tags: 'bedroom' }),
    E('desk', 'Furniture', 'Desk', desk, { params: { width: N('Width', 1.5, 0.8, 2.4), depth: N('Depth', 0.75, 0.5, 1.2), height: N('Height', 0.74, 0.6, 1.2), monitor: B('Monitor and keyboard', true) }, tags: 'office table workstation' }),
    E('bookshelf', 'Furniture', 'Bookshelf', cabinet, { params: { kind: F('Type', 'shelf', [['shelf', 'Open shelves'], ['wardrobe', 'Wardrobe'], ['fridge', 'Fridge'], ['counter', 'Counter']]), width: N('Width', 0.9, 0.4, 4), depth: N('Depth', 0.3, 0.2, 1.2), height: N('Height', 2.0, 0.5, 2.8), color: C('Colour', '#8b6a48') }, tags: 'shelf books' }),
    E('wardrobe', 'Furniture', 'Wardrobe', cabinet, { base: 'bookshelf', defaults: { kind: 'wardrobe', width: 1.2, depth: 0.6, height: 2.1, color: '#d9d2c4' }, tags: 'cupboard almirah closet' }),
    E('fridge', 'Furniture', 'Fridge', cabinet, { base: 'bookshelf', defaults: { kind: 'fridge', width: 0.7, depth: 0.7, height: 1.8 }, tags: 'kitchen refrigerator' }),
    E('counter', 'Furniture', 'Counter or bar', cabinet, { base: 'bookshelf', defaults: { kind: 'counter', width: 2.4, depth: 0.62, height: 0.92, color: '#5b4a3c' }, tags: 'kitchen bar reception' }),
    E('tv', 'Furniture', 'TV', tv, { params: { size: N('Screen', 55, 24, 100, 1, ' in'), mount: O('On', 'unit', [['unit', 'A low unit'], ['stand', 'A floor stand']]) }, tags: 'television screen' }),
    E('plant', 'Furniture', 'Potted plant', thing, { defaults: { kind: 'plant' }, tags: 'greens' }),

    E('wallflat', 'Set build', 'Wall flat', flat, { params: { kind: F('Type', 'wall', [['wall', 'Plain wall'], ['door', 'With a door'], ['window', 'With a window']]), width: N('Width', 3.0, 0.6, 12), height: N('Height', 2.7, 1.2, 6), color: C('Paint', '#cfc9bd'), open: N('Door open', 0, 0, 120, 5, '°') }, tags: 'wall set flat' }),
    E('doorflat', 'Set build', 'Door flat', flat, { base: 'wallflat', defaults: { kind: 'door', width: 2.0, open: 35 }, tags: 'doorway' }),
    E('windowflat', 'Set build', 'Window flat', flat, { base: 'wallflat', defaults: { kind: 'window', width: 2.4 }, tags: 'window' }),
    E('chroma', 'Set build', 'Chroma wall', screen, { note: 'Green or blue, on a frame, with an optional floor run', params: { kind: F('Type', 'chroma', [['chroma', 'Chroma'], ['led', 'LED wall']]), width: N('Width', 6, 1.5, 30), height: N('Height', 3.6, 1.5, 9), color: O('Colour', 'green', [['green', 'Green'], ['blue', 'Blue']]), floor: N('Floor run', 3, 0, 15), curve: N('Curve (LED)', 0, 0, 180, 5, '°') }, tags: 'green screen blue screen chroma key virtual production' }),
    E('ledwall', 'Set build', 'LED wall', screen, { base: 'chroma', defaults: { kind: 'led', width: 8, height: 4, curve: 40, floor: 0 }, note: 'Flat or curved volume', tags: 'volume virtual production screen' }),
    E('stairs', 'Set build', 'Steps', stairs, { params: { width: N('Width', 1.2, 0.6, 6), height: N('Rise', 1.05, 0.17, 4, 0.175) }, tags: 'stairs staircase' }),
    E('riser', 'Set build', 'Riser or platform', riser, { params: { width: N('Width', 2.44, 0.6, 12), depth: N('Depth', 1.22, 0.6, 12), height: N('Height', 0.6, 0.15, 3), ramp: N('Ramp length', 0, 0, 6) }, note: '8 × 4 ft deck by default', tags: 'stage rostrum deck ramp' }),
    E('pillar', 'Set build', 'Pillar', pillar, { params: { width: N('Width', 0.45, 0.1, 2), height: N('Height', 3, 0.5, 10), round: B('Round', false), color: C('Colour', '#bdb7ab') }, tags: 'column post' }),
    E('truss', 'Set build', 'Truss goalpost', truss, { params: { width: N('Span', 6, 2, 18), height: N('Height', 4, 2, 9) }, note: '290 mm box truss', tags: 'rig goal post' }),

    E('streetlamp', 'Street', 'Street lamp', street, { params: { kind: F('Item', 'lamp', [['lamp', 'Street lamp'], ['signal', 'Traffic light'], ['cone', 'Traffic cone'], ['barrier', 'Barricade'], ['crowd', 'Crowd barrier'], ['jersey', 'Concrete barrier'], ['bin', 'Dustbin'], ['stall', 'Market stall'], ['shelter', 'Bus shelter'], ['sign', 'Hoarding']]) , height: N('Height', 7, 3, 12) }, tags: 'light pole' }),
    E('signal', 'Street', 'Traffic light', street, { base: 'streetlamp', defaults: { kind: 'signal' }, tags: 'signal' }),
    E('cone', 'Street', 'Traffic cone', street, { base: 'streetlamp', defaults: { kind: 'cone' }, tags: 'lock off' }),
    E('barricade', 'Street', 'Barricade', street, { base: 'streetlamp', defaults: { kind: 'barrier' }, tags: 'police barrier lock off' }),
    E('crowdbarrier', 'Street', 'Crowd barrier', street, { base: 'streetlamp', defaults: { kind: 'crowd' }, note: '2.3 m section', tags: 'fence lock off' }),
    E('jersey', 'Street', 'Concrete barrier', street, { base: 'streetlamp', defaults: { kind: 'jersey' }, tags: 'divider road' }),
    E('stall', 'Street', 'Market stall', street, { base: 'streetlamp', defaults: { kind: 'stall' }, tags: 'vendor cart shop' }),
    E('shelter', 'Street', 'Bus shelter', street, { base: 'streetlamp', defaults: { kind: 'shelter' }, tags: 'bus stop' }),
    E('hoarding', 'Street', 'Hoarding', street, { base: 'streetlamp', defaults: { kind: 'sign', height: 4.5 }, tags: 'billboard sign' }),
    E('bin', 'Street', 'Dustbin', street, { base: 'streetlamp', defaults: { kind: 'bin' }, tags: 'trash' }),
    E('parkbench', 'Street', 'Bench', seat, { base: 'armchair', defaults: { kind: 'bench' }, tags: 'park seat' }),
    E('tree', 'Street', 'Tree', tree, { params: { kind: F('Type', 'broad', [['broad', 'Broadleaf'], ['conifer', 'Conifer'], ['palm', 'Palm']]), height: N('Height', 6, 1, 25, 0.5), color: C('Leaf', '#3f6b3a') }, tags: 'plant' }),
    E('conifer', 'Street', 'Conifer', tree, { base: 'tree', defaults: { kind: 'conifer', height: 8, color: '#2f5a34' }, tags: 'pine fir christmas tree' }),
    E('palm', 'Street', 'Palm', tree, { base: 'tree', defaults: { kind: 'palm', height: 8 }, tags: 'coconut tree' }),

    E('tent', 'Production', 'Pop-up tent', tent, { params: { size: N('Size', 3, 2, 6, 0.5), color: C('Canopy', '#f1f1ee') }, note: '3 × 3 m', tags: 'ez up canopy gazebo' }),
    E('genny', 'Production', 'Generator', prod, { params: { kind: F('Item', 'genny', [['genny', 'Towed generator'], ['cart', 'Camera cart'], ['monitor', 'Monitor on stand'], ['makeup', 'Make-up station'], ['ladder', 'A-frame ladder'], ['cases', 'Flight cases']]), height: N('Height', 2.4, 1.2, 5) }, tags: 'power genset' }),
    E('camcart', 'Production', 'Camera cart', prod, { base: 'genny', defaults: { kind: 'cart' }, tags: 'magliner trolley' }),
    E('monitor', 'Production', 'Monitor on stand', prod, { base: 'genny', defaults: { kind: 'monitor' }, tags: 'director client' }),
    E('makeup', 'Production', 'Make-up station', prod, { base: 'genny', defaults: { kind: 'makeup' }, tags: 'mirror vanity hair' }),
    E('ladder', 'Production', 'A-frame ladder', prod, { base: 'genny', defaults: { kind: 'ladder' }, tags: 'steps' }),
    E('cases', 'Production', 'Flight cases', prod, { base: 'genny', defaults: { kind: 'cases' }, tags: 'peli case kit' }),
    E('vanity', 'Production', 'Vanity van', truck, { mover: true, base: 'truck', defaults: { length: 9, height: 3.5, box: '#d9d9d6' }, tags: 'trailer caravan artist' }),

    E('suitcase', 'Props', 'Suitcase', thing, { params: { kind: F('Item', 'suitcase', [['suitcase', 'Suitcase'], ['crate', 'Crate'], ['carton', 'Carton'], ['drum', 'Drum'], ['wheelchair', 'Wheelchair'], ['gurney', 'Stretcher'], ['trolley', 'Shopping trolley'], ['pram', 'Pram'], ['lectern', 'Lectern'], ['micstand', 'Mic stand'], ['plant', 'Potted plant'], ['laptop', 'Laptop']]), color: C('Colour', '#3d4f73'), size: N('Size', 0.6, 0.2, 2) }, tags: 'luggage bag' }),
    E('crate', 'Props', 'Crate', thing, { base: 'suitcase', defaults: { kind: 'crate' }, tags: 'box wood' }),
    E('carton', 'Props', 'Carton', thing, { base: 'suitcase', defaults: { kind: 'carton', size: 0.45 }, tags: 'cardboard box' }),
    E('drum', 'Props', 'Drum', thing, { base: 'suitcase', defaults: { kind: 'drum', color: '#2c5f8a' }, tags: 'barrel oil' }),
    E('wheelchair', 'Props', 'Wheelchair', thing, { mover: true, base: 'suitcase', defaults: { kind: 'wheelchair' }, tags: 'hospital' }),
    E('gurney', 'Props', 'Stretcher', thing, { mover: true, base: 'suitcase', defaults: { kind: 'gurney' }, tags: 'hospital bed trolley' }),
    E('trolley', 'Props', 'Shopping trolley', thing, { mover: true, base: 'suitcase', defaults: { kind: 'trolley' }, tags: 'cart supermarket' }),
    E('pram', 'Props', 'Pram', thing, { mover: true, base: 'suitcase', defaults: { kind: 'pram' }, tags: 'stroller baby' }),
    E('lectern', 'Props', 'Lectern', thing, { base: 'suitcase', defaults: { kind: 'lectern' }, tags: 'podium speech' }),
    E('micstand', 'Props', 'Mic stand', thing, { base: 'suitcase', defaults: { kind: 'micstand' }, tags: 'microphone stage' }),
    E('laptop', 'Props', 'Laptop', thing, { base: 'suitcase', defaults: { kind: 'laptop' }, tags: 'computer' }),
  ];
}
