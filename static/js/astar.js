/**
 * A* pathfinding on the shared runtime (static/js/lib/viz-runtime.js). The maps, graphs, searches and state are in
 * astar-model.js. Parts: badge, tools, plot (figure), settings, play (group controls = tools + settings + play), hvalues
 * (a graph's h table), step, lists, log, compare. The search runs whole; the step travels through the state.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { W, H, MAPS, GRAPHS, ALGOS, HEURISTICS, TIES, MAX_NODES, MAX_COST, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS,
         migrateState, normalizeState, derive, gridOf, netOf } from './astar-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mono = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`;
const sans = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).fontFamily}`;
const fmt = v => (v === null || v === undefined ? '–' : Number.isInteger(v) ? String(v) : v.toFixed(2));
const nameOf = (s, id) => (s.mode === 'grid' ? `(${id.replace(',', ', ')})` : id);
const usesH = s => s.algo === 'astar';

// ---- edits ----

/** The grid as an editable copy: a preset becomes 'custom' with its walls. */
function editGrid(viz, change) {
    viz.set(s => { const g = gridOf(s); return { map: 'custom', ...change({ walls: g.walls.map(p => p.slice()), start: g.start.slice(), goal: g.goal.slice() }), step: null }; });
}
function editNet(viz, change) {
    viz.set(s => { const n = netOf(s); return { graph: 'custom', net: change({ nodes: n.nodes.map(x => x.slice()), edges: n.edges.map(x => x.slice()), start: n.start, goal: n.goal }), step: null }; });
}
function nextId(net) {
    const ids = new Set(net.nodes.map(n => n[0]));
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!ids.has(c)) return c;
    for (let i = 1; ; i++) if (!ids.has('N' + i)) return 'N' + i;
}

// ---- drawing ----

const plot = { kind: null, cell: 0, ox: 0, oy: 0, k: 1, gx: 0, gy: 0, nodes: [], labels: [] };

/** What the step shown knows about each node: g, h, f for the expanded ones and the frontier. */
function known(d) {
    const info = new Map();
    const last = d.t === null ? d.steps - 1 : d.t;
    for (let i = 0; i <= last; i++) { const st = d.run.steps[i]; info.set(st.current, { g: st.g, h: st.h, f: st.f }); }
    for (const n of d.frontier) info.set(n.id, n);
    return info;
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: Wc, height: Hc } = fitCanvas(canvas);
    ctx.clearRect(0, 0, Wc, Hc); ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, Wc, Hc);
    if (s.mode === 'grid') drawGrid(ctx, Wc, Hc, s, d, viz); else drawGraph(ctx, Wc, Hc, s, d, viz);
    el.querySelector('.as-readout').textContent = readout(s, d);
}

function drawGrid(ctx, Wc, Hc, s, d, viz) {
    const c = Math.floor(Math.min(Wc / W, Hc / H)), ox = Math.floor((Wc - c * W) / 2), oy = Math.floor((Hc - c * H) / 2);
    Object.assign(plot, { kind: 'grid', cell: c, ox, oy });
    const g = d.grid, wall = new Set(g.walls.map(p => p.join(','))), front = new Set(d.frontier.map(n => n.id));
    const cur = d.at ? d.at.current : null, added = new Set(d.at && d.t !== null ? d.at.added : []), improved = new Set(d.at && d.t !== null ? d.at.improved : []);
    const info = s.values ? known(d) : null, hover = viz.ui.hover;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const id = x + ',' + y, px = ox + x * c, py = oy + y * c;
        ctx.fillStyle = wall.has(id) ? col('navy') : col('surface');
        ctx.fillRect(px, py, c, c);
        if (!wall.has(id)) {
            if (id === cur && d.t !== null) { ctx.fillStyle = col('gold', 0.6); ctx.fillRect(px, py, c, c); }
            else if (d.closed.has(id)) { ctx.fillStyle = col('purple', 0.22); ctx.fillRect(px, py, c, c); }
            else if (front.has(id)) { ctx.fillStyle = col('blue', 0.22); ctx.fillRect(px, py, c, c); }
        }
        ctx.strokeStyle = col('grid'); ctx.lineWidth = 1; ctx.strokeRect(px + 0.5, py + 0.5, c - 1, c - 1);
        if (added.has(id) || improved.has(id)) { ctx.strokeStyle = improved.has(id) ? col('gold-strong') : col('blue'); ctx.lineWidth = 2; ctx.strokeRect(px + 1.5, py + 1.5, c - 3, c - 3); }
        if (hover === id) { ctx.strokeStyle = col('ink'); ctx.lineWidth = 2; ctx.strokeRect(px + 1, py + 1, c - 2, c - 2); }
        if (info && info.has(id) && c >= 24) {
            const n = info.get(id);
            ctx.fillStyle = col('ink'); ctx.font = mono(Math.max(7, c / 4), true); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
            ctx.fillText(fmt(n.f), px + c / 2, py + 2);
            ctx.font = mono(Math.max(6, c / 4.8)); ctx.textBaseline = 'bottom';
            ctx.fillStyle = col('ink-soft'); ctx.textAlign = 'left'; ctx.fillText(fmt(n.g), px + 2, py + c - 1);
            if (usesH(s)) { ctx.textAlign = 'right'; ctx.fillText(fmt(n.h), px + c - 2, py + c - 1); }
        }
    }
    const center = id => { const [x, y] = id.split(',').map(Number); return [ox + (x + 0.5) * c, oy + (y + 0.5) * c]; };
    if (d.path) {
        ctx.strokeStyle = col('green'); ctx.lineWidth = Math.max(3, c / 6); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath(); d.path.forEach((id, i) => { const [x, y] = center(id); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
    }
    // the heuristic's estimate from the node being expanded
    if (cur && d.t !== null && usesH(s) && cur !== d.P.goal) {
        const [x0, y0] = center(cur), [x1, y1] = center(d.P.goal);
        ctx.setLineDash([5, 4]); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]);
        const t = `h = ${fmt(d.at.h)}`; ctx.font = mono(11, true); const w = ctx.measureText(t).width + 8;
        ctx.fillStyle = col('surface', 0.9); ctx.fillRect((x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - 9, w, 18);
        ctx.fillStyle = col('gold-text'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    const mark = (p, color, text) => {
        const [x, y] = center(p.join(',')), r = c * 0.36;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill();
        ctx.fillStyle = col('surface'); ctx.font = sans(Math.max(9, c * 0.42), true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + 0.5);
    };
    mark(g.start, col('green'), 'S'); mark(g.goal, col('red'), 'G');
}

function drawGraph(ctx, Wc, Hc, s, d, viz) {
    const net = d.net, pad = 34;
    if (!net.nodes.length) {
        Object.assign(plot, { kind: 'graph', k: 1, gx: 0, gy: 0, nodes: [], labels: [] });
        ctx.fillStyle = col('muted'); ctx.font = sans(13); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('Empty graph: pick Add node and tap here.', Wc / 2, Hc / 2);
        return;
    }
    // fit the nodes' own coordinates (the old page's) into the canvas, with room for a new node near the edge
    const xs = net.nodes.map(n => n[1]), ys = net.nodes.map(n => n[2]);
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x1 - x0 < 200) { const m = (x0 + x1) / 2; x0 = m - 100; x1 = m + 100; }
    if (y1 - y0 < 150) { const m = (y0 + y1) / 2; y0 = m - 75; y1 = m + 75; }
    let k = Math.min((Wc - 2 * pad) / (x1 - x0), (Hc - 2 * pad) / (y1 - y0));
    let gx = (Wc - (x1 - x0) * k) / 2 - x0 * k, gy = (Hc - (y1 - y0) * k) / 2 - y0 * k;
    if (plot.frozen) ({ k, gx, gy } = plot);   // mid-drag: keep the fit, so the node stays under the pointer
    const P = new Map(net.nodes.map(([id, x, y, h]) => [id, { x: gx + x * k, y: gy + y * k, h }]));
    Object.assign(plot, { kind: 'graph', k, gx, gy, nodes: [], labels: [] });
    const R = 19, front = new Set(d.frontier.map(n => n.id)), cur = d.at && d.t !== null ? d.at.current : null;
    const onPath = new Set(), pathEdge = new Set();
    if (d.path) d.path.forEach((id, i) => { onPath.add(id); if (i) pathEdge.add(d.path[i - 1] + '>' + id); });
    const both = new Set(net.edges.map(([a, b]) => a + '>' + b)), info = known(d), sel = viz.ui.edgeFrom, hover = viz.ui.hover;
    for (const [a, b, cost] of net.edges) {
        const A = P.get(a), B = P.get(b), dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, nx = dx / L, ny = dy / L;
        const off = both.has(b + '>' + a) ? 6 : 0, ox = -ny * off, oy = nx * off;
        const sx = A.x + nx * R + ox, sy = A.y + ny * R + oy, ex = B.x - nx * (R + 3) + ox, ey = B.y - ny * (R + 3) + oy;
        const hot = pathEdge.has(a + '>' + b), c = hot ? col('green') : col('axis');
        ctx.strokeStyle = c; ctx.lineWidth = hot ? 4 : 1.5;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        const ang = Math.atan2(ey - sy, ex - sx);
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - 10 * Math.cos(ang - 0.4), ey - 10 * Math.sin(ang - 0.4)); ctx.lineTo(ex - 10 * Math.cos(ang + 0.4), ey - 10 * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fillStyle = c; ctx.fill();
        const lx = (sx + ex) / 2 + ox * 2.2, ly = (sy + ey) / 2 + oy * 2.2, t = fmt(cost);
        ctx.font = mono(11, true); const w = ctx.measureText(t).width + 8;
        const lh = hover === 'e:' + a + '>' + b;
        ctx.fillStyle = lh ? col('gold', 0.35) : col('canvas', 0.92); ctx.fillRect(lx - w / 2, ly - 8, w, 16);
        if (lh) { ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1.5; ctx.strokeRect(lx - w / 2, ly - 8, w, 16); }
        ctx.fillStyle = hot ? col('green') : col('ink-soft'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, lx, ly);
        plot.labels.push({ a, b, x: lx, y: ly });
    }
    for (const [id] of net.nodes) {
        const p = P.get(id), st = id === net.start, gl = id === net.goal;
        let fill = col('surface');
        if (id === cur) fill = col('gold', 0.65); else if (d.closed.has(id)) fill = col('purple', 0.25); else if (front.has(id)) fill = col('blue', 0.25);
        if (id === sel) { ctx.beginPath(); ctx.arc(p.x, p.y, R + 6, 0, 2 * Math.PI); ctx.fillStyle = col('gold', 0.35); ctx.fill(); }
        ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill();
        ctx.lineWidth = st || gl || onPath.has(id) ? 3.5 : hover === 'n:' + id ? 2.5 : 1.8;
        ctx.strokeStyle = st ? col('green') : gl ? col('red') : onPath.has(id) ? col('green') : col('ink-soft'); ctx.stroke();
        ctx.fillStyle = col('ink'); ctx.font = sans(13, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(id, p.x, p.y + 0.5);
        const q = d.quality.get(id), bad = q && (!q.admissible || !q.consistent);
        ctx.font = mono(10, bad); ctx.fillStyle = q && !q.admissible ? col('red') : q && !q.consistent ? col('gold-text') : col('muted');
        let below = usesH(s) ? `h=${fmt(p.h)}` : '';
        if (s.values && info.has(id)) below = `g=${fmt(info.get(id).g)}${usesH(s) ? ` h=${fmt(info.get(id).h)}` : ''}`;
        if (below) ctx.fillText(below, p.x, p.y + R + 9);
        plot.nodes.push({ id, x: p.x, y: p.y });
    }
}

function readout(s, d) {
    if (!d.P.start || !d.P.goal) return 'Set a start and a goal.';
    if (d.t === null) {
        const n = d.run.order.length;
        return d.run.found ? `${ALGOS[s.algo]} found a path: ${d.path.length - 1} moves, cost ${fmt(d.run.cost)}, after expanding ${n} node${n === 1 ? '' : 's'}.`
            : `No path: ${ALGOS[s.algo]} expanded all ${n} reachable nodes.`;
    }
    const a = d.at, f = usesH(s) ? `f = g + h = ${fmt(a.g)} + ${fmt(a.h)} = ${fmt(a.f)}` : `g = ${fmt(a.g)}`;
    if (a.current === d.P.goal) return `Step ${d.t + 1}: take the goal ${nameOf(s, a.current)} (${f}). Done.`;
    const parts = [a.added.length ? `${a.added.length} new` : '', a.improved.length ? `${a.improved.length} improved` : ''].filter(Boolean).join(', ');
    return `Step ${d.t + 1}: expand ${nameOf(s, a.current)} (${f}).${parts ? ' Neighbours: ' + parts + '.' : ''}`;
}

// ---- input on the canvas ----

function bindPlot(viz) {
    const fig = document.querySelector('#as-plot'), canvas = fig.querySelector('canvas'), box = fig.querySelector('.as-editor'), input = box.querySelector('input');
    const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const cellAt = ([x, y]) => { const cx = Math.floor((x - plot.ox) / plot.cell), cy = Math.floor((y - plot.oy) / plot.cell); return cx >= 0 && cy >= 0 && cx < W && cy < H ? [cx, cy] : null; };
    const nodeAt = ([x, y]) => plot.nodes.find(n => Math.hypot(n.x - x, n.y - y) < 22);
    const labelAt = ([x, y]) => plot.labels.find(l => Math.abs(l.x - x) < 16 && Math.abs(l.y - y) < 11);
    let paint = null, drag = null, editing = null, lastCell = null;

    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const p = pos(e), s = viz.state;
        if (s.mode === 'grid') {
            const c = cellAt(p); if (!c) return;
            const tool = viz.ui.tool, id = c.join(','), g = gridOf(s);
            if (tool === 'start' || tool === 'goal') {
                if (g.walls.some(w => w.join(',') === id) || (tool === 'start' ? g.goal : g.start).join(',') === id) return;
                editGrid(viz, x => ({ ...x, [tool]: c }));
                return;
            }
            if (id === g.start.join(',') || id === g.goal.join(',')) return;
            const isWall = g.walls.some(w => w.join(',') === id);
            paint = tool === 'erase' ? false : !isWall;   // a stroke paints or erases, by its first cell
            canvas.setPointerCapture(e.pointerId);
            lastCell = c; stroke([c]);
            return;
        }
        const tool = viz.ui.gtool, n = nodeAt(p), l = n ? null : labelAt(p);
        if (tool === 'move') {
            if (n) { drag = n.id; plot.frozen = true; canvas.setPointerCapture(e.pointerId); }
            else if (l) { e.preventDefault(); openEditor(l); }   // no mousedown after: the canvas would take the focus from the editor
        } else if (tool === 'node' && !n && !l) {
            if (netOf(s).nodes.length >= MAX_NODES) return;
            editNet(viz, net => ({ ...net, nodes: [...net.nodes, [nextId(net), Math.round((p[0] - plot.gx) / plot.k), Math.round((p[1] - plot.gy) / plot.k), 0]] }));
        } else if (tool === 'edge' && n) {
            const from = viz.ui.edgeFrom;
            if (!from || from === n.id) { viz.setUI({ edgeFrom: from === n.id ? null : n.id }); return; }
            viz.setUI({ edgeFrom: null });
            editNet(viz, net => ({ ...net, edges: [...net.edges.filter(([a, b]) => !(a === from && b === n.id)), [from, n.id, 1]] }));
        } else if ((tool === 'start' || tool === 'goal') && n) editNet(viz, net => ({ ...net, [tool]: n.id }));
        else if (tool === 'delete') {
            if (n) editNet(viz, net => ({ nodes: net.nodes.filter(x => x[0] !== n.id), edges: net.edges.filter(([a, b]) => a !== n.id && b !== n.id),
                start: net.start === n.id ? null : net.start, goal: net.goal === n.id ? null : net.goal }));
            else if (l) editNet(viz, net => ({ ...net, edges: net.edges.filter(([a, b]) => !(a === l.a && b === l.b)) }));
        }
    });
    /** Paint or erase cells (one edit for the lot), skipping the start and the goal. */
    function stroke(cells) {
        const g = gridOf(viz.state), keep = new Set([g.start.join(','), g.goal.join(',')]), have = new Set(g.walls.map(w => w.join(',')));
        const todo = cells.filter(c => !keep.has(c.join(',')) && have.has(c.join(',')) !== paint);
        if (!todo.length) return;
        const ids = new Set(todo.map(c => c.join(',')));
        editGrid(viz, x => ({ ...x, walls: paint ? [...x.walls, ...todo] : x.walls.filter(w => !ids.has(w.join(','))) }));
    }
    /** The cells on the line from a to b (a pointer can skip cells between two move events). */
    function line(a, b) {
        const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])), out = [];
        for (let i = 1; i <= n; i++) out.push([Math.round(a[0] + (b[0] - a[0]) * i / n), Math.round(a[1] + (b[1] - a[1]) * i / n)]);
        return out;
    }
    canvas.addEventListener('pointermove', e => {
        const p = pos(e), s = viz.state;
        if (paint !== null) { const c = cellAt(p); if (c && c.join() !== lastCell.join()) { stroke(line(lastCell, c)); lastCell = c; } return; }
        if (drag) {
            const r = canvas.getBoundingClientRect(), cx = Math.max(20, Math.min(r.width - 20, p[0])), cy = Math.max(20, Math.min(r.height - 20, p[1]));
            const x = Math.round((cx - plot.gx) / plot.k), y = Math.round((cy - plot.gy) / plot.k);
            editNet(viz, net => ({ ...net, nodes: net.nodes.map(n => (n[0] === drag ? [n[0], x, y, n[3]] : n)) }));
            return;
        }
        let hv = null;
        if (s.mode === 'grid') { const c = cellAt(p); hv = c ? c.join(',') : null; }
        else { const n = nodeAt(p), l = n ? null : labelAt(p); hv = n ? 'n:' + n.id : l ? `e:${l.a}>${l.b}` : null; }
        canvas.style.cursor = s.mode === 'graph' && hv && viz.ui.gtool === 'move' ? (hv.startsWith('n:') ? 'grab' : 'pointer') : hv ? 'pointer' : 'default';
        if (hv !== viz.ui.hover) viz.setUI({ hover: hv });
    });
    const end = () => { paint = null; if (drag) { drag = null; plot.frozen = false; viz.render(); } };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (viz.ui.hover !== null) viz.setUI({ hover: null }); });

    // tap a cost to change it
    function openEditor(l) {
        editing = l;
        box.style.left = l.x + 'px'; box.style.top = l.y + 'px';
        box.querySelector('label').textContent = `cost ${l.a} → ${l.b}`;
        input.value = netOf(viz.state).edges.find(([a, b]) => a === l.a && b === l.b)[2];
        box.hidden = false; input.focus(); input.select();
    }
    const close = () => { box.hidden = true; editing = null; };
    const commit = () => {
        if (!editing) return;
        const v = parseFloat(input.value), l = editing;
        close();
        if (!Number.isFinite(v) || v <= 0) return;
        editNet(viz, net => ({ ...net, edges: net.edges.map(e => (e[0] === l.a && e[1] === l.b ? [e[0], e[1], Math.min(MAX_COST, v)] : e)) }));
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
    input.addEventListener('blur', () => setTimeout(commit, 0));
}

// ---- the other views ----

function renderBadge(el, s) { el.textContent = s.algo === 'astar' ? `A* ${s.mode === 'grid' ? HEURISTICS[s.heur] : '(table h)'}${s.weight !== 1 ? ' ×' + s.weight : ''}` : ALGOS[s.algo]; }

const GRID_TOOLS = [['wall', 'fa-square', 'Walls (drag to paint or erase)'], ['erase', 'fa-eraser', 'Erase'], ['start', 'fa-play-circle', 'Move the start'], ['goal', 'fa-flag-checkered', 'Move the goal']];
const GRAPH_TOOLS = [['move', 'fa-arrows', 'Move nodes; tap a cost to change it'], ['node', 'fa-circle-o', 'Add a node'], ['edge', 'fa-long-arrow-right', 'Add an edge: tap its start, then its end'],
    ['start', 'fa-play-circle', 'Set the start'], ['goal', 'fa-flag-checkered', 'Set the goal'], ['delete', 'fa-eraser', 'Delete a node or an edge (tap its cost)']];

function renderTools(el, s, d, viz) {
    const tools = s.mode === 'grid' ? GRID_TOOLS : GRAPH_TOOLS, cur = s.mode === 'grid' ? viz.ui.tool : viz.ui.gtool;
    if (el.dataset.mode !== s.mode) {
        el.dataset.mode = s.mode;
        el.innerHTML = `<div class="btn-group btn-group-sm" role="group" aria-label="Edit">${tools.map(([t, ic, title]) => `<button type="button" class="btn btn-default" data-tool="${t}" title="${title}" aria-label="${title}"><i class="fa ${ic}"></i></button>`).join('')}</div>`
            + '<button type="button" class="btn btn-sm btn-default" data-act="clear"><i class="fa fa-trash"></i> Clear</button><span class="as-tool-note"></span>';
        el.onclick = e => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.tool) viz.setUI(viz.state.mode === 'grid' ? { tool: b.dataset.tool } : { gtool: b.dataset.tool, edgeFrom: null });
            else if (viz.state.mode === 'grid') editGrid(viz, x => ({ ...x, walls: [] }));
            else editNet(viz, () => ({ nodes: [], edges: [], start: null, goal: null }));
        };
    }
    el.querySelectorAll('[data-tool]').forEach(b => { const on = b.dataset.tool === cur; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    el.querySelector('[data-act="clear"]').title = s.mode === 'grid' ? 'Remove every wall' : 'Start an empty graph';
    el.querySelector('.as-tool-note').textContent = s.mode === 'graph' && viz.ui.gtool === 'edge' ? (viz.ui.edgeFrom ? `From ${viz.ui.edgeFrom}: tap its end.` : 'Tap the edge’s start.') : '';
}

function renderHValues(el, s, d, viz) {
    const net = d.net;   // (left empty, not hidden, on a grid: the runtime renders only views that are shown)
    if (s.mode !== 'graph') { el.innerHTML = ''; return; }
    if (!net.nodes.length) { el.innerHTML = ''; return; }
    const rows = net.nodes.map(([id, , , h]) => {
        const q = d.quality.get(id), cls = !q.admissible ? 'as-bad' : !q.consistent ? 'as-warn' : '';
        const t = q.reasons.length ? q.reasons.join('; ') : q.best === Infinity ? 'The goal cannot be reached from here' : `Cheapest cost to the goal: ${fmt(q.best)}`;
        return `<label class="as-h ${cls}" title="${esc(t)}"><span>${esc(id)}</span><input type="number" min="0" max="${MAX_COST}" step="1" value="${h}" data-node="${esc(id)}" class="form-control input-sm"${id === net.goal ? ' disabled' : ''}></label>`;
    }).join('');
    const bad = [...d.quality.values()].filter(q => !q.admissible).length, odd = [...d.quality.values()].filter(q => q.consistent === false && q.admissible).length;
    const note = bad ? `${bad} node${bad > 1 ? 's' : ''} overestimate${bad > 1 ? '' : 's'} (red): A* may miss the cheapest path.` : odd ? 'Admissible, but not consistent (gold): a node may be expanded by a costlier route first.' : 'Admissible and consistent: A* will find the cheapest path.';
    el.innerHTML = `<div class="as-hvals-title">h(n): the estimate to the goal <small>(hover for the check)</small></div><div class="as-hvals">${rows}</div><p class="as-note">${note}</p>`;
    el.querySelectorAll('input[data-node]').forEach(inp => inp.addEventListener('change', () => {
        const v = Math.max(0, Math.min(MAX_COST, parseFloat(inp.value) || 0)), id = inp.dataset.node;
        editNet(viz, n => ({ ...n, nodes: n.nodes.map(x => (x[0] === id ? [x[0], x[1], x[2], v] : x)) }));
    }));
}

function renderStep(el, s, d) {
    const r = d.run, n = r.order.length;
    const cells = [['Expanded', d.t === null ? n : d.t + 1], ['Discovered', d.t === null ? r.discovered : d.closed.size + d.frontier.length], ['Path', d.path ? `${d.path.length - 1} moves` : d.t === null ? 'none' : '…'],
        ['Cost', d.path ? fmt(r.cost) : '–'], ['Cheapest possible', d.optimal === null ? 'no path' : fmt(d.optimal)]];
    let html = '<div class="as-metrics">' + cells.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('') + '</div>';
    if (d.path && d.optimal !== null && r.cost > d.optimal + 1e-9) html += `<p class="as-warn-text">This path costs ${fmt(r.cost)}; the cheapest costs ${fmt(d.optimal)}. ${s.algo === 'dfs' ? 'DFS takes the first path it finds.' : s.algo === 'bfs' ? 'BFS counts moves, not cost.' : 'The heuristic overestimated somewhere, so A* lost its guarantee.'}</p>`;
    if (d.at && d.t !== null) {
        const a = d.at, list = ids => ids.map(id => nameOf(s, id)).join(', ');
        html += `<p class="as-now">Expanding <b>${esc(nameOf(s, a.current))}</b>: g = ${fmt(a.g)}${usesH(s) ? `, h = ${fmt(a.h)}, f = ${fmt(a.f)}` : ''}.`
            + (a.added.length ? ` New on the frontier: ${esc(list(a.added))}.` : '') + (a.improved.length ? ` A cheaper route to: ${esc(list(a.improved))}.` : '') + '</p>';
    }
    el.innerHTML = html;
}

function renderLists(el, s, d, viz) {
    const next = d.frontier[0], cols = usesH(s) ? ['g', 'h', 'f'] : ['g'];
    const order = d.run.order.slice(0, d.t === null ? d.steps : d.t + 1);
    const take = { astar: 'lowest f', dijkstra: 'lowest g', bfs: 'oldest first', dfs: 'newest first' }[s.algo];
    el.innerHTML = `<h5>Frontier <span class="badge">${d.frontier.length}</span> <small>in the order it will be taken: ${take}</small></h5>`
        + (d.frontier.length ? `<div class="as-scroll"><table class="table table-condensed as-table"><thead><tr><th>#</th><th>Node</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`
            + d.frontier.slice(0, 60).map((n, i) => `<tr class="${n === next && !d.finished ? 'as-next' : ''}" data-id="${esc(n.id)}"><td>${i + 1}</td><td>${esc(nameOf(s, n.id))}</td>${cols.map(c => `<td>${fmt(n[c])}</td>`).join('')}</tr>`).join('')
            + `</tbody></table>${d.frontier.length > 60 ? `<p class="as-note">and ${d.frontier.length - 60} more</p>` : ''}</div>` : '<p class="as-note">Empty.</p>')
        + `<h5>Expanded <span class="badge">${order.length}</span> <small>in order</small></h5><div class="as-chips">${order.map(id => `<span data-id="${esc(id)}">${esc(nameOf(s, id))}</span>`).join('')}</div>`;
    el.onpointerover = e => { const t = e.target.closest('[data-id]'); const id = t ? (s.mode === 'grid' ? t.dataset.id : 'n:' + t.dataset.id) : null; if (id !== viz.ui.hover) viz.setUI({ hover: id }); };
    el.onpointerleave = () => viz.setUI({ hover: null });
}

function renderLog(el, s, d, viz) {
    const last = d.t === null ? d.steps - 1 : d.t;
    const line = (st, i) => {
        const f = usesH(s) ? `f=${fmt(st.f)} (g=${fmt(st.g)}, h=${fmt(st.h)})` : `g=${fmt(st.g)}`;
        const tail = st.current === d.P.goal ? ' Goal reached.' : `${st.added.length ? ` +${st.added.length} new` : ''}${st.improved.length ? `, ${st.improved.length} improved` : ''}`;
        return `<li class="${i === d.t ? 'as-on' : ''}" data-step="${i}"><b>${i + 1}</b> expand ${esc(nameOf(s, st.current))} ${f}${tail}</li>`;
    };
    el.innerHTML = d.steps ? `<ol class="as-log">${d.run.steps.slice(0, last + 1).map(line).join('')}${d.t === null && !d.run.found ? '<li class="as-end">Frontier empty: no path.</li>' : ''}</ol>` : '<p class="as-note">Nothing to search.</p>';
    el.onclick = e => { const li = e.target.closest('[data-step]'); if (li) viz.set({ step: +li.dataset.step }); };
    const on = el.querySelector('.as-on'); if (on) on.scrollIntoView({ block: 'nearest' });
}

function renderCompare(el, s, d, viz) {
    const label = c => (c.algo === 'astar' ? `A* ${s.mode === 'grid' ? HEURISTICS[c.heur] : '(table h)'}` : ALGOS[c.algo]);
    const isCur = c => c.algo === s.algo && (c.algo !== 'astar' || s.mode === 'graph' || c.heur === s.heur);
    el.innerHTML = `<p class="as-note">Every algorithm on this ${s.mode === 'grid' ? 'map' : 'graph'}, with this movement, tie-break and weight. Tap a row to use it.</p>`
        + '<table class="table table-condensed as-table as-compare"><thead><tr><th>Algorithm</th><th>Expanded</th><th>Discovered</th><th>Moves</th><th>Cost</th></tr></thead><tbody>'
        + d.compare.map((c, i) => `<tr data-i="${i}" class="${isCur(c) ? 'as-next' : ''}"><td>${label(c)}</td><td>${c.expanded}</td><td>${c.discovered}</td><td>${c.length ? c.length - 1 : '–'}</td>`
            + `<td class="${c.found && d.optimal !== null && c.cost > d.optimal + 1e-9 ? 'as-bad-cell' : ''}">${c.found ? fmt(c.cost) : 'no path'}</td></tr>`).join('') + '</tbody></table>';
    el.onclick = e => { const tr = e.target.closest('[data-i]'); if (!tr) return; const c = d.compare[+tr.dataset.i]; viz.set({ algo: c.algo, ...(c.heur && s.mode === 'grid' ? { heur: c.heur } : {}), step: null }); };
}

// ---- the visualizer ----

const reset = { step: null };
const viz = defineViz({
    id: 'astar',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, speed: 7, tool: 'wall', gtool: 'move', edgeFrom: null, hover: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['tools', 'settings', 'play'] },   // the edit tools too, so an embedded plot + controls can be edited
    views: {
        badge: { el: '#as-badge', render: renderBadge },
        tools: { el: '#as-tools', render: renderTools },
        plot: { el: '#as-plot', figure: true, render: renderPlot },
        settings: {
            el: '#as-settings',
            controls: [
                [
                    { key: 'mode', type: 'segmented', label: 'Space', options: [{ value: 'grid', label: 'Grid' }, { value: 'graph', label: 'Graph' }], patch: v => ({ mode: v, ...reset }) },
                    { key: 'map', type: 'select', label: 'Map', hidden: s => s.mode !== 'grid', options: Object.entries(MAPS).map(([value, m]) => ({ value, label: m.label })), patch: v => ({ map: v, walls: null, start: null, goal: null, ...reset }) },
                    { key: 'graph', type: 'select', label: 'Graph', hidden: s => s.mode !== 'graph', options: Object.entries(GRAPHS).map(([value, g]) => ({ value, label: g.label })), patch: v => ({ graph: v, net: null, ...reset }) },
                ],
                [
                    { key: 'algo', type: 'select', label: 'Algorithm', options: Object.entries(ALGOS).map(([value, label]) => ({ value, label })), patch: v => ({ algo: v, ...reset }) },
                    { key: 'heur', type: 'select', label: 'Heuristic', hidden: s => s.mode !== 'grid' || s.algo !== 'astar', options: Object.entries(HEURISTICS).map(([value, label]) => ({ value, label })), patch: v => ({ heur: v, ...reset }) },
                    { key: 'moves', type: 'segmented', label: 'Moves', hidden: s => s.mode !== 'grid', options: [{ value: 'grid', label: '4 directions' }, { value: 'free', label: '8 directions' }], patch: v => ({ moves: v, ...reset }) },
                ],
                [
                    { key: 'weight', type: 'slider', label: 'Weight on h', min: 1, max: 3, step: 0.1, hidden: s => s.algo !== 'astar', format: v => '×' + v.toFixed(1), patch: v => ({ weight: v, ...reset }) },
                    { key: 'tie', type: 'select', label: 'Ties in f', hidden: s => s.algo !== 'astar' && s.algo !== 'dijkstra', options: Object.entries(TIES).map(([value, label]) => ({ value, label })), patch: v => ({ tie: v, ...reset }) },
                    { key: 'values', type: 'toggle', label: 'Show g, h, f' },
                ],
            ],
        },
        play: {
            el: '#as-play',
            controls: [[
                { type: 'playback', key: 'step', count: (s, d) => d.steps, doneLabel: 'finished' },
                { key: 'speed', type: 'slider', label: 'Speed', min: 1, max: 10, step: 1 },
            ]],
        },
        hvalues: { el: '#as-hvalues', render: renderHValues },
        step: { el: '#as-step', render: renderStep },
        lists: { el: '#as-lists', render: renderLists },
        log: { el: '#as-log', render: renderLog },
        compare: { el: '#as-compare', render: renderCompare },
    },
});

bindPlot(viz);
