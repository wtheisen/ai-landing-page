/**
 * Diffusion visualizer, on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in diffusion-model.js.
 *
 * Parts: badge, plot (figure: the points at the current step; click a point to follow its path), play (step through
 * the process), schedule (signal and noise by step; click a step), settings, math (Math tab).
 * Group controls = play + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DISTS, DIST_ORDER, SCHEDULES, MODES, NEAR, H as BLUR, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState,
         normalizeState, derive, describe, frameCount, frameFor } from './diffusion-model.js';

const col = (name, a) => window.EAIColor(name, a);
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const pct = v => `${(100 * v).toFixed(0)}%`;
const VIEW = 3.2;   // the plot shows [−VIEW, VIEW] across its shorter side

// ---- the plot ----

let geo = null;
function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0 || !geo) return;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            let best = null, bd = 14 * 14;
            geo.pts.forEach(([px, py], i) => { const q = (px - x) ** 2 + (py - y) ** 2; if (q < bd) { bd = q; best = i; } });
            viz.set({ pick: best === viz.state.pick ? null : best });
        });
    }
    const { ctx, width: W, height: Hh } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, Hh);
    const sc = Math.min(W, Hh) / (2 * VIEW), X = x => W / 2 + x * sc, Y = y => Hh / 2 - y * sc;
    const M = mono();
    // grid: unit lines and the axes
    ctx.lineWidth = 1;
    for (let v = -Math.floor(W / 2 / sc); v <= W / 2 / sc; v++) { ctx.strokeStyle = col(v === 0 ? 'axis' : 'grid', v === 0 ? 0.5 : 1); ctx.beginPath(); ctx.moveTo(Math.round(X(v)) + 0.5, 0); ctx.lineTo(Math.round(X(v)) + 0.5, Hh); ctx.stroke(); }
    for (let v = -Math.floor(Hh / 2 / sc); v <= Hh / 2 / sc; v++) { ctx.strokeStyle = col(v === 0 ? 'axis' : 'grid', v === 0 ? 0.5 : 1); ctx.beginPath(); ctx.moveTo(0, Math.round(Y(v)) + 0.5); ctx.lineTo(W, Math.round(Y(v)) + 0.5); ctx.stroke(); }
    const r = Math.max(2, Math.min(3.5, W / 200));
    // the data, faint, for comparison
    if (s.data) {
        ctx.fillStyle = col('ink', 0.13);
        for (const p of d.run.data) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), r + 1.5, 0, 2 * Math.PI); ctx.fill(); }
    }
    // the denoiser's arrows: from x toward its guess x̂₀ of the clean point
    if (s.field && d.x0hat) {
        const step = Math.max(26, Math.min(W, Hh) / 14), cap = step * 0.42;
        ctx.strokeStyle = col('purple', 0.7); ctx.fillStyle = col('purple', 0.7); ctx.lineWidth = 1.3;
        for (let gx = step / 2; gx < W; gx += step) for (let gy = step / 2; gy < Hh; gy += step) {
            const x = [(gx - W / 2) / sc, (Hh / 2 - gy) / sc], g = d.x0hat(x);
            let dx = (g[0] - x[0]) * sc, dy = -(g[1] - x[1]) * sc;
            const len = Math.hypot(dx, dy);
            if (len < 1.5) continue;
            const L = Math.min(cap, 4 + len * 0.25);
            dx *= L / len; dy *= L / len;
            ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + dx, gy + dy); ctx.stroke();
            const a = Math.atan2(dy, dx);
            ctx.beginPath(); ctx.moveTo(gx + dx, gy + dy);
            ctx.lineTo(gx + dx - 4 * Math.cos(a - 0.45), gy + dy - 4 * Math.sin(a - 0.45));
            ctx.lineTo(gx + dx - 4 * Math.cos(a + 0.45), gy + dy - 4 * Math.sin(a + 0.45));
            ctx.closePath(); ctx.fill();
        }
    }
    // the points, coloured by where on the shape they started (forward) or ended (reverse)
    const pts = d.points.map(p => [X(p[0]), Y(p[1])]);
    pts.forEach(([x, y], i) => {
        ctx.fillStyle = col(`class-${d.colours[i]}`, s.pick === null ? 0.85 : 0.35);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
    });
    geo = { pts };
    // the picked point's path
    if (s.pick !== null && d.path.length) {
        // in Both, the forward half (data → noise) is dashed and faint, the reverse half (noise → sample) solid
        const split = s.mode === 'both' && d.phase === 'reverse' ? d.T : 0;
        const seg = (a, b) => { ctx.beginPath(); d.path.slice(a, b).forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])))); ctx.stroke(); };
        ctx.lineJoin = 'round';
        if (split) { ctx.strokeStyle = col('ink', 0.3); ctx.lineWidth = 1; ctx.setLineDash([3, 3]); seg(0, split + 1); ctx.setLineDash([]); }
        ctx.strokeStyle = col('ink', 0.75); ctx.lineWidth = 1.5; seg(split, d.path.length);
        const s0 = d.path[0];
        ctx.fillStyle = col('surface'); ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(X(s0[0]), Y(s0[1]), 3.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        const [px, py] = pts[s.pick];
        ctx.fillStyle = col(`class-${d.colours[s.pick]}`); ctx.strokeStyle = col('ink'); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px, py, r + 3, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
    // corner label
    ctx.font = `11px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(`${d.phase === 'forward' ? 'x' : 'sample'} at t = ${d.t}`, 8, 8);
    const cap = el.querySelector('figcaption');
    if (readonly()) { cap.textContent = ''; return; }
    cap.textContent = s.pick !== null
        ? (d.phase === 'forward' ? 'The picked point\'s path from its place in the data (white dot) through the noise. Click it again to let go.'
            : s.mode === 'both' ? 'The picked point\'s path: noised away from the data, then denoised to a new place. Click it again to let go.'
            : 'The picked sample\'s path from pure noise (white dot) toward the data. Click it again to let go.')
        : d.phase === 'forward'
            ? 'Each point is one data point with noise added; its colour says where on the shape it started. Click a point to follow its path.'
            : 'Each point is one sample being denoised; its colour says where on the shape it will land. Click a point to follow its path.';
}

// ---- the schedule: how much signal and noise are left at each step ----

let sgeo = null;
function renderSchedule(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.df-sched-note');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || !sgeo || e.button !== 0) return;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left;
            const st = viz.state, t = Math.max(0, Math.min(st.steps, Math.round((x - sgeo.l) / sgeo.w * st.steps)));
            const { phase } = { phase: sgeo.phase };
            viz.set({ k: frameFor(st, phase, t) });
        });
    }
    const { ctx, width: W, height: Hh } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, Hh);
    const M = mono(), l = 34, r = 10, t0 = 8, bt = 20, T = d.T, abar = d.run.sch.abar;
    const X = t => l + (W - l - r) * t / T, Y = v => t0 + (Hh - t0 - bt) * (1 - v);
    ctx.font = `10px ${M}`; ctx.lineWidth = 1;
    for (const v of [0, 0.5, 1]) {
        ctx.strokeStyle = col('grid'); ctx.beginPath(); ctx.moveTo(l, Math.round(Y(v)) + 0.5); ctx.lineTo(W - r, Math.round(Y(v)) + 0.5); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(v.toFixed(1), l - 4, Y(v));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const t of [0, Math.round(T / 2), T]) ctx.fillText(String(t), X(t), Hh - bt + 5);
    const curve = (f, c) => {
        ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath();
        for (let t = 0; t <= T; t++) (t ? ctx.lineTo(X(t), Y(f(abar[t]))) : ctx.moveTo(X(t), Y(f(abar[t]))));
        ctx.stroke();
    };
    curve(a => Math.sqrt(a), col('blue'));
    curve(a => Math.sqrt(1 - a), col('gold-strong'));
    const cx = X(d.t);
    ctx.strokeStyle = col('ink', 0.5); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, t0); ctx.lineTo(Math.round(cx) + 0.5, Hh - bt); ctx.stroke(); ctx.setLineDash([]);
    for (const [v, c] of [[d.signal, 'blue'], [d.noise, 'gold-strong']]) { ctx.fillStyle = col(c); ctx.beginPath(); ctx.arc(cx, Y(v), 3.5, 0, 2 * Math.PI); ctx.fill(); }
    sgeo = { l, w: W - l - r, phase: d.phase };
    note.innerHTML = `t = <b>${d.t}</b> of ${T}: x<sub>t</sub> = <span class="df-key df-key-signal"></span><b>${d.signal.toFixed(2)}</b>·x<sub>0</sub> + `
        + `<span class="df-key df-key-noise"></span><b>${d.noise.toFixed(2)}</b>·noise. `
        + `Within ${NEAR} of a data point: ${pct(d.near)}.` + (readonly() ? '' : ' Click a step.');
}

// ---- math ----

function renderMath(el, s, d) {
    const sig = `${s.schedule}|${s.steps}|${d.t}|${d.phase}`;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    const b = d.run.sch.beta;
    el.innerHTML = `
        <h4><i class="fa fa-superscript"></i> The schedule</h4>
        <div class="math-formula-display"><code>α<sub>t</sub> = 1 − β<sub>t</sub>,&nbsp;&nbsp; ᾱ<sub>t</sub> = α<sub>1</sub> α<sub>2</sub> ⋯ α<sub>t</sub></code></div>
        <p class="formula-desc">${s.schedule === 'linear'
            ? 'Linear (as in DDPM): the noise rate grows linearly in time, ᾱ(s) = exp(−(0.1 s + 9.95 s²)) for s = t/T.'
            : 'Cosine (improved DDPM): ᾱ(s) = cos²(((s + 0.008)/1.008)·π/2), normalized; it keeps more signal early on.'}
        Both are defined for s from 0 to 1, so ${s.steps} steps end at ᾱ<sub>T</sub> = ${d.run.sch.abar[s.steps].toExponential(1)}: pure noise.
        Here β<sub>1</sub> = ${b[1].toFixed(4)} and β<sub>${s.steps}</sub> = ${b[s.steps].toFixed(3)}.</p>
        <h4>Forward, in one jump</h4>
        <div class="math-formula-display"><code>x<sub>t</sub> = √ᾱ<sub>t</sub> x<sub>0</sub> + √(1 − ᾱ<sub>t</sub>) ε,&nbsp;&nbsp; ε ~ N(0, I)</code></div>
        <p class="formula-desc">The page runs the chain x<sub>t</sub> = √α<sub>t</sub> x<sub>t−1</sub> + √β<sub>t</sub> z step by step; this formula gives the same spread at every t.
        Now: √ᾱ<sub>${d.t}</sub> = ${d.signal.toFixed(3)}, √(1 − ᾱ<sub>${d.t}</sub>) = ${d.noise.toFixed(3)}.</p>
        <h4>Reverse, one step</h4>
        <div class="math-formula-display"><code>x<sub>t−1</sub> = c<sub>0</sub> x̂<sub>0</sub>(x<sub>t</sub>, t) + c<sub>t</sub> x<sub>t</sub> + σ<sub>t</sub> z</code></div>
        <p class="formula-desc">c<sub>0</sub> = √ᾱ<sub>t−1</sub> β<sub>t</sub> / (1 − ᾱ<sub>t</sub>), c<sub>t</sub> = √α<sub>t</sub> (1 − ᾱ<sub>t−1</sub>) / (1 − ᾱ<sub>t</sub>),
        σ<sub>t</sub>² = β<sub>t</sub> (1 − ᾱ<sub>t−1</sub>) / (1 − ᾱ<sub>t</sub>): the mean and spread of x<sub>t−1</sub> given x<sub>t</sub> and a guess x̂<sub>0</sub> of the clean point.</p>
        <h4>The denoiser</h4>
        <div class="math-formula-display"><code>x̂<sub>0</sub>(x, t) = Σ<sub>i</sub> w<sub>i</sub> [ x<sub>i</sub> + (a h² / v)(x − a x<sub>i</sub>) ],&nbsp;&nbsp; w<sub>i</sub> ∝ exp(−|x − a x<sub>i</sub>|² / 2v)</code></div>
        <p class="formula-desc">a = √ᾱ<sub>t</sub>, v = a²h² + 1 − ᾱ<sub>t</sub>, h = ${BLUR}. This is the best possible guess E[x<sub>0</sub> | x<sub>t</sub>] when the data are the 300 points each blurred by h.
        A real model learns it with a network ε<sub>θ</sub>(x<sub>t</sub>, t), trained on L = E ‖ε − ε<sub>θ</sub>(√ᾱ<sub>t</sub> x<sub>0</sub> + √(1 − ᾱ<sub>t</sub>) ε, t)‖²; the two are linked by x̂<sub>0</sub> = (x<sub>t</sub> − √(1 − ᾱ<sub>t</sub>) ε<sub>θ</sub>) / √ᾱ<sub>t</sub>.</p>`;
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

defineViz({
    id: 'diffusion',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { speed: 9 },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#df-badge', render: renderBadge },
        plot: { el: '#df-plot', figure: true, render: renderPlot },
        play: {
            el: '#df-play',
            controls: [[{ type: 'playback', key: 'k', count: st => frameCount(st), doneLabel: 'done' },
                        { type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1 }]],
        },
        schedule: { el: '#df-schedule', render: renderSchedule },
        settings: {
            el: '#df-settings',
            controls: [
                [{ type: 'select', key: 'dist', label: 'Data', options: DIST_ORDER.map(k => ({ value: k, label: DISTS[k].label })), patch: v => ({ dist: v, pick: null }) },
                 { type: 'segmented', key: 'mode', label: 'Process', options: Object.keys(MODES).map(k => ({ value: k, label: MODES[k].label })), patch: v => ({ mode: v, k: 0 }) }],
                [{ type: 'segmented', key: 'schedule', label: 'Schedule', options: Object.keys(SCHEDULES).map(k => ({ value: k, label: SCHEDULES[k].label })) },
                 { type: 'slider', key: 'steps', label: 'Steps T', min: 10, max: 200, step: 10, patch: v => ({ steps: v, k: 0 }) }],
                [{ type: 'button', label: 'New noise', icon: 'fa-random', onClick: viz => viz.set({ seed: viz.state.seed + 1 }) },
                 { type: 'toggle', key: 'data', label: 'Show the data' },
                 { type: 'toggle', key: 'field', label: 'Denoiser arrows', hidden: st => st.mode === 'forward' }],
            ],
        },
        math: { el: '#df-math', render: renderMath },
    },
});
