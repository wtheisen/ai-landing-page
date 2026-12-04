// The old page (before the runtime): base.njk's URLStateManager saved its sliders and checkbox as norm-n, norm-c,
// norm-s, norm-g, norm-eps (log10), norm-noise and norm-affine-cb ('1', or absent when unchecked), rewriting the URL on
// every load. Its tensor was random and its layer buttons unsaved. No chapter links to it with params (checked
// 2026-12-04); the links below are the formats it wrote. The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/normalization-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    const base = { ...m.STATE_DEFAULTS, ...m.legacyDefaults(new URLSearchParams(search)) };   // as the page does
    return m.normalizeState(initialState(base, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('old addresses: the bare page and ?embed=viz open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=viz', '?embed=fig&theme=dark']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('the old default link: the defaults, affine on', async () => {
    const s = await loadFrom('?norm-n=2&norm-c=4&norm-s=4&norm-g=2&norm-eps=-5&norm-noise=1.5&norm-affine-cb=1');
    assert.deepEqual([s.norm, s.N, s.C, s.S, s.G, s.eps, s.spread, s.affine], ['batch', 2, 4, 4, 2, -5, 1.5, true]);
});

test('an old link with other sizes and the affine box unchecked; its G = 3 of C = 8 snaps to 2', async () => {
    const s = await loadFrom('?norm-n=4&norm-c=8&norm-s=6&norm-g=3&norm-eps=-3&norm-noise=2.4');
    assert.deepEqual([s.N, s.C, s.S, s.G, s.eps, s.spread, s.affine], [4, 8, 6, 2, -3, 2.4, false]);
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
