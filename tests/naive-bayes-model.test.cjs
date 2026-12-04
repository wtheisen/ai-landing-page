const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/naive-bayes-model.js');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('word probabilities: add-α smoothing, and each class sums to 1 over the vocabulary', async () => {
    const { trainText, wordProb, DEFAULT_TRAINING } = await load();
    const m = trainText(DEFAULT_TRAINING);
    for (const alpha of [0, 0.5, 1, 2]) for (const c of ['spam', 'ham']) {
        near([...m.vocab].reduce((s, w) => s + wordProb(m, w, c, alpha), 0), 1);
    }
    near(wordProb(m, 'free', 'spam', 1), (m.words.spam.free + 1) / (m.total.spam + m.vocab.size));
    assert.equal(wordProb(m, 'free', 'ham', 0), 0);
});

test('classifyText matches a direct product of probabilities', async () => {
    const { trainText, classifyText, wordProb, prior, DEFAULT_TRAINING } = await load();
    const m = trainText(DEFAULT_TRAINING), msg = 'Claim your free prize now', words = ['claim', 'your', 'free', 'prize', 'now'];
    const r = classifyText(m, msg, 1);
    const raw = ['spam', 'ham'].map(c => prior(m, c) * words.reduce((p, w) => p * wordProb(m, w, c, 1), 1));
    near(r.probs[0], raw[0] / (raw[0] + raw[1]));
    assert.equal(r.label, 'spam');
});

test('α = 0: an unseen word gives "no class", never NaN (the old page showed 0 % / 0 % and a NaN log LR)', async () => {
    const { trainText, classifyText, DEFAULT_TRAINING } = await load();
    const m = trainText(DEFAULT_TRAINING);
    const r = classifyText(m, 'free prize zebra', 0);
    assert.equal(r.none, true);
    assert.equal(r.label, null);
    assert.deepEqual(r.probs, [null, null]);
    const z = r.details.find(d => d.word === 'zebra');
    assert.equal(z.logLR, null);
    assert.equal(r.details.find(d => d.word === 'free').logLR, Infinity);
    assert.ok(r.logScores.every(x => x === -Infinity));
});

test('α = 0: a word one class never used rules that class out', async () => {
    const { trainText, classifyText, DEFAULT_TRAINING } = await load();
    const r = classifyText(trainText(DEFAULT_TRAINING), 'free prize now', 0);
    assert.equal(r.none, false);
    assert.deepEqual(r.probs, [1, 0]);
    assert.equal(r.label, 'spam');
});

test('nothing to classify: no words, or no training messages', async () => {
    const { trainText, classifyText, DEFAULT_TRAINING } = await load();
    assert.equal(classifyText(trainText(DEFAULT_TRAINING), '  !!  ', 1), null);
    assert.equal(classifyText(trainText([]), 'hello', 1), null);
    const r = classifyText(trainText([['ham', 'hello there']]), 'hello', 0);   // one class only: it wins
    assert.equal(r.label, 'ham');
});

test('log densities integrate to 1 and match the closed forms', async () => {
    const { fitDist, logPdf } = await load();
    const vals = [0.2, 0.25, 0.3, 0.4, 0.45, 0.6, 0.62, 0.7];
    for (const dist of ['gaussian', 'kde', 'laplace', 'exponential']) {
        const p = fitDist(dist, vals);
        let s = 0; const lo = -3, hi = 6, N = 90000;
        for (let i = 0; i < N; i++) s += Math.exp(logPdf(dist, lo + (hi - lo) * (i + 0.5) / N, p));
        near(s * (hi - lo) / N, 1, 2e-3);
    }
    const g = fitDist('gaussian', vals);
    near(Math.exp(logPdf('gaussian', g.mu, g)), 1 / Math.sqrt(2 * Math.PI * g.variance));
    assert.equal(logPdf('exponential', -0.01, fitDist('exponential', vals)), -Infinity);
});

test('classifyPoint: in log space, so far from the data the probabilities still sum to 1; an exponential left of 0 gives no class', async () => {
    const { fitPoints, classifyPoint, makePoints } = await load();
    const m = fitPoints(makePoints('blobs', 120, 1, 1), 'gaussian');
    const r = classifyPoint(m, [1.05, -0.05]);
    assert.equal(r.none, false);
    near(r.probs.reduce((a, b) => a + b, 0), 1);
    assert.ok(classifyPoint(fitPoints(makePoints('moons', 100, 1, 1), 'exponential'), [-0.04, 0.5]).none);
});

test('regionGrid agrees with classifyPoint at each cell centre', async () => {
    const { fitPoints, classifyPoint, regionGrid, makePoints } = await load();
    for (const dist of ['gaussian', 'kde', 'laplace']) {
        const m = fitPoints(makePoints('blobs5', 150, 2, 1), dist), G = 12, g = regionGrid(m, G, 0, 1);
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
            assert.equal(g[j * G + i], classifyPoint(m, [(i + 0.5) / G, (j + 0.5) / G]).predictedClass);
        }
    }
});

test('makePoints: ratio 1 is the shared dataset; r:1 keeps class 0 r times as often, and is reproducible', async () => {
    const { makePoints } = await load();
    const { generate } = await import('../static/js/lib/datasets.js');
    assert.deepEqual(makePoints('moons', 100, 3, 1), generate('moons', { n: 100, seed: 3 }));
    const count = pts => pts.reduce((a, p) => { a[p[2]] = (a[p[2]] || 0) + 1; return a; }, {});
    assert.deepEqual(count(makePoints('moons', 100, 1, 3)), { 0: 75, 1: 25 });
    assert.deepEqual(count(makePoints('blobs', 120, 1, 4)), { 0: 80, 1: 20, 2: 20 });
    assert.deepEqual(makePoints('linear', 150, 5, 4), makePoints('linear', 150, 5, 4));
});

test('normalizeState: clamps, old dataset names, bad training entries, focus within the classes', async () => {
    const { normalizeState, STATE_DEFAULTS, MAX_TRAIN } = await load();
    const s = normalizeState({ ...STATE_DEFAULTS, alpha: 7, n: 999, ratio: 0, query: [9, 'x'], dist: 'cauchy', mode: 'x',
        train: [['spam', 'ok'], ['eggs', 'no'], ['ham', '   '], 'bad', ...Array(300).fill(['ham', 'hi'])], focus: 4, sort: 'nope' });
    assert.equal(s.alpha, 2); assert.equal(s.n, 300); assert.equal(s.ratio, 1); assert.deepEqual(s.query, [0.5, 0.5]);
    assert.equal(s.dist, 'gaussian'); assert.equal(s.mode, 'continuous'); assert.equal(s.sort, 'ratio');
    assert.equal(s.train.length, MAX_TRAIN); assert.deepEqual(s.train[0], ['spam', 'ok']);
    assert.equal(s.focus, null);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, dataset: 'blobs5', focus: 4 }).focus, 4);
    const old = normalizeState({ ...STATE_DEFAULTS, dataset: 'imbal-moons' });
    assert.equal(old.dataset, 'moons'); assert.equal(old.ratio, 3);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, dataset: 'blobs4' }).dataset, 'blobs5');
});
