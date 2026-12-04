// The old page (before the runtime) saved no state: no URLStateManager, no params, and its tensor was random on every
// load. No chapter links to it with params (checked 2026-12-04). So its old addresses are the bare page and ?embed=viz;
// the v1 states below are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/normalization-model.js');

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

test('v1, frozen: GroupNorm on a 3 × 6 × 5 tensor, 3 groups, cell [2, 4, 1] picked', async () => {
    const st = { v: 1, norm: 'group', layout: 'image', N: 3, C: 6, S: 5, G: 3, eps: -5, spread: 1.4, affine: false, seed: 12, pick: [2, 4, 1], show: 'y' };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
    const m = await model(), d = m.derive(s);
    assert.equal(d.cells.length, 10);
    assert.equal(d.groupCount, 9);
});

test('v1, frozen: LayerNorm over a token in the sequence layout', async () => {
    const st = { v: 1, norm: 'layer', layout: 'sequence', N: 2, C: 8, S: 6, G: 2, eps: -6, spread: 1, affine: true, seed: 3, pick: [1, 0, 5], show: 'x' };
    const s = await loadFrom(stateParam(st));
    assert.deepEqual([s.norm, s.layout, s.C, s.S, s.pick], ['layer', 'sequence', 8, 6, [1, 0, 5]]);
    const m = await model(), d = m.derive(s);
    assert.equal(d.cells.length, 8);
    assert.ok(d.cells.every(([n, , t]) => n === 1 && t === 5));
});

test('a state with fields from the future and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, norm: 'rms', extra: { a: 1 }, N: 3 }));
    assert.deepEqual([s.norm, s.N, s.C, s.layout, 'extra' in s], ['rms', 3, 4, 'image', false]);
});
