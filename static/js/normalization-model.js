/**
 * Normalization layers: the model behind static/js/normalization.js. Pure: no DOM.
 *
 * A small activation tensor and the five common normalizations. Each one splits the tensor into groups and gives
 * every group its own mean and variance; they differ only in which axes a group spans.
 *
 * Two layouts:
 *   image    [N, C, S]: batch, channels, spatial positions (a CNN feature map, flattened). The figure in Wu & He's
 *            GroupNorm paper: BN per channel over (N, S); LN per sample over (C, S); IN per (sample, channel) over S;
 *            GN per (sample, channel group) over (C/G channels, S); RMSNorm groups like LN.
 *   sequence [B, T, D]: batch, tokens, features (a transformer's residual stream). LN and RMSNorm normalize each token
 *            over its D features alone; BN would share one mean per feature across every token of every sequence.
 *            Instance and group norm are image ideas and are not offered here.
 * The tensor is stored as x[n][c][s] in both layouts: in sequence, c is the feature d and s is the token t.
 *
 * The data are seeded: per-channel means and spreads, plus a shift per sample (image) or per token (sequence), so
 * BN (which keeps the shifts) and LN (which removes them) visibly differ.
 */
import { rng } from './lib/datasets.js';

export const NORMS = {
    batch: { label: 'BatchNorm', short: 'BN' },
    layer: { label: 'LayerNorm', short: 'LN' },
    instance: { label: 'InstanceNorm', short: 'IN' },
    group: { label: 'GroupNorm', short: 'GN' },
    rms: { label: 'RMSNorm', short: 'RMS' },
};
export const NORM_ORDER = ['batch', 'layer', 'instance', 'group', 'rms'];
export const LAYOUTS = {
    image: { label: 'Image [N, C, S]', dims: ['N', 'C', 'S'], norms: NORM_ORDER },
    sequence: { label: 'Sequence [B, T, D]', dims: ['B', 'D', 'T'], norms: ['batch', 'layer', 'rms'] },   // dims in x[n][c][s] order
};
export const LIMITS = { N: [1, 4], C: [2, 8], S: [2, 6] };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const divisors = C => Array.from({ length: C }, (_, i) => i + 1).filter(g => C % g === 0);
/** The largest divisor of C not above g: GroupNorm needs equal groups. */
export const snapGroups = (C, g) => divisors(C).filter(d => d <= Math.max(1, g)).pop();

function gaussian(R) { return Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()); }
const r2 = v => Math.round(v * 100) / 100;

/** The activations x[n][c][s], and γ, β per channel (feature). Rounded to 2 places so the cells show what is used. */
export function makeTensor({ layout, N, C, S, spread, seed }) {
    const R = rng((seed * 2654435761 + (layout === 'sequence' ? 17 : 3)) >>> 0);
    const chMean = Array.from({ length: C }, (_, c) => (c - (C - 1) / 2) * 1.2 + gaussian(R) * 0.3);
    const chStd = Array.from({ length: C }, () => 0.5 + R() * 1.0);
    const shift = Array.from({ length: N }, () => Array.from({ length: S }, () => 0));
    for (let n = 0; n < N; n++) {
        const sampleShift = layout === 'image' ? (n - (N - 1) / 2) * 1.5 + gaussian(R) * 0.3 : 0;
        for (let s = 0; s < S; s++) shift[n][s] = layout === 'image' ? sampleShift : gaussian(R) * 1.8;
    }
    const x = Array.from({ length: N }, (_, n) => Array.from({ length: C }, (_, c) => Array.from({ length: S },
        (_, s) => r2(chMean[c] * (layout === 'sequence' ? 0.6 : 1) + shift[n][s] + gaussian(R) * chStd[c] * spread))));
    const gamma = Array.from({ length: C }, () => r2(0.7 + R() * 0.6));
    const beta = Array.from({ length: C }, () => r2((R() - 0.5) * 0.8));
    return { x, gamma, beta };
}

/** Which group a cell belongs to: a string key, the same for every cell that shares one mean and variance. */
export function groupOf(norm, layout, n, c, s, C, G) {
    if (norm === 'batch') return `c${c}`;
    if (layout === 'sequence') return `n${n}t${s}`;                      // layer, rms: one token
    if (norm === 'layer' || norm === 'rms') return `n${n}`;
    if (norm === 'instance') return `n${n}c${c}`;
    return `n${n}g${Math.floor(c / (C / G))}`;                         // group
}

/** Every cell of the picked cell's group, in n, c, s order. */
export function members(s, pick) {
    const { N, C, S, G, norm, layout } = s, key = groupOf(norm, layout, ...pick, C, G), out = [];
    for (let n = 0; n < N; n++) for (let c = 0; c < C; c++) for (let t = 0; t < S; t++)
        if (groupOf(norm, layout, n, c, t, C, G) === key) out.push([n, c, t]);
    return out;
}

/** Mean, variance (population, as the layers use) and mean square of some values. */
export function stats(values) {
    const k = values.length, mean = values.reduce((a, v) => a + v, 0) / k;
    const meanSq = values.reduce((a, v) => a + v * v, 0) / k;
    const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / k;
    return { count: k, mean, variance, meanSq };
}

/** One value through the layer: x̂ = (x − μ)/√(σ² + ε) (RMSNorm: x/√(mean x² + ε)), then γx̂ + β if affine. */
export function normalizeValue(v, st, norm, eps, gamma = 1, beta = 0, affine = true) {
    const xhat = norm === 'rms' ? v / Math.sqrt(st.meanSq + eps) : (v - st.mean) / Math.sqrt(st.variance + eps);
    return { xhat, y: affine ? gamma * xhat + (norm === 'rms' ? 0 : beta) : xhat };
}

/** The whole tensor through one layer: y[n][c][s], and each group's statistics. */
export function applyNorm(s, T, norm = s.norm) {
    const groups = new Map(), { N, C, S, G, layout } = s, eps = 10 ** s.eps;
    for (let n = 0; n < N; n++) for (let c = 0; c < C; c++) for (let t = 0; t < S; t++) {
        const k = groupOf(norm, layout, n, c, t, C, G);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(T.x[n][c][t]);
    }
    const st = new Map([...groups].map(([k, v]) => [k, stats(v)]));
    const y = T.x.map((plane, n) => plane.map((row, c) => row.map((v, t) =>
        normalizeValue(v, st.get(groupOf(norm, layout, n, c, t, C, G)), norm, eps, T.gamma[c], T.beta[c], s.affine).y)));
    return { y, stats: st };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    norm: 'batch', layout: 'image', N: 2, C: 4, S: 4, G: 2, eps: -5, spread: 1, affine: true, seed: 1, pick: [0, 0, 0], show: 'x',
};
/**
 * The old page's params: base.njk bound a URLStateManager to its sliders (id minus -slider) and its checkbox
 * (norm-affine-cb, '1' when checked, absent when not). It rewrote the URL on every load, so an old link carries all of
 * them. Its layer buttons were not saved (the link opens BatchNorm); its noise multiplied each channel's spread, as
 * `spread` does.
 */
export const LEGACY_PARAMS = { 'norm-n': 'N', 'norm-c': 'C', 'norm-s': 'S', 'norm-g': 'G', 'norm-eps': 'eps', 'norm-noise': 'spread', 'norm-affine-cb': 'affine' };
/** An unchecked box wrote no param: an old link with the sliders but no norm-affine-cb had affine off. */
export function legacyDefaults(params) {
    const has = k => params.has ? params.has(k) : k in params;
    return has('norm-n') && !has('norm-affine-cb') && !has('state') ? { affine: false } : {};
}
export function migrateState(s) { return s; }

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    const int = (v, [lo, hi], d) => (v !== null && v !== '' && Number.isFinite(+v) ? clamp(Math.round(+v), lo, hi) : d);
    if (!LAYOUTS[out.layout]) out.layout = D.layout;
    if (!NORMS[out.norm]) out.norm = D.norm;
    if (!LAYOUTS[out.layout].norms.includes(out.norm)) out.norm = 'layer';
    out.N = int(out.N, LIMITS.N, D.N);
    out.C = int(out.C, LIMITS.C, D.C);
    out.S = int(out.S, LIMITS.S, D.S);
    out.G = snapGroups(out.C, int(out.G, [1, 8], D.G));
    out.eps = int(out.eps, [-8, -1], D.eps);
    out.spread = Number.isFinite(+out.spread) && out.spread !== null && out.spread !== '' ? r2(clamp(+out.spread, 0.2, 3)) : D.spread;
    out.affine = out.affine !== false;
    out.seed = int(out.seed, [1, 1e9], D.seed);
    const p = out.pick;   // a cell [n, c, s]; kept inside the tensor when it shrinks
    out.pick = Array.isArray(p) && p.length === 3 && p.every(v => Number.isInteger(v) && v >= 0)
        ? [Math.min(p[0], out.N - 1), Math.min(p[1], out.C - 1), Math.min(p[2], out.S - 1)] : null;
    out.show = out.show === 'y' ? 'y' : 'x';
    return out;
}

export function derive(s) {
    const T = makeTensor(s), out = applyNorm(s, T), eps = 10 ** s.eps;
    const pick = s.pick, cells = pick ? members(s, pick) : [];
    const values = cells.map(([n, c, t]) => T.x[n][c][t]);
    const st = cells.length ? stats(values) : null;
    const at = pick ? (() => {
        const [n, c, t] = pick, v = T.x[n][c][t], r = normalizeValue(v, st, s.norm, eps, T.gamma[c], T.beta[c], s.affine);
        // the same cell under every layer this layout offers
        const compare = LAYOUTS[s.layout].norms.map(k => {
            const m = members({ ...s, norm: k }, pick), sk = stats(m.map(([a, b, d]) => T.x[a][b][d]));
            return { norm: k, count: m.length, ...normalizeValue(v, sk, k, eps, T.gamma[c], T.beta[c], s.affine) };
        });
        return { cell: pick, x: v, ...r, gamma: T.gamma[c], beta: T.beta[c], compare };
    })() : null;
    const groupCount = out.stats.size;
    return { T, y: out.y, groupStats: out.stats, groupCount, cells, values, st, at, eps,
             normed: cells.map(([n, c, t]) => out.y[n][c][t]) };
}

/** What a group spans, in words: "one mean per channel, over N and S (8 values each)". */
export function describe(s) {
    const { layout, norm, N, C, S, G } = s, seq = layout === 'sequence';
    const [dn, dc, ds] = seq ? ['B', 'D', 'T'] : ['N', 'C', 'S'];
    const per = {
        batch: [`each ${seq ? 'feature' : 'channel'}`, `${dn} and ${ds}`, N * S, C],
        layer: seq ? ['each token', dc, C, N * S] : ['each sample', `${dc} and ${ds}`, C * S, N],
        rms: seq ? ['each token', dc, C, N * S] : ['each sample', `${dc} and ${ds}`, C * S, N],
        instance: ['each sample and channel', ds, S, N * C],
        group: [`each sample and group of ${C / G} channel${C / G > 1 ? 's' : ''}`, `${C / G > 1 ? `${C / G} channels and ` : ''}${ds}`, (C / G) * S, N * G],
    }[norm];
    return { who: per[0], over: per[1], size: per[2], groups: per[3] };
}
