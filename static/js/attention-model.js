/**
 * Attention visualizer model (no DOM). Scaled dot-product attention for one head:
 *   scores = Q Kᵀ,  scaled = scores / √d,  masked (causal: a token sees only itself and earlier ones),
 *   weights = softmax(row by row),  output = weights V.
 *
 * Sources: real GPT-2 and BERT heads (Q, K, V for 3 sentences × 12 layers × 12 heads, in
 * static/data/attention/{gpt2|bert}-{0|1|2}.json, loaded by the page and passed in), or a toy: small random
 * embeddings and projections for any words, where every number can be shown.
 */
import { rng } from './lib/datasets.js';

export const SOURCES = {
    gpt2: { label: 'GPT-2', causal: true, layers: 12, heads: 12 },
    bert: { label: 'BERT', causal: false, layers: 12, heads: 12 },
    toy: { label: 'Toy', causal: null, layers: 1, heads: 1 },
};
export const SOURCE_ORDER = ['gpt2', 'bert', 'toy'];
export const SENTENCES = {
    cat: { file: 0, label: 'The cat sat on the mat' },
    kitties: { file: 1, label: 'I like cute kitties and' },
    king: { file: 2, label: 'King is to queen as man' },
};
export const SENTENCE_ORDER = ['cat', 'kitties', 'king'];
export const DIMS = [4, 6, 8];
export const MAX_TOY_WORDS = 8;
export const STAGES = ['scores', 'scaled', 'masked', 'weights', 'output'];

export const dataFile = (source, sentence) => `static/data/attention/${source}-${SENTENCES[sentence].file}.json`;

// ---- linear algebra ----

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const matvec = (M, v) => M.map(row => dot(row, v));

export function softmax(row) {
    const finite = row.filter(Number.isFinite);
    const m = Math.max(...finite);
    const e = row.map(v => (Number.isFinite(v) ? Math.exp(v - m) : 0));
    const z = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / z);
}

/** Attention for one head. Every intermediate, for the Math tab and the step-through. */
export function attend({ Q, K, V }, causal) {
    const n = Q.length, d = Q[0].length, root = Math.sqrt(d);
    const scores = Q.map(q => K.map(k => dot(q, k)));
    const scaled = scores.map(r => r.map(v => v / root));
    const masked = scaled.map((r, i) => r.map((v, j) => (causal && j > i ? -Infinity : v)));
    const weights = masked.map(softmax);
    const output = weights.map(w => V[0].map((_, c) => w.reduce((s, wj, j) => s + wj * V[j][c], 0)));
    return { n, d, scores, scaled, masked, weights, output };
}

// ---- the toy: words → embeddings → Q, K, V ----

/** Words for the toy: lower-case, letters, digits and apostrophes, at most MAX_TOY_WORDS. */
export function toyWords(text) {
    return String(text ?? '').toLowerCase().split(/\s+/).map(w => w.replace(/[^a-z0-9']/g, '')).filter(Boolean).slice(0, MAX_TOY_WORDS);
}

const hash = w => [...w].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const round2 = v => Math.round(v * 100) / 100;

/** A word's embedding: the same numbers wherever the word appears (seeded by the word). */
export function embed(word, dim) {
    const r = rng(hash(word) + dim);
    return Array.from({ length: dim }, () => round2(r() * 2 - 1));
}

/** Small projection matrices W_Q, W_K, W_V (d × d), seeded, rounded to one decimal so they can be read. */
export function projections(dim, seed = 11) {
    const r = rng(seed * 101 + dim);
    const mat = () => Array.from({ length: dim }, () => Array.from({ length: dim }, () => Math.round((r() * 2 - 1) * 10) / 10));
    return { WQ: mat(), WK: mat(), WV: mat() };
}

export function toyHead(words, dim) {
    const E = words.map(w => embed(w, dim)), P = projections(dim);
    return { tokens: words, E, ...P, Q: E.map(e => matvec(P.WQ, e)), K: E.map(e => matvec(P.WK, e)), V: E.map(e => matvec(P.WV, e)) };
}

/** One head of a loaded model file. */
export function modelHead(data, layer, head) {
    const h = data.layers[layer].heads[head];
    return { tokens: data.tokens, Q: h.Q, K: h.K, V: h.V, stored: h.attention_weights };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    source: 'gpt2', sentence: 'cat', layer: 4, head: 11, query: 2, view: 'lines', stage: null,
    text: 'the cat sat on the mat', dim: 4, causal: false,
};

/**
 * The old page's params: base.njk's URLStateManager saved its one select, sentence-select, as `sentence` (default,
 * short, long, custom), rewriting the URL on every load. Its data buttons (GPT-2 by default), layer and head were not
 * saved. The old labels did not match the data loaded: `default` loaded "The cat sat on the mat" (file 0), `short`
 * "I like cute kitties and" (1), `long` "King is to queen as man" (2); the links map to the data they showed. `custom`
 * used synthetic attention: it opens the toy.
 */
export const LEGACY_PARAMS = { sentence: 'sentence' };
const OLD_SENTENCES = { default: 'cat', short: 'kitties', long: 'king' };

export function migrateState(s) { return s; }

/** Token count of a state's sentence before its data is loaded: GPT-2 and BERT tokenizations of the three sentences. */
const TOKENS = { gpt2: { cat: 6, kitties: 7, king: 6 }, bert: { cat: 8, kitties: 8, king: 8 } };

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    out.source = SOURCES[s.source] ? s.source : D.source;
    if (s.sentence === 'custom') out.source = 'toy';
    out.sentence = SENTENCES[s.sentence] ? s.sentence : OLD_SENTENCES[s.sentence] || D.sentence;
    const int = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    const src = SOURCES[out.source];
    out.layer = int(s.layer, 0, Math.max(0, SOURCES.gpt2.layers - 1), D.layer);
    out.head = int(s.head, 0, Math.max(0, SOURCES.gpt2.heads - 1), D.head);
    out.view = s.view === 'grid' ? 'grid' : 'lines';
    out.stage = STAGES.includes(s.stage) ? s.stage : null;
    out.text = typeof s.text === 'string' && toyWords(s.text).length >= 2 ? s.text.slice(0, 120) : D.text;
    out.dim = DIMS.includes(+s.dim) ? +s.dim : D.dim;
    out.causal = !!s.causal;
    const n = out.source === 'toy' ? toyWords(out.text).length : TOKENS[out.source][out.sentence];
    out.query = int(s.query, 0, n - 1, Math.min(D.query, n - 1));
    if (out.stage === 'masked' && !(src.causal ?? out.causal)) out.stage = 'weights';
    return out;
}

export const isCausal = s => SOURCES[s.source].causal ?? s.causal;

/**
 * Derive. `data` is the loaded model file for (source, sentence), or null while it loads (then `loading` is true and
 * nothing else is computed).
 */
export function derive(s, data = null) {
    if (s.source !== 'toy' && !data) return { loading: true };
    const head = s.source === 'toy' ? toyHead(toyWords(s.text), s.dim) : modelHead(data, s.layer, s.head);
    const causal = isCausal(s);
    const a = attend(head, causal);
    const q = Math.min(s.query, a.n - 1);
    const row = a.weights[q];
    const top = row.map((w, j) => ({ j, w })).sort((x, y) => y.w - x.w);
    const entropy = -row.reduce((acc, w) => acc + (w > 0 ? w * Math.log2(w) : 0), 0);
    return { loading: false, head, causal, ...a, q, row, top, entropy, tokens: head.tokens };
}

/** Every head of one layer, for the gallery: weights only. */
export function layerWeights(data, layer, causal) {
    return data.layers[layer].heads.map(h => attend({ Q: h.Q, K: h.K, V: h.V }, causal).weights);
}

export function describe(s, d) {
    if (d.loading) return 'loading…';
    const t = d.top[0], where = s.source === 'toy' ? `toy, d = ${s.dim}` : `${SOURCES[s.source].label} · layer ${s.layer} · head ${s.head}`;
    return `${where} · "${d.tokens[d.q]}" attends most to "${d.tokens[t.j]}" (${t.w.toFixed(2)})`;
}
