// bandits.html is new (2026-12-12): no old URLStateManager params. The v1 states below are frozen: a Lecture links to
// them, so they must load the same way for as long as the page exists.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/bandits-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), {}, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('the bare page and embeds open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=fig', '?embed=part&parts=arms,play']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('v1, frozen: UCB c = 1 at pull 30, next pull hidden, testbed UCB vs Thompson awaiting a reveal', async () => {
    const st = { v: 1, arms: 'reading', seed: 1, mean: 0, method: 'ucb', eps: 0.1, q1: 0, alpha: 0, c: 1, prior: 0, mode: 'agent', frame: 30,
        pulls: [], truth: true, next: false, preset: 'ucbts', metric: 'regret', mine: false, reveal: false, guess: 3 };
    const { v, ...rest } = st;
    assert.deepEqual(await loadFrom(stateParam(st)), { look: 'chart', ...rest });   // (look came later, 2026-12-12: chart by default)
});

test('v1, frozen: a person’s pulls with the true values hidden, on the shifted arms', async () => {
    const st = { v: 1, arms: 'random', seed: 7, mean: 4, method: 'ts', eps: 0.1, q1: 0, alpha: 0, c: 2, prior: 0, mode: 'you', frame: null,
        pulls: [0, 3, 3, 9, 9, 9], truth: false, next: true, preset: 'prior', metric: 'best', mine: true, reveal: true, guess: null };
    const { v, ...rest } = st;
    assert.deepEqual(await loadFrom(stateParam(st)), { look: 'chart', ...rest });   // (look came later, 2026-12-12: chart by default)
});

test('bad values take defaults or are clamped, never rejected', async () => {
    const s = await loadFrom(stateParam({ v: 1, method: 'dqn', eps: 4, c: -1, pulls: [1, 12, 'x', 3], guess: 9, preset: 'nope', frame: 9999 }));
    assert.deepEqual([s.method, s.eps, s.c, s.pulls, s.guess, s.preset, s.frame], ['eps', 1, 0, [1, 3], null, 'eps', null]);
});

test('v1 with look, frozen: the slot machines after a few plays', async () => {
    const st = { v: 1, look: 'slots', arms: 'reading', seed: 1, mean: 0, method: 'eps', eps: 0.1, q1: 0, alpha: 0, c: 2, prior: 0, mode: 'you', frame: 12,
        pulls: [4, 4, 9, 2], truth: false, next: true, preset: 'eps', metric: 'best', mine: false, reveal: true, guess: null };
    const { v, ...rest } = st;
    assert.deepEqual(await loadFrom(stateParam(st)), rest);
});
