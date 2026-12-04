// The minimax page's model: the old page's numbers, alpha-beta against plain minimax, Nim, and what gets recorded.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = () => import('../static/js/minimax-model.js');

const cfgOf = async over => { const m = await model(); return m.configOf(m.normalizeState({ ...m.STATE_DEFAULTS, ...over })); };

test('the heuristic and finished games match the old pre-computed trees', async () => {
    const m = await model();
    const W = { win: 100, two: 10, one: 1, center: 3, corner: 2 };
    assert.equal(m.heuristic(m.parseBoard('X...O....'), W), -2);   // the early position's stored heuristicValue
    assert.equal(m.heuristic(m.parseBoard('X.O.X.O..'), W), 11);   // mid
    // early, plain minimax: the root's children at depth 1 and 2 (values checked against the old page's static/data/tictactoe-early.json, since removed)
    const kids = async depth => (await m.search(await cfgOf({ position: 'early', alphabeta: false, depth }), new Set(['']))).root.children.map(c => [c.move, c.value]);
    assert.deepEqual(await kids(1), [['1', 8], ['2', 11], ['3', 8], ['5', 0], ['6', 11], ['7', 0], ['8', 2]]);
    assert.deepEqual(await kids(2), [['1', -14], ['2', -8], ['3', -14], ['5', -13], ['6', -8], ['7', -13], ['8', -11]]);
    const mid = m.search(await cfgOf({ position: 'mid', depth: 1 }));
    assert.equal(mid.root.value, 109);                               // X wins next move: 100 + 10 − 1
    const empty = m.search(await cfgOf({ position: 'empty', depth: 9, alphabeta: false }), new Set());
    assert.deepEqual([empty.nodes, empty.root.value], [549946, 0]);  // the whole game tree; a draw
});

test('alpha-beta gives minimax’s value and best move, searching no more', async () => {
    const m = await model();
    for (const position of Object.keys(m.POSITIONS)) for (const order of Object.keys(m.ORDERS)) for (const depth of [1, 2, 3, 5, 9]) {
        const cfg = await cfgOf({ position, order, depth });
        const ab = m.search(cfg), mm = m.search({ ...cfg, alphabeta: false });
        assert.equal(ab.root.value, mm.root.value, `${position} ${order} ${depth}`);
        assert.equal(ab.root.best, mm.root.best, `${position} ${order} ${depth}`);
        assert.ok(ab.nodes <= mm.nodes);
        assert.equal(mm.alphaCuts + mm.betaCuts + mm.skipped, 0);
    }
    const e = await cfgOf({ position: 'empty', depth: 9 });
    assert.equal(m.search(e, new Set()).nodes, 20866);
    assert.ok(m.search({ ...e, order: 'center' }, new Set()).nodes < 20866);   // a better order prunes more
});

test('the recorded tree: open nodes, pruned children, bounds', async () => {
    const m = await model();
    const cfg = await cfgOf({ position: 'empty', depth: 3 });
    const r = m.search(cfg, new Set(['', '0']));
    assert.equal(r.root.children.length, 9);
    assert.equal(r.root.children[0].children.length, 8);              // '0' is open
    assert.equal(r.root.children[1].children, null);                  // '1' is not
    const pruned = r.root.children.flatMap(c => c.children || []).filter(c => c.pruned);
    // every recorded node's true value (plain minimax, same tree) lies in what alpha-beta proved; exact ones match
    const open = new Set(['', '0', '1', '4', '0.1', '4.0']);
    for (const position of Object.keys(m.POSITIONS)) for (const order of ['default', 'worst', 'center']) {
        const c = await cfgOf({ position, order, depth: 4 });
        const ab = m.indexTree(m.search(c, open).root), mm = m.indexTree(m.search({ ...c, alphabeta: false }, open).root);
        for (const [path, n] of ab) {
            if (n.pruned) continue;
            const t = mm.get(path).value;
            assert.ok(n.lo <= t && t <= n.hi, `${position} ${order} ${path}: ${t} not in [${n.lo}, ${n.hi}]`);
            if (n.bound === 'exact') assert.equal(n.value, t);
        }
        assert.equal(ab.get('').bound, 'exact');
    }
    const all = [...m.indexTree(r.root).values()];
    assert.ok(all.every(n => n.pruned ? n.value === null : Number.isFinite(n.value)));
    assert.equal(r.root.size, r.nodes);
    assert.equal(r.root.children.reduce((s, c) => s + c.size, 1), r.nodes);
    assert.ok(Array.isArray(pruned));
    // the best line follows best children through open nodes; bestChildPath works on a closed node too
    assert.deepEqual(m.bestLine(r.root).slice(0, 1), ['']);
    const closed = r.root.children[1];
    assert.match(m.bestChildPath(cfg, closed), /^1\.\d$/);
    assert.equal(m.stateAt(cfg, '4.0'), 'O...X....');
});

test('Nim: whoever takes the last object wins', async () => {
    const m = await model();
    // [1, 2, 3] has nim-sum 0: the player to move loses with best play
    const lose = m.search(await cfgOf({ game: 'nim', piles: [1, 2, 3], depth: 6, alphabeta: false }), new Set());
    assert.ok(lose.root.value < 0);
    const win = m.search(await cfgOf({ game: 'nim', piles: [3, 4, 5], depth: 12 }), new Set(['']));
    assert.ok(win.root.value > 0);
    const best = win.root.children[win.root.best].move;   // the winning move leaves nim-sum 0: take 2 from the first pile
    assert.equal(best, '0-2');
    assert.equal(m.search(await cfgOf({ game: 'nim', piles: [0, 0], depth: 1 })).root.terminal, true);
    const big = m.search(await cfgOf({ game: 'nim', piles: [9, 9, 9, 9, 9], depth: 45, alphabeta: false }), new Set());
    assert.equal(big.tooBig, true);
});

test('derive: cached search, selection, the comparison count', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, position: 'empty', depth: 4 });
    const d = m.derive(s), d2 = m.derive({ ...s, sel: '4' });
    assert.equal(d.run, d2.run);
    assert.equal(d2.selected.path, '4');
    assert.ok(d.plain > d.run.nodes);
    assert.equal(m.derive({ ...s, sel: '9.9' }).selected, null);
});
