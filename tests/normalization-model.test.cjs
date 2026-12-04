const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/normalization-model.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('the tensor is seeded: same settings, same values; a new seed, new values', async () => {
    const m = await model();
    const s = m.normalizeState({});
    assert.deepEqual(m.makeTensor(s), m.makeTensor(s));
    assert.notDeepEqual(m.makeTensor(s).x, m.makeTensor({ ...s, seed: 2 }).x);
});

test('group sizes and counts for every layer, image layout [2, 4, 4], G = 2', async () => {
    const m = await model();
    const s = m.normalizeState({ N: 2, C: 4, S: 4, G: 2 });
    const want = { batch: [8, 4], layer: [16, 2], instance: [4, 8], group: [8, 4], rms: [16, 2] };
    for (const [norm, [size, count]] of Object.entries(want)) {
        const t = { ...s, norm };
        assert.equal(m.members(t, [1, 2, 3]).length, size, norm);
        assert.equal(m.applyNorm(t, m.makeTensor(t)).stats.size, count, norm);
        const d = m.describe(t);
        assert.deepEqual([d.size, d.groups], [size, count], norm);
    }
});

test('sequence layout: LN and RMSNorm normalize one token over its features; BN one feature over every token', async () => {
    const m = await model();
    const s = m.normalizeState({ layout: 'sequence', N: 2, C: 6, S: 5, norm: 'layer' });
    const g = m.members(s, [1, 3, 2]);
    assert.equal(g.length, 6);
    assert.ok(g.every(([n, , t]) => n === 1 && t === 2));
    assert.equal(m.members({ ...s, norm: 'batch' }, [1, 3, 2]).length, 10);
    assert.equal(m.normalizeState({ layout: 'sequence', norm: 'group' }).norm, 'layer');
});

test('every group comes out with mean 0 and variance 1 (before γ, β); RMSNorm with mean square 1', async () => {
    const m = await model();
    for (const norm of m.NORM_ORDER) {
        const s = m.normalizeState({ norm, affine: false, eps: -8, N: 3, C: 6, S: 5, G: 3, seed: 7 });
        const T = m.makeTensor(s), { y } = m.applyNorm(s, T);
        const seen = new Set();
        for (let n = 0; n < s.N; n++) for (let c = 0; c < s.C; c++) for (let t = 0; t < s.S; t++) {
            const key = m.groupOf(norm, s.layout, n, c, t, s.C, s.G);
            if (seen.has(key)) continue;
            seen.add(key);
            const vals = m.members(s, [n, c, t]).map(([a, b, d]) => y[a][b][d]), st = m.stats(vals);
            if (norm === 'rms') close(st.meanSq, 1, 1e-6);
            else { close(st.mean, 0, 1e-9); close(st.variance, 1, 1e-6); }
        }
    }
});

test('the affine step: y = γ x̂ + β, and RMSNorm has no β', async () => {
    const m = await model();
    const s = m.normalizeState({ norm: 'layer', pick: [1, 2, 0] }), d = m.derive(s);
    close(d.at.y, d.at.gamma * d.at.xhat + d.at.beta);
    const r = m.derive({ ...s, norm: 'rms' });
    close(r.at.y, r.at.gamma * r.at.xhat);
    const off = m.derive({ ...s, affine: false });
    close(off.at.y, off.at.xhat);
});

test('BatchNorm keeps the per-sample shift that LayerNorm removes', async () => {
    const m = await model();
    const s = m.normalizeState({ N: 2, C: 4, S: 4, affine: false, spread: 0.5 });
    const mean = (y, n) => y[n].flat().reduce((a, v) => a + v, 0) / (s.C * s.S);
    const bn = m.applyNorm({ ...s, norm: 'batch' }, m.makeTensor(s)).y, ln = m.applyNorm({ ...s, norm: 'layer' }, m.makeTensor(s)).y;
    assert.ok(Math.abs(mean(bn, 0) - mean(bn, 1)) > 0.5, 'BN: the two samples keep different means');
    close(mean(ln, 0), 0, 1e-9); close(mean(ln, 1), 0, 1e-9);
});

test('the picked cell under every layer: the Math tab comparison', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ pick: [0, 1, 2] }));
    assert.deepEqual(d.at.compare.map(r => [r.norm, r.count]), [['batch', 8], ['layer', 16], ['instance', 4], ['group', 8], ['rms', 16]]);
    close(d.at.compare[0].y, d.at.y);
});

test('GroupNorm groups are equal: G snaps to a divisor of C', async () => {
    const m = await model();
    assert.deepEqual(m.divisors(6), [1, 2, 3, 6]);
    assert.equal(m.normalizeState({ C: 6, G: 4 }).G, 3);
    assert.equal(m.normalizeState({ C: 5, G: 2 }).G, 1);
    assert.equal(m.normalizeState({ C: 8, G: 8 }).G, 8);
});

test('normalize: clamps, defaults, and a pick moved inside a smaller tensor', async () => {
    const m = await model();
    const s = m.normalizeState({ norm: 'x', layout: 'y', N: 9, C: 0, S: 'a', G: null, eps: -20, spread: 99, affine: 0, seed: -3, pick: [5, 0, 9], show: 'z' });
    assert.deepEqual([s.norm, s.layout, s.N, s.C, s.S, s.G, s.eps, s.spread, s.affine, s.seed, s.pick, s.show],
                     ['batch', 'image', 4, 2, 4, 2, -8, 3, true, 1, [3, 0, 3], 'x']);
    assert.equal(m.normalizeState({ pick: [0, -1, 0] }).pick, null);
});
