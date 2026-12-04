/**
 * KNN classification visualizer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/knn-model.js (pure, tested in tests/knn-model.test.cjs); this file is views and wiring.
 *
 * Parts: plot, tools, controls, neighbors, compare.  e.g. knn.html?embed=part&parts=plot,controls
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, METRICS, MAX_K, classify, boundaryGrid, stepCount, pointsOf, derive } from './knn-model.js';

const col = (name, a) => window.EAIColor(name, a);
const classColor = (c, a) => col('class-' + c, a);
const r3 = v => Math.round(v * 1000) / 1000;

// ---- plot geometry: the unit square, centred in the canvas, same scale on both axes ----

function frame(w, h) {
    const pad = Math.max(6, Math.min(w, h) * 0.02), S = Math.min(w, h) - 2 * pad;
    const ox = (w - S) / 2, oy = (h - S) / 2;
    return { S, ox, oy, px: (x, y) => [ox + x * S, oy + (1 - y) * S], data: (X, Y) => [(X - ox) / S, 1 - (Y - oy) / S] };
}

/** Points within distance d of q, for the metric: a circle, a diamond or a square. */
function ballPath(ctx, f, q, d, metric) {
    const [cx, cy] = f.px(q[0], q[1]), r = d * f.S;
    ctx.beginPath();
    if (metric === 'manhattan') { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); }
    else if (metric === 'chebyshev') ctx.rect(cx - r, cy - r, 2 * r, 2 * r);
    else ctx.arc(cx, cy, r, 0, 2 * Math.PI);
}

// The decision regions are costly, so they are cached by everything they depend on.
let regionCache = { key: '', canvas: null };
function regions(points, opts, theme, classes) {
    const key = JSON.stringify([points, opts.k, opts.metric, opts.weighted, theme, classes]);
    if (regionCache.key === key) return regionCache.canvas;
    const N = 72, g = boundaryGrid(points, opts, N, N);
    const c = document.createElement('canvas'); c.width = N; c.height = N;
    const ctx = c.getContext('2d');
    for (let i = 0; i < N * N; i++) {
        if (g.winner[i] < 0) continue;
        ctx.fillStyle = classColor(g.winner[i], 0.10 + 0.22 * g.confidence[i]);
        ctx.fillRect(i % N, Math.floor(i / N), 1, 1);
    }
    regionCache = { key, canvas: c };
    return c;
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const f = frame(width, height);
    const unit = f.S / 500;                       // sizes scale with the plot, so a small slide frame stays legible
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('sunken'); ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(f.ox, f.oy, f.S, f.S);

    if (s.boundaries && d.points.length) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(regions(d.points, d.opts, document.documentElement.getAttribute('data-theme'), d.classes), f.ox, f.oy, f.S, f.S);
    }
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let t = 0.25; t < 1; t += 0.25) {
        ctx.beginPath(); ctx.moveTo(f.ox + t * f.S, f.oy); ctx.lineTo(f.ox + t * f.S, f.oy + f.S);
        ctx.moveTo(f.ox, f.oy + t * f.S); ctx.lineTo(f.ox + f.S, f.oy + t * f.S); ctx.stroke();
    }
    ctx.strokeStyle = col('axis'); ctx.strokeRect(f.ox + 0.5, f.oy + 0.5, f.S - 1, f.S - 1);

    const res = d.result, view = d.view;
    const picked = res ? res.neighbors.slice(0, view.picked) : [];
    const pickedSet = new Set(picked.map(n => n.i));

    // lines from the query: to every point while measuring, then to the neighbours picked so far
    if (res) {
        const [qx, qy] = f.px(s.query[0], s.query[1]);
        if (view.showAllDistances) {
            ctx.strokeStyle = col('muted', 0.25); ctx.lineWidth = 1;
            ctx.beginPath(); d.points.forEach(p => { const [x, y] = f.px(p[0], p[1]); ctx.moveTo(qx, qy); ctx.lineTo(x, y); }); ctx.stroke();
        }
        if (picked.length) {
            ballPath(ctx, f, s.query, picked[picked.length - 1].d, s.metric);
            ctx.fillStyle = col('navy', 0.06); ctx.fill();
            ctx.setLineDash([6 * unit + 2, 4 * unit + 2]); ctx.strokeStyle = col('navy', 0.75); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
            picked.forEach(n => {
                const [x, y] = f.px(n.x, n.y);
                ctx.strokeStyle = classColor(n.c, 0.9); ctx.lineWidth = Math.max(1.5, 2 * unit);
                ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(x, y); ctx.stroke();
            });
        }
    }

    // training points
    const pr = Math.max(3, 5 * unit);
    d.points.forEach((p, i) => {
        const [x, y] = f.px(p[0], p[1]);
        ctx.beginPath(); ctx.arc(x, y, pr, 0, 2 * Math.PI);
        ctx.fillStyle = classColor(p[2], res && !pickedSet.has(i) && view.picked ? 0.55 : 1); ctx.fill();
        ctx.lineWidth = pickedSet.has(i) ? 2 : 1; ctx.strokeStyle = pickedSet.has(i) ? col('ink') : col('surface'); ctx.stroke();
        if (viz.ui.hover === i) { ctx.beginPath(); ctx.arc(x, y, pr + 4, 0, 2 * Math.PI); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2.5; ctx.stroke(); }
    });

    // rank labels on the picked neighbours
    if (picked.length && picked.length <= 15) {
        ctx.font = `600 ${Math.max(9, Math.round(10 * unit + 2))}px ${getComputedStyle(document.body).fontFamily}`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        picked.forEach((n, j) => { const [x, y] = f.px(n.x, n.y); ctx.fillStyle = col('ink-soft'); ctx.fillText(String(j + 1), x + pr + 1, y - pr + 2); });
    }

    // the query point: filled with the winning class once the vote is in
    if (s.query) {
        const [qx, qy] = f.px(s.query[0], s.query[1]), qr = pr * 1.7;
        ctx.beginPath(); ctx.moveTo(qx, qy - qr); ctx.lineTo(qx + qr, qy); ctx.lineTo(qx, qy + qr); ctx.lineTo(qx - qr, qy); ctx.closePath();
        ctx.fillStyle = res && view.voting && res.winner !== null ? classColor(res.winner) : col('surface'); ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = col('ink'); ctx.stroke();
    }

    // caption: what the picture shows right now
    const cap = el.querySelector('.knn-caption');
    cap.textContent = !d.points.length ? 'No training points. Choose Add above the plot, then tap to place some.'
        : !res ? 'Tap the plot to place a query point, or drag to move it.'
        : view.voting && res.winner !== null ? `k = ${res.k}: class ${res.winner + 1} wins, ${voteText(res, s.weighted)}` + (res.tied ? '. Tie broken by the nearest neighbour.' : '.')
        : view.text + '.';

    // legend: the classes in play, the query, the neighbourhood
    const legend = el.querySelector('.knn-legend');
    const key = d.classes + s.metric;
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = Array.from({ length: d.classes }, (_, c) => `<span class="knn-key"><i class="knn-dot" style="background:var(--viz-class-${c})"></i>Class ${c + 1}</span>`).join('')
            + '<span class="knn-key"><i class="knn-query"></i>Query</span>'
            + `<span class="knn-key"><i class="knn-ball knn-ball-${s.metric}"></i>Neighbourhood</span>`;
    }
}

function voteText(res, weighted) {
    const v = res.votes[res.winner], total = Object.values(res.votes).reduce((a, b) => a + b, 0);
    return weighted ? `${Math.round(100 * v / total)}% of the weighted vote` : `${v} of ${res.k} votes`;
}

// ---- plot interaction: one pointer, Pencil, finger or mouse ----

function bindPlot(viz) {
    const canvas = document.getElementById('knn-canvas');
    canvas.style.touchAction = 'none';
    let dragging = false;
    const at = e => {
        const r = canvas.getBoundingClientRect(), f = frame(r.width, r.height);
        const [x, y] = f.data(e.clientX - r.left, e.clientY - r.top);
        return { x, y, f, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
    };
    const act = (e, first) => {
        const p = at(e);
        const mode = viz.ui.mode;
        if (mode === 'classify') {
            if (!first && !dragging) return;
            viz.set({ query: [r3(Math.max(0, Math.min(1, p.x))), r3(Math.max(0, Math.min(1, p.y)))], step: null });
        } else if (first && p.inside && mode === 'add') {
            viz.set(s => ({ points: [...pointsOf(s), [r3(p.x), r3(p.y), viz.ui.addClass]], step: null }));
        } else if (first && mode === 'delete') {
            const pts = pointsOf(viz.state), reach = 14 / p.f.S;
            let best = -1, bd = reach;
            pts.forEach((q, i) => { const dd = Math.hypot(q[0] - p.x, q[1] - p.y); if (dd < bd) { bd = dd; best = i; } });
            if (best >= 0) viz.set({ points: pts.filter((_, i) => i !== best), step: null });
        }
    };
    canvas.addEventListener('pointerdown', e => {
        if (!at(e).inside) return;
        dragging = viz.ui.mode === 'classify';
        canvas.setPointerCapture(e.pointerId);
        act(e, true);
    });
    canvas.addEventListener('pointermove', e => { if (dragging) act(e, false); });
    ['pointerup', 'pointercancel'].forEach(ev => canvas.addEventListener(ev, () => { dragging = false; }));
}

// ---- side views ----

function renderNeighbors(el, s, d, viz) {
    const res = d.result;
    if (!res) { el.innerHTML = '<p class="knn-empty">Tap the plot to classify a point. Its k nearest neighbours are listed here.</p>'; return; }
    const shown = d.view.picked;
    const total = Object.values(res.votes).reduce((a, b) => a + b, 0) || 1;
    const bars = Object.keys(res.votes).map(Number).sort((a, b) => res.votes[b] - res.votes[a]).map(c =>
        `<div class="knn-vote${c === res.winner && d.view.voting ? ' win' : ''}"><span class="knn-vote-label"><i class="knn-dot" style="background:var(--viz-class-${c})"></i>Class ${c + 1}</span>`
        + `<span class="knn-vote-bar"><span style="width:${(100 * res.votes[c] / total).toFixed(1)}%;background:var(--viz-class-${c})"></span></span>`
        + `<span class="knn-num">${s.weighted ? res.votes[c].toFixed(1) : res.votes[c]}</span></div>`).join('');
    const rows = res.neighbors.map((n, j) =>
        `<tr data-i="${n.i}" class="${j < shown ? '' : 'knn-later'}${viz.ui.hover === n.i ? ' knn-hover' : ''}"><td class="knn-num">${j + 1}</td>`
        + `<td><i class="knn-dot" style="background:var(--viz-class-${n.c})"></i> ${n.c + 1}</td>`
        + `<td class="knn-num">${n.d.toFixed(3)}</td>${s.weighted ? `<td class="knn-num">${(1 / Math.max(n.d, 1e-6)).toFixed(1)}</td>` : ''}`
        + `<td class="knn-num">(${n.x.toFixed(2)}, ${n.y.toFixed(2)})</td></tr>`).join('');
    el.innerHTML = `<div class="knn-votes">${bars}</div>`
        + `<table class="table table-condensed knn-table"><thead><tr><th>#</th><th>Class</th><th>Distance</th>${s.weighted ? '<th>Weight</th>' : ''}<th>Point</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function bindNeighbors(viz) {
    const el = document.getElementById('knn-neighbors');
    const pick = e => { const tr = e.target.closest('tr[data-i]'); return tr ? Number(tr.dataset.i) : null; };
    el.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') viz.setUI({ hover: pick(e) }); });
    el.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    el.addEventListener('click', e => { const i = pick(e); viz.setUI({ hover: viz.ui.hover === i ? null : i }); });
}

function renderCompare(el, s, d) {
    if (!s.query || !d.points.length) { el.innerHTML = '<p class="knn-empty">Place a query point to see how k and the distance change its label.</p>'; return; }
    const ks = [1, 3, 5, 7, 9, 15].filter(k => k <= d.points.length);
    const metrics = Object.keys(METRICS);
    const cell = (k, m) => {
        const r = classify(s.query, d.points, { k, metric: m, weighted: s.weighted });
        const on = k === s.k && m === s.metric;
        return `<td class="${on ? 'knn-current' : ''}"><i class="knn-dot" style="background:var(--viz-class-${r.winner})"></i> ${r.winner + 1}<span class="knn-conf"> ${Math.round(100 * r.confidence)}%</span></td>`;
    };
    el.innerHTML = `<table class="table table-condensed knn-table"><thead><tr><th>k</th>${metrics.map(m => `<th>${m[0].toUpperCase() + m.slice(1)}</th>`).join('')}</tr></thead>`
        + `<tbody>${ks.map(k => `<tr><td class="knn-num">${k}</td>${metrics.map(m => cell(k, m)).join('')}</tr>`).join('')}</tbody></table>`
        + `<p class="knn-note">Predicted class and the share of the ${s.weighted ? 'weighted ' : ''}vote it won. The outlined cell is the current setting.</p>`;
}

// ---- the visualizer ----

const datasetOptions = Object.entries(DATASETS).map(([value, d]) => ({ value, label: d.label }));

const viz = defineViz({
    id: 'knn',
    version: 1,
    state: { dataset: 'moons', seed: 1, n: 100, points: null, k: 3, metric: 'euclidean', weighted: false, boundaries: false, query: null, step: null },
    ui: { mode: 'classify', addClass: 0, hover: null, playing: false, speed: 5 },
    // links from before the rebuild: knn.html?dataset-select=xor&distance-metric=manhattan&...
    legacy: { 'dataset-select': 'dataset', dataset: 'dataset', 'distance-metric': 'metric', 'show-boundaries': 'boundaries', 'weighted-knn': 'weighted' },
    normalize(s) {
        const q = Array.isArray(s.query) && s.query.length === 2 && s.query.every(Number.isFinite) ? s.query.map(v => r3(Math.max(0, Math.min(1, v)))) : null;
        const points = Array.isArray(s.points) ? s.points.filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)).map(p => [r3(p[0]), r3(p[1]), Math.max(0, Math.min(9, Math.round(p[2])))]) : null;
        const n = Math.max(10, Math.min(400, Math.round(s.n) || 100));
        const count = stepCount(Math.min(s.k, (points || []).length || n));
        const step = q && Number.isInteger(s.step) && s.step >= 0 && s.step < count ? s.step : null;
        return { ...s, n, seed: Math.max(1, Math.round(s.seed) || 1), points, query: q, step };
    },
    derive,
    views: {
        plot: { el: '#knn-plot', figure: true, render: renderPlot },
        tools: {
            el: '#knn-tools',
            controls: [[
                { key: 'mode', type: 'segmented', label: '', options: [
                    { value: 'classify', icon: 'fa-crosshairs', label: 'Classify', title: 'Tap or drag to place the query point' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a training point' },
                    { value: 'delete', icon: 'fa-eraser', label: 'Delete', title: 'Tap a training point to delete it' }] },
                { key: 'addClass', type: 'segmented', label: 'Class', options: [0, 1, 2].map(c => ({ value: c, swatch: `var(--viz-class-${c})`, title: `Add class ${c + 1} points` })),
                  hidden: (s, ui) => ui.mode !== 'add' },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every training point', onClick: v => v.set({ dataset: 'custom', points: [], step: null }) },
            ]],
        },
        controls: {
            el: '#knn-controls',
            controls: [
                [
                    { key: 'dataset', type: 'select', label: 'Dataset', options: datasetOptions, patch: v => ({ dataset: v, points: null, step: null }) },
                    { key: 'metric', type: 'select', label: 'Distance', options: Object.keys(METRICS).map(m => ({ value: m, label: m[0].toUpperCase() + m.slice(1) })), patch: v => ({ metric: v, step: null }) },
                    { type: 'button', icon: 'fa-shuffle', label: 'New sample', title: 'Draw a new random sample of this dataset', onClick: v => v.set(s => ({ seed: s.seed + 1, points: null, step: null })),
                      hidden: s => s.dataset === 'custom' },
                ],
                [
                    { key: 'k', type: 'stepper', label: 'k', min: 1, max: MAX_K, patch: v => ({ k: v, step: null }) },
                    { key: 'weighted', type: 'toggle', label: 'Weighted vote' },
                    { key: 'boundaries', type: 'toggle', label: 'Decision regions' },
                ],
                [
                    { type: 'playback', key: 'step', count: (s, d) => (d.result ? stepCount(d.result.k) : 0), doneLabel: 'the answer' },
                    { key: 'speed', type: 'slider', icon: 'fa-gauge', label: '', min: 1, max: 10, title: 'Playback speed', hidden: (s, ui, d) => !d.result },
                ],
            ],
        },
        neighbors: { el: '#knn-neighbors', render: renderNeighbors },
        compare: { el: '#knn-compare', render: renderCompare },
    },
});

bindPlot(viz);
viz.ready.then(() => bindNeighbors(viz));
