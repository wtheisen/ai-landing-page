/**
 * Naive Bayes model: the discrete (spam / ham words) and continuous (2-D points, a density per feature and class)
 * classifiers, and the page's state. Pure: no DOM. Tested in tests/naive-bayes-model.test.cjs.
 *
 * Everything is computed in log space. A likelihood of 0 is a log of −∞, never a NaN: with α = 0 a word a class never
 * used rules that class out, and when every class is ruled out the result says so (`none: true`) instead of 0 % / 0 %.
 */
import { DATASETS, generate, rng } from './lib/datasets.js';

// ---------------------------------------------------------------- shared

/** log Σ exp(xᵢ), with −∞ terms allowed (all −∞ gives −∞). */
export function logSumExp(xs) {
    const m = Math.max(...xs);
    if (m === -Infinity) return -Infinity;
    return m + Math.log(xs.reduce((s, x) => s + Math.exp(x - m), 0));
}

/** Posteriors from log scores: { probs, predicted, none }. none: every class scored −∞ (probability 0). */
export function posteriors(logScores) {
    const Z = logSumExp(logScores);
    if (Z === -Infinity) return { probs: logScores.map(() => null), predicted: null, none: true };
    const probs = logScores.map(x => Math.exp(x - Z));
    let predicted = 0;
    probs.forEach((p, k) => { if (p > probs[predicted]) predicted = k; });
    return { probs, predicted, none: false };
}

// ---------------------------------------------------------------- discrete: words

export const TEXT_CLASSES = ['spam', 'ham'];

export const DEFAULT_TRAINING = [
    ['spam', 'Win a free iPhone now click here'],
    ['spam', 'Congratulations you won a million dollars'],
    ['spam', 'Free money no credit check required'],
    ['spam', 'Buy cheap pills online discount pharmacy'],
    ['spam', 'You have been selected for a cash prize'],
    ['spam', 'Claim your free reward today limited offer'],
    ['spam', 'Make money fast work from home opportunity'],
    ['spam', 'Urgent act now to claim your prize winner'],
    ['spam', 'Get rich quick guaranteed income easy money'],
    ['spam', 'Special promotion buy one get one free deal'],
    ['spam', 'Exclusive offer just for you free gift card'],
    ['spam', 'Click here to win big cash prize now'],
    ['ham', 'Hey are you coming to the meeting tomorrow'],
    ['ham', 'Can you pick up groceries on your way home'],
    ['ham', 'The project deadline has been moved to Friday'],
    ['ham', 'Let me know when you are available to talk'],
    ['ham', 'Thanks for sending the report it looks good'],
    ['ham', 'Are we still on for lunch today at noon'],
    ['ham', 'I will be working from home tomorrow morning'],
    ['ham', 'Please review the attached document and reply'],
    ['ham', 'See you at the conference next week'],
    ['ham', 'Happy birthday hope you have a great day'],
    ['ham', 'Can we reschedule our appointment to next week'],
    ['ham', 'The team meeting is at three this afternoon'],
];

export const tokenize = text => String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean);

/** Count documents and words per class. */
export function trainText(data) {
    const docs = { spam: 0, ham: 0 }, words = { spam: {}, ham: {} }, total = { spam: 0, ham: 0 }, vocab = new Set();
    for (const [label, text] of data) {
        if (!(label in docs)) continue;
        docs[label]++;
        for (const w of tokenize(text)) { vocab.add(w); words[label][w] = (words[label][w] || 0) + 1; total[label]++; }
    }
    return { docs, words, total, vocab, n: docs.spam + docs.ham };
}

/** P(w | class) with add-α smoothing. A class with no words and α = 0 gives 0 (not 0/0). */
export function wordProb(m, w, label, alpha) {
    const count = m.words[label][w] || 0, denom = m.total[label] + alpha * m.vocab.size;
    return denom > 0 ? (count + alpha) / denom : 0;
}

export const prior = (m, label) => (m.n ? m.docs[label] / m.n : 0);

/**
 * Classify a message: per-class log scores, posteriors, and each word's numbers.
 * null when there is nothing to classify (no words, or no training messages).
 */
export function classifyText(m, text, alpha) {
    const words = tokenize(text);
    if (!words.length || !m.n) return null;
    const details = words.map(word => {
        const p = TEXT_CLASSES.map(c => wordProb(m, word, c, alpha));
        const count = TEXT_CLASSES.map(c => m.words[c][word] || 0);
        const [ls, lh] = p.map(Math.log);
        const logLR = ls === -Infinity && lh === -Infinity ? null : ls - lh;   // null: neither class can produce it
        return { word, pSpam: p[0], pHam: p[1], countSpam: count[0], countHam: count[1], logLR, inVocab: m.vocab.has(word) };
    });
    const logPriors = TEXT_CLASSES.map(c => Math.log(prior(m, c)));
    const logScores = TEXT_CLASSES.map((c, k) => logPriors[k] + details.reduce((s, d) => s + Math.log(k ? d.pHam : d.pSpam), 0));
    const post = posteriors(logScores);
    return { words, details, logPriors, logScores, ...post, label: post.predicted === null ? null : TEXT_CLASSES[post.predicted] };
}

// ---------------------------------------------------------------- continuous: points

export const DISTS = {
    gaussian: { label: 'Gaussian', params: ['μ (mean)', 'σ (std)'] },
    kde: { label: 'KDE', params: ['h (bandwidth)', 'n (points)'] },
    laplace: { label: 'Laplace', params: ['μ (median)', 'b (scale)'] },
    exponential: { label: 'Exponential', params: ['λ (rate)'] },
};

const mean = v => v.reduce((s, x) => s + x, 0) / v.length;
const LOG_2PI = Math.log(2 * Math.PI);

/** Fit one feature's values for a distribution. */
export function fitDist(dist, values) {
    const n = values.length;
    if (dist === 'kde') {
        const mu = mean(values), sd = Math.sqrt(mean(values.map(x => (x - mu) ** 2)));
        return { h: Math.max(1.06 * sd * Math.pow(n, -0.2), 1e-3), data: values.slice(), n };   // Silverman's rule
    }
    if (dist === 'laplace') {
        const s = values.slice().sort((a, b) => a - b);
        const mu = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
        return { mu, b: Math.max(mean(s.map(x => Math.abs(x - mu))), 1e-3) };
    }
    if (dist === 'exponential') return { lambda: 1 / Math.max(mean(values), 1e-3) };
    const mu = mean(values);
    return { mu, variance: Math.max(mean(values.map(x => (x - mu) ** 2)), 1e-6) };
}

/** log density of x under fitted params (−∞ where the density is 0: an exponential left of 0). */
export function logPdf(dist, x, p) {
    if (dist === 'kde') {
        const terms = p.data.map(xi => -0.5 * ((x - xi) / p.h) ** 2);
        return logSumExp(terms) - Math.log(p.n * p.h) - 0.5 * LOG_2PI;
    }
    if (dist === 'laplace') return -Math.abs(x - p.mu) / p.b - Math.log(2 * p.b);
    if (dist === 'exponential') return x < 0 ? -Infinity : Math.log(p.lambda) - p.lambda * x;
    return -((x - p.mu) ** 2) / (2 * p.variance) - 0.5 * (LOG_2PI + Math.log(p.variance));
}

/** The numbers the fit table shows for a feature's params, in DISTS[dist].params order. */
export function paramValues(dist, p) {
    if (dist === 'kde') return [p.h, p.n];
    if (dist === 'laplace') return [p.mu, p.b];
    if (dist === 'exponential') return [p.lambda];
    return [p.mu, Math.sqrt(p.variance)];
}

/** Fit priors and per-feature densities for every class present in the points [[x, y, cls], ...]. */
export function fitPoints(points, dist) {
    const K = points.reduce((m, p) => Math.max(m, p[2] + 1), 0);
    const classes = [];
    for (let k = 0; k < K; k++) {
        const pts = points.filter(p => p[2] === k);
        if (!pts.length) continue;
        classes.push({ k, n: pts.length, prior: pts.length / points.length, params: [0, 1].map(f => fitDist(dist, pts.map(p => p[f]))) });
    }
    return { dist, classes };
}

/** Classify a point: per class the log prior, the two log densities and the log score; then the posteriors. */
export function classifyPoint(model, q) {
    const rows = model.classes.map(c => {
        const lp = [0, 1].map(f => logPdf(model.dist, q[f], c.params[f]));
        return { k: c.k, logPrior: Math.log(c.prior), logPdf: lp, logScore: Math.log(c.prior) + lp[0] + lp[1] };
    });
    const post = posteriors(rows.map(r => r.logScore));
    return { rows, ...post, predictedClass: post.predicted === null ? null : rows[post.predicted].k };
}

/**
 * The predicted class on a G × G grid over [lo, hi]², row 0 at the bottom. Naive Bayes makes this cheap: each
 * feature's density depends on that feature alone, so it is computed once per column and once per row.
 * -1 where every class gives density 0.
 */
export function regionGrid(model, G, lo, hi) {
    const at = i => lo + (hi - lo) * (i + 0.5) / G;
    const colL = model.classes.map(c => Array.from({ length: G }, (_, i) => logPdf(model.dist, at(i), c.params[0])));
    const rowL = model.classes.map(c => Array.from({ length: G }, (_, j) => logPdf(model.dist, at(j), c.params[1])));
    const out = new Int8Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
        let best = -1, bestS = -Infinity;
        model.classes.forEach((c, m) => { const s = Math.log(c.prior) + colL[m][i] + rowL[m][j]; if (s > bestS) { bestS = s; best = c.k; } });
        out[j * G + i] = best;
    }
    return out;
}

export const POINT_DATASETS = ['moons', 'circles', 'blobs', 'linear', 'xor', 'spiral', 'overlap', 'blobs5'];
export const RANGE = [-0.05, 1.05];          // the plot's extent on both axes; the data lie in [0.02, 0.98]

/**
 * The page's points: the shared seeded dataset, or, with ratio r > 1, class 0 kept r times as often as each other
 * class (a seeded subsample of a larger draw, so the shapes stay whole).
 */
export function makePoints(dataset, n, seed, ratio) {
    if (ratio <= 1) return generate(dataset, { n, seed });
    const K = DATASETS[dataset].classes;
    const big = generate(dataset, { n: n * ratio, seed });
    const R = rng(seed * 7919 + 11);
    const order = big.map((p, i) => [R(), i]).sort((a, b) => a[0] - b[0]).map(x => big[x[1]]);
    const want = k => Math.round(n * (k === 0 ? ratio : 1) / (ratio + K - 1));
    const kept = {}, out = [];
    for (const p of order) { kept[p[2]] = (kept[p[2]] || 0) + 1; if (kept[p[2]] <= want(p[2])) out.push(p); }
    return out;
}

// ---------------------------------------------------------------- state

export const STATE_VERSION = 1;
export const MAX_TRAIN = 200, MAX_TEXT = 300, MAX_MESSAGE = 500;
export const SORTS = ['word', 'pSpam', 'pHam', 'ratio'];

export const STATE_DEFAULTS = {
    mode: 'continuous',                                  // the old page opened in this mode
    message: 'Claim your free prize now',
    alpha: 1, logs: false, train: null,                 // train null: DEFAULT_TRAINING
    sort: 'ratio', asc: false,
    dataset: 'moons', seed: 1, n: 100, ratio: 1, dist: 'gaussian', regions: true,
    query: [0.5, 0.5], focus: null,
};

/**
 * The old page's URLStateManager params: control ids less -select / -slider (alpha, gnb-dataset, ...), and the full
 * ids in case a hand-written link used them. Its noise slider has no counterpart (the shared datasets fix their
 * noise) and its add-example class was not state: both are dropped from the address.
 */
export const LEGACY_PARAMS = {
    alpha: 'alpha', 'alpha-slider': 'alpha', 'show-log-probs': 'logs',
    'gnb-dataset': 'dataset', 'gnb-dataset-select': 'dataset', 'gnb-dist': 'dist', 'gnb-dist-select': 'dist',
    'gnb-samples': 'n', 'gnb-samples-slider': 'n',
};
export const DROP_PARAMS = ['gnb-noise', 'gnb-noise-slider', 'new-training-class', 'new-training-class-select'];

/** The old page's datasets that the shared set lacks, as a dataset and a class ratio. */
const OLD_DATASETS = { blobs4: ['blobs5', 1], 'imbal-moons': ['moons', 3], 'imbal-blobs': ['blobs', 4], 'imbal-linear': ['linear', 4] };

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, x)); };
const str = (v, max) => String(v ?? '').slice(0, max);

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.mode = out.mode === 'discrete' ? 'discrete' : 'continuous';
    out.message = typeof out.message === 'string' ? out.message.slice(0, MAX_MESSAGE) : D.message;
    out.alpha = Math.round(num(out.alpha, 0, 2, D.alpha) * 10) / 10;
    out.logs = !!out.logs && out.logs !== 'false';
    out.train = Array.isArray(out.train)
        ? out.train.filter(e => Array.isArray(e) && TEXT_CLASSES.includes(e[0]) && typeof e[1] === 'string' && e[1].trim())
            .slice(0, MAX_TRAIN).map(([l, t]) => [l, str(t, MAX_TEXT)])
        : null;
    out.sort = SORTS.includes(out.sort) ? out.sort : D.sort;
    out.asc = !!out.asc;
    if (OLD_DATASETS[out.dataset]) { const [ds, r] = OLD_DATASETS[out.dataset]; out.dataset = ds; if (!s.ratio || s.ratio === D.ratio) out.ratio = r; }
    if (!POINT_DATASETS.includes(out.dataset)) out.dataset = D.dataset;
    out.seed = Math.max(1, Math.round(num(out.seed, 1, 1e9, D.seed)));
    out.n = Math.round(num(out.n, 40, 300, D.n) / 10) * 10;
    out.ratio = Math.round(num(out.ratio, 1, 4, D.ratio));
    out.dist = DISTS[out.dist] ? out.dist : D.dist;
    out.regions = out.regions !== false && out.regions !== 'false';
    const q = Array.isArray(out.query) && out.query.length === 2 && out.query.every(v => Number.isFinite(Number(v))) ? out.query : D.query;
    out.query = q.map(v => Math.round(num(v, RANGE[0], RANGE[1], 0.5) * 1000) / 1000);
    out.focus = Number.isInteger(out.focus) && out.focus >= 0 && out.focus < DATASETS[out.dataset].classes ? out.focus : null;
    return out;
}

/** Everything the views draw from: the trained text model and its result, the points, the fitted densities. */
export function derive(s) {
    const text = trainText(s.train || DEFAULT_TRAINING);
    const points = makePoints(s.dataset, s.n, s.seed, s.ratio);
    const model = fitPoints(points, s.dist);
    return { text, result: classifyText(text, s.message, s.alpha), points, model, point: classifyPoint(model, s.query) };
}
