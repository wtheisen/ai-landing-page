/**
 * RNN visualizer, on the viz runtime (see VIZ_RUNTIME.md). The network (a small trained character RNN), the runs and
 * the state are in rnn-model.js.
 *
 * Parts: badge, unroll (figure: the network unrolled over the text, one cell per character, with the hidden state of
 * each step and, for the picked step, how sure it would be starting fresh at each earlier character), cell (inside
 * the picked step: h_{t−1}, W_hh h_{t−1}, W_xh x_t, b, z, h_t and the top predictions), text (the text and the
 * examples), steps (previous / next step), settings (mode, remove the cut), math (the Math tab).
 * Group controls = text + steps + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { VOCAB, H, MAX_TEXT, EXAMPLES, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState,
         derive, describe, topK, needed, cleanText } from './rnn-model.js';
import { WEIGHTS } from './rnn-weights.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const show = c => (c === ' ' ? '␣' : c);
const num = v => (Math.abs(v) < 0.005 ? '0' : v.toFixed(2)).replace('-', '−');
/** One decimal, no leading zero: fits a small square. */
const tiny = v => { const r = Math.round(v * 10) / 10; return (r === 0 ? '0' : Math.abs(r) >= 1 ? r.toFixed(0) : r.toFixed(1).replace(/^(-?)0\./, '$1.')).replace('-', '−'); };
const pct = p => (p >= 0.995 ? '100%' : p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);
/** A hidden-unit colour: red for positive, blue for negative, by size (tanh keeps h in −1…1). */
const unit = (v, big = 1) => (v < 0 ? col('blue', 0.08 + 0.82 * Math.min(1, -v / big)) : col('red', 0.08 + 0.82 * Math.min(1, v / big)));

// ---- the unrolled network ----

let geo = null;

function plan(T, width) {
    const labelW = width < 420 ? 0 : 62;
    const cw = clamp((width - labelW - 6) / T, 9, 40);
    const x0 = labelW + Math.max(0, (width - labelW - 6 - cw * T) / 2);
    const box = clamp(cw * 0.78, 9, 26);                 // a character box
    const sq = clamp(cw * 0.42, 3, 9);                   // one hidden unit
    const yPred = 8, yCell = yPred + box + 16, cellH = H * sq + 8;
    const yIn = yCell + cellH + 16, yCtx = yIn + box + 14, ctxH = clamp(cw * 1.4, 22, 40);
    return { T, cw, x0, labelW, box, sq, yPred, yCell, cellH, yIn, yCtx, ctxH, height: yCtx + ctxH + 18 };
}

function hit(canvas, e) {
    if (!geo) return null;
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const t = Math.floor((x - geo.x0) / geo.cw);
    if (t < 0 || t >= geo.T) return null;
    if (y >= geo.yCtx - 4 && y <= geo.yCtx + geo.ctxH + 14) return { t, row: 'ctx' };
    // near a column boundary, at cell height: the link from the previous hidden state into the next step
    const off = (x - geo.x0) / geo.cw - t;
    if (y >= geo.yCell && y <= geo.yCell + geo.cellH) {
        if (t > 0 && off < 0.3) return { t, row: 'link' };
        if (t + 1 < geo.T && off > 0.7) return { t: t + 1, row: 'link' };
    }
    return { t, row: 'cell' };
}

function arrow(ctx, x1, y1, x2, y2, colour = 'axis', head = 5) {
    ctx.strokeStyle = col(colour); ctx.fillStyle = col(colour); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45)); ctx.lineTo(x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
}

function charBox(ctx, x, y, size, c, { fill = 'surface', fillA = null, stroke = 'grid', ink = 'ink', bold = false, lw = 1 } = {}) {
    ctx.fillStyle = fillA == null ? col(fill) : col(fill, fillA); ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = col(stroke); ctx.lineWidth = lw; ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
    ctx.fillStyle = col(ink); ctx.font = `${bold ? '600 ' : ''}${clamp(size * 0.62, 8, 15)}px ${mono()}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(show(c), x + size / 2, y + size / 2 + 0.5);
}

function renderUnroll(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const h = hit(canvas, e), cur = viz.ui.hover;
            canvas.style.cursor = h && !readonly() ? 'pointer' : '';
            if (JSON.stringify(h) !== JSON.stringify(cur)) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = hit(canvas, e), st = viz.state; if (!h) return;
            if (h.row === 'link') return viz.set({ cut: st.cut === h.t ? null : h.t });
            if (h.row === 'ctx') {   // start fresh here: the same as cutting the link into this step
                if (h.t > st.t) return;
                return viz.set({ cut: h.t === 0 || st.cut === h.t ? null : h.t });
            }
            viz.set({ t: h.t });
        });
        canvas.addEventListener('keydown', e => {
            if (readonly()) return;
            const n = viz.derived().steps.length, st = viz.state;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                viz.set({ t: clamp(st.t + (e.key === 'ArrowLeft' ? -1 : 1), 0, n - 1) });
            }
        });
    }
    const steps = d.steps, T = steps.length;
    const width = canvas.getBoundingClientRect().width || 600;
    geo = plan(T, width);
    canvas.style.aspectRatio = (width / geo.height).toFixed(4);
    const { ctx, width: W, height: Ht } = fitCanvas(canvas);
    geo = plan(T, W);
    ctx.clearRect(0, 0, W, Ht);
    const g = geo, M = mono(), hov = viz.ui.hover, pick = s.t;
    const cx = t => g.x0 + t * g.cw + g.cw / 2;

    // the picked column, and the hovered one
    ctx.fillStyle = col('gold', 0.16);
    ctx.fillRect(g.x0 + pick * g.cw + 1, 2, g.cw - 2, g.yIn + g.box + 4);
    if (hov && hov.t !== pick && hov.row === 'cell' && !readonly()) { ctx.fillStyle = col('ink', 0.05); ctx.fillRect(g.x0 + hov.t * g.cw + 1, 2, g.cw - 2, g.yIn + g.box + 4); }

    // row labels
    if (g.labelW) {
        ctx.font = `11px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText('predicts', 2, g.yPred + g.box / 2);
        ctx.fillText('hₜ', 2, g.yCell + g.cellH / 2);
        ctx.fillText('reads xₜ', 2, g.yIn + g.box / 2);
        ctx.fillText('fresh', 2, g.yCtx + g.ctxH / 2 - 6);
        ctx.fillText('from here', 2, g.yCtx + g.ctxH / 2 + 7);
    }

    const cellW = Math.min(g.cw * 0.7, g.sq + 6), cellX = t => cx(t) - cellW / 2;
    for (let t = 0; t < T; t++) {
        const st = steps[t], x = cx(t);
        // the cell: its hidden state, one square per unit
        ctx.fillStyle = col('surface'); ctx.fillRect(cellX(t), g.yCell, cellW, g.cellH);
        ctx.strokeStyle = col(t === pick ? 'ink' : 'axis'); ctx.lineWidth = t === pick ? 1.8 : 1;
        ctx.strokeRect(cellX(t) + 0.5, g.yCell + 0.5, cellW - 1, g.cellH - 1);
        const sx = x - g.sq / 2;
        for (let i = 0; i < H; i++) { ctx.fillStyle = unit(st.h[i]); ctx.fillRect(sx, g.yCell + 4 + i * g.sq, g.sq, g.sq - (g.sq > 4 ? 1 : 0)); }
        // input below, prediction above
        const inStyle = st.generated ? { fill: 'gold', fillA: 0.28, stroke: 'gold-strong' } : {};
        charBox(ctx, x - g.box / 2, g.yIn, g.box, st.c, { ...inStyle, bold: t === pick });
        arrow(ctx, x, g.yIn - 2, x, g.yCell + g.cellH + 3, 'axis', 4);
        const top = topK(st, 1)[0];
        let predStyle = { stroke: 'axis' };
        if (st.scored) predStyle = st.right ? { fill: 'green', fillA: 0.2, stroke: 'green' } : { fill: 'red', fillA: 0.2, stroke: 'red', lw: 1.5 };
        ctx.globalAlpha = 0.35 + 0.65 * top.p;
        charBox(ctx, x - g.box / 2, g.yPred, g.box, top.c, predStyle);
        ctx.globalAlpha = 1;
        arrow(ctx, x, g.yCell - 2, x, g.yPred + g.box + 3, 'axis', 4);
        // the link from the previous hidden state
        if (t > 0) {
            const x1 = cellX(t - 1) + cellW + 1, x2 = cellX(t) - 1, y = g.yCell + g.cellH / 2;
            if (st.cut) {
                ctx.strokeStyle = col('red'); ctx.lineWidth = 2; ctx.setLineDash([2, 2]);
                ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.setLineDash([]);
                const m = (x1 + x2) / 2, r = clamp(g.cw * 0.14, 3, 6);
                ctx.beginPath(); ctx.moveTo(m - r, y - r - 6); ctx.lineTo(m + r, y + r - 6); ctx.moveTo(m + r, y - r - 6); ctx.lineTo(m - r, y + r - 6); ctx.stroke();
            } else if (x2 - x1 > 3) arrow(ctx, x1, y, x2, y, hov && hov.row === 'link' && hov.t === t && !readonly() ? 'red' : 'axis', Math.min(4, (x2 - x1) * 0.6));
            else { ctx.strokeStyle = col('axis'); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); }
        }
    }

    // fresh from here: how sure the picked step is of its target if the network starts at character k
    const row = d.ctx[pick], target = steps[pick].scored ? steps[pick].next : steps[pick].pred;
    const base = g.yCtx + g.ctxH;
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(g.x0, base + 0.5); ctx.lineTo(g.x0 + T * g.cw, base + 0.5); ctx.moveTo(g.x0, g.yCtx + 0.5); ctx.lineTo(g.x0 + T * g.cw, g.yCtx + 0.5); ctx.stroke();
    const need = needed(d.ctx, pick);
    if (need != null) {   // the context it needs, as a band under those inputs
        ctx.fillStyle = col('blue', 0.08);
        ctx.fillRect(g.x0 + (pick - need + 1) * g.cw, g.yIn - 3, need * g.cw, g.yCtx + g.ctxH - g.yIn + 3);
    }
    for (let k = 0; k <= pick; k++) {
        const p = row[k], bw = Math.max(2, g.cw * 0.6), x = cx(k) - bw / 2, hgt = p * g.ctxH;
        const inside = need != null && k >= pick - need + 1;
        ctx.fillStyle = col(inside ? 'blue' : 'axis', inside ? 0.75 : 0.45);
        ctx.fillRect(x, base - hgt, bw, hgt);
        ctx.fillStyle = col('axis', 0.6); ctx.fillRect(x, base - 1.5, bw, 1.5);
        if (s.cut === k && k > 0) { ctx.strokeStyle = col('red'); ctx.lineWidth = 1.5; ctx.strokeRect(x - 1.5, g.yCtx - 1, bw + 3, g.ctxH + 2); }
    }
    if (hov && hov.row === 'ctx' && hov.t <= pick && !readonly()) {
        ctx.strokeStyle = col('ink'); ctx.lineWidth = 1; ctx.strokeRect(cx(hov.t) - g.cw * 0.4, g.yCtx - 1, g.cw * 0.8, g.ctxH + 2);
    }
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const tail = need == null ? '' : need === 1 ? ': it needs only its own input' : `: it needs the last ${need}`;
    let label = `p('${show(target)}') at step ${pick + 1}, starting fresh at each character${tail}`;
    if (ctx.measureText(label).width > W - g.x0 - 4) label = `p('${show(target)}') from here on${tail.replace(': it needs', ': needs')}`;
    ctx.fillText(label, g.x0, base + 4);

    el.querySelector('figcaption').textContent = readonly() ? ''
        : 'Click a step to look inside it. Click the arrow between two cells (or a bar) to cut the hidden state there. Arrow keys move along.';
}

// ---- inside the picked step ----

function renderCell(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), st = d.at;
    const width = canvas.getBoundingClientRect().width || 500;
    const narrow = width < 520;
    const lw = 96, gridW = (narrow ? width : width * 0.64) - lw - 8, sq = clamp(gridW / H, 9, 26);
    const rows = [
        { name: 'hₜ₋₁', sub: st.cut ? 'cut: 0' : st.t === 0 ? 'h₀ = 0' : `from step ${st.t}`, v: st.hPrev, big: 1 },
        { name: '+ Wₕₕ hₜ₋₁', sub: 'memory', v: st.wh },
        { name: '+ Wₓₕ xₜ', sub: `column '${show(st.c)}'`, v: st.wx },
        { name: '+ bₕ', sub: 'bias', v: WEIGHTS.bh },
        { name: '= z', sub: 'the sum', v: st.z },
        { name: 'hₜ = tanh(z)', sub: '', v: st.h, big: 1 },
    ];
    const rowH = Math.max(sq + 8, 28), top = 6, gridH = top + rows.length * rowH + 4;
    const bars = topK(st, 5), barH = 20, barsH = 20 + bars.length * barH;
    const height = narrow ? gridH + barsH + 10 : Math.max(gridH, barsH + 10);
    canvas.style.aspectRatio = (width / height).toFixed(4);
    const { ctx, width: W, height: Ht } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, Ht);
    const M = mono(), big = Math.max(1, ...st.z.map(Math.abs), ...st.wh.map(Math.abs), ...st.wx.map(Math.abs));
    const text = sq >= 17;

    rows.forEach((r, i) => {
        const y = top + i * rowH;
        ctx.fillStyle = col('ink'); ctx.font = `600 11px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(r.name, 2, y + sq / 2 + 1);
        if (r.sub) { ctx.fillStyle = col('muted'); ctx.font = `10px ${M}`; ctx.fillText(r.sub, 2, y + sq / 2 + 12); }
        for (let j = 0; j < H; j++) {
            const x = lw + j * sq, v = r.v[j];
            ctx.fillStyle = unit(v, r.big || big); ctx.fillRect(x, y, sq - 1, sq);
            if (text) {
                ctx.fillStyle = Math.abs(v) / (r.big || big) > 0.6 ? col('surface') : col('ink');
                ctx.font = `${clamp(sq * 0.36, 7, 10)}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillText(tiny(v), x + sq / 2 - 0.5, y + sq / 2 + 0.5);
            }
        }
        if (i === 4) {   // a rule above the sum
            ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(lw, y - 4.5); ctx.lineTo(lw + H * sq, y - 4.5); ctx.stroke();
        }
    });
    ctx.fillStyle = col('muted'); ctx.font = `10px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';

    // the prediction: softmax(W_hy h_t + b_y), top five
    const bx = narrow ? lw : W * 0.66 + 10, by = narrow ? gridH + 6 : top, bwMax = W - bx - 72;
    ctx.fillStyle = col('ink'); ctx.font = `600 11px ${M}`; ctx.textBaseline = 'alphabetic';
    ctx.fillText('softmax(W_hy hₜ + b_y)', narrow ? 2 : bx, by + 11);
    bars.forEach((b, i) => {
        const y = by + 18 + i * barH, good = st.scored && b.c === st.next;
        ctx.fillStyle = col('ink'); ctx.font = `12px ${M}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(`'${show(b.c)}'`, bx + 26, y + barH / 2);
        ctx.fillStyle = col(good ? 'green' : i === 0 ? 'blue' : 'axis', i === 0 || good ? 0.8 : 0.5);
        ctx.fillRect(bx + 32, y + 3, Math.max(1, b.p * bwMax), barH - 6);
        ctx.fillStyle = col('ink-soft'); ctx.font = `11px ${M}`; ctx.textAlign = 'left';
        ctx.fillText(pct(b.p), bx + 36 + b.p * bwMax, y + barH / 2);
    });
    const say = el.querySelector('.rnn-cell-say');
    say.innerHTML = `<strong>Step ${st.t + 1}</strong> reads <code>${show(st.c)}</code>${st.generated ? ' (its own earlier prediction)' : ''}`
        + ` and predicts <code>${show(st.pred)}</code>`
        + (st.scored ? (st.right ? ', which is what comes next.' : `; the text has <code>${show(st.next)}</code> (loss ${st.loss.toFixed(2)}).`) : '.')
        + (st.cut ? ' The hidden state into this step was cut, so it starts from zero.' : '');
}

// ---- controls ----

function renderText(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="rnn-text-row"><label for="rnn-text-input">Text</label>'
            + `<input id="rnn-text-input" type="text" class="form-control input-sm" maxlength="${MAX_TEXT}" autocomplete="off" spellcheck="false" aria-describedby="rnn-text-help">`
            + '<select class="form-control input-sm rnn-examples" aria-label="Examples"><option value="">Examples…</option>'
            + EXAMPLES.map((e, i) => `<option value="${i}">${e.label}</option>`).join('') + '</select></div>'
            + `<div id="rnn-text-help" class="rnn-help">It knows only <code>${VOCAB.replace(' ', '␣')}</code>: lower-case letters it was trained on, space and full stop. Other characters are dropped.</div>`;
        const inp = el.querySelector('input'), sel = el.querySelector('select');
        inp.addEventListener('input', () => {
            if (readonly()) { inp.value = viz.state.text; return; }
            const text = cleanText(inp.value);
            if (!text) return;
            viz.set({ text, t: text.length - 1, cut: null });
        });
        inp.addEventListener('blur', () => { inp.value = viz.state.text; });
        sel.addEventListener('change', () => {
            const e = EXAMPLES[+sel.value]; sel.value = '';
            if (!e || readonly()) return;
            const t = e.text.indexOf(' on the ') >= 0 ? e.text.indexOf(' on the ') + 7 : e.text.length - 2;
            viz.set({ text: e.text, t: Math.max(0, t), cut: null, mode: 'read' });
        });
    }
    const inp = el.querySelector('input');
    if (document.activeElement !== inp && inp.value !== s.text) inp.value = s.text;
    inp.readOnly = readonly();
    el.querySelector('select').disabled = readonly();
}

function renderSteps(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="rnn-steps"><span class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-default" data-act="first" title="First step"><i class="fa fa-fast-backward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="prev" title="Previous step"><i class="fa fa-step-backward"></i> Prev</button>'
            + '<button type="button" class="btn btn-default" data-act="next" title="Next step">Next <i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="last" title="Last step"><i class="fa fa-fast-forward"></i></button></span>'
            + '<span class="rnn-pos" role="status"></span></div>';
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            const n = viz.derived().steps.length, t = viz.state.t;
            viz.set({ t: a === 'first' ? 0 : a === 'last' ? n - 1 : clamp(t + (a === 'next' ? 1 : -1), 0, n - 1) });
        });
    }
    const n = d.steps.length;
    el.querySelectorAll('[data-act]').forEach(b => {
        const a = b.dataset.act;
        b.disabled = (a === 'first' || a === 'prev') ? s.t === 0 : s.t >= n - 1;
    });
    el.querySelector('.rnn-pos').textContent = `step ${s.t + 1} of ${n}`
        + (d.scored ? ` · ${d.right} of ${d.scored} next characters right, loss ${d.loss.toFixed(2)} per character` : '');
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the Math tab ----

function renderMath(el, s, d) {
    const st = d.at, x = VOCAB.indexOf(st.c);
    const vec = v => `[${v.slice(0, 4).map(num).join(', ')}, …]`;
    const params = H * VOCAB.length + H * H + H + VOCAB.length * H + VOCAB.length;
    el.innerHTML = `<h4><i class="fa fa-calculator"></i> Step ${st.t + 1}, reading '${show(st.c)}'</h4>`
        + '<div class="math-formula-display"><code>h_t = tanh(W_xh x_t + W_hh h_{t−1} + b_h)</code></div>'
        + '<table class="table table-condensed rnn-table"><tbody>'
        + `<tr><td>x_t</td><td>one-hot: a 1 at position ${x} of ${VOCAB.length} ('${show(st.c)}')</td></tr>`
        + `<tr><td>W_xh x_t</td><td>column ${x} of W_xh: ${vec(st.wx)}</td></tr>`
        + `<tr><td>h_{t−1}</td><td>${st.cut ? 'cut to 0' : st.t === 0 ? 'h₀ = 0' : vec(st.hPrev)}</td></tr>`
        + `<tr><td>W_hh h_{t−1}</td><td>${vec(st.wh)}</td></tr>`
        + `<tr><td>z</td><td>${vec(st.z)}</td></tr>`
        + `<tr><td>h_t = tanh(z)</td><td>${vec(st.h)}</td></tr>`
        + '</tbody></table>'
        + '<div class="math-formula-display"><code>p_t = softmax(W_hy h_t + b_y)</code></div>'
        + `<p class="formula-desc">Top prediction '${show(st.pred)}' with ${pct(Math.max(...st.p))}.`
        + (st.scored ? ` The next character is '${show(st.next)}': cross-entropy loss −log p = ${st.loss.toFixed(3)}.` : '') + '</p>'
        + (d.scored ? `<p class="formula-desc">Over the text: ${d.right} of ${d.scored} right, mean loss ${d.loss.toFixed(3)} per character.</p>` : '')
        + '<h4><i class="fa fa-cubes"></i> Sizes</h4>'
        + '<table class="table table-condensed rnn-table"><tbody>'
        + `<tr><td>W_xh</td><td>${H} × ${VOCAB.length}</td></tr><tr><td>W_hh</td><td>${H} × ${H}</td></tr>`
        + `<tr><td>W_hy</td><td>${VOCAB.length} × ${H}</td></tr><tr><td>b_h, b_y</td><td>${H}, ${VOCAB.length}</td></tr>`
        + `<tr><td>All</td><td><strong>${params}</strong> numbers, the same at every step</td></tr></tbody></table>`
        + '<p class="formula-desc">The same weights run at every step: that is what lets one network read a text of any length.</p>';
}

// ---- the page ----

const viz = defineViz({
    id: 'rnn',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['text', 'steps', 'settings'] },
    views: {
        badge: { el: '#rnn-badge', render: renderBadge },
        unroll: { el: '#rnn-unroll', figure: true, render: renderUnroll },
        cell: { el: '#rnn-cell', render: renderCell },
        text: { el: '#rnn-text', render: renderText },
        steps: { el: '#rnn-steps', render: renderSteps },
        settings: {
            el: '#rnn-settings',
            controls: [
                [{ type: 'segmented', key: 'mode', label: 'Mode', options: [{ value: 'read', label: 'Read the text' }, { value: 'generate', label: 'Continue it' }],
                   patch: (v, st) => {
                       // a finished sentence has nothing to continue: use it up to its last word as the prompt
                       if (v !== 'generate' || !st.text.endsWith('.') || st.text.lastIndexOf(' ') <= 0) return { mode: v, cut: null };
                       const text = st.text.slice(0, st.text.lastIndexOf(' '));
                       return { mode: v, cut: null, text, t: text.length - 1 };
                   } },
                 { type: 'button', label: 'Remove the cut', icon: 'fa-link', title: 'Reconnect the hidden state', disabled: st => st.cut == null, onClick: v => v.set({ cut: null }) }],
            ],
        },
        math: { el: '#rnn-math', render: renderMath },
    },
});
