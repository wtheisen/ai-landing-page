/**
 * RNN visualizer model (no DOM). A small character RNN, trained by scripts/train_rnn.mjs on rnn-corpus.js:
 *   h_t = tanh(W_xh x_t + W_hh h_{t−1} + b_h),   y_t = W_hy h_t + b_y,   p_t = softmax(y_t)
 * x_t is one-hot over VOCAB, so W_xh x_t is just column x_t of W_xh.
 *
 * Modes: 'read' feeds the whole text and scores each prediction against the next character (teacher forcing);
 * 'generate' feeds the text as a prompt, then feeds each prediction back in until it predicts '.'.
 * `cut` = k zeroes the hidden state passed into step k, so the network forgets everything before it.
 */
import { CORPUS, VOCAB, HIDDEN } from './rnn-corpus.js';
import { WEIGHTS } from './rnn-weights.js';

export { CORPUS, VOCAB, HIDDEN };
export const V = VOCAB.length, H = HIDDEN;
export const MAX_TEXT = 28, MAX_LEN = 36;

export const EXAMPLES = [
    { text: 'the dog sat on the log.', label: 'the dog sat on the log.' },
    { text: 'the cat sat on the mat.', label: 'the cat sat on the mat.' },
    { text: 'the cat ate the rat.', label: 'the cat ate the rat.' },
    { text: 'hello world.', label: 'hello world.' },
    { text: 'abcabcabcabc.', label: 'abcabcabcabc.' },
    { text: 'the dog sat on the mat.', label: 'the dog … mat (a surprise)' },
];

/** Lower-case, keep only characters the network knows, cap the length. */
export function cleanText(t) {
    return [...String(t ?? '').toLowerCase()].filter(c => VOCAB.includes(c)).join('').slice(0, MAX_TEXT);
}

const softmax = y => { const m = Math.max(...y), e = y.map(v => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0); return e.map(v => v / s); };
const argmax = p => p.reduce((b, v, i) => (v > p[b] ? i : b), 0);

/** One step: every intermediate the Math tab shows. */
export function cellStep(c, hPrev, W = WEIGHTS) {
    const x = VOCAB.indexOf(c);
    const wx = W.Wxh.map(row => row[x]);
    const wh = W.Whh.map(row => row.reduce((a, w, j) => a + w * hPrev[j], 0));
    const z = wx.map((v, i) => v + wh[i] + W.bh[i]);
    const h = z.map(Math.tanh);
    const y = W.Why.map((row, k) => row.reduce((a, w, i) => a + w * h[i], W.by[k]));
    const p = softmax(y);
    return { c, x, hPrev, wx, wh, z, h, y, p, pred: VOCAB[argmax(p)] };
}

/** Run the sequence. Returns the steps; in generate mode the steps past the prompt are marked generated. */
export function run(s, W = WEIGHTS) {
    const steps = [];
    const chars = [...s.text];
    let h = new Array(H).fill(0);
    for (let t = 0; t < MAX_LEN; t++) {
        let c;
        if (t < chars.length) c = chars[t];
        else if (s.mode === 'generate' && t > 0 && steps[t - 1].c !== '.') c = steps[t - 1].pred;
        else break;
        const hIn = s.cut === t ? new Array(H).fill(0) : h;
        const st = cellStep(c, hIn, W);
        st.t = t;
        st.generated = t >= chars.length;
        st.cut = s.cut === t && t > 0;
        steps.push(st);
        h = st.h;
    }
    // what came next, and the loss against it (read mode, or the prompt part of generate mode)
    for (let t = 0; t < steps.length; t++) {
        const next = t + 1 < steps.length ? steps[t + 1].c : null;
        steps[t].next = next;
        steps[t].scored = next != null && !steps[t + 1].generated;
        steps[t].loss = steps[t].scored ? -Math.log(Math.max(steps[t].p[VOCAB.indexOf(next)], 1e-12)) : null;
        steps[t].right = steps[t].scored ? steps[t].pred === next : null;
    }
    return steps;
}

/** The top k predictions of a step, most likely first. */
export function topK(st, k = 5) {
    return st.p.map((p, i) => ({ c: VOCAB[i], p })).sort((a, b) => b.p - a.p).slice(0, k);
}

/**
 * How much context each prediction needs. ctx[t][k] = the probability step t gives its target when the network
 * starts fresh (h = 0) at step k, so it sees only characters k … t. k = 0 is the whole text. The target is the next
 * character where the text has one, else the prediction made with the whole text. Where the probability jumps as
 * k moves left, the character there is what the prediction remembers.
 */
export function context(steps, W = WEIGHTS) {
    const T = steps.length, out = steps.map(() => new Array(T).fill(null));
    const target = steps.map(st => VOCAB.indexOf(st.next != null && !steps[st.t + 1].generated ? st.next : st.pred));
    for (let k = 0; k < T; k++) {
        let h = new Array(H).fill(0);
        for (let t = k; t < T; t++) {
            const st = cellStep(steps[t].c, h, W);
            out[t][k] = st.p[target[t]];
            h = st.h;
        }
    }
    return out;
}

/** The shortest context, counted back from t, that gives the target at least `level` probability (null: none does). */
export function needed(ctx, t, level = 0.5) {
    for (let k = t; k >= 0; k--) if (ctx[t][k] >= level) return t - k + 1;
    return null;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { text: 'the dog sat on the log.', mode: 'read', t: 18, cut: null };

/**
 * The old page's params: base.njk's URLStateManager saved its selects (id minus -select, or the whole id) and rewrote
 * the URL on every load: rnn-task, rnn-example (0, 1, 2), rnn-hidden-dim and rnn-embed-dim. The sizes have no meaning
 * now (the network is trained at one size) and drop. rnn-example lands in `text` as a digit, which normalizeState turns
 * into that example's label used as a prompt; any rnn-task lands in `mode` and means generate (every old task showed
 * the network producing output).
 */
export const LEGACY_PARAMS = { 'rnn-example': 'text', 'rnn-task': 'mode' };
const OLD_EXAMPLES = ['hello world', 'the cat sat', 'abcabc'];
const OLD_TASKS = ['text-generation', 'sentiment', 'translation', 'ner', 'summarization'];

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    let t = Number.isInteger(s.t) ? s.t : D.t;
    if (typeof s.text === 'string' && /^\d+$/.test(s.text)) {   // an old ?rnn-example=
        out.text = OLD_EXAMPLES[+s.text] ?? OLD_EXAMPLES[0];
        t = out.text.length - 1;
    } else {
        const text = typeof s.text === 'string' ? cleanText(s.text) : D.text;
        out.text = text.length ? text : D.text;
    }
    out.mode = s.mode === 'generate' || OLD_TASKS.includes(s.mode) ? 'generate' : 'read';
    const len = run({ text: out.text, mode: out.mode, cut: null }).length;
    const cut = Number.isInteger(s.cut) ? s.cut : null;
    out.cut = cut != null && cut >= 1 && cut < len ? cut : null;
    out.t = Math.max(0, Math.min(len - 1, t));
    return out;
}

export function derive(s) {
    const steps = run(s);
    const scored = steps.filter(st => st.scored);
    const loss = scored.length ? scored.reduce((a, st) => a + st.loss, 0) / scored.length : null;
    const right = scored.filter(st => st.right).length;
    return { steps, at: steps[Math.min(s.t, steps.length - 1)], loss, right, scored: scored.length, ctx: context(steps) };
}

/** A one-line summary of the picked step. */
export function describe(s, d) {
    const st = d.at, show = c => (c === ' ' ? '␣' : c);
    const top = topK(st, 1)[0];
    let line = `t = ${st.t + 1}: reads '${show(st.c)}', predicts '${show(top.c)}' (${Math.round(top.p * 100)}%)`;
    if (st.scored) line += st.right ? ', right' : `; the text has '${show(st.next)}'`;
    return line;
}
