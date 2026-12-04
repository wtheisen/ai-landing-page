/**
 * Normalization visualizer, on the viz runtime (see VIZ_RUNTIME.md). The tensor, the five layers and the state are in
 * normalization-model.js.
 *
 * Parts: norm (the layer buttons), badge, say (what a group spans), tensor (figure), strip (one group, before and
 * after, on one axis), groups (GroupNorm's G), settings (group controls = groups + settings), axes (the reduction-axes
 * table), math. The picked cell travels in the state; hovering shows another cell's group locally.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { NORMS, LAYOUTS, LIMITS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, legacyDefaults, migrateState, normalizeState,
         derive, describe, members, divisors } from './normalization-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const f2 = v => (Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2));
const f4 = v => (Math.abs(v) < 5e-5 ? '0.0000' : v.toFixed(4));
const signed = v => (v < 0 ? `(−${f4(-v)})` : f4(v));
const DIM = { n: 'blue', c: 'green', s: 'gold-strong' };   // the three axes, the same colour everywhere

/** Axis names for the layout: [batch, the c axis, the s axis]. In sequence, c is the feature d and s the token t. */
const names = s => (s.layout === 'sequence' ? ['b', 'd', 't'] : ['n', 'c', 's']);
const cellName = (s, [n, c, t]) => { const [a, b, d] = names(s); return `[${a}=${n}, ${b}=${c}, ${d}=${t}]`; };

// ---- the tensor figure ----
// One block per batch item, side by side. Image: rows are channels, columns positions. Sequence: rows are tokens,
// columns features (the way a transformer's activations are usually drawn).

let geo = null;
function grid(s) { return s.layout === 'sequence' ? { rows: s.S, cols: s.C } : { rows: s.C, cols: s.S }; }
const rc = (s, c, t) => (s.layout === 'sequence' ? { row: t, col: c } : { row: c, col: t });

function layoutTensor(s, width, height) {
    const { rows, cols } = grid(s), padL = 30, padT = 34, padR = 8, padB = 8, gap = 0.9;   // gap in cells
    const cell = Math.min((width - padL - padR) / (s.N * cols + (s.N - 1) * gap), (height - padT - padB) / rows);
    const w = cell * (s.N * cols + (s.N - 1) * gap), x0 = padL + (width - padL - padR - w) / 2;
    geo = { cell, rows, cols, x0, y0: padT, blockX: n => x0 + n * (cols + gap) * cell };
}

function cellRect(s, n, c, t) {
    const { row, col: k } = rc(s, c, t);
    return { x: geo.blockX(n) + k * geo.cell, y: geo.y0 + row * geo.cell, w: geo.cell, h: geo.cell };
}

function hitCell(s, canvas, e) {
    if (!geo) return null;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    for (let n = 0; n < s.N; n++) {
        const bx = geo.blockX(n);
        if (x < bx || x >= bx + geo.cols * geo.cell || y < geo.y0 || y >= geo.y0 + geo.rows * geo.cell) continue;
        const k = Math.floor((x - bx) / geo.cell), row = Math.floor((y - geo.y0) / geo.cell);
        return s.layout === 'sequence' ? [n, k, row] : [n, row, k];
    }
    return null;
}

/** A diverging fill: blue below zero, red above, stronger with size. */
function fill(v, scale) { const a = clamp(Math.abs(v) / scale, 0, 1); return v < 0 ? col('blue', 0.08 + 0.8 * a) : col('red', 0.08 + 0.8 * a); }

function renderTensor(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const h = hitCell(viz.state, canvas, e), cur = viz.ui.hover;
            canvas.style.cursor = h && !readonly() ? 'pointer' : '';
            if (String(h) !== String(cur)) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = hitCell(viz.state, canvas, e);
            if (h) viz.set({ pick: h });
        });
        canvas.addEventListener('keydown', e => {
            if (readonly() || !viz.state.pick) return;
            const st = viz.state, [n, c, t] = st.pick, seq = st.layout === 'sequence';
            const move = { ArrowLeft: seq ? [0, -1, 0] : [0, 0, -1], ArrowRight: seq ? [0, 1, 0] : [0, 0, 1],
                           ArrowUp: seq ? [0, 0, -1] : [0, -1, 0], ArrowDown: seq ? [0, 0, 1] : [0, 1, 0] }[e.key];
            if (!move) return;
            e.preventDefault();
            viz.set({ pick: [clamp(n + move[0], 0, st.N - 1), clamp(c + move[1], 0, st.C - 1), clamp(t + move[2], 0, st.S - 1)] });
        });
    }
    // The canvas keeps its width; its height follows the grid's shape (within limits).
    const { rows, cols } = grid(s), aspect = clamp((s.N * cols + (s.N - 1) * 0.9 + 1.6) / (rows + 1.7), 1.25, 3.2);
    canvas.style.aspectRatio = aspect.toFixed(3);
    const { ctx, width, height } = fitCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    layoutTensor(s, width, height);

    const focus = viz.ui.hover || s.pick, inGroup = new Set(focus ? members(s, focus).map(String) : []);
    const vals = s.show === 'y' ? d.y : d.T.x, scale = s.show === 'y' ? 2.5 : Math.max(1, ...d.T.x.flat(2).map(Math.abs));
    const M = mono(), [an, ac, as] = names(s), small = Math.max(9, Math.min(12, geo.cell * 0.3));

    // axis labels: the batch index above each block, column indices above, row indices left of the first block
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    for (let n = 0; n < s.N; n++) {
        const bx = geo.blockX(n), bw = geo.cols * geo.cell;
        ctx.font = `600 ${small + 1}px ${M}`; ctx.fillStyle = col(DIM.n); ctx.fillText(`${an}=${n}`, bx + bw / 2, geo.y0 - 18);
        ctx.font = `${small}px ${M}`; ctx.fillStyle = col(s.layout === 'sequence' ? DIM.c : DIM.s);
        for (let k = 0; k < geo.cols; k++) if (geo.cols <= 8 || k % 2 === 0) ctx.fillText(`${s.layout === 'sequence' ? ac : as}${k}`, bx + (k + 0.5) * geo.cell, geo.y0 - 5);
    }
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.font = `${small}px ${M}`; ctx.fillStyle = col(s.layout === 'sequence' ? DIM.s : DIM.c);
    for (let r = 0; r < geo.rows; r++) ctx.fillText(`${s.layout === 'sequence' ? as : ac}${r}`, geo.x0 - 5, geo.y0 + (r + 0.5) * geo.cell);

    // cells
    const showText = geo.cell >= 22;
    ctx.textAlign = 'center'; ctx.font = `${Math.min(12, geo.cell * 0.3)}px ${M}`;
    for (let n = 0; n < s.N; n++) for (let c = 0; c < s.C; c++) for (let t = 0; t < s.S; t++) {
        const r = cellRect(s, n, c, t), v = vals[n][c][t], member = inGroup.has(String([n, c, t]));
        ctx.globalAlpha = focus && !member ? 0.28 : 1;
        ctx.fillStyle = col('surface'); ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
        ctx.fillStyle = fill(v, scale); ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
        if (showText) { ctx.fillStyle = col('ink'); ctx.fillText(Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1), r.x + r.w / 2, r.y + r.h / 2 + 0.5); }
    }
    ctx.globalAlpha = 1;
    // the group: one outline around each of its cells, drawn on top
    ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2;
    inGroup.forEach(k => { const [n, c, t] = k.split(',').map(Number), r = cellRect(s, n, c, t); ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); });
    if (s.pick) { const r = cellRect(s, ...s.pick); ctx.strokeStyle = col('ink'); ctx.lineWidth = 2.5; ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1); }
    if (viz.ui.hover && String(viz.ui.hover) !== String(s.pick)) { const r = cellRect(s, ...viz.ui.hover); ctx.strokeStyle = col('ink', 0.6); ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]); }
    el.querySelector('figcaption').textContent = s.show === 'y'
        ? `Output y after ${NORMS[s.norm].label}${s.affine ? ' and γ, β' : ''}. Colour: blue below 0, red above.`
        : 'Input activations x. Colour: blue below 0, red above. Click a cell to pick it; its group is outlined.';
}

// ---- the strip: the focused group's values before and after, on one axis ----

function renderStrip(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), { ctx, width, height } = fitCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const focus = viz.ui.hover || s.pick, cap = el.querySelector('figcaption');
    if (!focus) { cap.textContent = 'Pick a cell to see its group before and after.'; return; }
    const cells = members(s, focus), x = cells.map(([n, c, t]) => d.T.x[n][c][t]), y = cells.map(([n, c, t]) => d.y[n][c][t]);
    const k = x.length, mean = x.reduce((a, v) => a + v, 0) / k, sd = Math.sqrt(x.reduce((a, v) => a + (v - mean) ** 2, 0) / k);
    const rms = Math.sqrt(x.reduce((a, v) => a + v * v, 0) / k);
    const lo = Math.min(-1.5, ...x, ...y), hi = Math.max(1.5, ...x, ...y), padL = 74, padR = 14;
    const X = v => padL + (v - lo) / (hi - lo) * (width - padL - padR);
    const yTop = height * 0.3, yBot = height * 0.74, M = mono();
    // axes, zero line and ticks
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1;
    [yTop, yBot].forEach(yy => { ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(width - padR, yy); ctx.stroke(); });
    ctx.strokeStyle = col('grid'); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(X(0), yTop - 16); ctx.lineTo(X(0), yBot + 14); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const step = hi - lo > 12 ? 4 : hi - lo > 6 ? 2 : 1;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { ctx.fillText(String(v), X(v), yBot + 8); ctx.fillRect(X(v) - 0.5, yBot - 3, 1, 6); }
    // labels
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `600 11px ${M}`; ctx.fillStyle = col('ink');
    ctx.fillText('x', 8, yTop); ctx.fillText('y', 8, yBot);
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.fillText('input', 20, yTop); ctx.fillText('output', 20, yBot);
    // the input's spread: μ ± σ (RMSNorm: ±rms around 0), and the output's target band
    const band = (a, b, yy, colour) => { ctx.fillStyle = col(colour, 0.14); ctx.fillRect(X(a), yy - 11, X(b) - X(a), 22); };
    if (s.norm === 'rms') band(-rms, rms, yTop, 'gold'); else band(mean - sd, mean + sd, yTop, 'gold');
    if (!s.affine) band(-1, 1, yBot, 'gold');
    // links from each value to where it lands
    ctx.strokeStyle = col('ink-soft', 0.25); ctx.lineWidth = 1;
    for (let i = 0; i < k; i++) { ctx.beginPath(); ctx.moveTo(X(x[i]), yTop + 5); ctx.lineTo(X(y[i]), yBot - 5); ctx.stroke(); }
    // dots, coloured by channel (feature): BatchNorm's groups are one colour, the others mix them
    const pickKey = String(s.pick);
    cells.forEach(([n, c, t], i) => {
        const me = String([n, c, t]) === pickKey;
        [[x[i], yTop], [y[i], yBot]].forEach(([v, yy]) => {
            ctx.beginPath(); ctx.arc(X(v), yy, me ? 6 : 4, 0, Math.PI * 2);
            ctx.fillStyle = col('class-' + (c % 10), 0.85); ctx.fill();
            ctx.lineWidth = me ? 2.5 : 1; ctx.strokeStyle = me ? col('ink') : col('surface'); ctx.stroke();
        });
    });
    // mean markers
    ctx.fillStyle = col('ink'); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.font = `10px ${M}`;
    if (s.norm !== 'rms') { ctx.fillRect(X(mean) - 1, yTop - 14, 2, 28); ctx.fillText(`μ ${f2(mean)}`, X(mean), yTop - 15); }
    else ctx.fillText(`rms ${f2(rms)}`, X(rms), yTop - 13);
    cap.textContent = `${k} values in ${focus === viz.ui.hover && viz.ui.hover ? 'the hovered' : 'the picked'} cell's group. `
        + (s.norm === 'rms' ? `RMSNorm divides by their root mean square (${f2(rms)}) and does not subtract the mean.`
                            : `Subtract μ = ${f2(mean)}, divide by σ = ${f2(sd)}: the group lands around 0 with spread 1`)
        + (s.norm !== 'rms' ? (s.affine ? ', then γ and β (one pair per channel) move it.' : '.') : (s.affine ? ' γ then scales each channel.' : ''))
        + ' Colour: channel.';
}

// ---- the layer buttons, the badge and the sentence ----

function renderNorm(el, s, d, viz) {
    const allowed = LAYOUTS[s.layout].norms, key = allowed.join();
    if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = '<div class="btn-group btn-group-sm" role="radiogroup" aria-label="Normalization">'
            + allowed.map(k => `<button type="button" class="btn btn-default" role="radio" data-norm="${k}" title="${NORMS[k].label}">${NORMS[k].short}</button>`).join('') + '</div>';
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('click', e => { const b = e.target.closest('[data-norm]'); if (b && !readonly()) viz.set({ norm: b.dataset.norm }); });
        }
    }
    el.querySelectorAll('[data-norm]').forEach(b => { const on = b.dataset.norm === s.norm; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
}

function renderBadge(el, s, d) {
    const [a, b, c] = s.layout === 'sequence' ? ['B', 'D', 'T'] : ['N', 'C', 'S'];
    const dims = s.layout === 'sequence' ? [[a, s.N, 'n'], ['T', s.S, 's'], ['D', s.C, 'c']] : [[a, s.N, 'n'], [b, s.C, 'c'], [c, s.S, 's']];
    el.innerHTML = '[' + dims.map(([k, v, axis]) => `<span class="norm-dim norm-dim-${axis}">${k}=${v}</span>`).join(', ') + ']';
}

function renderSay(el, s, d) {
    const w = describe(s), L = NORMS[s.norm].label;
    el.innerHTML = `<strong>${L}</strong>: one ${s.norm === 'rms' ? 'scale' : 'mean and variance'} for ${w.who}, computed over <strong>${w.over}</strong>`
        + ` — ${w.groups} group${w.groups > 1 ? 's' : ''} of ${w.size} value${w.size > 1 ? 's' : ''}.`
        + (s.norm === 'batch' && s.N === 1 ? ' <span class="norm-warn">With a batch of 1 it only sees one sample.</span>' : '')
        + (w.size <= 2 ? ' <span class="norm-warn">Tiny groups: every group comes out as just ±1.</span>' : '');
}

function renderShow(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="btn-group btn-group-sm" role="radiogroup" aria-label="Show"><button type="button" class="btn btn-default" data-show="x">Input x</button><button type="button" class="btn btn-default" data-show="y">Output y</button></div>';
        el.addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b && !readonly()) viz.set({ show: b.dataset.show }); });
    }
    el.querySelectorAll('[data-show]').forEach(b => b.classList.toggle('active', b.dataset.show === s.show));
}

// GroupNorm's G: only divisors of C, so the groups are equal.
function renderGroups(el, s, d, viz) {
    // The view's own element must stay visible (the runtime skips hidden views), so the inner block hides.
    const key = String(s.C);
    if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = '<div class="vc vc-segmented" role="group" aria-label="Groups G"><span class="vc-label">Groups G</span><div class="btn-group btn-group-sm">'
            + divisors(s.C).map(g => `<button type="button" class="btn btn-default btn-sm" data-g="${g}" title="${g} group${g > 1 ? 's' : ''} of ${s.C / g} channel${s.C / g > 1 ? 's' : ''}">${g}</button>`).join('')
            + '</div><span class="norm-note">G must divide C</span></div>';
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b && !readonly()) viz.set({ G: +b.dataset.g }); });
        }
    }
    el.querySelectorAll('[data-g]').forEach(b => b.classList.toggle('active', +b.dataset.g === s.G));
    el.firstElementChild.hidden = s.norm !== 'group';
}

// ---- the Algorithm tab's table, with the current layer marked ----

function renderAxes(el, s) {
    const seq = s.layout === 'sequence';
    const rows = seq
        ? [['batch', '✓', '✓', '—', 'one per feature d'], ['layer', '—', '—', '✓', 'one per token'], ['rms', '—', '—', '✓', 'one per token, no mean']]
        : [['batch', '✓', '—', '✓', 'one per channel'], ['layer', '—', '✓', '✓', 'one per sample'], ['instance', '—', '—', '✓', 'one per sample and channel'],
           ['group', '—', 'C/G', '✓', 'one per sample and channel group'], ['rms', '—', '✓', '✓', 'like LN, no mean']];
    const head = seq ? ['B (batch)', 'T (tokens)', 'D (features)'] : ['N (batch)', 'C (channels)', 'S (positions)'];
    el.innerHTML = `<table class="table table-condensed norm-axes"><thead><tr><th>Layer</th>${head.map(h => `<th>${h}</th>`).join('')}<th>Statistics</th></tr></thead><tbody>`
        + rows.map(([k, ...r]) => `<tr class="${k === s.norm ? 'norm-row-on' : ''}"><td>${NORMS[k].label}</td>${r.slice(0, 3).map(v => `<td class="${v === '—' ? 'norm-no' : 'norm-yes'}">${v}</td>`).join('')}<td>${r[3]}</td></tr>`).join('')
        + '</tbody></table><p class="formula-desc">✓ = averaged over. A group is everything that shares one mean and variance.</p>';
}

// ---- the Math tab ----

function renderMath(el, s, d) {
    const a = d.at;
    if (!a) { el.innerHTML = '<p class="formula-desc">Pick a cell in the tensor.</p>'; return; }
    const st = d.st, rms = s.norm === 'rms', eps = d.eps, k = st.count;
    const vals = d.values, shown = vals.length <= 10 ? vals.map(f2).join(', ') : vals.slice(0, 8).map(f2).join(', ') + `, … (${vals.length})`;
    let h = `<h4>${cellName(s, a.cell)} under ${NORMS[s.norm].label}</h4>`
        + `<p class="formula-desc">Its group: ${k} values: ${shown}</p><table class="table table-condensed norm-calc"><tbody>`
        + `<tr><td>x</td><td>the picked value</td><td>${f4(a.x)}</td></tr>`;
    if (rms) {
        h += `<tr><td>mean(x²)</td><td>Σx² / ${k}</td><td>${f4(st.meanSq)}</td></tr>`
            + `<tr><td>rms</td><td>√(mean(x²) + ε), ε = 1e${s.eps}</td><td>${f4(Math.sqrt(st.meanSq + eps))}</td></tr>`
            + `<tr><td>x̂</td><td>x / rms</td><td>${f4(a.xhat)}</td></tr>`;
    } else {
        h += `<tr><td>μ</td><td>Σx / ${k}</td><td>${f4(st.mean)}</td></tr>`
            + `<tr><td>σ²</td><td>Σ(x − μ)² / ${k}</td><td>${f4(st.variance)}</td></tr>`
            + `<tr><td>x̂</td><td>(x − μ) / √(σ² + ε), ε = 1e${s.eps}</td><td>${f4(a.xhat)}</td></tr>`;
    }
    if (s.affine) h += rms
        ? `<tr><td>γ</td><td>scale for ${names(s)[1]}=${a.cell[1]}</td><td>${f4(a.gamma)}</td></tr><tr class="norm-result"><td>y</td><td>γ x̂ = ${f4(a.gamma)} × ${signed(a.xhat)}</td><td>${f4(a.y)}</td></tr>`
        : `<tr><td>γ, β</td><td>scale and shift for ${names(s)[1]}=${a.cell[1]}</td><td>${f4(a.gamma)}, ${f4(a.beta)}</td></tr><tr class="norm-result"><td>y</td><td>γ x̂ + β = ${f4(a.gamma)} × ${signed(a.xhat)} + ${signed(a.beta)}</td><td>${f4(a.y)}</td></tr>`;
    else h += `<tr class="norm-result"><td>y</td><td>x̂ (no γ, β)</td><td>${f4(a.y)}</td></tr>`;
    h += '</tbody></table>';
    if (!rms && st.variance < 1e-3) h += `<p class="norm-note">σ² is nearly 0: ε keeps the division finite and decides the output.</p>`;
    h += `<h5>The same value under each layer</h5><table class="table table-condensed norm-calc"><thead><tr><th>Layer</th><th>Group size</th><th>x̂</th><th>y</th></tr></thead><tbody>`
        + a.compare.map(r => `<tr class="${r.norm === s.norm ? 'norm-row-on' : ''}"><td>${NORMS[r.norm].label}</td><td>${r.count}</td><td>${f4(r.xhat)}</td><td>${f4(r.y)}</td></tr>`).join('')
        + `</tbody></table><p class="formula-desc">One input, ${['', 'one output', 'two', 'three', 'four', 'five'][a.compare.length]} different outputs: each layer compares it with a different set of neighbours.</p>`;
    el.innerHTML = h;
}

// ---- the page ----

const sizeSlider = (key, label, layout) => ({ type: 'slider', key, label, min: LIMITS[key][0], max: LIMITS[key][1], step: 1, hidden: s => s.layout !== layout });

const viz = defineViz({
    id: 'normalization',
    version: STATE_VERSION,
    state: { ...STATE_DEFAULTS, ...legacyDefaults(new URLSearchParams(location.search)) },
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['groups', 'settings'] },
    views: {
        norm: { el: '#norm-type', render: renderNorm },
        badge: { el: '#norm-badge', render: renderBadge },
        say: { el: '#norm-say', render: renderSay },
        show: { el: '#norm-show', render: renderShow },
        tensor: { el: '#norm-tensor', figure: true, render: renderTensor },
        strip: { el: '#norm-strip', render: renderStrip },
        groups: { el: '#norm-groups', render: renderGroups },
        settings: {
            el: '#norm-settings',
            controls: [
                [{ type: 'segmented', key: 'layout', label: 'Tensor', options: Object.entries(LAYOUTS).map(([value, x]) => ({ value, label: x.label })), patch: v => ({ layout: v }) },
                 { type: 'toggle', key: 'affine', label: 'Learned γ, β (affine)' }],
                [sizeSlider('N', 'Batch N', 'image'), sizeSlider('C', 'Channels C', 'image'), sizeSlider('S', 'Positions S', 'image'),
                 sizeSlider('N', 'Batch B', 'sequence'), sizeSlider('S', 'Tokens T', 'sequence'), sizeSlider('C', 'Features D', 'sequence')],
                [{ type: 'slider', key: 'spread', label: 'Spread', min: 0.2, max: 3, step: 0.1, format: v => v.toFixed(1) },
                 { type: 'slider', key: 'eps', label: 'ε', min: -8, max: -1, step: 1, format: v => `1e${v}` }],
                [{ type: 'button', label: 'New sample', icon: 'fa-random', title: 'Draw new activations (the next seed)', onClick: v => v.set({ seed: v.state.seed + 1 }) },
                 { type: 'button', label: 'Reset', icon: 'fa-undo', onClick: v => v.set({ ...STATE_DEFAULTS }) }],
            ],
        },
        axes: { el: '#norm-axes', render: renderAxes },
        math: { el: '#norm-math', render: renderMath },
    },
});
