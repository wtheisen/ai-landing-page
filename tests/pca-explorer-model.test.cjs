const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/pca-explorer-model.js');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('points on a line: PC1 along the line, all the variance on it, none across', async () => {
    const { stats, varianceAlong } = await load();
    const pts = [0, 1, 2, 3, 4].map(i => [0.2 + 0.1 * i, 0.4 + 0.03 * i]);
    const st = stats(pts);
    const a = Math.atan2(st.vectors[0][1], st.vectors[0][0]);
    near(Math.abs(Math.tan(a)), 0.3, 1e-9);
    near(st.values[1], 0, 1e-12);
    near(varianceAlong(st.cov, a), st.total, 1e-12);
});

test('eigenvectors: Cv = λv, unit length, at right angles; eigenvalues sum to the trace', async () => {
    const { stats, generate } = await load();
    for (const name of ['correlated', 'uncorrelated', 'anisotropic', 'clustered', 'circular']) {
        const st = stats(generate(name, { seed: 3 })), { xx, xy, yy } = st.cov;
        st.vectors.forEach((v, k) => {
            near(Math.hypot(...v), 1);
            near(xx * v[0] + xy * v[1], st.values[k] * v[0], 1e-12);
            near(xy * v[0] + yy * v[1], st.values[k] * v[1], 1e-12);
        });
        near(st.vectors[0][0] * st.vectors[1][0] + st.vectors[0][1] * st.vectors[1][1], 0);
        near(st.values[0] + st.values[1], st.total, 1e-12);
        assert.ok(st.values[0] >= st.values[1], name);
    }
});

test('a diagonal covariance with the larger variance on x₂ gives PC1 along x₂', async () => {
    const { stats } = await load();
    const st = stats([[0.5, 0.1], [0.5, 0.9], [0.45, 0.5], [0.55, 0.5]]);
    near(Math.abs(st.vectors[0][1]), 1);
});

test('no direction keeps more than PC1; the score covariance at the eigenvectors is zero', async () => {
    const { stats, generate, varianceAlong, covarianceBetween, nearestPC } = await load();
    const st = stats(generate('correlated', { seed: 2 }));
    for (let a = -Math.PI; a < Math.PI; a += 0.01) assert.ok(varianceAlong(st.cov, a) <= st.values[0] + 1e-12);
    const t1 = nearestPC(st, 0, 0), t2 = nearestPC(st, 1, 0);
    near(varianceAlong(st.cov, t1), st.values[0], 1e-12);
    near(covarianceBetween(st.cov, t1, t2), 0, 1e-12);
});

test('kept plus lost is the whole: the mean squared distance to the PC1 line is total − uᵀCu', async () => {
    const { stats, generate, derive, scores, STATE_DEFAULTS } = await load();
    const s = { ...STATE_DEFAULTS, t1: 0.4 }, d = derive(s), m = d.st.mean;
    const msd = d.points.reduce((a, p) => {
        const k = scores(p, m, s.t1, s.t2)[0], q = [m[0] + k * Math.cos(s.t1), m[1] + k * Math.sin(s.t1)];
        return a + (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    }, 0) / d.points.length;
    near(msd / d.st.total, d.lost, 1e-9);
    near(d.share1 + d.lost, 1, 1e-12);
    near(msd, d.mse, 1e-9);                       // the raw reconstruction MSE shown beside Lost
});

test('the reconstruction MSE is least, λ₂, on the eigenvector', async () => {
    const { derive, stats, nearestPC, STATE_DEFAULTS } = await load();
    const s0 = { ...STATE_DEFAULTS };
    const t1 = nearestPC(derive(s0).st, 0, 0), d = derive({ ...s0, t1, t2: t1 - Math.PI / 2 });
    near(d.mse, d.bestMse, 1e-9);
    near(d.bestMse, d.st.values[1], 1e-12);
    for (const t of [0.1, 0.9, 2.0]) assert.ok(derive({ ...s0, t1: t }).mse >= d.bestMse - 1e-12);
});

test('nearestPC turns at most a quarter turn: an axis and its reverse are the same line', async () => {
    const { stats, nearestPC, wrap } = await load();
    const st = stats([[0, 0], [1, 1], [0.1, 0], [0.9, 1]]);
    for (const a of [-3, -2, -1, 0, 1, 2, 3]) assert.ok(Math.abs(wrap(nearestPC(st, 0, a) - a)) <= Math.PI / 2 + 1e-12);
});

test('datasets are seeded: the same seed gives the same points; noise 0 gives the bare shape', async () => {
    const { generate } = await load();
    assert.deepEqual(generate('correlated', { seed: 4 }), generate('correlated', { seed: 4 }));
    assert.notDeepEqual(generate('correlated', { seed: 4 }), generate('correlated', { seed: 5 }));
    generate('uncorrelated', { noise1: 0, noise2: 0 }).forEach(p => assert.deepEqual(p, [0.5, 0.5]));
    assert.deepEqual(generate('custom'), []);
    generate('circular', { seed: 1, noise1: 1, noise2: 1 }).forEach(p => p.forEach(v => assert.ok(v >= 0.05 && v <= 0.95)));
});

test('fewer than two points, or all in one place: no statistics, no crash', async () => {
    const { derive, STATE_DEFAULTS } = await load();
    assert.equal(derive({ ...STATE_DEFAULTS, dataset: 'custom', points: [] }).st, null);
    assert.equal(derive({ ...STATE_DEFAULTS, dataset: 'custom', points: [[0.3, 0.3]] }).st, null);
    assert.equal(derive({ ...STATE_DEFAULTS, dataset: 'custom', points: [[0.3, 0.3], [0.3, 0.3]] }).st, null);
});

test('normalize: locked axes stay at right angles, angles wrap, points are repaired, a dataset forgets edited points', async () => {
    const { normalizeState, STATE_DEFAULTS } = await load();
    const s = normalizeState({ ...STATE_DEFAULTS, lock: true, t1: 7, t2: 0 });
    near(s.t1, 7 - 2 * Math.PI, 1e-4);
    near(Math.abs(Math.cos(s.t1 - s.t2)), 0, 1e-4);
    const c = normalizeState({ ...STATE_DEFAULTS, dataset: 'custom', points: [[2, -1], 'x', [0.5], [0.25, 0.75, 9]] });
    assert.deepEqual(c.points, [[1, 0], [0.25, 0.75]]);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, dataset: 'ring?', points: [[0.1, 0.1]] }).points, null);
    // no usable angle: the axes open on the eigenvectors, PC1 then PC2 at right angles
    const { stats, pointsOf, nearestPC } = await load(), o = normalizeState({ ...STATE_DEFAULTS, t1: 'abc', show: 'all' }), st = stats(pointsOf(o));
    near(o.t1, nearestPC(st, 0, 0), 1e-4);
    near(Math.abs(Math.cos(o.t1 - o.t2)), 0, 1e-4);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, show: 'all' }).show, 'project');
});
