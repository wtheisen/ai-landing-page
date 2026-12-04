// The markov page never saved ?state= before the runtime; its old links carry URLStateManager params (control ids
// less -select). Its sequence length was a span, which the old manager never saved, and its sequences were random.
// The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/markov-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?model=text&mode=hmm&speed=5'), { ...STATE_DEFAULTS, model: 'text', mode: 'hmm' });
    assert.deepEqual(await loadFrom('?model-select=custom&mode-select=mc&speed-slider=8'), { ...STATE_DEFAULTS, model: 'custom' });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0',
                     '?model=stocks&mode=pomdp', '?seqlen-value=15'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, len: 99, step: 50, A: [[1, 0]], viterbi: true, extra: 1 }));
    assert.deepEqual([f.len, f.step, f.A, f.viterbi, 'extra' in f], [20, 19, null, false, false]);   // Viterbi is for an HMM
    const g = await loadFrom('?state=' + encodeState({ A: [[2, 2, 0], [0, 0, 0], [1, 1, 2]] }));
    assert.deepEqual(g.A, [[0.5, 0.5, 0], [0.3333, 0.3333, 0.3333], [0.25, 0.25, 0.5]]);   // rows made distributions
});

test('v1, frozen: the text HMM with an edited row, part-way, Viterbi shown', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJtb2RlbCI6InRleHQiLCJtb2RlIjoiaG1tIiwibGVuIjo4LCJzZWVkIjo3LCJBIjpbWzAuMSwwLjcsMC4yXSxbMC41LDAuMSwwLjRdLFswLjYsMC4zLDAuMV1dLCJzdGVwIjo1LCJ2aXRlcmJpIjp0cnVlfQ');
    assert.deepEqual(s, { model: 'text', mode: 'hmm', len: 8, seed: 7, A: [[0.1, 0.7, 0.2], [0.5, 0.1, 0.4], [0.6, 0.3, 0.1]], step: 5, viterbi: true });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual(d.seq, { states: [0, 2, 0, 1, 1, 0, 1, 0], observed: [0, 2, 3, 1, 4, 0, 4, 3] });
    assert.deepEqual([d.vit.path, d.matches, d.current], [[0, 2, 0, 1, 2, 0, 1, 0], 7, 0]);
});
