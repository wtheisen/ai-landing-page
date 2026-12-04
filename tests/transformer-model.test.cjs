const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = () => import('../static/js/transformer-model.js');
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('weights from Q and K: by hand, with the mask and a temperature', async () => {
    const m = await model();
    const { scores, weights } = m.weightsFromQK([[1, 0], [0, 2]], [[1, 1], [0, 1]], false);
    assert.deepEqual(scores, [[1, 0], [2, 2]]);
    close(weights[0][0], Math.exp(1 / Math.SQRT2) / (Math.exp(1 / Math.SQRT2) + 1));
    close(weights[1][0], 0.5);
    const c = m.weightsFromQK([[1], [1]], [[1], [5]], true);
    assert.deepEqual(c.weights[0], [1, 0]);
    const hot = m.weightsFromQK([[1, 0]], [[3, 0], [0, 0]], false, 2).weights[0];
    close(hot[0], Math.exp(3 / Math.SQRT2 / 2) / (Math.exp(3 / Math.SQRT2 / 2) + 1));
});

test('reheat is the same as dividing the scores by T', async () => {
    const m = await model();
    const z = [2, 0.5, -1], T = 3;
    const fromScores = m.softmax(z.map(v => v / T)), fromWeights = m.reheat([m.softmax(z)], T)[0];
    fromScores.forEach((v, i) => close(v, fromWeights[i], 1e-4));
    assert.deepEqual(m.reheat([[0.25, 0.75]], 1), [[0.25, 0.75]]);
    close(m.reheat([[0.5, 0.5001]], 1)[0].reduce((a, b) => a + b), 1);
});

test('every head, every model: the weights computed from Q and K match the stored ones', async () => {
    const m = await model();
    for (const arch of m.ARCH_ORDER) {
        for (const sentence of m.SENTENCE_ORDER) {
            const data = load(m.dataFile(arch, sentence));
            for (const b of m.blocksOf(arch)) {
                for (const l of [0, m.ARCHS[arch].layers - 1]) {
                    for (let h = 0; h < m.ARCHS[arch].heads; h++) {
                        const W = m.headWeights(data, arch, b, l, h).weights, S = m.headRecord(data, arch, b, l, h).attention_weights;
                        W.forEach((r, i) => r.forEach((v, j) => close(v, S[i][j], 3e-4)));
                    }
                }
            }
        }
    }
});

test('token counts used before the data loads match the files', async () => {
    const m = await model();
    for (const arch of m.ARCH_ORDER) for (const sentence of m.SENTENCE_ORDER) {
        const data = load(m.dataFile(arch, sentence));
        for (const b of m.blocksOf(arch)) assert.equal(m.queryCount(arch, sentence, b), m.tokensOf(data, arch, b).rows.length, `${arch} ${sentence} ${b}`);
    }
});

test('reading a head: next token, previous token, the first token, aligned', async () => {
    const m = await model();
    const t = ['a', 'b', 'c', 'd'];
    const shift = k => t.map((_, i) => t.map((_, j) => (j === Math.max(0, Math.min(3, i + k)) ? 1 : 0)));
    assert.equal(m.headPattern(shift(1), t, t, 'self').kind, 'next');
    assert.equal(m.headPattern(shift(-1), t, t, 'self').kind, 'previous');
    assert.equal(m.headPattern(t.map(() => [1, 0, 0, 0]), t, t, 'self').kind, 'first');
    assert.equal(m.headPattern(t.map(() => [0.25, 0.25, 0.25, 0.25]), t, t, 'self').kind, 'broad');
    const eye = t.map((_, i) => t.map((_, j) => (i === j ? 0.9 : 0.1 / 3)));
    assert.equal(m.headPattern(eye, t, t, 'cross').kind, 'aligned');
    // BERT layer 2 head 0 (the default) looks at the next token
    const data = load(m.dataFile('bert', 'cat'));
    assert.equal(m.derive(m.normalizeState({}), data).pattern.kind, 'next');
    assert.equal(m.describe(m.normalizeState({}), { pattern: { label: 'x' } }), 'BERT · layer 2 · head 0 · x');
});

test('parameter counts: BERT base 110 M, GPT-2 small 124 M, MarianMT 75 M', async () => {
    const m = await model();
    close(m.parameters('bert').total / 1e6, 109.5, 0.1);
    close(m.parameters('gpt2').total / 1e6, 124.4, 0.1);
    close(m.parameters('original').total / 1e6, 74.7, 0.1);
});

test('derive: loading without data; the query row sums to 1; temperature flattens it', async () => {
    const m = await model();
    assert.deepEqual(m.derive(m.normalizeState({}), null), { loading: true });
    const data = load(m.dataFile('original', 'cat'));
    const s = m.normalizeState({ arch: 'original', block: 'cross', layer: 3, head: 5, query: 2 });
    const d = m.derive(s, data);
    close(d.row.reduce((a, b) => a + b, 0), 1, 1e-9);
    assert.equal(d.cols.length, 7);
    assert.equal(d.rows.length, 10);
    const hot = m.derive({ ...s, temp: 5 }, data);
    assert.ok(hot.entropy > d.entropy);
    assert.ok(m.describe(s, d).includes('cross-attention layer 3'));
});

test('normalize: arch-specific bounds and blocks', async () => {
    const m = await model();
    const s = m.normalizeState({ arch: 'original', layer: 11, head: 11, block: 'self', query: 99, temp: 9 });
    assert.deepEqual([s.layer, s.head, s.block, s.query, s.temp], [5, 7, 'enc', 6, 5]);
    const g = m.normalizeState({ arch: 'gpt2', block: 'cross', sentence: 'kitties', query: 99, temp: 0.04 });
    assert.deepEqual([g.block, g.query, g.temp], ['dec', 6, 0.1]);
    assert.equal(m.normalizeState({ arch: 'bert', block: 'cross' }).block, 'enc');
});
