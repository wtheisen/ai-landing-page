// The astar page's model: the searches on the old page's maps and graphs, the steps, and the heuristic checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = () => import('../static/js/astar-model.js');

const run = async (over, opts = {}) => {
    const m = await model(), s = m.normalizeState({ ...m.STATE_DEFAULTS, ...over });
    return m.search(m.problemOf(s), { algo: s.algo, tie: s.tie, weight: s.weight, ...opts });
};

test('A* and Dijkstra find the cheapest path; BFS the fewest moves; DFS any', async () => {
    const m = await model();
    for (const map of ['easy', 'medium', 'hard', 'maze']) for (const moves of ['grid', 'free']) {
        const d = await run({ map, moves, algo: 'dijkstra' });
        const a = await run({ map, moves, algo: 'astar', heur: moves === 'grid' ? 'manhattan' : 'chebyshev' });
        assert.ok(d.found && a.found);
        assert.equal(a.cost, d.cost, `${map} ${moves}`);                  // an admissible heuristic: still optimal
        assert.ok(a.order.length <= d.order.length);                     // and it expands no more
        const b = await run({ map, moves, algo: 'bfs' }), f = await run({ map, moves, algo: 'dfs' });
        assert.ok(b.path.length <= a.path.length && f.found && f.cost >= d.cost);
        for (const r of [a, b, d, f]) {                                  // every path is legal: start to goal, a step at a time
            assert.deepEqual([r.path[0], r.path[r.path.length - 1]], [m.MAPS[map].start.join(','), m.MAPS[map].goal.join(',')]);
            for (let i = 1; i < r.path.length; i++) {
                const [x0, y0] = r.path[i - 1].split(',').map(Number), [x1, y1] = r.path[i].split(',').map(Number);
                assert.ok(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) === 1 && (moves === 'free' || x1 === x0 || y1 === y0));
            }
        }
    }
    assert.deepEqual([(await run({ map: 'easy' })).cost, (await run({ map: 'maze' })).cost], [25, 41]);
    const none = await run({ map: 'nosolution' });
    assert.deepEqual([none.found, none.path, none.order.length], [false, null, 210]);   // everything left of the wall
});

test('a weight over 1 trades the guarantee for speed; Manhattan with diagonals overestimates', async () => {
    const plain = await run({ map: 'hard' }), heavy = await run({ map: 'hard', weight: 3 });
    assert.ok(heavy.order.length < plain.order.length && heavy.cost >= plain.cost);
    const d = await run({ map: 'medium', moves: 'free', algo: 'dijkstra' }), mh = await run({ map: 'medium', moves: 'free', heur: 'manhattan' });
    assert.ok(mh.cost >= d.cost);
});

test('the steps: one per expansion; the frontier in the order it will be taken', async () => {
    const r = await run({ map: 'easy' });
    assert.equal(r.steps.length, r.order.length);
    assert.equal(r.steps[0].current, '2,7');
    for (const st of r.steps) for (let i = 1; i < st.frontier.length; i++) {
        const a = st.frontier[i - 1], b = st.frontier[i];
        assert.ok(a.f < b.f || (a.f === b.f && a.g >= b.g));            // sorted by f, higher g first (the default tie-break)
    }
    const low = await run({ map: 'easy', tie: 'lowg' });
    assert.equal(low.cost, r.cost);
    const s = await run({ mode: 'graph', graph: 'simple' });
    assert.deepEqual(s.steps.map(x => [x.current, x.added, x.improved]),
        [['St', ['A', 'B'], []], ['A', ['C', 'Gl'], ['B']], ['B', [], ['C']], ['C', [], ['Gl']], ['Gl', [], []]]);
    assert.deepEqual([s.path, s.cost], [['St', 'A', 'B', 'C', 'Gl'], 8]);
});

test('graphs: directed edges, the trap, and the heuristic checks', async () => {
    const m = await model();
    const t = await run({ mode: 'graph', graph: 'trap', algo: 'dijkstra' });
    assert.deepEqual([t.path, t.cost, t.order.length], [['St', 'A', 'Gl'], 10, 10]);   // Dijkstra wanders the cheap cluster
    const a = await run({ mode: 'graph', graph: 'trap' });
    assert.deepEqual([a.path, a.order], [['St', 'A', 'Gl'], ['St', 'A', 'Gl']]);     // the heuristic steers A* past it
    const q = m.heuristicQuality(m.GRAPHS.trap);
    assert.deepEqual([...q].filter(([, v]) => !v.consistent).map(([k]) => k), ['E', 'F']);
    assert.ok([...q.values()].every(v => v.admissible));
    assert.equal(m.costsToGoal(m.GRAPHS.simple).get('St'), 8);
    // an inadmissible h can cost A* the best path
    const net = { ...m.GRAPHS.simple, nodes: m.GRAPHS.simple.nodes.map(n => (n[0] === 'B' ? ['B', n[1], n[2], 20] : n)) };
    const bad = m.search(m.graphProblem(net), { algo: 'astar' });
    assert.ok(bad.cost > 8);
    assert.equal(m.heuristicQuality(net).get('B').admissible, false);
});

test('derive: the step shown, the closed set, the comparison', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS });
    const d = m.derive(s), d3 = m.derive({ ...s, step: 3 });
    assert.equal(d.run, d3.run);
    assert.deepEqual([d.t, d.finished, d.path.length, d3.t, d3.closed.size, d3.path, d3.at.current], [null, true, 26, 3, 4, null, d.run.order[3]]);
    assert.equal(m.derive({ ...s, step: 9999 }).t, null);
    assert.deepEqual(d.compare.map(c => c.algo + (c.heur || '')), ['astarmanhattan', 'astareuclidean', 'astarchebyshev', 'dijkstra', 'bfs', 'dfs']);
    assert.equal(d.optimal, 25);
    const g = m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, mode: 'graph' }));
    assert.deepEqual(g.compare.map(c => c.algo), ['astar', 'dijkstra', 'bfs', 'dfs']);
});
