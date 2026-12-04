// SVM never saved ?state= before the runtime (no chapter links one), so its old links are URLStateManager params
// and bare embeds. These are the forms the page must keep reading.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/svm-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: the old page\'s URLStateManager params', async () => {
    const s = await loadFrom('?dataset=blobs3&kernel=rbf&c=2&gamma=0.5&degree-value=4&show-margin=1&show-boundary=1&show-sv=1');
    assert.equal(s.dataset, 'blobs');
    assert.equal(s.kernel, 'rbf');
    assert.equal(s.cLog, 2);
    assert.equal(s.gammaLog, 0.5);
    assert.equal(s.degree, 4);
    assert.equal(s.margin, true);
});

test('v0: bare page and embeds give the defaults (the chapters link svm.html, ?embed=1 and ?embed=viz)', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig']) assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS });
});

test('a ?state= without v, and a damaged or future one, still load', async () => {
    const { encodeState } = await rt();
    assert.equal((await loadFrom('?state=' + encodeState({ kernel: 'polynomial', degree: 5 }))).degree, 5);
    assert.equal((await loadFrom('?state=' + encodeState({ v: 9, kernel: 'rbf', extra: 1 }))).kernel, 'rbf');
    assert.equal((await loadFrom('?state=%%%')).kernel, 'linear');
    // the editor's test fixtures point at svm.html?state={"k":1}: an unknown field, ignored
    assert.equal((await loadFrom('?state=eyJrIjoxfQ')).kernel, 'linear');
});

test('v1, frozen: a state written by the rebuilt page', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY3VzdG9tIiwic2VlZCI6MSwibiI6ODAsInBvaW50cyI6W1swLjIsMC4yLDBdLFswLjgsMC44LDFdLFswLjMsMC43LDJdXSwia2VybmVsIjoicmJmIiwiY0xvZyI6MC41LCJnYW1tYUxvZyI6MS41LCJkZWdyZWUiOjMsIm1hcmdpbiI6ZmFsc2UsInJlZ2lvbnMiOnRydWUsInN2Ijp0cnVlLCJwaWNrIjoxfQ');
    assert.deepEqual(s, { dataset: 'custom', seed: 1, n: 80, points: [[0.2, 0.2, 0], [0.8, 0.8, 1], [0.3, 0.7, 2]], kernel: 'rbf', cLog: 0.5, gammaLog: 1.5, degree: 3, margin: false, regions: true, sv: true, pick: 1 });
});
