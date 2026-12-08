const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/cnn-dimensions-model.js');
const rows = (m, s) => m.layers(m.normalizeState(s)).map(l => [l.name, l.shape.join('×'), l.weights]);

test('the CIFAR net matches lec-architecture: every shape and weight count, total 2,250,954', async () => {
    const m = await model();
    assert.deepEqual(rows(m, {}), [
        ['input', '3×32×32', 0],
        ['conv 1', '32×32×32', 896],
        ['pool', '32×16×16', 0],
        ['conv 2', '64×16×16', 18496],
        ['pool', '64×8×8', 0],
        ['flatten', '4096', 0],
        ['fc 1', '512', 2097664],
        ['fc 2', '256', 131328],
        ['output', '10', 2570],
    ]);
    assert.equal(m.derive(m.normalizeState({})).total, 2250954);
});

test('the MNIST exercise matches Q7: total 421,642, 95% in the first fully connected layer', async () => {
    const m = await model();
    const s = m.normalizeState(m.presetKnobs('mnist')), d = m.derive(s);
    assert.deepEqual(d.layers.map(l => l.shape.join('×')), ['1×28×28', '32×28×28', '32×14×14', '64×14×14', '64×7×7', '3136', '128', '10']);
    assert.deepEqual(d.layers.map(l => l.weights), [0, 320, 0, 18496, 0, 0, 401536, 1290]);
    assert.equal(d.total, 421642);
    assert.equal(d.layers[d.biggest].name, 'fc 1');
    assert.equal(Math.round(d.share * 100), 95);
});

test('output size: ⌊(n + 2p − k) / s⌋ + 1, as lec-size-formula works it', async () => {
    const m = await model();
    assert.equal(m.outSize(8, 3, 1, 1), 8);
    assert.equal(m.outSize(8, 3, 1, 2), 4);
    assert.equal(m.outSize(28, 3, 1, 1), 28);
    assert.equal(m.outSize(32, 5, 0, 1), 28);
});

test('knobs: stride 2 and no padding shrink the maps; no pooling keeps them', async () => {
    const m = await model();
    const a = m.layers(m.normalizeState({ stride: 2, pad: 0 }));
    assert.deepEqual(a.find(l => l.name === 'conv 1').shape, [32, 15, 15]);
    const b = m.layers(m.normalizeState({ pool: false, blocks: 1 }));
    assert.deepEqual(b.map(l => l.kind), ['input', 'conv', 'flatten', 'fc', 'fc', 'fc']);
    assert.equal(b.find(l => l.kind === 'flatten').shape[0], 32 * 32 * 32);
});

test('a kernel too big for the map stops the network with an error layer', async () => {
    const m = await model();
    const L = m.layers(m.normalizeState({ preset: 'mnist', blocks: 3, k: 7, pad: 0, stride: 2 }));
    assert.equal(L[L.length - 1].kind, 'error');
    assert.ok(m.derive(m.normalizeState({ preset: 'mnist', blocks: 3, k: 7, pad: 0, stride: 2 })).broken);
});

test('normalize: bad knobs take defaults, the picked layer stays inside the network', async () => {
    const m = await model();
    const s = m.normalizeState({ preset: 'imagenet', blocks: 9, filters: 'x', k: 4, pad: -1, stride: 3, pool: 'yes', at: 99 });
    assert.deepEqual([s.preset, s.blocks, s.filters, s.k, s.pad, s.stride, s.pool], ['cifar', 2, 32, 3, 1, 1, true]);
    assert.equal(s.at, m.layers(s).length - 1);
    assert.equal(m.normalizeState({ at: -2 }).at, null);
});
