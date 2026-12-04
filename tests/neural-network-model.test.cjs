const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/neural-network-model.js');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('backprop matches a numerical gradient, for every activation and depth', async () => {
    const m = await model();
    for (const act of Object.keys(m.ACTIVATIONS)) for (const sizes of [[2, 3, 2], [2, 4, 3, 3]]) {
        const net = m.initNet(sizes, 5, act), x = [0.3, -0.7], c = 1, lr = 1e-3;
        const loss = n => -Math.log(m.probs(n, x, act)[c]);
        // what one SGD step changes each weight by is −lr × gradient
        const after = m.cloneNet(net); m.sgdStep(after, x, c, lr, act);
        for (let l = 0; l < net.W.length; l++) for (let j = 0; j < net.W[l].length; j++) {
            for (let i = 0; i < net.W[l][j].length; i++) {
                const h = 1e-6, up = m.cloneNet(net), dn = m.cloneNet(net);
                up.W[l][j][i] += h; dn.W[l][j][i] -= h;
                const g = (loss(up) - loss(dn)) / (2 * h);
                near((net.W[l][j][i] - after.W[l][j][i]) / lr, g, 1e-4);
            }
            const h = 1e-6, up = m.cloneNet(net), dn = m.cloneNet(net);
            up.b[l][j] += h; dn.b[l][j] -= h;
            near((net.b[l][j] - after.b[l][j]) / lr, (loss(up) - loss(dn)) / (2 * h), 1e-4);
        }
    }
});

test('softmax sums to one and survives large logits', async () => {
    const { softmax } = await model();
    const p = softmax([1000, 999, -5]);
    near(p.reduce((a, b) => a + b, 0), 1, 1e-12);
    assert.ok(p.every(Number.isFinite));
});

test('everything is seeded: the same settings give the same network at every epoch', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'moons', seed: 3, layers: 2, epoch: 20 });
    const a = m.derive(s).net, key = JSON.stringify(a);
    // a different seed changes it; the same one, asked again from a fresh object, does not
    assert.equal(JSON.stringify(m.derive({ ...s }).net), key);
    assert.notEqual(JSON.stringify(m.derive(m.normalizeState({ ...s, seed: 4 })).net), key);
    const order = m.epochOrder(10, 1, 3);
    assert.deepEqual([...order].sort((x, y) => x - y), [...Array(10).keys()]);
    assert.deepEqual(m.epochOrder(10, 1, 3), order);
    assert.notDeepEqual(m.epochOrder(10, 1, 4), order);
});

test('the epoch moves both ways: going back gives the network that was there', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, epoch: 30 });
    const at10 = JSON.stringify(m.derive({ ...s, epoch: 10 }).net);
    m.derive(s);
    assert.equal(JSON.stringify(m.derive({ ...s, epoch: 10 }).net), at10);
    assert.equal(m.derive(s).history.length, 31);
});

test('XOR: one hidden layer of 4 ReLU units learns it; training lowers the loss', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, epoch: 150 }));
    assert.ok(d.history[150].loss < d.history[0].loss / 3, `loss ${d.history[0].loss} → ${d.history[150].loss}`);
    assert.ok(d.ev.acc >= 0.95, `accuracy ${d.ev.acc}`);
});

test('blobs has three classes and the output layer has three units; custom uses the classes you placed', async () => {
    const m = await model();
    assert.deepEqual(m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'blobs' })).sizes, [2, 4, 3]);
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'custom', layers: 2, neurons: 3, points: [[0.1, 0.1, 0], [0.9, 0.9, 3]] });
    assert.deepEqual(m.derive(s).sizes, [2, 3, 3, 4]);
    assert.deepEqual(m.derive(m.normalizeState({ ...s, points: [] })).sizes, [2, 3, 3, 2]);
});

test('a trace of the picked point: every layer, a softmax at the end', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, layers: 3, neurons: 5, pick: 7, epoch: 5 }));
    assert.deepEqual(d.trace.a.map(a => a.length), [2, 5, 5, 5, 2]);
    near(d.trace.a[4][0] + d.trace.a[4][1], 1, 1e-12);
    const p = d.points[7];
    assert.deepEqual(d.trace.a[0], m.input(p[0], p[1]));
});

test('normalize: out-of-range values clamp, bad ones take defaults, pick and unit must exist', async () => {
    const m = await model();
    const s = m.normalizeState({ dataset: 'nope', activation: 'gelu', layers: 9, neurons: 1, lr: 7, epoch: 99999, n: 5, pick: 10000, unit: [4, 0] });
    assert.deepEqual([s.dataset, s.activation, s.layers, s.neurons, s.lr, s.epoch, s.n, s.pick, s.unit],
                     ['xor', 'relu', 3, 2, 1, m.MAX_EPOCHS, 20, null, null]);
    assert.deepEqual(m.normalizeState({ ...m.STATE_DEFAULTS, unit: [1, 3] }).unit, [1, 3]);
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, unit: [1, 4] }).unit, null);
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'moons', points: [[0, 0, 0]] }).points, null);
    assert.deepEqual(m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'custom', points: [[2, -1, 9], 'x'] }).points, [[1, 0, 4]]);
});

test('a large learning rate can diverge; it is reported, not hidden', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'spiral', layers: 3, neurons: 8, lr: 1, epoch: 60 }));
    assert.equal(typeof d.diverged, 'boolean');
});

test('1000 epochs of the largest network replay in reasonable time', async () => {
    const m = await model();
    const t = Date.now();
    m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, dataset: 'spiral', n: 300, layers: 3, neurons: 8, epoch: 1000, seed: 99 }));
    assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`);
});
