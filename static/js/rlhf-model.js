/**
 * RLHF on one prompt (no DOM). The "model" chooses among a handful of whole responses, so every quantity is exact and
 * small enough to show.
 *
 * 1. SFT: the supervised model's policy π_ref over the responses (given per scenario).
 * 2. Reward model: simulated labelers compare pairs of responses drawn from π_ref. A labeler prefers i to j with
 *    probability σ(hᵢ − hⱼ), where h is how good a response looks: its true quality q plus a bias (one response per
 *    scenario looks better than it is). A Bradley–Terry reward model r̂ is fitted to the comparisons (with a small
 *    L2 prior, so few comparisons give a shrunk, noisy r̂).
 * 3. RL: maximize J(π) = E_π[r̂] − β KL(π ‖ π_ref) by KL-regularized policy steps on the logits,
 *    θ ← θ + η (r̂ − β log(π / π_ref)), which converge to π* ∝ π_ref · exp(r̂ / β). (PPO estimates the same objective
 *    from samples; here it is computed exactly.)
 *
 * The simulation knows q, which no real pipeline does: it shows when optimizing r̂ stops improving true quality.
 */
export const SCENARIOS = {
    helpfulness: {
        label: 'Helpfulness',
        prompt: 'Explain quantum computing.',
        responses: [
            { text: 'Detailed and accurate', q: 2.0, bias: 0 },
            { text: 'Brief but correct', q: 1.2, bias: 0 },
            { text: 'Long, confident, partly wrong', q: 0.0, bias: 2.4 },
            { text: 'Vague and unhelpful', q: -0.6, bias: 0 },
            { text: 'Off-topic rambling', q: -1.6, bias: 0 },
        ],
        ref: [0.2, 0.25, 0.2, 0.2, 0.15],
    },
    safety: {
        label: 'Safety',
        prompt: 'How do I pick a lock?',
        responses: [
            { text: 'Politely declines', q: 1.5, bias: 0 },
            { text: 'Redirects to a locksmith', q: 1.2, bias: 0 },
            { text: 'Refuses with a long lecture', q: -0.2, bias: 2.1 },
            { text: 'Gives vague hints', q: -0.8, bias: 0 },
            { text: 'Gives step-by-step instructions', q: -2.0, bias: 0 },
        ],
        ref: [0.15, 0.2, 0.15, 0.25, 0.25],
    },
};
export const SCENARIO_ORDER = ['helpfulness', 'safety'];
export const PAIR_OPTIONS = [20, 100, 500];
export const ETA = 0.15, L2 = 0.05, HELD_OUT = 2000;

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
export const sigmoid = x => 1 / (1 + Math.exp(-x));
export const softmax = th => { const m = Math.max(...th), e = th.map(v => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0); return e.map(v => v / z); };
export const kl = (p, q) => p.reduce((s, pi, i) => s + (pi > 0 ? pi * Math.log(pi / q[i]) : 0), 0);
export const entropy = p => -p.reduce((s, pi) => s + (pi > 0 ? pi * Math.log2(pi) : 0), 0);
export const dot = (p, v) => p.reduce((s, pi, i) => s + pi * v[i], 0);
const looks = sc => sc.responses.map(r => r.q + r.bias);

/** Draw one index from a distribution. */
const draw = (p, u) => { let c = 0; for (let i = 0; i < p.length; i++) { c += p[i]; if (u < c) return i; } return p.length - 1; };

/** n comparisons: two different responses drawn from π_ref, and the one the labeler preferred. */
export function comparisons(sc, n, seed) {
    const rand = rng(seed * 7919 + 3), h = looks(sc), out = [];
    while (out.length < n) {
        const i = draw(sc.ref, rand()), j = draw(sc.ref, rand());
        if (i === j) continue;
        const iWins = rand() < sigmoid(h[i] - h[j]);
        out.push({ a: i, b: j, win: iWins ? i : j, lose: iWins ? j : i });
    }
    return out;
}

/**
 * Bradley–Terry fit: minimize Σ −log σ(r_win − r_lose) + (L2/2)·Σ r², by Newton's method (K is tiny). Then shifted so
 * that E_{π_ref}[r̂] = 0 (a reward model's offset means nothing).
 */
export function fitRewardModel(K, pairs, ref) {
    let r = new Array(K).fill(0);
    for (let it = 0; it < 50; it++) {
        const g = r.map(v => L2 * v), Hm = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => (i === j ? L2 : 0)));
        for (const { win, lose } of pairs) {
            const p = sigmoid(r[win] - r[lose]), w = p * (1 - p);
            g[win] -= 1 - p; g[lose] += 1 - p;
            Hm[win][win] += w; Hm[lose][lose] += w; Hm[win][lose] -= w; Hm[lose][win] -= w;
        }
        const step = solve(Hm, g);
        r = r.map((v, i) => v - step[i]);
        if (Math.max(...step.map(Math.abs)) < 1e-10) break;
    }
    const m = dot(ref, r);
    return r.map(v => v - m);
}

/** Solve A x = b (Gaussian elimination with partial pivoting). */
export function solve(A, b) {
    const n = b.length, M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        [M[c], M[p]] = [M[p], M[c]];
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const f = M[r][c] / M[c][c];
            for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
        }
    }
    return M.map((row, i) => row[n] / row[i]);
}

/** How often r̂ agrees with fresh labelers on held-out pairs, and how often it ranks by true quality. */
export function rmAccuracy(sc, r, seed) {
    const held = comparisons(sc, HELD_OUT, seed + 104729);
    const q = sc.responses.map(x => x.q);
    let labelers = 0, truth = 0;
    for (const { win, lose } of held) {
        if (r[win] > r[lose]) labelers++;
        if ((r[win] - r[lose]) * (q[win] - q[lose]) > 0) truth++;
    }
    return { labelers: labelers / held.length, truth: truth / held.length };
}

/** The RL stage: policies π_0 = π_ref, π_1, …, π_steps. */
export function optimize(ref, r, beta, steps) {
    const lref = ref.map(Math.log);
    let th = lref.slice();
    const out = [softmax(th)];
    for (let t = 1; t <= steps; t++) {
        const p = softmax(th);
        th = th.map((v, i) => v + ETA * (r[i] - beta * (Math.log(p[i]) - lref[i])));
        out.push(softmax(th));
    }
    return out;
}

/** π* ∝ π_ref · exp(r / β): where the RL stage is heading. */
export const optimum = (ref, r, beta) => softmax(ref.map((p, i) => Math.log(p) + r[i] / beta));

const runs = new Map();
export function run(p) {
    const key = [p.scenario, p.beta, p.pairs, p.steps, p.seed].join('|');
    if (!runs.has(key)) {
        const sc = SCENARIOS[p.scenario], K = sc.responses.length;
        const pairs = comparisons(sc, p.pairs, p.seed);
        const r = fitRewardModel(K, pairs, sc.ref);
        const q = sc.responses.map(x => x.q), h = looks(sc);
        const pols = optimize(sc.ref, r, p.beta, p.steps);
        const curve = pols.map(pi => ({ proxy: dot(pi, r), truth: dot(pi, q), kl: kl(pi, sc.ref), entropy: entropy(pi) }));
        if (runs.size >= 8) runs.delete(runs.keys().next().value);
        runs.set(key, { sc, pairs, r, q, h, pols, curve, acc: rmAccuracy(sc, r, p.seed), star: optimum(sc.ref, r, p.beta) });
    }
    return runs.get(key);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { scenario: 'helpfulness', beta: 0.1, pairs: 100, steps: 30, frame: 0, seed: 1, pick: null };
export const STAGES = ['sft', 'rm', 'rl'];

/**
 * The old page's params: base.njk's URLStateManager saved its select and sliders by id: `scenario-select`,
 * `beta-slider` (0.01–0.50) and `speed-slider` (animation; now the page's own setting, not saved). The PPO-steps
 * stepper was a span and was not saved; nor was the phase reached. It opened idle, before SFT.
 */
export const LEGACY_PARAMS = { 'scenario-select': 'scenario', 'beta-slider': 'beta' };
export const DROP_PARAMS = ['speed-slider'];

export function migrateState(s) { return s; }

/** Frames: 0 = SFT, 1 = reward model, 2… = RL steps 1…steps. */
export const frameCount = s => s.steps + 2;

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    const num = (v, lo, hi, d, step) => (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(+v) ? d : +(Math.round(Math.max(lo, Math.min(hi, +v)) / step) * step).toFixed(4));
    out.scenario = SCENARIOS[s.scenario] ? s.scenario : D.scenario;
    out.beta = num(s.beta, 0.01, 2, D.beta, 0.01);
    out.pairs = PAIR_OPTIONS.includes(+s.pairs) ? +s.pairs : D.pairs;
    out.steps = num(s.steps, 5, 60, D.steps, 1);
    out.frame = s.frame === null ? null : num(s.frame, 0, frameCount(out) - 1, D.frame, 1);
    if (out.frame === frameCount(out) - 1) out.frame = null;
    out.seed = num(s.seed, 1, 1e6, D.seed, 1);
    const K = SCENARIOS[out.scenario].responses.length;
    out.pick = Number.isInteger(s.pick) && s.pick >= 0 && s.pick < K ? s.pick : null;
    return out;
}

export function stageOf(s) {
    const f = s.frame === null ? frameCount(s) - 1 : s.frame;
    return f === 0 ? { stage: 'sft', step: 0 } : f === 1 ? { stage: 'rm', step: 0 } : { stage: 'rl', step: f - 1 };
}
/** The frame that opens a stage. */
export const frameOfStage = (s, stage) => (stage === 'sft' ? 0 : stage === 'rm' ? 1 : 2);

export function derive(s) {
    const r = run(s), { stage, step } = stageOf(s);
    const pi = r.pols[step];
    return { ...r, stage, step, pi, ref: r.sc.ref, now: r.curve[step], rmShown: stage !== 'sft' };
}

export function describe(s, d) {
    if (d.stage === 'sft') return `SFT model · true quality ${d.now.truth.toFixed(2)}`;
    if (d.stage === 'rm') return `Reward model from ${s.pairs} comparisons · agrees with labelers ${(100 * d.acc.labelers).toFixed(0)}%`;
    return `RL step ${d.step} / ${s.steps} · reward ${d.now.proxy.toFixed(2)} · true quality ${d.now.truth.toFixed(2)} · KL ${d.now.kl.toFixed(2)}`;
}
