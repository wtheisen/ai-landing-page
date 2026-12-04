// The linear transformation page never saved ?state= before the runtime; its old links are URLStateManager params
// (the chapters link one: w00=1.6&w01=0.9&w10=0.5&w11=1.3&preset=identity&toggle-*). These must keep loading.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/linear-transform-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: the chapter link; its preset param is ignored, as the old page ignored it', async () => {
    const s = await loadFrom('?w00=1.6&w01=0.9&w10=0.5&w11=1.3&preset=identity&toggle-grid=1&toggle-basis=1&toggle-circle=1&toggle-eigen=1&toggle-data=0');
    assert.deepEqual([s.w00, s.w01, s.w10, s.w11], [1.6, 0.9, 0.5, 1.3]);
    assert.equal(s.preset, 'custom');
    assert.equal(s.eigen, true);
    assert.equal(s.data, false);
});

test('v0: speed and toggles off; out-of-range entries clamp', async () => {
    const s = await loadFrom('?speed-slider=8&toggle-grid=0&w00=12');
    assert.equal(s.speed, 8);
    assert.equal(s.grid, false);
    assert.equal(s.w00, 5);
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?state=%%%', '?state=eyJrIjoxfQ', '?state=eyJrIjoyfQ']) assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS });
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, w00: 2, w11: 2, chain: 'x', step: 3, extra: 1 }));
    assert.equal(f.preset, 'scale2x');
    assert.deepEqual(f.chain, []);
    assert.equal(f.step, null);
});

test('v1, frozen: a two-matrix chain playing its second step', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJ3MDAiOjAsIncwMSI6LTIsIncxMCI6MC41LCJ3MTEiOjAsInByZXNldCI6ImN1c3RvbSIsImdyaWQiOnRydWUsImJhc2lzIjp0cnVlLCJjaXJjbGUiOmZhbHNlLCJlaWdlbiI6dHJ1ZSwiZGF0YSI6dHJ1ZSwic3BlZWQiOjcsImNoYWluIjpbWzAsLTEsMSwwXSxbMiwwLDAsMC41XV0sInN0ZXAiOjF9');
    assert.deepEqual(s, { w00: 0, w01: -2, w10: 0.5, w11: 0, preset: 'custom', grid: true, basis: true, circle: false,
        eigen: true, data: true, speed: 7, chain: [[0, -1, 1, 0], [2, 0, 0, 0.5]], step: 1 });
});
