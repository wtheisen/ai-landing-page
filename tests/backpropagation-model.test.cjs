const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/backpropagation-model.js');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('every gradient matches the numerical slope, for each preset and activation', async () => {
    const m = await model();
    for (const preset of Object.keys(m.PRESETS)) for (const act of Object.keys(m.ACTIVATIONS)) {
        const net = m.startNet({ preset }), x = [0.3, 0.9], t = 0.2;
        const g = m.backward(net, m.forward(net, x, act), t, act);
        for (const id of m.PARAM_IDS) near(m.getGrad(g, id), m.numericGrad(net, id, x, t, act), 1e-7);
    }
});

test('the chain rule factors multiply to the gradient, for every parameter', async () => {
    const m = await model();
    const s = m.normalizeState({ activation: 'tanh' }), d = m.derive(s);
    for (const id of m.PARAM_IDS) {
        const f = m.chain(id, d.net, d.fw, d.g, s.target, s.activation);
        assert.equal(f.length, id[0] === 'w' && id[1] === 'h' || id[0] === 'b' && id[1] === 'h' ? 5 : 3, id);
        near(f.reduce((p, x) => p * x.value, 1), m.getGrad(d.g, id), 1e-12);
    }
});

test('the old page, balanced sigmoid at x = (0.5, 0.8), t = 1: ŷ 0.5420, L 0.10487 (as it showed)', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({}));
    assert.equal(d.fw.yhat.toFixed(4), '0.5420');
    assert.equal(d.loss.toFixed(5), '0.10487');
    assert.equal(d.g.gwh[0][0].toFixed(6), '-0.008522');   // its table's first row
});

test('a training step lowers the loss, and the run replays the same', async () => {
    const m = await model();
    const s = m.normalizeState({ steps: 25 }), d = m.derive(s);
    assert.equal(d.losses.length, 26);
    assert.ok(d.losses.every((L, i) => i === 0 || L < d.losses[i - 1]), 'monotone on one sample at η = 0.5');
    assert.equal(JSON.stringify(m.derive({ ...s }).net), JSON.stringify(d.net));
    assert.equal(JSON.stringify(m.derive({ ...s, steps: 3 }).net), JSON.stringify(m.runTo(s, 3).nets[3]));
});

test('saturated sigmoid units: hidden gradients nearly vanish next to the output ones', async () => {
    const m = await model();
    const d = m.derive(m.normalizeState({ preset: 'saturated' }));
    const hidden = Math.max(...d.g.gwh.flat().map(Math.abs)), out = Math.max(...d.g.gwo.map(Math.abs));
    assert.ok(hidden < out / 50, `${hidden} vs ${out}`);
});

test('the walkthrough has a stage for each calculation, with numbers', async () => {
    const m = await model();
    assert.equal(m.WALK.length, 13);
    const s = m.normalizeState({ walk: m.STAGE.h0 }), d = m.derive(s);
    assert.match(d.stage.text, /^z₁ = 0\.4500×0\.5000 − 0\.3500×0\.8000 \+ 0\.1000 = 0\.0450;/);
    for (let i = 0; i < m.WALK.length; i++) assert.ok(m.stageText(i, s, d.net, d.fw, d.g).length > 10);
});

test('normalize: clamps, defaults, and an unknown parameter selection', async () => {
    const m = await model();
    const s = m.normalizeState({ preset: 'x', activation: 'gelu', x1: 5, x2: -1, target: 'a', lr: 0, steps: 9999, walk: 99, sel: 'zz', view: 'up' });
    assert.deepEqual([s.preset, s.activation, s.x1, s.x2, s.target, s.lr, s.steps, s.walk, s.sel, s.view],
                     ['balanced', 'sigmoid', 1, 0, 1, 0.001, m.MAX_STEPS, 12, 'wo-0', 'gradient']);
    assert.equal(m.normalizeState({ walk: null }).walk, null);
    assert.equal(m.normalizeState({ start: { wh: [[1, 2]] } }).start, null);
});
