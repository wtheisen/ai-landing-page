/**
 * Shidoku as a constraint satisfaction problem, on the shared runtime (static/js/lib/viz-runtime.js). The solvers and
 * the state are in shidoku-model.js. Parts: badge, puzzles, board, settings, play, metrics (group controls = puzzles +
 * settings + play + metrics), tree, log, compare.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { NAMES, PUZZLES, PUZZLE_LABELS, CONFIGS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState,
         derive, bit, valuesOf, withClue, statusAt } from './shidoku-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const font = (px, bold, mono) => `${bold ? 'bold ' : ''}${px}px ${mono ? (getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace') : getComputedStyle(document.body).fontFamily}`;
const N = i => NAMES[i];
const list = ids => ids.map(N).join(', ');

/** What a step does, in words. */
export function describe(st, s, d) {
    switch (st.type) {
        case 'init': if (d.clashes.length) return `Clues ${list(d.clashes)} clash: no grid can satisfy them.`;
            return `The puzzle: ${d.clues} clue${d.clues === 1 ? '' : 's'}. ${s.ac3 ? 'AC-3 runs first.' : 'The search starts.'}`;
        case 'clash': return `Clues ${list(st.cells)} clash: no grid can satisfy them.`;
        case 'ac3-start': return `AC-3 starts with ${st.n} arcs in the queue.`;
        case 'arc': return `Arc ${N(st.i)} → ${N(st.j)}: does every value of ${N(st.i)} have a different value left in ${N(st.j)}? (${st.q} more queued)`;
        case 'prune': return `${st.v} leaves ${N(st.i)}: ${N(st.j)} can only be ${st.v}, so ${N(st.i)} = ${st.v} has no support. The arcs into ${N(st.i)} go back on the queue.`;
        case 'wipeout': return st.by === 'fc' ? `Forward checking leaves ${N(st.i)} with no values: this assignment fails.` : `${N(st.i)} has no values left: ${s.mac ? 'this assignment fails' : 'the puzzle has no solution'}.`;
        case 'ac3-done': return 'AC-3 is done: every arc is consistent.';
        case 'try': return `Try ${N(st.i)} = ${st.v}.${s.mrv ? ' (MRV: no unassigned cell has fewer legal values.)' : ''}`;
        case 'conflict': return `${N(st.i)} = ${st.v} clashes with ${list(st.peers)}: try the next value.`;
        case 'fc-prune': return `Forward checking: ${N(st.i)} can no longer be ${st.v} (${N(st.j)} = ${st.v}).`;
        case 'backtrack': return `Take back ${N(st.i)} = ${st.v}: nothing below it worked.`;
        case 'solved': return s.bt ? `Solved: ${st.m[0]} values tried, ${st.m[1]} taken back.` : 'AC-3 alone solved it: every cell has one value left.';
        case 'stuck': return `AC-3 alone leaves ${st.open} cell${st.open === 1 ? '' : 's'} with more than one value: a search is needed.`;
        case 'unsolvable': return 'No solution: every value of every choice failed.';
        case 'limit': return 'Stopped after 20,000 steps.';
        default: return '';
    }
}
const DECISIONS = new Set(['try', 'conflict', 'backtrack', 'solved', 'stuck', 'unsolvable', 'ac3-done', 'wipeout', 'clash', 'limit']);

// ---- the board ----

const board = { x0: 0, y0: 0, c: 0 };

function renderBoard(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const S = Math.min(W, H) - 4, c = S / 4;
    Object.assign(board, { x0: (W - S) / 2, y0: (H - S) / 2, c });
    const st = d.at, { D, A } = st, X = i => board.x0 + (i & 3) * c, Y = i => board.y0 + (i >> 2) * c;
    ctx.clearRect(0, 0, W, H);
    const fill = new Map(), ring = new Map();   // cell → colour
    const t = st.type;
    if (t === 'arc' || t === 'prune') { fill.set(st.i, col('gold', 0.35)); fill.set(st.j, col('green', 0.25)); }
    if (t === 'fc-prune') { fill.set(st.j, col('gold', 0.35)); ring.set(st.i, col('red')); }
    if (t === 'try') fill.set(st.i, col('gold', 0.45));
    if (t === 'conflict') { fill.set(st.i, col('red', 0.3)); st.peers.forEach(p => ring.set(p, col('red'))); }
    if (t === 'wipeout') fill.set(st.i, col('red', 0.3));
    if (t === 'backtrack') ring.set(st.i, col('red'));
    if (t === 'clash' || t === 'init') d.clashes.forEach(i => fill.set(i, col('red', 0.3)));   // clashing clues show at once
    if (t === 'stuck') for (let i = 0; i < 16; i++) if (valuesOf(D[i]).length > 1) ring.set(i, col('gold-strong'));
    for (let i = 0; i < 16; i++) {
        const clue = s.puzzle[i] !== '.', assigned = !!(A & (1 << i)) || t === 'solved';
        ctx.fillStyle = fill.get(i) || (clue ? col('sunken') : t === 'solved' ? col('green', 0.12) : col('surface'));
        ctx.fillRect(X(i), Y(i), c, c);
        if (assigned && valuesOf(D[i]).length === 1) {
            ctx.fillStyle = clue ? col('ink') : t === 'conflict' && st.i === i ? col('red') : col('blue');
            ctx.font = font(Math.round(c * 0.5), clue); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(valuesOf(D[i])[0], X(i) + c / 2, Y(i) + c / 2 + 1);
        } else {
            // candidates: 1 2 / 3 4; a value no longer in the domain is a faint ghost
            for (let v = 1; v <= 4; v++) {
                const on = !!(D[i] & bit(v)), cx = X(i) + c * (0.3 + 0.4 * ((v - 1) & 1)), cy = Y(i) + c * (0.3 + 0.4 * ((v - 1) >> 1));
                const hit = (t === 'prune' || t === 'fc-prune') && st.i === i && st.v === v;
                ctx.font = font(Math.round(c * 0.2), hit, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillStyle = hit ? col('red') : on ? col('ink-soft') : col('grid');
                ctx.fillText(v, cx, cy + 1);
                if (hit) { ctx.strokeStyle = col('red'); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx - c * 0.1, cy + c * 0.08); ctx.lineTo(cx + c * 0.1, cy - c * 0.08); ctx.stroke(); }
                const hov = viz.ui.hover;
                if (hov && hov[0] === i && hov[1] === v && !clue) { ctx.strokeStyle = col('blue'); ctx.lineWidth = 1; ctx.strokeRect(cx - c * 0.15, cy - c * 0.15, c * 0.3, c * 0.3); }
            }
            if (t === 'backtrack' && st.i === i) { ctx.fillStyle = col('red'); ctx.font = font(Math.round(c * 0.16), true); ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(`✗ ${st.v}`, X(i) + c - 4, Y(i) + 3); }
            if (t === 'wipeout' && st.i === i) { ctx.fillStyle = col('red'); ctx.font = font(Math.round(c * 0.4), true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('∅', X(i) + c / 2, Y(i) + c / 2); }
        }
    }
    // grid lines, boxes thicker
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let k = 1; k < 4; k++) if (k !== 2) { ctx.beginPath(); ctx.moveTo(board.x0 + k * c, board.y0); ctx.lineTo(board.x0 + k * c, board.y0 + S); ctx.moveTo(board.x0, board.y0 + k * c); ctx.lineTo(board.x0 + S, board.y0 + k * c); ctx.stroke(); }
    ctx.strokeStyle = col('ink'); ctx.lineWidth = 2.5;
    ctx.strokeRect(board.x0, board.y0, S, S);
    ctx.beginPath(); ctx.moveTo(board.x0 + 2 * c, board.y0); ctx.lineTo(board.x0 + 2 * c, board.y0 + S); ctx.moveTo(board.x0, board.y0 + 2 * c); ctx.lineTo(board.x0 + S, board.y0 + 2 * c); ctx.stroke();
    for (const [i, rc] of ring) { ctx.strokeStyle = rc; ctx.lineWidth = 3; ctx.setLineDash(t === 'backtrack' ? [6, 4] : []); ctx.strokeRect(X(i) + 3, Y(i) + 3, c - 6, c - 6); ctx.setLineDash([]); }
    if (viz.ui.sel !== null && !document.querySelector('[data-readonly]')) { const i = viz.ui.sel; ctx.strokeStyle = col('blue'); ctx.lineWidth = 2; ctx.strokeRect(X(i) + 1.5, Y(i) + 1.5, c - 3, c - 3); }
    // the arc being checked: Xi → Xj
    if (t === 'arc' || t === 'prune') {
        const ax = X(st.i) + c / 2, ay = Y(st.i) + c / 2, bx = X(st.j) + c / 2, by = Y(st.j) + c / 2, L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
        const sx = ax + ux * c * 0.32, sy = ay + uy * c * 0.32, ex = bx - ux * c * 0.32, ey = by - uy * c * 0.32;
        ctx.strokeStyle = col('gold-strong'); ctx.fillStyle = col('gold-strong'); ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * 10 - uy * 5, ey - uy * 10 + ux * 5); ctx.lineTo(ex - ux * 10 + uy * 5, ey - uy * 10 - ux * 5); ctx.closePath(); ctx.fill();
    }
    // row and column names
    ctx.fillStyle = col('muted'); ctx.font = font(Math.max(9, Math.round(c * 0.13))); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    if (board.x0 > 14) for (let r = 0; r < 4; r++) ctx.fillText('ABCD'[r], board.x0 - 5, board.y0 + (r + 0.5) * c);
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    if (board.y0 > 12) for (let k = 0; k < 4; k++) ctx.fillText(k + 1, board.x0 + (k + 0.5) * c, board.y0 - 2);
    el.querySelector('.sd-readout').textContent = describe(st, s, d);
}

function bindBoard(viz) {
    const canvas = document.querySelector('#sd-board canvas');
    const at = e => {
        const r = canvas.getBoundingClientRect(), x = e.clientX - r.left - board.x0, y = e.clientY - r.top - board.y0, c = board.c;
        if (x < 0 || y < 0 || x >= 4 * c || y >= 4 * c) return null;
        const i = Math.floor(y / c) * 4 + Math.floor(x / c), fx = (x % c) / c, fy = (y % c) / c;
        return [i, 1 + (fx >= 0.5 ? 1 : 0) + (fy >= 0.5 ? 2 : 0)];
    };
    const setClue = (i, v) => viz.set(s => ({ puzzle: withClue(s.puzzle, i, v), step: 0 }));
    canvas.addEventListener('pointermove', e => {
        const h = at(e), cur = viz.ui.hover;
        canvas.style.cursor = h ? 'pointer' : 'default';
        if (JSON.stringify(h) !== JSON.stringify(cur)) viz.setUI({ hover: h });
    });
    canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    canvas.addEventListener('pointerdown', e => {
        const h = at(e);
        if (!h) return;
        const [i, v] = h;
        viz.setUI({ sel: i });
        if (viz.state.puzzle[i] !== '.') setClue(i, 0);     // tap a clue: clear it
        else setClue(i, v);                                  // tap a candidate: it becomes the clue
    });
    canvas.addEventListener('keydown', e => {
        let i = viz.ui.sel ?? 0;
        const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.key];
        if (mv !== undefined) { e.preventDefault(); i = (i + mv + 16) % 16; viz.setUI({ sel: i }); return; }
        if (/^[1-4]$/.test(e.key)) { e.preventDefault(); viz.setUI({ sel: i }); setClue(i, +e.key); }
        else if (['Backspace', 'Delete', '0', '.', ' '].includes(e.key)) { e.preventDefault(); setClue(i, 0); }
    });
}

// ---- the search tree: depth across, one row per leaf ----

const TW = 46, TH = 20, TX = 56, TY = 25, TM = 8, MIN_K = 0.85;   // below MIN_K the tree scrolls instead of shrinking
const treeFig = { k: 1, hits: [], key: null, pos: null, w: 0, h: 0, follow: null };

function treeLayout(run) {
    const kids = run.nodes.map(() => []);
    run.nodes.forEach(n => { if (n.parent !== null) kids[n.parent].push(n.id); });
    const pos = [];
    let row = 0;
    const place = (id, depth) => {
        if (!kids[id].length) { pos[id] = { x: depth, y: row++ }; return; }
        kids[id].forEach(k => place(k, depth + 1));
        pos[id] = { x: depth, y: (pos[kids[id][0]].y + pos[kids[id][kids[id].length - 1]].y) / 2 };
    };
    place(0, 0);
    const depth = Math.max(...pos.map(p => p.x));
    return { pos, w: (depth + 1) * TX - (TX - TW) + 2 * TM, h: row * TY - (TY - TH) + 2 * TM };
}

function renderTree(el, s, d, viz) {
    const run = d.run, canvas = el.querySelector('canvas');
    const key = JSON.stringify([s.puzzle, s.ac3, s.bt, s.fc, s.mrv, s.mac]);
    if (treeFig.key !== key) Object.assign(treeFig, { key, ...treeLayout(run) });
    const box = el.querySelector('.sd-tree-scroll'), avail = box.clientWidth || 400;
    const k = Math.min(1.3, Math.max(MIN_K, avail / treeFig.w));
    canvas.style.width = k * treeFig.w > avail + 1 ? `${Math.round(k * treeFig.w)}px` : '100%';
    canvas.style.aspectRatio = `${treeFig.w} / ${treeFig.h}`;
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.scale(W / treeFig.w, H / treeFig.h);
    treeFig.k = W / treeFig.w; treeFig.hits = [];
    const P = id => ({ x: TM + treeFig.pos[id].x * TX, y: TM + treeFig.pos[id].y * TY });
    const shown = run.nodes.filter(n => n.step <= d.t), cur = d.at.node;
    for (const n of shown) if (n.parent !== null) {
        const a = P(n.parent), b = P(n.id);
        ctx.strokeStyle = statusAt(n, d.t) === 'solved' ? col('green') : col('grid'); ctx.lineWidth = statusAt(n, d.t) === 'solved' ? 2 : 1;
        ctx.beginPath(); ctx.moveTo(a.x + TW, a.y + TH / 2); ctx.bezierCurveTo(a.x + TW + 8, a.y + TH / 2, b.x - 8, b.y + TH / 2, b.x, b.y + TH / 2); ctx.stroke();
    }
    for (const n of shown) {
        const p = P(n.id), stt = statusAt(n, d.t), isCur = n.id === cur && d.at.type !== 'solved';
        const bg = isCur ? col('gold', 0.55) : stt === 'solved' ? col('green', 0.25) : stt === 'conflict' ? col('red', 0.18) : stt === 'failed' ? col('red', 0.08) : col('surface');
        const fg = stt === 'conflict' || stt === 'failed' ? col('red') : stt === 'solved' ? col('green') : col('blue');
        ctx.fillStyle = bg; ctx.strokeStyle = isCur ? col('gold-strong') : fg; ctx.lineWidth = isCur ? 2 : 1;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(p.x, p.y, TW, TH, 4) : ctx.rect(p.x, p.y, TW, TH); ctx.fill(); ctx.stroke();
        ctx.fillStyle = stt === 'open' || isCur ? col('ink') : fg; ctx.font = font(10, isCur, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(n.cell === null ? 'start' : `${N(n.cell)}=${n.value}`, p.x + TW / 2, p.y + TH / 2 + 1);
        if (stt === 'conflict' || stt === 'failed') { ctx.strokeStyle = col('red', 0.6); ctx.beginPath(); ctx.moveTo(p.x + 3, p.y + TH - 3); ctx.lineTo(p.x + TW - 3, p.y + 3); ctx.stroke(); }
        treeFig.hits.push({ x: p.x, y: p.y, id: n.id });
    }
    ctx.restore();
    el.querySelector('.sd-tree-info').textContent = `${shown.length - 1} of ${run.nodes.length - 1} assignments tried so far` + (d.at.type === 'solved' ? ' · solved' : '');
    const curNode = run.nodes[cur];
    if (curNode && treeFig.follow !== cur) {   // keep the current node in view
        treeFig.follow = cur;
        const p = P(cur), x = p.x * treeFig.k, y = p.y * treeFig.k;
        if (y < box.scrollTop || y > box.scrollTop + box.clientHeight - 30) box.scrollTop = y - box.clientHeight / 2;
        if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - TW * treeFig.k) box.scrollLeft = x - box.clientWidth / 2;
    }
}

function bindTree(viz) {
    const canvas = document.querySelector('#sd-tree canvas');
    const hit = e => { const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) / treeFig.k, y = (e.clientY - r.top) / treeFig.k; return treeFig.hits.find(h => x >= h.x && x <= h.x + TW && y >= h.y && y <= h.y + TH); };
    canvas.addEventListener('pointermove', e => { canvas.style.cursor = hit(e) ? 'pointer' : 'default'; });
    canvas.addEventListener('pointerdown', e => { const h = hit(e); if (h) viz.set({ step: viz.derived().run.nodes[h.id].step }); });
}

// ---- the other views ----

function renderBadge(el, s, d) {
    const o = d.run.outcome;
    el.textContent = `${d.clues} clues · ` + (d.finished ? ({ solved: 'solved', stuck: 'AC-3 stuck', unsolvable: 'no solution', clash: 'clues clash', limit: 'stopped' }[o]) : `step ${d.t + 1} / ${d.steps}`);
}

function renderMetrics(el, s, d) {
    const m = d.at.m, item = (label, v, title) => `<span class="sd-metric" title="${title}"><b>${v}</b> ${label}</span>`;
    el.innerHTML = '<div class="sd-metrics-row">' + item('tried', m[0], 'Values assigned during the search') + item('taken back', m[1], 'Values that clashed or led nowhere')
        + item('arc checks', m[2], 'Arcs AC-3 examined') + item('pruned', m[3], 'Values removed from domains by AC-3 or forward checking') + '</div>';
}

function renderLog(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => { const li = e.target.closest('[data-t]'); if (li) viz.set({ step: +li.dataset.t }); });
    }
    const from = Math.max(0, d.t - 250), rows = [];
    if (from > 0) rows.push(`<li class="sd-log-more">… ${from} earlier steps</li>`);
    for (let t = from; t <= d.t; t++) {
        const st = d.run.steps[t];
        rows.push(`<li data-t="${t}" class="sd-log-${st.type}${t === d.t ? ' sd-log-now' : ''}"><span class="sd-log-n">${t + 1}</span>${esc(describe(st, s, d))}</li>`);
    }
    el.innerHTML = `<ol class="sd-log">${rows.join('')}</ol>`;
    const now = el.querySelector('.sd-log-now'), box = el.closest('.sd-log-box') || el;
    if (now && box.scrollHeight > box.clientHeight) box.scrollTop = now.offsetTop - box.clientHeight + now.offsetHeight + 8;
}

const OUT = { solved: 'solved', stuck: 'stuck', unsolvable: 'no solution', clash: 'clash', limit: 'stopped' };
function renderCompare(el, s, d, viz) {
    const same = c => ['ac3', 'bt', 'fc', 'mrv', 'mac'].every(k => c[k] === s[k] || (k === 'fc' && s.mac));
    el.innerHTML = '<table class="table table-condensed sd-compare"><thead><tr><th>Method</th><th title="Values assigned">Tried</th><th title="Values taken back">Back</th><th>Arc checks</th><th>Pruned</th><th>Steps</th><th></th></tr></thead><tbody>'
        + d.compare.map((c, i) => `<tr data-i="${i}" class="${same(c) ? 'sd-cur' : ''}"><td>${esc(c.name)}</td><td>${c.metrics[0]}</td><td>${c.metrics[1]}</td><td>${c.metrics[2]}</td><td>${c.metrics[3]}</td><td>${c.steps}</td><td class="sd-out-${c.outcome}">${OUT[c.outcome]}</td></tr>`).join('')
        + '</tbody></table>';
    el.onclick = e => { const tr = e.target.closest('[data-i]'); if (!tr) return; const c = CONFIGS[+tr.dataset.i]; viz.set({ ac3: c.ac3, bt: c.bt, fc: c.fc, mrv: c.mrv, mac: c.mac, step: 0 }); };
}

/** Jump to the previous or next decision: an assignment, a take-back, the end of AC-3, the outcome. */
function jump(viz, dir) {
    const d = viz.derived();
    for (let t = d.t + dir; t >= 0 && t < d.steps; t += dir) if (DECISIONS.has(d.run.steps[t].type)) return viz.set({ step: t });
    viz.set({ step: dir < 0 ? 0 : d.steps - 1 });
}

// ---- the visualizer ----

const restart = { step: 0 };
const viz = defineViz({
    id: 'shidoku',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, speed: 7, hover: null, sel: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['puzzles', 'settings', 'play', 'metrics'] },
    views: {
        badge: { el: '#sd-badge', render: renderBadge },
        puzzles: {
            el: '#sd-puzzles',
            controls: [[
                // Custom is lit once a clue is changed (the runtime keeps a segmented value to its options); tapping it changes nothing
                { key: 'preset', type: 'segmented', label: 'Puzzle', options: [...Object.entries(PUZZLE_LABELS).map(([value, label]) => ({ value, label })), { value: 'custom', label: 'Custom' }],
                  patch: v => (PUZZLES[v] ? { preset: v, puzzle: PUZZLES[v], ...restart } : {}) },
                { type: 'button', icon: 'fa-eraser', label: 'Clear', title: 'Remove every clue', disabled: s => s.puzzle === PUZZLES.blank, onClick: v => v.set({ puzzle: PUZZLES.blank, ...restart }) },
            ]],
        },
        board: { el: '#sd-board', figure: true, render: renderBoard },
        settings: {
            el: '#sd-settings',
            controls: [[
                { key: 'ac3', type: 'toggle', label: 'AC-3 first', title: 'Make every arc consistent before searching', patch: v => ({ ac3: v, ...restart }) },
                { key: 'bt', type: 'toggle', label: 'Backtracking', title: 'Search: assign a cell, go deeper, take it back on failure', disabled: s => !s.ac3, patch: v => ({ bt: v, ...restart }) },
                { key: 'fc', type: 'toggle', label: 'Forward checking', title: 'After each assignment, remove its value from the peers', disabled: s => !s.bt || s.mac, patch: v => ({ fc: v, ...restart }) },
                { key: 'mrv', type: 'toggle', label: 'MRV', title: 'Assign the cell with the fewest legal values first', disabled: s => !s.bt, patch: v => ({ mrv: v, ...restart }) },
                { key: 'mac', type: 'toggle', label: 'MAC', title: 'After each assignment, run AC-3 (subsumes forward checking)', disabled: s => !s.bt, patch: v => ({ mac: v, ...restart }) },
            ]],
        },
        play: {
            el: '#sd-play',
            controls: [[
                { type: 'button', icon: 'fa-backward-step', label: 'Decision', title: 'Back to the previous decision', disabled: (s, u, d) => d.t === 0, onClick: v => jump(v, -1) },
                { type: 'playback', key: 'step', count: (s, d) => d.steps, doneLabel: 'finished' },
                { type: 'button', icon: 'fa-forward-step', label: 'Decision', title: 'On to the next decision: an assignment, a take-back, the end of AC-3', disabled: (s, u, d) => d.finished, onClick: v => jump(v, 1) },
                { key: 'speed', type: 'slider', label: 'Speed', min: 1, max: 10, step: 1 },
            ]],
        },
        metrics: { el: '#sd-metrics', render: renderMetrics },
        tree: { el: '#sd-tree', render: renderTree },
        log: { el: '#sd-log', render: renderLog },
        compare: { el: '#sd-compare', render: renderCompare },
    },
});

bindBoard(viz);
bindTree(viz);
