// The minimax page never saved ?state= before the runtime; its old links carry URLStateManager params (control ids).
// Its depth was a span, which the old manager never saved; its zoom slider is dropped. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/minimax-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?position-preset=empty&use-alphabeta=false&move-ordering=center&tree-zoom-slider=400'),
        { ...STATE_DEFAULTS, position: 'empty', alphabeta: false, order: 'center' });
    assert.deepEqual(await loadFrom('?position-preset=late&h-win=50&h-two-row=20&h-one-row=0&h-center=5&h-corner=1&nim-preset=1,3,5,7'),
        { ...STATE_DEFAULTS, position: 'late', win: 50, two: 20, one: 0, center: 5, corner: 1, piles: [1, 3, 5, 7] });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS, encodeState } = { ...(await model()), ...(await rt()) };
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0',
                     '?position-preset=opening&move-ordering=alphabetical&nim-preset=a,b', '?depth-value=7'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const f = await loadFrom('?state=' + encodeState({ v: 9, depth: 99, position: 'custom', board: 'XXXXXXXXX', piles: [12], open: ['', 'x', '4.0'], sel: '<b>', extra: 1 }));
    assert.deepEqual([f.position, f.board, f.depth, f.piles, f.open, f.sel, 'extra' in f], ['mid', null, 5, [3, 4, 5], ['', '4.0'], '', false]);
    const n = await loadFrom('?state=' + encodeState({ game: 'nim', piles: [1, 2], depth: 40, order: 'best', nimOrder: 'most' }));
    assert.deepEqual([n.game, n.piles, n.depth, n.nimOrder], ['nim', [1, 2], 3, 'most']);
});

test('v1, frozen: a custom position, worst-first order, no two-in-a-line weight, a node open two deep', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJnYW1lIjoidHR0IiwicG9zaXRpb24iOiJjdXN0b20iLCJib2FyZCI6IlguLi5PLi5YLiIsInBpbGVzIjpbMyw0LDVdLCJkZXB0aCI6NCwiYWxwaGFiZXRhIjp0cnVlLCJvcmRlciI6IndvcnN0IiwibmltT3JkZXIiOiJkZWZhdWx0Iiwib3JkZXJTZWVkIjoxLCJ3aW4iOjEwMCwidHdvIjowLCJvbmUiOjEsImNlbnRlciI6MywiY29ybmVyIjoyLCJvcGVuIjpbIiIsIjIiLCIyLjEiXSwic2VsIjoiMi4xIn0');
    assert.deepEqual(s, { game: 'ttt', position: 'custom', board: 'X...O..X.', piles: [3, 4, 5], depth: 4, alphabeta: true, order: 'worst',
        nimOrder: 'default', orderSeed: 1, win: 100, two: 0, one: 1, center: 3, corner: 2, open: ['', '2', '2.1'], sel: '2.1' });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.run.nodes, d.plain, d.root.value, d.root.best, d.selected.state, d.selected.value, d.selected.bound, d.run.alphaCuts, d.run.betaCuts],
        [200, 469, -1, 0, "XXO.O..X.", -107, "exact", 6, 50]);   // O to move: the root is MIN
});
