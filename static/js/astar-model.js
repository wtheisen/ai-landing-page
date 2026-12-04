/**
 * A*, Dijkstra, BFS and DFS for the astar page, on a grid (the old page's maps) or a directed graph (its samples), run
 * whole and kept as one step per expansion so a link or a mirror lands on the same step. Pure: tested in
 * tests/astar-model.test.cjs and tests/astar-saved-states.test.cjs.
 *
 * Like the old page: the frontier is kept sorted by f (stable, so equal f keeps arrival order unless the tie-break
 * says otherwise), a node is expanded once (a closed node is never reopened), and the goal test is on expansion.
 * A grid diagonal costs √2 and may not cut a wall's corner. Graph edges are directed.
 */

export const W = 20, H = 15;
export const MAPS = {
    easy: { label: 'Easy', walls: [[5, 3], [5, 4], [5, 5], [5, 6], [5, 7], [5, 8], [5, 9], [5, 10], [5, 11]], start: [2, 7], goal: [17, 7] },
    medium: { label: 'Medium', walls: [[4, 2], [4, 3], [4, 4], [4, 5], [4, 6], [8, 8], [8, 9], [8, 10], [8, 11], [8, 12], [12, 3], [12, 4], [12, 5], [12, 6], [12, 7],
        [15, 7], [15, 8], [15, 9], [15, 10], [15, 11]], start: [1, 7], goal: [18, 7] },
    hard: { label: 'Hard', walls: [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(y => [3, y]), ...[4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(y => [7, y]),
        ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(y => [11, y]), ...[5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(y => [15, y])], start: [1, 7], goal: [18, 7] },
    maze: { label: 'Maze', walls: [
        ...[0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(y => [2, y]), ...[1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13].map(y => [4, y]),
        ...[0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14].map(y => [6, y]), ...[1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13].map(y => [8, y]),
        ...[0, 1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14].map(y => [10, y]), ...[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13].map(y => [12, y]),
        ...[0, 1, 2, 3, 5, 6, 7, 8, 9, 11, 12, 13, 14].map(y => [14, y]), ...[1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13].map(y => [16, y])], start: [0, 7], goal: [19, 7] },
    nosolution: { label: 'No solution', walls: Array.from({ length: 15 }, (_, y) => [14, y]), start: [2, 7], goal: [17, 7] },
    custom: { label: 'Custom (draw)', walls: [], start: [2, 7], goal: [17, 7] },
};
export const GRAPHS = {
    simple: { label: 'Simple', start: 'St', goal: 'Gl',
        nodes: [['St', 200, 50, 7], ['A', 100, 180, 6], ['B', 300, 180, 4], ['C', 300, 320, 2], ['Gl', 100, 320, 0]],
        edges: [['St', 'A', 1], ['St', 'B', 4], ['A', 'B', 2], ['A', 'C', 5], ['A', 'Gl', 12], ['B', 'C', 2], ['C', 'Gl', 3]] },
    trap: { label: 'Trap', start: 'St', goal: 'Gl',
        nodes: [['St', 280, 200, 8], ['A', 380, 200, 3], ['B', 180, 280, 9], ['C', 180, 120, 9], ['D', 100, 200, 10], ['E', 40, 280, 11],
            ['F', 40, 120, 11], ['G', 100, 360, 12], ['H', 280, 40, 12], ['Gl', 480, 200, 0]],
        edges: [['St', 'A', 5], ['A', 'Gl', 5], ['St', 'B', 1], ['St', 'C', 1], ['B', 'D', 1], ['C', 'D', 1], ['D', 'E', 1], ['D', 'F', 1], ['D', 'B', 1],
            ['D', 'C', 1], ['E', 'F', 1], ['F', 'C', 1], ['E', 'B', 1], ['E', 'G', 1], ['F', 'H', 1]] },
    custom: { label: 'Custom (build)', start: null, goal: null, nodes: [], edges: [] },
};
export const ALGOS = { astar: 'A*', dijkstra: 'Dijkstra (h = 0)', bfs: 'Breadth-first (BFS)', dfs: 'Depth-first (DFS)' };
export const HEURISTICS = { manhattan: 'Manhattan', euclidean: 'Euclidean', chebyshev: 'Chebyshev' };
export const TIES = { none: 'None (arrival order)', highg: 'Higher g first', lowg: 'Lower g first' };
export const MAX_NODES = 26, MAX_COST = 99;

const HF = {
    manhattan: (dx, dy) => dx + dy,
    euclidean: (dx, dy) => Math.sqrt(dx * dx + dy * dy),
    chebyshev: (dx, dy) => Math.max(dx, dy),
};
const r4 = v => Math.round(v * 1e4) / 1e4;

// ---- problems: { ids, neighbors(id) → [{ id, cost }], h0(id) (the heuristic before any weight), start, goal } ----

export function gridProblem({ walls, start, goal, moves, heur }) {
    const wall = new Set(walls.map(([x, y]) => x + ',' + y)), ok = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !wall.has(x + ',' + y);
    const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    if (moves === 'free') dirs.push([1, -1], [1, 1], [-1, 1], [-1, -1]);
    const [gx, gy] = goal, f = HF[heur] || HF.manhattan;
    return {
        kind: 'grid', start: start.join(','), goal: goal.join(','), wall,
        neighbors(id) {
            const [x, y] = id.split(',').map(Number), out = [];
            for (const [dx, dy] of dirs) {
                const nx = x + dx, ny = y + dy;
                if (!ok(nx, ny)) continue;
                if (dx && dy && (!ok(x + dx, y) || !ok(x, y + dy))) continue;   // no cutting a wall's corner
                out.push({ id: nx + ',' + ny, cost: dx && dy ? Math.SQRT2 : 1 });
            }
            return out;
        },
        h0(id) { const [x, y] = id.split(',').map(Number); return f(Math.abs(x - gx), Math.abs(y - gy)); },
    };
}

export function graphProblem(net) {
    const adj = new Map(net.nodes.map(([id]) => [id, []])), hs = new Map(net.nodes.map(([id, , , h]) => [id, h]));
    for (const [a, b, c] of net.edges) if (adj.has(a) && adj.has(b)) adj.get(a).push({ id: b, cost: c });
    return { kind: 'graph', start: net.start, goal: net.goal, neighbors: id => adj.get(id) || [], h0: id => hs.get(id) || 0 };
}

/**
 * Run a search. steps[t] = { current, g, h, f, frontier: [{ id, g, h, f }] (in the order it will be taken), added, improved }:
 * the state just after expanding current. Returns { steps, order (expansion order), parent, gs, found, path, cost, discovered }.
 */
export function search(P, { algo = 'astar', tie = 'highg', weight = 1 } = {}) {
    const steps = [], order = [], parent = new Map(), gs = new Map(), closed = new Set();
    const out = (found, path, cost) => ({ steps, order, parent, gs, found, path, cost, discovered: gs.size });
    if (!P.start || !P.goal) return out(false, null, null);
    const hOf = id => (algo === 'astar' ? r4(P.h0(id) * weight) : 0);
    const node = (id, g) => { const h = hOf(id); return { id, g: r4(g), h, f: r4(g + h) }; };
    let list = [node(P.start, 0)];
    gs.set(P.start, 0);
    const pathTo = id => { const p = [id]; while (parent.has(p[0])) p.unshift(parent.get(p[0])); return p; };
    const cmp = (a, b) => (a.f - b.f) || (tie === 'highg' ? b.g - a.g : tie === 'lowg' ? a.g - b.g : 0);

    while (list.length) {
        // take: the lowest f (A*, Dijkstra), the oldest (BFS) or the newest (DFS)
        const cur = algo === 'dfs' ? list.pop() : list.shift();
        if (closed.has(cur.id)) continue;   // DFS can stack a node twice
        closed.add(cur.id); order.push(cur.id);
        if (algo === 'dfs' && cur.from !== undefined) { if (cur.from !== null) parent.set(cur.id, cur.from); gs.set(cur.id, cur.g); }
        const added = [], improved = [];
        const done = cur.id === P.goal;
        if (!done) {
            const nbrs = P.neighbors(cur.id);
            for (const { id, cost } of algo === 'dfs' ? nbrs.slice().reverse() : nbrs) {
                if (closed.has(id)) continue;
                const g = r4(cur.g + cost), old = gs.get(id);
                if (algo === 'dfs') { list.push({ ...node(id, g), from: cur.id }); if (old === undefined) { gs.set(id, g); added.push(id); } continue; }
                if (algo === 'bfs') { if (old === undefined) { gs.set(id, g); parent.set(id, cur.id); list.push(node(id, g)); added.push(id); } continue; }
                if (old !== undefined && g >= old) continue;
                gs.set(id, g); parent.set(id, cur.id);
                const n = node(id, g), at = list.findIndex(x => x.id === id);
                if (at >= 0) { list[at] = n; improved.push(id); } else { list.push(n); added.push(id); }
            }
            if (algo === 'astar' || algo === 'dijkstra') list.sort(cmp);   // stable: ties keep their order
        }
        const frontier = (algo === 'dfs' ? dedupeStack(list, closed) : list).map(({ id, g, h, f }) => ({ id, g, h, f }));
        steps.push({ current: cur.id, g: cur.g, h: cur.h, f: cur.f, frontier, added, improved });
        if (done) { const path = pathTo(cur.id); return out(true, path, cur.g); }
    }
    return out(false, null, null);
}

/** DFS's frontier as it will be taken: the stack from the top, each node once, none already expanded. */
function dedupeStack(stack, closed) {
    const seen = new Set(), out = [];
    for (let i = stack.length - 1; i >= 0; i--) { const n = stack[i]; if (closed.has(n.id) || seen.has(n.id)) continue; seen.add(n.id); out.push(n); }
    return out;
}

/** The true cost from every node to the goal (Dijkstra on the reversed edges), for checking a graph's heuristic. */
export function costsToGoal(net) {
    const dist = new Map(net.nodes.map(([id]) => [id, Infinity]));
    if (!net.goal || !dist.has(net.goal)) return dist;
    dist.set(net.goal, 0);
    const todo = new Set(dist.keys());
    while (todo.size) {
        let u = null;
        for (const id of todo) if (u === null || dist.get(id) < dist.get(u)) u = id;
        todo.delete(u);
        if (dist.get(u) === Infinity) break;
        for (const [a, b, c] of net.edges) if (b === u && todo.has(a) && dist.get(u) + c < dist.get(a)) dist.set(a, dist.get(u) + c);
    }
    return dist;
}

/** Per node: admissible (h ≤ the true cost to the goal) and consistent (h ≤ cost + h of every successor), with reasons. */
export function heuristicQuality(net) {
    const best = costsToGoal(net), hs = new Map(net.nodes.map(([id, , , h]) => [id, h])), out = new Map();
    for (const [id, , , h] of net.nodes) {
        const reasons = [], t = best.get(id);
        const admissible = !(t !== Infinity && h > t);
        if (!admissible) reasons.push(`h(${id}) = ${h} > ${t}, the cheapest cost to the goal`);
        let consistent = true;
        for (const [a, b, c] of net.edges) if (a === id && hs.has(b) && h > c + hs.get(b)) { consistent = false; reasons.push(`h(${id}) = ${h} > ${c} + h(${b}) = ${c + hs.get(b)}`); }
        out.set(id, { admissible, consistent, best: t, reasons });
    }
    return out;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    mode: 'grid',
    map: 'easy', walls: null, start: null, goal: null,    // walls / start / goal: [x, y] lists once drawn (map 'custom')
    graph: 'simple', net: null,                           // net: { nodes: [[id, x, y, h]], edges: [[from, to, cost]], start, goal } once edited
    algo: 'astar', heur: 'manhattan', moves: 'grid', tie: 'highg', weight: 1,
    values: false,                                        // f, g and h written in the cells
    step: null,                                           // the step shown; null: the finished search
};

/** The old page's URLStateManager params (control ids less -select). Its drawn walls and graphs were never saved. */
export const LEGACY_PARAMS = { 'sample-select': 'map', sample: 'map', 'heuristic-select': 'algo', heuristic: 'algo', 'movement-mode': 'moves',
    movement: 'moves', 'tiebreaker-select': 'tie', tiebreaker: 'tie', 'heuristic-weight': 'weight', 'show-values': 'values' };
export const DROP_PARAMS = ['speed', 'speed-slider'];

/** v0 never saved a ?state=: the page had no state functions. Its params are mapped by LEGACY_PARAMS (and normalize). */
export function migrateState(s) { return s; }

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, lo, hi, d) => { const x = Number(v); return v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(x) ? d : clamp(x, lo, hi); };
const bool = (v, d) => (v === undefined || v === null ? d : v !== false && v !== 'false' && v !== 0 && v !== '0');
const cell = p => Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] < W && p[1] < H;
const ID = /^[A-Za-z0-9]{1,3}$/;

function cleanNet(net) {
    if (!net || typeof net !== 'object' || !Array.isArray(net.nodes) || !Array.isArray(net.edges)) return null;
    const nodes = [], ids = new Set();
    for (const n of net.nodes.slice(0, MAX_NODES)) {
        if (!Array.isArray(n) || !ID.test(n[0]) || ids.has(n[0]) || !Number.isFinite(n[1]) || !Number.isFinite(n[2])) continue;
        ids.add(n[0]); nodes.push([n[0], Math.round(clamp(n[1], 0, 600)), Math.round(clamp(n[2], 0, 450)), r4(num(n[3], 0, MAX_COST, 0))]);
    }
    const seen = new Set(), edges = [];
    for (const e of net.edges) {
        if (!Array.isArray(e) || !ids.has(e[0]) || !ids.has(e[1]) || e[0] === e[1] || seen.has(e[0] + '>' + e[1])) continue;
        seen.add(e[0] + '>' + e[1]); edges.push([e[0], e[1], r4(num(e[2], 0.1, MAX_COST, 1))]);
    }
    return { nodes, edges, start: ids.has(net.start) ? net.start : null, goal: ids.has(net.goal) ? net.goal : null };
}

export const netOf = s => s.net || (({ nodes, edges, start, goal }) => ({ nodes, edges, start, goal }))(GRAPHS[s.graph]);
export const gridOf = s => ({ walls: s.walls || MAPS[s.map].walls, start: s.start || MAPS[s.map].start, goal: s.goal || MAPS[s.map].goal });

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    // the old sample select held the graphs too ('graph-simple'); its algorithm select held the heuristics
    if (typeof out.map === 'string' && out.map.startsWith('graph-')) { out.mode = 'graph'; out.graph = out.map.slice(6); out.map = D.map; }
    if (HEURISTICS[out.algo]) { out.heur = out.algo; out.algo = 'astar'; }
    out.mode = out.mode === 'graph' ? 'graph' : 'grid';
    out.map = MAPS[out.map] ? out.map : D.map;
    out.walls = Array.isArray(out.walls) ? [...new Map(out.walls.filter(cell).map(p => [p.join(','), p])).values()].slice(0, W * H) : null;
    out.start = cell(out.start) ? out.start.slice() : null;
    out.goal = cell(out.goal) ? out.goal.slice() : null;
    if (out.map !== 'custom') { out.walls = null; out.start = null; out.goal = null; }
    else if (out.walls) {   // start and goal stay off the walls
        const g = gridOf(out), busy = new Set([g.start.join(','), g.goal.join(',')]);
        out.walls = out.walls.filter(p => !busy.has(p.join(',')));
    }
    out.graph = GRAPHS[out.graph] ? out.graph : D.graph;
    out.net = cleanNet(out.net);
    if (out.net && out.graph !== 'custom') out.net = null;
    out.algo = ALGOS[out.algo] ? out.algo : D.algo;
    out.heur = HEURISTICS[out.heur] ? out.heur : D.heur;
    out.moves = out.moves === 'free' ? 'free' : 'grid';
    out.tie = TIES[out.tie] ? out.tie : D.tie;
    out.weight = Math.round(num(out.weight, 1, 3, D.weight) * 10) / 10;
    out.values = bool(out.values, D.values);
    out.step = out.step === null || out.step === undefined || out.step === '' ? null : Math.max(0, Math.round(num(out.step, 0, 1e5, 0)));
    return out;
}

export const problemOf = s => (s.mode === 'graph' ? graphProblem(netOf(s)) : gridProblem({ ...gridOf(s), moves: s.moves, heur: s.heur }));
const optsOf = s => ({ algo: s.algo, tie: s.tie, weight: s.weight });

let cache = { key: null, value: null };
/** Everything the views draw from one state. The search and the comparison are cached by what they depend on. */
export function derive(s) {
    const key = JSON.stringify([s.mode, s.mode === 'graph' ? netOf(s) : [gridOf(s), s.moves, s.heur], s.algo, s.tie, s.weight]);
    if (cache.key !== key) {
        const P = problemOf(s), run = search(P, optsOf(s));
        const compare = [...Object.keys(HEURISTICS).map(heur => ({ algo: 'astar', heur })), { algo: 'dijkstra' }, { algo: 'bfs' }, { algo: 'dfs' }]
            .filter(c => s.mode === 'grid' || c.heur !== 'euclidean' && c.heur !== 'chebyshev')
            .map(c => { const r = search(s.mode === 'graph' ? P : problemOf({ ...s, heur: c.heur || s.heur }), { ...optsOf(s), algo: c.algo });
                return { ...c, expanded: r.order.length, discovered: r.discovered, found: r.found, length: r.path ? r.path.length : null, cost: r.cost }; });
        const optimal = compare.find(c => c.algo === 'dijkstra').cost;
        cache = { key, value: { P, run, compare, optimal, quality: s.mode === 'graph' ? heuristicQuality(netOf(s)) : null } };
    }
    const v = cache.value, n = v.run.steps.length, t = s.step === null || s.step >= n ? null : s.step;
    const at = t === null ? v.run.steps[n - 1] || null : v.run.steps[t];
    const closed = new Set(v.run.order.slice(0, t === null ? n : t + 1));
    return {
        ...v, steps: n, t, at, closed, frontier: at ? at.frontier : [],
        finished: t === null || t === n - 1, path: (t === null || t === n - 1) && v.run.found ? v.run.path : null,
        grid: s.mode === 'grid' ? gridOf(s) : null, net: s.mode === 'graph' ? netOf(s) : null,
    };
}
