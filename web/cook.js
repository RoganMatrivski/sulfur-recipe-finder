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
// that together leave the fewest items in inv without over-using any. Ties go to more total healing.
// A dish whose result another dish takes from the bag (Spice Mix, Mystery Meat...) is an intermediate: its result
// goes back into the shared stock, so other dishes can use it; it earns no healing, and if nothing uses it, it
// counts as left over. So final dishes come first.
// by: 'heal' ranks by total healing first (ties: more items used). must: a dish name that has to be in the
// plan (its best-scoring route is chosen together with the rest); if it can't be made, mustFailed is set.
// Searches combinations (greedy picks can block better ones), remembering explored states; after `limit`
// search nodes it stops and reports exact: false.
// shortcut: only the routes routes() kept per dish (keep option) are tried, not every possible one.
export function clearBag(inv, D, { limit = 200000, ok = () => true, by = 'used', must = null, rs = routes(inv, D, { ok, maxMiss: 0, keep: 3 }) } = {}) {
  const bag = bagActs(inv, D, { ok, rs }), { names, start } = bag, acts = bag.acts.slice();
  // Makers of an intermediate must come before the dishes using it (the search only goes forward through acts):
  // deeper intermediates first. shortcut: cycles between intermediates are cut, so such a chain may be missed.
  const height = new Map(), h = (n, seen = new Set()) => {
    if (height.has(n)) return height.get(n);
    if (seen.has(n)) return 0;
    seen.add(n);
    const v = 1 + Math.max(0, ...acts.filter((a) => a.mid && a.route.take.some(([t]) => t === n)).map((a) => h(a.out.n, seen)));
    height.set(n, v); return v;
  };
  const better = by === 'heal' ? (a, b) => a.heal > b.heal || (a.heal === b.heal && a.net > b.net)
    : (a, b) => a.net > b.net || (a.net === b.net && a.heal > b.heal);
  const lvl = (a) => (a.mid ? h(a.out.n) : 0);
  acts.sort((a, b) => lvl(b) - lvl(a) || (better(a, b) ? -1 : better(b, a) ? 1 : 0));
  // Branch and bound over combinations (actions in non-decreasing order, so each is tried once). A branch is cut
  // when even its best case can't beat the best plan found so far: only items some later action takes can still
  // go, and healing per item taken is capped by the best remaining dish (times what intermediates can multiply).
  const N = names.length, sum = (v) => v.reduce((x, y) => x + y, 0);
  const reach = new Array(acts.length + 1), rate = new Array(acts.length + 1);
  reach[acts.length] = new Array(N).fill(false); rate[acts.length] = 0;
  for (let j = acts.length - 1; j >= 0; j--) {
    reach[j] = reach[j + 1].map((r, x) => r || acts[j].c[x] > 0);
    rate[j] = Math.max(rate[j + 1], acts[j].mid ? 0 : acts[j].heal / sum(acts[j].c));
  }
  const grow = acts.reduce((g, a) => (a.mid ? g * Math.max(1, a.out.q / sum(a.c)) : g), 1);
  const main = by === 'heal' ? (p) => p.heal : (p) => p.net;
  const bound = (k, stock) => { let s = 0; for (let x = 0; x < N; x++) if (reach[k][x]) s += stock[x]; return by === 'heal' ? s * grow * rate[k] : s; };
  let nodes = 0, cut = false, best = null, noMid = false;
  const list = [];
  const go = (k, stock, net, heal) => {
    if (++nodes > limit) { cut = true; return; }
    const cur = { net, heal };
    if (!best || better(cur, best)) best = { net, heal, list: list.slice() };
    if (main(cur) + bound(k, stock) < main(best)) return;
    for (let j = k; j < acts.length && nodes <= limit; j++) {
      const a = acts[j];
      if ((noMid && a.mid) || a.c.some((q, x) => q > stock[x])) continue;
      for (let x = 0; x < N; x++) stock[x] -= a.v[x];
      list.push(j); go(j, stock, net + a.net, heal + a.heal); list.pop();
      for (let x = 0; x < N; x++) stock[x] += a.v[x];
    }
  };
  let exact = true, mustFailed = false;
  // Final dishes alone first (half the budget): intermediates come first in acts, so without this the search
  // can spend its whole budget on plans built around them before it finds a good plain one to cut against.
  // Only the full second pass decides whether the answer is proven.
  const run = (stock, net, heal) => {
    noMid = true; nodes = limit / 2; go(0, stock.slice(), net, heal);
    noMid = false; nodes = 0; cut = false; go(0, stock, net, heal);
    if (cut) exact = false;
  };
  if (!must) run(start.slice(), 0, 0);
  else {
    // Each kept route of the must dish, then the best plan for what is left; the search limit is per route.
    const own = acts.map((a, j) => j).filter((j) => acts[j].route.target === must && !acts[j].c.some((q, x) => q > start[x]));
    for (const j of own) { list.push(j); run(start.map((s, x) => s - acts[j].v[x]), acts[j].net, acts[j].heal); list.pop(); }
    mustFailed = !own.length;
  }
  if (!best || (must && !best.list.length)) best = { list: [] };
  const counts = new Map(); for (const j of best.list) counts.set(acts[j], (counts.get(acts[j]) || 0) + 1);
  return { ...bagResult(bag, counts), exact, mustFailed };
}

// The dishes Clear my bag can choose from: every kept route (best + alts) with nothing missing that passes ok.
// c: what one cook takes from stock; v: net change of stock (an intermediate gives its result back); used: c's
// total; net: v's total; heal: total healing, 0 for an intermediate. names/start: the stock's items and amounts.
// A dish whose result another dish takes from the bag (Spice Mix, Mystery Meat...) is an intermediate.
export function bagActs(inv, D, { ok = () => true, rs = routes(inv, D, { ok, maxMiss: 0, keep: 3 }) } = {}) {
  const names = [...inv.keys()], at = new Map(names.map((n, k) => [n, k]));
  const vec = (pairs) => { const v = new Array(names.length).fill(0); for (const [n, q] of pairs) { if (!at.has(n)) return null; v[at.get(n)] += q; } return v; };
  const acts = [];
  for (const r of rs.flatMap((r) => [r, ...(r.alts || [])])) {
    const c = r.miss.length ? null : vec(r.take);
    if (c && ok(r.target)) acts.push({ route: r, c, v: c, out: r.out, used: r.used, net: r.used, heal: score(r.out, D).total, mid: false });
  }
  const pooled = new Set(acts.flatMap((a) => a.route.take.map(([n]) => n)));
  for (const a of acts) if (pooled.has(a.out.n)) {
    a.v = a.c.slice(); a.v[at.get(a.out.n)] -= a.out.q; a.net -= a.out.q; a.heal = 0; a.mid = true;
  }
  return { names, start: names.map((n) => inv.get(n)), acts };
}

// A plan from {act -> times}: the actions in an order they can be cooked (an intermediate before the dishes
// using it), net items cleared, healing and what is left. cookable: false if no such order exists, which the
// exact solver's answer could in theory hit (it doesn't see cooking order).
export function bagResult({ names, start, acts }, counts) {
  const stock = start.slice(), todo = [...counts].filter(([, t]) => t > 0).map(([a, t]) => [a, t]), order = [];
  for (let moved = true; moved;) {
    moved = false;
    for (const p of todo) while (p[1] && p[0].c.every((q, x) => q <= stock[x])) {
      p[0].v.forEach((q, x) => (stock[x] -= q)); p[1]--; moved = true; if (!order.includes(p[0])) order.push(p[0]);
    }
  }
  let net = 0, heal = 0; for (const [a, t] of counts) { net += a.net * t; heal += a.heal * t; }
  const left = new Map(names.map((n, x) => [n, start[x]]));
  for (const [a, t] of counts) a.v.forEach((q, x) => { if (q) left.set(names[x], left.get(names[x]) - q * t); });
  for (const [n, q] of left) if (!q) left.delete(n);
  return { actions: order.map((a) => ({ ...a, times: counts.get(a) })), used: net, heal, left, cookable: todo.every(([, t]) => !t) };
}

// Clear my bag as a whole-number program for an exact solver (HiGHS, in bag.worker.js), in CPLEX LP format:
// x_j = how many times to cook acts[j]; stock never goes negative (an intermediate's result counts as stock);
// maximize the main goal. `secondary` maximizes the other goal with the main one held at __FLOOR__ or better,
// so ties are broken the same way as clearBag.
// shortcut: like clearBag, only the routes routes() kept are choices; cycles between intermediates are not ruled out.
export function bagLP({ start, acts }, { by = 'used', must = null } = {}) {
  const lin = (co) => co.map((q, j) => (q ? `${q < 0 ? '-' : '+'} ${Math.abs(q)} x${j}` : '')).filter(Boolean).join(' ') || '0 x0';
  const netC = acts.map((a) => a.net), healC = acts.map((a) => a.heal);
  const [first, second] = by === 'heal' ? [healC, netC] : [netC, healC];
  const rows = start.map((s, x) => [acts.map((a) => a.v[x]), s]).filter(([co]) => co.some(Boolean)).map(([co, s], k) => ` s${k}: ${lin(co)} <= ${s}`);
  if (must) rows.push(` must: ${lin(acts.map((a) => (a.route.target === must ? 1 : 0)))} >= 1`);
  const top = start.reduce((x, y) => x + y, 0);
  const tail = `Bounds\n${acts.map((a, j) => ` 0 <= x${j} <= ${top}`).join('\n')}\nGenerals\n ${acts.map((a, j) => `x${j}`).join(' ')}\nEnd`;
  const lp = (obj, extra) => `Maximize\n obj: ${lin(obj)}\nSubject To\n${[...rows, ...extra].join('\n') || ' none: 0 x0 >= 0'}\n${tail}`;
  return { primary: lp(first, []), secondary: lp(second, [` floor: ${lin(first)} >= __FLOOR__`]) };
}

// Clear my bag with one choice per recipe (the optional "share cooked items" mode, exact solver only). Unlike
// bagLP, everything cooked goes into one shared stock, so a bulk recipe (Flesh ×4 → Mystery Meat ×3) can feed
// several dishes, and a step's extra output isn't lost.
// Leftovers: what remains of your bag's items (and of anything failing ok). Something failing ok (Buttermilk or a
// 2×1 dish in 1×1 mode) is cooked only to feed another recipe. Cooked dishes passing ok are results: each one
// left at the end adds its healing.
// x_j = times recipe j runs; y_k = how much of one member fills a group input ("Any Flesh").
// Returns { lp: {primary, secondary}, plan(cols) } where plan turns the solver's columns into a plan.
export function recipeModel(inv, D, { ok = () => true, by = 'used', must = null } = {}) {
  // Recipes you can reach from the bag, cooking along the way.
  const avail = new Set(inv.keys()), fills = (i) => (isGroup(i.n, D) ? [...members(i.n, D), i.n] : [i.n]).filter((n) => avail.has(n));
  const recs = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const r of D.recipes) if (!recs.includes(r) && r.in.every((i) => fills(i).length)) {
      recs.push(r); grew = true; for (const o of r.out) avail.add(o.n);
    }
  }
  const items = [...avail], start = (n) => inv.get(n) || 0;
  const counted = (n) => inv.has(n) || !ok(n), heal = (n) => (counted(n) ? 0 : score({ n, q: 1 }, D).total);
  // Columns: x per recipe, then y per (recipe, group input, member).
  const cols = recs.map((r, j) => ({ name: `x${j}`, r }));
  const ys = [];
  recs.forEach((r, j) => r.in.forEach((i, k) => { if (isGroup(i.n, D)) for (const m of fills(i)) ys.push({ name: `y${ys.length}`, j, k, m }); }));
  // Per item: what one unit of each column takes (+) or makes (-).
  const flow = new Map(items.map((n) => [n, new Map()]));
  const add = (n, col, q) => { const f = flow.get(n); f.set(col, (f.get(col) || 0) + q); };
  recs.forEach((r, j) => { for (const i of r.in) if (!isGroup(i.n, D)) add(i.n, `x${j}`, i.q); for (const o of r.out) add(o.n, `x${j}`, -o.q); });
  for (const y of ys) add(y.m, y.name, 1);
  const lin = (m) => [...m].filter(([, q]) => q).map(([c, q]) => `${q < 0 ? '-' : '+'} ${Math.abs(q)} ${c}`).join(' ') || '0 x0';
  // Goals per column: items cleared (counted items taken minus made) and healing of results left at the end.
  const used = new Map(), hl = new Map();
  for (const [n, f] of flow) for (const [c, q] of f) {
    if (counted(n)) used.set(c, (used.get(c) || 0) + q);
    else if (heal(n)) hl.set(c, (hl.get(c) || 0) - q * heal(n));
  }
  const rows = [];
  let s = 0;
  for (const [n, f] of flow) if ([...f.values()].some(Boolean)) {
    rows.push(` s${s}: ${lin(f)} <= ${start(n)}`);
    // Something the filter rejects (a 2×1 dish in 1×1 mode) may be cooked only to feed another recipe: you never
    // end with more of it than you had. Otherwise cooking it would just shrink the leftover count.
    if (!ok(n)) rows.push(` k${s}: ${lin(f)} >= 0`);
    s++;
  }
  recs.forEach((r, j) => r.in.forEach((i, k) => {
    if (!isGroup(i.n, D)) return;
    const m = new Map(ys.filter((y) => y.j === j && y.k === k).map((y) => [y.name, 1])); m.set(`x${j}`, -i.q);
    rows.push(` g${j}_${k}: ${lin(m)} = 0`);
  }));
  if (must && flow.has(must)) rows.push(` must: ${lin(new Map([...flow.get(must)].map(([c, q]) => [c, -q])))} >= 1`);
  else if (must) rows.push(' must: 0 x0 >= 1');
  const names = [...cols.map((c) => c.name), ...ys.map((y) => y.name)], top = 10 * [...inv.values()].reduce((a, b) => a + b, 0) + 10;
  const tail = `Bounds\n${names.map((c) => ` 0 <= ${c} <= ${top}`).join('\n')}\nGenerals\n ${names.join(' ')}\nEnd`;
  const [first, second] = by === 'heal' ? [hl, used] : [used, hl];
  const lp = (obj, extra) => `Maximize\n obj: ${lin(obj)}\nSubject To\n${[...rows, ...extra].join('\n') || ' none: 0 x0 >= 0'}\n${tail}`;

  // Solver columns -> plan: steps in an order they can be cooked (cookable: false if none), what is left,
  // the dishes you end up with, items cleared and healing.
  const plan = (sol) => {
    const v = (c) => Math.round(sol[c] || 0), stock = new Map(items.map((n) => [n, start(n)]));
    const runs = recs.map((r, j) => v(`x${j}`)), yl = new Map(ys.map((y) => [y, v(y.name)]));
    const steps = [];
    // Intermediates first: a recipe's depth is 1 + the deepest used recipe that takes its output; finals are 0.
    const takes = (c, n) => c.in.some((i) => i.n === n || (isGroup(i.n, D) && members(i.n, D).includes(n)));
    const depth = new Map(), deep = (j, seen = new Set()) => {
      if (depth.has(j)) return depth.get(j);
      seen.add(j);
      let d = 0;
      recs.forEach((c, k) => { if (runs[k] && !seen.has(k) && recs[j].out.some((o) => takes(c, o.n))) d = Math.max(d, 1 + deep(k, seen)); });
      seen.delete(j); depth.set(j, d);
      return d;
    };
    const order = recs.map((r, j) => j).filter((j) => runs[j]).sort((a, b) => deep(b) - deep(a));
    for (let moved = true; moved;) {
      moved = false;
      order.forEach((j) => { const r = recs[j];
        while (runs[j]) {
          // One run: take each input from stock (a group input from its members, as the solver split it).
          const take = [];
          for (const [k, i] of r.in.entries()) {
            if (!isGroup(i.n, D)) { take.push([i.n, i.q]); continue; }
            let need = i.q;
            for (const y of ys) if (need && y.j === j && y.k === k) { const q = Math.min(need, yl.get(y)); if (q) { take.push([y.m, q, y]); need -= q; } }
            if (need) return;
          }
          const tot = new Map(); for (const [n, q] of take) tot.set(n, (tot.get(n) || 0) + q);
          if ([...tot].some(([n, q]) => stock.get(n) < q)) return;
          for (const [n, q, y] of take) { stock.set(n, stock.get(n) - q); if (y) yl.set(y, yl.get(y) - q); }
          for (const o of r.out) stock.set(o.n, stock.get(o.n) + o.q);
          runs[j]--; moved = true;
          const last = steps[steps.length - 1];
          if (last && last.rec === r) { last.times++; for (const [n, q] of tot) last.uses.set(n, (last.uses.get(n) || 0) + q); }
          else steps.push({ rec: r, times: 1, uses: tot });
        }
      });
    }
    const left = new Map(), made = new Map();
    let cleared = 0, healing = 0;
    for (const [n, q] of stock) {
      if (counted(n)) { if (q) left.set(n, q); cleared += start(n) - q; }
      else if (q) { made.set(n, q); healing += q * heal(n); }
    }
    return {
      steps: steps.map((st) => ({ rec: st.rec, times: st.times, uses: [...st.uses].map(([n, q]) => ({ n, q })), out: st.rec.out.map((o) => ({ n: o.n, q: o.q * st.times })) })),
      left, made, used: cleared, heal: healing, cookable: runs.every((t) => !t),
    };
  };
  return { lp: { primary: lp(first, []), secondary: lp(second, [` floor: ${lin(first)} >= __FLOOR__`]) }, plan, size: { recipes: recs.length, columns: names.length } };
}

// Pasted bag data → Map name→qty of known ingredients. Accepts {"Egg": 9}, a debug-info blob ({inventory: {...}})
// or the exporter mod's {items: [{name, qty}]}. Names match case-insensitively; the rest go in `unknown`.
export function parseBag(text, D) {
  const j = JSON.parse(text), raw = new Map();
  const add = (n, q) => raw.set(String(n), (raw.get(String(n)) || 0) + (Number.isFinite(+q) && +q > 0 ? +q : 1));
  if (Array.isArray(j?.items)) for (const it of j.items) add(it.name, it.qty);
  else for (const [n, q] of Object.entries(j?.inventory || j || {})) add(n, q);
  const known = new Map(D.ingredients.map((n) => [n.toLowerCase(), n])), inv = new Map(), unknown = [];
  for (const [n, q] of raw) { const k = known.get(n.trim().toLowerCase()); if (k) inv.set(k, (inv.get(k) || 0) + q); else unknown.push(n); }
  return { inv, unknown };
}
