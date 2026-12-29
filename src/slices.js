// The scan's big hand-overs, a slice at a time.
//
// To draw a scan its splats are sorted from back to front. Each sort takes millions of numbers off the graphics card (how
// far away each splat is) and puts millions back (the order to draw them in); so does each new choice of detail. Done in
// one go, as Spark does, the page stands still for as long as each copy takes: a small jolt a few times a second on a
// desktop computer, a big one on a laptop. Here every copy is cut into slices and each frame does only as many as fit in a
// couple of milliseconds. The picture goes on using the old order until the new one is all there.
//
// Spark's own steps are kept as they are (driveSort, readbackDepth and updateLodIndices of Spark 2.4.0); only the copies differ.
import * as THREE from 'three';

const W = 2048, ROW = 4096; // splats in a row of what is read back; numbers in a row of the order (four to a pixel)
const PER = ROW * 4;

export function createSlices(renderer, { rush, patience }) { // rush(): no frames to protect, do it all now. patience(): how long a read may wait for the graphics card to be idle, in ms.
  const gl = renderer.getContext(), jobs = [];
  // A job: { step() does one slice and says whether there is more to do; wait() true while it cannot go on; gone() true once
  // nobody needs it any more: it is dropped, and its promise gives false; took(ms): what all of it cost the page }.
  const add = (job) => new Promise((done) => { job.done = done; job.ms = 0; jobs.push(job); if (rush()) run(1e9); else if (document.hidden) setTimeout(() => run(1e9), 0); });
  // Has the graphics card done all it was given? A mark is set behind each picture; a read that comes before the mark is
  // passed makes the page wait for that picture. One that never seems to rest is read from all the same, after a while.
  let mark = null;
  const drawn = () => { if (mark) gl.deleteSync(mark); mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); };
  const idle = () => { if (!mark) return true; if (gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED) return false; gl.deleteSync(mark); mark = null; return true; };
  // kind: 'read' at the start of a frame, 'write' once the picture has gone off. Between two pictures the graphics
  // card has mostly caught up; right after drawing, a read would hold the page for the whole of that picture.
  // Gives the ms it took. budget 1e9: everything, now.
  function run(budget, kind) {
    const t0 = performance.now(), all = budget > 1e6; let used = 0;
    for (const j of jobs.filter((x) => x.gone && x.gone())) { jobs.splice(jobs.indexOf(j), 1); j.done(false); }
    for (;;) {
      const j = jobs.find((x) => (all || !kind || x.kind === kind) && !(x.wait && x.wait()));
      if (!j) { if (all && jobs.length) setTimeout(() => run(1e9), 2); return used; } // what is left is still on its way from the graphics card
      // One that fails (the graphics card was reset) is let go: the next sort asks anew.
      const t = performance.now(); let more = false; try { more = j.step(); } catch (err) { console.warn('Hand-over dropped:', err); } const now = performance.now(); j.ms += now - t; used += now - t; if (now - t > api.worst) api.worst = now - t;
      if (!more) { jobs.splice(jobs.indexOf(j), 1); j.took(j.ms); j.done(true); }
      if (!all && now - t0 + (now - t) * 0.5 > budget) return used;
    }
  }

  // ---- off the graphics card ----
  const packs = new Set(); gl.canvas.addEventListener('webglcontextrestored', () => { for (const p of packs) p.buf = null; });
  function readBack(own, target, pick, out, count) {
    const pack = own.pack;
    const rows = Math.ceil(count / W), bytes = rows * W * 4;
    if (!pack.buf || pack.size < bytes) { if (pack.buf) gl.deleteBuffer(pack.buf); pack.buf = gl.createBuffer(); pack.size = Math.ceil(bytes / 4194304) * 4194304; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack.buf); gl.bufferData(gl.PIXEL_PACK_BUFFER, pack.size, gl.STREAM_READ); }
    else gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack.buf);
    for (let r = 0, l = 0; r < rows; r += W, l++) { const n = Math.min(W, rows - r); renderer.setRenderTarget(target, l); gl.readBuffer(gl.COLOR_ATTACHMENT0 + pick); gl.readPixels(0, 0, W, n, gl.RGBA, gl.UNSIGNED_BYTE, r * W * 4); }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    let at = 0, ready = false; const slice = 1048576, from = performance.now();
    return add({ kind: 'read', gone: own.gone, took: own.took,
      wait() { if (!ready) { ready = !sync || gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED; if (ready && sync) gl.deleteSync(sync); } return !ready || !(rush() || idle() || performance.now() - from > patience()); },
      step() { const n = Math.min(slice, bytes - at); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack.buf); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, at, out, at, n); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); at += n; return at < bytes; } });
  }

  // ---- onto the graphics card ----
  function makeTexture(rows) { // the room for it, with nothing in it yet (1033, 1014: whole numbers, four to a pixel)
    const t = new THREE.DataTexture(null, ROW, rows, 1033, 1014); t.internalFormat = 'RGBA32UI'; t.source.dataReady = false; t.needsUpdate = true; renderer.initTexture(t); return t;
  }
  function upload(own, tex, data, rows) {
    if (!renderer.properties.get(tex).__webglTexture) renderer.initTexture(tex); // the graphics card was reset meanwhile
    let at = 0; const slice = 8; // half a megabyte
    return add({ kind: 'write', gone: own.gone, took: own.took, step() {
      const n = Math.min(slice, rows - at), was = [gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL)];
      renderer.state.activeTexture(gl.TEXTURE0); renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(tex).__webglTexture); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (n > 0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, at, ROW, n, gl.RGBA_INTEGER, gl.UNSIGNED_INT, data, at * PER);
      renderer.state.unbindTexture(); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, was[0]); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, was[1]); at += n; return at < rows; } });
  }

  // A scan was taken away or is loaded anew: its spare textures go too, unless a list is on its way into one (then it goes after).
  const owners = new Set(), forget = (key) => { for (const { staged } of owners) { const st = staged.get(key); staged.delete(key); if (st && !st.busy) st.tex.dispose(); } };
  // took(ms): what each whole hand-over cost the page. gone(): this renderer's work is not needed any more: what is on its way is dropped.
  function attach(spark, { took = () => {}, gone = null } = {}) {
    const staged = new Map(), own = { staged, took, gone, pack: { buf: null, size: 0 } }; owners.add(own); packs.add(own.pack); // staged: a scan's id -> the texture its next list goes into
    let back = null, order = null; // the texture the next order goes into, and the list it is worked out in: both used again and again
    spark.driveSort = async function () {
      if (this.isDisposed || this.sorting || !this.sortDirty || this.latestMappingVersion !== this.current.mappingVersion || this.current.mappingChanged()) return;
      if (this.sortTimeoutId !== undefined) { clearTimeout(this.sortTimeoutId); this.sortTimeoutId = undefined; }
      const t = performance.now(), due = this.lastSortTime ? this.lastSortTime + this.minSortIntervalMs : t;
      if (t < due) { this.sortTimeoutId = setTimeout(() => { this.sortTimeoutId = undefined; this.driveSort().catch((e) => this.dropErrorIfDisposed(e)); }, due - t); return; }
      this.sorting = true; this.sortDirty = false; this.lastSortTime = t;
      try {
        const cur = this.current, { numSplats, maxSplats } = cur; this.sortedCenter.copy(cur.viewOrigin); this.sortedDir.copy(cur.viewDirection);
        const room = Math.max(1, Math.ceil(maxSplats / PER)); this.maxSplats = Math.max(this.maxSplats, room * PER);
        const need = Math.ceil(Math.max(1, maxSplats) / W) * W; if (this.readback32.length < need) this.readback32 = new Uint32Array(need);
        const rb = this.readback32, ord = order && order.length >= this.maxSplats ? order : new Uint32Array(this.maxSplats); order = null;
        if (numSplats > 0) { const keep = this.saveRenderState(renderer); const p = readBack(own, cur.target, cur.extSplats ? 2 : 1, new Uint8Array(rb.buffer), numSplats); this.resetRenderState(renderer, keep); if (!(await p)) { order = ord; this.sortDirty = true; return; } }
        if (this.isDisposed) return;
        if (!this.sortWorker) this.sortWorker = new (this.ensureLodWorker().constructor)();
        const s = await this.sortWorker.call('sortSplats32', { numSplats, readback: rb, ordering: ord }); if (this.isDisposed) return;
        this.readback32 = s.readback; const rows = Math.max(1, Math.ceil(s.activeSplats / PER));
        if (!back || back.image.height < room) { if (back) back.dispose(); back = makeTexture(Math.ceil((this.maxSplats / PER) * 1.1)); }
        const all = await upload(own, back, s.ordering, rows); if (this.isDisposed) return; if (!all) { order = s.ordering; this.sortDirty = true; return; }
        const old = this.orderingTexture; this.orderingTexture = back; back = old && old.isDataTexture && old.source.dataReady === false ? old : null; if (old && !back) old.dispose();
        this.activeSplats = s.activeSplats; order = s.ordering;
        if (this.current.mappingVersion === cur.mappingVersion && this.current.mappingVersion !== this.display.mappingVersion) { this.accumulators.push(this.display); this.display = this.current; }
      } finally { this.sorting = false; }
      this.setDirty(); this.driveSort().catch((e) => this.dropErrorIfDisposed(e));
    };
    // Which splats of a scan to draw, chosen anew: the list goes up in slices before Spark is told of it.
    const instances = spark.updateLodInstances, plain = spark.updateLodIndices;
    spark.updateLodInstances = function (worker, ...rest) {
      const mine = { call: async (name, args, o) => {
        const r = await worker.call(name, args, o); if (name !== 'traverseLodTrees' || !r.keyIndices) return r;
        for (const [key, { indices, numSplats }] of Object.entries(r.keyIndices)) {
          if (!this.lodMeshes.some((x) => x.mesh.uuid === key && !x.mesh.paged)) continue; let st = staged.get(key); if (st) st.ok = false;
          const rows = Math.ceil(indices.length / PER); if (!st || st.tex.image.height < rows) { if (st) st.tex.dispose(); staged.set(key, st = { tex: makeTexture(Math.ceil(rows * 1.1)), ok: false }); }
          st.busy = true; st.ok = await upload(own, st.tex, indices, Math.min(rows, Math.ceil(Math.max(1, numSplats) / PER))); st.busy = false; if (staged.get(key) !== st) st.tex.dispose();
        }
        return r; } };
      return instances.call(this, mine, ...rest);
    };
    spark.updateLodIndices = function (meshes, keys) {
      for (const [key, k] of Object.entries(keys)) {
        const mesh = meshes.get(key), st = staged.get(key); if (gone && gone()) { this.lodDirty = true; continue; } // not needed any more: whoever wants it next asks anew
        if (!st || !st.ok || !mesh || mesh.paged) { plain.call(this, meshes, { [key]: k }); continue; }
        const e = this.lodInstances.get(mesh), old = e && e.texture; staged.delete(key);
        this.lodInstances.set(mesh, { lodId: k.lodId, numSplats: k.numSplats, indices: k.indices, texture: st.tex }); st.tex.image.data = k.indices;
        if (old && old.source.dataReady === false && old.image.height * PER >= k.indices.length) staged.set(key, { tex: old, ok: false }); else if (old) old.dispose();
        mesh.updateMappingVersion();
      }
    };
    return { drop() { owners.delete(own); packs.delete(own.pack); if (own.pack.buf) gl.deleteBuffer(own.pack.buf); own.pack.buf = null; if (back) back.dispose(); back = null; for (const st of staged.values()) st.tex.dispose(); staged.clear(); } }; // when the renderer is put away
  }
  const api = { run, attach, drawn, forget, spares: () => [...owners].reduce((n, o) => n + o.staged.size, 0), busy: () => jobs.some((j) => !j.gone), worst: 0 }; // worst: the longest single slice so far, in ms
  return api;
}
