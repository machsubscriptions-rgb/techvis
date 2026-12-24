// The tutorial: a card beside the real control that asks you to click it, and moves on once you have. It runs over the
// app as it is, so what you learn is the app itself. main.js makes one (createTour) and hands it what it needs (app).
//
// A step: { id, ch, title, act, why, target, dock, prep, base, done, auto, hold }
//   act      what to do, one line. why: what it is for.
//   target   the control to point at: () => an element, or null. dock 'bl' or 'br': the card sits in that corner of the
//            window, for steps done in the view itself (view: true) or in a dialog: 'bl' is over the left panel, clear
//            of the picture. clear: nothing is darkened, for steps where the picture is what you look at.
//   prep     puts the app where the step can be done. It does nothing when it is there already, so Back, a chapter
//            picked by hand and "Take me back to it" all use it.
//   base     what is remembered as the step begins; done(base) says it has been done. auto does it for you.
// Nothing is locked: every other control works all the while, and the cross ends it at any point.
import { h, icon } from './core.js';

const TICK = 120;

export function createTour({ ui, saveUi, steps, chapters, begin, finish, cleanup, elsewhere }) {
  let at = -1, base = null, timer = 0, lostFor = 0, going = 0, busy = false, info = null, key = '';
  const layer = h('div', { id: 'tour', hidden: true }), ring = h('i', { class: 'tour-ring', hidden: true });
  const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-labelledby': 'tourT', 'aria-live': 'polite' });
  layer.append(ring, card); document.body.append(layer);
  const running = () => at >= 0, step = () => steps[at];
  const val = (x) => (typeof x === 'function' ? x() : x);
  const b = (label, fn, cls = '', title) => h('button', { class: 'btn ' + cls, title, onclick: fn }, label);
  const shut = (fn, title) => h('button', { class: 'btn ghost x tour-x', title, 'aria-label': title, onclick: fn }, icon('close'));

  // ---------- where the card goes ----------
  const box = (el) => { if (!el || !el.isConnected) return null; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth ? r : null; };
  const meet = (a, r) => Math.max(0, Math.min(a.x + a.w, r.right) - Math.max(a.x, r.left)) * Math.max(0, Math.min(a.y + a.h, r.bottom) - Math.max(a.y, r.top));
  function place(r) {
    const w = card.offsetWidth, hh = card.offsetHeight, W = innerWidth, H = innerHeight, G = 16, M = 12, s = running() ? step() : null;
    const fit = (x, y) => ({ x: Math.max(M, Math.min(W - w - M, x)), y: Math.max(M, Math.min(H - hh - M, y)), w, h: hh });
    let p;
    if (!s || at === steps.length) p = fit((W - w) / 2, (H - hh) / 2);
    else if (W < 640) p = fit((W - w) / 2, r && !val(s.view) && r.top > H / 2 ? M : H); // a phone: the half the control is not in
    else if (val(s.dock) || !r) { const st = box(document.getElementById(document.getElementById('left') ? 'left' : 'stage')) || { bottom: H }; p = val(s.dock) === 'br' ? fit(W, H) : fit(M, st.bottom - hh - M); }
    else { // below, to the right, to the left, above: the first that leaves the control clear
      const c = [fit(r.left + r.width / 2 - w / 2, r.bottom + G), fit(r.right + G, r.top - 8), fit(r.left - w - G, r.top - 8), fit(r.left + r.width / 2 - w / 2, r.top - hh - G)];
      p = c.find((q) => meet(q, r) === 0) || c.reduce((a, q) => (meet(q, r) < meet(a, r) ? q : a));
    }
    const k = [Math.round(p.x), Math.round(p.y)].join(); if (k !== card.dataset.at) { card.dataset.at = k; card.style.left = `${Math.round(p.x)}px`; card.style.top = `${Math.round(p.y)}px`; }
  }
  function point() {
    const s = step(), el = s.target ? s.target() : null, r = box(el), show = !!r && !val(s.view);
    if (ring.hidden === show) ring.hidden = !show;
    ring.classList.toggle('clear', !!val(s.clear));
    if (show) { const k = [r.left - 5, r.top - 5, r.width + 10, r.height + 10].map(Math.round), t = k.join(); if (t !== ring.dataset.at) { ring.dataset.at = t; Object.assign(ring.style, { left: k[0] + 'px', top: k[1] + 'px', width: k[2] + 'px', height: k[3] + 'px' }); } }
    place(r);
    return !!r;
  }

  // ---------- the card ----------
  function draw(state = '') { // state: 'done' for the moment after it was done, 'lost' while its control is not on screen
    const s = step(), k = s.id + state + busy; if (k === key) return; key = k;
    const c = chapters.findIndex((x) => x.id === s.ch);
    card.className = 'tour-card' + (state ? ' ' + state : '');
    card.replaceChildren(
      h('div', { class: 'tour-top' }, h('span', { class: 'eyebrow' }, chapters[c].name), h('span', { class: 'tour-n' }, `${at + 1} of ${steps.length}`), shut(stop, 'End the tutorial. The Tutorial button, top right, starts it again')),
      h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, chapters.map((x, i) => { const own = steps.filter((q) => q.ch === x.id), k0 = steps.indexOf(own[0]); return h('i', { style: { flex: String(own.length) } }, h('b', { style: { width: `${i < c ? 100 : i > c ? 0 : ((at - k0 + (state === 'done' ? 1 : 0)) / own.length) * 100}%` } })); })),
      h('h3', { id: 'tourT' }, state === 'done' ? h('span', { class: 'tour-ok' }, icon('check')) : null, val(s.title)),
      h('p', { class: 'tour-do' }, val(s.act)), h('p', { class: 'tour-why' }, val(s.why)),
      h('div', { class: 'tour-foot' }, b('Back', () => go(at - 1, -1), 'sm ghost', 'The step before'), h('span', { class: 'sp' }),
        state === 'done' ? null : state === 'lost' ? b('Take me back to it', () => go(at), 'sm pri', 'Puts the app where this step is done') : h('button', { class: 'btn sm', title: 'Does this step for you and moves on', disabled: busy, onclick: auto }, 'Do it for me')));
    card.querySelector('.tour-foot .btn').disabled = at === 0;
  }

  // ---------- running ----------
  async function go(i, dir = 1) {
    while (i >= 0 && i < steps.length && steps[i].when && !steps[i].when()) i += dir; // not for this visit (no practice room needed, or no touch)
    if (i < 0) i = steps.findIndex((s) => !s.when || s.when());
    if (i >= steps.length) return end();
    const mine = ++going;
    clearInterval(timer); at = i; layer.hidden = false; lostFor = 0; busy = false; key = ''; info = null;
    ui.tourAt = steps[i].id; saveUi();
    const s = step(); if (s.prep) await s.prep();
    if (mine !== going) return;
    base = s.base ? s.base() : null;
    const el = s.target && !val(s.view) && s.target(); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    draw(); point();
    timer = setInterval(tick, TICK);
  }
  function tick() {
    const s = step(); if (!s) return;
    let ok = false; try { ok = s.done(base); } catch { ok = false; } // what it asks about can be gone for a moment, between two redraws
    if (ok) { clearInterval(timer); draw('done'); point(); const mine = going; setTimeout(() => { if (mine === going) go(at + 1); }, s.hold || 700); return; }
    const seen = point(); lostFor = seen || busy ? 0 : lostFor + TICK;
    draw(lostFor > 900 ? 'lost' : '');
  }
  async function auto() {
    const s = step(), mine = going; busy = true; draw();
    try { await s.auto(base); } catch (err) { console.warn('tutorial:', err); }
    if (mine === going) { busy = false; draw(); }
  }
  function off() { going++; clearInterval(timer); at = -1; info = null; key = ''; layer.hidden = true; ring.hidden = true; document.removeEventListener('keydown', esc, true); }
  function stop() { const more = cleanup(); if (more) return last(more); off(); finish('stopped'); }
  function end() { ui.tourAt = null; ui.tour = 'done'; saveUi(); last(null); }
  const esc = (e) => { if (e.key === 'Escape' && info) { e.stopPropagation(); e.preventDefault(); info.esc(); } };
  // A card in the middle: the first, the last, and what to do with what was added.
  function middle(it) {
    clearInterval(timer); going++; at = -1; info = it; key = ''; layer.hidden = false; ring.hidden = true; card.className = 'tour-card mid';
    card.replaceChildren(shut(it.esc, 'Close'), h('span', { class: 'eyebrow' }, it.eyebrow), h('h2', { id: 'tourT' }, it.title), ...it.body, h('div', { class: 'tour-foot' }, it.left || null, h('span', { class: 'sp' }), it.right));
    place(null); document.removeEventListener('keydown', esc, true); document.addEventListener('keydown', esc, true);
    const p = card.querySelector('.pri'); if (p) p.focus({ preventScroll: true });
  }
  async function start(id) {
    off(); if (!(await begin())) return;
    ui.tour = ui.tour || 'started'; saveUi();
    go(Math.max(0, steps.findIndex((s) => s.id === id)));
  }
  // The way in. first: nobody has been here before, so it says hello; from the Tutorial button it also lists the parts.
  function open(first) {
    if (first) { ui.tour = 'offered'; saveUi(); }
    const on = ui.tourAt && steps.find((s) => s.id === ui.tourAt), resume = !first && on && on !== steps[0] ? on : null;
    middle({ eyebrow: first ? 'Welcome to TechVis' : 'Tutorial', title: first ? 'New here? Learn it by doing.' : 'Learn TechVis by doing',
      body: [h('p', { class: 'tour-lead' }, first ? 'A short tutorial points at each control and asks you to try it, in a practice room that comes with the app. About five minutes, and you can stop at any point.' : 'Each step points at a control and asks you to try it. Go through it all in about five minutes, or pick the part you want.'),
        first ? null : h('div', { class: 'tour-parts' }, chapters.map((c, i) => h('button', { class: 'tour-part', onclick: () => start(steps.find((s) => s.ch === c.id && (!s.when || s.when())).id) }, h('i', null, i + 1), h('span', null, h('b', null, c.name), h('small', null, c.about)))))].filter(Boolean),
      left: first ? b('Not now', off, 'ghost', 'The Tutorial button, top right, starts it whenever you like') : null,
      right: [resume ? b('Carry on where I stopped', () => start(resume.id), '', `At: ${val(resume.title)}`) : null, b(first ? 'Start the tutorial' : 'Start from the beginning', () => start(), 'pri')], esc: off });
    // Whoever starts on something of their own (drops a scan, opens a dialog) has answered: it gets out of the way.
    timer = setInterval(() => { if (elsewhere()) off(); }, TICK);
  }
  function last(more) { // more: { title, text } when it was ended early with things added
    const f = finish('ask', !!more), close = (fn) => async () => { off(); if (fn) await fn(); };
    middle({ eyebrow: 'Tutorial', title: more ? 'Tutorial ended' : 'That is all of it', esc: close(f.esc),
      body: [h('p', { class: 'tour-lead' }, more ? '' : 'You can get around, set a scene, make and move shots, cut them together and take them to the crew. '), h('p', { class: 'tour-lead' }, f.text),
        h('p', { class: 'tour-why' }, 'The Tutorial button, top right, brings this back at any time, whole or one part at a time. The ? beside it lists every key.')].filter((x) => x.textContent),
      left: f.other ? b(f.other.name, close(f.other.go), '', f.other.tip) : null, right: b(f.main.name, close(f.main.go), 'pri', f.main.tip) });
  }
  window.addEventListener('resize', () => { if (!layer.hidden) { if (running()) point(); else place(null); } });
  return { open, start, stop, off, running, welcome: () => !!info, at: () => (running() ? step().id : null), auto: () => (running() ? auto() : null), steps };
}
