/**
 * Cross-entropy loss: the model behind static/js/cross-entropy.js. No DOM, no fetch: the page hands over each recorded
 * training run (static/json/cross-entropy-*.json) with setData. A run holds 10 samples, each with the network's
 * predicted distribution at 11 snapshots during 25 epochs of training. Manual mode is a one-hot label and bars you drag.
 * Losses are in nats (natural log), as in the old page and in PyTorch.
 */

export const K = 10, EPS = 1e-15;
export const SNAPS = [0, 1, 2, 3, 4, 5, 7, 10, 15, 20, 25];   // the epoch of each snapshot, the same in every run
export const MODES = { mnist: 'MNIST', cifar10: 'CIFAR-10', text: 'Text', manual: 'Manual' };
export const DATA_PATHS = { mnist: 'static/json/cross-entropy-training.json', cifar10: 'static/json/cross-entropy-cifar10.json', text: 'static/json/cross-entropy-text.json' };
export const MANUAL_LABELS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const DATA = {};
/** Hand over a run once fetched. */
export function setData(mode, json) { DATA[mode] = json; cache.key = null; }
export const hasData = mode => mode === 'manual' || !!DATA[mode];
export const dataOf = mode => DATA[mode] || null;

// ---- the loss ----

export const oneHot = k => Array.from({ length: K }, (_, i) => (i === k ? 1 : 0));
export const crossEntropy = (y, p) => y.reduce((a, yi, i) => (yi > 0 ? a - yi * Math.log(Math.max(EPS, p[i])) : a), 0);
export const entropyNats = y => y.reduce((a, yi) => (yi > 0 ? a - yi * Math.log(yi) : a), 0);
export const argmax = v => v.reduce((b, x, i) => (x > v[b] ? i : b), 0);
/** The class the network would answer; null when the highest probability is shared (a uniform guess answers nothing). */
export const topGuess = p => { const m = Math.max(...p); return p.filter(x => m - x < 1e-9).length > 1 ? null : argmax(p); };
/** The top guess is right when the label gives it the most weight (with soft labels, any of the tied best). */
export const isCorrect = (y, p) => { const t = topGuess(p); return t !== null && y[t] === Math.max(...y); };

/** Drag one bar to v; the rest are rescaled to keep a distribution (shared evenly when they are all 0). */
export function setLinked(p, i, v) {
    v = Math.max(0, Math.min(1, v));
    const rest = p.reduce((a, x, j) => (j === i ? a : a + x), 0), n = p.length;
    return p.map((x, j) => (j === i ? v : rest > 0 ? x * (1 - v) / rest : (1 - v) / (n - 1)));
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    mode: 'mnist',
    sample: 0,      // which of the run's 10 samples
    snap: 0,        // which snapshot (SNAPS[snap] is its epoch)
    label: 0,       // manual: the true class
    p: null,        // manual: the predicted distribution once dragged; null is uniform
};

/** The old page's URLStateManager params: its epoch slider (a snapshot index) and speed. Its mode buttons were never saved. */
export const LEGACY_PARAMS = { 'epoch-slider': 'snap' };
export const DROP_PARAMS = ['playback-speed'];

/** v0 never wrote a ?state=. */
export function migrateState(s) { return s; }

const r4 = x => Math.round(x * 1e4) / 1e4;
const int = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, Math.round(x))); };

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.mode = MODES[out.mode] ? out.mode : D.mode;
    out.sample = int(out.sample, 0, 9, D.sample);
    out.snap = int(out.snap, 0, SNAPS.length - 1, D.snap);
    out.label = int(out.label, 0, K - 1, D.label);
    let p = Array.isArray(out.p) && out.p.length === K ? out.p.map(x => (x !== null && typeof x !== 'boolean' && Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0)) : null;
    const sum = p ? p.reduce((a, b) => a + b, 0) : 0;
    p = sum > 0 ? p.map(x => r4(x / sum)) : null;
    out.p = p && p.some(x => Math.abs(x - 0.1) > 5e-5) ? p : null;
    return out;
}

const uniform = () => Array(K).fill(1 / K);

/** One sample of a run at one snapshot: its label distribution y and the network's prediction p. */
function frame(run, sample, snap) {
    const S = run.samples[sample];
    return { y: S.expectedDistribution ? S.expectedDistribution.slice() : oneHot(S.trueLabel), p: S.snapshots[snap].predictions.slice() };
}

let cache = { key: null, value: null };
export function derive(s) {
    const key = JSON.stringify([s.mode, s.sample, s.snap, s.label, s.p, hasData(s.mode)]);
    if (cache.key === key) return cache.value;
    let value;
    if (!hasData(s.mode)) value = { loading: true, manual: false };
    else {
        const manual = s.mode === 'manual', run = manual ? null : DATA[s.mode];
        const { y, p } = manual ? { y: oneHot(s.label), p: s.p ? s.p.slice() : uniform() } : frame(run, s.sample, s.snap);
        const L = crossEntropy(y, p), Hy = entropyNats(y), top = topGuess(p);
        const terms = y.map((yi, i) => (yi > 0 ? -yi * Math.log(Math.max(EPS, p[i])) : 0));
        let curve = null;
        if (!manual) {   // the loss of this sample at each snapshot, the mean loss and the accuracy over the 10 samples
            curve = SNAPS.map((epoch, t) => {
                const f = frame(run, s.sample, t);
                let sum = 0, right = 0;
                run.samples.forEach((_, j) => { const g = frame(run, j, t); sum += crossEntropy(g.y, g.p); right += isCorrect(g.y, g.p) ? 1 : 0; });
                return { epoch, loss: crossEntropy(f.y, f.p), mean: sum / run.samples.length, acc: right / run.samples.length };
            });
        }
        const S = manual ? null : run.samples[s.sample];
        value = {
            loading: false, manual, y, p, L, Hy, kl: L - Hy, soft: y.filter(x => x > 0).length > 1, terms, top, correct: isCorrect(y, p),
            labels: manual ? MANUAL_LABELS : run.metadata.classLabels, epoch: manual ? null : SNAPS[s.snap], curve,
            samples: manual ? [] : run.samples.map(x => ({ label: x.trueLabel, image: x.imageBase64 || null, context: x.context ?? null, tokens: x.contextTokens || null })),
            sample: S ? { label: S.trueLabel, image: S.imageBase64 || null, context: S.context ?? null } : null,
            uniformLoss: Math.log(K),
        };
    }
    cache = { key, value };
    return value;
}
