// CNN dimensions is new (2026-12-08): no old addresses. The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/cnn-dimensions-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('the bare page and the embeds open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=viz', '?embed=fig&parts=net&theme=dark']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('v1, frozen: the MNIST net, 3 blocks of 16 filters, 5 × 5, padding 2, stride 1, no pooling, fc 1 picked', async () => {
    const st = { v: 1, preset: 'mnist', blocks: 3, filters: 16, k: 5, pad: 2, stride: 1, pool: false, at: 5 };
    const s = await loadFrom(stateParam(st));
    assert.deepEqual(s, { preset: 'mnist', blocks: 3, filters: 16, k: 5, pad: 2, stride: 1, pool: false, at: 5 });
    const m = await model(), d = m.derive(s);
    assert.equal(d.layers[5].name, 'fc 1');
    assert.equal(d.layers[5].nin, 64 * 28 * 28);
});

test('v1, frozen: a net that breaks (7 × 7, no padding, 3 blocks) opens with its error layer picked', async () => {
    const st = { v: 1, preset: 'cifar', blocks: 3, filters: 32, k: 7, pad: 0, stride: 1, pool: true, at: 9 };
    const s = await loadFrom(stateParam(st));
    const m = await model(), d = m.derive(s);
    assert.ok(d.broken);
    assert.equal(s.at, d.layers.length - 1);
    assert.equal(d.layers[s.at].kind, 'error');
});
