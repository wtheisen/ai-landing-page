/**
 * Minimax and alpha-beta, on the shared runtime (static/js/lib/viz-runtime.js). The games, the search and the state
 * are in minimax-model.js. Parts: badge, tree (figure), settings, actions (group controls = settings + actions),
 * node, metrics, heuristic. The search runs live from the position; the tree shows the nodes whose parents are open.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { GAMES, POSITIONS, PILES, ORDERS, NIM_ORDERS, MAX_PILE, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS,
         migrateState, normalizeState, derive, bestChildPath, stateAt } from './minimax-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mono = px => `${px}px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`;
const sans = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).fontFamily}`;
const sideCol = (max, a) => col(max ? 'blue' : 'red', a);

/** A value as a label: exact, or the bound alpha-beta proved. */
function fmtValue(n) {
    if (n.pruned) return 'pruned';
    if (n.limit) return `h = ${n.value}`;
    return n.bound === 'upper' ? '≤ ' + n.hi : n.bound === 'lower' ? '≥ ' + n.lo : n.bound === 'range' ? `${n.lo}…${n.hi}` : String(n.value);
}
const fmtAB = v => (v === -Infinity ? '−∞' : v === Infinity ? '+∞' : v === null ? '–' : String(v));
const sideName = (s, max) => (s.game === 'nim' ? (max ? 'MAX (player 1)' : 'MIN (player 2)') : max ? 'MAX (X)' : 'MIN (O)');
function moveName(s, m) {
    if (m === null || m === undefined) return '–';
    if (s.game === 'nim') { const [i, k] = m.split('-').map(Number); return `take ${k} from pile ${i + 1}`; }
    const i = +m; return ['top', 'middle', 'bottom'][Math.floor(i / 3)] + ' ' + ['left', 'centre', 'right'][i % 3];
}

// ---- state changes ----

const without = (open, path) => open.filter(p => p !== path && !p.startsWith(path ? path + '.' : ''));   // drop a node and its descendants
const ancestors = path => { const parts = path ? path.split('.') : []; return parts.map((_, i) => parts.slice(0, i).join('.')); };
/** Select a node: its ancestors open; open it too if asked and it has children to show. */
function select(viz, path, openIt) {
    viz.set(s => {
        const open = new Set([...s.open, ...ancestors(path)]);
        if (openIt) open.add(path);
        return { sel: path, open: [...open] };
    });
}
function toggle(viz, n) {
    viz.set(s => (s.open.includes(n.path) ? { open: without(s.open, n.path), sel: n.path } : { open: [...s.open, n.path], sel: n.path }));
}
const expandable = n => !n.pruned && !n.terminal && !n.limit && n.moves > 0;
/** Open the best line from the selected node (or the root) down to the depth limit or the end of the game. */
function followBest(viz) {
    for (let guard = 0; guard < 50; guard++) {
        const d = viz.derived(), from = d.selected || d.root;
        let n = from;
        while (n && n.children && n.best >= 0 && viz.state.open.includes(n.path)) n = n.children[n.best];
        if (!n || !expandable(n)) { viz.set({ sel: (n || from).path }); return; }
        const next = bestChildPath(d.cfg, n);
        viz.set(s => ({ open: [...new Set([...s.open, n.path])], sel: next ?? n.path }));
    }
}
function searchFrom(viz, path) {
    const d = viz.derived(), st = stateAt(d.cfg, path);
    if (viz.state.game === 'nim') viz.set({ piles: st, open: [''], sel: '' });
    else viz.set({ position: 'custom', board: st, open: [''], sel: '' });
}

// ---- the tree ----

const NODE = 46, GAP = 12, ROW = 92, GUTTER = 64, TOP = 26;
const tree = { boxes: [], k: 1, shown: undefined };   // shown: the selection last scrolled into view

/** Layout of the visible nodes: each leaf takes a slot; a parent sits over its children. */
function layout(root) {
    const boxes = [];
    let slot = 0, maxPly = 0;
    (function place(n, parent) {
        const kids = n.children || [];
        const box = { n, parent, x: 0, y: TOP + n.ply * ROW };
        maxPly = Math.max(maxPly, n.ply);
        boxes.push(box);
        if (!kids.length) { box.x = GUTTER + slot * (NODE + GAP) + NODE / 2; slot++; return box; }
        const placed = kids.map(c => place(c, box));
        box.x = (placed[0].x + placed[placed.length - 1].x) / 2;
        return box;
    })(root, null);
    return { boxes, width: GUTTER + slot * (NODE + GAP) + GAP, height: TOP + maxPly * ROW + NODE + 44, maxPly };
}

function drawBoard(ctx, state, x, y, size, lastMove) {
    const c = size / 3;
    if (lastMove !== null && lastMove !== undefined && !lastMove.includes('-')) {
        const i = +lastMove; ctx.fillStyle = col('gold', 0.35); ctx.fillRect(x + (i % 3) * c, y + Math.floor(i / 3) * c, c, c);
    }
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
        ctx.beginPath(); ctx.moveTo(x + i * c, y + 2); ctx.lineTo(x + i * c, y + size - 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + 2, y + i * c); ctx.lineTo(x + size - 2, y + i * c); ctx.stroke();
    }
    ctx.lineWidth = Math.max(1.5, c / 7);
    [...state].forEach((v, i) => {
        const cx = x + (i % 3 + 0.5) * c, cy = y + (Math.floor(i / 3) + 0.5) * c, r = c * 0.3;
        if (v === 'X') { ctx.strokeStyle = col('blue'); ctx.beginPath(); ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r); ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r); ctx.stroke(); }
        else if (v === 'O') { ctx.strokeStyle = col('red'); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.stroke(); }
    });
}

function drawPiles(ctx, state, x, y, size, lastMove) {
    const piles = state.split(',').map(Number), h = size / Math.max(3, piles.length), taken = lastMove && lastMove.includes('-') ? lastMove.split('-').map(Number) : null;
    const w = (size - 4) / MAX_PILE;
    piles.forEach((n, i) => {
        const yy = y + i * h + h * 0.2;
        for (let k = 0; k < n; k++) { ctx.fillStyle = col('ink-soft'); ctx.fillRect(x + 2 + k * w, yy, Math.max(1, w - 1.2), h * 0.6); }
        if (taken && taken[0] === i) for (let k = n; k < n + taken[1]; k++) { ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1; ctx.strokeRect(x + 2.5 + k * w, yy + 0.5, Math.max(1, w - 2.2), h * 0.6 - 1); }
    });
}

function renderTree(el, s, d, viz) {
    const wrap = el.querySelector('.mm-canvas-wrap'), canvas = el.querySelector('canvas'), msg = el.querySelector('.mm-empty');
    msg.hidden = !d.tooBig;
    canvas.hidden = d.tooBig;
    el.querySelector('.mm-readout').textContent = readout(s, d, viz.ui.hover);
    if (d.tooBig) return;
    const L = layout(d.root), avail = wrap.clientWidth || 600;
    const k = Math.min(1.5, Math.max(1, avail / L.width));
    canvas.style.width = Math.max(avail, L.width * k) + 'px';
    canvas.style.height = L.height * k + 'px';
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const ox = (W - L.width * k) / 2;
    Object.assign(tree, { boxes: L.boxes, k, ox });
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(ox, 0); ctx.scale(k, k);

    // rows: whose move, and the depth limit
    const rootMax = d.root.max;
    for (let p = 0; p <= L.maxPly; p++) {
        const y = TOP + p * ROW + NODE / 2, max = p % 2 === 0 ? rootMax : !rootMax;
        ctx.fillStyle = sideCol(max); ctx.font = sans(11, true); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(max ? 'MAX' : 'MIN', 6 - ox / k, y - 7);
        ctx.fillStyle = col('muted'); ctx.font = sans(10); ctx.fillText('ply ' + p, 6 - ox / k, y + 8);
    }
    if (s.depth <= L.maxPly) {
        const y = TOP + s.depth * ROW - 14;
        ctx.setLineDash([6, 4]); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-ox / k, y); ctx.lineTo(W / k, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = col('gold-text'); ctx.font = sans(10, true); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText('depth limit', 6 - ox / k, y - 2);
    }

    // edges first
    for (const b of L.boxes) {
        if (!b.parent) continue;
        const best = d.onLine.has(b.n.path), pr = b.n.pruned;
        ctx.strokeStyle = best ? col('green') : pr ? col('grid') : col('axis');
        ctx.lineWidth = best ? 3 : 1.2;
        if (pr) ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(b.parent.x, b.parent.y + NODE + 15); ctx.lineTo(b.x, b.y - 2); ctx.stroke();
        ctx.setLineDash([]);
    }
    // where alpha-beta cut: a mark across the first pruned edge
    for (const b of L.boxes) {
        const n = b.n; if (!n.cut || !n.children) continue;
        const first = L.boxes.find(c => c.parent === b && c.n.pruned); if (!first) continue;
        const mx = (b.x + first.x) / 2, my = (b.y + NODE + 15 + first.y) / 2;
        ctx.strokeStyle = col('red'); ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(mx - 7, my - 7); ctx.lineTo(mx + 7, my + 7); ctx.stroke();
        ctx.fillStyle = col('red'); ctx.font = sans(10, true); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(n.cut === 'beta' ? 'β cut' : 'α cut', mx + 9, my);
    }
    // nodes
    for (const b of L.boxes) {
        const n = b.n, x = b.x - NODE / 2, y = b.y, sel = s.sel === n.path, hov = viz.ui.hover === n.path, best = d.onLine.has(n.path);
        ctx.globalAlpha = n.pruned ? 0.45 : 1;
        if (sel) { ctx.fillStyle = col('gold', 0.35); ctx.fillRect(x - 5, y - 5, NODE + 10, NODE + 10); }
        ctx.fillStyle = col('surface'); ctx.fillRect(x, y, NODE, NODE);
        ctx.strokeStyle = sel ? col('gold-strong') : best ? col('green') : n.pruned ? col('grid') : sideCol(n.max);
        ctx.lineWidth = sel || best ? 3 : hov ? 2.5 : 1.8;
        if (n.pruned) ctx.setLineDash([3, 3]);
        ctx.strokeRect(x, y, NODE, NODE); ctx.setLineDash([]);
        (s.game === 'nim' ? drawPiles : drawBoard)(ctx, n.state, x + 3, y + 3, NODE - 6, n.move);
        // the value under the box
        ctx.font = mono(11); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillStyle = n.pruned ? col('muted') : n.limit ? col('gold-text') : n.value > 0 ? col('blue') : n.value < 0 ? col('red') : col('ink');
        ctx.fillText(fmtValue(n), b.x, y + NODE + 3);
        if (expandable(n)) {
            const open = d.open.has(n.path) && n.children;
            ctx.font = sans(10); ctx.fillStyle = col('muted');
            ctx.fillText(open ? '▾' : `+${n.moves}`, b.x, y + NODE + 16);
        }
        ctx.globalAlpha = 1;
    }
    ctx.restore();
    // a new selection scrolls into view (the tree can be wider than its panel)
    if (tree.shown !== s.sel) {
        tree.shown = s.sel;
        const b = L.boxes.find(x => x.n.path === s.sel);
        if (b) {
            const x = ox + b.x * k, y = (b.y + NODE / 2) * k;
            if (x < wrap.scrollLeft + 40 || x > wrap.scrollLeft + wrap.clientWidth - 40) wrap.scrollLeft = x - wrap.clientWidth / 2;
            if (y < wrap.scrollTop + 40 || y > wrap.scrollTop + wrap.clientHeight - 40) wrap.scrollTop = y - wrap.clientHeight / 2;
        }
    }
}

function readout(s, d, hover) {
    if (d.tooBig) return '';
    const n = (hover !== null && d.index.get(hover)) || d.selected;
    if (!n) return `The root is worth ${d.root.value}. Tap a node to open it.`;
    const who = sideName(s, n.max);
    if (n.pruned) return `${moveName(s, n.move)}: pruned. Alpha-beta never searched it; the move before it already settled its parent.`;
    if (n.terminal) return `${n.path ? moveName(s, n.move) + ': ' : ''}game over, worth ${n.value}.`;
    if (n.limit) return `${moveName(s, n.move)}: at the depth limit, so the heuristic scores it ${n.value}.`;
    const best = n.best >= 0 ? (n.children ? moveName(s, n.children[n.best].move) : 'its best child') : '–';
    return `${n.path ? moveName(s, n.move) + '. ' : 'The root. '}${who} to move, worth ${fmtValue(n)}; best move: ${best}.`;
}

function bindTree(viz) {
    const fig = document.querySelector('#mm-tree'), canvas = fig.querySelector('canvas');
    const hit = e => {
        const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left - tree.ox) / tree.k, y = (e.clientY - r.top) / tree.k;
        return tree.boxes.find(b => x >= b.x - NODE / 2 - 4 && x <= b.x + NODE / 2 + 4 && y >= b.y - 4 && y <= b.y + NODE + 28);
    };
    canvas.addEventListener('pointermove', e => {
        const b = hit(e), p = b ? b.n.path : null;
        canvas.style.cursor = b ? 'pointer' : 'default';
        if (p !== viz.ui.hover) viz.setUI({ hover: p });
    });
    canvas.addEventListener('pointerleave', () => { if (viz.ui.hover !== null) viz.setUI({ hover: null }); });
    canvas.addEventListener('click', e => {
        const b = hit(e); if (!b) return;
        const n = b.n;
        if (viz.state.sel === n.path || !expandable(n)) { if (expandable(n)) toggle(viz, n); else viz.set({ sel: n.path }); }
        else select(viz, n.path, true);
    });
}

// ---- the other views ----

function renderBadge(el, s, d) {
    if (d.tooBig) { el.textContent = 'Too large to search'; return; }
    el.textContent = s.alphabeta ? `Alpha-beta: ${d.run.nodes.toLocaleString()} nodes` : `Minimax: ${d.run.nodes.toLocaleString()} nodes`;
}

function renderActions(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.insertAdjacentHTML('afterbegin', '<div class="mm-actions">'
            + '<span class="vc vc-select mm-piles"><label for="mm-piles">Piles</label><select id="mm-piles" class="form-control input-sm"></select></span>'
            + '<button type="button" class="btn btn-sm btn-success" data-act="best" title="Open the best line from the selected node"><i class="fa fa-level-down"></i> Follow the best line</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="from" title="Make the selected node’s position the root"><i class="fa fa-crosshairs"></i> Search from here</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="collapse" title="Close every node but the root"><i class="fa fa-compress"></i> Collapse</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="shuffle" title="A different random order"><i class="fa fa-random"></i> Reshuffle</button>'
            + '</div>');
        const sel = el.querySelector('#mm-piles');
        sel.addEventListener('change', () => viz.set({ piles: sel.value.split(',').map(Number), open: [''], sel: '' }));
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]'); if (!b) return;
            const a = b.dataset.act;
            if (a === 'best') followBest(viz);
            else if (a === 'from') searchFrom(viz, viz.state.sel || '');
            else if (a === 'collapse') viz.set({ open: [''], sel: '' });
            else if (a === 'shuffle') viz.set(st => ({ orderSeed: st.orderSeed + 1 }));
        });
    }
    const $ = q => el.querySelector(q), piles = s.piles.join(',');
    $('.mm-piles').style.display = s.game === 'nim' ? '' : 'none';
    const opts = PILES.includes(piles) ? PILES : [...PILES, piles];
    if ($('#mm-piles').dataset.opts !== opts.join('|')) {
        $('#mm-piles').innerHTML = opts.map(p => `<option value="${p}">${PILES.includes(p) ? '[' + p.replace(/,/g, ', ') + ']' : 'Custom [' + p.replace(/,/g, ', ') + ']'}</option>`).join('');
        $('#mm-piles').dataset.opts = opts.join('|');
    }
    $('#mm-piles').value = piles;
    $('[data-act="from"]').disabled = d.tooBig || !s.sel;
    $('[data-act="best"]').disabled = d.tooBig;
    $('[data-act="collapse"]').disabled = s.open.length <= 1 && s.open[0] === '';
    $('[data-act="shuffle"]').style.display = (s.game === 'nim' ? s.nimOrder : s.order) === 'random' ? '' : 'none';
}

function renderNode(el, s, d, viz) {
    const n = d.selected;
    if (d.tooBig) { el.innerHTML = '<p class="mm-note">Nothing searched: lower the depth or turn alpha-beta on.</p>'; return; }
    if (!n) { el.innerHTML = '<p class="mm-note">Tap a node in the tree to see its search.</p>'; return; }
    const pic = s.game === 'nim'
        ? `<div class="mm-big-piles">${n.state.split(',').map((k, i) => `<div><span>Pile ${i + 1}</span><b>${'<i></i>'.repeat(+k)}</b><em>${k}</em></div>`).join('')}</div>`
        : `<div class="mm-big-board">${[...n.state].map((c, i) => `<span class="${c === 'X' ? 'mm-x' : c === 'O' ? 'mm-o' : ''}${n.move === String(i) ? ' mm-last' : ''}">${c === '.' ? '' : c}</span>`).join('')}</div>`;
    const status = n.pruned ? 'Pruned: never searched' : n.terminal ? 'Game over' : n.limit ? 'At the depth limit: scored by the heuristic'
        : n.cut ? `Cut off after ${n.searched} of ${n.moves} moves (${n.cut === 'beta' ? 'β' : 'α'} cut)` : `Searched all ${n.moves} moves`;
    const bound = n.bound === 'upper' ? ' (a bound: alpha-beta stopped once it knew no more was needed)' : n.bound === 'lower' ? ' (a bound: alpha-beta stopped once it knew no more was needed)'
        : n.bound === 'range' ? ' (somewhere in this range; pruning below left it open)' : '';
    const rows = [['Move', n.path ? moveName(s, n.move) : 'the root'], ['To move', sideName(s, n.max)], ['Ply', n.ply],
        ['Value', n.pruned ? '–' : esc(fmtValue(n)) + bound], ['α, β on entry', n.pruned ? '–' : `${fmtAB(n.a0)}, ${fmtAB(n.b0)}`],
        ['Status', status], ['Nodes searched below', n.pruned ? 0 : (n.size - 1).toLocaleString()]];
    let html = `<div class="mm-node-top">${pic}<table class="table table-condensed mm-table"><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</tbody></table></div>`;
    if (n.children && n.children.length) {
        html += `<h5>Its moves</h5><div class="mm-kids">${n.children.map((c, i) => `<button type="button" class="btn btn-xs btn-default${i === n.best ? ' mm-best' : ''}${c.pruned ? ' mm-pruned' : ''}" data-path="${c.path}">${esc(moveName(s, c.move))} <b>${esc(fmtValue(c))}</b></button>`).join('')}</div>`;
    } else if (expandable(n)) html += `<p class="mm-note">Tap the node again, or <button type="button" class="btn btn-xs btn-default" data-open="${n.path}">open it</button>, to see its ${n.moves} moves.</p>`;
    el.innerHTML = html;
    el.querySelectorAll('[data-path]').forEach(b => b.addEventListener('click', () => select(viz, b.dataset.path, false)));
    el.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => select(viz, b.dataset.open, true)));
}

function renderMetrics(el, s, d) {
    if (d.tooBig) { el.innerHTML = `<p class="mm-note">This search would visit more than ${(2e6).toLocaleString()} nodes. Lower the depth${s.alphabeta ? '' : ' or turn alpha-beta on'}.</p>`; return; }
    const r = d.run, saved = d.plain && s.alphabeta ? 1 - r.nodes / d.plain : null;
    const cell = (label, v, note = '') => `<div><span>${label}</span><b>${v}</b>${note ? `<small>${note}</small>` : ''}</div>`;
    let html = '<div class="mm-metrics">' + cell('Nodes searched', r.nodes.toLocaleString()) + cell('Leaves scored', r.leaves.toLocaleString())
        + cell('α cuts', r.alphaCuts.toLocaleString(), 'at MIN nodes') + cell('β cuts', r.betaCuts.toLocaleString(), 'at MAX nodes')
        + cell('Moves never searched', r.skipped.toLocaleString()) + cell('Root value', d.root.value) + '</div>';
    if (s.alphabeta) html += `<p class="mm-compare">Plain minimax would search ${d.plain === null ? 'more than 2,000,000' : d.plain.toLocaleString()} nodes${saved !== null ? `: alpha-beta skips <b>${Math.round(saved * 100)} %</b> of them` : ''}, and finds the same value and move.</p>`;
    else html += '<p class="mm-compare">Turn alpha-beta on to see how much of this tree it never needs to search.</p>';
    html += `<p class="mm-note">Searched in ${d.ms < 1 ? '<1' : Math.round(d.ms)} ms.</p>`;
    el.innerHTML = html;
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'minimax',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings', 'actions'] },
    views: {
        badge: { el: '#mm-badge', render: renderBadge },
        tree: { el: '#mm-tree', figure: true, render: renderTree },
        settings: {
            el: '#mm-settings',
            controls: [
                [
                    { key: 'game', type: 'segmented', label: 'Game', options: Object.entries(GAMES).map(([value, label]) => ({ value, label })), patch: v => ({ game: v, open: [''], sel: '' }) },
                    { key: 'position', type: 'select', label: 'Position', hidden: s => s.game !== 'ttt',
                      options: [...Object.entries(POSITIONS).map(([value, p]) => ({ value, label: p.label })), { value: 'custom', label: 'Custom (from Search from here)' }],
                      patch: v => ({ position: v, open: [''], sel: '' }) },
                ],
                [
                    { key: 'depth', type: 'stepper', label: 'Depth limit', min: 1, max: (s, d) => d.maxDepth },
                    { key: 'alphabeta', type: 'toggle', label: 'Alpha-beta pruning' },
                ],
                [
                    { key: 'order', type: 'select', label: 'Move order', hidden: s => s.game !== 'ttt', options: Object.entries(ORDERS).map(([value, label]) => ({ value, label })) },
                    { key: 'nimOrder', type: 'select', label: 'Move order', hidden: s => s.game !== 'nim', options: Object.entries(NIM_ORDERS).map(([value, label]) => ({ value, label })) },
                ],
            ],
        },
        actions: { el: '#mm-actions', render: renderActions },
        node: { el: '#mm-node', render: renderNode },
        metrics: { el: '#mm-metrics', render: renderMetrics },
        heuristic: {
            el: '#mm-heuristic',
            controls: [
                { key: 'win', type: 'stepper', label: 'Win', min: 0, max: 1000, step: 10, title: 'A finished game scores ±(win + 10 − ply)' },
                { key: 'two', type: 'stepper', label: 'Two in a line', min: 0, max: 100, hidden: s => s.game !== 'ttt' },
                { key: 'one', type: 'stepper', label: 'One in a line', min: 0, max: 100, hidden: s => s.game !== 'ttt' },
                { key: 'center', type: 'stepper', label: 'Centre', min: 0, max: 100, hidden: s => s.game !== 'ttt' },
                { key: 'corner', type: 'stepper', label: 'Corner', min: 0, max: 100, hidden: s => s.game !== 'ttt' },
                { type: 'button', icon: 'fa-undo', label: 'Default weights', hidden: s => ['win', 'two', 'one', 'center', 'corner'].every(k => s[k] === STATE_DEFAULTS[k]),
                  onClick: v => v.set({ win: 100, two: 10, one: 1, center: 3, corner: 2 }) },
            ],
        },
    },
});

bindTree(viz);
