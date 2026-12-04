/**
 * Transformer visualizer model (no DOM). Three real models, recorded for three sentences
 * (static/data/attention/{bert|gpt2|marian}-{0|1|2}.json, loaded by the page and passed in):
 *   BERT base (encoder only, 12 layers × 12 heads), GPT-2 small (decoder only, causal, 12 × 12),
 *   MarianMT en → fr (encoder–decoder like the 2017 Transformer, 6 + 6 layers × 8 heads, with cross-attention).
 *
 * Every attention pattern is computed from the stored Q and K (softmax(Q Kᵀ / (√d · T)), masked when causal), so the
 * temperature T is exact. Cross-attention stored only Q and the weights; there T is applied to the stored weights
 * (w^(1/T), renormalized: the same thing), with weights stored as 0.0000 treated as 0.00005.
 */
export const ARCHS = {
    bert: { label: 'BERT', name: 'BERT base', file: 'bert', kind: 'encoder', layers: 12, heads: 12, d: 768, dff: 3072, vocab: 30522, positions: 512, norm: 'post', act: 'GELU', causal: false },
    gpt2: { label: 'GPT-2', name: 'GPT-2 small', file: 'gpt2', kind: 'decoder', layers: 12, heads: 12, d: 768, dff: 3072, vocab: 50257, positions: 1024, norm: 'pre', act: 'GELU', causal: true },
    original: { label: 'Enc–Dec', name: 'MarianMT en → fr', file: 'marian', kind: 'encdec', layers: 6, heads: 8, d: 512, dff: 2048, vocab: 59514, positions: 0, norm: 'post', act: 'Swish', causal: true },
};
export const ARCH_ORDER = ['bert', 'gpt2', 'original'];
export const SENTENCES = {
    cat: { file: 0, label: 'The cat sat on the mat' },
    kitties: { file: 1, label: 'I like cute kitties and' },
    king: { file: 2, label: 'King is to queen as man' },
};
export const SENTENCE_ORDER = ['cat', 'kitties', 'king'];
/** Attention blocks: BERT's layers are encoder blocks, GPT-2's decoder blocks (masked, no cross-attention). */
export const BLOCKS = {
    enc: { label: 'Encoder self-attention' },
    dec: { label: 'Decoder masked self-attention' },
    cross: { label: 'Cross-attention' },
};
export const MIN_TEMP = 0.1, MAX_TEMP = 5;
const HEAD_DIM = 64;

export const dataFile = (arch, sentence) => `static/data/attention/${ARCHS[arch].file}-${SENTENCES[sentence].file}.json`;
export const blocksOf = arch => (arch === 'original' ? ['enc', 'dec', 'cross'] : arch === 'gpt2' ? ['dec'] : ['enc']);

/** Token counts before the data loads: [queries, keys] for each block. */
const COUNTS = {
    bert: { cat: 8, kitties: 8, king: 8 },
    gpt2: { cat: 6, kitties: 7, king: 6 },
    original: { cat: [7, 10], kitties: [7, 10], king: [7, 12] },
};
export function queryCount(arch, sentence, block) {
    const c = COUNTS[arch][sentence];
    if (arch !== 'original') return c;
    return block === 'enc' ? c[0] : c[1];
}

// ---- attention ----

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

export function softmax(row) {
    const finite = row.filter(Number.isFinite);
    const m = Math.max(...finite);
    const e = row.map(v => (Number.isFinite(v) ? Math.exp(v - m) : 0));
    const z = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / z);
}

/** Weights from Q and K: softmax(q·k / (√d T)), with a causal mask. Also the raw scores, for the Math tab. */
export function weightsFromQK(Q, K, causal, temp = 1) {
    const root = Math.sqrt(Q[0].length);
    const scores = Q.map(q => K.map(k => dot(q, k)));
    const weights = scores.map((r, i) => softmax(r.map((v, j) => (causal && j > i ? -Infinity : v / (root * temp)))));
    return { scores, weights };
}

/** Temperature on stored weights: w^(1/T), renormalized per row (stored rows sum to 1 only to 4 decimals). */
export function reheat(W, temp) {
    if (temp === 1) return W.map(r => { const z = r.reduce((a, b) => a + b, 0); return r.map(v => v / z); });
    return W.map(r => {
        const p = r.map(w => Math.max(w, 5e-5) ** (1 / temp));
        const z = p.reduce((a, b) => a + b, 0);
        return p.map(v => v / z);
    });
}

/** One head's record in a data file. */
export function headRecord(data, arch, block, layer, head) {
    if (arch !== 'original') return data.layers[layer].heads[head];
    if (block === 'enc') return data.encoder_layers[layer].heads[head];
    if (block === 'dec') return data.decoder_layers[layer].heads[head];
    return data.decoder_layers[layer].cross_attention_heads[head];
}

export function tokensOf(data, arch, block) {
    if (arch !== 'original') return { rows: data.tokens, cols: data.tokens };
    if (block === 'enc') return { rows: data.source_tokens, cols: data.source_tokens };
    if (block === 'dec') return { rows: data.target_tokens, cols: data.target_tokens };
    return { rows: data.target_tokens, cols: data.source_tokens };
}

const isCausalBlock = (arch, block) => (arch === 'gpt2') || (arch === 'original' && block === 'dec');

/** One head's weights (and scores when K is stored). */
export function headWeights(data, arch, block, layer, head, temp = 1) {
    const h = headRecord(data, arch, block, layer, head);
    if (h.K) return weightsFromQK(h.Q, h.K, isCausalBlock(arch, block), temp);
    return { scores: null, weights: reheat(h.attention_weights, temp) };
}

const memo = new WeakMap();
/** Every head of every layer, for the architecture diagram: { block: [layer][head] → weights }. Memoized per data and T. */
export function allWeights(data, arch, temp = 1) {
    if (!memo.has(data)) memo.set(data, new Map());
    const m = memo.get(data), key = `${arch}|${temp}`;
    if (!m.has(key)) {
        const cfg = ARCHS[arch], out = {};
        for (const b of blocksOf(arch)) {
            out[b] = Array.from({ length: cfg.layers }, (_, l) => Array.from({ length: cfg.heads }, (_, h) => headWeights(data, arch, b, l, h, temp).weights));
        }
        m.set(key, out);
    }
    return m.get(key);
}

// ---- what a head does ----

const SPECIAL = /^(\[CLS\]|\[SEP\]|<\/s>|<pad>|<s>)$/;
export const isSpecial = t => SPECIAL.test(t);

/**
 * A plain-words reading of a head's pattern: which of a few simple behaviours carries most weight on average.
 * Returns { kind, label, share } with kind in self, previous, next, first, last, aligned, broad.
 */
export function headPattern(W, rows, cols, block) {
    const n = W.length, c = W[0].length, square = n === c && block !== 'cross';
    const mean = (f, from = 0, to = n) => { let s = 0, k = 0; for (let i = from; i < to; i++) { const v = f(i); if (v != null) { s += v; k++; } } return k ? s / k : 0; };
    const cands = [];
    const causal = square && W[0].slice(1).every(v => v < 1e-9) && W[n - 1].some((v, j) => j < n - 1 && v > 0);
    if (square) {
        cands.push({ kind: 'self', share: mean(i => (causal && i === 0 ? null : W[i][i])), label: 'each token looks mostly at itself' });
        cands.push({ kind: 'previous', share: mean(i => (i ? W[i][i - 1] : null)), label: 'each token looks at the one before it' });
        if (!causal) cands.push({ kind: 'next', share: mean(i => (i < n - 1 ? W[i][i + 1] : null)), label: 'each token looks at the one after it' });
    }
    cands.push({ kind: 'first', share: mean(i => (causal && i === 0 ? null : W[i][0])), label: `attention parks on the first token, "${cols[0]}"` });
    if (!causal && c > 2) cands.push({ kind: 'last', share: mean(i => W[i][c - 1]), label: `attention parks on the last token, "${cols[c - 1]}"` });
    if (block === 'cross') {
        const arg = W.map(r => r.indexOf(Math.max(...r)));
        const spread = new Set(arg).size;
        if (spread >= Math.min(c, n) / 2) cands.push({ kind: 'aligned', share: mean(i => Math.max(...W[i])), label: 'each French token looks at a different English word' });
    }
    const best = cands.sort((a, b) => b.share - a.share)[0];
    if (best.share < 0.4) return { kind: 'broad', share: best.share, label: 'attention is spread over several tokens' };
    return best;
}

export const entropyBits = row => -row.reduce((a, w) => a + (w > 0 ? w * Math.log2(w) : 0), 0);

// ---- sizes ----

/** Parameter counts, by part, from the sizes in ARCHS (biases included, tied output embeddings). */
export function parameters(arch) {
    const { d, dff, vocab, positions, layers } = ARCHS[arch];
    const attn = 4 * d * d + 4 * d, ffn = 2 * d * dff + dff + d, ln = 2 * d;
    const parts = [];
    parts.push({ part: 'Token embeddings', formula: `${vocab.toLocaleString('en-US')} × ${d}`, count: vocab * d });
    if (positions) parts.push({ part: 'Position embeddings', formula: `${positions} × ${d}`, count: positions * d });
    if (arch === 'bert') parts.push({ part: 'Segment embeddings + LayerNorm', formula: `2 × ${d} + 2 × ${d}`, count: 2 * d + ln });
    if (arch === 'original') {
        parts.push({ part: `Encoder layers (${layers})`, formula: `${layers} × (attention + FFN + 2 LayerNorms)`, count: layers * (attn + ffn + 2 * ln) });
        parts.push({ part: `Decoder layers (${layers})`, formula: `${layers} × (2 attentions + FFN + 3 LayerNorms)`, count: layers * (2 * attn + ffn + 3 * ln) });
        parts.push({ part: 'Output bias', formula: `${vocab.toLocaleString('en-US')}`, count: vocab });
    } else {
        parts.push({ part: `Layers (${layers})`, formula: `${layers} × (attention + FFN + 2 LayerNorms)`, count: layers * (attn + ffn + 2 * ln) });
        if (arch === 'gpt2') parts.push({ part: 'Final LayerNorm', formula: `2 × ${d}`, count: ln });
        if (arch === 'bert') parts.push({ part: 'Pooler', formula: `${d} × ${d} + ${d}`, count: d * d + d });
    }
    return { parts, perLayer: { attn, ffn, ln }, total: parts.reduce((a, p) => a + p.count, 0) };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { arch: 'bert', sentence: 'cat', block: 'enc', layer: 2, head: 0, query: 3, temp: 1 };

/**
 * The old page's params: base.njk's URLStateManager saved its selects and inputs by id, rewriting the URL on every
 * load: `tf-example` (0, 1, 2), `tf-target`, `tf-num-heads`, `tf-model-dim`, `tf-temperature`, `tf-use-pe`. The
 * architecture buttons, layer, head and token were not saved. The heads, width and positional-encoding settings
 * shaped random (synthetic) weights, which the rebuild does not have; the target followed the example in real data.
 */
export const LEGACY_PARAMS = { 'tf-example': 'sentence', 'tf-temperature': 'temp' };

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    out.arch = ARCHS[s.arch] ? s.arch : D.arch;
    out.sentence = SENTENCES[s.sentence] ? s.sentence : SENTENCE_ORDER[+s.sentence] || D.sentence;
    const blocks = blocksOf(out.arch);
    out.block = blocks.includes(s.block) ? s.block : blocks[0];
    const cfg = ARCHS[out.arch];
    const int = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    out.layer = int(s.layer, 0, cfg.layers - 1, Math.min(D.layer, cfg.layers - 1));
    out.head = int(s.head, 0, cfg.heads - 1, Math.min(D.head, cfg.heads - 1));
    const n = queryCount(out.arch, out.sentence, out.block);
    out.query = int(s.query, 0, n - 1, Math.min(D.query, n - 1));
    const t = +s.temp;
    out.temp = Number.isFinite(t) && s.temp !== null && s.temp !== '' ? Math.round(Math.max(MIN_TEMP, Math.min(MAX_TEMP, t)) * 10) / 10 : D.temp;
    return out;
}

/** Derive. `data` is the loaded file for (arch, sentence), or null while it loads. */
export function derive(s, data = null) {
    if (!data) return { loading: true };
    const cfg = ARCHS[s.arch];
    const all = allWeights(data, s.arch, s.temp);
    const { rows, cols } = tokensOf(data, s.arch, s.block);
    const { scores, weights } = headWeights(data, s.arch, s.block, s.layer, s.head, s.temp);
    const q = Math.min(s.query, rows.length - 1);
    const row = weights[q];
    const top = row.map((w, j) => ({ j, w })).sort((a, b) => b.w - a.w);
    return {
        loading: false, cfg, all, rows, cols, scores, weights, q, row, top,
        causal: isCausalBlock(s.arch, s.block), headDim: HEAD_DIM,
        source: s.arch === 'original' ? data.source_tokens : data.tokens,
        target: s.arch === 'original' ? data.target_tokens : null,
        pattern: headPattern(weights, rows, cols, s.block),
        entropy: entropyBits(row),
        params: parameters(s.arch),
    };
}

export function describe(s, d) {
    if (d.loading) return 'loading…';
    const part = { enc: 'encoder ', dec: 'decoder ', cross: 'cross-attention ' };
    const where = `${ARCHS[s.arch].label} · ${s.arch === 'original' ? part[s.block] : ''}layer ${s.layer} · head ${s.head}`;
    return `${where} · ${d.pattern.label}`;
}
