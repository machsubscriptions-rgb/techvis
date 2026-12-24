// Smooth movement on any computer: two small parts with no screen or graphics code in them (test/pacer.mjs runs them alone).
// - Glide: what the mouse, the wheel, a finger or a key asks for is let out over the next few frames instead of all at once.
// - Pacer: how much picture is drawn while the view moves, held to what this computer can draw inside one screen refresh.

// ---------- glide ----------
// Two gentle steps, one after the other, solved exactly: the same movement at 30, 60 or 144 frames a second, no jump at
// the start (one step alone would jump), and all of what was asked for arrives, never more. tau: seconds a step takes.
export function createGlide(tau) {
  let a = 0, b = 0;
  return {
    add(v) { a += v; },
    clear() { a = b = 0; },
    get left() { return a + b; },
    // What to move by this frame. eps: when so little is left that nobody could see it, it is all handed over.
    step(dt, eps = 1e-5) {
      if (a === 0 && b === 0) return 0;
      const sum = a + b;
      if (Math.abs(a) + Math.abs(b) <= eps) { a = b = 0; return sum; }
      const x = dt / tau, e = Math.exp(-x), na = a * e; b = (b + a * x) * e; a = na;
      return sum - a - b;
    },
  };
}
// A speed that eases towards the one asked for: { v, d } after dt, d the distance covered on the way (exact, so holding a
// key for a second goes equally far at any frame rate).
export function easeSpeed(v, want, dt, k) {
  const e = Math.exp(-dt * k);
  return { v: want + (v - want) * e, d: want * dt + ((v - want) * (1 - e)) / k };
}

// ---------- pacer ----------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mid = (list, p = 0.5) => { if (!list.length) return 0; const s = [...list].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const push = (list, v, n) => { list.push(v); if (list.length > n) list.shift(); };
// Picture sizes it moves between, as a share of the full size: a few plain steps, so the size changes seldom.
const SIZES = [1, 0.85, 0.7, 0.6, 0.5, 0.42, 0.35, 0.3, 0.25];

// p, the power, runs from 0 (the least worth looking at) to 1 (all this quality level allows). Three things are watched:
// frames that came late, the graphics time of each frame where the browser tells it, and how long the page was held up
// handing data to the graphics card. Late frames bring p down at once, in proportion to what the other two say. Those two
// alone do so only when they nearly fill the frame: a graphics chip with little to do runs slower to save power, so a time
// that merely looks long proves nothing. p climbs after a calm while, in small steps, and a step up that turned out too
// much is not tried again for longer and longer, so the picture does not pump. A computer that cannot keep up with its
// screen even at p = 0 draws every second refresh (or third), evenly: a steady 30 looks far smoother than a mix of 60 and
// 20. It tries every refresh again now and then.
export function createPacer(start = 0.6) {
  const GPU = 0.6, HELD = 0.4; // the share of a frame each may take, so another program on the same graphics card fits in too
  let p = clamp(start, 0, 1), every = 1, refresh = 16.7;
  const gaps = [], gpu = [], held = [], late = [];
  let wait = 0, calm = 0, over = 0, cap = 1, capFor = 0, capNext = 8000, rose = 1e9, long = 0, lateCuts = 0, lateWas = 1, timed = false, easy = 0, easyNext = 4000, tried = 1e9;
  const minEvery = () => Math.max(1, Math.round(6.9 / refresh)); // a 240 Hz screen is drawn at 120
  const frameMs = () => refresh * Math.max(every, minEvery());
  const fresh = () => { gpu.length = held.length = late.length = 0; };
  function load() {
    const T = frameMs(), g = gpu.length ? mid(gpu) / (GPU * T) : 0, h = held.length ? mid(held, 0.8) / (HELD * T) : 0;
    const n = late.length, slow = late.filter((x) => x > 1.45).length, share = n ? slow / n : 0, l = n >= 8 && slow > 1 && share > 0.08 ? Math.max(1.12, mid(late)) : 0;
    return { g, h, l, share, own: Math.max(g, h), full: Math.max(g * GPU, h * HELD) };
  }
  // One refresh in fewer is given up again: the same work has less time, so p gives way only as far as the graphics time asks.
  function quicker(L) {
    const to = Math.max(1, every - 1), g = (L.g * Math.max(every, 1)) / to;
    p = timed && L.g ? clamp(p - Math.max(0, Math.log2(g / 0.7)) * 0.2, 0, p) : Math.min(p, 0.1);
    every = to; easy = tried = 0; fresh(); wait = 200;
  }
  function down(by, mine) {
    if (mine && rose < 3000) { cap = Math.max(0.02, p - 0.04); capFor = capNext; capNext = Math.min(120000, capNext * 2); } // the last step up was one too many
    p = clamp(p - by, 0, 1); wait = 200; calm = 0; fresh();
  }
  return {
    get p() { return p; }, set p(v) { p = clamp(v, 0, 1); fresh(); wait = 200; calm = over = 0; },
    get every() { return Math.max(every, minEvery()); }, set every(v) { every = clamp(Math.round(v) || 1, 1, 4); },
    get refresh() { return refresh; },
    get frameMs() { return frameMs(); },
    get timed() { return timed; },
    load,
    // The time between two screen refreshes, moving or not: this is how the screen's own rate is learnt.
    beat(dt) { if (dt > 2 && dt < 60) { push(gaps, dt, 120); if (gaps.length >= 20) refresh = clamp(mid(gaps, 0.2), 4, 34); } },
    gpuTook(ms) { timed = true; push(gpu, ms, 7); },
    // Time the page was held up in one go. Averaged over the last second or so.
    heldUp(ms) { push(held, ms, 16); },
    // One frame drawn while the view moves, dt after the one before. True if p, or every, changed.
    frame(dt) {
      // A long gap: the window was away or covered (browsers then draw once a second), unless the graphics time says the
      // picture itself took that long. Where there is no graphics time, unless it keeps happening.
      if (dt > 400) { if (!(gpu.length && mid(gpu) > dt * 0.4) && (timed || ++long < 3)) { fresh(); wait = 500; return false; } } else long = 0;
      push(late, dt / frameMs(), 40);
      wait -= dt; rose += dt; if (capFor > 0) { capFor -= dt; if (capFor <= 0) cap = 1; }
      if (wait > 0) return false;
      const L = load(), was = p, wasEvery = every;
      tried += dt;
      if ((L.g * GPU > 0.92 && gpu.length >= 3) || (L.l && L.g > 0.5)) { over += dt; if (p > 0) down(clamp(Math.log2(Math.max(L.g, L.l, 1.12)) * 0.16, 0.03, 0.4), true); }
      else if (L.l && (!timed || !lateCuts || (late.length >= (L.h > 2 ? 14 : 24) && (lateCuts < 3 || L.share < lateWas * 0.5)))) { // late, though its graphics work looks small (another program, or the page held up by a sort): ease off, but not for ever if that does not help
        const helps = L.share < lateWas * 0.5; // the first cut goes by how long the page was held up, and so does each one after a cut that helped
        over += dt; lateCuts = helps ? 1 : lateCuts + 1; lateWas = L.share;
        if (p > 0) down(clamp(Math.log2(helps ? Math.max(L.l, L.h) : L.l) * 0.16, 0.05, 0.3), !timed);
      } else {
        over = 0; if (!L.l && late.length >= 30) { lateCuts = 0; lateWas = 1; } // a real stretch on time, not just the pause after a cut
        if (L.g < 0.7 && L.h < 1.5 && !L.l && p < cap) { // being held up a little is no reason to stay light: much of it is the same for few splats as for many
          calm += dt; if (calm > 500) { p = Math.min(cap, p + (!timed ? 0.04 : L.g < 0.35 ? 0.12 : 0.05)); calm = 0; rose = 0; wait = 200; fresh(); } } else calm = 0;
      }
      // Nothing left to take away and still late: every second refresh, or third.
      if (p === 0 && over > 700 && L.l && frameMs() < 45 && every < 4) {
        if (tried < 3000) easyNext = Math.min(120000, easyNext * 2); // trying each refresh again was too soon
        every = Math.max(every, minEvery()) + 1; over = easy = 0; cap = 1; fresh(); wait = 200;
      } else if (every > minEvery()) {
        easy = L.l || L.full > 0.92 ? 0 : easy + dt;
        if (easy > easyNext) quicker(L);
      }
      return p !== was || every !== wasEvery;
    },
    // A stop, or setting off again after a rest of that many ms. Rest counts towards trying every refresh again:
    // someone who moves in short bursts must not be left at half the rate.
    forget(rested = 0) {
      fresh(); wait = 200; calm = over = 0; tried += rested;
      if (rested && every > minEvery()) { easy += rested; if (easy > easyNext) { p = Math.min(p, 0.1); every = minEvery(); easy = tried = 0; } }
    },
  };
}
// The size of the picture for a power p: full down to p = 0.55, then smaller. least: the smallest share still worth
// looking at. It stays at its present size until the next one is clearly nearer.
export function sizeFor(p, least, now) {
  const want = p >= 0.55 ? 1 : least + (1 - least) * (p / 0.55);
  const ok = SIZES.filter((s) => s >= least - 0.02), near = ok.reduce((x, s) => (Math.abs(s - want) < Math.abs(x - want) ? s : x), 1);
  if (now && ok.includes(now) && now !== near) { const i = ok.indexOf(now), j = ok.indexOf(near); if (Math.abs(i - j) === 1 && Math.abs(want - near) > Math.abs(now - near) * 0.35) return now; }
  return near;
}
// The number of splats for a power p, between least and most: even steps in ratio, so each is as easy to miss as the last.
export const splatsFor = (p, least, most) => (most <= least ? most : least * Math.pow(most / least, p));
