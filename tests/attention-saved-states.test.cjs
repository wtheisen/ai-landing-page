// The old page (before the runtime): base.njk's URLStateManager saved its one select and rewrote the URL on every
// load: ?sentence=default (default, short, long, custom). Its data buttons, layer and head were not saved; it opened
// on GPT-2. Its labels did not match the data it loaded; the links map to the sentence it showed. No chapter links
// to it with params (checked 2026-12-04). The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/attention-model.js');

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

test('old links: each sentence maps to the data it loaded; custom opens the toy', async () => {
    const want = { default: 'cat', short: 'kitties', long: 'king' };
    for (const [old, now] of Object.entries(want)) {
        const s = await loadFrom(`?sentence=${old}`);
        assert.deepEqual([s.source, s.sentence], ['gpt2', now], old);
    }
    const c = await loadFrom('?sentence=custom');
    assert.equal(c.source, 'toy');
});

test('v1, frozen: BERT, a layer and head, the grid, mid-way through the steps', async () => {
    const st = { v: 1, source: 'bert', sentence: 'king', layer: 6, head: 11, query: 4, view: 'grid', stage: 'scaled', text: 'the cat sat on the mat', dim: 4, causal: false };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: the toy with a mask', async () => {
    const st = { v: 1, source: 'toy', sentence: 'cat', layer: 0, head: 0, query: 3, view: 'lines', stage: 'masked', text: 'a b c d e', dim: 8, causal: true };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
    const m = await model(), d = m.derive(s);
    assert.equal(d.row[4], 0);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, source: 'bert', extra: 7 }));
    assert.deepEqual([s.source, s.sentence, s.layer, s.head, 'extra' in s], ['bert', 'cat', 4, 11, false]);
});
