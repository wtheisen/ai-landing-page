// The perceptron model and teaching markup, run in node. Ports the old page's checks (tests/perceptron.test.cjs ran
// the old IIFE in a vm) onto the pure modules.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/perceptron-model.js');
const teach = () => import('../static/js/perceptron-teaching.js');

const pts = list => list.map(([x, y, c]) => [x, y, c]);

test('phase steps show the weights before an update until it lands, and mistakes match the weights shown', async () => {
    const { train, stepAt, misclassified, score } = await model();
    const points = pts([[1, 0, 0], [0, 1, 1]]);
    const run = train(points, [0, 0, 0], 0.1, 2, false, 1);
    assert.equal(run.steps, run.samples.length * 4);
    // the first sample: z = 0 → predicted 1, target 0: a mistake, w moves by −η·x.
    const s0 = stepAt(run, 0), s2 = stepAt(run, 2);
    assert.deepEqual([s0.phase, s0.weights], ['activation', [0, 0, 0]]);
    assert.deepEqual(s2.phase, 'update');
    assert.deepEqual(s2.weights.map(v => +v.toFixed(6)), [-0.1, 0, -0.1]);
    for (let k = 0; k < run.steps; k++) {
        const s = stepAt(run, k);
        const wrong = points.map(([x, y, c], i) => ((score(s.weights, x, y) >= 0 ? 1 : 0) !== c ? i : -1)).filter(i => i >= 0);
        assert.deepEqual(misclassified(points, s.weights), wrong);
    }
    assert.equal(stepAt(run, -1), null);
    assert.equal(stepAt(run, run.steps), null);
});

test('separable points converge; XOR exhausts the epoch budget', async () => {
    const { train } = await model();
    const sep = train(pts([[0, 0, 0], [1, 1, 1]]), [0, 0, 0], 0.1, 30, false, 1);
    assert.ok(sep.converged);
    assert.equal(sep.summaries.at(-1).mistakes, 0);
    const xor = train(pts([[0, 0, 0], [1, 1, 0], [0, 1, 1], [1, 0, 1]]), [0, 0, 0], 0.1, 30, false, 1);
    assert.equal(xor.summaries.length, 30);
    assert.ok(xor.summaries.at(-1).mistakes > 0);
    assert.ok(!xor.converged);
});

test('the default linear data are separable and training on them converges', async () => {
    const { makePoints, teachingStart, train } = await model();
    const points = makePoints('linear', 20, 1);
    const run = train(points, teachingStart(points), 0.1, 50, true, 1);
    assert.ok(run.converged);
});

test('Next jumps: pause at a mistake, finish a sample, then successive epochs', async () => {
    const { train, stepAt, nextStep } = await model();
    const run = train(pts([[0, 0, 0], [1, 1, 1]]), [0, 0, 0], 0.1, 30, false, 1);
    let k = nextStep(run, -1, 'mistake');
    assert.equal(stepAt(run, k).phase, 'prediction');
    assert.ok(stepAt(run, k).error);
    k = nextStep(run, k, 'sample');
    assert.equal(stepAt(run, k).phase, 'redraw');
    k = nextStep(run, k, 'epoch');
    assert.equal(stepAt(run, k).epoch, 1);
    assert.equal(stepAt(run, k).index, stepAt(run, k).total);
    k = nextStep(run, k, 'epoch');
    assert.equal(stepAt(run, k).epoch, 2);
    assert.equal(nextStep(run, run.steps - 1, 'phase'), run.steps - 1);
});

test('shuffled epochs are seeded: the same seed replays the same order', async () => {
    const { epochOrder } = await model();
    assert.deepEqual(epochOrder(10, 3, 2, true), epochOrder(10, 3, 2, true));
    assert.notDeepEqual(epochOrder(10, 3, 1, true), epochOrder(10, 3, 2, true));
    assert.deepEqual(epochOrder(5, 3, 1, false), [0, 1, 2, 3, 4]);
    assert.deepEqual([...epochOrder(10, 3, 2, true)].sort((a, b) => a - b), [...Array(10).keys()]);
});

test('boundary handles stay on the visible line, including corner crossings; score ±1 is the same line shifted', async () => {
    const { boundaryHandles, SCALE } = await model();
    for (const [weights, bias] of [[[1, 1], -0.1], [[1, 0], -5], [[0, 1], -5], [[1, 1], -10], [[1, -1], 0]]) {
        const h = boundaryHandles(weights, bias);
        assert.ok(h, `${weights} ${bias}`);
        for (const p of Object.values(h)) {
            assert.ok(p.x >= 0 && p.x <= SCALE && p.y >= 0 && p.y <= SCALE);
            assert.ok(Math.abs(weights[0] * p.x + weights[1] * p.y + bias) < 1e-9);
        }
        // the page's score contours are the boundary with the bias moved by one: z = ±1 there.
        const up = boundaryHandles(weights, bias - 1);
        if (up) assert.ok(Math.abs(weights[0] * up.center.x + weights[1] * up.center.y + bias - 1) < 1e-9);
    }
    assert.equal(boundaryHandles([0, 0], 0), null);
    assert.equal(boundaryHandles([1, 1], 50), null);
});

test('the teaching start crosses the data with five to ten mistakes', async () => {
    const { teachingStart, misclassified, makePoints, score } = await model();
    const zigzag = Array.from({ length: 20 }, (_, i) => [1 + i * 0.4, 1 + i * 0.4 + (i % 2 ? 1 : -1), i % 2]);
    for (const points of [zigzag, makePoints('linear', 20, 1), makePoints('linear', 40, 7), makePoints('blobs', 20, 2), makePoints('moons', 20, 1)]) {
        const w = teachingStart(points), m = misclassified(points, w).length;
        assert.ok(m >= 5 && m <= 10, `${m} mistakes`);
    }
    const w = teachingStart(zigzag), c = zigzag.reduce((a, p) => [a[0] + p[0] / 20, a[1] + p[1] / 20], [0, 0]);
    assert.ok(Math.abs(score(w, c[0], c[1])) < 1);
    assert.deepEqual(teachingStart([]), [0, 0, 0]);
});

test('seeded data: the same seed gives the same points, all on [0, 10], half of each class', async () => {
    const { makePoints } = await model();
    for (const d of ['linear', 'moons', 'xor', 'blobs']) {
        const a = makePoints(d, 20, 4);
        assert.deepEqual(a, makePoints(d, 20, 4));
        assert.ok(a.every(([x, y, c]) => x >= 0 && x <= 10 && y >= 0 && y <= 10 && (c === 0 || c === 1)), d);
        assert.ok(a.some(p => p[2] === 0) && a.some(p => p[2] === 1), d);
    }
});

test('derive: inspecting before training, following the step after, and the history so far', async () => {
    const { STATE_DEFAULTS, normalizeState, derive } = await model();
    const d0 = derive(normalizeState({ ...STATE_DEFAULTS }));
    assert.equal(d0.step, null);
    assert.equal(d0.teach.phase, 'inspect');
    assert.deepEqual(d0.w, d0.start);
    assert.equal(d0.wrong.length, 6);
    const last = d0.run.summaries[0].last;
    const d1 = derive(normalizeState({ ...STATE_DEFAULTS, step: last }));
    assert.equal(d1.history.length, 1);
    assert.equal(d1.teach.phase, 'redraw');
    assert.equal(d1.focus, d1.step.point);
    const d2 = derive(normalizeState({ ...STATE_DEFAULTS, step: last, sel: 3 }));
    assert.equal(d2.focus, 3);
    assert.equal(d2.teach.inspecting, true);
});

test('walkthrough follows the prediction and tells a skipped update from an applied one', async () => {
    const T = await teach();
    const v = { phase: 'prediction', before: [1, 1, 0], params: [1, 1, 0], x: 0.2, y: 0.3, z: 0.5, predicted: 1, target: 1, error: 0,
                lr: 0.1, delta: [0, 0, 0], inspecting: false, animating: false };
    assert.match(T.caption(v), /correct/);
    assert.match(T.matrix(v), /step\(0.50\) = 1/);
    assert.match(T.pseudocode(v), /aria-current="step"><code>    ŷ/);
    const skip = { ...v, phase: 'update' };
    assert.match(T.caption(skip), /Skip/);
    assert.doesNotMatch(T.pseudocode(skip), /aria-current="step"><code>      w/);
    const applied = { ...v, phase: 'update', error: -1, target: 0, delta: [-0.02, -0.03, -0.1], params: [0.98, 0.97, -0.1] };
    assert.match(T.pseudocode(applied), /aria-current="step"><code>      w/);
    assert.match(T.caption(applied), /Applied correction/);
    assert.match(T.caption({ ...applied, animating: true }), /Applying correction/);
    assert.match(T.matrix({ ...v, phase: 'activation' }), /= \?/);
    assert.match(T.caption({ ...v, inspecting: true }), /Step by Calculation/);
});

test('teaching markup uses palette colours only, and the history chart reads convergence and the limit', async () => {
    const T = await teach();
    const col = (name, a) => `rgba(var(--${name}), ${a ?? 1})`;
    const v = { phase: 'activation', before: [1, -1, 0.5], params: [1, -1, 0.5], x: 2, y: 3, z: -0.5, predicted: 0, target: 1, error: 1,
                lr: 0.1, delta: [0.2, 0.3, 0.1], inspecting: false, animating: false };
    for (const html of [T.diagram(v, col), T.working(v, col, true)]) assert.doesNotMatch(html, /#[0-9a-f]{3,6}\b|color-mix/i);
    assert.match(T.working({ ...v, phase: 'update' }, col, true), /Correction applied/);
    assert.equal(T.history([], 50).svg, '');
    assert.match(T.history([{ epoch: 1, mistakes: 4 }, { epoch: 2, mistakes: 0 }], 50).caption, /Converged/);
    assert.match(T.history([{ epoch: 1, mistakes: 4 }, { epoch: 2, mistakes: 1 }], 2).caption, /limit/);
    assert.equal(T.fmt(NaN), '-');
    assert.equal(T.fmt(0.0001), '1.0e-4');
});

test('cameras: presets, the side box, and a blend that turns the short way and lands exactly', async () => {
    const { fullCamera, blendCamera, cameraFor } = await model();
    const side = fullCamera({ view: 'shared-score', camera: 'side', cam: null });
    assert.deepEqual([side.sideBlend, side.roll, side.targetX], [1, Math.PI / 2, 0]);
    const orbit = fullCamera({ view: '3d', camera: 'orbit', cam: null });
    assert.equal(orbit.yaw, cameraFor('3d', 'orbit').yaw);
    const turned = fullCamera({ view: '3d', camera: 'orbit', cam: { yaw: 1, pitch: 0.2, zoom: 2, pan: [5, -5] } });
    assert.deepEqual([turned.yaw, turned.zoom, turned.panX, turned.panY], [1, 2, 5, -5]);
    const a = { ...orbit, yaw: 3 }, b = { ...orbit, yaw: -3 };
    const mid = blendCamera(a, b, 0.5);
    assert.ok(Math.abs(Math.abs(mid.yaw) - (3 + (2 * Math.PI - 6) / 2)) < 1e-9);
    assert.deepEqual(blendCamera(a, b, 1), b);
});
