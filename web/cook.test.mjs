import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { matchRecipes } from './cook.js';

const D = JSON.parse(readFileSync(new URL('../data/recipes.json', import.meta.url), 'utf8'));
const outs = (rs) => rs.flatMap((r) => r.out.map((o) => o.n));

test('cook now', () => {
  assert.ok(outs(matchRecipes(new Map([['Herbs', 1], ['Paper', 1]]), D).now).includes('Admiral White Extra Strong'));
});
test('one away', () => {
  const { now, one } = matchRecipes(new Map([['Butter', 1]]), D);
  assert.ok(outs(one).includes('Butter Sandwich'));
  assert.ok(!outs(now).includes('Butter Sandwich'));
});
test('Any group satisfied by a member', () => {
  const r = D.recipes.find((r) => r.in.length === 1 && r.in[0].n === 'Any Milk' && r.in[0].q === 1)
    || D.recipes.find((r) => r.in.some((i) => i.n === 'Any Milk'));
  assert.ok(r, 'a recipe with Any Milk exists');
  const inv = new Map(r.in.map((i) => [i.n === 'Any Milk' ? 'Whole Milk' : i.n, i.q]));
  assert.ok(matchRecipes(inv, D).now.includes(r));
});

import { flows } from './cook.js';
test('flows: chains, missing nodes, no cycles', () => {
  const rows = flows(new Map([['Bread', 1], ['Banana', 1], ['Butter', 1]]), D);
  const has = (a, b) => rows.some(([s, t]) => s === a && t === b);
  assert.ok(has('Bread', 'Banana Bread'));
  assert.ok(rows.some(([s]) => s.startsWith('Missing: ')));
  const adj = new Map(); for (const [s, t] of rows) (adj.get(s) || adj.set(s, []).get(s)).push(t);
  const onPath = new Set(), done = new Set();
  const dfs = (n) => { if (onPath.has(n)) return false; if (done.has(n)) return true; onPath.add(n); for (const m of adj.get(n) || []) if (!dfs(m)) return false; onPath.delete(n); done.add(n); return true; };
  for (const n of adj.keys()) assert.ok(dfs(n), 'no cycle through ' + n);
});

import { route, routes } from './cook.js';
test('route: 2-step chain in order, counts only your items', () => {
  const r = route('Admiral White Extra Strong', new Map([['Sawdust', 2], ['Herbs', 1]]), D);
  assert.deepEqual(r.steps.map((s) => s.rec.out[0].n), ['Paper', 'Admiral White Extra Strong']);
  assert.deepEqual(r.miss, []);
  assert.equal(r.used, 3); // 2 Sawdust + 1 Herbs; the Paper is cooked, not taken from inventory
});
test('route: real quantities pick another recipe instead of running short', () => {
  // X = A + Y. Y can be made from A (but A is needed twice then) or from B.
  const T = { gm: {}, recipes: [
    { in: [{ n: 'A', q: 1 }], out: [{ n: 'Y', q: 1 }] },
    { in: [{ n: 'B', q: 1 }], out: [{ n: 'Y', q: 1 }] },
    { in: [{ n: 'A', q: 1 }, { n: 'Y', q: 1 }], out: [{ n: 'X', q: 1 }] }] };
  const r = route('X', new Map([['A', 1], ['B', 1]]), T);
  assert.deepEqual(r.miss, []);
  assert.deepEqual(r.take.sort(), [['A', 1], ['B', 1]]);
  assert.deepEqual(route('X', new Map([['A', 1]]), T).miss, [{ n: 'Y', q: 1 }]); // no B: one short (Y, fewer steps than cooking it)
});
test('route: missing counted through chains, groups filled by a member, deep chains', () => {
  const T = { gm: { 'Any Milk': ['Whole Milk'] }, recipes: [
    { in: [{ n: 'S', q: 1 }], out: [{ n: 'P', q: 1 }] },
    { in: [{ n: 'P', q: 1 }], out: [{ n: 'Q', q: 1 }] },
    { in: [{ n: 'Q', q: 1 }, { n: 'Any Milk', q: 1 }], out: [{ n: 'Z', q: 1 }] }] };
  const r = route('Z', new Map([['S', 1], ['Whole Milk', 1]]), T);
  assert.equal(r.steps.length, 3);
  assert.deepEqual(r.steps[2].uses, [{ n: 'Q', q: 1 }, { n: 'Whole Milk', q: 1 }]);
  assert.deepEqual(route('Z', new Map([['S', 1]]), T).miss, [{ n: 'Any Milk', q: 1 }]);
  assert.equal(route('Z', new Map(), T), null); // 2+ missing: over maxMiss
  assert.equal(route('Z', new Map([['S', 1], ['Whole Milk', 1]]), T, { depth: 2 }).miss.length, 1); // too deep to cook S->P->Q
});
test('routes: filter and progress', () => {
  const seen = [];
  const rs = routes(new Map([['Sawdust', 2], ['Herbs', 1]]), D, { ok: (n) => n === 'Paper' || n === 'Admiral White Extra Strong', maxMiss: 0, onProgress: (k, n) => seen.push([k, n]) });
  assert.deepEqual(rs.map((r) => r.target).sort(), ['Admiral White Extra Strong', 'Paper']);
  assert.deepEqual(seen, [[1, 2], [2, 2]]);
});

import { stats, byScore } from './cook.js';
test('stats: heal parsed, other effects kept, size from info.s', () => {
  const T = { info: { R: { e: ['Gives 40 health over 15 seconds.', 'Gives +50 Frost Resistance for 60 seconds.'], s: [2, 1] }, H: { e: ['Gives 5 heath over 5 seconds.'] } } };
  assert.deepEqual(stats('R', T), { heal: 40, secs: 15, other: ['Gives +50 Frost Resistance for 60 seconds'], size: [2, 1], cells: 2 });
  assert.equal(stats('H', T).heal, 5); // wiki typo "heath"
  assert.equal(stats('none', T).heal, 0);
});
test('byScore: per cell, then total; unknown size last', () => {
  const T = { info: { Big: { e: ['Gives 60 health over 5 seconds.'], s: [3, 1] }, Small: { e: ['Gives 30 health over 5 seconds.'], s: [1, 1] }, Nosize: { e: ['Gives 99 health over 5 seconds.'] } } };
  const outs = [{ n: 'Big', q: 1 }, { n: 'Nosize', q: 1 }, { n: 'Small', q: 1 }];
  assert.deepEqual([...outs].sort(byScore('cell', (o) => o, T)).map((o) => o.n), ['Small', 'Big', 'Nosize']);
  assert.deepEqual([...outs].sort(byScore('total', (o) => o, T)).map((o) => o.n), ['Nosize', 'Big', 'Small']);
  assert.deepEqual([{ n: 'Small', q: 3 }, { n: 'Big', q: 1 }].sort(byScore('total', (o) => o, T)).map((o) => o.n), ['Small', 'Big']); // 30×3 > 60
});

import { recipeUses } from './cook.js';
test('uses: counts inventory items a recipe consumes', () => {
  const r = D.recipes.find((r) => r.in.length === 2 && r.in[0].n === 'Herbs' && r.in[1].n === 'Paper');
  assert.equal(recipeUses(r, new Map([['Herbs', 1], ['Paper', 1]]), D), 2);
  assert.equal(recipeUses(r, new Map([['Herbs', 1]]), D), 1); // one-away: only what you have counts
});

import { clearBag } from './cook.js';
test('clearBag: beats greedy, respects stock', () => {
  // Greedy would take A×2 -> Y (2 items) and strand B. Best is A+B -> X plus A -> Z: all 3 items.
  const T = { gm: {}, info: {}, recipes: [
    { in: [{ n: 'A', q: 2 }], out: [{ n: 'Y', q: 1 }] },
    { in: [{ n: 'A', q: 1 }, { n: 'B', q: 1 }], out: [{ n: 'X', q: 1 }] },
    { in: [{ n: 'A', q: 1 }], out: [{ n: 'Z', q: 1 }] }] };
  const r = clearBag(new Map([['A', 2], ['B', 1]]), T);
  assert.equal(r.used, 3);
  assert.deepEqual(r.actions.map((a) => a.out.n).sort(), ['X', 'Z']);
  assert.equal(r.left.size, 0);
  assert.ok(r.exact);
});
test('clearBag: repeats a recipe when stock allows, counts plans without intermediates', () => {
  const r = clearBag(new Map([['Sawdust', 4], ['Herbs', 2]]), D);
  assert.equal(r.used, 6); // 2× (Sawdust×2 -> Paper, Herbs + Paper -> Admiral White)
  assert.equal(r.left.size, 0);
});
test('clearBag: skips dishes the filter rejects', () => {
  const T = { gm: {}, info: {}, recipes: [
    { in: [{ n: 'A', q: 2 }], out: [{ n: 'Big', q: 1 }] },
    { in: [{ n: 'A', q: 1 }], out: [{ n: 'Small', q: 1 }] }] };
  const r = clearBag(new Map([['A', 2]]), T, { ok: (n) => n !== 'Big' });
  assert.deepEqual(r.actions.map((a) => [a.out.n, a.times]), [['Small', 2]]);
});
test('clearBag: uses a dish\'s second route when the best one blocks another dish', () => {
  // Soup from Egg+Herbs or Potato+Herbs (same size); Omelette needs the Egg. Best: Soup via Potato, Omelette via Egg.
  const T = { gm: {}, info: {}, recipes: [
    { in: [{ n: 'Egg', q: 1 }, { n: 'Herbs', q: 1 }], out: [{ n: 'Soup', q: 1 }] },
    { in: [{ n: 'Potato', q: 1 }, { n: 'Herbs', q: 1 }], out: [{ n: 'Soup', q: 1 }] },
    { in: [{ n: 'Egg', q: 1 }], out: [{ n: 'Omelette', q: 1 }] }] };
  const inv = new Map([['Egg', 1], ['Herbs', 1], ['Potato', 1]]);
  assert.equal(route('Soup', inv, T, { keep: 3 }).alts.length, 1);
  const r = clearBag(inv, T);
  assert.equal(r.used, 3);
  assert.deepEqual(r.actions.map((a) => a.out.n).sort(), ['Omelette', 'Soup']);
});
test('clearBag: must-include dish and rank by healing', () => {
  // Stew eats 3 items and heals 10; Burger eats 2 and heals 50. Both need the Meat.
  const T = { gm: {}, recipes: [
    { in: [{ n: 'Meat', q: 1 }, { n: 'Carrot', q: 2 }], out: [{ n: 'Stew', q: 1 }] },
    { in: [{ n: 'Meat', q: 1 }, { n: 'Bun', q: 1 }], out: [{ n: 'Burger', q: 1 }] }],
    info: { Stew: { e: ['Gives 10 health over 5 seconds.'], s: [1, 1] }, Burger: { e: ['Gives 50 health over 5 seconds.'], s: [1, 1] } } };
  const inv = new Map([['Meat', 1], ['Carrot', 2], ['Bun', 1]]);
  assert.deepEqual(clearBag(inv, T).actions.map((a) => a.out.n), ['Stew']);
  assert.deepEqual(clearBag(inv, T, { by: 'heal' }).actions.map((a) => a.out.n), ['Burger']);
  const m = clearBag(inv, T, { must: 'Burger' });
  assert.deepEqual([m.actions.map((a) => a.out.n), m.used, m.mustFailed], [['Burger'], 2, false]);
  assert.equal(clearBag(inv, T, { must: 'Cake' }).mustFailed, true);
});
test('clearBag: an intermediate it cooks feeds another dish; intermediates earn no healing', () => {
  const T = { gm: {}, recipes: [
    { in: [{ n: 'Salt', q: 1 }, { n: 'Pepper', q: 1 }], out: [{ n: 'Spice', q: 1 }] },
    { in: [{ n: 'Meat', q: 1 }, { n: 'Spice', q: 1 }], out: [{ n: 'Taco', q: 2 }] }],
    info: { Taco: { e: ['Gives 20 health over 5 seconds.'] }, Spice: { e: ['Gives 5 health over 5 seconds.'] } } };
  const inv = new Map([['Meat', 2], ['Spice', 1], ['Salt', 1], ['Pepper', 1]]);
  for (const by of ['used', 'heal']) {
    const r = clearBag(inv, T, { by });
    assert.equal(r.left.size, 0, by);
    assert.deepEqual(r.actions.map((a) => [a.out.n, a.times]).sort(), [['Spice', 1], ['Taco', 2]], by);
    assert.equal(r.heal, 80, by); // 4 tacos; the Spice made on the way counts nothing
  }
});
import { bagActs, bagLP, bagResult } from './cook.js';
import { solveBag } from './bag.solve.js';
const exactBag = async (inv, T, opts = {}) => {
  const bag = bagActs(inv, T), s = await solveBag(bagLP(bag, opts));
  return { ...bagResult(bag, new Map(bag.acts.map((a, j) => [a, s.x[j] || 0]))), proven: s.proven };
};
test('exact solver (HiGHS): same answers as clearBag on the small cases', async () => {
  const T = { gm: {}, recipes: [
    { in: [{ n: 'Salt', q: 1 }, { n: 'Pepper', q: 1 }], out: [{ n: 'Spice', q: 1 }] },
    { in: [{ n: 'Meat', q: 1 }, { n: 'Spice', q: 1 }], out: [{ n: 'Taco', q: 2 }] }],
    info: { Taco: { e: ['Gives 20 health over 5 seconds.'] } } };
  const inv = new Map([['Meat', 2], ['Spice', 1], ['Salt', 1], ['Pepper', 1]]);
  const r = await exactBag(inv, T);
  assert.deepEqual([r.left.size, r.heal, r.proven], [0, 80, true]);
  assert.deepEqual(r.actions.map((a) => [a.out.n, a.times]), [['Spice', 1], ['Taco', 2]]);
  const bag = bagActs(inv, T), taco = bag.acts.find((a) => a.out.n === 'Taco');
  assert.equal(bagResult(bag, new Map([[taco, 3]])).cookable, false); // 3 tacos need 3 Spice, only 1 (and no maker)
  const T2 = { gm: {}, recipes: [
    { in: [{ n: 'Meat', q: 1 }, { n: 'Carrot', q: 2 }], out: [{ n: 'Stew', q: 1 }] },
    { in: [{ n: 'Meat', q: 1 }, { n: 'Bun', q: 1 }], out: [{ n: 'Burger', q: 1 }] }],
    info: { Stew: { e: ['Gives 10 health over 5 seconds.'] }, Burger: { e: ['Gives 50 health over 5 seconds.'] } } };
  const inv2 = new Map([['Meat', 1], ['Carrot', 2], ['Bun', 1]]);
  assert.deepEqual((await exactBag(inv2, T2)).actions.map((a) => a.out.n), ['Stew']);
  assert.deepEqual((await exactBag(inv2, T2, { by: 'heal' })).actions.map((a) => a.out.n), ['Burger']);
  assert.deepEqual((await exactBag(inv2, T2, { must: 'Burger' })).actions.map((a) => a.out.n), ['Burger']);
});
import { recipeModel } from './cook.js';
test('shared plan (one choice per recipe): a bulk recipe feeds several dishes; filtered items only as ingredients', async () => {
  const T = { gm: {}, recipes: [
    { in: [{ n: 'Flesh', q: 2 }], out: [{ n: 'Meat', q: 1 }] },
    { in: [{ n: 'Flesh', q: 4 }], out: [{ n: 'Meat', q: 3 }] },
    { in: [{ n: 'Meat', q: 1 }, { n: 'Spice', q: 1 }], out: [{ n: 'Taco', q: 2 }] },
    { in: [{ n: 'Spice', q: 1 }], out: [{ n: 'Dust', q: 1 }] }],
    info: { Taco: { e: ['Gives 20 health over 5 seconds.'] } } };
  const inv = new Map([['Flesh', 4], ['Spice', 3]]);
  for (const ok of [() => true, (n) => n === 'Taco']) {
    const m = recipeModel(inv, T, { ok }), s = await solveBag(m.lp), p = m.plan(s.cols);
    assert.equal(p.cookable, true);
    assert.deepEqual(p.steps.map((st) => [st.out[0].n, st.times]), [['Meat', 1], ['Taco', 3]]); // 4 → 3 Meat, all 3 used
    assert.deepEqual([p.left.size, [...p.made]], [0, [['Taco', 6]]]);
    assert.equal(p.heal, 120);
  }
});

test('parseBag reads plain, debug and mod formats', async () => {
  const { parseBag } = await import('./cook.js');
  const D = { ingredients: ['Egg', 'Salt'] };
  assert.deepEqual([...parseBag('{"egg": 2, "Salt": 1, "Pistol": 1}', D).inv], [['Egg', 2], ['Salt', 1]]);
  assert.deepEqual(parseBag('{"egg": 2, "Pistol": 1}', D).unknown, ['Pistol']);
  assert.deepEqual([...parseBag('{"inventory": {"Egg": 3}}', D).inv], [['Egg', 3]]);
  assert.deepEqual([...parseBag('{"items": [{"name": "Egg", "qty": 2}, {"name": "Egg"}, {"name": "Gun", "qty": 1}]}', D).inv], [['Egg', 3]]);
});

test('shared plan lists intermediates before the dishes that use them, in one line each', async () => {
  const T = { gm: {}, recipes: [
    { in: [{ n: 'Meat', q: 1 }, { n: 'Spice', q: 1 }], out: [{ n: 'Taco', q: 2 }] },
    { in: [{ n: 'Flesh', q: 2 }], out: [{ n: 'Meat', q: 1 }] }], info: {} };
  const m = recipeModel(new Map([['Meat', 1], ['Flesh', 2], ['Spice', 2]]), T), p = m.plan((await solveBag(m.lp)).cols);
  assert.deepEqual(p.steps.map((st) => [st.out[0].n, st.times]), [['Meat', 1], ['Taco', 2]]);
});

test('groups follow their label ("X or Y", "except Z"), not the whole category', () => {
  assert.deepEqual(D.gm['Skimmed Milk or Low Fat Milk'], ['Low Fat Milk', 'Skimmed Milk']);
  assert.ok(!D.gm['Any Milk, except Buttermilk'].includes('Buttermilk'));
  assert.ok(!D.gm['Any Flesh except Goblin'].includes('Goblin Flesh'));
  const shakes = (inv) => matchRecipes(new Map(inv), D).now.filter((r) => r.out[0].n === 'Berry Milkshake').length;
  assert.equal(shakes([['Berries', 1], ['Buttermilk', 1]]), 0);
  assert.equal(shakes([['Berries', 1], ['Skimmed Milk', 1]]), 1);
});
