// A scan that has been opened once is kept on this computer in its ready-to-draw form (the thinned
// splats and their detail levels), so opening it again skips reading the file and building detail.
// Stored in the browser's own database for this page. Nothing leaves the machine.
const DB = 'techvis103-scans', VER = 1, CHUNK = 32 * 1024 * 1024, KEEP = 3;
export const BUILD = 1; // bump when the stored layout changes
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { for (const n of ['meta', 'chunk']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = (d, stores, mode, fn) => new Promise((res, rej) => { const t = d.transaction(stores, mode); let out; t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); out = fn(t); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const keyFor = (file, stride, sh) => `${file.name}|${file.size}|${file.lastModified || 0}|s${stride}|${sh}|b${BUILD}`;
const TYPES = { Uint32Array, Float32Array, Uint8Array, Uint16Array, Int32Array, Int8Array, Int16Array, Float64Array, Uint8ClampedArray };

export async function has(key) { try { const d = await db(); const m = await tx(d, 'meta', 'readonly', (t) => req(t.objectStore('meta').get(key))); d.close(); return m && m.done ? m : null; } catch { return null; } }
export async function list() { try { const d = await db(); const all = await tx(d, 'meta', 'readonly', (t) => req(t.objectStore('meta').getAll())); d.close(); return all || []; } catch { return []; } }

export async function remove(key) {
  try {
    const d = await db();
    await tx(d, ['meta', 'chunk'], 'readwrite', (t) => { t.objectStore('meta').delete(key); t.objectStore('chunk').delete(IDBKeyRange.bound(key + '#', key + '#￿')); });
    d.close();
  } catch { /* nothing stored */ }
}
// arrays: { name: TypedArray }. info: anything small worth keeping with them.
export async function put(key, info, arrays, onProgress) {
  const d = await db();
  try {
    await remove(key);
    const parts = Object.entries(arrays).filter(([, a]) => a && ArrayBuffer.isView(a) && a.length);
    const total = parts.reduce((s, [, a]) => s + a.byteLength, 0);
    const meta = { key, info, bytes: total, at: Date.now(), done: false, arrays: parts.map(([name, a]) => ({ name, type: a.constructor.name, length: a.length, bytes: a.byteLength, chunks: Math.ceil(a.byteLength / CHUNK) })) };
    await tx(d, 'meta', 'readwrite', (t) => t.objectStore('meta').put(meta, key));
    let doneBytes = 0;
    for (const [name, a] of parts) {
      const u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      for (let i = 0, c = 0; i < u8.length; i += CHUNK, c++) {
        const piece = u8.slice(i, Math.min(u8.length, i + CHUNK)); // one transaction a piece: a browser will not hold a gigabyte in one
        await tx(d, 'chunk', 'readwrite', (t) => t.objectStore('chunk').put(piece.buffer, `${key}#${name}#${String(c).padStart(5, '0')}`));
        doneBytes += piece.length; if (onProgress) onProgress(doneBytes / total);
      }
    }
    meta.done = true;
    await tx(d, 'meta', 'readwrite', (t) => t.objectStore('meta').put(meta, key));
    // keep the few most recent scans
    const all = (await tx(d, 'meta', 'readonly', (t) => req(t.objectStore('meta').getAll()))).sort((x, y) => y.at - x.at);
    d.close();
    for (const old of all.slice(KEEP)) await remove(old.key);
    return meta;
  } catch (err) { d.close(); await remove(key); throw err; }
}
// More arrays for a copy already kept, replacing any of the same name: the solid map of a scan saved before there was one.
export async function addArrays(key, arrays) {
  const d = await db();
  try {
    const meta = await tx(d, 'meta', 'readonly', (t) => req(t.objectStore('meta').get(key)));
    if (!meta || !meta.done) { d.close(); return null; }
    for (const [name, a] of Object.entries(arrays)) {
      if (!a || !ArrayBuffer.isView(a) || !a.length) continue;
      const old = meta.arrays.find((x) => x.name === name);
      if (old) {
        await tx(d, 'chunk', 'readwrite', (t) => t.objectStore('chunk').delete(IDBKeyRange.bound(`${key}#${name}#`, `${key}#${name}#￿`)));
        meta.arrays = meta.arrays.filter((x) => x !== old); meta.bytes -= old.bytes;
      }
      const u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      let c = 0;
      for (let i = 0; i < u8.length; i += CHUNK, c++) {
        const piece = u8.slice(i, Math.min(u8.length, i + CHUNK));
        await tx(d, 'chunk', 'readwrite', (t) => t.objectStore('chunk').put(piece.buffer, `${key}#${name}#${String(c).padStart(5, '0')}`));
      }
      meta.arrays.push({ name, type: a.constructor.name, length: a.length, bytes: a.byteLength, chunks: c });
      meta.bytes += a.byteLength;
    }
    await tx(d, 'meta', 'readwrite', (t) => t.objectStore('meta').put(meta, key));
    d.close();
    return meta;
  } catch (err) { d.close(); throw err; }
}
export async function get(key, onProgress) {
  let d;
  try {
    d = await db();
    const meta = await tx(d, 'meta', 'readonly', (t) => req(t.objectStore('meta').get(key)));
    if (!meta || !meta.done) { d.close(); return null; }
    const out = {}; let doneBytes = 0;
    for (const a of meta.arrays) {
      const T = TYPES[a.type]; if (!T) { d.close(); return null; }
      const full = (meta.info.full && meta.info.full[a.name]) || a.length; // arrays are stored without their unused tail: give it back
      const buf = new Uint8Array(Math.max(a.bytes, full * T.BYTES_PER_ELEMENT)); let off = 0;
      for (let c = 0; c < a.chunks; c++) {
        const piece = await tx(d, 'chunk', 'readonly', (t) => req(t.objectStore('chunk').get(`${key}#${a.name}#${String(c).padStart(5, '0')}`)));
        if (!piece) { d.close(); return null; }
        buf.set(new Uint8Array(piece), off); off += piece.byteLength; doneBytes += piece.byteLength; if (onProgress) onProgress(doneBytes / meta.bytes);
      }
      if (off !== a.bytes) { d.close(); return null; }
      out[a.name] = new T(buf.buffer);
    }
    meta.at = Date.now();
    await tx(d, 'meta', 'readwrite', (t) => t.objectStore('meta').put(meta, key));
    d.close();
    return { info: meta.info, arrays: out, bytes: meta.bytes };
  } catch { try { d && d.close(); } catch { /* closed */ } return null; }
}
