/**
 * Computation graph, on the viz runtime (see VIZ_RUNTIME.md). The networks, the nested loss, the chain, the gradient
 * and the numbers are in computation-graph-model.js.
 *
 * Parts: graph (figure: the network as Eric draws it, each block its equation and shape, on a grid of rows and
 * columns; in c.) and d.) beside a backward copy, ∂L/∂ each block, where every path from L back to the picked
 * parameter runs red, each arrow a factor), answer (the current part answered, as the key would), code (the network
 * in PyTorch); question (a.–d., atop the answer, in the Answer tab); network (the settings bar: preset, and the knobs that preset has).
 * The part and the picked parameter travel in the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { esc, highlight, fitCode } from './lib/code-view.js';
import { PRESETS, PRESET_ORDER, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState, derive,
         presetKnobs, SIZES, randomNet } from './computation-graph-model.js?v=runtime-19';

const col = (name, a) => window.EAIColor(name, a), SIZE = FigureStyle.SIZE;
const embedded = () => document.documentElement.hasAttribute('data-embed');
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const dark = () => (document.documentElement.getAttribute('data-theme') || '').includes('dark');
const shapeText = a => `<${a.join(', ')}>`, shapeHTML = a => esc(shapeText(a));
const num = v => { const r = Math.round(v * 100) / 100; return (Object.is(r, -0) ? 0 : r).toFixed(2).replace('-', '−'); };
const rowText = r => (r.length === 1 ? num(r[0]) : `[${r.map(num).join(', ')}]`);
const CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
const T = t => ({ t });

// a block's colours: the symbol's (strong), its fill, its outline
const INK = { red: 'red', blue: 'blue', purple: 'purple', gold: 'gold-text', green: 'green', gray: 'muted' };
const FILL = c => (c === 'gray' ? col('ink', dark() ? 0.16 : 0.1) : c ? col(`${c}-fill`) : col('surface'));
const LINE = c => (c === 'gray' ? col('axis') : c ? col(`${c}-mid`) : col('ink'));
const symInk = c => (c ? col(INK[c]) : col('ink'));

// ---- what each part shows on the graph ----

// a.) and b.) draw the forward graph; c.) and d.) draw it twice, forward and backward, side by side, row for row. The
// backward graph has a ∂L/∂ block for each forward block (the same shape: a gradient has the shape of what it is the
// gradient of), its arrows turned around, and the paths from L back to the picked parameter in red.
const twin = s => s.part === 'c' || s.part === 'd';

/** A graph to draw: forward (each block's equation; its shape or, with numbers, its values) or backward (∂L/∂ each). */
function graphFor(s, d, back) {
    const nodes = back ? d.nodes.filter(n => n.id !== 'y') : d.nodes;
    const eq = n => (!back ? n.eq : { num: [T('∂'), T('L')], den: [T('∂'), n.sym] });
    const lines = n => {
        if (back && n.id === 'L') return [{ t: '= 1' }];
        const M = d.num && (back ? d.num.grad[n.id] : d.num.val[n.id]);
        if (!M) return [{ t: shapeText(n.shape), c: n.sym.c }];
        return M.map(r => ({ t: rowText(r), c: back ? 'red-strong' : n.sym.c }));
    };
    const edges = back ? d.edges.filter(e => e[0] !== 'y') : d.edges;
    return { back, nodes, eq, lines, edges };
}

/** What a path arrow says: c.) its factor, d.) what it does to the gradient coming back. */
function tagOf(d, s, i) {
    const f = d.chain[i];
    if (s.part === 'c') return { pre: [T(`${CIRC[i]} `)], num: [T('∂'), f.num], den: [T('∂'), f.den] };
    if (f.to === 'L') return [T(CIRC[i])];
    if (f.to === 'yhat') return [T(`${CIRC[i - 1]}·${CIRC[i]} = `), ...d.grad.head];   // ŷ − y, or MSE's 2(ŷ − y)/n
    return [T(`${CIRC[i]} `), ...f.rule.tag];   // the factor's number (red), then what it does
}

// ---- layout: rows and columns, then the arrows between them ----

let geo = null, measure = null;
function tw(t, font) { measure = measure || document.createElement('canvas').getContext('2d'); measure.font = font; return measure.measureText(t).width; }
const subFont = font => font.replace(/(\d+(\.\d+)?)px/, (m, px) => `${Math.round(px * 0.72)}px`);
const symW = (x, font) => tw(x.t, font) + (x.s ? tw(x.s, subFont(font)) : 0) + (x.a ? tw(x.a, font) : 0);
const symsW = (syms, font) => syms.reduce((w, x) => w + symW(x, font), 0);

// a label: a run of symbols, or a partial derivative stacked, ∂ over ∂ (after what comes before it, pre)
const isFrac = c => !Array.isArray(c);
const pxOf = font => parseFloat(/(\d+(\.\d+)?)px/.exec(font)[1]);
const fracW = (c, font) => Math.max(symsW(c.num, font), symsW(c.den, font)) + 4;
const labW = (c, font) => (isFrac(c) ? symsW(c.pre || [], font) + fracW(c, font) : symsW(c, font));
const labH = (c, font) => (isFrac(c) ? 2 * pxOf(font) + 6 : pxOf(font));

/**
 * Each arrow as a polyline from its source to its target, and where its tag goes:
 *   the same row: straight across, into the side facing it;   the next row, the same column: straight down;
 *   the next row from a computed block in another column: a diagonal, bottom to top;
 *   a leaf in another row, or any block rows away in another column: down (or up) its own column, then across into
 *     the target's side (several on one side take slots: from above in the top half, from below in the bottom half,
 *     nearer columns nearer the edge they come from, so they don't cross);
 *   rows away in the same column (the residual stream): out the bottom, along a lane right of everything between,
 *     and in at the top.
 */
function routesOf(G, at, d, gap, F) {
    const node = id => d.by[id], out = [], sides = {}, lanes = [];
    for (const e of G.edges) {
        const A = node(e[0]), B = node(e[1]), dr = B.row - A.row, dc = B.col - A.col;
        const kind = dr === 0 ? 'side' : dc === 0 ? (Math.abs(dr) === 1 ? 'down' : 'lane') : Math.abs(dr) === 1 && A.kind === 'op' ? 'diag' : 'elbow';
        const r = { e, kind };
        if (kind === 'side' || kind === 'elbow') {
            r.side = dc > 0 ? 'L' : 'R';
            (sides[`${e[1]}:${r.side}`] = sides[`${e[1]}:${r.side}`] || []).push({ r, dr, dist: Math.abs(dc) });
        }
        out.push(r);
    }
    for (const list of Object.values(sides)) {
        const b = at[list[0].r.e[1]];
        const up = list.filter(x => x.dr > 0).sort((p, q) => p.dist - q.dist), dn = list.filter(x => x.dr < 0).sort((p, q) => p.dist - q.dist);
        list.filter(x => x.dr === 0).forEach(x => { x.r.y = b.y + b.h / 2; });
        if (list.length === 1) { list[0].r.y = b.y + b.h / 2; continue; }
        up.forEach((x, i) => { x.r.y = b.y + (b.h / 2) * (i + 1) / (up.length + 1); });
        dn.forEach((x, i) => { x.r.y = b.y + b.h - (b.h / 2) * (i + 1) / (dn.length + 1); });
    }
    for (const r of out) {
        const a = at[r.e[0]], b = at[r.e[1]], acx = a.x + a.w / 2, bcx = b.x + b.w / 2;
        const bx = r.side === 'L' ? b.x : b.x + b.w;
        if (r.kind === 'side') {
            r.pts = [[r.side === 'L' ? a.x + a.w : a.x, r.y], [bx, r.y]];
            r.lab = { x: acx, y: a.y - gap / 2, align: 'center' };
        } else if (r.kind === 'elbow') {
            const y0 = a.y < b.y ? a.y + a.h : a.y;
            r.pts = [[acx, y0], [acx, r.y], [bx, r.y]];
            r.lab = { x: (acx + bx) / 2, y: r.y - F * 0.75, align: 'center' };
        } else if (r.kind === 'down' || r.kind === 'diag') {
            r.pts = [[acx, a.y + a.h], [bcx, b.y]];
            r.lab = { x: (acx + bcx) / 2 + 8, y: (a.y + a.h + b.y) / 2, align: 'left' };
        } else {
            const between = G.nodes.filter(n => n.row > node(r.e[0]).row && n.row < node(r.e[1]).row).map(n => at[n.id].x + at[n.id].w);
            const lx = Math.max(a.x + a.w, b.x + b.w, ...between) + 12 + 10 * lanes.length;
            lanes.push(lx);
            const xa = a.x + a.w * 0.78, xb = b.x + b.w * 0.78, ya = a.y + a.h + gap / 2, yb = b.y - gap / 2;
            r.pts = [[xa, a.y + a.h], [xa, ya], [lx, ya], [lx, yb], [xb, yb], [xb, b.y]];
            r.lab = { x: lx + 6, y: (ya + yb) / 2, align: 'left' };
        }
    }
    return out;
}

function plan(s, d, width, maxH) {
    const fs = FigureStyle.get(), two = twin(s), path = two ? d.chain.map((f, i) => ({ i, from: f.from, to: f.to })) : [];
    const only = (document.getElementById('cg-graph')?.dataset.subs || '').split(' ').filter(Boolean);   // a slide's piece: one of the two
    const Gs = (two ? [graphFor(s, d, false), graphFor(s, d, true)] : [graphFor(s, d, false)])
        .filter((G, i, all) => all.length < 2 || !only.length || only.includes(G.back ? 'backward' : 'forward'));
    const nRows = Math.max(...d.nodes.map(n => n.row)) + 1, cols = [...new Set(d.nodes.map(n => n.col))].sort((a, b) => a - b);
    let F;
    for (F of [SIZE.text, 17, 16, 15, 14, 13, 12, 11]) {
        const eqF = fs.mono(F, 'bold'), smF = fs.mono(F - 3), tagF = fs.mono(F - 3);
        const lh = F - 3 + 4, pad = F >= 15 ? 8 : 5, arm = Math.max(two ? 22 : 30, F * (two ? 1.6 : 2.2)), gap = s.part === 'c' ? 2 * F + 4 : Math.max(F + 6, 18);   // c.)'s tags are fractions
        const head = two ? F + 10 : 0, sep = two ? F * 1.6 : 0;
        const boxes = Gs.map(G => {
            const B = {};
            for (const n of G.nodes) {
                const lines = G.lines(n);
                const eq = G.eq(n), eqH = labH(eq, eqF);
                B[n.id] = { w: Math.max(labW(eq, eqF), ...lines.map(l => tw(l.t, smF))) + 2 * pad + 8, h: pad + eqH + 3 + lines.length * lh + pad - 2, lines, pad, eqH };
            }
            return B;
        });
        // rows as tall as their tallest block in either graph, so the two line up
        const rowH = Array.from({ length: nRows }, (_, r) => Math.max(0, ...Gs.flatMap((G, g) => G.nodes.filter(n => n.row === r).map(n => boxes[g][n.id].h))));
        const rowY = []; let y = 4 + head;
        rowH.forEach((h, r) => { rowY[r] = y; y += h + gap; });
        const H = y - gap + 8;
        const placed = Gs.map((G, g) => {
            const B = boxes[g], colW = {}, colX = {};
            cols.forEach(c => { colW[c] = Math.max(0, ...G.nodes.filter(n => n.col === c).map(n => B[n.id].w)); });
            let x = 0;
            cols.forEach(c => { colX[c] = x; x += colW[c] + (colW[c] ? arm : 0); });
            const at = {};
            for (const n of G.nodes) { const b = B[n.id]; at[n.id] = { ...b, x: colX[n.col] + (colW[n.col] - b.w) / 2, y: rowY[n.row] + (rowH[n.row] - b.h) / 2 }; }
            const routes = routesOf(G, at, d, gap, F);
            let lo = 0, hi = x - arm;
            routes.forEach(r => r.pts.forEach(([px]) => { hi = Math.max(hi, px + 4); }));
            const tags = [];
            if (G.back) for (const p of path) {
                const r = routes.find(q => q.e[0] === p.from && q.e[1] === p.to);
                if (!r) continue;
                const lab = tagOf(d, s, p.i), w = labW(lab, tagF), x0 = r.lab.align === 'center' ? r.lab.x - w / 2 : r.lab.x;
                tags.push({ i: p.i, lab, x: x0, y: r.lab.y, w, h: labH(lab, tagF) });
                lo = Math.min(lo, x0 - 4); hi = Math.max(hi, x0 + w + 4);
            }
            return { ...G, at, routes, tags, lo, hi, cx: colX[0] + colW[0] / 2 };
        });
        const total = placed.reduce((t, G) => t + G.hi - G.lo, 0) + sep * (placed.length - 1);
        if ((total <= width - 8 && H <= maxH) || F === 11) {
            const k = Math.min(1, (width - 8) / total, maxH / H);   // past the smallest type: shrink the whole drawing to fit the screen
            let x0 = Math.max(4, (width / k - total) / 2);
            for (const G of placed) {
                const dx = x0 - G.lo;
                Object.values(G.at).forEach(r => { r.x += dx; });
                G.routes.forEach(r => { r.pts = r.pts.map(([px, py]) => [px + dx, py]); });
                G.tags.forEach(t => { t.x += dx; });
                G.cx += dx;
                x0 += G.hi - G.lo + sep;
            }
            return { graphs: placed, F, height: H * k, gap, head, path, k };
        }
    }
}

// ---- drawing ----

function drawSyms(ctx, syms, x, y, font, dim) {
    for (const s of syms) {
        ctx.fillStyle = dim ? col('muted') : s.c === 'red-strong' ? col('red') : symInk(s.c);
        ctx.font = font; ctx.fillText(s.t, x, y); x += ctx.measureText(s.t).width;
        if (s.s) { ctx.font = subFont(font); ctx.fillText(s.s, x, y + parseFloat(/(\d+(\.\d+)?)px/.exec(font)[1]) * 0.28); x += ctx.measureText(s.s).width; }
        if (s.a) { ctx.font = font; ctx.fillText(s.a, x, y); x += ctx.measureText(s.a).width; }
    }
}

/** A label (see labW), its middle at y. */
function drawLab(ctx, c, x, y, font) {
    if (!isFrac(c)) { drawSyms(ctx, c, x, y, font); return; }
    const pre = c.pre || [], h = pxOf(font), fx = x + symsW(pre, font), fw = fracW(c, font);
    drawSyms(ctx, pre, x, y, font);
    drawSyms(ctx, c.num, fx + (fw - symsW(c.num, font)) / 2, y - h / 2 - 2, font);
    drawSyms(ctx, c.den, fx + (fw - symsW(c.den, font)) / 2, y + h / 2 + 2, font);
    ctx.strokeStyle = col('ink'); ctx.lineWidth = Math.max(1, h / 12);
    ctx.beginPath(); ctx.moveTo(fx + 1, y); ctx.lineTo(fx + fw - 1, y); ctx.stroke();
}

function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

/** A polyline with an arrowhead at its last point. */
function arrow(ctx, pts, colour, w) {
    const [x2, y2] = pts[pts.length - 1], [x1, y1] = pts[pts.length - 2], a = Math.atan2(y2 - y1, x2 - x1), h = 9;
    ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = w; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(...pts[0]);
    pts.slice(1, -1).forEach(p => ctx.lineTo(...p));
    ctx.lineTo(x2 - h * 0.6 * Math.cos(a), y2 - h * 0.6 * Math.sin(a)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - h * Math.cos(a - 0.45), y2 - h * Math.sin(a - 0.45)); ctx.lineTo(x2 - h * Math.cos(a + 0.45), y2 - h * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
}

// the view: zoom z about the canvas's corner, then shifted by (x, y) pixels; back to the whole graph when the layout changes
let V = { z: 1, x: 0, y: 0 }, viewKey = '';
const fitView = () => { V = { z: 1, x: 0, y: 0 }; };
/** Zoom by f about the canvas point (mx, my), keeping that point where it is. */
function zoomAt(f, mx, my) {
    const z = Math.min(8, Math.max(1, V.z * f)), r = z / V.z;
    V = z === 1 ? { z: 1, x: 0, y: 0 } : { z, x: mx - (mx - V.x) * r, y: my - (my - V.y) * r };
}

function hit(canvas, e) {
    if (!geo) return null;
    const b = canvas.getBoundingClientRect(), px = (e.clientX - b.left - V.x) / V.z / geo.k, py = (e.clientY - b.top - V.y) / V.z / geo.k;
    for (const G of geo.graphs) {
        const id = Object.keys(G.at).find(k => { const r = G.at[k]; return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h; });
        if (id) return id;
    }
    return null;
}
const clickable = (d, id) => !!id && (d.params.includes(id) || !!(d.by[id] && d.by[id].act));

// a.) gives the code and asks for the drawing: the code takes the graph's place on the left, the graph moves to the answer
function placeGraph(el, s) {
    if (embedded()) return;
    const home = document.getElementById(s.part === 'a' ? 'cg-drawn' : 'cg-left');
    if (home && el.parentNode !== home) home.appendChild(el);
    document.getElementById('cg-given').hidden = s.part !== 'a';
    const title = document.getElementById('cg-left-title');
    if (title) title.textContent = s.part === 'a' ? 'The network’s code' : 'Computation graph';
}

function renderGraph(el, s, d, viz) {
    placeGraph(el, s);
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        // scroll to zoom about the pointer, drag to pan, double-click for the whole graph; a click without a drag picks a block
        let drag = null;
        canvas.addEventListener('wheel', e => {
            e.preventDefault();
            const b = canvas.getBoundingClientRect();
            zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 33 : 1) * 0.002), e.clientX - b.left, e.clientY - b.top);
            viz.render();
        }, { passive: false });
        canvas.addEventListener('dblclick', () => { fitView(); viz.render(); });
        canvas.addEventListener('pointerdown', e => {
            if (e.button !== 0) return;
            drag = { x: e.clientX, y: e.clientY, vx: V.x, vy: V.y, moved: false };
            canvas.setPointerCapture(e.pointerId);
        });
        canvas.addEventListener('pointermove', e => {
            if (drag) {
                const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
                if (!drag.moved && Math.hypot(dx, dy) < 4) return;
                drag.moved = true; canvas.style.cursor = 'grabbing';
                if (V.z > 1) { V = { ...V, x: drag.vx + dx, y: drag.vy + dy }; viz.render(); }
                return;
            }
            const h = hit(canvas, e);
            canvas.style.cursor = clickable(viz.derived(), h) && !readonly() ? 'pointer' : V.z > 1 ? 'grab' : '';
            if (h !== viz.ui.hover) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => { if (!drag) viz.setUI({ hover: null }); });
        canvas.addEventListener('pointerup', e => {
            const was = drag; drag = null; canvas.style.cursor = '';
            if (!was || was.moved || readonly()) return;
            const h = hit(canvas, e), dd = viz.derived();
            if (!h) return;
            if (dd.params.includes(h)) viz.set({ target: h, part: twin(viz.state) ? viz.state.part : 'c' });
            else if (dd.by[h] && dd.by[h].act) {   // swap this layer's activation
                const k = dd.by[h].k - 1, a = viz.state.acts;
                viz.set({ acts: a.slice(0, k) + (a[k] === 'r' ? 's' : 'r') + a.slice(k + 1) });
            }
        });
    }
    if (!el.querySelector('.cg-zoom')) {
        const bar = document.createElement('div');
        bar.className = 'cg-zoom btn-group btn-group-xs';
        bar.innerHTML = [['in', '+', 'Zoom in (or scroll)'], ['out', '−', 'Zoom out'], ['fit', '⤢', 'Whole graph (or double-click)']]
            .map(([k, t, tip]) => `<button type="button" class="btn btn-default" data-zoom="${k}" title="${tip}" aria-label="${tip}">${t}</button>`).join('');
        bar.addEventListener('click', e => {
            const b = e.target.closest('[data-zoom]'); if (!b) return;
            const r = canvas.getBoundingClientRect();
            if (b.dataset.zoom === 'fit') fitView(); else zoomAt(b.dataset.zoom === 'in' ? 1.4 : 1 / 1.4, r.width / 2, r.height / 2);
            viz.render();
        });
        el.appendChild(bar);
    }
    const key = [s.preset, s.layers, s.head, twin(s), s.part === 'a'].join('|');   // a new drawing starts whole
    if (key !== viewKey) { viewKey = key; fitView(); }
    let ctx, W, H;
    if (document.documentElement.getAttribute('data-embed') === 'fig') {
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, H);
    } else {
        const box0 = canvas.getBoundingClientRect(), width = box0.width || 600;
        const below = document.getElementById('cg-settings'), under = below && below.offsetParent && s.part !== 'a' ? below.getBoundingClientRect().bottom - box0.bottom : 0;
        const maxH = embedded() ? 560 : Math.max(320, window.innerHeight - (box0.top + window.scrollY) - under - 24);
        geo = plan(s, d, width, maxH);
        canvas.style.aspectRatio = (width / Math.max(geo.height, 200)).toFixed(4);
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, H);
    }
    const k = geo.k, dy = Math.max(0, (H / k - geo.height / k) / 2);
    geo.graphs.forEach(G => {
        Object.values(G.at).forEach(r => { r.y += dy; });
        G.routes.forEach(r => { r.pts = r.pts.map(([px, py]) => [px, py + dy]); });
        G.tags.forEach(t => { t.y += dy; });
    });
    ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(V.x, V.y); ctx.scale(V.z * k, V.z * k);
    const fs = FigureStyle.get(), F = geo.F, hov = viz.ui.hover, path = geo.path, red = col('red');
    const fHot = typeof hov === 'string' && /^f\d+$/.test(hov) ? +hov.slice(1) : null;
    const onPath = id => path.some(p => p.from === id || p.to === id);

    for (const G of geo.graphs) {
        if (geo.graphs.length > 1) {   // the graph's name, over its middle column
            ctx.font = fs.font(F - 2, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = col('navy');
            ctx.fillText(G.back ? 'backward' : 'forward', G.cx, dy + 4);
        }
        // the arrows: forward, grey; backward, turned around, dark, and on a path red
        for (const r of G.routes) {
            if (!G.back) { arrow(ctx, r.pts, col('axis'), 1.6); continue; }
            const p = path.find(q => q.from === r.e[0] && q.to === r.e[1]), back = r.pts.slice().reverse();
            if (p) arrow(ctx, back, red, p.i === fHot ? 4 : 2.5);
            else arrow(ctx, back, col('ink', 0.35), 1.4);
        }
        // each path arrow's tag: c.) its factor, d.) what it does to the gradient
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        for (const t of G.tags) {
            const font = fs.mono(F - 3, t.i === fHot ? 'bold' : '');
            const red1 = syms => syms.map((x, j) => (j === 0 ? { ...x, c: 'red-strong' } : x));   // the factor's number in red
            ctx.fillStyle = col('surface'); ctx.fillRect(t.x - 3, t.y - t.h / 2 - 1, t.w + 6, t.h + 2);
            drawLab(ctx, isFrac(t.lab) ? { ...t.lab, pre: red1(t.lab.pre) } : red1(t.lab), t.x, t.y, font);
        }
        // the blocks
        for (const n of G.nodes) {
            const r = G.at[n.id], c = n.sym.c, hot = hov === n.id, target = G.back && n.id === s.target, lit = G.back && onPath(n.id);
            ctx.save(); if (G.back && !lit) ctx.globalAlpha = 0.45;
            rrect(ctx, r.x, r.y, r.w, r.h, 8);
            ctx.fillStyle = FILL(c); ctx.fill();
            ctx.lineWidth = target ? 3.5 : hot || lit ? 3 : 2; ctx.strokeStyle = lit ? red : LINE(c); ctx.stroke();
            ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
            const eqF = fs.mono(F, 'bold'), eq = G.eq(n);
            drawLab(ctx, eq, r.x + (r.w - labW(eq, eqF)) / 2, r.y + r.pad + r.eqH / 2, eqF);
            ctx.font = fs.mono(F - 3);
            r.lines.forEach((l, j) => {
                const lw = ctx.measureText(l.t).width;
                ctx.fillStyle = l.c === 'red-strong' ? red : symInk(l.c);
                ctx.fillText(l.t, r.x + (r.w - lw) / 2, r.y + r.pad + r.eqH + 3 + (F - 3) / 2 + 2 + j * (F + 1));
            });
            ctx.restore();
        }
    }
    ctx.restore();
}

// ---- the answer ----

const C = { red: 'cg-red', blue: 'cg-blue', purple: 'cg-purple', gold: 'cg-gold', green: 'cg-green', gray: 'cg-gray' };
const symBody = x => esc(x.t) + (x.s ? `<sub>${esc(x.s)}</sub>` : '') + (x.a ? esc(x.a) : '');
const symHTML = x => (x.c ? `<span class="${C[x.c]}"${x.n ? ` data-n="${x.n}"` : ''}>${symBody(x)}</span>` : symBody(x));
const symsHTML = syms => syms.map(symHTML).join('');
/** symsHTML, with each named gradient (∂L/∂ then its block) stacked. */
const symsFracHTML = syms => syms.map((x, j) => (x.t === '∂L/∂' && syms[j + 1] ? null : j > 0 && syms[j - 1].t === '∂L/∂' ? frac('L', symHTML(x)) : symHTML(x))).filter(h => h !== null).join('');
const groupHTML = g => (g.parts ? `<span class="cg-g" data-n="${g.n}">${g.parts.map(groupHTML).join('')}</span>` : symHTML(g));
const fmla = (html, cls = '', sub = 'math') => `<div class="math-formula-display cg-fmla ${cls}" data-sub="${sub}"><code>${html}</code></div>`;
/** A partial derivative as a stacked fraction: ∂num over ∂den. */
const frac = (num, den) => `<span class="cg-frac"><span>∂${num}</span><span>∂${den}</span></span>`;

const DRAWN = {
    ffn: 'Top to bottom, each weight fed in from the left, each bias (and y) from the right. Click an activation to swap ReLU and σ.',
    rnn: 'Two copies of the cell, “Good” then “Luck”, starting from c₀ = 0. One Ω<sub>x</sub>, one Ω<sub>c</sub> and one b<sub>c</sub>, between the steps, feed both: the same weights every step. Only the last token has an output.',
    cnn: 'Top to bottom: each conv block convolves, then ReLU, then pools to half the size; then flatten, and one linear layer. Each kernel fed in from the left, each bias from the right.',
    tf: 'Top to bottom: LayerNorm, then Q, K and V side by side, the scores, their softmax, and the mix of V; the residual stream (red) carries X past the attention and X₁ past the feed-forward layer.',
};

function chips(s, d) {
    return '<div class="cg-chips" data-sub="targets" role="group" aria-label="Gradient of">' + d.params.map(p =>
        `<button type="button" class="btn btn-default btn-xs cg-chip${p === s.target ? ' active' : ''}" data-target="${p}" aria-pressed="${p === s.target}">`
        + `${symHTML({ ...d.by[p].sym, n: undefined })}</button>`).join('') + '</div>';
}

/** c.)'s chain: each factor numbered, the paths that split and meet again in brackets, added. */
function treeHTML(d, e) {
    if (e.k === 'f') { const f = d.chain[e.i]; return `<span class="cg-f" data-f="f${e.i}">${frac(symHTML(f.num), symHTML(f.den))}<span class="cg-fi">${CIRC[e.i]}</span></span>`; }
    if (e.k === 'seq') return e.items.map(x => treeHTML(d, x)).join('<span class="cg-dot">·</span>');
    return `(${e.terms.map(x => treeHTML(d, x)).join(' + ')})`;
}

function answerHTML(s, d) {
    const tn = d.by[s.target], T = symHTML({ ...tn.sym, n: undefined });
    const q = (letter, text) => `<p class="cg-q" data-sub="prompt"><strong>${letter}.)</strong> ${text}</p>`;
    if (s.part === 'a') {
        return q('a', 'Draw the computation graph for the network in the code.')
            + `<p class="formula-desc" data-sub="notes">${DRAWN[d.arch]} Point at a line of the code to find its block.</p>`;
    }
    if (s.part === 'b') {
        const where = d.where.map(w => `<br>where ${symHTML(w.sym)} = ${groupHTML(w.group)}`).join('');
        return q('b', 'Give the loss of the network as a single statement of nested functions.')
            + fmla(`<span class="cg-g" data-n="L">L</span> = ${groupHTML(d.nested)}${where}`, 'cg-nested')
            + `<p class="formula-desc" data-sub="notes">Read it inside out: the input first, and each layer wraps the one before.${d.where.length ? ' A block used twice is named, and written out after.' : ''} Point at a block to find it here.</p>`;
    }
    const pick = chips(s, d), splits = JSON.stringify(d.tree).includes('"sum"');
    if (s.part === 'c') {
        return q('c', `Give the derivative chain for calculating the gradient of ${T}.`) + pick
            + fmla(`${frac('L', T)} = ${treeHTML(d, d.tree)}`, d.chain.length > 6 ? 'cg-chain cg-long' : 'cg-chain')
            + `<p class="formula-desc" data-sub="notes">One factor per red arrow, from L back to ${T}: ${d.chain.length} of them.`
            + (splits ? ' Where the paths split and meet again, they add: a weight used twice, or the residual stream around a layer.' : '')
            + ' Pick another weight or bias here or in the graph.</p>';
    }
    const G = d.grad, ok = `<span class="cg-ok">✓ the shape of ${T}</span>`;
    const lines = G.lines.map(l => `<tr data-n="${l.n}"><td><code>${frac('L', symHTML(l.sym))} = ${symsFracHTML(l.syms)}</code></td><td class="cg-shape">${shapeHTML(l.shape)}</td><td>${esc(l.note)}</td></tr>`).join('');
    let numbers = '';
    if (d.num) {
        const M = d.num.grad[s.target];
        numbers = `<div data-sub="result"><p class="cg-num-h">On one game (${esc(d.num.game)}):</p>` + fmla(`${frac('L', T)} = ${M.length > 1 ? '[' + M.map(r => rowText(r)).join(', ') + ']' : rowText(M[0])}`, '', 'result') + '</div>';
    }
    return q('d', 'Give the equation you’d use to actually calculate the gradient.') + pick
        + '<p class="cg-sub" data-sub="notes">As the key writes it, factor by factor</p>' + fmla(`${frac('L', T)} = ${G.pieces.map(x => (x.fs ? `<span class="cg-f" data-f="f${x.fs[x.fs.length - 1]}">${symsHTML(x.syms)}<span class="cg-fi">${x.fs.map(i => CIRC[i]).join('')}</span></span>` : symsHTML(x.syms))).join('')}`, 'cg-chain cg-key')
        + '<p class="cg-sub" data-sub="notes">Block by block, back from L, with the shapes</p>'
        + `<table class="table table-condensed cg-steps" data-sub="steps"><tbody>${lines}</tbody></table>`
        + (G.matrix ? fmla(`${frac('L', T)} = ${symsHTML(G.matrix)}`, '', 'result') + `<p class="formula-desc" data-sub="result">${shapeHTML(G.shape)} ${ok}</p>`
            : `<p class="formula-desc" data-sub="result">Too long to write as one line: work down the table. ${shapeHTML(G.shape)} ${ok}</p>`)
        + numbers;
}

function renderAnswer(el, s, d, viz) {
    const html = answerHTML(s, d);
    if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => { const b = e.target.closest('[data-target]'); if (b && !readonly()) viz.set({ target: b.dataset.target }); });
        el.addEventListener('mouseover', e => {
            const t = e.target.closest('[data-f], [data-n]');
            const h = t ? t.dataset.f || t.dataset.n : null;
            if (h !== viz.ui.hover) viz.setUI({ hover: h });
        });
        el.addEventListener('mouseleave', () => viz.setUI({ hover: null }));
    }
    const h = viz.ui.hover;
    el.querySelectorAll('.cg-g, tr[data-n], .cg-f').forEach(x => x.classList.toggle('cg-hot', !!h && (x.dataset.n === h || x.dataset.f === h)));
}

// ---- the code: the network in PyTorch, as the questions write it ----

const WORDS = { kw: ['class', 'def', 'return', 'self', 'super', 'for', 'in'], bi: ['print'] }, hl = t => highlight(t, WORDS);

function renderCode(el, s, d, viz) {
    const L = d.code, colm = Math.max(...L.filter(l => l.c).map(l => l.t.length)) + 2;
    const html = '<div class="viz-code" translate="no"><div class="gutter">' + L.map((_, i) => `<div>${i + 1}</div>`).join('') + '</div><div class="src">'
        + L.map(l => `<div class="ln"${l.n ? ` data-n="${l.n}"` : ''}>${hl(l.t) || '&nbsp;'}`
            + (l.c ? `<span class="cm" style="margin-left:${colm - l.t.length}ch"># ${esc(l.c)}</span>` : '') + '</div>').join('') + '</div></div>';
    if (el.dataset.html !== html) {
        el.dataset.html = html; el.innerHTML = html;
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('mouseover', e => { const ln = e.target.closest('.ln[data-n]'); const h = ln ? ln.dataset.n : null; if (h !== viz.ui.hover) viz.setUI({ hover: h }); });
            el.addEventListener('mouseleave', () => viz.setUI({ hover: null }));
        }
    }
    el.querySelectorAll('.ln[data-n]').forEach(ln => ln.classList.toggle('viz-at', ln.dataset.n === viz.ui.hover));
    fitCode(el, embedded() ? SIZE.small : 13);
}

// ---- the page ----

const arch = s => PRESETS[s.preset].arch;

const viz = defineViz({
    id: 'computation-graph',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['question', 'network'] },
    views: {
        graph: { el: '#cg-graph', figure: true, render: renderGraph, subs: ['forward', 'backward'] },   // c.) and d.) draw both; a slide may take one
        // its pieces (for slides: &parts=prompt,math picks those alone): the question's words, the weight/bias picker,
        // the formula, d.'s table, d.'s result (one line, its shape, on one game), and the prose between them
        answer: { el: '#cg-answer', render: renderAnswer, subs: ['prompt', 'targets', 'math', 'steps', 'result', 'notes'] },
        code: { el: '#cg-code', render: renderCode },
        given: { el: '#cg-given', render: renderCode },   // a.)'s question: on a.) only (placeGraph on the page, givenOnA in an embed)
        head: {
            el: '#cg-head',
            controls: [
                { part: 'question', controls: [{ type: 'segmented', key: 'part', label: '', options: [
                    { value: 'a', label: 'a. Graph' }, { value: 'b', label: 'b. Loss' }, { value: 'c', label: 'c. Chain' }, { value: 'd', label: 'd. Gradient' }] }] },
            ],
        },
        settings: {
            el: '#cg-settings',
            subs: ['preset', 'layers', 'head', 'sizes', 'random', 'numbers'],   // a slide may take a few: &parts=layers,head,random
            controls: [
                { part: 'network', controls: [
                    { type: 'select', key: 'preset', sub: 'preset', label: 'Network', options: PRESET_ORDER.map(k => ({ value: k, label: PRESETS[k].label })), patch: v => presetKnobs(v) },
                    { type: 'segmented', key: 'layers', sub: 'layers', label: 'Hidden layers', options: [1, 2, 3, 4].map(v => ({ value: v, label: String(v) })), patch: v => ({ layers: +v }), hidden: s => arch(s) !== 'ffn' },
                    // a stepper whose max is a function: the runtime's clamp leaves it to normalize (a segmented 1|2 would clamp an FFN's 3 layers to 1)
                    { type: 'stepper', key: 'layers', sub: 'layers', label: 'Conv blocks', min: 1, max: () => 2, hidden: s => arch(s) !== 'cnn' },
                    { type: 'segmented', key: 'head', sub: 'head', label: 'Output', options: [{ value: 'bce', label: 'σ + BCE' }, { value: 'ce', label: 'softmax + CE' }, { value: 'mse', label: 'linear + MSE', title: 'Regression: no activation on the output, mean squared error' }], hidden: s => arch(s) !== 'ffn' },
                    ...[['n0', 'Input', 0], ['h1', 'Hidden 1', 1], ['h2', 'Hidden 2', 2], ['h3', 'Hidden 3', 3], ['h4', 'Hidden 4', 4], ['nOut', 'Outputs', 0]].map(([key, label, k]) => ({
                        type: 'select', key, sub: 'sizes', label, options: SIZES.map(n => ({ value: n, label: String(n) })), patch: v => ({ [key]: +v }),
                        hidden: s => s.preset !== 'custom' || k > s.layers || (key === 'nOut' && s.head === 'bce') })),
                    { type: 'button', key: 'random', sub: 'random', label: 'Random network', icon: 'fa-dice', title: 'Draw a feed-forward network at random', onClick: viz => viz.set(randomNet()) },
                    { type: 'toggle', key: 'numbers', sub: 'numbers', label: 'Numbers (one game)', hidden: (s, u, d) => !d || !d.canNumber },
                ] },
            ],
        },
    },
});

// embedded (a slide's piece), a.)'s code shows on a.) only: placeGraph does it on the page; here it follows the state, as a
// hidden piece isn't drawn (so it can't show itself)
function givenOnA(s) { const g = document.getElementById('cg-given'); if (g && embedded()) g.hidden = s.part !== 'a'; }
givenOnA(viz.state);
viz.on('change', givenOnA);
