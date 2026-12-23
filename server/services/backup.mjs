// Backups and restore (Phase 2.6). LOCAL DEVELOPMENT IMPLEMENTATION: a folder on this computer, not an off-site copy.
//
// A backup is a logical copy, in one shape whatever the stores are: a backup of a server on disk restores into
// PostgreSQL, and the other way. That is also how a server moves from one to the other.
//   <backup>/projects.jsonl   one line a revision: { id, rev, updated, data }, every revision each project keeps
//   <backup>/meta.json        small values (each person's last project)
//   <backup>/accounts.json    accounts, teams, members, owners, shares, invitations, team assets, the log (no sessions:
//                             a restore signs everyone out)
//   <backup>/assets/<sha256>  scans and 3D models, with <sha256>.json (left out with scans: false)
//   <backup>/manifest.json    written last: what is in it, with the SHA-256 of every file. A folder without one is not
//                             a backup (it stopped part way) and is never restored.
// Each project is read in one go, so a backup is a moment's copy of each project, not of all of them at one instant.
import fs from 'fs/promises';
import { createReadStream, createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { Transform } from 'stream';
import path from 'path';
import crypto from 'crypto';

const sha256File = (f) => new Promise((res, rej) => { const h = crypto.createHash('sha256'); createReadStream(f).on('data', (c) => h.update(c)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const sha256Of = (s) => crypto.createHash('sha256').update(s).digest('hex');
const stamp = (t = new Date()) => t.toISOString().replace(/[-:.]/g, ''); // 20261217T101500123Z: to the millisecond, so two never share a name

export async function makeBackup({ projects, assets, accountStore }, dir, { scans = true, note = '' } = {}) {
  const t0 = Date.now();
  await fs.mkdir(dir, { recursive: true });
  if ((await fs.readdir(dir)).length) throw Object.assign(new Error(`${dir} is not empty.`), { status: 409 });
  const files = {}, counts = { projects: 0, revisions: 0, assets: 0, assetBytes: 0, users: 0 };
  const put = async (name, text) => { await fs.writeFile(path.join(dir, name), text); files[name] = sha256Of(text); };
  // projects: every revision, oldest first
  const lines = [];
  for (const head of await projects.list()) {
    const revs = (await projects.history(head.id)).map((r) => ({ rev: r.rev, updated: r.updated })).sort((a, b) => a.rev - b.rev);
    let n = 0;
    for (const r of revs) { const p = await projects.load(head.id, r.rev); if (p && p.data) { lines.push(JSON.stringify({ id: head.id, rev: r.rev, updated: r.updated, data: p.data })); n++; } }
    if (n) { counts.projects++; counts.revisions += n; }
  }
  await put('projects.jsonl', lines.join('\n') + (lines.length ? '\n' : ''));
  await put('meta.json', JSON.stringify(projects.allMeta ? await projects.allMeta() : {}));
  if (accountStore) { const a = await accountStore.dump(); counts.users = a.users.length; await put('accounts.json', JSON.stringify(a)); }
  if (scans) {
    await fs.mkdir(path.join(dir, 'assets'));
    for (const m of await assets.list()) {
      const src = await assets.stream(m.sha256); if (!src) continue; // its meta without its bytes: not kept
      const f = path.join(dir, 'assets', m.sha256), h = crypto.createHash('sha256');
      await pipeline(src, new Transform({ transform(c, _e, cb) { h.update(c); cb(null, c); } }), createWriteStream(f));
      if (h.digest('hex') !== m.sha256) throw new Error(`The server's copy of ${m.name} is not what it should be: the backup is stopped.`);
      files[`assets/${m.sha256}`] = m.sha256;
      await put(`assets/${m.sha256}.json`, JSON.stringify(m));
      counts.assets++; counts.assetBytes += m.size || 0;
    }
  }
  const manifest = { format: 'techvis-backup', version: 1, created: Date.now(), ms: Date.now() - t0, note, scans, from: { projects: projects.kind, assets: assets.kind, accounts: accountStore ? accountStore.kind : null }, counts, files };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}

// Every file the manifest names is there and is what it was. Resolves { ok, manifest, problems }.
export async function verifyBackup(dir) {
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')); } catch { return { ok: false, manifest: null, problems: ['There is no manifest.json: this is not a backup, or it stopped part way.'] }; }
  if (manifest.format !== 'techvis-backup') return { ok: false, manifest, problems: ['manifest.json is not a TechVis backup\'s.'] };
  const problems = [];
  for (const [name, want] of Object.entries(manifest.files || {})) {
    const got = await sha256File(path.join(dir, name)).catch(() => null);
    if (got !== want) problems.push(got ? `${name} has changed since the backup.` : `${name} is missing.`);
  }
  return { ok: !problems.length, manifest, problems };
}

// Into stores with nothing in them: a restore never mixes with what a server has. Scans first, then projects, then the
// accounts that own them, so nothing points at what is not there yet.
export async function restoreBackup(dir, { projects, assets, accountStore }, { log = () => {} } = {}) {
  const v = await verifyBackup(dir);
  if (!v.ok) throw Object.assign(new Error(`The backup cannot be restored: ${v.problems.slice(0, 3).join(' ')}`), { status: 400 });
  if ((await projects.list()).length) throw Object.assign(new Error('This server has projects already: a backup is restored into an empty one.'), { status: 409 });
  const has = (n) => Object.prototype.hasOwnProperty.call(v.manifest.files, n);
  if (has('accounts.json') && !accountStore) throw Object.assign(new Error('The backup has accounts: restore it into a server run with --auth=accounts.'), { status: 400 });
  const counts = { assets: 0, projects: 0, revisions: 0, users: 0 };
  if (v.manifest.scans) for (const n of Object.keys(v.manifest.files)) {
    const m = /^assets\/([a-f0-9]{64})\.json$/.exec(n); if (!m) continue;
    const meta = JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'));
    if (await assets.adopt(meta, path.join(dir, 'assets', m[1]))) counts.assets++;
  }
  const by = new Map();
  for (const l of (await fs.readFile(path.join(dir, 'projects.jsonl'), 'utf8')).split('\n')) { if (!l) continue; const r = JSON.parse(l); if (!by.has(r.id)) by.set(r.id, []); by.get(r.id).push(r); }
  for (const [id, revs] of by) { await projects.putRevisions(id, revs); counts.projects++; counts.revisions += revs.length; }
  for (const [k, val] of Object.entries(JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')))) await projects.setMeta(k, val);
  if (has('accounts.json')) { const a = JSON.parse(await fs.readFile(path.join(dir, 'accounts.json'), 'utf8')); await accountStore.restore(a); counts.users = a.users.length; }
  log(`restored ${counts.projects} projects (${counts.revisions} revisions), ${counts.assets} assets, ${counts.users} accounts from ${dir}`);
  return { manifest: v.manifest, counts };
}

// The backups in a folder, newest first; and the oldest beyond keep removed (only folders that are backups).
export async function listBackups(root) {
  let names = []; try { names = await fs.readdir(root); } catch { return []; }
  const out = [];
  for (const n of names) { try { const m = JSON.parse(await fs.readFile(path.join(root, n, 'manifest.json'), 'utf8')); if (m.format === 'techvis-backup') out.push({ name: n, created: m.created, counts: m.counts, scans: m.scans, note: m.note }); } catch { /* not a backup */ } }
  return out.sort((a, b) => b.created - a.created);
}
export async function pruneBackups(root, keep) {
  const all = await listBackups(root), gone = [];
  for (const b of all.slice(Math.max(1, keep))) { await fs.rm(path.join(root, b.name), { recursive: true, force: true }); gone.push(b.name); }
  return gone;
}
export const backupName = (t) => `techvis-${stamp(t)}`;
