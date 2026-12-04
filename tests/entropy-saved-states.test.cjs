// The entropy page never saved ?state= before the runtime. Its old links carry the URLStateManager param of its one
// control, the preset select (preset-select). Its edited bars and bag were never saved. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/entropy-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?preset-select=loadedDie'), { ...STATE_DEFAULTS, preset: 'loadedDie', n: 6 });
    assert.deepEqual(await loadFrom('?preset-select=ballsInBag'), { ...STATE_DEFAULTS, preset: 'ballsInBag', n: 3 });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0', '?preset-select=d20'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, preset: 'custom', p: [3, 1, 'x', null], n: 40, draws: 1e9, extra: 1 }));
    assert.deepEqual([f.p, f.n, f.draws, 'extra' in f], [[0.75, 0.25, 0, 0], 4, 10000, false]);
    const g = await loadFrom('?state=' + encodeState({ preset: 'ballsInBag', counts: [50, -2, 1.6, 4, 4, 4, 4, 4], p: [1, 0] }));
    assert.deepEqual([g.counts, g.p, g.n], [[20, 0, 2, 4, 4, 4], null, 6]);
});

test('v1, frozen: a loaded die with a seventh face, 100 draws; an edited bag', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJwcmVzZXQiOiJsb2FkZWREaWUiLCJuIjo3LCJwIjpbMC4yNSwwLjIsMC4xOCwwLjE1LDAuMSwwLjA3LDAuMDVdLCJjb3VudHMiOm51bGwsImRyYXdzIjoxMDAsInNlZWQiOjN9');
    assert.deepEqual(s, { preset: 'loadedDie', n: 7, p: [0.25, 0.2, 0.18, 0.15, 0.1, 0.07, 0.05], counts: null, draws: 100, seed: 3 });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.labels[6], d.H.toFixed(4), d.rows.map(r => r.code).join(' '), d.sample.hits.join(), d.sample.last],
        ['7', '2.6371', '10 00 111 110 010 0111 0110', '18,26,18,17,11,3,7', 1]);
    const b = await loadFrom('?state=eyJ2IjoxLCJwcmVzZXQiOiJiYWxsc0luQmFnIiwibiI6NCwicCI6bnVsbCwiY291bnRzIjpbNCwwLDIsMl0sImRyYXdzIjowLCJzZWVkIjoxfQ');
    assert.deepEqual(b, { preset: 'ballsInBag', n: 4, p: null, counts: [4, 0, 2, 2], draws: 0, seed: 1 });
    assert.deepEqual(derive(b).p, [0.5, 0, 0.25, 0.25]);
});
