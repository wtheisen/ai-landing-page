/**
 * Multi-armed bandits, on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in bandits-model.js; the
 * testbed lines run in bandits-worker.js.
 *
 * Parts: badge, arms (figure: the ten arms, true values, estimates, UCB bonuses, Thompson posteriors; tap an arm to pull
 * it in "You pull"), play, trace (this run's pulls and its total regret), step (this pull, worked out), question,
 * curves, numbers (the 2,000-task testbed), world, settings (subs eps, q1, alpha, c, prior), compare.
 * Groups: controls = play + world + settings, testbed = question + curves + numbers.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { K, STEPS, TASKS, METHODS, PRESETS, PRESET_ORDER, METRICS, STATE_VERSION, STATE_DEFAULTS, MAX_PULLS, migrateState,
         normalizeState, derive, lines, frames, label, score, testbed, posteriorSd, ucbBonus } from './bandits-model.js';

const col = (name, a) => window.EAIColor(name, a);
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const f2 = v => (v === Infinity ? '∞' : (Math.abs(v) < 0.005 ? 0 : v).toFixed(2).replace('-', '−'));
const p2 = v => (f2(v).startsWith('−') ? `(${f2(v)})` : f2(v));
const LINE_COLORS = ['blue', 'gold-strong', 'green', 'purple', 'red'];
const lineColor = (l, i, a) => (l.mine ? col('ink', a) : col(LINE_COLORS[i % LINE_COLORS.length], a));
let viz = null;

// ---- the testbed lines: computed off the page's thread, kept here by key ----

const results = new Map(), pending = new Set();
let worker = null;
try {
    worker = new Worker(new URL('./bandits-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => { const { key, ...r } = e.data; results.set(key, r); pending.delete(key); viz && viz.render(); };
    worker.onerror = () => { worker = null; };
} catch (e) { worker = null; }
function lineResult(cfg, mean) {
    const opts = { mean, tasks: TASKS, steps: STEPS, seed: 1 }, key = JSON.stringify([cfg, opts]);
    if (results.has(key)) return results.get(key);
    if (!pending.has(key)) {
        pending.add(key);
        if (worker) worker.postMessage({ key, cfg, opts });
        else setTimeout(() => { const r = testbed(cfg, opts); results.set(key, r); pending.delete(key); viz && viz.render(); }, 0);
    }
    return null;
}
function comparison(s) {
    const p = PRESETS[s.preset], ls = lines(s);
    const runs = ls.map(l => lineResult(l.cfg, l.mine ? s.mean : p.mean));
    const done = runs.every(Boolean);
    let win = null, close = [];
    if (done) {
        const better = METRICS[s.metric].better === 'high';
        const order = runs.map((r, i) => i).sort((a, b) => (score(runs[b].summary, s.metric) - score(runs[a].summary, s.metric)) * (better ? 1 : -1));
        win = order[0];
        // run-to-run noise (five seeds, 2,000 tasks): about ±0.02 reward, ±1.5 points best-arm, ±8 regret
        const tol = { reward: 0.03, best: 2, regret: 8 }[s.metric];
        close = order.slice(1).filter(i => Math.abs(score(runs[i].summary, s.metric) - score(runs[win].summary, s.metric)) <= tol);
    }
    return { preset: p, lines: ls, runs, done, win, close };
}
// warm the presets' lines while the page is open (one at a time in the worker)
function warm() { PRESET_ORDER.forEach(k => PRESETS[k].lines.forEach(cfg => lineResult(cfg, PRESETS[k].mean))); }

// ---- the arms ----

let ageo = null;
function renderArms(el, s, d) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0 || !ageo || viz.state.mode !== 'you') return;
            const b = canvas.getBoundingClientRect();
            const a = ageo.hit ? ageo.hit(e.clientX - b.left, e.clientY - b.top) : Math.floor((e.clientX - b.left - ageo.l) / ageo.cw);
            if (a < 0 || a >= K || viz.state.pulls.length >= MAX_PULLS) return;
            viz.set({ pulls: [...viz.state.pulls, a] });
        });
    }
    canvas.style.cursor = s.mode === 'you' && !readonly() ? 'pointer' : 'default';
    el.classList.toggle('bd-slots-look', s.look === 'slots');
    if (s.look === 'slots') return renderSlots(el, canvas, s, d);
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const M = mono(), fs = Math.max(10, Math.min(13, W / 60));
    const q = d.q, Q = d.Q, N = d.N, agent = d.mode === 'agent', next = agent ? d.next : null;
    const ucb = agent && d.cfg.method === 'ucb', ts = agent && d.cfg.method === 'ts';
    const bonus = ucb ? N.map(n => ucbBonus(d.cfg.c, d.k, n)) : null;
    // the value axis: the arms' spread, the estimates, and the bonuses (capped)
    // (with the true values hidden the axis must not give them away: it spans the arms' prior range instead)
    let lo = s.truth ? Math.min(...q) - 2.2 : s.mean - 3.5, hi = s.truth ? Math.max(...q) + 2.2 : s.mean + 4.5;
    for (let a = 0; a < K; a++) { if (N[a] || Q[a]) { lo = Math.min(lo, Q[a] - 0.3); hi = Math.max(hi, Q[a] + 0.3); } }
    if (ts) for (let a = 0; a < K; a++) { lo = Math.min(lo, Q[a] - 2.5 * posteriorSd(N[a])); hi = Math.max(hi, Q[a] + 2.5 * posteriorSd(N[a])); }
    if (ucb) for (let a = 0; a < K; a++) if (bonus[a] !== Infinity) hi = Math.max(hi, Math.min(Q[a] + bonus[a], Math.max(...q) + 5));
    lo = Math.floor(Math.min(lo, 0)); hi = Math.ceil(Math.max(hi, 0.5));
    const l = 34, r = 8, t = 8, b = 2.6 * fs, cw = (W - l - r) / K, Y = v => t + (H - t - b) * (1 - (v - lo) / (hi - lo));
    ageo = { l, cw, hit: null };
    // grid
    ctx.font = `${fs * 0.85}px ${M}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const stepv = hi - lo > 12 ? 2 : 1;
    for (let v = lo; v <= hi; v += stepv) {
        ctx.strokeStyle = col(v === 0 ? 'axis' : 'grid', v === 0 ? 0.8 : 1); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(l, Math.round(Y(v)) + 0.5); ctx.lineTo(W - r, Math.round(Y(v)) + 0.5); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.fillText(String(v).replace('-', '−'), l - 5, Y(v));
    }
    const greedyArm = (() => { const top = Math.max(...Q); return Q.filter(v => v === top).length === 1 ? Q.indexOf(top) : -1; })();
    for (let a = 0; a < K; a++) {
        const x0 = l + a * cw, cx = x0 + cw / 2, bw = cw * 0.42;
        if (d.last && d.last.a === a) { ctx.fillStyle = col('gold', 0.12); ctx.fillRect(x0 + 1, t, cw - 2, H - t - b); }
        if (s.next && next && next.a === a) { ctx.strokeStyle = col('ink', 0.5); ctx.setLineDash([3, 3]); ctx.strokeRect(x0 + 1.5, t + 0.5, cw - 3, H - t - b - 1); ctx.setLineDash([]); }
        // the reward distribution N(q*, 1), a faint violin, and q* itself
        if (s.truth) {
            ctx.fillStyle = col('green', 0.1); ctx.beginPath();
            for (let i = 0; i <= 40; i++) { const v = q[a] - 3 + 6 * i / 40, w = Math.exp(-0.5 * (v - q[a]) ** 2) * cw * 0.45; (i ? ctx.lineTo : ctx.moveTo).call(ctx, cx - w, Y(v)); }
            for (let i = 40; i >= 0; i--) { const v = q[a] - 3 + 6 * i / 40, w = Math.exp(-0.5 * (v - q[a]) ** 2) * cw * 0.45; ctx.lineTo(cx + w, Y(v)); }
            ctx.closePath(); ctx.fill();
        }
        // the estimate, a bar from 0
        if (N[a] || Q[a]) {
            const y0 = Y(0), y1 = Y(Q[a]);
            ctx.fillStyle = a === greedyArm ? col('blue', 0.85) : col('blue', 0.45);
            ctx.fillRect(cx - bw / 2, Math.min(y0, y1), bw, Math.max(1.5, Math.abs(y1 - y0)));
        }
        // UCB: the bonus on top of the estimate, dashed; untried arms are infinite
        if (ucb) {
            const top = bonus[a] === Infinity ? hi : Math.min(hi, Q[a] + bonus[a]);
            ctx.strokeStyle = col('purple'); ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
            ctx.strokeRect(cx - bw / 2, Y(top), bw, Y(Q[a]) - Y(top)); ctx.setLineDash([]);
            ctx.fillStyle = col('purple'); ctx.font = `bold ${fs * 0.85}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText(bonus[a] === Infinity ? '∞' : f2(Q[a] + bonus[a]), cx, Math.max(t + fs, Y(top) - 2));
        }
        // Thompson: the posterior N(mean, 1/(1 + n)) beside the bar, and this pull's draw
        if (ts) {
            const sd = posteriorSd(N[a]), peak = Math.sqrt(posteriorSd(Math.min(...N)) / sd);   // width ∝ density, compressed so a wide prior still shows
            ctx.fillStyle = col('gold', 0.35); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1.2; ctx.beginPath();
            const half = cw * 0.46;
            for (let i = 0; i <= 60; i++) { const v = Q[a] - 3.2 * sd + 6.4 * sd * i / 60, w = Math.exp(-0.5 * ((v - Q[a]) / sd) ** 2) * half * Math.min(1, 0.45 * peak); (i ? ctx.lineTo : ctx.moveTo).call(ctx, cx + w, Y(v)); }
            ctx.lineTo(cx, Y(Q[a] - 3.2 * sd)); ctx.lineTo(cx, Y(Q[a] + 3.2 * sd)); ctx.closePath(); ctx.fill(); ctx.stroke();
            if (s.next && next) {
                const v = next.score[a], win = next.a === a;
                ctx.fillStyle = win ? col('ink') : col('gold-strong'); ctx.beginPath(); ctx.arc(cx, Y(v), win ? 4.5 : 3, 0, 2 * Math.PI); ctx.fill();
                if (win) { ctx.font = `bold ${fs * 0.85}px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(f2(v), cx + 7, Y(v)); }
            }
        }
        // q* as a line across the column
        if (s.truth) {
            ctx.strokeStyle = col('green'); ctx.lineWidth = 2.5;
            ctx.beginPath(); ctx.moveTo(x0 + cw * 0.12, Y(q[a])); ctx.lineTo(x0 + cw * 0.88, Y(q[a])); ctx.stroke();
        }
        // the last reward
        if (d.last && d.last.a === a) {
            ctx.fillStyle = col('red'); ctx.strokeStyle = col('surface'); ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(cx - bw / 2 - 5, Y(d.last.R), 4, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        }
        // labels: arm, pulls, estimate
        ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = col('ink');
        ctx.font = `bold ${fs}px ${M}`; ctx.fillText(String(a), cx, H - b + 3);
        ctx.font = `${fs * 0.8}px ${M}`; ctx.fillStyle = col('muted');
        ctx.fillText(N[a] ? `n=${N[a]}` : 'n=0', cx, H - b + 3 + fs * 1.15);
    }
    const cap = el.querySelector('figcaption');
    const key = '<span class="bd-key bd-key-q"></span>true value q* · <span class="bd-key bd-key-Q"></span>estimate Q'
        + (ucb ? ' · <span class="bd-key bd-key-u"></span>Q + bonus' : '') + (ts ? ' · <span class="bd-key bd-key-p"></span>posterior, <span class="bd-dot"></span>its draw (<span class="bd-dot bd-dot-k"></span>highest)' : '')
        + ' · <span class="bd-dot bd-dot-r"></span>last reward';
    cap.innerHTML = key + (s.truth ? '' : ' <span class="bd-muted">(true values hidden)</span>');
}

// ---- the slot machines: the same arms, seen only through their payouts ----

const spin = { k: -1, arm: -1, t0: 0, key: '' };
const SPIN_MS = 650;
function renderSlots(el, canvas, s, d) {
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const M = mono(), now = performance.now();
    // a new single pull spins that machine's reels (each copy animates for itself; the state only says who was pulled)
    const key = `${s.mode}|${s.arms}|${s.seed}|${s.mean}|${JSON.stringify(d.cfg)}`;
    if (key === spin.key && d.k === spin.k + 1 && d.last) { spin.arm = d.last.a; spin.t0 = now; }
    else if (key !== spin.key || d.k !== spin.k) spin.arm = -1;
    spin.k = d.k; spin.key = key;
    const p = spin.arm >= 0 ? (now - spin.t0) / SPIN_MS : 1;
    if (p < 1) requestAnimationFrame(() => viz.render());
    // two rows of five machines
    const cols = W < 420 ? 2 : 5, rows = Math.ceil(K / cols), pad = Math.max(6, W * 0.012), top = Math.max(18, H * 0.07);
    const mw = (W - pad * (cols + 1)) / cols, mh = (H - top - pad * (rows + 1)) / rows;
    ageo = { hit: (x, y) => { const c = Math.floor((x - pad / 2) / (mw + pad)), r = Math.floor((y - top - pad / 2) / (mh + pad)); const a = r * cols + c; return c >= 0 && c < cols && r >= 0 && a < K ? a : -1; } };
    const total = d.mode === 'agent' ? d.total : d.man.total;
    ctx.font = `bold ${Math.max(11, Math.min(16, W / 45))}px ${M}`; ctx.textBaseline = 'middle';
    ctx.fillStyle = col('ink'); ctx.textAlign = 'left';
    ctx.fillText(`Winnings ${f2(p < 1 ? total - d.last.R : total)}`, pad, top / 2 + 2);
    ctx.textAlign = 'right'; ctx.fillStyle = col('muted');
    ctx.fillText(`${d.k} pull${d.k === 1 ? '' : 's'}${d.k ? ', average ' + f2((p < 1 ? total - d.last.R : total) / d.k) : ''}`, W - pad, top / 2 + 2);
    const fs = Math.max(9, Math.min(15, mw / 7));
    for (let a = 0; a < K; a++) {
        const x = pad + (a % cols) * (mw + pad), y = top + pad + Math.floor(a / cols) * (mh + pad);
        const spinning = a === spin.arm && p < 1, lastHere = d.last && d.last.a === a;
        const bw = mw * 0.8, lever = mw - bw;   // the cabinet, and room for its lever on the right
        // lever: down while spinning
        const pivotY = y + mh * 0.42, ang = spinning ? Math.sin(Math.PI * Math.min(1, p * 2)) * 1.1 : 0;
        const lx = x + bw + lever * 0.45, ly = pivotY - mh * 0.3 * Math.cos(ang), lx2 = lx + mh * 0.3 * Math.sin(ang) * 0.3;
        ctx.strokeStyle = col('ink-soft'); ctx.lineWidth = Math.max(2, lever * 0.12);
        ctx.beginPath(); ctx.moveTo(x + bw, pivotY); ctx.lineTo(lx, pivotY); ctx.lineTo(lx2, spinning ? pivotY + mh * 0.3 * Math.sin(ang) * 0.9 : ly); ctx.stroke();
        ctx.fillStyle = col('red'); ctx.beginPath(); ctx.arc(lx2, spinning ? pivotY + mh * 0.3 * Math.sin(ang) * 0.9 : ly, Math.max(3, lever * 0.28), 0, 2 * Math.PI); ctx.fill();
        // cabinet
        ctx.fillStyle = col(lastHere ? 'gold' : 'navy', lastHere ? 0.9 : 0.85);
        ctx.beginPath(); ctx.roundRect(x, y, bw, mh, Math.min(10, bw * 0.08)); ctx.fill();
        ctx.fillStyle = col('surface'); ctx.font = `bold ${fs}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`ARM ${a}`, x + bw / 2, y + mh * 0.11);
        // the window: the last payout of this machine, or spinning digits
        const wx = x + bw * 0.1, wy = y + mh * 0.22, ww = bw * 0.8, wh = mh * 0.34;
        ctx.fillStyle = col('surface'); ctx.beginPath(); ctx.roundRect(wx, wy, ww, wh, 4); ctx.fill();
        ctx.strokeStyle = col('ink', 0.4); ctx.lineWidth = 1; ctx.stroke();
        let txt = '—', colr = col('muted');
        const lastR = d.mode === 'agent' ? lastPayout(d, a) : lastManual(s, d, a);
        if (spinning) { const r = Math.floor(now / 55) % 7; txt = ['7.77', '3.14', '0.42', '9.81', '1.62', '2.71', '6.02'][(r + a) % 7]; colr = col('ink', 0.35); }
        else if (lastR !== null) { txt = (lastR >= 0 ? '+' : '') + f2(lastR); colr = col(lastR >= 0 ? 'green' : 'red'); }
        ctx.fillStyle = colr; ctx.font = `bold ${Math.min(wh * 0.62, fs * 1.6)}px ${M}`;
        ctx.fillText(txt, wx + ww / 2, wy + wh / 2 + 1);
        // what the player has seen of this machine
        ctx.fillStyle = col('surface'); ctx.font = `${fs * 0.85}px ${M}`;
        // (while the reels spin, the counts are still those from before this pull)
        const n = d.N[a] - (spinning ? 1 : 0), avg = spinning ? (n ? (d.Q[a] * (n + 1) - d.last.R) / n : 0) : d.Q[a];
        ctx.fillText(`plays ${n}`, x + bw / 2, y + mh * 0.69);
        ctx.fillText(n ? `avg ${f2(avg)}` : 'avg —', x + bw / 2, y + mh * 0.85);
        if (lastHere && !spinning) { ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x - 1.5, y - 1.5, bw + 3, mh + 3, 10); ctx.stroke(); }
    }
    const cap = el.querySelector('figcaption');
    cap.innerHTML = d.mode === 'you'
        ? (readonly() ? 'Ten slot machines. Each pays out around its own hidden average.' : 'Ten slot machines, each paying out around its own hidden average. Tap one to play it. Explore, or stick with the best you have found?')
        : `The agent plays the ten machines (${label(d.cfg)}). Switch to the chart to see what it believes and why.`;
}
const lastPayout = (d, a) => { for (let t = d.k - 1; t >= 0; t--) if (d.ep.act[t] === a) return d.ep.reward[t]; return null; };
const lastManual = (s, d, a) => { for (let t = s.pulls.length - 1; t >= 0; t--) if (s.pulls[t] === a) return d.man.rewards[t]; return null; };

// ---- this run: which arm each pull went to, and the regret so far ----

function renderTrace(el, s, d) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.bd-trace-note');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const M = mono(), agent = d.mode === 'agent', k = d.k;
    const acts = agent ? d.ep.act : s.pulls, best = agent ? d.ep.best : d.man.best;
    const xmax = Math.max(30, [30, 50, 100, 200, 300, 500, 1000].find(v => v >= k) || k);
    const l = 34, r = 8, top = 4, split = Math.round(H * 0.6), bot = 16;
    const X = i => l + (W - l - r) * (i + 0.5) / xmax;
    // the strip: one row per arm
    const rowH = (split - top) / K;
    ctx.font = `${Math.min(10, Math.max(7, rowH * 0.9))}px ${M}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let a = 0; a < K; a++) { ctx.fillStyle = col(a === best && s.truth ? 'green' : 'muted'); ctx.fillText(String(a), l - 5, top + rowH * (a + 0.5)); }
    ctx.strokeStyle = col('grid'); ctx.strokeRect(l + 0.5, top + 0.5, W - l - r - 1, split - top);
    const tw = Math.max(1.2, (W - l - r) / xmax * 0.8);
    for (let i = 0; i < k; i++) {
        const a = acts[i];
        ctx.fillStyle = a === best && s.truth ? col('green', 0.85) : col('blue', 0.6);
        ctx.fillRect(X(i) - tw / 2, top + rowH * a + 1, tw, rowH - 2);
    }
    // the total regret so far
    const reg = [];
    let g = 0;
    if (agent) for (let i = 0; i < k; i++) { g += d.ep.regret[i]; reg.push(g); }
    else { const qs = d.q, bq = Math.max(...qs); for (const a of s.pulls) { g += bq - qs[a]; reg.push(g); } }
    const gmax = Math.max(1, ...reg.slice(-1)) * 1.1, Y = v => H - bot - (H - bot - split - 8) * v / gmax;
    ctx.strokeStyle = col('grid'); ctx.beginPath(); ctx.moveTo(l, H - bot + 0.5); ctx.lineTo(W - r, H - bot + 0.5); ctx.stroke();
    if (s.truth && reg.length) {
        ctx.strokeStyle = col('red'); ctx.lineWidth = 2; ctx.beginPath();
        reg.forEach((v, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, X(i), Y(v))); ctx.stroke();
        ctx.fillStyle = col('red'); ctx.font = `bold 10px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(f2(g), Math.min(X(k - 1) + 4, W - r - 40), Y(g) - 2);
    }
    ctx.fillStyle = col('muted'); ctx.font = `9px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, xmax / 2, xmax]) ctx.fillText(String(v), l + (W - l - r) * v / xmax, H - bot + 3);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('regret', l + 4, split + 10);
    const shareBest = k ? 100 * acts.slice(0, k).filter(a => a === best).length / k : 0;
    note.innerHTML = !k ? (agent ? 'No pulls yet.' : (readonly() ? 'No pulls yet.' : 'Tap an arm to pull it.'))
        : `${k} pull${k === 1 ? '' : 's'}, average reward <b>${f2((agent ? d.total : d.man.total) / k)}</b>`
          + (s.truth ? `, best arm (${best}) ${shareBest.toFixed(0)}% of pulls, total regret <b>${f2(g)}</b>` : '');
}

// ---- this pull, worked out ----

function renderStep(el, s, d) {
    const nm = d.cfg.method;
    if (d.mode === 'you') {
        if (!d.last) { el.innerHTML = `<p class="bd-hint">${readonly() ? 'No pulls yet.' : 'Tap an arm on the plot to pull it. Each estimate is the average of that arm’s rewards.'}</p>`; return; }
        const a = d.last.a, n = d.N[a], old = n > 1 ? (d.Q[a] * n - d.last.R) / (n - 1) : 0;
        el.innerHTML = `<div class="bd-step-head">Pull ${d.k}: arm <b>${a}</b> paid <b>${f2(d.last.R)}</b></div>`
            + `<div class="bd-math">Q(${a}) ← ${f2(old)} + 1/${n} × (${f2(d.last.R)} − ${p2(old)}) = <b>${f2(d.Q[a])}</b></div>`;
        return;
    }
    const k = d.k, parts = [];
    if (d.last) {
        const a = d.last.a, o = (k - 1) * K, oldQ = d.ep.Q[o + a], n = d.ep.N[o + a] + 1;
        const how = nm === 'eps' ? (d.last.explore ? `explored (coin < ε = ${d.cfg.eps})` : `exploited`) : nm === 'ucb' ? 'highest upper bound' : 'highest posterior draw';
        let upd;
        if (nm === 'ts') upd = `mean(${a}) ← (${n} × ${f2(oldQ)} + ${f2(d.last.R)}) / ${n + 1} = <b>${f2(d.Q[a])}</b>, sd ${f2(posteriorSd(n - 1))} → ${f2(posteriorSd(n))}`;
        else {
            const st = nm === 'eps' && d.cfg.alpha ? String(d.cfg.alpha) : `1/${n}`;
            upd = `Q(${a}) ← ${f2(oldQ)} + ${st} × (${f2(d.last.R)} − ${p2(oldQ)}) = <b>${f2(d.Q[a])}</b>`;
        }
        parts.push(`<div class="bd-step-head">Pull ${k}: arm <b>${a}</b> (${how}) paid <b>${f2(d.last.R)}</b></div><div class="bd-math">${upd}</div>`);
    } else parts.push(`<div class="bd-step-head">Before any pulls: every ${nm === 'ts' ? 'posterior is the prior 𝒩(' + d.cfg.prior + ', 1)' : 'estimate is ' + (nm === 'eps' ? d.cfg.q1 : 0)}.</div>`);
    if (d.next) {
        const t = k + 1;
        if (!s.next) parts.push(`<div class="bd-next bd-muted">Pull ${t}: which arm next? (Show next pull to reveal.)</div>`);
        else if (nm === 'eps') {
            const top = Math.max(...d.Q), tied = d.Q.filter(v => v === top).length;
            parts.push(`<div class="bd-next">Pull ${t}: ${d.next.explore ? `the coin says <b>explore</b>, a random arm: <b>${d.next.a}</b>` : `greedy: the highest estimate${tied > 1 ? ` (${tied} tied, one at random)` : ''} is arm <b>${d.next.a}</b> (${f2(d.Q[d.next.a])})`}</div>`);
        } else {
            const sc = d.next.score, order = sc.map((v, i) => i).sort((x, y) => sc[y] - sc[x]).slice(0, 3);
            const rows = order.map(i => nm === 'ucb'
                ? `<tr${i === d.next.a ? ' class="bd-best"' : ''}><td>${i}</td><td>${f2(d.Q[i])}</td><td>${d.N[i] ? `${d.cfg.c}·√(ln ${t} / ${d.N[i]}) = ${f2(sc[i] - d.Q[i])}` : 'untried: ∞'}</td><td><b>${f2(sc[i])}</b></td></tr>`
                : `<tr${i === d.next.a ? ' class="bd-best"' : ''}><td>${i}</td><td>${f2(d.Q[i])}</td><td>${f2(posteriorSd(d.N[i]))}</td><td><b>${f2(sc[i])}</b></td></tr>`).join('');
            const head = nm === 'ucb' ? '<th>arm</th><th>Q</th><th>bonus</th><th>Q + bonus</th>' : '<th>arm</th><th>mean</th><th>sd</th><th>draw</th>';
            parts.push(`<div class="bd-next">Pull ${t}: the top three ${nm === 'ucb' ? 'upper bounds' : 'draws'}; arm <b>${d.next.a}</b> wins.</div>`
                + `<table class="table table-condensed bd-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`);
        }
    }
    el.innerHTML = parts.join('');
}

// ---- the testbed ----

function renderQuestion(el, s) {
    const c = comparison(s), m = METRICS[s.metric];
    let verdict = '';
    if (s.reveal && c.done) {
        const w = c.lines[c.win].label, tie = c.close.map(i => c.lines[i].label);
        verdict = `<div class="bd-verdict">Best by ${m.label.toLowerCase()}: <b>${w}</b>${tie.length ? `, but ${tie.join(' and ')} ${tie.length > 1 ? 'are' : 'is'} within run-to-run noise of it` : ''}.`
            + (s.guess !== null ? (s.guess === c.win || c.close.includes(s.guess) ? ' <span class="bd-right">The guess was right.</span>' : ' <span class="bd-wrong">The guess was wrong.</span>') : '') + '</div>';
    }
    const guess = s.guess === null ? '' : ` Guess: <b>${c.lines[s.guess].label}</b>.`;
    el.innerHTML = `<div class="bd-question"><b>${c.preset.question}</b>${s.reveal ? '' : ` <span class="bd-muted">${readonly() ? '' : 'Tap a line in the table to record the class’s guess.'}${guess}</span>`}</div>`
        + (readonly() ? '' : `<button type="button" class="btn btn-sm ${s.reveal ? 'btn-default' : 'btn-success'} bd-reveal">${s.reveal ? '<i class="fa fa-eye-slash"></i> Hide to ask again' : '<i class="fa fa-eye"></i> Reveal'}</button>`)
        + verdict;
    const btn = el.querySelector('.bd-reveal');
    if (btn) btn.onclick = () => viz.set({ reveal: !viz.state.reveal });
}

function renderCurves(el, s) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const c = comparison(s), M = mono(), metric = s.metric;
    const series = c.runs.map(r => {
        if (!r) return null;
        if (metric === 'regret') { const out = new Float64Array(STEPS); let g = 0; for (let t = 0; t < STEPS; t++) { g += r.regret[t]; out[t] = g; } return out; }
        if (metric === 'best') return r.best.map(v => 100 * v);
        // reward: smoothed over 20 steps so the lines can be told apart
        const out = new Float64Array(STEPS); let acc = 0;
        for (let t = 0; t < STEPS; t++) { acc += r.reward[t]; if (t >= 20) acc -= r.reward[t - 20]; out[t] = acc / Math.min(t + 1, 20); }
        return out;
    });
    const lw = Math.min(170, W * 0.3), l = 40, r = lw, t = 8, b = 20;
    let lo = metric === 'best' ? 0 : Infinity, hi = metric === 'best' ? 100 : -Infinity;
    if (metric !== 'best') series.forEach(v => v && v.forEach(x => { lo = Math.min(lo, x); hi = Math.max(hi, x); }));
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    if (metric === 'regret') lo = 0;
    const span = hi - lo || 1, mag = 10 ** Math.floor(Math.log10(span / 4)), tick = [1, 2, 5, 10].map(f => f * mag).find(v => span / v <= 5);
    lo = Math.floor(lo / tick) * tick; hi = Math.ceil(hi / tick) * tick;
    const X = i => l + (W - l - r) * i / STEPS, Y = v => t + (H - t - b) * (1 - (v - lo) / (hi - lo));
    ctx.font = `10px ${M}`; ctx.lineWidth = 1;
    for (let v = lo; v <= hi + 1e-9; v += tick) {
        ctx.strokeStyle = col('grid'); ctx.beginPath(); ctx.moveTo(l, Math.round(Y(v)) + 0.5); ctx.lineTo(W - r, Math.round(Y(v)) + 0.5); ctx.stroke();
        if (s.reveal || metric === 'best') { ctx.fillStyle = col('muted'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(String(+v.toFixed(3)).replace('-', '−'), l - 4, Y(v)); }
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, 250, 500, 750, 1000]) ctx.fillText(String(v), X(v), H - b + 5);
    if (!s.reveal) {
        ctx.fillStyle = col('muted'); ctx.font = `bold 15px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('?', (l + W - r) / 2, (t + H - b) / 2);
    }
    const ends = [];
    series.forEach((v, i) => {
        const ln = c.lines[i];
        if (!v || !s.reveal) { ends.push({ i, y: null }); return; }
        ctx.strokeStyle = lineColor(ln, i); ctx.lineWidth = i === c.win ? 2.2 : 1.4; ctx.setLineDash(ln.mine ? [5, 3] : []);
        ctx.beginPath();
        for (let k = 0; k < STEPS; k += 2) (k ? ctx.lineTo : ctx.moveTo).call(ctx, X(k + 1), Y(v[k]));
        ctx.stroke(); ctx.setLineDash([]);
        ends.push({ i, y: Y(v[STEPS - 1]) });
    });
    // labels at the right-hand ends, pushed apart so they don't overlap
    const placed = ends.map((e, j) => ({ ...e, ly: e.y === null ? t + 14 * j + 8 : e.y })).sort((a, b2) => a.ly - b2.ly);
    for (let j = 1; j < placed.length; j++) placed[j].ly = Math.max(placed[j].ly, placed[j - 1].ly + 13);
    ctx.font = `bold 10px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    placed.forEach(p => {
        const ln = c.lines[p.i];
        ctx.fillStyle = lineColor(ln, p.i);
        const txt = ln.label + (c.runs[p.i] ? '' : ' …');
        let tx = txt; while (ctx.measureText(tx).width > lw - 8 && tx.length > 4) tx = tx.slice(0, -2);
        ctx.fillText(tx === txt ? txt : tx + '…', W - r + 6, Math.min(H - b, p.ly));
    });
    el.querySelector('.bd-curves-note').textContent = `${METRICS[metric].label}${metric === 'reward' ? ' (20-step average)' : metric === 'regret' ? ' so far' : ''}, averaged over ${TASKS.toLocaleString('en-US')} tasks with q* ~ 𝒩(${PRESETS[s.preset].mean}, 1)${c.done ? '' : '. Computing…'}`;
}

function renderNumbers(el, s) {
    const c = comparison(s);
    const cell = (r, f) => (!r ? '…' : !s.reveal ? '?' : f(r.summary));
    const rows = c.lines.map((ln, i) => {
        const r = c.runs[i], cls = [s.reveal && c.done && i === c.win ? 'bd-best' : '', s.guess === i ? 'bd-guess' : ''].join(' ').trim();
        return `<tr data-line="${i}"${cls ? ` class="${cls}"` : ''}><td><span class="bd-swatch" style="background:${lineColor(ln, i)}"></span>${ln.label}${s.guess === i ? ' <span class="bd-tag">guess</span>' : ''}</td>`
            + `<td>${cell(r, x => x.lastReward.toFixed(2))}</td><td>${cell(r, x => x.lastBest.toFixed(1) + '%')}</td><td>${cell(r, x => x.regret.toFixed(0))}</td></tr>`;
    }).join('');
    el.innerHTML = `<table class="table table-condensed bd-table bd-numbers"><thead><tr><th>Method</th><th title="average reward over the last 100 pulls">reward</th><th title="share of tasks pulling the best arm, last 100 pulls">% best</th><th title="total regret over 1,000 pulls">regret</th></tr></thead><tbody>${rows}</tbody></table>`
        + `<div class="bd-muted bd-small">Reward and % best over pulls 901–1,000; regret summed over all 1,000. The Reading's numbers use numpy's generator, these this page's; they agree to within the run-to-run noise.</div>`;
    if (!readonly()) el.querySelectorAll('tr[data-line]').forEach(tr => {
        tr.onclick = () => { const i = +tr.dataset.line; viz.set({ guess: viz.state.guess === i ? null : i }); };
    });
}

function renderBadge(el, s, d) {
    if (d.mode === 'you') { el.textContent = `You pull · ${d.k} pull${d.k === 1 ? '' : 's'}`; return; }
    el.textContent = `${label(d.cfg)} · pull ${d.k} of ${STEPS}`;
}

// ---- the page ----

const isEps = st => st.method === 'eps';
viz = defineViz({
    id: 'bandits',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { speed: 7 },
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'world', 'settings'], testbed: ['compare', 'question', 'curves', 'numbers'] },
    views: {
        badge: { el: '#bd-badge', render: renderBadge },
        arms: { el: '#bd-arms', figure: true, render: renderArms },
        look: { el: '#bd-look', controls: [[{ type: 'segmented', key: 'look', options: [{ value: 'slots', label: 'Slot machines', icon: 'fa-dice' }, { value: 'chart', label: 'Chart', icon: 'fa-chart-bar' }],
                    patch: v => (v === 'slots' ? { look: v, mode: 'you', truth: false } : { look: v, truth: true }) }]] },
        play: {
            el: '#bd-play',
            controls: [[{ type: 'playback', key: 'frame', count: () => frames().length, doneLabel: `all ${STEPS.toLocaleString('en-US')} pulls`, hidden: st => st.mode === 'you' },
                        { type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1, hidden: st => st.mode === 'you' },
                        { type: 'toggle', key: 'next', label: 'Show next pull', hidden: st => st.mode === 'you' },
                        { type: 'button', label: 'Undo', icon: 'fa-undo', hidden: st => st.mode !== 'you', disabled: st => !st.pulls.length, onClick: v => v.set({ pulls: v.state.pulls.slice(0, -1) }) },
                        { type: 'button', label: 'Clear', icon: 'fa-trash', hidden: st => st.mode !== 'you', disabled: st => !st.pulls.length, onClick: v => v.set({ pulls: [] }) }]],
        },
        trace: { el: '#bd-trace', render: renderTrace },
        step: { el: '#bd-step', render: renderStep },
        question: { el: '#bd-question', render: renderQuestion },
        curves: { el: '#bd-curves', render: renderCurves },
        numbers: { el: '#bd-numbers', render: renderNumbers },
        world: {
            el: '#bd-world',
            controls: [
                { part: 'mode', controls: [{ type: 'segmented', key: 'mode', label: 'Who pulls', options: [{ value: 'agent', label: 'The agent' }, { value: 'you', label: 'You' }] },
                                           { type: 'toggle', key: 'truth', label: 'Show true values' }] },
                { part: 'arms-set', controls: [
                    { type: 'select', key: 'arms', label: 'Arms', options: [{ value: 'reading', label: 'The Reading’s ten (rng 18)' }, { value: 'random', label: 'Random 𝒩(0, 1)' }], patch: v => ({ arms: v, pulls: [] }) },
                    { type: 'segmented', key: 'mean', label: 'Shift', options: [{ value: 0, label: '+0' }, { value: 4, label: '+4' }], patch: v => ({ mean: v, pulls: [] }) },
                    { type: 'button', label: 'New luck', icon: 'fa-random', title: 'Other random draws (and other arms, if random)', onClick: v => v.set({ seed: v.state.seed + 1, pulls: [] }) }] },
            ],
        },
        settings: {
            el: '#bd-settings',
            subs: ['eps', 'q1', 'alpha', 'c', 'prior'],
            controls: [
                { part: 'method', controls: [{ type: 'segmented', key: 'method', label: 'Agent', options: Object.keys(METHODS).map(k => ({ value: k, label: METHODS[k].label })) }] },
                { part: 'knobs', controls: [
                    { type: 'slider', key: 'eps', sub: 'eps', label: 'ε', min: 0, max: 0.5, step: 0.01, format: v => v.toFixed(2), hidden: st => !isEps(st) },
                    { type: 'slider', key: 'q1', sub: 'q1', label: 'Start Q₁', min: 0, max: 10, step: 0.5, format: v => v.toFixed(1), hidden: st => !isEps(st) },
                    { type: 'slider', key: 'alpha', sub: 'alpha', label: 'Step α', min: 0, max: 0.5, step: 0.01, format: v => (v ? v.toFixed(2) : '1/n'), hidden: st => !isEps(st) },
                    { type: 'slider', key: 'c', sub: 'c', label: 'UCB c', min: 0, max: 4, step: 0.05, format: v => v.toFixed(2), hidden: st => st.method !== 'ucb' },
                    { type: 'slider', key: 'prior', sub: 'prior', label: 'Prior mean', min: -2, max: 6, step: 0.5, format: v => v.toFixed(1), hidden: st => st.method !== 'ts' }] },
            ],
        },
        compare: {
            el: '#bd-compare',
            controls: [
                { part: 'preset', controls: [{ type: 'select', key: 'preset', label: 'Question', options: PRESET_ORDER.map(k => ({ value: k, label: PRESETS[k].label })),
                    patch: v => ({ preset: v, metric: PRESETS[v].metric, mean: PRESETS[v].mean, guess: null, pulls: [] }) }] },
                { part: 'metric', controls: [{ type: 'segmented', key: 'metric', label: 'Judge by', options: Object.keys(METRICS).map(k => ({ value: k, label: METRICS[k].short })) },
                                             { type: 'toggle', key: 'mine', label: 'Add my agent', patch: v => ({ mine: v, guess: null }) },
                                             { type: 'toggle', key: 'reveal', label: 'Show results' }] },
            ],
        },
    },
});
warm();
