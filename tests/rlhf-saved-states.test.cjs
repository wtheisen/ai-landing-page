// The old page (before the runtime): base.njk's URLStateManager saved its select and sliders by id and rewrote the URL
// on every load: ?scenario-select=helpfulness&beta-slider=0.10&speed-slider=5. The PPO-steps stepper (a span) and the
// phase were not saved; it opened idle. Only topics.csv links to the page, without params (checked 2026-12-04).
// The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/rlhf-model.js');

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

test('old links: scenario and β carry over; speed is ignored', async () => {
    const s = await loadFrom('?scenario-select=safety&beta-slider=0.35&speed-slider=9');
    assert.deepEqual([s.scenario, s.beta, s.frame, s.steps], ['safety', 0.35, 0, 30]);
    const m = await model();
    assert.deepEqual(await loadFrom('?scenario-select=helpfulness&beta-slider=0.10&speed-slider=5'), m.normalizeState(m.STATE_DEFAULTS));
    const bad = await loadFrom('?scenario-select=honesty&beta-slider=9');
    assert.deepEqual([bad.scenario, bad.beta], ['helpfulness', 2]);
});

test('v1, frozen: safety, mid-RL, few comparisons, a picked response', async () => {
    const st = { v: 1, scenario: 'safety', beta: 0.3, pairs: 20, steps: 40, frame: 12, seed: 3, pick: 2 };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: the reward-model stage, and the finished run', async () => {
    for (const frame of [1, null]) {
        const st = { v: 1, scenario: 'helpfulness', beta: 0.1, pairs: 500, steps: 30, frame, seed: 1, pick: null };
        const s = await loadFrom(stateParam(st));
        const { v, ...rest } = st;
        assert.deepEqual(s, rest);
    }
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, scenario: 'safety', pairs: 7, pick: 9, extra: 1 }));
    assert.deepEqual([s.scenario, s.pairs, s.pick, 'extra' in s], ['safety', 100, null, false]);
});
