// The logistic regression page never saved ?state= before the runtime; its old links carry URLStateManager params,
// named by control id less -select / -slider. Its step count was a text input, which the old manager never saved.
// The chapters don't link to it, but its Share button wrote these addresses.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/logistic-regression-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: the address the old Share button wrote', async () => {
    const s = await loadFrom('?geometry-view=probability&geometry-w1=-2&geometry-w2=2&geometry-bias=0&show-construction=1&selected-point=0&dataset=linear&lr=0.5&show-probability=1&show-boundary=1');
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(s, { ...STATE_DEFAULTS });
});

test('v0: other values, unchecked boxes, and the full control ids', async () => {
    const s = await loadFrom('?geometry-view=2d&geometry-w1=-1.5&geometry-w2=3&geometry-bias=0.5&show-construction=0&selected-point=4&dataset=overlap&lr=0.8&show-probability=0&show-boundary=false');
    assert.deepEqual([s.view, s.w1, s.w2, s.b, s.construction, s.sel, s.dataset, s.lr, s.shading, s.boundary, s.iter],
        ['2d', -1.5, 3, 0.5, false, 4, 'overlap', 0.8, false, false, 0]);
    const f = await loadFrom('?dataset-select=xor&lr-slider=1.2&geometry-view=score');
    assert.deepEqual([f.dataset, f.lr, f.view], ['xor', 1.2, 'score']);
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?state=%%%', '?state=eyJrIjoxfQ', '?state=eyJrIjoyfQ', '?geometry-view=4d&dataset=spiral&lr=abc'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS });
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, view: 'score', w1: 'big', points: 'none', iter: -4, extra: 1 }));
    assert.deepEqual([f.view, f.w1, f.points, f.iter, 'extra' in f], ['score', -2, null, 0, false]);
});

test('v1, frozen: custom points, a run part-way through, the side camera', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MSwibiI6MjAsInBvaW50cyI6W1swLjEsMC4yLDBdLFswLjgsMC45LDFdLFswLjMsMC43LDFdLFswLjYsMC40LDBdXSwidzEiOjEuNSwidzIiOi0wLjUsImIiOjAuMjUsImxyIjowLjgsImxpbWl0Ijo0MDAsIml0ZXIiOjM3LCJ2aWV3Ijoic2NvcmUiLCJjYW1lcmEiOiJzaWRlIiwieWF3IjotMi4zNTYyLCJwaXRjaCI6MC4wODczLCJ6b29tIjoxLjMsInBhbiI6WzAuMSwtMC4wNV0sImNvcm5lciI6WzAsMV0sImV4dGVudCI6MTIsInNoYWRpbmciOmZhbHNlLCJib3VuZGFyeSI6dHJ1ZSwiY29uc3RydWN0aW9uIjpmYWxzZSwic2VsIjoyfQ');
    assert.deepEqual(s, { dataset: 'custom', seed: 1, n: 20, points: [[0.1, 0.2, 0], [0.8, 0.9, 1], [0.3, 0.7, 1], [0.6, 0.4, 0]],
        w1: 1.5, w2: -0.5, b: 0.25, lr: 0.8, limit: 400, iter: 37, view: 'score', camera: 'side', yaw: -2.3562, pitch: 0.0873,
        zoom: 1.3, pan: [0.1, -0.05], corner: [0, 1], extent: 12, shading: false, boundary: true, construction: false, sel: 2 });
    const { derive } = await model();
    const d = derive(s);
    assert.equal(d.run.ws.length, 38);
    assert.ok(d.loss < d.run.losses[0]);
    assert.equal(d.update.lr, 0.8);
});
