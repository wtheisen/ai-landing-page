/**
 * Embeddings visualizer model (no DOM). 1,000 MNIST digits or CIFAR-10 images (100 per class), projected to 2-D with
 * PCA, t-SNE or UMAP, either from their raw pixels or from the 128 features of a CNN, recorded at several epochs of
 * training (static/json/{mnist|cifar10}-[training-]embeddings.json, loaded by the page and passed in).
 *
 * Each epoch's projection was computed on its own, so its axes are arbitrary: a cluster can flip or turn between
 * epochs. Every epoch is aligned to the last one by the rotation, reflection and scale that best match it
 * (orthogonal Procrustes), which changes nothing but the view.
 *
 * How well do the classes separate in the picture? The leave-one-out k-nearest-neighbour accuracy in the 2-D plane:
 * label each point by the majority of its k nearest other points.
 */
export const DATASETS = {
    mnist: { label: 'MNIST', classes: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], image: 28, rawDims: 784 },
    cifar10: { label: 'CIFAR-10', classes: ['airplane', 'automobile', 'bird', 'cat', 'deer', 'dog', 'frog', 'horse', 'ship', 'truck'], image: 32, rawDims: 3072 },
};
export const DATASET_ORDER = ['mnist', 'cifar10'];
export const SOURCES = { raw: { label: 'Raw pixels' }, cnn: { label: 'CNN features' } };
export const METHODS = { pca: { label: 'PCA' }, tsne: { label: 't-SNE' }, umap: { label: 'UMAP' } };
export const METHOD_ORDER = ['pca', 'tsne', 'umap'];
export const SNAPSHOTS = { mnist: 7, cifar10: 11 };
export const K = 5, NEIGHBOURS = 8, N = 1000;

export function files(dataset, source) {
    const base = `static/json/${dataset}-${source === 'cnn' ? 'training-' : ''}embeddings`;
    return { points: `${base}.json`, images: `${base}-images.json` };
}

// ---- geometry ----

/**
 * Align point set A to B (same length, same order): the rotation or reflection R that minimizes Σ |s R aᵢ + t − bᵢ|²,
 * with the scale s that gives A the same spread (root-mean-square radius) as B and the shift t that matches their
 * centres. (The least-squares scale would shrink a layout that matches B poorly, such as an untrained network's, to a
 * dot.) Returns the moved copy of A.
 */
export function procrustes(A, B) {
    const n = A.length, mean = P => [P.reduce((s, p) => s + p[0], 0) / n, P.reduce((s, p) => s + p[1], 0) / n];
    const ma = mean(A), mb = mean(B);
    const a = A.map(p => [p[0] - ma[0], p[1] - ma[1]]), b = B.map(p => [p[0] - mb[0], p[1] - mb[1]]);
    const best = flip => {
        let C = 0, S = 0;
        for (let i = 0; i < n; i++) {
            const ax = a[i][0], ay = flip ? -a[i][1] : a[i][1];
            C += ax * b[i][0] + ay * b[i][1];
            S += ax * b[i][1] - ay * b[i][0];
        }
        return { flip, theta: Math.atan2(S, C), value: Math.hypot(C, S) };
    };
    const r = [best(false), best(true)].sort((x, y) => y.value - x.value)[0];
    const sq = P => P.reduce((s, p) => s + p[0] * p[0] + p[1] * p[1], 0);
    const sc = Math.sqrt(sq(b) / (sq(a) || 1)), c = Math.cos(r.theta), s = Math.sin(r.theta);
    return a.map(([x, y0]) => {
        const y = r.flip ? -y0 : y0;
        return [sc * (c * x - s * y) + mb[0], sc * (s * x + c * y) + mb[1]];
    });
}

/** The k nearest other points of point i (squared distances), nearest first. */
export function nearest(P, i, k) {
    const out = [];
    const [x, y] = P[i];
    for (let j = 0; j < P.length; j++) {
        if (j === i) continue;
        const d = (P[j][0] - x) ** 2 + (P[j][1] - y) ** 2;
        if (out.length < k) { out.push({ j, d }); out.sort((u, v) => u.d - v.d); }
        else if (d < out[k - 1].d) { out[k - 1] = { j, d }; out.sort((u, v) => u.d - v.d); }
    }
    return out;
}

/** Leave-one-out k-NN in the plane: the vote for each point (ties go to the class of the nearest among the tied). */
export function knnVotes(P, labels, k = K) {
    return P.map((_, i) => {
        const nb = nearest(P, i, k), count = new Map();
        for (const { j } of nb) count.set(labels[j], (count.get(labels[j]) || 0) + 1);
        const top = Math.max(...count.values());
        return labels[nb.find(({ j }) => count.get(labels[j]) === top).j];
    });
}

/** Accuracy, per-class accuracy, and the pair of classes most often mistaken for each other. */
export function knnSummary(votes, labels, classes = 10) {
    let right = 0;
    const per = Array.from({ length: classes }, () => ({ right: 0, n: 0 }));
    const conf = Array.from({ length: classes }, () => new Array(classes).fill(0));
    votes.forEach((v, i) => {
        const t = labels[i];
        per[t].n++;
        if (v === t) { right++; per[t].right++; } else conf[t][v]++;
    });
    let pair = null;
    for (let a = 0; a < classes; a++) for (let b = a + 1; b < classes; b++) {
        const c = conf[a][b] + conf[b][a];
        if (c > 0 && (!pair || c > pair.count)) pair = { a, b, count: c };
    }
    return { accuracy: right / votes.length, perClass: per.map(p => (p.n ? p.right / p.n : 0)), pair, confusion: conf };
}

// ---- views of a loaded file ----

const memo = new WeakMap();
/**
 * Every snapshot of one method, aligned to the last, with one frame (bounds) for all of them and the k-NN summary of
 * each. For raw pixels there is one "snapshot". Memoized per data object and method.
 */
export function views(data, source, method) {
    if (!memo.has(data)) memo.set(data, new Map());
    const m = memo.get(data);
    if (!m.has(method)) {
        const labels = data.samples.map(s => s.label);
        let sets;
        if (source === 'raw') sets = [data.samples.map(s => s.embeddings[method])];
        else {
            const raw = data.snapshots.map(sn => sn.embeddings.map(e => e[method]));
            const last = raw[raw.length - 1];
            sets = raw.map((P, k) => (k === raw.length - 1 ? P : procrustes(P, last)));
        }
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const P of sets) for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const summaries = sets.map(P => knnSummary(knnVotes(P, labels), labels));
        m.set(method, { labels, sets, bounds: { x0, x1, y0, y1 }, summaries });
    }
    return m.get(method);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { dataset: 'mnist', source: 'cnn', method: 'tsne', snap: 0, hidden: [], focus: null, pick: null, size: 5, opacity: 70, axes: true };

/**
 * The old page's params: base.njk's URLStateManager saved its inputs by id, rewriting the URL on every load:
 * `epoch` (the snapshot slider, 0–6 for MNIST), `point-size` (2–12), `point-opacity` (20–100) and `show-axes`. The
 * dataset, source and method buttons, the class filter and the highlight were not saved; it opened on MNIST, CNN
 * features, t-SNE, at the first snapshot.
 */
export const LEGACY_PARAMS = { epoch: 'snap', 'point-size': 'size', 'point-opacity': 'opacity', 'show-axes': 'axes' };

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    out.dataset = DATASETS[s.dataset] ? s.dataset : D.dataset;
    out.source = SOURCES[s.source] ? s.source : D.source;
    out.method = METHODS[s.method] ? s.method : D.method;
    const int = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' && typeof v !== 'boolean' ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    out.snap = s.snap === null ? null : int(s.snap, 0, SNAPSHOTS[out.dataset] - 1, D.snap);
    if (out.snap === SNAPSHOTS[out.dataset] - 1) out.snap = null;   // the last snapshot is the trained network: null
    const cls = v => Number.isInteger(+v) && +v >= 0 && +v <= 9 && v !== null && v !== '';
    out.hidden = Array.isArray(s.hidden) ? [...new Set(s.hidden.filter(cls).map(Number))].sort((a, b) => a - b) : [];
    if (out.hidden.length === 10) out.hidden = [];
    out.focus = cls(s.focus) && !out.hidden.includes(+s.focus) ? +s.focus : null;
    out.pick = int(s.pick, 0, N - 1, null);
    out.size = int(s.size, 2, 12, D.size);
    out.opacity = int(s.opacity, 20, 100, D.opacity);
    out.axes = s.axes === 'false' ? false : s.axes === undefined ? D.axes : !!s.axes;
    return out;
}

export const snapIndex = s => (s.source === 'raw' ? 0 : s.snap === null ? SNAPSHOTS[s.dataset] - 1 : s.snap);

/** Derive. `data` is the loaded points file for (dataset, source), or null while it loads. */
export function derive(s, data = null) {
    if (!data) return { loading: true };
    const v = views(data, s.source, s.method), k = snapIndex(s);
    const P = v.sets[k], summary = v.summaries[k];
    const snaps = s.source === 'cnn' ? data.snapshots.map((sn, i) => ({ epoch: sn.epoch, train: sn.train_accuracy, knn: v.summaries[i].accuracy })) : null;
    const pick = s.pick !== null && s.pick < P.length ? s.pick : null;
    const hidden = new Set(s.hidden);
    return {
        loading: false, points: P, labels: v.labels, bounds: v.bounds, summary, snaps, snap: k,
        epoch: snaps ? snaps[k].epoch : null, epochs: snaps ? data.metadata.epochs : null, finalTest: data.metadata.finalTestAccuracy ?? null,
        pick, neighbours: pick === null ? [] : nearest(P, pick, NEIGHBOURS).map(({ j }) => j),
        visible: v.labels.filter(l => !hidden.has(l)).length,
        classes: DATASETS[s.dataset].classes,
    };
}

export function describe(s, d) {
    if (d.loading) return 'loading…';
    const where = s.source === 'cnn' ? `CNN features, epoch ${d.epoch}` : 'raw pixels';
    return `${DATASETS[s.dataset].label} · ${where} · ${METHODS[s.method].label} · ${K}-NN in 2-D: ${(100 * d.summary.accuracy).toFixed(0)}%`;
}
