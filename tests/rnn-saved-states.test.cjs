// The old page (before the runtime): base.njk's URLStateManager saved its selects and rewrote the URL on every load:
// ?rnn-task=text-generation&rnn-example=0&rnn-hidden-dim=64&rnn-embed-dim=128. Its timestep and its
// Inference/Training buttons were not saved. No chapter links to it with params (checked 2026-12-04); the links below
// are the formats it wrote. The v1 states are frozen so later versions keep opening them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/rnn-model.js');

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

test('the old default link: its first example, hello world, continued', async () => {
    const s = await loadFrom('?rnn-task=text-generation&rnn-example=0&rnn-hidden-dim=64&rnn-embed-dim=128');
    assert.deepEqual(s, { text: 'hello world', mode: 'generate', t: 10, cut: null });
});

test('old links: each example and task; the sizes are ignored', async () => {
    const want = ['hello world', 'the cat sat', 'abcabc'];
    for (const task of ['text-generation', 'sentiment', 'translation', 'ner', 'summarization']) {
        for (let i = 0; i < 3; i++) {
            const s = await loadFrom(`?rnn-task=${task}&rnn-example=${i}&rnn-hidden-dim=16&rnn-embed-dim=32`);
            assert.equal(s.text, want[i], `${task} ${i}`);
            assert.equal(s.mode, 'generate');
            assert.equal(s.t, want[i].length - 1);
        }
    }
    assert.equal((await loadFrom('?rnn-example=7')).text, 'hello world');
    assert.equal((await loadFrom('?rnn-example=1')).mode, 'read');   // no task: the default mode
});

test('v1, frozen: reading the dog sentence with a cut before the dog', async () => {
    const st = { v: 1, text: 'the dog sat on the log.', mode: 'read', t: 18, cut: 4 };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
    const m = await model(), d = m.derive(s);
    assert.notEqual(d.at.pred, 'l');
});

test('v1, frozen: generating from a prompt, a generated step picked', async () => {
    const st = { v: 1, text: 'the cat sat', mode: 'generate', t: 19, cut: null };
    const s = await loadFrom(stateParam(st));
    const { v, ...rest } = st;
    assert.deepEqual(s, rest);
    const m = await model(), d = m.derive(s);
    assert.equal(d.at.c, 'm');
    assert.ok(d.at.generated);
});

test('a state with unknown fields and missing ones still opens', async () => {
    const s = await loadFrom(stateParam({ v: 1, text: 'hello', extra: 7 }));
    assert.deepEqual(s, { text: 'hello', mode: 'read', t: 4, cut: null });
});
