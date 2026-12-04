const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = () => import('../static/js/mnist-model.js');
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('procrustes undoes a rotation, a reflection, a scale and a shift', async () => {
    const m = await model();
    const B = [[0, 0], [2, 0], [2, 1], [0, 3], [-1, 1]];
    const c = Math.cos(1.1), s = Math.sin(1.1);
    for (const flip of [false, true]) {
        const A = B.map(([x, y]) => { const yy = flip ? -y : y; return [3 * (c * x - s * yy) + 5, 3 * (s * x + c * yy) - 2]; });
        m.procrustes(A, B).forEach((p, i) => { close(p[0], B[i][0], 1e-9); close(p[1], B[i][1], 1e-9); });
    }
});

test('nearest and k-NN: two far clusters are separated perfectly; a lone point takes its neighbours\' class', async () => {
    const m = await model();
    const P = [[0, 0], [0, 1], [1, 0], [1, 1], [10, 10], [10, 11], [11, 10], [11, 11], [0.5, 0.5]];
    const labels = [0, 0, 0, 0, 1, 1, 1, 1, 1];
    assert.deepEqual(m.nearest(P, 0, 1).map(x => x.j), [8]);
    assert.deepEqual(m.nearest(P, 4, 2).map(x => x.j).sort(), [5, 6]);
    const votes = m.knnVotes(P, labels, 3);
    assert.equal(votes[8], 0);
    const sum = m.knnSummary(votes, labels, 2);
    close(sum.accuracy, 8 / 9);
    assert.deepEqual(sum.pair, { a: 0, b: 1, count: 1 });
    assert.deepEqual(sum.perClass, [1, 0.8]);
});

test('real data: CNN features separate the classes better after training than at epoch 0, and than raw pixels', async () => {
    const m = await model();
    for (const ds of ['mnist', 'cifar10']) {
        const cnn = m.views(load(m.files(ds, 'cnn').points), 'cnn', 'tsne'), raw = m.views(load(m.files(ds, 'raw').points), 'raw', 'tsne');
        assert.equal(cnn.sets.length, m.SNAPSHOTS[ds]);
        const first = cnn.summaries[0].accuracy, last = cnn.summaries.at(-1).accuracy;
        assert.ok(last > first + 0.1, `${ds} ${first} → ${last}`);
        assert.ok(last > raw.summaries[0].accuracy, ds);
    }
});

test('alignment: every epoch gets the last one\'s spread and the turn that brings it closest', async () => {
    const m = await model();
    const data = load(m.files('mnist', 'cnn').points);
    const v = m.views(data, 'cnn', 'pca');
    const last = v.sets.at(-1), d2 = (P) => P.reduce((s, p, i) => s + (p[0] - last[i][0]) ** 2 + (p[1] - last[i][1]) ** 2, 0);
    const centre = P => [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
    const rms = P => { const c = centre(P); return Math.sqrt(P.reduce((s, p) => s + (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2, 0) / P.length); };
    data.snapshots.forEach((sn, k) => {
        close(rms(v.sets[k]), rms(last), 1e-6);
        // the same points scaled and shifted, not turned, are never closer
        const raw = sn.embeddings.map(e => e.pca), cr = centre(raw), cl = centre(last), f = rms(last) / rms(raw);
        const plain = raw.map(p => [(p[0] - cr[0]) * f + cl[0], (p[1] - cr[1]) * f + cl[1]]);
        assert.ok(d2(v.sets[k]) <= d2(plain) + 1e-6, `epoch ${sn.epoch}`);
    });
    // the frame holds every epoch
    for (const P of v.sets) for (const [x, y] of P) assert.ok(x >= v.bounds.x0 && x <= v.bounds.x1 && y >= v.bounds.y0 && y <= v.bounds.y1);
});

test('derive: loading, the snapshot, the pick and its neighbours, hidden classes', async () => {
    const m = await model();
    assert.deepEqual(m.derive(m.normalizeState({}), null), { loading: true });
    const data = load(m.files('mnist', 'cnn').points);
    const d0 = m.derive(m.normalizeState({}), data);
    assert.deepEqual([d0.snap, d0.epoch], [0, 0]);
    const d = m.derive(m.normalizeState({ snap: null, pick: 17, hidden: [3, 4] }), data);
    assert.deepEqual([d.snap, d.epoch, d.neighbours.length, d.visible], [6, 10, 8, 800]);
    assert.ok(!d.neighbours.includes(17));
    assert.ok(m.describe(m.normalizeState({}), d0).startsWith('MNIST · CNN features, epoch 0 · t-SNE · 5-NN in 2-D:'));
    const r = m.derive(m.normalizeState({ source: 'raw', snap: 3 }), load(m.files('mnist', 'raw').points));
    assert.deepEqual([r.snap, r.snaps, r.epoch], [0, null, null]);
});

test('normalize: the last snapshot is null, classes are 0–9, bad values take defaults', async () => {
    const m = await model();
    assert.equal(m.normalizeState({ snap: 6 }).snap, null);
    assert.equal(m.normalizeState({ dataset: 'cifar10', snap: 6 }).snap, 6);
    assert.equal(m.normalizeState({ snap: 99 }).snap, null);
    const s = m.normalizeState({ hidden: [3, 3, 11, -1, '2'], focus: 3, pick: 5000, size: 40, opacity: 1, axes: 0 });
    assert.deepEqual([s.hidden, s.focus, s.pick, s.size, s.opacity, s.axes], [[2, 3], null, 999, 12, 20, false]);
    assert.deepEqual(m.normalizeState({ hidden: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }).hidden, []);
});
