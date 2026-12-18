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

// Step-by-step plans: for every dish reachable from inv (up to `rounds` cooking steps deep), the ordered steps
// that make it from what you have. Each item uses the recipe that makes it in the fewest steps. The plan is then
// replayed against real quantities, so "short" lists what you'd run out of (e.g. an Egg needed by two steps).
// shortcut: a group input ("Any Milk") is taken from one member only, not split across several.
export function plans(inv, D, rounds = 4) {
  const have = new Map(inv), how = new Map();
  for (let r = 0; r < rounds; r++) {
    const fresh = matchRecipes(have, D).now.filter((rec) => rec.out.some((o) => !how.has(o.n) && !inv.has(o.n)));
    if (!fresh.length) break;
    for (const rec of fresh) for (const o of rec.out) if (!how.has(o.n) && !inv.has(o.n)) how.set(o.n, rec);
    for (const rec of fresh) for (const o of rec.out) have.set(o.n, Math.max(have.get(o.n) || 0, o.q));
  }
  // Which item fills input i: the item itself, else a group member you have, else one you can make.
  const pick = (i) => {
    const c = [i.n, ...(isGroup(i.n, D) ? (D.gm || {})[i.n] || [] : [])];
    return c.find((n) => inv.get(n)) || c.find((n) => how.has(n)) || i.n;
  };
  const out = [];
  for (const target of how.keys()) {
    const steps = [], seen = new Set(), visiting = new Set();
    const walk = (t) => {
      const rec = how.get(t);
      if (!rec || seen.has(rec) || visiting.has(t)) return;
      visiting.add(t);
      for (const i of rec.in) { const s = pick(i); if (!inv.has(s)) walk(s); }
      visiting.delete(t);
      if (!seen.has(rec)) { seen.add(rec); steps.push({ rec, uses: rec.in.map((i) => ({ n: pick(i), q: i.q })) }); }
    };
    walk(target);
    const stock = new Map(inv), short = new Map();
    for (const { rec, uses } of steps) {
      for (const u of uses) { const left = (stock.get(u.n) || 0) - u.q; if (left < 0) short.set(u.n, Math.max(short.get(u.n) || 0, -left)); stock.set(u.n, Math.max(0, left)); }
      for (const o of rec.out) stock.set(o.n, (stock.get(o.n) || 0) + o.q);
    }
    out.push({ target, steps, short: [...short].map(([n, q]) => ({ n, q })) });
  }
  return out.sort((a, b) => b.steps.length - a.steps.length || a.target.localeCompare(b.target));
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
// Same for a step-by-step plan: inputs cooked in an earlier step don't come from your inventory.
export function planUses(p) {
  const made = new Set();
  let n = 0;
  for (const { rec, uses } of p.steps) {
    for (const u of uses) if (!made.has(u.n)) n += u.q;
    for (const o of rec.out) made.add(o.n);
  }
  return n;
}

// "Clear my bag": the set of cooking actions (single recipes and multi-step plans, each possibly repeated)
// that together consume the most items from inv without over-using any. Ties go to more total healing.
// Searches combinations (greedy picks can block better ones), remembering explored states; after `limit`
// search nodes it stops and reports exact: false.
// shortcut: a group input ("Any Milk") is taken from one member only; plans whose steps would run short are skipped.
export function clearBag(inv, D, limit = 200000, ok = () => true) { // ok(name): which final dishes are allowed
  const names = [...inv.keys()], at = new Map(names.map((n, k) => [n, k]));
  const pick = (i) => [i.n, ...(isGroup(i.n, D) ? (D.gm || {})[i.n] || [] : [])].find((n) => inv.get(n)) || i.n;
  const vec = (pairs) => { const v = new Array(names.length).fill(0); for (const [n, q] of pairs) { if (!at.has(n)) return null; v[at.get(n)] += q; } return v; };
  const acts = [], seen = new Set();
  const add = (a, pairs, out) => {
    const v = vec(pairs); if (!v || !ok(out.n)) return;
    const key = v.join() + '>' + out.n + 'x' + out.q; if (seen.has(key)) return; seen.add(key);
    acts.push({ ...a, v, out, used: v.reduce((s, x) => s + x, 0), heal: score(out, D).total });
  };
  for (const r of matchRecipes(inv, D).now) add({ kind: 'recipe', rec: r }, r.in.map((i) => [pick(i), i.q]), r.out[0]);
  for (const p of plans(inv, D)) {
    if (p.steps.length < 2 || p.short.length) continue;
    const made = new Set(), pairs = [];
    for (const { rec, uses } of p.steps) { for (const u of uses) if (!made.has(u.n)) pairs.push([u.n, u.q]); for (const o of rec.out) made.add(o.n); }
    const last = p.steps[p.steps.length - 1].rec;
    add({ kind: 'plan', plan: p }, pairs, last.out.find((o) => o.n === p.target) || last.out[0]);
  }
  acts.sort((a, b) => b.used - a.used || b.heal - a.heal);
  const memo = new Map(); let nodes = 0, exact = true;
  const better = (a, b) => a.used > b.used || (a.used === b.used && a.heal > b.heal);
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
  const best = go(0, names.map((n) => inv.get(n)));
  const counts = new Map(); for (const j of best.list) counts.set(j, (counts.get(j) || 0) + 1);
  const left = new Map(inv); for (const j of best.list) acts[j].v.forEach((q, x) => { if (q) left.set(names[x], left.get(names[x]) - q); });
  for (const [n, q] of left) if (!q) left.delete(n);
  return { actions: [...counts].map(([j, times]) => ({ ...acts[j], times })), used: best.used, heal: best.heal, left, exact };
}
