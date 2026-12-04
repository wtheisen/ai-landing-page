const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/svm-model.js');
const opts = (kernel = 'linear', C = 10, gamma = 10, degree = 3) => ({ kernel, C, gamma, degree });

test('kernels', async () => {
    const { kernelFn } = await load();
    assert.equal(kernelFn(opts('linear'))([1, 2], [3, 4]), 11);
    assert.equal(kernelFn(opts('polynomial', 1, 1, 2))([1, 0], [1, 0]), 4);
    assert.equal(kernelFn(opts('rbf', 1, 2))([0, 0], [0, 0]), 1);
    assert.ok(Math.abs(kernelFn(opts('rbf', 1, 2))([0, 0], [1, 0]) - Math.exp(-2)) < 1e-12);
});

test('a separable pair of clusters: every point right, support vectors on the margin, margin = 2/‖w‖', async () => {
    const { train, predict, score } = await load();
    const pts = [[0.1, 0.1, 0], [0.2, 0.15, 0], [0.15, 0.3, 0], [0.8, 0.9, 1], [0.9, 0.8, 1], [0.7, 0.85, 1]];
    const m = train(pts, opts('linear', 100));
    assert.equal(m.machines.length, 1);
    pts.forEach(p => assert.equal(predict(pts, m, p, opts('linear', 100)).cls, p[2]));
    assert.ok(m.sv.length >= 2 && m.sv.length < pts.length);
    // support vectors (0 < α < C) sit on f = ±1
    m.sv.forEach(i => assert.ok(Math.abs(Math.abs(score(pts, m.machines[0], pts[i], opts('linear', 100))) - 1) < 0.05, `sv ${i}`));
});

test('training is deterministic: the same points and settings give the same machine', async () => {
    const { train } = await load();
    const { generate } = await import('../static/js/lib/datasets.js');
    const pts = generate('moons', { n: 60, seed: 3 });
    const a = train(pts, opts('rbf', 10, 10)), b = train(pts, opts('rbf', 10, 10));
    assert.deepEqual(a, b);
});

test('rbf separates XOR; linear cannot', async () => {
    const { derive, normalizeState } = await load();
    const rbf = derive(normalizeState({ dataset: 'xor', kernel: 'rbf', cLog: 1, gammaLog: 1 }));
    const lin = derive(normalizeState({ dataset: 'xor', kernel: 'linear' }));
    assert.ok(rbf.accuracy > 0.9, `rbf ${rbf.accuracy}`);
    assert.ok(lin.accuracy < 0.8, `linear ${lin.accuracy}`);
});

test('more than two classes: one machine per class, the highest score wins', async () => {
    const { derive, normalizeState, decisionGrid } = await load();
    const d = derive(normalizeState({ dataset: 'blobs5', kernel: 'rbf' }));
    assert.equal(d.model.machines.length, 5);
    assert.equal(d.classes, 5);
    assert.ok(d.accuracy > 0.9);
    assert.equal(d.margin, null);
    const g = decisionGrid(d.points, d.model, d.opts, 12);
    assert.equal(new Set(g.winner).size, 5);
});

test('fewer than two classes: no model, nothing thrown', async () => {
    const { derive, normalizeState } = await load();
    assert.equal(derive(normalizeState({ dataset: 'custom', points: [] })).model, null);
    assert.equal(derive(normalizeState({ dataset: 'custom', points: [[0.2, 0.2, 1], [0.4, 0.4, 1]] })).model, null);
});

test('a picked point shows each machine\'s terms, which add up to its score', async () => {
    const { derive, normalizeState } = await load();
    const d = derive(normalizeState({ dataset: 'linear', pick: 4 }));
    const m = d.pick.machines[0];
    assert.ok(Math.abs(m.terms.reduce((s, t) => s + t.c, m.bias) - m.f) < 1e-9);
    assert.equal(typeof d.pick.sv, 'boolean');
});

test('normalizeState repairs anything; old blobs3 is blobs; C and gamma stay in the sliders\' range', async () => {
    const { normalizeState, STATE_DEFAULTS } = await load();
    const s = normalizeState({ dataset: 'blobs3', kernel: 'sigmoid', cLog: 9, gammaLog: 'x', degree: 40, points: [[2, -1, 7], 'bad'], pick: 5 });
    assert.equal(s.dataset, 'blobs');
    assert.equal(s.kernel, 'linear');
    assert.equal(s.cLog, 3);
    assert.equal(s.gammaLog, STATE_DEFAULTS.gammaLog);
    assert.equal(s.degree, 6);
    assert.deepEqual(s.points, [[1, 0, 4]]);
    assert.equal(s.pick, null);
    assert.deepEqual(normalizeState({}), { ...STATE_DEFAULTS });
});
