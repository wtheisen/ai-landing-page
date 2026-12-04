// The Naive Bayes page never saved ?state= before the runtime; its old links carry URLStateManager params, named by
// control id less -select / -slider. The chapters don't link to it, but its Share button wrote these addresses.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/naive-bayes-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const s = await loadFrom('?new-training-class=spam&alpha=0.5&gnb-dataset=imbal-blobs&gnb-dist=laplace&gnb-noise=0.2&gnb-samples=150');
    assert.equal(s.alpha, 0.5);
    assert.equal(s.dataset, 'blobs');
    assert.equal(s.ratio, 4);
    assert.equal(s.dist, 'laplace');
    assert.equal(s.n, 150);
    assert.equal(s.mode, 'continuous');
});

test('v0: log probabilities on, and the full control ids', async () => {
    assert.equal((await loadFrom('?show-log-probs=true')).logs, true);
    const s = await loadFrom('?alpha-slider=1.7&gnb-dataset-select=spiral&gnb-dist-select=kde&gnb-samples-slider=60');
    assert.deepEqual([s.alpha, s.dataset, s.dist, s.n], [1.7, 'spiral', 'kde', 60]);
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?state=%%%', '?state=eyJrIjoxfQ', '?state=eyJrIjoyfQ']) assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS });
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, mode: 'discrete', alpha: 'lots', train: 'none', extra: 1 }));
    assert.equal(f.mode, 'discrete');
    assert.equal(f.alpha, 1);
    assert.equal(f.train, null);
});

test('v1, frozen: discrete, α = 0, own training messages, and the continuous side set', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJtb2RlIjoiZGlzY3JldGUiLCJtZXNzYWdlIjoiRnJlZSBsdW5jaCBhdCB0aGUgbWVldGluZz8iLCJhbHBoYSI6MCwibG9ncyI6dHJ1ZSwidHJhaW4iOltbInNwYW0iLCJmcmVlIGNhc2ggbm93Il0sWyJoYW0iLCJsdW5jaCBtZWV0aW5nIGF0IG5vb24iXV0sInNvcnQiOiJ3b3JkIiwiYXNjIjp0cnVlLCJkYXRhc2V0IjoiYmxvYnMiLCJzZWVkIjo0LCJuIjoxMjAsInJhdGlvIjoyLCJkaXN0Ijoia2RlIiwicmVnaW9ucyI6ZmFsc2UsInF1ZXJ5IjpbMC4yNSwwLjc1XSwiZm9jdXMiOjJ9');
    assert.deepEqual(s, { mode: 'discrete', message: 'Free lunch at the meeting?', alpha: 0, logs: true,
        train: [['spam', 'free cash now'], ['ham', 'lunch meeting at noon']], sort: 'word', asc: true,
        dataset: 'blobs', seed: 4, n: 120, ratio: 2, dist: 'kde', regions: false, query: [0.25, 0.75], focus: 2 });
    const { derive } = await model();
    const d = derive(s);
    assert.equal(d.result.none, true);          // "free" rules ham out and "lunch" rules spam out
});
