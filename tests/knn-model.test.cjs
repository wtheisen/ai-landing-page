const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/knn-model.js');
const data = () => import('../static/js/lib/datasets.js');

test('the three metrics on a 3-4-5 triangle', async () => {
    const { METRICS } = await load();
    assert.equal(METRICS.euclidean([0, 0], [0.3, 0.4]), 0.5);
    assert.ok(Math.abs(METRICS.manhattan([0, 0], [0.3, 0.4]) - 0.7) < 1e-12);
    assert.equal(METRICS.chebyshev([0, 0], [0.3, 0.4]), 0.4);
});

test('the metric changes who the neighbours are', async () => {
    const { rank } = await load();
    // a is nearer in Chebyshev (0.3 vs 0.35), b is nearer in Manhattan (0.35 vs 0.6)
    const pts = [[0.3, 0.3, 0], [0.35, 0, 1]];
    assert.equal(rank([0, 0], pts, 'chebyshev')[0].c, 0);
    assert.equal(rank([0, 0], pts, 'manhattan')[0].c, 1);
});

test('majority vote, k clamped to the number of points', async () => {
    const { classify } = await load();
    const pts = [[0.1, 0.1, 0], [0.2, 0.1, 0], [0.9, 0.9, 1]];
    const r = classify([0, 0], pts, { k: 3 });
    assert.equal(r.winner, 0);
    assert.equal(r.tied, false);
    assert.ok(Math.abs(r.confidence - 2 / 3) < 1e-12);
    assert.equal(classify([0, 0], pts, { k: 15 }).k, 3);
    assert.equal(classify([0, 0], [], { k: 3 }).winner, null);
});

test('k actually changes the answer', async () => {
    const { classify } = await load();
    // one class-1 point right next to the query, three class-0 points a little farther out
    const pts = [[0.5, 0.51, 1], [0.6, 0.5, 0], [0.4, 0.5, 0], [0.5, 0.4, 0]];
    assert.equal(classify([0.5, 0.5], pts, { k: 1 }).winner, 1);
    assert.equal(classify([0.5, 0.5], pts, { k: 3 }).winner, 0);
});

test('weighted voting lets one close neighbour beat two far ones', async () => {
    const { classify } = await load();
    const pts = [[0.51, 0.5, 1], [0.8, 0.5, 0], [0.2, 0.5, 0]];
    assert.equal(classify([0.5, 0.5], pts, { k: 3 }).winner, 0);
    const w = classify([0.5, 0.5], pts, { k: 3, weighted: true });
    assert.equal(w.winner, 1);
    assert.ok(Math.abs(w.votes[1] - 100) < 1e-9);
    // a training point exactly at the query doesn't divide by zero
    assert.equal(classify([0.5, 0.5], [[0.5, 0.5, 1], [0.6, 0.5, 0]], { k: 2, weighted: true }).winner, 1);
});

test('a tied vote goes to the nearest neighbour among the tied classes', async () => {
    const { classify } = await load();
    const pts = [[0.55, 0.5, 1], [0.4, 0.5, 0], [0.7, 0.5, 0], [0.3, 0.5, 1]];
    const r = classify([0.5, 0.5], pts, { k: 4 });   // 2 vs 2
    assert.equal(r.tied, true);
    assert.equal(r.winner, 1);                         // class 1 owns the nearest point
});

test('equal distances rank by point index, so the ranking never depends on sort stability', async () => {
    const { rank } = await load();
    const pts = [[0.6, 0.5, 1], [0.4, 0.5, 0], [0.5, 0.6, 2]];
    assert.deepEqual(rank([0.5, 0.5], pts).map(r => r.i), [0, 1, 2]);
});

test('the walkthrough has k + 2 steps and ends on the vote; null is the answer', async () => {
    const { classify, stepCount, stepView } = await load();
    const r = classify([0, 0], [[0.1, 0, 0], [0.2, 0, 1], [0.3, 0, 0], [0.9, 0.9, 1]], { k: 3 });
    assert.equal(stepCount(3), 5);
    assert.equal(stepView(r, 0).picked, 0);
    assert.equal(stepView(r, 0).showAllDistances, true);
    assert.deepEqual([1, 2, 3].map(s => stepView(r, s).picked), [1, 2, 3]);
    assert.equal(stepView(r, 4).voting, true);
    assert.deepEqual(stepView(r, null), stepView(r, 4));
    assert.equal(stepView(r, 99).step, 4);
    assert.match(stepView(r, null).text, /class 1/);
});

test('seeded datasets are reproducible, in range, and differ by seed', async () => {
    const { generate, DATASETS } = await data();
    for (const name of Object.keys(DATASETS)) {
        const a = generate(name, { n: 100, seed: 7 }), b = generate(name, { n: 100, seed: 7 });
        assert.deepEqual(a, b, name);
        if (name === 'custom') { assert.equal(a.length, 0); continue; }
        assert.ok(a.length >= 96, name + ' has ' + a.length);
        for (const [x, y, c] of a) {
            assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, name);
            assert.ok(c >= 0 && c < DATASETS[name].classes, name);
        }
        assert.notDeepEqual(generate(name, { n: 100, seed: 8 }), a, name);
    }
});

test('derive: edited points win over the seeded dataset; no query, no result', async () => {
    const { derive } = await load();
    const base = { dataset: 'moons', seed: 1, k: 3, metric: 'euclidean', weighted: false, points: null, query: null, step: null };
    const d = derive(base);
    assert.equal(d.points.length, 100);
    assert.equal(d.result, null);
    const e = derive({ ...base, points: [[0.1, 0.1, 2]], query: [0, 0] });
    assert.equal(e.points.length, 1);
    assert.equal(e.result.winner, 2);
    assert.equal(e.classes, 3);
});

test('boundaryGrid labels each cell like classify at its centre', async () => {
    const { boundaryGrid, classify } = await load();
    const pts = [[0.2, 0.2, 0], [0.8, 0.8, 1], [0.8, 0.2, 1]];
    const g = boundaryGrid(pts, { k: 1 }, 4, 4);
    assert.equal(g.winner[3 * 4 + 0], 0);   // bottom-left cell
    assert.equal(g.winner[0 * 4 + 3], 1);   // top-right cell
    assert.equal(g.winner[1 * 4 + 2], classify([2.5 / 4, 1 - 1.5 / 4], pts, { k: 1 }).winner);
});
