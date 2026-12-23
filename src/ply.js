// PLY inspection and a streaming rewriter. Large scans (multi-GB) never sit in memory whole:
// the file is read in slices, optionally thinned (drop SH bands, keep every Nth splat) and
// handed to the decoder chunk by chunk.
const TYPE_SIZE = {
  char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2,
  int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8,
};

export async function inspectPly(file) {
  const head = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  if (!text.startsWith('ply')) return null;
  const idx = text.indexOf('end_header');
  if (idx < 0) return null;
  const dataStart = text.indexOf('\n', idx) + 1;
  const lines = text.slice(0, idx).split(/\r?\n/);
  const info = { dataStart, format: '', comments: [], elements: [], simple: false };
  let cur = null;
  for (const line of lines) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'format') info.format = p[1];
    else if (p[0] === 'comment') info.comments.push(line.trim().slice(8));
    else if (p[0] === 'element') { cur = { name: p[1], count: Number(p[2]), props: [], hasList: false }; info.elements.push(cur); }
    else if (p[0] === 'property' && cur) {
      if (p[1] === 'list') cur.hasList = true;
      else cur.props.push({ type: p[1], name: p[2], size: TYPE_SIZE[p[1]] || 0 });
    }
  }
  const v = info.elements[0];
  if (!v || v.name !== 'vertex') return info; // e.g. compressed PLY, pass through untouched
  let off = 0;
  for (const pr of v.props) { pr.offset = off; off += pr.size; }
  v.recSize = off;
  info.count = v.count;
  info.vertex = v;
  const has = (n) => v.props.some((p) => p.name === n);
  info.isSplat = has('scale_0') && has('rot_0') && has('opacity');
  info.shRest = v.props.filter((p) => /^f_rest_/.test(p.name)).length;
  info.simple = info.format === 'binary_little_endian' && !v.hasList && v.props.every((p) => p.size > 0) && has('x') && has('y') && has('z');
  const c = {};
  for (const cm of info.comments) { const m = cm.match(/^(\w+)\s+(-?[\d.eE+-]+)$/); if (m) c[m[1]] = Number(m[2]); }
  if (['minx', 'miny', 'minz', 'maxx', 'maxy', 'maxz'].every((k) => Number.isFinite(c[k]))) {
    info.bounds = { min: [c.minx, c.miny, c.minz], max: [c.maxx, c.maxy, c.maxz] };
  }
  info.source = (info.comments.find((s) => /^source\s/.test(s)) || '').slice(7).trim();
  return info;
}

// Guess which way is up. XGrids / survey exports are Z-up; classic 3DGS training output is Y-down.
export function guessUp(info) {
  if (!info) return 'ydown';
  if (knownUp(info)) return 'zup';
  return 'ydown';
}
// The header says for certain: XGrids and survey exports carry their maker or their bounds.
export const knownUp = (info) => !!info && (/portalcam|xgrids|lixel|lcc/i.test(info.source || '') || !!info.bounds);
// The six ways a scan can stand. The viewer turns each one so that its up becomes the app's up.
export const UPS = ['ydown', 'zup', 'yup', 'zdown', 'xup', 'xdown'];
// Which way is up, from the shape of the scan: the floor is the biggest flat layer, and it is at the bottom.
// Each way up is scored by the densest thin layer in the lowest third of the scan along that way. The header's own
// guess (standard 3DGS output is Y down) wins unless the shape clearly says otherwise, and sideways X is the least
// likely. samples: x, y, z in the file's own space. Returns all six, the likeliest first, for "Turn it" to go through.
export function rankUp(samples, prior = 'ydown') {
  const n = samples ? Math.floor(samples.length / 3) : 0, order = [prior, ...UPS.filter((u) => u !== prior)];
  if (n < 500) return order;
  const step = Math.max(1, Math.floor(n / 200000)), m = Math.floor(n / step), vals = [], lo = [], hi = [];
  for (let a = 0; a < 3; a++) {
    const v = new Float32Array(m); for (let i = 0; i < m; i++) v[i] = samples[i * step * 3 + a];
    const s = Float32Array.from(v).sort(); vals[a] = v; lo[a] = s[Math.floor(m * 0.01)]; hi[a] = s[Math.floor(m * 0.99)];
  }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!(span > 0)) return order;
  const bw = span / 160, score = {}; // one bin size for every axis, so a floor and a wall are measured alike
  for (let a = 0; a < 3; a++) {
    const nb = Math.max(4, Math.ceil((hi[a] - lo[a]) / bw) + 1), bins = new Uint32Array(nb);
    for (const x of vals[a]) if (x >= lo[a] && x <= hi[a]) bins[Math.min(nb - 1, Math.floor((x - lo[a]) / bw))]++;
    const third = Math.max(2, Math.ceil(nb * 0.34));
    const peak = (from, to) => { let best = 0; for (let b = from; b < to - 1; b++) best = Math.max(best, bins[b] + bins[b + 1]); return best / m; };
    score['xyz'[a] + 'up'] = peak(0, third); score['xyz'[a] + 'down'] = peak(nb - third, nb);
  }
  const w = (u) => score[u] * (u === prior ? 1.4 : 1) * (u[0] === 'x' ? 0.75 : 1);
  return order.slice().sort((a, b) => w(b) - w(a));
}

// sh: 'full' keeps every band, 'light' keeps band 1 only (most of the sheen for a third of the
// memory), 'off' keeps flat colour.
export function makePlyStream(file, info, { sh = 'full', stride = 1, onProgress, onSample } = {}) {
  const v = info.vertex;
  const recIn = v.recSize;
  const perCh = info.shRest / 3;
  const keepPer = sh === 'full' ? perCh : sh === 'light' ? Math.min(3, perCh) : 0;
  const rename = new Map();
  const keep = v.props.filter((p) => {
    if (/^n[xyz]$/.test(p.name)) return false;
    const m = p.name.match(/^f_rest_(\d+)$/);
    if (!m) return true;
    const i = Number(m[1]), ch = Math.floor(i / perCh), k = i % perCh;
    if (k >= keepPer) return false;
    rename.set(p.name, `f_rest_${ch * keepPer + k}`);
    return true;
  });
  const rewrite = keep.length !== v.props.length || stride > 1;
  // contiguous byte runs to copy per record
  const runs = [];
  let outOff = 0;
  const outProps = [];
  for (const p of keep) {
    const last = runs[runs.length - 1];
    if (last && last.src + last.len === p.offset) last.len += p.size;
    else runs.push({ src: p.offset, dst: outOff, len: p.size });
    outProps.push({ ...p, offset: outOff });
    outOff += p.size;
  }
  const recOut = rewrite ? outOff : recIn;
  const nOut = Math.ceil(v.count / stride);
  const header = rewrite
    ? `ply\nformat binary_little_endian 1.0\nelement vertex ${nOut}\n${keep.map((p) => `property ${p.type} ${rename.get(p.name) || p.name}`).join('\n')}\nend_header\n`
    : null;
  const headerBytes = rewrite ? new TextEncoder().encode(header) : null;
  const length = rewrite ? headerBytes.length + nOut * recOut : info.dataStart + v.count * recIn;
  const xOff = v.props.find((p) => p.name === 'x').offset;
  const yOff = v.props.find((p) => p.name === 'y').offset;
  const zOff = v.props.find((p) => p.name === 'z').offset;
  const scaleOffs = outProps.filter((p) => /^scale_[012]$/.test(p.name) && p.size === 4).map((p) => p.offset);
  const grow = stride > 1 ? Math.log(stride) / 3 : 0; // thicken kept splats so thinned scans stay solid
  const wordCopy = rewrite && recIn % 4 === 0 && runs.every((r) => r.src % 4 === 0 && r.len % 4 === 0 && r.dst % 4 === 0);
  const REC_PER_CHUNK = Math.max(1, Math.floor((24 * 1024 * 1024) / recIn));
  let rec = 0; // next input record index
  let sentHeader = false;
  const sampleEvery = Math.max(1, Math.floor(v.count / 800000));

  const stream = new ReadableStream({
    async pull(controller) {
      if (!sentHeader) {
        sentHeader = true;
        if (rewrite) controller.enqueue(headerBytes);
        else controller.enqueue(new Uint8Array(await file.slice(0, info.dataStart).arrayBuffer()));
        return;
      }
      if (rec >= v.count) { controller.close(); return; }
      const n = Math.min(REC_PER_CHUNK, v.count - rec);
      const a = info.dataStart + rec * recIn;
      const buf = await file.slice(a, a + n * recIn).arrayBuffer();
      const dv = new DataView(buf);
      if (onSample) {
        let first = Math.ceil(rec / sampleEvery) * sampleEvery - rec;
        for (let i = first; i < n; i += sampleEvery) {
          const o = i * recIn;
          onSample(dv.getFloat32(o + xOff, true), dv.getFloat32(o + yOff, true), dv.getFloat32(o + zOff, true));
        }
      }
      if (!rewrite) {
        controller.enqueue(new Uint8Array(buf));
      } else {
        let first = (stride - (rec % stride)) % stride;
        const m = first < n ? Math.ceil((n - first) / stride) : 0;
        const out = new Uint8Array(m * recOut);
        if (wordCopy) {
          const src = new Uint32Array(buf, 0, (n * recIn) >> 2);
          const dst = new Uint32Array(out.buffer);
          const wi = recIn >> 2, wo = recOut >> 2;
          for (let k = 0; k < m; k++) {
            const sb = (first + k * stride) * wi, db = k * wo;
            for (let r = 0; r < runs.length; r++) {
              const run = runs[r];
              const s0 = sb + (run.src >> 2), d0 = db + (run.dst >> 2), L = run.len >> 2;
              for (let j = 0; j < L; j++) dst[d0 + j] = src[s0 + j];
            }
          }
        } else {
          const src = new Uint8Array(buf);
          for (let k = 0; k < m; k++) {
            const sb = (first + k * stride) * recIn, db = k * recOut;
            for (const run of runs) out.set(src.subarray(sb + run.src, sb + run.src + run.len), db + run.dst);
          }
        }
        if (grow && scaleOffs.length) {
          const odv = new DataView(out.buffer);
          for (let k = 0; k < m; k++) for (const so of scaleOffs) {
            const o = k * recOut + so;
            odv.setFloat32(o, odv.getFloat32(o, true) + grow, true);
          }
        }
        controller.enqueue(out);
      }
      rec += n;
      if (onProgress) onProgress(rec / v.count);
    },
  }, { highWaterMark: 1 });
  return { stream, length, count: nOut };
}
