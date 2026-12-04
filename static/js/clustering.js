/**
 * K-means clustering visualizer, on the shared runtime (static/js/lib/viz-runtime.js). The algorithm, the run and
 * the state are in clustering-model.js. Parts: tools, plot, data, play (group controls = data + play), metrics, stage.
 * Playback is local to the copy that runs it; the stages travel through the state, so a mirror follows.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, MAX_POINTS, K_MIN, K_MAX, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState,
         derive, pointsOf, startOf, nearest, nextStage } from './clustering-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f3 = v => v.toFixed(3);
const r4 = v => Math.round(v * 1e4) / 1e4;
const clusterColor = (k, a) => col('class-' + k, a);

// ---- playback ----

let timer = 0, ticking = false;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function advance(viz, kind) {
    const d = viz.derived();
    const to = nextStage(d.run, viz.state.step, kind);
    if (to !== viz.state.step) viz.set({ step: to });
}
function play(viz) {
    if (timer) return stop(viz);
    const d = viz.derived();
    if (d.few) return;
    if (d.finished) viz.set({ step: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        if (viz.derived().finished) return stop(viz);
        ticking = true; advance(viz, 'stage'); ticking = false;
        timer = setTimeout(tick, Math.max(120, 1300 - viz.ui.speed * 115));
    };
    tick();
}

// ---- the plot ----

const plot = { P: null, inv: null, points: [], centroids: [], k: 1 };

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const k = Math.min(W / 560, H / 480), padL = 34 * k + 8, padB = 24 * k + 8, padT = 14, padR = 14;
    const pw = W - padL - padR, ph = H - padT - padB;
    const P = (x, y) => ({ x: padL + x * pw, y: padT + (1 - y) * ph });
    Object.assign(plot, { P, inv: (x, y) => [(x - padL) / pw, 1 - (y - padT) / ph], points: [], centroids: [], k });
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    const C = d.centroids, assigned = d.stage.phase !== 'start';

    if (s.voronoi && C.length) {
        const G = 200, off = renderPlot.off || (renderPlot.off = document.createElement('canvas'));
        off.width = off.height = G;
        const o = off.getContext('2d'), img = o.createImageData(G, G);
        const rgb = C.map((_, i) => rgbOf(clusterColor(i)));
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
            const c = rgb[nearest([(i + 0.5) / G, 1 - (j + 0.5) / G], C)], at = (j * G + i) * 4;
            img.data[at] = c[0]; img.data[at + 1] = c[1]; img.data[at + 2] = c[2]; img.data[at + 3] = 40;
        }
        o.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, padL, padT, pw, ph);
        ctx.imageSmoothingEnabled = true;
    }

    // grid and axes
    ctx.font = `${Math.max(9, 10 * k)}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.fillStyle = col('muted');
    for (let v = 0; v <= 1.0001; v += 0.2) {
        const a = P(v, 0), b = P(0, v);
        ctx.strokeStyle = col('grid', 0.6); ctx.lineWidth = 0.5; ctx.setLineDash([2, 4]);
        if (v > 0) { ctx.beginPath(); ctx.moveTo(a.x, padT); ctx.lineTo(a.x, padT + ph); ctx.moveTo(padL, b.y); ctx.lineTo(padL + pw, b.y); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.textAlign = 'center'; ctx.fillText(v.toFixed(1), a.x, padT + ph + 14 * k + 4);
        ctx.textAlign = 'right'; ctx.fillText(v.toFixed(1), padL - 6, b.y + 4);
    }
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(padL, padT, pw, ph);

    // centroid trails
    if (s.history && d.trail.length > 1) {
        C.forEach((_, c) => {
            ctx.strokeStyle = clusterColor(c, 0.6); ctx.fillStyle = clusterColor(c, 0.6); ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
            ctx.beginPath();
            d.trail.forEach((cs, t) => { const q = P(...cs[c]); t ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
            ctx.stroke(); ctx.setLineDash([]);
            d.trail.slice(0, -1).forEach(cs => { const q = P(...cs[c]); ctx.beginPath(); ctx.arc(q.x, q.y, 3, 0, 2 * Math.PI); ctx.fill(); });
        });
    }

    // on an assign stage, the points that changed cluster get a ring
    const prev = s.step > 0 ? d.run.stages[s.step - 1].labels : null;
    d.points.forEach((p, i) => {
        const q = P(p[0], p[1]), l = d.labels[i];
        plot.points.push({ ...q, index: i });
        ctx.beginPath(); ctx.arc(q.x, q.y, 4.5, 0, 2 * Math.PI);
        ctx.fillStyle = assigned && l >= 0 ? clusterColor(l) : col('muted', 0.7); ctx.fill();
        ctx.strokeStyle = col('canvas'); ctx.lineWidth = 1.2; ctx.stroke();
        if (d.stage.phase === 'assign' && prev && prev[i] !== l && prev[i] >= 0) {
            ctx.beginPath(); ctx.arc(q.x, q.y, 7.5, 0, 2 * Math.PI); ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.2; ctx.stroke();
        }
    });

    // centroids: a diamond, with an arrow from where it was on an update stage
    if (d.stage.phase === 'update') {
        const before = d.run.stages[s.step - 1].centroids;
        C.forEach((c, i) => {
            const a = P(...before[i]), b = P(...c);
            if (Math.hypot(b.x - a.x, b.y - a.y) < 4) return;
            ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
            diamond(ctx, a, 5, col('canvas'), clusterColor(i, 0.6));
        });
    }
    C.forEach((c, i) => {
        const q = P(...c); plot.centroids.push({ ...q, index: i });
        diamond(ctx, q, 9, col('canvas'), clusterColor(i), d.sizes[i] === 0 && assigned);
    });

    el.querySelector('.cl-readout').textContent = readout(s, d);
    el.querySelector('.cl-hint').textContent = viz.ui.tool === 'add' ? 'Tap to add a point.' : viz.ui.tool === 'delete' ? 'Tap a point to delete it.'
        : 'Drag a centroid to choose where the run starts. Add and Delete edit the data.';
    el.querySelector('.cl-empty').hidden = d.points.length > 0;
}

function diamond(ctx, q, r, fill, ring, dashed) {
    ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = fill; ctx.strokeStyle = ring; ctx.lineWidth = 3; if (dashed) ctx.setLineDash([3, 2]);
    ctx.beginPath(); ctx.rect(-r / 1.4, -r / 1.4, 2 * r / 1.4, 2 * r / 1.4); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]); ctx.strokeStyle = col('ink'); ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
}

function rgbOf(css) {
    const cv = rgbOf.cv || (rgbOf.cv = document.createElement('canvas').getContext('2d'));
    cv.clearRect(0, 0, 1, 1); cv.fillStyle = css; cv.fillRect(0, 0, 1, 1);
    return cv.getImageData(0, 0, 1, 1).data;
}

function readout(s, d) {
    const st = d.stage;
    if (!d.points.length) return 'No points yet.';
    if (d.few) return `Add at least ${s.k} points for K = ${s.k}.`;
    if (st.phase === 'start') return 'Start: K centroids placed; no point is assigned yet.';
    if (st.phase === 'assign' && st.iteration === 1) return 'Iteration 1, assign: each point joins its nearest centroid.';
    if (st.phase === 'assign') return st.changed
        ? `Iteration ${st.iteration}, assign: ${st.changed} point${st.changed === 1 ? '' : 's'} changed cluster (ringed).`
        : `Iteration ${st.iteration}, assign: no point changed cluster. Converged.`;
    const far = Math.max(...st.moved);
    return `Iteration ${st.iteration}, update: each centroid moved to the mean of its points (largest move ${f3(far)}).`;
}

function bindPlot(viz) {
    const canvas = document.querySelector('#cl-plot canvas');
    const pos = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const hit = (list, p, within) => list.map(q => ({ ...q, dist: Math.hypot(q.x - p.x, q.y - p.y) })).sort((a, b) => a.dist - b.dist).find(q => q.dist < within);
    let drag = null;
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const p = pos(e), centroid = viz.ui.tool === 'inspect' ? hit(plot.centroids, p, 14) : null;
        drag = { p, centroid, moved: false };
        if (centroid) { stop(viz); canvas.setPointerCapture(e.pointerId); }
    });
    canvas.addEventListener('pointermove', e => {
        const p = pos(e);
        if (!drag) { canvas.style.cursor = viz.ui.tool !== 'inspect' ? 'crosshair' : hit(plot.centroids, p, 14) ? 'grab' : 'default'; return; }
        if (!drag.centroid || (!drag.moved && Math.hypot(p.x - drag.p.x, p.y - drag.p.y) < 3)) return;
        drag.moved = true;
        const [x, y] = plot.inv(p.x, p.y), C = viz.derived().centroids.map(c => [r4(c[0]), r4(c[1])]);
        C[drag.centroid.index] = [r4(clamp(x, 0, 1)), r4(clamp(y, 0, 1))];
        viz.set({ start: C, step: 0 });
    });
    const release = e => {
        const d = drag; drag = null;
        if (!d || d.centroid || e.type !== 'pointerup') return;
        const p = pos(e), tool = viz.ui.tool, s = viz.state, pts = pointsOf(s);
        const [x, y] = plot.inv(p.x, p.y);
        if (tool === 'add') {
            if (x < 0 || x > 1 || y < 0 || y > 1 || pts.length >= MAX_POINTS) return;
            stop(viz);
            viz.set({ dataset: 'custom', points: [...pts, [x, y]], start: s.start || startOf(s, pts), step: 0 });
        } else if (tool === 'delete') {
            const h = hit(plot.points, p, 16); if (!h) return;
            stop(viz);
            viz.set({ dataset: 'custom', points: pts.filter((_, i) => i !== h.index), start: s.start || startOf(s, pts), step: 0 });
        }
    };
    canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
}

// ---- playback, metrics, the stage explained ----

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.insertAdjacentHTML('afterbegin', '<div class="cl-play"><button type="button" class="btn btn-sm btn-success" data-act="play"></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="back" title="One stage back"><i class="fa fa-step-backward"></i> Back</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="next"></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="reset" title="Back to the starting centroids; the data stay"><i class="fa fa-undo"></i> Reset</button>'
            + '<span class="cl-speed" role="group" aria-label="Speed"><span>Speed</span><button type="button" class="btn btn-default btn-sm" data-act="slower" aria-label="Slower">−</button><output></output><button type="button" class="btn btn-default btn-sm" data-act="faster" aria-label="Faster">+</button></span></div>'
            + '<p class="cl-status" role="status"></p>');
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]'); if (!b) return;
            const a = b.dataset.act;
            if (a === 'play') play(viz);
            else if (a === 'next') { stop(viz); advance(viz, viz.ui.stepBy); }
            else if (a === 'back') { stop(viz); viz.set(st => ({ step: Math.max(0, st.step - 1) })); }
            else if (a === 'reset') { stop(viz); viz.set({ step: 0 }); }
            else viz.setUI({ speed: clamp(viz.ui.speed + (a === 'faster' ? 1 : -1), 1, 10) });
        });
    }
    const ui = viz.ui, st = d.stage;
    const pb = el.querySelector('[data-act="play"]');
    pb.innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    pb.disabled = d.few;
    const next = el.querySelector('[data-act="next"]');
    next.innerHTML = ui.stepBy === 'iteration' ? 'Next iteration <i class="fa fa-step-forward"></i>' : 'Next stage <i class="fa fa-step-forward"></i>';
    next.disabled = d.few || d.finished;
    el.querySelector('[data-act="back"]').disabled = s.step === 0;
    el.querySelector('[data-act="reset"]').disabled = s.step === 0;
    el.querySelector('output').textContent = ui.speed;
    el.querySelector('.cl-status').textContent = d.few ? `Need at least ${s.k} points.`
        : d.finished ? (d.run.converged ? `Converged after ${st.iteration} iteration${st.iteration === 1 ? '' : 's'}.` : `Stopped at the limit of ${st.iteration} iterations.`)
        : st.phase === 'start' ? 'Ready: the starting centroids.' : `Iteration ${st.iteration}: ${st.phase}.`;
}

function renderMetrics(el, s, d) {
    const st = d.stage, it = st.inertia;
    const rows = [['Points', d.points.length], ['K', s.k], ['Iteration', st.iteration || '–'],
        ['Inertia (WCSS)', it === null ? '–' : f3(it)], ['Converged', d.finished && d.run.converged ? 'Yes' : st.iteration ? 'Not yet' : '–']];
    el.querySelector('.cl-metrics').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    el.querySelector('.cl-sizes').innerHTML = st.phase === 'start' ? ''
        : d.sizes.map((n, k) => `<span class="cl-size${n ? '' : ' cl-size-empty'}"><i style="background:${clusterColor(k)}"></i>${n}</span>`).join('');
    const svg = el.querySelector('.cl-inertia'), L = d.inertias;
    svg.toggleAttribute('hidden', L.length < 1);
    if (!L.length) return;
    const max = Math.max(...L) || 1, x = i => 36 + i * 250 / Math.max(1, L.length - 1), y = v => 82 - v / max * 66;
    svg.innerHTML = `<path d="M36 12 V82 H290" fill="none" stroke="currentColor" opacity="0.5"/><text x="2" y="18">${max.toFixed(2)}</text><text x="20" y="84">0</text>`
        + `<text x="160" y="98" text-anchor="middle">Inertia after each assign</text>`
        + `<polyline points="${L.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" class="cl-inertia-line"/>`
        + L.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" class="cl-inertia-dot"><title>Iteration ${i + 1}: ${f3(v)}</title></circle>`).join('');
}

function renderStage(el, s, d) {
    const st = d.stage, names = d.centroids.map((_, k) => `<b style="color:${clusterColor(k)}">μ<sub>${k + 1}</sub></b>`);
    let html;
    if (!d.points.length || d.few) html = '<p>Add points (or pick a dataset) to run K-means.</p>';
    else if (st.phase === 'start') html = `<p><strong>Start.</strong> ${s.start ? 'The centroids are where you placed them.' : 'The centroids are placed at random inside the data’s range (New start draws again).'} No point belongs to a cluster yet.</p>`
        + `<p>${d.centroids.map((c, k) => `${names[k]} = (${f3(c[0])}, ${f3(c[1])})`).join('<br>')}</p>`;
    else if (st.phase === 'assign') html = `<p><strong>Iteration ${st.iteration}, assign.</strong> Each point joins its nearest centroid: C<sub>k</sub> = {x : ‖x − μ<sub>k</sub>‖ ≤ ‖x − μ<sub>j</sub>‖ for every j}.</p>`
        + `<p>${st.iteration === 1 ? 'This is the first assignment, so every point gets a cluster.' : st.changed ? `${st.changed} point${st.changed === 1 ? '' : 's'} changed cluster.` : 'No point changed cluster, so the centroids will not move again: the run has converged.'} Inertia is now ${f3(st.inertia)}.</p>`
        + (d.sizes.some(n => !n) ? '<p>A cluster with no points keeps its centroid where it is. A different start may avoid it.</p>' : '');
    else html = `<p><strong>Iteration ${st.iteration}, update.</strong> Each centroid moves to the mean of its points: μ<sub>k</sub> = (1/|C<sub>k</sub>|) Σ<sub>x ∈ C<sub>k</sub></sub> x.</p>`
        + `<p>${d.centroids.map((c, k) => `${names[k]} → (${f3(c[0])}, ${f3(c[1])}), moved ${f3(st.moved[k])}${d.sizes[k] ? '' : ' (no points: stays)'}`).join('<br>')}</p>`
        + `<p>Inertia is now ${f3(st.inertia)}. Moving to the mean never increases it.</p>`;
    el.innerHTML = html;
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'clustering',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { tool: 'inspect', playing: false, speed: 6, stepBy: 'stage' },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['data', 'play'] },
    views: {
        tools: {
            el: '#cl-tools',
            controls: [[
                { key: 'tool', type: 'segmented', label: '', options: [{ value: 'inspect', label: 'Move', title: 'Drag a centroid to choose the start' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a point' }, { value: 'delete', icon: 'fa-minus', label: 'Delete', title: 'Tap a point to delete it' }] },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every point', onClick: v => { stop(v); v.set({ dataset: 'custom', points: [], step: 0 }); } },
            ]],
        },
        plot: { el: '#cl-plot', figure: true, render: renderPlot },
        data: {
            el: '#cl-data',
            controls: [
                [{ key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, label]) => ({ value, label })),
                   patch: (v, s) => ({ dataset: v, points: v === 'custom' ? pointsOf(s) : null, start: null, step: 0 }) },
                 { key: 'n', type: 'stepper', label: 'Points', min: 30, max: MAX_POINTS, step: 30, hidden: s => s.dataset === 'custom', patch: v => ({ n: v, start: null, step: 0 }) },
                 { type: 'button', icon: 'fa-random', label: 'New data', hidden: s => s.dataset === 'custom', onClick: v => { stop(v); v.set(s => ({ seed: s.seed + 1, start: null, step: 0 })); } }],
                [{ key: 'k', type: 'stepper', label: 'K', min: K_MIN, max: K_MAX, step: 1, patch: v => ({ k: v, start: null, step: 0 }) },
                 { type: 'button', icon: 'fa-refresh', label: 'New start', title: 'Place the starting centroids at random again', onClick: v => { stop(v); v.set(s => ({ initSeed: s.initSeed + 1, start: null, step: 0 })); } }],
                [{ key: 'voronoi', type: 'toggle', label: 'Regions (Voronoi)' }, { key: 'history', type: 'toggle', label: 'Centroid trails' }],
            ],
        },
        play: {
            el: '#cl-play',
            render: renderPlay,
            controls: [[{ key: 'stepBy', type: 'select', label: 'Next goes', options: [{ value: 'stage', label: 'one stage (assign or update)' }, { value: 'iteration', label: 'one iteration' }] }]],
        },
        metrics: { el: '#cl-metrics', render: renderMetrics },
        stage: { el: '#cl-stage', render: renderStage },
    },
});

viz.on('change', () => { if (timer && !ticking) stop(viz); });
bindPlot(viz);
