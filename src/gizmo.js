// The handles that move, turn and size the selected thing, working the way they do in Unreal Engine: one mode at a time
// (Move, Rotate, Scale), red and green arrows along the ground and a blue one up, squares between them, a ball in the
// middle, coloured arcs to turn. The place you took hold of stays under the pointer: nothing lags, jumps or snaps unless a
// snap is switched on. This file knows nothing about shots or people: items.js says what is held and what a drag does to it.
import * as THREE from 'three';

const RED = 0xe5432f, GREEN = 0x74b81c, BLUE = 0x3b8cf5, HOT = 0xffd52e, WHITE = 0xf4f6f7;
export const AXIS_COLOR = { x: RED, y: GREEN, z: BLUE }; // z is up, as in Unreal
const REACH = 9, REACH_TOUCH = 20; // how near the pointer must come, in pixels
const TAU = Math.PI * 2;

// hooks: start(alt) a press took hold (alt: Alt was down); move({ delta }), turn({ ring, angle }), size({ factor }) as it
// goes, measured from where it began; end(cancelled). snap(e): { grid, angle, scale } steps in force, 0 for none, and flat.
export function createGizmo({ scene, cam, canvas, view, invalidate, hooks }) {
  const root = new THREE.Group(); root.visible = false; scene.add(root);
  const mats = new Map();
  const mat = (color, opacity = 1) => { const k = color + '|' + opacity; let m = mats.get(k); if (!m) mats.set(k, m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); return m; };
  const mesh = (geo, color, opacity, order = 950) => { const m = new THREE.Mesh(geo, mat(color, opacity)); m.renderOrder = order; m.frustumCulled = false; m.userData.color = color; m.userData.opacity = opacity ?? 1; return m; };
  const shaft = new THREE.CylinderGeometry(0.014, 0.014, 0.72, 10); shaft.translate(0, 0.5, 0);
  const tip = new THREE.ConeGeometry(0.055, 0.2, 20); tip.translate(0, 0.94, 0);
  const cube = new THREE.BoxGeometry(0.11, 0.11, 0.11); cube.translate(0, 0.9, 0);
  const bar = new THREE.CylinderGeometry(0.011, 0.011, 0.24, 8); bar.translate(0, 0.12, 0);
  const pad = new THREE.PlaneGeometry(0.24, 0.24); pad.translate(0.12, 0.12, 0);
  const ball = new THREE.SphereGeometry(0.075, 20, 14);
  const longBar = new THREE.CylinderGeometry(0.004, 0.004, 400, 6);
  const UP = new THREE.Vector3(0, 1, 0);

  // ---------- the parts ----------
  const move = new THREE.Group(), turn = new THREE.Group(), size = new THREE.Group(), guide = new THREE.Group(); root.add(move, turn, size, guide);
  const AX = ['x', 'y', 'z'], colorOf = { x: RED, y: GREEN, z: BLUE }, arrows = {}, pads = {}, knobs = {};
  for (const a of AX) {
    arrows[a] = new THREE.Group(); arrows[a].add(mesh(shaft, colorOf[a]), mesh(tip, colorOf[a])); move.add(arrows[a]);
    knobs[a] = new THREE.Group(); knobs[a].add(mesh(shaft, colorOf[a]), mesh(cube, colorOf[a])); size.add(knobs[a]);
  }
  for (const [k, a, b] of [['xy', 'x', 'y'], ['xz', 'x', 'z'], ['yz', 'y', 'z']]) { // each square's two edges take the colours of the arrows they run beside, as Unreal's do
    const g = new THREE.Group(), third = AX.find((q) => q !== a && q !== b), e1 = mesh(bar, colorOf[a]), e2 = mesh(bar, colorOf[b]), fill = mesh(pad, colorOf[third], 0.16, 949);
    e1.position.set(0, 0.24, 0); e1.rotation.z = -Math.PI / 2; e2.position.set(0.24, 0, 0); // e1 along a at the far side, e2 along b
    g.add(e1, e2, fill); pads[k] = { g, a, b, fill }; move.add(g);
  }
  const centre = mesh(ball, WHITE, 1, 952), centre2 = mesh(ball, WHITE, 1, 952); move.add(centre); size.add(centre2);
  const line = mesh(longBar, WHITE, 0.55, 948), startDot = mesh(ball, WHITE, 0.55, 949); guide.add(line, startDot); guide.visible = false;
  const rings = new Map(); // id -> { spec, half, full, spokes }
  const halfRing = new THREE.TorusGeometry(0.86, 0.014, 8, 72, Math.PI), fullRing = new THREE.TorusGeometry(0.86, 0.014, 8, 120), wideRing = new THREE.TorusGeometry(0.86, 0.02, 8, 120);
  function ringOf(spec) {
    let r = rings.get(spec.id); if (r) { r.spec = spec; return r; }
    const g = new THREE.Group(), half = mesh(halfRing, spec.color), full = mesh(spec.whole ? wideRing : fullRing, spec.color), spokes = [mesh(bar, WHITE, 0.6), mesh(bar, HOT, 1)];
    for (const s of spokes) { s.scale.set(0.8, 0.86 / 0.24, 0.8); s.visible = false; }
    g.add(half, full, ...spokes); turn.add(g); r = { spec, g, half, full, spokes }; rings.set(spec.id, r); return r;
  }

  // ---------- what is held ----------
  let target = null; // { pos, axes: { x, y, z } (unit vectors), rings: [{ id, axis, color, whole }], can: { move, turn, size } }
  let mode = 'move', hover = null, drag = null, k = 1, on = true;
  const V = () => new THREE.Vector3(), eye = V(), toEye = V(), px = V();
  const nowMode = () => (!target ? null : mode === 'turn' && target.can.turn ? 'turn' : mode === 'size' && target.can.size ? 'size' : target.can.move ? 'move' : target.can.turn ? 'turn' : null);
  const screen = (p) => { px.copy(p).project(cam); return { x: (px.x * 0.5 + 0.5) * view.w, y: (-px.y * 0.5 + 0.5) * view.h, behind: px.z > 1 || px.z < -1 }; };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const ray = (p) => { const d = V().set((p.x / view.w) * 2 - 1, -(p.y / view.h) * 2 + 1, 0.5).unproject(cam); return { o: eye.clone(), d: d.sub(eye).normalize() }; };
  const segDist = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); };
  const inside = (p, q) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); if (c) { if (s && Math.sign(c) !== s) return false; s = Math.sign(c); } } return true; };
  const pt = (pos, a, s, b, t) => { const v = pos.clone().addScaledVector(a, s * k); if (b) v.addScaledVector(b, t * k); return v; };
  // An arrow pointing at you, or a square seen edge-on, cannot be dragged with any sense: it is not there.
  const axisSeen = (a) => Math.abs(a.dot(toEye)) < 0.985, padSeen = (n) => Math.abs(n.dot(toEye)) > 0.14;

  function pose() { // where everything is this frame: always the same size on the screen
    cam.updateMatrixWorld(); cam.getWorldPosition(eye);
    toEye.copy(eye).sub(target.pos); const dist = Math.max(0.05, toEye.length()); toEye.normalize();
    const fwd = V().set(0, 0, -1).applyQuaternion(cam.quaternion), depth = Math.max(0.05, target.pos.clone().sub(eye).dot(fwd));
    k = (depth * 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * Math.max(84, Math.min(132, view.h * 0.135))) / view.h;
    root.position.copy(target.pos); root.scale.setScalar(k);
    return dist;
  }
  const quatTo = (dir) => new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const basis = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  function lay() {
    const m = nowMode(); root.visible = on && !!m; if (!root.visible) return;
    pose(); const A = target.axes, busy = drag && drag.moved;
    move.visible = m === 'move'; turn.visible = m === 'turn'; size.visible = m === 'size'; guide.visible = false;
    const hot = drag ? drag.part : hover, tint = (o, is, opacity) => { const c = is ? HOT : o.userData.color; o.material = mat(c, opacity ?? o.userData.opacity); };
    if (m === 'move') {
      for (const a of AX) { const g = arrows[a], is = hot === a; g.visible = axisSeen(A[a]); g.quaternion.copy(quatTo(A[a])); for (const o of g.children) tint(o, is || (hot && hot.length === 2 && hot.includes(a))); g.scale.set(is ? 1.35 : 1, 1, is ? 1.35 : 1); }
      for (const [id, p] of Object.entries(pads)) { const n = A[AX.find((q) => q !== p.a && q !== p.b)], is = hot === id; p.g.visible = padSeen(n); p.g.position.set(0, 0, 0); p.g.quaternion.copy(basis(A[p.a], A[p.b], V().crossVectors(A[p.a], A[p.b]))); p.g.position.addScaledVector(A[p.a], 0.2).addScaledVector(A[p.b], 0.2); for (const o of p.g.children) tint(o, is, o === p.fill ? (is ? 0.5 : 0.16) : 1); }
      tint(centre, hot === 'all');
    } else if (m === 'size') { for (const a of AX) { knobs[a].visible = axisSeen(A[a]); knobs[a].quaternion.copy(quatTo(A[a])); for (const o of knobs[a].children) tint(o, !!hot); } tint(centre2, !!hot); const f = busy ? Math.max(0.3, Math.min(2.4, drag.factor)) : 1; size.scale.setScalar(f); }
    else {
      for (const [id, r] of rings) if (!target.rings.some((x) => x.id === id)) r.g.visible = false;
      for (const spec of target.rings) {
        const r = ringOf(spec), n = spec.axis, is = hot === spec.id, whole = spec.whole || (drag && is) || Math.abs(n.dot(toEye)) > 0.97; r.g.visible = !drag || is;
        // the half that faces you: from the point nearest the eye, a quarter turn each way
        const c = toEye.clone().addScaledVector(n, -toEye.dot(n)); if (c.lengthSq() < 1e-6) c.copy(Math.abs(n.y) < 0.9 ? UP : V().set(1, 0, 0)).addScaledVector(n, -(Math.abs(n.y) < 0.9 ? n.y : n.x)); c.normalize();
        const s = V().crossVectors(c, n); // where the half ring begins
        r.g.quaternion.copy(basis(s, V().crossVectors(n, s), n));
        r.half.visible = !whole; r.full.visible = whole; tint(r.half, is); tint(r.full, is);
        for (const q of r.spokes) q.visible = false;
        if (drag && is && drag.from) { // from where it began to where it is now
          const inv = r.g.quaternion.clone().invert(), d0 = drag.from.clone().applyQuaternion(inv), d1 = drag.from.clone().applyAxisAngle(n, drag.angle || 0).applyQuaternion(inv);
          r.spokes[0].quaternion.copy(quatTo(d0)); r.spokes[1].quaternion.copy(quatTo(d1)); for (const q of r.spokes) q.visible = true;
        }
      }
    }
    if (drag && m === 'move' && busy) { // where it came from, and the line it runs along
      guide.visible = true; const back = drag.at.clone().sub(target.pos).divideScalar(k); startDot.position.copy(back); startDot.scale.setScalar(0.6);
      line.visible = drag.part.length === 1; if (line.visible) { line.position.copy(back); line.quaternion.copy(quatTo(A[drag.part])); line.material = mat(colorOf[drag.part], 0.6); }
    }
    root.updateMatrixWorld(true);
  }

  // ---------- what is under the pointer ----------
  function hit(e) {
    const m = nowMode(); if (!on || !m) return null;
    pose(); const p = at(e), far = e.pointerType === 'touch' ? REACH_TOUCH : REACH, A = target.axes, C = screen(target.pos); if (C.behind) return null;
    if (m === 'turn') {
      let best = null, bd = far;
      for (const spec of target.rings) {
        const n = spec.axis, u = V().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : V().set(1, 0, 0)).normalize(), w = V().crossVectors(n, u), whole = spec.whole || Math.abs(n.dot(toEye)) > 0.97; let was = null;
        for (let i = 0; i <= 72; i++) {
          const a = (i / 72) * TAU, dir = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)); if (!whole && dir.dot(toEye) < -0.02) { was = null; continue; }
          const s = screen(pt(target.pos, dir, 0.86)); if (s.behind) { was = null; continue; }
          if (was) { const d = segDist(p, was, s); if (d < bd) { bd = d; best = spec.id; } } was = s;
        }
      }
      return best;
    }
    if (Math.hypot(p.x - C.x, p.y - C.y) < far + 2) return 'all';
    let best = null, bd = far;
    for (const a of AX) { if (!axisSeen(A[a])) continue; const d = segDist(p, screen(pt(target.pos, A[a], 0.14)), screen(pt(target.pos, A[a], 1.04))); if (d < bd) { bd = d; best = m === 'size' ? 'all' : a; } }
    if (m === 'move' && bd > 5) for (const [id, q] of Object.entries(pads)) { // an arrow right under the pointer wins over the square behind it
      const n = A[AX.find((x) => x !== q.a && x !== q.b)]; if (!padSeen(n)) continue;
      const c = [[0.2, 0.2], [0.46, 0.2], [0.46, 0.46], [0.2, 0.46]].map(([s, t]) => screen(pt(target.pos, A[q.a], s, A[q.b], t)));
      if (inside(p, c)) return id; for (let i = 0; i < 4; i++) { const d = segDist(p, c[i], c[(i + 1) % 4]); if (d < Math.min(bd, far * 0.6)) { bd = d; best = id; } }
    }
    return best;
  }

  // ---------- dragging ----------
  const onAxis = (R, C, a) => { const w = C.clone().sub(R.o), b = a.dot(R.d), den = 1 - b * b; if (den < 2e-4) return null; const s = (b * w.dot(R.d) - w.dot(a)) / den, t = w.dot(R.d) + s * b; return t > 0 && Math.abs(s) < 5000 ? s : null; };
  const onPlane = (R, C, n) => { const den = R.d.dot(n); if (Math.abs(den) < 1e-3) return null; const t = C.clone().sub(R.o).dot(n) / den; return t > 0 && t < 5000 ? R.o.clone().addScaledVector(R.d, t) : null; };
  // flat: what is held keeps to the ground, so the ball slides it over the floor and not up the screen.
  const step = (v, s) => (s > 0 ? Math.round(v / s) * s : v);
  function take(e, part) {
    const p = at(e), R = ray(p), C = target.pos.clone(), A = { x: target.axes.x.clone(), y: target.axes.y.clone(), z: target.axes.z.clone() }, m = nowMode();
    drag = { part, m, id: e.pointerId, p0: p, last: e, at: C, A, moved: false, fresh: false, angle: 0, factor: 1, k0: k };
    if (m === 'move') {
      if (part.length === 1) drag.s0 = onAxis(R, C, A[part]);
      else { drag.n = part === 'all' ? (hooks.snap(e).flat && Math.abs(A.z.dot(toEye)) > 0.14 ? A.z : toEye).clone() : A[AX.find((q) => !part.includes(q))]; drag.h0 = onPlane(R, C, drag.n); }
    } else if (m === 'turn') {
      const spec = target.rings.find((x) => x.id === part), n = spec.axis.clone(); drag.n = n;
      const face = Math.abs(n.dot(toEye)), h0 = face > 0.3 ? onPlane(R, C, n) : null; drag.flat = !!h0 && h0.distanceTo(C) > 1e-4;
      if (drag.flat) drag.from = h0.sub(C).normalize();
      else { // seen nearly edge-on: it turns as far as the pointer runs along the ring where it was taken
        const c = toEye.clone().addScaledVector(n, -face * Math.sign(n.dot(toEye))).normalize(), s = V().crossVectors(c, n); let bd = 1e9; drag.from = c;
        for (let i = 1; i < 36; i++) { const a = (i / 36) * Math.PI, d = s.clone().multiplyScalar(Math.cos(a)).addScaledVector(c, Math.sin(a)), q = screen(pt(C, d, 0.86)), l = Math.hypot(q.x - p.x, q.y - p.y); if (l < bd) { bd = l; drag.from = d; } }
        const a0 = screen(pt(C, c, 0.86)), a1 = screen(pt(C, c.clone().applyAxisAngle(n, 0.05), 0.86)), l = Math.hypot(a1.x - a0.x, a1.y - a0.y); drag.dir = l > 0.01 ? { x: (a1.x - a0.x) / l, y: (a1.y - a0.y) / l } : { x: 1, y: 0 }; drag.pxRad = Math.max(20, l / 0.05);
      }
      drag.turned = 0; drag.was = drag.from.clone();
    } else { const c = screen(C), x = p.x - c.x, y = p.y - c.y, l = Math.hypot(x, y); drag.out = l > 24 ? { x: x / l, y: y / l } : { x: 0.707, y: -0.707 }; } // away from the middle is bigger; taken by the middle, up and to the right is
    hover = null; canvas.style.cursor = 'grabbing';
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic press */ }
    hooks.start(!!e.altKey);
  }
  // Worked out once a frame from where the pointer is now: a fast mouse asks many times between two pictures.
  function run() {
    if (!drag || !drag.fresh) return; drag.fresh = false;
    const e = drag.last, p = at(e); if (!drag.moved && Math.hypot(p.x - drag.p0.x, p.y - drag.p0.y) < 3) return; drag.moved = true;
    const S = hooks.snap(e), C = drag.at, A = drag.A; cam.updateMatrixWorld(); cam.getWorldPosition(eye); const R = ray(p);
    if (drag.m === 'move') {
      const d = V();
      if (drag.part.length === 1) { const s = onAxis(R, C, A[drag.part]); if (s == null || drag.s0 == null) return; d.addScaledVector(A[drag.part], step(s - drag.s0, S.grid)); }
      else { const h = onPlane(R, C, drag.n); if (!h || !drag.h0) return; h.sub(drag.h0); for (const a of drag.part === 'all' ? AX : drag.part) d.addScaledVector(A[a], step(h.dot(A[a]), S.grid)); }
      drag.delta = d; hooks.move({ delta: d, part: drag.part });
    } else if (drag.m === 'turn') {
      if (drag.flat) { const h = onPlane(R, C, drag.n); if (!h) return; h.sub(C); if (h.length() < 1e-4) return; h.normalize(); drag.turned += Math.atan2(V().crossVectors(drag.was, h).dot(drag.n), drag.was.dot(h)); drag.was = h; }
      else drag.turned = ((p.x - drag.p0.x) * drag.dir.x + (p.y - drag.p0.y) * drag.dir.y) / drag.pxRad;
      drag.angle = step(drag.turned, S.angle); hooks.turn({ ring: drag.part, angle: drag.angle });
    } else {
      const f = Math.max(0.02, 1 + ((p.x - drag.p0.x) * drag.out.x + (p.y - drag.p0.y) * drag.out.y) / 110);
      drag.factor = S.scale ? Math.max(S.scale, step(f, S.scale)) : f; hooks.size({ factor: drag.factor });
    }
    invalidate();
  }
  function letGo(cancelled) {
    if (!drag) return; if (!cancelled) { drag.fresh = true; run(); }
    const moved = drag.moved, id = drag.id; drag = null; canvas.style.cursor = '';
    try { canvas.releasePointerCapture(id); } catch { /* gone already */ }
    hooks.end(cancelled || !moved, moved); invalidate();
  }
  canvas.addEventListener('pointermove', (e) => {
    if (drag) { if (e.pointerId === drag.id) { drag.last = e; drag.fresh = true; invalidate(); } return; }
    if (e.buttons || e.pointerType === 'touch' || !target || !on) { if (hover) { hover = null; canvas.style.cursor = ''; invalidate(); } return; }
    const h = hit(e); if (h !== hover) { hover = h; canvas.style.cursor = h ? 'grab' : ''; invalidate(); }
  });
  canvas.addEventListener('pointerleave', () => { if (hover && !drag) { hover = null; canvas.style.cursor = ''; invalidate(); } });
  canvas.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) { drag.last = e; letGo(false); } });
  canvas.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.id) letGo(true); });
  canvas.addEventListener('pointerdown', (e) => { if (drag && e.button === 2) { e.stopImmediatePropagation(); letGo(true); } }, true); // a right click in the middle of a drag puts it back

  return {
    root,
    get mode() { return mode; }, set mode(m) { if (m !== mode) { if (drag) letGo(false); mode = m; hover = null; invalidate(); } },
    nowMode,
    get held() { return target; }, get busy() { return !!drag; }, get hot() { return drag ? drag.part : hover; }, get dragging() { return drag && drag.moved ? drag : null; },
    // What to hold. In the middle of a drag the thing may move (that is what the drag does), the axes stay as they were.
    hold(t) { if (!t && drag) letGo(true); target = t; if (!t && hover) { hover = null; canvas.style.cursor = ''; } if (t && drag) target.axes = drag.A; invalidate(); },
    place(pos) { if (target) { target.pos.copy(pos); } },
    enable(v) { on = v; if (!v) { if (drag) letGo(true); hover = null; } invalidate(); },
    // Called every frame before the picture is drawn.
    tick() { run(); if (target || root.visible) lay(); },
    // A press: true if it took hold of a handle. Only the left button does; the others move the view.
    press(e) { if (drag) return true; if (e.button > 0 || !target || !on) return false; const h = hit(e); if (!h) return false; take(e, h); return true; },
    cancel() { if (!drag) return false; letGo(true); return true; },
    // The middle of the handles on the screen, and how far they reach from it, in pixels.
    middle() { if (!target || !root.visible) return null; const c = screen(target.pos); return { ...c, reach: Math.max(84, Math.min(132, view.h * 0.135)) }; },
    // Where a handle is on the screen, for the tests and the tutorial: { x, y } in window pixels.
    spot(part) {
      if (!target || !nowMode()) return null; pose(); const r = canvas.getBoundingClientRect(), A = target.axes, m = nowMode(); let p = target.pos;
      if (m === 'turn') { const sp = target.rings.find((x) => x.id === part); if (!sp) return null; const c = toEye.clone().addScaledVector(sp.axis, -toEye.dot(sp.axis)); if (c.lengthSq() < 1e-6) c.set(1, 0, 0); p = pt(target.pos, c.normalize(), 0.86); }
      else if (part.length === 1) p = pt(target.pos, A[part], 0.7); else if (part !== 'all') p = pt(target.pos, A[part[0]], 0.33, A[part[1]], 0.33);
      const s = screen(p); return { x: r.left + s.x, y: r.top + s.y, behind: s.behind };
    },
  };
}
