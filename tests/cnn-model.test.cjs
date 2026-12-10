const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/cnn-model.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('output size: ⌊(n − k + 2p) / s⌋ + 1 for every setting', async () => {
    const m = await model();
    const want = { '3,1,valid': 6, '3,1,same': 8, '3,2,valid': 3, '3,2,same': 4, '5,1,valid': 4, '5,1,same': 8, '5,2,valid': 2, '5,2,same': 4 };
    for (const [key, size] of Object.entries(want)) {
        const [ksize, stride, pad] = key.split(','), s = m.normalizeState({ ksize: +ksize, stride: +stride, pad });
        assert.equal(m.derive(s).conv, size, key);
        assert.match(m.sizeText(s), new RegExp(`= ${size}$`), key);
    }
});

test('identity kernel with same padding copies the input', async () => {
    const m = await model();
    const s = m.normalizeState({ kernel: 'identity', pad: 'same', relu: false }), d = m.derive(s);
    assert.deepEqual(d.feat, d.img);
});

test('a window: products of the input patch and the kernel, summed', async () => {
    const m = await model();
    const s = m.normalizeState({ image: 'square', kernel: 'edge-v', at: ['conv', 0, 0] }), d = m.derive(s);
    // the square's top-left: rows 0..2, cols 0..2 = [0,0,0],[0,1,1],[0,1,0]
    assert.deepEqual(d.detail.terms.map(t => t.x), [0, 0, 0, 0, 1, 1, 0, 1, 0]);
    assert.equal(d.detail.sum, -1);   // left minus right: only the middle row's right 1 counts, × −1
    close(d.detail.sum, d.detail.terms.reduce((a, t) => a + t.p, 0));
});

test('vertical-edge kernel on vertical stripes: strong responses; horizontal-edge kernel: zero', async () => {
    const m = await model();
    const v = m.derive(m.normalizeState({ image: 'stripes', kernel: 'edge-v', relu: false })).feat;
    const h = m.derive(m.normalizeState({ image: 'stripes', kernel: 'edge-h', relu: false })).feat;
    assert.equal(Math.max(...v.flat().map(Math.abs)), 3);
    assert.ok(h.flat().every(x => x === 0));
});

test('blur averages: outputs stay in 0–1; outline is zero on flat areas', async () => {
    const m = await model();
    const b = m.derive(m.normalizeState({ image: 'checker', kernel: 'blur', relu: false })).feat.flat();
    assert.ok(b.every(x => x >= -1e-12 && x <= 1 + 1e-12));
    const o = m.derive(m.normalizeState({ image: 'gradient', kernel: 'outline', relu: false })).feat.flat();
    assert.ok(o.every(x => Math.abs(x) < 0.05), "a linear ramp (rounded to 2 places) has no outline");
});

test('ReLU clips negatives; max and average pooling over 2 × 2', async () => {
    const m = await model();
    const s = m.normalizeState({ image: 'seven', kernel: 'edge-v' }), d = m.derive(s);
    assert.ok(d.feat.flat().some(x => x < 0));
    assert.ok(d.act.flat().every(x => x >= 0));
    assert.equal(d.pooled.length, 3);
    assert.equal(d.pooled[1][2], Math.max(d.act[2][4], d.act[2][5], d.act[3][4], d.act[3][5]));
    const a = m.derive({ ...s, pool: 'avg' });
    close(a.pooled[0][0], (a.act[0][0] + a.act[0][1] + a.act[1][0] + a.act[1][1]) / 4);
});

test('a pool cell sees a larger patch of the input: its receptive field', async () => {
    const m = await model();
    assert.deepEqual(m.receptive(m.normalizeState({ ksize: 3, stride: 1 }), 1, 2), { r: 2, c: 4, size: 4 });
    assert.deepEqual(m.receptive(m.normalizeState({ ksize: 5, stride: 2 }), 0, 0), { r: 0, c: 0, size: 7 });
    const d = m.derive(m.normalizeState({ at: ['pool', 2, 1] }));
    assert.equal(d.detail.kind, 'pool');
    assert.equal(d.detail.out, Math.max(...d.detail.values));
});

test('custom weights and painted pixels; a kernel size change keeps the centre', async () => {
    const m = await model();
    const w = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const s = m.normalizeState({ weights: w, pixels: Array(64).fill(1) });
    assert.equal(s.kernel, 'custom');
    assert.deepEqual(m.kernelOf(s), [[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
    const five = m.normalizeState({ ...s, ksize: 5 });
    assert.deepEqual(m.kernelOf(five)[2], [0, 4, 5, 6, 0]);
    assert.deepEqual(m.kernelOf(m.normalizeState({ ...five, ksize: 3 })), [[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
    assert.equal(m.derive(s).feat[0][0], 45);
});

test('normalize: bad values take defaults; the position stays inside smaller maps', async () => {
    const m = await model();
    const s = m.normalizeState({ image: 'nope', kernel: 'y', ksize: 4, stride: 3, pad: 'z', relu: 0, pool: 'min', at: ['conv', 9, 9], pixels: [1, 2] });
    assert.deepEqual([s.image, s.kernel, s.ksize, s.stride, s.pad, s.relu, s.pool, s.at, s.pixels],
                     ['seven', 'edge-v', 3, 1, 'valid', true, 'max', ['conv', 5, 5], null]);
    assert.deepEqual(m.normalizeState({ at: ['pool', 1, 1], pool: 'none' }).at, ['conv', 0, 0]);
    assert.equal(m.normalizeState({ at: 'x' }).at, null);
});

test('3D: each feature-map cell sums window × slice over all three channels', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, rgb: true, kernel: 'outline', at: ['conv', 2, 2] }), d = m.derive(s);
    assert.equal(d.chans, 3);
    assert.equal(d.params, 3 * 3 * 3 + 1);
    const each = d.Xs.map((X, c) => m.windowAt(X, d.Ks[c], 1, 2, 2).sum);
    assert.deepEqual(d.detail.chSums, each);
    assert.ok(Math.abs(d.feat[2][2] - each.reduce((a, b) => a + b)) < 1e-9);
    // a custom 3D kernel goes back to one slice when 3D is turned off, and one slice is copied to all three when on
    const flat = m.normalizeState({ ...s, kernel: 'custom', weights: d.Kflat.map((v, i) => i), rgb: false });
    assert.equal(flat.weights.length, 9);
    assert.equal(m.normalizeState({ ...flat, rgb: true }).weights.length, 27);
});

test('levels 16: the lecture zero in whole numbers 0 to 16, its top patch times Eric\'s edge kernel is 32', async () => {
    const m = await model();
    const zero = [0, 0, 5, 13, 9, 1, 0, 0, 0, 0, 13, 15, 10, 15, 5, 0, 0, 3, 15, 2, 0, 11, 8, 0, 0, 4, 12, 0, 0, 8, 8, 0,
        0, 5, 8, 0, 0, 9, 8, 0, 0, 4, 11, 0, 1, 12, 7, 0, 0, 2, 14, 5, 10, 12, 0, 0, 0, 0, 6, 13, 10, 0, 0, 0].map(v => v / 16);   // sklearn's digits[0]
    const s = m.normalizeState({ pixels: zero, levels: 16, kernel: 'custom', weights: [1, 1, 1, 0, 0, 0, -1, -1, -1], relu: false, pool: 'none' });
    const d = m.derive(s);
    assert.equal(s.levels, 16);
    assert.deepEqual(d.img[1].slice(0, 8), [0, 0, 13, 15, 10, 15, 5, 0]);
    assert.equal(d.feat[1][3], 32);   // the patch 15 10 15, 2 0 11, 0 0 8: 15 + 10 + 15 − 8
    assert.equal(m.normalizeState({ levels: 16, rgb: true }).levels, 1, '3D stays 0 to 1');
    assert.equal(m.normalizeState({ levels: 7 }).levels, 1);
});
