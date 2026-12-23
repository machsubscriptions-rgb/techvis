// ProjectRepository and ProjectStorageService, kept on this machine's disk. LOCAL DEVELOPMENT IMPLEMENTATION: the same
// interface a cloud deployment provides over a database and object storage (see docs/ARCHITECTURE.md). Not a cloud service.
//
// Layout under the data folder:
//   projects/<id>/head.json            { id, rev, updated, name, scans, shots, bytes }
//   projects/<id>/rev-00000001.json    one file a revision, the project as saved
//   meta.json                          small values (the last project opened)
// Every write goes to a temporary file first and is renamed into place, so a crash never leaves half a file. Saves to one
// project are taken one at a time (a queue per project), and a save whose base is not the newest revision is refused.
import fs from 'fs/promises';
import path from "path";
import crypto from "crypto";

export const KEEP = 20;
const pad = (n) => String(n).padStart(8, '0');
// Lower case, no dots: on Windows "P1", "p1" and "p1." are one folder, and two names for one project would each get their
// own write queue. The app makes ids like p-mxr1gclt-dvt9hly.
const safeId = (id) => typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,119}$/.test(id);

export async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}
// What a project's head says of it: enough to list it, and the assets it names (scans, and 3D models on a server).
export const headOf = (id, rev, updated, data, json) => ({ id, rev, updated, name: data.name, scans: (data.scans || []).map((s) => s.file), assets: [...(data.scans || []).map((s) => s.asset), ...(data.props || []).filter((p) => p && p.kind === 'model' && p.p).map((p) => p.p.sha)].filter(Boolean), shots: (data.shots || []).length, bytes: json.length });
const readJson = async (file) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };

export function createProjectRepository(dataDir) {
  const root = path.join(dataDir, 'projects'), metaFile = path.join(dataDir, 'meta.json');
  const queues = new Map(); // id -> the promise of the last write, so writes to one project run in turn
  const serial = (id, fn) => { const p = (queues.get(id) || Promise.resolve()).then(fn, fn); queues.set(id, p.catch(() => {})); return p; };
  const dir = (id) => { if (!safeId(id)) throw Object.assign(new Error('Not a project id.'), { status: 400 }); return path.join(root, id); };
  return {
    kind: 'local-disk',
    async list() {
      let ids = [];
      try { ids = await fs.readdir(root); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      const heads = (await Promise.all(ids.filter(safeId).map((id) => readJson(path.join(root, id, 'head.json'))))).filter(Boolean);
      return heads.sort((a, b) => b.updated - a.updated);
    },
    async load(id, rev) {
      const head = await readJson(path.join(dir(id), 'head.json')); if (!head) return null;
      const r = rev ? +rev : head.rev, data = await readJson(path.join(dir(id), `rev-${pad(r)}.json`));
      return data ? { id, rev: r, head: head.rev, updated: head.updated, data } : null;
    },
    save(id, baseRev, data) {
      return serial(id, async () => {
        if (!data || data.app !== 'techvis') throw Object.assign(new Error('Not a TechVis project.'), { status: 400 });
        const d = dir(id), head = await readJson(path.join(d, 'head.json'));
        if (head && head.rev !== baseRev) return { ok: false, conflict: true, rev: head.rev };
        if (!head && baseRev > 0) return { ok: false, conflict: true, rev: 0 }; // deleted meanwhile: an older window does not bring it back
        const rev = (head ? head.rev : 0) + 1, now = Date.now(), json = JSON.stringify(data);
        await writeAtomic(path.join(d, `rev-${pad(rev)}.json`), json);
        await writeAtomic(path.join(d, 'head.json'), JSON.stringify(headOf(id, rev, now, data, json)));
        if (rev > KEEP) await fs.rm(path.join(d, `rev-${pad(rev - KEEP)}.json`), { force: true });
        return { ok: true, rev, updated: now };
      });
    },
    async history(id) {
      const d = dir(id); let names = [];
      try { names = await fs.readdir(d); } catch { return []; }
      const revs = names.map((n) => /^rev-(\d{8})\.json$/.exec(n)).filter(Boolean).map((m) => +m[1]).sort((a, b) => b - a);
      const out = [];
      for (const rev of revs) { const st = await fs.stat(path.join(d, `rev-${pad(rev)}.json`)); const j = await readJson(path.join(d, `rev-${pad(rev)}.json`)); out.push({ rev, updated: st.mtimeMs, name: j && j.name }); }
      return out;
    },
    remove(id) { return serial(id, () => fs.rm(dir(id), { recursive: true, force: true })); },
    async getMeta(k) { const m = (await readJson(metaFile)) || {}; return k in m ? m[k] : null; },
    async allMeta() { return (await readJson(metaFile)) || {}; },
    // A restore (services/backup.mjs): a project's revisions as they were, their numbers and times kept. Only into a
    // store that does not have the project.
    putRevisions(id, revs) {
      return serial(id, async () => {
        const d = dir(id);
        if (await readJson(path.join(d, 'head.json'))) throw Object.assign(new Error(`${id} is here already.`), { status: 409 });
        const rs = [...revs].sort((a, b) => a.rev - b.rev); if (!rs.length) return;
        for (const r of rs) { const f = path.join(d, `rev-${pad(r.rev)}.json`); await writeAtomic(f, JSON.stringify(r.data)); await fs.utimes(f, r.updated / 1000, r.updated / 1000); } // history reads a revision's time from its file
        const last = rs[rs.length - 1];
        await writeAtomic(path.join(d, 'head.json'), JSON.stringify(headOf(id, last.rev, last.updated, last.data, JSON.stringify(last.data))));
      });
    },
    setMeta(k, v) { return serial('#meta', async () => { const m = (await readJson(metaFile)) || {}; m[k] = v; await writeAtomic(metaFile, JSON.stringify(m)); }); },
  };
}
