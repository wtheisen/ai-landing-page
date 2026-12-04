// The old page (before the runtime): base.njk's URLStateManager saved its selects, sliders and checkboxes by id and
// rewrote the URL on every load: ?env-select=cliff&algo-select=qlearning&epsilon-slider=0.1&lr-slider=0.1&
// gamma-slider=0.99&speed-slider=5&toggle-qvalues=false&toggle-policy=true. Training was not saved; it opened untrained.
// Only topics.csv links to the page, without params (checked 2026-12-04). The v1 states are frozen.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/reinforcement-learning-model.js');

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

test('old links: environment, algorithm, the three sliders and both toggles carry over', async () => {
    const s = await loadFrom('?env-select=frozen&algo-select=sarsa&epsilon-slider=0.25&lr-slider=0.5&gamma-slider=0.9&speed-slider=8&toggle-qvalues=true&toggle-policy=false');
    assert.deepEqual([s.env, s.algo, s.epsilon, s.alpha, s.gamma, s.q, s.policy, s.frame], ['frozen', 'sarsa', 0.25, 0.5, 0.9, true, false, 0]);
    const d = await loadFrom('?env-select=cliff&algo-select=qlearning&epsilon-slider=0.1&lr-slider=0.1&gamma-slider=0.99&speed-slider=5&toggle-qvalues=false&toggle-policy=true');
    const m = await model();
    assert.deepEqual(d, m.normalizeState(m.STATE_DEFAULTS));
    const bad = await loadFrom('?env-select=lava&algo-select=dqn&epsilon-slider=3&lr-slider=0');
    assert.deepEqual([bad.env, bad.algo, bad.epsilon, bad.alpha], ['cliff', 'qlearning', 1, 0.01]);
});

test('v1, frozen: SARSA on the maze, mid-training, Q-values and a picked cell', async () => {
    const st = { v: 1, env: 'custom', algo: 'sarsa', epsilon: 0.2, alpha: 0.3, gamma: 0.9, episodes: 200, frame: 25, seed: 4, q: true, policy: false, greedy: false, pick: [1, 2] };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: trained cliff walk', async () => {
    const st = { v: 1, env: 'cliff', algo: 'qlearning', epsilon: 0.1, alpha: 0.1, gamma: 0.99, episodes: 500, frame: null, seed: 1, q: false, policy: true, greedy: true, pick: null };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, env: 'frozen', episodes: 7, frame: 999, pick: [9, 9], extra: 1 }));
    assert.deepEqual([s.env, s.episodes, s.frame, s.pick, 'extra' in s], ['frozen', 500, null, null, false]);
});
