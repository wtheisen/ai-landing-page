/**
 * Shannon entropy: the model behind static/js/entropy.js. No DOM. A distribution is a preset, edited either as
 * bars (probabilities) or, for the bag preset, as ball counts. Also: a Huffman code for it, and seeded draws from it.
 */

export const MIN_OUTCOMES = 2, MAX_OUTCOMES = 10, MAX_COLOURS = 6, MAX_BALLS = 20, MAX_DRAWS = 10000;

export const PRESETS = {
    fairCoin:   { label: 'Fair Coin',           p: [0.5, 0.5],                              labels: ['Heads', 'Tails'] },
    biasedCoin: { label: 'Biased Coin (90/10)', p: [0.9, 0.1],                              labels: ['Heads', 'Tails'] },
    fairDie:    { label: 'Fair Die',            p: [1, 1, 1, 1, 1, 1].map(x => x / 6),      labels: ['1', '2', '3', '4', '5', '6'] },
    loadedDie:  { label: 'Loaded Die',          p: [0.30, 0.20, 0.18, 0.15, 0.10, 0.07],   labels: ['1', '2', '3', '4', '5', '6'] },
    ballsInBag: { label: 'Balls in Bag',        counts: [3, 2, 1],                          labels: ['Red', 'Blue', 'Green'] },
    custom:     { label: 'Custom',              p: [0.25, 0.25, 0.25, 0.25],                labels: ['A', 'B', 'C', 'D'] },
};
/** The bag's colours, in the order of the categorical palette (class-0 …). */
export const COLOUR_NAMES = ['Red', 'Blue', 'Green', 'Purple', 'Orange', 'Yellow'];

export const isBag = s => s.preset === 'ballsInBag';

// ---- entropy ----

export const surprise = p => (p > 0 ? -Math.log2(p) : Infinity);
export function entropy(p) { let H = 0; for (const x of p) if (x > 0) H -= x * Math.log2(x); return H; }
export const maxEntropy = n => Math.log2(n);

/**
 * Drag one probability to v; the others are rescaled to keep a distribution. When the others are all 0 the rest is
 * shared among them evenly (the old page could not bring a bar down from 100%).
 */
export function setLinked(p, i, v) {
    v = Math.max(0, Math.min(1, v));
    const rest = p.reduce((a, x, j) => (j === i ? a : a + x), 0), n = p.length;
    return p.map((x, j) => (j === i ? v : rest > 0 ? x * (1 - v) / rest : (1 - v) / (n - 1)));
}

/** n outcomes from p: a new one has probability 0, a removed one's share goes to the rest. */
export function resize(p, n) {
    const q = p.slice(0, n); while (q.length < n) q.push(0);
    const sum = q.reduce((a, b) => a + b, 0);
    return sum > 0 ? q.map(x => x / sum) : q.map(() => 1 / n);
}

// ---- Huffman ----

/**
 * The old page's Huffman code: leaves with p > 0 in index order; repeatedly take the two smallest (a stable sort,
 * so ties keep their order, merged nodes after leaves), 0 to the first and 1 to the second. One outcome gets '0'.
 * Returns codes[i] (null for p = 0) and the average length.
 */
export function huffman(p) {
    let nodes = p.map((prob, i) => ({ prob, leaves: [i] })).filter(n => n.prob > 0);
    const codes = p.map(() => null);
    if (nodes.length === 1) codes[nodes[0].leaves[0]] = '0';
    else nodes.forEach(n => { codes[n.leaves[0]] = ''; });
    while (nodes.length > 1) {
        nodes.sort((a, b) => a.prob - b.prob);
        const [a, b] = nodes.splice(0, 2);
        a.leaves.forEach(i => { codes[i] = '0' + codes[i]; });
        b.leaves.forEach(i => { codes[i] = '1' + codes[i]; });
        nodes.push({ prob: a.prob + b.prob, leaves: [...a.leaves, ...b.leaves] });
    }
    const avg = p.reduce((a, x, i) => a + (codes[i] ? x * codes[i].length : 0), 0);
    return { codes, avg };
}

// ---- seeded draws ----

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * `count` draws from p, by the inverse CDF on a seeded stream of uniforms. The same uniforms are used whatever p is,
 * so editing the distribution redraws the same samples from the new one.
 */
export function draws(p, count, seed) {
    const rnd = mulberry32(seed * 2654435761), cdf = [], out = new Array(count);
    p.reduce((a, x, i) => (cdf[i] = a + x), 0);
    const total = cdf[cdf.length - 1] || 0;
    for (let k = 0; k < count; k++) {
        const r = rnd() * total;
        let i = cdf.findIndex(c => r < c);
        if (i < 0) i = p.length - 1;
        while (p[i] <= 0 && i > 0) i--;   // a rounding edge never lands on an impossible outcome
        out[k] = i;
    }
    return out;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    preset: 'fairCoin',
    n: 2,           // the number of outcomes (colours in the bag), kept by normalize from p or counts
    p: null,        // the probabilities once edited (bars)
    counts: null,   // the balls of each colour once edited (bag)
    draws: 0,       // samples drawn (Sampling tab)
    seed: 1,
};

/** The old page saved only its preset select, through URLStateManager. */
export const LEGACY_PARAMS = { 'preset-select': 'preset' };
export const DROP_PARAMS = [];

/** v0 never wrote a ?state=. */
export function migrateState(s) { return s; }

const r4 = x => Math.round(x * 1e4) / 1e4;
const int = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, Math.round(x))); };

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.preset = PRESETS[out.preset] ? out.preset : D.preset;
    const P = PRESETS[out.preset];
    if (isBag(out)) {
        out.p = null;
        let c = Array.isArray(out.counts) ? out.counts.slice(0, MAX_COLOURS).map(x => int(x, 0, MAX_BALLS, 0)) : null;
        if (c && c.length < MIN_OUTCOMES) c = null;
        out.counts = c && c.join() !== P.counts.join() ? c : null;
        out.n = (out.counts || P.counts).length;
    } else {
        out.counts = null;
        let p = Array.isArray(out.p) ? out.p.slice(0, MAX_OUTCOMES).map(x => (x !== null && typeof x !== 'boolean' && Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0)) : null;
        if (p && (p.length < MIN_OUTCOMES || !(p.reduce((a, b) => a + b, 0) > 0))) p = null;
        if (p) p = resize(p, p.length).map(r4);
        const same = !p || (p.length === P.p.length && p.every((x, i) => Math.abs(x - P.p[i]) < 5e-5));
        out.p = same ? null : p;
        out.n = (out.p || P.p).length;
    }
    out.draws = int(out.draws, 0, MAX_DRAWS, D.draws);
    out.seed = int(out.seed, 1, 1e9, D.seed);
    return out;
}

/** The patch for n outcomes (colours): a new outcome has p = 0; a new colour starts with one ball, so it shows. */
export function withOutcomes(s, n) {
    if (isBag(s)) {
        const c = (s.counts || PRESETS.ballsInBag.counts).slice(0, n);
        while (c.length < n) c.push(1);
        return { counts: c };
    }
    return { p: resize(distributionOf(s).p, n).map(r4) };
}

/** The outcome labels: the preset's, then more in the same style. */
export function labelsOf(s, n) {
    const L = PRESETS[s.preset].labels;
    if (isBag(s)) return COLOUR_NAMES.slice(0, n);
    const numeric = /^\d+$/.test(L[0]);
    return Array.from({ length: n }, (_, i) => L[i] ?? (numeric ? String(i + 1) : String.fromCharCode(65 + i)));
}

/** The distribution a state shows. An empty bag has p all 0. */
export function distributionOf(s) {
    if (isBag(s)) {
        const counts = s.counts || PRESETS.ballsInBag.counts, total = counts.reduce((a, b) => a + b, 0);
        return { counts, total, p: counts.map(c => (total ? c / total : 0)) };
    }
    const raw = s.p || PRESETS[s.preset].p, sum = raw.reduce((a, b) => a + b, 0);
    return { counts: null, total: null, p: raw.map(x => x / sum) };
}

export const edited = s => !!(s.p || s.counts);

let cache = { key: null, value: null };
export function derive(s) {
    const key = JSON.stringify([s.preset, s.p, s.counts, s.n, s.draws, s.seed]);
    if (cache.key === key) return cache.value;
    const { counts, total, p } = distributionOf(s), n = p.length, empty = total === 0;
    const H = entropy(p), Hmax = maxEntropy(n), code = empty ? { codes: p.map(() => null), avg: 0 } : huffman(p);
    const rows = p.map((x, i) => ({ p: x, surprise: surprise(x), term: x > 0 ? -x * Math.log2(x) : 0, code: code.codes[i] }));
    let sample = null;
    if (s.draws > 0 && !empty) {
        const out = draws(p, s.draws, s.seed), hits = p.map(() => 0), running = [];
        let sum = 0;
        out.forEach((i, k) => { hits[i]++; sum += surprise(p[i]); running.push(sum / (k + 1)); });
        sample = { out, hits, last: out[out.length - 1], avg: sum / out.length, running };
    }
    const value = { p, counts, total, empty, n, labels: labelsOf(s, n), H, Hmax, ratio: Hmax > 0 ? H / Hmax : 0, rows, avgCode: code.avg, sample, bag: isBag(s), edited: edited(s) };
    cache = { key, value };
    return value;
}
