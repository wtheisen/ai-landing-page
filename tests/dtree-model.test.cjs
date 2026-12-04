const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/dtree-model.js');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('impurity: 0 when pure, largest when evenly mixed', async () => {
    const { impurity } = await load();
    assert.equal(impurity([5, 0], 'gini'), 0);
    assert.equal(impurity([5, 0], 'entropy'), 0);
    near(impurity([5, 5], 'gini'), 0.5);
    near(impurity([5, 5], 'entropy'), 1);
    near(impurity([1, 1, 1, 1], 'entropy'), 2);
    assert.equal(impurity([0, 0], 'gini'), 0);
});

test('bestSplit agrees with trying every threshold by brute force', async () => {
    const { bestSplit, impurity } = await load();
    const { generate } = await import('../static/js/lib/datasets.js');
    const pts = generate('moons', { n: 60, seed: 2 }), idx = pts.map((_, i) => i);
    for (const crit of ['gini', 'entropy']) {
        const s = bestSplit(pts, idx, 2, crit);
        let best = -1;
        for (const j of [0, 1]) for (const p of pts) {
            const t = p[j], L = [0, 0], R = [0, 0];
            pts.forEach(q => (q[j] <= t ? L : R)[q[2]]++);
            const nl = L[0] + L[1], nr = R[0] + R[1];
            if (!nl || !nr) continue;
            best = Math.max(best, impurity([L[0] + R[0], L[1] + R[1]], crit) - (nl / 60) * impurity(L, crit) - (nr / 60) * impurity(R, crit));
        }
        near(s.gain, best, 1e-9);
    }
});

test('grow: separable data gives pure leaves; the depth limit holds; the same data grows the same tree', async () => {
    const { grow, build, derive, STATE_DEFAULTS } = await load();
    const pts = [[0.1, 0.1, 0], [0.2, 0.3, 0], [0.8, 0.2, 1], [0.9, 0.7, 1], [0.15, 0.8, 0]];
    const t = build(grow(pts, { depth: 5, criterion: 'gini' }), pts, 'gini');
    t.nodes.filter(n => n.leaf).forEach(n => assert.ok(n.counts.filter(Boolean).length <= 1));
    for (const depth of [1, 2, 3]) {
        const d = derive({ ...STATE_DEFAULTS, dataset: 'spiral', depth });
        assert.ok(d.stats.depth <= depth);
    }
    assert.deepEqual(derive({ ...STATE_DEFAULTS }).spec, derive({ ...STATE_DEFAULTS }).spec);
    assert.equal(derive({ ...STATE_DEFAULTS, depth: 15 }).stats.accuracy, 1);   // moons: deep enough to fit every point
});

test('build: counts add up; gain is the impurity less the weighted impurity of the two sides', async () => {
    const { derive, STATE_DEFAULTS } = await load();
    const d = derive({ ...STATE_DEFAULTS, criterion: 'gini' });
    d.tree.nodes.filter(n => !n.leaf).forEach(n => {
        n.counts.forEach((c, k) => assert.equal(c, n.left.counts[k] + n.right.counts[k]));
        near(n.gain, n.impurity - (n.left.samples / n.samples) * n.left.impurity - (n.right.samples / n.samples) * n.right.impurity);
        assert.ok(n.gain > 0);
    });
    assert.equal(d.tree.root.samples, d.points.length);
});

test('classify: the path follows ≤ to the left, and ends at the leaf whose region holds the point', async () => {
    const { build, classify } = await load();
    const pts = [[0.2, 0.2, 0], [0.3, 0.8, 1], [0.8, 0.3, 1], [0.7, 0.7, 0]];
    const t = build({ f: 'x', t: 0.5, l: { f: 'y', t: 0.5, l: {}, r: {} }, r: {} }, pts, 'gini');
    assert.deepEqual(classify(t, [0.25, 0.75]).path.map(n => n.id), ['n', 'nl', 'nlr']);
    assert.equal(classify(t, [0.25, 0.75]).prediction, 1);
    assert.deepEqual(classify(t, [0.5, 0.5]).path.map(n => n.id), ['n', 'nl', 'nll']);   // on the line: left
    const leaf = classify(t, [0.9, 0.1]).leaf;
    assert.deepEqual(leaf.bounds, { x0: 0.5, x1: 1, y0: 0, y1: 1 });
});

test('an empty leaf takes its parent\'s class', async () => {
    const { build } = await load();
    const pts = [[0.2, 0.2, 1], [0.3, 0.3, 1], [0.4, 0.1, 0]];
    const t = build({ f: 'x', t: 0.9, l: {}, r: {} }, pts, 'gini');
    assert.equal(t.byId.nr.samples, 0);
    assert.equal(t.byId.nr.prediction, t.byId.n.prediction);
});

test('editSpec and cleanSpec: one node changes; thresholds stay inside their region; bad shapes become leaves', async () => {
    const { editSpec, cleanSpec } = await load();
    const sp = { f: 'x', t: 0.5, l: { f: 'y', t: 0.5, l: {}, r: {} }, r: {} };
    assert.deepEqual(editSpec(sp, 'nl', s => ({ ...s, t: 0.3 })), { f: 'x', t: 0.5, l: { f: 'y', t: 0.3, l: {}, r: {} }, r: {} });
    assert.deepEqual(editSpec(sp, 'nr', () => ({ f: 'y', t: 0.2, l: {}, r: {} })).r, { f: 'y', t: 0.2, l: {}, r: {} });
    // a child split on x can't go past its parent's x threshold
    assert.equal(cleanSpec({ f: 'x', t: 0.5, l: { f: 'x', t: 0.9, l: {}, r: {} }, r: {} }).l.t, 0.49);
    assert.deepEqual(cleanSpec({ f: 'z', t: 0.5 }), {});
    assert.deepEqual(cleanSpec({ f: 'x', t: 'abc', l: {}, r: {} }), {});
    assert.deepEqual(cleanSpec(null), {});
});
