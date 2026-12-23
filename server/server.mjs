// The TechVis server. LOCAL DEVELOPMENT IMPLEMENTATION: it runs on this computer, keeps everything in server/data/, and
// listens on this computer only (127.0.0.1) unless told otherwise. It is the shape of the cloud service, with the same
// interfaces (docs/ARCHITECTURE.md), and is NOT a cloud deployment: nothing here is hosted, scaled, backed up or secured
// for the internet.
//
//   node server/server.mjs                      then open http://127.0.0.1:8790/
//   PORT=8790 HOST=127.0.0.1 TV_DATA=server/data TV_TOKEN=<secret> TV_RENDER_GL=software
//
// Where projects and assets are kept (each optional; by default both on this computer's disk, in TV_DATA):
//   --db=pglite                   projects (and accounts) in PostgreSQL run inside this process (PGlite), in TV_DATA/pglite
//   --db=postgres://user@host/db  in a PostgreSQL server (TV_DATABASE_URL; the password in it or in PGPASSWORD)
//   --s3=http://host:port --s3-bucket=techvis   assets in an S3 bucket (AWS S3, Cloudflare R2, rclone serve s3);
//                                 TV_S3_KEY and TV_S3_SECRET hold its keys (never on the command line), TV_S3_REGION
//   --s3-direct=900               scans and models are fetched straight from the bucket with a link signed for that many
//                                 seconds, once this server has checked who may (TV_S3_DIRECT). The bucket must allow the
//                                 app's origin (CORS) for a browser to follow the link.
//
// Who can use it:
//   (default)                     anyone on this computer, no sign-in: one person's local server
//   --token=<secret>              one shared key (TV_TOKEN)
//   --auth=accounts               accounts, teams, sharing and an audit log (services/accounts.mjs). Sign-in by password,
//                                 and by an OpenID Connect provider when TV_OIDC_ISSUER, TV_OIDC_CLIENT_ID and
//                                 TV_OIDC_CLIENT_SECRET are set (TV_OIDC_LABEL names it on the sign-in page).
//   --public-url=https://…        the address people use (TV_PUBLIC_URL): sign-in returns there. Listening beyond this
//                                 computer with accounts needs an https address (TLS ends at a proxy in front).
//   --signup=invite               only people with an invitation can make an account (TV_SIGNUP; default open)
//
// Looking after it (services/backup.mjs; all on this computer):
//   --backup-every=24             a backup every so many hours (TV_BACKUP_EVERY; 0, the default, for none), into
//   --backup-dir=<folder>         (TV_BACKUP_DIR; TV_DATA/backups), keeping the newest --backup-keep=7 (TV_BACKUP_KEEP)
//   --restore=<backup folder>     restore a backup into these (empty) stores, then stop (TV_RESTORE)
//   --metrics-token=<secret>      lets a monitoring system read /api/metrics without signing in (TV_METRICS_TOKEN)
//   Errors, the server's and those the app reports, go to TV_DATA/logs/errors.jsonl. /server.html shows the server's
//   state, its errors and backups, to an admin (anyone on this computer without accounts).
//
// It serves the app from dist/ (build it first) with window.TECHVIS_SERVER set, so the app keeps its projects here
// instead of in the browser, and answers:
//   GET  /api/health                              what this server is and can do
//   GET  /api/projects                            the projects, newest first (with accounts: the ones you can open)
//   GET  /api/projects/:id[?rev=n]                a project, its newest revision or the one named (with your role)
//   PUT  /api/projects/:id   { baseRev, data }    a new revision; 409 { rev } when baseRev is not the newest (TV-02)
//   GET  /api/projects/:id/history                its revisions          DELETE /api/projects/:id
//   GET|POST /api/projects/:id/access             who has it; share it { email, role }   DELETE …/access/:user
//   GET|PUT /api/meta/:key                        small values (the last project opened; with accounts, each person's)
//   GET  /api/events                              server-sent events: { pid, rev } each time a project is saved
//                                                 (with { by } who saved it), { hello: { id } } first, and { presence }
//   POST /api/presence { id, pid, cam, look }     this page has pid open, its view there; answers who else is in it
// Reviews (services/reviews.mjs):
//   GET|POST /api/projects/:id/reviews { label, days }   comments, approvals, links; a new link (editors)
//   DELETE /api/projects/:id/reviews/:link   withdraw it    POST /api/projects/:id/comments { text, shot, pos }
//   PUT|DELETE /api/projects/:id/comments/:c { resolved }    POST /api/projects/:id/approvals { shot, state, note }
//   GET  /api/review/:token[/review]  the project and its review, no account   GET /api/review/:token/assets/:sha
//   POST /api/review/:token/comments { author, text, shot }   POST /api/review/:token/approvals { author, shot, state }
//   GET  /api/assets?fp=…                         an asset by its TechVis fingerprint, to skip an upload
//   GET  /api/assets/:sha256                      an asset's bytes
//   POST /api/uploads { name, size }              start a resumable upload
//   GET  /api/uploads/:id                         how far it got        PUT /api/uploads/:id?offset=n   the next piece
//   POST /api/uploads/:id/complete                check and keep it (by SHA-256)
//   POST /api/render { project, w, h }            a render session: the app running here, its picture streamed out
//   GET  /api/render/:id/stream                   the picture (MJPEG)   GET /api/render/:id/frame   one JPEG
//   POST /api/render/:id/input { events }         mouse and keys        POST /api/render/:id/command   loadAsset, state
//   POST /api/render/:id/webrtc { sdp }           the picture as WebRTC video instead: the client's offer, the answer back
//   DELETE /api/render/:id                        end it                GET /api/render   the sessions
//   POST /api/jobs { type: 'export-video', project, size }   GET /api/jobs[/:id]   GET /api/jobs/:id/result
// With accounts, also:
//   POST /api/auth/signup { email, password, name, invite }   POST /api/auth/signin { email, password }   POST /api/auth/signout
//   GET  /auth/oidc/start?next=/…                 off to the identity provider      GET /auth/oidc/callback   and back
//   GET|PUT /api/me { name, team }                you and your teams    PUT /api/me/password { current, next }
//   POST /api/teams { name }    GET /api/teams/:id    PUT|DELETE /api/teams/:id/members/:user { role }
//   POST /api/invites { team | project, role, email }   GET /api/invites/peek?token=   POST /api/invites/accept { token }
//   DELETE /api/invites/:id     GET /api/audit?team=:id   a team's log (its owners)
//   GET  /api/auth/reset/peek?token=   POST /api/auth/reset { token, password }   a reset link an admin made
// For an admin (anyone, without accounts):
//   GET  /api/admin/status        GET|POST /api/admin/backups { scans }   POST /api/admin/backups/:name/verify
//   GET  /api/admin/errors        GET /api/admin/users      POST /api/admin/users/:id/reset   a reset link
//   GET  /api/metrics             Prometheus text format (an admin, or Authorization: Bearer TV_METRICS_TOKEN)
//   POST /api/errors { message, stack, where }   the app's own errors, reported
import http from 'http';
import fs from 'fs/promises';
import { createReadStream } from 'fs';
import { pipeline } from 'stream';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createProjectRepository } from './services/projects.mjs';
import { createAssetRepository, s3Blobs } from './services/assets.mjs';
import { createS3 } from './services/s3.mjs';
import { createRenderService } from './services/render.mjs';
import { createJobQueue } from './services/jobs.mjs';
import { createAccounts, createDiskAccountStore } from './services/accounts.mjs';
import { createOidc } from './services/oidc.mjs';
import { createReviews } from './services/reviews.mjs';
import { makeBackup, verifyBackup, restoreBackup, listBackups, pruneBackups, backupName } from './services/backup.mjs';

// --port=8790 --host=127.0.0.1 --data=<folder> --playwright=<path to the playwright package>: the same as the variables
const FLAGS = { port: 'PORT', host: 'HOST', data: 'TV_DATA', playwright: 'TV_PLAYWRIGHT', token: 'TV_TOKEN', name: 'TV_NAME', db: 'TV_DATABASE_URL', s3: 'TV_S3_ENDPOINT', 's3-bucket': 'TV_S3_BUCKET', 's3-direct': 'TV_S3_DIRECT', auth: 'TV_AUTH', 'public-url': 'TV_PUBLIC_URL', 'backup-dir': 'TV_BACKUP_DIR', 'backup-every': 'TV_BACKUP_EVERY', 'backup-keep': 'TV_BACKUP_KEEP', restore: 'TV_RESTORE', 'metrics-token': 'TV_METRICS_TOKEN', signup: 'TV_SIGNUP' };
for (const a of process.argv.slice(2)) { const m = /^--([a-z0-9-]+)=(.*)$/.exec(a); if (m && FLAGS[m[1]]) process.env[FLAGS[m[1]]] = m[2]; }
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const DIST = path.join(ROOT, 'dist'), PUBLIC = path.join(here, 'public');
const PORT = +(process.env.PORT || 8790), HOST = process.env.HOST || '127.0.0.1';
const DATA = path.resolve(process.env.TV_DATA || path.join(here, 'data'));
const TOKEN = process.env.TV_TOKEN || ''; // the simplest form: one shared key, or none on this computer only
const ACCOUNTS = process.env.TV_AUTH === 'accounts';
const PUBLIC_URL = (process.env.TV_PUBLIC_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const SECURE = PUBLIC_URL.startsWith('https:');
const SIGNUP = process.env.TV_SIGNUP === 'invite' ? 'invite' : 'open';
const NAME = process.env.TV_NAME || 'local development';
const MAX_SESSIONS = +(process.env.TV_MAX_SESSIONS || 4); // each is a browser on the GPU
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);

if (!LOOPBACK && !TOKEN && !ACCOUNTS) { console.error('Refusing to listen beyond this computer without accounts (--auth=accounts) or TV_TOKEN.'); process.exit(1); }
if (!LOOPBACK && ACCOUNTS && !SECURE) { console.error('Accounts beyond this computer need an https address (--public-url=https://…, TLS at a proxy in front): passwords and sign-in cookies must not cross a network in the clear.'); process.exit(1); }

const DB = process.env.TV_DATABASE_URL || '';
const pg = DB ? await import('./services/projects-pg.mjs') : null;
await fs.mkdir(DATA, { recursive: true });
const S3_DIRECT = process.env.TV_S3_ENDPOINT && process.env.TV_S3_DIRECT ? Math.min(7 * 86400, Math.max(60, +process.env.TV_S3_DIRECT || 900)) : 0;
const db = pg ? await pg.openDb(DB === 'pglite' ? { dir: path.join(DATA, 'pglite') } : { url: DB }) : null; // one connection for projects and accounts
const projects = db ? await pg.createPgProjectRepository({ db }) : createProjectRepository(DATA);
const assets = !process.env.TV_S3_ENDPOINT ? createAssetRepository(DATA)
  : createAssetRepository(DATA, s3Blobs(createS3({ endpoint: process.env.TV_S3_ENDPOINT, bucket: process.env.TV_S3_BUCKET || 'techvis', accessKey: process.env.TV_S3_KEY, secretKey: process.env.TV_S3_SECRET, region: process.env.TV_S3_REGION || 'auto' })));
const accountStore = !ACCOUNTS ? null : db ? await (await import('./services/accounts-pg.mjs')).createPgAccountStore(db) : createDiskAccountStore(DATA);
// --restore: into these stores, which must be empty, then stop. Run the server as usual afterwards.
if (process.env.TV_RESTORE) {
  try { const r = await restoreBackup(path.resolve(process.env.TV_RESTORE), { projects, assets, accountStore }, { log }); log(`restore done: ${JSON.stringify(r.counts)}. Start the server without --restore.`); }
  catch (e) { console.error(`Restore failed: ${e.message}`); process.exitCode = 1; }
  if (accountStore) await accountStore.close().catch(() => {}); if (projects.close) await projects.close().catch(() => {}); if (db && db.close) await db.close().catch(() => {});
  process.exit();
}
const accounts = ACCOUNTS ? createAccounts({ store: accountStore, projects, assets, log }) : null;
const oidc = ACCOUNTS ? createOidc({ issuer: process.env.TV_OIDC_ISSUER, clientId: process.env.TV_OIDC_CLIENT_ID, clientSecret: process.env.TV_OIDC_CLIENT_SECRET, redirectUri: `${PUBLIC_URL}/auth/oidc/callback`, label: process.env.TV_OIDC_LABEL || undefined }) : null;
const reviews = createReviews(projects);
const render = createRenderService({ baseUrl: `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`, log });
// A page the server opens for someone (a render session, an export) is signed in as them, with a session of its own.
const signInAs = async (userId, hours) => {
  const u = await accountStore.getUser(userId), token = await accounts.startSession(u, 'render', hours);
  return { cookie: { name: 'tv_session', value: token }, end: () => accounts.endSession(token) };
};
const jobs = createJobQueue({ dataDir: DATA, render, assets, log, signIn: ACCOUNTS ? (j) => signInAs(j.user, 6) : null,
  noteAsset: ACCOUNTS ? async (j, m) => { const u = await accounts.userById(j.user); if (u) await accounts.noteAsset(u, m.sha256, m.name); } : null });
const listeners = new Set(); // CollaborationService, first form: who is told when a project is saved

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.glb': 'model/gltf-binary', '.mp4': 'video/mp4' };
const json = (res, code, body) => { const s = JSON.stringify(body); res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(s) }); res.end(s); return true; }; // true: answered (accountsApi tells answered from not its call by this)
// ---------- monitoring: errors and metrics (Phase 2.6, on this computer) ----------
const STARTED = Date.now(), ERR_FILE = path.join(DATA, 'logs', 'errors.jsonl');
const recentErrors = []; let errorsTotal = 0, errChain = Promise.resolve();
function noteError(e) {
  const entry = { at: Date.now(), ...e }; errorsTotal++;
  recentErrors.unshift(entry); recentErrors.length = Math.min(recentErrors.length, 100);
  errChain = errChain.then(() => fs.mkdir(path.dirname(ERR_FILE), { recursive: true })).then(() => fs.appendFile(ERR_FILE, JSON.stringify(entry) + '\n')).catch(() => {});
}
const BUCKETS = [0.005, 0.025, 0.1, 0.5, 1, 5, 30];
const metrics = { requests: new Map(), hist: new Map(), uploadBytes: 0, browserErrors: 0 };
function measure(req, res, url) {
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const s = Number(process.hrtime.bigint() - t0) / 1e9, p = url.pathname;
    const route = p.startsWith('/api/') ? '/api/' + (p.split('/')[2] || '') : p.startsWith('/auth/') ? '/auth' : 'static';
    const k = `${route}|${req.method}|${String(res.statusCode)[0]}xx`; metrics.requests.set(k, (metrics.requests.get(k) || 0) + 1);
    const hk = route, hh = metrics.hist.get(hk) || { b: BUCKETS.map(() => 0), sum: 0, n: 0 };
    BUCKETS.forEach((b, i) => { if (s <= b) hh.b[i]++; }); hh.sum += s; hh.n++; metrics.hist.set(hk, hh);
  });
}
let countsCache = { at: 0, v: null };
async function counts() { // listed at most every 30 s: a big server's projects are not read for every scrape
  if (Date.now() - countsCache.at < 30000 && countsCache.v) return countsCache.v;
  const ps = await projects.list(), as = await assets.list();
  countsCache = { at: Date.now(), v: { projects: ps.length, assets: as.length, assetBytes: as.reduce((s, a) => s + (a.size || 0), 0), users: accountStore ? (await accountStore.countUsers()) : null } };
  return countsCache.v;
}
async function metricsText() {
  const c = await counts(), mem = process.memoryUsage(), js = jobs.list(), L = [];
  const g = (name, help, v, type = 'gauge') => { L.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, `${name} ${v}`); };
  L.push('# HELP techvis_http_requests_total Requests answered, by route, method and status class', '# TYPE techvis_http_requests_total counter');
  for (const [k, n] of metrics.requests) { const [route, method, status] = k.split('|'); L.push(`techvis_http_requests_total{route="${route}",method="${method}",status="${status}"} ${n}`); }
  L.push('# HELP techvis_http_request_seconds Time to answer, by route', '# TYPE techvis_http_request_seconds histogram');
  for (const [route, hh] of metrics.hist) { BUCKETS.forEach((b, i) => L.push(`techvis_http_request_seconds_bucket{route="${route}",le="${b}"} ${hh.b[i]}`)); L.push(`techvis_http_request_seconds_bucket{route="${route}",le="+Inf"} ${hh.n}`, `techvis_http_request_seconds_sum{route="${route}"} ${hh.sum.toFixed(6)}`, `techvis_http_request_seconds_count{route="${route}"} ${hh.n}`); }
  g('techvis_uptime_seconds', 'Seconds since the server started', ((Date.now() - STARTED) / 1000).toFixed(0));
  g('techvis_memory_rss_bytes', 'Resident memory', mem.rss);
  g('techvis_projects', 'Projects kept', c.projects); g('techvis_assets', 'Assets kept (scans, 3D models)', c.assets); g('techvis_asset_bytes', 'Bytes of assets kept', c.assetBytes);
  if (c.users != null) g('techvis_accounts', 'Accounts', c.users);
  g('techvis_upload_bytes_total', 'Bytes received in uploads', metrics.uploadBytes, 'counter');
  g('techvis_render_sessions', 'Render sessions open', render.list().length);
  for (const st of ['queued', 'running', 'done', 'failed']) L.push(`techvis_jobs{state="${st}"} ${js.filter((j) => j.state === st).length}`);
  g('techvis_errors_total', 'Errors noted (server and app) since start', errorsTotal, 'counter');
  g('techvis_backup_last_seconds', 'Seconds since the last backup (-1: none this run)', lastBackup ? ((Date.now() - lastBackup.created) / 1000).toFixed(0) : -1);
  g('techvis_listeners', 'Pages listening for saves', listeners.size);
  return L.join('\n') + '\n';
}
// ---------- backups ----------
const BACKUP_DIR = path.resolve(process.env.TV_BACKUP_DIR || path.join(DATA, 'backups')), BACKUP_KEEP = Math.max(1, +(process.env.TV_BACKUP_KEEP || 7)), BACKUP_EVERY = +(process.env.TV_BACKUP_EVERY || 0);
let lastBackup = null, backingUp = null;
function backupNow({ scans = true, note = '' } = {}) {
  if (backingUp) return backingUp; // one at a time: a second request gets the one running
  backingUp = (async () => {
    const dir = path.join(BACKUP_DIR, backupName());
    try {
      const m = await makeBackup({ projects, assets, accountStore }, dir, { scans, note });
      lastBackup = { name: path.basename(dir), ...m };
      const gone = await pruneBackups(BACKUP_DIR, BACKUP_KEEP);
      log(`backup ${path.basename(dir)}: ${m.counts.projects} projects, ${m.counts.assets} assets, ${m.ms} ms${gone.length ? `; removed ${gone.join(', ')}` : ''}`);
      return { name: path.basename(dir), manifest: m, removed: gone };
    } catch (e) { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); noteError({ source: 'server', where: 'backup', message: e.message }); throw e; }
    finally { backingUp = null; }
  })();
  return backingUp;
}
// An asset's bytes, once whoever asked may have them: from the bucket by a signed link (--s3-direct) or through here.
async function sendAsset(res, a, m) {
  if (S3_DIRECT && assets.link && m === 'GET') { res.writeHead(302, { Location: await assets.link(a.sha256, S3_DIRECT), 'Cache-Control': 'no-store' }); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': a.size, 'Cache-Control': 'private, max-age=31536000, immutable', ETag: `"${a.sha256}"` });
  if (m === 'HEAD') return res.end();
  const src = await assets.stream(a.sha256); if (!src) { res.destroy(); return; } // its meta without its bytes: never written that way
  return send(src, res);
}
// The scans and models a project's data names
const assetsOfData = (d) => new Set([...(d.scans || []).map((s) => s.asset), ...(d.props || []).filter((p) => p && p.kind === 'model' && p.p).map((p) => p.p.sha)].filter(Boolean));
// Reviews: each page told when a project's comments or approvals change
const tellReview = (pid) => tell(pid, { review: pid }).catch(() => {});
const reviewRate = new Map();
const fail = (status, msg) => Object.assign(new Error(msg), { status });
async function body(req, limit = 64 << 20) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { if (+req.headers['content-length'] > 0 || req.headers['transfer-encoding']) throw fail(415, 'Send JSON (Content-Type: application/json).'); return {}; }
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw fail(413, 'Too large.'); parts.push(c); }
  if (!n) return {};
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw fail(400, 'Not JSON.'); }
}
const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${SECURE ? '; Secure' : ''}`;
const ipOf = (req) => req.socket.remoteAddress || '';
// Only an address on this site after sign-in: never another site's (an open redirect).
const safeNext = (n) => (typeof n === 'string' && /^\/(?![/\\])/.test(n) ? n : '/');

// The app's own page, marked so the app knows a TechVis server is behind it (store.js pickRepo).
async function sendIndex(res) {
  let html = await fs.readFile(path.join(DIST, 'index.html'), 'utf8');
  const mark = `<script>window.TECHVIS_SERVER = ${JSON.stringify({ name: NAME, mode: 'local-development', auth: ACCOUNTS ? 'accounts' : TOKEN ? 'token' : 'none' })};</script>`;
  html = html.replace('<head>', `<head>\n${mark}`);
  res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }); res.end(html);
}
const PAGES_NEEDING_SIGNIN = new Set(['/', '/index.html', '/remote.html', '/account.html', '/server.html']);
const errRate = new Map();
async function sendStatic(req, res, url, user) {
  const pathname = url.pathname;
  if (ACCOUNTS && !user && PAGES_NEEDING_SIGNIN.has(pathname) && !(pathname === '/' && url.searchParams.has('review'))) { res.writeHead(302, { Location: `/signin.html?next=${encodeURIComponent(pathname + url.search)}`, 'Cache-Control': 'no-store' }); return res.end(); }
  if (pathname === '/' || pathname === '/index.html') return sendIndex(res);
  const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  for (const base of [PUBLIC, DIST]) {
    const file = path.resolve(base, rel);
    if (!file.startsWith(base + path.sep)) continue; // never outside the folder
    const st = await fs.stat(file).catch(() => null);
    if (!st || !st.isFile()) continue;
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    return send(createReadStream(file), res);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
}
// A file out to the client; closed when the client goes away, and a read error ends the reply instead of the server.
const send = (src, res) => pipeline(src, res, () => {});
// Who may call. A page on another site must not be able to drive this server through the user's browser: requests
// that say they come from another origin are refused, and so are requests to a host name that is not this server's
// (DNS rebinding: a site whose name is made to point at 127.0.0.1). With a token, the token decides.
const LOCAL_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`, new URL(PUBLIC_URL).host.toLowerCase()]);
function sameSite(req) {
  if (!TOKEN && !LOCAL_HOSTS.has(String(req.headers.host || '').toLowerCase())) return false;
  const o = req.headers.origin;
  if (o && o !== 'null') { try { if (new URL(o).host.toLowerCase() !== String(req.headers.host || '').toLowerCase()) return false; } catch { return false; } }
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  return true;
}
function authorised(req, url) {
  if (!TOKEN) return true;
  const got = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('token') || cookies(req).tv_token || '';
  const a = Buffer.from(got), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// With accounts: the person this request is from (their session cookie), or null.
async function whoIs(req) {
  if (!ACCOUNTS) return null;
  const t = cookies(req).tv_session; if (!t) return null;
  const s = await accounts.session(t);
  return s && (s.kind === 'web' || s.kind === 'render') && s.userRecord ? s.userRecord : null; // never an 'oidc' or 'reset' one
}
// Saves and deletions are told to every page open on the server; with accounts, only to those who can open the project.
async function tell(pid, msg, except = null) {
  for (const l of listeners) {
    if (l === except) continue;
    if (l.user && !(await accounts.canRead(l.user, pid).catch(() => false))) continue;
    try { l.res.write(`data: ${JSON.stringify(msg)}\n\n`); } catch { /* gone */ }
  }
}
// Who else has a project open, and where their view is (CollaborationService: presence). Each page listening for saves is
// one; it says which project it has open and where its camera is, a few times a second at most while it moves. Kept in
// memory only: a restart forgets it, and each page says again within seconds.
const PRESENCE_COLORS = ['#F9982E', '#5BC0EB', '#9BC53D', '#E55934', '#C17CFF', '#FDE74C', '#3DDC97', '#FF6FB5'];
let presenceN = 0;
const presenceOf = (l) => ({ id: l.id, name: l.name, color: l.color, pid: l.pid, cam: l.cam, look: l.look, at: l.at });
async function presenceLeft(l, pid) { if (pid) await tell(pid, { presence: { id: l.id, pid, gone: true } }, l); }
const mine = (owner, user) => !ACCOUNTS || (owner && owner === user.id);

async function api(req, res, url, user) {
  const p = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent), m = req.method;
  const [what, id, sub, sub2] = p;
  if (what === 'health') return json(res, 200, { app: 'techvis-server', version: '1.0.2', name: NAME, mode: 'local-development', storage: projects.kind, assets: assets.kind, render: render.available, cloud: false, auth: ACCOUNTS ? 'accounts' : TOKEN ? 'token' : 'none', signup: ACCOUNTS ? SIGNUP : null, oidc: oidc ? oidc.label : null });
  const isAdmin = !ACCOUNTS || !!(user && user.admin);
  if (what === 'metrics' && m === 'GET') {
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, ''), mt = process.env.TV_METRICS_TOKEN || '';
    if (!isAdmin && !(mt && bearer.length === mt.length && crypto.timingSafeEqual(Buffer.from(bearer), Buffer.from(mt)))) return json(res, ACCOUNTS && !user ? 401 : 403, { error: 'Metrics are for an admin, or a monitoring system with the metrics token.' });
    const t = await metricsText(); res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(t); return true;
  }
  // A review link: one project, view only, comments and approvals, no account (ReviewService, Phase 5)
  if (what === 'review' && id) {
    const rv = await reviews.byToken(id);
    if (!rv) return json(res, 404, { error: 'This review link has expired or has been withdrawn. Ask for a new one.' });
    const now = Date.now(), rk = rv.link.id, r = reviewRate.get(rk) || { n: 0, t: now }; if (now - r.t > 60000) { r.n = 0; r.t = now; } r.n++; reviewRate.set(rk, r);
    if (r.n > 600 || (m === 'POST' && r.n > 300)) return json(res, 429, { error: 'Too many requests on this review link. Wait a minute.' });
    if (!sub && m === 'GET') {
      const pr = await projects.load(rv.pid); if (!pr) return json(res, 404, { error: 'The project is no longer there.' });
      return json(res, 200, { pid: rv.pid, rev: pr.rev, updated: pr.updated, data: pr.data, role: 'viewer', link: rv.link, review: await reviews.get(rv.pid) });
    }
    if (sub === 'review' && m === 'GET') return json(res, 200, await reviews.get(rv.pid));
    if (sub === 'assets' && sub2 && (m === 'GET' || m === 'HEAD')) {
      const pr = await projects.load(rv.pid), a = pr && assetsOfData(pr.data).has(sub2) ? await assets.info(sub2) : null;
      return a ? sendAsset(res, a, m) : json(res, 404, { error: 'No such asset.' });
    }
    if (sub === 'comments' && m === 'POST') { const b = await body(req, 1 << 14); const c = await reviews.comment(rv.pid, { author: b.author, via: rv.link.id }, b); tellReview(rv.pid); return json(res, 200, c); }
    if (sub === 'approvals' && m === 'POST') { const b = await body(req, 1 << 12); const a = await reviews.approve(rv.pid, { author: b.author, via: rv.link.id }, b); tellReview(rv.pid); return json(res, 200, { approval: a }); }
    return json(res, 404, { error: 'No such call.' });
  }
  if (ACCOUNTS) {
    const r = await accountsApi(req, res, url, user, p); if (r !== undefined) return r;
    if (!user) return json(res, 401, { error: 'Sign in first.', signin: '/signin.html' });
  }
  if (what === 'errors' && !id && m === 'POST') { // the app's own errors: a few a minute from each address, cut short
    const who = user ? `u:${user.id}` : `ip:${ipOf(req)}`, now = Date.now(), r = errRate.get(who) || { n: 0, t: now }; // each person signed in, else each address
    if (now - r.t > 60000) { r.n = 0; r.t = now; } r.n++; errRate.set(who, r);
    if (errRate.size > 10000) errRate.clear();
    if (r.n > 30) return json(res, 429, { error: 'Too many reports.' });
    const b = await body(req, 1 << 14), cut = (s, n) => String(s == null ? '' : s).slice(0, n);
    metrics.browserErrors++;
    noteError({ source: 'app', message: cut(b.message, 500), stack: cut(b.stack, 4000), where: cut(b.where, 300), build: cut(b.build, 40), user: user ? user.id : null });
    return json(res, 200, { ok: true });
  }
  if (what === 'admin') {
    if (!isAdmin) return json(res, 403, { error: 'Only an admin of this server.' });
    if (id === 'status' && m === 'GET') {
      const js = jobs.list();
      return json(res, 200, { server: { version: '1.0.2', name: NAME, mode: 'local-development', started: STARTED, uptime: Date.now() - STARTED, node: process.version, storage: projects.kind, assets: assets.kind, accounts: ACCOUNTS, render: render.available, renderPool: render.poolSize(), memory: process.memoryUsage().rss },
        counts: await counts(), renders: render.list().length, jobs: Object.fromEntries(['queued', 'running', 'done', 'failed'].map((s) => [s, js.filter((j) => j.state === s).length])),
        errors: { total: errorsTotal, recent: recentErrors.slice(0, 20) }, backups: { dir: BACKUP_DIR, every: BACKUP_EVERY, keep: BACKUP_KEEP, running: !!backingUp, list: await listBackups(BACKUP_DIR) } });
    }
    if (id === 'errors' && m === 'GET') return json(res, 200, { total: errorsTotal, errors: recentErrors.slice(0, Math.min(100, +url.searchParams.get('limit') || 50)) });
    if (id === 'backups' && !sub && m === 'GET') return json(res, 200, { dir: BACKUP_DIR, backups: await listBackups(BACKUP_DIR) });
    if (id === 'backups' && !sub && m === 'POST') { const b = await body(req, 1 << 12); const r = await backupNow({ scans: b.scans !== false, note: user ? `by ${user.email}` : 'by hand' }); if (ACCOUNTS) accounts.audit({ team: user.team, user: user.id, action: 'backup.made', target: r.name, ip: ipOf(req) }); return json(res, 200, r); }
    if (id === 'backups' && sub && sub2 === 'verify' && m === 'POST') {
      if (!/^[\w.-]+$/.test(sub)) return json(res, 400, { error: 'Not a backup name.' });
      const v = await verifyBackup(path.join(BACKUP_DIR, sub)); return json(res, 200, { ok: v.ok, problems: v.problems, counts: v.manifest && v.manifest.counts });
    }
    if (id === 'users' && ACCOUNTS && !sub && m === 'GET') return json(res, 200, { users: await accounts.users(user) });
    if (id === 'users' && ACCOUNTS && sub2 === 'reset' && m === 'POST') { const r = await accounts.resetLink(user, sub, ipOf(req)); return json(res, 200, { link: `${PUBLIC_URL}/signin.html?reset=${encodeURIComponent(r.token)}`, user: r.user, expires: r.expires }); }
    return json(res, 404, { error: 'No such call.' });
  }
  if (what === 'projects') {
    if (!id && m === 'GET') { const heads = await projects.list(); return json(res, 200, { projects: ACCOUNTS ? await accounts.listFor(user, heads) : heads }); }
    if (ACCOUNTS && id && !(sub === undefined && m === 'PUT') && !(await accounts.canRead(user, id))) return json(res, 404, { error: 'No such project.' }); // not yours: as if it were not there
    if (id && !sub && m === 'GET') { const r = await projects.load(id, url.searchParams.get('rev')); if (r && ACCOUNTS) r.role = await accounts.projectRole(user, id); return r ? json(res, 200, r) : json(res, 404, { error: 'No such project.' }); }
    if (id && !sub && m === 'PUT') {
      const b = await body(req);
      const how = ACCOUNTS ? await accounts.beforeSave(user, id) : null;
      const r = await projects.save(id, b.baseRev == null ? null : b.baseRev, b.data);
      if (r.conflict) return json(res, 409, { conflict: true, rev: r.rev });
      if (how === 'created' && r.rev === 1) accounts.noteCreated(user, id);
      await tell(id, { pid: id, rev: r.rev, by: user ? user.name : null });
      return json(res, 200, r);
    }
    if (id && sub === 'history' && m === 'GET') return json(res, 200, { history: await projects.history(id) });
    if (id && (sub === 'reviews' || sub === 'comments' || sub === 'approvals')) {
      if (!(await projects.load(id))) return json(res, 404, { error: 'No such project.' });
      const editor = !ACCOUNTS || (await accounts.canWrite(user, id)), who = { author: user ? user.name : null, user: user ? user.id : null, editor };
      if (sub === 'reviews' && !sub2 && m === 'GET') return json(res, 200, await reviews.get(id, { withLinks: editor }));
      if (sub === 'reviews' && !sub2 && m === 'POST') {
        if (!editor) return json(res, 403, { error: 'Only someone who can change the project makes review links.' });
        const b = await body(req, 1 << 12), r = await reviews.makeLink(id, { label: b.label, days: b.days, by: user ? user.name : null });
        if (ACCOUNTS) accounts.audit({ team: user.team, user: user.id, action: 'review.link', target: id, ip: ipOf(req) });
        tellReview(id); return json(res, 200, { link: `${PUBLIC_URL}/?review=${encodeURIComponent(r.token)}`, review: r.link });
      }
      if (sub === 'reviews' && sub2 && m === 'DELETE') { if (!editor) return json(res, 403, { error: 'Only someone who can change the project withdraws a review link.' }); const l = await reviews.revoke(id, sub2); tellReview(id); return json(res, 200, { review: l }); }
      if (sub === 'comments' && !sub2 && m === 'POST') { const b = await body(req, 1 << 14); const c = await reviews.comment(id, { ...who, author: who.author || b.author || 'Someone here' }, b); tellReview(id); return json(res, 200, c); }
      if (sub === 'comments' && sub2 && m === 'PUT') { if (!editor) return json(res, 403, { error: 'Only someone who can change the project resolves a comment.' }); const b = await body(req, 1 << 12); const c = await reviews.resolve(id, sub2, b.resolved, who.author || 'Someone here'); tellReview(id); return json(res, 200, c); }
      if (sub === 'comments' && sub2 && m === 'DELETE') { const r = await reviews.removeComment(id, sub2, who); tellReview(id); return json(res, 200, r); }
      if (sub === 'approvals' && !sub2 && m === 'POST') { const b = await body(req, 1 << 12); const a = await reviews.approve(id, { ...who, author: who.author || b.author || 'Someone here' }, b); tellReview(id); return json(res, 200, { approval: a }); }
      return json(res, 404, { error: 'No such call.' });
    }
    if (id && !sub && m === 'DELETE') {
      if (ACCOUNTS && !(await accounts.canDelete(user, id))) return json(res, 403, { error: 'Only the team\'s owners, or the editor who made it, delete a project.' });
      await projects.remove(id); if (ACCOUNTS) await accounts.afterDelete(user, id); await reviews.forget(id).catch(() => {});
      await tell(id, { pid: id, deleted: true }); return json(res, 200, { ok: true });
    }
    if (ACCOUNTS && id && sub === 'access') {
      if (!sub2 && m === 'GET') return json(res, 200, await accounts.access(user, id));
      if (!sub2 && m === 'POST') { const r = await accounts.share(user, id, await body(req, 1 << 16)); if (r.invite) r.invite.link = `${PUBLIC_URL}/signin.html?invite=${r.invite.token}`; return json(res, 200, r); }
      if (sub2 && m === 'DELETE') { await accounts.unshare(user, id, sub2); return json(res, 200, { ok: true }); }
    }
  }
  if (what === 'meta' && id && !/^[\w.-]{1,80}$/.test(id)) return json(res, 400, { error: 'Not a name.' }); // '#' keys are the server's own (reviews)
  if (what === 'meta' && id) {
    const key = ACCOUNTS ? `${user.id}:${id}` : id; // each person's own "last project"
    if (m === 'GET') return json(res, 200, { value: await projects.getMeta(key) });
    if (m === 'PUT') { const b = await body(req, 1 << 20); await projects.setMeta(key, b.value); return json(res, 200, { ok: true }); }
  }
  if (what === 'presence' && !id && m === 'POST') {
    const b = await body(req, 1 << 12), l = [...listeners].find((x) => x.id === b.id);
    if (!l || (ACCOUNTS && (!l.user || l.user.id !== user.id))) return json(res, 404, { error: 'Not listening.' }); // only your own page's
    const now = Date.now(); if (now - l.t > 1000) { l.t = now; l.n = 0; } if (++l.n > 8) return json(res, 429, { error: 'Too often.' });
    const pid = typeof b.pid === 'string' && /^[a-z0-9][a-z0-9_-]{0,119}$/.test(b.pid) ? b.pid : null;
    if (pid && ACCOUNTS && !(await accounts.canRead(user, pid))) return json(res, 404, { error: 'No such project.' });
    const num = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6) ? a : null;
    const was = l.pid;
    l.pid = pid; l.cam = b.cam && num(b.cam.pos, 3) && num(b.cam.quat, 4) ? { pos: b.cam.pos, quat: b.cam.quat, fov: Number.isFinite(b.cam.fov) ? Math.min(170, Math.max(1, b.cam.fov)) : 50 } : null;
    l.look = typeof b.look === 'string' ? b.look.slice(0, 64) : null; l.at = now;
    if (was && was !== pid) await presenceLeft(l, was);
    if (pid) await tell(pid, { presence: presenceOf(l) }, l);
    // Who is in it already, for a page that has just come in
    const here = []; if (pid && (!was || was !== pid || b.who)) for (const o of listeners) if (o !== l && o.pid === pid) here.push(presenceOf(o));
    return json(res, 200, { ok: true, here });
  }
  if (what === 'events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const l = { res, user, id: crypto.randomBytes(8).toString('hex'), name: user ? user.name : `Someone ${++presenceN}`, color: PRESENCE_COLORS[presenceN % PRESENCE_COLORS.length], pid: null, cam: null, look: null, at: 0, n: 0, t: 0 };
    res.write(': techvis\n\n'); res.write(`data: ${JSON.stringify({ hello: { id: l.id, color: l.color } })}\n\n`); listeners.add(l);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); listeners.delete(l); presenceLeft(l, l.pid).catch(() => {}); });
    return;
  }
  if (what === 'assets') {
    if (!id && m === 'GET') {
      const fp = url.searchParams.get('fp');
      const sha = url.searchParams.get('sha');
      // With accounts, a scan is "already here" only for a team that has it: anyone else sends the bytes (and so shows
      // they have them), and cannot learn whether someone else's scan is on the server.
      if (sha) { const a = await assets.info(sha); return json(res, 200, { asset: a && (!ACCOUNTS || await accounts.teamHasAsset(user, sha)) ? a : null }); } // null: not here (not a 404, which a browser logs as an error)
      if (fp) { const a = await assets.byFingerprint(fp); return json(res, 200, { asset: a && (!ACCOUNTS || await accounts.teamHasAsset(user, a.sha256)) ? a : null }); } // a hint only: the client confirms by SHA-256
      const all = await assets.list();
      if (!ACCOUNTS) return json(res, 200, { assets: all });
      const have = await accounts.assetsFor(user); return json(res, 200, { assets: all.filter((a) => have.has(a.sha256)) });
    }
    if (id && (m === 'GET' || m === 'HEAD')) {
      const a = await assets.info(id); if (!a || (ACCOUNTS && !(await accounts.canReadAsset(user, id, await projects.list())))) return json(res, 404, { error: 'No such asset.' });
      return sendAsset(res, a, m);
    }
  }
  if (what === 'uploads') {
    if (!id && m === 'POST') return json(res, 200, await assets.startUpload({ ...(await body(req, 1 << 16)), owner: user ? user.id : null }));
    const u = id ? await assets.uploadStatus(id) : null;
    if (id && (!u || !mine(u.owner, user))) return json(res, 404, { error: 'No such upload.' }); // someone else's upload is not there for you
    if (id && !sub && m === 'GET') return json(res, 200, u);
    if (id && !sub && m === 'PUT') { const at = +url.searchParams.get('offset'), r = await assets.putPiece(id, at, req); if (r.ok) metrics.uploadBytes += r.offset - at; return json(res, r.ok ? 200 : 409, r); }
    if (id && sub === 'complete' && m === 'POST') { const r = await assets.completeUpload(id); if (r.ok && ACCOUNTS) await accounts.noteAsset(user, r.asset.sha256, r.asset.name); return json(res, r.ok ? 200 : 409, r); }
  }
  if (what === 'render') {
    if (!id && m === 'GET') return json(res, 200, { available: render.available, sessions: render.list(ACCOUNTS ? user.id : null) });
    if (!id && m === 'POST') {
      const b = await body(req, 1 << 16);
      if (ACCOUNTS && b.project && !(await accounts.canRead(user, b.project))) return json(res, 404, { error: 'No such project.' });
      if (render.list().length >= MAX_SESSIONS) return json(res, 503, { error: `${MAX_SESSIONS} render sessions are open, the most this server runs at once. Close one first.` });
      const who = ACCOUNTS ? await signInAs(user.id, 12) : null;
      try { return json(res, 200, await render.open({ project: b.project || null, w: b.w, h: b.h, cookie: who && who.cookie, user: user ? user.id : null, onClose: who && who.end })); }
      catch (e) { if (who) await who.end(); throw e; }
    }
    const s = id ? render.get(id) : null;
    if (id && ACCOUNTS && (!s || s.user !== user.id)) return json(res, 404, { error: 'No such render session.' });
    if (id && sub === 'stream' && m === 'GET') return render.stream(id, req, res);
    if (id && sub === 'frame' && m === 'GET') { const jpg = await render.frame(id, +url.searchParams.get('q') || 85); if (!jpg) return json(res, 404, { error: 'No such render session.' }); res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); return res.end(jpg); }
    if (id && sub === 'webrtc' && m === 'POST') { const b = await body(req, 1 << 16); return json(res, 200, await render.webrtc(id, b.sdp, { trickle: !!b.trickle })); }
    if (id && sub === 'ice' && m === 'POST') return json(res, 200, await render.ice(id, (await body(req, 1 << 12)).candidate));
    if (id && sub === 'ice' && m === 'GET') return json(res, 200, await render.iceOut(id, +url.searchParams.get('after') || 0));
    if (id && sub === 'bitrate' && m === 'POST') return json(res, 200, await render.bitrate(id, (await body(req, 1 << 10)).kbps));
    if (id && sub === 'input' && m === 'POST') return json(res, 200, await render.input(id, (await body(req, 1 << 20)).events));
    if (id && sub === 'command' && m === 'POST') return json(res, 200, { result: await render.command(id, await body(req, 1 << 16)) });
    if (id && !sub && m === 'DELETE') { await render.close(id); return json(res, 200, { ok: true }); }
  }
  if (what === 'jobs') {
    if (!id && m === 'GET') return json(res, 200, { jobs: jobs.list(ACCOUNTS ? user.id : null) });
    if (!id && m === 'POST') {
      const b = await body(req, 1 << 16);
      if (b.type === 'convert-scan') {
        if (ACCOUNTS && !(typeof b.asset === 'string' && await accounts.canReadAsset(user, b.asset, await projects.list()))) return json(res, 404, { error: 'No such scan.' });
        const j = await jobs.add({ type: b.type, asset: b.asset, kind: b.kind, fraction: b.fraction, sh: b.sh, user: user ? user.id : null });
        if (ACCOUNTS) accounts.audit({ team: user.team, user: user.id, action: 'scan.converting', target: `${b.kind} ${b.asset.slice(0, 12)}` });
        return json(res, 200, j);
      }
      if (ACCOUNTS && !(await accounts.canRead(user, b.project))) return json(res, 404, { error: 'No such project.' });
      const j = await jobs.add({ type: b.type, project: b.project, size: b.size, shot: b.shot, t: b.t, user: user ? user.id : null });
      if (ACCOUNTS) accounts.audit({ team: user.team, user: user.id, action: 'export.started', target: b.project });
      return json(res, 200, j);
    }
    const j = id ? jobs.get(id) : null;
    if (id && (!j || !mine(j.user, user))) return json(res, 404, { error: 'No such job.' });
    if (id && !sub && m === 'GET') return json(res, 200, j);
    if (id && sub === 'result' && m === 'GET') {
      const f = jobs.resultFile(j); if (!f) return json(res, 404, { error: 'No result yet.' });
      const st = await fs.stat(f);
      res.writeHead(200, { 'Content-Type': j.result.type || 'video/mp4', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename="${(j.result.name || 'previs.mp4').replace(/[^\w .()-]/g, '_')}"` });
      return send(createReadStream(f), res);
    }
  }
  return json(res, 404, { error: 'No such call.' });
}

// The account calls. Returns undefined for a call that is not one of them.
async function accountsApi(req, res, url, user, [what, id, sub, sub2]) {
  const m = req.method, ip = ipOf(req);
  const signedIn = async (u, extra = {}) => { const t = await accounts.startSession(u); res.setHeader('Set-Cookie', cookie('tv_session', t, 30 * 86400)); return json(res, 200, { ...(await accounts.me(u)), ...extra }); };
  if (what === 'auth') {
    if (id === 'signup' && m === 'POST') {
      const b = await body(req, 1 << 16);
      const inv = b.invite ? await accounts.peekInvite(b.invite) : null;
      if (SIGNUP === 'invite' && !inv) return json(res, 403, { error: 'New accounts here need an invitation. Ask a team owner for a link.' });
      if (SIGNUP === 'invite' && inv.email && inv.email !== String(b.email || '').trim().toLowerCase()) return json(res, 403, { error: `This invitation is for ${inv.email}.` });
      const u = await accounts.signup(b, ip);
      const joined = b.invite ? await accounts.acceptInvite(u, b.invite).catch((e) => ({ error: e.message })) : null;
      return signedIn(u, { joined });
    }
    if (id === 'reset' && sub === 'peek' && m === 'GET') { const s = await accounts.session(url.searchParams.get('token'), 'reset'); return json(res, 200, { reset: s && s.userRecord ? { email: s.userRecord.email, name: s.userRecord.name } : null }); }
    if (id === 'reset' && !sub && m === 'POST') { const b = await body(req, 1 << 16); const u = await accounts.resetPassword(String(b.token || ''), b.password, ip); return signedIn(u); }
    if (id === 'session' && m === 'GET') return json(res, 200, { user: user ? accounts.publicUser(user) : null }); // signed in or not, without a 401 the browser logs as an error
    if (id === 'signin' && m === 'POST') { const b = await body(req, 1 << 16); return signedIn(await accounts.signin(b, ip)); }
    if (id === 'signout' && m === 'POST') { await accounts.endSession(cookies(req).tv_session); if (user) accounts.audit({ team: user.team, user: user.id, action: 'signout', ip }); res.setHeader('Set-Cookie', cookie('tv_session', '', 0)); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'No such call.' });
  }
  if (what === 'invites' && id === 'peek' && m === 'GET') return json(res, 200, { invite: await accounts.peekInvite(url.searchParams.get('token')) });
  if (!user) return undefined; // everything below needs someone signed in
  if (what === 'me') {
    if (!id && m === 'GET') return json(res, 200, await accounts.me(user));
    if (!id && m === 'PUT') { await accounts.updateMe(user, await body(req, 1 << 16)); return json(res, 200, await accounts.me(await accountStore.getUser(user.id))); }
    if (id === 'password' && m === 'PUT') { await accounts.changePassword(user, await body(req, 1 << 16), ip); return signedIn(await accountStore.getUser(user.id)); } // everywhere else signed out; here, a new session
  }
  if (what === 'teams') {
    if (!id && m === 'POST') return json(res, 200, await accounts.createTeam(user, await body(req, 1 << 16)));
    if (id && !sub && m === 'GET') return json(res, 200, await accounts.team(user, id));
    if (id && sub === 'members' && sub2 && m === 'PUT') { await accounts.setMember(user, id, sub2, (await body(req, 1 << 16)).role); return json(res, 200, { ok: true }); }
    if (id && sub === 'members' && sub2 && m === 'DELETE') { await accounts.removeMember(user, id, sub2); return json(res, 200, { ok: true }); }
  }
  if (what === 'invites') {
    if (!id && m === 'POST') { const r = await accounts.invite(user, await body(req, 1 << 16)); return json(res, 200, { ...r, link: `${PUBLIC_URL}/signin.html?invite=${r.token}` }); }
    if (id === 'accept' && m === 'POST') return json(res, 200, await accounts.acceptInvite(user, (await body(req, 1 << 16)).token));
    if (id && m === 'DELETE') { await accounts.cancelInvite(user, id); return json(res, 200, { ok: true }); }
  }
  if (what === 'audit' && m === 'GET') return json(res, 200, { log: await accounts.auditFor(user, url.searchParams.get('team'), +url.searchParams.get('limit') || 200) });
  return undefined;
}

// Sign-in with an identity provider: off there with a state, a nonce and a PKCE secret kept here (a short-lived
// 'oidc' session keyed by a cookie), and back: checked, then signed in as the account it names.
async function oidcRoute(req, res, url) {
  const redirect = (to, setCookie) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', ...(setCookie ? { 'Set-Cookie': setCookie } : {}) }); res.end(); };
  if (!oidc) return redirect('/signin.html?error=' + encodeURIComponent('Sign-in with an organisation account is not set up on this server.'));
  if (url.pathname === '/auth/oidc/start') {
    const { url: to, saved } = await oidc.begin();
    const key = await accounts.startSession(null, 'oidc', 0.25, { saved, next: safeNext(url.searchParams.get('next')) });
    return redirect(to, cookie('tv_oidc', key, 900));
  }
  if (url.pathname === '/auth/oidc/callback') {
    const key = cookies(req).tv_oidc, s = key ? await accounts.session(key, 'oidc') : null;
    if (key) await accounts.endSession(key); // one use
    try {
      const who = await oidc.finish(Object.fromEntries(url.searchParams), s && s.data && s.data.saved);
      const u = await accounts.signinExternal(who, ipOf(req));
      const t = await accounts.startSession(u);
      res.writeHead(302, { Location: safeNext(s.data.next), 'Cache-Control': 'no-store', 'Set-Cookie': [cookie('tv_session', t, 30 * 86400), cookie('tv_oidc', '', 0)] });
      return res.end();
    } catch (e) {
      log('oidc sign-in refused:', e.message);
      return redirect('/signin.html?error=' + encodeURIComponent(e.status && e.status < 500 ? e.message : 'The sign-in did not work. Try again.'), cookie('tv_oidc', '', 0));
    }
  }
  return redirect('/signin.html');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  measure(req, res, url);
  try {
    if (url.pathname.startsWith('/api/')) {
      if (!sameSite(req)) return json(res, 403, { error: 'Not from this server\'s own pages.' });
      if (!authorised(req, url)) return json(res, 401, { error: 'Sign in first.' });
      return await api(req, res, url, await whoIs(req));
    }
    if (ACCOUNTS && url.pathname.startsWith('/auth/oidc/')) return await oidcRoute(req, res, url);
    if (TOKEN && url.searchParams.get('token') && authorised(req, url)) res.setHeader('Set-Cookie', `tv_token=${TOKEN}; HttpOnly; SameSite=Strict; Path=/`);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Not allowed.' });
    return await sendStatic(req, res, url, await whoIs(req));
  } catch (err) {
    const code = err.status || 500;
    if (code === 500) { log('error', req.method, url.pathname, err.stack || err); noteError({ source: 'server', method: req.method, where: url.pathname, message: err.message, stack: String(err.stack || '').slice(0, 4000) }); }
    if (!res.headersSent) json(res, code, { error: code === 500 ? 'The server failed: ' + err.message : err.message }); else res.end();
  }
});
server.requestTimeout = 0; // uploads of large scans take as long as they take
await assets.ready; await jobs.ready;
if (!(await fs.stat(path.join(DIST, 'index.html')).catch(() => null))) console.warn('dist/index.html is missing: build the app first (perl build-no-node.pl).');
server.listen(PORT, HOST, () => {
  log(`TechVis server, LOCAL DEVELOPMENT (not a cloud deployment): http://${HOST}:${PORT}/`);
  log(`projects: ${projects.kind}${DB && DB !== 'pglite' ? ` (${DB.replace(/\/\/[^@/]*@/, '//…@')})` : ''}; assets: ${assets.kind}${assets.where ? ` (${assets.where})` : ''}`);
  log(`data in ${DATA}; render service ${render.available ? 'ready (Playwright found)' : 'not available (Playwright not found)'}${TOKEN ? '; a token is required' : ''}`);
  if (ACCOUNTS) log(`accounts: sign-in at ${PUBLIC_URL}/signin.html; new accounts ${SIGNUP === 'open' ? 'open to anyone who can reach this server' : 'by invitation'}${oidc ? `; also with ${oidc.label} (${oidc.issuer})` : ''}`);
});
const reaper = setInterval(() => render.reap(), 60000);
render.warmUp({ accounts: ACCOUNTS });
const backups = BACKUP_EVERY > 0 ? setInterval(() => backupNow({ note: 'scheduled' }).catch((e) => log('backup failed:', e.message)), BACKUP_EVERY * 3600e3) : null;
if (BACKUP_EVERY > 0) log(`a backup every ${BACKUP_EVERY} h into ${BACKUP_DIR}, the newest ${BACKUP_KEEP} kept`);
const stop = async () => { clearInterval(reaper); if (backups) clearInterval(backups); await errChain; server.close(); await render.shutdown().catch(() => {}); if (accountStore) await accountStore.close().catch(() => {}); if (projects.close) await projects.close().catch(() => {}); if (db) await db.close().catch(() => {}); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
