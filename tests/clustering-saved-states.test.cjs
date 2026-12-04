// The clustering page never saved ?state= before the runtime; its old links carry URLStateManager params, named by
// control id less -select / -slider. Its K stepper was a read-only text input, which the old manager never saved,
// and its points (random, or clicked in) were never in the address. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/clustering-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?dataset=moons&algorithm=kmeans&show-voronoi=true&show-history=false&speed=5'),
        { ...STATE_DEFAULTS, dataset: 'moons', voronoi: true });
    assert.deepEqual(await loadFrom('?dataset-select=circles&algorithm-select=kmeans&show-voronoi=false&show-history=true&speed-slider=9'),
        { ...STATE_DEFAULTS, dataset: 'circles', history: true });
});

test('v0: the old default (custom, no points) and Random', async () => {
    const c = await loadFrom('?dataset=custom&show-voronoi=false&show-history=false');
    assert.deepEqual([c.dataset, c.points, c.step], ['custom', [], 0]);
    const { derive } = await model();
    assert.ok(derive(c).few);
    assert.equal((await loadFrom('?dataset=random')).dataset, 'random');
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0',
                     '?dataset=spiral&show-voronoi=maybe&algorithm=dbscan', '?k-value=6'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    assert.equal((await loadFrom('?state=' + encodeState({ k: 1 }))).k, 2);   // K below the range clamps
    const f = await loadFrom('?state=' + encodeState({ v: 9, k: 50, n: 7, step: 1e9, start: [[0, 0]], points: 'none', voronoi: 'yes', extra: 1 }));
    assert.deepEqual([f.k, f.n, f.start, f.points, 'extra' in f], [8, 30, null, null, false]);
    const { derive } = await model();
    assert.ok(derive(f).finished);
});

test('v1, frozen: custom points, hand-placed centroids, part-way through', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MiwibiI6MTIwLCJwb2ludHMiOltbMC4xLDAuMV0sWzAuMTUsMC4yXSxbMC4yLDAuMTJdLFswLjgsMC44XSxbMC44NSwwLjldLFswLjksMC44Ml0sWzAuNSwwLjU1XSxbMC4xMiwwLjldXSwiayI6MiwiaW5pdFNlZWQiOjQsInN0YXJ0IjpbWzAuNSwwLjVdLFswLjYsMC40XV0sInN0ZXAiOjMsInZvcm9ub2kiOnRydWUsImhpc3RvcnkiOnRydWV9');
    assert.deepEqual(s, { dataset: 'custom', seed: 2, n: 120,
        points: [[0.1, 0.1], [0.15, 0.2], [0.2, 0.12], [0.8, 0.8], [0.85, 0.9], [0.9, 0.82], [0.5, 0.55], [0.12, 0.9]],
        k: 2, initSeed: 4, start: [[0.5, 0.5], [0.6, 0.4]], step: 3, voronoi: true, history: true });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.stage.phase, d.stage.iteration, d.run.stages.length, d.sizes], ['assign', 2, 10, [6, 2]]);
    assert.deepEqual(d.centroids[1], [0.6, 0.4]);
});
