/**
 * Shannon entropy, on the shared runtime (static/js/lib/viz-runtime.js). The distribution, Huffman code, seeded draws
 * and the state are in entropy-model.js. Parts: badge, plot (drag the bars, or fill the bag), settings (group
 * controls), math, sampling.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { PRESETS, MIN_OUTCOMES, MAX_OUTCOMES, MAX_COLOURS, MAX_BALLS, MAX_DRAWS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS,
         DROP_PARAMS, migrateState, normalizeState, derive, setLinked, withOutcomes, isBag } from './entropy-model.js';

const col = (name, a) => window.EAIColor(name, a);
const outCol = (i, a) => col('class-' + (i % 10), a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r4 = x => Math.round(x * 1e4) / 1e4;
const fmtS = x => (x === Infinity ? '∞' : x.toFixed(3));

// ---- the figure: a bar per outcome (or the bag), then rows for the label, its Huffman code and its −p·log₂p ----

const L = 64, R = 14, TOP = 18, ROWS = 92;
const fig = { cols: [], colW: 0, top: TOP, bottom: 0, balls: [], chips: [], bag: null };

function mono(px, bold) { return `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`; }
function sans(px, bold) { return `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).fontFamily}`; }

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    const n = d.n, colW = (W - L - R) / n, bottom = H - ROWS;
    Object.assign(fig, { colW, bottom, cols: Array.from({ length: n }, (_, i) => L + (i + 0.5) * colW), balls: [], chips: [], bag: null });
    if (d.bag) drawBag(ctx, s, d, viz, W); else drawBars(ctx, d, viz, W);
    drawRows(ctx, d, viz, W);
    el.querySelector('.en-readout').textContent = readout(d);
    el.querySelector('.en-hint').textContent = d.bag ? 'Pick a colour under the bag, then tap the bag to add a ball; tap a ball to take it out.'
        : 'Drag a bar up or down; the others rescale to keep the total at 100%.';
}

function drawBars(ctx, d, viz, W) {
    const { top, bottom, cols, colW } = fig, h = bottom - top, bw = Math.min(colW * 0.7, 80);
    ctx.font = mono(10); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [0, 0.25, 0.5, 0.75, 1].forEach(t => {
        const y = bottom - t * h;
        ctx.strokeStyle = t ? col('grid') : col('axis'); ctx.lineWidth = 1; ctx.setLineDash(t ? [3, 3] : []);
        ctx.beginPath(); ctx.moveTo(L - 4, y); ctx.lineTo(W - R, y); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.fillText(`${t * 100}%`, L - 8, y);
    });
    ctx.setLineDash([]);
    const active = viz.ui.drag ?? viz.ui.hover;
    d.p.forEach((p, i) => {
        const x = cols[i] - bw / 2, y = bottom - p * h, on = i === active;
        ctx.fillStyle = outCol(i, 0.85); ctx.fillRect(x, y, bw, p * h);
        ctx.strokeStyle = on ? col('gold-strong') : outCol(i); ctx.lineWidth = on ? 2.5 : 1; ctx.strokeRect(x, y, bw, p * h);
        const inside = y - 16 < top;   // near 100% the label goes inside the bar
        ctx.fillStyle = inside ? col('surface') : col('ink'); ctx.font = mono(11, true); ctx.textAlign = 'center'; ctx.textBaseline = inside ? 'top' : 'bottom';
        ctx.fillText(`${(p * 100).toFixed(1)}%`, cols[i], inside ? y + 5 : y - 4);
        if (on) {   // the handle
            ctx.beginPath(); ctx.arc(cols[i], y, 6, 0, 2 * Math.PI); ctx.fillStyle = col('gold', 0.85); ctx.fill();
            ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2; ctx.stroke();
        }
    });
}

function drawBag(ctx, s, d, viz, W) {
    const { top, bottom } = fig, x0 = L, x1 = W - R, bag = { x0, x1, y0: top + 8, y1: bottom - 6 };
    fig.bag = bag;
    ctx.fillStyle = col('gold-fill'); ctx.strokeStyle = col('gold-mid'); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bag.x0, bag.y0, bag.x1 - bag.x0, bag.y1 - bag.y0, 14) : ctx.rect(bag.x0, bag.y0, bag.x1 - bag.x0, bag.y1 - bag.y0);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bag.x0 + 14, bag.y0); ctx.lineTo(bag.x0 - 4, bag.y0 - 9); ctx.lineTo(bag.x1 + 4, bag.y0 - 9); ctx.lineTo(bag.x1 - 14, bag.y0); ctx.closePath();
    ctx.fillStyle = col('gold-mid'); ctx.fill();
    const balls = d.counts.flatMap((c, i) => Array(c).fill(i));
    if (!balls.length) {
        ctx.fillStyle = col('muted'); ctx.font = sans(13); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('The bag is empty. Tap it to add a ball.', (bag.x0 + bag.x1) / 2, (bag.y0 + bag.y1) / 2);
        return;
    }
    const bw = bag.x1 - bag.x0 - 24, bh = bag.y1 - bag.y0 - 16;
    let r = Math.min(16, Math.sqrt(bw * bh / balls.length) / 2.3);
    const sp = r * 2.2, perRow = Math.max(1, Math.floor((bw - sp / 2) / sp)), rows = Math.ceil(balls.length / perRow);
    const gx = Math.min(balls.length, perRow) * sp, gy = rows * sp;
    const sx = (bag.x0 + bag.x1) / 2 - gx / 2 + sp / 2, sy = (bag.y0 + bag.y1) / 2 - gy / 2 + sp / 2;
    const hover = viz.ui.hoverBall;
    balls.forEach((ci, k) => {
        const row = Math.floor(k / perRow), x = sx + (k % perRow) * sp + (row % 2) * sp / 4, y = sy + row * sp;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = outCol(ci); ctx.fill();
        ctx.strokeStyle = k === hover ? col('gold-strong') : col('ink', 0.25); ctx.lineWidth = k === hover ? 2.5 : 1; ctx.stroke();
        ctx.beginPath(); ctx.arc(x - r * 0.28, y - r * 0.28, r * 0.32, 0, 2 * Math.PI); ctx.fillStyle = col('surface', 0.35); ctx.fill();
        fig.balls.push({ x, y, r, ci, k });
    });
}

function drawRows(ctx, d, viz, W) {
    const { bottom, cols, colW } = fig, yLab = bottom + 8, yHuff = bottom + 30, yF = bottom + 52, yT = bottom + 66;
    ctx.fillStyle = col('muted'); ctx.font = sans(10); ctx.textAlign = 'right'; ctx.textBaseline = 'top';
    ctx.fillText('Huffman', L - 8, yHuff + 2); ctx.fillText('−p·log₂p', L - 8, yF + 6);
    const pick = viz.ui.pick;
    d.labels.forEach((name, i) => {
        const x = cols[i], row = d.rows[i];
        // label (in the bag: a chip that picks the colour to add)
        ctx.font = sans(11, d.bag && i === pick); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        const text = d.bag ? `${name}: ${d.counts[i]}` : name, tw = ctx.measureText(text).width;
        if (d.bag) {
            const cw = Math.min(colW - 4, tw + 22), cx = x - cw / 2;
            ctx.fillStyle = i === pick ? outCol(i, 0.25) : col('surface'); ctx.fillRect(cx, yLab - 3, cw, 18);
            ctx.strokeStyle = i === pick ? outCol(i) : col('grid'); ctx.lineWidth = i === pick ? 2 : 1; ctx.strokeRect(cx, yLab - 3, cw, 18);
            ctx.beginPath(); ctx.arc(cx + 8, yLab + 6, 4, 0, 2 * Math.PI); ctx.fillStyle = outCol(i); ctx.fill();
            ctx.fillStyle = col('ink'); ctx.fillText(text, x + 6, yLab);
            fig.chips.push({ x0: cx, x1: cx + cw, y0: yLab - 3, y1: yLab + 15, i });
        } else { ctx.fillStyle = col('ink'); ctx.fillText(text, x, yLab); }
        // Huffman code
        if (row.code) {
            const b = Math.min(13, (colW - 6) / row.code.length), w = row.code.length * b;
            [...row.code].forEach((bit, k) => {
                const bx = x - w / 2 + k * b;
                ctx.fillStyle = bit === '1' ? col('blue', 0.2) : col('ink', 0.05); ctx.fillRect(bx, yHuff, b - 1, 13);
                ctx.strokeStyle = bit === '1' ? col('blue', 0.5) : col('ink', 0.18); ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, yHuff + 0.5, b - 2, 12);
                ctx.fillStyle = bit === '1' ? col('blue') : col('muted'); ctx.font = mono(9, true); ctx.textBaseline = 'middle'; ctx.fillText(bit, bx + (b - 1) / 2, yHuff + 7);
            });
        } else { ctx.fillStyle = col('muted'); ctx.font = sans(10); ctx.textBaseline = 'top'; ctx.fillText('–', x, yHuff); }
        // −p·log₂p
        ctx.textBaseline = 'top';
        if (row.p > 0 && colW >= 84) { ctx.fillStyle = col('muted'); ctx.font = mono(9); ctx.fillText(`−(${row.p.toFixed(2)})log₂(${row.p.toFixed(2)})`, x, yF); }
        ctx.fillStyle = col('ink'); ctx.font = mono(10, true); ctx.fillText(row.term.toFixed(3), x, yT);
        if (i) { ctx.fillStyle = col('muted'); ctx.font = sans(10, true); ctx.fillText('+', (cols[i - 1] + x) / 2, yT); }
    });
}

function readout(d) {
    if (d.empty) return 'An empty bag has no distribution yet.';
    return `H = ${d.H.toFixed(3)} bits: ${Math.round(d.ratio * 100)}% of the most ${d.n} outcomes can have (log₂ ${d.n} = ${d.Hmax.toFixed(3)}). `
        + `The Huffman code averages ${d.avgCode.toFixed(3)} bits an outcome.`;
}

/** Drag a bar; in the bag, pick a colour, add a ball or take one out. */
function bindPlot(viz) {
    const canvas = document.querySelector('#en-plot canvas');
    const at = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const barAt = ({ x, y }) => (y >= fig.top - 6 && y <= fig.bottom + 4 && x >= L ? Math.min(fig.cols.length - 1, Math.floor((x - L) / fig.colW)) : -1);
    const ballAt = ({ x, y }) => fig.balls.slice().reverse().find(b => Math.hypot(b.x - x, b.y - y) <= b.r + 1);
    const chipAt = ({ x, y }) => fig.chips.find(c => x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1);
    const inBag = ({ x, y }) => fig.bag && x >= fig.bag.x0 && x <= fig.bag.x1 && y >= fig.bag.y0 && y <= fig.bag.y1;
    const pOf = y => Math.max(0, Math.min(1, (fig.bottom - y) / (fig.bottom - fig.top)));
    const dragTo = (i, y) => viz.set(s => ({ p: setLinked(viz.derived().p, i, Math.round(pOf(y) * 1000) / 1000).map(r4) }));

    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const pt = at(e), s = viz.state;
        if (isBag(s)) {
            const chip = chipAt(pt), ball = ballAt(pt), d = viz.derived();
            if (chip) return viz.setUI({ pick: chip.i });
            if (ball) { const c = d.counts.slice(); c[ball.ci]--; viz.setUI({ hoverBall: null }); return viz.set({ counts: c }); }
            if (inBag(pt)) {
                const c = d.counts.slice(), i = Math.min(viz.ui.pick, c.length - 1);
                if (c[i] < MAX_BALLS) { c[i]++; viz.set({ counts: c }); }
            }
            return;
        }
        const i = barAt(pt);
        if (i < 0) return;
        e.preventDefault(); canvas.setPointerCapture(e.pointerId);
        viz.setUI({ drag: i }); dragTo(i, pt.y);
    });
    canvas.addEventListener('pointermove', e => {
        const pt = at(e), ui = viz.ui;
        if (ui.drag !== null) return dragTo(ui.drag, pt.y);
        if (isBag(viz.state)) {
            const ball = ballAt(pt), k = ball ? ball.k : null;
            canvas.style.cursor = ball || chipAt(pt) ? 'pointer' : inBag(pt) ? 'copy' : 'default';
            if (k !== ui.hoverBall) viz.setUI({ hoverBall: k });
        } else {
            const i = barAt(pt), h = i < 0 ? null : i;
            canvas.style.cursor = h === null ? 'default' : 'ns-resize';
            if (h !== ui.hover) viz.setUI({ hover: h });
        }
    });
    const end = () => { if (viz.ui.drag !== null) viz.setUI({ drag: null }); };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (viz.ui.drag === null && (viz.ui.hover !== null || viz.ui.hoverBall !== null)) viz.setUI({ hover: null, hoverBall: null }); });
    canvas.addEventListener('contextmenu', e => { if (isBag(viz.state) && ballAt(at(e))) e.preventDefault(); });
}

// ---- the other views ----

function renderBadge(el, s, d) { el.textContent = d.empty ? 'H = –' : `H = ${d.H.toFixed(3)} bits`; }

function renderMath(el, s, d) {
    if (d.empty) { el.innerHTML = '<p class="en-empty">Add a ball to the bag to see the calculation.</p>'; return; }
    const terms = d.rows.filter(r => r.p > 0).map(r => `${r.p.toFixed(3)} log₂ ${r.p.toFixed(3)}`).join(' + ');
    let html = `<div class="en-formula">H = −(${terms}) = <strong>${d.H.toFixed(4)}</strong> bits</div>`
        + '<table class="table table-condensed en-table"><thead><tr><th>Outcome</th><th>p</th><th title="Surprise">−log₂ p</th><th>−p·log₂ p</th><th>Huffman</th></tr></thead><tbody>';
    d.rows.forEach((r, i) => {
        html += `<tr><td><span class="en-dot" style="background:${outCol(i)}"></span>${esc(d.labels[i])}</td><td>${r.p.toFixed(4)}</td>`
            + `<td>${fmtS(r.surprise)}</td><td>${r.term.toFixed(4)}</td><td>${r.code || '–'}</td></tr>`;
    });
    html += `<tr class="en-total"><td colspan="3">Entropy H</td><td>${d.H.toFixed(4)}</td><td>${d.avgCode.toFixed(3)}</td></tr></tbody></table>`
        + `<p class="en-note">The Huffman column’s total is the code’s average length, Σ p × (bits). No code can average less than H; Huffman’s is within 1 bit of it.`
        + ` Here it spends ${(d.avgCode - d.H).toFixed(3)} bits more than H.</p>`;
    el.innerHTML = html;
}

function renderSampling(el, s, d) {
    let out = el.querySelector('.en-sample-out');
    if (!out) { el.insertAdjacentHTML('beforeend', '<div class="en-sample-out"></div>'); out = el.querySelector('.en-sample-out'); }
    if (d.empty) { out.innerHTML = '<p class="en-empty">The bag is empty: there is nothing to draw.</p>'; return; }
    const sm = d.sample;
    if (!sm) { out.innerHTML = '<p class="en-empty">No draws yet. Each draw scores its surprise, −log₂ p, in bits.</p>'; return; }
    const last = sm.last, total = s.draws;
    let html = `<div class="en-sample-stats">`
        + `<div><span>Last draw</span><b style="color:${outCol(last)}">${esc(d.labels[last])}</b></div>`
        + `<div><span>Its surprise (bits)</span><b>${fmtS(d.rows[last].surprise)}</b></div>`
        + `<div><span>Draws</span><b>${total}</b></div>`
        + `<div><span>Average surprise</span><b>${sm.avg.toFixed(3)}</b></div>`
        + `<div><span>Entropy H</span><b>${d.H.toFixed(3)}</b></div></div>`;
    // the histogram: drawn share (filled) against p (outline)
    const top = Math.max(...d.p, ...sm.hits.map(h => h / total)) || 1;
    html += '<div class="en-hist" aria-label="How often each outcome was drawn, against its probability">' + d.p.map((p, i) => {
        const e = sm.hits[i] / total;
        return `<div class="en-hist-col"><div class="en-hist-bars"><i class="en-hist-p" style="height:${p / top * 100}%;border-color:${outCol(i)}"></i>`
            + `<i class="en-hist-e" style="height:${e / top * 100}%;background:${outCol(i, 0.8)}"></i></div>`
            + `<span>${esc(d.labels[i])}</span><small>${sm.hits[i]}</small></div>`;
    }).join('') + '</div><div class="en-hist-key"><span><i class="en-key-e"></i>Drawn</span><span><i class="en-key-p"></i>p</span></div>';
    html += convergence(sm.running, d.H);
    out.innerHTML = html;
}

/** The running average surprise against the number of draws (log scale), with H dashed. */
function convergence(run, H) {
    const N = run.length, W = 300, Ht = 110, pl = 30, pb = 18, pt = 8, pr = 8;
    const ymax = Math.max(H * 1.6, ...run.slice(Math.min(N - 1, 4))) || 1;
    const xs = k => pl + (N > 1 ? Math.log(k + 1) / Math.log(N) : 1) * (W - pl - pr), ys = v => pt + (1 - Math.min(v, ymax) / ymax) * (Ht - pt - pb);
    const step = Math.max(1, Math.floor(N / 240)), pts = [];
    for (let k = 0; k < N; k += step) pts.push(`${xs(k).toFixed(1)},${ys(run[k]).toFixed(1)}`);
    pts.push(`${xs(N - 1).toFixed(1)},${ys(run[N - 1]).toFixed(1)}`);
    return `<svg class="en-conv" viewBox="0 0 ${W} ${Ht}" role="img" aria-label="The average surprise after each draw, approaching the entropy">`
        + `<line class="en-conv-axis" x1="${pl}" y1="${Ht - pb}" x2="${W - pr}" y2="${Ht - pb}"/><line class="en-conv-axis" x1="${pl}" y1="${pt}" x2="${pl}" y2="${Ht - pb}"/>`
        + `<line class="en-conv-h" x1="${pl}" y1="${ys(H)}" x2="${W - pr}" y2="${ys(H)}"/><text class="en-conv-hl" x="${W - pr}" y="${ys(H) - 3}" text-anchor="end">H = ${H.toFixed(3)}</text>`
        + `<polyline class="en-conv-line" points="${pts.join(' ')}"/>`
        + `<text x="${pl - 4}" y="${pt + 8}" text-anchor="end">${ymax.toFixed(1)}</text><text x="${pl - 4}" y="${Ht - pb}" text-anchor="end">0</text>`
        + `<text x="${pl}" y="${Ht - 4}">1</text><text x="${W - pr}" y="${Ht - 4}" text-anchor="end">${N} draws (log scale)</text></svg>`;
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'entropy',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null, drag: null, hoverBall: null, pick: 0 },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings'] },
    views: {
        badge: { el: '#en-badge', render: renderBadge },
        plot: { el: '#en-plot', figure: true, render: renderPlot },
        settings: {
            el: '#en-settings',
            controls: [[
                { key: 'preset', type: 'select', label: 'Distribution', options: Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })),
                  patch: v => ({ preset: v, p: null, counts: null, draws: 0 }) },
                { key: 'n', type: 'stepper', label: 'Outcomes', min: MIN_OUTCOMES, max: s => (isBag(s) ? MAX_COLOURS : MAX_OUTCOMES), step: 1,
                  patch: (v, s) => withOutcomes(s, v) },
                { type: 'button', icon: 'fa-equals', label: 'Uniform', title: 'Make every outcome equally likely: the most entropy n outcomes can have',
                  hidden: s => isBag(s), onClick: v => v.set(s => ({ p: Array(s.n).fill(r4(1 / s.n)) })) },
                { type: 'button', icon: 'fa-undo', label: 'Reset', title: 'Back to the preset’s distribution', hidden: s => !s.p && !s.counts,
                  onClick: v => v.set({ p: null, counts: null }) },
            ]],
        },
        math: { el: '#en-math', render: renderMath },
        sampling: {
            el: '#en-sampling',
            render: renderSampling,
            controls: [[
                { type: 'button', icon: 'fa-dice', label: 'Draw 1', title: 'Draw one outcome from the distribution',
                  disabled: (s, u, d) => d.empty || s.draws >= MAX_DRAWS, onClick: v => v.set(s => ({ draws: s.draws + 1 })) },
                { type: 'button', icon: 'fa-forward', label: 'Draw 100', title: 'Draw 100 more', disabled: (s, u, d) => d.empty || s.draws >= MAX_DRAWS,
                  onClick: v => v.set(s => ({ draws: Math.min(MAX_DRAWS, s.draws + 100) })) },
                { type: 'button', icon: 'fa-forward-fast', label: 'Draw 1,000', title: 'Draw 1,000 more', disabled: (s, u, d) => d.empty || s.draws >= MAX_DRAWS,
                  onClick: v => v.set(s => ({ draws: Math.min(MAX_DRAWS, s.draws + 1000) })) },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Forget the draws; the next ones are new', disabled: s => !s.draws,
                  onClick: v => v.set(s => ({ draws: 0, seed: s.seed + 1 })) },
            ]],
        },
    },
});

bindPlot(viz);
