// Local icon matching for an inventory screenshot. Works on ImageData-like {data, width, height}.
// shortcut: colour-thumbnail match (no feature matching); upgrade to ORB via opencv.js (WASM) if accuracy is poor.

const N = 12; // signature grid size
// Best match below this distance is picked automatically. shortcut: tuned on two screenshots; retune with more.
export const PICK = 0.15;
const MERGE = 0.25, FILL = 0.6; // a merged multi-piece item must match at least this well

const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
// Grid lines are orange-yellow. Judged by hue/saturation, not fixed RGB, so brightness and gamma shifts don't matter.
const isYellow = (r, g, b) => {
  if (!(r >= g && g >= b) || r < 110) return false;
  const sat = (r - b) / r, hue = r === b ? 0 : (60 * (g - b)) / (r - b);
  return sat > 0.45 && hue >= 20 && hue <= 55;
};

// Group consecutive indices into line centres.
function centres(idx) {
  const out = [];
  for (let i = 0; i < idx.length; ) {
    let j = i; while (j + 1 < idx.length && idx[j + 1] - idx[j] <= 2) j++;
    out.push(Math.round((idx[i] + idx[j]) / 2)); i = j + 1;
  }
  return out;
}

// Every inventory grid on screen (own inventory, storage, trader...). No size is assumed: a grid's lines form one
// connected mesh of yellow pixels; its line rows/columns are where that mesh spans much of its width/height.
// Equipment slots (one box), text and the divider line give fewer than 2x2 cells and are dropped.
export function findGrids(img) {
  const W = img.width, H = img.height, y = new Uint8Array(W * H), comp = new Int32Array(W * H).fill(-1);
  for (let i = 0; i < W * H; i++) { const d = img.data; if (isYellow(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])) y[i] = 1; }
  const grids = [];
  for (let s = 0; s < W * H; s++) {
    if (!y[s] || comp[s] >= 0) continue;
    const pts = [], st = [s]; comp[s] = s;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    while (st.length) {
      const q = st.pop(), qx = q % W, qy = (q / W) | 0; pts.push(q);
      if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = qx + dx, ny = qy + dy, r = ny * W + nx;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && y[r] && comp[r] < 0) { comp[r] = s; st.push(r); }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 8 || h < 8) continue; // a speck can't hold 2x2 cells
    const rowN = new Int32Array(h), colN = new Int32Array(w);
    for (const q of pts) { rowN[((q / W) | 0) - y0]++; colN[(q % W) - x0]++; }
    const hy = [], vx = [];
    for (let k = 0; k < h; k++) if (rowN[k] >= 0.35 * w) hy.push(y0 + k);
    for (let k = 0; k < w; k++) if (colN[k] >= 0.35 * h) vx.push(x0 + k);
    const g = gridFrom(img, centres(hy), centres(vx));
    // Letters in yellow text form tiny fake grids: a real cell is never under 1% of the screen's longer side.
    if (g && g.hs.length >= 3 && g.vs.length >= 3 && g.cell >= 0.01 * Math.max(W, H)) grids.push(g);
  }
  return grids.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

// Largest grid, for callers that expect one (cropped screenshots).
export function findGrid(img) {
  const gs = findGrids(img);
  return gs.length ? gs.reduce((a, b) => ((b.x1 - b.x0) * (b.y1 - b.y0) > (a.x1 - a.x0) * (a.y1 - a.y0) ? b : a)) : null;
}

// Regular grid from raw line positions: cell size, evenly spaced lines, per-cell background, line colour.
function gridFrom(img, hs, vs) {
  const gaps = [...hs.slice(1).map((v, i) => v - hs[i]), ...vs.slice(1).map((v, i) => v - vs[i])].filter((g) => g > 3).sort((a, b) => a - b);
  if (hs.length < 2 || vs.length < 2 || !gaps.length) return null;
  // Cell size = the gap line positions agree with best. Yellow items can fake a line, and items can hide
  // one, so neither the smallest nor the median gap is safe. Ties go to the larger size.
  const fits = (ls, c) => ls.filter((v) => { const k = (v - ls[0]) / c; return Math.abs(k - Math.round(k)) * c <= Math.max(1, c * 0.08); });
  // Gaps are whole pixels but the real size is fractional (e.g. 45.45): refine each candidate before scoring it,
  // or its rounding error adds up across many columns and a 2-cell gap wins instead.
  const refine = (c) => {
    for (let it = 0; it < 4; it++) {
      const span = (l) => (l.length > 1 ? [l[l.length - 1] - l[0], Math.round((l[l.length - 1] - l[0]) / c)] : [0, 0]);
      const [sa, na] = span(fits(hs, c)), [sb, nb] = span(fits(vs, c)); if (na + nb) c = (sa + sb) / (na + nb);
    }
    return c;
  };
  let cell = 0, best = -1;
  // Score = lines that fit minus lines the size predicts but which are missing: half the true size fits every
  // real line too (plus yellow item edges), but then every other predicted line is absent.
  const score = (ls, c) => { const f = fits(ls, c); return f.length ? 2 * f.length - (Math.round((f[f.length - 1] - f[0]) / c) + 1) : 0; };
  for (const g of new Set(gaps)) {
    const c = refine(g), n = score(hs, c) + score(vs, c);
    if (n > best || (n === best && c > cell)) { best = n; cell = c; }
  }
  hs = fits(hs, cell); vs = fits(vs, cell);
  if (hs.length < 2 || vs.length < 2) return null;
  const even = (a, b) => { const n = Math.max(1, Math.round((b - a) / cell)); return Array.from({ length: n + 1 }, (_, k) => Math.round(a + (k * (b - a)) / n)); };
  hs = even(hs[0], hs[hs.length - 1]); vs = even(vs[0], vs[vs.length - 1]);
  // Background colour per cell (the game shades occupied cells differently): dominant colour of a thin
  // ring just inside the cell edges, where items rarely reach.
  const bg = hs.slice(1).map((ye, i) => vs.slice(1).map((xe, j) => {
    const ring = [], ys = hs[i], xs = vs[j], t = Math.max(1, Math.round(cell * 0.07));
    for (let y = ys + t; y <= ye - t; y++) for (let x = xs + t; x <= xe - t; x++)
      if (y < ys + 2 * t || y > ye - 2 * t || x < xs + 2 * t || x > xe - 2 * t) ring.push(px(img, x, y));
    return dominants(ring);
  }));
  const lineCol = []; for (const y of hs) for (let x = vs[0]; x <= vs[vs.length - 1]; x++) { const p = px(img, x, y); if (isYellow(p[0], p[1], p[2])) lineCol.push(p); }
  return { x0: vs[0], y0: hs[0], x1: vs[vs.length - 1], y1: hs[hs.length - 1], hs, vs, cell, bg, line: dominant(lineCol) };
}

// Distance from colour p to the closest mix of colours a and b (line pixels blended into the background).
function blend(p, a, b) {
  let t = 0, n = 0; for (let c = 0; c < 3; c++) { t += (p[c] - a[c]) * (b[c] - a[c]); n += (b[c] - a[c]) ** 2; }
  t = n ? Math.min(1, Math.max(0, t / n)) : 0;
  let d = 0; for (let c = 0; c < 3; c++) d += Math.abs(p[c] - (a[c] + t * (b[c] - a[c]))); return d;
}

// Common colours (4-bit buckets, averaged within each), most common first, at most 3. Cells are see-through, so the
// game scene behind can add colours; the overlay dims it, so extra colours must cover >= 15% and stay close to the
// main one. Brighter, different colours are an item reaching into the ring, not background.
function dominants(pixels) {
  const n = new Map();
  for (const p of pixels) { const k = (p[0] >> 4) << 8 | (p[1] >> 4) << 4 | (p[2] >> 4); const e = n.get(k) || [0, 0, 0, 0]; e[0]++; e[1] += p[0]; e[2] += p[1]; e[3] += p[2]; n.set(k, e); }
  const cols = [...n.values()].sort((a, b) => b[0] - a[0]).map((e) => [e[1] / e[0], e[2] / e[0], e[3] / e[0], e[0]]);
  if (!cols.length) return [[0, 0, 0]];
  const [m] = cols, close = (c) => Math.abs(c[0] - m[0]) + Math.abs(c[1] - m[1]) + Math.abs(c[2] - m[2]) <= 70;
  return cols.filter((c, i) => i === 0 || (c[3] >= pixels.length * 0.15 && close(c))).slice(0, 3).map((c) => c.slice(0, 3));
}
const dominant = (pixels) => dominants(pixels)[0];

// Foreground mask inside rect: pixels far from the (dark) cell background and not grid-yellow.
function mask(img, R, G = R) {
  const w = R.x1 - R.x0 + 1, h = R.y1 - R.y0 + 1, m = new Uint8Array(w * h), line = new Uint8Array(w * h);
  // Background for each pixel: its cell's colour, or (no grid) the dominant colour of the whole rect.
  const glob = G.bg ? null : G.glob;
  const idx = (lines, v) => { let i = 0; while (i < lines.length - 2 && v >= lines[i + 1]) i++; return i; };
  const bgAt = (x, y) => (glob ? [glob] : G.bg[idx(G.hs, y)][idx(G.vs, x)]);
  const l1 = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
  // Pixels near a grid line: its anti-aliased edges are dim orange, not caught by isYellow.
  // Band around each line, scaled to the cell: ±4 px at 85 px cells, ±2 px at 45 px. Wider bands eat items drawn over lines.
  const band = Math.max(1, Math.round((G.cell || 85) * 0.045));
  const near = (lines, len, o) => { const a = new Uint8Array(len); for (const c of lines || []) for (let d = -band; d <= band; d++) if (c + d - o >= 0 && c + d - o < len) a[c + d - o] = 1; return a; };
  const nx = near(G.vs, w, R.x0), ny = near(G.hs, h, R.y0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = px(img, R.x0 + x, R.y0 + y), ks = bgAt(R.x0 + x, R.y0 + y);
    // Grid line or its anti-aliased edge. Some lines are drawn brighter than the average line colour, so a
    // plainly line-yellow pixel next to a line counts too.
    if ((nx[x] || ny[y]) && G.line && (isYellow(p[0], p[1], p[2]) || ks.some((k) => blend(p, k, G.line) < 40))) { line[y * w + x] = 1; continue; }
    if (ks.some((k) => l1(p, k) < 45)) continue; // cell background
    m[y * w + x] = 1;
  }
  // An item drawn across a line in the line's own colour (a yellow loaf) gets cut in two above. A real line has
  // cell background just past its band on both sides; if both sides are item of the same colour, the "line" pixel is item.
  const keep = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!line[y * w + x]) continue;
    const p = px(img, R.x0 + x, R.y0 + y), same = (X, Y) => m[Y * w + X] && l1(px(img, R.x0 + X, R.y0 + Y), p) < 60;
    const across = (n, at, max, ok) => { let a = at - 1, b = at + 1; while (a >= 0 && n[a]) a--; while (b < max && n[b]) b++; return a >= 0 && b < max && ok(a) && ok(b); };
    if ((nx[x] && !ny[y] && across(nx, x, w, (v) => same(v, y))) || (ny[y] && !nx[x] && across(ny, y, h, (v) => same(x, v)))) keep.push(y * w + x);
  }
  for (const i of keep) m[i] = 1;
  return { m, w, h };
}

// Connected foreground blobs -> item boxes (image coordinates).
export function findItems(img, R) {
  if (!R) { // no grid: whole image, one background colour
    const all = []; for (let y = 0; y < img.height; y += 2) for (let x = 0; x < img.width; x += 2) all.push(px(img, x, y));
    R = { x0: 0, y0: 0, x1: img.width - 1, y1: img.height - 1, cell: Math.min(img.width, img.height) / 4, glob: dominant(all) };
  }
  const { m, w, h } = mask(img, R), seen = new Uint8Array(w * h), boxes = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    let minX = w, minY = h, maxX = 0, maxY = 0, area = 0; const st = [s]; seen[s] = 1;
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p / w) | 0; area++;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, q = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    // Drop specks and stack-count digits.
    if (Math.max(bw, bh) < R.cell * 0.35 || Math.min(bw, bh) < R.cell * 0.12 || area < (R.cell * R.cell) * 0.04) continue;
    boxes.push({ x: R.x0 + minX, y: R.y0 + minY, w: bw, h: bh, glob: R.glob });
  }
  return boxes;
}

// NxN grid of [coverage, r, g, b] over a box, given a per-pixel "is foreground" test.
function sig(get, x0, y0, w, h) {
  const s = new Float32Array(N * N * 4), cnt = new Float32Array(N * N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = ((y * N / h) | 0) * N + ((x * N / w) | 0), p = get(x0 + x, y0 + y);
    cnt[c]++;
    if (!p) continue;
    s[c * 4]++; s[c * 4 + 1] += p[0]; s[c * 4 + 2] += p[1]; s[c * 4 + 3] += p[2];
  }
  for (let c = 0; c < N * N; c++) {
    const f = s[c * 4];
    if (f) { s[c * 4 + 1] /= f; s[c * 4 + 2] /= f; s[c * 4 + 3] /= f; }
    s[c * 4] = cnt[c] ? f / cnt[c] : 0;
  }
  return { s, ar: Math.log(w / h) };
}

export function crop(img, b, grid) {
  const R = { x0: b.x, y0: b.y, x1: b.x + b.w - 1, y1: b.y + b.h - 1 }, { m, w } = mask(img, R, grid || { glob: b.glob });
  return sig((x, y) => (m[(y - b.y) * w + (x - b.x)] ? px(img, x, y) : null), b.x, b.y, b.w, b.h);
}

// Icon signature as it would look on background colour bg, judged by the same rule as the screenshot mask.
// Small specks (crumbs) are dropped, like specks in the screenshot. Also two 90° rotated copies.
export function iconSigs(img, bg) {
  const w = img.width, h = img.height, fg = new Uint8Array(w * h), comp = new Int32Array(w * h).fill(-1), areas = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = px(img, x, y);
    fg[y * w + x] = p[3] > 128 && Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) >= 45 ? 1 : 0;
  }
  for (let s0 = 0; s0 < w * h; s0++) {
    if (!fg[s0] || comp[s0] >= 0) continue;
    const id = areas.length, st = [s0]; let area = 0; comp[s0] = id;
    while (st.length) {
      const q = st.pop(), x = q % w, y = (q / w) | 0; area++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, r = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && fg[r] && comp[r] < 0) { comp[r] = id; st.push(r); }
      }
    }
    areas.push(area);
  }
  if (!areas.length) return [];
  const big = Math.max(...areas), keep = (q) => comp[q] >= 0 && areas[comp[q]] >= big * 0.05;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (keep(y * w + x)) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const a = sig((x, y) => (keep(y * w + x) ? px(img, x, y) : null), x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  const rot = (k) => { const s = new Float32Array(N * N * 4); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const from = (y * N + x) * 4, to = k ? (x * N + (N - 1 - y)) * 4 : ((N - 1 - x) * N + y) * 4;
    for (let c = 0; c < 4; c++) s[to + c] = a.s[from + c];
  } return { s, ar: -a.ar }; };
  return [a, rot(0), rot(1)];
}

export function dist(A, B) {
  let d = 0;
  for (let c = 0; c < N * N; c++) {
    const ca = A.s[c * 4], cb = B.s[c * 4];
    d += (ca - cb) ** 2 * 3;
    const both = Math.min(ca, cb);
    if (both) d += both * (((A.s[c * 4 + 1] - B.s[c * 4 + 1]) ** 2 + (A.s[c * 4 + 2] - B.s[c * 4 + 2]) ** 2 + (A.s[c * 4 + 3] - B.s[c * 4 + 3]) ** 2) / 65025);
  }
  return d / (N * N) + (A.ar - B.ar) ** 2 * 0.3;
}

// icons: [{name, sigs}] -> top k [{name, d}] (best orientation per icon).
export function rank(s, icons, k = 3) {
  return icons.map((ic) => ({ name: ic.name, d: Math.min(...ic.sigs.map((t) => dist(s, t))) }))
    .sort((a, b) => a.d - b.d).slice(0, k);
}

// Whole pipeline: grid -> pieces -> best icons. Pieces on both sides of a grid line (an item spanning cells,
// cut by the line removal) are merged when the merged box matches an icon better than the pieces alone.
// icons: [{name, img}] (decoded icon pixels).
// Every grid on screen is read on its own; their items are pooled. Returns {grids: [{grid, items}], items}.
export function detect(img, icons, k = 5) {
  const cache = new Map(), grids = findGrids(img);
  const parts = grids.length ? grids.map((g) => ({ grid: g, items: detectIn(img, g, icons, k, cache) }))
    : [{ grid: null, items: detectIn(img, null, icons, k, cache) }]; // no grid: scan the whole image
  return { grids: parts, grid: parts[0].grid, items: parts.flatMap((p) => p.items) };
}

function detectIn(img, grid, icons, k, cache) {
  const idx = (lines, v) => { let i = 0; while (i < lines.length - 2 && v >= lines[i + 1]) i++; return i; };
  const sigsFor = (b) => { // icon signatures for the background under box b, cached per colour
    const bg = grid ? grid.bg[idx(grid.hs, b.y + b.h / 2)][idx(grid.vs, b.x + b.w / 2)][0] : b.glob, key = bg.map((c) => c >> 3).join();
    if (!cache.has(key)) cache.set(key, icons.map(({ name, img: im, size }) => ({ name, size, sigs: iconSigs(im, bg) })).filter((i) => i.sigs.length));
    return cache.get(key);
  };
  // Footprint check: an item of w x h cells (either way round) must hold the box, and its sprite must fill
  // most of it along the tighter side (sprites fill ~85-90%). Items without a known size always pass.
  const fits = (b, s) => !grid || !s || [s, [s[1], s[0]]].some(([W, H]) => {
    const fw = b.w / (W * grid.cell), fh = b.h / (H * grid.cell);
    return fw <= 1.1 && fh <= 1.1 && Math.max(fw, fh) >= FILL;
  });
  const NONE = [{ name: null, d: Infinity }]; // no item this size: noise, unless a merge explains it
  const look = (b) => { const ok = sigsFor(b).filter((i) => fits(b, i.size)); return ok.length ? rank(crop(img, b, grid), ok, k) : NONE; };
  let items = findItems(img, grid).map((b) => ({ b, top: look(b) }));
  if (!grid) return items; // no grid, no footprint check: look never returns NONE
  const gap = grid.cell * 0.2;
  const touch = (a, b) => { // a and b face each other across a line, overlapping on the other axis
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), gy = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
    const e = grid.cell * 0.05, lineIn = (lo, hi, ls) => ls.some((l) => l >= lo - e && l <= hi + e);
    if (gx >= -e && gx <= gap && oy > 0.3 * Math.min(a.h, b.h)) return lineIn(Math.min(a.x + a.w, b.x + b.w), Math.max(a.x, b.x), grid.vs);
    if (gy >= -e && gy <= gap && ox > 0.3 * Math.min(a.w, b.w)) return lineIn(Math.min(a.y + a.h, b.y + b.h), Math.max(a.y, b.y), grid.hs);
    return false;
  };
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const A = items[i].b, B = items[j].b;
      if (!touch(A, B)) continue;
      const x = Math.min(A.x, B.x), y = Math.min(A.y, B.y), m = { x, y, w: Math.max(A.x + A.w, B.x + B.w) - x, h: Math.max(A.y + A.h, B.y + B.h) - y };
      const top = look(m);
      if (top[0].d < MERGE && top[0].d < (items[i].top[0].d + items[j].top[0].d) / 2) { // fair match, beats the pieces on average
        items = items.filter((_, n) => n !== i && n !== j).concat({ b: m, top }); changed = true; break outer;
      }
    }
  }
  // Items made of several pieces (a 2x2 sack, a bowl whose rim splits it) that no single pair explains: for every
  // window of 1x1..3x3 cells holding 2+ pieces, try their combined box. Keep it if it matches better than every
  // piece and fairly well (MERGE; whether it is auto-picked is still up to PICK); best windows first, each piece used once (so two sacks side
  // by side are not glued together).
  const R = grid.hs.length - 1, C = grid.vs.length - 1, cands = [];
  for (let r0 = 0; r0 < R; r0++) for (let c0 = 0; c0 < C; c0++) for (let h = 1; h <= 3 && r0 + h <= R; h++) for (let w = 1; w <= 3 && c0 + w <= C; w++) {
    const e = grid.cell * 0.07, X0 = grid.vs[c0] - e, X1 = grid.vs[c0 + w] + e, Y0 = grid.hs[r0] - e, Y1 = grid.hs[r0 + h] + e;
    const ids = items.map((it, n) => n).filter((n) => { const b = items[n].b; return b.x >= X0 && b.y >= Y0 && b.x + b.w <= X1 && b.y + b.h <= Y1; });
    if (ids.length < 2) continue;
    const x = Math.min(...ids.map((n) => items[n].b.x)), y = Math.min(...ids.map((n) => items[n].b.y));
    const m = { x, y, w: Math.max(...ids.map((n) => items[n].b.x + items[n].b.w)) - x, h: Math.max(...ids.map((n) => items[n].b.y + items[n].b.h)) - y };
    const top = look(m), bestMember = Math.min(...ids.map((n) => items[n].top[0].d));
    if (top[0].d < MERGE && top[0].d < bestMember) cands.push({ ids, m, top });
  }
  cands.sort((a, b) => a.top[0].d - b.top[0].d);
  const used = new Set(), merged = [];
  for (const c of cands) if (!c.ids.some((n) => used.has(n))) { c.ids.forEach((n) => used.add(n)); merged.push({ b: c.m, top: c.top }); }
  return items.filter((it, n) => !used.has(n) && it.top[0].d < Infinity).concat(merged);
}
