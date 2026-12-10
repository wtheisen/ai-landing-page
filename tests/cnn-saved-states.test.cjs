// The old page (before the runtime): base.njk's URLStateManager saved its selects as input, filter-size, stride and
// padding, rewriting the URL on every load (?input=checkerboard&filter-size=3&stride=1&padding=none). Its kernel was not
// saved. No chapter links to it with params (checked 2026-12-04); the links below are the formats it wrote. The v1
// states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/cnn-model.js');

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

test('the old default link: the checkerboard, 3 × 3, stride 1, no padding', async () => {
    const s = await loadFrom('?input=checkerboard&filter-size=3&stride=1&padding=none');
    assert.deepEqual([s.image, s.ksize, s.stride, s.pad], ['checker', 3, 1, 'valid']);
});

test('old links: each image, 5 × 5, stride 2, same padding', async () => {
    const want = { checkerboard: 'checker', diagonal: 'diagonal', cross: 'cross', random: 'seven', gradient: 'gradient' };
    for (const [old, now] of Object.entries(want)) {
        const s = await loadFrom(`?input=${old}&filter-size=5&stride=2&padding=same`);
        assert.deepEqual([s.image, s.ksize, s.stride, s.pad], [now, 5, 2, 'same'], old);
    }
    const m = await model();
    assert.equal(m.IMAGES.cross.px[4].join(''), '11111111');   // the old cross is a plus
});

test('v1, frozen: outline on the square, 5 × 5, stride 2, same padding, average pool, a pool cell picked', async () => {
    const st = { v: 1, image: 'square', pixels: null, kernel: 'outline', weights: null, ksize: 5, stride: 2, pad: 'same', relu: false, pool: 'avg', at: ['pool', 1, 0], sweep: false };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, { ...rest, rgb: false, ch: 0, levels: 1 });   // saved before 3D mode: opens flat (and before levels: 0 to 1)
    const m = await model(), d = m.derive(s);
    assert.deepEqual([d.conv, d.pooled.length, d.detail.kind], [4, 2, 'pool']);
});

test('v1, frozen: a painted image and a hand-edited kernel', async () => {
    const pixels = Array.from({ length: 64 }, (_, i) => (i % 9 === 0 ? 1 : 0));
    const weights = [0, 1, 0, 1, -4, 1, 0, 1, 0];
    const st = { v: 1, image: 'seven', pixels, kernel: 'custom', weights, ksize: 3, stride: 1, pad: 'valid', relu: true, pool: 'max', at: ['conv', 2, 3], sweep: true };
    const s = await loadFrom(stateParam(st));
    assert.deepEqual([s.pixels, s.weights, s.kernel, s.at], [pixels, weights, 'custom', ['conv', 2, 3]]);
    const m = await model(), d = m.derive(s);
    assert.equal(d.detail.sum, -4 * d.img[3][4] + d.img[2][4] + d.img[4][4] + d.img[3][3] + d.img[3][5]);
});

test('v1, frozen: 3D mode, a hand-edited 3 × 3 × 3 kernel, the blue channel in front', async () => {
    const weights = [...[0, 0, 0, 0, 1, 0, 0, 0, 0], ...Array(9).fill(0), ...[0, 0, 0, 0, -1, 0, 0, 0, 0]];
    const st = { v: 1, image: 'square', pixels: null, kernel: 'custom', weights, ksize: 3, stride: 1, pad: 'valid', relu: false, pool: 'none', at: ['conv', 0, 0], sweep: false, rgb: true, ch: 2 };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, { ...rest, levels: 1 });   // saved before levels: 0 to 1
    const m = await model(), d = m.derive(s);
    // red's centre minus blue's centre: the square's pixel x minus (1 − x)
    const x = d.imgs[0][1][1];
    assert.deepEqual([d.chans, d.detail.chSums, d.detail.sum], [3, [x, 0, x - 1], 2 * x - 1]);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, kernel: 'blur', extra: 7 }));
    assert.deepEqual([s.kernel, s.image, s.ksize, 'extra' in s], ['blur', 'seven', 3, false]);
});
