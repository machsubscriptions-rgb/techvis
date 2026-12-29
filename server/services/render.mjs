// RenderService and RenderSessionManager. LOCAL DEVELOPMENT IMPLEMENTATION (proof of concept): the scan is drawn on the
// server by the TechVis app itself, running in a browser the server starts (headless Chrome, on the GPU where the machine
// has one), and the picture is sent to a thin client that needs no 3D graphics of its own. The thin client's mouse and
// keys are sent back and played into that browser, so everything the app does works from the thin client: moving the
// camera, selecting and moving people and kit, the panels, saving. In a cloud deployment the same interface would run on
// GPU instances (see docs/research/render.md for the options and docs/COST_MODEL.md for what they cost).
//
// Pictures go out as JPEG frames pushed by Chrome's screencast (only when the picture changes), served to the client as
// an MJPEG stream (multipart/x-mixed-replace), which an <img> shows with no script and no WebGL.
import { createRequire } from 'module';
import crypto from 'crypto';
import path from 'path';

function loadPlaywright() {
  const tries = [process.env.TV_PLAYWRIGHT, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean).map((p) => path.join(p, 'playwright')), 'playwright', 'playwright-core'].filter(Boolean);
  const req = createRequire(import.meta.url);
  for (const t of tries) { try { return req(t); } catch { /* next */ } }
  return null;
}

// WebRTC: the page captures its own tab (getDisplayMedia, the 'browser' surface: in headless Chrome the 'screen' is blank)
// and sends it as video. These let it do so with nobody to press Share, and offer the host's real address, not an mDNS name.
const RTC_ARGS = ['--auto-accept-this-tab-capture', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'];
const RTC_KBPS = +(process.env.TV_RTC_KBPS || 6000); // the cost model's 3–6 Mbit/s: the most a session is sent
const RTC_MIN_KBPS = 500;
// ICE servers for both ends (TV_ICE_SERVERS, JSON: [{ "urls": "turn:turn.example.com:3478", "username": "…", "credential": "…" }]).
// None by default, which is enough on one machine or a LAN. Across the internet a TURN relay is needed; passing its
// address through is tested here, the relay itself is NOT (there is none on this computer).
export function iceServers() {
  try { const v = JSON.parse(process.env.TV_ICE_SERVERS || '[]'); return Array.isArray(v) ? v.filter((s) => s && (typeof s.urls === 'string' || Array.isArray(s.urls))) : []; }
  catch { return []; }
}
// Sessions started ahead of time (TV_RENDER_POOL=n): the app already open and booted, without a project, so a new session
// only opens its project. Only without accounts: a warm page has nobody signed in, and with accounts it would have to be
// the person asking. With accounts the browser itself is started ahead instead.
const POOL = Math.max(0, Math.min(8, +(process.env.TV_RENDER_POOL || 0)));

export function createRenderService({ baseUrl, log = console.log }) {
  const pw = loadPlaywright();
  let browserP = null;
  const sessions = new Map();
  const channel = process.env.TV_RENDER_CHANNEL || 'chrome';
  // On a machine with a graphics card the headless browser draws with it; TV_RENDER_GL=software forces the CPU (SwiftShader).
  const glArgs = process.env.TV_RENDER_GL === 'software' ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];
  const browser = () => {
    if (!pw) return Promise.reject(Object.assign(new Error('The render service needs Playwright (npm install playwright-core) and Chrome on the server.'), { status: 501 }));
    if (!browserP) browserP = pw.chromium.launch({ channel, headless: true, args: [...glArgs, '--autoplay-policy=no-user-gesture-required', ...RTC_ARGS] }).catch((err) => { browserP = null; throw err; });
    return browserP;
  };
  // A page of the app, in this server's mode, on a project. Used by sessions and by jobs.
  // cookie: with accounts, the session the page is signed in with (the person who asked for it: it sees and saves only
  // what they may).
  async function openApp({ project, w = 1280, h = 800, cookie = null }) {
    const b = await browser();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, acceptDownloads: true });
    try {
      if (cookie) await ctx.addCookies([{ ...cookie, url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${baseUrl}/?host=render${project ? `&project=${encodeURIComponent(project)}` : ''}`);
      await page.waitForFunction(() => !!window.__techvis, null, { timeout: 60000 });
      await page.evaluate(() => window.__techvis.booted);
      const gl = await page.evaluate(() => { const g = window.__techvis.VW.renderer.getContext(), d = g.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
      return { ctx, page, errors, gl };
    } catch (err) { await ctx.close().catch(() => {}); throw err; } // a page that never came up is not left running
  }
  // Wait until every scan the project names is loaded (from the server's copy, viewer autoload) or none can be.
  async function scansReady(page, timeout = 600000) {
    await page.waitForFunction(() => { const T = window.__techvis; return !T.VW.loadState.active && !T.serverLoading(); }, null, { timeout });
  }
  // A viewer on a slow link gets the newest frame when it can take one; frames are not queued up for it in memory.
  // ---------- the pool ----------
  const warm = [];
  let filling = false;
  async function fill() {
    if (filling || !pw) return; filling = true;
    try { while (warm.length < POOL) { const app = await openApp({ project: null, w: 1280, h: 800 }).catch((err) => { log(`render pool: a page did not start: ${err.message}`); return null; }); if (!app) break; warm.push(app); } }
    finally { filling = false; }
  }
  async function takeWarm(project, w, h) {
    const app = warm.shift(); if (!app) return null;
    setTimeout(fill, 100); // another one, in the background
    try {
      await app.page.setViewportSize({ width: w, height: h });
      if (project) { const ok = await app.page.evaluate(async (pid) => { await window.__techvis.openStored(pid); return window.__techvis.store.pid === pid; }, project); if (!ok) throw new Error('The project did not open.'); }
      return app;
    } catch (err) { await app.ctx.close().catch(() => {}); log(`render pool: a warm page could not take the session (${err.message}); starting one`); return null; }
  }
  const send = (res, jpg) => { if (res.writableLength > (2 << 20)) return; try { res.write(`--tvframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`); res.write(jpg); res.write('\r\n'); } catch { /* gone */ } };
  return {
    available: !!pw,
    openApp, scansReady,
    // Start the pool (or, with accounts, just the browser) so the first session does not wait for it.
    warmUp({ accounts = false } = {}) { if (!pw) return; if (POOL && !accounts) { fill(); log(`render pool: ${POOL} app ${POOL === 1 ? 'page' : 'pages'} kept ready`); } else browser().catch(() => {}); },
    poolSize: () => warm.length,
    async open({ project, w = 1280, h = 800, cookie = null, user = null, onClose = null }) {
      w = Math.max(320, Math.min(2560, w | 0)); h = Math.max(240, Math.min(1600, h | 0));
      const t0 = Date.now();
      const warmApp = cookie ? null : await takeWarm(project, w, h), app = warmApp || await openApp({ project, w, h, cookie });
      const id = 'r-' + crypto.randomBytes(8).toString('hex');
      const s = { id, ...app, w, h, project, user, onClose, clients: new Set(), last: null, frames: 0, created: Date.now(), seen: Date.now(), kbps: RTC_KBPS, warm: !!warmApp, ms: 0 };
      try { s.cdp = await app.ctx.newCDPSession(app.page); } catch (err) { await app.ctx.close().catch(() => {}); throw err; }
      s.cdp.on('Page.screencastFrame', (f) => {
        s.last = Buffer.from(f.data, 'base64'); s.frames++;
        for (const res of s.clients) send(res, s.last);
        s.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      });
      try { await s.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: w, maxHeight: h, everyNthFrame: 1 }); }
      catch (err) { await app.ctx.close().catch(() => {}); throw err; }
      sessions.set(id, s);
      s.ms = Date.now() - t0;
      log(`render session ${id} on ${project || 'a new project'}, ${w} x ${h}, drawn with ${app.gl}, ready in ${s.ms} ms${s.warm ? ' (from the pool)' : ''}`);
      return { id, w, h, gl: app.gl, ms: s.ms, warm: s.warm, iceServers: iceServers(), maxKbps: RTC_KBPS, minKbps: RTC_MIN_KBPS };
    },
    get: (id) => sessions.get(id) || null,
    list: (user) => [...sessions.values()].filter((s) => !user || s.user === user).map((s) => ({ id: s.id, project: s.project, w: s.w, h: s.h, frames: s.frames, clients: s.clients.size, gl: s.gl, created: s.created })),
    stream(id, req, res) {
      const s = sessions.get(id); if (!s) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=tvframe', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      s.clients.add(res); s.seen = Date.now();
      if (s.last) send(res, s.last);
      req.on('close', () => { s.clients.delete(res); s.seen = Date.now(); });
    },
    // WebRTC (H.264 where the client asks for it): the client's offer in, the page's answer out. ICE is gathered whole before
    // the answer is sent (no trickle), which is enough on one machine or a LAN; across the internet it needs a TURN relay.
    // trickle: answer at once, and the candidates go both ways as they are found (ice() and iceOut()), which connects
    // sooner than gathering them all first.
    async webrtc(id, sdp, { trickle = false } = {}) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      if (typeof sdp !== 'string' || sdp.length > 20000) throw Object.assign(new Error('Not an offer.'), { status: 400 });
      s.seen = Date.now();
      const answer = await s.page.evaluate(async ({ sdp, kbps, ice, trickle }) => {
        const R = window.__tvRtc || (window.__tvRtc = {});
        if (!R.stream || !R.stream.active) {
          R.stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 60, max: 60 } }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
          R.stream.getVideoTracks()[0].contentHint = 'detail'; // panels and text stay sharp; a move may drop frames before it blurs
        }
        if (R.pc) R.pc.close();
        const pc = R.pc = new RTCPeerConnection({ iceServers: ice });
        R.cands = []; R.done = false;
        pc.onicecandidate = (e) => { if (e.candidate) R.cands.push(e.candidate.toJSON()); else R.done = true; };
        await pc.setRemoteDescription({ type: 'offer', sdp });
        const tr = pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
        if (!tr) throw new Error('The offer asks for no video.');
        tr.direction = 'sendonly';
        await tr.sender.replaceTrack(R.stream.getVideoTracks()[0]);
        R.sender = tr.sender;
        await pc.setLocalDescription(await pc.createAnswer());
        if (!trickle) await new Promise((res) => { if (pc.iceGatheringState === 'complete') return res(); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') res(); }); setTimeout(res, 3000); });
        const p = tr.sender.getParameters();
        if (p.encodings && p.encodings.length) { p.encodings[0].maxBitrate = kbps * 1000; p.encodings[0].maxFramerate = 60; p.degradationPreference = 'maintain-resolution'; await tr.sender.setParameters(p).catch(() => {}); }
        return { sdp: pc.localDescription.sdp, ice: pc.getConfiguration().iceServers || [] };
      }, { sdp, kbps: s.kbps, ice: iceServers(), trickle: !!trickle });
      s.rtc = (s.rtc || 0) + 1;
      return { sdp: answer.sdp, iceServers: answer.ice, maxKbps: RTC_KBPS, kbps: s.kbps, trickle: !!trickle };
    },
    // A candidate the thin client found, for the page; and the page's own, from the n-th on (done: all of them found).
    async ice(id, candidate) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      if (!candidate || typeof candidate.candidate !== 'string' || candidate.candidate.length > 1000) throw Object.assign(new Error('Not a candidate.'), { status: 400 });
      s.seen = Date.now();
      await s.page.evaluate((c) => window.__tvRtc && window.__tvRtc.pc && window.__tvRtc.pc.addIceCandidate(c), { candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? null, sdpMLineIndex: candidate.sdpMLineIndex ?? null });
      return { ok: true };
    },
    async iceOut(id, after = 0) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      return s.page.evaluate((n) => { const R = window.__tvRtc || {}; return { candidates: (R.cands || []).slice(n), next: (R.cands || []).length, done: !!R.done }; }, Math.max(0, after | 0));
    },
    // The most the video may use, asked for by the thin client as its connection allows (adaptive bitrate). Within
    // RTC_MIN_KBPS and RTC_KBPS. WebRTC's own congestion control still works below it.
    async bitrate(id, kbps) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      const k = Math.round(Math.min(RTC_KBPS, Math.max(RTC_MIN_KBPS, +kbps || RTC_KBPS)));
      const got = await s.page.evaluate(async (k) => {
        const R = window.__tvRtc; if (!R || !R.sender) return null;
        const p = R.sender.getParameters(); if (!p.encodings || !p.encodings.length) return null;
        p.encodings[0].maxBitrate = k * 1000; await R.sender.setParameters(p);
        return R.sender.getParameters().encodings[0].maxBitrate / 1000;
      }, k);
      if (got != null) s.kbps = got;
      return { kbps: got, asked: k };
    },
    // One picture, sharper than the video: the still the thin client shows over the video once the view settles.
    async frame(id, quality = 85) { const s = sessions.get(id); if (!s) return null; s.seen = Date.now(); return s.page.screenshot({ type: 'jpeg', quality: Math.max(30, Math.min(100, quality | 0 || 85)) }); },
    // Mouse and keys from the thin client, in its order. Positions are in the session's own pixels.
    async input(id, events) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      s.seen = Date.now();
      const m = s.page.mouse, k = s.page.keyboard;
      for (const e of events || []) {
        if (e.t === 'move') await m.move(e.x, e.y);
        else if (e.t === 'down') { await m.move(e.x, e.y); await m.down({ button: e.b || 'left' }); }
        else if (e.t === 'up') { await m.move(e.x, e.y); await m.up({ button: e.b || 'left' }); }
        else if (e.t === 'wheel') { await m.move(e.x, e.y); await m.wheel(e.dx || 0, e.dy || 0); }
        else if (e.t === 'kd') await k.down(e.k);
        else if (e.t === 'ku') await k.up(e.k);
        else if (e.t === 'text') await k.insertText(String(e.s || '').slice(0, 2000));
      }
      // Whether a text box has the keys now: the thin client then pastes its clipboard as text, not as the app's Ctrl+V.
      const typing = await s.page.evaluate(() => { const a = document.activeElement; return !!a && ((a.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|color|file)$/i.test(a.type)) || a.tagName === 'TEXTAREA' || a.isContentEditable); }).catch(() => false);
      return { ok: true, typing };
    },
    // What the thin client cannot do through the picture: bring in a scan that was uploaded to the server.
    async command(id, c) {
      const s = sessions.get(id); if (!s) throw Object.assign(new Error('No such render session.'), { status: 404 });
      if (c.cmd === 'loadAsset') return s.page.evaluate((a) => window.__techvis.loadServerScan(a.sha, a.name), { sha: c.sha, name: c.name });
      if (c.cmd === 'state') return s.page.evaluate(() => {
        const T = window.__techvis, S = T.A.S, U = T.A.U, sel = U.sel ? [...S.props, ...S.shots].find((x) => x.id === U.sel.id) : null, r3 = (a) => a.map((v) => Math.round(v * 1000) / 1000);
        return { name: S.name, pid: T.store.pid, rev: T.store.rev, saved: T.store.state, playing: !!(U.playing || U.cutPlaying || U.recording), scans: S.scans.map((x) => ({ file: x.file, loaded: T.VW.RT.has(x.id), asset: x.asset })), shots: S.shots.length, props: S.props.length,
          people: S.props.map((p) => ({ id: p.id, name: p.name, pos: r3(p.pos) })), selected: sel ? sel.name : null, camera: r3(T.VW.cam.position.toArray()) };
      });
      // Where something is on the picture, in the session's pixels: for a thin client that draws labels over the stream,
      // or points at what it means. what: 'gizmo' (the arrows of what is selected) or a person or piece of kit by name.
      if (c.cmd === 'screen') return s.page.evaluate((c) => {
        const T = window.__techvis, cam = T.VW.cam, r = T.VW.renderer.domElement.getBoundingClientRect(), V = cam.position.constructor;
        let v = null;
        if (c.what === 'gizmo') { const m = T.IT.gizmo.middle(); return m ? { x: Math.round(r.left + m.x), y: Math.round(r.top + m.y), inView: m.x >= 0 && m.y >= 0 && m.x <= r.width && m.y <= r.height } : null; }
        { const p = T.A.S.props.find((x) => x.name === c.what || x.id === c.what); if (p) v = new V(p.pos[0], p.pos[1] + (c.up || 0), p.pos[2]); }
        if (!v) return null;
        v.project(cam);
        return { x: Math.round(r.left + (v.x * 0.5 + 0.5) * r.width), y: Math.round(r.top + (-v.y * 0.5 + 0.5) * r.height), inView: v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 };
      }, c);
      // Where an element of the app is on the picture (its middle, in the session's pixels): a CSS selector.
      if (c.cmd === 'where') return s.page.evaluate((sel) => { const e = document.querySelector(String(sel)); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) }; }, c.selector);
      throw Object.assign(new Error('Unknown command.'), { status: 400 });
    },
    async close(id) {
      const s = sessions.get(id); if (!s) return;
      await s.page.evaluate(() => { const R = window.__tvRtc; if (R) { if (R.pc) R.pc.close(); if (R.stream) R.stream.getTracks().forEach((t) => t.stop()); } }).catch(() => {});
      sessions.delete(id);
      for (const res of s.clients) { try { res.end(); } catch { /* gone */ } }
      try { await s.page.evaluate(() => window.__techvis.flush()); } catch { /* closed */ }
      await s.ctx.close().catch(() => {});
      if (s.onClose) await Promise.resolve(s.onClose()).catch(() => {});
      log(`render session ${id} closed`);
    },
    // Sessions nobody has watched or touched for a while are closed, so a forgotten tab does not keep a GPU busy.
    reap(idleMs = 5 * 60000) { for (const s of sessions.values()) if (!s.clients.size && Date.now() - s.seen > idleMs) this.close(s.id); },
    async shutdown() { for (const id of [...sessions.keys()]) await this.close(id); if (browserP) (await browserP.catch(() => null))?.close(); },
  };
}
