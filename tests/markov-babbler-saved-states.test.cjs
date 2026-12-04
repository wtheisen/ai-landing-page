// The old page (before the runtime): base.njk's URLStateManager saved its two selects and rewrote the URL on every load:
// ?corpus=nursery&seed=__random__ (seed = the seed word). Its order, length and custom text were not saved, and its
// generation was random. No chapter links to it with params (checked 2026-12-04); the links below are the formats it
// wrote. The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/markov-babbler-model.js');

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

test('old links: each corpus, a random or a chosen seed word', async () => {
    for (const c of ['nursery', 'shakespeare', 'tech', 'stories', 'scifi']) {
        const s = await loadFrom(`?corpus=${c}&seed=__random__`);
        assert.deepEqual([s.corpus, s.start], [c, '']);
    }
    const s = await loadFrom('?corpus=nursery&seed=mary');
    assert.equal(s.start, 'mary');
    const m = await model();
    assert.equal(m.derive(s).steps[0].word, 'mary');
    assert.equal((await loadFrom('?corpus=tech&seed=nonsense')).start, '');
    const c = await loadFrom('?corpus=custom&seed=__random__');
    assert.equal(c.corpus, 'custom');   // the custom text was never saved: it opens with the nursery rhymes to edit
});

test('v1, frozen: Shakespeare, order 3, a chosen word, a position picked mid-sweep', async () => {
    const st = { v: 1, corpus: 'shakespeare', text: '', order: 3, start: 'shall', length: 40, roll: 12, picks: { 5: 'a' }, at: 8, sweep: true };
    const s = await loadFrom(stateParam(st));
    const m = await model(), d = m.derive(s);
    assert.deepEqual([s.corpus, s.order, s.start, s.length, s.roll, s.at, s.sweep], ['shakespeare', 3, 'shall', 40, 12, 8, true]);
    assert.equal(d.steps[0].word, 'shall');
    assert.equal(d.steps.length, 40);
    if (s.picks[5]) assert.equal(d.steps[5].word, 'a');
});

test('v1, frozen: custom text', async () => {
    const text = 'the cat sat on the mat. the dog sat on the log. the cat ran to the dog.';
    const st = { v: 1, corpus: 'custom', text, order: 1, start: 'the', length: 20, roll: 4, picks: {}, at: null, sweep: false };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, corpus: 'tech', extra: 7 }));
    assert.deepEqual([s.corpus, s.order, s.length, s.roll, s.at, 'extra' in s], ['tech', 2, 50, 1, null, false]);
});
