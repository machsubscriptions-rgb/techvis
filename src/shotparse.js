// Type the shot: one line of plain English, written the way a director or an AD writes a shot list,
// turned into a spec the Playbook can build. Offline, from word tables: no AI service, no imports,
// so it can be read and changed on its own.
//
//   parseShot(text, names)  -> { spec, label, unknown, score }
//     spec: what to build (see blank() below). label: a short summary to show back to the user.
//     unknown: the words it did not understand, as typed, in order. score: phrases understood
//     minus words not understood.
//   parseShots(text, names) -> one parseShot result per line (a ';' also starts a new shot).
//   isShotText(text, names) -> true when the text reads as a shot rather than a search for a
//     technique: a size, move, angle, lens, rig, head, POV or a whole setup (cross coverage, car
//     interior, camera car) is in it, and at least as many words were understood as were not.
//   names: the people in the scene, as strings. spec.who is always one of them, spelled as given.
//
// How a line is read: people's names first (longest first), then numbers with their units (35mm,
// 6 s, 'a 50', 360), then the word tables left to right, where the longest phrase wins and each
// word is used once. Small words (a, on, the, to ...) are neither understood nor unknown.
// A size after 'to', 'into', 'then' or 'ending on' is the size the shot ends on, and so is a size said
// after a push, pull, zoom or crane unless 'from' comes before it.
//
// Worked examples, names ['Maya', 'Ravi'], traced by hand through this code (label; unknown):
//   1. 'low angle MCU on Maya, 35mm, slow push in on a dolly, 6 s, from the left'
//      -> 'MCU, low angle, 35 mm, push in, dolly, 6 s, slow, from the left, on Maya'; none
//   2. 'wide shot'                -> 'WS'; none. ('Wide Shot', the technique name, reads the same
//                                    and isShotText is true: typing it builds a WS, as intended.)
//   3. 'close up of Ravi'         -> 'CU, on Ravi'; none
//   4. 'ots on Maya'              -> 'MCU, over the shoulder, on Maya'; none (OTS with no size is an MCU)
//   5. 'crane up to a WS'         -> 'crane up, ending on WS'; none (size null, endSize 'WS')
//   6. 'FPV fly through'          -> 'push in, FPV drone'; none (a fly-through is built as a push)
//   7. 'drone orbit 30 seconds'   -> 'orbit, drone, 30 s'; none
//   8. 'whip pan'                 -> 'whip pan'; none
//   9. 'tilt down'                -> 'tilt down'; none
//  10. 'push in from MS to CU'    -> 'from MS to CU, push in'; none
//  11. 'Maya walks to the window, Steadicam follows'
//      -> 'follow, Steadicam, on Maya'; unknown ['walks', 'window'], score 1, isShotText true
//  12. 'leading lines'            -> ''; unknown ['leading', 'lines'], isShotText false (a technique
//                                    name that only looks like a move stays a search)

// ---------- words ----------
// Spoken forms of the same word, so 'pans left' and 'panning left' read as 'pan left'.
const INFLECT = new Map(Object.entries({ pushes: 'push', pushing: 'push', pulls: 'pull', pulling: 'pull', pans: 'pan', panning: 'pan', tilts: 'tilt', tilting: 'tilt', trucks: 'truck', trucking: 'truck',
  crabs: 'crab', crabbing: 'crab', cranes: 'crane', craning: 'crane', booms: 'boom', booming: 'boom', rises: 'rise', rising: 'rise', descends: 'descend', descending: 'descend', zooms: 'zoom', zooming: 'zoom',
  arcs: 'arc', arcing: 'arc', orbits: 'orbit', orbiting: 'orbit', circles: 'circle', circling: 'circle', creeps: 'creep', creeping: 'creep', moves: 'move', moving: 'move', follows: 'follow', following: 'follow',
  followed: 'follow', leads: 'lead', leading: 'lead', chases: 'chase', chasing: 'chase', whips: 'whip', racks: 'rack', racking: 'rack', holds: 'hold', holding: 'hold', flies: 'fly', flying: 'fly',
  tracks: 'track', slides: 'slide', sliding: 'slide',
  // the words shot lists use most: 'tracking left', 'dollying in', and the past tense of a shot already done
  tracking: 'track', tracked: 'track', trucked: 'truck', crabbed: 'crab', dollies: 'dolly', dollying: 'dolly', dollied: 'dolly', pushed: 'push', pulled: 'pull', panned: 'pan',
  tilted: 'tilt', zoomed: 'zoom', craned: 'crane', boomed: 'boom', arced: 'arc', orbited: 'orbit', circled: 'circle', whipped: 'whip', racked: 'rack' }));
const norm = (s) => { const w = String(s).toLowerCase().replace(/'/g, ''); return INFLECT.get(w) || w; };
// Words that carry no meaning on their own. 'up' and 'down' only land here when no phrase used them.
const STOP = new Set(('a an the on of at to into onto from with and then shot shots camera cam frame framing angle lens move please in as it its them they him her his their for over up down '
  + 's sec secs second seconds until till is are be we i me us my our she he this that there here by just very start starting begin around towards toward while').split(' '));
const ART = new Set(['a', 'an', 'the']);
const TO = new Set(['to', 'into', 'onto', 'then', 'until', 'till']); // a size after one of these is where the shot ends
const ENDV = new Set(['end', 'ends', 'ending', 'finish', 'finishes', 'finishing', 'land', 'lands', 'landing', 'settle', 'settles', 'settling']); // ... or after 'ending on'
const MM = new Set(['mm', 'millimetre', 'millimetres', 'millimeter', 'millimeters']), SECS = new Set(['s', 'sec', 'secs', 'second', 'seconds']), DEG = new Set(['degree', 'degrees', 'deg']);
const NUMW = new Map(Object.entries({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 }));
// 'on a 50' with no 'mm' is a lens only for the focal lengths people actually say like that
const LENSES = new Set([10, 12, 14, 16, 18, 20, 21, 24, 25, 27, 28, 29, 32, 35, 40, 47, 50, 65, 75, 85, 100, 135, 150, 200, 300]);
const GROW = new Set(['push', 'pull', 'zoomIn', 'zoomOut', 'crash', 'craneUp', 'craneDown']); // moves that change the size, so two sizes mean start and end
const TURN = { panL: 'pan', panR: 'pan', trackL: 'track', trackR: 'track', arcL: 'arc', arcR: 'arc' };

// The phrase tables. fx: what the phrase sets. Phrases are written as people say them and read
// through norm(), so they match however the text spells them.
const W = (fx, list) => list.split('|').map((p) => ({ w: p.split(' ').map(norm), fx }));
const VOCAB = [
  // shot sizes
  ...W({ size: 'EWS' }, 'extreme wide|ews|xws|very wide|extreme long shot|els'),
  ...W({ size: 'WS' }, 'wide|ws|wide shot|long shot|ls'),
  ...W({ size: 'FS' }, 'full shot|fs|full length|full body|full figure|head to toe'),
  ...W({ size: 'MWS' }, 'medium wide|mws|medium long|mls|three quarter'),
  ...W({ size: 'Cowboy' }, 'cowboy|american shot'),
  ...W({ size: 'MS' }, 'medium|ms|mid|mid shot|waist up|waist shot'),
  ...W({ size: 'MCU' }, 'medium close|medium close up|medium closeup|mcu|chest up|head and shoulders|bust shot'),
  ...W({ size: 'CU' }, 'close up|closeup|cu|close|tight|head shot'),
  ...W({ size: 'Choker' }, 'choker|big close up|big closeup|bcu'),
  ...W({ size: 'ECU' }, 'extreme close up|extreme closeup|extreme close|ecu|xcu|detail|eyes'),
  ...W({ size: 'Insert' }, 'insert|cut in|hands'),
  // angles
  ...W({ angle: 'eye' }, 'eye level|eye height'),
  ...W({ angle: 'shoulder' }, 'shoulder level|shoulder height'),
  ...W({ angle: 'hip' }, 'hip level|hip height|waist level|waist height'),
  ...W({ angle: 'knee' }, 'knee level|knee height'),
  ...W({ angle: 'ground' }, "ground level|floor level|worm's eye|worm's eye view"),
  ...W({ angle: 'low' }, 'low angle|low|from below|looking up'),
  ...W({ angle: 'high' }, 'high angle|high|from above|looking down'),
  ...W({ angle: 'overhead' }, "overhead|top shot|top down|bird's eye|bird's eye view|god's eye|god's eye view"),
  ...W({ dutch: true }, 'dutch|dutch angle|dutch tilt|canted|canted angle|tilted frame'),
  // lens
  ...W({ hint: 'wide' }, 'wide lens|wide angle|short lens'),
  ...W({ hint: 'normal' }, 'normal lens|standard lens'),
  ...W({ hint: 'long' }, 'long lens|telephoto|tele'),
  // rigs. A tripod with no move named is a still frame.
  ...W({ rig: 'tripod', still: 1 }, 'tripod|sticks|locked off|lock off|locked|static'),
  ...W({ rig: 'slider' }, 'slider'),
  ...W({ rig: 'dolly' }, 'dolly|track|fisher|peewee|pee wee|super peewee'),
  // ready-made versions of a rig (shots.js VARIANTS), and the rigs added in Final Build 1.0.1
  ...W({ rig: 'dolly:doorway' }, 'doorway dolly'),
  ...W({ rig: 'dolly:agito' }, 'agito|agito dolly|remote dolly'),
  ...W({ rig: 'crane:track' }, 'crane on track|crane on a track|track crane|technocrane on track'),
  ...W({ rig: 'steadicam:trinity' }, 'trinity|arri trinity'),
  ...W({ rig: 'handheld:easyrig' }, 'easyrig|easy rig'),
  ...W({ rig: 'spidercam' }, 'spidercam|spider cam|skycam|sky cam'),
  ...W({ head: 'remote' }, 'remote head|stabilised head|stabilized head|gyro head|libra head'),
  ...W({ rig: 'dollycurve' }, 'circle track|round track|curved track'),
  ...W({ rig: 'jib' }, 'jib|jib arm'),
  ...W({ rig: 'crane' }, 'crane|crane arm|technocrane|techno crane|telescopic crane|supertechno'),
  ...W({ rig: 'steadicam' }, 'steadicam|steady cam'),
  ...W({ rig: 'gimbal' }, 'gimbal|ronin|movi|stabiliser|stabilizer'),
  ...W({ rig: 'handheld' }, 'handheld|hand held|shoulder rig|on the shoulder'),
  ...W({ rig: 'drone' }, 'drone|aerial|uav'),
  ...W({ rig: 'drone', drone: 'fpv' }, 'fpv|fpv drone|cinewhoop'),
  ...W({ rig: 'cable' }, 'cable cam|cablecam|wirecam|wire cam'),
  ...W({ rig: 'arm' }, 'bolt|moco|motion control|robot arm|robotic arm'),
  // vehicle mounts (shots.js MOUNTS), on the car the person sits in or stands by
  ...W({ rig: 'mount' }, 'car mount|on the car|car rig|vehicle mount'),
  ...W({ rig: 'mount', mount: 'hood' }, 'hood mount|bonnet mount|through the windscreen|through the windshield'),
  ...W({ rig: 'mount', mount: 'door' }, 'door mount|window mount|hostess tray'),
  ...W({ rig: 'mount', mount: 'suction' }, 'suction mount|suction cup|suction cups'),
  ...W({ rig: 'mount', mount: 'lowloader' }, 'process trailer|low loader|lowloader|tow rig|tow dolly'),
  ...W({ rig: 'mount', mount: 'arm', build: 'camera-car' }, 'russian arm|camera car|car to car|tracking vehicle|tracking car|chase car|arm car'),
  // whole setups from the Playbook: with no size said, the technique itself is built (a size says it is one shot)
  ...W({ build: 'cross-coverage' }, 'cross coverage|cross cover|cross shooting|cross shoot|a and b cameras|a and b camera|a and b cams|a and b cam|two cameras|two camera|both singles'),
  ...W({ build: 'car-interior' }, 'car interior|car interiors|in car coverage|car coverage|car scene|driving scene|driving coverage'),
  // moves. loose: a bare 'pan' or 'arc', which a later 'left' or 'to the right' can turn.
  ...W({ move: 'push' }, 'push|push in|dolly in|dolly forward|track in|track forward|move in|creep in|fly through|flythrough|fly in|fly forward'),
  ...W({ move: 'pull' }, 'pull|pull out|pull back|pull away|dolly out|dolly back|track out|track back|move out|move back|fly back|fly away|fly out'),
  // 'to the' spelled out: a bare 'track' or 'dolly' is the rig, so 'track to the left' would read as a dolly placed on the left
  ...W({ move: 'trackL' }, 'track left|truck left|crab left|dolly left|slide left|track to the left|truck to the left|crab to the left|dolly to the left|slide to the left'),
  ...W({ move: 'trackR' }, 'track right|truck right|crab right|dolly right|slide right|track to the right|truck to the right|crab to the right|dolly to the right|slide to the right'),
  ...W({ move: 'panL' }, 'pan left'),
  ...W({ move: 'panR' }, 'pan right'),
  ...W({ move: 'panR', loose: 1 }, 'pan'),
  ...W({ move: 'tiltUp' }, 'tilt up'),
  ...W({ move: 'tiltDown' }, 'tilt down|tilt'),
  ...W({ move: 'craneUp' }, 'crane up|boom up|jib up|rise|pedestal up|ped up|fly up'),
  ...W({ move: 'craneDown' }, 'crane down|boom down|jib down|descend|pedestal down|ped down|fly down'),
  ...W({ move: 'arcL', loose: 1 }, 'arc|arc around|arc round'),
  ...W({ move: 'arcL' }, 'arc left'),
  ...W({ move: 'arcR' }, 'arc right'),
  ...W({ move: 'orbit' }, 'orbit|circle|circle around|circle round|full circle|fly around'),
  ...W({ move: 'zoomIn' }, 'zoom|zoom in'),
  ...W({ move: 'zoomOut' }, 'zoom out|zoom back'),
  ...W({ move: 'crash' }, 'crash zoom|snap zoom|crash in|whip zoom|smash zoom'),
  ...W({ move: 'whip' }, 'whip|whip pan|swish|swish pan|flash pan|zip pan'),
  ...W({ move: 'rack' }, 'rack|rack focus|pull focus|focus pull'),
  ...W({ move: 'follow' }, 'follow|from behind|chase'),
  ...W({ move: 'lead' }, 'lead|walking backwards|walking backward|walk backwards|backwards ahead|backwards'),
  ...W({ move: 'dollyZoom' }, 'dolly zoom|vertigo|vertigo effect|vertigo shot|hitchcock zoom|zolly|contra zoom|trombone shot'),
  ...W({ still: 1 }, 'still|hold'),
  // time
  ...W({ pace: 'slow' }, 'slow|slowly|gentle|gently'),
  ...W({ pace: 'fast' }, 'fast|quick|quickly|rapid|rapidly|snappy'),
  // where the camera stands, and over whose shoulder
  ...W({ side: 'left' }, 'from the left|from the left side|from left|camera left|left side|screen left|frame left|on the left'),
  ...W({ side: 'right' }, 'from the right|from the right side|from right|camera right|right side|screen right|frame right|on the right'),
  ...W({ dir: 'left' }, 'left|to the left'),
  ...W({ dir: 'right' }, 'right|to the right'),
  ...W({ ots: true }, 'ots|over the shoulder|over shoulder|dirty single'),
  ...W({ pov: true }, 'pov|point of view'),
  // technique names that only look like shot words: counted as unknown, so they stay a search
  ...W({ junk: 1 }, 'tilt shift|double dolly|leading lines|lead room|follow focus|slow motion|fast motion|slo mo|high key|low key|low light|tracking shot'), // 'tracking shot' alone is the technique's name
];
// By first word, longest phrase first, so the first phrase that fits is the longest one.
const FIRST = new Map();
for (const e of VOCAB) (FIRST.get(e.w[0]) || FIRST.set(e.w[0], []).get(e.w[0])).push(e);
for (const list of FIRST.values()) list.sort((a, b) => b.w.length - a.w.length);

// ---------- reading a line ----------
// Words and numbers, keeping how they were typed. '35mm' is two tokens, 'close-up' is two, 'p.o.v.' is one.
// poss: the word without its 's, so "Maya's" finds Maya.
function tokens(text) {
  const s = String(text || '').replace(/[\u2018\u2019\u02bc\u0060]/g, "'").replace(/\b(?:[a-z]\.){2,}/gi, (m) => m.replace(/\./g, ''));
  // Curly apostrophes from a pasted document count as straight ones, and a name ending in a number takes 's ("Person 2's").
  return (String(s).replace(/[‘’]/g, "'").match(/\d+(?:\.\d+)?(?:'s\b)?|[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*/gu) || []).map((raw) => { const lo = raw.toLowerCase(); return { raw, w: norm(raw), poss: /'s$/.test(lo) ? norm(lo.slice(0, -2)) : null, num: /^\d/.test(raw) ? parseFloat(raw) : null, k: null }; });
}
const nameList = (names) => (names || []).map((x) => String((x && typeof x === 'object' ? x.name : x) || '')).filter(Boolean).map((n) => ({ n, w: tokens(n).map((t) => t.w) })).filter((x) => x.w.length).sort((a, b) => b.w.length - a.w.length);
// A pasted shot list often numbers its lines: '1.', '2)', 'Shot 3:', '- '. That is not part of the shot. A number that
// goes on after its point is a value, not a line number: '0.5s wide shot', '12.5 mm close-up' (TV-09).
const STRIP = /^\s*(?:[-*\u2022]+(?!\d)|(?:shot\s*)?\d+[a-z]?\s*[.):-](?!\d))\s*/i;
// Said before a shot word, these take it back: 'no zoom', 'without a pan', 'not handheld' (TV-10).
const NEG = new Set(['no', 'not', 'without', 'never', 'dont', 'nor']);
const lines = (text) => String(text || '').split(/[\r\n;]+/).map((l) => l.replace(STRIP, '').trim()).filter(Boolean);

// The spec: the shared contract with playbook.js buildSpec(). null / false: not said.
// size, endSize: 'EWS' 'WS' 'FS' 'MWS' 'Cowboy' 'MS' 'MCU' 'CU' 'Choker' 'ECU' 'Insert'. endSize alone
// (size null): the move ends on that size. angle: 'eye' 'shoulder' 'hip' 'knee' 'ground' 'low' 'high'
// 'overhead'. lens: mm. lensHint: 'wide' 'normal' 'long'. rig: a shots.js rig type.
// droneSize: 'fpv'. move: see MOVE_LABEL. secs: duration. pace: 'slow' 'fast'. side: 'left' 'right',
// the side of the subject the camera is on. who: the subject (for a POV, whose eyes). other: the
// second person named (the shoulder in an OTS, what a POV looks at). ots, pov: true or false.
// endLens: mm the lens ends on (a zoom said as "35mm to 85mm"). not: shot words said with no, not or without ("no zoom").
// They are understood and not done.
// build: a Playbook setup to build whole ('cross-coverage', 'car-interior', 'camera-car'), only when no size is said.
// mount: the kind of vehicle mount when rig is 'mount' (shots.js MOUNTS). head: 'remote' for a remote head.
const blank = () => ({ size: null, endSize: null, angle: null, dutch: false, lens: null, endLens: null, not: [], lensHint: null, rig: null, droneSize: null, move: null, secs: null, pace: null, side: null, who: null, other: null, ots: false, pov: false, build: null, mount: null, head: null });

function read(text, names) {
  const T = tokens(String(text || '').replace(STRIP, '')), sp = blank(), sizes = [], who = [];
  let hits = 0, still = false, dir = null, loose = false, moveAt = -1;
  const unused = []; // understood but not built: a second move, a third lens (TV-10). Said back, so nothing is lost silently.
  const words = (i, n) => T.slice(i, i + n).map((t) => t.raw).join(' ');
  const free = (i) => !!T[i] && !T[i].k;
  const take = (i, n, k) => { for (let j = i; j < i + n; j++) T[j].k = k; hits++; };
  // What sits just before a size. 'to', 'into', 'then', 'ending on': the size the shot ends on. Another
  // size with only small words between (close up on her eyes): this one sharpens that one.
  const mark = (i) => {
    for (let j = i - 1; j >= 0; j--) {
      const t = T[j];
      if (!t.k && TO.has(t.w)) return 'end';
      if (!t.k && t.w === 'on' && free(j - 1) && ENDV.has(T[j - 1].w)) { T[j - 1].k = 'stop'; return 'end'; }
      if (t.k === 'size') return 'same';
      if (!t.k && t.w === 'from') return 'from';
      if (t.k || !STOP.has(t.w)) return '';
    }
    return '';
  };
  // The first of each thing said counts; a still frame only when no move was named at all.
  const put = (fx, i) => {
    if (fx.size) { const m = mark(i); if (m === 'same' && sizes.length) sizes[sizes.length - 1].v = fx.size; else sizes.push({ v: fx.size, at: i, end: m === 'end', from: m === 'from' }); }
    if (fx.angle && !sp.angle) sp.angle = fx.angle;
    if (fx.dutch) sp.dutch = true;
    if (fx.hint && !sp.lensHint) sp.lensHint = fx.hint;
    if (fx.rig && !sp.rig) sp.rig = fx.rig;
    if (fx.mount && !sp.mount && sp.rig === 'mount') sp.mount = fx.mount;
    if (fx.build && !sp.build) sp.build = fx.build;
    if (fx.head && !sp.head) sp.head = fx.head;
    if (fx.drone) sp.droneSize = fx.drone;
    if (fx.move && !sp.move) { sp.move = fx.move; loose = !!fx.loose; moveAt = i; }
    if (fx.still) still = true;
    if (fx.pace && !sp.pace) sp.pace = fx.pace;
    if (fx.side && !sp.side) sp.side = fx.side;
    if (fx.dir && !dir) dir = fx.dir;
    if (fx.ots) sp.ots = true;
    if (fx.pov) sp.pov = true;
  };
  // 1. people first, so a name is never read as a shot word. "over Ravi's shoulder" is an OTS with Ravi in front.
  for (const nm of nameList(names)) {
    const n = nm.w.length;
    for (let i = 0; i + n <= T.length; i++) {
      if (!nm.w.every((w, j) => free(i + j) && (T[i + j].w === w || T[i + j].poss === w))) continue;
      let role = i > 0 && (T[i - 1].w === 'with' || T[i - 1].w === 'and') ? 'other' : '';
      if (free(i - 1) && free(i + n) && T[i - 1].w === 'over' && T[i + n].w === 'shoulder') { T[i - 1].k = T[i + n].k = 'ots'; sp.ots = true; role = 'over'; hits++; }
      take(i, n, 'who'); who.push({ n: nm.n, at: i, role }); i += n - 1;
    }
  }
  // 2. numbers with what follows them: 35 mm, 6 s, six seconds, 'on a 50', a 360
  for (let i = 0; i < T.length; i++) {
    const t = T[i], u = free(i + 1) ? T[i + 1].w : '', v = t.num != null ? t.num : NUMW.get(t.w);
    if (t.k || v == null) continue;
    if (t.num != null && MM.has(u) && v >= 8 && v <= 400) {
      // '35mm to 85mm': the lens the shot ends on, so a zoom from one to the other (TV-10)
      if (sp.lens == null) sp.lens = v; else if (sp.endLens == null && v !== sp.lens && i > 0 && TO.has(T[i - 1].w)) sp.endLens = v; else if (v !== sp.lens) unused.push(words(i, 2));
      take(i, 2, 'lens');
    }
    else if (SECS.has(u) && v > 0 && v <= 600) { if (sp.secs == null) sp.secs = v; take(i, 2, 'secs'); }
    else if (v === 360) { put({ move: 'orbit' }, i); take(i, DEG.has(u) ? 2 : 1, 'move'); }
    else if (t.num != null && LENSES.has(v) && free(i - 1) && ART.has(T[i - 1].w) && !DEG.has(u)) { if (sp.lens == null) sp.lens = v; take(i, 1, 'lens'); }
  }
  // 3. the phrase tables, left to right
  for (let i = 0; i < T.length; i++) {
    if (T[i].k) continue;
    const e = (FIRST.get(T[i].w) || []).find((x) => x.w.every((w, j) => free(i + j) && T[i + j].w === w));
    if (!e) continue;
    const n = e.w.length;
    // 'no zoom', 'without a pan': said and understood, and not done (the 'a' between may be there or not)
    const ng = i > 0 && !T[i - 1].k && NEG.has(T[i - 1].w) ? i - 1 : i > 1 && !T[i - 1].k && ART.has(T[i - 1].w) && !T[i - 2].k && NEG.has(T[i - 2].w) ? i - 2 : -1;
    if (e.fx.junk) for (let j = i; j < i + n; j++) T[j].k = 'junk';
    else if (ng >= 0) { for (let j = ng; j < i + n; j++) T[j].k = 'neg'; sp.not.push(words(i, n)); hits++; }
    else {
      if (e.fx.move && sp.move && e.fx.move !== sp.move && !(e.fx.move === 'still')) unused.push(words(i, n)); // one move a shot: the first said
      put(e.fx, i); take(i, n, Object.keys(e.fx)[0]);
    }
    i += n - 1;
  }
  // who is on: the first name that is not the shoulder in front ('over the shoulder of Ravi') or a 'with'
  for (const m of who) if (!m.role && m.at > 1 && T[m.at - 1].w === 'of' && T[m.at - 2].k === 'ots') m.role = 'over';
  const main = who.find((m) => !m.role) || who.find((m) => m.role === 'other') || null;
  sp.who = main ? main.n : null;
  const sec = who.find((m) => m.n !== sp.who && m.role === 'over') || who.find((m) => m.n !== sp.who);
  sp.other = sec ? sec.n : null;
  // a lone 'left' or 'to the right' turns a bare pan or arc, and otherwise says which side the camera is on
  if (dir) { if (loose && TURN[sp.move]) sp.move = TURN[sp.move] + (dir === 'left' ? 'L' : 'R'); else if (!sp.side) sp.side = dir; }
  if (!sp.move && still) sp.move = 'still';
  // two lenses said and no move: the lens changes, so it is a zoom
  if (sp.endLens && !sp.move) sp.move = sp.endLens > sp.lens ? 'zoomIn' : 'zoomOut';
  if (sp.endLens && !/^zoom/.test(sp.move)) { unused.push(`${sp.endLens} mm`); sp.endLens = null; } // a dolly or a pan keeps one lens
  // sizes: the last one marked as an end is endSize. With a push, pull, zoom or crane and no end said: two
  // sizes are start and end, and one size said after the move (push in on her eyes), not after 'from', is
  // where it ends. Otherwise the last size said is the size.
  const ends = sizes.filter((s) => s.end), starts = sizes.filter((s) => !s.end);
  sp.endSize = ends.length ? ends[ends.length - 1].v : null;
  if (starts.length && !sp.endSize && GROW.has(sp.move)) {
    if (starts.length > 1) { sp.size = starts[0].v; sp.endSize = starts[starts.length - 1].v; }
    else if (starts[0].at > moveAt && !starts[0].from) sp.endSize = starts[0].v;
    else sp.size = starts[0].v;
  } else if (starts.length) sp.size = starts[starts.length - 1].v;
  if (!sp.size && sp.ots) sp.size = 'MCU';
  if (sp.endSize === sp.size) sp.endSize = null;
  if (sp.rig !== 'drone') sp.droneSize = null;
  if (sp.build && (sp.size || sp.endSize || sp.ots || sp.pov)) sp.build = null; // "MCU on Asha from the camera car" is one shot
  const unknown = T.filter((t) => t.k === 'junk' || (!t.k && !STOP.has(t.w))).map((t) => t.raw);
  const known = T.filter((t) => t.k && t.k !== 'junk' && t.k !== 'stop').length;
  return { spec: sp, label: labelOf(sp), unknown, unused, score: hits - unknown.length, known };
}

// ---------- the summary shown back ----------
const ANGLE_LABEL = { eye: 'eye level', shoulder: 'shoulder height', hip: 'hip height', knee: 'knee height', ground: 'ground level', low: 'low angle', high: 'high angle', overhead: 'overhead' };
const MOVE_LABEL = { still: 'still', push: 'push in', pull: 'pull out', trackL: 'track left', trackR: 'track right', panL: 'pan left', panR: 'pan right', tiltUp: 'tilt up', tiltDown: 'tilt down',
  craneUp: 'crane up', craneDown: 'crane down', arcL: 'arc left', arcR: 'arc right', orbit: 'orbit', zoomIn: 'zoom in', zoomOut: 'zoom out', crash: 'crash zoom', whip: 'whip pan', rack: 'rack focus',
  follow: 'follow', lead: 'lead from the front', dollyZoom: 'dolly zoom' };
const RIG_LABEL = { tripod: 'tripod', slider: 'slider', dolly: 'dolly', dollycurve: 'curved track', jib: 'jib', crane: 'crane', steadicam: 'Steadicam', gimbal: 'gimbal', handheld: 'handheld', drone: 'drone',
  cable: 'cable cam', arm: 'motion control arm', mount: 'car mount', spidercam: 'Spidercam', 'dolly:doorway': 'doorway dolly', 'dolly:agito': 'Agito dolly', 'crane:track': 'crane on track',
  'steadicam:trinity': 'ARRI Trinity', 'handheld:easyrig': 'Easyrig' };
const MOUNT_LABEL = { hood: 'hood mount', door: 'door mount', suction: 'suction mount', lowloader: 'low-loader', arm: 'camera car' };
const BUILD_LABEL = { 'cross-coverage': 'cross coverage, A and B cameras', 'car-interior': 'car interior coverage', 'camera-car': 'camera car tracking' };
// Size, angle, lens, move, rig, time, then who. A size only at the end reads after the move: 'crane up, ending on WS'.
function labelOf(s) {
  const who = s.who, oth = s.other;
  return [BUILD_LABEL[s.build] || '', s.size ? (s.endSize ? `from ${s.size} to ${s.endSize}` : s.size) : '', ANGLE_LABEL[s.angle] || '', s.dutch ? 'dutch angle' : '',
    s.lens ? (s.endLens ? `${s.lens} to ${s.endLens} mm` : `${s.lens} mm`) : s.lensHint ? `${s.lensHint} lens` : '', MOVE_LABEL[s.move] || '', !s.size && s.endSize ? `ending on ${s.endSize}` : '',
    s.build ? '' : s.rig === 'drone' && s.droneSize === 'fpv' ? 'FPV drone' : s.rig === 'mount' && MOUNT_LABEL[s.mount] ? MOUNT_LABEL[s.mount] : RIG_LABEL[s.rig] || '', s.head === 'remote' ? 'remote head' : '', s.secs ? `${s.secs} s` : '', s.pace || '',
    s.ots ? (oth ? `over ${oth}'s shoulder` : 'over the shoulder') : '', s.pov ? (who ? `${who}'s POV` : 'POV') : '', s.side ? `from the ${s.side}` : '',
    who && !s.pov ? `on ${who}` : '', oth && !s.ots ? (s.pov ? `looking at ${oth}` : `with ${oth}`) : '', ...(s.not || []).map((w) => `no ${w}`)].filter(Boolean).join(', ');
}

// ---------- what the app calls ----------
export function parseShot(text, names) { const r = read(text, names); return { spec: r.spec, label: r.label, unknown: r.unknown, unused: r.unused, score: r.score }; }
export const parseShots = (text, names) => lines(text).map((l) => parseShot(l, names));
// A shot, not a search: something buildable was named and no more words were lost than understood.
// Several lines: most of them must read as shots.
const KEY = ['size', 'endSize', 'move', 'angle', 'dutch', 'lens', 'lensHint', 'rig', 'pov', 'build', 'head'];
const shotLike = (r) => KEY.some((k) => r.spec[k]) && r.known >= r.unknown.length;
export function isShotText(text, names) {
  const rs = lines(text).map((l) => read(l, names)), ok = rs.filter(shotLike).length;
  return ok > 0 && ok * 2 >= rs.length;
}
