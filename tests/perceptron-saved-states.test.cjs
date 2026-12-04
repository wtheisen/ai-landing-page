// The perceptron page never saved ?state= before the runtime; its old links carry URLStateManager params, named by
// control id less -select / -slider / -toggle. Its data were random on every load, so its weight boxes (weight-x /
// -y / -bias) are dropped: they belonged to points that no longer exist. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/perceptron-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const s = await loadFrom('?dataset=xor&pc-dimension=construction&init=zero&lr=0.1&shuffle=false&show-boundary=true&show-vector=true&show-components=false&show-projection=false&show-margin=true&pc-camera-view=side&pc-view=code&weight-x=0.31&weight-y=-0.2&weight-bias=0.05&edit-mode=inspect');
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(s, { ...STATE_DEFAULTS, dataset: 'xor', view: '3d', construction: true, init: 'zero', lr: 0.1, shuffle: false,
        vector: true, margin: true, camera: 'side', mathView: 'code' });
});

test('v0: the full control ids, other views, unchecked boxes', async () => {
    const s = await loadFrom('?dataset-select=moons&pc-view-select=matrix&init-select=random&lr-slider=0.25&shuffle-toggle=0&pc-dimension=weights&show-boundary=false');
    assert.deepEqual([s.dataset, s.mathView, s.init, s.lr, s.shuffle, s.view, s.boundary], ['moons', 'matrix', 'random', 0.25, false, 'weights', false]);
    for (const view of ['2d', 'projection', '3d', 'shared-box', 'shared-score']) assert.equal((await loadFrom('?pc-dimension=' + view)).view, view);
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJrIjoxfQ', '?state=eyJrIjoyfQ',
                     '?dataset=spiral&pc-dimension=4d&lr=abc&init=he', '?weight-x=9&weight-y=9&weight-bias=9&teaching-step=40'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, view: 'weights', start: [1, 'x', 2], points: 'none', step: 1e9, lr: 7, n: 999,
                                                        cam: { yaw: 10, pitch: 9 }, extra: 1 }));
    assert.deepEqual([f.view, f.start, f.points, f.lr, f.n, f.cam.pitch, 'extra' in f], ['weights', null, null, 1, 200, 1.5, false]);
    assert.ok(Math.abs(f.cam.yaw) <= Math.PI);
    const { derive } = await model();
    assert.equal(f.step, derive(f).run.steps - 1);
});

test('v1, frozen: custom points, hand-set weights, a run part-way through, the side camera', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MywibiI6MjAsInBvaW50cyI6W1sxLDIsMF0sWzgsOSwxXSxbMyw3LDFdLFs2LDQsMF0sWzIsOCwxXSxbOSwxLDBdXSwiaW5pdCI6Inplcm8iLCJzdGFydCI6WzAuNSwtMC4yNSwxXSwibHIiOjAuMSwiZXBvY2hzIjoyMCwic2h1ZmZsZSI6ZmFsc2UsInN0ZXAiOjksInZpZXciOiJzaGFyZWQtc2NvcmUiLCJjb25zdHJ1Y3Rpb24iOmZhbHNlLCJjYW1lcmEiOiJzaWRlIiwiY2FtIjp7InlhdyI6LTAuNDUsInBpdGNoIjowLjA4NzMsInpvb20iOjIuNSwicGFuIjpbMTAsLTVdfSwiYm91bmRhcnkiOnRydWUsInZlY3RvciI6dHJ1ZSwibWFyZ2luIjp0cnVlLCJjb21wb25lbnRzIjpmYWxzZSwiZGlyZWN0IjpmYWxzZSwic2VsIjotMSwibWF0aFZpZXciOiJtYXRyaXgifQ');
    assert.deepEqual(s, { dataset: 'custom', seed: 3, n: 20, points: [[1, 2, 0], [8, 9, 1], [3, 7, 1], [6, 4, 0], [2, 8, 1], [9, 1, 0]],
        init: 'zero', start: [0.5, -0.25, 1], lr: 0.1, epochs: 20, shuffle: false, step: 9, view: 'shared-score', construction: false,
        camera: 'side', cam: { yaw: -0.45, pitch: 0.0873, zoom: 2.5, pan: [10, -5] }, boundary: true, vector: true, margin: true,
        components: false, direct: false, sel: -1, mathView: 'matrix' });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual(d.start, [0.5, -0.25, 1]);   // hand-set weights win over init
    assert.deepEqual([d.step.phase, d.step.index, d.step.epoch, d.run.steps], ['prediction', 3, 1, 480]);
    assert.equal(d.teach.lr, 0.1);
});

test('the default learning rate is 0.1 (Eric, 2026-12-04; it was 0.005): links that name one keep it', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.equal(STATE_DEFAULTS.lr, 0.1);
    assert.equal((await loadFrom('?dataset=xor&init=zero')).lr, 0.1);                  // an old link without lr=
    assert.equal((await loadFrom('?dataset=xor&lr=0.005')).lr, 0.005);                  // one with it
    assert.equal((await loadFrom('?lr-slider=0.25')).lr, 0.25);
    const { encodeState } = await rt();
    assert.equal((await loadFrom('?state=' + encodeState({ v: 1, dataset: 'moons', step: 3 }))).lr, 0.1);   // a v1 state without lr
    assert.equal((await loadFrom('?state=' + encodeState({ v: 1, dataset: 'moons', lr: 0.005 }))).lr, 0.005);
});
