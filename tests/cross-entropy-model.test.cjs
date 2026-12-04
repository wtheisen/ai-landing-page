const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = async () => {
    const m = await import('../static/js/cross-entropy-model.js');
    for (const [mode, file] of Object.entries(m.DATA_PATHS)) if (!m.dataOf(mode)) m.setData(mode, JSON.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8')));
    return m;
};
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('the loss: one-hot, soft labels and the clamp', async () => {
    const { crossEntropy, entropyNats, oneHot, isCorrect } = await model();
    near(crossEntropy(oneHot(3), Array(10).fill(0.1)), Math.log(10));
    near(crossEntropy(oneHot(0), [0.5, 0.5, 0, 0, 0, 0, 0, 0, 0, 0]), Math.log(2));
    near(crossEntropy(oneHot(1), [1, 0, 0, 0, 0, 0, 0, 0, 0, 0]), -Math.log(1e-15));
    const y = [0, 0.5, 0, 0, 0, 0, 0, 0, 0.5, 0];
    near(crossEntropy(y, y), entropyNats(y));                      // the least possible loss is H(y), not 0
    near(entropyNats(y), Math.log(2));
    assert.ok(isCorrect(y, [0, 0.2, 0, 0, 0, 0, 0, 0, 0.7, 0.1]));  // either right answer counts
    assert.ok(!isCorrect(y, [0, 0.2, 0, 0, 0, 0.7, 0, 0, 0, 0.1]));
});

test('the runs: 10 samples, the same 11 snapshots, distributions', async () => {
    const { SNAPS, DATA_PATHS, dataOf } = await model();
    for (const mode of Object.keys(DATA_PATHS)) {
        const run = dataOf(mode);
        assert.deepEqual(run.metadata.snapshotEpochs, SNAPS, mode);
        assert.equal(run.samples.length, 10);
        assert.equal(run.metadata.classLabels.length, 10);
        for (const s of run.samples) {
            assert.equal(s.snapshots.length, SNAPS.length);
            for (const f of s.snapshots) near(f.predictions.reduce((a, b) => a + b, 0), 1, 1e-4);
        }
    }
});

test('derive: a sample at a snapshot, and its curve', async () => {
    const { derive, normalizeState, STATE_DEFAULTS } = await model();
    const d = derive(normalizeState({ ...STATE_DEFAULTS, mode: 'mnist', sample: 3, snap: 10 }));
    assert.equal(d.epoch, 25);
    near(d.L, -Math.log(d.p[3]));
    assert.equal(d.curve.length, 11);
    near(d.curve[10].loss, d.L);
    assert.ok(d.curve[10].mean < d.curve[0].mean);                  // training lowers the mean loss
    near(d.curve[0].mean, Math.log(10), 0.15);                      // an untrained network is near uniform
    const t = derive(normalizeState({ ...STATE_DEFAULTS, mode: 'text', sample: 2, snap: 10 }));
    // "the cat sat on": the → 50%, a → 50%. Retrained 2026-12-04 (it read a padding position and guessed "mat").
    assert.equal(t.soft, true);
    assert.ok(['the', 'a'].includes(t.labels[t.top]));
    assert.equal(t.correct, true);
    near(t.Hy, Math.log(2)); near(t.kl, t.L - t.Hy);
    assert.ok(t.kl < 0.02, 'close to the floor H(y)');
});

test('manual: uniform, then a dragged bar', async () => {
    const { derive, normalizeState, setLinked, STATE_DEFAULTS } = await model();
    const u = derive(normalizeState({ ...STATE_DEFAULTS, mode: 'manual', label: 7 }));
    near(u.L, Math.log(10));
    assert.deepEqual([u.top, u.correct], [null, false]);            // a uniform guess answers nothing
    const p = setLinked(u.p, 7, 0.9);
    near(p.reduce((a, b) => a + b, 0), 1);
    const s = normalizeState({ ...STATE_DEFAULTS, mode: 'manual', label: 7, p });
    near(derive(s).L, -Math.log(0.9), 1e-4);
    assert.deepEqual(setLinked(setLinked(u.p, 0, 1), 0, 0.1).slice(0, 2).map(x => Math.round(x * 100)), [10, 10]);   // back down from 100%
});
