/**
 * Support vector machine model: kernels, a deterministic SMO trainer, one-vs-rest for more than two classes, the
 * decision grid, and the page's state definition. Pure: no DOM. Tested in tests/svm-model.test.cjs.
 *
 * Points are [x, y, cls] in [0, 1]², as static/js/lib/datasets.js makes them.
 */
import { DATASETS as ALL_DATASETS, generate } from './lib/datasets.js';

export const KERNELS = {
    linear: { label: 'Linear', formula: 'K(x, z) = x·z' },
    rbf: { label: 'RBF', formula: 'K(x, z) = exp(−γ‖x − z‖²)' },
    polynomial: { label: 'Polynomial', formula: 'K(x, z) = (x·z + 1)ᵈ' },
};

/** The datasets this page offers, in its menu order. */
export const DATASET_NAMES = ['linear', 'overlap', 'moons', 'circles', 'xor', 'blobs', 'blobs5', 'custom'];
export const DATASETS = Object.fromEntries(DATASET_NAMES.map(k => [k, ALL_DATASETS[k]]));
export const MAX_CLASSES = 5;

const EPS = 1e-8;

/** The kernel function for these settings: k(a, b) with a, b = [x, y, …]. */
export function kernelFn({ kernel, gamma, degree }) {
    if (kernel === 'rbf') return (a, b) => Math.exp(-gamma * ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2));
    if (kernel === 'polynomial') return (a, b) => Math.pow(a[0] * b[0] + a[1] * b[1] + 1, degree);
    return (a, b) => a[0] * b[0] + a[1] * b[1];
}

/**
 * SMO with maximal-violating-pair selection (the LIBSVM solver, first-order working set): each step picks the two
 * αs that most break the optimality conditions and solves for them exactly, until no pair breaks them by more than
 * tol. Deterministic, so the same points and settings always give the same machine (two mirrored copies agree).
 * Returns { alphas, bias, sv: [indices with α > 0], iterations }. f(x) = Σ αᵢ yᵢ K(xᵢ, x) + bias.
 */
export function trainBinary(points, labels, opts, { tol = 1e-3, maxIter = 100000 } = {}) {
    const n = points.length, C = opts.C, k = kernelFn(opts), y = labels;
    const Q = Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (_, j) => y[i] * y[j] * k(points[i], points[j])));
    const a = new Float64Array(n), G = new Float64Array(n).fill(-1);     // G = Qα − 1
    const up = t => (y[t] > 0 ? a[t] < C : a[t] > 0), low = t => (y[t] > 0 ? a[t] > 0 : a[t] < C);
    let iter = 0;
    for (; iter < maxIter; iter++) {
        let i = -1, j = -1, gmax = -Infinity, gmin = Infinity;
        for (let t = 0; t < n; t++) {
            const v = -y[t] * G[t];
            if (up(t) && v > gmax) { gmax = v; i = t; }
            if (low(t) && v < gmin) { gmin = v; j = t; }
        }
        if (i < 0 || j < 0 || gmax - gmin < tol) break;
        const ai = a[i], aj = a[j];
        if (y[i] !== y[j]) {
            const quad = Math.max(1e-12, Q[i][i] + Q[j][j] + 2 * Q[i][j]);
            const delta = (-G[i] - G[j]) / quad, diff = a[i] - a[j];
            a[i] += delta; a[j] += delta;
            if (diff > 0) { if (a[j] < 0) { a[j] = 0; a[i] = diff; } } else if (a[i] < 0) { a[i] = 0; a[j] = -diff; }
            if (diff > 0) { if (a[i] > C) { a[i] = C; a[j] = C - diff; } } else if (a[j] > C) { a[j] = C; a[i] = C + diff; }
        } else {
            const quad = Math.max(1e-12, Q[i][i] + Q[j][j] - 2 * Q[i][j]);
            const delta = (G[i] - G[j]) / quad, sum = a[i] + a[j];
            a[i] -= delta; a[j] += delta;
            if (sum > C) { if (a[i] > C) { a[i] = C; a[j] = sum - C; } } else if (a[j] < 0) { a[j] = 0; a[i] = sum; }
            if (sum > C) { if (a[j] > C) { a[j] = C; a[i] = sum - C; } } else if (a[i] < 0) { a[i] = 0; a[j] = sum; }
        }
        const di = a[i] - ai, dj = a[j] - aj;
        for (let t = 0; t < n; t++) G[t] += Q[i][t] * di + Q[j][t] * dj;
    }
    // bias: the average over free αs of −yG (they sit exactly on the margin), else the middle of the feasible range
    let ub = Infinity, lb = -Infinity, free = 0, sumFree = 0;
    for (let t = 0; t < n; t++) {
        const yG = y[t] * G[t];
        if (a[t] >= C) { if (y[t] < 0) ub = Math.min(ub, yG); else lb = Math.max(lb, yG); }
        else if (a[t] <= 0) { if (y[t] > 0) ub = Math.min(ub, yG); else lb = Math.max(lb, yG); }
        else { free++; sumFree += yG; }
    }
    const rho = free ? sumFree / free : (ub + lb) / 2;
    const sv = [];
    for (let t = 0; t < n; t++) if (a[t] > 1e-8) sv.push(t);
    return { alphas: Array.from(a), bias: -rho, sv, iterations: iter };
}

/**
 * Train on points with any number of classes. Two classes: one machine, positive = the first class.
 * More: one machine per class against the rest; the highest score wins.
 * Returns { classes, machines: [{ cls, labels, alphas, bias, sv, w? }], sv: [indices] } or null (fewer than 2 classes).
 */
export function train(points, opts) {
    const classes = [...new Set(points.map(p => p[2]))].sort((x, y) => x - y);
    if (classes.length < 2) return null;
    const one = classes.length === 2 ? [classes[0]] : classes;
    const machines = one.map(cls => {
        const labels = points.map(p => (p[2] === cls ? 1 : -1));
        const r = trainBinary(points, labels, opts);
        const machine = { cls, labels, ...r };
        if (opts.kernel === 'linear') machine.w = weights(points, machine);
        return machine;
    });
    const sv = [...new Set(machines.flatMap(m => m.sv))].sort((x, y) => x - y);
    return { classes, machines, sv };
}

/** w = Σ αᵢ yᵢ xᵢ (linear kernel only). */
export function weights(points, m) {
    const w = [0, 0];
    m.alphas.forEach((al, i) => { if (al > EPS) { w[0] += al * m.labels[i] * points[i][0]; w[1] += al * m.labels[i] * points[i][1]; } });
    return w;
}

/** f(x) = Σ αᵢ yᵢ K(xᵢ, x) + b for one machine, and the terms of the sum (largest first) if asked. */
export function score(points, m, q, opts, terms = false) {
    const k = kernelFn(opts);
    let s = m.bias;
    const parts = [];
    for (const i of m.sv) { const c = m.alphas[i] * m.labels[i] * k(points[i], q); s += c; if (terms) parts.push({ i, alpha: m.alphas[i], y: m.labels[i], k: k(points[i], q), c }); }
    if (terms) parts.sort((x, y) => Math.abs(y.c) - Math.abs(x.c));
    return terms ? { f: s, terms: parts } : s;
}

/** The predicted class at q, and each machine's score. */
export function predict(points, model, q, opts) {
    const scores = model.machines.map(m => score(points, m, q, opts));
    if (model.machines.length === 1) return { cls: scores[0] >= 0 ? model.classes[0] : model.classes[1], scores };
    let best = 0;
    scores.forEach((s, i) => { if (s > scores[best]) best = i; });
    return { cls: model.machines[best].cls, scores };
}

/**
 * Scores on an N×N grid over the unit square (row 0 at the top, y = 1). winner[i] is the predicted class;
 * f[m][i] each machine's score (for the boundary and margin contours).
 */
export function decisionGrid(points, model, opts, N) {
    const winner = new Int16Array(N * N), f = model.machines.map(() => new Float32Array(N * N));
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const i = r * N + c, p = predict(points, model, [c / (N - 1), 1 - r / (N - 1)], opts);
        winner[i] = p.cls; p.scores.forEach((s, m) => { f[m][i] = s; });
    }
    return { N, winner, f };
}

export function pointsOf(state) {
    return state.points || generate(state.dataset, { n: state.n, seed: state.seed });
}

/** Everything the views draw, from a state. */
export function derive(state) {
    const points = pointsOf(state);
    const opts = optsOf(state);
    const model = points.length >= 2 ? train(points, opts) : null;
    let correct = 0;
    if (model) points.forEach(p => { if (predict(points, model, p, opts).cls === p[2]) correct++; });
    const binaryLinear = model && model.machines.length === 1 && state.kernel === 'linear';
    const w = binaryLinear ? model.machines[0].w : null, wn = w ? Math.hypot(w[0], w[1]) : 0;
    return {
        points, opts, model,
        classes: Math.max(2, new Set(points.map(p => p[2])).size),
        accuracy: model ? correct / points.length : null,
        margin: wn > EPS ? 2 / wn : null,
        pick: model && Number.isInteger(state.pick) && state.pick < points.length ? pickInfo(points, model, state.pick, opts) : null,
    };
}

function pickInfo(points, model, i, opts) {
    const p = points[i];
    return { i, p, sv: model.sv.includes(i), pred: predict(points, model, p, opts).cls,
             machines: model.machines.map(m => ({ cls: m.cls, ...score(points, m, p, opts, true), bias: m.bias })) };
}

export function optsOf(s) {
    return { kernel: s.kernel, C: Math.pow(10, s.cLog), gamma: Math.pow(10, s.gammaLog), degree: s.degree };
}

// ---- the page's state: its shape, its versions, and the links it must keep reading ----

/**
 * Version history (a saved state's v; none = 0):
 *   0  the page before the runtime. It never saved ?state=; its links carry URLStateManager params instead
 *      (?dataset=moons&kernel=rbf&c=1&gamma=1&degree-value=3&show-margin=1), read through LEGACY_PARAMS.
 *      Its 3-cluster dataset was called blobs3. C and gamma travel as log₁₀, as its sliders had them.
 *      A ?state= without v is read field by field like v1.
 *   1  2026-12-04, the runtime rebuild.
 * When the shape changes: bump STATE_VERSION, add a step to migrateState, and add the old state to the tests.
 */
export const STATE_VERSION = 1;

export const STATE_DEFAULTS = Object.freeze({
    dataset: 'linear', seed: 1, n: 80, points: null, kernel: 'linear', cLog: 1, gammaLog: 1, degree: 3,
    margin: true, regions: true, sv: true, pick: null,
});

export const LEGACY_PARAMS = Object.freeze({
    dataset: 'dataset', 'dataset-select': 'dataset', kernel: 'kernel', 'kernel-select': 'kernel', c: 'cLog', 'c-slider': 'cLog',
    gamma: 'gammaLog', 'gamma-slider': 'gammaLog', 'degree-value': 'degree', 'show-margin': 'margin', 'show-boundary': 'regions', 'show-sv': 'sv',
});

const OLD_DATASETS = { blobs3: 'blobs' };

export function migrateState(s, from) {
    // 0 -> 1: nothing to rename beyond dataset names, which normalizeState maps for any version
    return s;
}

const r3 = v => Math.round(v * 1000) / 1000;
const r1 = v => Math.round(v * 10) / 10;
const num = (v, d) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : v === 1 || v === '1' || v === 'true' ? true : v === 0 || v === '0' || v === 'false' ? false : d);

/** Repair any state into a valid one: bad or missing fields take defaults; nothing is rejected. */
export function normalizeState(s) {
    const D = STATE_DEFAULTS;
    const ds = OLD_DATASETS[s.dataset] || s.dataset;
    const dataset = DATASET_NAMES.includes(ds) ? ds : D.dataset;
    const kernel = Object.prototype.hasOwnProperty.call(KERNELS, s.kernel) ? s.kernel : D.kernel;
    const points = Array.isArray(s.points)
        ? s.points.filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))
            .map(p => [r3(Math.max(0, Math.min(1, p[0]))), r3(Math.max(0, Math.min(1, p[1]))), Math.max(0, Math.min(MAX_CLASSES - 1, Math.round(p[2])))])
        : null;
    const count = points ? points.length : Math.max(10, Math.min(200, Math.round(num(s.n, D.n))));
    const pick = Number.isInteger(s.pick) && s.pick >= 0 && s.pick < count ? s.pick : null;
    return {
        dataset, seed: Math.max(1, Math.round(num(s.seed, D.seed))), n: Math.max(10, Math.min(200, Math.round(num(s.n, D.n)))), points, kernel,
        cLog: r1(Math.max(-2, Math.min(3, num(s.cLog, D.cLog)))), gammaLog: r1(Math.max(-2, Math.min(3, num(s.gammaLog, D.gammaLog)))),
        degree: Math.max(2, Math.min(6, Math.round(num(s.degree, D.degree)))),
        margin: bool(s.margin, D.margin), regions: bool(s.regions, D.regions), sv: bool(s.sv, D.sv), pick,
    };
}
