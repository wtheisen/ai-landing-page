/**
 * Shidoku (4×4 sudoku) as a CSP: the model behind static/js/shidoku.js. No DOM. Cells 0–15 (A1…D4, row by row), each a
 * variable with domain {1,2,3,4} kept as a bitmask (bit v−1); every pair of peers (same row, column or 2×2 box) must
 * differ. solve() runs AC-3, backtracking (optionally with MRV, forward checking or MAC) and records every step, so a
 * link or a mirror lands on the same step.
 *
 * The old page took a cell whose domain had shrunk to one value for an assigned one, unchecked: with forward checking
 * two peers could both shrink to the same value and be reported as a solution (Medium did). Here a variable is
 * assigned only by the search, and every assignment is checked against its assigned peers.
 */

export const ROWS = ['A', 'B', 'C', 'D'];
export const NAMES = Array.from({ length: 16 }, (_, i) => ROWS[i >> 2] + ((i & 3) + 1));
export const FULL = 0xffff;
export const bit = v => 1 << (v - 1);
export const valuesOf = mask => [1, 2, 3, 4].filter(v => mask & bit(v));
const count = mask => valuesOf(mask).length;

/** Peers in the old page's order: the row, then the column, then the box. */
export const PEERS = NAMES.map((_, i) => {
    const r = i >> 2, c = i & 3, out = [];
    const add = j => { if (j !== i && !out.includes(j)) out.push(j); };
    for (let k = 0; k < 4; k++) add(r * 4 + k);
    for (let k = 0; k < 4; k++) add(k * 4 + c);
    const br = r & 2, bc = c & 2;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) add((br + a) * 4 + bc + b);
    return out;
});
export const ALL_ARCS = PEERS.flatMap((ps, i) => ps.map(j => [i, j]));

export const PUZZLES = {
    easy: '12..34........12',      // 6 clues (the old page's buttons said 8, 6 and 4)
    medium: '1...3.......2..4',    // 4 clues
    hard: '1.........3.....',      // 2 clues
    blank: '................',
};
export const PUZZLE_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard', blank: 'Blank' };

/** The old page's Compare rows. */
export const CONFIGS = [
    { name: 'AC-3 only', ac3: true, bt: false },
    { name: 'Backtracking', bt: true },
    { name: 'Backtracking + FC', bt: true, fc: true },
    { name: 'Backtracking + MRV', bt: true, mrv: true },
    { name: 'Backtracking + FC + MRV', bt: true, fc: true, mrv: true },
    { name: 'AC-3, then backtracking', ac3: true, bt: true },
    { name: 'AC-3, then BT + FC', ac3: true, bt: true, fc: true },
    { name: 'AC-3, then BT + MRV', ac3: true, bt: true, mrv: true },
    { name: 'AC-3, then BT + FC + MRV', ac3: true, bt: true, fc: true, mrv: true },
    { name: 'Backtracking + MAC', bt: true, mac: true },
    { name: 'Backtracking + MAC + MRV', bt: true, mac: true, mrv: true },
].map(c => ({ ac3: false, bt: false, fc: false, mrv: false, mac: false, ...c }));

export const MAX_STEPS = 20000;
const STOP = Symbol('stop');

/** Values the assigned peers of cell i already use. */
export function usedByPeers(D, A, i) {
    let used = 0;
    for (const j of PEERS[i]) if (A & (1 << j)) used |= D[j];
    return used;
}

/** Cells whose clues clash with a peer's. */
export function clashes(puzzle) {
    const out = new Set();
    for (let i = 0; i < 16; i++) for (const j of PEERS[i]) if (puzzle[i] !== '.' && puzzle[i] === puzzle[j]) out.add(i);
    return [...out];
}

/**
 * Solve, recording steps unless record is false (Compare needs only the counts). A step: { type, D (16 domains), A
 * (assigned cells as a bitmask), m: [tries, backtracks, arc checks, prunings], node (the search-tree node being
 * worked on) } plus what the type needs:
 *   init · clash {cells} · ac3-start {n} · arc {i, j, q} · prune {i, j, v} (shown before v goes) · wipeout {i, by} ·
 *   ac3-done · try {i, v} · conflict {i, v, peers} · fc-prune {i, j, v} · backtrack {i, v} · solved · stuck {open} ·
 *   unsolvable · limit.
 * Tree nodes: { id, parent, cell, value, depth, step (its first), end (the step it failed or was solved; null while
 * open), status: 'open' | 'conflict' | 'failed' | 'solved' }. Node 0 is the root (the puzzle as given).
 */
export function solve(puzzle, opts, record = true) {
    const o = { ac3: false, bt: true, fc: false, mrv: false, mac: false, ...opts };
    const steps = [], nodes = [{ id: 0, parent: null, cell: null, value: null, depth: 0, step: 0, end: null, status: 'open' }];
    const m = [0, 0, 0, 0];
    let n = 0, cur = 0, outcome = null;
    const push = (type, D, A, extra) => {
        if (n >= MAX_STEPS) throw STOP;
        n++;
        if (record) steps.push({ type, D: D.slice(), A, m: m.slice(), node: cur, ...extra });
    };
    const end = (node, status) => { node.status = status; node.end = n; };

    function ac3(D, A, queue) {
        push('ac3-start', D, A, { n: queue.length });
        while (queue.length) {
            const [i, j] = queue.shift();
            m[2]++;
            push('arc', D, A, { i, j, q: queue.length });
            let revised = false;
            for (const v of valuesOf(D[i])) {
                if (D[j] & ~bit(v)) continue;          // some value of Xj differs from v: v has support
                m[3]++;
                push('prune', D, A, { i, j, v });
                D[i] &= ~bit(v);
                revised = true;
            }
            if (!revised) continue;
            if (!D[i]) { push('wipeout', D, A, { i, by: 'ac3' }); return false; }
            for (const k of PEERS[i]) if (k !== j) queue.push([k, i]);
        }
        push('ac3-done', D, A, {});
        return true;
    }

    function select(D, A) {
        let best = -1, size = 5;
        for (let i = 0; i < 16; i++) {
            if (A & (1 << i)) continue;
            if (!o.mrv) return i;
            const legal = count(D[i] & ~usedByPeers(D, A, i));
            if (legal < size) { best = i; size = legal; }
        }
        return best;
    }

    function search(D, A, depth) {
        if (A === FULL) {
            push('solved', D, A, {});
            for (let k = cur; k !== null; k = nodes[k].parent) end(nodes[k], 'solved');
            return true;
        }
        const i = select(D, A), parent = cur;
        for (const v of valuesOf(D[i])) {
            m[0]++;
            const node = { id: nodes.length, parent, cell: i, value: v, depth, step: n, end: null, status: 'open' };
            nodes.push(node);
            cur = node.id;
            const D2 = D.slice(), A2 = A | (1 << i);
            D2[i] = bit(v);
            const peers = PEERS[i].filter(j => (A & (1 << j)) && D[j] === bit(v));
            if (peers.length) {
                m[1]++;
                push('conflict', D2, A2, { i, v, peers });
                end(node, 'conflict');
                cur = parent;
                continue;
            }
            push('try', D2, A2, { i, v });
            let ok = true;
            if (o.mac) ok = ac3(D2, A2, PEERS[i].filter(k => !(A2 & (1 << k))).map(k => [k, i]));
            else if (o.fc) {
                for (const k of PEERS[i]) {
                    if ((A2 & (1 << k)) || !(D2[k] & bit(v))) continue;
                    m[3]++;
                    push('fc-prune', D2, A2, { i: k, j: i, v });
                    D2[k] &= ~bit(v);
                    if (!D2[k]) { push('wipeout', D2, A2, { i: k, by: 'fc' }); ok = false; break; }
                }
            }
            if (ok && search(D2, A2, depth + 1)) return true;
            m[1]++;
            end(node, 'failed');
            cur = parent;
            push('backtrack', D, A, { i, v });
        }
        return false;
    }

    const D = Array(16).fill(15);
    let A = 0;
    for (let i = 0; i < 16; i++) if (puzzle[i] !== '.') { D[i] = bit(+puzzle[i]); A |= 1 << i; }
    try {
        push('init', D, A, {});
        const bad = clashes(puzzle);
        if (bad.length) { push('clash', D, A, { cells: bad }); outcome = 'clash'; }
        else if (o.ac3 && !ac3(D, A, ALL_ARCS.map(a => a.slice()))) outcome = 'unsolvable';
        else if (!o.bt) {
            if (D.every(x => count(x) === 1)) { push('solved', D, FULL, {}); outcome = 'solved'; }
            else { push('stuck', D, A, { open: D.filter(x => count(x) > 1).length }); outcome = 'stuck'; }
        } else outcome = search(D, A, 1) ? 'solved' : 'unsolvable';
        if (outcome === 'unsolvable') push('unsolvable', D, A, {});
        if (outcome === 'solved') nodes[0].status = 'solved';
    } catch (e) {
        if (e !== STOP) throw e;
        outcome = 'limit';
        if (record) steps.push({ ...steps[steps.length - 1], type: 'limit' });
        n++;
    }
    return { steps, nodes, outcome, count: n, metrics: m.slice() };
}

/** Is a full grid (string of 16 digits) a valid shidoku agreeing with the puzzle? */
export function isSolution(grid, puzzle) {
    if (!/^[1-4]{16}$/.test(grid)) return false;
    for (let i = 0; i < 16; i++) {
        if (puzzle[i] !== '.' && puzzle[i] !== grid[i]) return false;
        if (PEERS[i].some(j => grid[j] === grid[i])) return false;
    }
    return true;
}
export const gridOf = D => D.map(x => (count(x) === 1 ? String(valuesOf(x)[0]) : '.')).join('');

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    preset: 'easy',          // easy, medium, hard, blank; custom once a clue is changed
    puzzle: PUZZLES.easy,    // 16 characters, '.' for an empty cell
    ac3: false,              // run AC-3 before searching
    bt: true,                // backtracking search
    fc: false,               // forward checking after each assignment
    mrv: false,              // pick the variable with the fewest legal values
    mac: false,              // AC-3 after each assignment (replaces forward checking)
    step: 0,                 // the step shown; null: the finished run
};

/** The old page saved nothing in its address. */
export const LEGACY_PARAMS = {};
export const DROP_PARAMS = [];

/** v0 never wrote a ?state=. */
export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    let p = typeof out.puzzle === 'string' ? out.puzzle.replace(/0/g, '.') : '';
    if (!/^[.1-4]{16}$/.test(p)) p = PUZZLES[out.preset] || D.puzzle;
    out.puzzle = p;
    out.preset = PUZZLES[out.preset] === p ? out.preset : Object.keys(PUZZLES).find(k => PUZZLES[k] === p) || 'custom';
    for (const k of ['ac3', 'bt', 'fc', 'mrv', 'mac']) out[k] = typeof out[k] === 'boolean' ? out[k] : D[k];
    if (!out.bt && !out.ac3) out.bt = true;         // something has to run
    const t = Number(out.step);
    out.step = out.step === null ? null : out.step === undefined || out.step === '' || typeof out.step === 'boolean' || !Number.isFinite(t) ? D.step : Math.max(0, Math.min(MAX_STEPS, Math.round(t)));
    return out;
}

/** Set or clear one clue (v 0 clears). */
export function withClue(puzzle, i, v) { return puzzle.slice(0, i) + (v ? String(v) : '.') + puzzle.slice(i + 1); }

const optsOf = s => ({ ac3: s.ac3, bt: s.bt, fc: s.fc, mrv: s.mrv, mac: s.mac });

/** A node's status as seen at step t. */
export function statusAt(node, t) { return node.end !== null && node.end <= t ? node.status : 'open'; }

let cache = { key: null, value: null };
export function derive(s) {
    const key = JSON.stringify([s.puzzle, optsOf(s)]);
    if (cache.key !== key) {
        const run = solve(s.puzzle, optsOf(s));
        const compare = CONFIGS.map(c => { const r = solve(s.puzzle, c, false); return { ...c, outcome: r.outcome, steps: r.count, metrics: r.metrics }; });
        cache = { key, value: { run, compare, clashes: clashes(s.puzzle), clues: [...s.puzzle].filter(c => c !== '.').length } };
    }
    const v = cache.value, n = v.run.steps.length, t = s.step === null || s.step >= n ? n - 1 : s.step;
    return { ...v, steps: n, t, at: v.run.steps[t], finished: t === n - 1 };
}
