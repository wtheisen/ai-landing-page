/**
 * Support vector machine visualizer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/svm-model.js (pure, tested in tests/svm-model.test.cjs); this file is views and wiring.
 *
 * Parts: plot, tools, controls, model, point.  e.g. svm.html?embed=part&parts=plot,controls
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, KERNELS, MAX_CLASSES, decisionGrid, pointsOf, derive,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState } from './svm-model.js';

const col = (name, a) => window.EAIColor(name, a);
const classColor = (c, a) => col('class-' + c, a);
const r3 = v => Math.round(v * 1000) / 1000;
const fmt = x => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2));
const signed = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3);

// ---- plot geometry: the unit square, centred in the canvas, same scale on both axes ----

function frame(w, h) {
    const pad = Math.max(6, Math.min(w, h) * 0.02), S = Math.min(w, h) - 2 * pad;
    const ox = (w - S) / 2, oy = (h - S) / 2;
    return { S, ox, oy, px: (x, y) => [ox + x * S, oy + (1 - y) * S], data: (X, Y) => [(X - ox) / S, 1 - (Y - oy) / S] };
}

// The grid is costly, so it is cached by everything it depends on; while a point is dragged it is coarser.
let gridCache = { key: '', grid: null, image: null };
function gridFor(d, N, theme) {
    const key = JSON.stringify([d.points, d.opts, N]);
    if (gridCache.key !== key) gridCache = { key, grid: decisionGrid(d.points, d.model, d.opts, N), image: null, theme: null };
    if (gridCache.theme !== theme) {
        const g = gridCache.grid, c = document.createElement('canvas');
        c.width = N; c.height = N;
        const ctx = c.getContext('2d');
        for (let i = 0; i < N * N; i++) { ctx.fillStyle = classColor(g.winner[i], 0.16); ctx.fillRect(i % N, Math.floor(i / N), 1, 1); }
        gridCache.image = c; gridCache.theme = theme;
    }
    return gridCache;
}

/**
 * Marching squares: the line where v(r, c) = 0 on an N×N grid, as segments in unit-square coordinates.
 * keep(r, c) can limit it to some cells.
 */
function contour(N, v, keep) {
    const segs = [], at = (r, c) => [c / (N - 1), 1 - r / (N - 1)];
    const cross = (r1, c1, r2, c2) => {
        const a = v(r1, c1), b = v(r2, c2);
        if ((a > 0) === (b > 0)) return null;
        const t = a / (a - b), p = at(r1, c1), q = at(r2, c2);
        return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    };
    for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++) {
        if (keep && !keep(r, c)) continue;
        const e = [cross(r, c, r, c + 1), cross(r, c + 1, r + 1, c + 1), cross(r + 1, c + 1, r + 1, c), cross(r + 1, c, r, c)].filter(Boolean);
        if (e.length >= 2) segs.push([e[0], e[1]]);
        if (e.length === 4) segs.push([e[2], e[3]]);
    }
    return segs;
}

function strokeSegs(ctx, f, segs) {
    ctx.beginPath();
    segs.forEach(([a, b]) => { const p = f.px(a[0], a[1]), q = f.px(b[0], b[1]); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); });
    ctx.stroke();
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const f = frame(width, height), unit = f.S / 500;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('sunken'); ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(f.ox, f.oy, f.S, f.S);

    const model = d.model;
    if (model) {
        const N = viz.ui.dragging ? 60 : 120;
        const g = gridFor(d, N, document.documentElement.getAttribute('data-theme'));
        if (s.regions) { ctx.imageSmoothingEnabled = true; ctx.drawImage(g.image, f.ox, f.oy, f.S, f.S); }
        ctx.save();
        ctx.beginPath(); ctx.rect(f.ox, f.oy, f.S, f.S); ctx.clip();
        const F = g.grid.f, idx = (r, c) => r * N + c;
        if (model.machines.length === 1) {
            if (s.margin) {
                ctx.strokeStyle = col('ink-soft', 0.7); ctx.lineWidth = Math.max(1.2, 1.6 * unit); ctx.setLineDash([7 * unit + 2, 5 * unit + 2]);
                strokeSegs(ctx, f, contour(N, (r, c) => F[0][idx(r, c)] - 1));
                strokeSegs(ctx, f, contour(N, (r, c) => F[0][idx(r, c)] + 1));
                ctx.setLineDash([]);
            }
            ctx.strokeStyle = col('ink'); ctx.lineWidth = Math.max(2, 2.6 * unit);
            strokeSegs(ctx, f, contour(N, (r, c) => F[0][idx(r, c)]));
        } else {
            // between each pair of classes, where their scores are equal, in cells where those two are the winners
            const W = g.grid.winner;
            ctx.strokeStyle = col('ink'); ctx.lineWidth = Math.max(2, 2.4 * unit);
            model.machines.forEach((ma, a) => model.machines.forEach((mb, b) => {
                if (b <= a) return;
                const keep = (r, c) => {
                    const w = [W[idx(r, c)], W[idx(r, c + 1)], W[idx(r + 1, c)], W[idx(r + 1, c + 1)]];
                    return w.includes(ma.cls) && w.includes(mb.cls);
                };
                strokeSegs(ctx, f, contour(N, (r, c) => F[a][idx(r, c)] - F[b][idx(r, c)], keep));
            }));
        }
        ctx.restore();
    }
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(f.ox + 0.5, f.oy + 0.5, f.S - 1, f.S - 1);

    // points; support vectors ringed; the picked point marked
    const pr = Math.max(3, 5.5 * unit), svSet = new Set(model && s.sv ? model.sv : []);
    d.points.forEach((p, i) => {
        const [x, y] = f.px(p[0], p[1]);
        if (svSet.has(i)) { ctx.beginPath(); ctx.arc(x, y, pr + 3.5 * unit + 2, 0, 2 * Math.PI); ctx.strokeStyle = col('purple-mid'); ctx.lineWidth = Math.max(2, 2.5 * unit); ctx.stroke(); }
        ctx.beginPath(); ctx.arc(x, y, pr, 0, 2 * Math.PI);
        ctx.fillStyle = classColor(p[2]); ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = col('surface'); ctx.stroke();
        if (s.pick === i) { ctx.beginPath(); ctx.arc(x, y, pr + 8 * unit + 4, 0, 2 * Math.PI); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 3; ctx.stroke(); }
    });

    el.querySelector('.svm-caption').textContent = caption(s, d);
    const legend = el.querySelector('.svm-legend'), key = [d.classes, s.sv, s.margin, model && model.machines.length].join();
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = Array.from({ length: d.classes }, (_, c) => `<span class="svm-key"><i class="svm-dot" style="background:var(--viz-class-${c})"></i>Class ${c + 1}</span>`).join('')
            + (s.sv ? '<span class="svm-key"><i class="svm-ring"></i>Support vector</span>' : '')
            + '<span class="svm-key"><i class="svm-line"></i>Boundary</span>'
            + (s.margin && (!model || model.machines.length === 1) ? '<span class="svm-key"><i class="svm-line svm-line-dash"></i>Margin (f = ±1)</span>' : '');
    }
}

function caption(s, d) {
    if (!d.points.length) return 'No points. Choose Add above the plot, then tap to place some of two classes or more.';
    if (!d.model) return 'Add points of a second class to train the machine.';
    const k = KERNELS[s.kernel].label, parts = [`${k} kernel, C = ${fmt(d.opts.C)}`];
    if (s.kernel === 'rbf') parts.push(`γ = ${fmt(d.opts.gamma)}`);
    if (s.kernel === 'polynomial') parts.push(`degree ${s.degree}`);
    const sv = d.model.sv.length;
    return `${parts.join(', ')}: ${sv} support vector${sv === 1 ? '' : 's'}, ${Math.round(100 * d.accuracy)}% of points on the right side`
        + (d.margin ? `, margin width ${d.margin.toFixed(3)}.` : '.');
}

// ---- plot interaction: one pointer, Pencil, finger or mouse ----

function bindPlot(viz) {
    const canvas = document.getElementById('svm-canvas');
    canvas.style.touchAction = 'none';
    let drag = -1;
    const at = e => {
        const r = canvas.getBoundingClientRect(), f = frame(r.width, r.height);
        const [x, y] = f.data(e.clientX - r.left, e.clientY - r.top);
        return { x, y, f, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
    };
    const nearest = p => {
        const pts = pointsOf(viz.state), reach = 16 / p.f.S;
        let best = -1, bd = reach;
        pts.forEach((q, i) => { const dd = Math.hypot(q[0] - p.x, q[1] - p.y); if (dd < bd) { bd = dd; best = i; } });
        return best;
    };
    canvas.addEventListener('pointerdown', e => {
        const p = at(e);
        if (!p.inside) return;
        const mode = viz.ui.mode;
        if (mode === 'move') {
            drag = nearest(p);
            viz.set({ pick: drag >= 0 ? drag : null });
            if (drag >= 0) { canvas.setPointerCapture(e.pointerId); viz.setUI({ dragging: true }); }
        } else if (mode === 'add') {
            viz.set(s => ({ points: [...pointsOf(s), [r3(p.x), r3(p.y), viz.ui.addClass]] }));
        } else if (mode === 'delete') {
            const i = nearest(p);
            if (i >= 0) viz.set(s => ({ points: pointsOf(s).filter((_, j) => j !== i), pick: s.pick === i ? null : s.pick > i ? s.pick - 1 : s.pick }));
        }
    });
    canvas.addEventListener('pointermove', e => {
        if (drag < 0) return;
        const p = at(e), x = r3(Math.max(0, Math.min(1, p.x))), y = r3(Math.max(0, Math.min(1, p.y)));
        viz.set(s => ({ points: pointsOf(s).map((q, i) => (i === drag ? [x, y, q[2]] : q)) }));
    });
    const end = () => { if (drag >= 0) { drag = -1; viz.setUI({ dragging: false }); } };
    ['pointerup', 'pointercancel'].forEach(ev => canvas.addEventListener(ev, end));
}

// ---- side views ----

function renderModel(el, s, d) {
    if (!d.model) { el.innerHTML = '<p class="svm-empty">Points of at least two classes are needed to train the machine.</p>'; return; }
    const m = d.model, binary = m.machines.length === 1;
    const rows = [
        ['Points', d.points.length], ['Classes', m.classes.length], ['Support vectors', m.sv.length],
        ['Training accuracy', Math.round(100 * d.accuracy) + '%'],
        ['Margin width 2/‖w‖', d.margin ? d.margin.toFixed(3) : binary ? 'linear kernel only' : 'two classes only'],
    ];
    const machine = mm => {
        const name = binary ? `Class ${m.classes[0] + 1} (f > 0) against class ${m.classes[1] + 1} (f < 0)` : `Class ${mm.cls + 1} against the rest`;
        return `<div class="svm-machine"><div class="svm-machine-name"><i class="svm-dot" style="background:var(--viz-class-${mm.cls})"></i>${name}</div>`
            + `<table class="table table-condensed svm-table"><tbody><tr><td>Support vectors</td><td class="svm-num">${mm.sv.length}</td></tr>`
            + `<tr><td>Bias b</td><td class="svm-num">${mm.bias.toFixed(3)}</td></tr>`
            + (mm.w ? `<tr><td>Weights w</td><td class="svm-num">(${mm.w[0].toFixed(3)}, ${mm.w[1].toFixed(3)})</td></tr>` : '')
            + '</tbody></table></div>';
    };
    el.innerHTML = `<table class="table table-condensed svm-table"><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td class="svm-num">${v}</td></tr>`).join('')}</tbody></table>`
        + `<p class="svm-formula">${s.kernel === 'linear' ? 'f(x) = w·x + b' : 'f(x) = Σ αᵢ yᵢ K(xᵢ, x) + b'}, with ${KERNELS[s.kernel].formula}.`
        + ` ${binary ? 'The class is the sign of f.' : 'Each class has its own f; the largest wins.'}</p>`
        + m.machines.map(machine).join('');
}

function renderPoint(el, s, d) {
    const k = d.pick;
    if (!k) { el.innerHTML = '<p class="svm-empty">With Move chosen above the plot, tap a point to see how its score adds up.</p>'; return; }
    const binary = d.model.machines.length === 1;
    const block = mm => {
        const top = mm.terms.slice(0, 4), rest = mm.terms.length - top.length;
        const label = binary ? 'f(x)' : `f<sub>${mm.cls + 1}</sub>(x)`;
        return `<div class="svm-machine">${binary ? '' : `<div class="svm-machine-name"><i class="svm-dot" style="background:var(--viz-class-${mm.cls})"></i>Class ${mm.cls + 1} against the rest</div>`}`
            + '<table class="table table-condensed svm-table"><tbody>'
            + top.map(t => `<tr><td>α·y·K(x<sub>${t.i + 1}</sub>, x) = ${t.alpha.toFixed(2)} · ${t.y > 0 ? '+1' : '−1'} · ${t.k.toFixed(3)}</td><td class="svm-num">${signed(t.c)}</td></tr>`).join('')
            + (rest > 0 ? `<tr class="svm-muted"><td>${rest} more support vector${rest === 1 ? '' : 's'}</td><td class="svm-num">${signed(mm.terms.slice(4).reduce((a, t) => a + t.c, 0))}</td></tr>` : '')
            + `<tr><td>bias b</td><td class="svm-num">${signed(mm.bias)}</td></tr>`
            + `<tr class="svm-total"><td>${label}</td><td class="svm-num">${signed(mm.f)}</td></tr></tbody></table></div>`;
    };
    const right = k.pred === k.p[2];
    el.innerHTML = `<p class="svm-point-head"><i class="svm-dot" style="background:var(--viz-class-${k.p[2]})"></i>Point ${k.i + 1}, class ${k.p[2] + 1}, at (${k.p[0].toFixed(2)}, ${k.p[1].toFixed(2)})`
        + `${k.sv ? ', a support vector' : ''}.</p>`
        + k.machines.map(block).join('')
        + `<p class="svm-verdict ${right ? 'ok' : 'bad'}">Predicted class ${k.pred + 1}: ${right ? 'right' : 'wrong'}.</p>`;
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'svm',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { mode: 'move', addClass: 0, dragging: false },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    views: {
        plot: { el: '#svm-plot', figure: true, render: renderPlot },
        tools: {
            el: '#svm-tools',
            controls: [[
                { key: 'mode', type: 'segmented', label: '', options: [
                    { value: 'move', icon: 'fa-hand-pointer', label: 'Move', title: 'Drag a point to move it; tap one to see its score' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a point' },
                    { value: 'delete', icon: 'fa-eraser', label: 'Delete', title: 'Tap a point to delete it' }] },
                { key: 'addClass', type: 'segmented', label: 'Class', options: Array.from({ length: MAX_CLASSES }, (_, c) => ({ value: c, swatch: `var(--viz-class-${c})`, title: `Add class ${c + 1} points` })),
                  hidden: (s, ui) => ui.mode !== 'add' },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every point', onClick: v => v.set({ dataset: 'custom', points: [], pick: null }) },
            ]],
        },
        controls: {
            el: '#svm-controls',
            controls: [
                [
                    { key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, x]) => ({ value, label: x.label })), patch: v => ({ dataset: v, points: null, pick: null }) },
                    { key: 'kernel', type: 'select', label: 'Kernel', options: Object.entries(KERNELS).map(([value, x]) => ({ value, label: x.label })) },
                    { type: 'button', icon: 'fa-shuffle', label: 'New sample', title: 'Draw a new random sample of this dataset', onClick: v => v.set(s => ({ seed: s.seed + 1, points: null, pick: null })),
                      hidden: s => s.dataset === 'custom' },
                ],
                [
                    { key: 'cLog', type: 'slider', label: 'C', min: -2, max: 3, step: 0.1, format: v => fmt(Math.pow(10, v)), title: 'How much a point inside the margin costs: small C, a wide soft margin; large C, a narrow hard one' },
                    { key: 'gammaLog', type: 'slider', label: 'γ', min: -2, max: 3, step: 0.1, format: v => fmt(Math.pow(10, v)), hidden: s => s.kernel !== 'rbf', title: 'RBF width: large γ, each point reaches only its neighbours' },
                    { key: 'degree', type: 'stepper', label: 'Degree', min: 2, max: 6, hidden: s => s.kernel !== 'polynomial' },
                ],
                [
                    { key: 'regions', type: 'toggle', label: 'Decision regions' },
                    { key: 'margin', type: 'toggle', label: 'Margin', hidden: (s, ui, d) => !!(d.model && d.model.machines.length > 1) },
                    { key: 'sv', type: 'toggle', label: 'Support vectors' },
                ],
            ],
        },
        model: { el: '#svm-model', render: renderModel },
        point: { el: '#svm-point', render: renderPoint },
    },
});

bindPlot(viz);
