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

import { plans } from './cook.js';
test('plans: 2-step chain in order', () => {
  const p = plans(new Map([['Sawdust', 2], ['Herbs', 1]]), D).find((x) => x.target === 'Admiral White Extra Strong');
  assert.ok(p, 'Admiral White reachable');
  assert.deepEqual(p.steps.map((s) => s.rec.out[0].n), ['Paper', 'Admiral White Extra Strong']);
  assert.deepEqual(p.short, []);
});
test('plans: flags an ingredient needed by two steps', () => {
  const T = { gm: {}, recipes: [{ in: [{ n: 'A', q: 1 }], out: [{ n: 'Y', q: 1 }] }, { in: [{ n: 'A', q: 1 }, { n: 'Y', q: 1 }], out: [{ n: 'X', q: 1 }] }] };
  const p = plans(new Map([['A', 1]]), T).find((x) => x.target === 'X');
  assert.deepEqual(p.short, [{ n: 'A', q: 1 }]);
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

import { recipeUses, planUses } from './cook.js';
test('uses: counts inventory items consumed, not intermediates', () => {
  const p = plans(new Map([['Sawdust', 2], ['Herbs', 1]]), D).find((x) => x.target === 'Admiral White Extra Strong');
  assert.equal(planUses(p), 3); // 2 Sawdust + 1 Herbs; the Paper is cooked, not taken from inventory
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
  const r = clearBag(new Map([['A', 2]]), T, undefined, (n) => n !== 'Big');
  assert.deepEqual(r.actions.map((a) => [a.out.n, a.times]), [['Small', 2]]);
});
