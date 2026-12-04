/**
 * Grid-world reinforcement learning (no DOM): tabular Q-learning and SARSA with ε-greedy exploration.
 *
 * Rewards as on the old page: −1 a step (and for bumping a wall or the edge, which leaves the agent in place), +100 for
 * the goal, −100 for a pit; the goal and pits end the episode, as does the 500th step. Moves are deterministic.
 *
 * Training is seeded, so the same settings always give the same run: a saved state replays to the same Q-table. The run
 * is kept at checkpoints (every episode to 20, every 5 to 100, every 25 after), which the playback steps through.
 */
export const ENVS = {
    cliff: { label: 'Cliff walk (4×12)', map: ['............', '............', '............', 'SPPPPPPPPPPG'] },
    frozen: { label: 'Frozen lake (4×4)', map: ['S...', '.P.P', '...P', 'P..G'] },
    custom: { label: 'Maze (5×5)', map: ['S..#.', '.#...', '..P.#', '.#...', '...#G'] },
};
export const ENV_ORDER = ['cliff', 'frozen', 'custom'];
export const ALGOS = { qlearning: { label: 'Q-learning' }, sarsa: { label: 'SARSA' } };
export const ACTIONS = [[-1, 0], [0, 1], [1, 0], [0, -1]];   // up, right, down, left
export const ACTION_NAMES = ['up', 'right', 'down', 'left'];
export const ARROWS = ['↑', '→', '↓', '←'];
export const REWARD = { step: -1, goal: 100, pit: -100 };
export const MAX_STEPS = 500;
export const EPISODE_OPTIONS = [100, 200, 500, 1000];

export function rng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The world: rows, cols, cells ('.', '#', 'P', 'G', 'S'), start. */
export function world(env) {
    const map = ENVS[env].map, rows = map.length, cols = map[0].length;
    let start = [0, 0];
    map.forEach((row, r) => [...row].forEach((ch, c) => { if (ch === 'S') start = [r, c]; }));
    return { rows, cols, cell: (r, c) => map[r][c], start };
}
export const terminal = ch => ch === 'G' || ch === 'P';

/** One move: the next cell, the reward and whether the episode ends. Walls and edges leave the agent in place. */
export function move(w, [r, c], a) {
    const nr = r + ACTIONS[a][0], nc = c + ACTIONS[a][1];
    if (nr < 0 || nr >= w.rows || nc < 0 || nc >= w.cols || w.cell(nr, nc) === '#') return { next: [r, c], reward: REWARD.step, done: false };
    const ch = w.cell(nr, nc);
    return { next: [nr, nc], reward: ch === 'G' ? REWARD.goal : ch === 'P' ? REWARD.pit : REWARD.step, done: terminal(ch) };
}

/** The best action at a cell; ties broken at random (a fresh Q-table has only ties). */
export function greedy(q, rand) {
    const top = Math.max(...q), best = [];
    q.forEach((v, a) => { if (v === top) best.push(a); });
    return best.length === 1 ? best[0] : best[Math.floor(rand() * best.length)];
}
const choose = (q, eps, rand) => (rand() < eps ? Math.floor(rand() * 4) : greedy(q, rand));

/** Checkpoint episodes for E episodes: 0…20, then every 5 to 100, then every 25 to E. */
export function checkpoints(E) {
    const out = [];
    for (let e = 0; e <= Math.min(20, E); e++) out.push(e);
    for (let e = 25; e <= Math.min(100, E); e += 5) out.push(e);
    for (let e = 125; e <= E; e += 25) out.push(e);
    if (out[out.length - 1] !== E) out.push(E);
    return out;
}

/**
 * Train for E episodes. `watch` (optional [r, c]) records the last update of each action at that cell before each
 * checkpoint. Returns per-episode returns and lengths, and at each checkpoint the Q-table, that episode's path and the
 * watched updates.
 */
export function train({ env, algo, epsilon, alpha, gamma, episodes, seed }, watch = null) {
    const w = world(env), rand = rng(seed * 2654435761 + (algo === 'sarsa' ? 1 : 0));
    const Q = Array.from({ length: w.rows }, () => Array.from({ length: w.cols }, () => [0, 0, 0, 0]));
    const cps = checkpoints(episodes), cpSet = new Set(cps);
    const returns = [], lengths = [], snaps = new Map();
    const last = [null, null, null, null];
    const snap = (e, path) => snaps.set(e, { Q: Q.map(row => row.map(q => q.slice())), path, last: watch ? last.map(u => (u ? { ...u } : null)) : null });
    snap(0, []);
    for (let e = 1; e <= episodes; e++) {
        let s = w.start, a = choose(Q[s[0]][s[1]], epsilon, rand), G = 0, n = 0;
        const path = [s];
        for (; n < MAX_STEPS;) {
            if (algo === 'qlearning' && n > 0) a = choose(Q[s[0]][s[1]], epsilon, rand);
            const { next, reward, done } = move(w, s, a);
            n++; G += reward; path.push(next);
            let target, a2 = null;
            if (done) target = reward;
            else if (algo === 'sarsa') { a2 = choose(Q[next[0]][next[1]], epsilon, rand); target = reward + gamma * Q[next[0]][next[1]][a2]; }
            else target = reward + gamma * Math.max(...Q[next[0]][next[1]]);
            const old = Q[s[0]][s[1]][a];
            Q[s[0]][s[1]][a] = old + alpha * (target - old);
            if (watch && s[0] === watch[0] && s[1] === watch[1]) last[a] = { episode: e, reward, next, done, old, target, now: Q[s[0]][s[1]][a], a2 };
            s = next;
            if (done) break;
            if (algo === 'sarsa') a = a2;
        }
        returns.push(G); lengths.push(n);
        if (cpSet.has(e)) snap(e, path);
    }
    return { world: w, checkpoints: cps, returns, lengths, snaps };
}

/** The greedy policy's walk from the start (ties: the first best action), stopped at a terminal, a repeat or 100 moves. */
export function greedyPath(w, Q) {
    let s = w.start;
    const path = [s], seen = new Set([s.join()]);
    for (let i = 0; i < 100; i++) {
        const q = Q[s[0]][s[1]], top = Math.max(...q);
        if (q.every(v => v === top)) break;                 // nothing learned here yet
        const { next, done } = move(w, s, q.indexOf(top));
        path.push(next);
        if (done) return { path, end: w.cell(next[0], next[1]) };
        if (seen.has(next.join())) return { path, end: 'loop' };
        seen.add(next.join());
        s = next;
    }
    return { path, end: 'stuck' };
}

/** Mean of the last k values ending at index i (inclusive). */
export const trailing = (xs, i, k) => { let s = 0, n = 0; for (let j = Math.max(0, i - k + 1); j <= i; j++) { s += xs[j]; n++; } return n ? s / n : 0; };

const runs = new Map();
const keyOf = p => [p.env, p.algo, p.epsilon, p.alpha, p.gamma, p.episodes, p.seed].join('|');
export function run(p) {
    const k = keyOf(p);
    if (!runs.has(k)) { if (runs.size >= 8) runs.delete(runs.keys().next().value); runs.set(k, train(p)); }
    return runs.get(k);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { env: 'cliff', algo: 'qlearning', epsilon: 0.1, alpha: 0.1, gamma: 0.99, episodes: 500, frame: 0, seed: 1, q: false, policy: true, greedy: true, pick: null };

/**
 * The old page's params: base.njk's URLStateManager saved its selects, sliders and checkboxes by id: `env-select`,
 * `algo-select`, `epsilon-slider`, `lr-slider`, `gamma-slider`, `speed-slider` (animation; now the page's own
 * setting, not saved), `toggle-qvalues`, `toggle-policy`. The trained Q-table and the episode count were not saved
 * (the max-episodes stepper was a span); it opened untrained.
 */
export const LEGACY_PARAMS = { 'env-select': 'env', 'algo-select': 'algo', 'epsilon-slider': 'epsilon', 'lr-slider': 'alpha', 'gamma-slider': 'gamma', 'toggle-qvalues': 'q', 'toggle-policy': 'policy' };
export const DROP_PARAMS = ['speed-slider'];

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    const num = (v, lo, hi, d, step) => {
        if (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(+v)) return d;
        const x = Math.max(lo, Math.min(hi, +v));
        return Math.round(x / step) * step === 0 ? 0 : +(Math.round(x / step) * step).toFixed(4);
    };
    const bool = (v, d) => (v === 'false' ? false : v === 'true' ? true : v === undefined ? d : !!v);
    out.env = ENVS[s.env] ? s.env : D.env;
    out.algo = ALGOS[s.algo] ? s.algo : D.algo;
    out.epsilon = num(s.epsilon, 0, 1, D.epsilon, 0.01);
    out.alpha = num(s.alpha, 0.01, 1, D.alpha, 0.01);
    out.gamma = num(s.gamma, 0, 1, D.gamma, 0.01);
    out.episodes = EPISODE_OPTIONS.includes(+s.episodes) ? +s.episodes : D.episodes;
    const n = checkpoints(out.episodes).length;
    out.frame = s.frame === null ? null : num(s.frame, 0, n - 1, D.frame, 1);
    if (out.frame === n - 1) out.frame = null;              // the last checkpoint: training done
    out.seed = num(s.seed, 1, 1e6, D.seed, 1);
    out.q = bool(s.q, D.q);
    out.policy = bool(s.policy, D.policy);
    out.greedy = bool(s.greedy, D.greedy);
    const w = world(out.env);
    out.pick = Array.isArray(s.pick) && s.pick.length === 2 && Number.isInteger(s.pick[0]) && Number.isInteger(s.pick[1])
        && s.pick[0] >= 0 && s.pick[0] < w.rows && s.pick[1] >= 0 && s.pick[1] < w.cols ? [s.pick[0], s.pick[1]] : null;
    return out;
}

export const params = s => ({ env: s.env, algo: s.algo, epsilon: s.epsilon, alpha: s.alpha, gamma: s.gamma, episodes: s.episodes, seed: s.seed });
export const episodeOf = s => { const c = checkpoints(s.episodes); return s.frame === null ? c[c.length - 1] : c[s.frame]; };
/** The checkpoint frame nearest to an episode (null for the last). */
export function frameNear(s, e) {
    const c = checkpoints(s.episodes);
    let best = 0;
    c.forEach((x, i) => { if (Math.abs(x - e) < Math.abs(c[best] - e)) best = i; });
    return best === c.length - 1 ? null : best;
}

export function derive(s) {
    const p = params(s), r = run(p), ep = episodeOf(s), snap = r.snaps.get(ep);
    const other = run({ ...p, algo: s.algo === 'qlearning' ? 'sarsa' : 'qlearning' });
    const g = greedyPath(r.world, snap.Q);
    let cell = null;
    if (s.pick) {
        const ch = r.world.cell(s.pick[0], s.pick[1]);
        if (ch !== '#' && !terminal(ch)) {
            const watched = train(p, s.pick).snaps.get(ep);   // a replay that records this cell's updates
            cell = { at: s.pick, q: snap.Q[s.pick[0]][s.pick[1]], last: watched.last };
        }
    }
    const recent = ep ? trailing(r.returns, ep - 1, 20) : null;
    return { run: r, other, episode: ep, Q: snap.Q, path: snap.path, greedy: g, cell, recent, ret: ep ? r.returns[ep - 1] : null };
}

export function describe(s, d) {
    if (!d.episode) return `${ALGOS[s.algo].label} · untrained`;
    const end = d.greedy.end === 'G' ? `goal in ${d.greedy.path.length - 1} steps` : d.greedy.end === 'P' ? 'falls in a pit' : 'no route to the goal yet';
    return `${ALGOS[s.algo].label} · episode ${d.episode} · greedy: ${end}`;
}
