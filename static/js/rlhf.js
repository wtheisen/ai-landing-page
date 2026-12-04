/**
 * RLHF visualizer, on the viz runtime (see VIZ_RUNTIME.md). The model and the state are in rlhf-model.js.
 *
 * Parts: badge, stages (SFT → reward model → RL; click one), policy (the responses: the SFT policy, the current one,
 * the reward model's score and the true quality; click a row), prefs (the labelers' comparisons and the reward
 * model's accuracy), curves (reward, true quality and KL by RL step; click a step), play, settings, math (Math tab).
 * Group controls = play + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { SCENARIOS, SCENARIO_ORDER, PAIR_OPTIONS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState,
         normalizeState, derive, describe, frameCount, frameOfStage, sigmoid, ETA } from './rlhf-model.js';

const col = (name, a) => window.EAIColor(name, a);
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sgn = v => (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
const pct = v => `${(100 * v).toFixed(0)}%`;
const STAGE_INFO = {
    sft: { n: 1, label: 'SFT', icon: 'fa-graduation-cap', say: 'The supervised model: trained on demonstrations, it gives a spread of responses, good and bad.' },
    rm: { n: 2, label: 'Reward model', icon: 'fa-balance-scale', say: 'Labelers compare pairs of its responses; a reward model learns to score responses the way they choose.' },
    rl: { n: 3, label: 'RL', icon: 'fa-line-chart', say: 'The policy is tuned to raise the reward model\'s score, with a KL penalty for moving away from the SFT model.' },
};

// ---- the stages ----

function renderStages(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-stage]'); if (!b || readonly()) return;
            viz.set({ frame: frameOfStage(viz.state, b.dataset.stage) });
        });
    }
    el.innerHTML = '<div class="rh-stages">' + ['sft', 'rm', 'rl'].map((k, i) => {
        const S = STAGE_INFO[k], on = d.stage === k, done = ['sft', 'rm', 'rl'].indexOf(d.stage) > i;
        return (i ? '<i class="fa fa-long-arrow-right rh-arrow" aria-hidden="true"></i>' : '')
            + `<button type="button" class="rh-stage rh-stage-${k}${on ? ' active' : ''}${done ? ' done' : ''}" data-stage="${k}" aria-pressed="${on}">`
            + `<i class="fa ${S.icon}"></i> ${S.n}. ${S.label}</button>`;
    }).join('') + `</div><p class="rh-stage-say">${esc(STAGE_INFO[d.stage].say)} <span class="rh-prompt">Prompt: &ldquo;${esc(d.sc.prompt)}&rdquo;</span></p>`;
}

// ---- the responses ----

function renderPolicy(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const row = e.target.closest('[data-pick]'); if (!row || readonly()) return;
            const i = +row.dataset.pick;
            viz.set({ pick: viz.state.pick === i ? null : i });
        });
    }
    const maxP = Math.max(...d.pi, ...d.ref), rmax = Math.max(...d.r.map(Math.abs), 0.01), qmax = Math.max(...d.q.map(Math.abs));
    const bar = (v, m, c) => `<span class="rh-sbar"><span class="rh-sbar-zero"></span><span class="rh-sbar-fill" style="${v >= 0 ? 'left:50%' : `right:50%`};width:${50 * Math.abs(v) / m}%;background:${c}"></span></span>`;
    const rows = d.sc.responses.map((resp, i) => {
        const up = d.pi[i] - d.ref[i];
        return `<tr data-pick="${i}" class="${s.pick === i ? 'rh-picked' : ''}" title="${readonly() ? '' : 'Click to pick out'}">`
            + `<td class="rh-resp">${esc(resp.text)}${resp.bias ? ' <span class="rh-flag" title="Looks better to labelers than it is">looks good</span>' : ''}</td>`
            + `<td class="rh-prob"><span class="rh-pbar"><span class="rh-pbar-ref" style="width:${100 * d.ref[i] / maxP}%"></span><span class="rh-pbar-now" style="width:${100 * d.pi[i] / maxP}%"></span></span>`
            + `<span class="rh-num">${pct(d.pi[i])}${d.stage === 'rl' && Math.abs(up) >= 0.005 ? ` <span class="${up > 0 ? 'rh-up' : 'rh-down'}">${up > 0 ? '▲' : '▼'}</span>` : ''}</span></td>`
            + `<td class="rh-score">${d.rmShown ? bar(d.r[i], rmax, col('purple')) + `<span class="rh-num">${sgn(d.r[i])}</span>` : '<span class="rh-muted">—</span>'}</td>`
            + `<td class="rh-score">${bar(d.q[i], qmax, col(d.q[i] >= 0 ? 'green' : 'red'))}<span class="rh-num">${sgn(d.q[i])}</span></td></tr>`;
    }).join('');
    el.innerHTML = `<table class="table table-condensed rh-table"><thead><tr><th>Response</th><th>Chance the model gives it<br><span class="rh-th-sub">outline: SFT · filled: now</span></th>`
        + `<th>Reward model score</th><th>True quality<br><span class="rh-th-sub">known only to the simulation</span></th></tr></thead><tbody>${rows}</tbody>`
        + `<tfoot><tr><td>Average, under the current policy</td><td></td><td class="rh-num">${d.rmShown ? sgn(d.now.proxy) : '—'}</td><td class="rh-num">${sgn(d.now.truth)}</td></tr></tfoot></table>`;
}

// ---- the labelers' comparisons ----

function renderPrefs(el, s, d) {
    if (d.stage === 'sft') { el.innerHTML = '<p class="rh-hint">Step 2 collects the labelers&rsquo; comparisons and trains the reward model on them.</p>'; return; }
    const names = d.sc.responses.map(r => r.text), K = names.length;
    const shown = d.pairs.slice(0, 6).map(p => `<li><b>${esc(names[p.win])}</b> <span class="rh-muted">preferred to</span> ${esc(names[p.lose])}</li>`).join('');
    // win rate of each response in the comparisons it took part in
    const w = new Array(K).fill(0), n = new Array(K).fill(0);
    for (const p of d.pairs) { w[p.win]++; n[p.win]++; n[p.lose]++; }
    const picked = s.pick;
    let pickLine = '';
    if (picked !== null) {
        const best = d.q.indexOf(Math.max(...d.q));
        const h = d.sc.responses.map(r => r.q + r.bias);
        pickLine = picked === best ? '' : `<p class="rh-pick-line">Labelers prefer <b>${esc(names[picked])}</b> to <b>${esc(names[best])}</b> ${pct(sigmoid(h[picked] - h[best]))} of the time; `
            + `the reward model says ${pct(sigmoid(d.r[picked] - d.r[best]))}.</p>`;
    }
    el.innerHTML = `<p class="rh-prefs-head">${s.pairs} comparisons, the first few:</p><ul class="rh-pairs">${shown}</ul>`
        + `<table class="table table-condensed rh-wins"><tbody>${names.map((nm, i) => `<tr${picked === i ? ' class="rh-picked"' : ''}><td>${esc(nm)}</td><td class="rh-num">won ${w[i]} of ${n[i]}</td></tr>`).join('')}</tbody></table>`
        + pickLine
        + `<p class="rh-acc">On 2,000 fresh comparisons the reward model agrees with the labelers <b>${pct(d.acc.labelers)}</b> of the time, `
        + `and ranks by true quality <b>${pct(d.acc.truth)}</b> of the time.</p>`;
}

// ---- training curves ----

let cgeo = null;
function renderCurves(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), note = el.querySelector('.rh-curve-note');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || !cgeo || e.button !== 0) return;
            const b = canvas.getBoundingClientRect(), t = Math.round((e.clientX - b.left - cgeo.l) / cgeo.w * cgeo.T);
            const st = viz.state, f = Math.max(0, Math.min(st.steps, t)) + 1;
            viz.set({ frame: f >= frameCount(st) - 1 ? null : f });
        });
    }
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    const T = s.steps, M = mono(), l = 34, r = 38, t = 10, bt = 20, c = d.curve;
    const vals = c.flatMap(x => [x.proxy, x.truth]);
    const lo = Math.floor(Math.min(0, ...vals) * 2) / 2, hi = Math.ceil(Math.max(...vals) * 2) / 2;
    const kmax = Math.max(0.5, Math.ceil(Math.max(...c.map(x => x.kl)) * 2) / 2);
    const X = i => l + (W - l - r) * i / T, Y = v => t + (H - t - bt) * (1 - (v - lo) / (hi - lo || 1)), YK = v => t + (H - t - bt) * (1 - v / kmax);
    ctx.font = `10px ${M}`; ctx.lineWidth = 1;
    const ticks = hi - lo > 2 ? 1 : 0.5;
    for (let v = lo; v <= hi + 1e-9; v += ticks) {
        ctx.strokeStyle = col(Math.abs(v) < 1e-9 ? 'axis' : 'grid', Math.abs(v) < 1e-9 ? 0.6 : 1); ctx.beginPath(); ctx.moveTo(l, Math.round(Y(v)) + 0.5); ctx.lineTo(W - r, Math.round(Y(v)) + 0.5); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(Math.abs(v) < 1e-9 ? '0' : (v < 0 ? '−' : '') + +Math.abs(v).toFixed(1), l - 4, Y(v));
    }
    ctx.fillStyle = col('gold-strong'); ctx.textAlign = 'left';
    for (const v of [0, kmax]) ctx.fillText(`${v}`, W - r + 4, YK(v));
    ctx.fillText('KL', W - r + 4, YK(kmax / 2));
    ctx.fillStyle = col('muted'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const i of [0, Math.round(T / 2), T]) ctx.fillText(String(i), X(i), H - bt + 5);
    const inRL = d.stage === 'rl', upto = inRL ? d.step : 0;
    const line = (f, y, cc, dash) => {
        for (const [a, b, alpha] of [[0, T, 0.25], [0, upto, 1]]) {
            if (b <= a) continue;
            ctx.strokeStyle = col(cc, alpha); ctx.lineWidth = 2; ctx.setLineDash(dash); ctx.beginPath();
            for (let i = a; i <= b; i++) (i === a ? ctx.moveTo(X(i), y(f(c[i]))) : ctx.lineTo(X(i), y(f(c[i]))));
            ctx.stroke(); ctx.setLineDash([]);
        }
    };
    line(x => x.kl, YK, 'gold-strong', [4, 3]);
    line(x => x.truth, Y, 'green', []);
    line(x => x.proxy, Y, 'purple', []);
    const peak = c.reduce((b, x, i) => (x.truth > c[b].truth ? i : b), 0);
    if (inRL && d.step >= peak && peak > 0 && peak < T && c[T].truth < c[peak].truth - 0.05) {     // mark where true quality peaked, once passed
        ctx.fillStyle = col('green'); ctx.beginPath(); ctx.arc(X(peak), Y(c[peak].truth), 3.5, 0, 2 * Math.PI); ctx.fill();
    }
    const cx = X(upto);
    ctx.strokeStyle = col('ink', 0.5); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, t); ctx.lineTo(Math.round(cx) + 0.5, H - bt); ctx.stroke(); ctx.setLineDash([]);
    cgeo = { l, w: W - l - r, T };
    const now = d.now;
    let msg = `RL step ${upto}: <span class="rh-key" style="background:${col('purple')}"></span>reward model ${sgn(now.proxy)} · `
        + `<span class="rh-key" style="background:${col('green')}"></span>true quality ${sgn(now.truth)} · `
        + `<span class="rh-key rh-key-dash" style="border-color:${col('gold-strong')}"></span>KL ${now.kl.toFixed(2)}.`;
    if (inRL && d.step >= peak && peak > 0 && peak < T && c[T].truth < c[peak].truth - 0.05) msg += ` True quality peaks at step ${peak} (dot) and then falls while the reward model&rsquo;s score keeps rising.`;
    note.innerHTML = msg + (readonly() ? '' : ' Click a step.');
}

// ---- math ----

function renderMath(el, s, d) {
    const sig = `${s.scenario}|${s.beta}|${s.pairs}|${s.seed}|${d.step}|${d.stage}`;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    const star = d.star, names = d.sc.responses.map(r => r.text);
    const top = star.indexOf(Math.max(...star));
    el.innerHTML = `
        <h4><i class="fa fa-superscript"></i> Reward model (Bradley&ndash;Terry)</h4>
        <div class="math-formula-display"><code>P(y<sub>w</sub> &succ; y<sub>l</sub>) = &sigma;(r(y<sub>w</sub>) &minus; r(y<sub>l</sub>)),&nbsp;&nbsp; L = &minus;&Sigma; log &sigma;(r(y<sub>w</sub>) &minus; r(y<sub>l</sub>))</code></div>
        <p class="formula-desc">Fitted to the ${s.pairs} comparisons (plus a small penalty on large scores). Only differences in r mean anything, so the scores are shifted to average 0 under the SFT model.</p>
        <h4>RL objective</h4>
        <div class="math-formula-display"><code>J(&pi;) = E<sub>y~&pi;</sub>[ r(y) ] &minus; &beta; KL(&pi; &Vert; &pi;<sub>ref</sub>),&nbsp;&nbsp; KL(&pi; &Vert; &pi;<sub>ref</sub>) = &Sigma; &pi;(y) log(&pi;(y) / &pi;<sub>ref</sub>(y))</code></div>
        <p class="formula-desc">Each step here: logit(y) += ${ETA} &times; (r(y) &minus; &beta; log(&pi;(y)/&pi;<sub>ref</sub>(y))). PPO estimates the same objective from sampled responses, with a clipped step.</p>
        <h4>Where it ends up</h4>
        <div class="math-formula-display"><code>&pi;*(y) &prop; &pi;<sub>ref</sub>(y) &middot; exp(r(y) / &beta;)</code></div>
        <p class="formula-desc">With &beta; = ${s.beta}, a reward 1 higher multiplies a response&rsquo;s odds by e<sup>1/&beta;</sup> = ${Math.exp(1 / s.beta) > 1e4 ? Math.exp(1 / s.beta).toExponential(1) : Math.exp(1 / s.beta).toFixed(1)}.
        Here &pi;* gives &ldquo;${esc(names[top])}&rdquo; ${pct(star[top])}${d.sc.responses[top].bias ? ', the response that only <em>looks</em> good: the reward model&rsquo;s error is what gets optimized' : ''}.</p>`;
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

defineViz({
    id: 'rlhf',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { speed: 7 },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'settings'] },
    views: {
        badge: { el: '#rh-badge', render: renderBadge },
        stages: { el: '#rh-stages', render: renderStages },
        policy: { el: '#rh-policy', render: renderPolicy },
        prefs: { el: '#rh-prefs', render: renderPrefs },
        curves: { el: '#rh-curves', render: renderCurves },
        play: {
            el: '#rh-play',
            controls: [[{ type: 'playback', key: 'frame', count: st => frameCount(st), doneLabel: 'done' },
                        { type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1 }]],
        },
        settings: {
            el: '#rh-settings',
            controls: [
                [{ type: 'segmented', key: 'scenario', label: 'Prompt', options: SCENARIO_ORDER.map(k => ({ value: k, label: SCENARIOS[k].label })), patch: v => ({ scenario: v, pick: null }) },
                 { type: 'slider', key: 'beta', label: 'KL penalty β', min: 0.01, max: 2, step: 0.01, format: v => v.toFixed(2) }],
                [{ type: 'segmented', key: 'pairs', label: 'Comparisons', options: PAIR_OPTIONS.map(n => ({ value: n, label: String(n) })) },
                 { type: 'slider', key: 'steps', label: 'RL steps', min: 5, max: 60, step: 1 }],
                [{ type: 'button', label: 'New labelers', icon: 'fa-random', title: 'Collect a new set of comparisons', onClick: viz => viz.set({ seed: viz.state.seed + 1 }) }],
            ],
        },
        math: { el: '#rh-math', render: renderMath },
    },
});
