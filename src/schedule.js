// Production planning (roadmap Phase 4): from the planned shots, the order to shoot them in, how long each setup takes,
// the day laid out on the clock, and the day written for spreadsheets (CSV) and calendars (iCalendar).
// No imports and no DOM: it runs in the page and in Node alike, and every answer depends only on what it is given.
//
// A setup is one camera position and its lighting: every shot with the same setup key (the slate's scene number and
// letter, 1A, 1B). A and B cameras rolling together on one setup are one setup, as in the kit list.
// All times are whole minutes, so the estimates add up exactly and the day can be written as HH:MM.

// ---------- the defaults (every one can be overridden with opts.minutes) ----------
// rigs: minutes to build, level and rehearse each kind of rig at a new setup. The six asked for, plus the other rigs
//   TechVis has, so none of them falls to unknown: a slider and a gimbal are quick, a jib is about a dolly, and a cable
//   cam, a Spidercam or a motion control arm takes a long time to rig and program.
// turnaround: minutes added when the camera turns to face another way (lights, flags and crew move round).
// takes: takes per shot. A take lasts max(takeMin, action seconds / 60 × takeFactor) minutes, then reset minutes.
// lensChange: minutes for each lens change between shots within a setup.
export const DEFAULT_MINUTES = Object.freeze({
  rigs: Object.freeze({ tripod: 15, dolly: 45, crane: 90, steadicam: 30, handheld: 10, drone: 30, 'car mount': 60, slider: 20, gimbal: 20, jib: 45, cable: 120, 'motion control': 120, unknown: 20 }),
  turnaround: 30, takes: 4, takeMin: 1, takeFactor: 1.5, reset: 2, lensChange: 3,
});
// Directions: at most 3, and a direction holds headings no more than 90° apart. A shoot facing every way still gets
// at most 3, because more would not change the advice (shoot one way, then turn round).
export const DEFAULT_DIRECTIONS = 3, DEFAULT_SPREAD = 90;

const minutesOf = (m = {}) => ({ ...DEFAULT_MINUTES, ...m, rigs: { ...DEFAULT_MINUTES.rigs, ...(m.rigs || {}) } });
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const up = (x) => Math.ceil(x - 1e-9); // whole minutes, never rounding 12.0000001 up to 13
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// The kind of rig from the label a shot shows (SH.rigLabel: 'Dolly on straight track', 'Vehicle mount, hood mount',
// 'Telescopic crane on track'). A label that is itself a key of rigs wins, so a project can add its own kinds.
// The order matters: 'Motion control arm' is not a jib, and a crane on track is not a dolly.
export function rigKind(label, rigs = DEFAULT_MINUTES.rigs) {
  const s = String(label || '').trim().toLowerCase();
  if (s && Object.prototype.hasOwnProperty.call(rigs, s)) return s;
  if (/motion control|\bmoco\b/.test(s)) return 'motion control';
  if (/crane|techno/.test(s)) return 'crane';
  if (/\bjib\b/.test(s)) return 'jib';
  if (/spidercam|cable/.test(s)) return 'cable';
  if (/drone/.test(s)) return 'drone';
  if (/mount|camera car|low-loader|car rig/.test(s)) return 'car mount';
  if (/steadicam/.test(s)) return 'steadicam';
  if (/gimbal|ronin/.test(s)) return 'gimbal';
  if (/handheld|hand-held|easyrig/.test(s)) return 'handheld';
  if (/dolly|track/.test(s)) return 'dolly';
  if (/slider/.test(s)) return 'slider';
  if (/tripod|sticks|hi-?hat|high hat/.test(s)) return 'tripod';
  return 'unknown';
}

// ---------- directions ----------
const norm = (h) => ((h % 360) + 360) % 360;
// The way a setup faces: the mean of its shots' headings taken on the circle, so 350° and 10° average to 0°, not 180°.
function meanHeading(hs) {
  const ok = hs.map(num).filter((h) => h != null);
  if (!ok.length) return null;
  let x = 0, y = 0; for (const h of ok) { x += Math.cos((h * Math.PI) / 180); y += Math.sin((h * Math.PI) / 180); }
  if (Math.hypot(x, y) < 1e-9) return norm(ok[0]); // facing evenly every way: take the first
  return norm((Math.atan2(y, x) * 180) / Math.PI);
}
// Headings into directions. Sorted round the circle, the headings are cut at the widest gaps between them: one cut
// makes one direction (the circle opened out), k cuts make k. The fewest directions whose every spread is within
// opts.spread is taken, up to opts.max. Wraparound comes free: 350° and 10° are 20° apart on the circle.
// Returns a direction number for each heading (0, 1, 2 in order of first appearance), or null for a missing heading.
export function directionsOf(headings, opts = {}) {
  const max = Math.max(1, opts.max ?? DEFAULT_DIRECTIONS), spread = opts.spread ?? DEFAULT_SPREAD;
  const pts = []; headings.forEach((h, i) => { if (num(h) != null) pts.push({ i, h: norm(h) }); });
  const out = headings.map(() => null);
  if (!pts.length) return out;
  pts.sort((a, b) => a.h - b.h || a.i - b.i);
  const n = pts.length, gap = pts.map((p, j) => (j === n - 1 ? pts[0].h + 360 - p.h : pts[j + 1].h - p.h));
  const wide = gap.map((g, j) => j).sort((a, b) => gap[b] - gap[a] || a - b);
  let label = null;
  for (let k = 1; k <= Math.min(max, n); k++) {
    const cuts = new Set(wide.slice(0, k)), start = (Math.min(...cuts) + 1) % n, lab = new Array(n), spr = [0];
    for (let t = 0, c = 0; t < n; t++) {
      const j = (start + t) % n; lab[j] = c;
      if (cuts.has(j)) { c++; spr.push(0); } else spr[c] += gap[j];
    }
    label = lab;
    if (spr.every((s) => s <= spread + 1e-9)) break;
  }
  // Number the directions in the order the user first meets them, so direction 0 is where their list starts.
  const seen = new Map(), byI = new Map(pts.map((p, j) => [p.i, label[j]]));
  for (let i = 0; i < headings.length; i++) if (byI.has(i)) { const l = byI.get(i); if (!seen.has(l)) seen.set(l, seen.size); out[i] = seen.get(l); }
  return out;
}

// ---------- shooting order ----------
// Within a setup: shots on different cameras (A cam, B cam) roll together, so a pass of the setup takes as long as its
// longest shot; shots on one camera are shot one after another. A shot with no camera is on the A camera.
function setupTimes(list, M) {
  const cams = new Map();
  for (const sh of list) { const c = sh.cam || 'A cam'; (cams.get(c) || cams.set(c, []).get(c)).push(sh); }
  const passes = Math.max(...[...cams.values()].map((l) => l.length));
  const take = (sh) => Math.max(M.takeMin, ((num(sh.dur) || 0) / 60) * M.takeFactor) + M.reset;
  let shooting = 0, lensChanges = 0;
  for (let p = 0; p < passes; p++) {
    let longest = 0, change = false;
    for (const l of cams.values()) {
      if (l[p]) longest = Math.max(longest, M.takes * take(l[p]));
      if (p > 0 && l[p] && l[p - 1] && num(l[p].lens) !== num(l[p - 1].lens)) change = true;
    }
    shooting += longest; if (change) lensChanges++; // two cameras changing lens at once is one wait
  }
  return { shooting: up(shooting), lensChanges };
}
const widest = (list) => { const ls = list.map((s) => num(s.lens)).filter((l) => l != null); return ls.length ? Math.min(...ls) : Infinity; };
const byLens = (a, b) => (num(a.lens) ?? Infinity) - (num(b.lens) ?? Infinity); // Array sort is stable: ties keep order

// shots: [{ id, slate, setup, name, rig, lens, heading, dur, people, cam }]. opts: { keep, minutes, directions, spread }.
// Returns the setups in shooting order: [{ setup, slate, shots, rig, kind, heading, direction, turnaround,
// lensChanges, minutes: { setup, shooting, total }, reason }].
export function shootingOrder(shots, opts = {}) {
  const M = minutesOf(opts.minutes), keep = !!opts.keep, groups = new Map();
  for (const sh of shots || []) { const k = String(sh.setup ?? sh.slate ?? sh.id ?? ''); (groups.get(k) || groups.set(k, []).get(k)).push(sh); }
  const setups = [...groups].map(([setup, list]) => {
    const kinds = list.map((s) => rigKind(s.rig, M.rigs));
    // Two cameras on two rigs are built at the same time by their own crews: the slower one sets the setup's time.
    const kind = kinds.reduce((a, k) => ((M.rigs[k] ?? M.rigs.unknown) > (M.rigs[a] ?? M.rigs.unknown) ? k : a), kinds[0]);
    const ordered = keep ? list.slice() : list.slice().sort(byLens); // the wide first, so the light is set for it
    return { setup, slate: list[0].slate ?? setup, shots: ordered, rig: [...new Set(list.map((s) => s.rig || cap(kind)))].join(' + '), kind, heading: meanHeading(list.map((s) => s.heading)) };
  });
  const dirs = directionsOf(setups.map((s) => s.heading), { max: opts.directions, spread: opts.spread });
  setups.forEach((s, i) => { s.direction = dirs[i]; });

  let order = setups;
  if (!keep) {
    // Each direction as one block, in the order the user first meets them. A setup with no heading goes with the first.
    const ids = [...new Set(dirs.filter((d) => d != null))], blocks = ids.length ? ids.map((d) => setups.filter((s) => s.direction === d)) : [[]];
    blocks[0].push(...setups.filter((s) => s.direction == null));
    order = []; let last = null;
    for (const block of blocks) {
      // Within a direction, one rig at a time; the rig already up from the last direction goes first, to keep it.
      const kinds = [...new Set(block.map((s) => s.kind))];
      if (last && kinds.includes(last)) kinds.sort((a, b) => (b === last) - (a === last));
      for (const k of kinds) { order.push(...block.filter((s) => s.kind === k).sort((a, b) => widest(a.shots) - widest(b.shots))); last = k; }
    }
  }

  let prevDir = null, prevKind = null;
  return order.map((s, i) => {
    const t = setupTimes(s.shots, M), turn = s.direction != null && prevDir != null && s.direction !== prevDir;
    const setupMin = up((M.rigs[s.kind] ?? M.rigs.unknown) + (turn ? M.turnaround : 0) + t.lensChanges * M.lensChange);
    const why = i === 0 ? ['first setup'] : [turn ? 'turnaround' : s.direction == null || prevDir == null ? 'direction not known' : 'same direction as before', s.kind === prevKind ? 'same rig' : `rig change to ${cap(s.kind)}`];
    if (keep) why.unshift('your order');
    if (s.direction != null) prevDir = s.direction;
    prevKind = s.kind;
    return { ...s, turnaround: turn, lensChanges: t.lensChanges, minutes: { setup: setupMin, shooting: t.shooting, total: setupMin + t.shooting }, reason: why.join(', ') };
  });
}

// ---------- the day ----------
const pad2 = (n) => String(n).padStart(2, '0');
// Minutes from midnight to 'HH:MM'. A day running past midnight goes on counting (24:30, 25:10), as call sheets do.
export const clock = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
export function minutesAt(s) {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(String(s).trim());
  if (!m) throw new Error(`Not a time: ${s}. Write it as HH:MM, for example 08:00.`);
  return +m[1] * 60 + +m[2];
}

// order: from shootingOrder (or anything with setup and minutes.total). opts: { start: '08:00', meal: { after: 360,
// minutes: 60 } or false, wrap: '19:00' }. The meal comes at the last setup boundary before 6 hours of work, never
// inside a setup; if the first setup alone is longer, straight after it. After a meal the count starts again, so a
// long day gets a second meal 6 hours later. A wrap earlier than the start is the next morning (a night shoot).
// Returns [{ kind: 'setup'|'meal', setup?, start, end, minutes, from, to, over }]: from and to are minutes from the
// day's midnight, and over is true when the entry ends after the wrap.
export function daySchedule(order, opts = {}) {
  const start = minutesAt(opts.start ?? '08:00');
  const meal = opts.meal === false ? null : { after: 360, minutes: 60, ...(opts.meal || {}) };
  let wrap = opts.wrap == null ? null : minutesAt(opts.wrap);
  if (wrap != null && wrap <= start) wrap += 1440;
  const out = [], put = (e, m) => { out.push({ ...e, start: clock(t), end: clock(t + m), minutes: m, from: t, to: t + m, over: wrap != null && t + m > wrap }); t += m; };
  let t = start, worked = 0;
  for (const s of order || []) {
    const m = s.minutes.total;
    if (meal && worked > 0 && worked + m > meal.after) { put({ kind: 'meal' }, meal.minutes); worked = 0; }
    put({ kind: 'setup', setup: s.setup, shots: (s.shots || []).map(shotLabel), rig: s.rig, note: s.reason }, m);
    worked += m;
  }
  return out;
}
const shotLabel = (sh) => [sh.name, sh.cam].filter(Boolean).join(' ');

// ---------- CSV (RFC 4180) ----------
// A field with a comma, a quote or a line break is quoted, its quotes doubled. A field that starts with = + - @ (or a
// tab or return) gets a leading apostrophe, so a spreadsheet shows it as text and never runs it as a formula: shot
// names come from project files that may come from someone else. A number is a number: -1.5 and -12° stay as they are.
export const csvSafe = (v) => { const s = v == null ? '' : String(v); return typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^-[\d.,]+ ?[°%a-z]{0,3}$/i.test(s) ? "'" + s : s; };
export const csvField = (v) => {
  const s = csvSafe(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// day: from daySchedule; order: from shootingOrder, to look setups up by key (the day's own copies are used without it).
// CRLF line ends and a UTF-8 byte order mark first, so Excel reads accents and non-Latin names right.
export function scheduleCsv(day, order) {
  const by = new Map((order || []).map((s) => [s.setup, s]));
  const rows = [['Start', 'End', 'Setup', 'Shots', 'Rig', 'Minutes', 'Notes']];
  for (const e of day || []) {
    const s = e.kind === 'setup' ? by.get(e.setup) : null;
    const notes = e.kind === 'meal' ? 'Meal break' : (s ? s.reason : e.note) || '';
    rows.push([e.start, e.end, e.kind === 'meal' ? 'Meal' : e.setup, e.kind === 'meal' ? '' : (s ? s.shots.map(shotLabel) : e.shots || []).join(', '),
      e.kind === 'meal' ? '' : (s ? s.rig : e.rig) || '', e.minutes, [notes, e.over ? 'runs past wrap' : ''].filter(Boolean).join('; ')]);
  }
  return '\uFEFF' + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

// ---------- iCalendar (RFC 5545) ----------
// TEXT values: backslash, semicolon and comma escaped, every kind of line break written as \n.
export const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
const octets = (cp) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);
// Lines longer than 75 octets are folded: CRLF and a space, the space counting in the next line's 75. Octets are counted
// in UTF-8 and a fold falls only between whole characters (for...of walks code points, so an emoji's two halves stay
// together), as section 3.1 asks.
export function foldLine(line) {
  const parts = []; let cur = '', n = 0, room = 75;
  for (const ch of line) {
    const b = octets(ch.codePointAt(0));
    if (n + b > room) { parts.push(cur); cur = ''; n = 0; room = 74; }
    cur += ch; n += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}
// A small 53-bit string hash (cyrb53), for UIDs that are the same every time from the same seed, date and setup.
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
// The date and time of a minute of the day, in iCalendar's basic form. Minutes past 24:00 fall on the next date.
function stamp(date, m) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!d) throw new Error(`Not a date: ${date}. Write it as YYYY-MM-DD.`);
  const day = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3] + Math.floor(m / 1440)));
  const mm = ((m % 1440) + 1440) % 1440;
  return `${day.getUTCFullYear()}${pad2(day.getUTCMonth() + 1)}${pad2(day.getUTCDate())}T${pad2(Math.floor(mm / 60))}${pad2(mm % 60)}00`;
}
const utc = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`; };

// day: from daySchedule. opts: { date: 'YYYY-MM-DD', tz: 'Europe/London' or null, title, location, uidSeed, now }.
// With tz null the times are floating (local wherever the calendar is opened). With a tz they carry TZID=<the IANA
// name>. No VTIMEZONE is written: RFC 5545 asks for one with each TZID, but it cannot be made offline without a
// time zone database, and Google Calendar, Outlook and Apple Calendar all read IANA names without it.
// now (a Date or milliseconds) is DTSTAMP, so the same day always gives the same file; without it, the time now.
// An empty day is a calendar with no events: strictly RFC 5545 wants at least one component, but calendar apps
// open it as an empty calendar.
export function scheduleIcs(day, opts = {}) {
  const { date, tz = null, title = 'Shooting day', location = '', uidSeed = 'techvis' } = opts;
  const dtstamp = utc(opts.now ?? Date.now());
  const tzid = tz ? `;TZID=${/[:;,"]/.test(tz) ? `"${tz.replace(/"/g, '')}"` : tz}` : '';
  const at = (e, k) => (typeof e[k === 'start' ? 'from' : 'to'] === 'number' ? e[k === 'start' ? 'from' : 'to'] : minutesAt(e[k]));
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TechVis//Shooting schedule//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(title)}`];
  if (tz) L.push(`X-WR-TIMEZONE:${tz}`);
  let meals = 0;
  for (const e of day || []) {
    const key = e.kind === 'meal' ? `meal ${++meals}` : `setup ${e.setup}`;
    const summary = e.kind === 'meal' ? 'Meal break' : [`Setup ${e.setup}`, (e.shots || []).join(', ')].filter(Boolean).join(': ');
    const desc = e.kind === 'meal' ? title : [title, e.rig && `Rig: ${e.rig}`, e.note, e.over && 'Runs past wrap'].filter(Boolean).join('\n');
    L.push('BEGIN:VEVENT', `UID:${hash(`${uidSeed}|${date}|${key}`)}-${String(date).replace(/-/g, '')}@techvis`, `DTSTAMP:${dtstamp}`,
      `DTSTART${tzid}:${stamp(date, at(e, 'start'))}`, `DTEND${tzid}:${stamp(date, at(e, 'end'))}`, `SUMMARY:${icsText(summary)}`);
    if (location) L.push(`LOCATION:${icsText(location)}`);
    L.push(`DESCRIPTION:${icsText(desc)}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(foldLine).join('\r\n') + '\r\n';
}
