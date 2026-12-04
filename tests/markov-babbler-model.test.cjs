const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/markov-babbler-model.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('tokenize: lower-case words, sentence ends as a token, other punctuation dropped', async () => {
    const m = await model();
    assert.deepEqual(m.tokenize("Jack's hill, up-top! Who? Me..."), ["jack's", 'hill', 'up-top', '.', 'who', '.', 'me', '.']);
});

test('probabilities are counts over the context count', async () => {
    const m = await model();
    const mod = m.build(m.tokenize('the cat sat. the cat ran. the dog sat.'), 1);
    const c = m.candidates(mod, ['the']);
    assert.deepEqual(c.map(x => [x.word, x.count]), [['cat', 2], ['dog', 1]]);
    close(c[0].p, 2 / 3);
    close(m.entropy(c), -(2 / 3) * Math.log2(2 / 3) - (1 / 3) * Math.log2(1 / 3));
    assert.deepEqual(m.candidates(m.build(m.tokenize('the cat sat. the cat ran.'), 2), ['the', 'cat']).map(x => x.word), ['sat', 'ran']);
});

test('sentence starts follow a full stop and hold no full stop', async () => {
    const m = await model();
    const mod = m.build(m.tokenize('a b. c d e. f.'), 2);
    assert.deepEqual(mod.starts, ['a b', 'c d']);
});

test('generation is reproducible from the roll, and every word is a candidate of its context', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'stories', order: 2, roll: 5 });
    const a = m.derive(s), b = m.derive(s);
    assert.deepEqual(a.steps.map(x => x.word), b.steps.map(x => x.word));
    assert.equal(a.steps.length, s.length);
    a.steps.filter(st => st.cands).forEach(st => assert.ok(st.cands.some(c => c.word === st.word)));
    assert.notDeepEqual(m.derive({ ...s, roll: 6 }).steps.map(x => x.word), a.steps.map(x => x.word));
});

test('a pick replaces the draw at its position; earlier words stay', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'nursery', order: 1, roll: 2 });
    const d = m.derive(s), i = d.steps.findIndex((st, j) => j > 3 && st.cands && st.cands.length > 1);
    assert.ok(i > 0, 'a position with two candidates');
    const alt = d.steps[i].cands.find(c => c.word !== d.steps[i].word);
    const s2 = m.normalizeState({ ...s, picks: { [i]: alt.word } }), d2 = m.derive(s2);
    assert.equal(d2.steps[i].word, alt.word);
    assert.ok(d2.steps[i].picked);
    assert.deepEqual(d2.steps.slice(0, i).map(x => x.word), d.steps.slice(0, i).map(x => x.word));
});

test('a start word picks a sentence beginning with it', async () => {
    const m = await model();
    for (const start of ['humpty', 'mary', 'twinkle']) {
        const d = m.derive(m.normalizeState({ start, order: 3 }));
        assert.equal(d.steps[0].word, start);
        assert.ok(d.steps.slice(0, 3).every(st => st.start));
    }
});

test('higher order copies longer runs of the corpus', async () => {
    const m = await model();
    const copy = o => m.derive(m.normalizeState({ corpus: 'nursery', order: o, roll: 1 })).copied;
    assert.ok(copy(4) >= copy(1));
    assert.ok(m.derive(m.normalizeState({ order: 4 })).singleShare > m.derive(m.normalizeState({ order: 1 })).singleShare);
});

test('backoff: at the end of the corpus a shorter context is used', async () => {
    const m = await model();
    const mod = m.build(m.tokenize('a b c d'), 2);
    const steps = m.generate(mod, { roll: 1, start: '', length: 8, picks: {} });
    assert.deepEqual(steps.map(x => x.word).slice(0, 4), ['a', 'b', 'c', 'd']);
    assert.equal(steps.length, 4);   // 'c d' and 'd' never continue: it stops
    const mod2 = m.build(m.tokenize('x z w. q z'), 2);   // 'q z' ends the corpus, but 'z' alone continues
    const st = m.generate(mod2, { roll: 1, start: 'x', length: 8, picks: {} });
    assert.deepEqual(st.map(x => x.word), ['x', 'z', 'w', '.', 'q', 'z', 'w', '.']);
    assert.equal(st[6].used, 1);
    assert.deepEqual(st[6].ctx, ['z']);
});

test('normalize: bad values take defaults; picks must be words of the corpus; at stays inside', async () => {
    const m = await model();
    const s = m.normalizeState({ corpus: 'x', order: 9, length: 3, roll: -4, start: 'zzz', picks: { 3: 'jack', 4: 'zzz', x: 'jack' }, at: 500, sweep: true });
    assert.deepEqual([s.corpus, s.order, s.length, s.roll, s.start, s.picks, s.at, s.sweep], ['nursery', 4, 10, 1, '', { 3: 'jack' }, 9, true]);
    assert.equal(m.normalizeState({ at: null, sweep: true }).sweep, false);
    assert.equal(m.derive(m.normalizeState(m.STATE_DEFAULTS)).step.cands.length, 25);   // the default opens on a word with many candidates
    assert.equal(m.normalizeState({ corpus: 'custom', text: 'too short' }).text, 'too short');
});

test('asText capitalizes sentences', async () => {
    const m = await model();
    assert.equal(m.asText(['the', 'cat', '.', 'a', 'dog']), 'The cat. A dog');
});
