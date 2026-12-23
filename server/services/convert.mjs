// ConvertService (roadmap Phase 5): smaller copies of a 3DGS scan, made on the server so heavy scans open on weaker devices.
// From a binary little-endian PLY: a thinned PLY at a target splat count, a set of detail levels, and an SPZ file (Niantic's
// compressed format, which the app opens through the Spark library). Only Node built-ins. A multi-GB scan never sits in
// memory whole: every pass reads the file in slices.
//
// Which splats a thinned copy keeps: the most important ones, place by place. Importance is sigmoid(opacity) times the
// product of exp(scale), how much a splat covers. The scan is cut into a grid of boxes; each box gets a share of the target
// that grows with how many splats it holds, but more slowly (count^0.75), so a sparse corner is thinned less than a dense
// wall and is never emptied. Inside a box the share goes to its most important splats. Ties are broken by a seeded hash,
// so the same file and seed give the same bytes every time.
import fs from 'fs/promises';
import { createReadStream, createWriteStream } from 'fs';
import { createGzip } from 'zlib';
import { pipeline } from 'stream/promises';
import path from 'path';

const GET = {
  char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16',
  int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64',
};
const SIZE = { getInt8: 1, getUint8: 1, getInt16: 2, getUint16: 2, getInt32: 4, getUint32: 4, getFloat32: 4, getFloat64: 8 };
const CHUNK = 8 << 20; // bytes read at a time
const NB = 64; // importance bins per box
const ALPHA = 0.75; // how a box's share grows with its count: below 1 favours sparse places
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// ---------- reading ----------
// The vertex element of a binary little-endian PLY. Anything else is refused with a message a person can act on.
export async function readPlyHeader(src) {
  const own = typeof src === 'string', fh = own ? await fs.open(src, 'r') : src;
  try {
    const size = (await fh.stat()).size;
    let text = '', nl = -1;
    for (let n = 4096; ; n *= 4) {
      const b = Buffer.alloc(Math.min(n, size)), { bytesRead } = await fh.read(b, 0, b.length, 0);
      text = b.toString('latin1', 0, bytesRead);
      const end = text.indexOf('end_header');
      nl = end < 0 ? -1 : text.indexOf('\n', end);
      if (nl >= 0 || bytesRead >= size || n >= 1 << 20) break;
    }
    if (!/^ply\r?\n/.test(text)) throw bad('This file is not a PLY: it does not begin with "ply".');
    if (nl < 0) throw bad('This PLY has no end of header in its first megabyte: it is damaged, or not a PLY.');
    const lines = text.slice(0, nl).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const h = { format: '', version: '', count: 0, props: [], stride: 0, dataOffset: nl + 1, comments: [], size };
    let el = null, first = null;
    for (const line of lines.slice(1)) {
      const p = line.split(/\s+/);
      if (p[0] === 'format') { h.format = p[1]; h.version = p[2] || '1.0'; }
      else if (p[0] === 'comment' || p[0] === 'obj_info') h.comments.push(line);
      else if (p[0] === 'element') { el = { name: p[1], count: Number(p[2]), props: [] }; if (!first) first = el; }
      else if (p[0] === 'property' && el) {
        if (el !== first) continue;
        if (p[1] === 'list') throw bad(`This PLY's ${el.name} element has a list property (${p[4]}): it is a mesh, not a splat scan.`);
        if (!GET[p[1]]) throw bad(`This PLY has a property of an unknown type: ${p[1]} ${p[2]}.`);
        el.props.push({ name: p[2], type: p[1] });
      }
    }
    if (h.format === 'ascii') throw bad('This PLY is ASCII (text). Only binary little-endian PLY files can be converted: save it as binary little-endian first.');
    if (h.format !== 'binary_little_endian') throw bad(`This PLY is ${h.format || 'of no stated format'}. Only binary little-endian PLY files can be converted.`);
    if (!first || first.name !== 'vertex') throw bad(`This PLY does not start with its vertex element (it has ${first ? first.name : 'none'}).`);
    if (!Number.isSafeInteger(first.count) || first.count < 0) throw bad('This PLY\'s vertex count is not a number.');
    h.count = first.count;
    for (const p of first.props) { p.offset = h.stride; p.size = SIZE[GET[p.type]]; h.stride += p.size; }
    h.props = first.props;
    if (!h.props.some((p) => p.name === 'x') || !h.props.some((p) => p.name === 'y') || !h.props.some((p) => p.name === 'z')) throw bad('This PLY has no x, y and z: it is not a point or splat scan.');
    if (size < h.dataOffset + h.count * h.stride) throw bad(`This PLY is shorter than its header says: ${h.count} splats of ${h.stride} bytes need ${h.dataOffset + h.count * h.stride} bytes, the file has ${size}. It was cut off.`);
    h.shRest = h.props.filter((p) => /^f_rest_\d+$/.test(p.name)).length;
    h.isSplat = ['opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'f_dc_0', 'f_dc_1', 'f_dc_2'].every((n) => h.props.some((p) => p.name === n));
    return h;
  } finally { if (own) await fh.close(); }
}

// A reader for one property: (DataView, record offset) -> number. Missing properties read as 0.
function field(h, name) {
  const p = h.props.find((q) => q.name === name);
  if (!p) return () => 0;
  const g = DataView.prototype[GET[p.type]], o = p.offset;
  return (dv, r) => g.call(dv, r + o, true);
}

// The records, a slice at a time. The buffer is reused: use each slice before asking for the next.
async function* slices(fh, h) {
  const per = Math.max(1, Math.floor(CHUNK / Math.max(1, h.stride))), buf = Buffer.allocUnsafe(per * Math.max(1, h.stride));
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 0; i < h.count; i += per) {
    const n = Math.min(per, h.count - i), len = n * h.stride;
    for (let got = 0; got < len;) {
      const { bytesRead } = await fh.read(buf, got, len - got, h.dataOffset + i * h.stride + got);
      if (!bytesRead) throw bad('The PLY ended before its last splat.');
      got += bytesRead;
    }
    yield { buf, dv, n, first: i };
  }
}

const logSigmoid = (x) => (x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x)));
// A seeded hash of a splat's index, in [0, 1): breaks ties the same way every run.
function hash01(i, seed) {
  let x = (i ^ Math.imul(seed | 0, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function splatReaders(h) {
  const x = field(h, 'x'), y = field(h, 'y'), z = field(h, 'z'), op = field(h, 'opacity'), s0 = field(h, 'scale_0'), s1 = field(h, 'scale_1'), s2 = field(h, 'scale_2');
  // log(sigmoid(opacity) * exp(s0) * exp(s1) * exp(s2)), in logs so huge or tiny splats do not overflow
  const logImp = (dv, r) => { const L = logSigmoid(op(dv, r)) + s0(dv, r) + s1(dv, r) + s2(dv, r); return Number.isFinite(L) ? L : -1e30; };
  return { x, y, z, logImp };
}
const quantile = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))] : 0);

// Pass 1: the bounds, and from a sample, where most splats are and how important they are (robust to stray floaters).
async function survey(fh, h, onP) {
  const R = splatReaders(h), step = Math.max(1, Math.ceil(h.count / 200000)), m = Math.ceil(h.count / step);
  const sx = new Float64Array(m), sy = new Float64Array(m), sz = new Float64Array(m), sl = new Float64Array(m);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let k = 0, maxAbs = 0;
  for await (const { dv, n, first } of slices(fh, h)) {
    for (let j = 0; j < n; j++) {
      const r = j * h.stride, x = R.x(dv, r), y = R.y(dv, r), z = R.z(dv, r);
      if (Number.isFinite(x + y + z)) {
        if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x; if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y; if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
        maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
      }
      if ((first + j) % step === 0 && k < m) { sx[k] = x; sy[k] = y; sz[k] = z; sl[k] = R.logImp(dv, r); k++; }
    }
    if (onP) onP((first + n) / h.count);
  }
  const srt = (a) => a.subarray(0, k).filter(Number.isFinite).sort();
  const ax = [srt(sx), srt(sy), srt(sz)], ls = srt(sl);
  return { min, max, maxAbs, lo: ax.map((a) => quantile(a, 0.005)), hi: ax.map((a) => quantile(a, 0.995)), Llo: quantile(ls, 0.001), Lhi: quantile(ls, 0.999) };
}

// The box grid and the importance bins for one target. About one box per 16 splats kept, so a box keeps a few.
function layout(sv, keep, seed) {
  const target = Math.max(8, Math.min(65536, Math.round(keep / 16)));
  const span = [0, 1, 2].map((a) => Math.max(0, sv.hi[a] - sv.lo[a])), big = Math.max(...span, 1e-9);
  const sp = span.map((s) => Math.max(s, big / 256)); // a flat scan still gets a sensible box size
  const cell = Math.cbrt((sp[0] * sp[1] * sp[2]) / target);
  const dims = sp.map((s) => Math.max(1, Math.min(1024, Math.ceil(s / cell))));
  const inv = dims.map((d, a) => d / sp[a]), lo = sv.lo;
  const clamp = (v, d) => (v >= 0 ? (v < d ? v : d - 1) : 0);
  const box = (x, y, z) => {
    const ix = clamp(Math.floor((x - lo[0]) * inv[0]), dims[0]), iy = clamp(Math.floor((y - lo[1]) * inv[1]), dims[1]), iz = clamp(Math.floor((z - lo[2]) * inv[2]), dims[2]);
    return ix + dims[0] * (iy + dims[1] * iz); // NaN coordinates fall in box 0 by way of clamp
  };
  // The bins span the importance range plus one bin of seeded jitter: equal splats spread over the bins at random, so ties
  // are broken by the seed, and a real difference of more than one bin always wins.
  const R = sv.Lhi - sv.Llo, J = R > 1e-6 ? R / (NB - 1) : 1, bw = (R + J) / NB;
  const bin = (L, i) => { const b = Math.floor((L + J * hash01(i, seed) - sv.Llo) / bw); return b < 0 ? 0 : b >= NB ? NB - 1 : b; };
  return { box, bin, dims };
}

// Each box's share of the target: proportional to count^ALPHA, never more than the box has, and (when there is room) at
// least one, so no occupied place is emptied. Shares are whole numbers that add up to the target exactly.
function shares(n, K) {
  const V = n.length; let N = 0; for (const c of n) N += c;
  if (K >= N) return n.slice();
  const one = V <= K ? 1 : 0, w = n.map((c) => Math.pow(c, ALPHA));
  const f = (lam) => { let s = 0; for (let v = 0; v < V; v++) s += Math.min(n[v], Math.max(one, lam * w[v])); return s; };
  let lo = 0, hi = 1;
  while (f(hi) < K) hi *= 2;
  for (let it = 0; it < 100; it++) { const mid = (lo + hi) / 2; if (f(mid) <= K) lo = mid; else hi = mid; }
  const real = n.map((c, v) => Math.min(c, Math.max(one, lo * w[v]))), b = real.map(Math.floor);
  let rem = K; for (const x of b) rem -= x;
  const order = [...b.keys()].sort((p, q) => (real[q] - b[q]) - (real[p] - b[p]) || p - q);
  while (rem > 0) for (const v of order) { if (rem > 0 && b[v] < n[v]) { b[v]++; rem--; } }
  return b;
}

// Pass 2 and the plan: per box, its count, an importance histogram and its single most important splat (always kept when
// the box keeps any, so the scan's most important splat survives). Then the bin a box keeps down to, and how many of that bin.
async function plan(fh, h, sv, keep, seed, onP) {
  const L = layout(sv, keep, seed), R = splatReaders(h), idx = new Map(), n = [], hist = [], best = [], bestL = [], bestBin = [];
  for await (const { dv, n: m, first } of slices(fh, h)) {
    for (let j = 0; j < m; j++) {
      const r = j * h.stride, k = L.box(R.x(dv, r), R.y(dv, r), R.z(dv, r)), li = R.logImp(dv, r), i = first + j, b = L.bin(li, i);
      let v = idx.get(k);
      if (v === undefined) { v = n.length; idx.set(k, v); n.push(0); hist.push(new Uint32Array(NB)); best.push(-1); bestL.push(-Infinity); bestBin.push(0); }
      n[v]++; hist[v][b]++;
      if (li > bestL[v]) { bestL[v] = li; best[v] = i; bestBin[v] = b; }
    }
    if (onP) onP((first + m) / h.count);
  }
  const share = shares(n, keep), cut = new Int32Array(n.length), take = new Float64Array(n.length);
  for (let v = 0; v < n.length; v++) {
    if (share[v] >= n[v]) { cut[v] = -1; continue; } // keeps all
    if (share[v] === 0) { cut[v] = NB; best[v] = -1; continue; } // keeps none
    const hv = hist[v]; hv[bestBin[v]]--; // the best is kept apart
    const need = share[v] - 1; let cum = 0, t = NB - 1;
    while (t >= 0 && cum + hv[t] < need) { cum += hv[t]; t--; }
    cut[v] = t; take[v] = need - cum;
  }
  let total = 0; for (const s of share) total += s;
  return { L, R, idx, cut, take, best, total };
}

// The property list of the output, and the byte runs to copy from each input record.
function outLayout(h, sh) {
  const keep = h.props.filter((p) => !(sh === 'drop' && /^f_rest_\d+$/.test(p.name))), runs = [];
  let off = 0;
  for (const p of keep) {
    const last = runs[runs.length - 1];
    if (last && last.src + last.len === p.offset) last.len += p.size; else runs.push({ src: p.offset, dst: off, len: p.size });
    off += p.size;
  }
  return { props: keep, runs, stride: off };
}
const plyHeader = (h, props, count) => Buffer.from(['ply', 'format binary_little_endian 1.0', ...h.comments, `element vertex ${count}`, ...props.map((p) => `property ${p.type} ${p.name}`), 'end_header', ''].join('\n'), 'latin1');

// Pass 3: write the kept splats, byte for byte as they were, in file order. Written to a .part file and renamed when whole.
async function writeThin(fh, h, P, outPath, sh, onP) {
  const O = outLayout(h, sh), head = plyHeader(h, O.props, P.total), part = outPath + '.part', taken = new Float64Array(P.cut.length);
  const out = await fs.open(part, 'w');
  let pos = 0, kept = 0;
  try {
    await out.write(head, 0, head.length, pos); pos += head.length;
    let ob = null;
    for await (const { buf, dv, n, first } of slices(fh, h)) {
      if (!ob || ob.length < n * O.stride) ob = Buffer.allocUnsafe(n * O.stride);
      let w = 0;
      for (let j = 0; j < n; j++) {
        const r = j * h.stride, i = first + j;
        const v = P.idx.get(P.L.box(P.R.x(dv, r), P.R.y(dv, r), P.R.z(dv, r))), t = P.cut[v];
        let k = t < 0 || i === P.best[v];
        if (!k && t < NB) {
          const b = P.L.bin(P.R.logImp(dv, r), i);
          if (b > t) k = true;
          else if (b === t && taken[v] < P.take[v]) { taken[v]++; k = true; } // the boundary bin: its first ones, in file order
        }
        if (!k) continue;
        for (const run of O.runs) buf.copy(ob, w + run.dst, r + run.src, r + run.src + run.len);
        w += O.stride; kept++;
      }
      if (w) { await out.write(ob, 0, w, pos); pos += w; }
      if (onP) onP((first + n) / h.count);
    }
  } finally { await out.close(); }
  if (kept !== P.total) { await fs.rm(part, { force: true }); throw new Error(`Thinning kept ${kept} splats where it planned ${P.total}.`); }
  await fs.rename(part, outPath);
  return { count: kept, bytes: pos };
}

// Progress over several passes: steps(onProgress, parts) gives stage(weight), and each stage reports its own 0..1.
const steps = (onProgress, parts) => {
  let done = 0;
  return (w = 1) => {
    let over = false;
    return (p) => { if (over) return; if (onProgress) onProgress(Math.min(1, (done + w * Math.min(1, p)) / parts)); if (p >= 1) { over = true; done += w; } };
  };
};

// ---------- thin ----------
// keep: the most splats the copy may have. sh: 'keep' or 'drop' (drop the f_rest_* bands: flat colour, a third the size).
export async function thinPly(inPath, outPath, { keep, sh = 'keep', seed = 1, onProgress } = {}, _sv) {
  const t0 = Date.now(), fh = await fs.open(inPath, 'r');
  try {
    const h = await readPlyHeader(fh);
    const K = Math.max(0, Math.min(h.count, Math.floor(Number.isFinite(keep) ? keep : h.count)));
    const st = steps(onProgress, _sv ? 2 : 3);
    const sv = _sv || await survey(fh, h, st());
    const P = await plan(fh, h, sv, K, seed, st());
    const r = await writeThin(fh, h, P, outPath, sh, st());
    return { count: r.count, bytes: r.bytes, ms: Date.now() - t0 };
  } finally { await fh.close(); }
}

// ---------- detail levels ----------
// lod0.ply, lod1.ply, ... at the given fractions of the scan's splats. The survey is made once for all of them.
export async function makeLods(inPath, outDir, { levels = [1, 0.25, 0.0625], sh = 'keep', seed = 1, onProgress } = {}) {
  const fh = await fs.open(inPath, 'r');
  let h, sv;
  const total = 1 + levels.length * 2, st = steps(onProgress, total);
  try { h = await readPlyHeader(fh); sv = await survey(fh, h, st()); } finally { await fh.close(); }
  await fs.mkdir(outDir, { recursive: true }); // only once the input is known to be good
  const out = [];
  for (let l = 0; l < levels.length; l++) {
    const file = path.join(outDir, `lod${l}.ply`), keep = Math.round(h.count * Math.min(1, Math.max(0, levels[l])));
    const r = await thinPly(inPath, file, { keep, sh, seed, onProgress: st(2) }, sv);
    out.push({ file, level: levels[l], ...r });
  }
  return out;
}

// ---------- SPZ ----------
// SPZ version 2, as nianticlabs/spz writes it (load-spz.cc): a gzip stream of a 16-byte header, then each attribute for
// every splat in turn (all positions, then all alphas, colours, scales, rotations, SH):
//   header    uint32 magic 0x5053474e ('NGSP'), uint32 version 2, uint32 numPoints, uint8 shDegree, uint8 fractionalBits,
//             uint8 flags (1 = antialiased; 0 here), uint8 reserved 0
//   positions 3 x 24-bit signed fixed point per splat (x, y, z), little-endian, value * 2^fractionalBits
//   alphas    1 byte: sigmoid(opacity) * 255
//   colours   3 bytes: f_dc * (0.15 * 255) + 127.5
//   scales    3 bytes: (log scale + 10) * 16
//   rotations 3 bytes: the unit quaternion's x, y, z (PLY rot_1..3) with w made positive, each * 127.5 + 127.5
//   sh        per splat, per coefficient, per colour channel (coefficient-major, unlike the PLY's channel-major f_rest):
//             round(v * 128) + 128, rounded to a step of 8 (5 bits) for band 1 and of 16 (4 bits) for higher bands
// Coordinates are written as the PLY has them, unconverted, as the spz library does when no coordinate system is named.
const u8 = (x) => (x >= 255 ? 255 : x > 0 ? Math.round(x) : 0);
const shQ = (x, bucket) => { let q = Math.round(x * 128) + 128; q = Math.floor((q + bucket / 2) / bucket) * bucket; return q < 0 ? 0 : q > 255 ? 255 : q; };
const shDegreeOf = (rest) => { const dim = Math.floor(rest / 3); return dim >= 15 ? 3 : dim >= 8 ? 2 : dim >= 3 ? 1 : 0; };

export async function toSpz(inPath, outPath, { sh = 0, fractionalBits, onProgress } = {}) {
  const t0 = Date.now(), fh = await fs.open(inPath, 'r'), tmp = outPath + '.parts', part = outPath + '.part';
  const st = steps(onProgress, 3), pBounds = st(), pPack = st(), pZip = st();
  let blocks = [];
  try {
    const h = await readPlyHeader(fh);
    if (!h.isSplat) throw bad('This PLY is not a 3DGS splat scan: it needs opacity, scale_0..2, rot_0..3 and f_dc_0..2.');
    const dimIn = Math.floor(h.shRest / 3), deg = Math.max(0, Math.min(shDegreeOf(h.shRest), Math.floor(Number(sh) || 0))), dim = (deg + 1) ** 2 - 1;
    // 12 fractional bits (the library's default) unless the scan reaches past +-2048: then fewer, so nothing wraps around
    let bits = Number.isInteger(fractionalBits) ? fractionalBits : 12;
    if (!Number.isInteger(fractionalBits)) {
      const sv = await survey(fh, h, pBounds);
      while (bits > 0 && sv.maxAbs * (1 << bits) > 0x7fffff) bits--;
    }
    pBounds(1);
    const scale = 1 << bits, R = {}; for (const n of ['x', 'y', 'z', 'opacity', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']) R[n] = field(h, n);
    const rest = []; for (let j = 0; j < dim; j++) for (let c = 0; c < 3; c++) rest.push(field(h, `f_rest_${c * dimIn + j}`));
    // Each attribute block goes to a file of its own as the PLY is read once; they are joined into the gzip stream after.
    await fs.rm(tmp, { recursive: true, force: true }); await fs.mkdir(tmp, { recursive: true });
    const per = [9, 1, 3, 3, 3, dim * 3], names = ['pos', 'alpha', 'color', 'scale', 'rot', 'sh'];
    blocks = await Promise.all(names.map(async (nm, b) => ({ file: path.join(tmp, nm), per: per[b], fh: await fs.open(path.join(tmp, nm), 'w'), pos: 0 })));
    const fx = (v) => { let q = Math.round((Number.isFinite(v) ? v : 0) * scale); if (q > 0x7fffff) q = 0x7fffff; if (q < -0x800000) q = -0x800000; return q; };
    for await (const { dv, n, first } of slices(fh, h)) {
      const B = blocks.map((b) => Buffer.allocUnsafe(n * b.per)), [P, A, C, S, Q, H] = B;
      for (let j = 0; j < n; j++) {
        const r = j * h.stride;
        for (let a = 0; a < 3; a++) { const q = fx(R['xyz'[a]](dv, r)), o = j * 9 + a * 3; P[o] = q & 0xff; P[o + 1] = (q >> 8) & 0xff; P[o + 2] = (q >> 16) & 0xff; }
        const op = R.opacity(dv, r); A[j] = u8((1 / (1 + Math.exp(-op))) * 255);
        for (let c = 0; c < 3; c++) { C[j * 3 + c] = u8(R[`f_dc_${c}`](dv, r) * (0.15 * 255) + 127.5); S[j * 3 + c] = u8((R[`scale_${c}`](dv, r) + 10) * 16); }
        let w = R.rot_0(dv, r), x = R.rot_1(dv, r), y = R.rot_2(dv, r), z = R.rot_3(dv, r);
        const len = Math.hypot(w, x, y, z);
        if (!(len > 0) || !Number.isFinite(len)) { w = 1; x = y = z = 0; } else { const k = (w < 0 ? -1 : 1) / len; x *= k; y *= k; z *= k; }
        Q[j * 3] = u8(x * 127.5 + 127.5); Q[j * 3 + 1] = u8(y * 127.5 + 127.5); Q[j * 3 + 2] = u8(z * 127.5 + 127.5);
        for (let k = 0; k < rest.length; k++) H[j * rest.length + k] = shQ(rest[k](dv, r), k < 9 ? 8 : 16); // band 1 is the first 3 coefficients x 3 channels
      }
      for (let b = 0; b < blocks.length; b++) if (B[b].length) { await blocks[b].fh.write(B[b], 0, B[b].length, blocks[b].pos); blocks[b].pos += B[b].length; }
      pPack((first + n) / h.count);
    }
    pPack(1);
    for (const b of blocks) { await b.fh.close(); b.fh = null; }
    const head = Buffer.alloc(16);
    head.writeUInt32LE(0x5053474e, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(h.count, 8); head[12] = deg; head[13] = bits; head[14] = 0; head[15] = 0;
    const raw = 16 + h.count * per.reduce((a, b) => a + b, 0);
    let sent = 0;
    await pipeline(async function* () {
      yield head;
      for (const b of blocks) for await (const c of createReadStream(b.file, { highWaterMark: 1 << 20 })) { sent += c.length; pZip(Math.min(0.999, sent / Math.max(1, raw - 16))); yield c; }
    }, createGzip({ level: 6 }), createWriteStream(part));
    pZip(1);
    await fs.rename(part, outPath);
    return { count: h.count, shDegree: deg, fractionalBits: bits, bytes: (await fs.stat(outPath)).size, rawBytes: raw, ms: Date.now() - t0 };
  } catch (err) { await fs.rm(part, { force: true }).catch(() => {}); throw err; }
  finally {
    for (const b of blocks) if (b.fh) await b.fh.close().catch(() => {});
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    await fh.close();
  }
}

// ---------- one entry point for a job runner ----------
// kind 'thin': { keep } or { fraction }, sh -> outDir/thin.ply. kind 'lods': { levels, sh } -> outDir/lod<n>.ply.
// kind 'spz': { sh } -> outDir/scan.spz. onProgress(fraction 0..1). Returns { kind, files: [{ file, count, bytes }], ms }.
export async function convert(inPath, outDir, opts = {}, onProgress) {
  const t0 = Date.now(), { kind } = opts, p = (f) => { if (onProgress) onProgress(f); };
  await fs.mkdir(outDir, { recursive: true });
  let files;
  if (kind === 'thin') {
    let keep = opts.keep;
    if (!Number.isFinite(keep) && Number.isFinite(opts.fraction)) keep = Math.round((await readPlyHeader(inPath)).count * opts.fraction);
    if (!Number.isFinite(keep) || keep < 0) throw bad('Thinning needs keep (a splat count) or fraction (0 to 1).');
    const file = path.join(outDir, opts.name || 'thin.ply');
    files = [{ file, ...(await thinPly(inPath, file, { keep, sh: opts.sh, seed: opts.seed, onProgress: p })) }];
  } else if (kind === 'lods') {
    files = await makeLods(inPath, outDir, { levels: opts.levels, sh: opts.sh, seed: opts.seed, onProgress: p });
  } else if (kind === 'spz') {
    const file = path.join(outDir, opts.name || 'scan.spz');
    files = [{ file, ...(await toSpz(inPath, file, { sh: opts.sh, fractionalBits: opts.fractionalBits, onProgress: p })) }];
  } else throw bad(`No conversion called ${kind}. Use thin, lods or spz.`);
  p(1);
  return { kind, files, ms: Date.now() - t0 };
}
