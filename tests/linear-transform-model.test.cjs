const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/linear-transform-model.js');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const nearV = (u, v, eps = 1e-6) => { near(u[0], v[0], eps); near(u[1], v[1], eps); };

test('every real eigenvector satisfies W v = λ v', async () => {
    const { eigenvectors, mul, PRESETS } = await load();
    const mats = [...Object.values(PRESETS).map(p => p.W), [[1.6, 0.9], [0.5, 1.3]], [[2, 1], [0, 2]], [[0, 0], [1, 0]], [[3, -1], [2, 0.5]]];
    for (const W of mats) {
        const e = eigenvectors(W);
        for (const { lambda, v } of e.vectors) { near(Math.hypot(...v), 1); nearV(mul(W, v), [lambda * v[0], lambda * v[1]]); }
    }
});

test('Shear Y: one eigen-direction, (0, 1) (the old page said (1, 0))', async () => {
    const { eigenvectors, PRESETS } = await load();
    const e = eigenvectors(PRESETS.shearY.W);
    assert.equal(e.vectors.length, 1);
    nearV(e.vectors[0].v, [0, 1]);
    near(e.vectors[0].lambda, 1);
    const x = eigenvectors(PRESETS.shearX.W);
    assert.equal(x.vectors.length, 1);
    nearV(x.vectors[0].v, [1, 0]);
});

test('a multiple of the identity: every direction; rotation: none real', async () => {
    const { eigenvectors, eigenvalues, PRESETS } = await load();
    assert.equal(eigenvectors(PRESETS.scale2x.W).every, 2);
    assert.equal(eigenvectors(PRESETS.identity.W).every, 1);
    const r = eigenvalues(PRESETS.rotate45.W);
    assert.equal(r.real, false);
    near(r.re, Math.SQRT1_2, 1e-4); near(r.im, Math.SQRT1_2, 1e-4);
    assert.deepEqual(eigenvectors(PRESETS.rotate90.W).vectors, []);
});

test('the chapter matrix: eigenvalues 2.137 and 0.763', async () => {
    const { eigenvalues } = await load();
    const e = eigenvalues([[1.6, 0.9], [0.5, 1.3]]);
    near(e.values[0], 2.1372, 1e-3); near(e.values[1], 0.7628, 1e-3);
});

test('classify: reflections are reflections, including across y = x', async () => {
    const { classify, PRESETS } = await load();
    assert.equal(classify(PRESETS.reflectDiag.W), 'Reflection');
    assert.equal(classify(PRESETS.reflectX.W), 'Reflection');
    assert.equal(classify(PRESETS.reflectY.W), 'Reflection');
    assert.equal(classify(PRESETS.rotate45.W), 'Rotation');
    assert.equal(classify(PRESETS.identity.W), 'Identity');
    assert.equal(classify(PRESETS.shearY.W), 'Shear');
    assert.equal(classify(PRESETS.scaleNonUni.W), 'Non-uniform scaling');
    assert.equal(classify(PRESETS.projection.W), 'Singular (rank 1)');
    assert.equal(classify([[0, 0], [0, 0]]), 'Zero map');
});

test('singular values: the product is |det|, the squares sum to the Frobenius norm', async () => {
    const { singularValues, det, rank } = await load();
    for (const W of [[[1.6, 0.9], [0.5, 1.3]], [[3, -1], [2, 0.5]], [[0, 1], [1, 0]]]) {
        const [a, b] = singularValues(W);
        assert.ok(a >= b);
        near(a * b, Math.abs(det(W)));
        near(a * a + b * b, W.flat().reduce((s, x) => s + x * x, 0));
    }
    assert.equal(rank([[1, 0], [0, 0]]), 1);
    assert.equal(rank([[0, 0], [0, 0]]), 0);
    assert.equal(rank([[1, 2], [3, 4]]), 2);
});

test('compose applies the first matrix first', async () => {
    const { compose, mul, PRESETS } = await load();
    const W = compose([PRESETS.rotate90.W, PRESETS.scaleNonUni.W]);
    assert.deepEqual(W, [[0, -2], [0.5, 0]]);
    nearV(mul(W, [1, 0]), mul(PRESETS.scaleNonUni.W, mul(PRESETS.rotate90.W, [1, 0])));
    assert.deepEqual(compose([]), [[1, 0], [0, 1]]);
});

test('normalizeState clamps entries, names the preset, trims the chain and checks the step', async () => {
    const { normalizeState, STATE_DEFAULTS, MAX_CHAIN } = await load();
    const s = normalizeState({ ...STATE_DEFAULTS, w00: 9, w01: 'x', w10: 0, w11: 1, preset: 'rotate90', speed: 40,
        chain: [[1, 0, 0, 1], 'bad', [1, 2], ...Array(10).fill([0, 1, 1, 0])], step: 99 });
    assert.equal(s.w00, 5); assert.equal(s.w01, 0); assert.equal(s.preset, 'custom'); assert.equal(s.speed, 10);
    assert.equal(s.chain.length, MAX_CHAIN); assert.equal(s.step, null);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, w00: 0, w01: -1, w10: 1, w11: 0 }).preset, 'rotate90');
    assert.equal(normalizeState({ ...STATE_DEFAULTS, chain: [[1, 0, 0, 1]], step: 0 }).step, 0);
});

test('data points are the same on every load', async () => {
    const a = (await load()).DATA_POINTS;
    assert.equal(a.length, 12);
    const b = (await import('../static/js/linear-transform-model.js?again')).DATA_POINTS;
    assert.deepEqual(a, b);
});
