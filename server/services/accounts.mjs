// AuthenticationService and the permission rules: accounts, teams, roles, per-project sharing, invitations, sessions and
// an audit log. Used when the server runs with --auth=accounts. LOCAL DEVELOPMENT IMPLEMENTATION of the account system a
// cloud deployment needs: the rules are the real ones, the stores are this machine's disk (createDiskAccountStore, below)
// or PostgreSQL (accounts-pg.mjs). Not a hosted identity service.
//
// The rules, in one place:
//   - Everyone signs up with their own team ("Asha's projects"), where they are the owner. New projects go to their
//     default team. Teams have owners, editors and viewers.
//   - A project belongs to one team. Its team's owners and editors can change it; viewers can only look.
//   - A project can also be shared with one person, as an editor or a viewer, without joining the team.
//   - Owners and editors of the project's team share it and invite people; only team owners change who is in a team.
//   - Deleting a project: the team's owners, or the editor who made it.
//   - The first account on a server is its admin, and its team takes in every project and scan already on the server.
//     Later, a project with no team (saved while the server ran without accounts) is seen only by admins, and becomes
//     the admin's team's when an admin saves it.
//   - Passwords: scrypt (N = 2^15, r = 8), at least 10 characters. Sessions: a random 256-bit token in an HttpOnly cookie;
//     only its SHA-256 is stored. Ten wrong passwords in 15 minutes, for an address or from one IP, and it waits.
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { writeAtomic } from './projects.mjs';

export const ROLES = ['viewer', 'editor', 'owner'];
const rank = (r) => ROLES.indexOf(r);
const best = (...rs) => rs.filter(Boolean).sort((a, b) => rank(b) - rank(a))[0] || null;
const err = (status, msg, extra) => Object.assign(new Error(msg), { status }, extra || {});
const newId = (p) => p + '-' + crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '0');
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const normEmail = (e) => String(e || '').trim().toLowerCase();
const isEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);

// ---------- passwords ----------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 };
const scrypt = (pw, salt, o) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, o, (e, k) => (e ? no(e) : ok(k))));
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16), k = await scrypt(pw.normalize('NFKC'), salt, SCRYPT);
  return `scrypt$15$8$1$${salt.toString('base64url')}$${k.toString('base64url')}`;
}
export async function verifyPassword(pw, stored) {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([\w-]+)\$([\w-]+)$/.exec(stored || '');
  if (!m) { await scrypt('x', 'never', SCRYPT); return false; } // the same time whether or not there is an account
  const k = await scrypt(String(pw).normalize('NFKC'), Buffer.from(m[4], 'base64url'), { N: 1 << +m[1], r: +m[2], p: +m[3], maxmem: 64 << 20 });
  const want = Buffer.from(m[5], 'base64url');
  return k.length === want.length && crypto.timingSafeEqual(k, want);
}
const DUMMY = 'scrypt$15$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// Attempts in a window, in memory (one server process; a cloud deployment keeps these in a shared store).
function limiter(max, ms) {
  const hits = new Map();
  return {
    blocked(key) { const now = Date.now(), h = (hits.get(key) || []).filter((t) => now - t < ms); hits.set(key, h); return h.length >= max; },
    hit(key) { const h = hits.get(key) || []; h.push(Date.now()); hits.set(key, h); },
    clear(key) { hits.delete(key); },
  };
}

export function createAccounts({ store, projects, assets, log = () => {} }) {
  const signinLimit = limiter(10, 15 * 60e3), signupLimit = limiter(20, 60 * 60e3);
  const SESSION_DAYS = 30;
  const audit = (e) => store.addAudit({ at: Date.now(), ...e }).catch((x) => log('audit not written: ' + x.message));
  const publicUser = (u) => u && { id: u.id, email: u.email, name: u.name, admin: !!u.admin, team: u.team };

  async function teamsOf(userId) {
    const rows = await store.teamsOf(userId), out = [];
    for (const r of rows) { const t = await store.getTeam(r.team); if (t) out.push({ id: t.id, name: t.name, role: r.role }); }
    return out;
  }
  // A person's role on a project: the better of their team role and a share; admins see projects with no team.
  async function projectRole(user, pid) {
    if (!user) return null;
    const owner = await store.getOwner(pid);
    if (!owner) return user.admin ? 'owner' : null;
    const m = (await store.teamsOf(user.id)).find((r) => r.team === owner.team);
    const s = (await store.sharesOf(pid)).find((r) => r.user === user.id);
    return best(m && m.role, s && s.role);
  }
  const canRead = async (u, pid) => !!(await projectRole(u, pid));
  const canWrite = async (u, pid) => rank(await projectRole(u, pid)) >= rank('editor');
  async function canShare(u, pid) {
    const owner = await store.getOwner(pid); if (!owner) return !!(u && u.admin);
    const m = (await store.teamsOf(u.id)).find((r) => r.team === owner.team);
    return !!m && rank(m.role) >= rank('editor');
  }
  async function canDelete(u, pid) {
    const owner = await store.getOwner(pid); if (!owner) return !!(u && u.admin);
    const m = (await store.teamsOf(u.id)).find((r) => r.team === owner.team);
    return !!m && (m.role === 'owner' || (m.role === 'editor' && owner.by === u.id));
  }

  async function newUser({ email, name, pw = null }) {
    const id = newId('u'), team = { id: newId('t'), name: `${name}'s projects`, created: Date.now() };
    const u = { id, email, name, pw, admin: false, team: team.id, created: Date.now() };
    // The store refuses an address already used, and makes the account admin when it is the first, in one step: two
    // people signing up at once on a new server do not both become admin.
    u.admin = (await store.insertUser(u)).admin;
    const first = u.admin;
    await store.insertTeam(team); await store.putMember(team.id, id, 'owner');
    if (first) { // the server's first account takes in what is already here
      for (const p of await projects.list()) await store.claimProject(p.id, team.id, id);
      for (const a of await assets.list()) await store.addTeamAsset(team.id, a.sha256, id);
      log(`first account ${email} is the admin; its team took in what was on the server`);
    }
    return u;
  }

  const api = {
    publicUser, teamsOf, projectRole, canRead, canWrite, canShare, canDelete,
    async signup({ email, password, name }, ip) {
      email = normEmail(email); name = String(name || '').trim().slice(0, 80) || email.split('@')[0];
      if (signupLimit.blocked(ip)) throw err(429, 'Too many new accounts from here. Try again in an hour.');
      if (!isEmail(email)) throw err(400, 'That is not an email address.');
      if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw err(400, 'Use a password of at least 10 characters.');
      if (await store.userByEmail(email)) throw err(409, 'There is already an account with that address. Sign in instead.');
      signupLimit.hit(ip);
      const u = await newUser({ email, name, pw: await hashPassword(password) });
      audit({ team: u.team, user: u.id, action: 'account.created', target: email, ip });
      return u;
    },
    async signin({ email, password }, ip) {
      email = normEmail(email);
      if (signinLimit.blocked('ip:' + ip) || signinLimit.blocked('e:' + email)) throw err(429, 'Too many tries. Wait 15 minutes, then try again.');
      const u = await store.userByEmail(email);
      const ok = await verifyPassword(String(password || ''), u ? u.pw : DUMMY) && !!u;
      if (!ok) {
        signinLimit.hit('ip:' + ip); signinLimit.hit('e:' + email);
        if (u) audit({ team: u.team, user: u.id, action: 'signin.failed', target: email, ip });
        throw err(401, 'That email and password do not match an account.');
      }
      signinLimit.clear('e:' + email);
      audit({ team: u.team, user: u.id, action: 'signin', target: 'password', ip });
      return u;
    },
    // Signed in by an identity provider (OpenID Connect). The same person next time by (issuer, subject); an account with
    // the same address is joined only when the provider says it checked the address.
    async signinExternal({ iss, sub, email, emailVerified, name }, ip) {
      let id = await store.getIdentity(iss, sub), u = id && await store.getUser(id);
      if (!u) {
        email = normEmail(email);
        const same = email && emailVerified ? await store.userByEmail(email) : null;
        if (same) u = same;
        else {
          if (!email || !isEmail(email)) throw err(400, 'The sign-in service did not give an email address.');
          if (await store.userByEmail(email)) throw err(409, 'There is an account with that address, and the sign-in service has not confirmed the address. Sign in with your password.');
          u = await newUser({ email, name: String(name || email.split('@')[0]).slice(0, 80) });
          audit({ team: u.team, user: u.id, action: 'account.created', target: `${email} via ${iss}`, ip });
        }
        await store.putIdentity(iss, sub, u.id);
      }
      audit({ team: u.team, user: u.id, action: 'signin', target: iss, ip });
      return u;
    },
    // ---------- sessions ----------
    async startSession(user, kind = 'web', hours = SESSION_DAYS * 24, data = null) {
      const token = crypto.randomBytes(32).toString('base64url');
      await store.putSession({ hash: sha(token), user: user ? user.id : null, kind, data, expires: Date.now() + hours * 3600e3, touched: Date.now() });
      return token;
    },
    // An admin's reset link (no email here: the admin passes it on), good for 24 hours and once. The person sets a new
    // password with it, and every session of theirs ends.
    async users(admin) {
      if (!admin || !admin.admin) throw err(403, 'Only an admin of this server sees every account.');
      return (await store.listUsers()).map((u) => ({ ...publicUser(u), created: u.created, password: !!u.pw }));
    },
    async resetLink(admin, userId, ip) {
      if (!admin || !admin.admin) throw err(403, 'Only an admin of this server makes reset links.');
      const u = await store.getUser(userId); if (!u) throw err(404, 'No such account.');
      const token = await this.startSession(u, 'reset', 24);
      audit({ team: u.team, user: admin.id, action: 'password.reset.link', target: u.email, ip });
      return { token, user: publicUser(u), expires: Date.now() + 24 * 3600e3 };
    },
    async resetPassword(token, next, ip) {
      const s = await this.session(token, 'reset');
      if (!s || !s.userRecord) throw err(404, 'This reset link has expired or has been used. Ask the admin for a new one.');
      if (typeof next !== 'string' || next.length < 10 || next.length > 200) throw err(400, 'Use a password of at least 10 characters.');
      await store.updateUser(s.userRecord.id, { pw: await hashPassword(next) });
      await store.delSessionsOf(s.userRecord.id); // the link with them: it works once
      audit({ team: s.userRecord.team, user: s.userRecord.id, action: 'password.reset', ip });
      return s.userRecord;
    },
    async session(token, kind = null) {
      if (!token || token.length > 100) return null;
      const s = await store.getSession(sha(token));
      if (!s || s.expires < Date.now() || (kind && s.kind !== kind)) return null;
      if (s.kind === 'web' && Date.now() - s.touched > 3600e3) await store.touchSession(s.hash, Date.now() + SESSION_DAYS * 86400e3, Date.now()); // sliding, written at most hourly
      const u = s.user ? await store.getUser(s.user) : null;
      return { ...s, userRecord: u };
    },
    endSession: (token) => store.delSession(sha(token || '')),
    // ---------- the person ----------
    async me(u) { return { user: publicUser(u), teams: await teamsOf(u.id) }; },
    async updateMe(u, { name, team }) {
      const patch = {};
      if (name != null) { const n = String(name).trim().slice(0, 80); if (!n) throw err(400, 'A name, please.'); patch.name = n; }
      if (team != null) { const m = (await store.teamsOf(u.id)).find((r) => r.team === team); if (!m || rank(m.role) < rank('editor')) throw err(403, 'New projects can only go to a team you can edit in.'); patch.team = team; }
      await store.updateUser(u.id, patch);
    },
    async changePassword(u, { current, next }, ip) {
      if (u.pw && !(await verifyPassword(String(current || ''), u.pw))) throw err(403, 'The current password is not right.');
      if (typeof next !== 'string' || next.length < 10 || next.length > 200) throw err(400, 'Use a password of at least 10 characters.');
      await store.updateUser(u.id, { pw: await hashPassword(next) });
      await store.delSessionsOf(u.id); // everywhere else is signed out
      audit({ team: u.team, user: u.id, action: 'password.changed', ip });
    },
    // ---------- teams ----------
    async createTeam(u, { name }) {
      const n = String(name || '').trim().slice(0, 80); if (!n) throw err(400, 'Name the team.');
      const t = { id: newId('t'), name: n, created: Date.now() };
      await store.insertTeam(t); await store.putMember(t.id, u.id, 'owner');
      audit({ team: t.id, user: u.id, action: 'team.created', target: n });
      return t;
    },
    async team(u, teamId) {
      const mine = (await store.teamsOf(u.id)).find((r) => r.team === teamId);
      if (!mine) throw err(404, 'No such team.');
      const t = await store.getTeam(teamId), members = [];
      for (const m of await store.membersOf(teamId)) { const x = await store.getUser(m.user); if (x) members.push({ id: x.id, email: x.email, name: x.name, role: m.role }); }
      const invites = mine.role === 'owner' ? (await store.invitesOf(teamId)).filter((i) => i.expires > Date.now()).map((i) => ({ id: i.id, email: i.email, role: i.role, expires: i.expires })) : [];
      return { id: t.id, name: t.name, role: mine.role, members, invites };
    },
    async setMember(u, teamId, userId, role) {
      if (!ROLES.includes(role)) throw err(400, 'A role is owner, editor or viewer.');
      const mine = (await store.teamsOf(u.id)).find((r) => r.team === teamId);
      if (!mine || mine.role !== 'owner') throw err(403, 'Only a team\'s owners change who is in it.');
      const members = await store.membersOf(teamId), them = members.find((m) => m.user === userId);
      if (!them) throw err(404, 'They are not in this team.');
      if (them.role === 'owner' && role !== 'owner' && members.filter((m) => m.role === 'owner').length === 1) throw err(409, 'A team keeps at least one owner.');
      await store.putMember(teamId, userId, role);
      audit({ team: teamId, user: u.id, action: 'member.role', target: `${userId} → ${role}` });
    },
    async removeMember(u, teamId, userId) {
      const mine = (await store.teamsOf(u.id)).find((r) => r.team === teamId);
      if (!mine || (mine.role !== 'owner' && userId !== u.id)) throw err(403, 'Only a team\'s owners remove people (anyone can leave).');
      const members = await store.membersOf(teamId), them = members.find((m) => m.user === userId);
      if (!them) return;
      if (them.role === 'owner' && members.filter((m) => m.role === 'owner').length === 1) throw err(409, 'A team keeps at least one owner.');
      await store.delMember(teamId, userId);
      const x = await store.getUser(userId); if (x && x.team === teamId) await store.updateUser(userId, { team: (await store.teamsOf(userId)).find((r) => r.role !== 'viewer')?.team || x.team });
      audit({ team: teamId, user: u.id, action: 'member.removed', target: userId });
    },
    // ---------- invitations: a link, to a team or to one project ----------
    async invite(u, { team, project, role, email }) {
      if (!['viewer', 'editor'].includes(role) && !(team && role === 'owner')) throw err(400, 'Invite as an editor or a viewer.');
      email = email ? normEmail(email) : null; if (email && !isEmail(email)) throw err(400, 'That is not an email address.');
      if (team) { const m = (await store.teamsOf(u.id)).find((r) => r.team === team); if (!m || m.role !== 'owner') throw err(403, 'Only a team\'s owners invite people to it.'); }
      else if (!project || !(await canShare(u, project))) throw err(403, 'You cannot share this project.');
      const token = crypto.randomBytes(24).toString('base64url');
      const inv = { id: newId('i'), hash: sha(token), team: team || null, project: project || null, role, email, by: u.id, created: Date.now(), expires: Date.now() + 14 * 86400e3 };
      await store.putInvite(inv);
      audit({ team: team || (await store.getOwner(project))?.team || u.team, user: u.id, action: 'invite.created', target: `${team ? 'team ' + team : 'project ' + project} as ${role}${email ? ' for ' + email : ''}` });
      return { id: inv.id, token, expires: inv.expires };
    },
    async peekInvite(token) {
      const inv = await store.getInvite(sha(String(token || '')));
      if (!inv || inv.expires < Date.now()) return null;
      const t = inv.team ? await store.getTeam(inv.team) : null, by = await store.getUser(inv.by);
      let pname = null; if (inv.project) { const p = (await projects.list()).find((x) => x.id === inv.project); pname = p ? p.name : null; }
      return { team: t && t.name, project: pname, role: inv.role, email: inv.email, by: by && by.name };
    },
    async acceptInvite(u, token) {
      const inv = await store.getInvite(sha(String(token || '')));
      if (!inv || inv.expires < Date.now()) throw err(404, 'This invitation has expired or was used. Ask for a new one.');
      if (inv.email && inv.email !== u.email) throw err(403, `This invitation is for ${inv.email}. Sign in with that address.`);
      if (inv.team) { const cur = (await store.teamsOf(u.id)).find((r) => r.team === inv.team); await store.putMember(inv.team, u.id, best(cur && cur.role, inv.role)); }
      else { const cur = (await store.sharesOf(inv.project)).find((r) => r.user === u.id); await store.putShare(inv.project, u.id, best(cur && cur.role, inv.role), inv.by); }
      await store.delInvite(inv.hash);
      audit({ team: inv.team || (await store.getOwner(inv.project))?.team, user: u.id, action: 'invite.accepted', target: inv.team ? `team as ${inv.role}` : `project ${inv.project} as ${inv.role}` });
      return { team: inv.team, project: inv.project, role: inv.role };
    },
    async cancelInvite(u, id) {
      for (const t of await store.teamsOf(u.id)) if (t.role === 'owner') { const inv = (await store.invitesOf(t.team)).find((i) => i.id === id); if (inv) { await store.delInvite(inv.hash); return; } }
      throw err(404, 'No such invitation.');
    },
    // ---------- projects ----------
    // Before a save: a new project goes to the person's default team; an existing one needs edit rights.
    async beforeSave(u, pid) {
      const owner = await store.getOwner(pid);
      if (!owner) {
        if (u.admin) { await store.claimProject(pid, u.team, u.id); return 'created'; } // an admin saves a project with no team: it becomes theirs
        const exists = (await projects.load(pid)) != null;
        if (exists) throw err(404, 'No such project.');
        const got = await store.claimProject(pid, u.team, u.id); // atomic: two first saves of one id, one team wins
        if (got.team !== u.team || got.by !== u.id) { if (!(await canWrite(u, pid))) throw err(404, 'No such project.'); return 'existing'; }
        return 'created';
      }
      if (!(await canWrite(u, pid))) throw err((await canRead(u, pid)) ? 403 : 404, (await canRead(u, pid)) ? 'You can look at this project but not change it.' : 'No such project.');
      return 'existing';
    },
    async listFor(u, heads) {
      const out = [], teamNames = new Map((await teamsOf(u.id)).map((t) => [t.id, t.name]));
      for (const h of heads) {
        const role = await projectRole(u, h.id); if (!role) continue;
        const owner = await store.getOwner(h.id);
        out.push({ ...h, role, team: owner ? teamNames.get(owner.team) || (await store.getTeam(owner.team))?.name || null : null });
      }
      return out;
    },
    async access(u, pid) {
      if (!(await canRead(u, pid))) throw err(404, 'No such project.');
      const owner = await store.getOwner(pid), t = owner && await store.getTeam(owner.team);
      const members = owner ? await store.membersOf(owner.team) : [], people = [];
      for (const s of await store.sharesOf(pid)) { const x = await store.getUser(s.user); if (x) people.push({ id: x.id, email: x.email, name: x.name, role: s.role }); }
      return { team: t ? { id: t.id, name: t.name, members: members.length } : null, people, role: await projectRole(u, pid), canShare: await canShare(u, pid) };
    },
    // Share with someone by address: with an account, they have it now; without, an invitation link for them.
    async share(u, pid, { email, role }) {
      if (!['viewer', 'editor'].includes(role)) throw err(400, 'Share as an editor or a viewer.');
      if (!(await canShare(u, pid))) throw err(403, 'You cannot share this project.');
      email = normEmail(email); if (!isEmail(email)) throw err(400, 'That is not an email address.');
      const them = await store.userByEmail(email);
      if (!them) return { invite: await api.invite(u, { project: pid, role, email }) };
      await store.putShare(pid, them.id, role, u.id);
      audit({ team: (await store.getOwner(pid))?.team, user: u.id, action: 'project.shared', target: `${pid} with ${email} as ${role}` });
      return { shared: { id: them.id, email: them.email, name: them.name, role } };
    },
    async unshare(u, pid, userId) {
      if (!(await canShare(u, pid)) && userId !== u.id) throw err(403, 'You cannot change who has this project.');
      await store.delShare(pid, userId);
      audit({ team: (await store.getOwner(pid))?.team, user: u.id, action: 'project.unshared', target: `${pid} from ${userId}` });
    },
    async afterDelete(u, pid) { const owner = await store.getOwner(pid); await store.delProject(pid); audit({ team: owner && owner.team, user: u.id, action: 'project.deleted', target: pid }); },
    noteCreated(u, pid) { audit({ team: u.team, user: u.id, action: 'project.created', target: pid }); },
    // ---------- scans and models ----------
    // A scan is seen by the teams it was uploaded into, and by anyone who can open a project that names it.
    async canReadAsset(u, shaHex, heads) {
      const teams = new Set((await store.teamsOf(u.id)).map((r) => r.team));
      if ((await store.teamsWithAsset(shaHex)).some((t) => teams.has(t))) return true;
      for (const h of heads) if ((h.assets || []).includes(shaHex) && (await canRead(u, h.id))) return true;
      return false;
    },
    userById: (id) => store.getUser(id),
    async teamHasAsset(u, shaHex) { const teams = new Set((await store.teamsOf(u.id)).map((r) => r.team)); return (await store.teamsWithAsset(shaHex)).some((t) => teams.has(t)); },
    async noteAsset(u, shaHex, name) { await store.addTeamAsset(u.team, shaHex, u.id); audit({ team: u.team, user: u.id, action: 'scan.uploaded', target: `${name} ${shaHex.slice(0, 12)}` }); },
    async assetsFor(u) { const teams = (await store.teamsOf(u.id)).map((r) => r.team); return new Set(await store.teamAssets(teams)); },
    // ---------- the log ----------
    audit,
    async auditFor(u, teamId, limit = 200) {
      const m = (await store.teamsOf(u.id)).find((r) => r.team === teamId);
      if (!m || m.role !== 'owner') throw err(403, 'Only a team\'s owners read its log.');
      return store.auditOf(teamId, Math.min(1000, Math.max(1, limit | 0)));
    },
  };
  return api;
}

// ---------- the account store on this machine's disk: one JSON file, written whole and atomically, one write at a time;
// the log appended to audit.jsonl. Fine for a handful of people; the PostgreSQL store is the one for more. ----------
const TABLES = ['users', 'identities', 'teams', 'members', 'owners', 'shares', 'invites', 'sessions', 'assets'];
export function createDiskAccountStore(dataDir) {
  const file = path.join(dataDir, 'accounts.json'), logFile = path.join(dataDir, 'audit.jsonl');
  let db = null, chain = Promise.resolve(), logChain = Promise.resolve();
  const load = async () => {
    if (db) return db;
    try { db = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; db = {}; }
    for (const t of TABLES) db[t] = db[t] || {};
    return db;
  };
  const read = async (fn) => fn(await load());
  const write = (fn) => {
    const p = chain.then(async () => {
      const d = await load(), before = JSON.stringify(d);
      try { const r = await fn(d); await writeAtomic(file, JSON.stringify(d)); return r; }
      catch (e) { db = JSON.parse(before); throw e; } // a failed write leaves nothing half done
    });
    chain = p.catch(() => {}); return p;
  };
  const vals = (o) => Object.values(o);
  return {
    kind: 'local-disk',
    countUsers: () => read((d) => vals(d.users).length),
    listUsers: () => read((d) => vals(d.users).sort((a, b) => a.created - b.created)),
    insertUser: (u) => write((d) => { if (vals(d.users).some((x) => x.email === u.email)) throw err(409, 'There is already an account with that address.'); d.users[u.id] = { ...u, admin: vals(d.users).length === 0 }; return d.users[u.id]; }),
    getUser: (id) => read((d) => d.users[id] || null),
    userByEmail: (e) => read((d) => vals(d.users).find((x) => x.email === e) || null),
    updateUser: (id, patch) => write((d) => { if (d.users[id]) Object.assign(d.users[id], patch); }),
    getIdentity: (iss, sub) => read((d) => d.identities[`${iss}|${sub}`] || null),
    putIdentity: (iss, sub, user) => write((d) => { d.identities[`${iss}|${sub}`] = user; }),
    insertTeam: (t) => write((d) => { d.teams[t.id] = t; }),
    getTeam: (id) => read((d) => d.teams[id] || null),
    putMember: (team, user, role) => write((d) => { d.members[`${team}|${user}`] = { team, user, role }; }),
    delMember: (team, user) => write((d) => { delete d.members[`${team}|${user}`]; }),
    membersOf: (team) => read((d) => vals(d.members).filter((m) => m.team === team)),
    teamsOf: (user) => read((d) => vals(d.members).filter((m) => m.user === user).map((m) => ({ team: m.team, role: m.role }))),
    claimProject: (pid, team, by) => write((d) => { if (!d.owners[pid]) d.owners[pid] = { pid, team, by, created: Date.now() }; return d.owners[pid]; }),
    getOwner: (pid) => read((d) => d.owners[pid] || null),
    delProject: (pid) => write((d) => { delete d.owners[pid]; for (const k of Object.keys(d.shares)) if (d.shares[k].pid === pid) delete d.shares[k]; }),
    putShare: (pid, user, role, by) => write((d) => { d.shares[`${pid}|${user}`] = { pid, user, role, by }; }),
    delShare: (pid, user) => write((d) => { delete d.shares[`${pid}|${user}`]; }),
    sharesOf: (pid) => read((d) => vals(d.shares).filter((s) => s.pid === pid)),
    putInvite: (inv) => write((d) => { d.invites[inv.hash] = inv; }),
    getInvite: (hash) => read((d) => d.invites[hash] || null),
    delInvite: (hash) => write((d) => { delete d.invites[hash]; }),
    invitesOf: (team) => read((d) => vals(d.invites).filter((i) => i.team === team)),
    putSession: (s) => write((d) => { d.sessions[s.hash] = s; for (const [k, v] of Object.entries(d.sessions)) if (v.expires < Date.now()) delete d.sessions[k]; }),
    getSession: (hash) => read((d) => d.sessions[hash] || null),
    touchSession: (hash, expires, touched) => write((d) => { if (d.sessions[hash]) Object.assign(d.sessions[hash], { expires, touched }); }),
    delSession: (hash) => write((d) => { delete d.sessions[hash]; }),
    delSessionsOf: (user) => write((d) => { for (const [k, v] of Object.entries(d.sessions)) if (v.user === user) delete d.sessions[k]; }),
    addTeamAsset: (team, s, by) => write((d) => { d.assets[`${team}|${s}`] = d.assets[`${team}|${s}`] || { team, sha: s, by, at: Date.now() }; }),
    teamsWithAsset: (s) => read((d) => vals(d.assets).filter((a) => a.sha === s).map((a) => a.team)),
    teamAssets: (teams) => read((d) => [...new Set(vals(d.assets).filter((a) => teams.includes(a.team)).map((a) => a.sha))]),
    addAudit: (e) => { const p = logChain.then(() => fs.appendFile(logFile, JSON.stringify(e) + '\n')); logChain = p.catch(() => {}); return p; },
    async auditOf(team, limit) {
      await logChain;
      let lines = []; try { lines = (await fs.readFile(logFile, 'utf8')).split('\n'); } catch { return []; }
      const out = []; for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) { if (!lines[i]) continue; try { const e = JSON.parse(lines[i]); if (e.team === team) out.push(e); } catch { /* a torn last line */ } }
      return out;
    },
    // A backup (services/backup.mjs) in one shape for both stores; sessions are left out, so a restore signs everyone out.
    async dump() {
      await chain; await logChain;
      const d = await load(), audit = [];
      try { for (const l of (await fs.readFile(logFile, 'utf8')).split('\n')) if (l) { try { audit.push(JSON.parse(l)); } catch { /* a torn line */ } } } catch { /* none yet */ }
      return { users: vals(d.users), identities: Object.entries(d.identities).map(([k, user]) => { const i = k.lastIndexOf('|'); return { iss: k.slice(0, i), sub: k.slice(i + 1), user }; }),
        teams: vals(d.teams), members: vals(d.members), owners: vals(d.owners), shares: vals(d.shares), invites: vals(d.invites), assets: vals(d.assets), audit };
    },
    restore: (x) => write(async (d) => {
      if (vals(d.users).length) throw err(409, 'This server has accounts already: a backup is restored into an empty one.');
      for (const u of x.users) d.users[u.id] = u;
      for (const i of x.identities) d.identities[`${i.iss}|${i.sub}`] = i.user;
      for (const t of x.teams) d.teams[t.id] = t;
      for (const m of x.members) d.members[`${m.team}|${m.user}`] = m;
      for (const o of x.owners) d.owners[o.pid] = o;
      for (const s of x.shares) d.shares[`${s.pid}|${s.user}`] = s;
      for (const i of x.invites) d.invites[i.hash] = i;
      for (const a of x.assets) d.assets[`${a.team}|${a.sha}`] = a;
      if (x.audit.length) await fs.appendFile(logFile, x.audit.map((e) => JSON.stringify(e)).join('\n') + '\n');
    }),
    close: async () => { await chain; await logChain; },
  };
}
