/**
 * Diffusion model on 2-D points (no DOM).
 *
 * Forward: the real Markov chain x_t = √α_t x_{t−1} + √β_t z, run on 300 data points. Its schedule is defined in
 * continuous time, ᾱ(s) for s = t/T, so any number of steps ends at (nearly) pure noise: the linear schedule of DDPM
 * (β(s) from 0.1 to 20, ᾱ(1) ≈ 4·10⁻⁵) or the cosine schedule of improved DDPM.
 *
 * Reverse: DDPM ancestral sampling, x_{t−1} ~ q(x_{t−1} | x_t, x̂₀), where x̂₀ = E[x₀ | x_t] is the denoiser a network
 * would learn. Here it is exact rather than learned: the data are taken as the 300 points each blurred by a small
 * Gaussian (width H), and for that distribution E[x₀ | x_t] has a closed form (a softmax-weighted average over the
 * points). So the reverse process is what a perfectly trained network would do. It starts from the forward chain's
 * last step (pure noise), so the samples it ends on are new points near the data, not the original ones.
 */
export const DISTS = {
    'swiss-roll': { label: 'Swiss roll' },
    'two-moons': { label: 'Two moons' },
    'gaussian-mixture': { label: 'Five blobs' },
    ring: { label: 'Ring' },
};
export const DIST_ORDER = ['swiss-roll', 'two-moons', 'gaussian-mixture', 'ring'];
export const SCHEDULES = { linear: { label: 'Linear' }, cosine: { label: 'Cosine' } };
export const MODES = { forward: { label: 'Forward' }, reverse: { label: 'Reverse' }, both: { label: 'Both' } };
export const N = 300, H = 0.1, NEAR = 0.15;

// ---- random numbers (seeded, so a saved state shows the same points) ----

export function rng(seed) {
    let a = (seed >>> 0) || 1;
    const u = () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let spare = null;
    const gauss = () => {
        if (spare !== null) { const s = spare; spare = null; return s; }
        let x = 0; while (x === 0) x = u();
        const r = Math.sqrt(-2 * Math.log(x)), th = 2 * Math.PI * u();
        spare = r * Math.sin(th);
        return r * Math.cos(th);
    };
    return { u, gauss };
}

// ---- data ----

/**
 * n points of a distribution, each with a band 0–9 (where along the shape it sits: the roll's turn, the moon and its
 * arc, the blob, the ring's angle), used to colour it. The data are fixed per distribution; only the noise is reseeded.
 */
export function makeData(dist, n = N) {
    const { u, gauss } = rng(1000 + DIST_ORDER.indexOf(dist));
    const pts = [], band = [];
    const jit = s => s * gauss();
    for (let i = 0; i < n; i++) {
        if (dist === 'two-moons') {
            const lower = i % 2 === 1, f = u(), a = Math.PI * f;
            const x = lower ? 1 - Math.cos(a) : Math.cos(a), y = lower ? 0.5 - Math.sin(a) : Math.sin(a);
            pts.push([1.4 * (x - 0.5) + jit(0.08), 1.4 * (y - 0.25) + jit(0.08)]);
            band.push((lower ? 5 : 0) + Math.min(4, Math.floor(f * 5)));
        } else if (dist === 'gaussian-mixture') {
            const C = [[-1.3, -1.2], [1.3, -1.2], [0, 1.6], [-1.6, 0.6], [1.6, 0.6]], k = i % 5;
            pts.push([C[k][0] + jit(0.22), C[k][1] + jit(0.22)]);
            band.push(k);
        } else if (dist === 'ring') {
            const f = u(), a = 2 * Math.PI * f, r = 1.8 + jit(0.08);
            pts.push([r * Math.cos(a), r * Math.sin(a)]);
            band.push(Math.min(9, Math.floor(f * 10)));
        } else {
            const f = u(), t = 1.5 * Math.PI * (1 + 2 * f);
            pts.push([0.17 * t * Math.cos(t) + jit(0.06), 0.17 * t * Math.sin(t) + jit(0.06)]);
            band.push(Math.min(9, Math.floor(f * 10)));
        }
    }
    return { points: pts, band };
}

// ---- schedule ----

/** ᾱ(s) for s in [0, 1]. */
export function alphaBarAt(schedule, s) {
    if (schedule === 'cosine') {
        const f = x => Math.cos(((x + 0.008) / 1.008) * Math.PI / 2) ** 2;
        return f(s) / f(0);
    }
    return Math.exp(-(0.1 * s + 0.5 * (20 - 0.1) * s * s));
}

/** ᾱ_t, α_t and β_t for t = 0…T (index 0 is the data: ᾱ_0 = 1, β_0 = 0). β is capped at 0.999. */
export function schedule(name, T) {
    const abar = [1], alpha = [1], beta = [0];
    for (let t = 1; t <= T; t++) {
        const b = Math.min(0.999, 1 - alphaBarAt(name, t / T) / alphaBarAt(name, (t - 1) / T));
        beta.push(b); alpha.push(1 - b); abar.push(abar[t - 1] * (1 - b));
    }
    return { abar, alpha, beta };
}

// ---- the denoiser and the two processes ----

/**
 * E[x₀ | x_t] when x₀ is one of the data points blurred by N(0, H² I): with a = √ᾱ_t and v = a²H² + 1 − ᾱ_t,
 * point i has weight ∝ exp(−|x − a xᵢ|² / 2v) and contributes xᵢ + (aH²/v)(x − a xᵢ).
 */
export function denoise(data, x, abar) {
    const a = Math.sqrt(abar), v = a * a * H * H + (1 - abar), g = (a * H * H) / v;
    let best = Infinity;
    const e = new Float64Array(data.length);
    for (let i = 0; i < data.length; i++) {
        const dx = x[0] - a * data[i][0], dy = x[1] - a * data[i][1];
        e[i] = (dx * dx + dy * dy) / (2 * v);
        if (e[i] < best) best = e[i];
    }
    let W = 0, sx = 0, sy = 0;
    for (let i = 0; i < data.length; i++) {
        const w = Math.exp(best - e[i]);
        W += w;
        sx += w * (data[i][0] + g * (x[0] - a * data[i][0]));
        sy += w * (data[i][1] + g * (x[1] - a * data[i][1]));
    }
    return [sx / W, sy / W];
}

/** The forward chain: frames 0…T, frame 0 the data. */
export function forward(data, sch, seed) {
    const { gauss } = rng(seed), T = sch.beta.length - 1, frames = [data.map(p => [p[0], p[1]])];
    for (let t = 1; t <= T; t++) {
        const ra = Math.sqrt(sch.alpha[t]), rb = Math.sqrt(sch.beta[t]);
        frames.push(frames[t - 1].map(p => [ra * p[0] + rb * gauss(), ra * p[1] + rb * gauss()]));
    }
    return frames;
}

/**
 * DDPM sampling from x_T (the forward chain's last frame): frames indexed by t, frames[T] = x_T, frames[0] the samples.
 * Posterior mean c₀ x̂₀ + c_t x_t, with c₀ = √ᾱ_{t−1} β_t / (1 − ᾱ_t), c_t = √α_t (1 − ᾱ_{t−1}) / (1 − ᾱ_t); variance
 * β̃_t = β_t (1 − ᾱ_{t−1}) / (1 − ᾱ_t), none on the last step.
 */
export function reverse(data, sch, xT, seed) {
    const { gauss } = rng(seed * 7919 + 17), T = sch.beta.length - 1, frames = new Array(T + 1);
    frames[T] = xT.map(p => [p[0], p[1]]);
    for (let t = T; t >= 1; t--) {
        const ab = sch.abar[t], abp = sch.abar[t - 1], b = sch.beta[t];
        const c0 = (Math.sqrt(abp) * b) / (1 - ab), ct = (Math.sqrt(sch.alpha[t]) * (1 - abp)) / (1 - ab);
        const sd = t > 1 ? Math.sqrt((b * (1 - abp)) / (1 - ab)) : 0;
        frames[t - 1] = frames[t].map(x => {
            const x0 = denoise(data, x, ab);
            return [c0 * x0[0] + ct * x[0] + sd * gauss(), c0 * x0[1] + ct * x[1] + sd * gauss()];
        });
    }
    return frames;
}

/** Index and squared distance of the data point nearest to x. */
export function nearestData(data, x) {
    let j = 0, best = Infinity;
    for (let i = 0; i < data.length; i++) {
        const d = (data[i][0] - x[0]) ** 2 + (data[i][1] - x[1]) ** 2;
        if (d < best) { best = d; j = i; }
    }
    return { j, d2: best };
}

/** Share of points within NEAR of some data point. */
export function nearShare(data, P) {
    let k = 0;
    for (const x of P) if (nearestData(data, x).d2 <= NEAR * NEAR) k++;
    return k / P.length;
}

const runs = new Map();
/** Everything for (dist, steps, schedule, seed), memoized (the last few). */
export function run(dist, steps, sched, seed) {
    const key = `${dist}|${steps}|${sched}|${seed}`;
    if (!runs.has(key)) {
        const { points: data, band } = makeData(dist);
        const sch = schedule(sched, steps);
        const fwd = forward(data, sch, seed);
        const rev = reverse(data, sch, fwd[steps], seed);
        const revBand = rev[0].map(x => band[nearestData(data, x).j]);   // a sample takes the colour of where it lands
        if (runs.size >= 6) runs.delete(runs.keys().next().value);
        runs.set(key, { data, band, sch, fwd, rev, revBand, near: new Map() });
    }
    return runs.get(key);
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { dist: 'swiss-roll', steps: 50, schedule: 'linear', mode: 'forward', k: 0, seed: 1, pick: null, field: false, data: true };

/**
 * The old page's params: base.njk's URLStateManager saved its inputs by id: `distribution-select` (same four values),
 * `steps-slider` (10–100), `process-select` (forward, reverse, both) and `speed-slider` (1–10, animation speed; now
 * the page's own setting, not saved). The step and the random points were not saved; the page opened at step 0.
 */
export const LEGACY_PARAMS = { 'distribution-select': 'dist', 'steps-slider': 'steps', 'process-select': 'mode' };
export const DROP_PARAMS = ['speed-slider'];

export function migrateState(s) { return s; }

/** Frames in the playback for a mode: forward and reverse run t over T + 1 frames; both runs forward then reverse. */
export const frameCount = s => (s.mode === 'both' ? 2 * s.steps + 1 : s.steps + 1);

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = {};
    const int = (v, lo, hi, d) => (v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    out.dist = DISTS[s.dist] ? s.dist : D.dist;
    out.steps = int(s.steps, 10, 200, D.steps);
    out.schedule = SCHEDULES[s.schedule] ? s.schedule : D.schedule;
    out.mode = MODES[s.mode] ? s.mode : D.mode;
    out.k = s.k === null ? null : int(s.k, 0, frameCount(out) - 1, D.k);
    if (out.k === frameCount(out) - 1) out.k = null;    // the last frame is the finished process: null
    out.seed = int(s.seed, 1, 1e6, D.seed);
    out.pick = int(s.pick, 0, N - 1, null);
    out.field = s.field === 'false' ? false : !!s.field;
    out.data = s.data === 'false' ? false : s.data === undefined ? D.data : !!s.data;
    return out;
}

/** Which process and step frame k shows. */
export function frameOf(s) {
    const T = s.steps, k = s.k === null ? frameCount(s) - 1 : s.k;
    if (s.mode === 'forward') return { phase: 'forward', t: k };
    if (s.mode === 'reverse') return { phase: 'reverse', t: T - k };
    return k <= T ? { phase: 'forward', t: k } : { phase: 'reverse', t: 2 * T - k };
}

/** The frame k that shows (phase, t) in this mode (for a click on the schedule chart). */
export function frameFor(s, phase, t) {
    const T = s.steps;
    let k;
    if (s.mode === 'forward') k = t;
    else if (s.mode === 'reverse') k = T - t;
    else k = phase === 'forward' ? t : 2 * T - t;
    return k >= frameCount(s) - 1 ? null : k;
}

export function derive(s) {
    const r = run(s.dist, s.steps, s.schedule, s.seed), { phase, t } = frameOf(s);
    const points = phase === 'forward' ? r.fwd[t] : r.rev[t];
    const nk = `${phase}${t}`;
    if (!r.near.has(nk)) r.near.set(nk, nearShare(r.data, points));
    const abar = r.sch.abar[t];
    const pick = s.pick;
    let path = [];
    if (pick !== null) {
        if (phase === 'forward') path = r.fwd.slice(0, t + 1).map(P => P[pick]);
        else path = (s.mode === 'both' ? r.fwd.map(P => P[pick]) : []).concat(r.rev.slice(t).reverse().map(P => P[pick]));
    }
    return {
        run: r, phase, t, T: s.steps, points, abar, beta: r.sch.beta[t],
        signal: Math.sqrt(abar), noise: Math.sqrt(1 - abar), near: r.near.get(nk),
        colours: phase === 'forward' ? r.band : r.revBand, path,
        x0hat: phase === 'reverse' && t > 0 ? x => denoise(r.data, x, abar) : null,
    };
}

export function describe(s, d) {
    const dir = d.phase === 'forward' ? 'Adding noise' : 'Removing noise';
    return `${dir} · t = ${d.t} / ${d.T} · ᾱ = ${d.abar.toFixed(3)}`;
}
