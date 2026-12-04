// The astar page never saved ?state= before the runtime; its old links carry URLStateManager params (control ids).
// Its sample select held the graphs too ('graph-simple'), and its algorithm select the heuristics. Drawn walls and
// graphs were never saved. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/astar-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: addresses the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?sample-select=maze&heuristic-select=euclidean&movement-mode=free&tiebreaker-select=none&heuristic-weight=1.4&show-values=true&speed-slider=9'),
        { ...STATE_DEFAULTS, map: 'maze', heur: 'euclidean', moves: 'free', tie: 'none', weight: 1.4, values: true });
    assert.deepEqual(await loadFrom('?sample-select=graph-trap&heuristic-select=dfs&tiebreaker-select=lowg'),
        { ...STATE_DEFAULTS, mode: 'graph', graph: 'trap', algo: 'dfs', tie: 'lowg' });
    assert.deepEqual(await loadFrom('?sample-select=hard&heuristic-select=dijkstra&show-values=false'), { ...STATE_DEFAULTS, map: 'hard', algo: 'dijkstra' });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS, encodeState } = { ...(await model()), ...(await rt()) };
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0',
                     '?sample-select=volcano&heuristic-select=greedy&movement-mode=hex&heuristic-weight=x'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    assert.deepEqual(await loadFrom('?sample-select=graph-custom2'), { ...STATE_DEFAULTS, mode: 'graph' });   // an unknown graph: graph mode, the default graph
    const f = await loadFrom('?state=' + encodeState({ v: 9, map: 'custom', walls: [[2, 7], [99, 1], [3, 3], [3, 3], 'x'], weight: 7, step: -4, extra: 1 }));
    assert.deepEqual([f.walls, f.weight, f.step, 'extra' in f], [[[3, 3]], 3, 0, false]);   // the start's cell and junk dropped
    const g = await loadFrom('?state=' + encodeState({ mode: 'graph', graph: 'custom', net: { nodes: [['A', 1, 2, 3], ['A', 0, 0, 0], ['<b>', 0, 0, 0], ['B', 5, 5, -2]],
        edges: [['A', 'B', 0], ['A', 'A', 1], ['A', 'Z', 1], ['A', 'B', 4]], start: 'A', goal: 'Q' } }));
    assert.deepEqual(g.net, { nodes: [['A', 1, 2, 3], ['B', 5, 5, 0]], edges: [['A', 'B', 0.1]], start: 'A', goal: null });
    assert.equal((await loadFrom('?state=' + encodeState({ graph: 'simple', net: g.net }))).net, null);   // a preset carries no net
});

test('v1, frozen: a drawn grid, Euclidean with diagonals, weight 1.5, part-way', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJtb2RlIjoiZ3JpZCIsIm1hcCI6ImN1c3RvbSIsIndhbGxzIjpbWzgsNV0sWzgsNl0sWzgsN10sWzgsOF0sWzgsOV1dLCJzdGFydCI6WzMsN10sImdvYWwiOlsxNSw0XSwiZ3JhcGgiOiJzaW1wbGUiLCJuZXQiOm51bGwsImFsZ28iOiJhc3RhciIsImhldXIiOiJldWNsaWRlYW4iLCJtb3ZlcyI6ImZyZWUiLCJ0aWUiOiJsb3dnIiwid2VpZ2h0IjoxLjUsInZhbHVlcyI6dHJ1ZSwic3RlcCI6NH0');
    assert.deepEqual(s, { mode: 'grid', map: 'custom', walls: [[8, 5], [8, 6], [8, 7], [8, 8], [8, 9]], start: [3, 7], goal: [15, 4], graph: 'simple', net: null,
        algo: 'astar', heur: 'euclidean', moves: 'free', tie: 'lowg', weight: 1.5, values: true, step: 4 });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.run.order.length, d.run.cost, d.path, d.at.current, d.t], [19, 13.2426, null, '7,6', 4]);
});

test('v1, frozen: a built graph whose h overestimates at Y', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJtb2RlIjoiZ3JhcGgiLCJtYXAiOiJlYXN5Iiwid2FsbHMiOm51bGwsInN0YXJ0IjpudWxsLCJnb2FsIjpudWxsLCJncmFwaCI6ImN1c3RvbSIsIm5ldCI6eyJub2RlcyI6W1siUyIsMCwwLDRdLFsiWCIsMTAwLDAsMl0sWyJZIiwxMDAsMTAwLDldLFsiVCIsMjAwLDUwLDBdXSwiZWRnZXMiOltbIlMiLCJYIiwyXSxbIlMiLCJZIiwxXSxbIlgiLCJUIiwzXSxbIlkiLCJUIiwxXV0sInN0YXJ0IjoiUyIsImdvYWwiOiJUIn0sImFsZ28iOiJhc3RhciIsImhldXIiOiJtYW5oYXR0YW4iLCJtb3ZlcyI6ImdyaWQiLCJ0aWUiOiJoaWdoZyIsIndlaWdodCI6MSwidmFsdWVzIjpmYWxzZSwic3RlcCI6bnVsbH0');
    assert.deepEqual([s.mode, s.graph, s.net.nodes.length, s.net.edges.length, s.step], ['graph', 'custom', 4, 4, null]);
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.run.order, d.path, d.run.cost, d.optimal, d.quality.get('Y').admissible], [['S', 'X', 'T'], ['S', 'X', 'T'], 5, 2, false]);
});
