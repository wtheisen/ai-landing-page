// The old page (before the runtime): base.njk's URLStateManager saved its inputs by id and rewrote the URL on every
// load: ?distribution-select=swiss-roll&steps-slider=50&process-select=forward&speed-slider=5. The step was not saved
// (it opened at step 0) and the points were random on every load. Only topics.csv links to the page, without params
// (checked 2026-12-04). The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/diffusion-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('old addresses: the bare page and ?embed=viz open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=viz', '?embed=fig&theme=dark']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('old links: distribution, steps and process carry over; speed is ignored', async () => {
    const s = await loadFrom('?distribution-select=ring&steps-slider=37&process-select=both&speed-slider=9');
    assert.deepEqual([s.dist, s.steps, s.mode, s.k, s.schedule], ['ring', 37, 'both', 0, 'linear']);
    const t = await loadFrom('?distribution-select=gaussian-mixture&steps-slider=100&process-select=reverse');
    assert.deepEqual([t.dist, t.steps, t.mode], ['gaussian-mixture', 100, 'reverse']);
    const bad = await loadFrom('?distribution-select=spiral&steps-slider=5&process-select=sideways');
    assert.deepEqual([bad.dist, bad.steps, bad.mode], ['swiss-roll', 10, 'forward']);
});

test('v1, frozen: both directions, cosine, mid-reverse, a pick and the denoiser arrows', async () => {
    const st = { v: 1, dist: 'two-moons', steps: 80, schedule: 'cosine', mode: 'both', k: 120, seed: 7, pick: 42, field: true, data: false };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: reverse, finished', async () => {
    const st = { v: 1, dist: 'swiss-roll', steps: 50, schedule: 'linear', mode: 'reverse', k: null, seed: 1, pick: null, field: false, data: true };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, dist: 'ring', k: 999, extra: 7 }));
    assert.deepEqual([s.dist, s.steps, s.k, 'extra' in s], ['ring', 50, null, false]);
});
