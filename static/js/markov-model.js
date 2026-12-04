/**
 * Markov chains and hidden Markov models for the markov page: the preset models, a seeded sample (so a link or a
 * mirror shows the same sequence), Viterbi with its trellis, and the state. Pure: tested in tests/markov-model.test.cjs
 * and tests/markov-saved-states.test.cjs.
 */
import { rng } from './lib/datasets.js';

export const MIN_LEN = 5, MAX_LEN = 20;

export const MODELS = {
    weather: {
        label: 'Weather (Sunny / Rainy / Cloudy)',
        states: ['Sunny', 'Rainy', 'Cloudy'], initial: [0.5, 0.3, 0.2],
        transitions: [[0.6, 0.2, 0.2], [0.1, 0.5, 0.4], [0.3, 0.3, 0.4]],
        emissions: ['Hot', 'Cold', 'Mild'],
        emissionMatrix: [[0.6, 0.1, 0.3], [0.1, 0.7, 0.2], [0.3, 0.2, 0.5]],
    },
    text: {
        label: 'Text (parts of speech)',
        states: ['Noun', 'Verb', 'Adj'], initial: [0.5, 0.2, 0.3],
        transitions: [[0.1, 0.6, 0.3], [0.5, 0.1, 0.4], [0.6, 0.3, 0.1]],
        emissions: ['the', 'runs', 'big', 'cat', 'is'],
        emissionMatrix: [[0.3, 0, 0, 0.5, 0.2], [0, 0.5, 0, 0, 0.5], [0.1, 0, 0.6, 0, 0.3]],
    },
    custom: {
        label: 'Custom (three states)',
        states: ['A', 'B', 'C'], initial: [0.34, 0.33, 0.33],
        transitions: [[0.5, 0.3, 0.2], [0.2, 0.5, 0.3], [0.3, 0.2, 0.5]],
        emissions: ['X', 'Y', 'Z'],
        emissionMatrix: [[0.7, 0.2, 0.1], [0.1, 0.7, 0.2], [0.2, 0.1, 0.7]],
    },
};
export const MODES = { mc: 'Markov chain', hmm: 'Hidden Markov model' };

const r4 = v => Math.round(v * 1e4) / 1e4;

/** Index drawn from a distribution with a uniform u in [0, 1). */
export function draw(probs, u) {
    let c = 0;
    for (let i = 0; i < probs.length; i++) { c += probs[i]; if (u < c) return i; }
    return probs.length - 1;
}

/**
 * Set one transition and keep the row a distribution: the edited entry takes the value typed, and the others are
 * scaled to share what is left (evenly, if they were all 0). The old page set the value and then renormalized the
 * whole row, so a typed 0.9 could show as 0.69.
 */
export function setTransition(A, from, to, value) {
    const v = Math.max(0, Math.min(1, value)), row = A[from], rest = row.reduce((s, p, j) => (j === to ? s : s + p), 0);
    const next = row.map((p, j) => (j === to ? v : rest > 0 ? p / rest * (1 - v) : (1 - v) / (row.length - 1)));
    return A.map((r, i) => (i === from ? next.map(r4) : r.slice()));
}

/** A seeded sample: the hidden (or chain) states and, for an HMM, what each emitted. */
export function sample(model, A, len, seed) {
    const R = rng(seed), states = [], observed = [];
    for (let t = 0; t < len; t++) {
        states.push(draw(t ? A[states[t - 1]] : model.initial, R()));
        observed.push(draw(model.emissionMatrix[states[t]], R()));
    }
    return { states, observed };
}

/** P(s₀) Π A[sₜ₋₁][sₜ] over the first n states. */
export function pathProbability(model, A, states, n = states.length) {
    if (!n) return 0;
    let p = model.initial[states[0]];
    for (let t = 1; t < n; t++) p *= A[states[t - 1]][states[t]];
    return p;
}

/** The joint P(states, observed) of an HMM path, over the first n steps. */
export function jointProbability(model, A, states, observed, n = states.length) {
    let p = pathProbability(model, A, states, n);
    for (let t = 0; t < n; t++) p *= model.emissionMatrix[states[t]][observed[t]];
    return n ? p : 0;
}

/** Viterbi: V[t][j], the back-pointers, the best path and its probability. Ties keep the lower index. */
export function viterbi(model, A, observed) {
    const N = model.states.length, T = observed.length, B = model.emissionMatrix;
    if (!T) return { V: [], ptr: [], path: [], probability: 0 };
    const V = [model.initial.map((p, j) => p * B[j][observed[0]])], ptr = [model.initial.map(() => -1)];
    for (let t = 1; t < T; t++) {
        V.push([]); ptr.push([]);
        for (let j = 0; j < N; j++) {
            let best = -1, arg = 0;
            for (let i = 0; i < N; i++) { const v = V[t - 1][i] * A[i][j]; if (v > best) { best = v; arg = i; } }
            V[t][j] = best * B[j][observed[t]]; ptr[t][j] = arg;
        }
    }
    let last = 0;
    for (let j = 1; j < N; j++) if (V[T - 1][j] > V[T - 1][last]) last = j;
    const path = Array(T); path[T - 1] = last;
    for (let t = T - 2; t >= 0; t--) path[t] = ptr[t + 1][path[t + 1]];
    return { V, ptr, path, probability: V[T - 1][last] };
}

/** Forward: the total probability of the observations, summed over every hidden path. */
export function forward(model, A, observed) {
    const N = model.states.length, B = model.emissionMatrix;
    if (!observed.length) return 0;
    let a = model.initial.map((p, j) => p * B[j][observed[0]]);
    for (let t = 1; t < observed.length; t++) a = Array.from({ length: N }, (_, j) => a.reduce((s, v, i) => s + v * A[i][j], 0) * B[j][observed[t]]);
    return a.reduce((s, v) => s + v, 0);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    model: 'weather', mode: 'mc', len: 10, seed: 1,
    A: null,             // the transition matrix once an arrow was edited; null: the preset's
    step: -1,            // the step shown; −1 before Generate (no sequence yet)
    viterbi: false,      // HMM: Viterbi's path shown
};

/** The old page's URLStateManager params (control ids less -select / -slider). Its length was a span, never saved. */
export const LEGACY_PARAMS = { model: 'model', 'model-select': 'model', mode: 'mode', 'mode-select': 'mode' };
export const DROP_PARAMS = ['speed', 'speed-slider'];

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, x)); };
const bool = (v, d) => (v === undefined || v === null ? d : v !== false && v !== 'false' && v !== 0 && v !== '0');

export const matrixOf = s => s.A || MODELS[s.model].transitions;

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.model = MODELS[out.model] ? out.model : D.model;
    out.mode = MODES[out.mode] ? out.mode : D.mode;
    out.len = Math.round(num(out.len, MIN_LEN, MAX_LEN, D.len));
    out.seed = Math.round(num(out.seed, 1, 1e9, D.seed));
    const n = MODELS[out.model].states.length;
    out.A = Array.isArray(out.A) && out.A.length === n && out.A.every(r => Array.isArray(r) && r.length === n && r.every(p => Number.isFinite(p) && p >= 0))
        ? out.A.map(r => { const t = r.reduce((a, b) => a + b, 0); return t > 0 ? r.map(p => r4(p / t)) : r.map(() => r4(1 / n)); }) : null;
    out.step = Math.round(num(out.step, -1, out.len - 1, -1));
    out.viterbi = out.mode === 'hmm' && out.step >= 0 && bool(out.viterbi, D.viterbi);
    return out;
}

/** Everything the views draw from one state. */
export function derive(s) {
    const model = MODELS[s.model], A = matrixOf(s), hmm = s.mode === 'hmm';
    const seq = s.step >= 0 ? sample(model, A, s.len, s.seed) : null;
    const shown = seq ? s.step + 1 : 0, cur = seq ? seq.states[s.step] : -1;
    const vit = seq && hmm && s.viterbi ? viterbi(model, A, seq.observed) : null;
    return {
        model, A, hmm, seq, shown, current: cur,
        previous: seq && s.step > 0 ? seq.states[s.step - 1] : -1,
        visited: seq ? new Set(seq.states.slice(0, shown)) : new Set(),
        pathP: seq ? pathProbability(model, A, seq.states, shown) : null,
        jointP: seq && hmm ? jointProbability(model, A, seq.states, seq.observed, shown) : null,
        evidenceP: seq && hmm ? forward(model, A, seq.observed) : null,
        vit, matches: vit ? vit.path.filter((j, t) => j === seq.states[t]).length : null,
        finished: !!seq && s.step === s.len - 1,
    };
}
