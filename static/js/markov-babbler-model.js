/**
 * Markov babbler model (no DOM). A word n-gram model: the next word depends only on the last `order` words (the
 * context), with P(w | context) = count(context w) / count(context), counted in the corpus.
 *
 * Text is lower-cased words; a sentence end (. ! ?) is its own token '.', so the model learns where sentences stop
 * and start. Generation is reproducible: the word at position i is drawn with a generator seeded by (roll, i), and
 * `picks` lets the reader choose a word at any position instead (later words are drawn again from there).
 * If a context never occurs (only possible at the very end of the corpus) the model backs off to a shorter one.
 */
import { CORPORA, CORPUS_ORDER } from './markov-babbler-corpora.js';
import { rng } from './lib/datasets.js';

export { CORPORA, CORPUS_ORDER };
export const END = '.';
export const MIN_ORDER = 1, MAX_ORDER = 4, MIN_LEN = 10, MAX_LEN = 100;
export const MAX_TEXT = 6000;

/** Words and sentence ends. Apostrophes and hyphens inside words stay; other punctuation goes. */
export function tokenize(text) {
    return String(text ?? '').toLowerCase()
        .replace(/[!?]+/g, '.').replace(/\.+/g, ' . ')
        .replace(/[^a-z0-9'\-. ]+/g, ' ')
        .split(/\s+/).map(w => w.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
}

/** The model: for every context length 1…order, context → Map(next word → count), in the order first seen. */
export function build(tokens, order) {
    const tables = [];
    for (let k = 1; k <= order; k++) {
        const t = new Map();
        for (let i = 0; i + k < tokens.length; i++) {
            const ctx = tokens.slice(i, i + k).join(' '), next = tokens[i + k];
            if (!t.has(ctx)) t.set(ctx, new Map());
            const m = t.get(ctx); m.set(next, (m.get(next) || 0) + 1);
        }
        tables[k] = t;
    }
    // sentence starts: the first `order` words after a '.', or the corpus start, that contain no '.'
    const starts = [];
    for (let i = 0; i + order <= tokens.length; i++) {
        if (i > 0 && tokens[i - 1] !== END) continue;
        const ctx = tokens.slice(i, i + order);
        if (ctx.includes(END)) continue;
        const key = ctx.join(' ');
        if (!starts.includes(key)) starts.push(key);
    }
    return { order, tables, starts, tokens, vocab: [...new Set(tokens)] };
}

/** Candidates for a context: [{ word, count, p }], most likely first (ties: first seen). */
export function candidates(model, ctxWords) {
    const m = model.tables[ctxWords.length]?.get(ctxWords.join(' '));
    if (!m) return [];
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    return [...m].map(([word, count]) => ({ word, count, p: count / total })).sort((a, b) => b.count - a.count);
}

export const entropy = cands => -cands.reduce((a, c) => a + (c.p > 0 ? c.p * Math.log2(c.p) : 0), 0);

/** Draw from candidates with a uniform u in [0, 1). */
export function draw(cands, u) {
    let acc = 0;
    for (const c of cands) { acc += c.p; if (u < acc) return c.word; }
    return cands[cands.length - 1].word;
}

const uAt = (roll, i) => rng((roll * 7919 + i * 104729 + 1) >>> 0)();

/**
 * Generate. steps[i] = { word, ctx (the words it was drawn from), cands, used (context length actually used, < order
 * when it backed off), picked (chosen by the reader), u }. The first `order` words are the starting context.
 */
export function generate(model, { roll, start, length, picks }) {
    const order = model.order;
    let starts = model.starts.filter(k => !start || k.split(' ')[0] === start);
    if (!starts.length) starts = model.starts.length ? model.starts : [...model.tables[order].keys()];
    const first = starts[Math.floor(uAt(roll, -1) * starts.length)].split(' ');
    const words = [...first];
    const steps = first.map(word => ({ word, start: true }));
    while (words.length < length) {
        const i = words.length;
        let used = order, cands = [];
        for (; used >= 1; used--) { cands = candidates(model, words.slice(i - used)); if (cands.length) break; }
        if (!cands.length) break;   // nothing ever follows anything: an empty model
        const ctx = words.slice(i - used);
        const pick = picks?.[i];
        const u = uAt(roll, i);
        const picked = pick != null && cands.some(c => c.word === pick);
        const word = picked ? pick : draw(cands, u);
        words.push(word);
        steps.push({ word, ctx, cands, used, picked, u });
    }
    return steps;
}

/** Render tokens as text: '.' closes a sentence; the next word is capitalized. */
export function asText(words) {
    let out = '', cap = true;
    for (const w of words) {
        if (w === END) { out += '.'; cap = true; continue; }
        out += (out ? ' ' : '') + (cap ? w[0].toUpperCase() + w.slice(1) : w);
        cap = false;
    }
    return out;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { corpus: 'nursery', text: '', order: 1, start: '', length: 50, roll: 1, picks: {}, at: 6, sweep: false };   // word 7: 'clock', one of 25 words seen after 'the'

/**
 * The old page's params: base.njk's URLStateManager saved its two selects (id minus -select), rewriting the URL on
 * every load: `corpus` (nursery, shakespeare, tech, stories, scifi, custom) and `seed`, the seed word (`__random__` for
 * none). The order and length steppers and the custom text were never saved; the old generation was random.
 */
export const LEGACY_PARAMS = { corpus: 'corpus', seed: 'start' };

export function migrateState(s) { return s; }

export function corpusText(s) { return s.corpus === 'custom' ? s.text : CORPORA[s.corpus].text; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    out.corpus = CORPORA[s.corpus] || s.corpus === 'custom' ? s.corpus : D.corpus;
    out.text = typeof s.text === 'string' ? s.text.slice(0, MAX_TEXT) : '';
    if (out.corpus === 'custom' && tokenize(out.text).filter(w => w !== END).length < 10) out.text = out.text || CORPORA.nursery.text;
    const int = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    out.order = int(s.order, MIN_ORDER, MAX_ORDER, D.order);
    out.length = int(s.length, MIN_LEN, MAX_LEN, D.length);
    out.roll = int(s.roll, 1, 1e9, D.roll);
    const model = build(tokenize(corpusText(out)), out.order);
    const start = String(s.start ?? '').toLowerCase().trim();
    out.start = start && model.starts.some(k => k.split(' ')[0] === start) ? start : '';
    out.picks = {};
    if (s.picks && typeof s.picks === 'object') {
        for (const [k, v] of Object.entries(s.picks)) if (/^\d+$/.test(k) && +k < out.length && typeof v === 'string' && model.vocab.includes(v)) out.picks[k] = v;
    }
    const n = generate(model, out).length;
    out.at = Number.isInteger(s.at) && s.at >= 0 ? Math.min(s.at, n - 1) : null;
    out.sweep = !!s.sweep && out.at !== null;
    return out;
}

export function derive(s) {
    const tokens = tokenize(corpusText(s)), model = build(tokens, s.order);
    const steps = generate(model, s);
    const at = s.at === null ? steps.length - 1 : s.at;
    const step = steps[at];
    const ctxs = [...model.tables[s.order].values()];
    const single = ctxs.filter(m => m.size === 1).length;
    const startWords = [...new Set(model.starts.map(k => k.split(' ')[0]))].sort();
    return {
        tokens, model, steps, at, step, startWords,
        words: tokens.filter(w => w !== END).length,
        contexts: ctxs.length, single, singleShare: ctxs.length ? single / ctxs.length : 0,
        H: step.cands ? entropy(step.cands) : null,
        backedOff: steps.filter(st => st.used && st.used < s.order).length,
        copied: longestCopy(tokens, steps.map(st => st.word)),
    };
}

/** The longest run of generated words that also appears word for word in the corpus. */
export function longestCopy(tokens, words) {
    const corpus = ' ' + tokens.join(' ') + ' ';
    let best = 0;
    for (let i = 0; i < words.length; i++) {
        let j = i + best + 1;
        while (j <= words.length && corpus.includes(' ' + words.slice(i, j).join(' ') + ' ')) { best = j - i; j++; }
    }
    return best;
}

const show = w => (w === END ? '·' : w);
export function describe(s, d) {
    const st = d.step;
    if (!st.cands) return `order ${s.order} · word ${d.at + 1} is part of the starting context`;
    return `order ${s.order} · "${st.ctx.map(show).join(' ')}" → ${st.cands.length} candidate${st.cands.length === 1 ? '' : 's'} · H = ${d.H.toFixed(2)} bits`;
}
