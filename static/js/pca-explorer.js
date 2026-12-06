/**
 * PCA Explorer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/pca-explorer-model.js (pure, tested in tests/pca-explorer-model.test.cjs); this file is
 * views and wiring.
 *
 * Parts: plot, tools, controls, variance, math, spread.  e.g. pca-explorer.html?embed=part&parts=plot,variance
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, SHOW, pointsOf, scores, nearestPC, wrap, derive,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState } from './pca-explorer-model.js';

const col = (name, a) => window.EAIColor(name, a);
const COLORS = { pc1: 'purple', pc2: 'purple-light', point: 'blue', proj: 'gold-strong', ellipse: 'red', mean: 'gold-text' };
const r4 = v => Math.round(v * 1e4) / 1e4;
const pct = v => (100 * v).toFixed(1) + '%';
const num = v => v.toFixed(4);

// ---- plot geometry: the unit square, centred in the canvas, the same scale on both axes ----

function frame(w, h) {
    const pad = Math.max(6, Math.min(w, h) * 0.02), S = Math.min(w, h) - 2 * pad;
    const ox = (w - S) / 2, oy = (h - S) / 2;
    return { S, ox, oy, px: (x, y) => [ox + x * S, oy + (1 - y) * S], data: (X, Y) => [(X - ox) / S, 1 - (Y - oy) / S] };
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

function arrow(ctx, f, from, to, color, width, head) {
    const a = f.px(from[0], from[1]), b = f.px(to[0], to[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0] - Math.cos(ang) * head * 0.6, b[1] - Math.sin(ang) * head * 0.6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(b[0], b[1]);
    ctx.lineTo(b[0] - head * Math.cos(ang - 0.38), b[1] - head * Math.sin(ang - 0.38));
    ctx.lineTo(b[0] - head * Math.cos(ang + 0.38), b[1] - head * Math.sin(ang + 0.38));
    ctx.closePath(); ctx.fill();
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const f = frame(width, height), unit = f.S / 500;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('sunken'); ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(f.ox, f.oy, f.S, f.S);
    ctx.save();
    ctx.beginPath(); ctx.rect(f.ox, f.oy, f.S, f.S); ctx.clip();
    ctx.font = `600 ${Math.max(11, 13 * unit)}px ${getComputedStyle(document.body).fontFamily}`;

    const st = d.st, far = 2;   // lines through the mean run 2 units each way: past the square, clipped
    if (st) {
        const m = st.mean;
        // the original axes, through the mean: the centred features x₁ and x₂
        ctx.strokeStyle = col('axis'); ctx.lineWidth = 1;
        line(ctx, f, [m[0] - far, m[1]], [m[0] + far, m[1]]);
        line(ctx, f, [m[0], m[1] - far], [m[0], m[1] + far]);
        // (their names, x₁ and x₂, are written with the axes' labels below, clear of the handles)

        // the covariance ellipse: 2 standard deviations along each eigenvector
        if (s.ellipse) {
            const c = f.px(m[0], m[1]), ang = Math.atan2(st.vectors[0][1], st.vectors[0][0]);
            ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(-ang);
            ctx.beginPath(); ctx.ellipse(0, 0, 2 * Math.sqrt(st.values[0]) * f.S, Math.max(1, 2 * Math.sqrt(st.values[1]) * f.S), 0, 0, 2 * Math.PI);
            ctx.fillStyle = col(COLORS.ellipse, 0.05); ctx.fill();
            ctx.strokeStyle = col(COLORS.ellipse, 0.55); ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke();
            ctx.restore(); ctx.setLineDash([]);
        }
        // the true principal components
        if (s.answer) {
            ctx.strokeStyle = col('ink-soft', 0.75); ctx.lineWidth = Math.max(1.2, 1.5 * unit); ctx.setLineDash([2, 4]);
            st.vectors.forEach(v => line(ctx, f, [m[0] - v[0] * far, m[1] - v[1] * far], [m[0] + v[0] * far, m[1] + v[1] * far]));
            ctx.setLineDash([]);
        }
        // your axes, faint and full length
        [[s.t1, COLORS.pc1], [s.t2, COLORS.pc2]].forEach(([a, c]) => {
            ctx.strokeStyle = col(c, 0.35); ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
            line(ctx, f, [m[0] - Math.cos(a) * far, m[1] - Math.sin(a) * far], [m[0] + Math.cos(a) * far, m[1] + Math.sin(a) * far]);
        });
        ctx.setLineDash([]);

        // each point's projection onto PC1, or its move to its coordinates along your two axes
        const pc = col(COLORS.proj), dot = Math.max(2, 2.5 * unit);
        if (s.show === 'project') {
            const u = [Math.cos(s.t1), Math.sin(s.t1)];
            ctx.strokeStyle = col(COLORS.proj, 0.8); ctx.lineWidth = Math.max(1, 1.2 * unit);
            d.points.forEach(p => {
                const k = scores(p, m, s.t1, s.t2)[0], q = [m[0] + k * u[0], m[1] + k * u[1]];
                line(ctx, f, p, q);
                const Q = f.px(q[0], q[1]); ctx.fillStyle = pc; ctx.beginPath(); ctx.arc(Q[0], Q[1], dot, 0, 2 * Math.PI); ctx.fill();
            });
        } else if (s.show === 'rotate') {
            d.points.forEach(p => {
                const [k1, k2] = scores(p, m, s.t1, s.t2), mid = [m[0] + k1, p[1]], end = [m[0] + k1, m[1] + k2];
                if (Math.hypot(mid[0] - p[0], 0) * f.S > 3) arrow(ctx, f, p, mid, col(COLORS.proj, 0.8), 1, 5 * unit + 2);
                if (Math.hypot(0, end[1] - mid[1]) * f.S > 3) arrow(ctx, f, mid, end, col(COLORS.proj, 0.8), 1, 5 * unit + 2);
                const E = f.px(end[0], end[1]); ctx.fillStyle = pc; ctx.beginPath(); ctx.arc(E[0], E[1], dot, 0, 2 * Math.PI); ctx.fill();
            });
        }
    }

    // the points
    const pr = Math.max(3, 5 * unit), drag = viz.ui.drag;
    d.points.forEach((p, i) => {
        const [x, y] = f.px(p[0], p[1]);
        ctx.beginPath(); ctx.arc(x, y, drag === i ? pr * 1.4 : pr, 0, 2 * Math.PI);
        ctx.fillStyle = col(COLORS.point); ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = col('surface'); ctx.stroke();
    });

    // your axes as arrows from the mean, each as long as 2 standard deviations of the scores along it, with a handle
    if (st) {
        const m = st.mean;
        const axes = [[2, COLORS.pc2, s.t2], [1, COLORS.pc1, s.t1]].map(([k, c, a]) => {
            const end = axisEnd(s, d, k), hot = drag === 'axis' + k, [hx, hy] = f.px(end[0], end[1]), r = (hot ? 11 : 8) * unit + 3;
            return { k, c, a, end, hx, hy, r };
        });
        axes.forEach(({ c, k, end, hx, hy, r }) => {
            arrow(ctx, f, m, end, col(c), Math.max(2, (k === 1 ? 3.2 : 2.4) * unit), 14 * unit + 4);
            ctx.beginPath(); ctx.arc(hx, hy, r, 0, 2 * Math.PI);
            ctx.fillStyle = col(c, 0.25); ctx.fill(); ctx.strokeStyle = col(c); ctx.lineWidth = 2; ctx.stroke();
        });
        // the names and labels, each at the first free place: inside the square (slid in if it pokes out), clear of
        // both handles, both arrows and what was written before it. A label tries beyond its tip, then either side,
        // then back along the arrow, then straight left, right, below and above (a handle in a corner). x₁ and x₂ go first, by their axes' ends, on
        // whichever side is free.
        const taken = axes.map(h => [h.hx - h.r, h.hy - h.r, h.hx + h.r, h.hy + h.r]);
        const [mx0, my0] = f.px(m[0], m[1]), shafts = axes.map(h => [mx0, my0, h.hx, h.hy]);
        const crosses = (q, [x0, y0, x1, y1]) => { for (let t = 0; t <= 1; t += 0.05) { const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
            if (x > q[0] && x < q[2] && y > q[1] && y < q[3]) return true; } return false; };
        const inside = q => { const dx = Math.max(f.ox + 4 - q[0], Math.min(0, f.ox + f.S - 4 - q[2])), dy = Math.max(f.oy + 4 - q[1], Math.min(0, f.oy + f.S - 4 - q[3]));
            return [q[0] + dx, q[1] + dy, q[2] + dx, q[3] + dy]; };
        const free = q => taken.every(t => q[2] <= t[0] || t[2] <= q[0] || q[3] <= t[1] || t[3] <= q[1]) && !shafts.some(sh => crosses(q, sh));
        const th = Math.max(11, 13 * unit) + 2;
        const place = (text, tries, color) => {
            const qs = tries.map(inside), q = qs.find(free) || qs[0];
            taken.push(q);
            ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(text, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2); ctx.textBaseline = 'alphabetic';
        };
        const box = (x, y, w) => [x - w / 2, y - th / 2, x + w / 2, y + th / 2];
        ctx.font = `${Math.max(11, 13 * unit)}px ${getComputedStyle(document.body).fontFamily}`;
        const nw = ctx.measureText('x₁').width + 2, [xr, xy] = f.px(1, m[1]), [yx, yt] = f.px(m[0], 1);
        place('x₁', [box(xr - 6 - nw / 2, xy - th / 2 - 2, nw), box(xr - 6 - nw / 2, xy + th / 2 + 2, nw),
                     box(xr - 40 - nw / 2, xy - th / 2 - 2, nw), box(xr - 40 - nw / 2, xy + th / 2 + 2, nw)], col('muted'));
        place('x₂', [box(yx + 6 + nw / 2, yt + th / 2 + 2, nw), box(yx - 6 - nw / 2, yt + th / 2 + 2, nw),
                     box(yx + 6 + nw / 2, yt + 40, nw), box(yx - 6 - nw / 2, yt + 40, nw)], col('muted'));
        ctx.font = `600 ${Math.max(11, 13 * unit)}px ${getComputedStyle(document.body).fontFamily}`;
        axes.slice().reverse().forEach(({ k, c, a, hx, hy, r }) => {   // (PC1 first: it gets the better place)
            const two = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2), label = `PC${k} (${two(Math.cos(a))}, ${two(Math.sin(a))})`;
            const w = ctx.measureText(label).width, cx = Math.cos(a), cy = -Math.sin(a);
            const at = ([dx, dy]) => { const o = r + 6 + Math.abs(dx) * w / 2 + Math.abs(dy) * th / 2; return box(hx + dx * o, hy + dy * o, w); };
            place(label, [[cx, cy], [-cy, cx], [cy, -cx], [-cx, -cy], [-1, 0], [1, 0], [0, 1], [0, -1]].map(at), col(c));
        });
        const [mx, my] = f.px(m[0], m[1]);
        ctx.strokeStyle = col(COLORS.mean); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(mx - 5, my); ctx.lineTo(mx + 5, my); ctx.moveTo(mx, my - 5); ctx.lineTo(mx, my + 5); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(f.ox + 0.5, f.oy + 0.5, f.S - 1, f.S - 1);

    el.querySelector('.pce-caption').textContent = caption(s, d);
    const legend = el.querySelector('.pce-legend'), key = [s.show, s.ellipse, s.answer].join();
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = '<span class="pce-key"><i class="pce-dot"></i>Data</span>'
            + '<span class="pce-key"><i class="pce-line pce-pc1"></i>Your PC1</span><span class="pce-key"><i class="pce-line pce-pc2"></i>Your PC2</span>'
            + (s.show === 'project' ? '<span class="pce-key"><i class="pce-line pce-proj"></i>Distance to PC1</span>' : '')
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
        + `<div class="pce-var-mse" title="The mean squared distance from each point to its reconstruction from PC1 alone (its projection onto the PC1 line). Lost is this over the total variance">Reconstruction MSE keeping PC1: <strong class="pce-mse">${num(d.mse)}</strong> · least possible ${num(d.bestMse)} (λ₂)</div>`
        + '</div><p class="pce-note">The marks show the best possible. Keeping PC1 loses what PC1 misses: maximising one is minimising the other.</p>';
}

function renderMath(el, s, d) {
    if (!d.st) { el.innerHTML = '<p class="pce-empty">Add at least two points to see the covariance matrix.</p>'; return; }
    const { cov, values, vectors, total } = d.st, v = vectors;
    el.innerHTML = `<h4>Covariance matrix</h4>
        <div class="pce-matrix-wrapper"><span class="pce-matrix-eq">C =</span>
        <table class="pce-matrix"><thead><tr><th></th><th>x₁</th><th>x₂</th></tr></thead><tbody>
        <tr><th>x₁</th><td class="pce-cov-diag">${num(cov.xx)}</td><td>${num(cov.xy)}</td></tr>
        <tr><th>x₂</th><td>${num(cov.xy)}</td><td class="pce-cov-diag">${num(cov.yy)}</td></tr></tbody></table></div>
        <div class="pce-matrix-note">Total variance (the trace): ${num(total)}</div>
        <h4>Eigenvectors and eigenvalues</h4>
        <table class="pce-table"><thead><tr><th></th><th>Direction</th><th>λ</th><th>Share</th></tr></thead><tbody>
        <tr><td class="pce-pc1">PC1</td><td>(${v[0][0].toFixed(3)}, ${v[0][1].toFixed(3)})</td><td>${num(values[0])}</td><td>${pct(values[0] / total)}</td></tr>
        <tr><td class="pce-pc2">PC2</td><td>(${v[1][0].toFixed(3)}, ${v[1][1].toFixed(3)})</td><td>${num(values[1])}</td><td>${pct(values[1] / total)}</td></tr></tbody></table>
        <h4>Your axes</h4>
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
    const maxSd = Math.max(...rows.map(r => r.sd)), range = 3.5 * maxSd, rh = height / rows.length;
    const left = 36, right = 64, W = width - left - right, X = x => left + (x + range) / (2 * range) * W;
    ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`; ctx.textBaseline = 'middle';
    rows.forEach((r, i) => {
        const y = i * rh + rh * 0.68, h = rh * 0.5 * (r.sd / maxSd);
        ctx.fillStyle = r.color; ctx.textAlign = 'right'; ctx.fillText(r.label, left - 6, y);
        ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + W, y); ctx.stroke();
        ctx.beginPath();
        for (let k = 0; k <= 80; k++) { const x = -range + 2 * range * k / 80, z = x / r.sd; ctx.lineTo(X(x), y - Math.exp(-0.5 * z * z) * h); }
        ctx.lineTo(X(range), y); ctx.closePath();
        ctx.globalAlpha = 0.15; ctx.fill(); ctx.globalAlpha = 0.75; ctx.strokeStyle = r.color; ctx.lineWidth = 1.5; ctx.stroke(); ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1; r.xs.forEach(x => { ctx.beginPath(); ctx.moveTo(X(x), y + 1); ctx.lineTo(X(x), y + 6); ctx.stroke(); });
        ctx.globalAlpha = 1; ctx.textAlign = 'left'; ctx.font = '11px ' + getComputedStyle(document.body).fontFamily;
        ctx.fillText('σ = ' + r.sd.toFixed(3), left + W + 6, y);
        ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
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
            controls: [
                [
                    { key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, x]) => ({ value, label: x.label })),
                      patch: v => ({ dataset: v, points: v === 'custom' ? pointsOf(viz.state) : null }) },   // Custom keeps the points shown, to edit
                    { type: 'button', icon: 'fa-shuffle', label: 'New sample', title: 'Draw a new random sample of this dataset', onClick: v => v.set(s => ({ seed: s.seed + 1 })),
                      hidden: s => s.dataset === 'custom' },
                ],
                [
                    { key: 'noise1', type: 'slider', label: 'x₁ noise', min: 0, max: 1, step: 0.05, format: v => v.toFixed(2), hidden: s => s.dataset === 'custom' },
                    { key: 'noise2', type: 'slider', label: 'x₂ noise', min: 0, max: 1, step: 0.05, format: v => v.toFixed(2), hidden: s => s.dataset === 'custom' },
                ],
                [
                    { key: 'show', type: 'segmented', label: 'Show', options: Object.entries(SHOW).map(([value, label]) => ({ value, label })) },
                ],
                [
                    { key: 'lock', type: 'toggle', label: 'Keep axes at right angles' },
                    { key: 'ellipse', type: 'toggle', label: 'Ellipse' },
                    { key: 'answer', type: 'toggle', label: 'True PCs' },
                    { type: 'button', icon: 'fa-magic', label: 'Snap to PCA', title: 'Turn your axes onto the eigenvectors', onClick: snap },
                ],
            ],
        },
        variance: { el: '#pce-variance', render: renderVariance },
        math: { el: '#pce-math', render: renderMath },
        spread: { el: '#pce-spread', render: renderSpread },
    },
});

bindPlot(viz);
