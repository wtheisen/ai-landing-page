/**
 * Minimax and alpha-beta for the minimax page: tic-tac-toe (the old page's positions and heuristic) and Nim, searched
 * live to a depth limit, with the search recorded wherever the tree is open so the page can draw it. Pure: tested in
 * tests/minimax-model.test.cjs and tests/minimax-saved-states.test.cjs.
 *
 * Scores are from MAX's side. In tic-tac-toe MAX is X; in Nim MAX is the player to move at the root, and whoever takes
 * the last object wins. A finished game scores ±(win + 10 − ply), so a quicker win scores higher (the old page's
 * pre-computed trees used the same rule); a position at the depth limit gets the heuristic (Nim's is 0: no guess).
 * Ties keep the first move searched.
 */
import { rng } from './lib/datasets.js';

export const GAMES = { ttt: 'Tic-tac-toe', nim: 'Nim' };
export const POSITIONS = {
    empty: { label: 'Empty board', board: '.........' },
    early: { label: 'Early game', board: 'X...O....' },
    mid: { label: 'Mid game', board: 'X.O.X.O..' },
    'near-win': { label: 'Near win', board: 'XX.OO....' },
    forced: { label: 'Forced win', board: 'X...XO.O.' },
    late: { label: 'Late game', board: 'XOX.O.OX.' },
};
export const PILES = ['1,2,3', '3,4,5', '1,3,5,7', '2,2'];
export const ORDERS = { default: 'Left to right', center: 'Centre, then corners', best: 'Best first (heuristic)', worst: 'Worst first (heuristic)', random: 'Random' };
export const NIM_ORDERS = { default: 'Take fewest first', most: 'Take most first', random: 'Random' };
export const MAX_NODES = 2000000;
export const MAX_PILE = 9;

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const CENTER_FIRST = [4, 0, 2, 6, 8, 1, 3, 5, 7];
const CORNERS = [0, 2, 6, 8];

// ---- tic-tac-toe: a board is 9 cells, 0 empty, 1 X, 2 O ----

export const parseBoard = str => [...str].map(c => (c === 'X' ? 1 : c === 'O' ? 2 : 0));
export const boardString = b => b.map(c => (c === 1 ? 'X' : c === 2 ? 'O' : '.')).join('');
export const toMove = b => (b.filter(c => c === 1).length > b.filter(c => c === 2).length ? 2 : 1);

export function winner(b) {
    for (const [p, q, r] of LINES) if (b[p] && b[p] === b[q] && b[p] === b[r]) return b[p];
    return 0;
}

/** The old page's heuristic, from X's side: two in a line with the third empty, one with two empty, centre, corners. */
export function heuristic(b, w) {
    let h = 0;
    for (const line of LINES) {
        let x = 0, o = 0;
        for (const i of line) { if (b[i] === 1) x++; else if (b[i] === 2) o++; }
        if (!o) h += x === 2 ? w.two : x === 1 ? w.one : 0;
        if (!x) h -= o === 2 ? w.two : o === 1 ? w.one : 0;
    }
    if (b[4] === 1) h += w.center; else if (b[4] === 2) h -= w.center;
    for (const i of CORNERS) { if (b[i] === 1) h += w.corner; else if (b[i] === 2) h -= w.corner; }
    return h;
}

// ---- the two games behind one interface; a move is a token (a cell, or "pile-take") ----

function hashPath(path) { let h = 2166136261; for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619); return h >>> 0; }
function shuffle(list, seed, path) { const R = rng((seed * 7919 + hashPath(path)) >>> 0), a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

const TTT = {
    start: cfg => parseBoard(cfg.board),
    maxMoves: st => (winner(st) ? [] : st.map((c, i) => i).filter(i => !st[i])),
    over(st) { const w = winner(st); return w ? w : st.includes(0) ? 0 : 3; },   // 1 X won, 2 O won, 3 draw
    play(st, m, p) { st[+m] = p; },
    undo(st, m) { st[+m] = 0; },
    moves(st, p, cfg, path) {
        const free = this.maxMoves(st);
        if (cfg.order === 'center') return CENTER_FIRST.filter(i => !st[i]).map(String);
        if (cfg.order === 'random') return shuffle(free, cfg.orderSeed, path).map(String);
        if (cfg.order === 'best' || cfg.order === 'worst') {
            const sign = (p === 1 ? 1 : -1) * (cfg.order === 'best' ? 1 : -1);
            return free.map(i => { st[i] = p; const v = heuristic(st, cfg.weights); st[i] = 0; return { i, v }; })
                .sort((a, b) => sign * (b.v - a.v) || a.i - b.i).map(x => String(x.i));
        }
        return free.map(String);
    },
    snapshot: st => boardString(st),
};

const NIM = {
    start: cfg => cfg.piles.slice(),
    over: st => (st.some(n => n > 0) ? 0 : 4),   // 4: no objects left; the player to move has lost
    play(st, m) { const [i, k] = m.split('-').map(Number); st[i] -= k; },
    undo(st, m) { const [i, k] = m.split('-').map(Number); st[i] += k; },
    moves(st, p, cfg, path) {
        const out = [];
        st.forEach((n, i) => { for (let k = 1; k <= n; k++) out.push({ i, k }); });
        if (cfg.nimOrder === 'most') out.sort((a, b) => b.k - a.k || a.i - b.i);
        const tokens = out.map(m => `${m.i}-${m.k}`);
        return cfg.nimOrder === 'random' ? shuffle(tokens, cfg.orderSeed, path) : tokens;
    },
    snapshot: st => st.join(','),
};

export const gameOf = cfg => (cfg.game === 'nim' ? NIM : TTT);

/** Who is MAX: X in tic-tac-toe; in Nim, the player to move at the root. p is 1 or 2 (the player to move). */
const rootPlayer = cfg => (cfg.game === 'nim' ? 1 : toMove(parseBoard(cfg.board)));
const isMax = (cfg, p) => (cfg.game === 'nim' ? p === 1 : p === 1);

/** A finished game's score from MAX's side, or null if it isn't over. */
function finalScore(cfg, over, p, ply) {
    if (!over) return null;
    const big = cfg.weights.win + 10 - ply;
    if (over === 3) return 0;
    if (over === 4) return isMax(cfg, p) ? -big : big;   // Nim: the player to move has nothing left to take
    return over === 1 ? big : -big;
}

class TooBig extends Error {}

/**
 * Search from the root. The root and every child of an open node (its path in `open`) are recorded:
 * { path, move, ply, max, state, terminal, limit, value, h, a0, b0 (α and β on entry), lo, hi (what the search proved:
 *   the true value is in [lo, hi]), bound ('exact', 'lower' (≥ lo), 'upper' (≤ hi) or 'range'),
 *   moves (how many it has), searched, cut ('alpha' | 'beta' | null), best (index of the best child),
 *   size (nodes searched in its subtree), children (recorded, if open), pruned (never searched) }.
 * Returns { root, nodes, leaves, alphaCuts, betaCuts, skipped, tooBig }.
 */
export function search(cfg, open = new Set([''])) {
    const G = gameOf(cfg), st = G.start(cfg), stats = { nodes: 0, leaves: 0, alphaCuts: 0, betaCuts: 0, skipped: 0 };
    const blank = (path, move, ply, max, p) => ({ path, move, ply, max, state: G.snapshot(st), terminal: G.over(st) > 0, limit: false,
        value: null, h: null, a0: null, b0: null, lo: null, hi: null, bound: null, moves: G.over(st) ? 0 : G.moves(st, p, cfg, path).length,
        searched: 0, cut: null, best: -1, size: 0, children: null, pruned: false });

    // what the search proved about the node just returned: its true value lies in [lo, hi]
    let lo = 0, hi = 0;
    // out: the list to record this node in (its parent's children), or null when it isn't drawn
    function visit(p, ply, alpha, beta, path, move, out) {
        if (++stats.nodes > MAX_NODES) throw new TooBig();
        const max = isMax(cfg, p), fin = finalScore(cfg, G.over(st), p, ply), before = stats.nodes;
        const node = out ? { ...blank(path, move, ply, max, p), a0: alpha, b0: beta, terminal: fin !== null } : null;
        let value;
        let nlo, nhi;
        if (fin !== null) { stats.leaves++; value = nlo = nhi = fin; if (node) node.moves = 0; }
        else if (ply >= cfg.depth) {
            stats.leaves++;
            value = nlo = nhi = cfg.game === 'nim' ? 0 : heuristic(st, cfg.weights);
            if (node) { node.limit = true; node.h = value; }
        } else {
            const moves = G.moves(st, p, cfg, path), kids = node && open.has(path) ? [] : null;
            value = nlo = nhi = max ? -Infinity : Infinity;
            let best = -1, i = 0;
            while (i < moves.length) {
                const m = moves[i], cp = path ? path + '.' + m : m;
                G.play(st, m, p);
                const v = visit(3 - p, ply + 1, alpha, beta, cp, m, kids);
                G.undo(st, m);
                if (max) { nlo = Math.max(nlo, lo); nhi = Math.max(nhi, hi); } else { nlo = Math.min(nlo, lo); nhi = Math.min(nhi, hi); }
                if (max ? v > value : v < value) { value = v; best = i; }
                i++;
                if (!cfg.alphabeta) continue;
                if (max) { if (value >= beta) { stats.betaCuts++; if (node) node.cut = 'beta'; break; } alpha = Math.max(alpha, value); }
                else { if (value <= alpha) { stats.alphaCuts++; if (node) node.cut = 'alpha'; break; } beta = Math.min(beta, value); }
            }
            stats.skipped += moves.length - i;
            if (i < moves.length) { if (max) nhi = Infinity; else nlo = -Infinity; }   // a skipped move could have been better
            if (node) {
                Object.assign(node, { searched: i, best, children: kids });
                if (kids) for (let j = i; j < moves.length; j++) {
                    const m = moves[j];
                    G.play(st, m, p);
                    kids.push({ ...blank(path ? path + '.' + m : m, m, ply + 1, !max, 3 - p), pruned: true });
                    G.undo(st, m);
                }
            }
        }
        if (node) {
            node.value = value; node.size = stats.nodes - before + 1;
            Object.assign(node, { lo: nlo, hi: nhi, bound: nlo === nhi ? 'exact' : nhi === Infinity ? 'lower' : nlo === -Infinity ? 'upper' : 'range' });
            out.push(node);
        }
        lo = nlo; hi = nhi;
        return value;
    }

    const holder = [];
    try { visit(rootPlayer(cfg), 0, -Infinity, Infinity, '', null, holder); }
    catch (e) { if (e instanceof TooBig) return { root: null, ...stats, tooBig: true }; throw e; }
    return { root: holder[0], ...stats, tooBig: false };
}

/** Every recorded node by path. */
export function indexTree(root) {
    const map = new Map();
    (function walk(n) { if (!n) return; map.set(n.path, n); (n.children || []).forEach(walk); })(root);
    return map;
}

/** The best line through the recorded tree: the paths from the root, following each node's best child while it is drawn. */
export function bestLine(root) {
    const out = [];
    for (let n = root; n && !n.pruned; n = n.children && n.children[n.best]) out.push(n.path);
    return out;
}

/** The path of a node's best child (whether or not it is drawn), or null. */
export function bestChildPath(cfg, node) {
    if (!node || node.best < 0) return null;
    if (node.children) return node.children[node.best].path;
    const G = gameOf(cfg), st = G.start(cfg), p0 = rootPlayer(cfg);
    let p = p0;
    for (const m of node.path ? node.path.split('.') : []) { G.play(st, m, p); p = 3 - p; }
    const m = G.moves(st, p, cfg, node.path)[node.best];
    return node.path ? node.path + '.' + m : m;
}

/** The position after a path, as a board string or piles (for "Search from here"). */
export function stateAt(cfg, path) {
    const G = gameOf(cfg), st = G.start(cfg);
    let p = rootPlayer(cfg);
    for (const m of path ? path.split('.') : []) { G.play(st, m, p); p = 3 - p; }
    return cfg.game === 'nim' ? st.slice() : boardString(st);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    game: 'ttt', position: 'mid', board: null,         // board: the cells (X, O, .) when position is 'custom'
    piles: [3, 4, 5],                                  // Nim
    depth: 2, alphabeta: true, order: 'default', nimOrder: 'default', orderSeed: 1,
    win: 100, two: 10, one: 1, center: 3, corner: 2,   // the heuristic's weights (win scores a finished game too)
    open: [''],                                        // the expanded nodes, by path ('' is the root; moves joined by '.')
    sel: '',                                           // the selected node's path, or null
};

/** The old page's URLStateManager params (control ids less -select / -checkbox). Its depth was a span, never saved. */
export const LEGACY_PARAMS = {
    'position-preset': 'position', 'use-alphabeta': 'alphabeta', 'move-ordering': 'order', 'nim-preset': 'piles',
    'h-win': 'win', 'h-two-row': 'two', 'h-one-row': 'one', 'h-center': 'center', 'h-corner': 'corner',
};
export const DROP_PARAMS = ['tree-zoom-slider', 'tree-zoom'];

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS. */
export function migrateState(s) { return s; }

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : clamp(x, lo, hi); };
const bool = (v, d) => (v === undefined || v === null ? d : v !== false && v !== 'false' && v !== 0 && v !== '0');
const PATH = /^(\d|\d-\d)(\.(\d|\d-\d))*$/;
const validBoard = b => typeof b === 'string' && /^[XO.]{9}$/.test(b) && (() => { const x = b.split('X').length - 1, o = b.split('O').length - 1; return x === o || x === o + 1; })();

export const boardOf = s => (s.position === 'custom' ? s.board : POSITIONS[s.position].board);
export const configOf = s => ({ game: s.game, board: boardOf(s), piles: s.piles, depth: s.depth, alphabeta: s.alphabeta,
    order: s.order, nimOrder: s.nimOrder, orderSeed: s.orderSeed, weights: { win: s.win, two: s.two, one: s.one, center: s.center, corner: s.corner } });
/** The most plies there can be: the empty cells, or the objects left. At least 1. */
export const maxDepthOf = s => Math.max(1, s.game === 'nim' ? s.piles.reduce((a, b) => a + b, 0) : [...boardOf(s)].filter(c => c === '.').length);

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.game = GAMES[out.game] ? out.game : D.game;
    if (out.position === 'custom' && validBoard(out.board)) { /* keep */ }
    else { out.position = POSITIONS[out.position] ? out.position : D.position; out.board = null; }
    let piles = typeof out.piles === 'string' ? out.piles.split(',') : out.piles;
    piles = Array.isArray(piles) ? piles.map(Number) : null;
    out.piles = piles && piles.length >= 1 && piles.length <= 5 && piles.every(n => Number.isInteger(n) && n >= 0 && n <= MAX_PILE) ? piles : D.piles.slice();
    out.depth = Math.round(num(out.depth, 1, maxDepthOf(out), D.depth));
    out.alphabeta = bool(out.alphabeta, D.alphabeta);
    out.order = ORDERS[out.order] ? out.order : D.order;
    out.nimOrder = NIM_ORDERS[out.nimOrder] ? out.nimOrder : D.nimOrder;
    out.orderSeed = Math.round(num(out.orderSeed, 1, 1e9, D.orderSeed));
    out.win = Math.round(num(out.win, 0, 1000, D.win));
    for (const k of ['two', 'one', 'center', 'corner']) out[k] = Math.round(num(out[k], 0, 100, D[k]));
    out.open = Array.isArray(out.open) ? [...new Set(out.open.filter(p => p === '' || (typeof p === 'string' && PATH.test(p))))].slice(0, 400) : D.open.slice();
    out.sel = out.sel === null || out.sel === '' || (typeof out.sel === 'string' && PATH.test(out.sel)) ? out.sel : D.sel;
    return out;
}

let cache = { key: null, value: null };
/** Everything the views draw from one state. The search is cached (selecting a node doesn't search again). */
export function derive(s) {
    const cfg = configOf(s), key = JSON.stringify([cfg, s.open]);
    if (cache.key !== key) {
        const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
        const run = search(cfg, new Set(s.open));
        const ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
        // what plain minimax would have searched, for comparison
        const plain = cfg.alphabeta ? search({ ...cfg, alphabeta: false }, new Set()) : run;
        const index = indexTree(run.root);
        cache = { key, value: { cfg, run, ms, plain: plain.tooBig ? null : plain.nodes, index, line: run.root ? bestLine(run.root) : [] } };
    }
    const v = cache.value, sel = s.sel === null ? null : v.index.get(s.sel) || null;
    return { ...v, root: v.run.root, tooBig: v.run.tooBig, selected: sel, maxDepth: maxDepthOf(s), open: new Set(s.open), onLine: new Set(v.line) };
}
