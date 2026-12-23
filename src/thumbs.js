// Small pictures of the library models, drawn with the app's own renderer the first time the
// library opens. Each is rendered into a corner of the main canvas, copied out, and kept.
import * as THREE from 'three';
import { renderer, invalidate } from './viewer.js';
import { buildProp, defaultParams, MAT } from './props.js';
import * as SH from './shots.js';

const W = 264, H = 198, cache = new Map();
let tscene = null, tcam = null, holder = null;
const out = document.createElement('canvas'); out.width = W; out.height = H;
function setup() {
  tscene = new THREE.Scene(); tscene.background = new THREE.Color(0x2b3138);
  tscene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f46, 2.2));
  const k = new THREE.DirectionalLight(0xffffff, 2.4); k.position.set(-3, 6, -4); tscene.add(k);
  const rim = new THREE.DirectionalLight(0xbfd4ff, 1.6); rim.position.set(4, 3, 5); tscene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x343b43, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.002; tscene.add(floor);
  holder = new THREE.Group(); tscene.add(holder);
  tcam = new THREE.PerspectiveCamera(24, W / H, 0.05, 500);
}
// At card size a Spidercam's real 2 cm cables and dark flying unit all but vanish on the dark card, so the card draws them
// bolder: thick light cables, a bigger orange flying unit and camera, and stouter towers. The rig in the scene keeps its real sizes.
const CABLE = new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.6, metalness: 0.2 });
function boldSpider(g) {
  const part = (k) => { const a = []; g.traverse((o) => { if (o.userData.part === k) a.push(o); }); return a; };
  const [fly] = part('fly'), [cam] = part('cam');
  if (!fly || !cam) return;
  fly.scale.setScalar(2.2); fly.position.y += 0.7; fly.children[0].material = MAT.orange; // lifted so the bigger camera still hangs under it
  cam.scale.setScalar(2.6);
  for (const t of part('tower')) t.scale.set(1.7, 1, 1.7);
  for (const s of part('cable')) { s.scale.x = s.scale.y = 6; s.lookAt(fly.position); s.scale.z = s.position.distanceTo(fly.position); s.children[0].material = CABLE; }
  g.updateMatrixWorld(true);
}
function make(key) {
  if (key.startsWith('rig:')) {
    const [, type, variant] = key.split(':'), p = SH.variantP(type, variant); // the Library's ready-made versions: 360 track, low mode, Trinity and the rest
    const shot = SH.makeShot({ id: 'thumb', name: '', color: '#F9982E', body: 'alexa35', aspect: 1.78, squeeze: 1 }, type, { pos: [0, 0, 0], rotY: 0, p });
    if (variant === 'low') shot.base.pos = [0, 0.5, 0];
    if (type === 'cable') { shot.rig.p.span = 9; shot.base.run = 4; }
    // a small field, wider than it is long so no tower stands between the card's view and the flying camera
    if (type === 'spidercam') { Object.assign(shot.rig.p, { width: 7, length: 4, towers: 4.5 }); shot.base.cy = 2.2; }
    if (type === 'mount') { shot.base.pos = [0, 1.2, -1.45]; shot.base.pan = 180; shot.base.tilt = -4; } // a hood mount, its cups on a hatchback's bonnet, looking back through the windscreen
    const rig = SH.buildRig(shot); rig.update(SH.evalShot(shot, 0), false, 0);
    if (type === 'spidercam') boldSpider(rig.group);
    if (type === 'mount') return new THREE.Group().add(buildProp({ kind: 'hatch', p: defaultParams('hatch') }), rig.group); // the car it rides, so the card reads at a glance
    return rig.group;
  }
  return buildProp({ kind: key, p: defaultParams(key, 0) });
}
function draw(key) {
  if (!tscene) setup();
  let g; try { g = make(key); } catch { return null; }
  holder.add(g); holder.updateMatrixWorld(true);
  const bb = new THREE.Box3();
  g.traverse((o) => { if (o.isMesh && !o.userData.guide && o.visible) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } else if (o.userData.guide) o.visible = false; });
  if (bb.isEmpty()) bb.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  const c = bb.getCenter(new THREE.Vector3()), size = bb.getSize(new THREE.Vector3()), r = Math.max(0.12, size.length() / 2);
  const dir = new THREE.Vector3(-0.78, 0.42, -1).normalize();
  tcam.position.copy(c).addScaledVector(dir, (r / Math.sin((tcam.fov * Math.PI) / 360)) * 1.02); tcam.lookAt(c); tcam.near = r * 0.05; tcam.far = r * 40; tcam.updateProjectionMatrix();
  const pr = renderer.getPixelRatio(), el = renderer.domElement;
  const vp = renderer.getViewport(new THREE.Vector4()), sc = renderer.getScissor(new THREE.Vector4()), st = renderer.getScissorTest();
  let url = null;
  try {
    if (el.width >= W && el.height >= H) {
      renderer.setViewport(0, 0, W / pr, H / pr); renderer.setScissor(0, 0, W / pr, H / pr); renderer.setScissorTest(true);
      renderer.render(tscene, tcam);
      const x = out.getContext('2d'); x.drawImage(el, 0, el.height - H, W, H, 0, 0, W, H);
      url = out.toDataURL('image/jpeg', 0.86);
    }
  } catch { url = null; }
  renderer.setViewport(vp); renderer.setScissor(sc); renderer.setScissorTest(st);
  holder.remove(g); g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  return url;
}
// Fill <img data-thumb="kind"> elements a few at a time so the library opens at once.
let job = 0;
export function fill(root) {
  const my = ++job, imgs = [...root.querySelectorAll('img[data-thumb]')].filter((i) => !i.getAttribute('src'));
  const step = () => {
    if (my !== job || !root.isConnected) { invalidate(); return; }
    let n = 0;
    while (imgs.length && n < 1) {
      const img = imgs.shift(), key = img.dataset.thumb; let url = cache.get(key);
      if (url === undefined) { url = draw(key); if (url) cache.set(key, url); n++; }
      if (url) { img.src = url; img.parentElement.classList.add('has'); }
    }
    if (imgs.length) requestAnimationFrame(step); else invalidate();
  };
  step();
}
export const cached = (key) => cache.get(key) || '';
