/**
 * Transformer visualizer, on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in transformer-model.js;
 * the recorded heads of BERT, GPT-2 and MarianMT load from static/data/attention.
 *
 * Parts: badge, arch (figure: the whole model, every layer with a thumbnail of every head; the chosen layer opens to
 * show LayerNorm, attention, the residual adds and the feed-forward block; click a head, a layer or a token), head (the
 * chosen head's weights, large; click a row), settings (controls), sizes (the Sizes tab), math (the Math tab).
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { ARCHS, ARCH_ORDER, SENTENCES, SENTENCE_ORDER, BLOCKS, MIN_TEMP, MAX_TEMP, STATE_VERSION, STATE_DEFAULTS,
         LEGACY_PARAMS, migrateState, normalizeState, derive as deriveModel, describe, dataFile, queryCount, isSpecial,
         headPattern, tokensOf } from './transformer-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = n => n.toLocaleString('en-US');
const measure = (t, size = 10) => { const c = measure.ctx || (measure.ctx = document.createElement('canvas').getContext('2d')); c.font = `${size}px ${mono()}`; return c.measureText(t).width; };
const mil = n => (n < 1e5 ? fmt(n) : (n / 1e6).toFixed(1) + ' M');

// ---- data: one file per (model, sentence), fetched once ----

const files = new Map(), pending = new Map();
let viz = null;
function dataFor(s) {
    const f = dataFile(s.arch, s.sentence);
    if (files.has(f)) return files.get(f);
    if (!pending.has(f)) {
        pending.set(f, fetch(f).then(r => { if (!r.ok) throw new Error(f); return r.json(); })
            .then(json => { files.set(f, json); viz?.refresh(); })
            .catch(() => { pending.delete(f); const el = document.querySelector('#tf-badge'); if (el) el.textContent = 'Could not load the model data.'; }));
    }
    return null;
}
const derive = s => deriveModel(s, dataFor(s));

// ---- drawing helpers ----

function thumb(ctx, x, y, size, W, causal) {
    const r = W.length, c = W[0].length, cw = size / c, ch = size / r;
    ctx.fillStyle = col('surface'); ctx.fillRect(x, y, size, size);
    for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) {
        if (causal && j > i) { ctx.fillStyle = col('sunken'); } else { ctx.fillStyle = col('blue', 0.05 + 0.9 * W[i][j]); }
        ctx.fillRect(x + j * cw, y + i * ch, Math.max(0.5, cw - (cw > 3 ? 0.5 : 0)), Math.max(0.5, ch - (ch > 3 ? 0.5 : 0)));
    }
}

function arrowDown(ctx, x, y1, y2) {
    ctx.strokeStyle = col('axis'); ctx.fillStyle = col('axis'); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x, y1); ctx.lineTo(x, y2 - 4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 3.5, y2 - 5); ctx.lineTo(x + 3.5, y2 - 5); ctx.lineTo(x, y2); ctx.closePath(); ctx.fill();
}

function box(ctx, x, y, w, h, { fill = col('surface'), stroke = col('axis'), lw = 1 } = {}) {
    ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw);
}

function label(ctx, t, x, y, { size = 11, color = 'ink', align = 'left', bold = false, base = 'middle', max } = {}) {
    ctx.font = `${bold ? '600 ' : ''}${size}px ${mono()}`; ctx.fillStyle = col(color); ctx.textAlign = align; ctx.textBaseline = base;
    if (max && ctx.measureText(t).width > max) { while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1); t += '…'; }
    ctx.fillText(t, x, y);
}

/**
 * The architecture as a list of draw steps, laid out for a width. Returns { height, draw(ctx), hits }. Each hit is a
 * rectangle with the state patch a click makes and a hover key.
 */
function layout(W, s, d, hover) {
    const ops = [], hits = [], cfg = d.cfg, H = cfg.heads;
    const sel = (b, l, h) => s.block === b && s.layer === l && s.head === h;
    const hov = (b, l, h) => hover && hover.b === b && hover.l === l && hover.h === h;
    const pad = 8;

    /** Token chips, wrapping. `which` is the block a click picks; `qOn` whether this row holds the query. */
    function chips(x, y, w, tokens, title, which, qOn) {
        const out = [];
        let cx = x, cy = y + 14;
        const ctxM = document.createElement('canvas').getContext('2d'); ctxM.font = `11px ${mono()}`;
        tokens.forEach((t, i) => {
            const tw = ctxM.measureText(t).width + 10;
            if (cx + tw > x + w && cx > x) { cx = x; cy += 24; }
            out.push({ t, i, x: cx, y: cy, w: tw });
            cx += tw + 3;
        });
        const height = cy + 20 - y;
        ops.push(ctx => {
            label(ctx, title, x, y + 5, { size: 10, color: 'muted' });
            for (const c of out) {
                const q = qOn && c.i === d.q;
                box(ctx, c.x, c.y, c.w, 20, { fill: q ? col('gold', 0.45) : col('surface'), stroke: col(q ? 'gold-strong' : 'axis'), lw: q ? 1.8 : 1 });
                label(ctx, c.t, c.x + c.w / 2, c.y + 10.5, { align: 'center', color: isSpecial(c.t) ? 'muted' : 'ink' });
            }
        });
        for (const c of out) hits.push({ x: c.x, y: c.y, w: c.w, h: 20, set: { block: which, query: c.i }, key: `tok-${which}-${c.i}` });
        return height;
    }

    function plainBox(x, y, w, h, text, sub, opts = {}) {
        ops.push(ctx => {
            box(ctx, x, y, w, h, opts);
            label(ctx, text, x + 8, y + h / 2, { size: 11, max: w - 16 - (sub ? measure(sub) + 10 : 0) });
            if (sub) label(ctx, sub, x + w - 8, y + h / 2, { size: 10, color: 'muted', align: 'right' });
        });
        return h;
    }

    function arrow(x, y, h, text) {
        ops.push(ctx => { arrowDown(ctx, x, y, y + h); if (text) label(ctx, text, x + 8, y + h / 2, { size: 10, color: 'muted' }); });
        return h;
    }

    /** A row of head thumbnails. Returns its height. */
    function heads(x, y, w, b, l, size, numbers) {
        const all = d.all[b][l], causal = b === 'dec' || (s.arch === 'gpt2');
        const gap = Math.max(2, Math.min(6, size * 0.12));
        ops.push(ctx => {
            for (let h = 0; h < H; h++) {
                const tx = x + h * (size + gap);
                thumb(ctx, tx, y, size, all[h], causal);
                if (sel(b, l, h)) { ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2.4; ctx.strokeRect(tx - 1.5, y - 1.5, size + 3, size + 3); }
                else if (hov(b, l, h)) { ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5; ctx.strokeRect(tx - 1, y - 1, size + 2, size + 2); }
                if (numbers) label(ctx, String(h), tx + size / 2, y + size + 7, { size: 9, color: sel(b, l, h) ? 'ink' : 'muted', align: 'center' });
            }
        });
        for (let h = 0; h < H; h++) hits.push({ x: x + h * (size + gap) - 1, y: y - 1, w: size + 2, h: size + 2, set: { block: b, layer: l, head: h }, key: `h-${b}-${l}-${h}`, hb: { b, l, h } });
        return size + (numbers ? 14 : 0);
    }
    const thumbSize = (w, lo, hi) => clamp((w - (H - 1) * 3) / H, lo, hi);

    /** A collapsed layer: its number and one row of thumbnails per attention block. */
    function collapsed(x, y, w, l, blocks, setBlock) {
        const lw = 30, t = thumbSize(w - lw - 8, 8, 26);
        const rowH = t + 6, h = blocks.length * rowH + 6;
        ops.push(ctx => {
            box(ctx, x, y, w, h, { fill: col('sunken', 0.5), stroke: col('grid') });
            label(ctx, `L${l}`, x + 6, y + h / 2, { size: 10, color: 'ink-soft' });
        });
        hits.push({ x, y, w: lw, h, set: { block: setBlock, layer: l }, key: `l-${setBlock}-${l}` });
        blocks.forEach((b, k) => heads(x + lw, y + 4 + k * rowH, w - lw - 4, b, l, t, false));
        return h;
    }

    /** The chosen layer, open: its sub-blocks in order, the residual adds, and the heads of its attention blocks. */
    function expanded(x, y, w, l, seq, busTo) {
        const y0 = y, inner = w - 36, cx = x + 10 + inner / 2, rx = x + w - 14;
        const ops0 = ops.length;
        y += 22;
        let resStart = y;
        const stepGap = 10;
        seq.forEach((step, k) => {
            if (step === 'add') {
                const ya = y + 7, rs = resStart;
                ops.push(ctx => {
                    ctx.strokeStyle = col('green'); ctx.lineWidth = 1.4;
                    ctx.beginPath(); ctx.moveTo(cx, rs - 5); ctx.lineTo(rx, rs - 5); ctx.lineTo(rx, ya); ctx.lineTo(cx + 8, ya); ctx.stroke();
                    ctx.fillStyle = col('surface'); ctx.beginPath(); ctx.arc(cx, ya, 7, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
                    ctx.beginPath(); ctx.moveTo(cx - 4, ya); ctx.lineTo(cx + 4, ya); ctx.moveTo(cx, ya - 4); ctx.lineTo(cx, ya + 4); ctx.stroke();
                });
                y += 14;
                resStart = y + stepGap;
            } else if (step === 'ln') {
                const bw = Math.min(inner, 150);
                y += plainBox(cx - bw / 2, y, bw, 18, 'LayerNorm', '', { fill: col('sunken') });
            } else if (step === 'ffn') {
                y += plainBox(x + 10, y, inner, 22, inner < 260 ? `FFN ${cfg.d}→${cfg.dff}→${cfg.d}` : `Feed-forward ${cfg.d} → ${cfg.dff} → ${cfg.d}, ${cfg.act}`, '', { fill: col('green', 0.12), stroke: col('green', 0.6) });
            } else {
                const b = step, narrow = inner < 260;
                const title = b === 'cross' ? (narrow ? 'Cross-attention' : 'Cross-attention: French queries, English keys')
                    : narrow ? (b === 'dec' ? 'Masked self-attn' : 'Self-attention') : `${b === 'dec' ? 'Masked m' : 'M'}ulti-head self-attention, ${H} heads`;
                const note = narrow ? `${H} × (n × 64) → n × ${cfg.d}` : `each head: n × 64 · concat → n × ${cfg.d} · W_O`;
                const t = thumbSize(inner - 16, 12, 44), yb = y;
                const hh = t + 14 + 34;
                ops.push(ctx => {
                    box(ctx, x + 10, yb, inner, hh, { fill: col('blue', 0.06), stroke: col('blue', 0.5) });
                    label(ctx, title, x + 18, yb + 10, { size: 11, bold: true, max: inner - 16 });
                    label(ctx, note, x + 18, yb + hh - 8, { size: 10, color: 'muted', max: inner - 16 });
                });
                heads(x + 18, yb + 20, inner - 16, b, l, t, true);
                if (b === 'cross' && busTo) busTo.push(yb + 10 + t / 2);
                y += hh;
            }
            y += stepGap;
            if (k < seq.length - 1) { const ya = y - stepGap; ops.push(ctx => arrowDown(ctx, cx, ya, ya + stepGap)); }
        });
        const h = y - y0 + 2;
        ops.splice(ops0, 0, ctx => {
            box(ctx, x, y0, w, h, { fill: col('surface'), stroke: col('gold-strong'), lw: 2 });
            label(ctx, `Layer ${l}`, x + 8, y0 + 11, { size: 11, bold: true });
            if (w > 240 && !readonly()) label(ctx, 'click a head', x + w - 8, y0 + 11, { size: 10, color: 'muted', align: 'right' });
        });
        return h;
    }

    const seqFor = (arch, b) => {
        if (arch === 'gpt2') return ['ln', 'dec', 'add', 'ln', 'ffn', 'add'];
        if (arch === 'bert') return ['enc', 'add', 'ln', 'ffn', 'add', 'ln'];
        if (b === 'enc') return ['enc', 'add', 'ln', 'ffn', 'add', 'ln'];
        return ['dec', 'add', 'ln', 'cross', 'add', 'ln', 'ffn', 'add', 'ln'];
    };

    let height;
    if (s.arch !== 'original') {
        const x = pad, w = W - 2 * pad, cx = x + w / 2, blk = s.block;
        let y = 4;
        y += chips(x, y, w, d.source, s.arch === 'gpt2' ? 'input tokens (GPT-2 BPE)' : 'input tokens (WordPiece)', blk, true);
        y += arrow(cx, y, 16, `${d.source.length} tokens`);
        y += plainBox(x, y, w, 26, s.arch === 'bert' ? 'Token + position + segment embeddings' : 'Token + position embeddings', `→ ${d.source.length} × ${cfg.d}`, { fill: col('purple', 0.1), stroke: col('purple', 0.5) });
        y += arrow(cx, y, 14);
        for (let l = 0; l < cfg.layers; l++) {
            y += l === s.layer ? expanded(x, y, w, l, seqFor(s.arch, blk)) : collapsed(x, y, w, l, [blk], blk);
            y += l < cfg.layers - 1 ? arrow(cx, y, 8) : 0;
        }
        y += arrow(cx, y, 16, `${d.source.length} × ${cfg.d}`);
        y += plainBox(x, y, w, 26, s.arch === 'bert' ? 'MLM head: a word for every [MASK]' : 'LM head: the next token', `${fmt(cfg.vocab)} classes`, { fill: col('gold', 0.15), stroke: col('gold-strong') });
        height = y + 4;
    } else {
        const gut = 22, cw = (W - 2 * pad - gut) / 2, xe = pad, xd = pad + cw + gut;
        const bus = [];
        // encoder
        let y = 4;
        y += chips(xe, y, cw, d.source, 'English (source)', 'enc', s.block === 'enc');
        y += arrow(xe + cw / 2, y, 14);
        y += plainBox(xe, y, cw, 24, cw > 200 ? 'Embeddings + positions' : 'Embed', `${d.source.length} × ${cfg.d}`, { fill: col('purple', 0.1), stroke: col('purple', 0.5) });
        y += arrow(xe + cw / 2, y, 12);
        for (let l = 0; l < cfg.layers; l++) {
            y += s.block === 'enc' && l === s.layer ? expanded(xe, y, cw, l, seqFor('original', 'enc')) : collapsed(xe, y, cw, l, ['enc'], 'enc');
            y += l < cfg.layers - 1 ? arrow(xe + cw / 2, y, 8) : 0;
        }
        y += arrow(xe + cw / 2, y, 12);
        const yOut = y;
        y += plainBox(xe, y, cw, 24, cw > 200 ? 'Encoder output' : 'Output', `${d.source.length} × ${cfg.d}`, { fill: col('blue', 0.12), stroke: col('blue', 0.6) });
        const encH = y;
        // decoder
        y = 4;
        y += chips(xd, y, cw, d.target, cw > 260 ? 'French so far (shifted right)' : 'French so far', s.block === 'cross' ? 'cross' : 'dec', s.block !== 'enc');
        y += arrow(xd + cw / 2, y, 14);
        y += plainBox(xd, y, cw, 24, cw > 200 ? 'Embeddings + positions' : 'Embed', `${d.target.length} × ${cfg.d}`, { fill: col('purple', 0.1), stroke: col('purple', 0.5) });
        y += arrow(xd + cw / 2, y, 12);
        const decBlock = s.block === 'enc' ? 'dec' : s.block;
        for (let l = 0; l < cfg.layers; l++) {
            if (s.block !== 'enc' && l === s.layer) y += expanded(xd, y, cw, l, seqFor('original', 'dec'), bus);
            else {
                const t = thumbSize(cw - 38, 8, 26);
                bus.push(y + 4 + (t + 6) + t / 2);
                y += collapsed(xd, y, cw, l, ['dec', 'cross'], decBlock);
            }
            y += l < cfg.layers - 1 ? arrow(xd + cw / 2, y, 8) : 0;
        }
        y += arrow(xd + cw / 2, y, 12);
        y += plainBox(xd, y, cw, 24, cw > 260 ? 'Linear + softmax: next French token' : 'Next French token', '', { fill: col('gold', 0.15), stroke: col('gold-strong') });
        height = Math.max(encH, y) + 4;
        // the encoder output feeds every cross-attention
        ops.push(ctx => {
            const gx = xe + cw + gut / 2, top = Math.min(...bus);
            ctx.strokeStyle = col('blue', 0.7); ctx.fillStyle = col('blue', 0.7); ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.moveTo(xe + cw, yOut + 12); ctx.lineTo(gx, yOut + 12); ctx.lineTo(gx, top); ctx.stroke();
            for (const by of bus) {
                ctx.beginPath(); ctx.moveTo(gx, by); ctx.lineTo(xd + 26, by); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(xd + 26, by - 3); ctx.lineTo(xd + 30, by); ctx.lineTo(xd + 26, by + 3); ctx.closePath(); ctx.fill();
            }
        });
    }
    return { height, hits, draw: ctx => ops.forEach(op => op(ctx)) };
}

// ---- the architecture ----

let geo = null;
function renderArch(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const at = e => {
            if (!geo) return null;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            return geo.hits.find(h => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) || null;
        };
        canvas.addEventListener('pointermove', e => {
            const h = at(e);
            canvas.style.cursor = h && !readonly() ? 'pointer' : '';
            const hv = h ? { key: h.key, ...(h.hb || {}) } : null;
            if ((hv?.key || null) !== (viz.ui.hover?.key || null)) viz.setUI({ hover: hv });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = at(e); if (h) viz.set(h.set);
        });
    }
    const cap = el.querySelector('figcaption');
    const width = canvas.getBoundingClientRect().width || 600;
    if (d.loading) {
        canvas.style.aspectRatio = '2';
        const { ctx, width: W, height: H } = fitCanvas(canvas);
        ctx.clearRect(0, 0, W, H);
        label(ctx, `Loading ${ARCHS[s.arch].name}…`, W / 2, H / 2, { color: 'muted', align: 'center', size: 13 });
        geo = null; cap.textContent = '';
        return;
    }
    const hover = readonly() ? null : viz.ui.hover;
    const plan = layout(width, s, d, hover);
    canvas.style.aspectRatio = (width / plan.height).toFixed(4);
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    plan.draw(ctx);
    geo = plan;
    if (readonly()) { cap.textContent = ''; return; }
    if (hover && hover.b) {
        const t = tokensOf(dataFor(s), s.arch, hover.b);
        const p = headPattern(d.all[hover.b][hover.l][hover.h], t.rows, t.cols, hover.b);
        cap.textContent = `Layer ${hover.l}, head ${hover.h}${s.arch === 'original' ? ` (${BLOCKS[hover.b].label.toLowerCase()})` : ''}: ${p.label}. Click to open it.`;
    } else {
        cap.textContent = `Each small square is one head: rows are the tokens looking, columns the tokens looked at. ${ARCHS[s.arch].name}: ${ARCHS[s.arch].layers}${s.arch === 'original' ? ' + ' + ARCHS[s.arch].layers : ''} layers × ${ARCHS[s.arch].heads} heads.`;
    }
}

// ---- the chosen head, large ----

let hgeo = null;
function renderHead(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const at = e => {
            if (!hgeo) return null;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            const r = Math.floor((y - hgeo.y0) / hgeo.ch), c = Math.floor((x - hgeo.x0) / hgeo.cw);
            if (r < 0 || r >= hgeo.r) return null;
            return { r, c: c >= 0 && c < hgeo.c ? c : null };
        };
        canvas.addEventListener('pointermove', e => {
            const h = at(e);
            canvas.style.cursor = h && !readonly() ? 'pointer' : '';
            const k = h ? `${h.r},${h.c}` : null;
            if (k !== (viz.ui.cell?.k ?? null)) viz.setUI({ cell: h ? { ...h, k } : null });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ cell: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = at(e); if (h) viz.set({ query: h.r });
        });
        canvas.addEventListener('keydown', e => {
            if (readonly() || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const n = viz.derived().rows?.length || 1;
            viz.set({ query: clamp(viz.state.query + (e.key === 'ArrowUp' ? -1 : 1), 0, n - 1) });
        });
    }
    const cap = el.querySelector('figcaption');
    const width = canvas.getBoundingClientRect().width || 500;
    if (d.loading) { canvas.style.aspectRatio = '3'; fitCanvas(canvas).ctx.clearRect(0, 0, 1e4, 1e4); hgeo = null; cap.textContent = ''; return; }
    const M = mono(), r = d.rows.length, c = d.cols.length;
    const mctx = document.createElement('canvas').getContext('2d'); mctx.font = `12px ${M}`;
    const lw = Math.min(width * 0.25, Math.max(...d.rows.map(t => mctx.measureText(t).width)) + 12);
    const top = Math.min(70, Math.max(...d.cols.map(t => mctx.measureText(t).width)) * 0.72 + 16);
    const cw = clamp((width - lw - 10) / c, 16, 56), ch = clamp(cw, 16, 34);
    const height = top + r * ch + 8;
    canvas.style.aspectRatio = (width / height).toFixed(4);
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const x0 = lw + Math.max(0, (W - lw - 10 - cw * c) / 2), y0 = top;
    hgeo = { x0, y0, cw, ch, r, c };
    const cell = readonly() ? null : viz.ui.cell;
    for (let j = 0; j < c; j++) {
        ctx.save(); ctx.translate(x0 + j * cw + cw / 2, y0 - 5); ctx.rotate(-Math.PI / 4);
        ctx.font = `11px ${M}`; ctx.fillStyle = col(isSpecial(d.cols[j]) ? 'muted' : 'ink-soft'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(d.cols[j], 0, 0); ctx.restore();
    }
    for (let i = 0; i < r; i++) {
        const q = i === d.q;
        label(ctx, d.rows[i], x0 - 6, y0 + i * ch + ch / 2, { size: 12, align: 'right', bold: q, color: q ? 'ink' : (isSpecial(d.rows[i]) ? 'muted' : 'ink-soft') });
        for (let j = 0; j < c; j++) {
            const w = d.weights[i][j], x = x0 + j * cw, y = y0 + i * ch, masked = d.causal && j > i;
            ctx.fillStyle = masked ? col('sunken') : col('blue', 0.04 + 0.88 * w);
            ctx.fillRect(x, y, cw - 1, ch - 1);
            if (cw >= 30 && ch >= 18 && !masked) label(ctx, w.toFixed(2).replace(/^0/, ''), x + cw / 2, y + ch / 2, { size: clamp(cw * 0.27, 9, 11), align: 'center', color: w > 0.55 ? 'surface' : 'ink-soft' });
        }
    }
    ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2.2; ctx.strokeRect(x0 - 1, y0 + d.q * ch - 1, c * cw + 1, ch + 1);
    if (cell && cell.c != null) { ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5; ctx.strokeRect(x0 + cell.c * cw, y0 + cell.r * ch, cw - 1, ch - 1); }
    if (readonly()) { cap.textContent = ''; return; }
    if (cell && cell.c != null && !(d.causal && cell.c > cell.r)) {
        cap.textContent = `"${d.rows[cell.r]}" gives "${d.cols[cell.c]}" a weight of ${d.weights[cell.r][cell.c].toFixed(3)}. Click to make "${d.rows[cell.r]}" the query.`;
    } else {
        const t = d.top[0];
        cap.textContent = `This head: ${d.pattern.label}. "${d.rows[d.q]}" looks most at "${d.cols[t.j]}" (${t.w.toFixed(2)}).${s.temp !== 1 ? ` Temperature ${s.temp}: ${s.temp > 1 ? 'flatter' : 'sharper'} than the model computes.` : ''}`;
    }
}

// ---- the tabs ----

function renderSizes(el, s, d) {
    const cfg = ARCHS[s.arch], p = d.loading ? null : d.params;
    if (!p) { el.innerHTML = '<p class="tf-empty">Loading…</p>'; return; }
    el.innerHTML = `<h4><i class="fa fa-cubes"></i> ${esc(cfg.name)}</h4>`
        + '<table class="table table-condensed tf-sizes"><tbody>'
        + [['Layers', cfg.kind === 'encdec' ? `${cfg.layers} encoder + ${cfg.layers} decoder` : cfg.layers], ['Heads per attention', cfg.heads], ['Width d', cfg.d],
           ['Head width', `${cfg.d} / ${cfg.heads} = ${cfg.d / cfg.heads}`], ['Feed-forward width', cfg.dff], ['Vocabulary', fmt(cfg.vocab)],
           ['Positions', cfg.positions ? `${fmt(cfg.positions)} (learned)` : 'any (sinusoidal)'], ['LayerNorm', cfg.norm === 'pre' ? 'before each block (pre-LN)' : 'after each add (post-LN)']]
            .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('') + '</tbody></table>'
        + '<h4><i class="fa fa-calculator"></i> Parameters</h4><table class="table table-condensed tf-sizes"><tbody>'
        + p.parts.map(x => `<tr><th>${esc(x.part)}</th><td class="tf-formula-cell">${esc(x.formula)}</td><td>${mil(x.count)}</td></tr>`).join('')
        + `<tr class="tf-total"><th>Total</th><td></td><td>${mil(p.total)}</td></tr></tbody></table>`
        + `<p class="formula-desc">One attention block: 4 matrices d × d (W<sub>Q</sub>, W<sub>K</sub>, W<sub>V</sub>, W<sub>O</sub>) = ${mil(p.perLayer.attn)}. One feed-forward block: d × ${cfg.dff} and back = ${mil(p.perLayer.ffn)}, twice the attention. The output layer reuses the token embeddings.</p>`;
}

function renderMath(el, s, d) {
    if (d.loading) { el.innerHTML = '<p class="tf-empty">Loading…</p>'; return; }
    const q = d.q, top = d.top.slice(0, 3);
    const where = `layer ${s.layer}, head ${s.head}${s.arch === 'original' ? ', ' + BLOCKS[s.block].label.toLowerCase() : ''}`;
    let h = '<h4><i class="fa fa-superscript"></i> One head</h4>'
        + `<div class="math-formula-display"><code>w<sub>ij</sub> = softmax<sub>j</sub>( q<sub>i</sub> · k<sub>j</sub> / (√${d.headDim} · T) )</code></div>`
        + `<p class="formula-desc">T = ${s.temp} ${s.temp === 1 ? '(what the model computes)' : '(1 is what the model computes)'}. ${d.causal ? 'Causal: keys after the query get weight 0.' : ''}</p>`
        + `<h4><i class="fa fa-calculator"></i> "${esc(d.rows[q])}", ${where}</h4>`;
    if (d.scores) {
        h += '<table class="table table-condensed tf-sizes"><thead><tr><th>Key</th><th>q · k</th><th>÷ √64 T</th><th>Weight</th></tr></thead><tbody>'
            + top.map(({ j, w }) => `<tr><td>${esc(d.cols[j])}</td><td>${d.scores[q][j].toFixed(2)}</td><td>${(d.scores[q][j] / (8 * s.temp)).toFixed(2)}</td><td>${w.toFixed(3)}</td></tr>`).join('')
            + '</tbody></table><p class="formula-desc">The three keys with most weight. The weights of all keys sum to 1.</p>';
    } else {
        h += '<table class="table table-condensed tf-sizes"><thead><tr><th>Key</th><th>Weight</th></tr></thead><tbody>'
            + top.map(({ j, w }) => `<tr><td>${esc(d.cols[j])}</td><td>${w.toFixed(3)}</td></tr>`).join('')
            + '</tbody></table><p class="formula-desc">Cross-attention keys come from the encoder output; the recording kept only the weights, so the temperature is applied to them directly (w<sup>1/T</sup>, renormalized: the same thing).</p>';
    }
    h += `<p class="formula-desc">Entropy of this row: ${d.entropy.toFixed(2)} bits (0 = one key only; ${Math.log2(d.cols.length).toFixed(2)} = all ${d.cols.length} equally).</p>`
        + '<h4><i class="fa fa-th"></i> A whole layer</h4>'
        + `<div class="math-formula-display"><code>MultiHead(X) = concat(head<sub>1</sub>, …, head<sub>${d.cfg.heads}</sub>) W<sub>O</sub></code></div>`
        + `<div class="math-formula-display"><code>${d.cfg.norm === 'pre' ? 'x = x + Attn(LN(x));  x = x + FFN(LN(x))' : 'x = LN(x + Attn(x));  x = LN(x + FFN(x))'}</code></div>`
        + `<p class="formula-desc">${d.cfg.norm === 'pre' ? 'GPT-2 normalizes before each block, so the residual path through the layers is never normalized (one final LayerNorm comes after the last layer).' : 'BERT and the 2017 Transformer normalize after each add.'} The adds (green in the diagram) let every layer change the representation a little rather than replace it.</p>`;
    el.innerHTML = h;
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

const isOriginal = st => st.arch === 'original';
viz = defineViz({
    id: 'transformer',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null, cell: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings'] },
    views: {
        badge: { el: '#tf-badge', render: renderBadge },
        arch: { el: '#tf-arch', figure: true, render: renderArch },
        head: { el: '#tf-head', render: renderHead },
        settings: {
            el: '#tf-settings',
            controls: [
                [{ type: 'segmented', key: 'arch', label: 'Model', options: ARCH_ORDER.map(k => ({ value: k, label: ARCHS[k].label })) },
                 { type: 'select', key: 'sentence', label: 'Sentence', options: SENTENCE_ORDER.map(k => ({ value: k, label: SENTENCES[k].label })) }],
                [{ type: 'segmented', key: 'block', label: 'Attention', options: [{ value: 'enc', label: 'Encoder' }, { value: 'dec', label: 'Decoder' }, { value: 'cross', label: 'Cross' }], hidden: st => !isOriginal(st) },
                 { type: 'stepper', key: 'layer', label: 'Layer', min: 0, max: st => ARCHS[st.arch].layers - 1 },
                 { type: 'stepper', key: 'head', label: 'Head', min: 0, max: st => ARCHS[st.arch].heads - 1 },
                 { type: 'stepper', key: 'query', label: 'Query', min: 0, max: st => queryCount(st.arch, st.sentence, st.block) - 1 }],
                [{ type: 'slider', key: 'temp', label: 'Temperature', min: MIN_TEMP, max: MAX_TEMP, step: 0.1, format: v => v.toFixed(1) }],
            ],
        },
        sizes: { el: '#tf-sizes', render: renderSizes },
        math: { el: '#tf-math', render: renderMath },
    },
});
