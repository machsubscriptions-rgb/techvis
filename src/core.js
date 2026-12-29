// Shared state, undo history, small DOM and formatting helpers.
import * as THREE from 'three';
import { copyOldDb } from './store.js';

export const $ = (s, r = document) => r.querySelector(s);

export function h(tag, attrs, ...kids) {
  const el = tag === 'svg' || tag === 'path' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && tag !== 'svg' && tag !== 'path') { try { el[k] = v; } catch { el.setAttribute(k, v); } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c.nodeType ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

const ICONS = {
  move: 'M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5',
  rotate: 'M19.8 13a8 8 0 1 1-2-6.6L20 8.6M20 4v4.6h-4.6',
  scale: 'M4 13.5V20h6.5M20 10.5V4h-6.5M4 20l6.5-6.5M20 4l-6.5 6.5',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3.2 3 3.2 15 0 18M12 3c-3.2 3-3.2 15 0 18',
  grid: 'M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  angle: 'M4 19h16M4 19L15 5M11 19a7 7 0 0 0-2.4-5.6',
  ground: 'M3 20h18M7 20V9h10v11M12 3v3M8 4.5l1.5 2M16 4.5l-1.5 2',
  drop: 'M12 3v11M7.5 9.8l4.5 4.5 4.5-4.5M4 20h16',
  select: 'M5 3l13 8-6 1.5L9.5 19z',
  camera: 'M3 8h11v9H3zM14 11l6-3v9l-6-3',
  light: 'M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 20h5',
  note: 'M12 21s-6-6.2-6-10.5a6 6 0 0 1 12 0C18 14.8 12 21 12 21zM12 8.5v4M10 10.5h4',
  height: 'M12 4v16M9 7l3-3 3 3M9 17l3 3 3-3M5 4h14M5 20h14',
  path: 'M5 19l4-9 6 4 4-9M5 19h.01M9 10h.01M15 14h.01M19 5h.01',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  measure: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  between: 'M2.5 8.5h5v7h-5zM16.5 8.5h5v7h-5zM10 12h4M11.4 10.4L9.8 12l1.6 1.6M12.6 10.4l1.6 1.6-1.6 1.6',
  box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  add: 'M12 5v14M5 12h14',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
  stop: 'M6 6h12v12H6z',
  left: 'M14 6l-6 6 6 6',
  right: 'M10 6l6 6-6 6',
  plan: 'M4 4h16v16H4zM4 10h7V4M11 14v6M15 10h5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeoff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.5 6.6C3.7 8.4 2 12 2 12s4 7 10 7c1.6 0 3-.4 4.3-1',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  play: 'M7 4l13 8-13 8z',
  pause: 'M7 4h3.5v16H7zM13.5 4H17v16h-3.5z',
  help: 'M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5v.5',
  undo: 'M9 5L4 10l5 5M4 10h10.5a4.75 4.75 0 0 1 0 9.5H11',
  redo: 'M15 5l5 5-5 5M20 10H9.5a4.75 4.75 0 0 0 0 9.5H13',
  dup: 'M8 8h12v12H8zM4 16V4h12',
  target: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  nav: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z',
  person: 'M12 4a3.2 3.2 0 1 0 0 6.4A3.2 3.2 0 0 0 12 4zM5.5 20c.4-4 3-6.3 6.5-6.3s6.1 2.3 6.5 6.3',
  shelf: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  book: 'M12 6.5C10.5 5 8 4.5 4 4.5v14c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-14c-4 0-6.5.5-8 2zM12 6.5v14',
  learn: 'M2 9l10-5 10 5-10 5zM6 11.2V16c1.6 1.4 3.6 2 6 2s4.4-.6 6-2v-4.8M22 9v6',
  export: 'M12 15V4M8 8l4-4 4 4M5 14v5h14v-5',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  newdoc: 'M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6',
  folder: 'M3 6h6l2 2.5h10V19H3z',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  list: 'M9 6h11M9 12h11M9 18h11M4 5h2v2H4zM4 11h2v2H4zM4 17h2v2H4z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4',
  key: 'M12 4l8 8-8 8-8-8z',
  gear: 'M10.1 4.9L10.6 2.5L13.4 2.5L13.9 4.9L15.7 5.6L17.7 4.3L19.7 6.3L18.4 8.3L19.1 10.1L21.5 10.6L21.5 13.4L19.1 13.9L18.4 15.7L19.7 17.7L17.7 19.7L15.7 18.4L13.9 19.1L13.4 21.5L10.6 21.5L10.1 19.1L8.3 18.4L6.3 19.7L4.3 17.7L5.6 15.7L4.9 13.9L2.5 13.4L2.5 10.6L4.9 10.1L5.6 8.3L4.3 6.3L6.3 4.3L8.3 5.6zM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z',
  slow: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5l3 2',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
};
export function icon(name) {
  return h('svg', { viewBox: '0 0 24 24', fill: name === 'play' || name === 'pause' || name === 'select' || name === 'stop' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': name === 'play' || name === 'pause' ? 0 : 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    h('path', { d: ICONS[name] || '' }));
}

export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const deg = THREE.MathUtils.radToDeg;
export const rad = THREE.MathUtils.degToRad;
export const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
export const Q4 = (a) => new THREE.Quaternion(a[0], a[1], a[2], a[3]);

export function blankProject() {
  return {
    app: 'techvis', v: 1, name: 'Untitled recce', units: 'm',
    scans: [], shots: [], props: [], notes: [], measures: [],
    look: { exposure: 0, contrast: 0, saturation: 0, warmth: 0, roofOn: true, roofH: 2.3 }, // the base grade (all shots): 0 is as scanned, exposure in stops. roof: Cut away the roof, its height above the floor (viewer.js roofCut)
    sceneNo: 1, // slates read scene number + setup letter: 1A, 1B
    cut: { size: 1080, burn: true, rigs: false },
    defaults: { body: 'alexa35', aspect: 2.39, squeeze: 1 }, // the project camera: every shot without ownCam uses it
    lensKit: '', // the project's lens kit (data.js LENS_KITS), '' for any lens. Missing in a file: from before the project camera
  };
}

// S: the saved project. U: session-only UI state. T: shot thumbnails (kept out of undo history).
export const A = {
  S: blankProject(),
  U: { sel: null, tool: 'select', look: null, t: 0, keySel: null, playing: false, lock: false, speed: 3, eye: 1.65,
       planCutY: 2.3, guides: true, labels: true, plan: false, quality: 'auto', filter: 'solid', fov: 60, dofPreview: true, stick: true,
       cutOpen: false, cutPlaying: false, recording: false, recRatio: 0 },
  T: {},
};

export function fmtLen(m, units = A.S.units, digits = 2) {
  if (m == null || !Number.isFinite(m)) return 'n/a';
  if (units === 'ft') {
    const total = Math.round((m / 0.3048) * 12);
    const sign = total < 0 ? '-' : '';
    const a = Math.abs(total);
    return `${sign}${Math.floor(a / 12)}′ ${a % 12}″`;
  }
  return `${m.toFixed(digits)} m`;
}

// edits.n counts every change to the project (a commit, an undo, a redo) and never goes back, so a save can tell whether
// anything changed while it was being written (store.js, main.js autosave).
export const edits = { n: 0 };
const undoStack = [];
const redoStack = [];
let lastSnap = JSON.stringify(A.S);
let saveTimer = 0;
export const hooks = { restored: () => {}, saved: () => {}, history: () => {}, settle: () => {} }; // settle: a move still under way is ended and recorded
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

export function commit() {
  const s = JSON.stringify(A.S);
  if (s === lastSnap) return false;
  undoStack.push(lastSnap);
  if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0;
  lastSnap = s; edits.n++;
  hooks.history();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => hooks.saved(), 600);
  return true;
}
export function resetHistory() { undoStack.length = 0; redoStack.length = 0; lastSnap = JSON.stringify(A.S); hooks.history(); }
export function undo() {
  hooks.settle();
  if (!undoStack.length) return false;
  redoStack.push(lastSnap);
  lastSnap = undoStack.pop(); edits.n++;
  A.S = JSON.parse(lastSnap);
  hooks.restored();
  return true;
}
export function redo() {
  hooks.settle();
  if (!redoStack.length) return false;
  undoStack.push(lastSnap);
  lastSnap = redoStack.pop(); edits.n++;
  A.S = JSON.parse(lastSnap);
  hooks.restored();
  return true;
}

export function download(name, data, type = 'application/octet-stream') {
  const url = data instanceof Blob ? URL.createObjectURL(data) : typeof data === 'string' && data.startsWith('data:') ? data : URL.createObjectURL(new Blob([data], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Tiny IndexedDB store for file handles so big scans can be reopened with one click.
let handlesCopy = null; // the copy of 1.0.2's, once, before anything is read
async function idb() {
  let fresh = false;
  const d = await new Promise((res, rej) => {
    const r = indexedDB.open('techvis103', 1);
    r.onupgradeneeded = () => { fresh = true; for (const n of ['handles', 'assets']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  if (fresh) handlesCopy = copyOldDb('techvis102', d, ['handles', 'assets']);
  if (handlesCopy) await handlesCopy;
  return d;
}
export async function dbPut(store, key, value) {
  try { const db = await idb(); await new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); } catch { /* storage unavailable */ }
}
export async function dbGet(store, key) {
  try { const db = await idb(); return await new Promise((res) => { const rq = db.transaction(store).objectStore(store).get(key); rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null); }); } catch { return null; }
}
export const handlePut = (k, v) => dbPut('handles', k, v);
export const handleGet = (k) => dbGet('handles', k);
