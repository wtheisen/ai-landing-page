// The old page (before the runtime) saved URLStateManager params: weight-preset, activation, x1, x2, target, lr, and
// a custom `training` param holding its trained weights (base64 JSON {step, hidden, hiddenBias, output, outputBias,
// initialLoss, lossHistory}). No chapter links to it with params (checked 2026-12-04); these are its own formats.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/backpropagation-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('the old default link opens the same network', async () => {
    const s = await loadFrom('?weight-preset=balanced&activation=sigmoid&x1=0.5&x2=0.8&target=1&lr=0.5');
    assert.deepEqual([s.preset, s.activation, s.x1, s.x2, s.target, s.lr, s.steps, s.start], ['balanced', 'sigmoid', 0.5, 0.8, 1, 0.5, 0, null]);
});

test('old params: saturated tanh with other inputs', async () => {
    const s = await loadFrom('?weight-preset=saturated&activation=tanh&x1=0.1&x2=0.25&target=0&lr=0.05');
    assert.deepEqual([s.preset, s.activation, s.x1, s.x2, s.target, s.lr], ['saturated', 'tanh', 0.1, 0.25, 0, 0.05]);
});

test('old training param: its trained weights become the starting network', async () => {
    const payload = { step: 25, hidden: [[0.5, -0.3], [0.2, 0.6], [-0.4, 0.45]], hiddenBias: [0.12, -0.08, 0.07], output: [0.9, -0.2, 0.6], outputBias: 0.1, initialLoss: 0.1, lossHistory: [0.1, 0.05] };
    const b64 = Buffer.from(JSON.stringify(payload)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const s = await loadFrom('?weight-preset=balanced&activation=sigmoid&x1=0.5&x2=0.8&target=1&lr=0.5&training=' + b64);
    assert.deepEqual(s.start, { wh: payload.hidden, bh: payload.hiddenBias, wo: payload.output, bo: payload.outputBias });
    const m = await model();
    assert.equal(m.derive(s).net.wo[0], 0.9);
});

test('a malformed training param is ignored', async () => {
    assert.equal((await loadFrom('?training=%%%nope')).start, null);
});

test('v1, frozen: trained 40 steps with tanh, walking through the hidden deltas', async () => {
    const { encodeState } = await rt();
    const v1 = { v: 1, preset: 'small', activation: 'tanh', x1: 0.2, x2: 0.9, target: 0.3, lr: 0.8, start: null, steps: 40, walk: 9, sel: 'wh-1-0', view: 'forward' };
    const s = await loadFrom('?state=' + encodeState(v1));
    const { v, ...rest } = v1;
    assert.deepEqual(s, rest);
});
