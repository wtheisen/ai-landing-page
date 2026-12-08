/**
 * CNN visualizer, on the viz runtime (see VIZ_RUNTIME.md). The convolution, ReLU, pooling and the state are in
 * cnn-model.js.
 *
 * Parts: pipe (figure: input ⊛ kernel → feature map → ReLU → pool), calc (the picked cell's arithmetic),
 * play (slide the kernel one position at a time), kernel (the weights as boxes), code (the figure as NumPy, its
 * weights editable), settings = the rows input, filter (the kernel's preset and size), shape (stride, padding) and
 * layers (ReLU, pooling); group controls = play + all of those; sizes (the Math tab). The picked cell (`at`) and the slide travel in the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { N, IMAGES, IMAGE_ORDER, KERNELS, KERNEL_ORDER, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState,
         normalizeState, derive, sizeText, padOf, receptive } from './cnn-model.js';

const col = (name, a) => window.EAIColor(name, a), SIZE = FigureStyle.SIZE;
const embedded = () => document.documentElement.hasAttribute('data-embed');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const num = v => { const t = Math.abs(v) < 0.005 ? '0' : Number.isInteger(v) ? String(v) : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2).replace(/0$/, ''); return t.replace('-', '−'); };
const short = v => { const t = num(v); return t.replace(/^0\./, '.').replace(/^−0\./, '−.'); };
const poolName = { max: 'Max pool', avg: 'Average pool' };

// ---- layout of the pipeline ----

const G = 1.7;   // gap between grids, in cells
let geo = null;

// Two rows. The top: input → feature map → ReLU (or the pool, without ReLU). The bottom: the arithmetic for the
// focused cell, window ⊙ kernel = products, their sum going up into its feature-map cell; the pool under ReLU.
function plan(s, d, width, maxH = Infinity) {
    const P = d.sizes.padded, k = s.ksize, C = d.conv, pooled = d.pooled ? d.pooled.length : 0;
    const third = s.relu ? C : pooled, poolBelow = s.relu && pooled > 0;
    const top = 36, rowGap = 60, foot = 14 + SIZE.small + 8;   // names above each row; the stride under the window
    const rows = Math.max(P, C, third) + Math.max(k, poolBelow ? pooled : 0), fixed = top + rowGap + foot;
    const names = ['Window', 'Kernel', 'Products'].map(t => labelWidth([t]) + 10), sigma = labelWidth(['Σ = −0.00']);
    const calc = cs => names.reduce((t, w) => t + Math.max(k * cs, w) + G * cs, 0) + sigma;   // three slots and the sum
    const n1 = [labelWidth(['Input', d.p ? `${N}×${N}, padded to ${P}` : `${N}×${N}`], true), labelWidth(['Feature map', `${C}×${C}`], true)].map(w => w + 14);
    const row1 = cs => Math.max(P * cs, n1[0]) + 2.2 * cs + Math.max(C * cs, n1[1]) + (third ? G * cs + third * cs : 0);
    const row2 = cs => calc(cs) + (poolBelow ? G * cs + pooled * cs : 0);
    const span = cs => Math.max(row1(cs), row2(cs));
    let cs = (maxH - fixed) / rows;
    if (!Number.isFinite(cs)) cs = 46;
    for (let i = 0; i < 8; i++) cs = Math.min(cs * (width - 16) / span(cs), (maxH - fixed) / rows);
    cs = clamp(cs, 8, 46);
    const h1 = Math.max(P, C, third) * cs, h2 = Math.max(k, poolBelow ? pooled : 0) * cs;
    const height = top + h1 + rowGap + h2 + foot;
    const x0 = Math.max(4, (width - span(cs)) / 2), y2 = top + h1 + rowGap, mid1 = top + h1 / 2;
    const grids = {
        in: { x: x0, y: mid1 - P * cs / 2, n: P },
        conv: { x: x0 + Math.max(P * cs, n1[0]) + 2.2 * cs, y: mid1 - C * cs / 2, n: C },
    };
    const nextX = grids.conv.x + Math.max(C * cs, n1[1]) + G * cs;
    if (s.relu) grids.relu = { x: nextX, y: mid1 - C * cs / 2, n: C };
    else if (pooled) grids.pool = { x: nextX, y: mid1 - pooled * cs / 2, n: pooled };
    let x = x0;
    ['win', 'k', 'prod'].forEach((name, i) => { grids[name] = { x, y: y2, n: k }; x += Math.max(k * cs, names[i]) + G * cs; });
    if (poolBelow) grids.pool = { x: Math.max(grids.relu.x + (C - pooled) * cs / 2, x + sigma), y: y2, n: pooled };
    return { cs, grids, height, top };
}

let measure = null;
function labelWidth([name, sub], keepSub = false) {
    measure = measure || document.createElement('canvas').getContext('2d');
    const fs = FigureStyle.get(); measure.font = fs.font(SIZE.text, 'bold'); let w = measure.measureText(name).width;
    if (sub && keepSub) { measure.font = fs.font(SIZE.small); w += 6 + measure.measureText(sub).width; }
    return w;
}

const cellAt = (g, r, c) => ({ x: g.x + c * geo.cs, y: g.y + r * geo.cs, w: geo.cs, h: geo.cs });

function hit(canvas, e) {
    if (!geo) return null;
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    for (const [name, g] of Object.entries(geo.grids)) {
        const c = Math.floor((x - g.x) / geo.cs), r = Math.floor((y - g.y) / geo.cs);
        if (r >= 0 && c >= 0 && r < g.n && c < g.n) return [name, r, c];
    }
    return null;
}

/** The focused position, as [stage, r, c] with stage conv or pool (a relu cell is the same position as conv). */
function asAt(h) { return !h ? null : h[0] === 'relu' ? ['conv', h[1], h[2]] : h[0] === 'conv' || h[0] === 'pool' ? h : null; }

// ---- drawing ----

function gridLabel(ctx, g, text, sub, W, right = W, y = g.y) {
    const fs = FigureStyle.get(), name = fs.font(SIZE.text, 'bold'), small = fs.font(SIZE.small);
    ctx.font = name; const w = ctx.measureText(text).width;
    ctx.font = small; const ws = sub ? ctx.measureText(sub).width + 6 : 0;
    let x = Math.max(2, Math.min(g.x, right - w - ws - 4));   // keep a narrow grid's label inside the canvas
    if (x + w + ws > right && sub) { sub = null; x = Math.max(2, Math.min(g.x, right - w - 4)); }   // no room: drop the size
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = col('navy'); ctx.font = name; ctx.fillText(text, x, y - 9);
    if (sub) { ctx.font = small; ctx.fillStyle = col('muted'); ctx.fillText(sub, x + w + 6, y - 9); }
}

function drawGrid(ctx, g, value, fillOf, opts = {}) {
    const cs = geo.cs, text = cs >= 20;
    ctx.font = FigureStyle.get().mono(clamp(cs * 0.42, 9, SIZE.small)); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let r = 0; r < g.n; r++) for (let c = 0; c < g.n; c++) {
        const R = cellAt(g, r, c), v = value(r, c), dim = opts.dim && opts.dim(r, c), padCell = opts.pad && opts.pad(r, c);
        ctx.globalAlpha = dim ? 0.22 : 1;
        ctx.fillStyle = col('surface'); ctx.fillRect(R.x, R.y, R.w, R.h);
        if (!padCell) { ctx.fillStyle = fillOf(v); ctx.fillRect(R.x, R.y, R.w, R.h); }
        ctx.strokeStyle = col('grid'); ctx.lineWidth = 1; ctx.strokeRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1);
        if (padCell) { ctx.setLineDash([2, 2]); ctx.strokeStyle = col('axis'); ctx.strokeRect(R.x + 2.5, R.y + 2.5, R.w - 5, R.h - 5); ctx.setLineDash([]); }
        if (text && !dim) { ctx.fillStyle = opts.ink ? opts.ink(v) : col('ink'); ctx.fillText(padCell ? '0' : short(v), R.x + R.w / 2, R.y + R.h / 2 + 0.5); }
    }
    ctx.globalAlpha = 1;
}

function box(ctx, g, r, c, size, colour, width = 2.5, dash = null, fillA = 0) {
    const R = cellAt(g, r, c), w = size * geo.cs;
    if (fillA) { ctx.fillStyle = col(colour, fillA); ctx.fillRect(R.x, R.y, w, w); }
    ctx.strokeStyle = col(colour); ctx.lineWidth = width; if (dash) ctx.setLineDash(dash);
    ctx.strokeRect(R.x, R.y, w, w); ctx.setLineDash([]);
}

function arrow(ctx, x1, y1, x2, y2) {
    ctx.strokeStyle = col('axis'); ctx.fillStyle = col('axis'); ctx.lineWidth = SIZE.thin;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const a = Math.atan2(y2 - y1, x2 - x1), h = 9;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - h * Math.cos(a - 0.4), y2 - h * Math.sin(a - 0.4)); ctx.lineTo(x2 - h * Math.cos(a + 0.4), y2 - h * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
}

function arrowTo(ctx, x1, y1, x2, y2, colour) {
    ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const a = Math.atan2(y2 - y1, x2 - x1), h = 10;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - h * Math.cos(a - 0.4), y2 - h * Math.sin(a - 0.4)); ctx.lineTo(x2 - h * Math.cos(a + 0.4), y2 - h * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
}

function renderPipe(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const h = hit(canvas, e), cur = viz.ui.hover;
            canvas.style.cursor = h && !['k', 'win', 'prod'].includes(h[0]) && !readonly() ? 'pointer' : '';
            if (String(h) !== String(cur)) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = hit(canvas, e), st = viz.state;
            if (!h || ['k', 'win', 'prod'].includes(h[0])) return;
            stop(viz);
            if (h[0] === 'in') {   // paint: toggle a real (unpadded) pixel between 0 and 1
                const p = padOf(st), r = h[1] - p, c = h[2] - p;
                if (r < 0 || c < 0 || r >= N || c >= N) return;
                const px = viz.derived().img.flat();
                px[r * N + c] = px[r * N + c] >= 0.5 ? 0 : 1;
                return viz.set({ pixels: px });
            }
            viz.set({ at: asAt(h), sweep: false });
        });
    }
    // in a slide (?embed=fig) the runtime gives the canvas its box and the pipeline fits it, centred; on the site page
    // the pipeline fits the window's height (one screen) and the canvas takes the pipeline's shape
    let ctx, W, H;
    if (document.documentElement.getAttribute('data-embed') === 'fig') {
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, H);
        const dy = (H - geo.height) / 2;
        for (const g of Object.values(geo.grids)) g.y += dy;
    } else {
        const box0 = canvas.getBoundingClientRect(), width = box0.width || 600;
        const below = document.getElementById('cnn-settings'), under = below && below.offsetParent ? below.getBoundingClientRect().bottom - box0.bottom : 0;   // the settings row under it
        const maxH = embedded() ? Infinity : Math.max(300, window.innerHeight - (box0.top + window.scrollY) - under - 24);
        geo = plan(s, d, width, maxH);
        canvas.style.aspectRatio = (width / geo.height).toFixed(4);
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, maxH);
    }
    ctx.clearRect(0, 0, W, H);
    const g = geo.grids, cs = geo.cs, p = d.p;

    // shared colour scale for the feature map, ReLU and pool, so they compare
    const big = Math.max(1e-9, ...d.feat.flat().map(Math.abs));
    const div = v => (v < 0 ? col('blue', 0.1 + 0.75 * Math.min(1, -v / big)) : col('red', 0.1 + 0.75 * Math.min(1, v / big)));
    const gray = v => col('ink', 0.06 + 0.8 * clamp(v, 0, 1));
    const inkOn = v => (v > 0.55 ? col('surface') : col('ink'));
    const wBig = Math.max(1e-9, ...d.K.flat().map(Math.abs));

    // the slide: positions after the current one are not computed yet
    const sweepAt = s.sweep && s.at && s.at[0] === 'conv' ? s.at[1] * d.conv + s.at[2] : null;
    const notYet = (r, c) => sweepAt !== null && r * d.conv + c > sweepAt;
    const poolNotYet = (i, j) => sweepAt !== null && (2 * i + 1) * d.conv + 2 * j + 1 > sweepAt;

    const isPad = (r, c) => r < p || c < p || r >= p + N || c >= p + N;
    drawGrid(ctx, g.in, (r, c) => d.padded[r][c], gray, { pad: isPad, ink: inkOn });
    drawGrid(ctx, g.k, (r, c) => d.K[r][c], v => (v < 0 ? col('blue', 0.12 + 0.6 * -v / wBig) : col('red', 0.12 + 0.6 * v / wBig)));
    // the products: the focused window's values times the kernel's weights, which sum to the feature-map cell
    const at = asAt(viz.ui.hover) || s.at;
    const conv = at && at[0] === 'conv' && at[1] < d.conv && at[2] < d.conv ? at : null;
    const prod = conv && d.K.map((row, m) => row.map((w, n) => d.padded[conv[1] * s.stride + m][conv[2] * s.stride + n] * w));
    const pBig = prod ? Math.max(1e-9, ...prod.flat().map(Math.abs)) : 1;
    const winAt = (m, n) => (conv ? d.padded[conv[1] * s.stride + m][conv[2] * s.stride + n] : 0);
    drawGrid(ctx, g.win, winAt, gray, { ink: inkOn, dim: () => !conv });
    drawGrid(ctx, g.prod, (r, c) => (prod ? prod[r][c] : 0), v => (v < 0 ? col('blue', 0.12 + 0.6 * -v / pBig) : col('red', 0.12 + 0.6 * v / pBig)), { dim: () => !prod });
    drawGrid(ctx, g.conv, (r, c) => d.feat[r][c], div, { dim: notYet });
    if (g.relu) drawGrid(ctx, g.relu, (r, c) => d.act[r][c], div, { dim: notYet });
    if (g.pool) drawGrid(ctx, g.pool, (r, c) => d.pooled[r][c], div, { dim: poolNotYet });

    // each row's names share one line, each kept clear of the next grid's
    const gap = 10, t2 = g.win.y;
    const third = g.relu || g.pool;
    gridLabel(ctx, g.in, 'Input', p ? `${N}×${N}, padded to ${d.sizes.padded}` : `${N}×${N}`, W, g.conv.x - gap);
    gridLabel(ctx, g.conv, 'Feature map', `${d.conv}×${d.conv}`, W, third ? third.x - gap : W);
    if (g.relu) gridLabel(ctx, g.relu, 'ReLU', `${d.conv}×${d.conv}`, W, W);
    gridLabel(ctx, g.win, 'Window', null, W, g.k.x - gap, t2);
    gridLabel(ctx, g.k, 'Kernel', null, W, g.prod.x - gap, t2);
    gridLabel(ctx, g.prod, 'Products', null, W, W, t2);
    if (g.pool) gridLabel(ctx, g.pool, poolName[s.pool], `${d.pooled.length}×${d.pooled.length}`, W, W, g.relu ? t2 : g.pool.y);

    // flow arrows and the arithmetic's signs
    const mid = gg => gg.y + gg.n * cs / 2, right = gg => gg.x + gg.n * cs;
    if (third) arrow(ctx, right(g.conv) + 4, mid(g.conv), third.x - 4, mid(g.conv));
    if (g.pool && g.relu) arrow(ctx, g.pool.x + g.pool.n * cs / 2, g.relu.y + g.relu.n * cs + 4, g.pool.x + g.pool.n * cs / 2, g.pool.y - 32);
    ctx.fillStyle = col('ink'); ctx.font = FigureStyle.get().font(SIZE.text, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('⊙', (right(g.win) + g.k.x) / 2, mid(g.k));
    ctx.fillText('=', (right(g.k) + g.prod.x) / 2, mid(g.k));
    ctx.font = FigureStyle.get().font(SIZE.small); ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(`stride ${s.stride}` + (p ? `, pad ${p}` : ''), g.win.x, g.win.y + g.win.n * cs + 8);

    // the focused position
    if (conv) {
        const [, r, c] = at;
        box(ctx, g.in, r * s.stride, c * s.stride, s.ksize, 'gold-strong', 2.5, null, 0.22);
        box(ctx, g.k, 0, 0, s.ksize, 'gold-strong', 2); box(ctx, g.prod, 0, 0, s.ksize, 'gold-strong', 2);
        box(ctx, g.conv, r, c, 1, 'ink', 2.5);
        if (g.relu) box(ctx, g.relu, r, c, 1, 'ink', 2.5);
        if (g.pool && r >> 1 < g.pool.n && c >> 1 < g.pool.n) box(ctx, g.pool, r >> 1, c >> 1, 1, 'gold-strong', 1.5, [3, 2]);
        box(ctx, g.win, 0, 0, s.ksize, 'gold-strong', 2);
        // the window, copied down out of the input
        const ax = g.in.x + c * s.stride * cs, ay = g.in.y + g.in.n * cs + 3, ww = s.ksize * cs, wy = g.win.y - SIZE.text - 16;
        ctx.strokeStyle = col('gold-strong', 0.55); ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(g.win.x, wy); ctx.moveTo(ax + ww, ay); ctx.lineTo(g.win.x + ww, wy); ctx.stroke(); ctx.setLineDash([]);
        // the products' sum, beside them, goes up into its feature-map cell
        const sum = prod.flat().reduce((t, v) => t + v, 0), text = `Σ = ${num(sum)}`, sx = right(g.prod) + 0.6 * cs, sy = mid(g.prod);
        ctx.font = FigureStyle.get().font(SIZE.text, 'bold'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = col('navy');
        ctx.fillText(text, sx, sy);
        const b = cellAt(g.conv, r, c), tw = ctx.measureText(text).width;
        arrowTo(ctx, sx + tw - 4, sy - SIZE.text * 0.7, b.x + cs / 2, g.conv.y + g.conv.n * cs + 3, col('gold-strong'));   // up to the cell's column
    } else if (at && at[0] === 'pool' && g.pool && at[1] < g.pool.n && at[2] < g.pool.n) {
        const [, i, j] = at, f = receptive(s, i, j);
        box(ctx, g.in, f.r, f.c, f.size, 'gold-strong', 2, [5, 3], 0.18);
        box(ctx, g.conv, 2 * i, 2 * j, 2, 'gold-strong', 2, null, 0.15);
        if (g.relu) box(ctx, g.relu, 2 * i, 2 * j, 2, 'gold-strong', 2.5, null, 0.15);
        box(ctx, g.pool, i, j, 1, 'ink', 2.5);
    }
    const h = viz.ui.hover;
    if (h && h[0] === 'in' && !readonly()) { const R = cellAt(g.in, h[1], h[2]); ctx.strokeStyle = col('blue'); ctx.lineWidth = 2; ctx.strokeRect(R.x + 1, R.y + 1, R.w - 2, R.h - 2); }

}

// ---- the arithmetic for the focused cell ----

function renderCalc(el, s, d, viz) {
    const t = d.detail;
    if (!t) { el.innerHTML = '<p class="cnn-empty">Click a cell of the feature map or the pool to see its arithmetic.</p>'; return; }
    if (t.kind === 'conv') {
        const k = s.ksize, rows = Array.from({ length: k }, (_, m) => t.terms.filter(q => q.m === m));
        const nz = t.terms.filter(q => q.p !== 0);
        el.innerHTML = `<div class="cnn-calc-head"><strong>Feature map (${t.r}, ${t.c})</strong> = Σ input × kernel, window at (${t.r * s.stride}, ${t.c * s.stride})${d.p ? ' of the padded input' : ''}</div>`
            + `<div class="cnn-calc-body"><table class="cnn-products" aria-label="Products of the window and the kernel">${rows.map(row => '<tr>' + row.map(q =>
                `<td class="${q.p > 0 ? 'cnn-pos' : q.p < 0 ? 'cnn-neg' : ''}"><span>${short(q.x)}×${short(q.w)}</span></td>`).join('') + '</tr>').join('')}</table>`
            + `<div class="cnn-sum"><code>${nz.length ? nz.map(q => num(q.p)).join(' + ').replace(/\+ −/g, '− ') : '0'}</code><div>= <strong>${num(t.sum)}</strong>`
            + (s.relu ? ` → ReLU → <strong>${num(t.out)}</strong>${t.sum < 0 ? ' (negative, so 0)' : ''}` : '') + '</div>'
            + `<div class="cnn-note">${s.kernel === 'custom' ? 'Your own kernel.' : `${KERNELS[s.kernel].label}: ${KERNELS[s.kernel].note}.`}</div></div></div>`;
    } else {
        const fn = s.pool === 'avg' ? 'mean' : 'max', f = t.field;
        el.innerHTML = `<div class="cnn-calc-head"><strong>${poolName[s.pool]} (${t.r}, ${t.c})</strong> = ${fn} of a 2×2 block of the ${s.relu ? 'ReLU output' : 'feature map'}</div>`
            + `<div class="cnn-calc-body"><div class="cnn-sum"><code>${fn}(${t.values.map(num).join(', ')})</code><div>= <strong>${num(t.out)}</strong></div>`
            + `<div class="cnn-note">Its receptive field: a ${f.size}×${f.size} patch of the ${d.p ? 'padded ' : ''}input (dashed). One pool cell summarizes more of the image than one feature-map cell (${s.ksize}×${s.ksize}).</div></div></div>`;
    }
}

// ---- the code: the figure as Python ----
// The figure's state written as NumPy, in the book's code look. The kernel's weights are inputs in the code: editing
// one sets the kernel, as the weight boxes do. While a feature-map cell is picked (or the kernel slides), the loop's
// lines show its i, j and result as comments and the sum's line is marked. Nothing runs: the code is a view of the state.

const KW = new Set(['for', 'in']), BI = new Set(['range']);
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function hl(t) {
    const cm = t.indexOf('#'), code = cm < 0 ? t : t.slice(0, cm);
    const out = code.replace(/("[^"]*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|([^"\w]+)/g, (m, st, nu, id, rest) =>
        st ? `<span class="st">${esc(st)}</span>` : nu ? `<span class="nu">${nu}</span>`
        : id ? (KW.has(id) ? `<span class="kw">${id}</span>` : BI.has(id) ? `<span class="bi">${id}</span>` : id) : esc(rest));
    return out + (cm < 0 ? '' : `<span class="cm">${esc(t.slice(cm))}</span>`);
}
const pyNum = v => String(Math.round(v * 1e4) / 1e4);
/** A weight as code: a long decimal that is a simple fraction is written as one (the blur's 0.1111 → 1/9, valid Python). */
const pyWeight = v => {
    const t = pyNum(v);
    if (t.length <= 5) return t;
    for (let den = 2; den <= 25; den++) { const n = Math.round(v * den); if (n && Math.abs(v * den - n) < 1e-3 * den) return `${n}/${den}`; }
    return t;
};

/** The code's lines: { t: code, c: comment, row: a kernel row (its weights are inputs), tag: what the picked cell notes }. */
function codeLines(s, d) {
    const k = s.ksize, C = d.conv, p = d.p, st = s.stride, q = d.pooled ? d.pooled.length : 0;
    const L = [{ t: s.pixels ? 'X = drawing' : `X = image["${s.image}"]`, c: s.pixels ? 'painted, 8×8, 0 to 1' : '8×8, 0 to 1' }];
    for (let r = 0; r < k; r++) L.push({ t: r ? '              [' : 'K = np.array([[', row: r, end: r === k - 1 ? ']])' : '],',
        c: r === k - 1 ? (s.kernel === 'custom' ? 'your kernel' : KERNELS[s.kernel].label.toLowerCase()) : '' });
    if (p) L.push({ t: `X = np.pad(X, ${p})`, c: `same padding: ${p} zero${p > 1 ? 's' : ''} round it` });
    L.push({ t: `F = np.zeros((${C}, ${C}))`, c: 'the feature map' });
    L.push({ t: `for i in range(${C}):`, tag: 'i' });
    L.push({ t: `    for j in range(${C}):`, tag: 'j' });
    const at = v => (st === 1 ? v : `${st}*${v}`);
    L.push({ t: `        F[i, j] = (X[${at('i')}:${at('i')}+${k}, ${at('j')}:${at('j')}+${k}] * K).sum()`, tag: 'f' });
    if (s.relu) L.push({ t: 'F = np.maximum(F, 0)', c: 'ReLU' });
    if (q) L.push({ t: `P = ${2 * q === C ? 'F' : `F[:${2 * q}, :${2 * q}]`}.reshape(${q}, 2, ${q}, 2).${s.pool === 'avg' ? 'mean' : 'max'}(axis=(1, 3))`,
        c: `2×2 ${s.pool === 'avg' ? 'average' : 'max'} pool` });
    return L;
}

/** The code's type as large as its column allows, no wider: on a slide the slide's small text size at most (15 px),
 *  on the page 13 px (the side column is one screen tall); 9 px at least. */
function fitCode(el) {
    const fit = () => {
        const box = el.querySelector('.cnn-code'), src = box && box.querySelector('.src'); if (!src) return;
        const max = embedded() ? SIZE.small : 13;
        box.style.fontSize = max + 'px';
        const need = src.scrollWidth, room = src.clientWidth;
        if (need > room && room > 0) box.style.fontSize = Math.max(9, Math.floor(max * room / need * 10) / 10) + 'px';
    };
    fit();
    if (!el.dataset.fit) { el.dataset.fit = '1'; new ResizeObserver(fit).observe(el); }
}

function renderCode(el, s, d, viz) {
    const k = s.ksize, L = codeLines(s, d);
    // comments line up a little past the longest line (a kernel row counts its weights as shown)
    const shown = l => (l.row === undefined ? l.t.length : l.t.length + l.end.length + d.K[l.row].map(pyWeight).join(', ').length);
    const colm = Math.max(...L.filter(l => l.c).map(shown)) + 3;
    const html = '<div class="cnn-code" translate="no"><div class="gutter">' + L.map((_, i) => `<div>${i + 1}</div>`).join('') + '</div><div class="src">'
        + L.map(l => `<div class="ln"${l.tag ? ` data-tag="${l.tag}"` : ''}>`
            + (l.row === undefined ? hl(l.t) : esc(l.t) + Array.from({ length: k }, (_, c) => `<input class="nu" data-i="${l.row * k + c}" inputmode="decimal" spellcheck="false" autocomplete="off" aria-label="Weight row ${l.row}, column ${c}">`).join(', ') + esc(l.end))
            + (l.c ? `<span class="cm" style="margin-left:${colm - shown(l)}ch"># ${esc(l.c)}</span>` : '')
            + (l.tag ? `<span class="cm ann" style="margin-left:${Math.max(3, colm - shown(l))}ch"></span>` : '') + '</div>').join('') + '</div></div>';
    if (el.dataset.html !== html) {
        el.dataset.html = html;
        const focus = document.activeElement?.closest?.('#' + el.id) ? document.activeElement.dataset.i : null;
        el.innerHTML = html;
        if (focus != null) el.querySelector(`input[data-i="${focus}"]`)?.focus();
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('change', e => {
                const inp = e.target.closest('input[data-i]'); if (!inp) return;
                const w = viz.derived().K.flat(), m = inp.value.trim().replace(/[−–]/, '-').match(/^(-?\d*\.?\d+)\s*(?:\/\s*(\d*\.?\d+))?$/);
                if (readonly() || !m || (m[2] && +m[2] === 0)) { inp.value = pyWeight(w[+inp.dataset.i]); return; }
                w[+inp.dataset.i] = m[2] ? +m[1] / +m[2] : +m[1];
                viz.set({ kernel: 'custom', weights: w });
            });
            el.addEventListener('input', e => { if (e.target.matches('input[data-i]')) e.target.style.width = `${Math.max(1, e.target.value.length)}ch`; });
            el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[data-i]')) e.target.blur(); });
        }
    }
    const flat = d.K.flat();
    el.querySelectorAll('input[data-i]').forEach(inp => {
        const v = pyWeight(flat[+inp.dataset.i]);
        if (document.activeElement !== inp && inp.value !== v) inp.value = v;
        inp.style.width = `${Math.max(1, inp.value.length)}ch`;
        inp.readOnly = readonly();
    });
    fitCode(el);
    // the picked feature-map cell: its i, j and result beside the lines that make it
    const t = d.detail && d.detail.kind === 'conv' ? d.detail : null;
    const ann = t ? { i: `i = ${t.r}`, j: `j = ${t.c}`, f: `F[${t.r}, ${t.c}] = ${pyNum(t.sum)}` } : {};
    el.querySelectorAll('.ln[data-tag]').forEach(ln => {
        ln.classList.toggle('cnn-at', !!t && ln.dataset.tag === 'f');
        ln.querySelector('.ann').textContent = t ? '# ' + ann[ln.dataset.tag] : '';
    });
}

// ---- playback: slide the kernel ----

let timer = 0;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function move(viz, delta) {
    const s = viz.state, d = viz.derived(), n = d.positions;
    const cur = s.sweep && s.at && s.at[0] === 'conv' ? s.at[1] * d.conv + s.at[2] : -1;
    const i = clamp(cur + delta, 0, n - 1);
    viz.set({ at: ['conv', Math.floor(i / d.conv), i % d.conv], sweep: true });
    return i;
}
function play(viz) {
    if (timer) return stop(viz);
    const s = viz.state, d = viz.derived();
    if (!(s.sweep && s.at && s.at[0] === 'conv') || s.at[1] * d.conv + s.at[2] >= d.positions - 1) viz.set({ at: ['conv', 0, 0], sweep: true });
    viz.setUI({ playing: true });
    const tick = () => {
        const i = move(viz, 1);
        if (i >= viz.derived().positions - 1) return stop(viz);
        timer = setTimeout(tick, 420);
    };
    timer = setTimeout(tick, 420);
}

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="cnn-play"><span class="btn-group btn-group-sm" aria-label="Slide the kernel">'
            + '<button type="button" class="btn btn-default" data-act="prev" title="Previous position"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="next" title="Next position">Next <i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="all" title="Show the whole feature map">Show all</button></span>'
            + '<span class="cnn-pos" role="status"></span></div>';
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            if (a === 'play') return play(viz);
            stop(viz);
            if (a === 'next') move(viz, 1);
            else if (a === 'prev') move(viz, -1);
            else viz.set({ sweep: false });
        });
    }
    el.querySelector('[data-act="play"]').innerHTML = viz.ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    const on = s.sweep && s.at && s.at[0] === 'conv', i = on ? s.at[1] * d.conv + s.at[2] : null;
    el.querySelector('[data-act="all"]').disabled = !on;
    el.querySelector('[data-act="prev"]').disabled = !on || i === 0;
    el.querySelector('.cnn-pos').textContent = on ? `${i + 1} of ${d.positions}` : `${d.positions} positions`;
}

// ---- the kernel editor ----

function renderKernel(el, s, d, viz) {
    // the weights as a grid of boxes (the choice of preset is the filter row's dropdown); on the page the code holds
    // the weights instead and these are hidden, so this is for slides (parts=kernel)
    const key = `${s.ksize}`;
    if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = `<div class="cnn-kernel"><div class="cnn-weights size-${s.ksize}" role="group" aria-label="Kernel weights">`
            + Array.from({ length: s.ksize * s.ksize }, (_, i) => `<input type="number" step="0.5" class="form-control input-sm" data-i="${i}" aria-label="Weight row ${Math.floor(i / s.ksize)}, column ${i % s.ksize}">`).join('')
            + '</div></div>';
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('change', e => {
                const inp = e.target.closest('[data-i]'); if (!inp) return;
                if (readonly()) { inp.value = viz.derived().K.flat()[+inp.dataset.i]; return; }
                const w = viz.derived().K.flat(); w[+inp.dataset.i] = Number.isFinite(+inp.value) && inp.value !== '' ? +inp.value : 0;
                viz.set({ kernel: 'custom', weights: w });
            });
        }
    }
    const flat = d.K.flat();
    el.querySelectorAll('[data-i]').forEach(inp => {
        const v = flat[+inp.dataset.i], shown = Number.isInteger(v) ? String(v) : String(Math.round(v * 1e4) / 1e4);
        if (document.activeElement !== inp && inp.value !== shown) inp.value = shown;
        inp.readOnly = readonly();
        inp.classList.toggle('cnn-w-pos', v > 0); inp.classList.toggle('cnn-w-neg', v < 0);
    });
}

// ---- the Math tab: sizes, parameters, receptive field ----

function renderSizes(el, s, d) {
    const p = padOf(s), dense = N * N * d.conv * d.conv;
    el.innerHTML = '<h4><i class="fa fa-arrows-alt"></i> Output size</h4>'
        + '<div class="math-formula-display"><code>out = ⌊(n − k + 2p) / s⌋ + 1</code></div>'
        + `<p class="cnn-live"><code>${sizeText(s)}</code></p>`
        + `<p class="formula-desc">n = ${N} input, k = ${s.ksize} kernel, p = ${p} padding${s.pad === 'same' ? ' (same: ⌊k/2⌋)' : ' (valid: none)'}, s = ${s.stride} stride.`
        + (s.stride === 2 ? ' Stride 2 skips every other position, so the map is about half as wide.' : '') + '</p>'
        + (d.pooled ? `<p class="formula-desc">Then 2×2 pooling with stride 2: ⌊${d.conv} / 2⌋ = ${d.pooled.length}.${d.conv % 2 ? ' The last row and column are dropped.' : ''}</p>` : '')
        + '<h4><i class="fa fa-cubes"></i> Parameters</h4>'
        + `<table class="table table-condensed cnn-table"><tbody><tr><td>This kernel</td><td>${s.ksize}×${s.ksize} weights + 1 bias = <strong>${d.params}</strong></td></tr>`
        + `<tr><td>A dense layer, same input and output</td><td>${N * N} × ${d.conv * d.conv} = <strong>${dense.toLocaleString()}</strong> weights</td></tr></tbody></table>`
        + '<p class="formula-desc">The kernel is shared: the same weights are used at every position. That is why a convolution needs so few, and why it finds a pattern wherever it appears.</p>'
        + '<h4><i class="fa fa-expand"></i> Receptive field</h4>'
        + `<p class="formula-desc">One feature-map cell sees ${s.ksize}×${s.ksize} input pixels.`
        + (d.pooled ? ` One pool cell sees ${receptive(s, 0, 0).size}×${receptive(s, 0, 0).size}: each layer of conv and pooling widens what a cell summarizes.` : '') + '</p>';
}

// ---- the page ----

const viz = defineViz({
    id: 'cnn',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null, playing: false },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'input', 'filter', 'kernel', 'shape', 'layers'] },
    views: {
        pipe: { el: '#cnn-pipe', figure: true, render: renderPipe },
        calc: { el: '#cnn-calc', render: renderCalc },
        play: { el: '#cnn-play', render: renderPlay },
        kernel: { el: '#cnn-kernel', render: renderKernel },
        code: { el: '#cnn-code', render: renderCode },
        settings: {
            el: '#cnn-settings',
            controls: [
                { part: 'input', controls: [{ type: 'select', key: 'image', label: 'Input', options: IMAGE_ORDER.map(k => ({ value: k, label: IMAGES[k].label })), patch: v => ({ image: v, pixels: null }) },
                 { type: 'button', label: 'Clear', icon: 'fa-eraser', title: 'A blank input to paint on', onClick: v => v.set({ pixels: Array(N * N).fill(0) }) }] },
                { part: 'filter', controls: [{ type: 'select', key: 'kernel', label: 'Kernel', options: [...KERNEL_ORDER.map(k => ({ value: k, label: KERNELS[k].label })), { value: 'custom', label: 'Custom' }],
                    patch: v => (v === 'custom' ? { kernel: 'custom', weights: viz.derived().K.flat() } : { kernel: v, weights: null }) },
                 { type: 'segmented', key: 'ksize', label: 'Size', options: [{ value: 3, label: '3×3' }, { value: 5, label: '5×5' }], patch: v => ({ ksize: +v, sweep: false }) }] },
                { part: 'shape', controls: [{ type: 'segmented', key: 'stride', label: 'Stride', options: [{ value: 1, label: '1' }, { value: 2, label: '2' }], patch: v => ({ stride: +v, sweep: false }) },
                 { type: 'segmented', key: 'pad', label: 'Padding', options: [{ value: 'valid', label: 'Valid' }, { value: 'same', label: 'Same' }], patch: v => ({ pad: v, sweep: false }) }] },
                { part: 'layers', controls: [{ type: 'toggle', key: 'relu', label: 'ReLU' },
                 { type: 'segmented', key: 'pool', label: 'Pooling', options: [{ value: 'max', label: 'Max' }, { value: 'avg', label: 'Average' }, { value: 'none', label: 'None' }] }] },
            ],
        },
        sizes: { el: '#cnn-sizes', render: renderSizes },
    },
});

viz.on('change', (s, source) => { if (timer && source !== 'local') stop(viz); });
