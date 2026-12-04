const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = () => import('../static/js/reinforcement-learning-model.js');
const P = (m, o = {}) => ({ env: 'cliff', algo: 'qlearning', epsilon: 0.1, alpha: 0.1, gamma: 0.99, episodes: 500, seed: 1, ...o });

test('moves: walls and edges keep the agent in place; the goal and pits end the episode', async () => {
    const m = await model();
    const w = m.world('custom');
    assert.deepEqual(m.move(w, [0, 0], 0), { next: [0, 0], reward: -1, done: false });   // the edge
    assert.deepEqual(m.move(w, [0, 2], 1), { next: [0, 2], reward: -1, done: false });   // a wall at (0, 3)
    assert.deepEqual(m.move(w, [3, 4], 2), { next: [4, 4], reward: 100, done: true });
    assert.deepEqual(m.move(m.world('cliff'), [3, 0], 1), { next: [3, 1], reward: -100, done: true });
});

test('one Q-learning update by hand', async () => {
    const m = await model();
    // a single episode with ε = 1 is random; check the update rule on its first step against the formula
    const r = m.train(P(m, { episodes: 1, epsilon: 1, alpha: 0.5 }), [3, 0]);
    const u = r.snaps.get(1).last.find(Boolean);
    assert.ok(u);
    assert.equal(u.now, u.old + 0.5 * (u.target - u.old));
    if (u.done) assert.equal(u.target, u.reward);
});

test('checkpoints: every episode to 20, every 5 to 100, every 25 after, ending at E', async () => {
    const m = await model();
    const c = m.checkpoints(500);
    assert.deepEqual(c.slice(0, 22), [...Array(21).keys(), 25]);
    assert.ok(c.includes(100) && c.includes(125) && !c.includes(105));
    assert.equal(c[c.length - 1], 500);
    assert.equal(m.checkpoints(100).at(-1), 100);
});

test('training is reproducible: same settings, same run; another seed, another', async () => {
    const m = await model();
    assert.deepEqual(m.train(P(m)).returns, m.train(P(m)).returns);
    assert.notDeepEqual(m.train(P(m)).returns, m.train(P(m, { seed: 2 })).returns);
});

test('cliff walk: Q-learning learns the edge, SARSA the safer path, and earns more while exploring', async () => {
    const m = await model();
    const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
    for (const seed of [1, 2, 3]) {
        const q = m.train(P(m, { seed })), s = m.train(P(m, { seed, algo: 'sarsa' }));
        const gq = m.greedyPath(q.world, q.snaps.get(500).Q), gs = m.greedyPath(s.world, s.snaps.get(500).Q);
        assert.equal(gq.end, 'G'); assert.equal(gs.end, 'G');
        assert.equal(gq.path.length - 1, 13);                                       // along the cliff
        assert.ok(gs.path.length - 1 > 13);                                         // a row or more away from it
        assert.ok(Math.min(...gs.path.slice(1, -1).map(p => p[0])) < 2);
        assert.ok(mean(s.returns.slice(-100)) > mean(q.returns.slice(-100)));      // ε-greedy steps near the cliff cost Q-learning
    }
});

test('every grid is learned: the greedy policy reaches the goal after 500 episodes', async () => {
    const m = await model();
    for (const env of m.ENV_ORDER) for (const algo of ['qlearning', 'sarsa']) {
        const r = m.train(P(m, { env, algo }));
        assert.equal(m.greedyPath(r.world, r.snaps.get(500).Q).end, 'G', `${env} ${algo}`);
    }
    const untrained = m.train(P(m, { episodes: 100 })).snaps.get(0);
    assert.equal(m.greedyPath(m.world('cliff'), untrained.Q).end, 'stuck');
});

test('derive: episode, path, greedy walk and the picked cell\'s last updates', async () => {
    const m = await model();
    const s = m.normalizeState({ frame: 21, pick: [2, 0] });              // checkpoint 21 = episode 25
    const d = m.derive(s);
    assert.equal(d.episode, 25);
    assert.deepEqual(d.path[0], [3, 0]);
    assert.equal(d.cell.q.length, 4);
    assert.ok(d.cell.last.some(Boolean));
    d.cell.last.forEach((u, a) => { if (u) { assert.equal(u.now, d.cell.q[a]); assert.ok(u.episode <= 25); } else assert.equal(d.cell.q[a], 0); });
    assert.equal(m.derive(m.normalizeState({ pick: [3, 5] })).cell, null);   // a pit has no actions
    assert.match(m.describe(m.normalizeState({}), m.derive(m.normalizeState({}))), /untrained/);
    assert.equal(m.frameNear(s, 497), null);
    assert.equal(m.checkpoints(500)[m.frameNear(s, 33)], 35);
});
