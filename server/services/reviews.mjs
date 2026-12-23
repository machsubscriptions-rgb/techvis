// Review links, comments and approvals (Phase 5, ReviewService). LOCAL DEVELOPMENT IMPLEMENTATION.
//   A review link lets someone without an account look at one project (its newest version, view only), comment on it and
//   approve shots or ask for changes, until the link expires or is withdrawn. People who can open the project do the
//   same signed in. Comments and approvals are not part of the project's data: a review never makes a new revision.
// Kept in the project store's small values (projects.getMeta/setMeta: meta.json on disk, tv_meta in PostgreSQL), so a
// backup has them:  #review:<pid> = { links, comments, approvals }   #reviewtoken:<sha256 of the token> = pid
// ('#' keys cannot be written through /api/meta, which takes plain names only).
import crypto from 'crypto';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const err = (status, message) => Object.assign(new Error(message), { status });
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, n);
const STATES = new Set(['approved', 'changes', 'none']);
const DOC = (pid) => `#review:${pid}`, TOKEN = (h) => `#reviewtoken:${h}`;

export function createReviews(projects) {
  const chains = new Map();
  const serial = (pid, fn) => { const p = (chains.get(pid) || Promise.resolve()).then(fn, fn); chains.set(pid, p.catch(() => {})); return p; };
  const doc = async (pid) => { const d = await projects.getMeta(DOC(pid)); return d && typeof d === 'object' ? { links: d.links || [], comments: d.comments || [], approvals: d.approvals || [] } : { links: [], comments: [], approvals: [] }; };
  const change = (pid, fn) => serial(pid, async () => { const d = await doc(pid); const r = await fn(d); await projects.setMeta(DOC(pid), d); return r; });
  const publicLink = (l) => ({ id: l.id, label: l.label, by: l.by, created: l.created, expires: l.expires, revoked: !!l.revoked, live: !l.revoked && l.expires > Date.now() });
  const shotOf = (s) => (s == null || s === '' ? null : clean(s, 64));
  return {
    // A new link: the token is shown once, only its hash is kept.
    async makeLink(pid, { label, days = 14, by = null } = {}) {
      const token = crypto.randomBytes(24).toString('base64url'), h = sha(token);
      const d = Math.min(90, Math.max(1, Math.round(+days || 14)));
      const link = await change(pid, (doc_) => {
        const l = { id: 'rl-' + crypto.randomBytes(6).toString('hex'), hash: h, label: clean(label, 80) || 'Review', by, created: Date.now(), expires: Date.now() + d * 86400e3, revoked: false };
        doc_.links.push(l); return l;
      });
      await projects.setMeta(TOKEN(h), pid);
      return { token, link: publicLink(link) };
    },
    async revoke(pid, linkId) {
      return change(pid, (d) => { const l = d.links.find((x) => x.id === linkId); if (!l) throw err(404, 'No such review link.'); l.revoked = true; return publicLink(l); });
    },
    // The project a token opens, or null: unknown, expired or withdrawn all look the same.
    async byToken(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
      const h = sha(token), pid = await projects.getMeta(TOKEN(h));
      if (typeof pid !== 'string') return null;
      const l = (await doc(pid)).links.find((x) => x.hash === h);
      return l && !l.revoked && l.expires > Date.now() ? { pid, link: publicLink(l) } : null;
    },
    async get(pid, { withLinks = false } = {}) {
      const d = await doc(pid);
      return { comments: d.comments, approvals: d.approvals, ...(withLinks ? { links: d.links.map(publicLink) } : {}) };
    },
    // who: { author (a name), user (an account id or null), via (a link id or null) }
    async comment(pid, who, { text, shot, pos, rev }) {
      const t = clean(text, 2000), author = clean(who.author, 80);
      if (!t) throw err(400, 'A comment needs some words.');
      if (!author) throw err(400, 'Say who you are: a name.');
      const c = { id: 'c-' + crypto.randomBytes(6).toString('hex'), author, user: who.user || null, via: who.via || null, text: t, shot: shotOf(shot), pos: Array.isArray(pos) && pos.length === 3 && pos.every(Number.isFinite) ? pos : null, rev: Number.isSafeInteger(rev) ? rev : null, at: Date.now(), resolved: false };
      return change(pid, (d) => { if (d.comments.length >= 5000) throw err(429, 'This project has as many comments as it can keep.'); d.comments.push(c); return c; });
    },
    async resolve(pid, cid, resolved, by) {
      return change(pid, (d) => { const c = d.comments.find((x) => x.id === cid); if (!c) throw err(404, 'No such comment.'); c.resolved = !!resolved; c.resolvedBy = resolved ? by : null; c.resolvedAt = resolved ? Date.now() : null; return c; });
    },
    async removeComment(pid, cid, who) {
      return change(pid, (d) => {
        const i = d.comments.findIndex((x) => x.id === cid); if (i < 0) throw err(404, 'No such comment.');
        const c = d.comments[i];
        if (!who.editor && !(who.user && c.user === who.user)) throw err(403, 'Only who wrote it, or someone who can change the project, removes a comment.');
        d.comments.splice(i, 1); return { ok: true };
      });
    },
    // One approval per person per shot (or for the whole project, shot null): a new one takes the place of theirs.
    async approve(pid, who, { shot, state, note, rev }) {
      if (!STATES.has(state)) throw err(400, 'An approval is approved, changes or none.');
      const author = clean(who.author, 80); if (!author) throw err(400, 'Say who you are: a name.');
      const s = shotOf(shot), key = who.user ? `u:${who.user}` : `n:${author.toLowerCase()}|${who.via || ''}`;
      return change(pid, (d) => {
        d.approvals = d.approvals.filter((a) => !(a.key === key && a.shot === s));
        if (state === 'none') return null;
        const a = { key, author, user: who.user || null, via: who.via || null, shot: s, state, note: clean(note, 500) || null, rev: Number.isSafeInteger(rev) ? rev : null, at: Date.now() };
        d.approvals.push(a); return a;
      });
    },
    async forget(pid) { const d = await doc(pid); for (const l of d.links) await projects.setMeta(TOKEN(l.hash), null); await projects.setMeta(DOC(pid), null); },
  };
}
