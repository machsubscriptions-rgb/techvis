// Editorial interchange for the Cut, so an editor can take the previs into an edit suite:
// - edl(): a CMX3600 EDL, read by Avid, Premiere and Resolve;
// - fcpxml(): an FCPXML 1.10 document, read by Final Cut Pro and Resolve;
// - sidecar(): a plain object for JSON, with the camera data both formats drop.
// The Cut exports one movie with every shot one after another. So each event or clip points at that one movie, with
// its source in and out at the shot's place in it, and is named after the shot. No imports: runs in browsers and Node.
//
// The input, cut: { title, movie: 'Name.mp4', fps, start: '01:00:00:00', width?, height?, reel?, shots: [{ slate, name,
// dur (seconds on screen), cam, body, lens, tstop, frame, fps (capture), height, tilt, heading, focus, rig, move,
// action, notes }] }.

// The timeline rates we write. Timecode counts at the nominal rate (24 for 23.976, 30 for 29.97), non-drop.
// num/den is one frame's duration in seconds, as FCPXML writes it.
const RATES = [
  { fps: 23.976, base: 24, num: 1001, den: 24000, tag: '2398' },
  { fps: 24, base: 24, num: 1, den: 24, tag: '24' },
  { fps: 25, base: 25, num: 1, den: 25, tag: '25' },
  { fps: 29.97, base: 30, num: 1001, den: 30000, tag: '2997' },
  { fps: 30, base: 30, num: 1, den: 30, tag: '30' },
];
// A rate we do not write (or none) falls back to 24, the rate the Cut's movie plays at.
export function rateOf(fps) {
  const f = +fps; // 23.98 and 24000/1001 read as 23.976, 30000/1001 as 29.97
  return RATES.find((r) => Math.abs(r.fps - f) < 0.006) || RATES[1];
}

// Frames for a time. Given a list of shot durations, the frames of each shot: shot k starts at the frame nearest the
// sum of the earlier durations, so the rounding never adds up and the shots' frames sum to the rounded total. Every
// shot keeps one frame at least. This is the split the Cut's video export makes, so the spans match the movie.
// Frames count at the nominal rate: a 2 s shot is 48 frames at 23.976 as at 24, frame for frame with the 24 fps movie.
export function frames(seconds, fps) {
  const n = rateOf(fps).base;
  if (!Array.isArray(seconds)) return Math.max(0, Math.round((+seconds || 0) * n));
  const out = []; let clock = 0, prev = 0;
  for (const s of seconds) { clock += Math.max(0, +s || 0); const cut = Math.max(prev + 1, Math.round(clock * n)); out.push(cut - prev); prev = cut; }
  return out;
}

// Non-drop-frame timecode, HH:MM:SS:FF, wrapping at 24 hours as a timecode clock does.
const p2 = (v) => String(v).padStart(2, '0');
export function timecode(frame, fps) {
  const n = rateOf(fps).base, day = n * 86400;
  let f = Math.round(+frame || 0) % day; if (f < 0) f += day;
  return `${p2(Math.floor(f / (n * 3600)))}:${p2(Math.floor(f / (n * 60)) % 60)}:${p2(Math.floor(f / n) % 60)}:${p2(f % n)}`;
}
// Timecode back to a frame count; null when it does not read as timecode at this rate.
export function tcFrames(tc, fps) {
  const n = rateOf(fps).base, m = /^(\d{1,2})[:;.](\d{2})[:;.](\d{2})[:;.](\d{2})$/.exec(String(tc ?? '').trim());
  if (!m) return null;
  const [hh, mm, ss, ff] = m.slice(1).map(Number);
  return hh > 23 || mm > 59 || ss > 59 || ff >= n ? null : ((hh * 60 + mm) * 60 + ss) * n + ff;
}

// Text on one line: line breaks and control characters become spaces, so no field can break an EDL line.
const line = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
// Shortened by characters (not UTF-16 halves), so a name in any script is never cut through a letter.
const clip = (s, max) => { const a = Array.from(s); return a.length <= max ? s : a.slice(0, max - 3).join('').trimEnd() + '...'; };
// XML text and attributes: the five escapes, and characters XML 1.0 forbids taken out.
const xml = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// The camera fields carried for each shot, in the order a camera report reads.
export const CAMERA = ['cam', 'body', 'lens', 'tstop', 'frame', 'fps', 'height', 'tilt', 'heading', 'focus', 'rig', 'move', 'action', 'notes'];
// A bare number gets its unit; text (as the shot list writes it) is kept as it is.
const UNIT = { lens: (v) => `${v}mm`, tstop: (v) => `T${v}`, fps: (v) => `${v} fps`, height: (v) => `${v} m`, focus: (v) => `${v} m`, tilt: (v) => `${v}°`, heading: (v) => `${v}°` };
const LABEL = { height: 'height ', tilt: 'tilt ', heading: 'heading ', focus: 'focus ', action: 'action: ', notes: 'notes: ' };
const field = (sh, k) => { const v = sh[k]; if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return ''; const t = line(typeof v === 'number' && UNIT[k] ? UNIT[k](v) : v); return t ? (LABEL[k] || '') + t : ''; };
// The short camera line (EDL comment, marker name) and the full one with the action and notes (FCPXML note).
const camLine = (sh) => CAMERA.slice(0, 12).map((k) => field(sh, k)).filter(Boolean).join('; ');
const camFull = (sh) => CAMERA.map((k) => field(sh, k)).filter(Boolean).join('; ');

// One reading of the cut that every format shares: each shot's span in the movie, in frames.
function plan(cut) {
  const c = cut || {}, rate = rateOf(c.fps ?? 24), list = (Array.isArray(c.shots) ? c.shots : []).map((s) => s || {});
  const split = frames(list.map((s) => s.dur), rate.fps), size = (v, d) => (Number.isInteger(+v) && +v > 0 ? +v : d);
  let at = 0;
  const shots = list.map((sh, i) => {
    const slate = line(sh.slate), name = line(sh.name), o = { sh, slate, name, label: [slate, name].filter(Boolean).join(' ') || `Shot ${i + 1}`, src: at, len: split[i] };
    at += split[i]; return o;
  });
  return {
    title: line(c.title) || 'TechVis cut', movie: line(c.movie) || 'TechVis previs.mp4', rate, shots, total: at,
    start: tcFrames(c.start, rate.fps) ?? tcFrames('01:00:00:00', rate.fps), width: size(c.width, 1920), height: size(c.height, 1080),
  };
}

// A reel name as CMX3600 allows: at most 8 letters, digits or underscores. AX is the usual name for a file-based source.
export const reelName = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 8) || 'AX';

// ---------- CMX3600 EDL ----------
// One video event per shot, a cut each. Source times are the shot's span in the movie (whose timecode starts at
// 00:00:00:00); record times run on from cut.start. The columns are the fixed ones CMX3600 readers expect.
// Lines end in CRLF, as the format was written on systems that did.
export function edl(cut) {
  const p = plan(cut), tc = (f) => timecode(f, p.rate.fps), reel = reelName(cut && cut.reel);
  const out = [`TITLE: ${clip(p.title, 70)}`, 'FCM: NON-DROP FRAME', ''];
  p.shots.forEach((s, i) => {
    out.push(`${String(i + 1).padStart(3, '0')}  ${reel.padEnd(8)} V     C        ${tc(s.src)} ${tc(s.src + s.len)} ${tc(p.start + s.src)} ${tc(p.start + s.src + s.len)}`);
    out.push(`* FROM CLIP NAME: ${s.label}`);
    // Kept short: some readers drop or cut long comment lines.
    out.push(`* COMMENT: ${clip(camLine(s.sh), 160) || 'no camera data'}`);
    out.push(`* SOURCE FILE: ${p.movie}`); // tells the editor which file the AX reel is
    out.push('');
  });
  return out.join('\r\n') + '\r\n';
}

// ---------- FCPXML 1.10 ----------
// Every time is a rational number of seconds made of whole frames.
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
function rational(n, r) {
  if (!n) return '0s';
  const a = n * r.num, g = gcd(a, r.den), d = r.den / g;
  return d === 1 ? `${a / g}s` : `${a / g}/${d}s`;
}
// The movie sits next to the FCPXML file: a relative URL, its name percent-encoded.
const fileUrl = (name) => './' + encodeURIComponent(name);

export function fcpxml(cut) {
  const p = plan(cut), r = p.rate, t = (n) => rational(n, r);
  // Final Cut's own name for the format, only where we are sure of it; otherwise it reads the format from its numbers.
  const named = p.width === 1920 && p.height === 1080 ? ` name="FFVideoFormat1080p${r.tag}"` : '';
  const asset = p.movie.replace(/\.[^.]+$/, '') || p.movie;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    `    <format id="r1"${named} frameDuration="${t(1)}" width="${p.width}" height="${p.height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    `    <asset id="r2" name="${xml(asset)}" start="0s" duration="${t(p.total)}" hasVideo="1" hasAudio="0" format="r1" videoSources="1">`,
    `      <media-rep kind="original-media" src="${xml(fileUrl(p.movie))}"/>`,
    '    </asset>',
    '  </resources>',
    '  <library>',
    `    <event name="${xml(p.title)}">`,
    `      <project name="${xml(p.title)}">`,
    `        <sequence format="r1" duration="${t(p.total)}" tcStart="${t(p.start)}" tcFormat="NDF">`,
    '          <spine>',
  ];
  // Offsets are on the sequence's clock, which starts at tcStart, as Final Cut writes them. start is the shot's place
  // in the movie. The keyword names the slate; the marker on the first frame carries the camera data.
  for (const s of p.shots) {
    const words = ['TechVis', s.slate, line(s.sh.cam)].filter(Boolean).join(', ');
    out.push(
      `            <asset-clip ref="r2" offset="${t(p.start + s.src)}" name="${xml(s.label)}" start="${t(s.src)}" duration="${t(s.len)}" format="r1" tcFormat="NDF">`,
      `              <note>${xml(camFull(s.sh))}</note>`,
      `              <keyword start="${t(s.src)}" duration="${t(s.len)}" value="${xml(words)}"/>`,
      `              <marker start="${t(s.src)}" duration="${t(1)}" value="${xml(clip(camLine(s.sh), 160) || s.label)}" note="${xml(camFull(s.sh))}"/>`,
      '            </asset-clip>');
  }
  out.push('          </spine>', '        </sequence>', '      </project>', '    </event>', '  </library>', '</fcpxml>');
  return out.join('\n') + '\n';
}

// ---------- sidecar ----------
// Everything the EDL and FCPXML leave out, keyed by slate and timecode so it can be matched to either.
const keep = (v) => (v == null || (typeof v === 'number' && !isFinite(v)) ? '' : typeof v === 'number' || typeof v === 'boolean' ? v : String(v));
export function sidecar(cut) {
  const p = plan(cut), tc = (f) => timecode(f, p.rate.fps);
  return {
    format: 'techvis-editorial', version: 1, title: p.title, movie: p.movie, fps: p.rate.fps, start: tc(p.start),
    shots: p.shots.map((s) => ({
      slate: s.slate, name: s.name, recordIn: tc(p.start + s.src), recordOut: tc(p.start + s.src + s.len), sourceIn: tc(s.src), sourceOut: tc(s.src + s.len),
      frames: s.len, camera: Object.fromEntries(CAMERA.map((k) => [k, keep(s.sh[k])])),
    })),
  };
}
