/**
 * Linear transformations visualizer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/linear-transform-model.js (pure, tested); this file is views and wiring.
 *
 * Parts: plot, matrix, layers, chain, analysis (group: controls = matrix + layers).
 *   e.g. linear-transform.html?embed=part&parts=plot,matrix
 *
 * The state holds the matrix W. Each copy of the page animates its own drawing from what it showed to the new W, so a
 * mirror animates too without the animation's frames travelling between them.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { PRESETS, RANGE, ENTRY_MIN, ENTRY_MAX, MAX_CHAIN, mul, det, lerp, I, eigenvalues, eigenvectors, singularValues, rank,
         classify, matchPreset, compose, DATA_POINTS, matrixOf, entriesOf,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState } from './linear-transform-model.js';

const col = (name, a) => window.EAIColor(name, a);
const C = { e1: 'red', e2: 'blue', grid: 'blue', circle: 'gold-strong', eigen: 'purple', data: 'green' };
const f2 = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2), f3 = v => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);
const sameM = (A, B) => A.every((r, i) => r.every((v, j) => Math.abs(v - B[i][j]) < 1e-9));

// ---- the animation: local to this copy of the page ----

const anim = { shown: null, from: null, to: null, t0: 0, dur: 0, raf: 0 };
const durationOf = speed => 2200 - speed * 200;

/** The matrix to draw now, starting an animation when the target moved far (a slider's small steps are drawn at once). */
function shownMatrix(target, speed, redraw) {
    if (!anim.to) anim.shown = anim.to = target;   // the first drawing shows W at once
    if (!sameM(target, anim.to)) {
        const jump = Math.max(...target.flat().map((v, k) => Math.abs(v - anim.shown.flat()[k])));
        anim.from = anim.shown; anim.to = target; anim.t0 = performance.now(); anim.dur = jump > 0.3 ? durationOf(speed) : 0;
    }
    const t = anim.dur ? Math.min(1, (performance.now() - anim.t0) / anim.dur) : 1, e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    anim.shown = t >= 1 ? anim.to : lerp(anim.from, anim.to, e);
    cancelAnimationFrame(anim.raf);
    if (t < 1) anim.raf = requestAnimationFrame(redraw);
    return anim.shown;
}

// ---- the plot ----

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const scale = Math.min(width, height) / (2 * RANGE), cx = width / 2, cy = height / 2, unit = Math.min(width, height) / 500;
    const P = (x, y) => [cx + x * scale, cy - y * scale];
    const W = shownMatrix(matrixOf(s), s.speed, () => renderPlot(el, viz.state, viz.derived(), viz));
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, width, height);

    const path = (pts, close) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = P(...p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (close) ctx.closePath(); ctx.stroke(); };
    const arrow = (v, color, w) => {
        const [ox, oy] = P(0, 0), [x, y] = P(...v), a = Math.atan2(y - oy, x - ox), L = Math.hypot(x - ox, y - oy), h = Math.min(12 * unit + 4, L * 0.4);
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(x - Math.cos(a) * h * 0.6, y - Math.sin(a) * h * 0.6); ctx.stroke();
        if (L > 2) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - h * Math.cos(a - 0.4), y - h * Math.sin(a - 0.4)); ctx.lineTo(x - h * Math.cos(a + 0.4), y - h * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill(); }
    };
    const steps = [];
    for (let v = -RANGE; v <= RANGE + 1e-9; v += 0.5) steps.push(Math.round(v * 2) / 2);
    const line = (fixed, vertical, M) => Array.from({ length: 41 }, (_, i) => { const t = -RANGE + 2 * RANGE * i / 40; return mul(M, vertical ? [fixed, t] : [t, fixed]); });

    // the plane before: faint grid and axes
    ctx.lineWidth = 1;
    steps.forEach(v => { ctx.strokeStyle = col('ink', v === 0 ? 0.2 : 0.07); path(line(v, true, I())); path(line(v, false, I())); });
    if (s.grid) {
        ctx.lineWidth = Math.max(1, 1.4 * unit);
        steps.forEach(v => { ctx.strokeStyle = col(C.grid, v === 0 ? 0.6 : 0.25); path(line(v, true, W)); path(line(v, false, W)); });
    }
    const circle = M => Array.from({ length: 65 }, (_, i) => mul(M, [Math.cos(2 * Math.PI * i / 64), Math.sin(2 * Math.PI * i / 64)]));
    if (s.circle) {
        ctx.strokeStyle = col(C.circle, 0.35); ctx.lineWidth = 1; ctx.setLineDash([4, 4]); path(circle(I()), true); ctx.setLineDash([]);
        ctx.strokeStyle = col(C.circle); ctx.lineWidth = Math.max(1.5, 2.2 * unit); path(circle(W), true);
    }
    if (s.eigen) {
        // each eigenvector's line, and W v: the same direction, λ times as long
        ctx.font = `600 ${Math.max(11, 13 * unit)}px ${getComputedStyle(document.body).fontFamily}`;
        eigenvectors(W).vectors.forEach(({ lambda, v }) => {
            ctx.strokeStyle = col(C.eigen, 0.7); ctx.lineWidth = Math.max(1.2, 1.6 * unit); ctx.setLineDash([7, 5]);
            path([[-RANGE * 2 * v[0], -RANGE * 2 * v[1]], [RANGE * 2 * v[0], RANGE * 2 * v[1]]]); ctx.setLineDash([]);
            const Wv = [lambda * v[0], lambda * v[1]];
            if (Math.abs(lambda) > 0.02) arrow(Wv, col(C.eigen), Math.max(2.5, 3.5 * unit));
            const [lx, ly] = P(Wv[0] + 0.25 * v[0] * Math.sign(lambda || 1), Wv[1] + 0.25 * v[1] * Math.sign(lambda || 1));
            ctx.fillStyle = col(C.eigen); ctx.textAlign = 'center'; ctx.fillText(`λ = ${f2(lambda)}`, lx, ly - 6);
        });
    }
    if (s.data) {
        DATA_POINTS.forEach(p => {
            const q = mul(W, p), [gx, gy] = P(...p), [tx, ty] = P(...q);
            ctx.strokeStyle = col(C.data, 0.35); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(tx, ty); ctx.stroke();
            ctx.fillStyle = col(C.data, 0.3); ctx.beginPath(); ctx.arc(gx, gy, 3.5 * unit + 1, 0, 2 * Math.PI); ctx.fill();
            ctx.fillStyle = col(C.data); ctx.beginPath(); ctx.arc(tx, ty, 4.5 * unit + 1.5, 0, 2 * Math.PI); ctx.fill();
        });
    }
    if (s.basis) { arrow(mul(W, [1, 0]), col(C.e1), Math.max(2.5, 3.5 * unit)); arrow(mul(W, [0, 1]), col(C.e2), Math.max(2.5, 3.5 * unit)); }
    const [ox, oy] = P(0, 0);
    ctx.fillStyle = col('ink-soft'); ctx.beginPath(); ctx.arc(ox, oy, 3.5, 0, 2 * Math.PI); ctx.fill();

    const D = det(matrixOf(s));
    el.querySelector('.lt-caption').textContent = `W = [${f2(s.w00)}, ${f2(s.w01)}; ${f2(s.w10)}, ${f2(s.w11)}]: ${d.type.toLowerCase()}, det ${f2(D)}`
        + (Math.abs(D) < 1e-3 ? ': the plane collapses onto a line or a point.' : D < 0 ? ': areas scale by ' + f2(Math.abs(D)) + ' and the plane is flipped.' : ': areas scale by ' + f2(D) + '.')
        + (s.eigen && !d.eig.real ? ' No real eigenvectors: every direction turns.' : '')
        + (s.eigen && d.vecs.every !== undefined ? ` Every direction is an eigenvector (λ = ${f2(d.vecs.every)}).` : '');
    const legend = el.querySelector('.lt-legend'), key = [s.basis, s.grid, s.circle, s.eigen, s.data].join();
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = (s.basis ? '<span class="lt-key"><i class="lt-line lt-e1"></i>W e₁ (first column)</span><span class="lt-key"><i class="lt-line lt-e2"></i>W e₂ (second column)</span>' : '')
            + (s.grid ? '<span class="lt-key"><i class="lt-line lt-grid"></i>Grid after W</span>' : '')
            + (s.circle ? '<span class="lt-key"><i class="lt-line lt-circle"></i>Unit circle after W</span>' : '')
            + (s.eigen ? '<span class="lt-key"><i class="lt-line lt-eigen"></i>Eigenvectors</span>' : '')
            + (s.data ? '<span class="lt-key"><i class="lt-dot"></i>Points after W</span>' : '');
    }
}

// ---- the chain ----

let playing = 0;
function play(viz, composed) {
    clearTimeout(playing);
    const s = viz.state, mats = s.chain.map(m => [[m[0], m[1]], [m[2], m[3]]]);
    if (mats.length < 2) return;
    const wait = durationOf(s.speed) + 400, seq = [];
    if (composed) seq.push({ W: compose(mats), step: null });
    else mats.forEach((_, k) => seq.push({ W: compose(mats.slice(0, k + 1)), step: k }));
    viz.set({ ...entriesOf(I()), step: null });
    let k = 0;
    const next = () => { const it = seq[k++]; viz.set({ ...entriesOf(it.W.map(r => r.map(v => Math.max(ENTRY_MIN, Math.min(ENTRY_MAX, v))))), step: it.step }); if (k < seq.length) playing = setTimeout(next, wait); };
    playing = setTimeout(next, 500);
}

function renderChain(el, s, d, viz) {
    const name = m => { const k = matchPreset([[m[0], m[1]], [m[2], m[3]]]); return k === 'custom' ? 'Custom' : PRESETS[k].label; };
    const chips = s.chain.map((m, i) => `${i ? '<span class="lt-chain-arrow">→</span>' : ''}<div class="lt-chip${s.step === i ? ' active' : s.step !== null && i < s.step ? ' done' : ''}">`
        + `<div class="lt-chip-head"><span>W<sub>${i + 1}</sub></span><button class="lt-chip-x" data-act="remove" data-i="${i}" title="Remove">×</button></div>`
        + `<div class="lt-chip-name">${name(m)}</div><div class="lt-chip-m">${f2(m[0])}, ${f2(m[1])}<br>${f2(m[2])}, ${f2(m[3])}</div></div>`).join('');
    let composed = '';
    if (s.chain.length >= 2) {
        const P = compose(s.chain.map(m => [[m[0], m[1]], [m[2], m[3]]]));
        composed = `<p class="lt-composed">${s.chain.map((_, i) => `W<sub>${s.chain.length - i}</sub>`).join(' · ')} = [${f3(P[0][0])}, ${f3(P[0][1])}; ${f3(P[1][0])}, ${f3(P[1][1])}]</p>`;
    }
    const full = s.chain.length >= MAX_CHAIN;
    el.innerHTML = `<p class="lt-note">Add matrices in the order they apply. Playing them one at a time and playing their product reach the same place.</p>`
        + `<div class="lt-chain">${chips || '<span class="lt-note">No matrices yet.</span>'}</div>${composed}`
        + `<div class="lt-actions"><button class="btn btn-sm btn-default" data-act="add"${full ? ' disabled' : ''}><i class="fa fa-plus"></i> Add W</button>`
        + `<button class="btn btn-sm btn-default" data-act="steps"${s.chain.length < 2 ? ' disabled' : ''}><i class="fa fa-step-forward"></i> One at a time</button>`
        + `<button class="btn btn-sm btn-default" data-act="product"${s.chain.length < 2 ? ' disabled' : ''}><i class="fa fa-compress"></i> Product</button>`
        + `<button class="btn btn-sm btn-default" data-act="clear"${s.chain.length ? '' : ' disabled'}><i class="fa fa-trash"></i> Clear</button></div>`;
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]');
            if (!b) return;
            const a = b.dataset.act;
            if (a === 'add') viz.set(st => ({ chain: [...st.chain, [st.w00, st.w01, st.w10, st.w11]] }));
            else if (a === 'remove') viz.set(st => ({ chain: st.chain.filter((_, i) => i !== +b.dataset.i), step: null }));
            else if (a === 'clear') { clearTimeout(playing); viz.set({ chain: [], step: null }); }
            else play(viz, a === 'product');
        });
    }
}

// ---- analysis ----

function renderAnalysis(el, s, d) {
    const W = matrixOf(s), sv = singularValues(W);
    const eigs = d.eig.real ? d.eig.values.map(f3).join(', ') : `${f3(d.eig.re)} ± ${f3(d.eig.im)}i`;
    const vecs = !d.eig.real ? 'none real: every direction turns'
        : d.vecs.every !== undefined ? 'every direction'
        : d.vecs.vectors.map(x => `(${f3(x.v[0])}, ${f3(x.v[1])}) for λ = ${f3(x.lambda)}`).join('<br>')
          + (d.vecs.vectors.length === 1 ? '<br><span class="lt-muted">one direction only: a repeated λ with one eigenvector (W can’t be diagonalised)</span>' : '');
    const rows = [
        ['Type', d.type], ['Determinant', f3(det(W)) + ' <span class="lt-muted">(area scale)</span>'], ['Rank', rank(W)],
        ['Eigenvalues', eigs], ['Eigenvectors', vecs], ['Singular values', sv.map(f3).join(', ') + ' <span class="lt-muted">(the ellipse’s semi-axes)</span>'],
    ];
    el.innerHTML = `<table class="table table-condensed lt-table"><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td class="lt-num">${v}</td></tr>`).join('')}</tbody></table>`;
}

// ---- the visualizer ----

const entryControl = (key, label) => ({ key, type: 'slider', label, min: ENTRY_MIN, max: ENTRY_MAX, step: 0.05, format: v => f2(v) });

defineViz({
    id: 'linear-transform',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: {},
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive: s => { const W = matrixOf(s); return { type: classify(W), eig: eigenvalues(W), vecs: eigenvectors(W) }; },
    groups: { controls: ['matrix', 'layers'] },
    views: {
        plot: { el: '#lt-plot', figure: true, render: renderPlot },
        matrix: {
            el: '#lt-matrix',
            controls: [
                [{ key: 'preset', type: 'select', label: 'Preset', options: [...Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })), { value: 'custom', label: 'Custom' }],
                   patch: v => (PRESETS[v] ? { ...entriesOf(PRESETS[v].W), step: null } : {}) },
                 { type: 'button', icon: 'fa-refresh', label: 'Identity', title: 'Back to the identity', onClick: v => v.set({ ...entriesOf(I()), step: null }) }],
                [entryControl('w00', 'w₁₁'), entryControl('w01', 'w₁₂')],
                [entryControl('w10', 'w₂₁'), entryControl('w11', 'w₂₂')],
            ],
        },
        layers: {
            el: '#lt-layers',
            controls: [
                [{ key: 'grid', type: 'toggle', label: 'Grid' }, { key: 'basis', type: 'toggle', label: 'Basis vectors' }, { key: 'circle', type: 'toggle', label: 'Unit circle' }],
                [{ key: 'eigen', type: 'toggle', label: 'Eigenvectors' }, { key: 'data', type: 'toggle', label: 'Points' },
                 { key: 'speed', type: 'stepper', label: 'Speed', min: 1, max: 10, title: 'How fast a change animates: 1 slow, 10 fast' }],
            ],
        },
        chain: { el: '#lt-chain', render: renderChain },
        analysis: { el: '#lt-analysis', render: renderAnalysis },
    },
});
