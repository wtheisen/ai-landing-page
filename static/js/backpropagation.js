/**
 * Backpropagation visualizer, on the viz runtime (see VIZ_RUNTIME.md). The network, the chain rule, the replayed
 * training run and the state are in backpropagation-model.js.
 *
 * Parts: badge, view, net (figure), walk, play, settings (group: controls = play + settings), params, curve, chain.
 * The walkthrough stage, the step count and the selected parameter travel in the state; playback is local.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { PRESETS, ACTIVATIONS, MAX_STEPS, WALK, STAGE, PARAM_IDS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS,
         migrateState, normalizeState, derive, f4 } from './backpropagation-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const sub = n => '₀₁₂₃₄₅₆₇₈₉'[n];
const fresh = { steps: 0, walk: null };

// ---- what a walkthrough stage has computed so far ----

function known(s) {
    const w = s.walk, at = id => w === null || w >= STAGE[id];
    return {
        h: [0, 1, 2].map(j => at('h' + j)), out: at('out'), loss: at('loss'), dout: at('dout'), gout: at('gout'),
        d: [0, 1, 2].map(j => at('d' + j)), gin: at('gin'), current: w === null ? null : WALK[w].id,
    };
}

// ---- the network diagram ----

const geo = { nodes: {}, edges: [], biases: [] };
function layout(width, height) {
    const r = clamp(Math.min(width, height) / 15, 16, 28), top = 30, bottom = 28, mid = (top + height - bottom) / 2;
    const xs = [width * 0.11, width * 0.42, width * 0.72, width * 0.91], gapH = (height - top - bottom) / 3.2;
    const n = {
        x0: { x: xs[0], y: mid - gapH * 0.7 }, x1: { x: xs[0], y: mid + gapH * 0.7 },
        h0: { x: xs[1], y: mid - gapH * 1.1 }, h1: { x: xs[1], y: mid }, h2: { x: xs[1], y: mid + gapH * 1.1 },
        y: { x: xs[2], y: mid }, L: { x: xs[3], y: mid },
    };
    const edges = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) edges.push({ id: `wh-${j}-${i}`, a: n['x' + i], b: n['h' + j] });
    for (let j = 0; j < 3; j++) edges.push({ id: `wo-${j}`, a: n['h' + j], b: n.y });
    const biases = [0, 1, 2].map(j => ({ id: `bh-${j}`, x: n['h' + j].x - r * 1.35, y: n['h' + j].y - r * 1.05, of: n['h' + j] }))
        .concat([{ id: 'bo', x: n.y.x - r * 1.35, y: n.y.y - r * 1.05, of: n.y }]);
    Object.assign(geo, { nodes: n, edges, biases, r });
}

function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function hit(canvas, e) {
    const r = canvas.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    const b = geo.biases.find(q => Math.abs(p.x - q.x) < 11 && Math.abs(p.y - q.y) < 11);
    if (b) return b.id;
    let best = null, bd = 9;
    geo.edges.forEach(ed => { const d = segDist(p, ed.a, ed.b); if (d < bd) { bd = d; best = ed.id; } });
    return best;
}

function bindNet(canvas, viz) {
    canvas.addEventListener('pointermove', e => { const id = hit(canvas, e); viz.setUI({ hover: id }); canvas.style.cursor = id ? 'pointer' : ''; });
    canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    canvas.addEventListener('pointerdown', e => { if (readonly()) return; const id = hit(canvas, e); if (id) viz.set({ sel: id }); });
}

function arrow(ctx, a, b, r, back) {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), from = back ? b : a, to = back ? a : b, dir = back ? ang + Math.PI : ang;
    const sx = from.x + Math.cos(dir) * r, sy = from.y + Math.sin(dir) * r, ex = to.x - Math.cos(dir) * (r + 3), ey = to.y - Math.sin(dir) * (r + 3);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
    const hs = Math.max(5, ctx.lineWidth * 2.2);
    ctx.beginPath(); ctx.moveTo(ex, ey);
    ctx.lineTo(ex - hs * Math.cos(dir - 0.4), ey - hs * Math.sin(dir - 0.4)); ctx.lineTo(ex - hs * Math.cos(dir + 0.4), ey - hs * Math.sin(dir + 0.4));
    ctx.closePath(); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
}

function renderNet(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!el.dataset.bound) { el.dataset.bound = '1'; bindNet(canvas, viz); }
    const { ctx, width, height } = fitCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    layout(width, height);
    const { nodes: n, edges, biases, r } = geo, K = known(s), cur = K.current, walking = s.walk !== null;
    const grad = walking ? WALK[s.walk].phase !== 'forward' : s.view === 'gradient';
    const g = d.g, fw = d.fw, net = d.net, M = mono();
    const wmax = Math.max(...net.wh.flat().map(Math.abs), ...net.wo.map(Math.abs), 1e-9);

    // column captions
    ctx.fillStyle = col('muted'); ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    [['input', n.x0.x], ['hidden', n.h0.x], ['output', n.y.x], ['loss', n.L.x]].forEach(([t, x]) => ctx.fillText(t, x, height - 8));

    // edges
    const gradShown = id => (id[1] === 'o' ? K.gout : K.gin);
    const hot = id => {   // the edges the current stage works on
        if (!cur) return false;
        if (cur[0] === 'h') return id.startsWith(`wh-${cur[1]}-`);
        if (cur === 'out' || cur === 'gout') return id.startsWith('wo-');
        if (cur[0] === 'd' && cur !== 'dout') return id === `wo-${cur[1]}`;
        if (cur === 'gin') return id.startsWith('wh-');
        return cur === 'upd';
    };
    edges.forEach(ed => {
        const p = d.params.find(q => q.id === ed.id), sel = s.sel === ed.id, hov = viz.ui.hover === ed.id;
        const showGrad = grad && gradShown(ed.id);
        ctx.lineWidth = showGrad ? 0.6 + 6.4 * gradScale(p.grad) : 0.8 + 3.2 * Math.abs(p.value) / wmax;
        const dim = walking && !hot(ed.id) && !sel ? 0.25 : 1;
        ctx.strokeStyle = showGrad ? col('gold-strong', 0.85 * dim) : col(p.value >= 0 ? 'blue' : 'red', 0.65 * dim);
        if (sel || hov) { ctx.save(); ctx.lineWidth += 5; ctx.strokeStyle = col('ink', sel ? 0.35 : 0.18); ctx.beginPath(); ctx.moveTo(ed.a.x, ed.a.y); ctx.lineTo(ed.b.x, ed.b.y); ctx.stroke(); ctx.restore(); }
        arrow(ctx, ed.a, ed.b, r, showGrad);
    });
    // ŷ → L
    ctx.lineWidth = 1.5; ctx.strokeStyle = col(grad && K.dout ? 'gold-strong' : 'axis', 0.9); arrow(ctx, n.y, n.L, r, grad && K.dout);

    // bias boxes
    ctx.font = `11px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    biases.forEach(b => {
        const sel = s.sel === b.id, hov = viz.ui.hover === b.id;
        ctx.strokeStyle = col('axis', 0.6); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.of.x - r * 0.7, b.of.y - r * 0.7); ctx.stroke();
        ctx.fillStyle = col(sel ? 'gold' : 'sunken'); ctx.fillRect(b.x - 9, b.y - 9, 18, 18);
        ctx.strokeStyle = col(sel || hov ? 'ink' : 'axis'); ctx.lineWidth = sel ? 2 : 1; ctx.strokeRect(b.x - 9, b.y - 9, 18, 18);
        ctx.fillStyle = col('ink'); ctx.fillText('b', b.x, b.y + 0.5);
    });

    // nodes
    const node = (p, fill, label, value, below, ring) => {
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill();
        ctx.lineWidth = ring ? 3 : 1.2; ctx.strokeStyle = ring ? col('gold-strong') : col('surface'); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = `600 ${clamp(r * 0.52, 10, 13)}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(value, p.x, p.y);
        ctx.fillStyle = col('ink'); ctx.font = `12px sans-serif`; ctx.textBaseline = 'alphabetic'; ctx.fillText(label, p.x, p.y - r - 5);
        if (below) { ctx.fillStyle = col('gold-text'); ctx.font = `11px ${M}`; ctx.textBaseline = 'top'; ctx.fillText(below, p.x, p.y + r + 4); }
    };
    const short = v => (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));
    const dshow = (k, v) => (grad && k ? 'δ ' + f4(v) : '');
    node(n.x0, col('blue'), 'x₁', s.x1.toFixed(2), '', cur === 'in');
    node(n.x1, col('blue'), 'x₂', s.x2.toFixed(2), '', cur === 'in');
    for (let j = 0; j < 3; j++) node(n['h' + j], col(K.h[j] ? 'green' : 'muted', K.h[j] ? 1 : 0.35), 'h' + sub(j + 1), K.h[j] ? short(fw.ah[j]) : '?', dshow(K.d[j], g.dzh[j]), cur === 'h' + j || cur === 'd' + j);
    node(n.y, col(K.out ? 'red' : 'muted', K.out ? 1 : 0.35), 'ŷ', K.out ? fw.yhat.toFixed(3) : '?', dshow(K.dout, g.dzo), cur === 'out' || cur === 'dout');
    // the loss as a square
    ctx.fillStyle = col(K.loss ? 'navy' : 'muted', K.loss ? 1 : 0.35); ctx.fillRect(n.L.x - r * 0.85, n.L.y - r * 0.85, r * 1.7, r * 1.7);
    if (cur === 'loss') { ctx.lineWidth = 3; ctx.strokeStyle = col('gold-strong'); ctx.strokeRect(n.L.x - r * 0.85, n.L.y - r * 0.85, r * 1.7, r * 1.7); }
    ctx.fillStyle = '#fff'; ctx.font = `600 ${clamp(r * 0.45, 9, 12)}px ${M}`; ctx.textBaseline = 'middle';
    ctx.fillText(K.loss ? d.loss.toFixed(4) : '?', n.L.x, n.L.y);
    ctx.fillStyle = col('ink'); ctx.font = '12px sans-serif'; ctx.textBaseline = 'alphabetic'; ctx.fillText('L', n.L.x, n.L.y - r - 5);
    ctx.fillStyle = col('muted'); ctx.font = `11px ${M}`; ctx.textBaseline = 'top'; ctx.fillText('t = ' + s.target.toFixed(2), n.L.x, n.L.y + r + 4);

    // the selected (or hovered) parameter's label on its edge
    const show = viz.ui.hover || s.sel, ed = edges.find(e => e.id === show), bb = biases.find(b => b.id === show);
    const p = d.params.find(q => q.id === show);
    if (p && (ed || bb)) {
        const at = ed ? { x: (ed.a.x * 0.35 + ed.b.x * 0.65), y: (ed.a.y * 0.35 + ed.b.y * 0.65) - 12 } : { x: bb.x, y: bb.y - 20 };
        const t = `w ${f4(p.value)}` + ((grad && (ed ? gradShown(ed.id) : K.gin)) || !walking ? ` · ∂L/∂w ${f4(p.grad)}` : '');
        ctx.font = `11px ${M}`; const tw = ctx.measureText(t).width + 10;
        ctx.fillStyle = col('surface', 0.94); ctx.fillRect(at.x - tw / 2, at.y - 9, tw, 18);
        ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(at.x - tw / 2, at.y - 9, tw, 18);
        ctx.fillStyle = col('ink'); ctx.textBaseline = 'middle'; ctx.fillText(t, at.x, at.y);
    }
}

/** Edge width for a gradient, on a fixed log scale (10⁻⁵ → hairline, 10⁻¹ → full), so a vanishing gradient looks thin. */
function gradScale(g) { const a = Math.abs(g); return a < 1e-5 ? 0 : Math.min(1, (Math.log10(a) + 5) / 4); }

// ---- the walkthrough strip and the stage's equation ----

function renderWalk(el, s, d) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="bp-strip" aria-label="The four phases of a training step">'
            + [['forward', 'fa-arrow-right', '1. Forward'], ['loss', 'fa-bullseye', '2. Loss'], ['backward', 'fa-arrow-left', '3. Backward'], ['update', 'fa-pencil', '4. Update']]
                .map(([k, i, t]) => `<span class="bp-phase" data-phase="${k}"><i class="fa ${i}"></i> ${t}</span>`).join('<span class="bp-sep">→</span>') + '</div>'
            + '<div class="bp-now" role="status"><strong></strong><code></code></div>';
    }
    const phase = d.stage ? d.stage.phase : null, order = ['forward', 'loss', 'backward', 'update'];
    el.querySelectorAll('.bp-phase').forEach(p => {
        const k = order.indexOf(p.dataset.phase), at = phase ? order.indexOf(phase) : -1;
        p.classList.toggle('active', p.dataset.phase === phase); p.classList.toggle('done', phase !== null && k < at);
    });
    const now = el.querySelector('.bp-now');
    now.querySelector('strong').textContent = d.stage ? `${d.stage.index + 1} / ${WALK.length} · ${d.stage.title}` : 'Every value computed';
    now.querySelector('code').textContent = d.stage ? d.stage.text : 'Next walks through one training step, one calculation at a time.';
}

// ---- playback: the walkthrough (timed) and training steps ----

let timer = 0;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function next(viz) {
    const s = viz.state;
    if (s.walk === null) return viz.set({ walk: 0 });
    if (s.walk < WALK.length - 1) return viz.set({ walk: s.walk + 1 });
    viz.set({ steps: Math.min(MAX_STEPS, s.steps + 1), walk: null });
}
function play(viz) {
    if (timer) return stop(viz);
    if (viz.state.walk === null) viz.set({ walk: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        const end = viz.state.walk === WALK.length - 1;
        next(viz);
        if (end) return stop(viz);
        timer = setTimeout(tick, (viz.ui.slow ? 2400 : 1300));
    };
    timer = setTimeout(tick, viz.ui.slow ? 2400 : 1300);
}

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="bp-play"><span class="bp-group"><span class="bp-label">Walk through</span><span class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-default" data-act="prev" title="Previous calculation"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="next" title="Next calculation">Next <i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="all" title="Show every value at once">Show all</button></span></span>'
            + '<span class="bp-group"><span class="bp-label">Train</span><span class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-default" data-act="one" title="One gradient-descent step">+1 step</button>'
            + '<button type="button" class="btn btn-default" data-act="many" title="25 steps">+25</button>'
            + '<button type="button" class="btn btn-default" data-act="reset" title="Back to the starting weights"><i class="fa fa-undo"></i> Reset</button></span></span></div>'
            + `<label class="bp-steps"><span>Step</span><input type="range" min="0" max="${MAX_STEPS}" step="1"><output></output></label>`;
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            if (a === 'play') return play(viz);
            stop(viz);
            const st = viz.state;
            if (a === 'next') next(viz);
            else if (a === 'prev') viz.set({ walk: st.walk > 0 ? st.walk - 1 : null });
            else if (a === 'all') viz.set({ walk: null });
            else if (a === 'one') viz.set({ steps: Math.min(MAX_STEPS, st.steps + 1), walk: null });
            else if (a === 'many') viz.set({ steps: Math.min(MAX_STEPS, st.steps + 25), walk: null });
            else if (a === 'reset') viz.set({ steps: 0, walk: null });
        });
        el.querySelector('input').addEventListener('input', e => {
            if (readonly()) { e.target.value = viz.state.steps; return; }
            stop(viz); viz.set({ steps: +e.target.value, walk: null });
        });
    }
    const ui = viz.ui;
    el.querySelector('[data-act="play"]').innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    el.querySelector('[data-act="prev"]').disabled = ui.playing || s.walk === null;
    el.querySelector('[data-act="all"]').disabled = s.walk === null;
    el.querySelector('[data-act="one"]').disabled = el.querySelector('[data-act="many"]').disabled = s.steps >= MAX_STEPS;
    el.querySelector('[data-act="reset"]').disabled = s.steps === 0 && s.walk === null;
    const range = el.querySelector('input'); if (+range.value !== s.steps) range.value = s.steps;
    el.querySelector('.bp-steps output').textContent = s.steps;
}

function renderBadge(el, s, d) {
    const small = v => (v > 0 && v < 1e-3 ? v.toExponential(1) : v.toFixed(4));
    el.innerHTML = `<span>ŷ = ${small(d.fw.yhat)}</span><span>L = ${d.loss.toFixed(5)}</span><span>step ${s.steps}</span>`;
}

// ---- the parameter table ----

function renderParams(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<table class="bp-table"><thead><tr><th>Parameter</th><th>Value</th><th>∂L/∂w</th><th>−η ∂L/∂w</th><th>After</th></tr></thead><tbody></tbody></table>';
        el.querySelector('tbody').addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r && !readonly()) viz.set({ sel: r.dataset.id }); });
    }
    const big = d.maxGrad || 1;
    el.querySelector('tbody').innerHTML = d.params.map(p => `<tr data-id="${p.id}" class="${p.id === s.sel ? 'bp-sel' : ''}${p.id[0] === 'b' ? ' bp-bias' : ''}">`
        + `<td>${p.label}</td><td>${f4(p.value)}</td><td><span class="bp-gbar" style="width:${(100 * Math.abs(p.grad) / big).toFixed(0)}%"></span>${f4(p.grad)}</td>`
        + `<td>${f4(-s.lr * p.grad)}</td><td>${f4(p.after)}</td></tr>`).join('');
}

// ---- loss per step ----

function renderCurve(el, s, d, viz) {
    const svg = el.querySelector('svg');
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        svg.addEventListener('pointerdown', e => {
            if (readonly()) return;
            const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 560, span = +svg.dataset.span || 10;
            if (x < 46 || x > 548) return;
            stop(viz); viz.set({ steps: clamp(Math.round((x - 46) / 502 * span), 0, viz.state.steps), walk: null });
        });
    }
    const L = d.losses, span = Math.max(10, s.steps), W = 502, H = 96, X0 = 46, Y0 = 10, top = Math.max(...L, 1e-6);
    svg.dataset.span = span;
    const xOf = i => X0 + i / span * W, yOf = v => Y0 + H - v / top * H;
    svg.innerHTML = `<line class="bp-axis" x1="${X0}" y1="${Y0 + H}" x2="${X0 + W}" y2="${Y0 + H}"/><line class="bp-axis" x1="${X0}" y1="${Y0}" x2="${X0}" y2="${Y0 + H}"/>`
        + `<text x="${X0 - 4}" y="${Y0 + 4}" text-anchor="end">${top.toFixed(top < 0.01 ? 4 : 3)}</text><text x="${X0 - 4}" y="${Y0 + H}" text-anchor="end">0</text>`
        + `<text x="${X0}" y="${Y0 + H + 14}">0</text><text x="${X0 + W}" y="${Y0 + H + 14}" text-anchor="end">${span}</text><text x="${X0 + W / 2}" y="${Y0 + H + 14}" text-anchor="middle">training step</text>`
        + `<path class="bp-loss" d="${L.map((v, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join('')}"/>`
        + (L.length === 1 ? `<circle class="bp-dot" cx="${xOf(0)}" cy="${yOf(L[0])}" r="3"/>` : '')
        + `<line class="bp-now-line" x1="${xOf(s.steps)}" y1="${Y0}" x2="${xOf(s.steps)}" y2="${Y0 + H}"/>`;
    el.querySelector('figcaption').textContent = s.steps ? `L ${L[0].toFixed(5)} → ${L[s.steps].toFixed(5)} after ${s.steps} step${s.steps > 1 ? 's' : ''}` : 'Train to see the loss fall. Click the curve to go back to a step.';
}

// ---- the Chain rule tab ----

function renderChain(el, s, d) {
    const p = d.sel, rel = Math.abs(p.grad - p.numeric) / Math.max(1e-12, Math.abs(p.grad) + Math.abs(p.numeric));
    const fac = v => (v < 0 ? `(−${f4(-v)})` : f4(v)), dw = p.id[0] === 'b' ? '∂L/∂b' : '∂L/∂w';
    el.innerHTML = `<h4>${p.label}</h4>`
        + `<p class="bp-eq"><code>${dw} = ${p.chain.map(f => f.sym).join(' × ')}</code></p>`
        + '<table class="bp-table bp-factors"><thead><tr><th>Factor</th><th>Is</th><th>Value</th></tr></thead><tbody>'
        + p.chain.map(f => `<tr><td>${f.sym}</td><td>${f.what}<div class="bp-calc">${f.calc}</div></td><td>${f4(f.value)}</td></tr>`).join('')
        + `<tr class="bp-product"><td>Product</td><td>${p.chain.map(f => fac(f.value)).join(' × ')}</td><td>${f4(p.grad)}</td></tr></tbody></table>`
        + `<h5>Update, η = ${f4(s.lr)}</h5><p class="bp-eq"><code>${f4(p.value)} − ${f4(s.lr)} × ${fac(p.grad)} = ${f4(p.after)}</code></p>`
        + '<h5>Numerical check</h5><p class="formula-desc">Nudge this parameter by ±ε = 10⁻⁵ and measure the loss: the slope should match backprop.</p>'
        + `<table class="bp-table"><tbody><tr><td>Backprop</td><td>${p.grad.toExponential(6)}</td></tr><tr><td>Finite difference</td><td>${p.numeric.toExponential(6)}</td></tr>`
        + `<tr><td>Relative difference</td><td>${rel < 1e-12 ? '< 1e-12' : rel.toExponential(2)}</td></tr></tbody></table>`
        + (p.id[0] === 'w' && p.id[1] === 'h' && Math.abs(p.grad) < 1e-4 && s.activation !== 'relu'
            ? '<p class="bp-note">This gradient is tiny: the activation′ factor is near 0 because the hidden unit is saturated.</p>' : '')
        + (s.activation === 'relu' && p.chain.some(f => f.sym.startsWith('∂a') && f.value === 0)
            ? '<p class="bp-note">ReLU′ is 0 here (z ≤ 0): no gradient reaches this weight. The unit is off for this input.</p>' : '');
}

// ---- the page ----

const viz = defineViz({
    id: 'backpropagation',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, hover: null, slow: false },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#bp-badge', render: renderBadge },
        view: { el: '#bp-view', controls: [[{ type: 'segmented', key: 'view', label: '', options: [{ value: 'forward', label: 'Forward values' }, { value: 'gradient', label: 'Gradients' }],
            disabled: s => s.walk !== null, title: 'While walking through, the stage decides' }]] },
        net: { el: '#bp-net', figure: true, render: renderNet },
        walk: { el: '#bp-walk', render: renderWalk },
        play: { el: '#bp-play', render: renderPlay },
        settings: {
            el: '#bp-settings',
            controls: [
                [{ type: 'slider', key: 'x1', label: 'x₁', min: 0, max: 1, step: 0.01, format: v => v.toFixed(2), patch: v => ({ x1: v, ...fresh }) },
                 { type: 'slider', key: 'x2', label: 'x₂', min: 0, max: 1, step: 0.01, format: v => v.toFixed(2), patch: v => ({ x2: v, ...fresh }) }],
                [{ type: 'slider', key: 'target', label: 'Target t', min: 0, max: 1, step: 0.01, format: v => v.toFixed(2), patch: v => ({ target: v, ...fresh }) },
                 { type: 'slider', key: 'lr', label: 'Learning rate η', min: 0.001, max: 2, step: 0.001, format: v => v.toFixed(3), patch: v => ({ lr: v, ...fresh }) }],
                [{ type: 'select', key: 'preset', label: 'Starting weights', options: Object.entries(PRESETS).map(([value, x]) => ({ value, label: x.label })), patch: v => ({ preset: v, start: null, ...fresh }) },
                 { type: 'segmented', key: 'activation', label: 'Hidden activation', options: Object.entries(ACTIVATIONS).map(([value, x]) => ({ value, label: x.label })), patch: v => ({ activation: v, ...fresh }) }],
            ],
        },
        params: { el: '#bp-params', render: renderParams },
        curve: { el: '#bp-curve', render: renderCurve },
        chain: { el: '#bp-chain', render: renderChain },
    },
});

viz.on('change', (s, source) => { if (timer && source !== 'local') stop(viz); });
