/**
 * Convolution, ReLU and pooling: the model behind static/js/cnn.js. Pure: no DOM.
 *
 * One 8 × 8 grayscale input (values 0–1), one k × k kernel (k = 3 or 5), a stride of 1 or 2, valid or same zero padding,
 * an optional ReLU, then 2 × 2 pooling (max, average or none). The output-size rule is the usual
 * out = ⌊(n − k + 2p) / s⌋ + 1. Same padding uses p = ⌊k / 2⌋ (with stride 1 it keeps the size).
 *
 * 3D mode (rgb): the input has three channels, red, green and blue, made from the picture (red = the picture,
 * green = half of it, blue = its inverse: an orange shape on blue), and the kernel is k × k × 3, one slice per channel.
 * A feature-map cell is the sum over all three channels of window × slice: the channels collapse into one map.
 *
 * Coordinates: the padded input is (n + 2p) × (n + 2p); output cell (r, c) reads the window whose top-left corner is
 * (r·s, c·s) in padded coordinates. A pool cell (i, j) reads feature cells (2i…2i+1, 2j…2j+1); its receptive field in
 * the input is the union of their windows.
 */

export const N = 8, POOL = 2;

const art = rows => rows.map(r => [...r].map(ch => (ch === '#' ? 1 : ch === '+' ? 0.5 : 0)));
export const IMAGES = {
    seven: { label: 'Digit 7', px: art(['........', '.######.', '......#.', '.....#..', '....#...', '...#....', '...#....', '........']) },
    square: { label: 'Square', px: art(['........', '.######.', '.#....#.', '.#....#.', '.#....#.', '.#....#.', '.######.', '........']) },
    x: { label: 'X', px: art(['#......#', '.#....#.', '..#..#..', '...##...', '...##...', '..#..#..', '.#....#.', '#......#']) },
    cross: { label: 'Plus', px: art(Array.from({ length: 8 }, (_, r) => (r === 4 ? '########' : '....#...'))) },   // the old page's 'cross'
    diagonal: { label: 'Diagonal', px: Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, c) => (Math.abs(r - c) <= 1 ? 1 : 0))) },
    stripes: { label: 'Vertical stripes', px: art(Array(8).fill('..##..##')) },
    checker: { label: 'Checkerboard', px: art(['##..##..', '##..##..', '..##..##', '..##..##', '##..##..', '##..##..', '..##..##', '..##..##']) },
    gradient: { label: 'Gradient', px: Array.from({ length: N }, () => Array.from({ length: N }, (_, c) => Math.round(c / (N - 1) * 100) / 100)) },
};
export const IMAGE_ORDER = ['seven', 'square', 'x', 'cross', 'diagonal', 'stripes', 'checker', 'gradient'];

const fill = (k, v) => Array.from({ length: k }, () => Array(k).fill(v));
const centre = (k, v, rest = 0) => { const m = fill(k, rest); m[k >> 1][k >> 1] = v; return m; };
export const KERNELS = {
    identity: { label: 'Identity', 3: centre(3, 1), 5: centre(5, 1), note: 'copies the input' },
    // as the CNN lecture's filters (Eric, 2026-12-10): left minus right, top minus bottom
    'edge-v': { label: 'Vertical edges', 3: [[1, 0, -1], [1, 0, -1], [1, 0, -1]], 5: Array(5).fill([1, 1, 0, -1, -1]).map(r => r.slice()), note: 'left minus right: lights up where brightness changes across' },
    'edge-h': { label: 'Horizontal edges', 3: [[1, 1, 1], [0, 0, 0], [-1, -1, -1]], 5: [[1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [-1, -1, -1, -1, -1], [-1, -1, -1, -1, -1]], note: 'above minus below: lights up where brightness changes from top to bottom' },
    outline: { label: 'Outline', 3: centre(3, 8, -1), 5: centre(5, 24, -1), note: 'centre minus its neighbours: zero on flat areas, large at outlines' },
    sharpen: { label: 'Sharpen', 3: [[0, -1, 0], [-1, 5, -1], [0, -1, 0]], 5: [[0, 0, -1, 0, 0], [0, -1, -2, -1, 0], [-1, -2, 17, -2, -1], [0, -1, -2, -1, 0], [0, 0, -1, 0, 0]], note: 'the pixel, plus how much it differs from its neighbours' },
    blur: { label: 'Blur (average)', 3: fill(3, 1 / 9), 5: fill(5, 1 / 25), note: 'the average of the window' },
    emboss: { label: 'Emboss', 3: [[-2, -1, 0], [-1, 1, 1], [0, 1, 2]], 5: [[-2, -2, -1, 0, 0], [-2, -1, 0, 1, 0], [-1, 0, 1, 1, 1], [0, 0, 1, 2, 1], [0, 0, 1, 1, 2]], note: 'a diagonal edge with the pixel kept' },
};
export const KERNEL_ORDER = ['identity', 'edge-v', 'edge-h', 'outline', 'sharpen', 'blur', 'emboss'];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r4 = v => Math.round(v * 1e4) / 1e4;

// ---- the pipeline ----

export const padOf = s => (s.pad === 'same' ? s.ksize >> 1 : 0);
export const outSize = (n, k, stride, p) => Math.max(0, Math.floor((n - k + 2 * p) / stride) + 1);

/** The input, 0 to 1, or (levels 16) whole numbers 0 to 16, as the lecture's handwritten digits are (Eric, 2026-12-10). */
export function imageOf(s) {
    const L = s.levels > 1 ? s.levels : 1, up = v => (L === 1 ? v : Math.round(v * L * 1e4) / 1e4);
    if (Array.isArray(s.pixels)) return Array.from({ length: N }, (_, r) => s.pixels.slice(r * N, r * N + N).map(up));
    return IMAGES[s.image].px.map(r => r.map(up));
}

export const CHANNELS = [{ name: 'red', colour: 'red' }, { name: 'green', colour: 'green' }, { name: 'blue', colour: 'blue' }];
export const chansOf = s => (s.rgb ? 3 : 1);
const r2 = v => Math.round(v * 100) / 100;

/** The input's channels: the picture alone, or (rgb) red, green and blue made from it. */
export function channelsOf(s) {
    const img = imageOf(s);
    return s.rgb ? [img, img.map(r => r.map(v => r2(v / 2))), img.map(r => r.map(v => r2(1 - v)))] : [img];
}

/** The kernel's slices, one per channel: custom weights hold them one after another; a preset repeats in each. */
export function kernelsOf(s) {
    const k = s.ksize, n = chansOf(s);
    if (Array.isArray(s.weights)) return Array.from({ length: n }, (_, c) => Array.from({ length: k }, (_, r) => s.weights.slice((c * k + r) * k, (c * k + r + 1) * k)));
    return Array.from({ length: n }, () => KERNELS[s.kernel][k].map(r => r.slice()));
}
export const kernelOf = s => kernelsOf(s)[0];

export function padImage(img, p) {
    const n = img.length + 2 * p;
    return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => img[r - p]?.[c - p] ?? 0));
}

/** The products and sum at one output position. */
export function windowAt(padded, K, stride, r, c) {
    const k = K.length, terms = [];
    let sum = 0;
    for (let m = 0; m < k; m++) for (let n = 0; n < k; n++) {
        const x = padded[r * stride + m][c * stride + n], w = K[m][n];
        terms.push({ m, n, x, w, p: x * w });
        sum += x * w;
    }
    return { sum, terms };
}

export function convolve(padded, K, stride) {
    const out = outSize(padded.length, K.length, stride, 0);
    return Array.from({ length: out }, (_, r) => Array.from({ length: out }, (_, c) => windowAt(padded, K, stride, r, c).sum));
}

export const relu = M => M.map(row => row.map(v => Math.max(0, v)));

export function pool(M, kind) {
    const out = Math.floor(M.length / POOL);
    return Array.from({ length: out }, (_, i) => Array.from({ length: out }, (_, j) => {
        const v = [M[2 * i][2 * j], M[2 * i][2 * j + 1], M[2 * i + 1][2 * j], M[2 * i + 1][2 * j + 1]];
        return kind === 'avg' ? v.reduce((a, b) => a + b, 0) / 4 : Math.max(...v);
    }));
}

/** A pool cell's receptive field in padded input coordinates: top-left and size. */
export function receptive(s, i, j) {
    const st = s.stride, k = s.ksize;
    return { r: 2 * i * st, c: 2 * j * st, size: (POOL - 1) * st + k };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    image: 'seven', pixels: null, kernel: 'edge-v', weights: null, ksize: 3, stride: 1, pad: 'valid',
    relu: true, pool: 'max', at: ['conv', 1, 1], sweep: false, rgb: false, ch: 0, levels: 1,
};
/**
 * The old page's params: base.njk bound a URLStateManager to its selects (id minus -select), rewriting the URL on every
 * load, so an old link reads ?input=checkerboard&filter-size=3&stride=1&padding=none. Its kernel was not saved.
 * Its images map by name: checkerboard → checker (now 2 × 2 blocks), cross (a plus) and diagonal as they were, random →
 * the default. padding=none → valid.
 */
export const LEGACY_PARAMS = { input: 'image', 'filter-size': 'ksize', stride: 'stride', padding: 'pad' };
const IMAGE_ALIASES = { checkerboard: 'checker' };
export function migrateState(s) { return s; }

/** Resize a square list of weights to k × k about its centre (crop or pad with zeros). */
export function resizeWeights(w, k) {
    const from = Math.round(Math.sqrt(w.length)), off = (from - k) / 2;
    return Array.from({ length: k * k }, (_, i) => {
        const r = Math.floor(i / k) + off, c = (i % k) + off;
        return r >= 0 && r < from && c >= 0 && c < from && Number.isInteger(r) && Number.isInteger(c) ? w[r * from + c] : 0;
    });
}

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    if (IMAGE_ALIASES[out.image]) out.image = IMAGE_ALIASES[out.image];
    if (!IMAGES[out.image]) out.image = D.image;
    if (!KERNELS[out.kernel] && out.kernel !== 'custom') out.kernel = D.kernel;
    out.ksize = +out.ksize === 5 ? 5 : 3;
    out.stride = +out.stride === 2 ? 2 : 1;
    out.pad = out.pad === 'same' ? 'same' : 'valid';
    out.relu = out.relu !== false;
    out.sweep = out.sweep === true;   // sliding: feature cells after `at` are not computed yet
    out.pool = ['max', 'avg', 'none'].includes(out.pool) ? out.pool : D.pool;
    out.rgb = out.rgb === true;   // 3D: three channels and a k × k × 3 kernel; ch is the channel in front
    out.ch = out.rgb && [0, 1, 2].includes(out.ch) ? out.ch : 0;
    out.levels = +out.levels === 16 && !out.rgb ? 16 : 1;   // pixels shown and computed as 0 to 16 (2D only: 3D makes its colours from 0 to 1)
    const num = v => (Number.isFinite(+v) && v !== null && v !== '' ? +v : 0);
    out.pixels = Array.isArray(out.pixels) && out.pixels.length === N * N ? out.pixels.map(v => r4(clamp(num(v), 0, 1))) : null;
    if (out.kernel === 'custom' || Array.isArray(out.weights)) {
        // one square of weights per channel: a single square, or three (rgb) one after another
        const raw = Array.isArray(out.weights) ? out.weights.map(v => r4(clamp(num(v), -99, 99))) : [];
        const slices = [raw.length / 3, raw.length].filter(n => n >= 9 && Number.isInteger(Math.sqrt(n)))
            .map(n => Array.from({ length: raw.length / n }, (_, c) => raw.slice(c * n, (c + 1) * n)))[0];
        const want = out.rgb ? 3 : 1, sq = w => (w.length === out.ksize * out.ksize ? w : resizeWeights(w, out.ksize));
        out.weights = slices ? Array.from({ length: want }, (_, c) => sq(slices[Math.min(c, slices.length - 1)])).flat()
            : Array.from({ length: want }, () => KERNELS.identity[out.ksize].flat()).flat();
        out.kernel = 'custom';
    } else out.weights = null;
    // the position: a feature-map cell or a pool cell, inside the current shapes
    const p = padOf(out), conv = outSize(N, out.ksize, out.stride, p), pl = out.pool === 'none' ? 0 : Math.floor(conv / POOL);
    const a = out.at;
    if (Array.isArray(a) && a.length === 3 && Number.isInteger(a[1]) && Number.isInteger(a[2]) && a[1] >= 0 && a[2] >= 0) {
        const lim = a[0] === 'pool' ? pl : a[0] === 'conv' ? conv : 0;
        out.at = lim > 0 ? [a[0], Math.min(a[1], lim - 1), Math.min(a[2], lim - 1)] : a[0] === 'pool' && conv > 0 ? ['conv', 0, 0] : null;
    } else out.at = null;
    if (!out.at || out.at[0] !== 'conv') out.sweep = false;
    return out;
}

export function derive(s) {
    const p = padOf(s), imgs = channelsOf(s), Ks = kernelsOf(s), Xs = imgs.map(m => padImage(m, p));
    // the channel in front: what the figure's grids and the products show
    const img = imgs[s.ch], K = Ks[s.ch], padded = Xs[s.ch];
    const byCh = Xs.map((X, c) => convolve(X, Ks[c], s.stride));
    const feat = byCh[0].map((row, r) => row.map((_, c) => byCh.reduce((t, F) => t + F[r][c], 0)));
    const act = s.relu ? relu(feat) : feat;
    const pooled = s.pool !== 'none' && act.length >= POOL ? pool(act, s.pool) : null;
    const conv = feat.length, positions = conv * conv;
    let detail = null;
    if (s.at && s.at[0] === 'conv') {
        const [, r, c] = s.at, w = windowAt(padded, K, s.stride, r, c);
        detail = { kind: 'conv', r, c, ...w, sum: feat[r][c], chSums: byCh.map(F => F[r][c]), out: act[r][c], index: r * conv + c };
    } else if (s.at && s.at[0] === 'pool' && pooled) {
        const [, i, j] = s.at, cells = [[2 * i, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j], [2 * i + 1, 2 * j + 1]];
        detail = { kind: 'pool', r: i, c: j, cells, values: cells.map(([a, b]) => act[a][b]), out: pooled[i][j], field: receptive(s, i, j) };
    }
    const params = s.ksize * s.ksize * imgs.length + 1;
    return { img, K, p, padded, imgs, Ks, Xs, Kflat: Ks.flat(2), Krows: Ks.flat(1), chans: imgs.length, feat, act, pooled, conv, positions, detail, params, sizes: {
        input: N, padded: padded.length, conv, pool: pooled ? pooled.length : 0 } };
}

/** The output-size arithmetic, written out: "(8 − 3 + 2·0) / 1 + 1 = 6". */
export function sizeText(s) {
    const p = padOf(s), o = outSize(N, s.ksize, s.stride, p), q = (N - s.ksize + 2 * p) / s.stride;
    return `⌊(${N} − ${s.ksize} + 2·${p}) / ${s.stride}⌋ + 1 = ⌊${Number.isInteger(q) ? q : q.toFixed(1)}⌋ + 1 = ${o}`;
}
