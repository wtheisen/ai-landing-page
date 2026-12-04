const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/entropy-model.js');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('entropy of the presets', async () => {
    const { entropy, distributionOf, normalizeState, STATE_DEFAULTS } = await model();
    const H = preset => entropy(distributionOf(normalizeState({ ...STATE_DEFAULTS, preset })).p);
    near(H('fairCoin'), 1); near(H('fairDie'), Math.log2(6)); near(H('custom'), 2);
    near(H('biasedCoin'), -(0.9 * Math.log2(0.9) + 0.1 * Math.log2(0.1)));
    near(H('ballsInBag'), -(0.5 * Math.log2(0.5) + (1 / 3) * Math.log2(1 / 3) + (1 / 6) * Math.log2(1 / 6)));
    near(entropy([1, 0, 0]), 0);
});

test('dragging a bar keeps a distribution, and a bar at 100% comes down', async () => {
    const { setLinked } = await model();
    const q = setLinked([0.5, 0.3, 0.2], 0, 0.8);
    near(q[0], 0.8); near(q[1], 0.12); near(q[2], 0.08);
    const full = setLinked([0.5, 0.5], 0, 1);
    assert.deepEqual(full, [1, 0]);
    const back = setLinked(full, 0, 0.4);
    near(back[0], 0.4); near(back[1], 0.6);
    const three = setLinked([1, 0, 0], 0, 0.5);
    assert.deepEqual(three, [0.5, 0.25, 0.25]);
});

test('Huffman codes: prefix-free, and the average length is between H and H + 1', async () => {
    const { huffman, entropy } = await model();
    for (const p of [[0.5, 0.5], [0.9, 0.1], [0.3, 0.2, 0.18, 0.15, 0.1, 0.07], [0.5, 1 / 3, 1 / 6], [0.25, 0.25, 0.25, 0.25], [0.6, 0, 0.4]]) {
        const { codes, avg } = huffman(p), live = codes.filter(Boolean);
        for (const a of live) for (const b of live) if (a !== b) assert.ok(!b.startsWith(a), `${a} prefixes ${b}`);
        assert.ok(avg >= entropy(p) - 1e-9 && avg < entropy(p) + 1, String(p));
    }
    assert.deepEqual(huffman([0.5, 1 / 3, 1 / 6]).codes, ['0', '11', '10']);   // as the old page drew them
    assert.deepEqual(huffman([1, 0]).codes, ['0', null]);
    assert.deepEqual(huffman([0.6, 0, 0.4]).codes, ['1', null, '0']);
});

test('draws are seeded, follow p and never land on p = 0', async () => {
    const { draws } = await model();
    assert.deepEqual(draws([0.5, 0.5], 20, 3), draws([0.5, 0.5], 20, 3));
    assert.notDeepEqual(draws([0.5, 0.5], 20, 3), draws([0.5, 0.5], 20, 4));
    const out = draws([0.7, 0, 0.3], 5000, 1), hits = [0, 0, 0];
    out.forEach(i => hits[i]++);
    assert.equal(hits[1], 0);
    assert.ok(Math.abs(hits[0] / 5000 - 0.7) < 0.03, String(hits));
});

test('the average surprise of many draws approaches H', async () => {
    const { derive, normalizeState, STATE_DEFAULTS } = await model();
    const d = derive(normalizeState({ ...STATE_DEFAULTS, preset: 'loadedDie', draws: 10000 }));
    assert.ok(Math.abs(d.sample.avg - d.H) < 0.03, `${d.sample.avg} vs ${d.H}`);
    assert.equal(d.sample.running.length, 10000);
    near(d.avgCode, d.rows.reduce((a, r) => a + r.p * r.code.length, 0));
    assert.deepEqual(d.rows.map(r => r.code.length), [2, 2, 2, 3, 4, 4]);
});

test('outcomes added and removed; the bag', async () => {
    const { normalizeState, derive, withOutcomes, STATE_DEFAULTS } = await model();
    const at = (s, n) => normalizeState({ ...s, ...withOutcomes(s, n) });
    const s = at(STATE_DEFAULTS, 3);
    assert.deepEqual([s.p, s.n, derive(s).labels], [[0.5, 0.5, 0], 3, ['Heads', 'Tails', 'C']]);
    assert.deepEqual(at(s, 2), { ...STATE_DEFAULTS });   // back to the preset
    const die = normalizeState({ ...STATE_DEFAULTS, preset: 'fairDie' });
    assert.equal(die.n, 6);
    assert.deepEqual(derive(at(die, 7)).labels.slice(5), ['6', '7']);
    const b = at(normalizeState({ ...STATE_DEFAULTS, preset: 'ballsInBag' }), 4);
    assert.deepEqual([b.counts, derive(b).labels], [[3, 2, 1, 1], ['Red', 'Blue', 'Green', 'Purple']]);
    const empty = derive(normalizeState({ ...STATE_DEFAULTS, preset: 'ballsInBag', counts: [0, 0, 0], draws: 5 }));
    assert.deepEqual([empty.empty, empty.H, empty.sample], [true, 0, null]);
});
