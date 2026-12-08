/**
 * CNN dimensions, on the viz runtime (see VIZ_RUNTIME.md). The layers, their shapes and weights, and the state are in
 * cnn-dimensions-model.js.
 *
 * Parts: net (figure: the whole network as blocks, conv and pool maps as boxes, fully connected layers as bars, each
 * with its shape and weights; click one to pick it), layer (the picked layer: what it does, its size and its weights
 * worked out), code (the network in PyTorch, as the book writes it), table (the Math tab: every layer's shape and
 * weights); settings = the rows preset (network, blocks, pooling), kernel (filters, kernel size) and shape (padding,
 * stride). The picked layer (`at`) travels in the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { FigureStyle } from './lib/figure-style.js';
import { esc, highlight, fitCode } from './lib/code-view.js';
import { PRESETS, PRESET_ORDER, CHOICES, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState,
         derive, presetKnobs, shapeText } from './cnn-dimensions-model.js';

const col = (name, a) => window.EAIColor(name, a), SIZE = FigureStyle.SIZE;
const embedded = () => document.documentElement.hasAttribute('data-embed');
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fmt = n => n.toLocaleString('en-US');
const x = ' × ';
const pct = f => (f >= 0.995 ? '>99' : f < 0.01 ? '<1' : Math.round(f * 100)) + '%';
const short = n => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : fmt(n));

// ---- layout of the network ----

// Two rows: the image and its conv / pool maps (boxes: the face is the map, H × W; the depth its channels), then
// flatten and the fully connected layers (bars: the height grows with the number of units). A bent arrow joins them.
let geo = null, measure = null;
const isMap = l => l.kind === 'input' || l.kind === 'conv' || l.kind === 'pool' || l.kind === 'error';
const plural = (n, one, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
const wts = l => (l.weights ? `${short(l.weights)} weights` : 'no weights');
/** What a layer's output is, in words: what and how many, their size (maps only), its weights. */
function caption(l) {
    if (l.kind === 'error') return ['no room', '', ''];
    if (l.kind === 'input') return [plural(l.shape[0], 'channel'), `${l.shape[1]}×${l.shape[2]} pixels`, wts(l)];
    if (isMap(l)) return [plural(l.shape[0], 'map'), `${l.shape[1]}×${l.shape[2]} each`, wts(l)];
    if (l.kind === 'flatten') return [plural(l.shape[0], 'number'), wts(l)];
    return [plural(l.shape[0], l.out ? 'score' : 'unit'), wts(l)];
}
const KEY = { f: 32, z: 11 };   // the key: a box with its three sides named

function textWidth(t, font) { measure = measure || document.createElement('canvas').getContext('2d'); measure.font = font; return measure.measureText(t).width; }

function plan(d, width, maxH) {
    const fs = FigureStyle.get(), name = fs.font(SIZE.text, 'bold');
    const L = d.layers, maps = L.map((l, i) => i).filter(i => isMap(L[i])), flats = L.map((l, i) => i).filter(i => !isMap(L[i]));
    const maxN = Math.max(...L.filter(isMap).map(l => (l.shape ? l.shape[1] : l.n))), maxC = Math.max(...L.filter(l => l.kind !== 'error').map(l => (isMap(l) ? l.shape[0] : 1)));
    const maxUnits = Math.max(2, ...L.filter(l => !isMap(l)).map(l => l.shape[0]));
    const head = SIZE.text + 12, gap = 30, rowGap = 26;
    // a map's face side is in proportion to its height in pixels; its depth to log2(channels), so 3 and 256 both show
    const dims = F => L.map(l => {
        if (l.kind === 'error') return { f: F * 0.25, z: 0 };
        if (isMap(l)) return { f: Math.max(5, F * l.shape[1] / maxN), z: Math.max(3, F * 0.42 * Math.log2(l.shape[0] + 1) / Math.log2(maxC + 1)) };
        return { f: Math.max(10, F * 0.13), z: 0, h: Math.max(8, 0.6 * F * Math.log10(l.shape[0] + 1) / Math.log10(maxUnits + 1)) };
    });
    const ob = 0.62;   // how far back a box's depth goes, per unit, to the right and up
    // beside the last row: the total, and under it the key
    const small = cs => fs.font(cs);
    const keyW = textWidth('height', small(SIZE.small)) + 8 + KEY.f + KEY.z + 6 + textWidth('channels (maps)', small(SIZE.small));
    const sideW = (d.broken ? 0 : Math.max(textWidth(`${fmt(d.total)} weights`, name), keyW)) + gap;
    const sideH = d.broken ? 0 : SIZE.text + SIZE.small + 24 + KEY.z + KEY.f + SIZE.small + 10;
    // the captions shrink (to 11px) before the boxes do, on a narrow panel
    let cs, labelW, D, F;
    for (cs of [SIZE.small, 14, 13, 12, 11]) {
        labelW = L.map(l => Math.max(textWidth(l.name, name), ...caption(l).map(t => textWidth(t, small(cs)))));
        const feet = 3 * (cs + 4) + 12, feet2 = 2 * (cs + 4) + 12;   // the bars' captions have no size line
        const slotW = i => Math.max(labelW[i], D[i].f + D[i].z * ob) + gap;
        const rowW = idx => idx.reduce((t, i) => t + slotW(i), -gap);
        const tall = (idx, min = 0) => Math.max(min, ...idx.map(i => (D[i].h !== undefined ? D[i].h : D[i].f + D[i].z * ob)));
        const height = () => head + tall(maps) + feet + (flats.length ? rowGap + head + tall(flats, sideH - head - feet2) + feet2 : 0) + (d.broken ? SIZE.text + 14 : 0);
        F = 150;
        for (let i = 0; i < 30; i++) {
            D = dims(F);
            if (rowW(maps) <= width - 12 && rowW(flats) + sideW <= width - 12 && height() <= maxH) break;
            F *= 0.92;
        }
        F = Math.max(F, 24); D = dims(F);
        if ((rowW(maps) <= width - 12 && rowW(flats) + sideW <= width - 12) || cs === 11) {
            const items = [];
            let y = head;
            for (const idx of [maps, flats]) {
                if (!idx.length) continue;
                const h = tall(idx, idx === flats ? sideH - head - feet2 : 0), mid = y + h / 2;   // the key may sit beside the bars' captions
                let cx = Math.max(6, (width - rowW(idx) - (idx === flats ? sideW : 0)) / 2);
                for (const i of idx) {
                    const w = slotW(i) - gap, it = { i, x: cx, w, f: D[i].f, z: D[i].z * ob, top: y, bottom: y + h, mid };
                    if (D[i].h !== undefined) { it.bar = true; it.h = D[i].h; }
                    items.push(it); cx += w + gap;
                }
                y += h + feet + rowGap + head;
            }
            return { items, height: height(), head, feet, cs, width };
        }
    }
}

/** A layer's drawn shape: the box (front face plus the oblique top and side) or the bar, centred in its slot. */
function shapeOf(it) {
    if (it.bar) { const bx = it.x + (it.w - it.f) / 2; return { x: bx, y: it.mid - it.h / 2, w: it.f, h: it.h }; }
    const bw = it.f + it.z, bx = it.x + (it.w - bw) / 2, by = it.mid - (it.f + it.z) / 2 + it.z;
    return { x: bx, y: by, w: it.f, h: it.f, z: it.z };
}

function hit(canvas, e) {
    if (!geo) return null;
    const b = canvas.getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
    const it = geo.items.find(it => px >= it.x - 8 && px <= it.x + it.w + 8 && py >= it.top - geo.head && py <= it.bottom + geo.feet);
    return it ? it.i : null;
}

// ---- drawing ----

function fillsOf(l, on, hover) {
    const dark = (document.documentElement.getAttribute('data-theme') || '').includes('dark'), k = dark ? 1.5 : 1;
    const base = l.kind === 'input' ? ['ink', 0.12] : l.kind === 'conv' ? ['blue', 0.2] : l.kind === 'pool' ? ['blue', 0.09] : l.kind === 'error' ? ['red', 0.1] : ['ink', 0.07];
    // picked: its own colour, outlined in gold, so the gold cell the window makes shows on it
    return { name: base[0], a: base[1] * k * (hover || on ? 1.6 : 1), line: on ? col('gold-strong') : l.kind === 'error' ? col('red') : col(base[0] === 'blue' ? 'blue' : 'axis') };
}

function drawShape(ctx, l, it, on, hover) {
    const S = shapeOf(it), c = fillsOf(l, on, hover);
    ctx.lineWidth = on ? 2.5 : 1.2; ctx.strokeStyle = c.line;
    if (l.kind === 'error') ctx.setLineDash([4, 3]);
    if (S.z) {   // top and side faces, darker than the front
        const poly = (pts, a) => { ctx.beginPath(); pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fillStyle = col('surface'); ctx.fill(); ctx.fillStyle = col(c.name, a); ctx.fill(); ctx.stroke(); };
        poly([[S.x, S.y], [S.x + S.z, S.y - S.z], [S.x + S.w + S.z, S.y - S.z], [S.x + S.w, S.y]], c.a * 0.7);
        poly([[S.x + S.w, S.y], [S.x + S.w + S.z, S.y - S.z], [S.x + S.w + S.z, S.y + S.h - S.z], [S.x + S.w, S.y + S.h]], c.a * 1.4);
    }
    ctx.fillStyle = col('surface'); ctx.fillRect(S.x, S.y, S.w, S.h);
    ctx.fillStyle = col(c.name, c.a); ctx.fillRect(S.x, S.y, S.w, S.h);
    ctx.strokeRect(S.x, S.y, S.w, S.h);
    ctx.setLineDash([]);
    if (l.kind === 'error') {
        ctx.strokeStyle = col('red'); ctx.lineWidth = 2; ctx.beginPath();
        ctx.moveTo(S.x + 3, S.y + 3); ctx.lineTo(S.x + S.w - 3, S.y + S.h - 3); ctx.moveTo(S.x + S.w - 3, S.y + 3); ctx.lineTo(S.x + 3, S.y + S.h - 3); ctx.stroke();
    }
}

function arrow(ctx, pts) {
    ctx.strokeStyle = col('axis'); ctx.fillStyle = col('axis'); ctx.lineWidth = SIZE.thin;
    ctx.beginPath(); pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke();
    const [x1, y1] = pts[pts.length - 2], [x2, y2] = pts[pts.length - 1], a = Math.atan2(y2 - y1, x2 - x1), h = 8;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - h * Math.cos(a - 0.4), y2 - h * Math.sin(a - 0.4)); ctx.lineTo(x2 - h * Math.cos(a + 0.4), y2 - h * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
}

function drawWindow(ctx, l, lp, prev, sel) {
    const P = shapeOf(prev), S = shapeOf(sel), k = l.kind === 'conv' ? l.k : 2;
    const win = clamp(P.w * k / lp.shape[1], 12, P.w * 0.6), cell = clamp(S.w / l.shape[1], 6, S.w * 0.4);
    // a third of the way in, on both, so the lines between them clear the boxes' edges
    const wx = P.x + (P.w - win) * 0.3, wy = P.y + (P.h - win) * 0.3, sx = S.x + (S.w - cell) * 0.3, sy = S.y + (S.h - cell) * 0.3;
    const gold = col('gold-strong'), z = l.kind === 'conv' ? P.z || 0 : 0;   // a pool works on one map at a time
    ctx.strokeStyle = gold; ctx.lineWidth = 1.5;
    if (z) {   // the window runs back through every channel: a gold bar into the box
        const face = pts => { ctx.beginPath(); pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fill(); ctx.stroke(); };
        ctx.fillStyle = col('gold-strong', 0.3);
        face([[wx, wy], [wx + z, wy - z], [wx + z + win, wy - z], [wx + win, wy]]);
        face([[wx + win, wy], [wx + z + win, wy - z], [wx + z + win, wy - z + win], [wx + win, wy + win]]);
    }
    ctx.fillStyle = col('gold-strong', 0.55); ctx.fillRect(wx, wy, win, win); ctx.strokeRect(wx, wy, win, win);
    ctx.fillStyle = gold; ctx.fillRect(sx, sy, cell, cell);
    ctx.setLineDash([4, 3]); ctx.lineWidth = 1.3; ctx.beginPath();
    ctx.moveTo(wx + win + z, wy - z); ctx.lineTo(sx, sy); ctx.moveTo(wx + win, wy + win); ctx.lineTo(sx, sy + cell); ctx.stroke(); ctx.setLineDash([]);
    // name the filter by its full size, depth included: most diagrams draw it flat, and that's what hides it
    const fs = FigureStyle.get(), tag = l.kind === 'conv' ? [`${k}×${k}×${lp.shape[0]}`, 'filter'] : ['2×2', 'window'];
    ctx.font = fs.font(SIZE.small, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
    tag.forEach((t, j) => {
        const ty = wy + win + 4 + j * (SIZE.small + 2);
        ctx.lineWidth = 4; ctx.strokeStyle = col('surface'); ctx.strokeText(t, wx + win / 2, ty);
        ctx.fillStyle = gold; ctx.fillText(t, wx + win / 2, ty);
    });
}

/** The key, its top-left corner at (x, y): a box whose sides are named height, width and channels. */
function drawKey(ctx, x, y) {
    const fs = FigureStyle.get(), { f, z } = KEY;
    ctx.font = fs.font(SIZE.small); const hw = ctx.measureText('height').width;
    const bx = x + hw + 8, by = y + z;
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1.2; ctx.fillStyle = col('ink', 0.06);
    [[[bx, by], [bx + z, by - z], [bx + f + z, by - z], [bx + f, by]], [[bx + f, by], [bx + f + z, by - z], [bx + f + z, by + f - z], [bx + f, by + f]]]
        .forEach(pts => { ctx.beginPath(); pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fill(); ctx.stroke(); });
    ctx.fillRect(bx, by, f, f); ctx.strokeRect(bx, by, f, f);
    ctx.fillStyle = col('muted');
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText('height', bx - 6, by + f / 2);
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText('width', bx + f / 2, by + f + 4);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('channels (maps)', bx + f + z + 6, by - z);
}

function renderNet(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const h = hit(canvas, e);
            canvas.style.cursor = h !== null && !readonly() ? 'pointer' : '';
            if (h !== viz.ui.hover) viz.setUI({ hover: h });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => { if (readonly() || e.button !== 0) return; const h = hit(canvas, e); if (h !== null) viz.set({ at: h }); });
        canvas.addEventListener('keydown', e => {
            if (readonly() || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            viz.set({ at: clamp((viz.state.at ?? 0) + (e.key === 'ArrowRight' ? 1 : -1), 0, viz.derived().layers.length - 1) });
        });
    }
    // in a slide (?embed=fig) the runtime gives the canvas its box and the network fits it, centred; on the site page
    // the network fits the window's height (one screen) and the canvas takes the network's shape
    let ctx, W, H;
    if (document.documentElement.getAttribute('data-embed') === 'fig') {
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(d, W, H);
        const dy = Math.max(0, (H - geo.height) / 2);
        geo.items.forEach(it => { it.top += dy; it.bottom += dy; it.mid += dy; });
    } else {
        const box0 = canvas.getBoundingClientRect(), width = box0.width || 600;
        const below = document.getElementById('cd-settings'), under = below && below.offsetParent ? below.getBoundingClientRect().bottom - box0.bottom : 0;
        const maxH = embedded() ? 520 : Math.max(280, window.innerHeight - (box0.top + window.scrollY) - under - 24);
        geo = plan(d, width, maxH);
        canvas.style.aspectRatio = (width / Math.max(geo.height, width / 2.4)).toFixed(4);
        ({ ctx, width: W, height: H } = fitCanvas(canvas));
        geo = plan(d, W, H);
        const dy = Math.max(0, (H - geo.height) / 2);
        geo.items.forEach(it => { it.top += dy; it.bottom += dy; it.mid += dy; });
    }
    ctx.clearRect(0, 0, W, H);
    const fs = FigureStyle.get(), L = d.layers, at = s.at, hov = viz.ui.hover;

    // arrows: along each row, and the bend from the end of the first row to the start of the second
    const its = geo.items;
    for (let j = 1; j < its.length; j++) {
        const a = its[j - 1], b = its[j], A = shapeOf(a), B = shapeOf(b);
        if (a.top === b.top) arrow(ctx, [[A.x + A.w + (A.z || 0) + 5, a.mid], [B.x - 5, b.mid]]);
        else {
            const yA = a.bottom + geo.feet - 2, yB = b.top - geo.head + 2, ym = (yA + yB) / 2;
            arrow(ctx, [[a.x + a.w / 2, yA], [a.x + a.w / 2, ym], [b.x + b.w / 2, ym], [b.x + b.w / 2, yB]]);
        }
    }

    for (const it of its) {
        const l = L[it.i], on = it.i === at;
        drawShape(ctx, l, it, on, it.i === hov && !on);
        const cx = it.x + it.w / 2;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic'; ctx.font = fs.font(SIZE.text, 'bold'); ctx.fillStyle = on ? col('gold-strong') : l.kind === 'error' ? col('red') : col('navy');
        ctx.fillText(l.name, cx, it.top - 10);
        ctx.textBaseline = 'top'; ctx.font = fs.font(geo.cs);
        caption(l).forEach((t, j) => {
            ctx.fillStyle = l.kind === 'error' ? col('red') : t.endsWith('weights') ? col('muted') : col('ink');
            ctx.fillText(t, cx, it.bottom + 8 + j * (geo.cs + 4));
        });
    }

    // the picked conv or pool: its window on the layer before (k × k, through all that layer's channels) and the
    // one cell of one output map it makes, joined by dashed lines
    const sel = its.find(it => it.i === at), prev = sel && its.find(it => it.i === at - 1);
    if (sel && prev && (L[at].kind === 'conv' || L[at].kind === 'pool')) drawWindow(ctx, L[at], L[at - 1], prev, sel);

    // the total, after the last layer; or what went wrong
    const last = its[its.length - 1];
    if (d.broken) {
        const e = L[L.length - 1];
        ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = fs.font(SIZE.text); ctx.fillStyle = col('red');
        ctx.fillText(`${e.name}: ${e.msg}.`, 8, last.bottom + geo.feet + 6, W - 16);
    } else {
        const tx = last.x + last.w + 30, big = L[d.biggest], ty = last.top - geo.head + SIZE.text;
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.font = fs.font(SIZE.text, 'bold'); ctx.fillStyle = col('ink'); ctx.fillText(`${fmt(d.total)} weights`, tx, ty);
        ctx.font = fs.font(SIZE.small); ctx.fillStyle = col('muted'); ctx.fillText(`${pct(d.share)} in ${big.name}`, tx, ty + SIZE.small + 6);
        drawKey(ctx, tx, ty + SIZE.small + 24);
    }
}

// ---- the picked layer ----

/** A layer's output in words: "32 maps of 32 × 32", "512 units". */
function outWords(l) {
    if (l.kind === 'error') return '';
    if (isMap(l)) return `${plural(l.shape[0], l.kind === 'input' ? 'channel' : 'map')} of ${l.shape[1]}${x}${l.shape[2]}`;
    if (l.kind === 'flatten') return plural(l.shape[0], 'number');
    return plural(l.shape[0], l.out ? 'score' : 'unit');
}

function layerHTML(s, d) {
    const L = d.layers, l = L[s.at ?? 0], P = PRESETS[s.preset];
    if (!l) return '';
    const share = d.total ? ` (${pct(l.weights / d.total)} of the network)` : '';
    const f = (a, b) => `<div class="math-formula-display"><code>${a}</code></div>${b ? `<p class="formula-desc">${b}</p>` : ''}`;
    const lp = L[(s.at ?? 0) - 1];
    const io = lp ? `<div class="cd-io"><div><span>In</span>${outWords(lp)}</div><div><span>Out</span>${outWords(l)}</div></div>` : '';
    const head = `<p class="cd-layer-name"><strong>${esc(l.name)}</strong> <span class="cd-shape">${lp ? '' : outWords(l)}</span></p>`;
    if (l.kind === 'input') return head + `<p>${P.what}: ${l.shape[0]} channel${l.shape[0] > 1 ? 's' : ''} of ${l.shape[1]}${x}${l.shape[2]} pixels, ${fmt(l.shape[0] * l.shape[1] * l.shape[2])} numbers. No weights.</p>`;
    if (l.kind === 'error') return head + `<p class="cd-bad">${esc(l.msg)}.</p><p class="formula-desc">out = ⌊(${l.n} + 2·${s.pad} − ${s.k}) / ${s.stride}⌋ + 1 is less than 1 here. Add padding, or use a smaller kernel, stride 1 or fewer blocks.</p>`;
    if (l.kind === 'conv') {
        const o = l.shape[1], what = lp.kind === 'input' ? 'image' : 'maps';
        return head + io + `<p>A filter is 3D: <strong>${l.k}${x}${l.k}${x}${l.cin}</strong>, as deep as its input (${l.cin} ${l.cin > 1 ? 'channels' : 'channel'}). <code>kernel_size=${l.k}</code> sets only its width and height; it covers every channel at once and never slides through them. On one spot its ${l.k}·${l.k}·${l.cin} = ${l.k * l.k * l.cin} weights times the numbers under it, summed, give <strong>one number</strong>: the gold cell. `
            + `Sliding it across the ${l.n}${x}${l.n} ${what} gives <strong>one ${o}${x}${o} map</strong>. ${l.cout} filters give <strong>${l.cout} maps</strong>. Then ReLU, which has no weights.</p>`
            + f(`out = ⌊(${l.n} + 2·${l.pad} − ${l.k}) / ${l.stride}⌋ + 1 = ${o}`, 'The side of each map: n in, k the window, p the padding, s the stride.')
            + f(`${l.cout} × (${l.k}·${l.k}·${l.cin}) + ${l.cout} = ${fmt(l.weights)}`, `Weights per filter, times filters, plus one bias each${share}.`);
    }
    if (l.kind === 'pool') return head + io + `<p>A 2${x}2 window (gold, on one map) keeps the largest of the 4 numbers under it: one cell of the output. It steps by 2, so each side halves, and works on each map by itself, so the ${l.shape[0]} maps stay ${l.shape[0]}.</p>`
        + f(`⌊${l.n} / 2⌋ = ${l.shape[1]}`, 'No weights: it only picks.');
    if (l.kind === 'flatten') return head + io + `<p>Lays the ${shapeText(l.from, x)} maps out in one row, for the fully connected layers.</p>`
        + f(`${l.from.join(' · ')} = ${fmt(l.shape[0])}`, 'No weights.');
    return head + io + `<p>${l.out ? 'The output: one score per class. ' : ''}Every one of the ${fmt(l.nin)} inputs connects to each of the ${fmt(l.nout)} units${l.out ? '' : ', then ReLU'}.</p>`
        + f(`${fmt(l.nin)} × ${fmt(l.nout)} + ${fmt(l.nout)} = ${fmt(l.weights)}`, `A weight per connection, plus one bias per unit${share}.`);
}

function renderLayer(el, s, d) { const html = layerHTML(s, d); if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } }

// ---- the code: the network in PyTorch, as the book writes it (lec-cnn-pytorch) ----

const WORDS = { kw: ['for', 'in'], bi: ['sum', 'print'] }, hl = t => highlight(t, WORDS);

function codeLines(s, d) {
    const L = d.layers, out = [{ t: 'cnn = nn.Sequential(', c: `in: ${shapeText(L[0].shape, ' x ')}`, at: 0 }];
    L.forEach((l, i) => {
        if (l.kind === 'conv') {
            out.push({ t: `    nn.Conv2d(${l.cin}, ${l.cout}, kernel_size=${l.k}${l.pad ? `, padding=${l.pad}` : ''}${l.stride > 1 ? `, stride=${l.stride}` : ''}),`, c: `-> ${shapeText(l.shape, ' x ')}`, at: i });
            out.push({ t: '    nn.ReLU(),', at: i });
        } else if (l.kind === 'pool') out.push({ t: '    nn.MaxPool2d(2),', c: `-> ${shapeText(l.shape, ' x ')}`, at: i });
        else if (l.kind === 'flatten') out.push({ t: '    nn.Flatten(),', c: `-> ${fmt(l.shape[0])}`, at: i });
        else if (l.kind === 'fc') out.push({ t: `    nn.Linear(${L[i - 1].kind === 'flatten' ? L[i - 1].from.join(' * ') : l.nin}, ${l.nout})${l.out ? '' : ', nn.ReLU()'},`, c: `-> ${l.nout}`, at: i });
        else if (l.kind === 'error') out.push({ t: `    # ${l.name}: ${l.msg}`, at: i });
    });
    out.push({ t: ')' });
    if (!d.broken) out.push({ t: 'print(sum(p.numel() for p in cnn.parameters()))', c: fmt(d.total) });
    return out;
}

function renderCode(el, s, d, viz) {
    const L = codeLines(s, d), colm = Math.max(...L.filter(l => l.c).map(l => l.t.length)) + 2;
    const html = '<div class="viz-code" translate="no"><div class="gutter">' + L.map((_, i) => `<div>${i + 1}</div>`).join('') + '</div><div class="src">'
        + L.map(l => `<div class="ln"${l.at !== undefined ? ` data-at="${l.at}"` : ''}>${hl(l.t)}`
            + (l.c ? `<span class="cm" style="margin-left:${colm - l.t.length}ch"># ${esc(l.c)}</span>` : '') + '</div>').join('') + '</div></div>';
    if (el.dataset.html !== html) {
        el.dataset.html = html; el.innerHTML = html;
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('click', e => { const ln = e.target.closest('.ln[data-at]'); if (ln && !readonly()) viz.set({ at: +ln.dataset.at }); });
        }
    }
    el.querySelectorAll('.ln[data-at]').forEach(ln => ln.classList.toggle('viz-at', +ln.dataset.at === s.at && s.at > 0));
    fitCode(el, embedded() ? SIZE.small : 13);
}

// ---- the Math tab: every layer ----

function renderTable(el, s, d, viz) {
    const rows = d.layers.map((l, i) => `<tr data-at="${i}"${i === s.at ? ' class="cd-at"' : ''}><td>${esc(l.name)}</td><td>${l.kind === 'error' ? '<span class="cd-bad">no room</span>' : shapeText(l.shape, x)}</td><td>${l.weights ? fmt(l.weights) : '—'}</td></tr>`).join('');
    const html = '<h4><i class="fa fa-table"></i> Layer by layer</h4>'
        + `<table class="table table-condensed cd-table"><thead><tr><th>Layer</th><th title="channels × height × width">Output: maps × H × W</th><th>Weights</th></tr></thead><tbody>${rows}</tbody>`
        + (d.broken ? '' : `<tfoot><tr><td>Total</td><td></td><td>${fmt(d.total)}</td></tr></tfoot>`) + '</table>'
        + '<h4><i class="fa fa-arrows-alt"></i> Output size</h4>'
        + '<div class="math-formula-display"><code>out = ⌊(n + 2p − k) / s⌋ + 1</code></div>'
        + '<p class="formula-desc">n the input side, k the kernel, p the padding, s the stride. Padding ⌊k/2⌋ with stride 1 keeps the size (same padding); a 2×2 pool halves it.</p>'
        + '<h4><i class="fa fa-cubes"></i> Weights</h4>'
        + '<div class="math-formula-display"><code>conv: out × (k·k·in) + out</code></div>'
        + '<div class="math-formula-display"><code>linear: in × out + out</code></div>'
        + '<p class="formula-desc">A filter is shared across every position, so a convolution\'s weights don\'t depend on the image size. The first linear layer\'s do: it connects every number of the flattened maps to every unit, which is why it usually holds most of the network.</p>';
    if (el.dataset.html !== html) {
        el.dataset.html = html; el.innerHTML = html;
        if (!el.dataset.bound) {
            el.dataset.bound = '1';
            el.addEventListener('click', e => { const tr = e.target.closest('tr[data-at]'); if (tr && !readonly()) viz.set({ at: +tr.dataset.at }); });
        }
    }
}

// ---- the page ----

const seg = (key, label, list, show = v => String(v)) => ({ type: 'segmented', key, label, options: list.map(v => ({ value: v, label: show(v) })), patch: v => ({ [key]: +v }) });

defineViz({
    id: 'cnn-dimensions',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['preset', 'kernel', 'shape'] },
    views: {
        net: { el: '#cd-net', figure: true, render: renderNet },
        layer: { el: '#cd-layer', render: renderLayer },
        code: { el: '#cd-code', render: renderCode },
        table: { el: '#cd-table', render: renderTable },
        settings: {
            el: '#cd-settings',
            controls: [
                { part: 'preset', controls: [{ type: 'select', key: 'preset', label: 'Network', options: PRESET_ORDER.map(k => ({ value: k, label: PRESETS[k].label })), patch: v => presetKnobs(v) },
                    seg('blocks', 'Conv blocks', CHOICES.blocks), { type: 'toggle', key: 'pool', label: 'Pooling' }] },
                { part: 'kernel', controls: [seg('filters', 'Filters', CHOICES.filters), seg('k', 'Kernel', CHOICES.k, v => `${v}×${v}`)] },
                { part: 'shape', controls: [seg('pad', 'Padding', CHOICES.pad), seg('stride', 'Stride', CHOICES.stride)] },
            ],
        },
    },
});
