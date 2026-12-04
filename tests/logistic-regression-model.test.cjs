// The logistic regression model: the maths, the replayed run, the 3D projection and the state. Carries over the
// checks of the old page's test (tests/logistic-regression.test.cjs, which ran the IIFE in a vm).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/logistic-regression-model.js');
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('the boundary is the score-zero / probability-half contour', async () => {
    const { boundaryHits, sigmoid, score } = await model();
    for (const w of [[2, -3, 0.2], [1, 0, -0.5], [0, 1, -0.5], [1, 1, 0]])
        for (const [x, y] of boundaryHits(w)) close(sigmoid(score(w, x, y)), 0.5, 1e-12);
    assert.equal(boundaryHits([0, 0, 0]).length, 0);
    assert.equal(boundaryHits([1, 1, 0]).length, 1);    // touches the corner (0, 0) only
});

test('loss is stable and uncapped for large scores', async () => {
    const { loss, pointLoss } = await model();
    assert.equal(loss([[1, 1, 0]], [100, 100, 100]), 300);
    close(pointLoss(0, 1), Math.log(2));
    close(pointLoss(2, 1), -Math.log(1 / (1 + Math.exp(-2))));
    close(pointLoss(2, 0), -Math.log(1 - 1 / (1 + Math.exp(-2))));
    assert.ok(Number.isFinite(pointLoss(-800, 1)));
});

test('the gradient matches finite differences of the loss', async () => {
    const { gradient, loss } = await model();
    const pts = [[0.1, 0.9, 1], [0.8, 0.2, 0], [0.4, 0.5, 1], [0.6, 0.7, 0]], w = [-1.3, 0.7, 0.2], h = 1e-6;
    const g = gradient(pts, w);
    for (let i = 0; i < 3; i++) {
        const up = w.slice(), dn = w.slice(); up[i] += h; dn[i] -= h;
        close(g[i], (loss(pts, up) - loss(pts, dn)) / (2 * h), 1e-7);
    }
});

test('a step records the batch gradient, and lowers the loss', async () => {
    const { derive, normalizeState, STATE_DEFAULTS } = await model();
    const s = normalizeState({ ...STATE_DEFAULTS, dataset: 'custom', points: [[1, 0, 1], [0, 1, 0]], w1: 0, w2: 0, b: 0, lr: 0.4, iter: 1 });
    const d = derive(s);
    assert.deepEqual(d.update.gradient.map(v => Math.round(v * 1e12) / 1e12), [-0.25, 0.25, 0]);
    assert.deepEqual(d.update.before, [0, 0, 0]);
    assert.deepEqual(d.update.after.map(v => Math.round(v * 1e12) / 1e12), [0.1, -0.1, 0]);
    assert.ok(d.run.losses[1] < d.run.losses[0]);
    assert.equal(derive({ ...s, iter: 0 }).update, null);     // step 0 (Reset): no update to show
});

test('the run is a replay: the same at any step however it is reached, and cached runs extend', async () => {
    const { trajectory, step, pointsOf, normalizeState, STATE_DEFAULTS } = await model();
    const pts = pointsOf(normalizeState({ ...STATE_DEFAULTS, dataset: 'overlap' })), start = [-2, 2, 0];
    let w = start; for (let i = 0; i < 50; i++) w = step(pts, w, 0.5);
    const long = trajectory(pts, start, 0.5, 80);
    assert.deepEqual(long.ws[50], w);
    assert.deepEqual(trajectory(pts, start, 0.5, 50).ws, long.ws.slice(0, 51));
    assert.deepEqual(trajectory(pts, start.slice(), 0.5, 50).ws[50], w);
    assert.notDeepEqual(trajectory(pts, start, 0.6, 50).ws[50], w);   // a new rate is a new run
});

test('score zero and probability one half lie on the same floor', async () => {
    const { project } = await model();
    const camera = { yaw: 0.65, pitch: 0.55, zoom: 1.4 };
    for (const [x, y] of [[0, 0], [0.2, 0.8], [1, 1]]) assert.deepEqual(project(x, y, 0, camera, false, 4), project(x, y, 0.5, camera, true, 4));
});

test('on a fixed score scale, height is linear in the score (what the handle drag inverts)', async () => {
    const { project } = await model();
    const camera = { yaw: 0.65, pitch: 0.55, zoom: 1 };
    const at = z => project(0.3, 0.6, z, camera, false, 8);
    close(at(4).y - at(0).y, 2 * (at(2).y - at(0).y), 1e-10);
    const p = at(-1.6), unit = at(-0.8), target = at(-1.6 + 3 * 0.8), dx = unit.x - p.x, dy = unit.y - p.y;
    close(((target.x - p.x) * dx + (target.y - p.y) * dy) / (dx * dx + dy * dy), 3, 1e-12);
});

test('the side preset looks along the weights: points of equal score line up', async () => {
    const { project, cameraFor, sigmoid, STATE_DEFAULTS } = await model();
    const camera = { ...cameraFor('side', STATE_DEFAULTS, [-2, 2, 0]), pitch: 0, zoom: 1 };
    const a = project(0.1, 0.3, sigmoid(0.4), camera, true, 2), b = project(0.5, 0.7, sigmoid(0.4), camera, true, 2);
    close(a.x, b.x, 0.01); close(a.y, b.y, 0.01);           // within 0.01 px: the preset's yaw is rounded for short links
});

test('above the plane, far floor is higher on screen and raised points sort nearer', async () => {
    const { project } = await model();
    for (const deg of [5, 31.5, 85]) {
        const camera = { yaw: -Math.atan2(16, -15.9), pitch: deg * Math.PI / 180, zoom: 1 };
        const at = d => project(0.5 + d * Math.sin(camera.yaw), 0.5 + d * Math.cos(camera.yaw), 0.5, camera, true, 8);
        const near = at(-0.4), far = at(0.4);
        assert.ok(far.depth > near.depth && far.y < near.y);
        const floor = at(0), raised = project(0.5, 0.5, 1, camera, true, 8);
        assert.ok(raised.y < floor.y && raised.depth < floor.depth);
    }
});

test('camera blends land exactly on the target, turning the short way round', async () => {
    const { blendCamera } = await model();
    const side = { yaw: -Math.atan2(16, -15.9), pitch: Math.PI * 5 / 180, zoom: 1, panX: 0, panY: 0, tint: 1 };
    const top = { ...side, pitch: Math.PI * 85 / 180, tint: 0 };
    let c = { ...top, yaw: top.yaw + 20 * Math.PI };
    for (let i = 0; i < 100; i++) {
        c = blendCamera(c, side, 0.37); c = blendCamera(c, top, 1); c = blendCamera(c, side, 1);
        assert.deepEqual(c, side);
    }
    const half = blendCamera({ ...side, yaw: 3 }, { ...side, yaw: -3 }, 0.5);
    assert.ok(Math.abs(Math.abs(half.yaw) - Math.PI) < 1e-9);        // through ±π, not through 0
});

test('normalizeState clamps, rounds and keeps the step within the limit', async () => {
    const { normalizeState, STATE_DEFAULTS, MAX_POINTS } = await model();
    const s = normalizeState({ ...STATE_DEFAULTS, n: 37, w1: 1e9, w2: 'x', b: -0.123456, lr: 9, limit: 3, iter: 99, yaw: 7, pitch: 9,
        zoom: 0, pan: [5, 'a'], corner: [1, 'yes'], extent: 0, shading: 'false', boundary: 0, sel: 999, view: 'xyz', camera: 'free' });
    assert.deepEqual([s.n, s.w1, s.w2, s.b, s.lr, s.limit, s.iter], [40, 100, 2, -0.1235, 2, 10, 10]);
    close(s.yaw, 7 - 2 * Math.PI, 1e-4);
    assert.deepEqual([s.pitch, s.zoom, s.pan, s.corner, s.extent, s.shading, s.boundary, s.view, s.camera], [1.5, 0.4, [1, 0], [1, 0], 1, false, false, 'probability', 'free']);
    assert.equal(s.sel, 39);
    const many = normalizeState({ ...STATE_DEFAULTS, dataset: 'custom', points: [...Array(300)].map((_, i) => [i / 300, 2, i % 2]).concat([[0, 0, 2], 'x']) });
    assert.equal(many.points.length, MAX_POINTS);
    assert.deepEqual(many.points[1], [0.003, 1, 1]);
    assert.deepEqual(normalizeState({ ...STATE_DEFAULTS, dataset: 'custom' }).points, []);
});

test('an empty custom set derives without error', async () => {
    const { derive, normalizeState, STATE_DEFAULTS } = await model();
    const d = derive(normalizeState({ ...STATE_DEFAULTS, dataset: 'custom', iter: 5 }));
    assert.deepEqual([d.points.length, d.loss, d.accuracy], [0, 0, 0]);
    assert.deepEqual(d.w, [-2, 2, 0]);
});
