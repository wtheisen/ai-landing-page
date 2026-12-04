// The old page (before the runtime): base.njk's URLStateManager saved its selects and inputs by id and rewrote the
// URL on every load: ?tf-example=0&tf-target=0&tf-num-heads=4&tf-model-dim=64&tf-temperature=1&tf-use-pe=true. The
// architecture buttons, layer, head and token were not saved; it opened on BERT. No chapter links to it with params
// (checked 2026-12-04). The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/transformer-model.js');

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

test('old links: the example and the temperature carry over; the synthetic settings are ignored', async () => {
    const s = await loadFrom('?tf-example=2&tf-target=1&tf-num-heads=8&tf-model-dim=128&tf-temperature=2.5&tf-use-pe=false');
    assert.deepEqual([s.arch, s.sentence, s.temp], ['bert', 'king', 2.5]);
    const d = await loadFrom('?tf-example=0&tf-temperature=1');
    assert.deepEqual([d.sentence, d.temp], ['cat', 1]);
});

test('v1, frozen: GPT-2, a late layer, warm', async () => {
    const st = { v: 1, arch: 'gpt2', sentence: 'kitties', block: 'self', layer: 9, head: 3, query: 6, temp: 1.7 };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('v1, frozen: the encoder–decoder, cross-attention', async () => {
    const st = { v: 1, arch: 'original', sentence: 'king', block: 'cross', layer: 4, head: 6, query: 11, temp: 1 };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, arch: 'gpt2', extra: 7 }));
    assert.deepEqual([s.arch, s.sentence, s.layer, s.head, 'extra' in s], ['gpt2', 'cat', 2, 0, false]);
});
