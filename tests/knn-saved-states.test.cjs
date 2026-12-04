// Saved KNN links must keep loading after any rebuild. Each case is an address in a form the page has
// actually produced; add the new form here whenever STATE_VERSION changes.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = async () => ({ ...(await import('../static/js/lib/viz-runtime.js')), ...(await import('../static/js/knn-model.js')) });

// the page's own load path, without the DOM: query -> defaults + legacy params + ?state= (migrated) -> normalize
async function open(search) {
    const m = await load();
    const q = m.parseQuery(search);
    return m.normalizeState(m.initialState(m.STATE_DEFAULTS, q, m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: the pre-runtime page (URLStateManager params, as the old page wrote them)', async () => {
    const { STATE_DEFAULTS } = await load();
    // copied from the old page's address bar on 2026-12-04
    assert.deepEqual(await open('?dataset=moons&distance-metric=euclidean'), { ...STATE_DEFAULTS });
    const s = await open('?dataset=xor&distance-metric=chebyshev&show-boundaries=1&weighted-knn=1');
    assert.equal(s.dataset, 'xor');
    assert.equal(s.metric, 'chebyshev');
    assert.equal(s.boundaries, true);
    assert.equal(s.weighted, true);
    assert.equal(s.k, 3);                                          // the old page never saved k
    assert.equal((await open('?dataset-select=spiral')).dataset, 'spiral');   // older control id
});

test('v0: bare embed addresses the chapters use (?embed=viz|fig) load the defaults', async () => {
    const { STATE_DEFAULTS } = await load();
    for (const qs of ['', '?embed=viz', '?embed=fig', '?embed=1&theme=dark&dpr=3']) assert.deepEqual(await open(qs), { ...STATE_DEFAULTS }, qs);
});

test('v0: a ?state= without a version is read field by field; missing fields take defaults', async () => {
    const { encodeState, STATE_DEFAULTS } = await load();
    const s = await open('?state=' + encodeState({ k: 7, metric: 'manhattan' }));
    assert.deepEqual(s, { ...STATE_DEFAULTS, k: 7, metric: 'manhattan' });
});

test('v1: a state saved by the rebuilt page (frozen) loads exactly', async () => {
    const saved = 'eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MSwibiI6MTAwLCJwb2ludHMiOltbMC4yLDAuMiwwXSxbMC44LDAuOCwxXSxbMC41LDAuMywyXSxbMC40LDAuNywxXV0sImsiOjMsIm1ldHJpYyI6ImV1Y2xpZGVhbiIsIndlaWdodGVkIjp0cnVlLCJib3VuZGFyaWVzIjp0cnVlLCJxdWVyeSI6WzAuNDUsMC41XSwic3RlcCI6Mn0';
    assert.deepEqual(await open('?embed=part&parts=plot&state=' + saved), {
        dataset: 'custom', seed: 1, n: 100, points: [[0.2, 0.2, 0], [0.8, 0.8, 1], [0.5, 0.3, 2], [0.4, 0.7, 1]],
        k: 3, metric: 'euclidean', weighted: true, boundaries: true, query: [0.45, 0.5], step: 2,
    });
});

test('nothing is rejected: damaged, foreign or future states are repaired, not refused', async () => {
    const { encodeState, STATE_DEFAULTS } = await load();
    const bad = await open('?state=' + encodeState({ v: 1, dataset: 'nope', metric: 'cosine', k: 'abc', query: [2, -1], points: [[0.1, 0.1, 0], 'x', [1, 2]], step: 99, weighted: 'yes' }));
    assert.equal(bad.dataset, 'moons');
    assert.equal(bad.metric, 'euclidean');
    assert.equal(bad.k, 3);
    assert.deepEqual(bad.query, [1, 0]);
    assert.deepEqual(bad.points, [[0.1, 0.1, 0]]);
    assert.equal(bad.step, null);
    assert.equal(bad.weighted, false);
    assert.equal((await open('?state=' + encodeState({ v: 99, k: 9, someFutureField: 1 }))).k, 9);
    assert.deepEqual(await open('?state=not-base64!!'), { ...STATE_DEFAULTS });
    assert.deepEqual(await open('?state=' + encodeState([1, 2, 3])), { ...STATE_DEFAULTS });
});

test('a state that leaves the page carries its version, and loads back unchanged', async () => {
    const { encodeState, STATE_VERSION, normalizeState, STATE_DEFAULTS } = await load();
    const s = normalizeState({ ...STATE_DEFAULTS, k: 5, query: [0.3, 0.6], step: 1 });
    const out = { v: STATE_VERSION, ...s };                        // what viz.get() / eai-changed / ?state= carry
    assert.deepEqual(await open('?state=' + encodeState(out)), s);
});
