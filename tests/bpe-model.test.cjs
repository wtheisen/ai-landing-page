const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/bpe-model.js');

test('parse words: separators, repeats, cleaning, limits', async () => {
    const m = await model();
    assert.deepEqual(m.parseWords('Low×2, new  WIDE!'), ['low', 'low', 'new', 'wide']);
    assert.deepEqual(m.parseWords('a*3 b x2'), ['a', 'a', 'a', 'b', 'b']);
    assert.equal(m.parseWords('w '.repeat(60)).length, m.MAX_WORDS);
    assert.equal(m.parseWords('x'.repeat(30))[0].length, m.MAX_WORD_LEN);
    assert.deepEqual(m.parseWords('?? ,,'), []);
});

test('pair counts are weighted by how often each word occurs', async () => {
    const m = await model();
    const types = m.wordTypes(m.parseWords('low×5 lower×2'));
    const pairs = m.countPairs(types, types.map(t => m.split(t.word)));
    const get = (a, b) => pairs.find(p => p.a === a && p.b === b)?.count;
    assert.equal(get('l', 'o'), 7);
    assert.equal(get('w', '_'), 5);
    assert.equal(get('e', 'r'), 2);
});

test('the classic example (Sennrich et al.): es, est, est_, lo, low, …', async () => {
    const m = await model();
    const { rules } = m.train(m.wordTypes(m.parseWords(m.PRESETS.classic.text)), 10);
    assert.deepEqual(rules.slice(0, 5).map(r => [r.merged, r.count]), [['es', 9], ['est', 9], ['est_', 9], ['lo', 7], ['low', 7]]);
});

test('ties go to the pair seen first; merging is left to right without overlaps', async () => {
    const m = await model();
    const { rules } = m.train(m.wordTypes(['ab', 'cd']), 1);
    assert.equal(rules[0].merged, 'ab');
    assert.deepEqual(m.applyMerge(['a', 'a', 'a', '_'], 'a', 'a'), ['aa', 'a', '_']);
});

test('each merge adds one token to the vocabulary and the corpus shrinks by the pair count', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'classic', max: 30 });
    for (let k = 0; k < 6; k++) {
        const d = m.derive({ ...s, step: k }), d2 = m.derive({ ...s, step: k + 1 });
        assert.equal(d2.vocab.merged.length, d.vocab.merged.length + 1);
        assert.equal(d.total - d2.total, d.next.count);   // no overlaps in this corpus
    }
    const d = m.derive({ ...s, step: 0 });
    assert.deepEqual(d.vocab.base, ['l', 'o', 'w', 'e', 'r', 'n', 's', 't', 'i', 'd', '_']);
});

test('training stops when every word is one token, even below the merge limit', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'default', max: 30, step: 30 }), d = m.derive(s);
    assert.equal(d.n, 15);
    assert.equal(s.step, 15);
    assert.ok(d.done && d.next === null);
    assert.ok(d.at.tokens.every(tk => tk.length === 1));
});

test('encode a new word with the rules learned so far, in order', async () => {
    const m = await model();
    const { rules } = m.train(m.wordTypes(m.parseWords(m.PRESETS.classic.text)), 15);
    const e = m.encode('lowest', rules, 15);
    assert.deepEqual(e.tokens, ['low', 'est_']);
    assert.deepEqual(e.trace.map(t => t.tokens.join(' ')), ['l o w e s t _', 'l o w es t _', 'l o w est _', 'l o w est_', 'lo w est_', 'low est_']);
    assert.deepEqual(m.encode('lowest', rules, 0).tokens, ['l', 'o', 'w', 'e', 's', 't', '_']);
    assert.deepEqual(m.encode('zebra', rules, 15).tokens, ['z', 'e', 'b', 'r', 'a', '_']);   // unknown letters stay as characters
});

test('normalize: bad values take defaults; the step stays inside the merges there are', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'nope', max: 99, step: -2, probe: 'Lo-west!' });
    assert.deepEqual(s, { corpus: 'default', words: '', max: 30, step: 0, probe: 'lowest' });
    assert.equal(m.normalizeState({ corpus: 'custom', words: '' }).words, m.PRESETS.default.text);
    assert.equal(m.normalizeState({ max: 3, step: 9 }).step, 3);
    assert.equal(m.normalizeState({ probe: '!!' }).probe, 'lower');
});

test('describe: merges, vocabulary, compression', async () => {
    const m = await model();
    const s = m.normalizeState({ step: 2 }), d = m.derive(s);
    assert.equal(m.describe(s, d), '2 of 10 merges · vocabulary 13 · 27 → 21 tokens (1.29×)');
});
