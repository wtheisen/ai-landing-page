// The bandit model against the CSE 40124 Bandits Reading (figsrc/figs/banditsim.py, 2,000 tasks, numpy seed 1). The
// reference numbers below were printed by banditsim.run() on 2026-12-12 (numpy 2.5.3). This page draws its own random
// numbers, so a testbed line matches the Reading's to within run-to-run noise, not digit for digit.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/bandits-model.js');
const eps = (e, q1 = 0, alpha = 0) => ({ method: 'eps', eps: e, q1, alpha });

// banditsim.run(...): [average reward over the last 100 pulls, % best arm over the last 100, total regret over 1,000]
const READING = [
    ['greedy', eps(0), 0, [1.022, 34.7, 523.7]],
    ['ε = 0.1', eps(0.1), 0, [1.363, 80.0, 236.0]],
    ['UCB c = 2', { method: 'ucb', c: 2 }, 0, [1.484, 85.5, 148.6]],
    ['UCB c = 1', { method: 'ucb', c: 1 }, 0, [1.523, 92.5, 59.1]],
    ['UCB c = 0.5', { method: 'ucb', c: 0.5 }, 0, [1.505, 87.4, 63.4]],
    ['Thompson', { method: 'ts', prior: 0 }, 0, [1.52, 92.0, 68.9]],
    ['optimistic α = 0.1', eps(0, 5, 0.1), 0, [1.501, 86.4, 241.3]],
    ['optimistic 1/n', eps(0, 5), 0, [1.419, 69.9, 136.9]],
    ['Thompson, N(0,1) prior, N(4,1) testbed', { method: 'ts', prior: 0 }, 4, [4.705, 20.9, 901.7]],
];

const runs = new Map();
async function line(cfg, mean) {
    const k = JSON.stringify([cfg, mean]);
    if (!runs.has(k)) runs.set(k, (await model()).testbed(cfg, { mean }).summary);
    return runs.get(k);
}

test('the Reading’s arms: rng(18), best arm 9, as its first code cell prints', async () => {
    const m = await model();
    assert.deepEqual(m.READING_Q.map(v => +v.toFixed(2)), [-0.43, -1.13, 0.67, -1.11, 2.01, 0.92, -0.36, 0.57, 1.61, 2.83]);
    assert.equal(m.arms('reading', 1, 0).indexOf(Math.max(...m.READING_Q)), 9);
    assert.deepEqual(m.arms('reading', 1, 4), m.READING_Q.map(v => v + 4));
});

for (const [name, cfg, mean, [rew, best, regret]] of READING) {
    test(`testbed agrees with the Reading: ${name}`, async () => {
        const s = await line(cfg, mean);
        assert.ok(Math.abs(s.lastReward - rew) < 0.05, `reward ${s.lastReward.toFixed(3)} vs ${rew}`);
        assert.ok(Math.abs(s.lastBest - best) < 3, `% best ${s.lastBest.toFixed(1)} vs ${best}`);
        assert.ok(Math.abs(s.regret - regret) / regret < 0.12, `regret ${s.regret.toFixed(1)} vs ${regret}`);
    });
}

test('review 2026-12-12: UCB at c = 1 and ½ beats Thompson on regret; at c = 2 it loses', async () => {
    const ts = (await line({ method: 'ts', prior: 0 }, 0)).regret;
    assert.ok((await line({ method: 'ucb', c: 1 }, 0)).regret < ts);
    assert.ok((await line({ method: 'ucb', c: 0.5 }, 0)).regret < ts);
    assert.ok((await line({ method: 'ucb', c: 2 }, 0)).regret > ts);
});

test('review: optimism lasts with α = 0.1; with 1/n the first pull of an arm wipes out Q₁', async () => {
    const m = await model();
    assert.ok((await line(eps(0, 5, 0.1), 0)).lastBest > (await line(eps(0, 5), 0)).lastBest + 10);
    const ep = m.episode(m.READING_Q, eps(0, 5), 1, 10);
    for (let t = 0; t < 10; t++) {   // greedy from Q₁ = 5 tries each arm once, and each estimate is then its one reward
        const a = ep.act[t];
        assert.ok(Math.abs(ep.Q[(t + 1) * m.K + a] - ep.reward[t]) < 1e-12);
    }
    assert.deepEqual([...ep.N.subarray(10 * m.K, 11 * m.K)], Array(10).fill(1));
});

test('review: Thompson with a N(0, 1) prior on a N(4, 1) testbed finds the best arm on about 1 task in 5; the right prior fixes it', async () => {
    // (The review compared its regret, 902, with greedy's 524, but that greedy ran on the N(0, 1) testbed. On the same
    // shifted testbed greedy, starting every Q at 0, is worse still: regret about 1,540, best arm about 10%.)
    const wrong = await line({ method: 'ts', prior: 0 }, 4), right = await line({ method: 'ts', prior: 4 }, 4);
    const e = await line(eps(0.1), 4), u = await line({ method: 'ucb', c: 2 }, 4), greedy = await line(eps(0), 4);
    assert.ok(wrong.lastBest < 30 && wrong.regret > 3 * e.regret && wrong.regret > 3 * u.regret);
    assert.ok(right.lastBest > 85);
    assert.ok(greedy.regret > wrong.regret);
});

test('one agent: UCB tries every arm before repeating one; Thompson’s mean is (prior + Σ R) / (1 + n)', async () => {
    const m = await model();
    const u = m.episode(m.READING_Q, { method: 'ucb', c: 2 }, 3, 30);
    assert.deepEqual([...u.act.slice(0, 10)].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const t = m.episode(m.READING_Q, { method: 'ts', prior: 0.5 }, 3, 200);
    const sum = Array(10).fill(0), n = Array(10).fill(0);
    for (let i = 0; i < 200; i++) { sum[t.act[i]] += t.reward[i]; n[t.act[i]]++; }
    for (let a = 0; a < 10; a++) assert.ok(Math.abs(t.Q[200 * 10 + a] - (0.5 + sum[a]) / (1 + n[a])) < 1e-9);
});

test('greedy on the Reading’s arms sticks to an early winner (the Reading: arm 2, 995 of 1,000 pulls)', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, eps: 0, frame: null }));
    const top = d.N.indexOf(Math.max(...d.N));
    assert.notEqual(top, 9);
    assert.ok(d.N[top] > 900);
});

test('you pull: sample averages, and the same pulls always pay the same', async () => {
    const m = await model();
    const a = m.manual(m.READING_Q, [9, 9, 2, 9], 4), b = m.manual(m.READING_Q, [9, 9, 2, 9], 4);
    assert.deepEqual(a.rewards, b.rewards);
    assert.ok(Math.abs(a.Q[9] - (a.rewards[0] + a.rewards[1] + a.rewards[3]) / 3) < 1e-12);
    assert.equal(a.N[2], 1);
    assert.ok(Math.abs(a.regret - (m.READING_Q[9] - m.READING_Q[2])) < 1e-12);
});

test('comparisons: winner by metric, and "yours" joins a preset only when it is new', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, preset: 'eps', mine: true, method: 'eps', eps: 0.1 });
    assert.equal(m.lines(s).length, 3);
    assert.ok(m.lines(s)[2].mine);
    const s2 = m.normalizeState({ ...s, method: 'ucb', c: 1 });
    assert.equal(m.lines(s2).length, 4);
    const fake = [{ summary: { lastReward: 1, lastBest: 50, regret: 300 } }, { summary: { lastReward: 1.2, lastBest: 40, regret: 200 } }];
    assert.equal(m.winner(fake, 'best'), 0);
    assert.equal(m.winner(fake, 'regret'), 1);
    assert.equal(m.winner(fake, 'reward'), 1);
});

test('frames: every pull to 30, then by 5 to 100, then by 25 to 1,000', async () => {
    const m = await model();
    const f = m.frames();
    assert.deepEqual(f.slice(0, 3), [0, 1, 2]);
    assert.ok(f.includes(30) && f.includes(35) && f.includes(100) && f.includes(125));
    assert.equal(f[f.length - 1], 1000);
});
