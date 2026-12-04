/**
 * BPE visualizer model (no DOM). Byte pair encoding on a small corpus of words:
 *   start from characters plus an end-of-word marker '_'; count every adjacent pair (weighted by how often the word
 *   occurs); merge the most frequent pair everywhere; record the rule; repeat.
 * Ties go to the pair seen first, reading the words in order (as the old page did).
 * Then `encode` tokenizes a new word by replaying the learned rules in order.
 */

export const EOW = '_';
export const MAX_WORDS = 40, MAX_WORD_LEN = 16, MAX_MERGES = 30;

export const PRESETS = {
    default: { label: 'low, low, lowest, newer, wider', text: 'low low lowest newer wider' },
    hello: { label: 'hello, world, hello, there, help, held', text: 'hello world hello there help held' },
    classic: { label: 'low ×5, lower ×2, newest ×6, widest ×3', text: 'low×5 lower×2 newest×6 widest×3' },
};
export const PRESET_ORDER = ['default', 'hello', 'classic'];

/**
 * Words from text: separated by spaces or commas; `word×3` (or `word*3`, `word x3`) repeats a word. Lower-case
 * letters, digits and apostrophes only; at most MAX_WORDS words in all, each at most MAX_WORD_LEN long.
 */
export function parseWords(text) {
    const out = [];
    const parts = String(text ?? '').toLowerCase().replace(/\s*[×*]\s*(\d+)/g, '×$1').replace(/\s+x(\d+)\b/g, '×$1').split(/[\s,;]+/);
    for (const part of parts) {
        const m = part.match(/^(.*?)(?:×(\d+))?$/);
        const word = m[1].replace(/[^a-z0-9']/g, '').slice(0, MAX_WORD_LEN);
        if (!word) continue;
        const n = Math.max(1, Math.min(20, Number(m[2] || 1)));
        for (let i = 0; i < n && out.length < MAX_WORDS; i++) out.push(word);
    }
    return out;
}

/** Distinct words with their counts, in the order first seen. */
export function wordTypes(words) {
    const map = new Map();
    for (const w of words) map.set(w, (map.get(w) || 0) + 1);
    return [...map].map(([word, count]) => ({ word, count }));
}

export const split = word => [...word, EOW];
const key = (a, b) => a + '\t' + b;

/** Pair counts over the corpus, weighted by word count, in the order first seen: [{a, b, count}]. */
export function countPairs(types, tokens) {
    const map = new Map();
    types.forEach((t, i) => {
        const tk = tokens[i];
        for (let j = 0; j + 1 < tk.length; j++) {
            const k = key(tk[j], tk[j + 1]);
            const e = map.get(k) || { a: tk[j], b: tk[j + 1], count: 0 };
            e.count += t.count;
            map.set(k, e);
        }
    });
    return [...map.values()];
}

/** The most frequent pair; ties go to the one seen first. */
export function bestPair(pairs) {
    let best = null;
    for (const p of pairs) if (!best || p.count > best.count) best = p;
    return best;
}

/** Merge every non-overlapping occurrence of a then b, left to right. */
export function applyMerge(tk, a, b) {
    const out = [];
    for (let i = 0; i < tk.length; i++) {
        if (i + 1 < tk.length && tk[i] === a && tk[i + 1] === b) { out.push(a + b); i++; } else out.push(tk[i]);
    }
    return out;
}

/**
 * Train: up to `max` merges. history[k] is the corpus after k merges: { tokens (per word type), pairs, best (the pair
 * merge k + 1 will take, or null), total (tokens in the corpus, counting repeats) }. rules[k] = { a, b, merged, count }.
 */
export function train(types, max) {
    let tokens = types.map(t => split(t.word));
    const history = [], rules = [];
    for (let k = 0; ; k++) {
        const pairs = countPairs(types, tokens);
        const best = k < max ? bestPair(pairs) : null;
        const total = types.reduce((a, t, i) => a + t.count * tokens[i].length, 0);
        history.push({ tokens, pairs, best, total });
        if (!best) break;
        rules.push({ a: best.a, b: best.b, merged: best.a + best.b, count: best.count });
        tokens = tokens.map(tk => applyMerge(tk, best.a, best.b));
    }
    return { history, rules };
}

/** The base characters (in order first seen, with '_' last), then one token per rule applied. */
export function vocabulary(types, rules, step) {
    const base = [];
    for (const t of types) for (const c of t.word) if (!base.includes(c)) base.push(c);
    base.push(EOW);
    return { base, merged: rules.slice(0, step).map(r => r.merged) };
}

/** Tokenize a word with the first `step` rules, in the order they were learned. trace: one entry per rule that applied. */
export function encode(word, rules, step) {
    let tk = split(word);
    const trace = [{ rule: null, tokens: tk }];
    rules.slice(0, step).forEach((r, i) => {
        const next = applyMerge(tk, r.a, r.b);
        if (next.length !== tk.length) { tk = next; trace.push({ rule: i, tokens: tk }); }
    });
    return { tokens: tk, trace };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { corpus: 'default', words: '', max: 10, step: 0, probe: 'lower' };

/**
 * The old page's params: base.njk's URLStateManager saved its one select, corpus-select, as `corpus` (default, hello,
 * custom), rewriting the URL on every load. Its custom words and its merge count (a span) were never saved, so an old
 * custom link opens the custom corpus with the default words to edit.
 */
export const LEGACY_PARAMS = { corpus: 'corpus' };

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    out.corpus = PRESETS[s.corpus] || s.corpus === 'custom' ? s.corpus : D.corpus;
    out.words = typeof s.words === 'string' ? s.words.slice(0, 400) : '';
    if (out.corpus === 'custom' && !parseWords(out.words).length) out.words = PRESETS.default.text;
    out.max = Number.isFinite(+s.max) ? Math.max(1, Math.min(MAX_MERGES, Math.round(+s.max))) : D.max;
    const probe = String(s.probe ?? D.probe).toLowerCase().replace(/[^a-z0-9']/g, '').slice(0, MAX_WORD_LEN);
    out.probe = probe || D.probe;
    const n = train(wordTypes(corpusWords(out)), out.max).rules.length;
    out.step = Number.isFinite(+s.step) ? Math.max(0, Math.min(n, Math.round(+s.step))) : 0;
    return out;
}

export function corpusWords(s) {
    return parseWords(s.corpus === 'custom' ? s.words : PRESETS[s.corpus].text);
}

export function derive(s) {
    const words = corpusWords(s), types = wordTypes(words);
    const { history, rules } = train(types, s.max);
    const at = history[s.step];
    const initial = history[0].total;
    return {
        words, types, history, rules, n: rules.length, at,
        next: at.best,                                         // the pair the next merge takes
        last: s.step > 0 ? rules[s.step - 1] : null,           // the merge just made
        vocab: vocabulary(types, rules, s.step),
        initial, total: at.total, ratio: initial / at.total,
        enc: encode(s.probe, rules, s.step),
        done: s.step >= rules.length,
    };
}

/** One line for the badge. */
export function describe(s, d) {
    const V = d.vocab.base.length + d.vocab.merged.length;
    return `${s.step} of ${d.n} merges · vocabulary ${V} · ${d.initial} → ${d.total} tokens (${d.ratio.toFixed(2)}×)`;
}
