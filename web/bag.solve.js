import loadHighs from './vendor/highs/highs.mjs';
let highs;
// Solves {primary, secondary} from bagLP(): the main goal, then the other goal with the main one held.
// Returns { x: [value of x0, x1...], cols: {column name: value}, proven } or { error }. time: seconds per stage before taking the best found.
export async function solveBag({ primary, secondary }, time = 15) {
  highs ||= await loadHighs();
  const opts = { output_flag: false, time_limit: time, mip_rel_gap: 0 };
  const ok = (r) => r.Status === 'Optimal' || (r.Status === 'Time limit reached' && r.ObjectiveValue != null && r.Columns);
  const r1 = highs.solve(primary, opts);
  if (!ok(r1)) return { error: `solver: ${r1.Status}` };
  // Goals are whole numbers, so holding the main one at (best - 0.5) or more keeps it at its best.
  const r2 = highs.solve(secondary.replace('__FLOOR__', String(Math.round(r1.ObjectiveValue) - 0.5)), opts);
  const r = ok(r2) ? r2 : r1, x = [], cols = {};
  for (const [name, c] of Object.entries(r.Columns)) { cols[name] = c.Primal; if (name[0] === 'x') x[+name.slice(1)] = Math.round(c.Primal); }
  return { x, cols, proven: r1.Status === 'Optimal' && r2.Status === 'Optimal' };
}
