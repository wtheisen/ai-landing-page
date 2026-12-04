// The old page (before the runtime) saved only URLStateManager params: dataset-select, activation-select and
// lr-slider (as dataset, activation, lr) and speed-slider. Its layer and neuron steppers were text inputs, never saved.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/neural-network-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    const q = parseQuery(search);
    for (const p of m.DROP_PARAMS) delete q.params[p];
    return m.normalizeState(initialState(m.STATE_DEFAULTS, q, m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('old params: dataset, activation and learning rate carry over; speed is dropped', async () => {
    const s = await loadFrom('?dataset=spiral&activation=tanh&lr=0.123&speed=8');
    assert.deepEqual([s.dataset, s.activation, s.lr, s.epoch], ['spiral', 'tanh', 0.123, 0]);
});

test('old blobs (two blobs then) opens the shared three-class blobs', async () => {
    assert.equal((await loadFrom('?dataset=blobs')).dataset, 'blobs');
});

test('nonsense in old params takes the defaults', async () => {
    const s = await loadFrom('?dataset=mnist&activation=swish&lr=abc');
    assert.deepEqual([s.dataset, s.activation, s.lr], ['xor', 'relu', 0.05]);
});

test('v1, frozen: a trained spiral network with a picked point and a pinned unit', async () => {
    const { encodeState } = await rt();
    const v1 = { v: 1, dataset: 'spiral', n: 200, seed: 2, points: null, activation: 'tanh', layers: 2, neurons: 6, lr: 0.03, epoch: 40, pick: 12, unit: [2, 5], regions: false };
    const s = await loadFrom('?state=' + encodeState(v1));
    const { v, ...rest } = v1;
    assert.deepEqual(s, rest);
});

test('a state missing fields takes the defaults for them', async () => {
    const { encodeState } = await rt();
    const s = await loadFrom('?state=' + encodeState({ v: 1, dataset: 'moons', epoch: 12 }));
    assert.deepEqual([s.dataset, s.epoch, s.layers, s.neurons, s.activation, s.regions], ['moons', 12, 1, 4, 'relu', true]);
});
