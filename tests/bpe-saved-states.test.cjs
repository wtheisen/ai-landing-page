// The old page (before the runtime): base.njk's URLStateManager saved its one select as ?corpus= (default, hello,
// custom), rewriting the URL on every load. Its custom words and merge count were not saved. No chapter links to it
// with params (checked 2026-12-04); the links below are the formats it wrote. The v1 states are frozen so later
// versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/bpe-model.js');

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

test('old links: ?corpus=default, hello, custom', async () => {
    assert.equal((await loadFrom('?corpus=default')).corpus, 'default');
    assert.equal((await loadFrom('?corpus=hello')).corpus, 'hello');
    const c = await loadFrom('?corpus=custom');
    assert.equal(c.corpus, 'custom');
    assert.equal(c.words, 'low low lowest newer wider');   // the old custom words were never saved: start from the default
    assert.equal((await loadFrom('?corpus=other')).corpus, 'default');
});

test('v1, frozen: the classic corpus, 4 merges in, encoding lowest', async () => {
    const st = { v: 1, corpus: 'classic', words: '', max: 12, step: 4, probe: 'lowest' };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
    const m = await model(), d = m.derive(s);
    assert.deepEqual(d.enc.tokens, ['lo', 'w', 'est_']);
    assert.deepEqual([d.next.a, d.next.b], ['lo', 'w']);
});

test('v1, frozen: custom words with repeats, finished', async () => {
    const st = { v: 1, corpus: 'custom', words: 'banana×3, bandana, band', max: 30, step: 30, probe: 'bananas' };
    const s = await loadFrom(stateParam(st));
    const m = await model(), d = m.derive(s);
    assert.equal(s.words, st.words);
    assert.equal(s.step, d.n);
    assert.deepEqual(d.at.tokens.map(t => t.length), [1, 1, 1]);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, corpus: 'hello', extra: 7 }));
    assert.deepEqual(s, { corpus: 'hello', words: '', max: 10, step: 0, probe: 'lower' });
});
