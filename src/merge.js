// Two people's changes to one project, put together (Phase 4, CollaborationService). A three-way merge by item: the
// version both started from (base), the one here (mine) and the one saved meanwhile elsewhere (theirs).
//   Lists of things with ids (shots, kit, notes, measures, scans, walks) are merged thing by thing: one added here and
//   another there are both kept; one removed on one side and untouched on the other goes; one changed on both sides is
//   merged field by field. Settings objects (the look, the cut, the project camera) field by field too.
//   Where both changed the same field differently, this side's wins (the person here is the one acting now) and the
//   clash is reported, so the app can say so; the other side's version stays in the project's history.
//   A thing removed on one side and changed on the other is kept, changed, and reported.
// No imports: tested in Node (test/merge.mjs).
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const hasIds = (...lists) => lists.some((l) => Array.isArray(l) && l.length) && lists.every((l) => l == null || (Array.isArray(l) && l.every((x) => isObj(x) && typeof x.id === 'string')));
const label = (x) => (x && (x.name || x.slate || x.file || x.text)) || (x && x.id) || '';
// What is not part of the project's content: where this window's view is, and which project it is.
const OURS = new Set(['view', 'pid']);

// A value changed on one side only takes that side; on both, the same way, either; differently, mine, reported.
function value3(b, m, t, clash) {
  if (same(m, t)) return m;
  if (same(b, m)) return t;
  if (same(b, t)) return m;
  clash(); return m;
}
// An object field by field (one level: the fields' values are compared whole).
function fields3(b, m, t, clash) {
  b = isObj(b) ? b : {}; const out = {};
  for (const k of new Set([...Object.keys(m), ...Object.keys(t), ...Object.keys(b)])) {
    const v = value3(b[k], m[k], t[k], () => clash(k));
    if (v !== undefined) out[k] = v;
  }
  return out;
}
// A list of things with ids.
function list3(where, b = [], m = [], t = [], clashes) {
  const B = new Map(b.map((x) => [x.id, x])), M = new Map(m.map((x) => [x.id, x])), T = new Map(t.map((x) => [x.id, x]));
  const out = new Map();
  for (const id of new Set([...M.keys(), ...T.keys(), ...B.keys()])) {
    const bx = B.get(id), mx = M.get(id), tx = T.get(id);
    if (!bx) { // new on one side or both (ids are random: both is the same thing saved twice)
      if (mx && tx && !same(mx, tx)) { out.set(id, fields3({}, mx, tx, (f) => clashes.push({ where, id, name: label(mx), field: f, kind: 'both-changed' }))); continue; }
      out.set(id, mx || tx); continue;
    }
    if (!mx && !tx) continue; // removed on both sides
    if (!mx) { if (same(bx, tx)) continue; out.set(id, tx); clashes.push({ where, id, name: label(tx), kind: 'removed-here-changed-there' }); continue; }
    if (!tx) { if (same(bx, mx)) continue; out.set(id, mx); clashes.push({ where, id, name: label(mx), kind: 'changed-here-removed-there' }); continue; }
    out.set(id, isObj(mx) && isObj(tx) ? fields3(bx, mx, tx, (f) => clashes.push({ where, id, name: label(mx), field: f, kind: 'both-changed' })) : value3(bx, mx, tx, () => clashes.push({ where, id, name: label(mx), kind: 'both-changed' })));
  }
  // The order: theirs, unless only this side reordered; then the other side's new things after the one they followed.
  const ids = (l) => l.map((x) => x.id), kept = (l) => ids(l).filter((id) => out.has(id));
  const reorderedHere = !same(kept(b).filter((id) => M.has(id) && T.has(id)), kept(m).filter((id) => B.has(id) && T.has(id)));
  const reorderedThere = !same(kept(b).filter((id) => M.has(id) && T.has(id)), kept(t).filter((id) => B.has(id) && M.has(id)));
  const [first, second] = reorderedHere && !reorderedThere ? [m, t] : [t, m];
  const order = kept(first);
  const second_ = kept(second);
  second_.forEach((id, i) => {
    if (order.includes(id)) return;
    let at = 0; for (let j = i - 1; j >= 0; j--) { const k = order.indexOf(second_[j]); if (k >= 0) { at = k + 1; break; } }
    order.splice(at, 0, id);
  });
  for (const id of out.keys()) if (!order.includes(id)) order.push(id);
  return order.map((id) => out.get(id));
}

// The project put together, and the clashes: [{ where, id?, name?, field?, kind }].
export function merge3(base, mine, theirs) {
  base = isObj(base) ? base : {};
  const clashes = [], data = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(base)])) {
    const b = base[k], m = mine[k], t = theirs[k];
    let v;
    if (OURS.has(k)) v = m !== undefined ? m : t;
    else if (k === 'thumbs') v = fields3(isObj(b) ? b : {}, isObj(m) ? m : {}, isObj(t) ? t : {}, () => {}); // pictures: whichever is newer per shot, no report
    else if (hasIds(b, m, t)) v = list3(k, b || [], m || [], t || [], clashes);
    else if (isObj(m) && isObj(t)) v = fields3(b, m, t, (f) => clashes.push({ where: k, field: f, kind: 'both-changed' }));
    else v = value3(b, m, t, () => clashes.push({ where: k, kind: 'both-changed' }));
    if (v !== undefined) data[k] = v;
  }
  return { data, clashes };
}

// What changed between two versions, for a person: "Shot 3 changed, Dolly added, 1 note removed".
const NOUN = { shots: ['shot', 'shots'], props: ['thing', 'things'], notes: ['note', 'notes'], measures: ['measurement', 'measurements'], scans: ['scan', 'scans'], walks: ['walk', 'walks'] };
export function describeChanges(before, after) {
  before = isObj(before) ? before : {}; after = isObj(after) ? after : {};
  const out = [];
  for (const k of Object.keys(NOUN)) {
    const b = new Map((before[k] || []).map((x) => [x.id, x])), a = new Map((after[k] || []).map((x) => [x.id, x]));
    const added = [...a.keys()].filter((id) => !b.has(id)), removed = [...b.keys()].filter((id) => !a.has(id)), changed = [...a.keys()].filter((id) => b.has(id) && !same(a.get(id), b.get(id)));
    const say = (ids, verb, from) => { if (!ids.length) return; out.push(ids.length <= 2 ? `${ids.map((id) => label(from.get(id)) || NOUN[k][0]).join(' and ')} ${verb}` : `${ids.length} ${NOUN[k][1]} ${verb}`); };
    say(added, 'added', a); say(changed, 'changed', a); say(removed, 'removed', b);
  }
  for (const k of ['name', 'look', 'cut', 'defaults', 'lensKit', 'sceneNo', 'units', 'where', 'day']) if (k in after && !same(before[k], after[k])) out.push(k === 'name' ? `renamed ${after.name}` : k === 'look' ? 'the look changed' : k === 'cut' ? 'the cut settings changed' : k === 'defaults' ? 'the project camera changed' : k === 'lensKit' ? 'the lens kit changed' : k === 'sceneNo' ? 'the scene number changed' : k === 'where' ? 'the place changed' : k === 'day' ? 'the shooting day changed' : 'the units changed');
  return out;
}
