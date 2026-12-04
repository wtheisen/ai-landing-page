const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/shidoku-model.js');
const last = r => r.steps[r.steps.length - 1];

test('peers and arcs: 7 peers a cell, 112 arcs', async () => {
    const { PEERS, ALL_ARCS, NAMES } = await model();
    assert.ok(PEERS.every(p => p.length === 7));
    assert.equal(ALL_ARCS.length, 112);
    assert.deepEqual(PEERS[0].map(j => NAMES[j]), ['A2', 'A3', 'A4', 'B1', 'C1', 'D1', 'B2']);
});

test('every configuration that searches finds a valid grid on every preset', async () => {
    const { PUZZLES, CONFIGS, solve, gridOf, isSolution } = await model();
    for (const [name, p] of Object.entries(PUZZLES)) for (const c of CONFIGS) {
        const r = solve(p, c);
        if (!c.bt) { assert.equal(r.outcome, 'stuck', `${name} ${c.name}`); continue; }
        assert.equal(r.outcome, 'solved', `${name} ${c.name}`);
        assert.ok(isSolution(gridOf(last(r).D), p), `${name} ${c.name}`);
    }
});

test('forward checking: never two peers with the same value (the old page reported one on Medium)', async () => {
    const { PUZZLES, solve, gridOf, isSolution } = await model();
    for (const mrv of [false, true]) {
        const r = solve(PUZZLES.medium, { fc: true, mrv });
        assert.ok(isSolution(gridOf(last(r).D), PUZZLES.medium));
    }
});

test('random puzzles, solvable or not: the answer is valid and agrees across configurations', async () => {
    const { CONFIGS, solve, gridOf, isSolution } = await model();
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 150; k++) {
        const s = Array(16).fill('.'), n = Math.floor(rnd() * 7);
        for (let q = 0; q < n; q++) s[Math.floor(rnd() * 16)] = String(1 + Math.floor(rnd() * 4));
        const p = s.join(''), outs = new Set();
        for (const c of CONFIGS.filter(c => c.bt)) {
            const r = solve(p, c);
            assert.notEqual(r.outcome, 'limit');
            if (r.outcome === 'solved') assert.ok(isSolution(gridOf(last(r).D), p), `${p} ${c.name}`);
            outs.add(r.outcome);
        }
        assert.equal(outs.size, 1, p);
    }
});

test('the old numbers for plain backtracking on Easy; MRV counts legal values', async () => {
    const { PUZZLES, solve } = await model();
    const r = solve(PUZZLES.easy, {});
    assert.deepEqual(r.metrics.slice(0, 2), [27, 17]);
    assert.ok(solve(PUZZLES.medium, { mrv: true }).metrics[0] < solve(PUZZLES.medium, {}).metrics[0]);
});

test('clashing clues and AC-3 alone', async () => {
    const { solve, PUZZLES } = await model();
    const c = solve('11..............', {});
    assert.equal(c.outcome, 'clash');
    assert.deepEqual(last(c).cells, [0, 1]);
    const a = solve(PUZZLES.easy, { ac3: true, bt: false });
    assert.deepEqual([a.outcome, a.metrics[2] > 112], ['stuck', true]);
    assert.equal(solve('1234341221434321'.replace(/^1/, '.'), { ac3: true, bt: false }).outcome, 'solved');
});

test('the tree: statuses as of a step, and the solved path', async () => {
    const { solve, statusAt, PUZZLES } = await model();
    const r = solve(PUZZLES.easy, {});
    const solved = r.nodes.filter(n => n.status === 'solved');
    assert.equal(solved.length, 1 + 10);                      // the root and the 10 empty cells
    const first = r.nodes.find(n => n.status === 'conflict');
    assert.equal(statusAt(first, first.step - 1), 'open');
    assert.equal(statusAt(first, first.end), 'conflict');
});

test('normalizeState: the puzzle, its preset, the options, the step', async () => {
    const { normalizeState, STATE_DEFAULTS, PUZZLES } = await model();
    const n = s => normalizeState({ ...STATE_DEFAULTS, ...s });
    assert.equal(n({ puzzle: PUZZLES.hard }).preset, 'hard');
    assert.equal(n({ puzzle: '1...............' }).preset, 'custom');
    assert.equal(n({ puzzle: 'nonsense', preset: 'medium' }).puzzle, PUZZLES.medium);
    assert.equal(n({ puzzle: '1000000000000000' }).puzzle, '1...............');
    assert.equal(n({ bt: false, ac3: false }).bt, true);
    assert.deepEqual([n({ step: 'x' }).step, n({ step: null }).step, n({ step: 7.4 }).step], [0, null, 7]);
});
