/**
 * Decision tree model: pure functions, no DOM. Tested in tests/dtree-model.test.cjs.
 *
 * A tree travels in the state as a spec: a leaf is {}, a split is { f: 'x' | 'y', t, l, r } (go left when the
 * feature is ≤ t). A grown tree is not stored (state.tree is null): it is regrown from the points, which is
 * deterministic. Once you move a threshold or design a tree by hand, the spec is stored.
 *
 * Node ids are paths from the root: 'n' is the root, 'nl' its left child, 'nlr' that one's right child.
 */
import { DATASETS as SHARED, generate } from './lib/datasets.js';

export const DATASET_NAMES = ['moons', 'circles', 'blobs', 'linear', 'xor', 'spiral', 'overlap', 'blobs5', 'custom'];
export const DATASETS = Object.fromEntries(DATASET_NAMES.map(k => [k, SHARED[k]]));
export const CRITERIA = {
    gini: { label: 'Gini impurity', formula: 'G = 1 − Σ pₖ²' },
    entropy: { label: 'Entropy (information gain)', formula: 'H = − Σ pₖ log₂ pₖ' },
};
export const MAX_CLASSES = 5, MAX_DEPTH = 15;
const MIN_WIDTH = 0.01;   // a split leaves each side at least this wide

const r4 = v => Math.round(v * 1e4) / 1e4;

export function pointsOf(s) {
    return Array.isArray(s.points) ? s.points : generate(s.dataset, { n: s.n, seed: s.seed });
}

export function classCount(points) {
    return Math.max(2, ...points.map(p => p[2] + 1));
}

// ---- impurity ----

export function impurity(counts, criterion) {
    const n = counts.reduce((a, b) => a + b, 0);
    if (!n) return 0;
    if (criterion === 'entropy') return counts.reduce((h, c) => (c ? h - (c / n) * Math.log2(c / n) : h), 0);
    return 1 - counts.reduce((g, c) => g + (c / n) ** 2, 0);
}

function countsOf(points, idx, K) {
    const c = new Array(K).fill(0);
    idx.forEach(i => { c[points[i][2]]++; });
    return c;
}

/** The majority class; a tie goes to the lower class, and no points at all to the parent's class. */
function majority(counts, fallback) {
    let best = -1, cls = fallback;
    counts.forEach((c, k) => { if (c > best && c > 0) { best = c; cls = k; } });
    return cls;
}

/**
 * The best split of the points idx on one feature ('x' or 'y'), or on either: midpoints between consecutive distinct
 * values, the largest gain winning (the first one found on a tie: x before y, low threshold before high).
 */
export function bestSplit(points, idx, K, criterion, features = ['x', 'y']) {
    const parent = impurity(countsOf(points, idx, K), criterion), n = idx.length;
    let best = null;
    for (const f of features) {
        const j = f === 'x' ? 0 : 1, order = [...idx].sort((a, b) => points[a][j] - points[b][j]);
        const left = new Array(K).fill(0), right = countsOf(points, idx, K);
        for (let i = 0; i < n - 1; i++) {
            const c = points[order[i]][2];
            left[c]++; right[c]--;
            const a = points[order[i]][j], b = points[order[i + 1]][j];
            if (a === b) continue;
            const nl = i + 1, nr = n - nl;
            const gain = parent - (nl / n) * impurity(left, criterion) - (nr / n) * impurity(right, criterion);
            if (!best || gain > best.gain + 1e-12) best = { f, t: r4((a + b) / 2), gain };
        }
    }
    return best;
}

/** CART: split while the depth allows, the node has 2 points or more of two classes or more, and the gain is positive. */
export function grow(points, { depth = 5, criterion = 'gini' } = {}) {
    const K = classCount(points);
    const rec = (idx, d) => {
        if (d >= depth || idx.length < 2) return {};
        const c = countsOf(points, idx, K);
        if (c.filter(Boolean).length < 2) return {};
        const s = bestSplit(points, idx, K, criterion);
        if (!s || s.gain <= 1e-12) return {};
        const j = s.f === 'x' ? 0 : 1;
        return { f: s.f, t: s.t, l: rec(idx.filter(i => points[i][j] <= s.t), d + 1), r: rec(idx.filter(i => points[i][j] > s.t), d + 1) };
    };
    return rec(points.map((_, i) => i), 0);
}

// ---- a spec with the data in it ----

/**
 * Every node of a spec with its region (bounds), the points in it, their class counts, its impurity, its class
 * and, for a split, its gain.
 */
export function build(spec, points, criterion) {
    const K = classCount(points), all = [];
    const rec = (sp, id, idx, b, d, fallback) => {
        const counts = countsOf(points, idx, K), node = {
            id, depth: d, bounds: b, idx, samples: idx.length, counts,
            impurity: impurity(counts, criterion), prediction: majority(counts, fallback), leaf: !sp.f,
        };
        all.push(node);
        if (sp.f) {
            const j = sp.f === 'x' ? 0 : 1;
            node.f = sp.f; node.t = sp.t;
            const lb = { ...b }, rb = { ...b };
            if (sp.f === 'x') { lb.x1 = sp.t; rb.x0 = sp.t; } else { lb.y1 = sp.t; rb.y0 = sp.t; }
            node.left = rec(sp.l, id + 'l', idx.filter(i => points[i][j] <= sp.t), lb, d + 1, node.prediction);
            node.right = rec(sp.r, id + 'r', idx.filter(i => points[i][j] > sp.t), rb, d + 1, node.prediction);
            const n = idx.length || 1;
            node.weighted = (node.left.samples / n) * node.left.impurity + (node.right.samples / n) * node.right.impurity;
            node.gain = idx.length ? node.impurity - node.weighted : 0;
        }
        return node;
    };
    const root = rec(spec, 'n', points.map((_, i) => i), { x0: 0, x1: 1, y0: 0, y1: 1 }, 0, 0);
    return { root, nodes: all, K, byId: Object.fromEntries(all.map(n => [n.id, n])) };
}

/** The path from the root to the leaf a point falls in. */
export function classify(tree, q) {
    const path = [];
    let n = tree.root;
    while (n) { path.push(n); n = n.leaf ? null : (q[n.f === 'x' ? 0 : 1] <= n.t ? n.left : n.right); }
    return { path, leaf: path[path.length - 1], prediction: path[path.length - 1].prediction };
}

export function specOf(node) {
    return node.leaf ? {} : { f: node.f, t: node.t, l: specOf(node.left), r: specOf(node.right) };
}

/** A copy of a spec with the node at id replaced by fn(node spec). */
export function editSpec(spec, id, fn) {
    const rec = (sp, at) => {
        if (at === id) return fn(sp);
        if (!sp.f || !id.startsWith(at)) return sp;
        return { ...sp, l: rec(sp.l, at + 'l'), r: rec(sp.r, at + 'r') };
    };
    return rec(spec, 'n');
}

/** The spec in use: the stored one, or the tree grown from the points. */
export function specFor(s, points = pointsOf(s)) {
    return s.tree || grow(points, { depth: s.depth, criterion: s.criterion });
}

export function derive(s) {
    const points = pointsOf(s), spec = specFor(s, points), tree = build(spec, points, s.criterion);
    const leaves = tree.nodes.filter(n => n.leaf);
    let right = 0;
    leaves.forEach(l => l.idx.forEach(i => { if (points[i][2] === l.prediction) right++; }));
    const wrong = new Set();
    leaves.forEach(l => l.idx.forEach(i => { if (points[i][2] !== l.prediction) wrong.add(i); }));
    return {
        points, spec, tree, wrong,
        stats: { depth: Math.max(...leaves.map(l => l.depth)), leaves: leaves.length, nodes: tree.nodes.length,
                 accuracy: points.length ? right / points.length : null },
        query: s.query ? classify(tree, s.query) : null,
        pick: s.pick ? tree.byId[s.pick] || null : null,
    };
}

// ---- state ----

export const STATE_VERSION = 1;

export const STATE_DEFAULTS = {
    dataset: 'moons', seed: 1, n: 100, points: null,
    build: 'auto', criterion: 'entropy', depth: 5, tree: null,
    regions: true, query: null, pick: null,
};

/**
 * The old page's URLStateManager params. That manager named a param by its control's id less a -select / -slider
 * suffix, so the old links carry dataset= and criterion=; the full ids are read too. Depth was a read-only text box,
 * which the manager never saved; max-depth-value is read in case a hand-written link has it.
 */
export const LEGACY_PARAMS = {
    dataset: 'dataset', 'dataset-select': 'dataset', criterion: 'criterion', 'criterion-select': 'criterion',
    'max-depth-value': 'depth', 'show-boundaries': 'regions',
};

/** v0 never saved a ?state= (the page had no state functions); its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

/** A spec read from outside: unknown shapes become leaves, thresholds stay inside their region, depth is capped. */
export function cleanSpec(sp, b = { x0: 0, x1: 1, y0: 0, y1: 1 }, d = 0) {
    if (!sp || typeof sp !== 'object' || (sp.f !== 'x' && sp.f !== 'y') || d >= MAX_DEPTH) return {};
    const lo = sp.f === 'x' ? b.x0 : b.y0, hi = sp.f === 'x' ? b.x1 : b.y1;
    if (hi - lo < 2 * MIN_WIDTH || !Number.isFinite(+sp.t)) return {};
    const t = r4(Math.max(lo + MIN_WIDTH, Math.min(hi - MIN_WIDTH, +sp.t)));
    const lb = { ...b }, rb = { ...b };
    if (sp.f === 'x') { lb.x1 = t; rb.x0 = t; } else { lb.y1 = t; rb.y0 = t; }
    return { f: sp.f, t, l: cleanSpec(sp.l, lb, d + 1), r: cleanSpec(sp.r, rb, d + 1) };
}

const num = (v, d) => (v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    if (!DATASET_NAMES.includes(out.dataset)) out.dataset = D.dataset;
    out.seed = Math.max(1, Math.round(num(out.seed, 1)));
    out.n = Math.max(10, Math.min(300, Math.round(num(out.n, D.n))));
    if (Array.isArray(out.points)) {
        out.points = out.points.filter(p => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(v => Number.isFinite(+v))).slice(0, 400)
            .map(p => [r4(Math.max(0, Math.min(1, +p[0]))), r4(Math.max(0, Math.min(1, +p[1]))), Math.max(0, Math.min(MAX_CLASSES - 1, Math.round(+p[2])))]);
    } else out.points = out.dataset === 'custom' ? [] : null;
    if (out.build !== 'design') out.build = 'auto';
    if (!CRITERIA[out.criterion]) out.criterion = D.criterion;
    out.depth = Math.max(1, Math.min(MAX_DEPTH, Math.round(num(out.depth, D.depth))));
    out.tree = out.tree ? cleanSpec(out.tree) : out.build === 'design' ? {} : null;
    out.query = Array.isArray(out.query) && out.query.length === 2 && out.query.every(v => Number.isFinite(+v))
        ? [r4(Math.max(0, Math.min(1, +out.query[0]))), r4(Math.max(0, Math.min(1, +out.query[1])))] : null;
    out.pick = typeof out.pick === 'string' && /^n[lr]*$/.test(out.pick) ? out.pick : null;
    return out;
}
