// Computation graph is new (2026-12-08): no old addresses. The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/computation-graph-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}
// your own FFN's sizes and 4th layer (added later, the same day): an old link opens with the defaults, its last activation repeated
const SIZES0 = { n0: 784, h1: 100, h2: 64, h3: 32, h4: 16, nOut: 10 };
const stateParam = obj => '?state=' + Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('the bare page and the embeds open the defaults', async () => {
    const m = await model();
    for (const q of ['', '?embed=viz', '?embed=fig&parts=graph&theme=dark']) assert.deepEqual(await loadFrom(q), m.normalizeState(m.STATE_DEFAULTS));
});

test('v1, frozen: the lecture exercise, part d., ∂L/∂Ω₂', async () => {
    const st = { v: 1, preset: 'lecture', layers: 2, acts: 'rrr', head: 'bce', part: 'd', target: 'W2', numbers: false };
    const s = await loadFrom(stateParam(st));
    assert.deepEqual(s, { preset: 'lecture', layers: 2, acts: 'rrrr', head: 'bce', part: 'd', target: 'W2', numbers: false, ...SIZES0 });
    const m = await model(), d = m.derive(s);
    assert.equal(d.grad.matrix.map(x => x.t).join(''), '((ŷ − y) Ω₃ ⊙ 𝟙[Z₂ > 0])ᵀ A₁');
});

test('v1, frozen: the football net with numbers, a sigmoid layer swapped in, part c., b₂', async () => {
    const st = { v: 1, preset: 'football', layers: 2, acts: 'srr', head: 'ce', part: 'c', target: 'b2', numbers: true };
    const s = await loadFrom(stateParam(st));
    assert.deepEqual(s, { preset: 'football', layers: 2, acts: 'srrr', head: 'ce', part: 'c', target: 'b2', numbers: true, ...SIZES0 });
    const m = await model(), d = m.derive(s);
    assert.ok(d.num);
    assert.equal(d.chain.length, 5);
});
