/**
 * Feed-forward neural network visualizer, on the viz runtime (see VIZ_RUNTIME.md). The maths, the seeded runs and
 * the state are in neural-network-model.js.
 *
 * Parts: badge, tool, plot (figure), network, play, curve, settings (group: controls = play + settings), trace.
 * Playback and hover are local to each copy; the epoch, the picked point and the pinned unit travel in the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, ACTIVATIONS, MAX_EPOCHS, MAX_POINTS, MAX_CLASSES, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS,
         migrateState, normalizeState, derive, pointsOf, forward, input, argmax } from './neural-network-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const f3 = v => (v === null || v === undefined || !Number.isFinite(v) ? '–' : (Math.abs(v) < 0.0005 ? '0.000' : v.toFixed(3)));
const pct = v => (v === null || !Number.isFinite(v) ? '–' : (v * 100).toFixed(1) + '%');
const sub = n => String(n).split('').map(c => '₀₁₂₃₄₅₆₇₈₉'[+c]).join('');
const restart = { epoch: 0 };
const SPEEDS = [1, 2, 5, 10, 25];
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';

// ---- the activation grid: one forward pass per cell gives every unit's map; computed once per network ----

const GRID = 56;
const grids = new WeakMap();
function gridOf(net, activation) {
    let g = grids.get(net);
    if (g && g.activation === activation) return g;
    const L = net.W.length, cells = [];
    for (let r = 0; r < GRID; r++) for (let c = 0; c < GRID; c++) {
        const x = (c + 0.5) / GRID, y = 1 - (r + 0.5) / GRID;
        cells.push(forward(net, input(x, y), activation).a);
    }
    // the range of each unit over the square, for its colour scale
    const range = [];
    for (let l = 1; l <= L; l++) range[l] = net.W[l - 1].map((_, j) => {
        let lo = Infinity, hi = -Infinity;
        for (const a of cells) { const v = a[l][j]; if (v < lo) lo = v; if (v > hi) hi = v; }
        return [lo, hi];
    });
    g = { activation, cells, range, L };
    grids.set(net, g);
    return g;
}

/** A unit's value as a colour: blue above zero, red below, paler near zero (sigmoid and softmax: centred on ½). */
function unitColour(v, lo, hi, centre) {
    const span = Math.max(Math.abs(hi - centre), Math.abs(lo - centre), 1e-9), t = clamp((v - centre) / span, -1, 1);
    return t >= 0 ? col('blue', 0.06 + 0.7 * t) : col('red', 0.06 + 0.7 * -t);
}
const centreOf = (s, l, L) => (l === L || s.activation === 'sigmoid' ? 0.5 : 0);

/** Paint fill(i) for each grid cell into a GRID × GRID image, then draw it scaled (smoothly) into the box. */
const shade = document.createElement('canvas');
shade.width = shade.height = GRID;
function paintGrid(ctx, x, y, w, h, fill, step = 1) {
    const g = shade.getContext('2d'), n = GRID / step;
    g.clearRect(0, 0, GRID, GRID);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        const i = (r * step + (step >> 1)) * GRID + c * step + (step >> 1);
        g.fillStyle = fill(i); g.fillRect(c, r, 1, 1);
    }
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(shade, 0, 0, n, n, x, y, w, h); ctx.restore();
}

// ---- the plot ----

const plotGeom = { x: 0, y: 0, side: 1 };
function toData(canvas, e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - plotGeom.x) / plotGeom.side, y: 1 - (e.clientY - r.top - plotGeom.y) / plotGeom.side };
}
function nearestPoint(points, p, radius) {
    let best = null, bd = radius * radius;
    points.forEach(([x, y], i) => { const d = (x - p.x) ** 2 + (y - p.y) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
}

function bindPlot(canvas, viz) {
    const pr = () => 10 / plotGeom.side;   // pick radius: 10 px, in data units
    canvas.addEventListener('pointermove', e => {
        const p = toData(canvas, e), d = viz.derived();
        const inside = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
        viz.setUI({ hover: inside ? { x: p.x, y: p.y, point: nearestPoint(d.points, p, pr()) } : null });
    });
    canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    canvas.addEventListener('pointerdown', e => {
        if (readonly() || e.button !== 0) return;
        const p = toData(canvas, e), s = viz.state, d = viz.derived(), tool = viz.ui.tool;
        if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
        const hit = nearestPoint(d.points, p, pr());
        if (tool === 'inspect') return viz.set({ pick: hit === s.pick ? null : hit });
        stop(viz);
        const pts = d.points.map(q => q.slice());
        if (tool === 'delete') {
            if (hit === null) return;
            pts.splice(hit, 1);
            return viz.set({ dataset: 'custom', points: pts, pick: null, ...restart });
        }
        if (pts.length >= MAX_POINTS) return;
        const c = +tool.slice(3);
        pts.push([Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000, c]);
        viz.set({ dataset: 'custom', points: pts, pick: s.pick, ...restart });
    });
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!el.dataset.bound) { el.dataset.bound = '1'; bindPlot(canvas, viz); }
    const { ctx, width, height } = fitCanvas(canvas);
    const pad = 8, side = Math.max(10, Math.min(width, height) - 2 * pad);
    Object.assign(plotGeom, { x: (width - side) / 2, y: (height - side) / 2, side });
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(plotGeom.x, plotGeom.y, side, side);

    const g = gridOf(d.net, s.activation), L = g.L;
    const unit = viz.ui.hoverUnit || s.unit;
    if (unit) {
        const [l, j] = unit, [lo, hi] = g.range[l][j], ctr = centreOf(s, l, L);
        paintGrid(ctx, plotGeom.x, plotGeom.y, side, side, i => unitColour(g.cells[i][l][j], lo, hi, ctr));
    } else if (s.regions) {
        const k = d.k;
        paintGrid(ctx, plotGeom.x, plotGeom.y, side, side, i => {
            const p = g.cells[i][L], c = argmax(p), conf = (p[c] - 1 / k) / (1 - 1 / k);
            return col('class-' + c, 0.08 + 0.32 * clamp(conf, 0, 1));
        });
    }
    // frame and quarter lines
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let t = 1; t < 4; t++) {
        ctx.beginPath(); ctx.moveTo(plotGeom.x + side * t / 4, plotGeom.y); ctx.lineTo(plotGeom.x + side * t / 4, plotGeom.y + side);
        ctx.moveTo(plotGeom.x, plotGeom.y + side * t / 4); ctx.lineTo(plotGeom.x + side, plotGeom.y + side * t / 4); ctx.stroke();
    }
    ctx.strokeStyle = col('axis'); ctx.strokeRect(plotGeom.x + 0.5, plotGeom.y + 0.5, side - 1, side - 1);

    // points: filled when the network classifies them right, hollow when wrong
    const r = clamp(side / 110, 3, 6), hov = viz.ui.hover?.point ?? null;
    d.points.forEach(([x, y, c], i) => {
        const px = plotGeom.x + x * side, py = plotGeom.y + (1 - y) * side;
        const right = argmax(forward(d.net, input(x, y), s.activation).a[L]) === c;
        ctx.beginPath(); ctx.arc(px, py, i === hov ? r + 1.5 : r, 0, 2 * Math.PI);
        if (right) { ctx.fillStyle = col('class-' + c); ctx.fill(); ctx.strokeStyle = col('surface', 0.9); ctx.lineWidth = 1; ctx.stroke(); }
        else { ctx.fillStyle = col('surface'); ctx.fill(); ctx.strokeStyle = col('class-' + c); ctx.lineWidth = 2; ctx.stroke(); }
    });
    if (s.pick !== null && d.points[s.pick]) {
        const [x, y] = d.points[s.pick];
        ctx.beginPath(); ctx.arc(plotGeom.x + x * side, plotGeom.y + (1 - y) * side, r + 5, 0, 2 * Math.PI);
        ctx.strokeStyle = col('ink'); ctx.lineWidth = 2; ctx.stroke();
    }

    const status = el.querySelector('.nn-status'), hint = el.querySelector('.nn-hint');
    const h = viz.ui.hover;
    if (h) {
        const p = forward(d.net, input(h.x, h.y), s.activation).a[L];
        status.textContent = `(${h.x.toFixed(2)}, ${h.y.toFixed(2)}) → ` + p.map((v, c) => `P(${c}) ${v.toFixed(2)}`).join(' · ');
    } else status.textContent = unit ? unitName(unit, L) + ' over the input square' : `${d.points.length} points · ${d.k} classes`;
    hint.textContent = readonly() ? '' : viz.ui.tool === 'inspect' ? 'Click a point to follow it through the network'
        : viz.ui.tool === 'delete' ? 'Click a point to delete it' : `Click to add class ${viz.ui.tool.slice(3)}`;
    el.classList.toggle('nn-unit-shown', !!unit);
}

const unitName = ([l, j], L) => (l === L ? `Output ${j} (P(class ${j}))` : `Hidden layer ${l}, unit ${j + 1}`);

// ---- the network diagram ----

const netGeom = { units: [] };
function bindNet(canvas, viz) {
    const hit = e => {
        const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        return netGeom.units.find(u => Math.abs(x - u.x) <= u.half + 2 && Math.abs(y - u.y) <= u.half + 2) || null;
    };
    canvas.addEventListener('pointermove', e => { const u = hit(e); viz.setUI({ hoverUnit: u && u.l > 0 ? [u.l, u.j] : null }); canvas.style.cursor = u && u.l > 0 ? 'pointer' : ''; });
    canvas.addEventListener('pointerleave', () => viz.setUI({ hoverUnit: null }));
    canvas.addEventListener('pointerdown', e => {
        if (readonly()) return;
        const u = hit(e); if (!u || u.l === 0) return;
        const same = viz.state.unit && viz.state.unit[0] === u.l && viz.state.unit[1] === u.j;
        viz.set({ unit: same ? null : [u.l, u.j] });
    });
}

function renderNetwork(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!el.dataset.bound) { el.dataset.bound = '1'; bindNet(canvas, viz); }
    const { ctx, width, height } = fitCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const sizes = d.sizes, L = sizes.length - 1, g = gridOf(d.net, s.activation);
    const most = Math.max(...sizes), top = 20, bottom = 26;
    const gapY = (height - top - bottom) / most, half = clamp(Math.min(gapY * 0.38, width / (L + 1) * 0.16), 7, 26);
    const xs = sizes.map((_, l) => 34 + l * (width - 68) / L);
    const pos = sizes.map((n, l) => Array.from({ length: n }, (_, j) => ({ x: xs[l], y: top + (height - top - bottom) / 2 + (j - (n - 1) / 2) * gapY, l, j, half })));
    netGeom.units = pos.flat();

    // edges: blue for a positive weight, red for a negative one; width and strength by size
    let wmax = 1e-9; d.net.W.forEach(Lw => Lw.forEach(row => row.forEach(w => { wmax = Math.max(wmax, Math.abs(w)); })));
    const focus = viz.ui.hoverUnit || s.unit;
    for (let l = 0; l < L; l++) d.net.W[l].forEach((row, j) => row.forEach((w, i) => {
        const a = pos[l][i], b = pos[l + 1][j], t = Math.abs(w) / wmax;
        const lit = !focus || (focus[0] === l + 1 && focus[1] === j) || (focus[0] === l && focus[1] === i);
        ctx.strokeStyle = col(w >= 0 ? 'blue' : 'red', (lit ? 0.15 + 0.7 * t : 0.06));
        ctx.lineWidth = 0.6 + 3.2 * t;
        ctx.beginPath(); ctx.moveTo(a.x + half, a.y); ctx.lineTo(b.x - half, b.y); ctx.stroke();
    }));

    // units: inputs as labelled circles; hidden and output units as small maps of their value over the input square
    const tr = d.trace, fs = clamp(half * 0.75, 9, 12);
    ctx.font = `${fs}px ${mono()}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    pos.forEach((layer, l) => layer.forEach(u => {
        if (l === 0) {
            ctx.beginPath(); ctx.arc(u.x, u.y, half, 0, 2 * Math.PI); ctx.fillStyle = col('sunken'); ctx.fill();
            ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.stroke();
            ctx.fillStyle = col('ink'); ctx.fillText('x' + sub(u.j + 1), u.x, u.y);
        } else {
            const [lo, hi] = g.range[l][u.j], ctr = centreOf(s, l, L);
            ctx.fillStyle = col('surface'); ctx.fillRect(u.x - half, u.y - half, 2 * half, 2 * half);
            paintGrid(ctx, u.x - half, u.y - half, 2 * half, 2 * half, i => unitColour(g.cells[i][l][u.j], lo, hi, ctr), 4);
            const pinned = s.unit && s.unit[0] === l && s.unit[1] === u.j, hov = focus && focus[0] === l && focus[1] === u.j;
            ctx.strokeStyle = l === L ? col('class-' + u.j) : col(pinned || hov ? 'ink' : 'axis');
            ctx.lineWidth = pinned ? 3 : l === L || hov ? 2 : 1;
            ctx.strokeRect(u.x - half, u.y - half, 2 * half, 2 * half);
        }
        if (tr) {   // the picked point's value at this unit
            const v = tr.a[l][u.j];
            ctx.fillStyle = col('ink'); ctx.font = `${Math.max(9, fs - 1)}px ${mono()}`;
            ctx.fillText(l === L ? v.toFixed(2) : f3(v), u.x + (l === L ? half + 20 : 0), l === L ? u.y : u.y + half + 8);
        }
    }));
    // layer captions
    ctx.fillStyle = col('muted'); ctx.font = '11px sans-serif'; ctx.textBaseline = 'alphabetic';
    xs.forEach((x, l) => ctx.fillText(l === 0 ? 'input' : l === L ? 'softmax' : `hidden ${l}`, x, height - 6));
    el.querySelector('.nn-net-caption').textContent = focus ? `${unitName(focus, L)}: blue above ${centreOf(s, focus[0], L) ? '½' : '0'}, red below. The plot shows it.`
        : 'Each square shows what that unit computes over the input square. Hover or click one to see it on the plot.';
}

// ---- playback: several epochs per frame, local to this copy ----

let raf = 0;
function stop(viz) { cancelAnimationFrame(raf); raf = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (raf) return stop(viz);
    if (!viz.derived().points.length) return;
    if (viz.state.epoch >= MAX_EPOCHS) viz.set({ epoch: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        const e = Math.min(MAX_EPOCHS, viz.state.epoch + viz.ui.speed);
        viz.set({ epoch: e });
        if (e >= MAX_EPOCHS || viz.derived().diverged) return stop(viz);
        raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
}

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="nn-play"><div class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="back" title="One epoch back"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="step" title="Train one epoch"><i class="fa fa-step-forward"></i> Epoch</button>'
            + '<button type="button" class="btn btn-default" data-act="reset" title="Back to the starting weights; the data stay"><i class="fa fa-undo"></i> Reset</button></div>'
            + '<span class="nn-speed" role="group" aria-label="Epochs per frame"><span>Speed</span><button type="button" class="btn btn-default btn-sm" data-act="slower" aria-label="Slower">−</button><output></output><button type="button" class="btn btn-default btn-sm" data-act="faster" aria-label="Faster">+</button></span></div>'
            + `<label class="nn-epoch"><span>Epoch</span><input type="range" min="0" max="${MAX_EPOCHS}" step="1"><output></output></label>`;
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            if (a === 'play') return play(viz);
            if (a === 'slower' || a === 'faster') { const i = SPEEDS.indexOf(viz.ui.speed); return viz.setUI({ speed: SPEEDS[clamp(i + (a === 'faster' ? 1 : -1), 0, SPEEDS.length - 1)] }); }
            stop(viz);
            const e0 = viz.state.epoch;
            viz.set({ epoch: a === 'back' ? Math.max(0, e0 - 1) : a === 'step' ? Math.min(MAX_EPOCHS, e0 + 1) : 0 });
        });
        el.querySelector('input').addEventListener('input', e => {
            if (readonly()) { e.target.value = viz.state.epoch; return; }
            stop(viz); viz.set({ epoch: +e.target.value });
        });
    }
    const ui = viz.ui, pb = el.querySelector('[data-act="play"]');
    pb.innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Train';
    pb.disabled = !d.points.length;
    el.querySelector('[data-act="back"]').disabled = ui.playing || s.epoch === 0;
    el.querySelector('[data-act="step"]').disabled = ui.playing || s.epoch >= MAX_EPOCHS || !d.points.length;
    el.querySelector('.nn-speed output').textContent = ui.speed + '×';
    const range = el.querySelector('input');
    if (+range.value !== s.epoch) range.value = s.epoch;
    el.querySelector('.nn-epoch output').textContent = s.epoch;
}

function renderBadge(el, s, d) {
    el.textContent = d.diverged ? `Epoch ${s.epoch} · diverged` : `Epoch ${s.epoch} · loss ${f3(d.ev.loss)} · ${pct(d.ev.acc)}`;
}

// ---- loss and accuracy per epoch ----

function renderCurve(el, s, d, viz) {
    const svg = el.querySelector('svg');
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        svg.addEventListener('pointerdown', e => {
            if (readonly()) return;
            const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 560;
            const span = +svg.dataset.span || 1;
            if (x < 40 || x > 548) return;
            stop(viz); viz.set({ epoch: clamp(Math.round((x - 40) / 508 * span), 0, Math.min(MAX_EPOCHS, viz.state.epoch)) });
        });
    }
    const h = d.history, span = Math.max(10, s.epoch), W = 508, H = 104, X0 = 40, Y0 = 12;
    svg.dataset.span = span;
    const lmax = Math.max(0.1, ...h.map(v => (Number.isFinite(v.loss) ? v.loss : 0)));
    const xOf = e => X0 + e / span * W, yL = v => Y0 + H - clamp(v / lmax, 0, 1) * H, yA = v => Y0 + H - v * H;
    const path = (f, key) => h.map((v, e) => (Number.isFinite(v[key]) ? `${e && Number.isFinite(h[e - 1][key]) ? 'L' : 'M'}${xOf(e).toFixed(1)},${f(v[key]).toFixed(1)}` : '')).join('');
    svg.innerHTML = `<line class="nn-axis" x1="${X0}" y1="${Y0 + H}" x2="${X0 + W}" y2="${Y0 + H}"/>`
        + `<line class="nn-axis" x1="${X0}" y1="${Y0}" x2="${X0}" y2="${Y0 + H}"/>`
        + `<text x="${X0 - 4}" y="${Y0 + 4}" text-anchor="end">${lmax.toFixed(2)}</text><text x="${X0 - 4}" y="${Y0 + H}" text-anchor="end">0</text>`
        + `<text x="${X0 + W}" y="${Y0 + H + 14}" text-anchor="end">${span}</text><text x="${X0}" y="${Y0 + H + 14}">0</text>`
        + `<text x="${X0 + W / 2}" y="${Y0 + H + 14}" text-anchor="middle">epoch</text>`
        + `<path class="nn-acc-line" d="${path(yA, 'acc')}"/><path class="nn-loss-line" d="${path(yL, 'loss')}"/>`
        + `<line class="nn-now" x1="${xOf(s.epoch)}" y1="${Y0}" x2="${xOf(s.epoch)}" y2="${Y0 + H}"/>`;
    el.querySelector('figcaption').innerHTML = `<span><i class="nn-key nn-key-loss"></i>Loss (mean cross-entropy)</span><span><i class="nn-key nn-key-acc"></i>Accuracy (0–100%)</span>`
        + (d.diverged ? '<span class="nn-warn">The loss became infinite: the learning rate is too large for this network.</span>' : '');
}

// ---- the tool picker ----

function renderTool(el, s, d, viz) {
    const k = s.dataset === 'custom' ? Math.min(MAX_CLASSES, d.k + 1) : d.k;
    const opts = [['inspect', 'Inspect'], ...Array.from({ length: k }, (_, c) => ['add' + c, `Add class ${c}`]), ['delete', 'Delete']];
    if (!opts.some(o => o[0] === viz.ui.tool)) viz.setUI({ tool: 'inspect' });
    const key = opts.map(o => o[0]).join();
    if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = '<div class="btn-group btn-group-sm nn-tools" role="radiogroup" aria-label="Canvas tool">'
            + opts.map(([v, label]) => `<button type="button" class="btn btn-default" data-tool="${v}" role="radio">`
                + (v.startsWith('add') ? `<i class="nn-dot" style="background:var(--viz-class-${v.slice(3)})"></i>` : '') + label + '</button>').join('') + '</div>';
        el.querySelector('.nn-tools').addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) viz.setUI({ tool: b.dataset.tool }); });
    }
    el.querySelectorAll('[data-tool]').forEach(b => { const on = b.dataset.tool === viz.ui.tool; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
}

// ---- the Trace tab: the picked point, layer by layer ----

function renderTrace(el, s, d) {
    if (!d.trace) { el.innerHTML = '<p class="nn-empty">With the Inspect tool, click a point on the plot to follow it through the network.</p>'; return; }
    const [x, y, c] = d.points[s.pick], { z, a } = d.trace, L = d.sizes.length - 1, act = ACTIVATIONS[s.activation];
    const p = a[L], loss = -Math.log(Math.max(p[c], 1e-12));
    let html = `<p>Point ${s.pick + 1}: (${x.toFixed(3)}, ${y.toFixed(3)}), class ${c}. It enters centred: x = (${f3(a[0][0])}, ${f3(a[0][1])}).</p>`;
    for (let l = 1; l <= L; l++) {
        html += `<h5>${l === L ? 'Output: z, then softmax' : `Hidden layer ${l}: z = Wa + b, then ${act.label}`}</h5><table class="nn-table"><thead><tr><th></th><th>z</th><th>${l === L ? 'P(class)' : 'a = f(z)'}</th></tr></thead><tbody>`
            + z[l].map((v, j) => `<tr${l === L && j === c ? ' class="nn-true"' : ''}><td>${l === L ? 'class ' + j : 'unit ' + (j + 1)}</td><td>${f3(v)}</td><td>${f3(a[l][j])}</td></tr>`).join('') + '</tbody></table>';
    }
    const u = s.unit;
    if (u) {
        const W = d.net.W[u[0] - 1][u[1]], b = d.net.b[u[0] - 1][u[1]], prev = a[u[0] - 1];
        html += `<h5>${unitName(u, L)}, worked</h5><p class="nn-work"><code>z = ${W.map((w, i) => `${f3(w)}×${f3(prev[i])}`).join(' + ')} + ${f3(b)} = ${f3(z[u[0]][u[1]])}</code></p>`;
    }
    html += `<p>Predicted class ${argmax(p)} (${p[argmax(p)].toFixed(3)}); ${argmax(p) === c ? 'right' : 'wrong'}. Its loss: −ln P(class ${c}) = −ln ${p[c].toFixed(3)} = <strong>${f3(loss)}</strong>.</p>`;
    el.innerHTML = html;
}

// ---- the page ----

const viz = defineViz({
    id: 'neural-network',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { tool: 'inspect', playing: false, speed: 2, hover: null, hoverUnit: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#nn-badge', render: renderBadge },
        tool: { el: '#nn-tool', render: renderTool },
        plot: { el: '#nn-plot', figure: true, render: renderPlot },
        network: { el: '#nn-network', render: renderNetwork },
        play: { el: '#nn-play', render: renderPlay },
        curve: { el: '#nn-curve', render: renderCurve },
        settings: {
            el: '#nn-settings',
            controls: [
                [{ type: 'select', key: 'dataset', label: 'Data', options: Object.entries(DATASETS).map(([value, x]) => ({ value, label: x.label })),
                   patch: v => ({ dataset: v, points: v === 'custom' ? [] : null, pick: null, unit: null, ...restart }) },
                 { type: 'button', label: 'New sample', icon: 'fa-random', hidden: s => s.dataset === 'custom',
                   onClick: v => { stop(v); v.set(s => ({ seed: s.seed + 1, pick: null, ...restart })); } }],
                [{ type: 'stepper', key: 'n', label: 'Points', min: 20, max: MAX_POINTS, step: 20, hidden: s => s.dataset === 'custom', patch: v => ({ n: v, pick: null, ...restart }) }],
                [{ type: 'segmented', key: 'activation', label: 'Activation', options: Object.entries(ACTIVATIONS).map(([value, x]) => ({ value, label: x.label })), patch: v => ({ activation: v, ...restart }) }],
                [{ type: 'stepper', key: 'layers', label: 'Hidden layers', min: 1, max: 3, patch: v => ({ layers: v, unit: null, ...restart }) },
                 { type: 'stepper', key: 'neurons', label: 'Units per layer', min: 2, max: 8, patch: v => ({ neurons: v, unit: null, ...restart }) }],
                [{ type: 'slider', key: 'lr', label: 'Learning rate η', min: 0.001, max: 1, step: 0.001, format: v => v.toFixed(3), patch: v => ({ lr: v, ...restart }) }],
                [{ type: 'toggle', key: 'regions', label: 'Shade the predicted class' }],
            ],
        },
        trace: { el: '#nn-trace', render: renderTrace },
    },
});

viz.on('change', (s, source) => { if (raf && source !== 'local') stop(viz); });
