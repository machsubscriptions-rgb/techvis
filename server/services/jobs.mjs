// JobQueueService and ExportService. LOCAL DEVELOPMENT IMPLEMENTATION: jobs run one at a time in this process and are
// written to disk so their state survives a restart (a job that was running is marked failed, never silently lost). A
// cloud deployment puts the same jobs on a queue served by GPU workers.
//
// export-video: the project's cut, made frame by frame as the app's own Export does, by the app in the server's browser
// (RenderService.openApp), with the scans loaded from the server's copies. The MP4 is kept as the job's result.
// render-still: one shot's frame at full size (3840 pixels on its longer side, the app's Save frame), drawn by the app in
// the server's browser: on the server's graphics card where it has one, so a light laptop or a phone gets a sharp still.
// convert-scan: a PLY scan on the server made lighter (thin: a share of its splats), into levels of detail (lods), or
// into SPZ (a much smaller file), by services/convert.mjs. Each file it makes becomes a scan on the server of its own.
import fs from 'fs/promises';
import { createReadStream, createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { convert } from './convert.mjs';
import crypto from 'crypto';
import path from 'path';
import { writeAtomic } from './projects.mjs';

// signIn(job) → { cookie, end } when the server has accounts: the job's page is signed in as the person who asked.
// assets, noteAsset(job, meta): for convert-scan, the asset store and (with accounts) the note that the person's team has the new scan.
const sha256File = (f) => new Promise((res, rej) => { const h = crypto.createHash('sha256'); createReadStream(f).on('data', (c) => h.update(c)).on('end', () => res(h.digest('hex'))).on('error', rej); });
export const CONVERT_KINDS = ['thin', 'lods', 'spz'];
export function createJobQueue({ dataDir, render, assets = null, noteAsset = null, log = console.log, signIn = null }) {
  const J = path.join(dataDir, 'jobs'), jobs = new Map(), queue = [];
  let running = null;
  const save = (j) => writeAtomic(path.join(J, `${j.id}.json`), JSON.stringify(j));
  const ready = (async () => {
    await fs.mkdir(J, { recursive: true });
    for (const n of await fs.readdir(J)) if (n.endsWith('.json')) {
      try { const j = JSON.parse(await fs.readFile(path.join(J, n), 'utf8')); if (j.state === 'running' || j.state === 'queued') { j.state = 'failed'; j.error = 'The server stopped while this job was waiting or running. Start it again.'; await save(j); } jobs.set(j.id, j); } catch { /* skip */ }
    }
  })();
  const runners = {
    async 'export-video'(j, progress) {
      const who = signIn ? await signIn(j) : null;
      let app;
      try { app = await render.openApp({ project: j.project, w: 1600, h: 900, cookie: who && who.cookie }); }
      catch (e) { if (who) await who.end(); throw e; }
      let tick = null;
      try {
        await render.scansReady(app.page);
        const st = await app.page.evaluate(() => { const T = window.__techvis; return { pid: T.store.pid, scans: T.A.S.scans.length, loaded: T.VW.RT.size, shots: T.cutShots().length }; });
        if (st.pid !== j.project) throw new Error('The project could not be opened on the server.');
        if (!st.loaded) throw new Error('None of the project\'s scans is on the server. Open the project in a browser that has the scan, with the server, so it is uploaded.');
        if (!st.shots) throw new Error('The project has no shots in its cut.');
        if (j.size) await app.page.evaluate((s) => { window.__techvis.A.S.cut.size = s; }, j.size);
        tick = setInterval(() => app.page.evaluate(() => window.__techvis.A.U.recProgress || 0).then(progress, () => {}), 1000);
        const dl = app.page.waitForEvent('download', { timeout: 4 * 3600e3 });
        dl.catch(() => {}); // no download when the export fails: that is reported below, it must not end the server
        const ok = await app.page.evaluate(async () => !!(await window.__techvis.exportCut()));
        if (!ok) throw new Error('The export did not finish. The page said: ' + (await app.page.evaluate(() => document.querySelector('#toast').textContent)));
        const d = await dl, out = path.join(J, `${j.id}.mp4`);
        await d.saveAs(out);
        const size = (await fs.stat(out)).size;
        return { file: `${j.id}.mp4`, size, name: d.suggestedFilename(), gl: app.gl };
      } finally { clearInterval(tick); await app.ctx.close().catch(() => {}); if (who) await who.end().catch(() => {}); }
    },
    async 'render-still'(j, progress) {
      const who = signIn ? await signIn(j) : null;
      let app;
      try { app = await render.openApp({ project: j.project, w: 1600, h: 900, cookie: who && who.cookie }); }
      catch (e) { if (who) await who.end(); throw e; }
      try {
        await render.scansReady(app.page);
        progress(0.4);
        const st = await app.page.evaluate((id) => { const T = window.__techvis; return { pid: T.store.pid, loaded: T.VW.RT.size, shot: T.A.S.shots.some((s) => s.id === id) }; }, j.shot);
        if (st.pid !== j.project) throw new Error('The project could not be opened on the server.');
        if (!st.loaded) throw new Error('None of the project\'s scans is on the server.');
        if (!st.shot) throw new Error('The project has no such shot.');
        await app.page.evaluate(({ id, t }) => { const T = window.__techvis; T.enterLook(id); T.A.U.t = t; }, { id: j.shot, t: j.t });
        await app.page.waitForTimeout(1500);
        progress(0.6);
        const dl = app.page.waitForEvent('download', { timeout: 20 * 60e3 }); dl.catch(() => {});
        await app.page.evaluate(() => window.__techvis.saveFramePng());
        const d = await Promise.race([dl, new Promise((r) => setTimeout(() => r(null), 15000))]);
        if (!d) throw new Error('The frame was not drawn. The page said: ' + (await app.page.evaluate(() => document.querySelector('#toast').textContent)));
        const out = path.join(J, `${j.id}.png`);
        await d.saveAs(out);
        return { file: `${j.id}.png`, size: (await fs.stat(out)).size, name: d.suggestedFilename(), type: 'image/png', gl: app.gl };
      } finally { await app.ctx.close().catch(() => {}); if (who) await who.end().catch(() => {}); }
    },
    async 'convert-scan'(j, progress) {
      const src = assets && await assets.info(j.asset);
      if (!src) throw new Error('The scan is not on the server.');
      if (!/\.ply$/i.test(src.name)) throw new Error('Only a PLY scan can be converted.');
      const work = path.join(J, j.id), base = src.name.replace(/\.ply$/i, '');
      await fs.mkdir(work, { recursive: true });
      try {
        const input = path.join(work, 'in.ply');
        const st = await assets.stream(j.asset); if (!st) throw new Error('The scan\'s bytes are not on the server.');
        await pipeline(st, createWriteStream(input));
        progress(0.03);
        const name = j.kind === 'thin' ? `${base} ${Math.round(j.fraction * 100)}%.ply` : j.kind === 'spz' ? `${base}.spz` : undefined;
        const r = await convert(input, path.join(work, 'out'), { kind: j.kind, fraction: j.fraction, sh: j.sh, name }, (f) => progress(0.03 + f * 0.9));
        const made = [];
        for (const f of r.files) {
          const sha = await sha256File(f.file), size = (await fs.stat(f.file)).size, nm = j.kind === 'lods' ? `${base} ${path.basename(f.file)}` : path.basename(f.file);
          await assets.adopt({ sha256: sha, name: nm, size, fp: null, created: Date.now(), from: src.sha256 }, f.file);
          const m = await assets.info(sha);
          if (noteAsset) await noteAsset(j, m);
          made.push({ sha256: m.sha256, name: m.name, size: m.size, count: f.count });
        }
        progress(1);
        return { kind: r.kind, ms: r.ms, from: { sha256: src.sha256, name: src.name, size: src.size }, assets: made };
      } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
    },
  };
  // The queue never stops on a failure of its own (a full disk, a locked file): the job is marked failed and the next one runs.
  function pump() { run().catch((err) => { log('job queue:', err && err.message); running = null; setTimeout(pump, 1000); }); }
  async function run() {
    if (running || !queue.length) return;
    const j = queue.shift(); running = j;
    j.state = "running"; j.started = Date.now(); await save(j).catch(() => {});
    log(`job ${j.id} (${j.type}) started`);
    try {
      j.result = await runners[j.type](j, (p) => { j.progress = Math.round(p * 1000) / 10; });
      j.state = 'done'; j.progress = 100;
    } catch (err) { j.state = 'failed'; j.error = String(err && err.message || err); }
    j.finished = Date.now(); await save(j).catch((err) => log(`job ${j.id} could not be written: ${err.message}`));
    log(`job ${j.id} ${j.state}${j.error ? ': ' + j.error : ''}`);
    running = null; pump();
  }
  return {
    ready,
    async add({ type, project, size, asset, kind, fraction, sh, shot, t, user = null }) {
      await ready;
      if (!runners[type]) throw Object.assign(new Error(`No job called ${type}.`), { status: 400 });
      const bad = (m) => Object.assign(new Error(m), { status: 400 });
      let j;
      if (type === 'convert-scan') {
        if (!assets) throw Object.assign(new Error('This server keeps no scans.'), { status: 501 });
        if (typeof asset !== 'string' || !/^[0-9a-f]{64}$/.test(asset)) throw bad('Which scan? Give its asset id.');
        if (!CONVERT_KINDS.includes(kind)) throw bad('Convert it how? thin, lods or spz.');
        if (kind === 'thin' && !(fraction > 0 && fraction < 1)) throw bad('Thin to what share of the splats? A fraction between 0 and 1.');
        const shOk = sh === 'keep' || (Number.isInteger(sh) && sh >= 0 && sh <= 3);
        j = { type, asset, kind, fraction: kind === 'thin' ? Math.round(fraction * 1000) / 1000 : null, sh: shOk ? sh : kind === 'spz' ? 0 : 'keep' };
      } else if (type === 'render-still') {
        if (!render.available) throw Object.assign(new Error('Stills on the server need the render service (Playwright and Chrome).'), { status: 501 });
        if (typeof project !== 'string' || typeof shot !== 'string' || !/^[\w.-]{1,80}$/.test(shot)) throw bad('Which project and which shot?');
        j = { type, project, shot, t: Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0 };
      } else {
        if (!render.available) throw Object.assign(new Error('Exports on the server need the render service (Playwright and Chrome).'), { status: 501 });
        j = { type, project, size: size === 720 ? 720 : size === 1080 ? 1080 : null };
      }
      j = { id: 'j-' + crypto.randomBytes(8).toString('hex'), ...j, state: 'queued', progress: 0, created: Date.now(), user };
      jobs.set(j.id, j); queue.push(j); await save(j); pump();
      return j;
    },
    get: (id) => jobs.get(id) || null,
    list: (user) => [...jobs.values()].filter((j) => !user || j.user === user).sort((a, b) => b.created - a.created).slice(0, 50),
    resultFile: (j) => (j && j.result && j.result.file ? path.join(J, j.result.file) : null),
  };
}
