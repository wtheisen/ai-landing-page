// Markov chains and HMMs for the markov page, run in node: sampling, editing a row, Viterbi against brute force.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/markov-model.js');
const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('editing a transition keeps the typed value and rescales the rest of the row', async () => {
    const { setTransition } = await model();
    const A = [[0.6, 0.2, 0.2], [0.1, 0.5, 0.4], [0.3, 0.3, 0.4]];
    const B = setTransition(A, 0, 0, 0.9);
    assert.deepEqual(B[0], [0.9, 0.05, 0.05]);              // the old page showed 0.69 here
    assert.deepEqual(B[1], A[1]);
    assert.deepEqual(setTransition(A, 1, 2, 1)[1], [0, 0, 1]);
    assert.deepEqual(setTransition([[1, 0], [0, 1]], 0, 0, 0.4)[0], [0.4, 0.6]);   // the rest were 0: shared evenly
    assert.deepEqual(setTransition(A, 2, 0, 7)[2], [1, 0, 0]);  // clamped to [0, 1]
    for (const row of setTransition(A, 2, 1, 0.123)) close(row.reduce((a, b) => a + b), 1, 1e-3);
});

test('sampling is seeded, follows the matrix, and a chain and an HMM share their hidden path', async () => {
    const { MODELS, sample } = await model();
    const m = MODELS.weather;
    const a = sample(m, m.transitions, 20, 3);
    assert.deepEqual(a, sample(m, m.transitions, 20, 3));
    assert.notDeepEqual(a.states, sample(m, m.transitions, 20, 4).states);
    // a row with a single 1 forces the next state
    const stuck = sample(m, [[0, 1, 0], [0, 0, 1], [1, 0, 0]], 9, 5).states;
    for (let t = 1; t < 9; t++) assert.equal(stuck[t], (stuck[t - 1] + 1) % 3);
    // emissions follow the emitting state's row: the text model's Verb never says "the"
    const T = MODELS.text, s = sample(T, T.transitions, 20, 11);
    s.states.forEach((j, t) => assert.ok(T.emissionMatrix[j][s.observed[t]] > 0));
});

test('Viterbi finds the most probable hidden path (checked against every path)', async () => {
    const { MODELS, sample, viterbi, jointProbability, forward } = await model();
    for (const key of ['weather', 'text', 'custom']) for (const seed of [1, 2, 3]) {
        const m = MODELS[key], obs = sample(m, m.transitions, 6, seed).observed, N = m.states.length;
        let best = 0, total = 0;
        for (let code = 0; code < N ** 6; code++) {
            const path = Array.from({ length: 6 }, (_, t) => Math.floor(code / N ** t) % N);
            const p = jointProbability(m, m.transitions, path, obs);
            best = Math.max(best, p); total += p;
        }
        const v = viterbi(m, m.transitions, obs);
        close(v.probability, best);
        close(jointProbability(m, m.transitions, v.path, obs), best);
        close(forward(m, m.transitions, obs), total);
    }
});

test('path probability is the start times each transition taken', async () => {
    const { MODELS, pathProbability } = await model();
    const m = MODELS.weather;
    close(pathProbability(m, m.transitions, [0, 0, 1, 2]), 0.5 * 0.6 * 0.2 * 0.4);
    close(pathProbability(m, m.transitions, [0, 0, 1, 2], 2), 0.5 * 0.6);
    assert.equal(pathProbability(m, m.transitions, []), 0);
});

test('derive: nothing before Generate; the step, visited states and Viterbi after', async () => {
    const { STATE_DEFAULTS, normalizeState, derive } = await model();
    const d0 = derive(normalizeState({ ...STATE_DEFAULTS }));
    assert.equal(d0.seq, null);
    assert.equal(d0.current, -1);
    const d = derive(normalizeState({ ...STATE_DEFAULTS, mode: 'hmm', step: 4, viterbi: true }));
    assert.equal(d.shown, 5);
    assert.equal(d.current, d.seq.states[4]);
    assert.equal(d.previous, d.seq.states[3]);
    assert.deepEqual([...d.visited].sort(), [...new Set(d.seq.states.slice(0, 5))].sort());
    assert.equal(d.vit.path.length, 10);
    assert.ok(d.matches >= 0 && d.matches <= 10);
    assert.ok(!derive(normalizeState({ ...STATE_DEFAULTS, mode: 'mc', step: 4, viterbi: true })).vit);   // a chain has no Viterbi
});
