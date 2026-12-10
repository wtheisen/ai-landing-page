/**
 * Attention visualizer, on the viz runtime (see VIZ_RUNTIME.md). The computation and the state are in
 * attention-model.js; real GPT-2 and BERT heads load from static/data/attention.
 *
 * Parts: badge, pattern (figure: who attends to whom, as lines or a grid; click a token to make it the query), calc
 * (the picked query's row, step by step: q·k, ÷√d, mask, softmax), vectors (q, the keys and values, and the output
 * Σ w v), steps (step through the computation), heads (every head of the layer; click one), source (the toy's words),
 * settings, math (the Math tab). Group controls = steps + source + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { SOURCES, SOURCE_ORDER, SENTENCES, SENTENCE_ORDER, DIMS, STAGES, MAX_TOY_WORDS, STATE_VERSION, STATE_DEFAULTS,
         LEGACY_PARAMS, migrateState, normalizeState, derive as deriveModel, describe, dataFile, layerWeights, isCausal,
         toyWords } from './attention-model.js';

const col = (name, a) => window.EAIColor(name, a);
const TILE_CYCLE = ['purple', 'green', 'gold', 'red', 'blue'];   // token tiles take these families in turn (ai2ai-book style.json tokens.cycle)
// Eric's attention grids run red (little) through yellow to green (most), relative to the biggest weight shown
const RAMP = [[0, [0xE0, 0x66, 0x66]], [0.33, [0xFF, 0xD9, 0x66]], [1, [0x6A, 0xA8, 0x4F]]];
const ramp = t => {
    t = clamp(t, 0, 1);
    const k = t <= RAMP[1][0] ? 0 : 1, [a, ca] = RAMP[k], [b, cb] = RAMP[k + 1], u = (t - a) / (b - a);
    return `rgb(${ca.map((c, i) => Math.round(c + (cb[i] - c) * u)).join(', ')})`;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v, p = 2) => (v === -Infinity ? '−∞' : (Math.abs(v) < 0.5 * 10 ** -p ? (0).toFixed(p) : v.toFixed(p)).replace('-', '−'));
const STAGE_LABEL = { scores: 'q · k', scaled: '÷ √d', masked: 'Mask', weights: 'Softmax', output: 'Output' };

// ---- data: one file per (model, sentence), fetched once ----

const files = new Map(), pending = new Map();
let viz = null;
function dataFor(s) {
    if (s.source === 'toy') return null;
    const f = dataFile(s.source, s.sentence);
    if (files.has(f)) return files.get(f);
    if (!pending.has(f)) {
        pending.set(f, fetch(f).then(r => { if (!r.ok) throw new Error(f); return r.json(); })
            .then(json => { files.set(f, json); viz?.refresh(); })
            .catch(() => { pending.delete(f); const el = document.querySelector('#attn-badge'); if (el) el.textContent = 'Could not load the model data.'; }));
    }
    return null;
}
const derive = s => deriveModel(s, dataFor(s));

/** Which stages are shown: all of them, or those up to the current one. */
function shown(s, stage) {
    if (s.stage === null) return true;
    return STAGES.indexOf(stage) <= STAGES.indexOf(s.stage);
}

// ---- the pattern: lines or a grid ----

let geo = null;

function renderPattern(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const at = e => {
            if (!geo) return null;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            if (geo.view === 'lines') {
                const i = Math.floor((y - geo.top) / geo.rowH);
                if (i < 0 || i >= geo.n) return null;
                if (x < geo.leftX + 8) return { q: i };
                if (x > geo.rightX - 8) return { k: i };
                return null;
            }
            const r = Math.floor((y - geo.y0) / geo.cs), c = Math.floor((x - geo.x0) / geo.cs);
            if (r >= 0 && r < geo.n && c >= 0 && c < geo.n) return { q: r, k: c };
            if (r >= 0 && r < geo.n && x < geo.x0) return { q: r };
            return null;
        };
        canvas.addEventListener('pointermove', e => {
            const h = at(e);
            canvas.style.cursor = h && h.q != null && !readonly() ? 'pointer' : '';
            if (JSON.stringify(h) !== JSON.stringify(viz.ui.hover)) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = at(e); if (h && h.q != null) viz.set({ query: h.q });
        });
        canvas.addEventListener('keydown', e => {
            if (readonly() || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const n = viz.derived().n || 1;
            viz.set({ query: clamp(viz.state.query + (e.key === 'ArrowUp' ? -1 : 1), 0, n - 1) });
        });
    }
    const width = canvas.getBoundingClientRect().width || 600;
    if (d.loading) {
        canvas.style.aspectRatio = '3';
        const { ctx, width: W, height: H } = fitCanvas(canvas);
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = col('muted'); ctx.font = `13px ${mono()}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`Loading ${SOURCES[s.source].label}…`, W / 2, H / 2);
        geo = null;
        return;
    }
    const n = d.n, M = mono(), hov = viz.ui.hover && !readonly() ? viz.ui.hover : null;
    const qShow = hov && hov.q != null ? hov.q : d.q;
    const W0 = width;
    if (s.view === 'lines') {
        let rowH = clamp(W0 / 18, 24, 36);
        const top = 26;
        canvas.style.aspectRatio = (W0 / (top + n * rowH + 14)).toFixed(4);
        const { ctx, width: W, height: H } = fitCanvas(canvas);
        rowH = Math.max(12, Math.min(rowH, (H - top - 14) / n));   // on a slide the box is the slide's
        ctx.clearRect(0, 0, W, H);
        ctx.font = `${clamp(rowH * 0.46, 11, 15)}px ${M}`;
        const tw = Math.max(...d.tokens.map(t => ctx.measureText(t).width)) + 18;
        const leftX = clamp(W * 0.3 - tw, 8, W * 0.3), rightX = W - leftX - tw;
        geo = { view: 'lines', n, rowH, top, leftX: leftX + tw, rightX };
        ctx.fillStyle = col('muted'); ctx.font = `11px ${M}`; ctx.textBaseline = 'alphabetic';
        const wide = W > 520;
        ctx.textAlign = 'left'; ctx.fillText(wide ? 'query (looks)' : 'query', leftX, 16);
        ctx.textAlign = 'right'; ctx.fillText(wide ? 'key (is looked at)' : 'key', rightX + tw, 16);
        const y = i => top + i * rowH + rowH / 2;
        // lines: every row faint, the picked query strong
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                const w = d.weights[i][j]; if (w < 0.01) continue;
                const mine = i === qShow;
                ctx.strokeStyle = mine ? col('gold-strong', clamp(0.15 + w, 0, 1)) : col('blue', 0.05 + 0.25 * w);
                ctx.lineWidth = mine ? 1 + 7 * w : 0.6 + 2 * w;
                ctx.beginPath(); ctx.moveTo(leftX + tw + 4, y(i)); ctx.bezierCurveTo((leftX + tw + rightX) / 2, y(i), (leftX + tw + rightX) / 2, y(j), rightX - 4, y(j)); ctx.stroke();
            }
        }
        ctx.font = `${clamp(rowH * 0.46, 11, 15)}px ${M}`; ctx.textBaseline = 'middle';
        for (let i = 0; i < n; i++) {
            const mine = i === qShow, wk = d.weights[qShow][i];
            // query column
            ctx.fillStyle = mine ? col('gold', 0.45) : col('surface'); ctx.fillRect(leftX, y(i) - rowH * 0.38, tw, rowH * 0.76);
            ctx.strokeStyle = col(mine ? 'gold-strong' : 'axis'); ctx.lineWidth = mine ? 1.8 : 1; ctx.strokeRect(leftX + 0.5, y(i) - rowH * 0.38 + 0.5, tw - 1, rowH * 0.76 - 1);
            ctx.fillStyle = col('ink'); ctx.textAlign = 'center'; ctx.fillText(d.tokens[i], leftX + tw / 2, y(i) + 0.5);
            // key column, shaded by how much the query attends to it
            ctx.fillStyle = col('surface'); ctx.fillRect(rightX, y(i) - rowH * 0.38, tw, rowH * 0.76);
            ctx.fillStyle = col('gold', 0.75 * wk); ctx.fillRect(rightX, y(i) - rowH * 0.38, tw, rowH * 0.76);
            ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(rightX + 0.5, y(i) - rowH * 0.38 + 0.5, tw - 1, rowH * 0.76 - 1);
            ctx.fillStyle = d.causal && i > qShow ? col('muted') : col('ink'); ctx.fillText(d.tokens[i], rightX + tw / 2, y(i) + 0.5);
            ctx.fillStyle = col('ink-soft'); ctx.font = `10px ${M}`; ctx.textAlign = 'left';
            if (rightX + tw + 30 < W) ctx.fillText(d.causal && i > qShow ? 'masked' : wk.toFixed(2), rightX + tw + 4, y(i) + 0.5);
            ctx.font = `${clamp(rowH * 0.46, 11, 15)}px ${M}`;
        }
    } else {
        // as Eric draws an attention grid (transformer fdunz): the words as token tiles, cells red to yellow to green
        // split by white lines, the weights in Consolas, the picked query boxed in navy, a grey note underneath
        const fs = FigureStyle.get(), f = fs.fig;
        const probe = fitCanvas(canvas).ctx, noteH = f.label + 10;
        // the words' size, the tiles, the cells: the tiles keep inside their row (and, turned, beside each other)
        const layout = (wordPx, Wd, Hd) => {
            probe.font = fs.font(wordPx, 'bold');
            const padX = wordPx * 0.45, tileH = wordPx * 1.55;
            const tileW = Math.max(...d.tokens.map(t => probe.measureText(t).width)) + 2 * padX;
            const lw = Math.min(Wd * 0.3, tileW + 10);
            const headOf = cs => (tileW <= cs - 4 ? tileH + 10 : Math.min(tileW, 140) * Math.SQRT1_2 + tileH + 6);
            let csz = clamp((Wd - lw - 4) / n, 12, 72);
            if (Hd) for (let k = 0; k < 2; k++) csz = Math.max(12, Math.min(csz, (Hd - headOf(csz) - noteH - 4) / n));
            return { wordPx, padX, tileH, tileW, lw, csz, flat: tileW <= csz - 4, headH: headOf(csz) };
        };
        const best = Hd => { let L; for (let px = clamp(W0 / 34, 11, f.label); px >= 8; px -= 1) { L = layout(px, W0, Hd); if (L.tileH <= L.csz * 0.75) break; } return L; };
        let L = best(0);
        canvas.style.aspectRatio = (W0 / (L.headH + n * L.csz + noteH + 4)).toFixed(4);
        const { ctx, width: W, height: H } = fitCanvas(canvas);
        L = best(H);   // on a slide (embed=fig) the box is the slide's: everything shrinks to fit its height too
        const { wordPx, padX, tileH, tileW, lw, csz, flat, headH } = L;
        ctx.clearRect(0, 0, W, H);
        const x0 = lw + Math.max(0, (W - lw - 4 - csz * n) / 2), y0 = headH;
        geo = { view: 'grid', n, cs: csz, x0, y0 };
        const top = Math.max(...d.weights.flat().filter(Number.isFinite), 1e-6);
        const tile = (word, i, cx, cy, ink) => {
            const fam = TILE_CYCLE[i % TILE_CYCLE.length], tw = ctx.measureText(word).width + 2 * padX;
            ctx.beginPath(); ctx.roundRect(cx - tw / 2, cy - tileH / 2, tw, tileH, f.corner);
            ctx.fillStyle = col(fam + '-fill'); ctx.fill();
            ctx.strokeStyle = col(fam + '-mid'); ctx.lineWidth = Math.max(1, wordPx * 0.1); ctx.stroke();
            ctx.fillStyle = ink; ctx.fillText(word, cx, cy + 0.5);
        };
        ctx.font = fs.font(wordPx, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (let i = 0; i < n; i++) {
            const dim = d.causal && i > qShow ? col('muted') : '#000';
            tile(d.tokens[i], i, x0 - 8 - (tileW - 2 * padX) / 2 - padX, y0 + i * csz + csz / 2, i === qShow ? col('navy') : '#000');
            if (flat) tile(d.tokens[i], i, x0 + i * csz + csz / 2, y0 - 6 - tileH / 2, dim);
            else {
                ctx.save(); ctx.translate(x0 + i * csz + csz / 2, y0 - 6); ctx.rotate(-Math.PI / 4);
                const tw = ctx.measureText(d.tokens[i]).width + 2 * padX;
                tile(d.tokens[i], i, tw / 2 + tileH * 0.2, -tileH * 0.2, dim); ctx.restore();
            }
        }
        const numPx = clamp(csz * 0.3, 9, f.number);
        ctx.font = fs.mono(numPx); ctx.textBaseline = 'middle';
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            const w = d.weights[i][j], x = x0 + j * csz, y = y0 + i * csz, masked = d.causal && j > i;
            ctx.fillStyle = masked ? col('sunken') : ramp(w / top);
            ctx.fillRect(x, y, csz, csz);
            if (csz >= 30 && !masked) { ctx.fillStyle = '#000'; ctx.fillText(w.toFixed(2), x + csz / 2, y + csz / 2 + 0.5); }
        }
        ctx.strokeStyle = '#fff'; ctx.lineWidth = f.line;   // white lines between the cells
        ctx.beginPath();
        for (let k = 1; k < n; k++) { ctx.moveTo(x0 + k * csz, y0); ctx.lineTo(x0 + k * csz, y0 + n * csz); ctx.moveTo(x0, y0 + k * csz); ctx.lineTo(x0 + n * csz, y0 + k * csz); }
        ctx.stroke();
        const box = (x, y, w, h) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, f.corner); ctx.stroke(); };
        ctx.strokeStyle = col('navy'); ctx.lineWidth = f.mark; box(x0 + 0.5, y0 + qShow * csz + 0.5, n * csz - 1, csz - 1);
        if (hov && hov.k != null) { ctx.lineWidth = f.mark - 1; box(x0 + hov.k * csz + 2, y0 + hov.q * csz + 2, csz - 4, csz - 4); }
        ctx.fillStyle = col('muted'); ctx.font = fs.font(clamp(wordPx * 0.85, 10, f.label)); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillText('one row per query, one column per key', x0 + n * csz / 2, y0 + n * csz + noteH);
    }
    el.querySelector('figcaption').textContent = readonly() ? ''
        : `Each row is a query; its weights sum to 1.${d.causal ? ' GPT-2 is causal: a token cannot look ahead.' : ''} Click a token to make it the query.`;
}

// ---- the picked query's row, step by step ----

function renderCalc(el, s, d, viz) {
    if (d.loading) { el.innerHTML = '<p class="attn-empty">Loading…</p>'; return; }
    const q = d.q, cols = STAGES.filter(st => st !== 'output' && (st !== 'masked' || d.causal) && shown(s, st));
    const max = Math.max(...d.row);
    el.innerHTML = `<div class="attn-calc-head">Query <span class="attn-tok attn-q">${esc(d.tokens[q])}</span> against every key${d.d > 8 ? ` (vectors of ${d.d} numbers)` : ''}</div>`
        + '<table class="table table-condensed attn-calc"><thead><tr><th>Key</th>'
        + cols.map(st => `<th>${st === 'scaled' ? `÷ √${d.d}` : STAGE_LABEL[st]}</th>`).join('') + '</tr></thead><tbody>'
        + d.tokens.map((t, j) => {
            const masked = d.causal && j > q;
            return `<tr class="${masked ? 'attn-masked' : ''}${d.top[0].j === j && shown(s, 'weights') ? ' attn-top' : ''}"><td><span class="attn-tok">${esc(t)}</span></td>`
                + cols.map(st => {
                    if (st === 'scores') return `<td>${num(d.scores[q][j])}</td>`;
                    if (st === 'scaled') return `<td>${num(d.scaled[q][j])}</td>`;
                    if (st === 'masked') return `<td>${masked ? '−∞' : num(d.masked[q][j])}</td>`;
                    const w = d.row[j];
                    return `<td class="attn-wcell"><span class="attn-wbar" style="width:${(100 * w / max).toFixed(1)}%"></span><span class="attn-wnum">${num(w, 3)}</span></td>`;
                }).join('') + '</tr>';
        }).join('') + '</tbody></table>'
        + (shown(s, 'weights') ? `<div class="attn-note">The weights sum to 1. Entropy ${d.entropy.toFixed(2)} bits: ${d.entropy < 0.5 ? 'it looks almost only at one token.' : d.entropy > Math.log2(Math.max(2, q + 1)) - 0.4 ? 'spread out, close to an average.' : 'a few tokens share its attention.'}</div>`
            : `<div class="attn-note">Step on to see ${STAGES.filter(st => !shown(s, st) && (st !== 'masked' || d.causal)).map(st => STAGE_LABEL[st]).join(', then ')}.</div>`);
}

// ---- vectors: q, keys, values and the output ----

function renderVectors(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (d.loading) { canvas.style.aspectRatio = '6'; fitCanvas(canvas).ctx.clearRect(0, 0, 1e4, 1e4); return; }
    const n = d.n, dim = d.d, q = d.q, outShown = shown(s, 'output');
    const width = canvas.getBoundingClientRect().width || 600, M = mono();
    const labelW = 74, wW = 46, text = dim <= 8;
    const cell = clamp((width - labelW - wW - 16) / dim, 2, 40), rowH = clamp(cell, text ? 18 : 12, 24);
    const rows = 1 + n + 1;
    const height = 18 + rows * (rowH + 4) + 22;
    canvas.style.aspectRatio = (width / height).toFixed(4);
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const big = Math.max(1e-9, ...d.head.V.flat().map(Math.abs), ...d.head.Q[q].map(Math.abs));
    const strip = (v, x, y, alpha = 1, scale = big) => {
        for (let c = 0; c < dim; c++) {
            ctx.globalAlpha = alpha;
            ctx.fillStyle = v[c] < 0 ? col('blue', 0.08 + 0.85 * Math.min(1, -v[c] / scale)) : col('red', 0.08 + 0.85 * Math.min(1, v[c] / scale));
            ctx.fillRect(x + c * cell, y, Math.max(1, cell - (cell > 4 ? 1 : 0)), rowH);
            if (text && cell >= 30) { ctx.fillStyle = col('ink'); ctx.font = `10px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(num(v[c]), x + c * cell + cell / 2, y + rowH / 2); }
        }
        ctx.globalAlpha = 1;
    };
    const x0 = labelW + wW;
    let y = 18;
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${dim} numbers per vector: red positive, blue negative`, x0, 11);
    const label = (t, sub, yy, bold) => {
        ctx.fillStyle = col('ink'); ctx.font = `${bold ? '600 ' : ''}11px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(t, 2, yy + rowH / 2);
        if (sub) { ctx.fillStyle = col('muted'); ctx.textAlign = 'right'; ctx.fillText(sub, x0 - 6, yy + rowH / 2); }
    };
    label(`q  ${d.tokens[q]}`, '', y, true); strip(d.head.Q[q], x0, y); y += rowH + 10;
    for (let j = 0; j < n; j++) {
        const w = d.row[j];
        label(`v  ${d.tokens[j]}`, outShown ? `× ${w.toFixed(2)}` : '', y);
        strip(d.head.V[j], x0, y, outShown ? 0.15 + 0.85 * Math.min(1, w / Math.max(...d.row)) : 1);
        y += rowH + 4;
    }
    y += 4;
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y - 4.5); ctx.lineTo(x0 + dim * cell, y - 4.5); ctx.stroke();
    if (outShown) { label('output', '= Σ w v', y, true); strip(d.output[q], x0, y); }
    else { label('output', '', y, true); ctx.fillStyle = col('muted'); ctx.font = `11px ${M}`; ctx.textAlign = 'left'; ctx.fillText('after the softmax: the weighted sum of the values', x0, y + rowH / 2); }
}

// ---- stepping through the computation ----

function renderSteps(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-stage]'); if (!b || readonly()) return;
            viz.set({ stage: b.dataset.stage === 'all' ? null : b.dataset.stage });
        });
    }
    const stages = STAGES.filter(st => st !== 'masked' || isCausal(s));
    const key = stages.join();
    if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = '<div class="attn-steps"><span class="attn-steps-label">Step</span><span class="btn-group btn-group-sm" role="radiogroup" aria-label="Computation step">'
            + stages.map((st, i) => `<button type="button" class="btn btn-default" data-stage="${st}">${i + 1}. ${STAGE_LABEL[st]}</button>`).join('')
            + '<button type="button" class="btn btn-default" data-stage="all">All</button></span></div>';
    }
    el.querySelectorAll('[data-stage]').forEach(b => {
        const st = b.dataset.stage;
        b.classList.toggle('active', st === 'all' ? s.stage === null : s.stage === st);
        b.classList.toggle('attn-done', s.stage !== null && st !== 'all' && STAGES.indexOf(st) < STAGES.indexOf(s.stage));
    });
}

// ---- every head of the layer ----

const galleryCache = new Map();
function renderHeads(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-head]'); if (!b || readonly()) return;
            viz.set({ head: +b.dataset.head });
        });
    }
    const box = el.querySelector('.attn-heads') || (() => { const b = document.createElement('div'); b.className = 'attn-heads'; el.appendChild(b); return b; })();
    if (s.source === 'toy' || d.loading) {
        box.dataset.sig = '';
        box.innerHTML = `<p class="attn-empty">${s.source === 'toy' ? 'The toy has one head. GPT-2 and BERT have 12 in every layer.' : 'Loading…'}</p>`;
        return;
    }
    const data = dataFor(s), key = `${dataFile(s.source, s.sentence)}|${s.layer}`;
    if (!galleryCache.has(key)) galleryCache.set(key, layerWeights(data, s.layer, d.causal));
    const all = galleryCache.get(key), n = d.n;
    const sig = `${key}|${s.head}|${d.q}|${document.documentElement.getAttribute('data-theme')}`;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = `<div class="attn-heads-head">Layer ${s.layer}: all ${all.length} heads. Click one.</div><div class="attn-heads-grid">`
        + all.map((_, h) => `<button type="button" class="attn-head${h === s.head ? ' active' : ''}" data-head="${h}" title="Head ${h}" aria-label="Head ${h}"><canvas></canvas><span>${h}</span></button>`).join('') + '</div>';
    box.querySelectorAll('canvas').forEach((c, h) => {
        c.style.aspectRatio = '1';
        const { ctx, width: W } = fitCanvas(c);
        const cs = W / n, w = all[h], top = Math.max(...w.flat(), 1e-6);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            ctx.fillStyle = d.causal && j > i ? col('sunken') : ramp(w[i][j] / top);
            ctx.fillRect(j * cs, i * cs, cs - 0.5, cs - 0.5);
        }
        ctx.strokeStyle = col('navy'); ctx.lineWidth = 1.5; ctx.strokeRect(0.75, d.q * cs + 0.75, W - 1.5, cs - 1.5);
    });
}

// ---- the toy's words ----

function renderSource(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="attn-toy"><label for="attn-words">Words</label>'
            + `<input id="attn-words" type="text" class="form-control input-sm" autocomplete="off" spellcheck="false" maxlength="120">`
            + `<span class="attn-help">2 to ${MAX_TOY_WORDS} words. Each word gets a fixed random embedding, and W<sub>Q</sub>, W<sub>K</sub>, W<sub>V</sub> are random: the arithmetic is real, the pattern means nothing.</span></div>`;
        const inp = el.querySelector('input');
        inp.addEventListener('input', () => {
            if (readonly()) { inp.value = viz.state.text; return; }
            const w = toyWords(inp.value);
            if (w.length >= 2) viz.set({ text: inp.value, query: Math.min(viz.state.query, w.length - 1) });
        });
        inp.addEventListener('blur', () => { inp.value = viz.state.text; });
    }
    el.querySelector('.attn-toy').hidden = s.source !== 'toy';
    const inp = el.querySelector('input');
    if (document.activeElement !== inp && inp.value !== s.text) inp.value = s.text;
    inp.readOnly = readonly();
}

// ---- the Math tab ----

function renderMath(el, s, d) {
    if (d.loading) { el.innerHTML = '<p class="attn-empty">Loading…</p>'; return; }
    const q = d.q, j = d.top[0].j;
    const shapes = `${d.n} × ${d.d}`;
    el.innerHTML = '<h4><i class="fa fa-superscript"></i> Scaled dot-product attention</h4>'
        + '<div class="math-formula-display"><code>Attention(Q, K, V) = softmax(Q K<sup>T</sup> / √d) V</code></div>'
        + `<p class="formula-desc">Q, K and V are ${shapes}: one row per token, d = ${d.d} numbers each. Q K<sup>T</sup> is ${d.n} × ${d.n}: every query against every key.</p>`
        + `<h4><i class="fa fa-calculator"></i> "${esc(d.tokens[q])}" → "${esc(d.tokens[j])}"</h4>`
        + `<p class="attn-live"><code>q · k = ${num(d.scores[q][j], 3)}</code></p>`
        + `<p class="attn-live"><code>÷ √${d.d} = ${num(d.scaled[q][j], 3)}</code></p>`
        + `<p class="attn-live"><code>softmax: e<sup>${num(d.scaled[q][j], 2)}</sup> / Σ e<sup>…</sup> = ${num(d.row[j], 3)}</code></p>`
        + '<h4><i class="fa fa-question-circle"></i> Why divide by √d</h4>'
        + `<p class="formula-desc">A dot product of d random numbers grows like √d. Without the scaling, long vectors give huge scores, the softmax puts almost all weight on one key, and its gradient vanishes.</p>`
        + (d.causal ? '<h4><i class="fa fa-eye-slash"></i> The causal mask</h4><p class="formula-desc">A model that writes left to right must not see the future: scores for later keys are set to −∞ before the softmax, so their weight is exactly 0.</p>' : '')
        + (s.source !== 'toy' ? `<h4><i class="fa fa-th"></i> Heads and layers</h4><p class="formula-desc">${SOURCES[s.source].label} has 12 layers of 12 heads, each with its own W<sub>Q</sub>, W<sub>K</sub>, W<sub>V</sub> (768 → 64). Heads learn different patterns: the previous token, the first token, a matching word. Their outputs are joined and projected back to 768.</p>` : '');
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

const isToy = st => st.source === 'toy';
viz = defineViz({
    id: 'attention',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['steps', 'source', 'settings'] },
    views: {
        badge: { el: '#attn-badge', render: renderBadge },
        pattern: { el: '#attn-pattern', figure: true, render: renderPattern },
        calc: { el: '#attn-calc', render: renderCalc },
        vectors: { el: '#attn-vectors', render: renderVectors },
        steps: { el: '#attn-steps', render: renderSteps },
        heads: { el: '#attn-heads', render: renderHeads },
        source: { el: '#attn-source', render: renderSource },
        settings: {
            el: '#attn-settings',
            controls: [
                [{ type: 'segmented', key: 'source', label: 'Model', options: SOURCE_ORDER.map(k => ({ value: k, label: SOURCES[k].label })), patch: v => ({ source: v, stage: null }) },
                 { type: 'segmented', key: 'view', label: 'Show', options: [{ value: 'lines', label: 'Lines' }, { value: 'grid', label: 'Grid' }] }],
                [{ type: 'select', key: 'sentence', label: 'Sentence', options: SENTENCE_ORDER.map(k => ({ value: k, label: SENTENCES[k].label })), hidden: isToy },
                 { type: 'stepper', key: 'layer', label: 'Layer', min: 0, max: 11, hidden: isToy },
                 { type: 'stepper', key: 'head', label: 'Head', min: 0, max: 11, hidden: isToy }],
                [{ type: 'segmented', key: 'dim', label: 'd', options: DIMS.map(v => ({ value: v, label: String(v) })), hidden: st => !isToy(st), patch: v => ({ dim: +v }) },
                 { type: 'toggle', key: 'causal', label: 'Causal mask', hidden: st => !isToy(st) }],
            ],
        },
        math: { el: '#attn-math', render: renderMath },
    },
});
