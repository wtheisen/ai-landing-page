// The old page (before the runtime): base.njk's URLStateManager saved its inputs by id and rewrote the URL on every
// load: ?epoch=0&point-size=5&point-opacity=70&show-axes=true. The dataset, source and method buttons, the filter and
// the highlight were not saved; it opened on MNIST, CNN features, t-SNE, epoch 0. No chapter links to it with params
// (checked 2026-12-04). The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/mnist-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('old addresses: the bare page and ?embed=viz open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=viz', '?embed=fig&theme=dark']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('old links: the epoch slider, point size, opacity and axes carry over', async () => {
    const s = await loadFrom('?epoch=3&point-size=8&point-opacity=40&show-axes=false');
    assert.deepEqual([s.dataset, s.source, s.method, s.snap, s.size, s.opacity, s.axes], ['mnist', 'cnn', 'tsne', 3, 8, 40, false]);
    const last = await loadFrom('?epoch=6&point-size=5&point-opacity=70&show-axes=true');
    assert.deepEqual([last.snap, last.axes], [null, true]);
});

test('v1, frozen: CIFAR-10, UMAP, mid-training, a focus class and a pick', async () => {
    const st = { v: 1, dataset: 'cifar10', source: 'cnn', method: 'umap', snap: 4, hidden: [1, 9], focus: 3, pick: 412, size: 6, opacity: 80, axes: false };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: raw pixels, PCA, trained', async () => {
    const st = { v: 1, dataset: 'mnist', source: 'raw', method: 'pca', snap: null, hidden: [], focus: null, pick: null, size: 4, opacity: 60, axes: true };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, dataset: 'cifar10', extra: 7 }));
    assert.deepEqual([s.dataset, s.source, s.method, s.snap, 'extra' in s], ['cifar10', 'cnn', 'tsne', 0, false]);
});
