/**
 * PCA Explorer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/pca-explorer-model.js (pure, tested in tests/pca-explorer-model.test.cjs); this file is
 * views and wiring.
 *
 * Parts: plot, tools, controls (= dataset, noise, show, options), variance (the meters), loss (the reconstruction error), covariance, eigenvectors, axes (math = all three), spread.  e.g. pca-explorer.html?embed=part&parts=plot,variance
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { DATASETS, SHOW, pointsOf, scores, nearestPC, wrap, derive,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState } from './pca-explorer-model.js';

const col = (name, a) => window.EAIColor(name, a), SIZE = FigureStyle.SIZE;
const COLORS = { pc1: 'purple', pc2: 'purple-light', point: 'blue', proj: 'gold', ellipse: 'red' };
const r4 = v => Math.round(v * 1e4) / 1e4;
const pct = v => (100 * v).toFixed(1) + '%';
const num = v => v.toFixed(4);

// ---- plot geometry: the unit square, centred in the canvas, the same scale on both axes ----

function frame(w, h) {
    const pad = Math.max(6, Math.min(w, h) * 0.02), S = Math.min(w, h) - 2 * pad;
    const ox = (w - S) / 2, oy = (h - S) / 2;
    // the data sit in a centred square at equal scales; on a wide canvas the lines and names use its full width (vx0..vx1)
    return { S, ox, oy, vx0: Math.min(ox, pad), vx1: Math.max(ox + S, w - pad), px: (x, y) => [ox + x * S, oy + (1 - y) * S], data: (X, Y) => [(X - ox) / S, 1 - (Y - oy) / S] };
}

/** Where an axis's arrow ends: 2 standard deviations of the scores along it, from the mean (never too short to grab),
 *  but short of the plot's edge, so its handle stays whole and in reach. */
function axisEnd(s, d, k) {
    const a = k === 1 ? s.t1 : s.t2, m = d.st.mean, c = Math.cos(a), sn = Math.sin(a), lo = 0.05, hi = 0.95;
    const room = (dir, at) => (dir > 1e-9 ? (hi - at) / dir : dir < -1e-9 ? (lo - at) / dir : Infinity);
    const edge = Math.max(0, Math.min(room(c, m[0]), room(sn, m[1])));
    const len = Math.min(Math.max(0.06, 2 * Math.sqrt(Math.max(0, k === 1 ? d.v1 : d.v2))), edge);
    return [m[0] + c * len, m[1] + sn * len];
}

function line(ctx, f, p, q) {
    const a = f.px(p[0], p[1]), b = f.px(q[0], q[1]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const f = frame(width, height), z = SIZE, fs = FigureStyle.get();
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath(); ctx.rect(f.vx0, f.oy, f.vx1 - f.vx0, f.S); ctx.clip();   // open axes: lines end at the plot's edge, no frame
    ctx.lineCap = 'round';

    const st = d.st, far = 2;   // lines through the mean run 2 units each way: past the square, clipped
    const dot = (p, r, color) => { const [x, y] = f.px(p[0], p[1]); FigureStyle.point(ctx, x, y, r, color, col('surface')); };
    if (st) {
        const m = st.mean;
        // the original axes, through the mean: the centred features x₁ and x₂ (thin grey, as on the slides)
        ctx.strokeStyle = col('axis'); ctx.lineWidth = z.thin;
        line(ctx, f, [m[0] - far, m[1]], [m[0] + far, m[1]]);
        line(ctx, f, [m[0], m[1] - far], [m[0], m[1] + far]);

        // the covariance ellipse: 2 standard deviations along each eigenvector
        if (s.ellipse) {
            const c = f.px(m[0], m[1]), ang = Math.atan2(st.vectors[0][1], st.vectors[0][0]);
            ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(-ang);
            ctx.beginPath(); ctx.ellipse(0, 0, 2 * Math.sqrt(st.values[0]) * f.S, Math.max(1, 2 * Math.sqrt(st.values[1]) * f.S), 0, 0, 2 * Math.PI);
            ctx.fillStyle = col(COLORS.ellipse, 0.06); ctx.fill();
            ctx.strokeStyle = col(COLORS.ellipse); ctx.lineWidth = z.thin; ctx.setLineDash(z.dash); ctx.stroke();
            ctx.restore(); ctx.setLineDash([]);
        }
        // the true principal components
        if (s.answer) {
            ctx.strokeStyle = col('ink-soft'); ctx.lineWidth = 2.5; ctx.setLineDash([1, 5]);
            st.vectors.forEach(v => line(ctx, f, [m[0] - v[0] * far, m[1] - v[1] * far], [m[0] + v[0] * far, m[1] + v[1] * far]));
            ctx.setLineDash([]);
        }
        // your axes: full lines through the mean, PC1 the thick purple of the slides, PC2 thinner and lighter
        [[s.t2, COLORS.pc2, z.line * 0.6], [s.t1, COLORS.pc1, z.line]].forEach(([a, c, w]) => {
            ctx.strokeStyle = col(c); ctx.lineWidth = w;
            line(ctx, f, [m[0] - Math.cos(a) * far, m[1] - Math.sin(a) * far], [m[0] + Math.cos(a) * far, m[1] + Math.sin(a) * far]);
        });

        // each point's projection onto PC1 (a dashed drop to a gold dot on the axis), or its move to its coordinates
        // along your two axes (dashed arrows to a gold dot)
        ctx.strokeStyle = col('muted'); ctx.lineWidth = z.thin; ctx.setLineDash(z.dash);
        if (s.show === 'project') {
            const u = [Math.cos(s.t1), Math.sin(s.t1)];
            const qs = d.points.map(p => { const k = scores(p, m, s.t1, s.t2)[0], q = [m[0] + k * u[0], m[1] + k * u[1]]; line(ctx, f, p, q); return q; });
            ctx.setLineDash([]); qs.forEach(q => dot(q, z.dot, col(COLORS.proj)));
        } else if (s.show === 'rotate') {
            const ends = d.points.map(p => {
                const [k1, k2] = scores(p, m, s.t1, s.t2), mid = [m[0] + k1, p[1]], end = [m[0] + k1, m[1] + k2];
                line(ctx, f, p, mid); line(ctx, f, mid, end); return end;
            });
            ctx.setLineDash([]); ends.forEach(q => dot(q, z.dot, col(COLORS.proj)));
        }
        ctx.setLineDash([]);
    }

    // the points
    const drag = viz.ui.drag;
    d.points.forEach((p, i) => dot(p, drag === i ? z.dot * 1.4 : z.dot, col(COLORS.point)));

    // a handle on each of your axes, 2 standard deviations of the scores from the mean, to turn it by
    if (st) {
        const m = st.mean;
        const axes = [[2, COLORS.pc2, s.t2], [1, COLORS.pc1, s.t1]].map(([k, c, a]) => {
            const end = axisEnd(s, d, k), hot = drag === 'axis' + k, [hx, hy] = f.px(end[0], end[1]), r = (hot ? 1.6 : 1.25) * z.dot + (k === 1 ? 2 : 0);
            return { k, c, a, end, hx, hy, r };
        });
        axes.forEach(({ c, hx, hy, r }) => {
            ctx.beginPath(); ctx.arc(hx, hy, r, 0, 2 * Math.PI);
            ctx.fillStyle = col('surface'); ctx.fill(); ctx.strokeStyle = col(c); ctx.lineWidth = z.line; ctx.stroke();
        });
        // the names, each at the first free place: inside the square (slid in if it pokes out), clear of both
        // handles, both of your axes and what was written before it. A name tries beyond its handle,
        // then either side, then back along the axis, then straight left, right, below and above (a handle in a
        // corner). x₁ and x₂ go first, by their axes' ends, on whichever side is free.
        const taken = axes.map(h => [h.hx - h.r, h.hy - h.r, h.hx + h.r, h.hy + h.r]);
        // a box is on an axis when the axis line passes between its corners
        const [mx0, my0] = f.px(m[0], m[1]), lines = [...axes.map(h => [Math.cos(h.a), -Math.sin(h.a)]), [1, 0], [0, 1]];   // yours and x₁, x₂
        const onLine = (q, [ux, uy]) => { const sd = [[q[0], q[1]], [q[2], q[1]], [q[0], q[3]], [q[2], q[3]]].map(([x, y]) => (x - mx0) * uy - (y - my0) * ux);
            return Math.min(...sd) < 0 && Math.max(...sd) > 0; };
        const inside = q => { const dx = Math.max(f.vx0 + 4 - q[0], Math.min(0, f.vx1 - 4 - q[2])), dy = Math.max(f.oy + 4 - q[1], Math.min(0, f.oy + f.S - 4 - q[3]));
            return [q[0] + dx, q[1] + dy, q[2] + dx, q[3] + dy]; };
        const free = q => taken.every(t => q[2] <= t[0] || t[2] <= q[0] || q[3] <= t[1] || t[3] <= q[1]) && !lines.some(u => onLine(q, u));
        const th = z.text + 2, g = z.gap;
        const place = (text, tries, color) => {
            const qs = tries.map(inside), q = qs.find(free) || qs[0];
            taken.push(q);
            ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(text, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2); ctx.textBaseline = 'alphabetic';
        };
        const box = (x, y, w) => [x - w / 2, y - th / 2, x + w / 2, y + th / 2];
        ctx.font = fs.font(z.text, 'italic');
        const nw = ctx.measureText('x₁').width + 2, [xr, xy] = [f.vx1, f.px(0, m[1])[1]], [yx, yt] = f.px(m[0], 1);
        place('x₁', [box(xr - g - nw / 2, xy - th / 2 - 2, nw), box(xr - g - nw / 2, xy + th / 2 + 2, nw),
                     box(xr - 5 * g - nw / 2, xy - th / 2 - 2, nw), box(xr - 5 * g - nw / 2, xy + th / 2 + 2, nw)], col('muted'));
        place('x₂', [box(yx + g + nw / 2, yt + th / 2 + 2, nw), box(yx - g - nw / 2, yt + th / 2 + 2, nw),
                     box(yx + g + nw / 2, yt + 5 * g, nw), box(yx - g - nw / 2, yt + 5 * g, nw)], col('muted'));
        ctx.font = fs.font(z.text, 'bold');
        axes.slice().reverse().forEach(({ k, c, a, hx, hy, r }) => {   // (PC1 first: it gets the better place)
            const label = `PC${k}`, w = ctx.measureText(label).width, cx = Math.cos(a), cy = -Math.sin(a);
            const at = ([dx, dy]) => { const o = r + g + Math.abs(dx) * w / 2 + Math.abs(dy) * th / 2; return box(hx + dx * o, hy + dy * o, w); };
            place(label, [[cx, cy], [-cy, cx], [cy, -cx], [-cx, -cy], [-1, 0], [1, 0], [0, 1], [0, -1]].map(at), col(c));
        });
    }
    ctx.restore();

    el.querySelector('.pce-caption').textContent = caption(s, d);
    const legend = el.querySelector('.pce-legend'), key = [s.show, s.ellipse, s.answer].join();
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = '<span class="pce-key"><i class="pce-dot"></i>Data</span>'
            + '<span class="pce-key"><i class="pce-line pce-pc1"></i>Your PC1</span><span class="pce-key"><i class="pce-line pce-pc2"></i>Your PC2</span>'
            + (s.show === 'project' ? '<span class="pce-key"><i class="pce-dot pce-proj-dot"></i>On PC1</span>' : '')
            + (s.show === 'rotate' ? '<span class="pce-key"><i class="pce-dot pce-proj-dot"></i>Coordinates (PC1, PC2)</span>' : '')
            + (s.ellipse ? '<span class="pce-key"><i class="pce-ellipse"></i>2σ ellipse</span>' : '')
            + (s.answer ? '<span class="pce-key"><i class="pce-line pce-true"></i>True PCs</span>' : '');
    }
}

/** A picture for print (?dpr=, e.g. a book chapter's PDF figure): no instruction to drag. */
const PRINT = new URLSearchParams(location.search).has('dpr');

function caption(s, d) {
    if (d.points.length < 2) return 'Add at least two points: choose Add above the plot, then tap.';
    if (!d.st) return 'The points are all in one place, so there is no variance to find.';
    const best = Math.abs(d.share1 - d.best1) < 0.0005;
    return `PC1 keeps ${pct(d.share1)} of the variance; the most any direction can keep is ${pct(d.best1)}.`
        + (best ? ' You have found it.' : PRINT ? '' : ' Drag the PC1 handle to find it.');
}

// ---- plot interaction: one pointer, Pencil, finger or mouse ----

let snapping = 0;
function snap(viz) {
    const d = viz.derived();
    if (!d.st) return;
    cancelAnimationFrame(snapping);
    const s = viz.state, from = [s.t1, s.t2], to = [nearestPC(d.st, 0, s.t1), s.lock ? null : nearestPC(d.st, 1, s.t2)];
    const t0 = performance.now(), D = 600;
    const step = now => {
        const t = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - t, 3);
        const patch = { t1: r4(from[0] + wrap(to[0] - from[0]) * e) };
        if (to[1] !== null) patch.t2 = r4(from[1] + wrap(to[1] - from[1]) * e);
        viz.set(patch);
        snapping = t < 1 ? requestAnimationFrame(step) : 0;
    };
    snapping = requestAnimationFrame(step);
}

function bindPlot(viz) {
    const canvas = document.getElementById('pce-canvas');
    canvas.style.touchAction = 'none';
    let drag = null;
    const at = e => {
        const r = canvas.getBoundingClientRect(), f = frame(r.width, r.height);
        const [x, y] = f.data(e.clientX - r.left, e.clientY - r.top);
        return { x, y, f, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
    };
    const nearestPoint = p => {
        const reach = 14 / p.f.S;
        let best = -1, bd = reach;
        pointsOf(viz.state).forEach((q, i) => { const dd = Math.hypot(q[0] - p.x, q[1] - p.y); if (dd < bd) { bd = dd; best = i; } });
        return best;
    };
    const handle = p => {
        const d = viz.derived();
        if (!d.st) return null;
        const reach = 22 / p.f.S;
        for (const k of [1, 2]) { const e = axisEnd(viz.state, d, k); if (Math.hypot(e[0] - p.x, e[1] - p.y) < reach) return 'axis' + k; }
        return null;
    };
    // editing a dataset's points makes them your own
    const own = pts => ({ dataset: 'custom', points: pts });

    canvas.addEventListener('pointerdown', e => {
        const p = at(e);
        if (!p.inside) return;
        const mode = viz.ui.mode;
        if (mode === 'move') {
            drag = handle(p);
            if (drag === null) { const i = nearestPoint(p); drag = i >= 0 ? i : null; }
            if (drag !== null) { cancelAnimationFrame(snapping); canvas.setPointerCapture(e.pointerId); viz.setUI({ drag }); }
        } else if (mode === 'add') {
            viz.set(s => own([...pointsOf(s), [r4(p.x), r4(p.y)]]));
        } else if (mode === 'delete') {
            const i = nearestPoint(p);
            if (i >= 0) viz.set(s => own(pointsOf(s).filter((_, j) => j !== i)));
        }
    });
    canvas.addEventListener('pointermove', e => {
        const p = at(e);
        if (drag === null) {
            canvas.style.cursor = viz.ui.mode === 'move' ? (handle(p) ? 'grab' : nearestPoint(p) >= 0 ? 'move' : 'default') : 'crosshair';
            return;
        }
        if (typeof drag === 'string') {
            const m = viz.derived().st.mean, a = r4(Math.atan2(p.y - m[1], p.x - m[0]));
            viz.set(s => (drag === 'axis1' || s.lock ? { t1: drag === 'axis1' ? a : r4(wrap(a + Math.PI / 2)) } : { t2: a }));
        } else {
            const x = r4(Math.max(0, Math.min(1, p.x))), y = r4(Math.max(0, Math.min(1, p.y)));
            viz.set(s => own(pointsOf(s).map((q, i) => (i === drag ? [x, y] : q))));
        }
    });
    const end = () => { if (drag !== null) { drag = null; viz.setUI({ drag: null }); } };
    ['pointerup', 'pointercancel'].forEach(ev => canvas.addEventListener(ev, end));
}

// ---- side views ----

function bar(label, cls, share, best, value, title) {
    return `<div class="pce-var-row" title="${title}"><span class="pce-var-label ${cls}">${label}</span>`
        + `<div class="pce-var-track"><div class="pce-var-bar ${cls}-bar" style="width:${Math.min(100, 100 * share)}%"></div>`
        + (best === null ? '' : `<div class="pce-var-optimal" style="left:${Math.min(100, 100 * best)}%"></div>`)
        + `</div><span class="pce-var-value">${value}</span></div>`;
}

function renderVariance(el, s, d) {
    if (!d.st) { el.innerHTML = '<p class="pce-empty">Add at least two points to measure variance.</p>'; return; }
    const covShare = Math.abs(d.cov12) / (Math.sqrt(d.v1 * d.v2) || 1);
    el.innerHTML = '<div class="pce-var-meters">'
        + bar('PC1', 'pce-pc1', d.share1, d.best1, pct(d.share1), 'Share of the total variance along your PC1; the mark is the most any direction can have')
        + bar('PC2', 'pce-pc2', d.share2, d.best2, pct(d.share2), 'Share of the total variance along your PC2; the mark is the second eigenvalue’s share')
        + bar('Cov', 'pce-cov', covShare, null, (d.cov12 >= 0 ? '+' : '−') + Math.abs(d.cov12).toFixed(4), 'Covariance of the scores along your two axes: zero when they are the eigenvectors')
        + bar('Lost', 'pce-lost', d.lost, 1 - d.best1, pct(d.lost), 'Keeping PC1 alone: the share of the variance lost, the mean squared distance from the points to the PC1 line. The mark is the least it can be')
        + '</div>';
}

/** What keeping PC1 alone costs, in the data's own units, and why the marks are where they are. */
function renderLoss(el, s, d) {
    if (!d.st) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="pce-var-mse" title="The mean squared distance from each point to its reconstruction from PC1 alone (its projection onto the PC1 line). Lost is this over the total variance">Reconstruction MSE keeping PC1: <strong class="pce-mse">${num(d.mse)}</strong> · least possible ${num(d.bestMse)} (λ₂)</div>`
        + '<p class="pce-note">The marks show the best possible. Keeping PC1 loses what PC1 misses: maximising one is minimising the other.</p>';
}

// the maths, as three parts so a slide can take one: the covariance matrix, its eigenvectors, your axes
// (?parts=math is all three)
const noData = el => { el.innerHTML = '<p class="pce-empty">Add at least two points to see the covariance matrix.</p>'; };

function renderCov(el, s, d) {
    if (!d.st) return noData(el);
    const { cov, total } = d.st;
    el.innerHTML = `<h4>Covariance matrix</h4>
        <div class="pce-matrix-wrapper"><span class="pce-matrix-eq">C =</span>
        <table class="pce-matrix"><thead><tr><th></th><th>x₁</th><th>x₂</th></tr></thead><tbody>
        <tr><th>x₁</th><td class="pce-cov-diag">${num(cov.xx)}</td><td>${num(cov.xy)}</td></tr>
        <tr><th>x₂</th><td>${num(cov.xy)}</td><td class="pce-cov-diag">${num(cov.yy)}</td></tr></tbody></table></div>
        <div class="pce-matrix-note">Total variance (the trace): ${num(total)}</div>`;
}

function renderEigen(el, s, d) {
    if (!d.st) return noData(el);
    const { values, vectors: v, total } = d.st;
    el.innerHTML = `<h4>Eigenvectors and eigenvalues</h4>
        <table class="pce-table"><thead><tr><th></th><th>Direction</th><th>λ</th><th>Share</th></tr></thead><tbody>
        <tr><td class="pce-pc1">PC1</td><td>(${v[0][0].toFixed(3)}, ${v[0][1].toFixed(3)})</td><td>${num(values[0])}</td><td>${pct(values[0] / total)}</td></tr>
        <tr><td class="pce-pc2">PC2</td><td>(${v[1][0].toFixed(3)}, ${v[1][1].toFixed(3)})</td><td>${num(values[1])}</td><td>${pct(values[1] / total)}</td></tr></tbody></table>`;
}

function renderYours(el, s, d) {
    if (!d.st) return noData(el);
    el.innerHTML = `<h4>Your axes</h4>
        <table class="pce-table"><thead><tr><th></th><th>Direction u</th><th>uᵀCu</th><th>Share</th></tr></thead><tbody>
        <tr><td class="pce-pc1">PC1</td><td>(${Math.cos(s.t1).toFixed(3)}, ${Math.sin(s.t1).toFixed(3)})</td><td>${num(d.v1)}</td><td>${pct(d.share1)}</td></tr>
        <tr><td class="pce-pc2">PC2</td><td>(${Math.cos(s.t2).toFixed(3)}, ${Math.sin(s.t2).toFixed(3)})</td><td>${num(d.v2)}</td><td>${pct(d.share2)}</td></tr></tbody></table>
        <p class="pce-note">Angle between your axes: ${d.between.toFixed(1)}°. Short of the best by ${pct(Math.max(0, d.best1 - d.share1))}.</p>
        <p class="pce-formula">uᵀCu = c<sub>11</sub>cos²θ + 2c<sub>12</sub>cosθ sinθ + c<sub>22</sub>sin²θ</p>`;
}

/** Each point's score along x₁, x₂ and your two axes, as ticks under a normal curve with the same spread. */
function renderSpread(el, s, d) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.pce-note');
    note.textContent = d.st ? 'Each point’s score along x₁, x₂ and your two axes, under a normal curve with the same spread.'
                            : 'Add at least two points to see how they spread along each axis.';
    canvas.hidden = !d.st;
    if (!d.st) return;
    const { ctx, width, height } = fitCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const m = d.st.mean, rows = [
        { label: 'x₁', color: col('muted'), xs: d.points.map(p => p[0] - m[0]) },
        { label: 'x₂', color: col('muted'), xs: d.points.map(p => p[1] - m[1]) },
        { label: 'PC1', color: col(COLORS.pc1), xs: d.points.map(p => scores(p, m, s.t1, s.t2)[0]) },
        { label: 'PC2', color: col(COLORS.pc2), xs: d.points.map(p => scores(p, m, s.t1, s.t2)[1]) },
    ];
    rows.forEach(r => { r.sd = Math.sqrt(r.xs.reduce((a, x) => a + x * x, 0) / r.xs.length) || 1e-6; });
    const z = SIZE, fs = FigureStyle.get();
    const maxSd = Math.max(...rows.map(r => r.sd)), range = 3.5 * maxSd, rh = height / rows.length;
    ctx.font = fs.font(z.small, 'bold');
    const left = Math.max(...rows.map(r => ctx.measureText(r.label).width)) + z.gap;
    ctx.font = fs.font(z.small);
    const right = ctx.measureText('σ = 0.000').width + z.gap, W = width - left - right, X = x => left + (x + range) / (2 * range) * W;
    ctx.textBaseline = 'middle'; ctx.lineCap = 'round';
    rows.forEach((r, i) => {
        const y = i * rh + rh * 0.7, h = rh * 0.55 * (r.sd / maxSd);
        ctx.font = fs.font(z.small, r.label.startsWith('x') ? 'italic' : 'bold');
        ctx.fillStyle = r.color; ctx.textAlign = 'left'; ctx.fillText(r.label, 0, y);
        ctx.strokeStyle = col('axis'); ctx.lineWidth = z.thin; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + W, y); ctx.stroke();
        ctx.beginPath();
        for (let k = 0; k <= 80; k++) { const x = -range + 2 * range * k / 80, q = x / r.sd; ctx.lineTo(X(x), y - Math.exp(-0.5 * q * q) * h); }
        ctx.lineTo(X(range), y); ctx.closePath();
        ctx.globalAlpha = 0.15; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = r.color; ctx.lineWidth = 2; ctx.stroke();
        r.xs.forEach(x => FigureStyle.point(ctx, X(x), y, z.dot * 0.6, r.color, col('surface')));
        ctx.font = fs.font(z.small); ctx.fillStyle = col('ink-soft'); ctx.fillText('σ = ' + r.sd.toFixed(3), left + W + z.gap, y);
    });
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'pca-explorer',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { mode: 'move', drag: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { math: ['covariance', 'eigenvectors', 'axes'] },
    views: {
        plot: { el: '#pce-plot', figure: true, render: renderPlot },
        tools: {
            el: '#pce-tools',
            controls: [[
                { key: 'mode', type: 'segmented', label: '', options: [
                    { value: 'move', icon: 'fa-hand-pointer', label: 'Move', title: 'Drag an axis handle to turn it, or a point to move it' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a point' },
                    { value: 'delete', icon: 'fa-eraser', label: 'Delete', title: 'Tap a point to delete it' }] },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every point', onClick: v => v.set({ dataset: 'custom', points: [] }) },
            ]],
        },
        controls: {
            el: '#pce-controls',
            controls: [   // named rows: each is a part of its own (controls = all four)
                { part: 'dataset', controls: [
                    { key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, x]) => ({ value, label: x.label })),
                      patch: v => ({ dataset: v, points: v === 'custom' ? pointsOf(viz.state) : null }) },   // Custom keeps the points shown, to edit
                    { type: 'button', icon: 'fa-shuffle', label: 'New sample', title: 'Draw a new random sample of this dataset', onClick: v => v.set(s => ({ seed: s.seed + 1 })),
                      hidden: s => s.dataset === 'custom' },
                ] },
                { part: 'noise', controls: [
                    { key: 'noise1', type: 'slider', label: 'x₁ noise', min: 0, max: 1, step: 0.05, format: v => v.toFixed(2), hidden: s => s.dataset === 'custom' },
                    { key: 'noise2', type: 'slider', label: 'x₂ noise', min: 0, max: 1, step: 0.05, format: v => v.toFixed(2), hidden: s => s.dataset === 'custom' },
                ] },
                { part: 'show', controls: [
                    { key: 'show', type: 'segmented', label: 'Show', options: Object.entries(SHOW).map(([value, label]) => ({ value, label })) },
                ] },
                { part: 'options', controls: [
                    { key: 'lock', type: 'toggle', label: 'Keep axes at right angles' },
                    { key: 'ellipse', type: 'toggle', label: 'Ellipse' },
                    { key: 'answer', type: 'toggle', label: 'True PCs' },
                    { type: 'button', icon: 'fa-magic', label: 'Snap to PCA', title: 'Turn your axes onto the eigenvectors', onClick: snap },
                ] },
            ],
        },
        variance: { el: '#pce-variance', render: renderVariance },
        loss: { el: '#pce-loss', render: renderLoss },
        covariance: { el: '#pce-cov', render: renderCov },
        eigenvectors: { el: '#pce-eigen', render: renderEigen },
        axes: { el: '#pce-yours', render: renderYours },
        spread: { el: '#pce-spread', render: renderSpread },
    },
});

bindPlot(viz);
