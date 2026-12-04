/**
 * Embeddings visualizer (MNIST and CIFAR-10), on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in
 * mnist-model.js; the projections and the images load from static/json.
 *
 * Parts: badge, plot (figure: every image as a point; hover to see it, click to pick it), legend (click a class to
 * pick it out, the eye hides it), play (step through training), timeline (accuracy by epoch; click an epoch), pick (the
 * picked image and its nearest neighbours in the picture), settings, classes (Classes tab), math (Math tab).
 * Group controls = play + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, DATASET_ORDER, SOURCES, METHODS, METHOD_ORDER, SNAPSHOTS, K, NEIGHBOURS, STATE_VERSION, STATE_DEFAULTS,
         LEGACY_PARAMS, migrateState, normalizeState, derive as deriveModel, describe, files } from './mnist-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pct = v => `${(100 * v).toFixed(0)}%`;
const classCol = (k, a) => col(`class-${k}`, a);

// ---- data: the points file and the images file for (dataset, source), fetched once each ----

const cache = new Map(), pending = new Map();
let viz = null;
function fetchOnce(url, then) {
    if (cache.has(url)) return cache.get(url);
    if (!pending.has(url)) {
        pending.set(url, fetch(url).then(r => { if (!r.ok) throw new Error(url); return r.json(); })
            .then(json => { const v = then ? then(json) : json; cache.set(url, v); return v; })
            .then(v => (v instanceof Promise ? v : null))
            .then(() => viz?.refresh())
            .catch(() => { pending.delete(url); const el = document.querySelector('#mn-badge'); if (el) el.textContent = 'Could not load the data.'; }));
    }
    return null;
}
const pointsFor = s => fetchOnce(files(s.dataset, s.source).points);
/** The images: data URLs, and decoded Image objects for drawing on the canvas. */
function imagesFor(s) {
    return fetchOnce(files(s.dataset, s.source).images, list => {
        const urls = list.map(b => 'data:image/png;base64,' + b);
        const imgs = urls.map(u => { const im = new Image(); im.src = u; return im; });
        Promise.all(imgs.slice(0, 50).map(im => im.decode().catch(() => null))).then(() => viz?.refresh());
        return { urls, imgs };
    });
}
const derive = s => deriveModel(s, pointsFor(s));

// ---- the plot ----

let geo = null, shownKey = '';
const AXIS_NAMES = { pca: ['PC 1', 'PC 2'], tsne: ['t-SNE 1', 't-SNE 2'], umap: ['UMAP 1', 'UMAP 2'] };

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const at = e => {
            if (!geo) return null;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            let best = null, bd = (geo.r + 4) ** 2;
            for (const p of geo.drawn) { const q = (p.x - x) ** 2 + (p.y - y) ** 2; if (q < bd) { bd = q; best = p; } }
            return best ? best.i : null;
        };
        canvas.addEventListener('pointermove', e => {
            const i = at(e);
            canvas.style.cursor = i !== null && !readonly() ? 'pointer' : '';
            if (i !== viz.ui.hover) viz.setUI({ hover: i });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            viz.set({ pick: at(e) });
        });
    }
    const cap = el.querySelector('figcaption');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    if (d.loading) {
        ctx.fillStyle = col('muted'); ctx.font = `13px ${mono()}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`Loading ${DATASETS[s.dataset].label}…`, W / 2, H / 2);
        geo = null; cap.textContent = '';
        return;
    }
    const M = mono(), pad = s.axes ? 30 : 12, b = d.bounds;
    const sx = (W - 2 * pad) / (b.x1 - b.x0 || 1), sy = (H - 2 * pad) / (b.y1 - b.y0 || 1), sc = Math.min(sx, sy);
    const ox = (W - sc * (b.x1 - b.x0)) / 2, oy = (H - sc * (b.y1 - b.y0)) / 2;
    const X = x => ox + (x - b.x0) * sc, Y = y => H - oy - (y - b.y0) * sc;
    if (s.axes) {
        ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
        ctx.strokeRect(ox - 6.5, oy - 6.5, sc * (b.x1 - b.x0) + 13, sc * (b.y1 - b.y0) + 13);
        ctx.fillStyle = col('muted'); ctx.font = `10px ${M}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(AXIS_NAMES[s.method][0], W / 2, H - oy + 9);
        ctx.save(); ctx.translate(ox - 10, H / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'bottom'; ctx.fillText(AXIS_NAMES[s.method][1], 0, 0); ctx.restore();
    }
    const key = `${s.dataset}|${s.source}`;
    const changed = key !== shownKey;   // a hover left from the other data
    if (changed) { shownKey = key; if (viz.ui.hover !== null) setTimeout(() => viz.setUI({ hover: null })); }
    const r = s.size / 2 + 0.5, alpha = s.opacity / 100, hidden = new Set(s.hidden), hov = readonly() || changed ? null : viz.ui.hover;
    const drawn = [];
    const order = d.points.map((_, i) => i).filter(i => !hidden.has(d.labels[i]));
    if (s.focus !== null) order.sort((a, c) => (d.labels[a] === s.focus) - (d.labels[c] === s.focus));   // the focus class on top
    for (const i of order) {
        const p = d.points[i], x = X(p[0]), y = Y(p[1]), k = d.labels[i];
        const a = s.focus === null || k === s.focus ? alpha : alpha * 0.12;
        ctx.fillStyle = classCol(k, a);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
        drawn.push({ i, x, y });
    }
    geo = { drawn, r };
    // the pick and its neighbours
    if (d.pick !== null) {
        const p = d.points[d.pick], px = X(p[0]), py = Y(p[1]), k = d.labels[d.pick];
        ctx.lineWidth = 1;
        for (const j of d.neighbours) {
            const q = d.points[j];
            ctx.strokeStyle = col('ink', 0.45); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(X(q[0]), Y(q[1])); ctx.stroke();
        }
        for (const j of d.neighbours) {
            const q = d.points[j];
            ctx.strokeStyle = col(d.labels[j] === k ? 'green' : 'red'); ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(X(q[0]), Y(q[1]), r + 2.5, 0, 2 * Math.PI); ctx.stroke();
        }
        ctx.fillStyle = classCol(k); ctx.strokeStyle = col('ink'); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px, py, r + 3, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
    // hover: the image itself
    if (hov !== null && hov < d.points.length && !hidden.has(d.labels[hov])) {
        const p = d.points[hov], x = X(p[0]), y = Y(p[1]), k = d.labels[hov];
        ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r + 2, 0, 2 * Math.PI); ctx.stroke();
        const im = imagesFor(s);
        const sz = clamp(W * 0.13, 56, 84), name = DATASETS[s.dataset].classes[k];
        ctx.font = `11px ${M}`;
        const bw = Math.max(sz, ctx.measureText(name).width) + 12, bh = sz + 26;
        let bx = x + 12, by = y - bh - 8;
        if (bx + bw > W) bx = x - bw - 12;
        if (by < 0) by = y + 12;
        ctx.fillStyle = col('surface'); ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = classCol(k); ctx.lineWidth = 2; ctx.strokeRect(bx + 1, by + 1, bw - 2, bh - 2);
        const img = im?.imgs[hov];
        if (img && img.complete && img.naturalWidth) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, bx + (bw - sz) / 2, by + 6, sz, sz); ctx.imageSmoothingEnabled = true; }
        else { ctx.fillStyle = col('sunken'); ctx.fillRect(bx + (bw - sz) / 2, by + 6, sz, sz); }
        ctx.fillStyle = col('ink'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, bx + bw / 2, by + sz + 16);
    }
    if (readonly()) { cap.textContent = ''; return; }
    cap.textContent = d.pick !== null
        ? `The picked ${s.dataset === 'mnist' ? 'digit' : 'image'} and its ${NEIGHBOURS} nearest points in this picture: green rings share its class, red do not.`
        : `Each point is one image; nearby points were near in the ${s.source === 'cnn' ? '128 CNN features' : `${DATASETS[s.dataset].rawDims} pixel values`}, as ${METHODS[s.method].label} sees it. Hover to see an image; click to pick it.`;
}

// ---- the legend ----

function renderLegend(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            if (readonly()) return;
            const eye = e.target.closest('[data-hide]'), chip = e.target.closest('[data-class]');
            if (eye) {
                const k = +eye.dataset.hide, h = new Set(viz.state.hidden);
                h.has(k) ? h.delete(k) : h.add(k);
                viz.set({ hidden: [...h], focus: viz.state.focus === k ? null : viz.state.focus });
            } else if (chip) {
                const k = +chip.dataset.class;
                viz.set({ focus: viz.state.focus === k ? null : k, hidden: viz.state.hidden.filter(x => x !== k) });
            }
        });
    }
    const names = DATASETS[s.dataset].classes, hidden = new Set(s.hidden);
    const sig = `${s.dataset}|${s.hidden}|${s.focus}|${document.documentElement.getAttribute('data-theme')}`;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.innerHTML = '<div class="mn-legend">' + names.map((n, k) => `<span class="mn-chip${hidden.has(k) ? ' mn-off' : ''}${s.focus === k ? ' active' : ''}">`
        + `<button type="button" class="mn-chip-main" data-class="${k}" title="Pick out ${esc(n)}"><span class="mn-dot" style="background:${classCol(k)}"></span>${esc(n)}</button>`
        + `<button type="button" class="mn-eye" data-hide="${k}" title="${hidden.has(k) ? 'Show' : 'Hide'} ${esc(n)}" aria-label="${hidden.has(k) ? 'Show' : 'Hide'} ${esc(n)}"><i class="fa ${hidden.has(k) ? 'fa-eye-slash' : 'fa-eye'}"></i></button></span>`).join('') + '</div>';
}

// ---- training: accuracy by epoch ----

let tgeo = null;
function renderTimeline(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.mn-tl-note');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || !tgeo || e.button !== 0) return;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left;
            let best = 0;
            tgeo.xs.forEach((px, i) => { if (Math.abs(px - x) < Math.abs(tgeo.xs[best] - x)) best = i; });
            viz.set({ snap: best === tgeo.xs.length - 1 ? null : best });
        });
    }
    if (d.loading || !d.snaps) {
        canvas.hidden = true; tgeo = null;
        note.textContent = d.loading ? '' : 'Raw pixels: nothing is trained. Switch to CNN features to watch the network learn.';
        return;
    }
    canvas.hidden = false;
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const M = mono(), l = 34, r = 10, t = 10, bt = 22, E = d.epochs;
    const vals = d.snaps.flatMap(sn => [sn.knn, sn.train == null ? null : sn.train / 100]).filter(v => v != null);
    const lo = Math.max(0, Math.floor((Math.min(...vals) - 0.05) * 10) / 10);
    const X = e => l + (W - l - r) * e / E, Y = v => t + (H - t - bt) * (1 - (v - lo) / (1 - lo));
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1; ctx.font = `10px ${M}`; ctx.fillStyle = col('muted');
    for (const v of [lo, (lo + 1) / 2, 1]) { ctx.beginPath(); ctx.moveTo(l, Y(v) + 0.5); ctx.lineTo(W - r, Y(v) + 0.5); ctx.stroke(); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(`${Math.round(v * 100)}%`, l - 4, Y(v)); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    d.snaps.forEach(sn => ctx.fillText(String(sn.epoch), X(sn.epoch), H - bt + 5));
    const line = (key, c) => {
        ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath();
        let first = true;
        d.snaps.forEach(sn => { if (sn[key] == null) return; const v = key === 'train' ? sn[key] / 100 : sn[key]; first ? ctx.moveTo(X(sn.epoch), Y(v)) : ctx.lineTo(X(sn.epoch), Y(v)); first = false; });
        ctx.stroke();
        d.snaps.forEach(sn => { if (sn[key] == null) return; const v = key === 'train' ? sn[key] / 100 : sn[key]; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(X(sn.epoch), Y(v), 3, 0, 2 * Math.PI); ctx.fill(); });
    };
    line('train', col('gold-strong'));
    line('knn', col('blue'));
    const cx = X(d.epoch);
    ctx.strokeStyle = col('ink', 0.5); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(cx + 0.5, t); ctx.lineTo(cx + 0.5, H - bt); ctx.stroke(); ctx.setLineDash([]);
    tgeo = { xs: d.snaps.map(sn => X(sn.epoch)) };
    const sn = d.snaps[d.snap];
    note.innerHTML = `Epoch <b>${d.epoch}</b> of ${d.epochs}: `
        + `<span class="mn-key mn-key-train"></span>training accuracy ${sn.train == null ? '— (not trained yet)' : sn.train.toFixed(1) + '%'} · `
        + `<span class="mn-key mn-key-knn"></span>${K}-NN in this picture ${pct(sn.knn)}`
        + (readonly() ? '' : '. Click an epoch.');
}

// ---- the picked image ----

function renderPick(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-pick]'); if (!b || readonly()) return;
            viz.set({ pick: b.dataset.pick === '' ? null : +b.dataset.pick });
        });
    }
    if (d.loading) { el.innerHTML = ''; return; }
    if (d.pick === null) {
        el.innerHTML = `<p class="mn-empty">Click a point to see its ${s.dataset === 'mnist' ? 'digit' : 'image'} and its ${NEIGHBOURS} nearest neighbours in the picture.</p>`;
        return;
    }
    const im = imagesFor(s), names = DATASETS[s.dataset].classes, k = d.labels[d.pick];
    const img = i => (im ? `<img src="${im.urls[i]}" alt="${esc(names[d.labels[i]])}">` : '<span class="mn-noimg"></span>');
    const same = d.neighbours.filter(j => d.labels[j] === k).length;
    el.innerHTML = '<div class="mn-pick">'
        + `<div class="mn-pick-main">${img(d.pick)}<div class="mn-pick-label"><span class="mn-dot" style="background:${classCol(k)}"></span>${esc(names[k])}</div>`
        + `<button type="button" class="btn btn-default btn-xs" data-pick="">Clear</button></div>`
        + `<div class="mn-pick-nb"><div class="mn-sub">Nearest ${NEIGHBOURS} in this picture: <b>${same}</b> are ${esc(names[k])}${same === NEIGHBOURS ? '' : `; a ${K}-NN vote here would say <b>${esc(names[voteOf(d, d.pick)])}</b>`}.</div>`
        + '<div class="mn-nb-grid">' + d.neighbours.map(j => `<button type="button" class="mn-nb ${d.labels[j] === k ? 'mn-same' : 'mn-diff'}" data-pick="${j}" title="Pick this one">${img(j)}<span>${esc(names[d.labels[j]])}</span></button>`).join('') + '</div></div></div>';
}
/** The 5-NN vote for one point, from its nearest neighbours (the first K of the 8). */
function voteOf(d, i) {
    const nb = d.neighbours.slice(0, K), count = new Map();
    for (const j of nb) count.set(d.labels[j], (count.get(d.labels[j]) || 0) + 1);
    const top = Math.max(...count.values());
    return d.labels[nb.find(j => count.get(d.labels[j]) === top)];
}

// ---- the tabs ----

function renderClasses(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-class]'); if (!b || readonly()) return;
            const k = +b.dataset.class;
            viz.set({ focus: viz.state.focus === k ? null : k, hidden: viz.state.hidden.filter(x => x !== k) });
        });
    }
    if (d.loading) { el.innerHTML = '<p class="mn-empty">Loading…</p>'; return; }
    const names = DATASETS[s.dataset].classes, sum = d.summary;
    el.innerHTML = `<h4><i class="fa fa-th-list"></i> How well each class separates</h4>`
        + `<p class="formula-desc">For each image: do most of its ${K} nearest points in this picture share its class? Click a class to pick it out.</p>`
        + '<table class="table table-condensed mn-classes"><tbody>'
        + names.map((n, k) => `<tr class="${s.focus === k ? 'active' : ''}" data-class="${k}"><td><span class="mn-dot" style="background:${classCol(k)}"></span>${esc(n)}</td>`
            + `<td class="mn-bar-cell"><span class="mn-bar" style="width:${(100 * sum.perClass[k]).toFixed(0)}%;background:${classCol(k, 0.55)}"></span><span class="mn-bar-num">${pct(sum.perClass[k])}</span></td></tr>`).join('')
        + '</tbody></table>'
        + (sum.pair ? `<p class="formula-desc">Most often mixed up here: <b>${esc(names[sum.pair.a])}</b> and <b>${esc(names[sum.pair.b])}</b> (${sum.pair.count} images).</p>` : '');
}

function renderMath(el, s, d) {
    if (d.loading) { el.innerHTML = '<p class="mn-empty">Loading…</p>'; return; }
    const ds = DATASETS[s.dataset];
    el.innerHTML = '<h4><i class="fa fa-superscript"></i> Separation in the picture</h4>'
        + `<div class="math-formula-display"><code>acc = (1/N) Σ<sub>i</sub> [ vote<sub>${K}</sub>(i) = y<sub>i</sub> ]</code></div>`
        + `<p class="formula-desc">vote<sub>${K}</sub>(i) is the most common class among the ${K} points nearest to point i in the 2-D picture, i itself left out (ties: the nearest of the tied classes). Here: <b>${pct(d.summary.accuracy)}</b> of ${d.points.length}. Chance is 10%.</p>`
        + '<h4><i class="fa fa-arrows-alt"></i> Sizes</h4>'
        + `<p class="formula-desc">Each image is ${s.source === 'cnn' ? `128 numbers: the CNN's last hidden layer` : `${ds.rawDims} numbers: its pixels (${ds.image} × ${ds.image}${s.dataset === 'cifar10' ? ' × 3 colours' : ''})`}. ${METHODS[s.method].label} squeezes that to 2.</p>`
        + (s.method === 'pca' ? '<p class="formula-desc">PCA keeps the two directions of greatest variance: a linear projection, so distances along them mean something, but most of the variance is in the other directions.</p>'
            : `<p class="formula-desc">${METHODS[s.method].label} keeps who is near whom and gives up on far distances: the gaps between clusters, and the clusters’ sizes, mean little.</p>`)
        + (s.source === 'cnn' ? '<h4><i class="fa fa-repeat"></i> Comparing epochs</h4><p class="formula-desc">Each epoch was projected on its own, so its axes are arbitrary. Every epoch is turned, mirrored and scaled to best match the last one (orthogonal Procrustes: minimize Σ |s R a<sub>i</sub> + t − b<sub>i</sub>|²). That changes the view only, not who is near whom.</p>'
            + (d.finalTest != null ? `<p class="formula-desc">After ${d.epochs} epochs the network classifies ${d.finalTest}% of the test set correctly.</p>` : '') : '');
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

const isRaw = st => st.source === 'raw';
viz = defineViz({
    id: 'mnist',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#mn-badge', render: renderBadge },
        plot: { el: '#mn-plot', figure: true, render: renderPlot },
        legend: { el: '#mn-legend', render: renderLegend },
        play: {
            el: '#mn-play',
            controls: [{ type: 'playback', key: 'snap', count: st => (isRaw(st) ? 0 : SNAPSHOTS[st.dataset] - 1), doneLabel: 'trained', hidden: isRaw }],
        },
        timeline: { el: '#mn-timeline', render: renderTimeline },
        pick: { el: '#mn-pick', render: renderPick },
        settings: {
            el: '#mn-settings',
            controls: [
                [{ type: 'segmented', key: 'dataset', label: 'Data', options: DATASET_ORDER.map(k => ({ value: k, label: DATASETS[k].label })), patch: v => ({ dataset: v, hidden: [], focus: null, pick: null, snap: 0 }) },
                 { type: 'segmented', key: 'source', label: 'From', options: Object.keys(SOURCES).map(k => ({ value: k, label: SOURCES[k].label })), patch: v => ({ source: v, pick: null }) }],
                [{ type: 'segmented', key: 'method', label: 'Projection', options: METHOD_ORDER.map(k => ({ value: k, label: METHODS[k].label })) }],
                [{ type: 'slider', key: 'size', label: 'Point size', min: 2, max: 12, step: 1 },
                 { type: 'slider', key: 'opacity', label: 'Opacity', min: 20, max: 100, step: 5, format: v => `${v}%` },
                 { type: 'toggle', key: 'axes', label: 'Axes' }],
            ],
        },
        classes: { el: '#mn-classes', render: renderClasses },
        math: { el: '#mn-math', render: renderMath },
    },
});
