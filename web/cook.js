// Recipe matching, same rules as renderer/index.html (have/miss/now/one).
export const isGroup = (n, D) => n in (D.gm || {}) || n.startsWith('Any ');
const members = (n, D) => (D.gm || {})[n] || [];

// inv: Map name -> qty. Returns how many of input i you have.
export function have(i, inv, D) {
  if (isGroup(i.n, D)) return members(i.n, D).reduce((s, n) => s + (inv.get(n) || 0), 0) + (inv.get(i.n) || 0);
  return inv.get(i.n) || 0;
}

export function matchRecipes(inv, D) {
  const used = D.recipes.filter((r) => r.in.some((i) => have(i, inv, D) > 0));
  const miss = (r) => r.in.filter((i) => have(i, inv, D) < i.q);
  return {
    now: used.filter((r) => !miss(r).length),
    one: used.filter((r) => miss(r).length === 1).map((r) => Object.assign({ missing: miss(r) }, r)),
  };
}

// Sankey flows: what you have -> what it makes -> what that makes, plus "one away" dishes with a
// "Missing: X" source. Returns [[source, target, qty]]. Links that would close a cycle are dropped
// (a Sankey can't draw cycles); variants of the same link keep the larger quantity.
// shortcut: assumes every cookable dish can be cooked once and reused, ignoring ingredients used up twice.
export function flows(inv, D, { oneAway: withOne = true, rounds = 4 } = {}) {
  const have = new Map(inv), links = new Map(), adj = new Map(), seen = new Set();
  const reaches = (a, b) => { const st = [a], vis = new Set(); while (st.length) { const n = st.pop(); if (n === b) return true; if (vis.has(n)) continue; vis.add(n); for (const m of adj.get(n) || []) st.push(m); } return false; };
  const add = (a, b, v) => {
    if (a === b) return;
    const k = a + '\0' + b;
    if (links.has(k)) { links.set(k, Math.max(links.get(k), v)); return; }
    if (reaches(b, a)) return;
    links.set(k, v); if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b);
  };
  const src = (i) => (isGroup(i.n, D) && !have.get(i.n) ? (D.gm[i.n] || []).find((m) => have.get(m)) || i.n : i.n);
  let oneAway = [];
  for (let r = 0; r < rounds; r++) {
    const { now, one } = matchRecipes(have, D);
    if (r === 0) oneAway = one;
    const fresh = now.filter((rec) => !seen.has(rec));
    if (!fresh.length) break;
    for (const rec of fresh) { seen.add(rec); for (const o of rec.out) for (const i of rec.in) add(src(i), o.n, i.q); }
    for (const rec of fresh) for (const o of rec.out) have.set(o.n, Math.max(have.get(o.n) || 0, o.q));
  }
  if (withOne) for (const rec of oneAway) if (!seen.has(rec)) for (const o of rec.out) for (const i of rec.in)
    add(rec.missing.includes(i) ? `Missing: ${i.n}` : src(i), o.n, i.q);
  return [...links].map(([k, v]) => [...k.split('\0'), v]);
}

// Exact route to one dish: the cooking steps that make `target` from inv, using up real quantities, trying every
// recipe for every item (an item can be taken from inv, cooked, or, up to maxMiss units in all, counted as
// missing). Best route = fewest missing, then fewest steps, then fewest of your items used.
// Returns {target, steps: [{rec, uses, out}], miss: [{n, q}], take: [[name, qty from inv]], used, out, exact, alts} or null;
// alts holds the next keep-1 best routes that take different items from your bag (for "Clear my bag").
// After `limit` search nodes it keeps the best found so far and sets exact: false.
// shortcut: a group input ("Any Milk") is filled from one member only, not split across several.
const producers = new WeakMap();
export function route(target, inv, D, { depth = 4, maxMiss = 1, limit = 20000, keep = 1 } = {}) {
  if (!producers.has(D)) { const m = new Map(); for (const r of D.recipes) for (const o of r.out) (m.get(o.n) || m.set(o.n, []).get(o.n)).push(r); producers.set(D, m); }
  const prod = producers.get(D), set = (st, n, q) => new Map(st).set(n, q);
  let kept = [], nodes = 0, exact = true; // the `keep` best routes, each using your bag differently
  const cmp = (a, b) => a.missN - b.missN || a.steps.length - b.steps.length || a.used - b.used;
  const worst = () => (kept.length >= keep ? kept[kept.length - 1] : null);
  const pruned = (acc) => { const w = worst(); return acc.miss > maxMiss || (w && (acc.miss > w.missN || (acc.miss === w.missN && acc.steps.length >= w.steps.length))); };
  // Every way to get q of `name` out of stock st; calls k(stockAfter, acc) for each. mode: 'top' must cook it,
  // 'member' (one option for a group input) is never counted as missing: the group itself is.
  const get = (name, q, st, dep, path, acc, k, mode) => {
    if (++nodes > limit) { exact = false; return; }
    if (pruned(acc)) return;
    const have = mode === 'top' ? 0 : st.get(name) || 0;
    if (have >= q) return k(set(st, name, have - q), acc);
    const need = q - have, st0 = have ? set(st, name, 0) : st;
    if (dep > 0 && !path.has(name)) for (const rec of prod.get(name) || []) {
      const times = Math.ceil(need / rec.out.find((o) => o.n === name).q), p2 = new Set(path).add(name);
      all(rec.in, times, st0, dep - 1, p2, acc, [], (st2, acc2, uses) => {
        let st3 = st2; for (const o of rec.out) st3 = set(st3, o.n, (st3.get(o.n) || 0) + o.q * times);
        k(set(st3, name, st3.get(name) - need), { ...acc2, steps: [...acc2.steps, { rec, uses, out: rec.out.map((o) => ({ n: o.n, q: o.q * times })) }] });
      });
    }
    if (!mode) k(st0, { ...acc, miss: acc.miss + need, missL: [...acc.missL, { n: name, q: need }] });
  };
  const all = (ins, times, st, dep, path, acc, uses, k) => {
    if (!ins.length) return k(st, acc, uses);
    const [i, ...rest] = ins, q = i.q * times, next = (c) => (st2, acc2) => all(rest, times, st2, dep, path, acc2, [...uses, { n: c, q }], k);
    if (isGroup(i.n, D)) for (const c of members(i.n, D)) get(c, q, st, dep, path, acc, next(c), 'member');
    get(i.n, q, st, dep, path, acc, next(i.n));
  };
  get(target, 1, inv, depth, new Set(), { steps: [], miss: 0, missL: [] }, (st, acc) => {
    if (acc.miss > maxMiss) return;
    const take = [...inv].map(([n, q]) => [n, q - (st.get(n) || 0)]).filter(([, q]) => q > 0), used = take.reduce((s, [, q]) => s + q, 0);
    const c = { steps: acc.steps, missN: acc.miss, miss: acc.missL, take, used, key: take.map((t) => t.join('×')).sort().join() + '|' + acc.missL.map((m) => m.n).join() };
    const same = kept.findIndex((k) => k.key === c.key);
    if (same >= 0) { if (cmp(c, kept[same]) < 0) kept[same] = c; else return; } else kept.push(c);
    kept = kept.sort(cmp).slice(0, keep);
  }, 'top');
  if (!kept.length) return null;
  const done = kept.map((b) => ({ target, steps: b.steps, miss: b.miss, take: b.take, used: b.used, out: b.steps[b.steps.length - 1].out.find((o) => o.n === target), exact }));
  return Object.assign(done[0], { alts: done.slice(1) });
}

// route() for every dish passing ok(name). onProgress(done, total) is called after each dish.
export function routes(inv, D, { ok = () => true, onProgress, ...opts } = {}) {
  const targets = [...new Set(D.recipes.flatMap((r) => r.out.map((o) => o.n)))].filter(ok), out = [];
  targets.forEach((t, k) => { const r = route(t, inv, D, opts); if (r) out.push(r); onProgress?.(k + 1, targets.length); });
  return out;
}

// What eating one of `name` does, from the wiki text: heal amount/duration, other effects, inventory size.
// size is [w, h] in cells (null if the wiki has none).
export function stats(name, D) {
  const info = (D.info || {})[name] || {}, eff = info.e || [];
  let heal = 0, secs = 0;
  const other = [];
  for (const e of eff) {
    const m = /^Gives (\d+(?:\.\d+)?) hea?l?th over (\d+(?:\.\d+)?) seconds?/i.exec(e);
    if (m && !heal) { heal = +m[1]; secs = +m[2]; } else other.push(e.replace(/\.$/, ''));
  }
  const size = info.s || null;
  return { heal, secs, other, size, cells: size ? size[0] * size[1] : null };
}

// Sort keys for something that makes `out` (an {n, q} result): heal per cell, then total heal from one craft.
export function score(out, D) {
  const s = stats(out.n, D);
  return { perCell: s.cells ? s.heal / s.cells : null, total: s.heal * (out.q || 1), ...s };
}

// Comparator for 'cell' | 'total' | 'steps' (keeps the given order); unknown size sorts after known ones under 'cell'.
export function byScore(mode, outOf, D) {
  return (a, b) => {
    if (mode === 'steps') return 0;
    const A = score(outOf(a), D), B = score(outOf(b), D);
    if (mode === 'cell') {
      if ((A.perCell == null) !== (B.perCell == null)) return A.perCell == null ? 1 : -1;
      if (B.perCell !== A.perCell) return B.perCell - A.perCell;
    }
    return B.total - A.total;
  };
}

// How many items from your inventory a recipe consumes (what you have of each input, up to what it needs).
export const recipeUses = (r, inv, D) => r.in.reduce((s, i) => s + Math.min(i.q, have(i, inv, D)), 0);
// "Clear my bag": the set of dishes (each made by its route(), possibly repeated)
// that together consume the most items from inv without over-using any. Ties go to more total healing.
// by: 'heal' ranks by total healing first (ties: more items used). must: a dish name that has to be in the
// plan (its best-scoring route is chosen together with the rest); if it can't be made, mustFailed is set.
// Searches combinations (greedy picks can block better ones), remembering explored states; after `limit`
// search nodes it stops and reports exact: false.
// shortcut: only the routes routes() kept per dish (keep option) are tried, not every possible one.
export function clearBag(inv, D, { limit = 200000, ok = () => true, by = 'used', must = null, rs = routes(inv, D, { ok, maxMiss: 0, keep: 3 }) } = {}) {
  const names = [...inv.keys()], at = new Map(names.map((n, k) => [n, k]));
  const vec = (pairs) => { const v = new Array(names.length).fill(0); for (const [n, q] of pairs) { if (!at.has(n)) return null; v[at.get(n)] += q; } return v; };
  const acts = [];
  for (const r of rs.flatMap((r) => [r, ...(r.alts || [])])) {
    const v = r.miss.length ? null : vec(r.take);
    if (v && ok(r.target)) acts.push({ route: r, v, out: r.out, used: r.used, heal: score(r.out, D).total });
  }
  const better = by === 'heal' ? (a, b) => a.heal > b.heal || (a.heal === b.heal && a.used > b.used)
    : (a, b) => a.used > b.used || (a.used === b.used && a.heal > b.heal);
  acts.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
  const memo = new Map(); let nodes = 0, exact = true;
  // Best combination using actions k.. (non-decreasing order, so each combination is tried once).
  const go = (k, stock) => {
    const key = k + '|' + stock.join();
    if (memo.has(key)) return memo.get(key);
    let best = { used: 0, heal: 0, list: [] };
    for (let j = k; j < acts.length; j++) {
      if (++nodes > limit) { exact = false; break; }
      const a = acts[j];
      if (a.v.some((q, x) => q > stock[x])) continue;
      const sub = go(j, stock.map((s, x) => s - a.v[x]));
      const cand = { used: sub.used + a.used, heal: sub.heal + a.heal, list: [j, ...sub.list] };
      if (better(cand, best)) best = cand;
    }
    memo.set(key, best);
    return best;
  };
  const start = names.map((n) => inv.get(n));
  let best = { used: 0, heal: 0, list: [] }, mustFailed = false;
  if (!must) best = go(0, start);
  else {
    // Each kept route of the must dish, then the best plan for what is left; the search limit is per route.
    const own = acts.map((a, j) => j).filter((j) => acts[j].route.target === must);
    for (const j of own) {
      nodes = 0;
      const sub = go(0, start.map((s, x) => s - acts[j].v[x]));
      const cand = { used: sub.used + acts[j].used, heal: sub.heal + acts[j].heal, list: [j, ...sub.list] };
      if (best.list.length === 0 || better(cand, best)) best = cand;
    }
    mustFailed = !own.length;
  }
  const counts = new Map(); for (const j of best.list) counts.set(j, (counts.get(j) || 0) + 1);
  const left = new Map(inv); for (const j of best.list) acts[j].v.forEach((q, x) => { if (q) left.set(names[x], left.get(names[x]) - q); });
  for (const [n, q] of left) if (!q) left.delete(n);
  return { actions: [...counts].map(([j, times]) => ({ ...acts[j], times })), used: best.used, heal: best.heal, left, exact, mustFailed };
}
