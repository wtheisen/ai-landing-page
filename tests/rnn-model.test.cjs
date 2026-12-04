const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/rnn-model.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('one step: W_xh x_t is a column, h = tanh(z), p sums to 1', async () => {
    const m = await model(), { WEIGHTS: W } = await import('../static/js/rnn-weights.js');
    const hPrev = Array.from({ length: m.H }, (_, i) => (i % 3) / 3 - 0.3);
    const st = m.cellStep('d', hPrev);
    const x = m.VOCAB.indexOf('d');
    assert.deepEqual(st.wx, W.Wxh.map(r => r[x]));
    for (let i = 0; i < m.H; i++) {
        close(st.wh[i], W.Whh[i].reduce((a, w, j) => a + w * hPrev[j], 0));
        close(st.h[i], Math.tanh(st.wx[i] + st.wh[i] + W.bh[i]));
    }
    close(st.p.reduce((a, b) => a + b, 0), 1);
});

test('the trained network reads its corpus: right wherever the corpus itself decides the next character', async () => {
    const m = await model();
    for (const text of m.CORPUS) {
        const d = m.derive(m.normalizeState({ text }));
        // after "the " (cat or dog?) and "the cat " / "the dog " (sat or ate?) the corpus has two answers
        const open = new Set(text.startsWith('the ') ? [3, 7] : []);
        d.steps.filter(st => st.scored && !open.has(st.t) && st.t > 0).forEach(st => assert.ok(st.right, `${text} at ${st.t}`));
        assert.ok(d.loss < 0.3, `${text}: loss ${d.loss}`);
    }
});

test('memory: after "on the " it says mat for the cat and log for the dog', async () => {
    const m = await model();
    for (const [text, want] of [['the cat sat on the ', 'm'], ['the dog sat on the ', 'l']]) {
        const st = m.derive(m.normalizeState({ text, t: 18 })).at;
        assert.equal(st.pred, want, text);
        assert.ok(m.topK(st, 1)[0].p > 0.9);
    }
});

test('a cut before "dog" makes it forget: the log prediction is lost', async () => {
    const m = await model();
    const s = m.normalizeState({ text: 'the dog sat on the log.', t: 18, cut: 4 });
    const d = m.derive(s);
    assert.ok(d.steps[4].cut);
    assert.ok(d.steps[4].hPrev.every(v => v === 0));
    assert.notEqual(d.at.pred, 'l');
    assert.ok(d.right < d.scored);
});

test('context: starting fresh at the start is the whole text; the log prediction needs to reach back to the dog', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ text: 'the dog sat on the log.', t: 18 }));
    close(d.ctx[18][0], d.at.p[m.VOCAB.indexOf('l')]);
    close(d.ctx[18][4], m.derive(m.normalizeState({ text: 'the dog sat on the log.', cut: 4 })).steps[18].p[m.VOCAB.indexOf('l')]);
    const n = m.needed(d.ctx, 18);
    assert.ok(n >= 12, `needs ${n}`);   // back to the dog (d o g at 4–6)
    assert.equal(m.needed(m.derive(m.normalizeState({ text: 'abcabcabc', t: 7 })).ctx, 7), 1);
});

test('generate: the prompt continues until a full stop', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ text: 'the cat sat', mode: 'generate' }));
    assert.equal(d.steps.map(st => st.c).join(''), 'the cat sat on the mat.');
    assert.ok(d.steps.slice(11).every(st => st.generated));
    assert.ok(d.steps.slice(0, 11).every(st => !st.generated));
    assert.equal(d.scored, 10);   // only the prompt's own next characters are scored
    assert.equal(m.derive(m.normalizeState({ text: 'hello world', mode: 'generate' })).steps.map(st => st.c).join(''), 'hello world.');
});

test('generation stops at the length cap if it never predicts a full stop', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ text: 'abcabc', mode: 'generate' }));
    assert.ok(d.steps.length <= m.MAX_LEN);
    assert.ok(d.steps.at(-1).c === '.' || d.steps.length === m.MAX_LEN);
});

test('normalize: text is cleaned; bad values take defaults; t and cut stay inside the sequence', async () => {
    const m = await model();
    assert.equal(m.cleanText('The DOG, sat!'), 'the dog sat');
    const s = m.normalizeState({ text: 'Hello World!!', mode: 'x', t: 99, cut: 99 });
    assert.deepEqual(s, { text: 'hello world', mode: 'read', t: 10, cut: null });
    assert.equal(m.normalizeState({ text: '???' }).text, m.STATE_DEFAULTS.text);
    assert.equal(m.normalizeState({ text: 'x'.repeat(5) + 'a'.repeat(40) }).text.length, m.MAX_TEXT);
    assert.equal(m.normalizeState({ cut: 0 }).cut, null);
    assert.equal(m.normalizeState({ t: -3 }).t, 0);
});

test('describe says what the picked step reads and predicts', async () => {
    const m = await model();
    const s = m.normalizeState({}), d = m.derive(s);
    assert.equal(m.describe(s, d), "t = 19: reads '␣', predicts 'l' (100%), right");
});
