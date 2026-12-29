// Every file that leaves the app goes out through here (1.0.3): the folder it is saved in, what it is called, how it is
// handed to another app, and how several are packed into one. Nothing is sent anywhere from here: sharing opens the
// computer's own share window, and the person picks the app there. main.js draws the Export window.
import { download, handlePut, handleGet } from './core.js';

// ---------- where files are saved ----------
// Chrome and Edge can write into a folder the person has picked, and the browser remembers it (as it does scan files).
// Elsewhere, and until a folder is picked, the browser saves to its own Downloads folder.
const KEY = 'export-folder', box = { folder: null };
export const canFolder = () => typeof window.showDirectoryPicker === 'function';
export const folderName = () => (box.folder ? box.folder.name : '');
export async function loadFolder() {
  const d = canFolder() ? await handleGet(KEY) : null;
  if (d && d.kind === 'directory' && !box.folder) box.folder = d;
  return folderName();
}
export async function pickFolder() { // '' when the window was closed without choosing
  try { box.folder = await window.showDirectoryPicker({ id: 'techvis-export', mode: 'readwrite' }); } catch (err) { if (err && err.name === 'AbortError') return ''; throw err; }
  await handlePut(KEY, box.folder);
  return folderName();
}
export async function useDownloads() { box.folder = null; await handlePut(KEY, null); }
async function allowed(ask) {
  const d = box.folder; if (!d) return false;
  const how = { mode: 'readwrite' };
  if (!d.queryPermission || (await d.queryPermission(how)) === 'granted') return true;
  return ask && d.requestPermission ? (await d.requestPermission(how)) === 'granted' : false;
}
// The browser may ask once more after the app was closed. It only asks straight after a click, so long jobs call this first.
export async function ready() { try { if (!box.folder) await loadFolder(); return await allowed(true); } catch { return false; } }
// A file is never written over: the second previs.mp4 is previs 2.mp4, as in any folder.
async function freeName(dir, name) {
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; i < 1000; i++) {
    const n = i > 1 ? `${stem} ${i}${ext}` : name;
    try { await dir.getFileHandle(n); } catch (err) { if (err && err.name === 'NotFoundError') return n; if (!err || err.name !== 'TypeMismatchError') throw err; }
  }
  return name;
}
export const recent = []; // what was exported since the app was opened, newest first: to share or save again
function remember(f) { recent.unshift(f); recent.length = Math.min(recent.length, 8); return f; }
export async function save(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type }), f = { name, blob, size: blob.size, at: Date.now(), folder: '', missed: '' };
  if (!box.folder) await loadFolder().catch(() => ''); // chosen the last time the app was open: Export need not have been opened since
  if (box.folder) {
    try {
      if (!(await allowed(false))) throw new Error('not allowed');
      f.name = await freeName(box.folder, name);
      const w = await (await box.folder.getFileHandle(f.name, { create: true })).createWritable();
      await w.write(blob); await w.close();
      f.folder = folderName();
      return remember(f);
    } catch (err) { console.warn('Export folder:', err); f.name = name; f.missed = folderName(); } // moved, unplugged or not allowed: Downloads, and it says so
  }
  download(name, blob);
  return remember(f);
}
export const whereWords = (f) => (f.folder ? `to the folder ${f.folder}` : f.missed ? `to your Downloads folder, because ${f.missed} could not be used` : 'to your Downloads folder');
export async function saveAs(f) { // a second copy, anywhere: '' when the window was closed
  if (!window.showSaveFilePicker) { download(f.name, f.blob); return 'your Downloads folder'; }
  try {
    const to = await window.showSaveFilePicker({ suggestedName: f.name }), w = await to.createWritable();
    await w.write(f.blob); await w.close(); return to.name;
  } catch (err) { if (err && err.name === 'AbortError') return ''; throw err; }
}

// ---------- what files are called ----------
export const fileSafe = (name) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'techvis';
// "Corner cafe v3 previs 2026-12-29.mp4": the version and the date only when asked for.
export function fileName(project, what, ext, { date = '', version = 0 } = {}) {
  return `${fileSafe([fileSafe(project).slice(0, 80).trim(), version ? `v${version}` : '', what, date].filter(Boolean).join(' '))}.${ext}`;
}

// ---------- handing a file to another app ----------
const asFiles = (list) => list.map((f) => new File([f.blob], f.name, { type: f.blob.type || 'application/octet-stream' }));
export const canShare = (list) => { try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: asFiles(list) })); } catch { return false; } };
// 'shared', 'closed' (the person closed the share window) or 'refused' (this browser will not pass this kind of file on).
export async function share(list, { title, text }) {
  try { await navigator.share({ files: asFiles(list), title, text }); return 'shared'; } catch (err) { return err && err.name === 'AbortError' ? 'closed' : 'refused'; }
}
export async function copyPicture(png) {
  if (!navigator.clipboard || !navigator.clipboard.write || !window.ClipboardItem) return false;
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); return true; } catch { return false; }
}
export const mailLink = (title, text) => `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
export const whatsappLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// ---------- one ZIP of many files ----------
// Stored, not squeezed: video and pictures are squeezed already, and the rest is small.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export async function zip(files, when = new Date()) { // files: [{ name, blob }]
  const parts = [], index = [], used = new Set(), enc = new TextEncoder(); let at = 0;
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  for (const f of files) {
    let name = f.name; for (let i = 2; used.has(name); i++) name = f.name.replace(/(\.[^.]*)?$/, (e) => ` ${i}${e}`);
    used.add(name);
    const nm = enc.encode(name), crc = crc32(new Uint8Array(await f.blob.arrayBuffer())), size = f.blob.size;
    const head = (v, central) => { // the same fields in both places; the index has a few more
      const b = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0;
      const u16 = (x) => { b.setUint16(p, x, true); p += 2; }, u32 = (x) => { b.setUint32(p, x, true); p += 4; };
      u32(v); if (central) u16(20); u16(20); u16(0x0800); u16(0); u16(time); u16(day); u32(crc); u32(size); u32(size); u16(nm.length); u16(0); // 0x0800: names in UTF-8
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(at); }
      return b.buffer;
    };
    index.push(head(0x02014b50, true), nm);
    parts.push(head(0x04034b50, false), nm, f.blob); at += 30 + nm.length + size;
  }
  const len = index.reduce((n, x) => n + x.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, len, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end.buffer], { type: 'application/zip' });
}

// ---------- a PDF of whole-page pictures ----------
export function pdf(pages, { title = '', w = 841.89, h = 595.28 } = {}) { // pages: [{ jpeg: Uint8Array, w, h }], each filling an A4 page on its side
  const enc = new TextEncoder(), parts = [], at = []; let pos = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  const obj = (n, body, stream) => { at[n] = pos; put(`${n} 0 obj\n${body}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); };
  const hex = [...`\ufeff${title}`].flatMap((c) => c.split('')).map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  put('%PDF-1.4\n%\u00e2\u00e3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title <${hex}> /Producer (TechVis) >>`);
  pages.forEach((p, i) => {
    const n = 4 + i * 3, draw = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`);
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    obj(n + 1, `<< /Length ${draw.length} >>`, draw);
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  });
  const start = pos, count = at.length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n${at.slice(1).map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
