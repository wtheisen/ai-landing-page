/**
 * Logistic regression visualizer, on the shared runtime (static/js/lib/viz-runtime.js). The maths, the training run
 * and the state are in logistic-regression-model.js. Parts: tools, camera, plot, weights, sigmoid, train, play,
 * progress, math. The 3D views and their camera are ported from the old page; the camera is in the state, so a
 * mirror looks from the same place, and each copy animates a preset's turn itself.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { sigmoid, score, pointLoss, boundaryHits, DATASETS, VIEWS, CAMERAS, W_MAX, MAX_POINTS,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState, pointsOf, cameraFor, derive, project as projectScene, blendCamera } from './logistic-regression-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = v => (Math.abs(v) > 0 && Math.abs(v) < 0.0005 ? v.toExponential(1) : v.toFixed(3));
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const colors = () => ({
    class0: col('class-0'), class1: col('class-1'), boundary: col('ink-soft'), bg: col('canvas'), muted: col('muted'),
    border: col('grid'), sig: col('red'), marker: col('gold-strong'), bias: col('green'), font: getComputedStyle(document.body).fontFamily,
});
/** Start a new run from these weights: what editing the weights means. */
const restartFrom = w => ({ w1: Math.round(w[0] * 1e4) / 1e4, w2: Math.round(w[1] * 1e4) / 1e4, b: Math.round(w[2] * 1e4) / 1e4, iter: 0 });

// ---- training playback: local to the copy that runs it; the steps travel through the state ----

let timer = 0, ticking = false;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (timer) return stop(viz);
    if (viz.derived().points.length < 2) return;
    if (viz.state.iter >= viz.state.limit) viz.set({ iter: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        const s = viz.state;
        if (s.iter >= s.limit) return stop(viz);
        ticking = true; viz.set({ iter: s.iter + 1 }); ticking = false;
        timer = setTimeout(tick, Math.max(5, 1050 - viz.ui.speed * 100));
    };
    tick();
}

// ---- the camera: local animation toward the state's camera ----

const cam = { shown: null, from: null, to: null, t0: 0, raf: 0 };
function cameraOf(s) { return { yaw: s.yaw, pitch: s.pitch, zoom: s.zoom, panX: s.pan[0], panY: s.pan[1], tint: CAMERAS[s.camera] ? CAMERAS[s.camera].tint : 0 }; }
function shownCamera(s, redraw) {
    const target = cameraOf(s);
    if (!cam.to) cam.shown = cam.to = target;
    const changed = Object.keys(target).some(k => target[k] !== cam.to[k]);
    if (changed) {
        const dy = Math.atan2(Math.sin(target.yaw - cam.shown.yaw), Math.cos(target.yaw - cam.shown.yaw));
        const far = Math.abs(dy) + Math.abs(target.pitch - cam.shown.pitch) > 0.15;
        cam.from = cam.shown; cam.to = target; cam.t0 = far && !reduced() ? performance.now() : 0;
    }
    if (!cam.t0) { cam.shown = cam.to; return cam.shown; }
    const t = clamp((performance.now() - cam.t0) / 650, 0, 1), e = t * t * (3 - 2 * t);
    const out = blendCamera(cam.from, cam.to, e);
    cam.shown = out;
    cancelAnimationFrame(cam.raf);
    if (t < 1) cam.raf = requestAnimationFrame(redraw); else cam.t0 = 0;
    return out;
}

// ---- the plot ----

const plotInfo = { screen: [], handles: [], W: 0, H: 0, k: 1, cam: null };

function drawPoint(ctx, q, p, i, s, w, c) {
    const correct = Number(sigmoid(score(w, p[0], p[1])) >= 0.5) === p[2], color = p[2] ? c.class1 : c.class0;
    ctx.beginPath(); ctx.arc(q.x, q.y, i === s.sel ? 5.5 : 4.2, 0, 2 * Math.PI);
    ctx.fillStyle = correct ? color : c.bg; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.stroke();
    if (i === s.sel) { ctx.beginPath(); ctx.arc(q.x, q.y, 9.5, 0, 2 * Math.PI); ctx.strokeStyle = c.marker; ctx.lineWidth = 2; ctx.stroke(); }
}

/** The class-0 → background → class-1 ramp as 256 RGB triples, for the probability shading. */
function ramp(c) {
    const cv = ramp.cv || (ramp.cv = document.createElement('canvas')); cv.width = 256; cv.height = 1;
    const g = cv.getContext('2d'), grad = g.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, c.class0); grad.addColorStop(0.5, c.bg); grad.addColorStop(1, c.class1);
    g.fillStyle = grad; g.fillRect(0, 0, 256, 1);
    return g.getImageData(0, 0, 256, 1).data;
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const c = colors(), w = d.w, pts = d.points;
    Object.assign(plotInfo, { screen: [], handles: [], W, H, k: Math.min(W / 560, H / 400) });
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    if (s.view === '2d') render2d(ctx, s, d, c, W, H);
    else renderSurface(ctx, s, d, c, W, H, shownCamera(s, () => renderPlot(el, viz.state, viz.derived(), viz)));

    const p = pts[s.sel];
    el.querySelector('.lr-readout').textContent = p
        ? `Point ${s.sel + 1}: x = [${num(p[0])}, ${num(p[1])}], y = ${p[2]}, z = ${num(score(w, p[0], p[1]))} → p = ${num(sigmoid(score(w, p[0], p[1])))}`
        : 'No points: choose a dataset, or add points in 2D.';
    el.querySelector('.lr-hint').textContent = s.view === '2d'
        ? 'Tap a point to follow it. Add and Delete edit the data. Hollow points are misclassified.'
        : s.view === 'score' ? 'Drag a coloured handle to change a weight. Drag elsewhere to turn the view; Shift-drag to pan; scroll to zoom.'
        : 'Drag to turn the view; Shift-drag to pan; scroll to zoom. The boundary is where the surface crosses p = 0.5.';
}

function render2d(ctx, s, d, c, W, H) {
    const PAD = 10 * plotInfo.k, w = d.w;
    const P = (x, y) => ({ x: PAD + x * (W - 2 * PAD), y: PAD + (1 - y) * (H - 2 * PAD) });
    if (s.shading) {
        const G = 80, pal = ramp(c), off = render2d.off || (render2d.off = document.createElement('canvas'));
        off.width = off.height = G;
        const o = off.getContext('2d'), img = o.createImageData(G, G);
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
            const k = Math.round(sigmoid(score(w, (i + 0.5) / G, 1 - (j + 0.5) / G)) * 255) * 4, at = (j * G + i) * 4;
            img.data[at] = pal[k]; img.data[at + 1] = pal[k + 1]; img.data[at + 2] = pal[k + 2]; img.data[at + 3] = 90;
        }
        o.putImageData(img, 0, 0);
        ctx.drawImage(off, PAD, PAD, W - 2 * PAD, H - 2 * PAD);
    }
    ctx.strokeStyle = c.border; ctx.lineWidth = 1; ctx.strokeRect(PAD, PAD, W - 2 * PAD, H - 2 * PAD);
    if (s.boundary) {
        const hits = boundaryHits(w);
        if (hits.length >= 2) {
            const a = P(...hits[0]), b = P(...hits[1]);
            ctx.strokeStyle = c.boundary; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
    }
    d.points.forEach((p, i) => { const q = P(p[0], p[1]); plotInfo.screen.push({ ...q, index: i }); drawPoint(ctx, q, p, i, s, w, c); });
    plotInfo.to2d = (x, y) => ({ x: (x - PAD) / (W - 2 * PAD), y: 1 - (y - PAD) / (H - 2 * PAD) });
}

function renderSurface(ctx, s, d, c, W, H, camera) {
    const w = d.w, probability = s.view === 'probability', extent = s.extent, k = plotInfo.k;
    const z = (x, y) => score(w, x, y), value = (x, y) => (probability ? sigmoid(z(x, y)) : z(x, y));
    const cx = W / 2 + camera.panX * W, cy = H / 2 + camera.panY * H;
    plotInfo.cam = { camera, cx, cy };
    const project = (x, y, v) => { const p = projectScene(x, y, v, camera, probability, extent); return { x: cx + p.x * k, y: cy + p.y * k, depth: p.depth }; };
    const line = (a, b, color, width = 1, dash = []) => { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore(); };
    const labels = [], fs = Math.max(11, Math.round(12 * k));
    const label = (text, p, color) => {
        ctx.font = `${fs}px ${c.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        const width = ctx.measureText(text).width, x = clamp(p.x + 10, 8, W - width - 8);
        let y = clamp(p.y - 12, 42, H - 12);
        for (let attempt = 0; attempt < 12; attempt++) {
            if (!labels.some(r => x < r.x + r.width + 5 && x + width + 5 > r.x && Math.abs(y - r.y) < fs + 4)) break;
            y = 42 + ((y - 42 + fs + 6) % (H - 54));
        }
        labels.push({ x, y, width });
        if (Math.abs(y - p.y) > 24) line(p, { x: x - 3, y: y - 4 }, color, 0.8, [2, 3]);
        ctx.save(); ctx.globalAlpha = 0.88; ctx.fillStyle = c.bg; ctx.fillRect(x - 2, y - fs, width + 4, fs + 3); ctx.restore();
        ctx.fillStyle = color; ctx.fillText(text, x, y);
    };
    const floor = probability ? 0.5 : 0;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();

    // side view: tint each half of the screen by the class its ground maps to
    if (camera.tint > 0 && Math.abs(Math.sin(camera.pitch)) > 0.001) {
        const screenScore = p => {
            const horizontal = (p.x - cx) / (180 * k * camera.zoom), depth = -(p.y - cy) / (150 * k * camera.zoom * Math.sin(camera.pitch));
            return z(0.5 + (horizontal * Math.cos(camera.yaw) + depth * Math.sin(camera.yaw)) / 1.7, 0.5 + (-horizontal * Math.sin(camera.yaw) + depth * Math.cos(camera.yaw)) / 1.7);
        };
        const corners = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
        for (const cls of [0, 1]) {
            const poly = [], sign = cls ? 1 : -1;
            corners.forEach((a, i) => {
                const b = corners[(i + 1) % 4], sa = screenScore(a) * sign, sb = screenScore(b) * sign;
                if (cls ? sa >= 0 : sa > 0) poly.push(a);
                if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); poly.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }); }
            });
            if (poly.length < 3) continue;
            ctx.save(); ctx.globalAlpha = 0.085 * camera.tint; ctx.fillStyle = cls ? c.class1 : c.class0;
            ctx.beginPath(); poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); ctx.restore();
        }
    }
    // the ground grid, reaching the screen's edges however the view is turned
    const reach = (Math.hypot(W, H) + Math.hypot(camera.panX * W, camera.panY * H)) / (150 * k * camera.zoom * Math.max(0.02, Math.abs(Math.sin(camera.pitch))));
    const lo = 0.5 - reach, hi = 0.5 + reach;
    const elevation = Math.max(Math.sin(Math.PI * 5 / 180), Math.abs(Math.sin(camera.pitch)));
    const gridStep = 0.1 / camera.zoom * Math.sqrt(Math.sin(0.55) / elevation);
    ctx.save(); ctx.globalAlpha = 0.55;
    for (let i = Math.ceil(lo / gridStep) * gridStep; i <= hi; i += gridStep) { line(project(i, lo, floor), project(i, hi, floor), c.border); line(project(lo, i, floor), project(hi, i, floor), c.border); }
    ctx.restore();

    if (s.shading) {
        // strips along the weights: σ is constant along each, so no crosswise facets; composited once, so no seams
        const off = renderSurface.off || (renderSurface.off = document.createElement('canvas'));
        if (off.width !== ctx.canvas.width || off.height !== ctx.canvas.height) { off.width = ctx.canvas.width; off.height = ctx.canvas.height; }
        const o = off.getContext('2d'), sx = ctx.canvas.width / W;
        o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, off.width, off.height); o.setTransform(sx, 0, 0, sx, 0, 0);
        const pal = ramp(c), mag = Math.hypot(w[0], w[1]), dir = mag > 1e-8 ? [w[0] / mag, w[1] / mag] : [1, 0], tr = [-dir[1], dir[0]], half = 0.7;
        const square = [[-reach, -half], [reach, -half], [reach, half], [-reach, half]].map(([al, ac]) => ({ x: 0.5 + dir[0] * al + tr[0] * ac, y: 0.5 + dir[1] * al + tr[1] * ac }));
        const zs = square.map(p => z(p.x, p.y)), low = Math.min(...zs), high = Math.max(...zs);
        const clip = (poly, thr, sign) => {
            const out = [];
            poly.forEach((a, i) => {
                const b = poly[(i + 1) % poly.length], sa = (z(a.x, a.y) - thr) * sign, sb = (z(b.x, b.y) - thr) * sign;
                if (sa >= 0) out.push(a);
                if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }); }
            });
            return out;
        };
        const N = 720, sample = t => Math.sinh(Math.asinh(low) + (Math.asinh(high) - Math.asinh(low)) * t);
        const cells = [];
        for (let i = 0; i < (high === low ? 1 : N); i++) {
            const a = i === 0 ? low : sample(i / N), b = i === N - 1 ? high : sample((i + 1) / N);
            const poly = high === low ? square : clip(clip(square, a, 1), b, -1);
            if (poly.length < 3) continue;
            const v = poly.map(p => project(p.x, p.y, value(p.x, p.y)));
            cells.push({ v, prob: sigmoid((a + b) / 2), depth: v.reduce((t, q) => t + q.depth, 0) / v.length });
        }
        cells.sort((a, b) => b.depth - a.depth).forEach(cell => {
            o.beginPath(); cell.v.forEach((q, i) => (i ? o.lineTo(q.x, q.y) : o.moveTo(q.x, q.y))); o.closePath();
            const at = Math.round(cell.prob * 255) * 4;
            o.fillStyle = `rgb(${pal[at]},${pal[at + 1]},${pal[at + 2]})`; o.fill();
            o.strokeStyle = o.fillStyle; o.lineWidth = 1.5; o.stroke();
        });
        ctx.save(); ctx.globalAlpha = 0.55; ctx.drawImage(off, 0, 0, W, H); ctx.restore();
    }
    const mag = Math.hypot(w[0], w[1]);
    if (s.boundary && mag > 1e-8) {
        const nx = w[0] / mag, ny = w[1] / mag, offset = z(0.5, 0.5) / mag, x = 0.5 - nx * offset, y = 0.5 - ny * offset;
        line(project(x - ny * reach * 2, y + nx * reach * 2, floor), project(x + ny * reach * 2, y - nx * reach * 2, floor), c.boundary, 2.5);
    }
    // axes from the back corner the last preset chose
    const [ax, ay] = s.corner;
    line(project(lo, ay, floor), project(hi, ay, floor), c.muted, 1.5);
    line(project(ax, lo, floor), project(ax, hi, floor), c.muted, 1.5);
    label('x₁', project(ax ? -0.05 : 1.05, ay, floor), c.muted);
    label('x₂', project(ax, ay ? -0.05 : 1.05, floor), c.muted);
    line(project(ax, ay, probability ? 0 : -extent), project(ax, ay, probability ? 1 : extent), c.muted, 1.5);
    for (const v of probability ? [1, 0.5, 0] : [extent, 0, -extent]) label(`${probability ? 'p' : 'z'} = ${num(v)}`, project(ax, ay, v), c.muted);

    d.points.map((p, i) => ({ p, i, q: project(p[0], p[1], value(p[0], p[1])) })).sort((a, b) => b.q.depth - a.q.depth).forEach(({ p, i, q }) => {
        plotInfo.screen.push({ ...q, index: i });
        if (i === s.sel) {
            if (s.construction) {
                const ground = project(p[0], p[1], floor);
                line(ground, q, c.marker, 2, [4, 3]);
                ctx.beginPath(); ctx.arc(ground.x, ground.y, 5, 0, 2 * Math.PI); ctx.fillStyle = c.bg; ctx.fill(); ctx.strokeStyle = c.marker; ctx.lineWidth = 2; ctx.stroke();
                line(project(ax, p[1], floor), ground, c.class0, 1.5, [3, 3]);
                line(project(p[0], ay, floor), ground, c.class1, 1.5, [3, 3]);
                label(`x₁ = ${num(p[0])}`, project(p[0], ay, floor), c.class0);
                label(`x₂ = ${num(p[1])}`, project(ax, p[1], floor), c.class1);
                if (!probability) {
                    // the score built up in three pieces: w₀, then + w₁x₁, then + w₂x₂
                    const levels = [0, w[2], w[2] + w[0] * p[0], z(p[0], p[1])];
                    const names = [`w₀ = ${num(w[2])}`, `w₁x₁ = ${num(w[0] * p[0])}`, `w₂x₂ = ${num(w[1] * p[1])}`];
                    levels.slice(1).forEach((v, j) => {
                        const a = project(p[0], p[1], levels[j]), b = project(p[0], p[1], v), color = [c.bias, c.class0, c.class1][j];
                        const o = 12 * j, aa = { x: a.x + o, y: a.y }, bb = { x: b.x + o, y: b.y };
                        line(a, aa, color, 1, [2, 3]); line(aa, bb, color, 3); line(bb, b, color, 1, [2, 3]);
                        label(names[j], { x: bb.x + 8, y: (a.y + b.y) / 2 }, color);
                    });
                }
            }
            label(`${probability ? 'p' : 'z'} = ${num(value(p[0], p[1]))}`, q, c.boundary);
        }
        drawPoint(ctx, q, p, i, s, w, c);
    });
    if (!probability) {
        // handles: drag along each to change w₁, w₂ or w₀
        [[0.8, 0, z(0.8, 0)], [0, 0.8, z(0, 0.8)], [0, 0, w[2]]].forEach((a, i) => {
            const p = project(...a), q = project(a[0], a[1], a[2] + (i === 2 ? 1 : 0.8)), color = [c.class0, c.class1, c.bias][i];
            line(project(0, 0, i === 2 ? 0 : w[2]), p, color, 2.5);
            ctx.beginPath(); ctx.arc(p.x, p.y, 6.5, 0, 2 * Math.PI); ctx.fillStyle = c.bg; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke();
            label(['w₁', 'w₂', 'w₀'][i], p, color);
            plotInfo.handles.push({ i, p, dx: q.x - p.x, dy: q.y - p.y });
        });
    }
    ctx.restore();
    ctx.fillStyle = c.bg; ctx.globalAlpha = 0.9; ctx.fillRect(0, 0, W, 26); ctx.globalAlpha = 1;
    ctx.fillStyle = c.muted; ctx.font = `${Math.max(11, Math.round(12 * k))}px ${c.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(probability ? 'p = σ(z); the boundary is the level p = 0.5' : `z = w₀ + w₁x₁ + w₂x₂, drawn on a fixed scale of ±${num(extent)}`, 12, 18);
}

function bindPlot(viz) {
    const canvas = document.querySelector('#lr-plot canvas');
    const pos = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    let drag = null;
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        stop(viz);
        const p = pos(e), s = viz.state;
        const handle = s.view === 'score' ? plotInfo.handles.find(h => Math.hypot(h.p.x - p.x, h.p.y - p.y) < 14) : null;
        drag = { p, s, w: viz.derived().w.slice(), handle, pan: e.shiftKey, moved: false };
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
        if (!drag) return;
        const p = pos(e), dx = p.x - drag.p.x, dy = p.y - drag.p.y;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        drag.moved = true;
        const s0 = drag.s;
        if (drag.handle) {
            const h = drag.handle, n = h.dx * h.dx + h.dy * h.dy;
            if (n < 0.01) return;
            const w = drag.w.slice();
            w[h.i] = clamp(drag.w[h.i] + (dx * h.dx + dy * h.dy) / n, -W_MAX, W_MAX);
            viz.set(restartFrom(w));
        } else if (s0.view !== '2d') {
            if (drag.pan) viz.set({ pan: [s0.pan[0] + dx / plotInfo.W, s0.pan[1] + dy / plotInfo.H] });
            else if (s0.camera === 'top' || s0.camera === 'side') viz.set({ yaw: s0.yaw + dx * 0.008 });
            else viz.set({ yaw: s0.yaw + dx * 0.008, pitch: clamp(s0.pitch + dy * 0.008, -1.4, 1.4), camera: 'free' });
        }
    });
    const release = e => {
        if (!drag) return;
        const d = drag; drag = null;
        if (d.moved || e.type !== 'pointerup') return;
        const p = pos(e), s = viz.state, tool = viz.ui.tool;
        if (s.view === '2d' && tool !== 'inspect') {
            const q = plotInfo.to2d(p.x, p.y), pts = pointsOf(s);
            if (q.x < 0 || q.x > 1 || q.y < 0 || q.y > 1) return;
            if (tool === 'add') {
                if (pts.length >= MAX_POINTS) return;
                viz.set({ dataset: 'custom', points: [...pts, [q.x, q.y, viz.ui.addClass]], iter: 0 });
            } else {
                const hit = nearest(p, 20);
                if (hit) viz.set({ dataset: 'custom', points: pts.filter((_, i) => i !== hit.index), iter: 0, sel: Math.max(0, s.sel - (hit.index < s.sel ? 1 : 0)) });
            }
            return;
        }
        const hit = nearest(p, 16);
        if (hit) viz.set({ sel: hit.index });
    };
    const nearest = (p, within) => plotInfo.screen.map(q => ({ ...q, dist: Math.hypot(q.x - p.x, q.y - p.y) })).sort((a, b) => a.dist - b.dist).find(q => q.dist < within);
    canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('wheel', e => {
        if (viz.state.view === '2d') return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? plotInfo.H : 1;
        viz.set(s => ({ zoom: clamp(s.zoom * Math.exp(-e.deltaY * unit * 0.001), 0.4, 3) }));
    }, { passive: false });
}

// ---- the weights, the point being followed ----

function renderWeights(el, s, d, viz) {
    const names = ['w₁', 'w₂', 'w₀ (bias)'];
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="lr-weights">' + names.map((n, i) => `<div class="lr-w"><label for="lr-w${i}">${n}</label>`
            + `<input id="lr-w${i}-range" type="range" step="0.1" aria-label="${n}" data-w="${i}">`
            + `<input id="lr-w${i}" type="number" step="0.1" min="${-W_MAX}" max="${W_MAX}" class="form-control input-sm" data-w="${i}"></div>`).join('') + '</div>'
            + '<div class="lr-follow"><label class="vc-toggle"><input type="checkbox" class="lr-construction"> Show how the selected point is built</label>'
            + '<span class="lr-pick"><label for="lr-sel">Follow</label><select id="lr-sel" class="form-control input-sm"></select></span></div>'
            + '<p class="lr-note">Changing a weight starts a new run from the weights shown.</p>';
        const apply = e => {
            const i = +e.target.dataset.w, v = Number(e.target.value);
            if (e.target.value === '' || !Number.isFinite(v) || Math.abs(v) > W_MAX) return;
            stop(viz);
            const w = viz.derived().w.slice(); w[i] = v;
            viz.set(restartFrom(w));
        };
        el.querySelectorAll('[data-w]').forEach(x => x.addEventListener(x.type === 'range' ? 'input' : 'change', apply));
        el.querySelector('.lr-construction').addEventListener('change', e => viz.set({ construction: e.target.checked }));
        el.querySelector('#lr-sel').addEventListener('change', e => viz.set({ sel: Number(e.target.value) }));
    }
    d.w.forEach((v, i) => {
        const range = el.querySelector(`#lr-w${i}-range`), box = el.querySelector(`#lr-w${i}`);
        range.min = Math.min(-20, Math.floor(v)); range.max = Math.max(20, Math.ceil(v));
        if (Number(range.value) !== v) range.value = v;
        if (document.activeElement !== box) box.value = Math.round(v * 1000) / 1000;
    });
    el.querySelector('.lr-construction').checked = s.construction;
    const sel = el.querySelector('#lr-sel'), key = d.points.map(p => p[2]).join('');
    if (sel.dataset.key !== key) { sel.dataset.key = key; sel.innerHTML = d.points.map((p, i) => `<option value="${i}">Point ${i + 1}, class ${p[2]}</option>`).join(''); }
    sel.value = String(s.sel); sel.disabled = !d.points.length;
}

// ---- score → probability ----

function renderSigmoid(el, s, d) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const c = colors(), f = Math.max(10, Math.round(Math.min(W / 560, 1) * 11));
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    const pad = { l: 44, r: 16, t: 22, b: 26 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const p = d.points[s.sel], zSel = p ? score(d.w, p[0], p[1]) : 0;
    const limit = Math.max(6, Math.ceil(Math.abs(zSel) * 1.15)), X = z => pad.l + (z + limit) / (2 * limit) * pw, Y = v => pad.t + ph * (1 - v);
    ctx.strokeStyle = c.border; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, pad.t + ph); ctx.lineTo(pad.l + pw, pad.t + ph); ctx.stroke();
    ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(pad.l, Y(0.5)); ctx.lineTo(pad.l + pw, Y(0.5)); ctx.moveTo(X(0), pad.t); ctx.lineTo(X(0), pad.t + ph); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = c.muted; ctx.font = `${f}px ${c.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    for (let i = -3; i <= 3; i++) ctx.fillText(String(Math.round(limit * i / 3 * 10) / 10), X(limit * i / 3), pad.t + ph + f + 4);
    ctx.textAlign = 'right'; [[0, '0'], [0.5, '0.5'], [1, '1']].forEach(([v, t]) => ctx.fillText(t, pad.l - 6, Y(v) + 4));
    ctx.textAlign = 'center'; ctx.fillText('z = w₀ + w₁x₁ + w₂x₂', pad.l + pw / 2, H - 3);
    ctx.strokeStyle = c.sig; ctx.lineWidth = 2.5; ctx.beginPath();
    for (let i = 0; i <= pw; i++) { const zz = -limit + 2 * limit * i / pw; i ? ctx.lineTo(pad.l + i, Y(sigmoid(zz))) : ctx.moveTo(pad.l + i, Y(sigmoid(zz))); }
    ctx.stroke();
    if (p) {
        const prob = sigmoid(zSel), x = X(clamp(zSel, -limit, limit)), y = Y(prob);
        ctx.strokeStyle = c.marker; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x, pad.t + ph); ctx.lineTo(x, y); ctx.lineTo(pad.l, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = c.marker; ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = c.boundary; ctx.textAlign = 'left'; ctx.fillText(`Point ${s.sel + 1}: z = ${num(zSel)} → p = ${num(prob)}`, pad.l, 14);
    }
}

// ---- playback buttons, the run's progress ----

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="lr-play"><button type="button" class="btn btn-sm btn-success" data-act="train"></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="step"><i class="fa fa-step-forward"></i> Step</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="reset" title="Back to the starting weights; the data stay"><i class="fa fa-undo"></i> Reset</button>'
            + '<span class="lr-speed" role="group" aria-label="Speed"><span>Speed</span><button type="button" class="btn btn-default btn-sm" data-act="slower" aria-label="Slower">−</button><output></output><button type="button" class="btn btn-default btn-sm" data-act="faster" aria-label="Faster">+</button></span></div>'
            + '<p class="lr-status" role="status"></p><p class="lr-note">Step runs one batch update over every point. Speed sets how fast Train steps, not the learning rate.</p>';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]'); if (!b) return;
            const a = b.dataset.act;
            if (a === 'train') play(viz);
            else if (a === 'step') { stop(viz); if (viz.state.iter < viz.state.limit && viz.derived().points.length >= 2) viz.set(st => ({ iter: st.iter + 1 })); }
            else if (a === 'reset') { stop(viz); viz.set({ iter: 0 }); }
            else viz.setUI({ speed: clamp(viz.ui.speed + (a === 'faster' ? 1 : -1), 1, 10) });
        });
    }
    const few = d.points.length < 2, ui = viz.ui;
    const train = el.querySelector('[data-act="train"]');
    train.innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Train';
    train.disabled = few;
    el.querySelector('[data-act="step"]').disabled = few || s.iter >= s.limit;
    el.querySelector('[data-act="reset"]').disabled = s.iter === 0;
    el.querySelector('output').textContent = ui.speed;
    el.querySelector('.lr-status').textContent = few ? 'Add at least 2 points to train.' : ui.playing ? `Training: step ${s.iter} of ${s.limit}`
        : s.iter >= s.limit ? `Done: ${s.iter} steps (the limit).` : s.iter ? `Step ${s.iter} of up to ${s.limit}.` : 'Ready: the starting weights.';
}

function renderProgress(el, s, d) {
    const w = d.w, u = d.update;
    const rows = [['Points', d.points.length], ['Step', s.iter], ['Log loss', d.points.length ? num(d.loss) : '–'], ['Accuracy', d.points.length ? (d.accuracy * 100).toFixed(1) + ' %' : '–'],
        ['Weights w₁, w₂', `${num(w[0])}, ${num(w[1])}`], ['Bias w₀', num(w[2])]];
    el.querySelector('.lr-metrics').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    el.querySelector('.lr-update').innerHTML = u
        ? `<p class="lr-sub">Step ${s.iter}, learning rate ${num(u.lr)}: after = before − rate × gradient.</p><table class="table table-condensed lr-table"><thead><tr><th>Parameter</th><th>Before</th><th>Gradient</th><th>After</th></tr></thead><tbody>`
          + ['w₁', 'w₂', 'w₀'].map((n, i) => `<tr><th>${n}</th><td>${num(u.before[i])}</td><td>${num(u.gradient[i])}</td><td>${num(u.after[i])}</td></tr>`).join('') + '</tbody></table>'
        : '<p class="lr-sub">Press Step to see how one batch update changes the weights.</p>';
    const box = el.querySelector('.lr-loss');
    box.hidden = s.iter === 0;
    if (s.iter === 0) return;
    const canvas = box.querySelector('canvas'), { ctx, width: W, height: H } = fitCanvas(canvas), c = colors();
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    const L = d.run.losses, pad = { l: 40, r: 10, t: 10, b: 24 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b, max = Math.max(...L) * 1.1 || 1;
    ctx.strokeStyle = c.border; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad.l, pad.t); ctx.lineTo(pad.l, pad.t + ph); ctx.lineTo(pad.l + pw, pad.t + ph); ctx.stroke();
    ctx.fillStyle = c.muted; ctx.font = `10px ${c.font}`; ctx.textAlign = 'center'; ctx.fillText(`step (0 to ${s.iter})`, pad.l + pw / 2, H - 4);
    ctx.textAlign = 'right'; ctx.fillText(max.toFixed(2), pad.l - 4, pad.t + 8); ctx.fillText('0', pad.l - 4, pad.t + ph);
    ctx.strokeStyle = c.sig; ctx.lineWidth = 2; ctx.beginPath();
    L.forEach((v, i) => { const x = pad.l + i / Math.max(1, L.length - 1) * pw, y = pad.t + ph - v / max * ph; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
}

// ---- the Math tab: one prediction, followed ----

function renderMath(el, s, d) {
    const p = d.points[s.sel], w = d.w;
    if (!p) { el.innerHTML = '<p>Choose a dataset, or add points in 2D, to work through a prediction.</p>'; return; }
    const z = score(w, p[0], p[1]), prob = sigmoid(z), err = prob - p[2], l = pointLoss(z, p[2]), pred = Number(prob >= 0.5);
    const stage = (t, f, x) => `<section class="lr-stage"><h5>${t}</h5><div class="lr-eq">${f}</div><p>${x}</p></section>`;
    el.innerHTML = `<p class="lr-badge">Point ${s.sel + 1}: true class ${p[2]}, x = [${num(p[0])}, ${num(p[1])}]</p>`
        + stage('1. Combine the inputs', `z = w₀ + w₁x₁ + w₂x₂<br>= ${num(w[2])} + (${num(w[0])} × ${num(p[0])}) + (${num(w[1])} × ${num(p[1])})<br><strong>= ${num(z)}</strong>`, 'The weights set how much each input counts; the bias shifts the score.')
        + stage('2. Turn the score into a probability', `p = 1 / (1 + e<sup>−z</sup>)<br><strong>p ≈ ${prob.toFixed(6)}: ${(prob * 100).toFixed(2)} % for class 1</strong>`, `Predict class ${pred}: ${pred === p[2] ? 'correct' : 'wrong'}. The threshold is 0.5; the probability of class 0 is ${num(1 - prob)}.`)
        + stage('3. Measure this prediction', `ℓ = −ln(${p[2] ? 'p' : '1 − p'})<br><strong>ℓ = ${num(l)}</strong>`, 'The loss is near 0 for a confident right answer and grows without bound for a confident wrong one. It is computed from z, so rounding p does not change it.')
        + stage('4. Its share of the update', `p − y ≈ ${prob.toFixed(6)} − ${p[2]} = ${num(err)}<br>∂ℓ/∂w₁ = (p − y)x₁ = ${num(err * p[0])}<br>∂ℓ/∂w₂ = (p − y)x₂ = ${num(err * p[1])}<br>∂ℓ/∂w₀ = p − y = ${num(err)}`, `This is one point of ${d.points.length}. A step averages these over every point before it changes the weights.`);
}

// ---- the visualizer ----

let vizRef = null;
const viz = vizRef = defineViz({
    id: 'logistic-regression',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { tool: 'inspect', addClass: 0, playing: false, speed: 7 },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['train', 'play'] },
    views: {
        tools: {
            el: '#lr-tools',
            controls: [[
                { key: 'tool', type: 'segmented', label: '', options: [{ value: 'inspect', label: 'Inspect', title: 'Tap a point to follow it' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a point (2D view)' }, { value: 'delete', icon: 'fa-minus', label: 'Delete', title: 'Tap a point to delete it (2D view)' }] },
                { key: 'addClass', type: 'segmented', label: '', options: [0, 1].map(k => ({ value: k, swatch: `var(--viz-class-${k})`, title: `Add class ${k} points` })), hidden: (s, ui) => ui.tool !== 'add' },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every point', onClick: v => { stop(v); v.set({ dataset: 'custom', points: [], iter: 0, sel: 0 }); } },
            ]],
        },
        camera: {
            el: '#lr-camera',
            controls: [[
                { key: 'view', type: 'select', label: 'View', options: Object.entries(VIEWS).map(([value, label]) => ({ value, label })) },
                { key: 'camera', type: 'segmented', label: '', hidden: s => s.view === '2d', options: [{ value: 'orbit', label: 'Orbit' }, { value: 'side', label: 'Side' }, { value: 'top', label: 'Top-down' }],
                  patch: v => cameraFor(v, vizRef.state, vizRef.derived().w) },
                { type: 'button', label: 'Fit', title: 'Fit the score scale to the square and centre the view', hidden: s => s.view === '2d',
                  onClick: v => { const w = v.derived().w; v.set({ extent: Math.max(1, ...[[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => Math.abs(score(w, x, y)))) * 1.15, zoom: 1, pan: [0, 0] }); } },
                { type: 'button', label: 'Reset view', hidden: s => s.view === '2d', onClick: v => v.set({ zoom: 1, pan: [0, 0], ...cameraFor('orbit', v.state, v.derived().w) }) },
            ]],
        },
        plot: { el: '#lr-plot', figure: true, render: renderPlot },
        weights: { el: '#lr-weights', render: renderWeights },
        sigmoid: { el: '#lr-sigmoid', render: renderSigmoid },
        train: {
            el: '#lr-train',
            controls: [
                [{ key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, label]) => ({ value, label })),
                   patch: (v, s) => ({ dataset: v, points: v === 'custom' ? pointsOf(s) : null, iter: 0, sel: 0 }) },
                 { key: 'n', type: 'stepper', label: 'Points', min: 10, max: 200, step: 10, hidden: s => s.dataset === 'custom', patch: v => ({ n: v, iter: 0 }) },
                 { type: 'button', icon: 'fa-random', label: 'New sample', hidden: s => s.dataset === 'custom', onClick: v => { stop(v); v.set(s => ({ seed: s.seed + 1, iter: 0 })); } }],
                [{ key: 'lr', type: 'slider', label: 'Learning rate', min: 0.01, max: 2, step: 0.01, format: v => v.toFixed(2),
                   patch: v => ({ lr: v, ...restartFrom(vizRef.derived().w) }) },
                 { key: 'limit', type: 'stepper', label: 'Step limit', min: 10, max: 5000, step: 50 }],
                [{ key: 'shading', type: 'toggle', label: 'Probability shading' }, { key: 'boundary', type: 'toggle', label: 'Boundary' }],
            ],
        },
        play: { el: '#lr-play', render: renderPlay },
        progress: { el: '#lr-progress', render: renderProgress },
        math: { el: '#lr-math', render: renderMath },
    },
});

// any change but a training step (a weight, the data, the rate, a mirror's update) stops a run in progress
viz.on('change', () => { if (timer && !ticking) stop(viz); });
bindPlot(viz);
