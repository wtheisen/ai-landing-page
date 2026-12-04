/**
 * Logistic regression model: the maths, batch gradient descent, and the page's state. Pure: no DOM.
 * Tested in tests/logistic-regression-model.test.cjs.
 *
 * Weights are w = [w₁, w₂, w₀]: z = w₀ + w₁x₁ + w₂x₂, p = σ(z). The state keeps the starting weights, the learning
 * rate and how many steps have run; the weights now are those steps replayed (deterministic), so a link or a mirror
 * lands on the same step of the same run, and the loss curve and the latest update come from the same replay.
 */
import { generate } from './lib/datasets.js';

export const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, z))));
export const score = (w, x, y) => w[2] + w[0] * x + w[1] * y;

/** Cross-entropy of one point from its score, without forming p (stable for large |z|). */
export const pointLoss = (z, y) => Math.max(z, 0) - y * z + Math.log1p(Math.exp(-Math.abs(z)));

export function loss(points, w) {
    return points.length ? points.reduce((s, [x, y, c]) => s + pointLoss(score(w, x, y), c), 0) / points.length : 0;
}

export function accuracy(points, w) {
    return points.length ? points.filter(([x, y, c]) => Number(sigmoid(score(w, x, y)) >= 0.5) === c).length / points.length : 0;
}

/** The mean gradient of the loss: [∂/∂w₁, ∂/∂w₂, ∂/∂w₀]. */
export function gradient(points, w) {
    const g = [0, 0, 0], n = points.length;
    if (!n) return g;
    for (const [x, y, c] of points) { const e = sigmoid(score(w, x, y)) - c; g[0] += e * x; g[1] += e * y; g[2] += e; }
    return g.map(v => v / n);
}

export const step = (points, w, lr) => { const g = gradient(points, w); return w.map((v, i) => v - lr * g[i]); };

/**
 * The run: weights and loss after each of `steps` batch updates, from `start`. Extends a cached run with the same
 * points, start and rate instead of replaying it, so stepping through a long run stays cheap.
 */
const runCache = { key: null, ws: [], losses: [] };
export function trajectory(points, start, lr, steps) {
    const key = JSON.stringify([points, start, lr]);
    if (runCache.key !== key) { runCache.key = key; runCache.ws = [start.slice()]; runCache.losses = [loss(points, start)]; }
    const { ws, losses } = runCache;
    while (ws.length <= steps) { const w = step(points, ws[ws.length - 1], lr); ws.push(w); losses.push(loss(points, w)); }
    return { ws: ws.slice(0, steps + 1), losses: losses.slice(0, steps + 1) };
}

/** Where the boundary z = 0 crosses the unit square. */
export function boundaryHits(w) {
    const hits = [], add = (x, y) => { if (x >= -1e-12 && x <= 1 + 1e-12 && y >= -1e-12 && y <= 1 + 1e-12 && !hits.some(p => Math.hypot(p[0] - x, p[1] - y) < 1e-8)) hits.push([x, y]); };
    if (Math.abs(w[1]) > 1e-10) { add(0, -w[2] / w[1]); add(1, -(w[0] + w[2]) / w[1]); }
    if (Math.abs(w[0]) > 1e-10) { add(-w[2] / w[0], 0); add(-(w[1] + w[2]) / w[0], 1); }
    return hits;
}

// ---- the 3D scene ----

/**
 * Where a scene point lands, in pixels of the 560 × 400 reference canvas from its centre (before pan and scaling).
 * v is p in the probability view (the floor is p = 0.5) and z in the score view, on a fixed scale of ±extent.
 * depth grows away from the viewer.
 */
export function project(x, y, v, camera, probability, extent) {
    const a = (x - 0.5) * 1.7, b = (y - 0.5) * 1.7, h = probability ? (v - 0.5) * 1.5 : v / extent * 0.85;
    const horizontal = a * Math.cos(camera.yaw) - b * Math.sin(camera.yaw), depth = a * Math.sin(camera.yaw) + b * Math.cos(camera.yaw);
    return { x: horizontal * 180 * camera.zoom, y: (-depth * Math.sin(camera.pitch) - h * Math.cos(camera.pitch)) * 150 * camera.zoom,
             depth: depth * Math.cos(camera.pitch) - h * Math.sin(camera.pitch) };
}

/** A camera e of the way (0..1) from one to another; yaw turns the short way round, and e = 1 is exactly `to`. */
export function blendCamera(from, to, e) {
    if (e >= 1) return { ...to };
    const out = Object.fromEntries(Object.keys(to).map(k => [k, from[k] + (to[k] - from[k]) * e]));
    out.yaw = from.yaw + Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)) * e;
    return out;
}

// ---- state ----

export const DATASETS = { linear: 'Linearly separable', overlap: 'Overlapping', moons: 'Moons', xor: 'XOR', custom: 'Custom (add points)' };
export const VIEWS = { '2d': '2D boundary', score: '3D score', probability: '3D probability' };
export const CAMERAS = {
    orbit: { pitch: 0.55, tint: 0 },
    side: { pitch: Math.PI * 5 / 180, tint: 1 },
    top: { pitch: Math.PI * 85 / 180, tint: 0 },
};
export const MAX_POINTS = 200, W_MAX = 100;

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    dataset: 'linear', seed: 1, n: 20, points: null,          // points null: the seeded dataset
    w1: -2, w2: 2, b: 0,                                       // the starting weights
    lr: 0.5, limit: 200, iter: 0,
    view: 'probability', camera: 'orbit', yaw: -2.3562 /* -3π/4, rounded as stored */, pitch: 0.55, zoom: 1, pan: [0, 0], corner: [0, 0], extent: 8,
    shading: true, boundary: true, construction: true, sel: 0,
};

/**
 * The old page's URLStateManager params: control ids less -select / -slider. Its weights were the starting weights
 * of a new run, as here. Its data were random on every load, so selected-point can name a different point now.
 */
export const LEGACY_PARAMS = {
    'geometry-view': 'view', 'geometry-w1': 'w1', 'geometry-w2': 'w2', 'geometry-bias': 'b', 'show-construction': 'construction',
    'selected-point': 'sel', dataset: 'dataset', 'dataset-select': 'dataset', lr: 'lr', 'lr-slider': 'lr',
    'show-probability': 'shading', 'show-boundary': 'boundary',
};

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, x)); };
const r3 = v => Math.round(v * 1000) / 1000, r4 = v => Math.round(v * 1e4) / 1e4;
const wrap = a => { const t = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return t === -Math.PI ? Math.PI : t; };

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.dataset = DATASETS[out.dataset] ? out.dataset : D.dataset;
    out.seed = Math.max(1, Math.round(num(out.seed, 1, 1e9, D.seed)));
    out.n = Math.round(num(out.n, 10, 200, D.n) / 10) * 10;
    out.points = Array.isArray(out.points)
        ? out.points.filter(p => Array.isArray(p) && p.length === 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && (p[2] === 0 || p[2] === 1))
            .slice(0, MAX_POINTS).map(([x, y, c]) => [r3(Math.max(0, Math.min(1, x))), r3(Math.max(0, Math.min(1, y))), c])
        : null;
    if (out.dataset === 'custom' && !out.points) out.points = [];
    for (const k of ['w1', 'w2', 'b']) out[k] = r4(num(out[k], -W_MAX, W_MAX, D[k]));
    out.lr = Math.round(num(out.lr, 0.01, 2, D.lr) * 100) / 100;
    out.limit = Math.round(num(out.limit, 10, 5000, D.limit));
    out.iter = Math.round(num(out.iter, 0, out.limit, 0));
    out.view = VIEWS[out.view] ? out.view : D.view;
    out.camera = CAMERAS[out.camera] || out.camera === 'free' ? out.camera : D.camera;
    out.yaw = r4(wrap(num(out.yaw, -1e3, 1e3, D.yaw)));
    out.pitch = r4(num(out.pitch, -1.5, 1.5, D.pitch));
    out.zoom = r3(num(out.zoom, 0.4, 3, D.zoom));
    out.pan = Array.isArray(out.pan) && out.pan.length === 2 ? out.pan.map(v => r4(num(v, -1, 1, 0))) : [0, 0];
    out.corner = Array.isArray(out.corner) && out.corner.length === 2 ? out.corner.map(v => (Number(v) ? 1 : 0)) : [0, 0];
    out.extent = r3(num(out.extent, 1, 1000, D.extent));
    for (const k of ['shading', 'boundary', 'construction']) out[k] = out[k] !== false && out[k] !== 'false' && out[k] !== 0;
    const count = (out.points || generate(out.dataset, { n: out.n, seed: out.seed })).length;
    out.sel = Math.round(num(out.sel, 0, Math.max(0, count - 1), 0));
    return out;
}

export const pointsOf = s => s.points || generate(s.dataset, { n: s.n, seed: s.seed }).map(([x, y, c]) => [x, y, c ? 1 : 0]);

/** The camera a preset turns to: it looks along the weights, so the sigmoid's bend faces the viewer. */
export function cameraFor(name, s, w) {
    const yaw = Math.hypot(w[0], w[1]) > 1e-8 ? -Math.atan2(w[1], w[0]) : s.yaw;
    return { camera: name, yaw: r4(wrap(yaw)), pitch: r4(CAMERAS[name].pitch), corner: [Math.sin(yaw) > 0 ? 1 : 0, Math.cos(yaw) > 0 ? 1 : 0] };
}

export function derive(s) {
    const points = pointsOf(s), start = [s.w1, s.w2, s.b];
    const run = trajectory(points, start, s.lr, s.iter);
    const w = run.ws[s.iter], prev = s.iter ? run.ws[s.iter - 1] : null;
    return {
        points, w, run,
        loss: loss(points, w), accuracy: accuracy(points, w),
        update: prev ? { before: prev, after: w, gradient: prev.map((v, i) => (v - w[i]) / s.lr), lr: s.lr } : null,
    };
}
