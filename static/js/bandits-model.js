/**
 * Multi-armed bandits (no DOM): the 10-armed testbed of Sutton & Barto §2.3, as the CSE 40124 Bandits Reading runs it
 * (its figsrc/figs/banditsim.py). Each arm a has a true value q*(a); a pull pays N(q*(a), 1).
 *
 * Methods, as in banditsim.py:
 *   eps  ε-greedy. Q starts at Q1 (optimistic when high); step size α, or 1/n (sample averages) when α = 0.
 *   ucb  argmax Q + c·sqrt(ln t / N), untried arms first; sample averages.
 *   ts   Thompson sampling: a N(prior, 1) prior on each q*, noise variance 1 known, so the posterior after n pulls
 *        with mean x̄ is N((prior + n·x̄)/(1 + n), 1/(1 + n)). Each step pulls the arm whose posterior draw is highest.
 * Ties are broken at random, as banditsim.py does.
 *
 * Two kinds of run:
 *   episode()  one agent on one set of arms for 1,000 pulls, keeping what it knew before every pull (the slide's
 *              step-by-step view), or a person's own pulls (mode "you").
 *   testbed()  2,000 tasks with q* ~ N(mean, 1), averaged step by step: reward, % best arm, regret. The Reading's
 *              testbed numbers come from the same algorithm with numpy's generator; these use their own seeded
 *              generator, so the averages agree to within the run-to-run noise (about ±0.02 reward, ±1.5 points
 *              of best-arm %), not digit for digit. tests/bandits-model.test.cjs holds them to the Reading's.
 */
export const K = 10;
export const STEPS = 1000;
export const TASKS = 2000;

/** q* of the Reading's running example: np.random.default_rng(18).normal(0, 1, size=10), numpy 2.5. Best arm: 9. */
export const READING_Q = [-0.43234000554110225, -1.130096771890423, 0.6738436579279797, -1.1078145982748595, 2.013915583091144,
    0.9241120367011457, -0.3592629380835823, 0.5705157312751826, 1.6115890898926153, 2.833969406582865];

export const METHODS = { eps: { label: 'ε-greedy' }, ucb: { label: 'UCB' }, ts: { label: 'Thompson' } };

// ---- random numbers (seeded; the same state always gives the same run) ----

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
/** Standard normal draws from a uniform source (Marsaglia's polar method, both values used). */
export function normals(rand) {
    let spare = 0, has = false;
    return () => {
        if (has) { has = false; return spare; }
        let u, v, r;
        do { u = 2 * rand() - 1; v = 2 * rand() - 1; r = u * u + v * v; } while (r >= 1 || r === 0);
        const f = Math.sqrt(-2 * Math.log(r) / r);
        spare = v * f; has = true;
        return u * f;
    };
}

/** The arms' true values: the Reading's ten, or ten drawn from N(0, 1) with this seed; both shifted by mean. */
export function arms(source, seed, mean = 0) {
    if (source === 'reading') return READING_Q.map(v => v + mean);
    const z = normals(rng(seed * 2654435761 + 17));
    return Array.from({ length: K }, () => z() + mean);
}

/** The settings a method uses, and nothing else (so a line or a run is keyed only by what changes it). */
export function config(s) {
    if (s.method === 'ucb') return { method: 'ucb', c: s.c };
    if (s.method === 'ts') return { method: 'ts', prior: s.prior };
    return { method: 'eps', eps: s.eps, q1: s.q1, alpha: s.alpha };
}

export function label(cfg) {
    const n = v => String(v).replace('-', '−');
    if (cfg.method === 'ucb') return `UCB, c = ${n(cfg.c)}`;
    if (cfg.method === 'ts') return `Thompson, prior 𝒩(${n(cfg.prior)}, 1)`;
    const step = cfg.alpha ? `α = ${cfg.alpha}` : '';
    if (cfg.q1) return `optimistic Q₁ = ${n(cfg.q1)}, ${step || '1/n'}`;
    return (cfg.eps ? `ε = ${cfg.eps}` : 'greedy') + (step ? ', ' + step : '');
}

// argmax with random tie-breaks (u in [0, 1) picks among the tied)
function argmax(v, o, u) {
    let top = -Infinity, n = 0;
    for (let i = 0; i < K; i++) { const x = v[o + i]; if (x > top) { top = x; n = 1; } else if (x === top) n++; }
    let pick = Math.floor(u * n);
    for (let i = 0; i < K; i++) if (v[o + i] === top && pick-- === 0) return i;
    return 0;
}

// ---- one agent, step by step ----

/**
 * One agent for `steps` pulls. Row k (0 ≤ k ≤ steps) of each table is what it knew after k pulls: Q (estimates; for
 * Thompson the posterior means), N (pulls), and for row k < steps the decision it then made: score (UCB's upper
 * bound or Thompson's draw, per arm), act, reward, explore (ε-greedy's coin came up "explore").
 */
export function episode(q, cfg, seed, steps = STEPS) {
    const rand = rng(seed * 2246822519 + 3), z = normals(rand);
    const Q = new Float64Array((steps + 1) * K), N = new Float64Array((steps + 1) * K), score = new Float64Array(steps * K);
    const act = new Int8Array(steps), reward = new Float64Array(steps), explore = new Uint8Array(steps), regret = new Float64Array(steps);
    const best = Math.max(...q), start = cfg.method === 'eps' ? cfg.q1 : cfg.method === 'ts' ? cfg.prior : 0;
    for (let i = 0; i < K; i++) Q[i] = start;
    for (let t = 0; t < steps; t++) {
        const o = t * K;
        let a;
        if (cfg.method === 'eps') {
            for (let i = 0; i < K; i++) score[o + i] = Q[o + i];
            a = argmax(Q, o, rand());
            if (rand() < cfg.eps) { explore[t] = 1; a = Math.floor(rand() * K); }
        } else if (cfg.method === 'ucb') {
            const l = Math.log(t + 1);
            for (let i = 0; i < K; i++) score[o + i] = N[o + i] === 0 ? Infinity : Q[o + i] + cfg.c * Math.sqrt(l / N[o + i]);
            a = argmax(score, o, rand());
        } else {
            for (let i = 0; i < K; i++) score[o + i] = Q[o + i] + z() / Math.sqrt(1 + N[o + i]);
            a = argmax(score, o, rand());
        }
        const R = q[a] + z();
        act[t] = a; reward[t] = R; regret[t] = best - q[a];
        const n = o + K;
        for (let i = 0; i < K; i++) { Q[n + i] = Q[o + i]; N[n + i] = N[o + i]; }
        N[n + a] += 1;
        if (cfg.method === 'ts') Q[n + a] = (Q[o + a] * (1 + N[o + a]) + R) / (2 + N[o + a]);   // precision 1 + n
        else Q[n + a] += ((cfg.method === 'eps' && cfg.alpha) || 1 / N[n + a]) * (R - Q[n + a]);
    }
    return { q, cfg, steps, Q, N, score, act, reward, explore, regret, best: q.indexOf(best) };
}

/** A person's pulls: the k-th pull of any arm pays q*(a) plus the k-th draw of one noise stream. Sample averages. */
export function manual(q, pulls, seed) {
    const z = normals(rng(seed * 3266489917 + 5)), best = Math.max(...q);
    const Q = new Array(K).fill(0), N = new Array(K).fill(0), rewards = [];
    let regret = 0, total = 0;
    for (const a of pulls) {
        const R = q[a] + z();
        N[a] += 1; Q[a] += (R - Q[a]) / N[a];
        rewards.push(R); regret += best - q[a]; total += R;
    }
    return { Q, N, rewards, regret, total, best: q.indexOf(best) };
}

// ---- the testbed ----

/**
 * `tasks` bandits with q* ~ N(mean, 1), each run for `steps` pulls with cfg; returns per-step averages over the tasks:
 * reward, best (fraction of tasks that pulled their best arm), regret (q*(best) − q*(pulled)).
 */
export function testbed(cfg, { mean = 0, tasks = TASKS, steps = STEPS, seed = 1 } = {}) {
    const rand = rng(seed * 374761393 + 11), z = normals(rand);
    const reward = new Float64Array(steps), best = new Float64Array(steps), regret = new Float64Array(steps);
    const q = new Float64Array(K), Q = new Float64Array(K), N = new Int32Array(K), U = new Float64Array(K);
    if (ISQRT.length < steps + 2) ISQRT = Float64Array.from({ length: steps + 2 }, (_, n) => 1 / Math.sqrt(n));
    const start = cfg.method === 'eps' ? cfg.q1 : cfg.method === 'ts' ? cfg.prior : 0;
    for (let k = 0; k < tasks; k++) {
        let top = -Infinity, b = 0;
        for (let i = 0; i < K; i++) { q[i] = mean + z(); if (q[i] > top) { top = q[i]; b = i; } Q[i] = start; N[i] = 0; }
        for (let t = 0; t < steps; t++) {
            let a;
            if (cfg.method === 'eps') {
                a = argmax(Q, 0, rand());
                if (cfg.eps && rand() < cfg.eps) a = Math.floor(rand() * K);
            } else if (cfg.method === 'ucb') {
                const cl = cfg.c * Math.sqrt(Math.log(t + 1));
                for (let i = 0; i < K; i++) U[i] = N[i] === 0 ? Infinity : Q[i] + cl * ISQRT[N[i]];
                a = argmax(U, 0, rand());
            } else {
                for (let i = 0; i < K; i++) U[i] = Q[i] + z() * ISQRT[N[i] + 1];
                a = argmax(U, 0, rand());
            }
            const R = q[a] + z();
            reward[t] += R; regret[t] += top - q[a]; if (a === b) best[t] += 1;
            if (cfg.method === 'ts') { Q[a] = (Q[a] * (1 + N[a]) + R) / (2 + N[a]); N[a] += 1; }
            else { N[a] += 1; Q[a] += ((cfg.method === 'eps' && cfg.alpha) || 1 / N[a]) * (R - Q[a]); }
        }
    }
    for (let t = 0; t < steps; t++) { reward[t] /= tasks; best[t] /= tasks; regret[t] /= tasks; }
    return { cfg, mean, tasks, steps, reward, best, regret, summary: summarize(reward, best, regret) };
}

export function summarize(reward, best, regret) {
    const n = reward.length, tail = Math.min(100, n);
    let r = 0, rl = 0, bl = 0, g = 0;
    for (let t = 0; t < n; t++) { r += reward[t]; g += regret[t]; if (t >= n - tail) { rl += reward[t]; bl += best[t]; } }
    return { reward: r / n, lastReward: rl / tail, lastBest: 100 * bl / tail, regret: g };
}

let ISQRT = new Float64Array(0);   // 1/sqrt(n), so the inner loops skip a square root
const cache = new Map();
/** testbed(), memoized (a line is recomputed only when its settings change). */
export function testbedCached(cfg, opts = {}) {
    const key = JSON.stringify([cfg, opts]);
    if (!cache.has(key)) { if (cache.size > 40) cache.delete(cache.keys().next().value); cache.set(key, testbed(cfg, opts)); }
    return cache.get(key);
}

// ---- comparisons the Lecture asks about (each a question with lines; "yours" adds the current settings) ----

export const PRESETS = {
    eps: {
        label: 'Greedy vs ε-greedy', mean: 0, metric: 'best',
        question: 'After 1,000 pulls, which pulls the best arm most often?',
        lines: [{ method: 'eps', eps: 0, q1: 0, alpha: 0 }, { method: 'eps', eps: 0.01, q1: 0, alpha: 0 }, { method: 'eps', eps: 0.1, q1: 0, alpha: 0 }],
    },
    ucbts: {
        label: 'UCB (three c) vs Thompson', mean: 0, metric: 'regret',
        question: 'Which has the least total regret after 1,000 pulls?',
        lines: [{ method: 'ucb', c: 2 }, { method: 'ucb', c: 1 }, { method: 'ucb', c: 0.5 }, { method: 'ts', prior: 0 }],
    },
    optimistic: {
        label: 'Optimistic starts', mean: 0, metric: 'best',
        question: 'Which pulls the best arm most often by the end?',
        lines: [{ method: 'eps', eps: 0, q1: 5, alpha: 0.1 }, { method: 'eps', eps: 0.1, q1: 0, alpha: 0.1 }, { method: 'eps', eps: 0, q1: 5, alpha: 0 }],
    },
    prior: {
        label: 'A wrong prior (q* ~ 𝒩(4, 1))', mean: 4, metric: 'best',
        question: 'Every arm is now worth about 4. Which finds the best arm most often?',
        lines: [{ method: 'ts', prior: 0 }, { method: 'ts', prior: 4 }, { method: 'ucb', c: 2 }, { method: 'eps', eps: 0.1, q1: 0, alpha: 0 }],
    },
};
export const PRESET_ORDER = ['eps', 'ucbts', 'optimistic', 'prior'];
export const METRICS = {
    reward: { label: 'Average reward', short: 'reward', better: 'high' },
    best: { label: '% best arm', short: '% best', better: 'high' },
    regret: { label: 'Total regret', short: 'regret', better: 'low' },
};

/** The lines of a comparison: the preset's, plus the current settings when they aren't already one of them. */
export function lines(s) {
    const p = PRESETS[s.preset], out = p.lines.map(cfg => ({ cfg, label: label(cfg), mine: false }));
    if (s.mine) {
        const cfg = config(s), key = JSON.stringify(cfg);
        const at = out.findIndex(l => JSON.stringify(l.cfg) === key);
        if (at >= 0) out[at].mine = true; else out.push({ cfg, label: label(cfg) + ' (yours)', mine: true });
    }
    return out;
}

/** The value a metric is judged by, and the winner's index. */
export function score(sum, metric) { return metric === 'reward' ? sum.lastReward : metric === 'best' ? sum.lastBest : sum.regret; }
export function winner(runs, metric) {
    let w = 0;
    runs.forEach((r, i) => { const a = score(r.summary, metric), b = score(runs[w].summary, metric); if (METRICS[metric].better === 'high' ? a > b : a < b) w = i; });
    return w;
}

// ---- playback frames for one agent: every pull to 30, every 5 to 100, every 25 to 1,000 ----

export function frames(steps = STEPS) {
    const out = [];
    for (let k = 0; k <= Math.min(30, steps); k++) out.push(k);
    for (let k = 35; k <= Math.min(100, steps); k += 5) out.push(k);
    for (let k = 125; k <= steps; k += 25) out.push(k);
    if (out[out.length - 1] !== steps) out.push(steps);
    return out;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    arms: 'reading',    // 'reading' (the Reading's rng(18) arms) or 'random' (drawn with seed)
    seed: 1,            // the arms (when random) and the agent's luck
    mean: 0,            // every q* shifted by this (4 for the wrong-prior question)
    method: 'eps', eps: 0.1, q1: 0, alpha: 0, c: 2, prior: 0,
    look: 'chart',      // 'chart' (values, estimates, distributions) or 'slots' (ten slot machines: only payouts)
    mode: 'agent',      // 'agent' steps through a method's pulls; 'you' pulls arms by hand
    frame: 12,          // index into frames(); null = all 1,000 pulls
    pulls: [],          // mode 'you': the arms pulled, in order
    truth: true,        // show the true values q*
    next: true,         // show the agent's next pull (and Thompson's draws for it); off: the class predicts it first
    preset: 'eps', metric: 'best', mine: false,
    reveal: true,       // false: the testbed's curves and numbers are hidden until revealed (predict, then reveal)
    guess: null,        // the line the class predicted (an index into lines()), or null
};
export const MAX_PULLS = 300;

export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    const num = (v, lo, hi, d, step) => {
        if (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(+v)) return d;
        const x = Math.max(lo, Math.min(hi, +v));
        return +(Math.round(x / step) * step).toFixed(4);
    };
    const bool = (v, d) => (v === 'false' ? false : v === 'true' ? true : v === undefined ? d : !!v);
    out.arms = s.arms === 'random' ? 'random' : 'reading';
    out.seed = num(s.seed, 1, 1e6, D.seed, 1);
    out.mean = num(s.mean, -5, 5, D.mean, 0.5);
    out.method = METHODS[s.method] ? s.method : D.method;
    out.eps = num(s.eps, 0, 1, D.eps, 0.01);
    out.q1 = num(s.q1, -5, 10, D.q1, 0.5);
    out.alpha = num(s.alpha, 0, 1, D.alpha, 0.01);
    out.c = num(s.c, 0, 5, D.c, 0.05);
    out.prior = num(s.prior, -5, 10, D.prior, 0.5);
    out.look = s.look === 'slots' ? 'slots' : 'chart';
    out.mode = s.mode === 'you' ? 'you' : 'agent';
    const nf = frames().length;
    out.frame = s.frame === null ? null : num(s.frame, 0, nf - 1, D.frame, 1);
    if (out.frame === nf - 1) out.frame = null;
    out.pulls = Array.isArray(s.pulls) ? s.pulls.filter(a => Number.isInteger(a) && a >= 0 && a < K).slice(0, MAX_PULLS) : [];
    out.truth = bool(s.truth, D.truth);
    out.next = bool(s.next, D.next);
    out.preset = PRESETS[s.preset] ? s.preset : D.preset;
    out.metric = METRICS[s.metric] ? s.metric : D.metric;
    out.mine = bool(s.mine, D.mine);
    out.reveal = bool(s.reveal, D.reveal);
    const n = lines(out).length;
    out.guess = Number.isInteger(s.guess) && s.guess >= 0 && s.guess < n ? s.guess : null;
    return out;
}

export const pullsDone = s => (s.frame === null ? STEPS : frames()[s.frame]);

const epCache = new Map();
function episodeCached(q, cfg, seed) {
    const key = JSON.stringify([q, cfg, seed]);
    if (!epCache.has(key)) { if (epCache.size > 20) epCache.delete(epCache.keys().next().value); epCache.set(key, episode(q, cfg, seed)); }
    return epCache.get(key);
}

/** Everything the views draw. The testbed is computed only when asked (it is the slow part). */
export function derive(s) {
    const q = arms(s.arms, s.seed, s.mean), cfg = config(s);
    if (s.mode === 'you') {
        const m = manual(q, s.pulls, s.seed);
        return { q, cfg, mode: 'you', k: s.pulls.length, Q: m.Q, N: m.N, man: m, last: s.pulls.length ? { a: s.pulls[s.pulls.length - 1], R: m.rewards[m.rewards.length - 1] } : null };
    }
    const ep = episodeCached(q, cfg, s.seed), k = pullsDone(s), o = k * K;
    let regret = 0, total = 0;
    for (let t = 0; t < k; t++) { regret += ep.regret[t]; total += ep.reward[t]; }
    const next = k < ep.steps ? { a: ep.act[k], R: ep.reward[k], explore: !!ep.explore[k], score: Array.from(ep.score.subarray(o, o + K)) } : null;
    return {
        q, cfg, mode: 'agent', k, ep, regret, total,
        Q: Array.from(ep.Q.subarray(o, o + K)), N: Array.from(ep.N.subarray(o, o + K)),
        last: k ? { a: ep.act[k - 1], R: ep.reward[k - 1], explore: !!ep.explore[k - 1] } : null, next,
    };
}

/** The comparison: each line's testbed run and the winner (computed on demand; ~0.1–0.4 s a line, then cached). */
export function compare(s) {
    const p = PRESETS[s.preset], ls = lines(s);
    const runs = ls.map(l => testbedCached(l.cfg, { mean: l.mine ? s.mean : p.mean }));
    return { preset: p, lines: ls, runs, winner: winner(runs, s.metric) };
}

/** For Thompson: the posterior of an arm after n pulls with posterior mean m is N(m, 1/(1 + n)). */
export const posteriorSd = n => 1 / Math.sqrt(1 + n);
/** For UCB at the next pull (t = pulls done + 1): the bonus c·sqrt(ln t / N). */
export const ucbBonus = (c, k, n) => (n === 0 ? Infinity : c * Math.sqrt(Math.log(k + 1) / n));
