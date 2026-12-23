// ProjectRepository kept in PostgreSQL: the same interface as projects.mjs (the disk version), so the server and the app do
// not change when the store does. Two ways in:
//   { url: 'postgres://…' }  a real Postgres server, through the 'pg' driver (a managed one in a cloud deployment)
//   { dir: 'path' }          PGlite: the Postgres engine itself, compiled to WebAssembly and run inside this process, its
//                            files in that folder. LOCAL DEVELOPMENT: the same SQL, but one process and no server.
// Both drivers are optional dependencies (server/package.json); nothing here is loaded unless this store is chosen.
//
// Tables (created if missing):
//   tv_projects   one row a project: its newest revision number and what the project list shows
//   tv_revisions  one row a saved revision, the project as JSON (the json type keeps the text exactly as the app sent it)
//   tv_meta       small values (the last project opened)
// A save is one transaction: an UPDATE that only matches when the newest revision is still the one the save was based on
// (or an INSERT that only succeeds when there is no project yet), then the new revision, then older ones beyond KEEP are
// dropped. Two saves from the same base race on that row: one wins, the other is told it is a conflict, as on disk.
import { KEEP } from './projects.mjs';

const safeId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,119}$/.test(id);
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

const SCHEMA = `
create table if not exists tv_projects (
  id text primary key, rev integer not null, updated double precision not null,
  name text, scans json not null default '[]', assets json not null default '[]', shots integer not null default 0, bytes integer not null default 0);
create table if not exists tv_revisions (
  id text not null, rev integer not null, updated double precision not null, name text, data json not null,
  primary key (id, rev));
create table if not exists tv_meta (k text primary key, v json);
create index if not exists tv_projects_updated on tv_projects (updated desc);`;

export async function openDb({ url, dir }) {
  if (url) {
    const pg = (await import('pg')).default;
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on('error', () => {}); // an idle connection dropped by the server: the pool makes a new one
    const run = (c) => async (sql, params) => (await c.query(sql, params)).rows;
    return {
      kind: 'postgres',
      q: run(pool),
      async tx(fn) {
        const c = await pool.connect();
        try { await c.query('begin'); const r = await fn(run(c)); await c.query('commit'); return r; }
        catch (err) { await c.query('rollback').catch(() => {}); throw err; }
        finally { c.release(); }
      },
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const db = await PGlite.create(dir);
  const run = (c) => async (sql, params) => (await c.query(sql, params)).rows;
  return { kind: 'postgres-pglite', q: run(db), tx: (fn) => db.transaction((t) => fn(run(t))), exec: (sql) => db.exec(sql), close: () => db.close() };
}

export async function createPgProjectRepository(opts) {
  const db = opts.db || await openDb(opts); // one connection, shared with the account store, when given
  await db.exec(SCHEMA);
  const check = (id) => { if (!safeId(id)) throw bad('Not a project id.'); };
  const summary = (data, json) => [data.name || null, JSON.stringify((data.scans || []).map((s) => s.file)), JSON.stringify([...(data.scans || []).map((s) => s.asset), ...(data.props || []).filter((p) => p && p.kind === 'model' && p.p).map((p) => p.p.sha)].filter(Boolean)), (data.shots || []).length, json.length];
  return {
    kind: db.kind,
    async list() {
      return db.q('select id, rev, updated, name, scans, assets, shots, bytes from tv_projects order by updated desc');
    },
    async load(id, rev) {
      check(id);
      const [head] = await db.q('select rev, updated from tv_projects where id = $1', [id]); if (!head) return null;
      const r = rev ? +rev : head.rev;
      if (!Number.isSafeInteger(r) || r < 1) return null;
      const [row] = await db.q('select data from tv_revisions where id = $1 and rev = $2', [id, r]);
      return row ? { id, rev: r, head: head.rev, updated: head.updated, data: row.data } : null;
    },
    async save(id, baseRev, data) {
      check(id);
      if (!data || data.app !== 'techvis') throw bad('Not a TechVis project.');
      const json = JSON.stringify(data), now = Date.now(), s = summary(data, json);
      return db.tx(async (q) => {
        let rows;
        if (baseRev > 0) rows = await q('update tv_projects set rev = rev + 1, updated = $3, name = $4, scans = $5::json, assets = $6::json, shots = $7, bytes = $8 where id = $1 and rev = $2 returning rev', [id, baseRev, now, ...s]);
        else rows = await q('insert into tv_projects (id, rev, updated, name, scans, assets, shots, bytes) values ($1, 1, $2, $3, $4::json, $5::json, $6, $7) on conflict (id) do nothing returning rev', [id, now, ...s]);
        if (!rows.length) { // someone else saved first, or the project was removed: as on disk, rev 0 means it is gone
          const [cur] = await q('select rev from tv_projects where id = $1', [id]);
          return { ok: false, conflict: true, rev: cur ? cur.rev : 0 };
        }
        const rev = rows[0].rev;
        await q('insert into tv_revisions (id, rev, updated, name, data) values ($1, $2, $3, $4, $5::json)', [id, rev, now, s[0], json]);
        await q('delete from tv_revisions where id = $1 and rev <= $2', [id, rev - KEEP]);
        return { ok: true, rev, updated: now };
      });
    },
    async history(id) {
      check(id);
      return db.q('select rev, updated, name from tv_revisions where id = $1 order by rev desc', [id]);
    },
    async remove(id) {
      check(id);
      await db.tx(async (q) => { await q('delete from tv_revisions where id = $1', [id]); await q('delete from tv_projects where id = $1', [id]); });
    },
    async allMeta() { return Object.fromEntries((await db.q('select k, v from tv_meta')).map((r) => [r.k, r.v])); },
    async putRevisions(id, revs) {
      check(id);
      const rs = [...revs].sort((a, b) => a.rev - b.rev); if (!rs.length) return;
      const last = rs[rs.length - 1], json = JSON.stringify(last.data);
      await db.tx(async (q) => {
        const rows = await q('insert into tv_projects (id, rev, updated, name, scans, assets, shots, bytes) values ($1, $2, $3, $4, $5::json, $6::json, $7, $8) on conflict (id) do nothing returning rev', [id, last.rev, last.updated, ...summary(last.data, json)]);
        if (!rows.length) throw Object.assign(new Error(`${id} is here already.`), { status: 409 });
        for (const r of rs) await q('insert into tv_revisions (id, rev, updated, name, data) values ($1, $2, $3, $4, $5::json)', [id, r.rev, r.updated, r.data.name || null, JSON.stringify(r.data)]);
      });
    },
    async getMeta(k) {
      const [row] = await db.q('select v from tv_meta where k = $1', [String(k)]);
      return row ? row.v : null;
    },
    async setMeta(k, v) {
      await db.q('insert into tv_meta (k, v) values ($1, $2::json) on conflict (k) do update set v = excluded.v', [String(k), JSON.stringify(v === undefined ? null : v)]);
    },
    close: () => (opts.db ? Promise.resolve() : db.close()),
  };
}
