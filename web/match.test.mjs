// Self-check of the icon matcher on the bundled sample screenshot (Node, no browser).
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { iconSigs, rank, detect, PICK } from './match.js';

// Minimal PNG decoder: 8-bit, non-interlaced, RGBA / RGB / palette (+tRNS). Test-only.
function png(buf) {
  let p = 8, w, h, type, plte, trns; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), t = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; assert.equal(d[8], 8); assert.equal(d[12], 0); }
    if (t === 'PLTE') plte = d; if (t === 'tRNS') trns = d; if (t === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = { 2: 3, 6: 4, 3: 1 }[type], raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = new Uint8ClampedArray(w * h * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      cur[i] = line[i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (type === 3) { const k = cur[x]; out.set([plte[k * 3], plte[k * 3 + 1], plte[k * 3 + 2], trns && k < trns.length ? trns[k] : 255], o); }
      else out.set([cur[x * bpp], cur[x * bpp + 1], cur[x * bpp + 2], bpp === 4 ? cur[x * bpp + 3] : 255], o);
    }
    prev = cur;
  }
  return { data: out, width: w, height: h };
}

const D = JSON.parse(readFileSync(new URL('../data/recipes.json', import.meta.url), 'utf8'));
const have = new Set(readdirSync(new URL('./icons/', import.meta.url)));
const ICONS = Object.entries(D.icons).filter(([, f]) => have.has(f))
  .map(([name, f]) => ({ name, img: png(readFileSync(new URL('./icons/' + f, import.meta.url))), size: D.info[name]?.s }));

// Picks with a confident score, sorted. DEBUG=1 prints every box.
function picks(file) {
  const { items } = detect(png(readFileSync(new URL(file, import.meta.url))), ICONS, 3);
  if (process.env.DEBUG) for (const { b, top } of items) console.log(b.x, b.y, b.w, b.h, top.map((r) => r.name + ':' + r.d.toFixed(3)).join('  '));
  return items.filter((i) => i.top[0].d < PICK).map((i) => i.top[0].name).sort();
}

test('icons match themselves', () => {
  const sigs = ICONS.map(({ name, img }) => ({ name, sigs: iconSigs(img, [30, 30, 30]) })).filter((i) => i.sigs.length);
  for (const ic of sigs) assert.equal(rank(ic.sigs[0], sigs, 1)[0].name, ic.name);
});

test('sample screenshot 1 (dark cells)', () => {
  assert.deepEqual(picks('./fixtures/inventory-1.png'), ['Bottled Water', 'Broth', 'Broth', 'Broth', 'Candy Cane',
    'Cheese Sandwich', 'Cheese Sandwich', 'Chocolate Ball', 'Chocolate Ball', 'Dumpling', 'Dumpling', 'Dynamite', 'Egg',
    'Health Potion', 'Health Potion', 'Herbal Tea', 'Meringue', 'Mystery Meat', 'Mystery Meat', 'Nashville Hot Chicken',
    'Pölsa', 'Stew', 'Stick Grenade']);
});

test('sample screenshot 2 (shaded cells, multi-cell items)', () => {
  // Sashimi (on a board) is recognised but scores above PICK, so it is the first suggestion, not auto-picked.
  assert.deepEqual(picks('./fixtures/inventory-2.png'), ['Beef Jerky', 'Black Pepper', 'Bottled Water', 'Butter',
    'Cheeseburger', 'Cheeseburger', 'Egg', 'Egg', 'Egg', 'Fried Blood Pudding', 'Hot Sauce', 'Hot Snacks', 'Leverpastej', 'Leverpastej',
    'Meat Skewer', 'Mystery Meat', 'Mystery Meat', 'Mystery Meat', 'Potato', 'Red Wine', 'Salt', 'Soda', 'Spaghetti',
    'Spice Mix', 'Spice Mix', 'Spice Mix', 'Spicy Sausage', 'SulfCola']);
});

const INV3 = ['Beef Jerky', 'Bone', 'Bone', 'Bone', 'Bottled Water', 'Brain',
    'Brain', 'Bread', 'Bread', 'Bread', 'Butter', 'Butter', 'Cacao', 'Egg', 'Egg', 'Egg', 'False Sulfcap', 'False Sulfcap',
    'False Sulfcap', 'False Sulfcap', 'False Sulfcap', 'Flour', 'French Hotdog', 'Fried Blood Pudding', 'Fried Blood Pudding',
    'Heart', 'Heart', 'Heart', 'Hot Sauce', 'Hot Sauce', 'Hot Sauce', 'Hot Sauce', 'Human Flesh', 'Human Skin', 'Intestines',
    'Latte', 'Leverpastej', 'Leverpastej', 'Matcha', 'Potato', 'Potato', 'Rice', 'Rock', 'Rock', 'Rödsopp', 'Rödsopp', 'Rödsopp',
    'Rödsopp', 'Rödsopp', 'Soda', 'Soda', 'Soda', 'Soda', 'Spaghetti', 'Spice Mix', 'Spice Mix', 'Spice Mix', 'Spicy Sausage',
    'Sugar', 'Velvet Bell', 'Velvet Bell', 'Velvet Bell', 'Velvet Bell'];
test('sample screenshot 3 (small cells, 2x2 sacks, items touching grid lines)', () => {
  // Beans (0.26) is recognised but scores above PICK: first suggestion, not auto-picked.
  assert.deepEqual(picks('./fixtures/inventory-3.png'), INV3);
});

// Full 1366x768 screenshots: own inventory plus storage / trader, every grid pooled.
const BAG = ['Cheese Tops', 'Cheeseburger', 'Sweet Gum', 'Sweet Gum'];
test('full screenshot: inventory + storage (storage is screenshot 3)', () => {
  assert.deepEqual(picks('./fixtures/full-1-inventory-storage.png'), [...INV3, ...BAG].sort());
});
test('full screenshot: inventory + trader (gear is not food)', () => {
  assert.deepEqual(picks('./fixtures/full-2-trader.png'), [...BAG, 'Metal Scrap', 'Metal Scrap', 'Solution'].sort());
});
test('full screenshot: empty storage', () => {
  // The Cheeseburger cell has a lit see-through background behind it; it is missed (known limit).
  assert.deepEqual(picks('./fixtures/full-4-empty-storage.png'), ['Cheese Tops', 'Sweet Gum', 'Sweet Gum']);
});
test('full screenshot: lit storage (yellow items on lines, cut loaf, sacks)', () => {
  // Two of the three Hearts are under the player's hand and are missed; the Beans can scores 0.32 (not picked).
  assert.deepEqual(picks('./fixtures/full-5-storage-light.png'), ['Beef Jerky', 'Beef Jerky', 'Black Pepper', 'Black Pepper',
    'Bone', 'Bone', 'Bottled Water', 'Bread', 'Butter', 'Cacao', 'Cereal', 'Cereal', 'Cereal', 'Cereal', 'Cheeseburger',
    'Cheeseburger', 'Cheeseburger', 'Dumpling', 'Egg', 'Egg', 'Egg', 'False Sulfcap', 'False Sulfcap', 'False Sulfcap',
    'False Sulfcap', 'Flour', 'French Hotdog', 'Heart', 'Herbs', 'Hot Sauce', 'Hot Sauce', 'Hot Sauce', 'Hot Sauce',
    'Human Flesh', 'Human Flesh', 'Latte', 'Leverpastej', 'Leverpastej', 'Leverpastej', 'Leverpastej', 'Matcha', 'Potato',
    'Red Wine', 'Red Wine', 'Rice', 'Rock', 'Rödsopp', 'Rödsopp', 'Rödsopp', 'Rödsopp', 'Rödsopp', 'Soda', 'Soda', 'Soda',
    'Soda', 'Soda', 'Spaghetti', 'Spaghetti', 'Spice Mix', 'Spice Mix', 'Spicy Sausage', 'Spleen', 'Sugar', 'Sugar',
    'Velvet Bell', 'Velvet Bell', 'Velvet Bell', 'Velvet Bell']);
});
test('full screenshot: dishes (only the ones clear by eye)', () => {
  const got = picks('./fixtures/full-3-dishes.png'), left = [...got];
  const want = [...BAG, 'Power Bar', 'Health Potion', 'Berry Milkshake', 'Pilk', 'Molotov Cocktail', 'Stick Grenade',
    'Hardshell Taco', 'Hardshell Taco', 'Hot Snacks', 'Hot Snacks', 'Hot Snacks', 'Mulled Wine', 'Mulled Wine', 'Spaghetti Bolognese'];
  for (const n of want) { const i = left.indexOf(n); assert.ok(i >= 0, `${n} missing from ${got}`); left.splice(i, 1); }
});
