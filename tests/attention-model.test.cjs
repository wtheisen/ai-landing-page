const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = () => import('../static/js/attention-model.js');
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'static/data/attention', f + '.json'), 'utf8'));
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('attention by hand: 2 tokens, d = 2', async () => {
    const m = await model();
    const Q = [[1, 0], [0, 2]], K = [[1, 1], [0, 1]], V = [[1, 0], [0, 1]];
    const a = m.attend({ Q, K, V }, false);
    assert.deepEqual(a.scores, [[1, 0], [2, 2]]);
    close(a.scaled[0][0], 1 / Math.SQRT2);
    const w0 = Math.exp(1 / Math.SQRT2) / (Math.exp(1 / Math.SQRT2) + 1);
    close(a.weights[0][0], w0);
    close(a.weights[1][0], 0.5);
    close(a.output[0][0], w0);
    close(a.output[0][1], 1 - w0);
});

test('the causal mask: a token sees only itself and earlier tokens', async () => {
    const m = await model();
    const a = m.attend({ Q: [[1], [1], [1]], K: [[1], [2], [3]], V: [[1], [2], [3]] }, true);
    assert.deepEqual(a.weights[0], [1, 0, 0]);
    assert.equal(a.weights[1][2], 0);
    assert.equal(a.masked[0][1], -Infinity);
    a.weights.forEach(r => close(r.reduce((x, y) => x + y, 0), 1));
});

test('recomputed from the stored Q and K, the weights match the models own (GPT-2 causal, BERT not)', async () => {
    const m = await model();
    for (const [src, f] of [['gpt2', 'gpt2-0'], ['bert', 'bert-1']]) {
        const data = load(f);
        for (const [layer, head] of [[0, 0], [4, 11], [11, 7]]) {
            const h = m.modelHead(data, layer, head), a = m.attend(h, m.SOURCES[src].causal);
            a.weights.forEach((r, i) => r.forEach((w, j) => close(w, h.stored[i][j], 5e-4)));
        }
    }
});

test('derive: the default head is GPT-2 layer 4 head 11, where "sat" looks at "cat"', async () => {
    const m = await model();
    const s = m.normalizeState(m.STATE_DEFAULTS), d = m.derive(s, load('gpt2-0'));
    assert.deepEqual(d.tokens, ['The', 'cat', 'sat', 'on', 'the', 'mat']);
    assert.equal(d.tokens[d.top[0].j], 'cat');
    assert.ok(d.row[1] > 0.9);
    assert.equal(m.describe(s, d), 'GPT-2 · layer 4 · head 11 · "sat" attends most to "cat" (1.00)');
    assert.deepEqual(m.derive(s, null), { loading: true });
});

test('toy: embeddings depend only on the word; Q = W_Q e', async () => {
    const m = await model();
    const h = m.toyHead(['the', 'cat', 'the'], 4);
    assert.deepEqual(h.E[0], h.E[2]);
    assert.equal(h.E[0].length, 4);
    for (let i = 0; i < 4; i++) close(h.Q[1][i], h.WQ[i].reduce((a, w, j) => a + w * h.E[1][j], 0));
    const s = m.normalizeState({ source: 'toy', text: 'the cat sat', dim: 6, causal: true, query: 1 }), d = m.derive(s);
    assert.equal(d.d, 6);
    assert.equal(d.row[2], 0);
});

test('normalize: bad values take defaults; the query stays inside the sentence; masked only when causal', async () => {
    const m = await model();
    const s = m.normalizeState({ source: 'x', sentence: 'y', layer: 40, head: -2, query: 50, view: 'z', stage: 'q', dim: 5, text: 'a' });
    assert.deepEqual(s, { source: 'gpt2', sentence: 'cat', layer: 11, head: 0, query: 5, view: 'lines', stage: null, text: 'the cat sat on the mat', dim: 4, causal: false });
    assert.equal(m.normalizeState({ source: 'bert', query: 7 }).query, 7);
    assert.equal(m.normalizeState({ source: 'bert', stage: 'masked' }).stage, 'weights');
    assert.equal(m.normalizeState({ source: 'gpt2', stage: 'masked' }).stage, 'masked');
    assert.equal(m.toyWords('One, two! three four five six seven eight nine').length, m.MAX_TOY_WORDS);
});

test('the gallery: every head of a layer', async () => {
    const m = await model();
    const w = m.layerWeights(load('gpt2-0'), 4, true);
    assert.equal(w.length, 12);
    close(w[11][2][1], m.derive(m.normalizeState(m.STATE_DEFAULTS), load('gpt2-0')).row[1]);
});
