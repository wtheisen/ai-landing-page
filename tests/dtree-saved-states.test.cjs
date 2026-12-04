// The decision tree page never saved ?state= before the runtime (it had no state functions; the chapters link only
// dtree.html), so its old links are URLStateManager params. These are the forms the page must keep reading.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/dtree-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: the old page\'s params, as its URL manager wrote them (id less -select)', async () => {
    const s = await loadFrom('?dataset=xor&criterion=gini&show-boundaries=0&animate-classification=1&max-depth-value=3');
    assert.equal(s.dataset, 'xor');
    assert.equal(s.criterion, 'gini');
    assert.equal(s.depth, 3);
    assert.equal(s.regions, false);
    assert.equal(s.tree, null);
});

test('v0: the full control ids are read too', async () => {
    const s = await loadFrom('?dataset-select=spiral&criterion-select=entropy');
    assert.equal(s.dataset, 'spiral');
    assert.equal(s.criterion, 'entropy');
});

test('v0: an old depth up to 15 still loads; beyond, it is clamped', async () => {
    assert.equal((await loadFrom('?max-depth-value=15')).depth, 15);
    assert.equal((await loadFrom('?max-depth-value=40')).depth, 15);
});

test('bare page, embeds, damaged and future states, and the editor fixtures give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?state=%%%', '?state=eyJrIjoxfQ', '?state=eyJrIjoyfQ']) assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS });
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, dataset: 'spiral', depth: 7, tree: { f: 'q' }, extra: 1 }));
    assert.equal(f.dataset, 'spiral');
    assert.equal(f.depth, 7);
    assert.deepEqual(f.tree, {});
});

test('v1, frozen: a designed tree with a query and a picked node', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MSwibiI6MTAwLCJwb2ludHMiOltbMC4yLDAuMiwwXSxbMC4zLDAuOCwxXSxbMC44LDAuMywxXSxbMC43LDAuNywwXV0sImJ1aWxkIjoiZGVzaWduIiwiY3JpdGVyaW9uIjoiZ2luaSIsImRlcHRoIjo0LCJ0cmVlIjp7ImYiOiJ4IiwidCI6MC41LCJsIjp7ImYiOiJ5IiwidCI6MC41LCJsIjp7fSwiciI6e319LCJyIjp7fX0sInJlZ2lvbnMiOmZhbHNlLCJxdWVyeSI6WzAuMjUsMC43NV0sInBpY2siOiJubCJ9');
    assert.deepEqual(s, { dataset: 'custom', seed: 1, n: 100, points: [[0.2, 0.2, 0], [0.3, 0.8, 1], [0.8, 0.3, 1], [0.7, 0.7, 0]],
        build: 'design', criterion: 'gini', depth: 4, tree: { f: 'x', t: 0.5, l: { f: 'y', t: 0.5, l: {}, r: {} }, r: {} },
        regions: false, query: [0.25, 0.75], pick: 'nl' });
});
