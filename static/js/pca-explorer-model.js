/**
 * PCA Explorer model: pure functions, no DOM. Tested in tests/pca-explorer-model.test.cjs.
 *
 * Points are [x, y] in the unit square. Your two axes are angles t1, t2 (radians from +x, y up), in the same
 * coordinates as the points, so the plot can draw them with one scale on both axes and the angles it shows are
 * the ones the variances are measured along.
 */
import { rng } from './lib/datasets.js';

export const DATASETS = {
    correlated: { label: 'Correlated', info: 'x₂ rises with x₁: most of the spread lies along one diagonal.' },
    uncorrelated: { label: 'Uncorrelated', info: 'Only noise: with equal noise on both features, no direction is special.' },
    anisotropic: { label: 'Stretched', info: 'A long thin cloud at about 40°.' },
    clustered: { label: 'Two clusters', info: 'Two groups: the line through both centres holds most of the spread.' },
    circular: { label: 'Ring', info: 'Points round a circle: every direction has about the same variance.' },
    custom: { label: 'Custom', info: 'Your own points: add them with Add above the plot.' },
};

export const SHOW = {
    none: 'Nothing',
    project: 'Onto PC1',
    rotate: 'In the new axes',
};

const N = 45, NOISE_SCALE = 0.12, MAX_POINTS = 400;
const r4 = v => Math.round(v * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** An angle wrapped into (−π, π]. */
export function wrap(a) {
    let t = a % (2 * Math.PI);
    if (t <= -Math.PI) t += 2 * Math.PI;
    if (t > Math.PI) t -= 2 * Math.PI;
    return t;
}

// ---- data ----

function gaussian(rand) {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** The noiseless shape of a dataset and one noise vector per point, both from the seed. */
function base(name, seed) {
    const rand = rng(seed * 7919 + Object.keys(DATASETS).indexOf(name)), g = () => gaussian(rand), out = [];
    const push = (bx, by) => out.push({ bx, by, nx: g(), ny: g() });
    for (let i = 0; i < N; i++) {
        if (name === 'correlated') { const t = g() * 0.12; push(0.5 + t, 0.5 + t * 0.8); }
        else if (name === 'uncorrelated') push(0.5, 0.5);
        else if (name === 'anisotropic') { const t = g() * 0.15; push(0.5 + t * Math.cos(0.7), 0.5 + t * Math.sin(0.7)); }
        else if (name === 'clustered') { if (i % 2) push(0.7, 0.65); else push(0.3, 0.35); }
        else if (name === 'circular') { const a = rand() * 2 * Math.PI; push(0.5 + 0.15 * Math.cos(a), 0.5 + 0.15 * Math.sin(a)); }
    }
    return out;
}

/** A dataset's points: its shape plus each feature's noise scaled by its slider (0 to 1). */
export function generate(name, { seed = 1, noise1 = 0.5, noise2 = 0.5 } = {}) {
    if (!DATASETS[name] || name === 'custom') return [];
    return base(name, seed).map(p => [r4(clamp(p.bx + p.nx * noise1 * NOISE_SCALE, 0.05, 0.95)),
                                      r4(clamp(p.by + p.ny * noise2 * NOISE_SCALE, 0.05, 0.95))]);
}

export function pointsOf(s) {
    return Array.isArray(s.points) ? s.points : generate(s.dataset, s);
}

// ---- statistics ----

/** Mean, covariance (dividing by n), and the eigenvalues and unit eigenvectors, largest first. Null below 2 points. */
export function stats(points) {
    const n = points.length;
    if (n < 2) return null;
    let mx = 0, my = 0;
    points.forEach(p => { mx += p[0]; my += p[1]; });
    mx /= n; my /= n;
    let xx = 0, xy = 0, yy = 0;
    points.forEach(p => { const dx = p[0] - mx, dy = p[1] - my; xx += dx * dx; xy += dx * dy; yy += dy * dy; });
    xx /= n; xy /= n; yy /= n;
    const half = (xx + yy) / 2, disc = Math.sqrt(Math.max(0, ((xx - yy) / 2) ** 2 + xy * xy));
    const l1 = half + disc, l2 = Math.max(0, half - disc);
    // (C − λI)v = 0 has two forms for v; take the longer for accuracy
    const vec = l => {
        const a = [l - yy, xy], b = [xy, l - xx];
        const v = Math.hypot(...a) >= Math.hypot(...b) ? a : b, len = Math.hypot(...v);
        return len > 1e-12 ? [v[0] / len, v[1] / len] : null;
    };
    let v1 = vec(l1);
    if (!v1) v1 = xx >= yy ? [1, 0] : [0, 1];
    const v2 = [-v1[1], v1[0]];
    return { n, mean: [mx, my], cov: { xx, xy, yy }, values: [l1, l2], vectors: [v1, v2], total: xx + yy };
}

/** Variance of the points' scores along the direction at angle a: uᵀCu. */
export function varianceAlong(cov, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return cov.xx * c * c + 2 * cov.xy * c * s + cov.yy * s * s;
}

/** Covariance of the scores along two directions: u₁ᵀCu₂ (zero for two different eigenvectors). */
export function covarianceBetween(cov, a, b) {
    const c1 = Math.cos(a), s1 = Math.sin(a), c2 = Math.cos(b), s2 = Math.sin(b);
    return c1 * c2 * cov.xx + (c1 * s2 + s1 * c2) * cov.xy + s1 * s2 * cov.yy;
}

/** A point's coordinates along the two axes, measured from the mean. */
export function scores(p, mean, t1, t2) {
    const dx = p[0] - mean[0], dy = p[1] - mean[1];
    return [dx * Math.cos(t1) + dy * Math.sin(t1), dx * Math.cos(t2) + dy * Math.sin(t2)];
}

/** The angle of eigenvector k (0 or 1) that is nearest to angle a: an axis and its reverse are the same line. */
export function nearestPC(st, k, a) {
    const v = st.vectors[k], t = Math.atan2(v[1], v[0]);
    const d = wrap(t - a);
    return wrap(Math.abs(d) <= Math.PI / 2 ? t : t + Math.PI);
}

export function derive(s) {
    const points = pointsOf(s), st = stats(points);
    if (!st || st.total < 1e-12) return { points, st: null };
    const v1 = varianceAlong(st.cov, s.t1), v2 = varianceAlong(st.cov, s.t2);
    return {
        points, st, v1, v2,
        share1: v1 / st.total, share2: v2 / st.total,
        best1: st.values[0] / st.total, best2: st.values[1] / st.total,
        cov12: covarianceBetween(st.cov, s.t1, s.t2),
        lost: Math.max(0, st.total - v1) / st.total,   // mean squared distance to the PC1 line, over the total
        mse: Math.max(0, st.total - v1),                // that distance itself: the reconstruction MSE keeping PC1
        bestMse: st.values[1],                          // the least it can be: λ₂
        between: Math.abs(wrap(s.t1 - s.t2)) * 180 / Math.PI,
    };
}

// ---- state ----

export const STATE_VERSION = 1;

export const STATE_DEFAULTS = {
    dataset: 'correlated', seed: 1, noise1: 0.5, noise2: 0.5, points: null,
    t1: null, t2: null, lock: false,   // no angle given: the axes open on the eigenvectors (normalizeState)
    show: 'project', ellipse: true, answer: false,
};

/** The old page's URLStateManager params (the chapters' links carry them beside ?state=). */
export const LEGACY_PARAMS = {
    'pce-dataset': 'dataset', 'pce-noise-x1': 'noise1', 'pce-noise-x2': 'noise2', 'pce-lock-ortho': 'lock',
};

/**
 * v0 (the page before the runtime) saved {pts, t1, t2, lock, proj, p1, p2}: its own points, always, and a projection
 * choice. proj 0 (or both steps off) drew nothing; "PC1 only" meant projecting onto PC1; both steps drew each point
 * moving to its coordinates in the new axes.
 */
export function migrateState(s, from) {
    if (from >= 1) return s;
    const out = { ...s };
    if (Array.isArray(s.pts)) { out.points = s.pts; out.dataset = 'custom'; }
    if ('lock' in s) out.lock = !!s.lock;
    if ('proj' in s || 'p1' in s || 'p2' in s) {
        const p1 = s.p1 === undefined ? 1 : s.p1, p2 = s.p2 === undefined ? 1 : s.p2;
        out.show = s.proj === 0 || (!p1 && !p2) ? 'none' : s.proj === 1 || !p2 ? 'project' : 'rotate';
    }
    delete out.pts; delete out.proj; delete out.p1; delete out.p2;
    return out;
}

export function normalizeState(s) {
    const out = { ...s };
    if (!DATASETS[out.dataset]) out.dataset = STATE_DEFAULTS.dataset;
    out.seed = Number.isInteger(out.seed) && out.seed > 0 ? out.seed : 1;
    if (out.dataset !== 'custom') out.points = null;
    else {
        const pts = Array.isArray(out.points) ? out.points : [];
        out.points = pts.filter(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
            .slice(0, MAX_POINTS).map(p => [r4(clamp(+p[0], 0, 1)), r4(clamp(+p[1], 0, 1))]);
    }
    const angle = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? r4(wrap(+v)) : d);
    const st = angle(out.t1, null) === null || angle(out.t2, null) === null ? stats(pointsOf(out)) : null;
    out.t1 = angle(out.t1, st ? r4(nearestPC(st, 0, 0)) : 0);
    out.t2 = out.lock ? r4(wrap(out.t1 - Math.PI / 2)) : angle(out.t2, st ? r4(nearestPC(st, 1, out.t1 + Math.PI / 2)) : r4(Math.PI / 2));
    if (!SHOW[out.show]) out.show = STATE_DEFAULTS.show;
    return out;
}
