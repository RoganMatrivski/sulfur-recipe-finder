'use strict';
// One-off: download every wiki icon listed in data/recipes.json into web/icons/ (the page needs same-origin pixels).
const fs = require('fs');
const path = require('path');

const UA = 'SULFUR-Interactive-Cookbook/1.0 (+https://github.com/SnailMango/sulfur-interactive-cookbook)';
const root = path.join(__dirname, '..');
const out = path.join(root, 'web', 'icons');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(name, url) {
  for (let a = 0; a < 5; a++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.status === 429) { await sleep(Math.max(3000 * (a + 1), (Number(r.headers.get('retry-after')) || 0) * 1000)); continue; }
      if (!r.ok) return false;
      fs.writeFileSync(path.join(out, name), Buffer.from(await r.arrayBuffer()));
      return true;
    } catch { await sleep(1500 * (a + 1)); }
  }
  return false;
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const { iconUrls } = JSON.parse(fs.readFileSync(path.join(root, 'data', 'recipes.json'), 'utf8'));
  const todo = Object.entries(iconUrls).filter(([n]) => !fs.existsSync(path.join(out, n)));
  const failed = [];
  for (let i = 0; i < todo.length; i += 4) { // 4 at a time, like the app's server
    await Promise.all(todo.slice(i, i + 4).map(async ([n, u]) => { if (!(await get(n, u))) failed.push(n); }));
  }
  console.log(`${todo.length - failed.length}/${todo.length} downloaded`);
  if (failed.length) { console.error('failed:', failed.join(', ')); process.exitCode = 1; }
})();
