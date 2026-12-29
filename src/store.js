// Where projects are kept: the ProjectRepository. Two kinds with one interface:
// - server: the TechVis server (server/), when this page is served by it. This is the cloud path: projects live on the
//   server, any browser that signs in sees the same ones, nothing is kept on the device.
// - browser: this browser's IndexedDB, for the static edition (a page served with no TechVis server behind it). The UI
//   says so plainly: "Saved in this browser only".
// Every save names the revision it was made from (baseRev). The store refuses a save whose base is not its newest
// revision, so an older tab or device can never quietly replace newer work (TV-02): the caller keeps it as a copy.
// Each project keeps its last KEEP revisions, so an earlier version can be opened again.

// Nothing is imported here: the server reads this file in Node, where there is no 3D library.
// An older build's database in this browser, copied once into this build's own (both may share an origin, and the older
// build keeps working on its own). It is only read; one that does not exist is not made (the open is called off).
export async function copyOldDb(oldName, into, stores) {
  const old = await new Promise((res) => {
    let r; try { r = indexedDB.open(oldName); } catch { return res(null); }
    r.onupgradeneeded = () => r.transaction.abort(); // it was never there
    r.onsuccess = () => res(r.result); r.onerror = (e) => { e.preventDefault(); res(null); }; r.onblocked = () => res(null);
  });
  if (!old) return false;
  try {
    for (const n of stores) {
      if (!old.objectStoreNames.contains(n)) continue;
      const [ks, vs] = await new Promise((res, rej) => { const t = old.transaction(n), s = t.objectStore(n), a = s.getAllKeys(), b = s.getAll(); t.oncomplete = () => res([a.result, b.result]); t.onerror = () => rej(t.error); });
      await new Promise((res, rej) => { const t = into.transaction(n, 'readwrite'), s = t.objectStore(n); ks.forEach((k, i) => s.put(vs[i], k)); t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); });
    }
    return true;
  } catch (err) { console.warn('The older build\'s data could not be copied:', err); return false; } finally { old.close(); }
}

export const KEEP = 20;
// Each build keeps its projects under its own name, since builds can share an origin. The first time 1.0.3 runs in a
// browser that had 1.0.2, every project (with its versions) is copied over; 1.0.2's own stay as they are.
const DB = 'techvis103-projects', DB_102 = 'techvis-projects', STORES = ['heads', 'revs', 'meta'];
const pad = (n) => String(n).padStart(8, '0');

// ---------- browser (IndexedDB) ----------
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('This browser keeps no storage for pages.'));
    const r = indexedDB.open(DB, 1); let fresh = false;
    r.onupgradeneeded = () => { fresh = true; const d = r.result; for (const n of STORES) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); };
    r.onsuccess = async () => {
      const d = r.result; d.onversionchange = () => { d.close(); dbp = null; };
      if (fresh && await copyOldDb(DB_102, d, STORES)) { try { const t = d.transaction(['heads', 'meta'], 'readwrite'), n = await req(t.objectStore('heads').count()); if (n) t.objectStore('meta').put(n, 'from102'); await done(t); } catch { /* only for the message */ } }
      res(d);
    };
    r.onerror = () => { dbp = null; rej(r.error || new Error('Storage could not be opened.')); };
    r.onblocked = () => { dbp = null; rej(new Error('Storage is blocked by another window.')); };
  });
  return dbp;
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error || new Error('Storage failed.')); tx.onabort = () => rej(tx.error || new Error('Storage failed.')); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const browserRepo = {
  kind: 'browser',
  where: 'this browser',
  async list() {
    const d = await db(), tx = d.transaction('heads'), all = await req(tx.objectStore('heads').getAll());
    return all.sort((a, b) => b.updated - a.updated);
  },
  async load(id, rev) {
    const d = await db(), tx = d.transaction(['heads', 'revs']);
    const head = await req(tx.objectStore('heads').get(id)); if (!head) return null;
    const r = await req(tx.objectStore('revs').get(`${id}#${pad(rev || head.rev)}`)); if (!r) return null;
    return { id, rev: rev || head.rev, head: head.rev, updated: r.updated, data: JSON.parse(r.json) };
  },
  // One transaction: the newest revision is read and the new one written together, so two tabs saving at once cannot
  // both win. A base that is not the newest is a conflict, and nothing is written.
  async save(id, baseRev, data) {
    const d = await db(), tx = d.transaction(['heads', 'revs'], 'readwrite'), heads = tx.objectStore('heads'), revs = tx.objectStore('revs');
    const json = JSON.stringify(data), now = Date.now();
    let out = null;
    const head = await req(heads.get(id));
    if (head && head.rev !== baseRev) { out = { ok: false, conflict: true, rev: head.rev }; tx.abort(); await done(tx).catch(() => {}); return out; }
    if (!head && baseRev > 0) { out = { ok: false, conflict: true, rev: 0 }; tx.abort(); await done(tx).catch(() => {}); return out; } // removed meanwhile
    const rev = (head ? head.rev : 0) + 1;
    revs.put({ json, updated: now, name: data.name }, `${id}#${pad(rev)}`);
    heads.put({ id, rev, updated: now, name: data.name, scans: (data.scans || []).map((s) => s.file), shots: (data.shots || []).length, bytes: json.length }, id);
    if (rev > KEEP) revs.delete(IDBKeyRange.upperBound(`${id}#${pad(rev - KEEP)}`)); // the oldest go
    out = { ok: true, rev, updated: now };
    await done(tx);
    return out;
  },
  async history(id) {
    const d = await db(), tx = d.transaction('revs'), out = [];
    await new Promise((res, rej) => {
      const c = tx.objectStore('revs').openCursor(IDBKeyRange.bound(`${id}#`, `${id}#\uffff`), 'prev');
      c.onsuccess = () => { const cur = c.result; if (!cur) return res(); out.push({ rev: +cur.key.split('#')[1], updated: cur.value.updated, name: cur.value.name }); cur.continue(); };
      c.onerror = () => rej(c.error);
    });
    return out;
  },
  async remove(id) {
    const d = await db(), tx = d.transaction(['heads', 'revs'], 'readwrite');
    tx.objectStore('heads').delete(id); tx.objectStore('revs').delete(IDBKeyRange.bound(`${id}#`, `${id}#\uffff`));
    await done(tx);
  },
  async getMeta(k) { try { const d = await db(); return await req(d.transaction('meta').objectStore('meta').get(k)); } catch { return null; } },
  async setMeta(k, v) { try { const d = await db(), tx = d.transaction('meta', 'readwrite'); tx.objectStore('meta').put(v, k); await done(tx); } catch { /* a preference only */ } },
};

// ---------- server (HTTP, the cloud path) ----------
async function call(method, path, body) {
  let r;
  try { r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'same-origin' }); }
  catch { const e = new Error('No connection to the TechVis server.'); e.offline = true; throw e; }
  if (r.status === 409) return { conflict: true, ...(await r.json().catch(() => ({}))) };
  // With accounts: signed out (the session ended, or the password was changed elsewhere), or not allowed (a viewer)
  if (r.status === 401) { const e = new Error('You are signed out of the TechVis server.'); e.signedOut = true; throw e; }
  if (r.status === 403) { const j = await r.json().catch(() => ({})); const e = new Error(j.error || 'The server does not let you do that.'); e.forbidden = true; throw e; }
  if (r.status === 404) return null;
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `The server said ${r.status}.`); }
  return r.json();
}
export const serverRepo = {
  kind: 'server',
  where: 'the TechVis server',
  list: () => call('GET', 'api/projects').then((j) => (j ? j.projects : [])),
  load: (id, rev) => call('GET', `api/projects/${encodeURIComponent(id)}${rev ? `?rev=${rev}` : ''}`),
  async save(id, baseRev, data) {
    const j = await call('PUT', `api/projects/${encodeURIComponent(id)}`, { baseRev, data });
    if (!j) return { ok: false, gone: true }; // with accounts: that id is someone else's project
    if (j && j.conflict) return { ok: false, conflict: true, rev: j.rev };
    return { ok: true, rev: j.rev, updated: j.updated };
  },
  history: (id) => call('GET', `api/projects/${encodeURIComponent(id)}/history`).then((j) => (j ? j.history : [])),
  remove: (id) => call('DELETE', `api/projects/${encodeURIComponent(id)}`),
  getMeta: (k) => call('GET', `api/meta/${encodeURIComponent(k)}`).then((j) => (j ? j.value : null)).catch(() => null),
  setMeta: (k, v) => call('PUT', `api/meta/${encodeURIComponent(k)}`, { value: v }).catch(() => {}),
};

// A review link (?review=<token>): the one project it opens, its newest version, view only. Nothing is saved.
export function reviewRepo(token) {
  const base = `api/review/${encodeURIComponent(token)}`;
  return {
    kind: 'review', where: 'a review link', token,
    list: async () => [],
    async load() {
      const r = await fetch(base, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.error || `The server said ${r.status}.`), { forbidden: true });
      return j;
    },
    save: async () => ({ ok: false, readOnly: true }),
    history: async () => [], remove: async () => {}, getMeta: async () => null, setMeta: async () => {},
  };
}

// The server answers api/health with { app: 'techvis-server' }. Anything else (a static host, no network): the browser.
export async function pickRepo() {
  // The server marks the page it serves (server/server.mjs puts window.TECHVIS_SERVER in), so a static host is never asked.
  if (typeof window !== 'undefined' && window.TECHVIS_SERVER && /^https?:$/.test(location.protocol)) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 2500);
      const r = await fetch('api/health', { cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
      if (r.ok) {
        const j = await r.json(), review = new URLSearchParams(location.search).get('review');
        if (j && j.app === 'techvis-server') return review ? { repo: reviewRepo(review), server: j, review } : { repo: serverRepo, server: j };
      }
    } catch { /* no server */ }
  }
  return { repo: browserRepo, server: null };
}

// ---------- validation and migration (TV-04) ----------
// A project from a file, the server or an older build is checked and filled out in a separate object before it can
// take the place of the one open. Returns { ok, project, problems } where problems name what was wrong in plain words.
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec = (a, n = 3) => Array.isArray(a) && a.length >= n && a.slice(0, n).every(isNum);
export function checkProject(data) {
  const problems = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, problems: ['It is not a TechVis project.'] };
  if (data.app !== 'techvis') return { ok: false, problems: ['It is not a TechVis project.'] };
  const lists = ['scans', 'shots', 'props', 'notes', 'measures'];
  for (const k of lists) if (data[k] != null && !Array.isArray(data[k])) problems.push(`Its ${k} are not a list.`);
  if (problems.length) return { ok: false, problems };
  const p = JSON.parse(JSON.stringify(data));
  for (const k of lists) p[k] = p[k] || [];
  if (typeof p.name !== 'string' || !p.name.trim()) p.name = 'Untitled recce';
  p.scans = p.scans.filter((sc, i) => {
    const bad = (why) => { problems.push(`Scan ${i + 1}${sc && sc.file ? ` (${sc.file})` : ''}: ${why}`); return false; };
    if (!sc || typeof sc !== 'object') return bad('not a scan entry.');
    if (typeof sc.file !== 'string' || !sc.file) return bad('it has no file name.');
    if (typeof sc.id !== 'string' || !sc.id) sc.id = 'scan-' + Math.random().toString(36).slice(2, 9);
    if (!isVec(sc.pos)) sc.pos = [0, 0, 0];
    if (!isNum(sc.rotY)) sc.rotY = 0;
    if (!isNum(sc.scale) || sc.scale <= 0) sc.scale = 1;
    if (typeof sc.visible !== 'boolean') sc.visible = true;
    if (typeof sc.up !== 'string') sc.up = 'zup';
    if (!sc.name) sc.name = sc.file.replace(/\.[^.]+$/, '');
    if (!sc.load || typeof sc.load !== 'object') sc.load = { stride: 1, sh: 'off', fast: false };
    if (typeof sc.load.sh === 'boolean') sc.load.sh = sc.load.sh ? 'full' : 'off';
    if (!isNum(sc.load.stride) || sc.load.stride < 1) sc.load.stride = 1;
    if (!isNum(sc.count)) sc.count = 0;
    return true;
  });
  p.shots = p.shots.filter((sh, i) => {
    if (!sh || typeof sh !== 'object' || typeof sh.id !== 'string') { problems.push(`Shot ${i + 1}: not a shot.`); return false; }
    if (!sh.rig && !(Array.isArray(sh.keys) && sh.keys.length)) { problems.push(`${sh.name || `Shot ${i + 1}`}: it has no camera.`); return false; }
    return true;
  });
  p.props = p.props.filter((pr, i) => {
    if (!pr || typeof pr !== 'object' || typeof pr.id !== 'string' || typeof pr.kind !== 'string') { problems.push(`Item ${i + 1}: not a person or a piece of kit.`); return false; }
    if (!isVec(pr.pos)) { problems.push(`${pr.name || pr.kind}: it has no position.`); return false; }
    if (!pr.p || typeof pr.p !== 'object') pr.p = {};
    if (!isNum(pr.rotY)) pr.rotY = 0;
    return true;
  });
  p.notes = p.notes.filter((n) => n && typeof n === 'object' && isVec(n.pos) || (problems.push('A note had no place in the scan.'), false));
  p.measures = p.measures.filter((m) => m && typeof m === 'object' && isVec(m.a) && isVec(m.b) || (problems.push('A measurement had no ends.'), false));
  for (const m of p.measures) { if (m.pts && !(Array.isArray(m.pts) && m.pts.length > 1 && m.pts.every(isVec))) { delete m.pts; delete m.closed; if (m.kind === 'path') delete m.kind; } if (m.on != null && typeof m.on !== 'object') delete m.on; if (m.by != null && m.by !== 'near' && m.by !== 'mid') delete m.by; }
  if (p.look != null && (typeof p.look !== 'object' || Array.isArray(p.look))) { problems.push('Its colour settings were unreadable and are reset.'); p.look = {}; }
  return { ok: true, project: p, problems };
}

// ---------- asset identity (TV-01) ----------
// A scan is known by what is in it, never by its file name: its size and a fingerprint of three 1 MB pieces (start,
// middle, end). Reading 3 MB takes milliseconds even for a 20 GB file. It tells two different locations both called
// scan.ply apart, and finds a scan that was renamed. (The server also keeps a SHA-256 of the whole file.)
const PIECE = 1 << 20;
function mix(h, k) { k = Math.imul(k, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593); h ^= k; h = (h << 13) | (h >>> 19); return (Math.imul(h, 5) + 0xe6546b64) | 0; }
function hashBytes(u8, h1, h2) {
  const n = u8.length & ~3, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 0; i < n; i += 4) { const k = dv.getUint32(i, true); h1 = mix(h1, k); h2 = mix(h2, k ^ 0x5bd1e995); }
  for (let i = n; i < u8.length; i++) { h1 = mix(h1, u8[i]); h2 = mix(h2, u8[i] + 7); }
  return [h1, h2];
}
export async function fingerprint(file) {
  const size = file.size, at = [0, Math.max(0, Math.floor(size / 2) - PIECE / 2), Math.max(0, size - PIECE)];
  let h1 = size | 0, h2 = Math.floor(size / 4294967296) | 0;
  for (const a of at) { const u8 = new Uint8Array(await file.slice(a, Math.min(size, a + PIECE)).arrayBuffer()); [h1, h2] = hashBytes(u8, h1, h2); }
  const hex = (x) => (x >>> 0).toString(16).padStart(8, '0');
  return `fp1-${size}-${hex(h1)}${hex(h2)}`;
}
// Is this file the scan this entry was made from? fp: by fingerprint. An entry from before fingerprints: by size, and
// by splat count where the caller knows it. 'unknown' only when the entry holds nothing to compare.
export function sameScan(sc, file, fp) {
  if (sc.fp) return sc.fp === fp ? 'yes' : 'no';
  if (sc.bytes != null) return sc.bytes === file.size ? 'likely' : 'no';
  return 'unknown';
}

// ---------- the SHA-256 of a whole file, read in pieces (the server names scans by it) ----------
// A fingerprint (above) is quick but only samples the file: a scan edited in place can keep it. Before a scan is taken
// as one the server already has, the whole file is hashed. Pieces of 8 MB, so a gigabyte scan never sits in memory twice.
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export async function sha256File(file, onProgress) {
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), W = new Uint32Array(64);
  const block = (dv, o) => {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15], y = W[i - 2];
      W[i] = W[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10));
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  };
  const size = file.size, CH = 8 << 20;
  let carry = new Uint8Array(0);
  for (let at = 0; at < size; at += CH) {
    const piece = new Uint8Array(await file.slice(at, Math.min(size, at + CH)).arrayBuffer());
    let buf = piece;
    if (carry.length) { buf = new Uint8Array(carry.length + piece.length); buf.set(carry); buf.set(piece, carry.length); }
    const n = buf.length - (buf.length % 64), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    for (let o = 0; o < n; o += 64) block(dv, o);
    carry = buf.slice(n);
    if (onProgress) onProgress(Math.min(size, at + CH) / size);
  }
  const tail = new Uint8Array(((carry.length + 9 + 63) >> 6) << 6), bits = size * 8, dt = new DataView(tail.buffer);
  tail.set(carry); tail[carry.length] = 0x80;
  dt.setUint32(tail.length - 8, Math.floor(bits / 4294967296)); dt.setUint32(tail.length - 4, bits >>> 0);
  for (let o = 0; o < tail.length; o += 64) block(dt, o);
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}
