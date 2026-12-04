// The bbn page never saved ?state= before the runtime. Its old links carry the URLStateManager param of its network
// select (written ?network=). Evidence, the selected query and CPTs were never saved. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/bbn-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?network=sprinkler'), { ...STATE_DEFAULTS, network: 'sprinkler' });
    assert.deepEqual(await loadFrom('?network-select=student'), { ...STATE_DEFAULTS, network: 'student' });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0', '?network=asia'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, network: 'alarm', evidence: { john: 0, mary: 7, ghost: 1 }, cpt: { alarm: { 'True,True': [3, 1], 'x': [1] }, john: 5 },
        query: ['mary', 2], extra: 1 }));
    assert.deepEqual(f, { network: 'alarm', evidence: { john: 0 }, cpt: { alarm: { 'True,True': [0.75, 0.25] } }, query: null });
});

test('v1, frozen: the student network with two observations, an edited CPT row and a query', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJuZXR3b3JrIjoic3R1ZGVudCIsImV2aWRlbmNlIjp7ImxldHRlciI6MCwic2F0IjoxfSwiY3B0Ijp7ImdyYWRlIjp7IkhhcmQsSGlnaCI6WzAuNSwwLjMsMC4yXX19LCJxdWVyeSI6WyJpbnRlbGxpZ2VuY2UiLDBdfQ');
    assert.deepEqual(s, { network: 'student', evidence: { letter: 0, sat: 1 }, cpt: { grade: { 'Hard,High': [0.5, 0.3, 0.2] } }, query: ['intelligence', 0] });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.post.intelligence[0].toFixed(4), d.work.hidden, d.work.skipped], ['0.0402', ['difficulty', 'grade'], []]);
});
