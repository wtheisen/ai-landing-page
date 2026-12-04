/**
 * Perceptron model: data, the learning rule, the training run as phase steps, and the page's state. Pure: no DOM.
 * Tested in tests/perceptron-model.test.cjs.
 *
 * Features live on [0, 10] (the old page's scale). Weights are w = [w₁, w₂, b]: z = b + w₁x₁ + w₂x₂, ŷ = 1 if z ≥ 0.
 * The state keeps the starting weights and which phase step is shown; the run is replayed from them (shuffles are
 * seeded), so a link or a mirror lands on the same step of the same run.
 */
import { generate, rng } from './lib/datasets.js';

export const SCALE = 10, MAX_POINTS = 200, W_MAX = 100;
export const PHASES = ['activation', 'prediction', 'update', 'redraw'];
export const DATASETS = { linear: 'Linear', moons: 'Moons', xor: 'XOR', blobs: 'Blobs', custom: 'Custom (add points)' };
export const NON_SEPARABLE = { moons: true, xor: true };
export const VIEWS = {
    '2d': '2D view', projection: '2D projection', '3d': '3D score', weights: '3D weights',
    'shared-box': '3D shared box', 'shared-score': '3D shared box · score',
};
export const MATH_VIEWS = { diagram: 'Picture', code: 'Pseudocode', matrix: 'Mat mul' };

const r3 = v => Math.round(v * 1000) / 1000, r4 = v => Math.round(v * 1e4) / 1e4;

/**
 * The seeded data on [0, 10]. Linear and Blobs are the old page's own (its linear classes sit 0.4 apart, so the
 * perceptron converges; the shared blobs have three classes); Moons and XOR are the shared sets.
 */
export function makePoints(dataset, n, seed) {
    const R = rng(seed), out = [], c01 = v => Math.max(0.02, Math.min(0.98, v)), push = (x, y, c) => out.push([r3(10 * c01(x)), r3(10 * c01(y)), c]);
    if (dataset === 'linear') {
        const jitter = () => (R() - 0.5) * 0.08;
        for (let i = 0; i < Math.floor(n / 2); i++) {
            const x0 = 0.1 + 0.8 * R(), y0 = x0 + jitter(); push(x0 + jitter(), y0 + jitter(), 1);
            const x1 = 0.48 + 0.42 * R(), y1 = x1 - 0.4 + jitter(); push(x1 + jitter(), y1 + jitter(), 0);
        }
        return out;
    }
    if (dataset === 'blobs') {
        const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
        for (const [cx, cy, c] of [[0.3, 0.7, 0], [0.7, 0.3, 1]]) for (let i = 0; i < Math.floor(n / 2); i++) push(cx + gauss() * 0.08, cy + gauss() * 0.08, c);
        return out;
    }
    return generate(dataset, { n, seed }).map(([x, y, c]) => [r3(x * SCALE), r3(y * SCALE), c ? 1 : 0]);
}

export const score = (w, x, y) => w[2] + w[0] * x + w[1] * y;
export const predict = (w, x, y) => (score(w, x, y) >= 0 ? 1 : 0);
export const misclassified = (points, w) => points.reduce((out, [x, y, c], i) => (predict(w, x, y) !== c ? (out.push(i), out) : out), []);

/** Where the boundary meets the plot square: the round (move) handle at its middle, the square (rotate) one further on. */
export function boundaryHandles(weights, bias) {
    const [wx, wy] = weights; if (wx * wx + wy * wy < 1e-10) return null;
    const hits = [], add = (x, y) => { if (x >= 0 && x <= SCALE && y >= 0 && y <= SCALE && !hits.some(p => Math.hypot(p.x - x, p.y - y) < 1e-8)) hits.push({ x, y }); };
    if (Math.abs(wy) > 1e-8) { add(0, -bias / wy); add(SCALE, (-bias - wx * SCALE) / wy); }
    if (Math.abs(wx) > 1e-8) { add(-bias / wx, 0); add((-bias - wy * SCALE) / wx, SCALE); }
    if (hits.length < 2) return null;
    const [a, b] = hits;
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rotate: { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 } };
}

/**
 * A starting boundary that crosses the data with five to ten mistakes, so training has something to fix: the old
 * page's "random" start, made deterministic. The normal follows the main data direction, so the line crosses it.
 */
export function teachingStart(points) {
    if (!points.length) return [0, 0, 0];
    const n = points.length, cx = points.reduce((s, p) => s + p[0], 0) / n, cy = points.reduce((s, p) => s + p[1], 0) / n;
    let xx = 0, xy = 0, yy = 0;
    for (const [x, y] of points) { const a = x - cx, b = y - cy; xx += a * a; xy += a * b; yy += b * b; }
    const principal = 0.5 * Math.atan2(2 * xy, xx - yy);
    const lower = Math.min(5, Math.floor(n / 2)), upper = Math.min(10, Math.ceil(n / 2));
    let best = null;
    for (let turn = -6; turn <= 6; turn++) {
        const angle = principal + turn * Math.PI / 36, normal = [Math.cos(angle), Math.sin(angle)];
        const proj = points.map(p => normal[0] * p[0] + normal[1] * p[1]).sort((a, b) => a - b);
        const mid = normal[0] * cx + normal[1] * cy;
        const cuts = [mid, ...proj.slice(0, -1).map((v, i) => (v + proj[i + 1]) / 2)];
        for (const cut of cuts) for (const sign of [-1, 1]) {
            const mistakes = points.filter(p => Number(sign * (normal[0] * p[0] + normal[1] * p[1] - cut) >= 0) !== p[2]).length;
            const cost = Math.max(lower - mistakes, 0, mistakes - upper) * 1000 + Math.abs(cut - mid) + Math.abs(turn) * 0.15;
            if (!best || cost < best.cost) best = { cost, w: [normal[0] * sign, normal[1] * sign, -cut * sign] };
        }
    }
    return best.w.map(r4);
}

/** The order of one epoch's samples: seeded, so a replay shuffles the same way. */
export function epochOrder(n, seed, epoch, shuffle) {
    const order = [...Array(n).keys()];
    if (!shuffle) return order;
    const R = rng((Math.imul(seed, 2654435761) + epoch * 40503) >>> 0);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    return order;
}

/**
 * The run: one record per sample visited, until an epoch makes no mistakes or the epoch limit. Each record shows as
 * four phase steps (activation, prediction, update, redraw). Cached on its inputs.
 */
let runCache = { key: null, run: null };
export function train(points, start, lr, epochs, shuffle, seed) {
    const key = JSON.stringify([points, start, lr, epochs, shuffle, seed]);
    if (runCache.key === key) return runCache.run;
    const samples = [], summaries = [];
    let w = start.slice();
    for (let epoch = 1; epoch <= epochs && points.length; epoch++) {
        const order = epochOrder(points.length, seed, epoch, shuffle);
        let mistakes = 0;
        order.forEach((pi, k) => {
            const [x, y, c] = points[pi], z = score(w, x, y), predicted = z >= 0 ? 1 : 0, error = c - predicted;
            const delta = [lr * error * x, lr * error * y, lr * error], before = w;
            if (error) { mistakes++; w = w.map((v, i) => v + delta[i]); }
            samples.push({ epoch, index: k + 1, total: points.length, point: pi, before, after: w, z, predicted, target: c, error, delta, mistakes });
        });
        summaries.push({ epoch, mistakes, last: samples.length * 4 - 1 });
        if (!mistakes) break;
    }
    const run = { samples, summaries, steps: samples.length * 4, converged: !!summaries.length && summaries[summaries.length - 1].mistakes === 0 };
    runCache = { key, run };
    return run;
}

/** Phase step k of the run (null before training): the sample's record, its phase, and the weights shown then. */
export function stepAt(run, k) {
    if (k < 0 || k >= run.steps) return null;
    const sample = run.samples[k >> 2], phase = PHASES[k & 3];
    return { ...sample, k, phase, weights: (k & 3) < 2 ? sample.before : sample.after };
}

/**
 * Where "Next" lands: the next mistake (paused at its prediction), the end of the next sample, or the end of this
 * epoch (then the next). Past the last one, the end of the run.
 */
export function nextStep(run, k, kind) {
    if (kind === 'phase') return Math.min(run.steps - 1, k + 1);
    const epoch = stepAt(run, k)?.epoch || 1;
    for (let i = k + 1; i < run.steps; i++) {
        const s = stepAt(run, i);
        if ((kind === 'sample' && s.phase === 'redraw')
            || (kind === 'mistake' && s.phase === 'prediction' && s.error)
            || (kind === 'epoch' && s.phase === 'redraw' && s.index === s.total && (s.epoch === epoch || s.epoch === epoch + 1))) return i;
    }
    return run.steps - 1;
}

// ---- the 3D cameras ----

/** Each 3D view's own camera, and the old page's presets (Side also turns the shared score box on its side). */
export function cameraFor(view, preset) {
    if (preset === 'side') return { yaw: -0.45, pitch: Math.PI / 36, zoom: 2.5, pan: [0, 0] };
    if (preset === 'top') return { yaw: -0.15, pitch: Math.PI / 3, zoom: 1, pan: [0, 0] };
    return view === '3d' || view === 'weights' ? { yaw: Math.PI / 4, pitch: 0.48, zoom: 1, pan: [0, 0] } : { yaw: -0.45, pitch: 0.5, zoom: 1, pan: [0, 0] };
}

/** The camera drawn: the turned one if any, else the view's or the preset's, with the side preset's extras. */
export function fullCamera(s) {
    const c = s.cam || cameraFor(s.view, s.camera), side = s.camera === 'side';
    return { yaw: c.yaw, pitch: c.pitch, zoom: c.zoom, panX: c.pan[0], panY: c.pan[1],
             targetX: side ? 0 : 5, targetY: side ? 0 : 5, sideBlend: side ? 1 : 0, roll: side ? Math.PI / 2 : 0 };
}

/** A camera e of the way (0..1) from one to another; yaw turns the short way round, and e = 1 is exactly `to`. */
export function blendCamera(from, to, e) {
    if (e >= 1) return { ...to };
    const out = Object.fromEntries(Object.keys(to).map(k => [k, from[k] + (to[k] - from[k]) * e]));
    out.yaw = from.yaw + Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)) * e;
    return out;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    dataset: 'linear', seed: 1, n: 20, points: null,            // points null: the seeded dataset
    init: 'random', start: null,                                 // start [w₁, w₂, b] once the weights were set by hand
    lr: 0.005, epochs: 50, shuffle: true, step: -1,              // step -1: before training
    view: '2d', construction: false, camera: 'orbit', cam: null, // cam {yaw, pitch, zoom, pan} once turned
    boundary: true, vector: false, margin: false, components: false, direct: false,
    sel: -1, mathView: 'diagram',                                // sel -1: follow the training step's point
};

/**
 * The old page's URLStateManager params (control ids less -select / -slider / -toggle). Its data were random on every
 * load and its weight boxes held whatever the run had reached, so weight-x / -y / -bias are dropped: they belonged
 * to points that no longer exist. Its epoch stepper was a text input, never saved.
 */
export const LEGACY_PARAMS = {
    dataset: 'dataset', 'dataset-select': 'dataset', 'pc-dimension': 'view', 'pc-view': 'mathView', 'pc-view-select': 'mathView',
    init: 'init', 'init-select': 'init', lr: 'lr', 'lr-slider': 'lr', shuffle: 'shuffle', 'shuffle-toggle': 'shuffle',
    'show-boundary': 'boundary', 'show-vector': 'vector', 'show-components': 'components', 'show-projection': 'direct',
    'show-margin': 'margin', 'pc-camera-view': 'camera',
};
export const DROP_PARAMS = ['weight-x', 'weight-y', 'weight-bias', 'edit-mode', 'teaching-step'];

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, x)); };
const bool = (v, d) => (v === undefined || v === null ? d : v !== false && v !== 'false' && v !== 0 && v !== '0');
const wrap = a => { const t = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return t === -Math.PI ? Math.PI : t; };

export const pointsOf = s => s.points || makePoints(s.dataset, s.n, s.seed);
export const startOf = (s, points = pointsOf(s)) => s.start || (s.init === 'zero' ? [0, 0, 0] : teachingStart(points));
export const runOf = (s, points = pointsOf(s)) => train(points, startOf(s, points), s.lr, s.epochs, s.shuffle, s.seed);

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.dataset = DATASETS[out.dataset] ? out.dataset : D.dataset;
    out.seed = Math.max(1, Math.round(num(out.seed, 1, 1e9, D.seed)));
    out.n = Math.round(num(out.n, 8, 200, D.n) / 4) * 4;
    out.points = Array.isArray(out.points)
        ? out.points.filter(p => Array.isArray(p) && p.length === 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && (p[2] === 0 || p[2] === 1))
            .slice(0, MAX_POINTS).map(([x, y, c]) => [r3(Math.max(0, Math.min(SCALE, x))), r3(Math.max(0, Math.min(SCALE, y))), c])
        : null;
    if (out.dataset === 'custom' && !out.points) out.points = [];
    out.init = out.init === 'zero' ? 'zero' : 'random';
    out.start = Array.isArray(out.start) && out.start.length === 3 && out.start.every(v => Number.isFinite(Number(v)) && v !== null && v !== '')
        ? out.start.map(v => r4(num(v, -W_MAX, W_MAX, 0))) : null;
    out.lr = r3(num(out.lr, 0.001, 1, D.lr));
    out.epochs = Math.round(num(out.epochs, 1, 50, D.epochs));
    out.shuffle = bool(out.shuffle, D.shuffle);
    if (out.view === 'construction') { out.view = '3d'; out.construction = true; }    // the old page's own view
    out.view = VIEWS[out.view] ? out.view : D.view;
    out.construction = bool(out.construction, false);
    out.camera = ['orbit', 'side', 'top'].includes(out.camera) ? out.camera : D.camera;
    const c = out.cam;
    out.cam = c && typeof c === 'object' && Number.isFinite(Number(c.yaw)) && Number.isFinite(Number(c.pitch))
        ? { yaw: r4(wrap(Number(c.yaw))), pitch: r4(num(c.pitch, -1.5, 1.5, 0.5)), zoom: r3(num(c.zoom, 0.3, 5, 1)),
            pan: Array.isArray(c.pan) && c.pan.length === 2 ? c.pan.map(v => Math.round(num(v, -600, 600, 0) * 10) / 10) : [0, 0] }
        : null;
    for (const k of ['boundary', 'vector', 'margin', 'components', 'direct']) out[k] = bool(out[k], D[k]);
    out.mathView = MATH_VIEWS[out.mathView] ? out.mathView : D.mathView;
    const points = pointsOf(out);
    out.step = Math.round(num(out.step, -1, runOf(out, points).steps - 1, -1));
    out.sel = Math.round(num(out.sel, -1, points.length - 1, -1));
    return out;
}

/** Everything the views draw from one state. */
export function derive(s) {
    const points = pointsOf(s), start = startOf(s, points), run = runOf(s, points);
    const step = stepAt(run, s.step), w = step ? step.weights : start;
    const wrong = misclassified(points, w);
    const focus = points.length ? (s.sel >= 0 ? s.sel : step ? step.point : 0) : -1;
    const inspecting = s.sel >= 0 || !step;
    let teach = null;
    if (focus >= 0) {
        const [x, y, target] = points[focus], before = inspecting ? w : step.before;
        const z = score(before, x, y), predicted = z >= 0 ? 1 : 0, error = target - predicted;
        teach = { point: focus, x, y, target, before, z, predicted, error, lr: s.lr,
                  delta: [s.lr * error * x, s.lr * error * y, s.lr * error], phase: inspecting ? 'inspect' : step.phase, inspecting };
    }
    return {
        points, start, run, step, w, wrong, accuracy: points.length ? 1 - wrong.length / points.length : 0,
        focus, teach, history: run.summaries.filter(e => e.last <= s.step),
        finished: run.steps > 0 && s.step === run.steps - 1,
    };
}
