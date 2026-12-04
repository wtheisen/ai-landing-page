// K-means for the clustering page, run in node: the stages, convergence, empty clusters, the seeded start.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/clustering-model.js');

test('stages alternate assign and update after the start, and the run ends at an assign that changes nothing', async () => {
    const { kmeans } = await model();
    const points = [[0.1, 0.1], [0.2, 0.1], [0.8, 0.9], [0.9, 0.9]];
    const run = kmeans(points, [[0.1, 0.1], [0.2, 0.1]]);
    assert.deepEqual(run.stages.map(s => s.phase), ['start', 'assign', 'update', 'assign', 'update', 'assign']);
    assert.deepEqual(run.stages[0].labels, [-1, -1, -1, -1]);
    assert.equal(run.stages[1].changed, 4);              // the first assign gives every point a cluster
    assert.deepEqual(run.stages[1].labels, [0, 1, 1, 1]);
    assert.deepEqual(run.stages[2].centroids, [[0.1, 0.1], [(0.2 + 0.8 + 0.9) / 3, (0.1 + 0.9 + 0.9) / 3]]);
    assert.equal(run.stages.at(-1).changed, 0);
    assert.ok(run.converged);
    assert.deepEqual(run.stages.at(-1).labels, [0, 0, 1, 1]);
});

test('inertia never rises from one stage to the next', async () => {
    const { kmeans, makePoints, randomStart } = await model();
    for (const ds of ['blobs', 'moons', 'circles', 'random', 'blobs5']) for (const seed of [1, 2, 3]) {
        const pts = makePoints(ds, 120, seed), run = kmeans(pts, randomStart(pts, 4, seed));
        const J = run.stages.slice(1).map(s => s.inertia);
        J.forEach((v, i) => i && assert.ok(v <= J[i - 1] + 1e-12, `${ds} ${seed} stage ${i}`));
        assert.ok(run.converged, `${ds} ${seed}`);
    }
});

test('a centroid with no points stays where it is', async () => {
    const { kmeans } = await model();
    const run = kmeans([[0.1, 0.1], [0.2, 0.2]], [[0.15, 0.15], [0.9, 0.9]]);
    const update = run.stages.find(s => s.phase === 'update');
    assert.deepEqual(update.centroids[1], [0.9, 0.9]);
    assert.equal(update.moved[1], 0);
});

test('seeded data and starts: the same seed gives the same, all inside the unit square', async () => {
    const { makePoints, randomStart } = await model();
    for (const ds of ['blobs', 'blobs5', 'moons', 'circles', 'random']) {
        const a = makePoints(ds, 120, 5);
        assert.equal(a.length, 120, ds);
        assert.deepEqual(a, makePoints(ds, 120, 5));
        assert.ok(a.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
        const s = randomStart(a, 5, 2);
        assert.equal(s.length, 5);
        assert.deepEqual(s, randomStart(a, 5, 2));
        assert.ok(s.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
    }
    assert.deepEqual(randomStart([], 3, 1), []);
});

test('some starts converge to a worse clustering: the reason for New start', async () => {
    const { STATE_DEFAULTS, normalizeState, derive } = await model();
    const finals = [1, 2, 3, 4, 5].map(initSeed => {
        const s = normalizeState({ ...STATE_DEFAULTS, initSeed, step: 1e9 });
        const d = derive(s);
        assert.ok(d.finished);
        return d.stage.inertia;
    });
    assert.ok(Math.max(...finals) > 2 * Math.min(...finals));
});

test('Next by iteration lands on each update, then the end', async () => {
    const { kmeans, nextStage } = await model();
    const run = kmeans([[0.1, 0.1], [0.2, 0.1], [0.8, 0.9], [0.9, 0.9]], [[0.1, 0.1], [0.2, 0.1]]);
    assert.equal(nextStage(run, 0, 'stage'), 1);
    assert.equal(nextStage(run, 0, 'iteration'), 2);
    assert.equal(nextStage(run, 2, 'iteration'), 4);
    assert.equal(nextStage(run, 4, 'iteration'), 5);
    assert.equal(nextStage(run, 5, 'stage'), 5);
});

test('derive: sizes, the trail of centroid positions, inertia per assign', async () => {
    const { STATE_DEFAULTS, normalizeState, derive } = await model();
    const d0 = derive(normalizeState({ ...STATE_DEFAULTS }));
    assert.equal(d0.stage.phase, 'start');
    assert.deepEqual(d0.sizes, [0, 0, 0]);
    assert.equal(d0.trail.length, 1);
    assert.equal(d0.inertias.length, 0);
    const d = derive(normalizeState({ ...STATE_DEFAULTS, step: 4 }));
    assert.equal(d.stage.phase, 'update');
    assert.equal(d.trail.length, 3);           // start, update 1, update 2
    assert.equal(d.inertias.length, 2);        // assign 1, assign 2
    assert.equal(d.sizes.reduce((a, b) => a + b), 120);
    assert.ok(!d.finished);
    assert.ok(derive(normalizeState({ ...STATE_DEFAULTS, k: 5, dataset: 'custom', points: [[0.1, 0.1]] })).few);
});
