// The account store in PostgreSQL: the same methods as createDiskAccountStore (accounts.mjs), as tables with the
// constraints doing the work: one account an address (a unique index on the lower-cased address), one owner a project
// (its primary key; INSERT … ON CONFLICT DO NOTHING is the atomic claim), the first account made admin under a lock.
// Given the connection projects-pg.mjs opened (openDb), so PGlite's folder is opened once.
const SCHEMA = `
create table if not exists tv_users (id text primary key, email text not null, name text not null, pw text, admin boolean not null default false, team text not null, created double precision not null);
create unique index if not exists tv_users_email on tv_users (lower(email));
create table if not exists tv_identities (iss text not null, sub text not null, user_id text not null references tv_users(id) on delete cascade, primary key (iss, sub));
create table if not exists tv_teams (id text primary key, name text not null, created double precision not null);
create table if not exists tv_members (team text not null references tv_teams(id) on delete cascade, user_id text not null references tv_users(id) on delete cascade, role text not null check (role in ('owner','editor','viewer')), primary key (team, user_id));
create index if not exists tv_members_user on tv_members (user_id);
create table if not exists tv_project_owners (pid text primary key, team text not null references tv_teams(id), by_user text not null, created double precision not null);
create table if not exists tv_shares (pid text not null, user_id text not null references tv_users(id) on delete cascade, role text not null check (role in ('editor','viewer')), by_user text not null, primary key (pid, user_id));
create index if not exists tv_shares_user on tv_shares (user_id);
create table if not exists tv_invites (hash text primary key, id text not null unique, team text references tv_teams(id) on delete cascade, project text, role text not null, email text, by_user text not null, created double precision not null, expires double precision not null);
create table if not exists tv_sessions (hash text primary key, user_id text, kind text not null, data json, expires double precision not null, touched double precision not null);
create index if not exists tv_sessions_user on tv_sessions (user_id);
create table if not exists tv_team_assets (team text not null references tv_teams(id) on delete cascade, sha text not null, by_user text not null, at double precision not null, primary key (team, sha));
create index if not exists tv_team_assets_sha on tv_team_assets (sha);
create table if not exists tv_audit (id bigserial primary key, at double precision not null, team text, user_id text, action text not null, target text, ip text, detail json);
create index if not exists tv_audit_team on tv_audit (team, id desc);`;

const user = (r) => r && { id: r.id, email: r.email, name: r.name, pw: r.pw, admin: r.admin, team: r.team, created: r.created };
const inv = (r) => r && { hash: r.hash, id: r.id, team: r.team, project: r.project, role: r.role, email: r.email, by: r.by_user, created: r.created, expires: r.expires };
const ses = (r) => r && { hash: r.hash, user: r.user_id, kind: r.kind, data: r.data, expires: r.expires, touched: r.touched };

export async function createPgAccountStore(db) {
  await db.exec(SCHEMA);
  const q = db.q, one = async (sql, p) => (await q(sql, p))[0] || null;
  return {
    kind: db.kind,
    listUsers: async () => (await q('select * from tv_users order by created')).map(user),
    countUsers: async () => +(await one('select count(*)::int as n from tv_users')).n,
    insertUser: (u) => db.tx(async (t) => {
      await t('select pg_advisory_xact_lock(7314)'); // one sign-up at a time decides who is first
      const first = !(await t('select 1 from tv_users limit 1')).length;
      try { await t('insert into tv_users (id, email, name, pw, admin, team, created) values ($1,$2,$3,$4,$5,$6,$7)', [u.id, u.email, u.name, u.pw, first, u.team, u.created]); }
      catch (e) { if (e.code === '23505' || /unique/i.test(e.message)) throw Object.assign(new Error('There is already an account with that address.'), { status: 409 }); throw e; }
      return { ...u, admin: first };
    }),
    getUser: async (id) => user(await one('select * from tv_users where id = $1', [id])),
    userByEmail: async (e) => user(await one('select * from tv_users where lower(email) = lower($1)', [e])),
    async updateUser(id, patch) {
      const cols = Object.keys(patch).filter((k) => ['name', 'pw', 'team'].includes(k)); if (!cols.length) return;
      await q(`update tv_users set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [id, ...cols.map((c) => patch[c])]);
    },
    getIdentity: async (iss, sub) => (await one('select user_id from tv_identities where iss = $1 and sub = $2', [iss, sub]))?.user_id || null,
    putIdentity: (iss, sub, u) => q('insert into tv_identities (iss, sub, user_id) values ($1,$2,$3) on conflict (iss, sub) do update set user_id = excluded.user_id', [iss, sub, u]),
    insertTeam: (t) => q('insert into tv_teams (id, name, created) values ($1,$2,$3)', [t.id, t.name, t.created]),
    getTeam: async (id) => one('select id, name, created from tv_teams where id = $1', [id]),
    putMember: (team, u, role) => q('insert into tv_members (team, user_id, role) values ($1,$2,$3) on conflict (team, user_id) do update set role = excluded.role', [team, u, role]),
    delMember: (team, u) => q('delete from tv_members where team = $1 and user_id = $2', [team, u]),
    membersOf: async (team) => (await q('select user_id, role from tv_members where team = $1', [team])).map((r) => ({ team, user: r.user_id, role: r.role })),
    teamsOf: async (u) => (await q('select team, role from tv_members where user_id = $1', [u])).map((r) => ({ team: r.team, role: r.role })),
    async claimProject(pid, team, by) {
      await q('insert into tv_project_owners (pid, team, by_user, created) values ($1,$2,$3,$4) on conflict (pid) do nothing', [pid, team, by, Date.now()]);
      const r = await one('select * from tv_project_owners where pid = $1', [pid]);
      return { pid, team: r.team, by: r.by_user, created: r.created };
    },
    getOwner: async (pid) => { const r = await one('select * from tv_project_owners where pid = $1', [pid]); return r && { pid, team: r.team, by: r.by_user, created: r.created }; },
    delProject: (pid) => db.tx(async (t) => { await t('delete from tv_shares where pid = $1', [pid]); await t('delete from tv_project_owners where pid = $1', [pid]); }),
    putShare: (pid, u, role, by) => q('insert into tv_shares (pid, user_id, role, by_user) values ($1,$2,$3,$4) on conflict (pid, user_id) do update set role = excluded.role', [pid, u, role, by]),
    delShare: (pid, u) => q('delete from tv_shares where pid = $1 and user_id = $2', [pid, u]),
    sharesOf: async (pid) => (await q('select user_id, role, by_user from tv_shares where pid = $1', [pid])).map((r) => ({ pid, user: r.user_id, role: r.role, by: r.by_user })),
    putInvite: (i) => q('insert into tv_invites (hash, id, team, project, role, email, by_user, created, expires) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [i.hash, i.id, i.team, i.project, i.role, i.email, i.by, i.created, i.expires]),
    getInvite: async (hash) => inv(await one('select * from tv_invites where hash = $1', [hash])),
    delInvite: (hash) => q('delete from tv_invites where hash = $1', [hash]),
    invitesOf: async (team) => (await q('select * from tv_invites where team = $1', [team])).map(inv),
    putSession: async (s) => { await q('insert into tv_sessions (hash, user_id, kind, data, expires, touched) values ($1,$2,$3,$4::json,$5,$6)', [s.hash, s.user, s.kind, JSON.stringify(s.data ?? null), s.expires, s.touched]); await q('delete from tv_sessions where expires < $1', [Date.now()]); },
    getSession: async (hash) => ses(await one('select * from tv_sessions where hash = $1', [hash])),
    touchSession: (hash, expires, touched) => q('update tv_sessions set expires = $2, touched = $3 where hash = $1', [hash, expires, touched]),
    delSession: (hash) => q('delete from tv_sessions where hash = $1', [hash]),
    delSessionsOf: (u) => q('delete from tv_sessions where user_id = $1', [u]),
    addTeamAsset: (team, s, by) => q('insert into tv_team_assets (team, sha, by_user, at) values ($1,$2,$3,$4) on conflict do nothing', [team, s, by, Date.now()]),
    teamsWithAsset: async (s) => (await q('select team from tv_team_assets where sha = $1', [s])).map((r) => r.team),
    teamAssets: async (teams) => (teams.length ? (await q('select distinct sha from tv_team_assets where team = any($1::text[])', [teams])).map((r) => r.sha) : []),
    addAudit: (e) => q('insert into tv_audit (at, team, user_id, action, target, ip, detail) values ($1,$2,$3,$4,$5,$6,$7::json)', [e.at, e.team || null, e.user || null, e.action, e.target || null, e.ip || null, JSON.stringify(e.detail ?? null)]),
    auditOf: async (team, limit) => (await q('select at, team, user_id, action, target, ip from tv_audit where team = $1 order by id desc limit $2', [team, limit])).map((r) => ({ at: r.at, team: r.team, user: r.user_id, action: r.action, target: r.target, ip: r.ip })),
    async dump() {
      return {
        users: (await q('select * from tv_users order by created')).map(user),
        identities: (await q('select iss, sub, user_id from tv_identities')).map((r) => ({ iss: r.iss, sub: r.sub, user: r.user_id })),
        teams: await q('select id, name, created from tv_teams order by created'),
        members: (await q('select team, user_id, role from tv_members')).map((r) => ({ team: r.team, user: r.user_id, role: r.role })),
        owners: (await q('select * from tv_project_owners')).map((r) => ({ pid: r.pid, team: r.team, by: r.by_user, created: r.created })),
        shares: (await q('select * from tv_shares')).map((r) => ({ pid: r.pid, user: r.user_id, role: r.role, by: r.by_user })),
        invites: (await q('select * from tv_invites')).map(inv),
        assets: (await q('select * from tv_team_assets')).map((r) => ({ team: r.team, sha: r.sha, by: r.by_user, at: r.at })),
        audit: (await q('select at, team, user_id, action, target, ip, detail from tv_audit order by id')).map((r) => ({ at: r.at, team: r.team, user: r.user_id, action: r.action, target: r.target, ip: r.ip, ...(r.detail != null ? { detail: r.detail } : {}) })),
      };
    },
    restore: (x) => db.tx(async (t) => {
      if ((await t('select 1 from tv_users limit 1')).length) throw Object.assign(new Error('This server has accounts already: a backup is restored into an empty one.'), { status: 409 });
      for (const r of x.teams) await t('insert into tv_teams (id, name, created) values ($1,$2,$3)', [r.id, r.name, r.created]);
      for (const u of x.users) await t('insert into tv_users (id, email, name, pw, admin, team, created) values ($1,$2,$3,$4,$5,$6,$7)', [u.id, u.email, u.name, u.pw, !!u.admin, u.team, u.created]);
      for (const i of x.identities) await t('insert into tv_identities (iss, sub, user_id) values ($1,$2,$3)', [i.iss, i.sub, i.user]);
      for (const m of x.members) await t('insert into tv_members (team, user_id, role) values ($1,$2,$3)', [m.team, m.user, m.role]);
      for (const o of x.owners) await t('insert into tv_project_owners (pid, team, by_user, created) values ($1,$2,$3,$4)', [o.pid, o.team, o.by, o.created]);
      for (const s of x.shares) await t('insert into tv_shares (pid, user_id, role, by_user) values ($1,$2,$3,$4)', [s.pid, s.user, s.role, s.by]);
      for (const i of x.invites) await t('insert into tv_invites (hash, id, team, project, role, email, by_user, created, expires) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [i.hash, i.id, i.team || null, i.project || null, i.role, i.email || null, i.by, i.created, i.expires]);
      for (const a of x.assets) await t('insert into tv_team_assets (team, sha, by_user, at) values ($1,$2,$3,$4)', [a.team, a.sha, a.by, a.at]);
      for (const e of x.audit) await t('insert into tv_audit (at, team, user_id, action, target, ip, detail) values ($1,$2,$3,$4,$5,$6,$7::json)', [e.at, e.team || null, e.user || null, e.action, e.target || null, e.ip || null, JSON.stringify(e.detail ?? null)]);
    }),
    close: async () => {},
  };
}
