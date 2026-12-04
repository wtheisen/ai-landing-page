/**
 * Linear transformation model: 2×2 matrix maths and the page's state. Pure: no DOM.
 * Tested in tests/linear-transform-model.test.cjs.
 *
 * A matrix is [[a, b], [c, d]]: it maps (x, y) to (a x + b y, c x + d y). The state keeps its entries as w00, w01,
 * w10, w11, the names the old page's inputs had, so its links' params map straight across.
 */
import { rng } from './lib/datasets.js';

export const PRESETS = {
    identity: { label: 'Identity', W: [[1, 0], [0, 1]] },
    rotate45: { label: 'Rotation 45°', W: [[0.7071, -0.7071], [0.7071, 0.7071]] },
    rotate90: { label: 'Rotation 90°', W: [[0, -1], [1, 0]] },
    scale2x: { label: 'Scale 2×', W: [[2, 0], [0, 2]] },
    scaleNonUni: { label: 'Scale non-uniform', W: [[2, 0], [0, 0.5]] },
    shearX: { label: 'Shear X', W: [[1, 0.5], [0, 1]] },
    shearY: { label: 'Shear Y', W: [[1, 0], [0.5, 1]] },
    reflectX: { label: 'Reflect X', W: [[1, 0], [0, -1]] },
    reflectY: { label: 'Reflect Y', W: [[-1, 0], [0, 1]] },
    reflectDiag: { label: 'Reflect across y = x', W: [[0, 1], [1, 0]] },
    projection: { label: 'Projection (singular)', W: [[1, 0], [0, 0]] },
};

export const RANGE = 3, ENTRY_MIN = -5, ENTRY_MAX = 5, MAX_CHAIN = 6;   // the plot shows −3 to 3; entries may go further
const EPS = 1e-9;
const r4 = v => Math.round(v * 1e4) / 1e4;

export const mul = (W, v) => [W[0][0] * v[0] + W[0][1] * v[1], W[1][0] * v[0] + W[1][1] * v[1]];
export const det = W => W[0][0] * W[1][1] - W[0][1] * W[1][0];
export const matmul = (A, B) => [
    [A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]],
    [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]],
];
export const lerp = (A, B, t) => A.map((row, i) => row.map((v, j) => v + (B[i][j] - v) * t));
export const I = () => [[1, 0], [0, 1]];

/** Eigenvalues: { real: true, values: [λ₁ ≥ λ₂] } or { real: false, re, im } for a complex pair re ± im·i. */
export function eigenvalues(W) {
    const tr = W[0][0] + W[1][1], disc = tr * tr - 4 * det(W);
    if (disc >= -EPS) { const s = Math.sqrt(Math.max(0, disc)); return { real: true, values: [(tr + s) / 2, (tr - s) / 2] }; }
    return { real: false, re: tr / 2, im: Math.sqrt(-disc) / 2 };
}

/**
 * Real eigenvectors, one per distinct direction: [{ lambda, v }], v a unit vector pointing right (or up).
 * { every: λ } when W = λI, where every direction is one.
 */
export function eigenvectors(W) {
    const e = eigenvalues(W);
    if (!e.real) return { vectors: [] };
    const out = [];
    for (const lambda of e.values) {
        // a nonzero row r of W − λI: the eigenvector is at right angles to it; the longer row is the more accurate
        const r1 = [W[0][0] - lambda, W[0][1]], r2 = [W[1][0], W[1][1] - lambda];
        const r = Math.hypot(...r1) >= Math.hypot(...r2) ? r1 : r2, n = Math.hypot(...r);
        if (n < 1e-7) return { vectors: [], every: lambda };
        let v = [-r[1] / n, r[0] / n];
        if (v[0] < -EPS || (Math.abs(v[0]) <= EPS && v[1] < 0)) v = [-v[0], -v[1]];
        v = v.map(x => (Math.abs(x) < 1e-12 ? 0 : x));
        if (!out.some(o => Math.abs(o.v[0] * v[0] + o.v[1] * v[1]) > 1 - 1e-7)) out.push({ lambda, v });
    }
    return { vectors: out };
}

/** Singular values, largest first: the semi-axes of the ellipse the unit circle becomes. */
export function singularValues(W) {
    const a = W[0][0], b = W[0][1], c = W[1][0], d = W[1][1];
    const p = a * a + b * b + c * c + d * d, q = det(W);
    const s = Math.sqrt(Math.max(0, p * p / 4 - q * q));
    return [Math.sqrt(Math.max(0, p / 2 + s)), Math.sqrt(Math.max(0, p / 2 - s))];
}

export function rank(W) {
    const sv = singularValues(W);
    return sv[0] < 1e-6 ? 0 : sv[1] < 1e-6 * Math.max(1, sv[0]) ? 1 : 2;
}

/** What kind of map W is. */
export function classify(W, eps = 1e-3) {
    const [[a, b], [c, d]] = W, D = det(W);
    const near = (x, y) => Math.abs(x - y) < eps;
    const orthogonal = near(a * a + c * c, 1) && near(b * b + d * d, 1) && near(a * b + c * d, 0);
    if (near(a, 1) && near(b, 0) && near(c, 0) && near(d, 1)) return 'Identity';
    if (Math.abs(D) < eps) return a === 0 && b === 0 && c === 0 && d === 0 ? 'Zero map' : 'Singular (rank 1)';
    if (orthogonal) return D > 0 ? 'Rotation' : 'Reflection';
    if (near(b, 0) && near(c, 0)) return near(a, d) ? (a < 0 ? 'Uniform scaling with a half turn' : 'Uniform scaling') : 'Non-uniform scaling';
    if (near(a, 1) && near(d, 1) && (near(b, 0) || near(c, 0))) return 'Shear';
    return D < 0 ? 'General (flips orientation)' : 'General';
}

export function matchPreset(W) {
    for (const [k, p] of Object.entries(PRESETS)) if (p.W.every((row, i) => row.every((v, j) => Math.abs(v - W[i][j]) < 1e-3))) return k;
    return 'custom';
}

/** Applying the chain's matrices in order, first to last: W_k ⋯ W₂ W₁. */
export function compose(list) {
    return list.reduce((acc, W) => matmul(W, acc), I());
}

/** Twelve points round the origin, at fixed radii (the old page drew new random radii on every load). */
export const DATA_POINTS = (() => {
    const R = rng(12);
    return Array.from({ length: 12 }, (_, i) => { const a = 2 * Math.PI * i / 12, r = 0.8 + 1.2 * R(); return [r4(r * Math.cos(a)), r4(r * Math.sin(a))]; });
})();

// ---- state ----

export const STATE_VERSION = 1;

export const STATE_DEFAULTS = {
    w00: 1, w01: 0, w10: 0, w11: 1, preset: 'identity',
    grid: true, basis: true, circle: true, eigen: false, data: false,
    speed: 5, chain: [], step: null,
};

/** The old page's URLStateManager params: its inputs' ids. Its preset select is not read, as the old page didn't. */
export const LEGACY_PARAMS = {
    w00: 'w00', w01: 'w01', w10: 'w10', w11: 'w11',
    'toggle-grid': 'grid', 'toggle-basis': 'basis', 'toggle-circle': 'circle', 'toggle-eigen': 'eigen', 'toggle-data': 'data',
    'speed-slider': 'speed',
};

export const matrixOf = s => [[s.w00, s.w01], [s.w10, s.w11]];
export const entriesOf = W => ({ w00: W[0][0], w01: W[0][1], w10: W[1][0], w11: W[1][1] });

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const entry = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? r4(Math.max(ENTRY_MIN, Math.min(ENTRY_MAX, Number(v)))) : null);

export function normalizeState(s) {
    const out = { ...s };
    for (const k of ['w00', 'w01', 'w10', 'w11']) { const v = entry(out[k]); out[k] = v === null ? STATE_DEFAULTS[k] : v; }
    out.preset = matchPreset(matrixOf(out));
    out.speed = Math.max(1, Math.min(10, Math.round(Number(out.speed)) || 5));
    out.chain = (Array.isArray(out.chain) ? out.chain : []).filter(m => Array.isArray(m) && m.length === 4 && m.every(v => entry(v) !== null))
        .slice(0, MAX_CHAIN).map(m => m.map(entry));
    out.step = Number.isInteger(out.step) && out.step >= 0 && out.step < out.chain.length ? out.step : null;
    return out;
}
