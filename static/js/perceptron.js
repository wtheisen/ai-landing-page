/**
 * Perceptron learning visualizer, on the viz runtime (see VIZ_RUNTIME.md). The maths and the state are in
 * perceptron-model.js; the teaching panels' markup in perceptron-teaching.js.
 *
 * The plot is drawn in the old page's 560 × 380 frame, scaled to fit the canvas; text keeps a readable size when the
 * canvas shrinks. Training playback, the update and camera animations, and the walkthrough's moving values are local
 * to each copy; the step shown travels through the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { boundaryHandles, SCALE, MAX_POINTS, W_MAX, PHASES, DATASETS, NON_SEPARABLE, VIEWS, MATH_VIEWS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS,
         migrateState, normalizeState, derive, pointsOf, startOf, runOf, nextStep, fullCamera, blendCamera, misclassified } from './perceptron-model.js';
import * as T from './perceptron-teaching.js';

const W0 = 560, H0 = 380, PLOT = { x: 42, y: 26, width: 492, height: 308 };
const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = T.fmt;
const r4 = v => Math.round(v * 1e4) / 1e4;
const is3d = view => !['2d', 'projection'].includes(view);
let vizRef = null;

// ---- the frame: 560 × 380 reference units, scaled uniformly and centred ----

const frame = { k: 1, ox: 0, oy: 0 };
const font = (size, family = 'sans-serif', weight = '') => `${weight}${Math.max(size, size * 0.85 / frame.k)}px ${family}`;
function toRef(canvas, e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - frame.ox) / frame.k, y: (e.clientY - r.top - frame.oy) / frame.k }; }
function toScreen(canvas, p) { const r = canvas.getBoundingClientRect(); return { x: r.left + frame.ox + p.x * frame.k, y: r.top + frame.oy + p.y * frame.k }; }

// ---- the scene: the old page's renderers, in reference units ----

class Scene {
    colours() {
        this.classColors = [col('class-0'), col('class-1')];
        this.boundaryColor = col('navy'); this.vectorColor = col('blue-mid'); this.marginColor = col('navy', 0.25);
        this.gridColor = col('grid'); this.textColor = col('ink'); this.bg = col('canvas');
    }

    dataToCanvas(x, y) { return { x: PLOT.x + x / SCALE * PLOT.width, y: PLOT.y + (1 - y / SCALE) * PLOT.height }; }

    render(ctx, state) {
        this.ctx = ctx; this.colours();
        this.project3d = null; this.projectionToCanvas = null; this.weightHandles = [];
        const v = state.view;
        if (v === 'projection') return this.renderProjection(state);
        if (v === 'weights') return this.renderWeightSpace(state);
        if (v === 'shared-box') return this.renderSharedBox(state);
        if (v === 'shared-score') return this.renderSharedScore(state);
        if (v === '3d') return this.render3D(state);
        ctx.save();
        ctx.beginPath(); ctx.rect(PLOT.x, PLOT.y, PLOT.width, PLOT.height); ctx.clip();
        if (state.showBoundary) this.drawRegions(state.weights, state.bias);
        this.drawGrid();
        if (state.previous) { ctx.save(); ctx.globalAlpha = 0.3; ctx.setLineDash([5, 5]); this.drawBoundary(state.previous.weights, state.previous.bias); ctx.restore(); }
        if (state.showBoundary) this.drawBoundary(state.weights, state.bias);
        if (state.showMargin) this.drawMargin(state.weights, state.bias);
        if (state.showVector) this.drawWeightVector(state.weights, state.bias);
        this.drawPoints(state.points, state.misclassifiedSet);
        if (state.showBoundary) this.drawHandles(state.weights, state.bias);
        if (state.currentPoint) this.drawHighlight(state.currentPoint);
        ctx.restore();
        this.drawAxes();
        if (state.currentPoint) {
            const p = state.currentPoint;
            ctx.font = font(11, 'monospace'); ctx.fillStyle = this.textColor; ctx.textAlign = 'left';
            ctx.fillText(`Selected: x₁ ${p.x.toFixed(2)} · x₂ ${p.y.toFixed(2)} · class ${p.classLabel}`, PLOT.x, 15);
        }
    }

    drawGrid() {
        const ctx = this.ctx; ctx.save(); ctx.strokeStyle = this.gridColor; ctx.globalAlpha = 0.45; ctx.lineWidth = 0.6;
        for (let i = 0; i <= 4; i++) {
            const x = PLOT.x + PLOT.width * i / 4, y = PLOT.y + PLOT.height * i / 4;
            ctx.beginPath(); ctx.moveTo(x, PLOT.y); ctx.lineTo(x, PLOT.y + PLOT.height); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(PLOT.x, y); ctx.lineTo(PLOT.x + PLOT.width, y); ctx.stroke();
        }
        ctx.restore();
    }

    drawAxes() {
        const ctx = this.ctx; ctx.save(); ctx.font = font(10); ctx.fillStyle = this.textColor;
        for (let i = 0; i <= 4; i++) {
            ctx.textAlign = 'center'; ctx.fillText((SCALE * i / 4).toFixed(2), PLOT.x + PLOT.width * i / 4, PLOT.y + PLOT.height + 17);
            ctx.textAlign = 'right'; ctx.fillText((SCALE * i / 4).toFixed(2), PLOT.x - 8, PLOT.y + PLOT.height * (1 - i / 4) + 3);
        }
        ctx.textAlign = 'center'; ctx.fillText('Feature x₁', PLOT.x + PLOT.width / 2, H0 - 6);
        ctx.translate(11, PLOT.y + PLOT.height / 2); ctx.rotate(-Math.PI / 2); ctx.fillText('Feature x₂', 0, 0); ctx.restore();
    }

    drawPoints(points, wrong) {
        const ctx = this.ctx;
        points.forEach((point, idx) => {
            const pos = this.dataToCanvas(point.x, point.y), miss = wrong.has(idx);
            ctx.beginPath(); ctx.fillStyle = ctx.strokeStyle = this.classColors[point.classLabel];
            ctx.globalAlpha = miss ? 0.85 : 0.8; ctx.arc(pos.x, pos.y, 3.5, 0, Math.PI * 2);
            if (miss) { ctx.lineWidth = 1.2; ctx.stroke(); } else ctx.fill();
            ctx.globalAlpha = 1;
        });
    }

    drawHighlight(point) {
        const ctx = this.ctx, pos = this.dataToCanvas(point.x, point.y);
        ctx.beginPath(); ctx.fillStyle = this.classColors[point.classLabel]; ctx.globalAlpha = 0.18;
        ctx.arc(pos.x, pos.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = this.classColors[point.classLabel]; ctx.lineWidth = 2; ctx.stroke();
    }

    drawRegions(weights, bias) {
        const ctx = this.ctx, score = p => weights[0] * p.x + weights[1] * p.y + bias;
        const corners = [{ x: 0, y: 0 }, { x: SCALE, y: 0 }, { x: SCALE, y: SCALE }, { x: 0, y: SCALE }];
        for (const label of [0, 1]) {
            const vertices = [], inside = p => (label === 1 ? score(p) >= 0 : score(p) <= 0);
            for (let i = 0; i < 4; i++) {
                const a = corners[i], b = corners[(i + 1) % 4], sa = score(a), sb = score(b);
                if (inside(a)) vertices.push(a);
                if (inside(a) !== inside(b)) { const t = sa / (sa - sb); vertices.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }); }
            }
            if (!vertices.length) continue;
            ctx.save(); ctx.globalAlpha = 0.06; ctx.fillStyle = this.classColors[label]; ctx.beginPath();
            vertices.forEach((p, i) => { const c = this.dataToCanvas(p.x, p.y); if (i) ctx.lineTo(c.x, c.y); else ctx.moveTo(c.x, c.y); });
            ctx.closePath(); ctx.fill(); ctx.restore();
        }
    }

    lineForWeights(weights, bias) {
        const [w1, w2] = weights;
        if (Math.abs(w1) < 1e-6 && Math.abs(w2) < 1e-6) return null;
        const [p1, p2] = Math.abs(w2) > Math.abs(w1)
            ? [{ x: -10, y: (-bias + w1 * 10) / w2 }, { x: 20, y: (-bias - w1 * 20) / w2 }]
            : [{ x: (-bias + w2 * 10) / w1, y: -10 }, { x: (-bias - w2 * 20) / w1, y: 20 }];
        const c1 = this.dataToCanvas(p1.x, p1.y), c2 = this.dataToCanvas(p2.x, p2.y);
        return { x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y };
    }

    drawBoundary(weights, bias) {
        const line = this.lineForWeights(weights, bias); if (!line) return;
        const ctx = this.ctx; ctx.save(); ctx.strokeStyle = this.boundaryColor; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(line.x1, line.y1); ctx.lineTo(line.x2, line.y2); ctx.stroke(); ctx.restore();
    }

    /** The score contours z = ±1 (not a learned maximum margin). */
    marginLines(weights, bias) {
        if (Math.hypot(weights[0], weights[1]) < 1e-6) return null;
        const upper = this.lineForWeights(weights, bias + 1), lower = this.lineForWeights(weights, bias - 1);
        return upper && lower ? [upper, lower] : null;
    }

    drawMargin(weights, bias) {
        const lines = this.marginLines(weights, bias); if (!lines) return;
        const ctx = this.ctx; ctx.save(); ctx.strokeStyle = this.marginColor; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
        lines.forEach(l => { ctx.beginPath(); ctx.moveTo(l.x1, l.y1); ctx.lineTo(l.x2, l.y2); ctx.stroke(); });
        ctx.restore();
    }

    drawHandles(weights, bias) {
        const h = boundaryHandles(weights, bias); if (!h) return;
        const c = this.dataToCanvas(h.center.x, h.center.y), r = this.dataToCanvas(h.rotate.x, h.rotate.y), ctx = this.ctx;
        ctx.save(); ctx.fillStyle = this.bg; ctx.strokeStyle = this.boundaryColor; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        ctx.fillRect(r.x - 4, r.y - 4, 8, 8); ctx.strokeRect(r.x - 4, r.y - 4, 8, 8); ctx.restore();
    }

    drawWeightVector(weights, bias) {
        const ctx = this.ctx, handles = boundaryHandles(weights, bias); if (!handles) return;
        const magnitude = Math.hypot(...weights), center = this.dataToCanvas(handles.center.x, handles.center.y);
        const nx = weights[0] / magnitude, ny = weights[1] / magnitude, h = handles.center;
        const roomX = Math.abs(nx) < 1e-8 ? Infinity : (nx > 0 ? SCALE - h.x : h.x) / Math.abs(nx);
        const roomY = Math.abs(ny) < 1e-8 ? Infinity : (ny > 0 ? SCALE - h.y : h.y) / Math.abs(ny);
        const length = Math.min(0.12 * SCALE, 0.8 * roomX, 0.8 * roomY);
        if (length < 0.025 * SCALE) return;
        const end = this.dataToCanvas(h.x + nx * length, h.y + ny * length), angle = Math.atan2(end.y - center.y, end.x - center.x);
        ctx.save(); ctx.strokeStyle = ctx.fillStyle = this.vectorColor; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.lineTo(end.x, end.y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - 8 * Math.cos(angle - Math.PI / 6), end.y - 8 * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(end.x - 8 * Math.cos(angle + Math.PI / 6), end.y - 8 * Math.sin(angle + Math.PI / 6));
        ctx.closePath(); ctx.fill(); ctx.restore();
    }

    renderProjection(state) {
        const ctx = this.ctx, [wx, wy] = state.weights, magnitude = Math.hypot(wx, wy);
        if (magnitude < 1e-10) { ctx.fillStyle = this.textColor; ctx.font = font(13); ctx.textAlign = 'left'; ctx.fillText('Set nonzero w₁ or w₂ to define a projection direction.', 25, 60); return; }
        const nx = wx / magnitude, ny = wy / magnitude, cutoff = -state.bias / magnitude;
        const projections = state.points.map(p => p.x * nx + p.y * ny), scorePositions = projections.map(t => t + state.bias / magnitude);
        const all = [{ x: 0, y: 0 }, { x: 10, y: 10 }, ...projections.concat(scorePositions).map(t => ({ x: nx * t, y: ny * t })), { x: nx * cutoff, y: ny * cutoff }];
        const minX = Math.min(...all.map(p => p.x)) - 1, maxX = Math.max(...all.map(p => p.x)) + 1, minY = Math.min(...all.map(p => p.y)) - 1, maxY = Math.max(...all.map(p => p.y)) + 1;
        const scale = Math.min(470 / (maxX - minX), 235 / (maxY - minY));
        const project = (x, y) => ({ x: 280 + (x - (minX + maxX) / 2) * scale, y: 192 - (y - (minY + maxY) / 2) * scale });
        this.projectionToCanvas = project; this.project3d = project;
        const line = (a, b, color, width = 1) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
        ctx.save(); ctx.beginPath(); ctx.rect(15, 55, W0 - 30, 265); ctx.clip();
        ctx.globalAlpha = 0.35;
        for (let i = 0; i <= 10; i += 2) { line(project(i, 0), project(i, 10), this.gridColor); line(project(0, i), project(10, i), this.gridColor); }
        ctx.globalAlpha = 1;
        line(project(0, 0), project(10, 0), this.textColor); line(project(0, 0), project(0, 10), this.textColor);
        const low = Math.min(0, cutoff, ...projections, ...scorePositions) - 1, high = Math.max(0, cutoff, ...projections, ...scorePositions) + 1;
        const start = project(nx * low, ny * low), end = project(nx * high, ny * high);
        line(start, end, this.vectorColor, 2);
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        for (const a of [-0.4, 0.4]) line(end, { x: end.x - 9 * Math.cos(angle + a), y: end.y - 9 * Math.sin(angle + a) }, this.vectorColor, 2);
        const center = { x: nx * cutoff, y: ny * cutoff };
        line(project(center.x - ny * 30, center.y + nx * 30), project(center.x + ny * 30, center.y - nx * 30), this.boundaryColor, 2);
        state.points.forEach((p, i) => {
            const a = project(p.x, p.y), b = project(nx * projections[i], ny * projections[i]), selected = p === state.currentPoint;
            if (selected) { ctx.setLineDash([3, 3]); line(a, b, this.classColors[p.classLabel], 2); ctx.setLineDash([]); }
            ctx.beginPath(); ctx.arc(a.x, a.y, selected ? 5 : 3.5, 0, Math.PI * 2); ctx.fillStyle = this.classColors[p.classLabel]; ctx.fill();
            if (selected) { ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, Math.PI * 2); ctx.strokeStyle = this.classColors[p.classLabel]; ctx.lineWidth = 2; ctx.stroke(); }
        });
        ctx.restore();
        const label = (text, p, color) => { ctx.font = font(11); const width = ctx.measureText(text).width, x = clamp(p.x, 10, W0 - width - 10), y = clamp(p.y, 65, 315); ctx.fillStyle = this.bg; ctx.fillRect(x - 3, y - 12, width + 6, 17); ctx.fillStyle = color; ctx.fillText(text, x, y); };
        ctx.textAlign = 'left';
        const mark = project(center.x, center.y); ctx.fillStyle = this.boundaryColor; ctx.fillRect(mark.x - 4, mark.y - 4, 8, 8);
        label('boundary', { x: mark.x + 10, y: mark.y + 20 }, this.boundaryColor);
        // screen-space unit directions keep the right angle under the isotropic projection
        const u = { x: nx, y: -ny }, v = { x: -ny, y: -nx }, r = 12;
        const cornerA = { x: mark.x + u.x * r, y: mark.y + u.y * r }, cornerB = { x: cornerA.x + v.x * r, y: cornerA.y + v.y * r };
        line(cornerA, cornerB, this.vectorColor, 1.5); line(cornerB, { x: mark.x + v.x * r, y: mark.y + v.y * r }, this.vectorColor, 1.5);
        const origin = project(0, 0);
        ctx.beginPath(); ctx.arc(origin.x, origin.y, 3, 0, Math.PI * 2); ctx.fillStyle = this.vectorColor; ctx.fill();
        label('0', { x: origin.x + 8, y: origin.y + 17 }, this.vectorColor);
        const zLow = magnitude * low, zHigh = magnitude * high, raw = (zHigh - zLow) / 5, power = 10 ** Math.floor(Math.log10(raw)), tick = [1, 2, 5, 10].map(v => v * power).find(v => v >= raw);
        for (let z = Math.ceil(zLow / tick) * tick; z <= zHigh; z += tick) {
            if (Math.abs(z) < tick * 0.001) continue;
            const q = project(nx * z / magnitude, ny * z / magnitude);
            line({ x: q.x - ny * 4, y: q.y - nx * 4 }, { x: q.x + ny * 4, y: q.y + nx * 4 }, this.vectorColor);
        }
        // the projection's displacement, resolved into horizontal and vertical changes
        if (state.currentPoint) {
            const p = state.currentPoint, t = p.x * nx + p.y * ny;
            const stops = [{ x: p.x, y: p.y }, { x: nx * t, y: p.y }, { x: nx * t, y: ny * t }, { x: nx * (t + state.bias / magnitude), y: ny * (t + state.bias / magnitude) }];
            const colors = [col('class-0'), col('class-1'), col('purple')];
            stops.slice(0, 3).forEach((point, i) => {
                const a = project(point.x, point.y), b = project(stops[i + 1].x, stops[i + 1].y);
                line(a, b, colors[i], 3);
                const length = Math.hypot(b.x - a.x, b.y - a.y);
                if (length > 1) {
                    const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length, h = Math.min(7, length * 0.4);
                    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - ux * h - uy * h * 0.5, b.y - uy * h + ux * h * 0.5); ctx.lineTo(b.x - ux * h + uy * h * 0.5, b.y - uy * h - ux * h * 0.5);
                    ctx.closePath(); ctx.fillStyle = colors[i]; ctx.fill();
                }
                if (i === 2) label('w₀', { x: (a.x + b.x) / 2 - ny * 15, y: (a.y + b.y) / 2 - nx * 15 }, colors[i]);
            });
        }
        label('x₁', project(10.5, 0), this.textColor); label('x₂', project(0, 10.5), this.textColor);
        const p = state.currentPoint;
        if (p) {
            const z = magnitude * (p.x * nx + p.y * ny) + state.bias, q = project(nx * z / magnitude, ny * z / magnitude);
            ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fillStyle = this.classColors[p.classLabel]; ctx.fill();
            label(`z = ${fmt(z)}`, { x: q.x + 12, y: q.y - 24 }, this.classColors[p.classLabel]);
        }
    }

    renderSharedScore(state) {
        const ctx = this.ctx, [wx, wy] = state.weights, bias = state.bias, score = (x, y) => bias + wx * x + wy * y, preset = state.preset;
        const extent = this.weightDragExtent ?? Math.max(2, ...[[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => Math.max(Math.abs(score(x, y)), Math.abs(wx * x), Math.abs(wx * x + wy * y))));
        const camera = state.camera;
        const distance = 12 + 35 / camera.zoom;                 // perspective: zoom dollies through the scene
        const scoreRange = Math.max(0.01, ...state.points.map(p => Math.abs(score(p.x, p.y))));
        const sideExtent = scoreRange * 1034 * 3.5 / ((12 + 35 / 2.5) * 115);
        const displayedExtent = extent + (sideExtent - extent) * (camera.sideBlend || 0);
        const project = (x, y, z = 0) => {
            const a = x - camera.targetX, b = y - camera.targetY, c = z / displayedExtent * 3.5;
            const horizontal = a * Math.cos(camera.yaw) - b * Math.sin(camera.yaw), depth = a * Math.sin(camera.yaw) + b * Math.cos(camera.yaw);
            const vertical = depth * Math.sin(camera.pitch) + c * Math.cos(camera.pitch);
            const cameraDepth = distance + depth * Math.cos(camera.pitch) - c * Math.sin(camera.pitch);
            const perspective = 1034 / Math.max(2, preset === 'top' ? distance : cameraDepth);
            const px = horizontal * perspective, py = -vertical * perspective, roll = camera.roll || 0;
            return { x: 280 + camera.panX + px * Math.cos(roll) - py * Math.sin(roll), y: H0 / 2 + camera.panY + px * Math.sin(roll) + py * Math.cos(roll), depth: cameraDepth };
        };
        this.project3d = project;
        const line = (a, b, color, width = 1, dash = [], arrow = false) => {
            let p = project(...a), q = project(...b);
            const near = 2;
            if (p.depth < near && q.depth < near) return;
            if (p.depth < near || q.depth < near) {
                const t = (near - p.depth) / (q.depth - p.depth), cut = a.map((n, i) => n + t * (b[i] - n));
                if (p.depth < near) p = project(...cut); else q = project(...cut);
            }
            const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < 0.01) return;
            const ux = (q.x - p.x) / d, uy = (q.y - p.y) / d, h = arrow ? Math.min(6, d * 0.3) : 0;
            ctx.save(); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x - ux * h * 0.8, q.y - uy * h * 0.8); ctx.stroke();
            if (h) { ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - ux * h - uy * h * 0.4, q.y - uy * h + ux * h * 0.4); ctx.lineTo(q.x - ux * h + uy * h * 0.4, q.y - uy * h - ux * h * 0.4); ctx.closePath(); ctx.fill(); }
            ctx.restore();
        };
        const label = (a, text, dx = 5, dy = -6) => { const p = project(...a); ctx.fillStyle = this.textColor; ctx.font = font(11); ctx.textAlign = 'left'; ctx.fillText(text, p.x + dx, p.y + dy); };
        const dot = (a, color, r = 4) => { const p = project(...a); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); };
        // reveal a larger domain as the camera pulls back, without rescaling scores
        const radius = distance * 20 + Math.hypot(camera.panX, camera.panY), lo = 5 - radius, hi = 5 + radius;
        const handleInset = 8, planeReach = radius * 2;
        const corners = [[0, 0], [planeReach, 0], [planeReach, planeReach], [0, planeReach]];
        const gridRaw = distance / 35, gridPower = 10 ** Math.floor(Math.log10(gridRaw)), gridStep = [1, 2, 5, 10].map(n => n * gridPower).find(n => n >= gridRaw);
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W0, H0); ctx.clip();
        const clipPolygon = (polygon, value) => {
            const result = [];
            polygon.forEach((a, i) => {
                const b = polygon[(i + 1) % polygon.length], va = value(a), vb = value(b);
                if (va >= 0) result.push(a);
                if ((va >= 0) !== (vb >= 0)) { const t = va / (va - vb); result.push(a.map((n, k) => n + t * (b[k] - n))); }
            });
            return result;
        };
        for (const predicted of [0, 1]) {
            let region = [[lo, lo, 0], [hi, lo, 0], [hi, hi, 0], [lo, hi, 0]];
            region = clipPolygon(region, p => (predicted === 1 ? 1 : -1) * score(p[0], p[1]));
            region = clipPolygon(region, p => project(...p).depth - 2);
            ctx.save(); ctx.globalAlpha = 0.09; ctx.fillStyle = this.classColors[predicted]; ctx.beginPath();
            region.forEach((p, i) => { const q = project(...p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
            ctx.closePath(); ctx.fill(); ctx.restore();
        }
        for (let i = Math.ceil(lo / gridStep) * gridStep; i <= hi; i += gridStep) { line([i, lo, 0], [i, hi, 0], this.gridColor); line([lo, i, 0], [hi, i, 0], this.gridColor); }
        if (state.showBoundary) {
            ctx.save(); ctx.globalAlpha = preset === 'top' ? 0 : 0.12 * (1 - (camera.sideBlend || 0)); ctx.fillStyle = this.vectorColor; ctx.beginPath();
            const surface = corners.map(([x, y]) => [x, y, score(x, y)]), clipped = [];
            surface.forEach((a, i) => {
                const b = surface[(i + 1) % surface.length], da = project(...a).depth, db = project(...b).depth;
                if (da >= 2) clipped.push(a);
                if ((da >= 2) !== (db >= 2)) { const t = (2 - da) / (db - da); clipped.push(a.map((n, k) => n + t * (b[k] - n))); }
            });
            clipped.forEach((a, i) => { const p = project(...a); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
            ctx.closePath(); ctx.fill(); ctx.restore();
            for (let i = 0; i < corners.length; i++) {
                const a = corners[i], b = corners[(i + 1) % corners.length];
                if (preset !== 'top' && preset !== 'side' && (i === 0 || i === 3)) line([...a, score(...a)], [...b, score(...b)], col('grid'), 1);
            }
            const nl = Math.hypot(wx, wy);
            if (nl > 1e-8) {
                const nx = wx / nl, ny = wy / nl, offset = score(5, 5) / nl, cx = 5 - nx * offset, cy = 5 - ny * offset;
                line([cx - ny * radius * 2, cy + nx * radius * 2, 0], [cx + ny * radius * 2, cy - nx * radius * 2, 0], col('axis'), 1.5);
            }
        }
        // the feature-weight vector lies in z = 0, normal to the decision line
        const weightLength = Math.hypot(wx, wy);
        if (state.showVector && weightLength > 1e-8) {
            const nx = wx / weightLength, ny = wy / weightLength, offset = score(5, 5) / weightLength;
            const anchor = [5 - nx * offset, 5 - ny * offset, 0], tip = [anchor[0] + nx * 2.2, anchor[1] + ny * 2.2, 0];
            line(anchor, tip, this.vectorColor, 2.5, [], true);
            const size = 0.45, u = [nx * size, ny * size], v = [-ny * size, nx * size];
            const a = [anchor[0] + u[0], anchor[1] + u[1], 0], b = [a[0] + v[0], a[1] + v[1], 0], c = [anchor[0] + v[0], anchor[1] + v[1], 0];
            line(a, b, this.vectorColor, 1.2); line(b, c, this.vectorColor, 1.2);
        }
        for (const [a, b, name] of [[[lo, 0, 0], [hi + 1, 0, 0], 'x₁'], [[0, lo, 0], [0, hi + 1, 0], 'x₂'], [[0, 0, -extent / Math.min(1, camera.zoom)], [0, 0, extent * 1.1 / Math.min(1, camera.zoom)], 'z']]) {
            if (name === 'z' && preset === 'top') continue;
            line(a, b, col('muted'), 1.6, [], true);
            if (name === 'x₁') label([11, 0, 0], name); if (name === 'x₂') label([0, 11, 0], name); if (name === 'z') label(b, 'z');
        }
        // edge heights encode each slope; the intercept translates the plane
        const positions = [[handleInset, 0, score(handleInset, 0)], [0, handleInset, score(0, handleInset)], [0, 0, bias]];
        this.weightHandles = positions.map((a, i) => {
            const p = project(...a), q = project(a[0], a[1], a[2] + (i === 2 ? 1 : handleInset));
            if (preset === 'top') return { i, p, dx: 0, dy: i === 2 ? -8 : -40, extent };     // screen-up changes height
            if (preset === 'side') { const dx = q.x - p.x, dy = q.y - p.y; p.x = clamp(p.x, 35, W0 - 35); p.y = clamp(p.y, 85, H0 - 65); return { i, p, dx, dy, extent }; }
            return { i, p, dx: q.x - p.x, dy: q.y - p.y, extent };
        });
        if (preset !== 'top') line([0, 0, 0], [0, 0, bias], col('muted'), 1.6);
        state.points.forEach(p => {
            const selected = p === state.currentPoint, q = project(p.x, p.y, 0);
            if (q.depth < 2) return;
            const correct = (score(p.x, p.y) >= 0 ? 1 : 0) === p.classLabel;
            ctx.beginPath(); ctx.arc(q.x, q.y, selected ? 5 : 3.5, 0, Math.PI * 2);
            ctx.strokeStyle = this.classColors[p.classLabel]; ctx.lineWidth = selected ? 2 : 1.5;
            if (correct) { ctx.fillStyle = this.classColors[p.classLabel]; ctx.fill(); }
            ctx.stroke();
        });
        if (preset !== 'top') line([0, 0, -extent], [0, 0, extent], col('muted'), 1.6);    // the z-axis is the score ruler
        // walk from the input to the score axis, accumulating each contribution
        if (state.currentPoint) {
            const p = state.currentPoint, base = [p.x, p.y, 0], first = [0, p.y, wx * p.x], second = [0, 0, wx * p.x + wy * p.y], last = [0, 0, score(p.x, p.y)];
            if (state.direct) { ctx.save(); ctx.globalAlpha = 0.3; line(base, last, col('purple-mid'), 2, [], true); ctx.restore(); }
            if (state.components) { line(base, first, this.classColors[0], 2.5, [], true); line(first, second, this.classColors[1], 2.5, [], true); line(second, last, this.vectorColor, 2.5, [], true); }
            if (state.components || state.direct) dot([0, 0, score(p.x, p.y)], this.classColors[p.classLabel], 4);
        }
        ctx.restore();
        const sideBlend = camera.sideBlend || 0;
        if (sideBlend > 0) {
            const zero = project(0, 0, 0);
            ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W0, H0); ctx.clip();
            ctx.globalAlpha = sideBlend * 0.65; ctx.fillStyle = this.bg; ctx.fillRect(0, 0, W0, H0);
            ctx.globalAlpha = sideBlend * 0.09;
            ctx.fillStyle = this.classColors[1]; ctx.fillRect(zero.x, 0, W0 - zero.x, H0);
            ctx.fillStyle = this.classColors[0]; ctx.fillRect(0, 0, zero.x, H0);
            ctx.globalAlpha = sideBlend;
            line([0, 0, -extent * 2], [0, 0, extent * 2], col('muted'), 1.6);
            ctx.strokeStyle = col('muted'); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(zero.x, 0); ctx.lineTo(zero.x, H0); ctx.stroke();
            ctx.fillStyle = this.textColor; ctx.font = font(12); ctx.textAlign = 'left'; ctx.fillText('z', W0 - 25, zero.y - 10); ctx.fillText('0', zero.x + 8, zero.y + 18);
            ctx.restore();
            if (preset === 'side') this.project3d = (x, y) => project(0, 0, score(x, y));
        }
        positions.forEach((a, i) => {
            const p = this.weightHandles[i].p, color = i === 2 ? this.vectorColor : this.classColors[i], start = project(0, 0, i === 2 ? 0 : bias);
            if (preset === 'side') { start.x = clamp(start.x, 35, W0 - 35); start.y = clamp(start.y, 85, H0 - 65); }
            const length = Math.hypot(p.x - start.x, p.y - start.y);
            if (length > 1) {
                const ux = (p.x - start.x) / length, uy = (p.y - start.y) / length, head = Math.min(10, length * 0.6);
                ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(p.x - ux * head, p.y - uy * head); ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.stroke();
                ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - ux * head - uy * head * 0.5, p.y - uy * head + ux * head * 0.5); ctx.lineTo(p.x - ux * head + uy * head * 0.5, p.y - uy * head - ux * head * 0.5);
                ctx.closePath(); ctx.fillStyle = color; ctx.fill();
            }
        });
        if (sideBlend > 0) {
            ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W0, H0); ctx.clip();
            [...state.points].sort((a, b) => (a === state.currentPoint) - (b === state.currentPoint)).forEach(p => {
                const z = score(p.x, p.y), q = project(0, 0, z), correct = (z >= 0 ? 1 : 0) === p.classLabel;
                ctx.beginPath(); ctx.arc(q.x, q.y, p === state.currentPoint ? 6 : 2.4, 0, Math.PI * 2);
                if (correct) { ctx.fillStyle = this.classColors[p.classLabel]; ctx.fill(); }
                ctx.strokeStyle = this.classColors[p.classLabel]; ctx.lineWidth = 1.8; ctx.stroke();
            });
            ctx.restore();
        }
    }

    renderSharedBox(state) {
        const ctx = this.ctx, w = [...state.weights, state.bias], mag = Math.hypot(...w), camera = state.camera;
        const project = (x, y, z = 1) => { const a = x - 5, b = y - 5, c = z - 1.5; return { x: 245 + camera.panX + (a * Math.cos(camera.yaw) - b * Math.sin(camera.yaw)) * 22 * camera.zoom, y: 205 + camera.panY - ((a * Math.sin(camera.yaw) + b * Math.cos(camera.yaw)) * Math.sin(camera.pitch) + c * Math.cos(camera.pitch)) * 22 * camera.zoom }; };
        this.project3d = project;
        const line = (a, b, color, width = 1, dash = [], arrow = false) => {
            const p = project(...a), q = project(...b), length = Math.hypot(q.x - p.x, q.y - p.y); if (length < 0.01) return;
            const ux = (q.x - p.x) / length, uy = (q.y - p.y) / length, head = arrow ? Math.min(6, length * 0.3) : 0;
            ctx.save(); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.setLineDash(dash);
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x - ux * head * 0.8, q.y - uy * head * 0.8); ctx.stroke();
            if (arrow) { ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - ux * head - uy * head * 0.42, q.y - uy * head + ux * head * 0.42); ctx.lineTo(q.x - ux * head + uy * head * 0.42, q.y - uy * head - ux * head * 0.42); ctx.closePath(); ctx.fill(); }
            ctx.restore();
        };
        const polygon = (vertices, color, alpha) => { ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath(); vertices.forEach((a, i) => { const p = project(...a); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.fill(); ctx.restore(); };
        const label = (a, text, color = this.textColor, dx = 5, dy = -6) => { const p = project(...a); ctx.fillStyle = color; ctx.font = font(12); ctx.textAlign = 'left'; ctx.fillText(text, p.x + dx, p.y + dy); };
        const dot = (a, color, r) => { const p = project(...a); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = this.textColor; ctx.lineWidth = 0.5; ctx.stroke(); };
        ctx.save(); ctx.beginPath(); ctx.rect(8, 60, W0 - 16, H0 - 105); ctx.clip();
        const vertices = []; for (const a of [0, 10]) for (const b of [0, 10]) for (const c of [0, 5]) vertices.push([a, b, c]);
        const score = p => p.reduce((v, a, i) => v + a * w[i], 0), hits = [];
        for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
            const a = vertices[i], b = vertices[j]; if (a.filter((v, k) => v !== b[k]).length !== 1) continue;
            const sa = score(a), sb = score(b);
            if (Math.abs(sa) < 1e-9) hits.push(a); if (Math.abs(sb) < 1e-9) hits.push(b);
            if (sa * sb < 0) { const t = sa / (sa - sb); hits.push(a.map((v, k) => v + t * (b[k] - v))); }
        }
        const plane = hits.filter((p, i) => hits.findIndex(q => Math.hypot(...p.map((v, k) => v - q[k])) < 1e-7) === i);
        if (state.showBoundary && mag > 1e-8 && plane.length >= 3) {
            const center = plane.reduce((a, p) => a.map((v, k) => v + p[k] / plane.length), [0, 0, 0]), u = plane[0].map((v, k) => v - center[k]);
            const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]], ul = Math.hypot(...u), vl = Math.hypot(...v);
            const theta = p => Math.atan2(p.reduce((s, a, k) => s + (a - center[k]) * v[k] / vl, 0), p.reduce((s, a, k) => s + (a - center[k]) * u[k] / ul, 0));
            plane.sort((a, b) => theta(a) - theta(b)); polygon(plane, this.vectorColor, 0.075);
        }
        polygon([[0, 0, 1], [10, 0, 1], [10, 10, 1], [0, 10, 1]], col('purple-mid'), 0.05);
        for (let i = 0; i <= 10; i += 2) { line([i, 0, 1], [i, 10, 1], this.gridColor); line([0, i, 1], [10, i, 1], this.gridColor); }
        for (const [a, b] of [[[0, 0, 5], [10, 0, 5]], [[0, 0, 5], [0, 10, 5]], [[10, 0, 5], [10, 10, 5]], [[0, 10, 5], [10, 10, 5]], [[10, 0, 0], [10, 0, 5]], [[0, 10, 0], [0, 10, 5]]]) line(a, b, this.gridColor, 1, [3, 3]);
        const crossings = [];
        for (const [a, b] of [[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[10, 10], [0, 10]], [[0, 10], [0, 0]]]) {
            const sa = score([...a, 1]), sb = score([...b, 1]);
            if (Math.abs(sa) < 1e-9) crossings.push([...a, 1]);
            if (sa * sb < 0) { const t = sa / (sa - sb); crossings.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), 1]); }
        }
        if (state.showBoundary && crossings.length >= 2) line(crossings[0], crossings[1], this.boundaryColor, 2);
        state.points.forEach(p => {
            const pos = [p.x, p.y, 1], selected = p === state.currentPoint;
            dot(pos, this.classColors[p.classLabel], selected ? 6 : 4);
            if ((score(pos) >= 0 ? 1 : 0) !== p.classLabel) { const q = project(...pos); ctx.beginPath(); ctx.arc(q.x, q.y, selected ? 9 : 6, 0, Math.PI * 2); ctx.strokeStyle = col('red'); ctx.lineWidth = 1; ctx.stroke(); }
        });
        for (const [end, name] of [[[11, 0, 0], 'x₁'], [[0, 11, 0], 'x₂'], [[0, 0, 5.7], 'x₀']]) { line([0, 0, 0], end, col('blue'), 1.25, [], true); label(end, name, col('blue')); }
        const weightOrigin = [10.8, 10.8, 0], weightScale = this.weightDragScale ?? 4 / Math.max(4, ...w.map(Math.abs));
        const onAxis = (i, value) => weightOrigin.map((v, k) => v + (i === k ? value * weightScale : 0));
        const axisNames = ['w₁', 'w₂', 'w₀'], markers = [];
        for (let i = 0; i < 3; i++) {
            const reach = Math.max(4 / weightScale, Math.abs(w[i]) + 1 / weightScale);
            line(onAxis(i, -reach), onAxis(i, reach), col('blue'), 1.25, [], true);
            const point = onAxis(i, w[i]); dot(point, this.vectorColor, 3); markers.push({ point, i });
            const hp = project(...point), hq = project(...onAxis(i, w[i] + 1));
            this.weightHandles.push({ i, p: hp, dx: hq.x - hp.x, dy: hq.y - hp.y, scale: weightScale });
        }
        dot(weightOrigin, col('blue'), 2); label(weightOrigin, '0', this.textColor, 6, 14);
        dot([0, 0, 1], col('purple-mid'), 3); label([0, 0, 1], '1', col('purple-mid'), -14, 3);
        if (state.showVector && mag > 1e-8) line(weightOrigin, w.map((a, i) => weightOrigin[i] + a * weightScale), this.vectorColor, 1.5, [], true);
        ctx.restore();
        // value labels in a stable rail, away from the crowded weight origin
        markers.map(m => ({ ...m, p: project(...m.point) })).sort((a, b) => a.p.y - b.p.y).forEach((m, row) => {
            const lx = 475, ly = 130 + row * 58;
            ctx.save(); ctx.strokeStyle = this.gridColor; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(m.p.x + 5, m.p.y); ctx.lineTo(lx - 14, ly - 4); ctx.lineTo(lx - 5, ly - 4); ctx.stroke();
            ctx.textAlign = 'left'; ctx.fillStyle = this.vectorColor; ctx.font = font(12); ctx.fillText(axisNames[m.i], lx, ly - 9);
            ctx.font = font(14, 'monospace', 'bold '); ctx.fillStyle = this.textColor; ctx.fillText(fmt(w[m.i]), lx, ly + 11); ctx.restore();
        });
        ctx.textAlign = 'left'; ctx.fillStyle = this.textColor; ctx.font = font(12);
        ctx.fillText(`Decision plane: ${fmt(state.bias)}x₀ + (${fmt(w[0])})x₁ + (${fmt(w[1])})x₂ = 0`, 15, 23);
        ctx.font = font(11);
        ctx.fillText('Data sheet: x₀ = 1   ·   Dark line: decision boundary', 15, 43);
        ctx.fillText('One scale for all weights. Arrow is perpendicular to the decision plane.', 15, H0 - 29);
        ctx.fillText('Drag: orbit · Shift-drag: pan · Scroll: zoom · Double-click: reset', 15, H0 - 12);
    }

    render3D(state) {
        const ctx = this.ctx, score = (x, y) => state.bias + state.weights[0] * x + state.weights[1] * y;
        const corners = [[0, 0], [10, 0], [10, 10], [0, 10]], extent = Math.max(1, ...corners.map(([x, y]) => Math.abs(score(x, y)))), camera = state.camera;
        const project = (x, y, z = 0) => {
            const a = x - 5, b = y - 5, c = z / extent * 2.5;
            const horizontal = a * Math.cos(camera.yaw) - b * Math.sin(camera.yaw), depth = a * Math.sin(camera.yaw) + b * Math.cos(camera.yaw);
            return { x: 280 + camera.panX + horizontal * 26 * camera.zoom, y: 215 + camera.panY + (depth * Math.sin(camera.pitch) - c * Math.cos(camera.pitch)) * 26 * camera.zoom };
        };
        this.project3d = project;
        const line = (a, b, color, width = 1) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
        const polygon = (vertices, color, alpha) => { ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath(); vertices.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); ctx.restore(); };
        const label = (text, p, color = this.textColor) => { ctx.font = font(11); ctx.textAlign = 'left'; const width = ctx.measureText(text).width, x = clamp(p.x, 8, W0 - width - 12), y = clamp(p.y, 83, H0 - 30); ctx.fillStyle = this.bg; ctx.fillRect(x - 3, y - 12, width + 6, 17); ctx.fillStyle = color; ctx.fillText(text, x, y); };
        polygon(corners.map(([x, y]) => project(x, y)), this.textColor, 0.06);
        for (let i = 0; i <= 10; i += 2) { line(project(i, 0), project(i, 10), this.gridColor); line(project(0, i), project(10, i), this.gridColor); }
        if (state.showBoundary) {
            polygon(corners.map(([x, y]) => project(x, y, score(x, y))), this.vectorColor, 0.2);
            for (let i = 0; i <= 10; i += 2) { line(project(i, 0, score(i, 0)), project(i, 10, score(i, 10)), this.vectorColor); line(project(0, i, score(0, i)), project(10, i, score(10, i)), this.vectorColor); }
            const h = boundaryHandles(state.weights, state.bias);
            if (h) { const dx = 2 * (h.rotate.x - h.center.x), dy = 2 * (h.rotate.y - h.center.y); line(project(h.center.x - dx, h.center.y - dy), project(h.center.x + dx, h.center.y + dy), this.boundaryColor, 2); }
        }
        const origin = project(0, 0);
        for (const [end, text] of [[project(11, 0), 'x₁'], [project(0, 11), 'x₂'], [project(0, 0, extent * 1.15), 'z (score)']]) { line(origin, end, this.textColor); label(text, { x: end.x + 5, y: end.y }); }
        line(origin, project(0, 0, -extent), this.textColor);
        label('0', { x: origin.x + 6, y: origin.y + 15 });
        state.points.forEach(p => {
            const base = project(p.x, p.y), top = project(p.x, p.y, score(p.x, p.y)), selected = p === state.currentPoint;
            if (selected || state.construction) { ctx.save(); ctx.globalAlpha = selected ? 1 : 0.22; ctx.setLineDash([3, 3]); line(base, top, this.classColors[p.classLabel], selected ? 2 : 1); ctx.restore(); }
            for (const [q, r] of [[base, selected ? 5 : 3], [top, selected ? 5 : 2]]) { ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fillStyle = this.classColors[p.classLabel]; ctx.fill(); }
            if (selected) label(`z = ${fmt(score(p.x, p.y))}`, { x: top.x + 10, y: top.y + 16 }, this.classColors[p.classLabel]);
        });
        const intercept = project(0, 0, state.bias);
        line(origin, intercept, this.vectorColor, 3);
        ctx.beginPath(); ctx.arc(intercept.x, intercept.y, 5, 0, Math.PI * 2); ctx.fillStyle = this.vectorColor; ctx.fill();
        label(`w₀ = ${fmt(state.bias)} at (0, 0, ${fmt(state.bias)})`, { x: intercept.x + 12, y: intercept.y + 5 }, this.vectorColor);
        if (state.construction) {
            // unit runs show each coefficient as a slope, anchored on the score surface
            [[0, this.classColors[0]], [1, this.classColors[1]]].forEach(([axis, color]) => {
                const x = axis === 0 ? 3 : 0, y = axis === 1 ? 3 : 0;
                const start = project(x, y, score(x, y)), run = project(x + (axis === 0 ? 1 : 0), y + (axis === 1 ? 1 : 0), score(x, y));
                const end = project(x + (axis === 0 ? 1 : 0), y + (axis === 1 ? 1 : 0), score(x, y) + state.weights[axis]);
                line(start, run, color, 2); line(run, end, color, 3); line(start, end, color, 1);
                label(`Δx${axis + 1} = 1`, { x: (start.x + run.x) / 2 - 25, y: Math.max(start.y, run.y) + 18 }, color);
                label(`Δz = w${axis + 1} = ${fmt(state.weights[axis])}`, { x: end.x + (axis === 0 ? 8 : -125), y: end.y - 12 }, color);
            });
            const sample = state.currentPoint;
            if (sample) {
                const z = score(sample.x, sample.y), top = project(sample.x, sample.y, z), key = [sample.x, sample.y, ...state.weights, state.bias].join(',');
                if (this.constructionKey !== key) { this.constructionKey = key; this.constructionStart = performance.now(); }
                const progress = reduced() ? 1 : Math.min(1, (performance.now() - this.constructionStart) / 1100), base = project(sample.x, sample.y);
                const q = { x: base.x + (top.x - base.x) * progress, y: base.y + (top.y - base.y) * progress };
                ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fillStyle = this.classColors[sample.classLabel]; ctx.fill();
                if (progress < 1) this.again = true;
            }
        }
        ctx.fillStyle = this.bg; ctx.globalAlpha = 0.96; ctx.fillRect(12, 8, W0 - 24, 54); ctx.globalAlpha = 1;
        ctx.font = font(11); ctx.textAlign = 'left'; ctx.fillStyle = this.textColor;
        ctx.fillText('Score surface: z = w₀ + w₁x₁ + w₂x₂', 22, 24);
        ctx.fillText('At x₁ = x₂ = 0, z = w₀. The marked point is the z-intercept.', 22, 42);
        ctx.fillText('Dark line: z = 0 · Drag: orbit · Shift-drag: pan · Scroll: zoom', 15, H0 - 12);
    }

    renderWeightSpace(state) {
        const ctx = this.ctx, p = state.currentPoint || state.points[0]; if (!p) return;
        const camera = state.camera, extent = Math.max(1, Math.abs(state.bias), ...state.weights.map(Math.abs)) * 1.3;
        const project = (w0, w1, w2) => {
            const horizontal = w1 * Math.cos(camera.yaw) - w2 * Math.sin(camera.yaw), depth = w1 * Math.sin(camera.yaw) + w2 * Math.cos(camera.yaw);
            return { x: 280 + camera.panX + horizontal / extent * 125 * camera.zoom, y: 215 + camera.panY + (depth * Math.sin(camera.pitch) - w0 * Math.cos(camera.pitch)) / extent * 125 * camera.zoom };
        };
        this.project3d = null;
        const line = (a, b, color, width = 1) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
        // a sample defines a plane in weight space: w₀ + x₁w₁ + x₂w₂ = 0
        const normal = [1, p.x, p.y], length = Math.hypot(...normal), nv = normal.map(v => v / length);
        const u = [-p.x, 1, 0], ul = Math.hypot(...u); u.forEach((v, i) => { u[i] = v / ul; });
        const v = [nv[1] * u[2] - nv[2] * u[1], nv[2] * u[0] - nv[0] * u[2], nv[0] * u[1] - nv[1] * u[0]];
        const vertices = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => project(...u.map((value, i) => extent * (a * value + b * v[i]))));
        ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = this.vectorColor; ctx.beginPath(); vertices.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); ctx.fill(); ctx.restore();
        vertices.forEach((q, i) => line(q, vertices[(i + 1) % 4], this.vectorColor));
        const origin = project(0, 0, 0); ctx.font = font(12); ctx.textAlign = 'left';
        for (let i = 0; i < 3; i++) {
            const a = [0, 0, 0], b = [0, 0, 0]; a[i] = -extent; b[i] = extent;
            const end = project(...b); line(project(...a), end, this.textColor); ctx.fillStyle = this.textColor; ctx.fillText(['w₀', 'w₁', 'w₂'][i], end.x + 5, end.y);
        }
        const current = [state.bias, ...state.weights], tip = project(...current);
        line(origin, tip, this.vectorColor, 3); ctx.beginPath(); ctx.arc(tip.x, tip.y, 5, 0, Math.PI * 2); ctx.fillStyle = this.vectorColor; ctx.fill();
        const s = current.reduce((sum, w, i) => sum + w * normal[i], 0), foot = current.map((w, i) => w - s / length * nv[i]);
        ctx.setLineDash([4, 3]); line(tip, project(...foot), this.vectorColor); ctx.setLineDash([]);
        ctx.fillText(`w = (${current.map(w => fmt(w)).join(', ')})`, clamp(tip.x + 9, 10, W0 - 190), Math.max(90, tip.y - 12));
        ctx.fillStyle = this.textColor;
        ctx.fillText('Weight space: axes are parameters, not input features', 15, 22);
        ctx.fillText(`Selected sample’s zero-score plane: w₀ + ${fmt(p.x)}w₁ + ${fmt(p.y)}w₂ = 0`, 15, 42);
        ctx.fillText(`Current weights give z = ${fmt(s)} → prediction ${Number(s >= 0)}`, 15, 62);
        ctx.fillText('Drag: orbit · Shift-drag: pan · Scroll: zoom · Double-click: reset', 15, H0 - 12);
    }
}

const scene = new Scene();

// ---- local motion: the camera, the boundary sliding to its update, playback ----

const speedScale = viz => Math.max(0.4, (11 - viz.ui.speed) / 5);

const cam = { shown: null, from: null, to: null, t0: 0, raf: 0 };
function shownCamera(s, redraw) {
    const target = fullCamera(s);
    if (!cam.to) cam.shown = cam.to = target;
    if (Object.keys(target).some(k => target[k] !== cam.to[k])) {
        const far = Math.abs(Math.atan2(Math.sin(target.yaw - cam.shown.yaw), Math.cos(target.yaw - cam.shown.yaw))) + Math.abs(target.pitch - cam.shown.pitch)
            + Math.abs(target.sideBlend - cam.shown.sideBlend) + Math.abs(target.zoom - cam.shown.zoom) > 0.15;
        cam.from = cam.shown; cam.to = target; cam.t0 = far && !reduced() ? performance.now() : 0;
    }
    if (!cam.t0) { cam.shown = cam.to; return cam.shown; }
    const t = clamp((performance.now() - cam.t0) / 650, 0, 1), e = t * t * (3 - 2 * t);
    cam.shown = blendCamera(cam.from, cam.to, e);
    cancelAnimationFrame(cam.raf);
    if (t < 1) cam.raf = requestAnimationFrame(redraw); else cam.t0 = 0;
    return cam.shown;
}

/** The boundary slides from the weights before an update to those after it (as the old page did). */
const slide = { k: -2, t0: 0, step: null, raf: 0, params: null };
function slideFor(s, d, viz, redraw) {
    const st = d.step;
    if (!st || s.sel >= 0) { slide.step = null; slide.k = st ? st.k : -1; return null; }
    if (st.k !== slide.k) {
        const fresh = st.error && (st.phase === 'update' || (st.phase === 'redraw' && slide.k !== st.k - 1));
        slide.k = st.k; slide.step = fresh && !reduced() ? st : null; slide.t0 = performance.now();
    }
    if (!slide.step) return null;
    const t = Math.min(1, (performance.now() - slide.t0) / (650 * speedScale(viz))), e = t * t * (3 - 2 * t);
    const w = slide.step.before.map((v, i) => v + (slide.step.after[i] - v) * e);
    cancelAnimationFrame(slide.raf);
    if (t < 1) slide.raf = requestAnimationFrame(redraw); else slide.step = null;
    slide.params = t < 1 ? w : null;
    updateAnimatedMath(viz, slide.params);
    return t < 1 ? { w, previous: { weights: st.before.slice(0, 2), bias: st.before[2] } } : null;
}

let timer = 0, ticking = false;
const PHASE_DELAY = { activation: 1700, prediction: 1100, update: 1100, redraw: 650 };
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (timer) return stop(viz);
    if (!viz.derived().run.steps) return;
    if (viz.state.step >= viz.derived().run.steps - 1) { ticking = true; viz.set({ step: -1, sel: -1 }); ticking = false; }
    viz.setUI({ playing: true });
    const done = () => { timer = 0; viz.setUI({ playing: false }); };
    const tick = () => {
        const steps = viz.derived().run.steps;
        if (viz.state.step >= steps - 1) return done();
        ticking = true; viz.set({ step: viz.state.step + 1, sel: -1 }); ticking = false;
        if (viz.state.step >= steps - 1) return done();
        timer = setTimeout(tick, PHASE_DELAY[viz.derived().step.phase] * speedScale(viz));   // dwell on the step shown
    };
    timer = setTimeout(tick, 120);
}

function showMath() {
    if (document.documentElement.dataset.embed) return;
    document.querySelector('.info-panel-tabs [data-tab="math"]')?.click();
}

// ---- the plot ----

let pointCache = { src: null, objs: [] };
const objects = points => {
    if (pointCache.src !== points) pointCache = { src: points, objs: points.map(([x, y, c], i) => ({ x, y, classLabel: c, i })) };
    return pointCache.objs;
};

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!el.dataset.bound) { el.dataset.bound = '1'; bindPlot(canvas, viz); }
    const { ctx, width, height } = fitCanvas(canvas);
    frame.k = Math.min(width / W0, height / H0); frame.ox = (width - W0 * frame.k) / 2; frame.oy = (height - H0 * frame.k) / 2;
    const redraw = () => renderPlot(el, viz.state, viz.derived(), viz);
    const anim = slideFor(s, d, viz, redraw);
    const w = anim ? anim.w : d.w, pts = objects(d.points);
    ctx.clearRect(0, 0, width, height);
    ctx.save(); ctx.translate(frame.ox, frame.oy); ctx.scale(frame.k, frame.k);
    scene.again = false;
    scene.render(ctx, {
        view: s.view, points: pts, weights: [w[0], w[1]], bias: w[2], previous: anim ? anim.previous : null,
        currentPoint: d.focus >= 0 ? pts[d.focus] : null, misclassifiedSet: new Set(anim ? misclassified(d.points, w) : d.wrong),
        showBoundary: s.boundary, showVector: s.vector, showMargin: s.margin, components: s.components, direct: s.direct,
        construction: s.construction, preset: s.camera, camera: is3d(s.view) ? shownCamera(s, redraw) : fullCamera(s),
    });
    ctx.restore();
    if (scene.again) requestAnimationFrame(redraw);
    const wrong = anim ? misclassified(d.points, w).length : d.wrong.length, total = d.points.length;
    el.querySelector('.pc-status').textContent = total
        ? `${total - wrong}/${total} correct · ${wrong} misclassified · ${d.step ? `Epoch ${d.step.epoch}, ${d.step.phase}` : 'Ready to train'}`
        : 'No points: add some in the Controls tab (Canvas: Add class 0 / 1).';
    el.querySelector('.pc-hint').textContent = {
        '2d': 'Select a point · Drag the round handle to shift the boundary · Drag the square handle to rotate',
        projection: 'Select a point to see its projection onto the weight direction.',
        '3d': 'Drag to orbit · Shift-drag to pan · Scroll to zoom · Double-click to reset the view',
        weights: 'Each point is a plane in weight space; the arrow is the current weights.',
        'shared-box': 'Drag a weight marker to change that weight · Drag elsewhere to orbit',
        'shared-score': 'Drag an arrow head to change that weight · Drag elsewhere to orbit',
    }[s.view];
}

function bindPlot(canvas, viz) {
    let drag = null;
    const params = () => viz.derived().w.slice();
    const setStart = w => viz.set({ start: w.map(v => r4(clamp(v, -W_MAX, W_MAX))), step: -1 });
    const nearestPoint = (p, project, within) => {
        let best = null;
        viz.derived().points.forEach(([x, y], i) => { const q = project(x, y); if (!q) return; const dist = Math.hypot(q.x - p.x, q.y - p.y) * frame.k; if (dist < within && (!best || dist < best.dist)) best = { i, dist }; });
        return best;
    };
    const freeze = () => (viz.state.start ? {} : { start: startOf(viz.state) });   // edits to the data keep the starting weights
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        stop(viz);
        const s = viz.state, p = toRef(canvas, e);
        if (s.view === '2d') {
            if (p.x < PLOT.x || p.x > PLOT.x + PLOT.width || p.y < PLOT.y || p.y > PLOT.y + PLOT.height) return;
            const q = { x: SCALE * clamp((p.x - PLOT.x) / PLOT.width, 0, 1), y: SCALE * clamp(1 - (p.y - PLOT.y) / PLOT.height, 0, 1) };
            const tool = viz.ui.tool, w = params(), pts = pointsOf(s);
            const hit = nearestPoint(p, (x, y) => scene.dataToCanvas(x, y), 14);
            const handles = boundaryHandles([w[0], w[1]], w[2]);
            const near = h => h && Math.hypot(...Object.values(scene.dataToCanvas(h.x, h.y)).map((v, i) => v - [p.x, p.y][i])) * frame.k < 16;
            const rotateHandle = near(handles?.rotate), moveHandle = near(handles?.center);
            if (tool === 'add0' || tool === 'add1') {
                if (pts.length >= MAX_POINTS) return;
                viz.set({ ...freeze(), dataset: 'custom', points: [...pts, [Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000, Number(tool.slice(-1))]], step: -1, sel: pts.length });
                return;
            }
            if (hit && tool !== 'rotate' && !rotateHandle && !moveHandle) {
                if (tool === 'relabel') viz.set({ ...freeze(), dataset: 'custom', points: pts.map((pt, i) => (i === hit.i ? [pt[0], pt[1], 1 - pt[2]] : pt)), step: -1, sel: hit.i });
                else { viz.set({ sel: hit.i }); showMath(); }
                return;
            }
            if (tool === 'inspect' || tool === 'rotate') {
                const mag = Math.hypot(w[0], w[1]);
                const pxPerUnit = PLOT.width / SCALE * frame.k, dist = Math.abs(w[0] * q.x + w[1] * q.y + w[2]) / mag * pxPerUnit;
                if (mag > 1e-8 && (dist < 16 || e.shiftKey || tool === 'rotate' || rotateHandle || moveHandle)) {
                    const offset = (w[0] * 5 + w[1] * 5 + w[2]) / (mag * mag);
                    const pivot = handles?.center || { x: 5 - w[0] * offset, y: 5 - w[1] * offset };
                    drag = { kind: 'boundary', q, w, pivot, rotate: e.shiftKey || tool === 'rotate' || rotateHandle };
                    canvas.setPointerCapture(e.pointerId);
                }
            }
            return;
        }
        if (s.view === 'projection') { const hit = nearestPoint(p, (x, y) => scene.projectionToCanvas?.(x, y), 18); if (hit) viz.set({ sel: hit.i }); return; }
        if (s.view === 'shared-box' || s.view === 'shared-score') {
            const hit = scene.weightHandles.map(h => ({ ...h, dist: Math.hypot(h.p.x - p.x, h.p.y - p.y) * frame.k })).sort((a, b) => a.dist - b.dist)[0];
            if (hit && hit.dist < 12 && Math.hypot(hit.dx, hit.dy) > 0.1) {
                drag = { kind: 'weight', handle: hit, p, w: params() };
                scene.weightDragExtent = hit.extent; scene.weightDragScale = hit.scale;
                canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing';
                return;
            }
        }
        const c = fullCamera(s);
        drag = { kind: 'camera', e0: { x: e.clientX, y: e.clientY }, c, pan: e.shiftKey, moved: false, p };
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
        if (!drag) {
            if (viz.state.view === 'shared-box' || viz.state.view === 'shared-score') {
                const p = toRef(canvas, e);
                canvas.style.cursor = scene.weightHandles.some(h => Math.hypot(h.p.x - p.x, h.p.y - p.y) * frame.k < 12) ? 'grab' : '';
            }
            return;
        }
        if (drag.kind === 'weight') {
            const p = toRef(canvas, e), h = drag.handle, delta = ((p.x - drag.p.x) * h.dx + (p.y - drag.p.y) * h.dy) / (h.dx * h.dx + h.dy * h.dy);
            const w = drag.w.slice(), idx = h.i === 2 ? 2 : h.i; w[idx] = clamp(drag.w[idx] + delta, -W_MAX, W_MAX);
            setStart(w); return;
        }
        if (drag.kind === 'camera') {
            const dx = e.clientX - drag.e0.x, dy = e.clientY - drag.e0.y, s = viz.state, c = drag.c;
            if (Math.hypot(dx, dy) > 3) drag.moved = true;
            if (!drag.moved) return;
            const cam = { yaw: c.yaw, pitch: c.pitch, zoom: c.zoom, pan: [c.panX, c.panY] };
            if (drag.pan) cam.pan = [c.panX + dx / frame.k, c.panY + dy / frame.k];
            else if (s.camera === 'side') cam.yaw = c.yaw + dx * 0.008;
            else if (s.camera !== 'top') { cam.yaw = c.yaw + dx * 0.008; cam.pitch = clamp(c.pitch + dy * 0.008, -1.5, 1.5); }
            viz.set({ cam }); return;
        }
        // the boundary: shift it along its normal, or turn it about the round handle
        const p = toRef(canvas, e), q = { x: SCALE * (p.x - PLOT.x) / PLOT.width, y: SCALE * (1 - (p.y - PLOT.y) / PLOT.height) }, { w, pivot } = drag;
        let weights = [w[0], w[1]], bias;
        if (drag.rotate) {
            const angle = Math.atan2(q.y - pivot.y, q.x - pivot.x) - Math.atan2(drag.q.y - pivot.y, drag.q.x - pivot.x), c = Math.cos(angle), sn = Math.sin(angle);
            weights = [w[0] * c - w[1] * sn, w[0] * sn + w[1] * c]; bias = -weights[0] * pivot.x - weights[1] * pivot.y;
        } else bias = w[2] - w[0] * (q.x - drag.q.x) - w[1] * (q.y - drag.q.y);
        setStart([...weights, bias]);
    });
    const release = e => {
        if (!drag) return;
        const d = drag; drag = null; canvas.style.cursor = '';
        if (d.kind === 'camera' && !d.moved && e.type === 'pointerup' && viz.state.view !== 'weights' && scene.project3d) {
            const hit = nearestPoint(d.p, (x, y) => scene.project3d(x, y), 18);
            if (hit) viz.set({ sel: hit.i });
        }
    };
    canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release); canvas.addEventListener('lostpointercapture', release);
    canvas.addEventListener('wheel', e => {
        if (!is3d(viz.state.view)) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1, c = fullCamera(viz.state);
        viz.set({ cam: { yaw: c.yaw, pitch: c.pitch, zoom: clamp(c.zoom * Math.exp(-e.deltaY * unit * 0.001), 0.3, 5), pan: [c.panX, c.panY] } });
    }, { passive: false });
    canvas.addEventListener('dblclick', () => { if (is3d(viz.state.view)) { scene.weightDragExtent = scene.weightDragScale = undefined; viz.set({ cam: null }); } });
}

// ---- the playback bar ----

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="pc-play"><div class="btn-group btn-group-sm"><button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="back"><i class="fa fa-step-backward"></i> Back</button>'
            + '<button type="button" class="btn btn-default" data-act="reset" title="Back to the starting weights; the data stay"><i class="fa fa-undo"></i> Reset</button></div>'
            + '<span class="pc-speed" role="group" aria-label="Speed"><span>Speed</span><button type="button" class="btn btn-default btn-sm" data-act="slower" aria-label="Slower">−</button><output></output><button type="button" class="btn btn-default btn-sm" data-act="faster" aria-label="Faster">+</button></span>'
            + '<span class="pc-next"><label for="pc-step-by">Step by</label><select id="pc-step-by" class="form-control input-sm">'
            + '<option value="mistake">Mistake</option><option value="sample">Sample</option><option value="epoch">Epoch</option><option value="phase">Calculation</option></select>'
            + '<button type="button" class="btn btn-default btn-sm" data-act="next">Next <i class="fa fa-arrow-right"></i></button></span></div>'
            + '<p class="pc-note">Calculation steps through the weighted sum, prediction, update and redraw. Mistake pauses before an update; Sample shows its result.</p>';
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
            if (a === 'play') return play(viz);
            stop(viz);
            const k = viz.state.step, run = viz.derived().run;
            if (a === 'back') viz.set({ step: Math.max(-1, k - 1), sel: -1 });
            else if (a === 'reset') viz.set({ step: -1, sel: -1 });
            else if (a === 'next') { viz.set({ step: nextStep(run, k, viz.ui.stepBy), sel: -1 }); showMath(); }
            else viz.setUI({ speed: clamp(viz.ui.speed + (a === 'faster' ? 1 : -1), 1, 10) });
        });
        el.querySelector('#pc-step-by').addEventListener('change', e => viz.setUI({ stepBy: e.target.value }));
    }
    const ui = viz.ui, run = d.run, atEnd = s.step >= run.steps - 1;
    const pb = el.querySelector('[data-act="play"]');
    pb.innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    pb.disabled = !run.steps;
    el.querySelector('[data-act="back"]').disabled = ui.playing || s.step < 0;
    el.querySelector('[data-act="next"]').disabled = !run.steps || atEnd;
    el.querySelector('#pc-step-by').value = ui.stepBy;
    el.querySelector('output').textContent = ui.speed;
}

function renderBadge(el, s, d) {
    el.textContent = d.step ? `Epoch ${d.step.epoch} / ${s.epochs} · Sample ${d.step.index} / ${d.step.total}` : `Epoch 0 / ${s.epochs}`;
}

function renderHistory(el, s, d) {
    const h = T.history(d.history, s.epochs), svg = el.querySelector('svg');
    svg.innerHTML = h.svg; svg.style.display = h.svg ? '' : 'none';
    el.querySelector('.pc-history-caption').textContent = h.caption;
}

// ---- the weights (Controls tab) ----

function renderWeights(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="pc-weights">' + [['w₁', 'Weight x₁'], ['w₂', 'Weight x₂'], ['b', 'Bias']].map(([short, long], i) =>
            `<label class="pc-w"><span title="${long}">${short}</span><input type="number" step="0.05" min="${-W_MAX}" max="${W_MAX}" class="form-control input-sm" data-w="${i}" aria-label="${long}"></label>`).join('') + '</div>'
            + '<p class="pc-note">Editing a weight starts a new run from the weights shown. Training settings and Reset keep the data and the starting weights.</p>';
        el.addEventListener('change', e => {
            const i = Number(e.target.dataset.w), v = Number(e.target.value);
            if (!e.target.value || !Number.isFinite(v) || Math.abs(v) > W_MAX) return viz.set({});
            stop(viz);
            const w = viz.derived().w.slice(); w[i] = v;
            viz.set({ start: w.map(r4), step: -1 });
        });
    }
    el.querySelectorAll('[data-w]').forEach(input => { if (document.activeElement !== input) input.value = r4(d.w[Number(input.dataset.w)]); });
}

// ---- the Step list and Metrics tabs ----

function renderSteps(el, s, d) {
    el.querySelectorAll('[data-phase]').forEach(li => li.classList.toggle('active', !!d.step && li.dataset.phase === d.step.phase));
}

function status(s, d) {
    if (!d.points.length) return 'No data';
    if (!d.step) return NON_SEPARABLE[s.dataset] ? 'Ready (non-separable data)' : 'Ready';
    if (d.finished) return d.run.converged ? 'Converged!' : 'Finished';
    if (d.step.phase === 'update') return d.step.error ? 'Update applied' : 'No update (correct)';
    return 'Training';
}

function renderMetrics(el, s, d) {
    const st = d.step, n = v => fmt(v), set = (k, v) => { const c = el.querySelector(`[data-m="${k}"]`); if (c) c.textContent = v; };
    set('epoch', st ? st.epoch : 0); set('step', st ? `${st.index} / ${st.total}` : 0); set('mistakes', st ? st.mistakes : 0);
    set('accuracy', `${Math.round(d.accuracy * 100)}%`); set('weights', `[${n(d.w[0])}, ${n(d.w[1])}]`); set('bias', n(d.w[2])); set('status', status(s, d));
    const p = st ? d.points[st.point] : null;
    set('sample', p ? `(${n(p[0])}, ${n(p[1])})` : '-'); set('activation', st ? n(st.z) : '-'); set('prediction', st ? st.predicted : '-'); set('target', st ? st.target : '-');
}

// ---- the Math tab: the point, the walkthrough, the update ----

const motion = { timers: [], anims: [], els: [], resets: [], point: null };
let walkKey = null, walkV = null;

function teachV(d, params, animating) {
    const t = d.teach;
    return t && { ...t, params: params || d.w, animating: !!animating };
}

function renderMath(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.querySelectorAll('.pc-section-toggle').forEach(button => button.addEventListener('click', () => {
            cancelMotion();
            const open = button.getAttribute('aria-expanded') !== 'true';
            button.setAttribute('aria-expanded', String(open));
            el.querySelector('#' + button.getAttribute('aria-controls')).hidden = !open;
            button.querySelector('.pc-section-chevron').textContent = open ? '▾' : '▸';
        }));
        el.querySelector('#pc-view-select').addEventListener('change', e => { cancelMotion(); viz.set({ mathView: e.target.value }); });
        el.querySelector('#perceptron-sample-values').addEventListener('click', e => {
            const row = e.target.closest('[data-point]'); if (row) { stop(viz); viz.set({ sel: Number(row.dataset.point) }); }
        });
        el.querySelector('.pc-point-nav').addEventListener('click', e => {
            const dir = Number(e.target.closest('[data-dir]')?.dataset.dir); if (!dir) return;
            const dd = viz.derived(); if (!dd.points.length) return;
            stop(viz); viz.set({ sel: (Math.max(0, dd.focus) + dir + dd.points.length) % dd.points.length });
        });
        el.querySelector('#perceptron-live-math').addEventListener('toggle', e => { if (e.target.tagName === 'DETAILS') el.dataset.workingOpen = e.target.open ? '1' : ''; }, true);
    }
    el.querySelector('#pc-view-select').value = s.mathView;
    for (const name of Object.keys(MATH_VIEWS)) el.querySelector(`#pc-${name}-view`).hidden = name !== s.mathView;
    const v = teachV(d, slide.params, !!slide.params);
    const counter = el.querySelector('#pc-point-counter');
    if (!v) {
        counter.textContent = 'No points';
        for (const id of ['perceptron-sample-values', 'pc-diagram-view', 'pc-code-view', 'pc-matrix-view', 'pc-weight-equations', 'perceptron-live-math']) el.querySelector('#' + id).innerHTML = '';
        el.querySelector('#pc-walkthrough-caption').textContent = 'Add points to follow a prediction.';
        walkKey = null; return;
    }
    counter.textContent = `Point ${d.focus + 1} / ${d.points.length}`;
    // the data table, with the followed point
    const panel = el.querySelector('#perceptron-sample-values'), tableKey = JSON.stringify([d.points, d.focus]);
    if (panel.dataset.key !== tableKey) {
        panel.dataset.key = tableKey;
        const n = x => fmt(x);
        panel.innerHTML = `<div class="pc-data-scroll"><table class="table table-condensed pc-data-table"><thead><tr><th scope="col">Point</th><th scope="col">x₀</th><th scope="col">x₁</th><th scope="col">x₂</th><th scope="col">y</th></tr></thead><tbody>${d.points.map(([x, y, c], i) => {
            const on = i === d.focus;
            return `<tr data-point="${i}" ${on ? 'class="pc-data-current" aria-current="true"' : ''}><th scope="row"><span class="pc-table-point-dot" style="background:${col('class-' + c)};visibility:${on ? 'visible' : 'hidden'}" aria-hidden="true"></span>${i + 1}</th><td>1</td><td>${on ? `<strong>${n(x)}</strong>` : n(x)}</td><td>${on ? `<strong>${n(y)}</strong>` : n(y)}</td><td>${c}</td></tr>`;
        }).join('')}</tbody></table></div>`;
        const row = panel.querySelector('.pc-data-current'), scroller = panel.querySelector('.pc-data-scroll');
        if (row) requestAnimationFrame(() => { scroller.scrollTop = Math.max(0, (d.focus - 2) * row.getBoundingClientRect().height); });
    }
    const key = JSON.stringify([v.phase, v.before, v.x, v.y, v.lr, v.target, v.error]);
    if (key !== walkKey) {
        walkKey = key;
        el.querySelector('#pc-weight-equations').innerHTML = T.equations(v);
        el.querySelector('#pc-diagram-view').innerHTML = T.diagram(v, col);
        el.querySelector('#pc-matrix-view').innerHTML = T.matrix(v);
        el.querySelector('#pc-code-view').innerHTML = T.pseudocode(v);
        queueMotion(v, d, s);
    }
    el.querySelector('#pc-walkthrough-caption').textContent = T.caption(v);
    el.querySelector('#perceptron-live-math').innerHTML = T.working(v, col, !!el.dataset.workingOpen);
    walkV = v;
}

/** While the boundary slides, the walkthrough's weights and caption follow it. */
function updateAnimatedMath(viz, params) {
    const el = document.getElementById('pc-math'); if (!el || !walkV || walkV.phase !== 'update') return;
    const v = { ...walkV, params: params || viz.derived().w, animating: !!params };
    el.querySelector('#pc-walkthrough-caption').textContent = T.caption(v);
}

function cancelMotion() {
    motion.timers.forEach(clearTimeout); motion.anims.forEach(a => a.cancel()); motion.els.forEach(e => e.remove()); motion.resets.forEach(r => r());
    motion.timers = []; motion.anims = []; motion.els = []; motion.resets = [];
}

/** The old page's moving values: inputs fly from the plot into the table and the neuron, then each stage plays out. */
function queueMotion(v, d, s) {
    cancelMotion();
    if (v.inspecting || reduced() || !vizRef) return;
    const scale = speedScale(vizRef);
    const later = (delay, fn) => motion.timers.push(setTimeout(fn, delay * scale));
    const animate = (element, frames, duration = 450, delay = 0) => { if (!element?.animate) return null; const a = element.animate(frames, { duration: duration * scale, delay: delay * scale, easing: 'cubic-bezier(.22,.7,.25,1)', fill: 'none' }); motion.anims.push(a); return a; };
    const revealLater = (element, delay) => { if (!element) return; const text = element.textContent; element.textContent = '…'; const restore = () => { element.textContent = text; }; motion.resets.push(restore); later(delay, restore); };
    const pulse = element => animate(element, [{ opacity: 0.35, filter: 'brightness(1.4)' }, { opacity: 1, filter: 'brightness(1)' }, { opacity: 1 }], 500);
    const center = element => { const r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
    const fly = (text, from, to, duration = 450) => {
        const pill = document.createElement('span'); pill.className = 'pc-flying-value'; pill.textContent = text; pill.setAttribute('aria-hidden', 'true');
        pill.style.left = from.x + 'px'; pill.style.top = from.y + 'px'; document.body.appendChild(pill); motion.els.push(pill);
        const dx = to.x - from.x, dy = to.y - from.y;
        const a = animate(pill, [{ transform: 'translate(-50%,-50%) scale(.8)', opacity: 0 }, { transform: `translate(calc(-50% + ${dx * 0.35}px),calc(-50% + ${dy * 0.35 - 18}px)) scale(1.08)`, opacity: 1, offset: 0.4 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(1)`, opacity: 0 }], duration);
        if (a) a.finished.then(() => pill.remove()).catch(() => {}); else pill.remove();
    };
    later(0, () => {
        const panel = document.getElementById('perceptron-sample-values');
        if (!panel || !panel.getClientRects().length) return;
        const values = panel.querySelectorAll('strong'), diagram = document.getElementById('pc-diagram-view'), svg = diagram.querySelector('svg');
        const node = name => diagram.querySelector(`[data-motion="${name}"]`);
        const point = (x, y) => { const r = svg.getBoundingClientRect(); return { x: r.x + x / 530 * r.width, y: r.y + y / 280 * r.height }; };
        const newPoint = motion.point !== v.point; motion.point = v.point;
        if (newPoint && values.length === 2) {
            const canvas = document.querySelector('#pc-plot canvas'), p = scene.project3d ? scene.project3d(v.x, v.y) : s.view === '2d' ? scene.dataToCanvas(v.x, v.y) : null;
            if (canvas && p && canvas.getClientRects().length) { const origin = toScreen(canvas, p); [v.x, v.y].forEach((value, i) => fly(fmt(value), origin, center(values[i]), 400)); }
            values.forEach(e => pulse(e));
        }
        if (diagram.hidden) { document.querySelectorAll('.pc-pseudocode li.active').forEach(e => animate(e, [{ transform: 'translateX(-8px)', opacity: 0.3 }, { transform: 'translateX(0)', opacity: 1 }], 500)); return; }
        if (!svg.getClientRects().length) return;
        if (v.phase === 'activation' || newPoint) {
            const delay = newPoint ? 400 : 0;
            revealLater(node('sum')?.querySelector('.pc-number'), delay + 900);
            later(delay, () => { if (values.length === 2) [v.x, v.y].forEach((value, i) => fly(fmt(value), center(values[i]), point(43, i ? 220 : 130))); pulse(node('input1')); pulse(node('input2')); });
            later(delay + 450, () => {
                fly(fmt(v.x * v.before[0]), point(153, 130), point(206, 130));
                fly(fmt(v.y * v.before[1]), point(144.4, 201.1), point(206, 130));
                fly(fmt(v.before[2]), point(144.4, 58.9), point(206, 130));
            });
            later(delay + 900, () => pulse(node('sum')));
        } else if (v.phase === 'prediction') {
            const dot = node('step-dot'), trace = node('step-trace'), x = Number(dot.getAttribute('cx')), y = Number(dot.getAttribute('cy'));
            fly(fmt(v.z), point(206, 130), point(x, 130), 300);
            animate(dot, [{ transform: `translateY(${130 - y}px)`, opacity: 0 }, { transform: `translateY(${130 - y}px)`, opacity: 1, offset: 0.35 }, { transform: 'translateY(0)', opacity: 1 }], 700);
            animate(trace, [{ strokeDasharray: '100', strokeDashoffset: 100, opacity: 0 }, { strokeDasharray: '100', strokeDashoffset: 100, opacity: 1, offset: 0.35 }, { strokeDasharray: '100', strokeDashoffset: 0, opacity: 1 }], 700);
            later(700, () => fly(String(v.predicted), point(313, y), point(402, 160 - v.predicted * 60), 300));
            later(800, () => pulse(node('output')));
        } else if (v.phase === 'update') {
            if (v.error) {
                [v.delta[0], v.delta[1], v.delta[2]].forEach((value, i) => {
                    const target = node(['weight1', 'weight2', 'bias'][i]); if (!target) return;
                    fly((value >= 0 ? '+' : '') + fmt(value), point(402, 130), center(target), 600);
                    later(600, () => pulse(target));
                });
            } else pulse(node('output'));
        } else if (v.phase === 'redraw') {
            pulse(svg); pulse(document.querySelector('#pc-plot .pc-status'));
        }
    });
}

// ---- the page ----

const TOOLS = [
    { value: 'inspect', label: 'Inspect / drag boundary' }, { value: 'rotate', label: 'Rotate boundary' },
    { value: 'add0', label: 'Add class 0' }, { value: 'add1', label: 'Add class 1' }, { value: 'relabel', label: 'Relabel point' },
];
const restart = { step: -1, sel: -1 };

const viz = vizRef = defineViz({
    id: 'perceptron',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { tool: 'inspect', playing: false, speed: 6, stepBy: 'phase' },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#pc-badge', render: renderBadge },
        display: {
            el: '#pc-display',
            controls: [[
                { type: 'select', key: 'dataset', label: 'Data', options: Object.entries(DATASETS).map(([value, label]) => ({ value, label })),
                  patch: v => ({ dataset: v, points: v === 'custom' ? [] : null, start: null, ...restart }) },
                { type: 'select', key: 'view', label: 'View', options: Object.entries(VIEWS).map(([value, label]) => ({ value, label })),
                  patch: v => { scene.weightDragExtent = scene.weightDragScale = undefined; return { view: v, cam: null }; } },
                { type: 'segmented', key: 'camera', label: 'Camera', options: [{ value: 'orbit', label: 'Orbit' }, { value: 'side', label: 'Side' }, { value: 'top', label: 'Top-down' }],
                  patch: v => ({ camera: v, cam: null }), hidden: s => !is3d(s.view) },
                { type: 'toggle', key: 'construction', label: 'Construction', hidden: s => s.view !== '3d' },
            ]],
        },
        plot: { el: '#pc-plot', figure: true, render: renderPlot },
        play: { el: '#pc-play', render: renderPlay },
        history: { el: '#pc-history', render: renderHistory },
        tool: { el: '#pc-tool', controls: [[{ type: 'select', key: 'tool', label: 'Canvas', options: TOOLS }]] },
        weights: { el: '#pc-weights', render: renderWeights },
        settings: {
            el: '#pc-settings',
            controls: [
                [{ type: 'stepper', key: 'n', label: 'Points', min: 8, max: 200, step: 4, patch: v => ({ n: v, start: null, ...restart }), hidden: s => s.dataset === 'custom' },
                 { type: 'button', label: 'New data', icon: 'fa-random', onClick: v => { stop(v); v.set(s => ({ seed: s.seed + 1, points: s.dataset === 'custom' ? s.points : null, start: s.dataset === 'custom' ? s.start : null, ...restart })); } }],
                [{ type: 'select', key: 'init', label: 'Init', options: [{ value: 'random', label: 'Crossing the data' }, { value: 'zero', label: 'Zero' }], patch: v => ({ init: v, start: null, ...restart }) }],
                [{ type: 'slider', key: 'lr', label: 'Learning rate', min: 0.001, max: 1, step: 0.001, format: v => v.toFixed(3), patch: v => ({ lr: v, ...restart }) }],
                [{ type: 'stepper', key: 'epochs', label: 'Epochs', min: 1, max: 50, patch: v => ({ epochs: v, ...restart }) },
                 { type: 'toggle', key: 'shuffle', label: 'Shuffle each epoch', patch: v => ({ shuffle: v, ...restart }) }],
                [{ type: 'toggle', key: 'boundary', label: 'Boundary' }, { type: 'toggle', key: 'vector', label: 'Weight vector' }, { type: 'toggle', key: 'margin', label: 'Score ±1' }],
                [{ type: 'toggle', key: 'components', label: 'Component arrows' }, { type: 'toggle', key: 'direct', label: 'Direct projection' }],
            ],
        },
        steps: { el: '#pc-steps', render: renderSteps },
        metrics: { el: '#pc-metrics', render: renderMetrics },
        math: { el: '#pc-math', render: renderMath },
    },
});

viz.on('change', () => { if (timer && !ticking) stop(viz); });
window.addEventListener('scroll', cancelMotion, { passive: true });
window.addEventListener('resize', cancelMotion);
