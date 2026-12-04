/**
 * Feed-forward neural network: the model behind static/js/neural-network.js. Pure: no DOM.
 *
 * A small fully connected network (2 inputs, 1–3 hidden layers of 2–8 units, a softmax output with one unit per
 * class) trained by plain SGD on cross-entropy, one sample at a time. Everything is seeded: the data (dataset, n,
 * seed), the starting weights (seed and architecture) and each epoch's shuffle (seed and epoch). So the state names
 * an epoch and the run is replayed to it; a link opens on the same network, and two copies agree.
 *
 * Inputs are centred: a point (x, y) in [0, 1]² enters as (2x − 1, 2y − 1).
 */
import { DATASETS as SHARED, generate, rng } from './lib/datasets.js';

export const DATASET_ORDER = ['xor', 'moons', 'circles', 'spiral', 'blobs', 'linear', 'overlap', 'blobs5', 'custom'];
export const DATASETS = Object.fromEntries(DATASET_ORDER.map(k => [k, SHARED[k]]));
export const MAX_EPOCHS = 1000, MAX_POINTS = 300, MAX_CLASSES = 5;

export const ACTIVATIONS = {
    relu: { label: 'ReLU', f: z => (z > 0 ? z : 0), df: z => (z > 0 ? 1 : 0), formula: 'max(0, z)' },
    tanh: { label: 'Tanh', f: z => Math.tanh(z), df: z => { const t = Math.tanh(z); return 1 - t * t; }, formula: 'tanh z' },
    sigmoid: { label: 'Sigmoid', f: z => 1 / (1 + Math.exp(-z)), df: z => { const s = 1 / (1 + Math.exp(-z)); return s * (1 - s); }, formula: '1 / (1 + e⁻ᶻ)' },
};

const r4 = v => Math.round(v * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- data and architecture ----

export function makePoints(dataset, n, seed) {
    if (dataset === 'custom' || !DATASETS[dataset]) return [];
    return generate(dataset, { n, seed });
}

export const pointsOf = s => (Array.isArray(s.points) ? s.points : makePoints(s.dataset, s.n, s.seed));

/** Output units: the dataset's classes; for your own points, the classes you used (at least two). */
export function classesOf(s, points = pointsOf(s)) {
    if (s.dataset !== 'custom') return DATASETS[s.dataset].classes;
    return clamp(points.reduce((m, p) => Math.max(m, p[2] + 1), 2), 2, MAX_CLASSES);
}

export const sizesOf = (s, k = classesOf(s)) => [2, ...Array(s.layers).fill(s.neurons), k];
export const input = (x, y) => [2 * x - 1, 2 * y - 1];

// ---- the network: W[l][j][i] joins unit i of layer l to unit j of layer l+1 ----

function gaussian(R) { return Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()); }

/** Starting weights: He for ReLU, Xavier otherwise; biases zero. Seeded by the seed and the sizes. */
export function initNet(sizes, seed, activation) {
    const R = rng((seed * 2654435761 + sizes.reduce((h, v) => h * 31 + v, 7)) >>> 0);
    const W = [], b = [];
    for (let l = 0; l < sizes.length - 1; l++) {
        const fin = sizes[l], fout = sizes[l + 1];
        const sd = activation === 'relu' && l < sizes.length - 2 ? Math.sqrt(2 / fin) : Math.sqrt(2 / (fin + fout));
        W.push(Array.from({ length: fout }, () => Array.from({ length: fin }, () => gaussian(R) * sd)));
        b.push(new Array(fout).fill(0));
    }
    return { sizes, W, b };
}

export const cloneNet = net => ({ sizes: net.sizes, W: net.W.map(L => L.map(r => r.slice())), b: net.b.map(r => r.slice()) });

export function softmax(z) {
    const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), s = e.reduce((a, v) => a + v, 0);
    return e.map(v => v / s);
}

/** z[l] and a[l] for every layer (layer 0 is the input); the last a is the softmax. */
export function forward(net, x, activation) {
    const act = ACTIVATIONS[activation].f, L = net.W.length;
    const z = [x], a = [x];
    for (let l = 0; l < L; l++) {
        const W = net.W[l], b = net.b[l], prev = a[l];
        const zl = W.map((row, j) => row.reduce((s, w, i) => s + w * prev[i], b[j]));
        z.push(zl);
        a.push(l === L - 1 ? softmax(zl) : zl.map(act));
    }
    return { z, a };
}

export const probs = (net, x, activation) => forward(net, x, activation).a[net.W.length];

/** One SGD step on one sample, in place; returns the sample's loss before the step. */
export function sgdStep(net, x, c, lr, activation) {
    const { z, a } = forward(net, x, activation), L = net.W.length, df = ACTIVATIONS[activation].df;
    const out = a[L], loss = -Math.log(Math.max(out[c], 1e-12));
    let delta = out.map((p, k) => p - (k === c ? 1 : 0));          // softmax + cross-entropy
    for (let l = L - 1; l >= 0; l--) {
        const W = net.W[l], prev = a[l];
        const back = l > 0 ? prev.map((_, i) => W.reduce((s, row, j) => s + row[i] * delta[j], 0) * df(z[l][i])) : null;
        for (let j = 0; j < W.length; j++) {
            for (let i = 0; i < prev.length; i++) W[j][i] -= lr * delta[j] * prev[i];
            net.b[l][j] -= lr * delta[j];
        }
        delta = back;
    }
    return loss;
}

/** Mean cross-entropy and accuracy on the points, with the weights as they are. */
export function evaluate(net, points, activation) {
    if (!points.length) return { loss: null, acc: null };
    let loss = 0, right = 0;
    for (const [x, y, c] of points) {
        const p = probs(net, input(x, y), activation);
        loss -= Math.log(Math.max(p[c] ?? 0, 1e-12));
        if (argmax(p) === c) right++;
    }
    return { loss: loss / points.length, acc: right / points.length };
}

export const argmax = p => p.reduce((best, v, i) => (v > p[best] ? i : best), 0);

/** The order of one epoch's samples: seeded, so a replay shuffles the same way. */
export function epochOrder(n, seed, epoch) {
    const R = rng((seed * 7919 + epoch * 104729 + 1) >>> 0), idx = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    return idx;
}

// ---- runs: the network after each epoch, kept so the epoch can move both ways ----

const runs = new Map();
const RUN_CACHE = 6;

function runKey(s, points) {
    return JSON.stringify([s.dataset === 'custom' ? points : [s.dataset, s.n], s.seed, s.layers, s.neurons, s.activation, s.lr]);
}

/** The run for these settings, trained to at least `epochs` epochs. nets[e] is the network after e epochs. */
export function runTo(s, epochs, points = pointsOf(s)) {
    const key = runKey(s, points);
    let run = runs.get(key);
    if (!run) {
        const net = initNet(sizesOf(s, classesOf(s, points)), s.seed, s.activation);
        run = { nets: [net], history: [evaluate(net, points, s.activation)], diverged: false };
        runs.set(key, run);
        if (runs.size > RUN_CACHE) runs.delete(runs.keys().next().value);
    } else { runs.delete(key); runs.set(key, run); }   // most recently used last
    while (run.nets.length <= epochs && points.length) {
        const e = run.nets.length - 1, net = cloneNet(run.nets[e]);
        for (const i of epochOrder(points.length, s.seed, e)) { const [x, y, c] = points[i]; sgdStep(net, input(x, y), c, s.lr, s.activation); }
        const ev = evaluate(net, points, s.activation);
        if (!Number.isFinite(ev.loss)) run.diverged = true;
        run.nets.push(net); run.history.push(ev);
    }
    return run;
}

// ---- state ----

export const STATE_VERSION = 1;

export const STATE_DEFAULTS = {
    dataset: 'xor', n: 200, seed: 1, points: null,
    activation: 'relu', layers: 1, neurons: 4, lr: 0.05,
    epoch: 0, pick: null, unit: null, regions: true,
};

/** The old page's URLStateManager params (its steppers were text inputs, which it never saved). */
export const LEGACY_PARAMS = { dataset: 'dataset', 'dataset-select': 'dataset', activation: 'activation', 'activation-select': 'activation', lr: 'lr', 'lr-slider': 'lr' };
export const DROP_PARAMS = ['speed', 'speed-slider'];

/** No state before v1: the old page saved only the params above. */
export function migrateState(s) { return s; }

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    const int = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' ? clamp(Math.round(+v), lo, hi) : d);
    if (!DATASETS[out.dataset]) out.dataset = D.dataset;
    if (!ACTIVATIONS[out.activation]) out.activation = D.activation;
    out.n = int(out.n, 20, MAX_POINTS, D.n);
    out.seed = int(out.seed, 1, 1e9, D.seed);
    out.layers = int(out.layers, 1, 3, D.layers);
    out.neurons = int(out.neurons, 2, 8, D.neurons);
    out.lr = Number.isFinite(+out.lr) && +out.lr > 0 ? r4(clamp(+out.lr, 0.001, 1)) : D.lr;
    out.epoch = int(out.epoch, 0, MAX_EPOCHS, 0);
    out.regions = out.regions !== false;
    if (out.dataset !== 'custom') out.points = null;
    else {
        const pts = Array.isArray(out.points) ? out.points : [];
        out.points = pts.filter(p => Array.isArray(p) && p.length >= 3 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
            .slice(0, MAX_POINTS)
            .map(p => [Math.round(clamp(+p[0], 0, 1) * 1000) / 1000, Math.round(clamp(+p[1], 0, 1) * 1000) / 1000, int(p[2], 0, MAX_CLASSES - 1, 0)]);
    }
    const n = out.dataset === 'custom' ? out.points.length : makePoints(out.dataset, out.n, out.seed).length;
    out.pick = Number.isInteger(out.pick) && out.pick >= 0 && out.pick < n ? out.pick : null;
    const u = out.unit;
    out.unit = Array.isArray(u) && Number.isInteger(u[0]) && Number.isInteger(u[1]) && u[0] >= 1 && u[0] <= out.layers && u[1] >= 0 && u[1] < out.neurons ? [u[0], u[1]] : null;
    return out;
}

export function derive(s) {
    const points = pointsOf(s), k = classesOf(s, points), run = runTo(s, s.epoch, points);
    const net = run.nets[s.epoch] || run.nets[run.nets.length - 1];
    const ev = run.history[Math.min(s.epoch, run.history.length - 1)];
    const p = s.pick !== null ? points[s.pick] : null;
    const trace = p ? forward(net, input(p[0], p[1]), s.activation) : null;
    return { points, k, sizes: net.sizes, net, run, ev, history: run.history.slice(0, s.epoch + 1), trace, diverged: run.diverged && !Number.isFinite(ev.loss) };
}
