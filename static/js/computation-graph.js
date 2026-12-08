/**
 * Computation graph, on the viz runtime (see VIZ_RUNTIME.md). The network, the nested loss, the chain, the gradient
 * and the numbers are in computation-graph-model.js.
 *
 * Parts: graph (figure: the network as Eric draws it, each block its equation and shape; in c.) and d.) beside a backward copy, ∂L/∂ each block, where the path from
 * L back to the picked weight or bias runs red, each arrow a factor), answer (the current part answered, as the key
 * would), code (the network in PyTorch); question (the heading: which part); network (the settings bar:
 * preset, hidden layers, head, and numbers: the football net on one game). The part and the picked parameter travel in the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { esc, highlight, fitCode } from './lib/code-view.js';
import { PRESETS, PRESET_ORDER, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState, derive,
         presetKnobs, paramName, nodeColour, sub } from './computation-graph-model.js';

const col = (name, a) => window.EAIColor(name, a), SIZE = FigureStyle.SIZE;
const embedded = () => document.documentElement.hasAttribute('data-embed');
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const dark = () => (document.documentElement.getAttribute('data-theme') || '').includes('dark');
const shapeText = a => `<${a.join(', ')}>`, shapeHTML = a => esc(shapeText(a));
const num = v => { const r = Math.round(v * 100) / 100; return (Object.is(r, -0) ? 0 : r).toFixed(2).replace('-', '−'); };
const rowText = r => (r.length === 1 ? num(r[0]) : `[${r.map(num).join(', ')}]`);

// a node's colours: the symbol's (strong), its block's fill, its outline
const INK = { red: 'red', blue: 'blue', purple: 'purple', gold: 'gold-text', green: 'green', gray: 'muted' };
const FILL = c => (c === 'gray' ? col('ink', dark() ? 0.16 : 0.1) : c ? col(`${c}-fill`) : col('surface'));
const LINE = c => (c === 'gray' ? col('axis') : c ? col(`${c}-mid`) : col('ink'));
const symInk = c => (c ? col(INK[c]) : col('ink'));

// ---- what each part shows on the graph ----

// a.) and b.) draw the forward graph; c.) and d.) draw it twice, forward and backward, side by side, row for row. The
// backward graph has a ∂L/∂ block for each forward block (the same shape: a gradient has the shape of what it is the
// gradient of), its arrows turned around, and the path from L back to the picked parameter in red.
const twin = s => s.part === 'c' || s.part === 'd';

/** The path from L back to the target, as edges [from, to] in the forward direction, with each one's factor index. */
function pathOf(d) {
    return d.chain.map((f, i) => ({ i, from: f.den.n, to: f.num.n }));
}

/** A graph to draw: forward (each node's equation; its shape or, with numbers, its values) or backward (∂L/∂ each). */
function graphFor(s, d, back) {
    const nodes = back ? d.nodes.filter(n => n.id !== 'y') : d.nodes;
    const eq = n => (!back ? n.eq : [{ t: '∂L/∂' }, n.eq[0]]);
    const lines = n => {
        if (back && n.id === 'L') return [{ t: '= 1', c: n.eq[0].c }];
        const M = d.num && (back ? d.num.grad[n.id] : d.num.val[n.id]);
        if (!M) return [{ t: shapeText(n.shape), c: n.eq[0].c }];
        return M.map(r => ({ t: rowText(r), c: back ? 'red-strong' : n.eq[0].c }));
    };
    const edges = back ? d.edges.filter(e => e[0] !== 'y') : d.edges;
    return { back, nodes, eq, lines, edges };
}

/** What an arrow on the path says: c.) its factor, d.) its local derivative. */
function tagOf(d, s, i) {
    const f = d.chain[i];
    if (s.part === 'c') return [{ t: `${'①②③④⑤⑥⑦⑧⑨⑩'[i]} ` }, { t: `∂${f.num.t}/∂${f.den.t}` }];
    if (i === 0) return [{ t: '①' }];
    if (i === 1) return [{ t: '①·② = ' }, { t: 'ŷ', c: 'gold' }, { t: ' − ' }, { t: 'y', c: 'green' }];
    const L = d.grad.local[i];
    return [{ t: L.elementwise ? '⊙ ' : '× ' }, ...L.form];
}

// ---- layout ----

let geo = null, measure = null;
function tw(t, font) { measure = measure || document.createElement('canvas').getContext('2d'); measure.font = font; return measure.measureText(t).width; }
const symsW = (syms, font) => syms.reduce((w, x) => w + tw(x.t, font), 0);

function plan(s, d, width, maxH) {
    const fs = FigureStyle.get(), two = twin(s), path = two ? pathOf(d) : [];
    const Gs = two ? [graphFor(s, d, false), graphFor(s, d, true)] : [graphFor(s, d, false)];
    const mids = d.nodes.filter(n => n.col === 0).map(n => n.id);
    let F;
    for (F of [SIZE.text, 17, 16, 15, 14, 13, 12, 11]) {
        const eqF = fs.mono(F, 'bold'), smF = fs.mono(F - 3), tagF = fs.mono(F - 3);
        const lh = F - 3 + 4, pad = F >= 15 ? 8 : 5, arm = Math.max(two ? 24 : 34, F * (two ? 1.7 : 2.4)), gap = Math.max(F + 6, 18);
        const head = two ? F + 10 : 0, sep = two ? F * 1.6 : 0;
        const sizes = Gs.map(G => {
            const B = {};
            for (const n of G.nodes) {
                const lines = G.lines(n);
                B[n.id] = { w: Math.max(symsW(G.eq(n), eqF), ...lines.map(l => tw(l.t, smF))) + 2 * pad + 8, h: pad + F + 3 + lines.length * lh + pad - 2, lines, pad };
            }
            const wOf = f => Math.max(0, ...G.nodes.filter(f).map(n => B[n.id].w));
            const lw = wOf(n => n.col < 0), cw = wOf(n => n.col === 0), rw = wOf(n => n.col > 0);
            // the backward graph's middle tags sit right of its arrows, in the gaps; the side one above its block
            const tagW = G.back && path.length ? Math.max(...path.map(p => symsW(tagOf(d, s, p.i), tagF))) : 0;
            return { B, lw, cw, rw, W: Math.max(lw + arm + cw + arm + rw, G.back ? lw + arm + cw / 2 + 12 + tagW : 0) };
        });
        // one row per middle block, as tall as its tallest version, so the two graphs line up
        const rowH = mids.map(id => Math.max(...sizes.map(z => (z.B[id] ? z.B[id].h : 0))));
        const H = head + rowH.reduce((a, b) => a + b, 0) + gap * (mids.length - 1) + 8;
        const total = sizes.reduce((t, z) => t + z.W, 0) + sep * (sizes.length - 1);
        if ((total <= width - 8 && H <= maxH) || F === 11) {
            let x0 = Math.max(4, (width - total) / 2);
            const graphs = Gs.map((G, g) => {
                const z = sizes[g], cx = x0 + z.lw + arm, at = {};
                let y = 4 + head;
                mids.forEach((id, j) => { const b = z.B[id]; at[id] = { ...b, x: cx + (z.cw - b.w) / 2, y: y + (rowH[j] - b.h) / 2 }; y += rowH[j] + gap; });
                G.nodes.filter(n => n.col !== 0).forEach(n => {
                    const m = at[n.beside], b = z.B[n.id];
                    at[n.id] = { ...b, x: n.col < 0 ? x0 + z.lw - b.w : cx + z.cw + arm, y: m.y + (m.h - b.h) / 2 };
                });
                const out = { ...G, at, cx: cx + z.cw / 2, x0, w: z.W };
                x0 += z.W + sep;
                return out;
            });
            return { graphs, F, height: H, gap, head, path };
        }
    }
}

// ---- drawing ----

function drawSyms(ctx, syms, x, y, font, dim) {
    ctx.font = font;
    for (const x0 of syms) {
        ctx.fillStyle = dim ? col('muted') : x0.c === 'red-strong' ? col('red') : symInk(x0.c);
        ctx.fillText(x0.t, x, y); x += ctx.measureText(x0.t).width;
    }
}

function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

function arrowLine(ctx, x1, y1, x2, y2, colour, w) {
    const a = Math.atan2(y2 - y1, x2 - x1), h = 9;
    ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - h * 0.6 * Math.cos(a), y2 - h * 0.6 * Math.sin(a)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - h * Math.cos(a - 0.45), y2 - h * Math.sin(a - 0.45)); ctx.lineTo(x2 - h * Math.cos(a + 0.45), y2 - h * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
}

/** Where a forward edge leaves its source and meets its target: down the middle, or in from a side. */
function ends(G, e) {
    const A = G.at[e[0]], B = G.at[e[1]];
    if (A.x + A.w < B.x) return [A.x + A.w, A.y + A.h / 2, B.x, B.y + B.h / 2];            // from the left
    if (A.x > B.x + B.w) return [A.x, A.y + A.h / 2, B.x + B.w, B.y + B.h / 2];            // from the right
    return [G.cx, A.y + A.h, G.cx, B.y];                                                    // down the middle
}

function hit(canvas, e) {
    if (!geo) return null;
    const b = canvas.getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
    for (const G of geo.graphs) {
        const id = Object.keys(G.at).find(k => { const r = G.at[k]; return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h; });
        if (id) return id;
    }
    return null;
}
const clickable = id => /^[Wb]\d$/.test(id) || /^A\d$/.test(id);

function renderGraph(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const h = hit(canvas, e);
            canvas.style.cursor = h && clickable(h) && !readonly() ? 'pointer' : '';
            if (h !== viz.ui.hover) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = hit(canvas, e);
            if (!h) return;
            if (/^[Wb]\d$/.test(h)) viz.set({ target: h, part: twin(viz.state) ? viz.state.part : 'c' });
            else if (/^A\d$/.test(h)) {   // swap this layer's activation
                const k = +h.slice(1) - 1, a = viz.state.acts;
                viz.set({ acts: a.slice(0, k) + (a[k] === 'r' ? 's' : 'r') + a.slice(k + 1) });
            }
        });
    }
    let ctx, W, H;
    if (document.documentElement.getAttribute('data-embed') === 'fig') {
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, H);
    } else {
        const box0 = canvas.getBoundingClientRect(), width = box0.width || 600;
        const below = document.getElementById('cg-settings'), under = below && below.offsetParent ? below.getBoundingClientRect().bottom - box0.bottom : 0;
        const maxH = embedded() ? 560 : Math.max(320, window.innerHeight - (box0.top + window.scrollY) - under - 24);
        geo = plan(s, d, width, maxH);
        canvas.style.aspectRatio = (width / Math.max(geo.height, 200)).toFixed(4);
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(s, d, W, H);
    }
    const dy = Math.max(0, (H - geo.height) / 2);
    geo.graphs.forEach(G => Object.values(G.at).forEach(r => { r.y += dy; }));
    ctx.clearRect(0, 0, W, H);
    const fs = FigureStyle.get(), F = geo.F, hov = viz.ui.hover, path = geo.path, red = col('red');
    const fHot = typeof hov === 'string' && hov.startsWith('f') ? +hov.slice(1) : null;
    const onPath = id => path.some(p => p.from === id || p.to === id);

    for (const G of geo.graphs) {
        // the graph's name, over its middle column
        if (geo.graphs.length > 1) {
            ctx.font = fs.font(F - 2, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = col('navy');
            ctx.fillText(G.back ? 'backward' : 'forward', G.cx, dy + 4);
        }
        // the arrows: forward, grey; backward, turned around, dark, and on the path red
        for (const e of G.edges) {
            const [x1, y1, x2, y2] = ends(G, e);
            if (!G.back) { arrowLine(ctx, x1, y1, x2, y2, col('axis'), 1.6); continue; }
            const p = path.find(q => q.from === e[0] && q.to === e[1]);
            if (p) arrowLine(ctx, x2, y2, x1, y1, red, p.i === fHot ? 4 : 2.5);
            else arrowLine(ctx, x2, y2, x1, y1, col('ink', 0.35), 1.4);
        }
        // each path arrow's tag: c.) its factor, d.) its local derivative
        if (G.back) {
            ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
            for (const p of path) {
                const [x1, y1, x2, y2] = ends(G, [p.from, p.to]), tag = tagOf(d, s, p.i), font = fs.mono(F - 3, p.i === fHot ? 'bold' : '');
                const w = symsW(tag, font);
                let tx, ty;
                if (x1 === x2) { tx = x1 + 8; ty = (y1 + y2) / 2; }
                else { const P = G.at[p.from]; tx = P.x + (P.w - w) / 2; ty = P.y - geo.gap / 2; }   // above the parameter's block
                ctx.fillStyle = col('surface'); ctx.fillRect(tx - 3, ty - F / 2, w + 6, F);
                drawSyms(ctx, tag.map((t, j) => (j === 0 ? { ...t, c: 'red-strong' } : t)), tx, ty, font);
            }
        }
        // the blocks
        for (const n of G.nodes) {
            const r = G.at[n.id], c = nodeColour(n.id), hot = hov === n.id, target = G.back && n.id === s.target;
            const lit = G.back && onPath(n.id);
            ctx.save(); if (G.back && !lit) ctx.globalAlpha = 0.45;
            rrect(ctx, r.x, r.y, r.w, r.h, 8);
            ctx.fillStyle = FILL(c); ctx.fill();
            ctx.lineWidth = target ? 3.5 : hot || lit ? 3 : 2; ctx.strokeStyle = lit ? red : LINE(c); ctx.stroke();
            ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
            const eqF = fs.mono(F, 'bold'), eq = G.eq(n), ew = symsW(eq, eqF);
            drawSyms(ctx, eq, r.x + (r.w - ew) / 2, r.y + r.pad + F / 2, eqF);
            ctx.font = fs.mono(F - 3);
            r.lines.forEach((l, j) => {
                const lw = ctx.measureText(l.t).width;
                ctx.fillStyle = l.c === 'red-strong' ? red : symInk(l.c);
                ctx.fillText(l.t, r.x + (r.w - lw) / 2, r.y + r.pad + F + 3 + (F - 3) / 2 + 2 + j * (F + 1));
            });
            ctx.restore();
        }
    }
}

// ---- the answer ----

const C = { red: 'cg-red', blue: 'cg-blue', purple: 'cg-purple', gold: 'cg-gold', green: 'cg-green', gray: 'cg-gray' };
const symHTML = x => (x.c ? `<span class="${C[x.c]}"${x.n ? ` data-n="${x.n}"` : ''}>${esc(x.t)}</span>` : esc(x.t));
const symsHTML = syms => syms.map(symHTML).join('');
const groupHTML = g => (g.parts ? `<span class="cg-g" data-n="${g.n}">${g.parts.map(groupHTML).join('')}</span>` : symHTML(g));
const fmla = (html, cls = '') => `<div class="math-formula-display cg-fmla ${cls}"><code>${html}</code></div>`;

function chips(s, d) {
    return '<div class="cg-chips" role="group" aria-label="Gradient of">' + d.params.map(p =>
        `<button type="button" class="btn btn-default btn-xs cg-chip${p === s.target ? ' active' : ''}" data-target="${p}" aria-pressed="${p === s.target}">`
        + `<span class="${p[0] === 'W' ? 'cg-blue' : 'cg-gray'}">${paramName(p)}</span></button>`).join('') + '</div>';
}

function answerHTML(s, d) {
    const tp = paramName(s.target), tc = s.target[0] === 'W' ? 'cg-blue' : 'cg-gray', T = `<span class="${tc}">${tp}</span>`;
    const q = (letter, text) => `<p class="cg-q"><strong>${letter}.)</strong> ${text}</p>`;
    if (s.part === 'a') {
        const mid = d.nodes.filter(n => n.col === 0);
        return q('a', 'Draw the computation graph for the network.')
            + '<ol class="cg-eqs">' + mid.map(n => `<li data-n="${n.id}"><code>${symsHTML(n.eq)}</code> <span class="cg-shape">${shapeHTML(n.shape)}</span></li>`).join('') + '</ol>'
            + '<p class="formula-desc">Top to bottom, each weight fed in from the left, each bias (and y) from the right. Click an activation to swap ReLU and σ.</p>';
    }
    if (s.part === 'b') {
        return q('b', 'Give the loss of the network as a single statement of nested functions.')
            + fmla(`<span class="cg-g" data-n="L">L</span> = ${groupHTML(d.nested)}`, 'cg-nested')
            + '<p class="formula-desc">Read it inside out: X first, and each layer wraps the one before. Point at a block to find it here.</p>';
    }
    const pick = chips(s, d);
    if (s.part === 'c') {
        const factors = d.chain.map((f, i) => `<span class="cg-f" data-f="f${i}"><span class="cg-fi">${'①②③④⑤⑥⑦⑧⑨⑩'[i]}</span>∂${symHTML(f.num)}/∂${symHTML(f.den)}</span>`).join(' · ');
        return q('c', `Give the derivative chain for calculating the gradient of ${T}.`) + pick
            + fmla(`∂L/∂${T} = ${factors}`, 'cg-chain')
            + `<p class="formula-desc">One factor per red arrow, from L back to ${T}: ${d.chain.length} of them. Pick another weight or bias here or in the graph.</p>`;
    }
    const G = d.grad, ok = `<span class="cg-ok">✓ the shape of ${T}</span>`;
    const steps = G.steps.map(st => `<tr><td><code>${symsHTML(st.what)}</code></td><td class="cg-shape">${shapeHTML(st.shape)}</td><td>${esc(st.note)}</td></tr>`).join('');
    let numbers = '';
    if (d.num) {
        const M = d.num.grad[s.target];
        numbers = `<p class="cg-num-h">On one game (${esc(d.num.game)}):</p>` + fmla(`∂L/∂${T} = ${M.length > 1 ? '[' + M.map(r => rowText(r)).join(', ') + ']' : rowText(M[0])}`);
    }
    return q('d', 'Give the equation you’d use to actually calculate the gradient.') + pick
        + '<p class="cg-sub">As the key writes it, factor by factor</p>' + fmla(`∂L/∂${T} = ${symsHTML(G.inOrder)}`)
        + '<p class="cg-sub">With the shapes worked out</p>'
        + `<table class="table table-condensed cg-steps"><tbody>${steps}</tbody></table>`
        + fmla(`∂L/∂${T} = ${symsHTML(G.matrix)}`) + `<p class="formula-desc">${shapeHTML(G.shape)} ${ok}</p>` + numbers;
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
    el.querySelectorAll('.cg-g, li[data-n], .cg-f').forEach(x => x.classList.toggle('cg-hot', !!h && (x.dataset.n === h || x.dataset.f === h)));
}

// ---- the code: the network in PyTorch, as the questions write it ----

const WORDS = { kw: ['class', 'def', 'return', 'self', 'super'], bi: ['print'] }, hl = t => highlight(t, WORDS);

function codeLines(s, d) {
    const { K, n, acts, head } = d.spec, L = [];
    L.push({ t: 'class Net(nn.Module):' }, { t: '    def __init__(self):' }, { t: '        super().__init__()' });
    for (let k = 1; k <= K; k++) L.push({ t: `        self.fc${k} = nn.Linear(${n[k - 1]}, ${n[k]})`, n: `Z${k}`, c: `Ω${sub(k)} is ${n[k]} x ${n[k - 1]}` });
    L.push({ t: '' }, { t: '    def forward(self, x):', n: 'X' });
    for (let k = 1; k < K; k++) L.push({ t: `        x = ${acts[k - 1] === 'relu' ? 'F.relu' : 'torch.sigmoid'}(self.fc${k}(x))`, n: `A${k}` });
    if (head === 'bce') L.push({ t: `        x = torch.sigmoid(self.fc${K}(x))`, n: 'yhat' });
    else L.push({ t: `        x = self.fc${K}(x)`, n: `Z${K}`, c: 'softmax: in the loss' });
    L.push({ t: '        return x' }, { t: '' }, { t: 'model = Net()' });
    L.push({ t: `criterion = ${head === 'bce' ? 'nn.BCELoss()' : 'nn.CrossEntropyLoss()'}`, n: 'L' });
    return L;
}

function renderCode(el, s, d, viz) {
    const L = codeLines(s, d), colm = Math.max(...L.filter(l => l.c).map(l => l.t.length)) + 2;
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

defineViz({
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
        graph: { el: '#cg-graph', figure: true, render: renderGraph },
        answer: { el: '#cg-answer', render: renderAnswer },
        code: { el: '#cg-code', render: renderCode },
        head: {
            el: '#cg-head',
            controls: [
                { part: 'question', controls: [{ type: 'segmented', key: 'part', label: '', options: [
                    { value: 'a', label: 'a. Graph' }, { value: 'b', label: 'b. Loss' }, { value: 'c', label: 'c. Chain' }, { value: 'd', label: 'd. Gradient' }] }] },
            ],
        },
        settings: {
            el: '#cg-settings',
            controls: [
                { part: 'network', controls: [
                    { type: 'select', key: 'preset', label: 'Network', options: PRESET_ORDER.map(k => ({ value: k, label: PRESETS[k].label })), patch: v => presetKnobs(v) },
                    { type: 'segmented', key: 'layers', label: 'Hidden layers', options: [1, 2, 3].map(v => ({ value: v, label: String(v) })), patch: v => ({ layers: +v }) },
                    { type: 'segmented', key: 'head', label: 'Output', options: [{ value: 'bce', label: 'σ + BCE' }, { value: 'ce', label: 'softmax + CE' }] },
                    { type: 'toggle', key: 'numbers', label: 'Numbers (football net)', disabled: (s, u, d) => !d.canNumber },
                ] },
            ],
        },
    },
});
