const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = () => import('../static/js/rlhf-model.js');

test('comparisons: reproducible, two different responses, the winner is one of them', async () => {
    const m = await model(), sc = m.SCENARIOS.helpfulness;
    const a = m.comparisons(sc, 50, 3);
    assert.deepEqual(a, m.comparisons(sc, 50, 3));
    assert.notDeepEqual(a, m.comparisons(sc, 50, 4));
    for (const p of a) { assert.notEqual(p.a, p.b); assert.ok([p.a, p.b].includes(p.win)); assert.equal(new Set([p.win, p.lose]).size, 2); }
});

test('Bradley–Terry: with many comparisons r̂ recovers what labelers see (h = q + bias), up to a shift', async () => {
    const m = await model();
    for (const key of m.SCENARIO_ORDER) {
        const sc = m.SCENARIOS[key], h = sc.responses.map(x => x.q + x.bias);
        const r = m.fitRewardModel(h.length, m.comparisons(sc, 20000, 1), sc.ref);
        assert.ok(Math.abs(m.dot(sc.ref, r)) < 1e-9);                             // centred under π_ref
        for (let i = 1; i < h.length; i++) assert.ok(Math.abs((r[i] - r[0]) - (h[i] - h[0])) < 0.15, `${key} ${i}: ${r[i] - r[0]} vs ${h[i] - h[0]}`);
    }
});

test('Bradley–Terry: the Newton fit matches plain gradient descent on the same loss', async () => {
    const m = await model(), sc = m.SCENARIOS.safety, pairs = m.comparisons(sc, 60, 2);
    let r = [0, 0, 0, 0, 0];
    for (let it = 0; it < 20000; it++) {
        const g = r.map(v => m.L2 * v);
        for (const { win, lose } of pairs) { const p = m.sigmoid(r[win] - r[lose]); g[win] -= 1 - p; g[lose] += 1 - p; }
        r = r.map((v, i) => v - 0.01 * g[i]);
    }
    const c = m.dot(sc.ref, r), gd = r.map(v => v - c), newton = m.fitRewardModel(5, pairs, sc.ref);
    newton.forEach((v, i) => assert.ok(Math.abs(v - gd[i]) < 1e-3, `${i}: ${v} vs ${gd[i]}`));
});

test('RL: the regularized objective rises every step and the policy approaches π* ∝ π_ref·exp(r̂/β)', async () => {
    const m = await model(), sc = m.SCENARIOS.helpfulness, r = [1, 0.5, 1.4, -1.4, -2.2];
    for (const beta of [0.1, 0.5, 2]) {
        const pols = m.optimize(sc.ref, r, beta, 400), J = p => m.dot(p, r) - beta * m.kl(p, sc.ref);
        for (let t = 1; t < pols.length; t++) assert.ok(J(pols[t]) >= J(pols[t - 1]) - 1e-12, `β ${beta} step ${t}`);
        const star = m.optimum(sc.ref, r, beta);
        assert.ok(pols[400].every((p, i) => Math.abs(p - star[i]) < 1e-3), `β ${beta}`);
    }
});

test('reward hacking at the defaults: true quality peaks, then falls while the reward model\'s score keeps rising', async () => {
    const m = await model();
    const d = m.run({ scenario: 'helpfulness', beta: 0.1, pairs: 100, steps: 30, seed: 1 });
    const t = d.curve.map(c => c.truth), peak = t.indexOf(Math.max(...t));
    assert.ok(peak > 0 && peak < 30);
    assert.ok(t[30] < t[peak] - 0.2);
    for (let i = 1; i <= 30; i++) assert.ok(d.curve[i].proxy >= d.curve[i - 1].proxy - 1e-9);
    // a large β keeps the policy near π_ref and keeps most of the gain
    const safe = m.run({ scenario: 'helpfulness', beta: 1, pairs: 100, steps: 30, seed: 1 });
    assert.ok(safe.curve[30].kl < d.curve[30].kl);
    assert.ok(safe.curve[30].truth > d.curve[30].truth + 0.2);
});

test('the reward model\'s accuracy: agrees with labelers more than chance, and is measured on held-out pairs', async () => {
    const m = await model();
    for (const pairs of m.PAIR_OPTIONS) {
        const d = m.run({ scenario: 'safety', beta: 0.1, pairs, steps: 10, seed: 1 });
        assert.ok(d.acc.labelers > 0.6 && d.acc.labelers <= 1);
        assert.ok(d.acc.truth >= 0 && d.acc.truth <= 1);
    }
});

test('stages and frames: 0 SFT, 1 reward model, then RL steps; the last frame is null', async () => {
    const m = await model();
    const s = m.normalizeState({ steps: 10 });
    assert.equal(m.frameCount(s), 12);
    assert.deepEqual(m.stageOf({ ...s, frame: 0 }), { stage: 'sft', step: 0 });
    assert.deepEqual(m.stageOf({ ...s, frame: 1 }), { stage: 'rm', step: 0 });
    assert.deepEqual(m.stageOf({ ...s, frame: 5 }), { stage: 'rl', step: 4 });
    assert.deepEqual(m.stageOf({ ...s, frame: null }), { stage: 'rl', step: 10 });
    assert.equal(m.normalizeState({ steps: 10, frame: 11 }).frame, null);
    const d = m.derive(m.normalizeState({ frame: 4 }));
    assert.equal(d.pi.length, 5);
    assert.ok(Math.abs(d.pi.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    assert.match(m.describe(m.normalizeState({ frame: 4 }), d), /^RL step 3 \/ 30/);
    assert.match(m.describe(m.normalizeState({}), m.derive(m.normalizeState({}))), /^SFT/);
});
