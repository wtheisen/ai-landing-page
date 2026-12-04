/**
 * KNN model: pure functions, no DOM. Points are [x, y, cls] in [0, 1]².
 *
 * The vote, and its tie rule:
 *   each of the k nearest neighbours votes for its class, with weight 1 (plain) or 1/d (weighted);
 *   the class with the largest total wins; if two or more classes tie for the largest total,
 *   the class of the nearest neighbour among the tied classes wins.
 * Distance ties in the ranking are broken by point index, so the ranking is deterministic.
 */
import { generate, DATASETS } from './lib/datasets.js';

export { DATASETS };

export const METRICS = {
    euclidean: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    manhattan: (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]),
    chebyshev: (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])),
};

export const MAX_K = 15;
const EPS = 1e-6;   // a weighted vote at distance 0 counts as 1/EPS

/** The training points a state describes: its edited list if it has one, else its seeded dataset. */
export function pointsOf(state) {
    return state.points || generate(state.dataset, { n: state.n || 100, seed: state.seed || 1 });
}

export function classCount(state, points) {
    const fromData = points.reduce((m, p) => Math.max(m, p[2] + 1), 0);
    return Math.max(fromData, (DATASETS[state.dataset] || {}).classes || 2);
}

/** Rank every point by distance to q. Returns [{ i, d, x, y, c }] nearest first. */
export function rank(q, points, metric = 'euclidean') {
    const dist = METRICS[metric] || METRICS.euclidean;
    return points.map((p, i) => ({ i, d: dist(q, p), x: p[0], y: p[1], c: p[2] }))
        .sort((a, b) => a.d - b.d || a.i - b.i);
}

/** Classify q. Returns { ranked, k, neighbors, votes, winner, tied, confidence }. */
export function classify(q, points, { k = 3, metric = 'euclidean', weighted = false } = {}) {
    const ranked = rank(q, points, metric);
    const kk = Math.max(0, Math.min(k, ranked.length));
    const neighbors = ranked.slice(0, kk);
    const votes = {};
    for (const nb of neighbors) votes[nb.c] = (votes[nb.c] || 0) + (weighted ? 1 / Math.max(nb.d, EPS) : 1);
    let winner = null, tied = false;
    const best = Math.max(-Infinity, ...Object.values(votes));
    const top = Object.keys(votes).filter(c => Math.abs(votes[c] - best) <= 1e-9 * Math.max(1, best)).map(Number);
    if (top.length === 1) winner = top[0];
    else if (top.length > 1) { tied = true; winner = neighbors.find(nb => top.includes(nb.c)).c; }
    const total = Object.values(votes).reduce((a, b) => a + b, 0);
    return { ranked, k: kk, neighbors, votes, winner, tied, confidence: winner === null ? 0 : votes[winner] / total };
}

/**
 * The walkthrough: step 0 = all distances measured; steps 1..k = the j nearest picked; step k+1 = the vote.
 * stepCount(k) = k + 2. A state's step of null means the finished answer (the same picture as the last step).
 */
export const stepCount = k => (k > 0 ? k + 2 : 0);

export function stepView(result, step) {
    const last = stepCount(result.k) - 1;
    const s = step === null || step === undefined ? last : Math.max(0, Math.min(step, last));
    const picked = s === 0 ? 0 : Math.min(s, result.k);
    const voting = s === last;
    let text;
    if (s === 0) text = `Measured the distance to all ${result.ranked.length} training points`;
    else if (!voting) { const nb = result.neighbors[picked - 1]; text = `Neighbour ${picked} of ${result.k}: class ${nb.c + 1}, d = ${nb.d.toFixed(3)}`; }
    else text = result.winner === null ? 'No training points' : `Vote: class ${result.winner + 1}` + (result.tied ? ' (tie: nearest neighbour decides)' : '');
    return { step: s, picked, voting, showAllDistances: s === 0, text };
}

/**
 * The decision regions on a cols × rows grid (cell centres, row 0 at the top).
 * Returns { cols, rows, winner: Int8Array (-1 = none), confidence: Float32Array }.
 */
export function boundaryGrid(points, opts, cols, rows) {
    const winner = new Int8Array(cols * rows).fill(-1), confidence = new Float32Array(cols * rows);
    if (!points.length) return { cols, rows, winner, confidence };
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const res = classify([(c + 0.5) / cols, 1 - (r + 0.5) / rows], points, opts);
            winner[r * cols + c] = res.winner;
            confidence[r * cols + c] = res.confidence;
        }
    }
    return { cols, rows, winner, confidence };
}

/** Everything the views need for one state. */
export function derive(state) {
    const points = pointsOf(state);
    const opts = { k: state.k, metric: state.metric, weighted: state.weighted };
    const result = state.query && points.length ? classify(state.query, points, opts) : null;
    return { points, classes: classCount(state, points), opts, result, view: result ? stepView(result, state.step) : null };
}

// ---- the page's state: its shape, its versions, and the links it must keep reading ----

/**
 * Version history (a saved state's v; none = 0):
 *   0  the page before the runtime. It never saved ?state=; its links carry URLStateManager params instead
 *      (?dataset=moons&distance-metric=euclidean&show-boundaries=1&weighted-knn=1), read through LEGACY_PARAMS.
 *      A ?state= without v is read field by field like v1.
 *   1  2026-12-04, the runtime rebuild.
 * When the shape changes: bump STATE_VERSION, add a step to migrateState, and add the old state to the tests.
 */
export const STATE_VERSION = 1;

export const STATE_DEFAULTS = Object.freeze({
    dataset: 'moons', seed: 1, n: 100, points: null, k: 3, metric: 'euclidean', weighted: false, boundaries: false, query: null, step: null,
});

export const LEGACY_PARAMS = Object.freeze({
    dataset: 'dataset', 'dataset-select': 'dataset', 'distance-metric': 'metric', 'show-boundaries': 'boundaries', 'weighted-knn': 'weighted',
});

/** Map an older saved state up to STATE_VERSION. Never throws away a state: unknown fields are dropped later. */
export function migrateState(s, from) {
    // 0 -> 1: nothing to rename (no ?state= existed before 1)
    return s;
}

const r3 = v => Math.round(v * 1000) / 1000;
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/** Repair any state into a valid one: bad or missing fields take defaults; nothing is rejected. */
export function normalizeState(s) {
    const D = STATE_DEFAULTS;
    const dataset = Object.prototype.hasOwnProperty.call(DATASETS, s.dataset) ? s.dataset : D.dataset;
    const metric = Object.prototype.hasOwnProperty.call(METRICS, s.metric) ? s.metric : D.metric;
    const k = Math.max(1, Math.min(MAX_K, Math.round(num(s.k, D.k))));
    const n = Math.max(10, Math.min(400, Math.round(num(s.n, D.n))));
    const seed = Math.max(1, Math.round(num(s.seed, D.seed)));
    const query = Array.isArray(s.query) && s.query.length === 2 && s.query.every(v => Number.isFinite(Number(v)) && v !== null)
        ? s.query.map(v => r3(Math.max(0, Math.min(1, Number(v))))) : null;
    const points = Array.isArray(s.points)
        ? s.points.filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)).map(p => [r3(p[0]), r3(p[1]), Math.max(0, Math.min(9, Math.round(p[2])))])
        : null;
    const count = stepCount(Math.min(k, points ? points.length : n));
    const step = query && Number.isInteger(s.step) && s.step >= 0 && s.step < count ? s.step : null;
    const bool = (v, d) => (typeof v === 'boolean' ? v : v === 1 || v === '1' || v === 'true' ? true : v === 0 || v === '0' || v === 'false' ? false : d);
    return { dataset, seed, n, points, k, metric, weighted: bool(s.weighted, D.weighted), boundaries: bool(s.boundaries, D.boundaries), query, step };
}
