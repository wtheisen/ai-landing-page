/**
 * K-means for the clustering page: seeded data, a seeded (or hand-placed) start, and the run as a list of stages,
 * so a link or a mirror lands on the same stage of the same run. Pure: tested in tests/clustering-model.test.cjs
 * and tests/clustering-saved-states.test.cjs.
 *
 * Stages: 0 is the starting centroids (nothing assigned yet); then each iteration is two stages, assign (every point
 * to its nearest centroid) and update (every centroid to the mean of its points). The run ends at the first assign
 * that changes no point (converged), or after MAX_ITER iterations. A centroid with no points stays where it is.
 */
import { generate, rng } from './lib/datasets.js';

export const MAX_POINTS = 300, MAX_ITER = 100, K_MIN = 2, K_MAX = 8;
export const DATASETS = { blobs: 'Blobs', blobs5: 'Five blobs', moons: 'Moons', circles: 'Circles', random: 'Random', custom: 'Custom (add points)' };

const r3 = v => Math.round(v * 1000) / 1000, r4 = v => Math.round(v * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Seeded points on [0, 1] as [x, y] (the generators' class labels are dropped: clustering never sees them). */
export function makePoints(dataset, n, seed) {
    if (dataset === 'random') {
        const R = rng(seed);
        return Array.from({ length: n }, () => [r3(0.05 + 0.9 * R()), r3(0.05 + 0.9 * R())]);
    }
    return generate(dataset, { n, seed }).map(([x, y]) => [x, y]);
}

export const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** The nearest centroid's index (the lowest index on a tie). */
export function nearest(p, centroids) {
    let best = 0, bd = Infinity;
    centroids.forEach((c, k) => { const d = dist2(p, c); if (d < bd) { bd = d; best = k; } });
    return best;
}

/** The old page's start: K positions uniform over the data's bounding box (padded 10 %), now seeded. */
export function randomStart(points, k, seed) {
    if (!points.length) return [];
    const R = rng(seed), xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const px = (x1 - x0) * 0.1 || 0.05, py = (y1 - y0) * 0.1 || 0.05;
    return Array.from({ length: k }, () => [r4(clamp(x0 - px / 2 + R() * (x1 - x0 + px), 0, 1)), r4(clamp(y0 - py / 2 + R() * (y1 - y0 + py), 0, 1))]);
}

export function inertia(points, centroids, labels) {
    return points.reduce((s, p, i) => (labels[i] >= 0 ? s + dist2(p, centroids[labels[i]]) : s), 0);
}

/**
 * The whole run from a start: stages[t] = { phase ('start' | 'assign' | 'update'), iteration, centroids, labels,
 * changed (points whose cluster changed, on assign), moved (each centroid's move, on update), inertia }. Cached.
 */
let cache = { key: null, run: null };
export function kmeans(points, start) {
    const key = JSON.stringify([points, start]);
    if (cache.key === key) return cache.run;
    const stages = [];
    let centroids = start.map(c => c.slice()), labels = points.map(() => -1);
    stages.push({ phase: 'start', iteration: 0, centroids, labels, changed: 0, moved: null, inertia: null });
    let converged = false;
    if (points.length && centroids.length) {
        for (let it = 1; it <= MAX_ITER; it++) {
            const next = points.map(p => nearest(p, centroids));
            const changed = next.reduce((s, l, i) => s + (l !== labels[i]), 0);
            labels = next;
            stages.push({ phase: 'assign', iteration: it, centroids, labels, changed, moved: null, inertia: inertia(points, centroids, labels) });
            if (!changed) { converged = true; break; }
            const sums = centroids.map(() => [0, 0, 0]);
            points.forEach((p, i) => { const s = sums[labels[i]]; s[0] += p[0]; s[1] += p[1]; s[2]++; });
            const after = centroids.map((c, k) => (sums[k][2] ? [sums[k][0] / sums[k][2], sums[k][1] / sums[k][2]] : c.slice()));
            const moved = after.map((c, k) => Math.sqrt(dist2(c, centroids[k])));
            centroids = after;
            stages.push({ phase: 'update', iteration: it, centroids, labels, changed: 0, moved, inertia: inertia(points, centroids, labels) });
        }
    }
    const run = { stages, converged, iterations: stages[stages.length - 1].iteration };
    cache = { key, run };
    return run;
}

/** Where "Next" lands: the next stage, or the next update (a whole iteration), or the end. */
export function nextStage(run, t, kind) {
    const last = run.stages.length - 1;
    if (kind !== 'iteration') return Math.min(last, t + 1);
    for (let i = t + 1; i <= last; i++) if (run.stages[i].phase === 'update' || i === last) return i;
    return last;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    dataset: 'blobs', seed: 1, n: 120, points: null,   // points null: the seeded dataset; custom keeps its own
    k: 3, initSeed: 1, start: null,                     // start [[x, y] × k] once a centroid was placed by hand
    step: 0, voronoi: false, history: false,
};

/** The old page's URLStateManager params (control ids less -select / -slider). Its K stepper was a text input: never saved. */
export const LEGACY_PARAMS = { dataset: 'dataset', 'dataset-select': 'dataset', 'show-voronoi': 'voronoi', 'show-history': 'history' };
export const DROP_PARAMS = ['algorithm', 'algorithm-select', 'speed', 'speed-slider'];

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : clamp(x, lo, hi); };
const bool = (v, d) => (v === undefined || v === null ? d : v !== false && v !== 'false' && v !== 0 && v !== '0');
const pair = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

export const pointsOf = s => s.points || makePoints(s.dataset, s.n, s.seed);
export const startOf = (s, points = pointsOf(s)) => s.start || randomStart(points, s.k, s.initSeed);
export const runOf = (s, points = pointsOf(s)) => kmeans(points, startOf(s, points));

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.dataset = DATASETS[out.dataset] ? out.dataset : D.dataset;
    out.seed = Math.round(num(out.seed, 1, 1e9, D.seed));
    out.n = Math.round(num(out.n, 30, MAX_POINTS, D.n) / 30) * 30;
    out.points = Array.isArray(out.points)
        ? out.points.filter(pair).slice(0, MAX_POINTS).map(([x, y]) => [r3(clamp(x, 0, 1)), r3(clamp(y, 0, 1))]) : null;
    if (out.dataset === 'custom' && !out.points) out.points = [];
    out.k = Math.round(num(out.k, K_MIN, K_MAX, D.k));
    out.initSeed = Math.round(num(out.initSeed, 1, 1e9, D.initSeed));
    out.start = Array.isArray(out.start) && out.start.length === out.k && out.start.every(pair)
        ? out.start.map(([x, y]) => [r4(clamp(x, 0, 1)), r4(clamp(y, 0, 1))]) : null;
    out.voronoi = bool(out.voronoi, D.voronoi);
    out.history = bool(out.history, D.history);
    out.step = Math.round(num(out.step, 0, runOf(out).stages.length - 1, 0));
    return out;
}

/** Everything the views draw from one state. */
export function derive(s) {
    const points = pointsOf(s), start = startOf(s, points), run = runOf(s, points);
    const stage = run.stages[s.step] || run.stages[0], last = run.stages.length - 1;
    const sizes = stage.centroids.map((_, k) => stage.labels.filter(l => l === k).length);
    return {
        points, start, run, stage, sizes, centroids: stage.centroids, labels: stage.labels,
        trail: run.stages.slice(0, s.step + 1).filter(t => t.phase !== 'assign').map(t => t.centroids),
        inertias: run.stages.slice(1, s.step + 1).filter(t => t.phase === 'assign').map(t => t.inertia),
        finished: s.step === last && last > 0, few: points.length < s.k,
    };
}
