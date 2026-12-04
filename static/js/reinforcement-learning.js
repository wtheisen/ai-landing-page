/**
 * Grid-world reinforcement learning, on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in
 * reinforcement-learning-model.js.
 *
 * Parts: badge, grid (figure: the world, the learned policy, Q-values, the episode's path and the greedy path; click a
 * cell to inspect it), play (step through training), returns (return per episode, both algorithms; click an episode),
 * cell (the picked cell's Q-values and their last updates), settings. Group controls = play + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { ENVS, ENV_ORDER, ALGOS, ACTIONS, ACTION_NAMES, ARROWS, EPISODE_OPTIONS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS,
         DROP_PARAMS, migrateState, normalizeState, derive, describe, checkpoints, frameNear, terminal, trailing } from './reinforcement-learning-model.js';

const col = (name, a) => window.EAIColor(name, a);
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const f2 = v => (Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2).replace('-', '−'));
const p2 = v => (f2(v).startsWith('−') ? `(${f2(v)})` : f2(v));   // a negative number inside a sum
const int = v => String(v).replace('-', '−');
const SMOOTH = 20;

// ---- the grid ----

let geo = null;
function renderGrid(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0 || !geo) return;
            const b = canvas.getBoundingClientRect(), c = Math.floor((e.clientX - b.left - geo.ox) / geo.cs), r = Math.floor((e.clientY - b.top - geo.oy) / geo.cs);
            if (r < 0 || c < 0 || r >= geo.rows || c >= geo.cols) return;
            const p = viz.state.pick;
            viz.set({ pick: p && p[0] === r && p[1] === c ? null : [r, c] });
        });
    }
    const w = d.run.world, narrow = el.clientWidth < 520;
    canvas.style.aspectRatio = String(Math.max(narrow ? 1 : 1.5, (w.cols + 0.3) / (w.rows + 0.3)));   // the grid's own shape, not too tall
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const pad = 8, cs = Math.floor(Math.min((W - 2 * pad) / w.cols, (H - 2 * pad) / w.rows));
    const ox = Math.round((W - cs * w.cols) / 2), oy = Math.round((H - cs * w.rows) / 2), M = mono();
    geo = { ox, oy, cs, rows: w.rows, cols: w.cols };
    const cx = c => ox + c * cs + cs / 2, cy = r => oy + r * cs + cs / 2;
    let qmax = 1;
    for (const row of d.Q) for (const q of row) for (const v of q) qmax = Math.max(qmax, Math.abs(v));
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) {
        const ch = w.cell(r, c), x = ox + c * cs, y = oy + r * cs;
        ctx.fillStyle = ch === '#' ? col('ink-soft') : ch === 'P' ? col('red', 0.75) : ch === 'G' ? col('green', 0.8) : col('surface');
        ctx.fillRect(x, y, cs, cs);
        if (ch === '#' || terminal(ch)) {
            if (ch !== '#') { ctx.fillStyle = col('surface'); ctx.font = `bold ${Math.round(cs * 0.22)}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(ch === 'G' ? '+100' : '−100', cx(c), cy(r)); }
            continue;
        }
        const q = d.Q[r][c];
        if (s.q) {   // four triangles, one per action, green for positive Q and red for negative
            const corners = [[x, y], [x + cs, y], [x + cs, y + cs], [x, y + cs]];
            for (let a = 0; a < 4; a++) {
                const v = q[a];
                if (v === 0) continue;
                const [p1, p2] = [corners[a], corners[(a + 1) % 4]];
                ctx.fillStyle = col(v > 0 ? 'green' : 'red', 0.08 + 0.5 * Math.min(1, Math.abs(v) / qmax));
                ctx.beginPath(); ctx.moveTo(cx(c), cy(r)); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.closePath(); ctx.fill();
            }
            if (cs >= 54 && q.some(v => v !== 0)) {
                ctx.font = `${Math.max(9, Math.round(cs * 0.15))}px ${M}`; ctx.fillStyle = col('ink-soft'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                const o = cs * 0.36;
                q.forEach((v, a) => ctx.fillText(int(v === 0 ? 0 : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)), cx(c) + ACTIONS[a][1] * o, cy(r) + ACTIONS[a][0] * o));
            }
        }
        if (s.policy) {
            const top = Math.max(...q);
            if (!q.every(v => v === top)) {
                const a = q.indexOf(top), L = cs * (s.q ? 0.12 : 0.26), dx = ACTIONS[a][1] * L, dy = ACTIONS[a][0] * L;
                ctx.strokeStyle = col('ink', 0.75); ctx.fillStyle = col('ink', 0.75); ctx.lineWidth = 2;
                ctx.beginPath(); ctx.moveTo(cx(c) - dx, cy(r) - dy); ctx.lineTo(cx(c) + dx, cy(r) + dy); ctx.stroke();
                const ang = Math.atan2(dy, dx), h = Math.max(5, cs * 0.09);
                ctx.beginPath(); ctx.moveTo(cx(c) + dx, cy(r) + dy);
                ctx.lineTo(cx(c) + dx - h * Math.cos(ang - 0.5), cy(r) + dy - h * Math.sin(ang - 0.5));
                ctx.lineTo(cx(c) + dx - h * Math.cos(ang + 0.5), cy(r) + dy - h * Math.sin(ang + 0.5));
                ctx.closePath(); ctx.fill();
            }
        }
    }
    // grid lines and the start
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let r = 0; r <= w.rows; r++) { ctx.beginPath(); ctx.moveTo(ox, oy + r * cs + 0.5); ctx.lineTo(ox + w.cols * cs, oy + r * cs + 0.5); ctx.stroke(); }
    for (let c = 0; c <= w.cols; c++) { ctx.beginPath(); ctx.moveTo(ox + c * cs + 0.5, oy); ctx.lineTo(ox + c * cs + 0.5, oy + w.rows * cs); ctx.stroke(); }
    ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 3;
    ctx.strokeRect(ox + w.start[1] * cs + 2.5, oy + w.start[0] * cs + 2.5, cs - 5, cs - 5);
    // this episode's path (jittered a little so repeated moves show) and the greedy path
    const line = (path, style, width, dash, jit) => {
        if (path.length < 2) return;
        ctx.strokeStyle = style; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.lineJoin = 'round';
        ctx.beginPath();
        path.forEach(([r, c], i) => { const j = jit ? ((i * 37) % 11 - 5) * cs * 0.012 : 0; (i ? ctx.lineTo : ctx.moveTo).call(ctx, cx(c) + j, cy(r) + j); });
        ctx.stroke(); ctx.setLineDash([]);
    };
    if (d.path.length) line(d.path, col('blue', 0.55), 2, [], true);
    if (s.greedy && d.episode) line(d.greedy.path, col('purple'), 3, [6, 4], false);
    if (d.path.length) {
        const [r, c] = d.path[d.path.length - 1];
        ctx.fillStyle = col('blue'); ctx.beginPath(); ctx.arc(cx(c), cy(r), cs * 0.16, 0, 2 * Math.PI); ctx.fill();
    }
    if (s.pick) {
        ctx.strokeStyle = col('ink'); ctx.lineWidth = 2.5;
        ctx.strokeRect(ox + s.pick[1] * cs + 1.5, oy + s.pick[0] * cs + 1.5, cs - 3, cs - 3);
    }
    const cap = el.querySelector('figcaption');
    if (readonly()) { cap.textContent = ''; return; }
    cap.textContent = !d.episode
        ? 'Untrained: every Q-value is 0, so there is no policy yet. Press play, or step, to train.'
        : `Blue: episode ${d.episode}, ${d.path.length - 1} moves, return ${int(d.ret)}.${s.greedy ? ' Dashed purple: the greedy policy from the start.' : ''} Click a cell to see its Q-values.`;
}

// ---- returns per episode ----

let rgeo = null;
function renderReturns(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.rl-ret-note');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || !rgeo || e.button !== 0) return;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left;
            viz.set({ frame: frameNear(viz.state, Math.round((x - rgeo.l) / rgeo.w * rgeo.E)) });
        });
    }
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const E = s.episodes, M = mono(), l = 40, r = 10, t = 8, bt = 20;
    const sm = xs => xs.map((_, i) => trailing(xs, i, SMOOTH));
    const mine = sm(d.run.returns), other = sm(d.other.returns);
    const lo = Math.min(...mine, ...other), hi = Math.max(...mine, ...other, 0);
    const span = hi - lo || 1, step = [25, 50, 100, 200].find(k => span / k <= (H < 140 ? 3 : 4)) || 200;
    const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
    const X = e => l + (W - l - r) * e / E, Y = v => t + (H - t - bt) * (1 - (v - y0) / (y1 - y0 || 1));
    ctx.font = `10px ${M}`; ctx.lineWidth = 1;
    for (let v = y0; v <= y1; v += step) {
        ctx.strokeStyle = col(v === 0 ? 'axis' : 'grid', v === 0 ? 0.6 : 1); ctx.beginPath(); ctx.moveTo(l, Math.round(Y(v)) + 0.5); ctx.lineTo(W - r, Math.round(Y(v)) + 0.5); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(int(v), l - 4, Y(v));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const e of [0, E / 2, E]) ctx.fillText(String(e), X(e), H - bt + 5);
    const plot = (ys, c, wdt, dash, upto) => {
        ctx.strokeStyle = c; ctx.lineWidth = wdt; ctx.setLineDash(dash); ctx.beginPath();
        ys.slice(0, upto).forEach((v, i) => (i ? ctx.lineTo(X(i + 1), Y(v)) : ctx.moveTo(X(i + 1), Y(v))));
        ctx.stroke(); ctx.setLineDash([]);
    };
    const mc = s.algo === 'qlearning' ? 'blue' : 'gold-strong', oc = s.algo === 'qlearning' ? 'gold-strong' : 'blue';
    plot(other, col(oc, 0.6), 1.5, [4, 3], E);
    plot(mine, col(mc, 0.25), 2, [], E);           // the rest of the run, faint
    plot(mine, col(mc), 2, [], d.episode);         // up to this episode
    const cx = X(d.episode);
    ctx.strokeStyle = col('ink', 0.5); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, t); ctx.lineTo(Math.round(cx) + 0.5, H - bt); ctx.stroke(); ctx.setLineDash([]);
    rgeo = { l, w: W - l - r, E };
    const other1 = s.algo === 'qlearning' ? 'sarsa' : 'qlearning';
    const at = e => (e ? trailing(d.run.returns, e - 1, SMOOTH).toFixed(0) : '—'), atO = e => (e ? trailing(d.other.returns, e - 1, SMOOTH).toFixed(0) : '—');
    note.innerHTML = `Return per episode, averaged over the last ${SMOOTH}: `
        + `<span class="rl-key" style="background:${col(mc)}"></span>${ALGOS[s.algo].label} <b>${at(d.episode)}</b> · `
        + `<span class="rl-key rl-key-dash" style="border-color:${col(oc)}"></span>${ALGOS[other1].label} (same settings) <b>${atO(d.episode)}</b>`
        + ` at episode ${d.episode}.` + (readonly() ? '' : ' Click an episode.');
}

// ---- the picked cell ----

function renderCell(el, s, d) {
    if (!s.pick) { el.innerHTML = `<p class="rl-hint">${readonly() ? 'No cell picked.' : 'Click a cell on the grid to see its four Q-values and how each was last updated.'}</p>`; return; }
    const [r, c] = s.pick;
    if (!d.cell) { el.innerHTML = `<p class="rl-hint">Cell (${r}, ${c}) is a ${d.run.world.cell(r, c) === '#' ? 'wall' : 'terminal cell'}: it has no actions.</p>`; return; }
    const q = d.cell.q, top = Math.max(...q), tied = q.every(v => v === top);
    const rows = q.map((v, a) => {
        const u = d.cell.last[a];
        let how = '<span class="rl-muted">never tried</span>';
        if (u) {
            const [nr, nc] = u.next;
            const tgt = u.done ? `${int(u.reward)} (the episode ends)`
                : s.algo === 'qlearning' ? `${int(u.reward)} + ${s.gamma} × max Q(${nr}, ${nc}) = ${f2(u.target)}`
                : `${int(u.reward)} + ${s.gamma} × Q(${nr}, ${nc}, ${ACTION_NAMES[u.a2]}) = ${f2(u.target)}`;
            how = `episode ${u.episode}: target ${tgt}; Q ← ${f2(u.old)} + ${s.alpha} × (${f2(u.target)} − ${p2(u.old)}) = <b>${f2(u.now)}</b>`;
        }
        return `<tr${!tied && v === top ? ' class="rl-best"' : ''}><td class="rl-act">${ARROWS[a]} ${ACTION_NAMES[a]}</td><td class="rl-q">${f2(v)}</td><td class="rl-how">${how}</td></tr>`;
    }).join('');
    el.innerHTML = `<div class="rl-cell-head">Cell (${r}, ${c}) after ${d.episode} episode${d.episode === 1 ? '' : 's'}${tied ? '' : `: the policy goes <b>${ACTION_NAMES[q.indexOf(top)]}</b>`}</div>`
        + `<table class="table table-condensed rl-cell-table"><thead><tr><th>Action</th><th>Q</th><th>Last update</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

defineViz({
    id: 'reinforcement-learning',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { speed: 8 },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#rl-badge', render: renderBadge },
        grid: { el: '#rl-grid', figure: true, render: renderGrid },
        play: {
            el: '#rl-play',
            controls: [[{ type: 'playback', key: 'frame', count: st => checkpoints(st.episodes).length, doneLabel: 'trained' },
                        { type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1 }]],
        },
        returns: { el: '#rl-returns', render: renderReturns },
        cell: { el: '#rl-cell', render: renderCell },
        settings: {
            el: '#rl-settings',
            controls: [
                [{ type: 'select', key: 'env', label: 'World', options: ENV_ORDER.map(k => ({ value: k, label: ENVS[k].label })), patch: v => ({ env: v, pick: null }) },
                 { type: 'segmented', key: 'algo', label: 'Algorithm', options: Object.keys(ALGOS).map(k => ({ value: k, label: ALGOS[k].label })) }],
                [{ type: 'slider', key: 'epsilon', label: 'Exploration ε', min: 0, max: 1, step: 0.01, format: v => v.toFixed(2) },
                 { type: 'slider', key: 'alpha', label: 'Learning rate α', min: 0.01, max: 1, step: 0.01, format: v => v.toFixed(2) },
                 { type: 'slider', key: 'gamma', label: 'Discount γ', min: 0, max: 1, step: 0.01, format: v => v.toFixed(2) }],
                [{ type: 'segmented', key: 'episodes', label: 'Episodes', options: EPISODE_OPTIONS.map(n => ({ value: n, label: String(n) })) },
                 { type: 'button', label: 'Retrain, new luck', icon: 'fa-random', title: 'Train again with other random choices', onClick: viz => viz.set({ seed: viz.state.seed + 1 }) }],
                [{ type: 'toggle', key: 'policy', label: 'Policy arrows' },
                 { type: 'toggle', key: 'q', label: 'Q-values' },
                 { type: 'toggle', key: 'greedy', label: 'Greedy path' }],
            ],
        },
    },
});
