/**
 * Decision tree visualizer, on the shared runtime (static/js/lib/viz-runtime.js).
 * The model is static/js/dtree-model.js (pure, tested in tests/dtree-model.test.cjs); this file is views and wiring.
 *
 * Parts: plot, tools, controls, tree, predict, node.  e.g. dtree.html?embed=part&parts=plot,tree
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS, CRITERIA, MAX_CLASSES, MAX_DEPTH, pointsOf, bestSplit, specFor, editSpec, derive,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState, normalizeState } from './dtree-model.js';

const col = (name, a) => window.EAIColor(name, a);
const classColor = (c, a) => col('class-' + c, a);
const r4 = v => Math.round(v * 1e4) / 1e4;
const FEAT = { x: 'x₁', y: 'x₂' };
const f3 = v => v.toFixed(3);
const swatch = c => `<i class="dt-dot" style="background:var(--viz-class-${c})"></i>`;

// ---- plot geometry: the unit square, centred in the canvas, the same scale on both axes ----

function frame(w, h) {
    const pad = Math.max(6, Math.min(w, h) * 0.02), S = Math.min(w, h) - 2 * pad;
    const ox = (w - S) / 2, oy = (h - S) / 2;
    return { S, ox, oy, px: (x, y) => [ox + x * S, oy + (1 - y) * S], data: (X, Y) => [(X - ox) / S, 1 - (Y - oy) / S] };
}

/** A split's line on the plot: across its own region only. */
function splitSegment(n) {
    const b = n.bounds;
    return n.f === 'x' ? [[n.t, b.y0], [n.t, b.y1]] : [[b.x0, n.t], [b.x1, n.t]];
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const f = frame(width, height), unit = f.S / 500;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('sunken'); ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(f.ox, f.oy, f.S, f.S);

    const rect = (b, fill) => { const [x0, y0] = f.px(b.x0, b.y1), [x1, y1] = f.px(b.x1, b.y0); ctx.fillStyle = fill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); };
    const leaves = d.tree.nodes.filter(n => n.leaf);
    if (s.regions) leaves.forEach(l => rect(l.bounds, classColor(l.prediction, 0.16)));

    // the query's leaf, outlined
    if (d.query) {
        const b = d.query.leaf.bounds, [x0, y0] = f.px(b.x0, b.y1), [x1, y1] = f.px(b.x1, b.y0);
        ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = Math.max(2, 3 * unit); ctx.setLineDash([6, 4]);
        ctx.strokeRect(x0 + 1.5, y0 + 1.5, x1 - x0 - 3, y1 - y0 - 3); ctx.setLineDash([]);
    }

    // the splits; the picked one, and the query's path, stand out
    const onPath = new Set(d.query ? d.query.path.map(n => n.id) : []);
    d.tree.nodes.filter(n => !n.leaf).forEach(n => {
        const [a, b] = splitSegment(n), p = f.px(...a), q = f.px(...b);
        const picked = d.pick && d.pick.id === n.id;
        ctx.strokeStyle = picked ? col('gold-strong') : col('ink', onPath.has(n.id) ? 0.95 : 0.6);
        ctx.lineWidth = picked ? Math.max(3, 4.5 * unit) : Math.max(1.5, (n.depth === 0 ? 3 : 2.2) * unit);
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    });
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1; ctx.strokeRect(f.ox + 0.5, f.oy + 0.5, f.S - 1, f.S - 1);

    // the training points; those the tree gets wrong are crossed
    const pr = Math.max(3, 5.5 * unit);
    d.points.forEach((p, i) => {
        const [x, y] = f.px(p[0], p[1]);
        ctx.beginPath(); ctx.arc(x, y, pr, 0, 2 * Math.PI);
        ctx.fillStyle = classColor(p[2]); ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = col('surface'); ctx.stroke();
        if (d.wrong.has(i)) {
            const k = pr * 0.6; ctx.strokeStyle = col('ink'); ctx.lineWidth = Math.max(1.5, 2 * unit);
            ctx.beginPath(); ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k); ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k); ctx.stroke();
        }
    });

    // the query: a diamond in its predicted class
    if (d.query) {
        const [x, y] = f.px(s.query[0], s.query[1]), k = pr * 1.9;
        ctx.beginPath(); ctx.moveTo(x, y - k); ctx.lineTo(x + k, y); ctx.lineTo(x, y + k); ctx.lineTo(x - k, y); ctx.closePath();
        ctx.fillStyle = classColor(d.query.prediction); ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = col('ink'); ctx.stroke();
    }

    el.querySelector('.dt-caption').textContent = caption(s, d);
    const legend = el.querySelector('.dt-legend'), key = [d.tree.K, !!d.query].join();
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = Array.from({ length: d.tree.K }, (_, c) => `<span class="dt-key">${swatch(c)}Class ${c + 1}</span>`).join('')
            + '<span class="dt-key"><i class="dt-line"></i>Split</span><span class="dt-key"><i class="dt-cross">×</i>Misclassified</span>'
            + (d.query ? '<span class="dt-key"><i class="dt-diamond"></i>Query</span>' : '');
    }
}

function caption(s, d) {
    const st = d.stats, acc = st.accuracy === null ? '' : `, ${Math.round(100 * st.accuracy)}% of training points right`;
    const size = `${st.leaves} lea${st.leaves === 1 ? 'f' : 'ves'}, depth ${st.depth}${acc}`;
    if (!d.points.length) return 'No points. Choose Add above the plot, then tap to place points of two classes or more.';
    if (s.build === 'design') return `Your tree: ${size}. Tap a leaf in the tree to split it.`;
    if (s.tree) return `Grown, then edited by hand: ${size}. Grow again to start over.`;
    return `Grown with ${s.criterion === 'gini' ? 'Gini impurity' : 'entropy'}, max depth ${s.depth}: ${size}.`;
}

// ---- plot interaction: one pointer, Pencil, finger or mouse ----

function bindPlot(viz) {
    const canvas = document.getElementById('dt-canvas');
    canvas.style.touchAction = 'none';
    let drag = null, moved = false;
    const at = e => {
        const r = canvas.getBoundingClientRect(), f = frame(r.width, r.height);
        const [x, y] = f.data(e.clientX - r.left, e.clientY - r.top);
        return { x, y, f, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
    };
    // the split line under the pointer: the deepest one within reach, so a short inner split can be grabbed
    const splitAt = p => {
        const reach = 10 / p.f.S;
        let best = null;
        viz.derived().tree.nodes.forEach(n => {
            if (n.leaf) return;
            const b = n.bounds, along = n.f === 'x' ? p.y >= b.y0 && p.y <= b.y1 : p.x >= b.x0 && p.x <= b.x1;
            if (along && Math.abs((n.f === 'x' ? p.x : p.y) - n.t) < reach && (!best || n.depth > best.depth)) best = n;
        });
        return best;
    };
    const nearestPoint = p => {
        const reach = 14 / p.f.S;
        let best = -1, bd = reach;
        pointsOf(viz.state).forEach((q, i) => { const dd = Math.hypot(q[0] - p.x, q[1] - p.y); if (dd < bd) { bd = dd; best = i; } });
        return best;
    };
    // editing the points regrows a grown tree; a designed one keeps its splits
    const withPoints = (s, pts) => ({ points: pts, tree: s.build === 'auto' ? null : s.tree });

    canvas.addEventListener('pointerdown', e => {
        const p = at(e);
        if (!p.inside) return;
        const mode = viz.ui.mode;
        if (mode === 'classify') {
            const n = splitAt(p);
            if (n) { drag = n; moved = false; canvas.setPointerCapture(e.pointerId); viz.set({ pick: n.id }); viz.setUI({ dragging: true }); }
            else viz.set({ query: [r4(p.x), r4(p.y)] });
        } else if (mode === 'add') {
            viz.set(s => withPoints(s, [...pointsOf(s), [r4(p.x), r4(p.y), viz.ui.addClass]]));
        } else if (mode === 'delete') {
            const i = nearestPoint(p);
            if (i >= 0) viz.set(s => withPoints(s, pointsOf(s).filter((_, j) => j !== i)));
        }
    });
    canvas.addEventListener('pointermove', e => {
        const p = at(e);
        if (!drag) {
            const n = viz.ui.mode === 'classify' && p.inside ? splitAt(p) : null;
            canvas.style.cursor = n ? (n.f === 'x' ? 'ew-resize' : 'ns-resize') : viz.ui.mode === 'delete' ? 'not-allowed' : 'crosshair';
            return;
        }
        moved = true;
        const t = r4(drag.f === 'x' ? p.x : p.y), id = drag.id;
        // moving a threshold freezes the tree: the spec in use, with this one value changed (the model keeps it in its region)
        viz.set(s => ({ tree: editSpec(specFor(s), id, sp => ({ ...sp, t })) }));
    });
    const end = () => { if (drag) { drag = null; viz.setUI({ dragging: false }); } };
    ['pointerup', 'pointercancel'].forEach(ev => canvas.addEventListener(ev, end));
}

// ---- the tree diagram ----

const SLOT = 52, ROW = 62;

function renderTree(el, s, d, viz) {
    const box = el.querySelector('.dt-tree-box'), tree = d.tree;
    // leaves take equal slots left to right; a split sits above the middle of its leaves
    let slot = 0;
    const pos = {};
    const place = n => {
        if (n.leaf) { pos[n.id] = slot++ + 0.5; return pos[n.id]; }
        pos[n.id] = (place(n.left) + place(n.right)) / 2;
        return pos[n.id];
    };
    place(tree.root);
    // drawn at its natural size, then scaled to the panel's width; below 55% it scrolls instead
    const depth = d.stats.depth, avail = Math.max(200, box.clientWidth - 2);
    const w = Math.max(avail, slot * SLOT), h = (depth + 1) * ROW + 16, sx = w / slot, k = Math.max(0.55, Math.min(1, avail / w));
    const X = id => pos[id] * sx, Y = n => n.depth * ROW + 26;
    const onPath = new Set(d.query ? d.query.path.map(n => n.id) : []);
    let edges = '', nodes = '';
    tree.nodes.forEach(n => {
        if (!n.leaf) [n.left, n.right].forEach((c, k) => {
            const hot = onPath.has(c.id);
            edges += `<line x1="${X(n.id)}" y1="${Y(n)}" x2="${X(c.id)}" y2="${Y(c)}" class="dt-edge${hot ? ' hot' : ''}"/>`
                + `<text x="${(X(n.id) + X(c.id)) / 2 + (k ? 6 : -6)}" y="${(Y(n) + Y(c)) / 2}" class="dt-edge-label" text-anchor="${k ? 'start' : 'end'}">${k ? '>' : '≤'}</text>`;
        });
        const cls = ['dt-node', n.leaf ? 'leaf' : 'split', onPath.has(n.id) ? 'hot' : '', d.pick && d.pick.id === n.id ? 'picked' : ''].join(' ');
        const title = n.leaf ? `Leaf: ${n.samples} points, class ${n.prediction + 1}` : `${FEAT[n.f]} ≤ ${n.t.toFixed(2)}: ${n.samples} points`;
        if (n.leaf) {
            const r = Math.min(16, sx / 2 - 3);
            nodes += `<g class="${cls}" data-id="${n.id}"><title>${title}</title><circle cx="${X(n.id)}" cy="${Y(n)}" r="${r}" style="fill:${classColor(n.prediction, n.samples ? 0.85 : 0.3)}"/>`
                + `<text x="${X(n.id)}" y="${Y(n) + 4}" text-anchor="middle" class="dt-node-n">${n.samples}</text></g>`;
        } else {
            const label = `${FEAT[n.f]} ≤ ${n.t.toFixed(2)}`, bw = Math.max(60, label.length * 7.2);
            nodes += `<g class="${cls}" data-id="${n.id}"><title>${title}</title><rect x="${X(n.id) - bw / 2}" y="${Y(n) - 13}" width="${bw}" height="26" rx="5"/>`
                + `<text x="${X(n.id)}" y="${Y(n) + 4}" text-anchor="middle">${label}</text></g>`;
        }
    });
    box.innerHTML = `<svg width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}" role="img" aria-label="The tree">${edges}${nodes}</svg>`;
    // a new tree scrolls to its root; the same tree keeps where you scrolled
    const shape = JSON.stringify(d.spec);
    if (box.dataset.shape !== shape) { box.dataset.shape = shape; if (w * k > avail) box.scrollLeft = X(tree.root.id) * k - avail / 2; }
    el.querySelector('.dt-tree-stats').textContent = `Depth ${d.stats.depth} · ${d.stats.leaves} leaves · ${d.stats.nodes} nodes`;
    if (!box.dataset.bound) {
        box.dataset.bound = '1';
        box.addEventListener('click', e => { const g = e.target.closest('[data-id]'); if (g) viz.set(st => ({ pick: st.pick === g.dataset.id ? null : g.dataset.id })); });
    }
}

// ---- side views ----

function bars(counts) {
    const n = counts.reduce((a, b) => a + b, 0) || 1;
    return '<div class="dt-bars">' + counts.map((c, k) => `<div class="dt-bar-row">${swatch(k)}<span class="dt-bar-label">Class ${k + 1}</span>`
        + `<span class="dt-bar-track"><span class="dt-bar" style="width:${100 * c / n}%;background:var(--viz-class-${k})"></span></span><span class="dt-num">${c}</span></div>`).join('') + '</div>';
}

function renderPredict(el, s, d) {
    if (!d.query) { el.innerHTML = '<p class="dt-empty">With Classify chosen above the plot, tap anywhere on it to send that point down the tree.</p>'; return; }
    const q = s.query, r = d.query, leaf = r.leaf;
    const steps = r.path.slice(0, -1).map((n, i) => {
        const v = q[n.f === 'x' ? 0 : 1], left = v <= n.t;
        return `<li>${i === 0 ? 'Root' : 'Then'}: ${FEAT[n.f]} = ${f3(v)} ${left ? '≤' : '>'} ${n.t.toFixed(3)}, so go <strong>${left ? 'left' : 'right'}</strong>.</li>`;
    }).join('');
    el.innerHTML = `<p class="dt-predict-head">The point (${f3(q[0])}, ${f3(q[1])}) is class <strong>${swatch(r.prediction)}${r.prediction + 1}</strong>.</p>`
        + `<ol class="dt-steps">${steps}<li>A leaf with ${leaf.samples} training point${leaf.samples === 1 ? '' : 's'}: the majority class wins.</li></ol>`
        + (leaf.samples ? bars(leaf.counts) : '<p class="dt-empty">No training points reach this leaf, so it takes its parent’s class.</p>');
}

function impurityLine(n, criterion) {
    const total = n.samples, terms = n.counts.filter(Boolean).map(c => `${c}/${total}`);
    if (!total) return 'no points';
    const body = criterion === 'entropy' ? '−Σ p log₂ p' : '1 − Σ p²';
    return `p = (${terms.join(', ')}): ${body} = <strong>${n.impurity.toFixed(3)}</strong>`;
}

function renderNode(el, s, d, viz) {
    const n = d.pick, name = criterion => (criterion === 'gini' ? 'Gini' : 'Entropy');
    if (!n) {
        el.innerHTML = '<p class="dt-empty">Tap a node in the tree, or a split line on the plot, to see its numbers.</p>'
            + (s.build === 'design' ? '<p class="dt-empty">In Design, tap a leaf to split it.</p>' : '');
        return;
    }
    const where = n.id === 'n' ? 'The root' : `A node at depth ${n.depth}`;
    if (n.leaf) {
        let actions = '';
        if (s.build === 'design') {
            const pts = d.points, idx = n.idx;
            const opt = f => bestSplit(pts, idx, d.tree.K, s.criterion, [f]);
            const label = f => { const b = opt(f); return b && b.gain > 1e-12 ? `Split on ${FEAT[f]} (best: ${FEAT[f]} ≤ ${b.t.toFixed(2)})` : `Split on ${FEAT[f]} (halfway)`; };
            actions = `<div class="dt-actions"><button class="btn btn-sm btn-default" data-act="split" data-f="x">${label('x')}</button>`
                + `<button class="btn btn-sm btn-default" data-act="split" data-f="y">${label('y')}</button></div>`
                + '<p class="dt-empty">Then drag the new line on the plot to move it.</p>';
        }
        el.innerHTML = `<p class="dt-node-head">${where}: a leaf with ${n.samples} point${n.samples === 1 ? '' : 's'}, predicting class ${swatch(n.prediction)}${n.prediction + 1}.</p>`
            + bars(n.counts) + `<p class="dt-math">${name(s.criterion)}: ${impurityLine(n, s.criterion)}</p>` + actions;
    } else {
        const L = n.left, R = n.right, N = n.samples || 1;
        el.innerHTML = `<p class="dt-node-head">${where}: <code>${FEAT[n.f]} ≤ ${n.t.toFixed(3)}</code>, ${n.samples} points.</p>`
            + `<table class="table table-condensed dt-table"><tbody>`
            + `<tr><td>This node</td><td>${n.counts.join(' / ')}</td><td class="dt-num">${n.impurity.toFixed(3)}</td></tr>`
            + `<tr><td>Left (≤)</td><td>${L.counts.join(' / ')}</td><td class="dt-num">${L.impurity.toFixed(3)}</td></tr>`
            + `<tr><td>Right (&gt;)</td><td>${R.counts.join(' / ')}</td><td class="dt-num">${R.impurity.toFixed(3)}</td></tr>`
            + `</tbody></table>`
            + `<p class="dt-math">Counts are per class. ${name(s.criterion)} of the node: ${impurityLine(n, s.criterion)}</p>`
            + `<p class="dt-math">After the split: ${L.samples}/${N} × ${L.impurity.toFixed(3)} + ${R.samples}/${N} × ${R.impurity.toFixed(3)} = ${n.weighted.toFixed(3)}</p>`
            + `<p class="dt-gain">${s.criterion === 'entropy' ? 'Information gain' : 'Gain'} = ${n.impurity.toFixed(3)} − ${n.weighted.toFixed(3)} = <strong>${n.gain.toFixed(3)}</strong></p>`
            + (s.build === 'design' ? '<div class="dt-actions"><button class="btn btn-sm btn-default" data-act="merge">Remove this split</button></div>' : '<p class="dt-empty">Drag its line on the plot to move the threshold.</p>');
    }
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]'), node = viz.derived().pick;
            if (!b || !node) return;
            if (b.dataset.act === 'merge') viz.set(st => ({ tree: editSpec(specFor(st), node.id, () => ({})) }));
            else {
                const f = b.dataset.f, dd = viz.derived(), best = bestSplit(dd.points, node.idx, dd.tree.K, viz.state.criterion, [f]);
                const lo = f === 'x' ? node.bounds.x0 : node.bounds.y0, hi = f === 'x' ? node.bounds.x1 : node.bounds.y1;
                const t = best && best.gain > 1e-12 ? best.t : r4((lo + hi) / 2);
                viz.set(st => ({ tree: editSpec(specFor(st), node.id, () => ({ f, t, l: {}, r: {} })) }));
            }
        });
    }
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'dtree',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { mode: 'classify', addClass: 0, dragging: false },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    views: {
        plot: { el: '#dt-plot', figure: true, render: renderPlot },
        tools: {
            el: '#dt-tools',
            controls: [[
                { key: 'mode', type: 'segmented', label: '', options: [
                    { value: 'classify', icon: 'fa-crosshairs', label: 'Classify', title: 'Tap to classify a point; drag a split line to move it' },
                    { value: 'add', icon: 'fa-plus', label: 'Add', title: 'Tap to add a training point' },
                    { value: 'delete', icon: 'fa-eraser', label: 'Delete', title: 'Tap a point to delete it' }] },
                { key: 'addClass', type: 'segmented', label: 'Class', options: Array.from({ length: MAX_CLASSES }, (_, c) => ({ value: c, swatch: `var(--viz-class-${c})`, title: `Add class ${c + 1} points` })),
                  hidden: (s, ui) => ui.mode !== 'add' },
                { type: 'button', icon: 'fa-trash', label: 'Clear', title: 'Remove every point', onClick: v => v.set(s => ({ dataset: 'custom', points: [], tree: s.build === 'design' ? {} : null, query: null, pick: null })) },
            ]],
        },
        controls: {
            el: '#dt-controls',
            controls: [
                [
                    { key: 'dataset', type: 'select', label: 'Dataset', options: Object.entries(DATASETS).map(([value, x]) => ({ value, label: x.label })),
                      patch: v => ({ dataset: v, points: null, tree: viz.state.build === 'design' ? viz.state.tree : null, pick: null }) },
                    { type: 'button', icon: 'fa-shuffle', label: 'New sample', title: 'Draw a new random sample of this dataset',
                      onClick: v => v.set(s => ({ seed: s.seed + 1, points: null, tree: s.build === 'design' ? s.tree : null, pick: null })), hidden: s => s.dataset === 'custom' },
                ],
                [
                    { key: 'build', type: 'segmented', label: 'Tree', options: [
                        { value: 'auto', icon: 'fa-magic', label: 'Grow', title: 'Grow the tree from the data' },
                        { value: 'design', icon: 'fa-pencil', label: 'Design', title: 'Build your own tree, one split at a time' }],
                      patch: v => ({ build: v, tree: v === 'design' ? {} : null, pick: v === 'design' ? 'n' : null }) },
                    { key: 'criterion', type: 'select', label: 'Criterion', options: Object.entries(CRITERIA).map(([value, x]) => ({ value, label: x.label })),
                      patch: v => ({ criterion: v, tree: viz.state.build === 'design' ? viz.state.tree : null }) },
                    { key: 'depth', type: 'stepper', label: 'Max depth', min: 1, max: MAX_DEPTH, hidden: s => s.build === 'design',
                      patch: v => ({ depth: v, tree: null }) },
                ],
                [
                    { key: 'regions', type: 'toggle', label: 'Decision regions' },
                    { type: 'button', icon: 'fa-refresh', label: 'Grow again', title: 'Undo your edits: grow the tree from the data', onClick: v => v.set({ tree: null }),
                      hidden: s => s.build !== 'auto' || !s.tree },
                    { type: 'button', icon: 'fa-undo', label: 'Start over', title: 'Back to a single leaf', onClick: v => v.set({ tree: {}, pick: 'n' }),
                      hidden: s => s.build !== 'design' },
                ],
            ],
        },
        tree: { el: '#dt-tree', render: renderTree },
        predict: { el: '#dt-predict', render: renderPredict },
        node: { el: '#dt-node', render: renderNode },
    },
});

bindPlot(viz);
