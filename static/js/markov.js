/**
 * Markov chains and hidden Markov models, on the shared runtime (static/js/lib/viz-runtime.js). The models, the
 * seeded sample, Viterbi and the state are in markov-model.js. Parts: badge, diagram, settings, play (group
 * controls = settings + play), sequence, metrics, trellis. Playback is local to the copy that runs it; the step
 * travels through the state, so a mirror follows.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { MODELS, MODES, MIN_LEN, MAX_LEN, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState,
         derive, setTransition } from './markov-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const STATE_CLASS = [1, 4, 3, 2], EMIT_CLASS = [9, 0, 2, 5, 6];
const stateCol = (j, a) => col('class-' + STATE_CLASS[j % STATE_CLASS.length], a);
const emitCol = (k, a) => col('class-' + EMIT_CLASS[k % EMIT_CLASS.length], a);
const fmtP = p => (p === 0 ? '0' : p === 1 ? '1' : p < 0.001 ? p.toExponential(2) : p.toFixed(4));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- playback ----

let timer = 0, ticking = false;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (timer) return stop(viz);
    if (viz.derived().finished || viz.state.step < 0) viz.set({ step: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        if (viz.derived().finished) return stop(viz);
        timer = setTimeout(() => { ticking = true; viz.set(s => ({ step: s.step + 1 })); ticking = false; tick(); }, Math.max(150, 1250 - viz.ui.speed * 110));
    };
    tick();
}
function generate(viz) { stop(viz); viz.set(s => ({ seed: s.step < 0 && s.seed === STATE_DEFAULTS.seed ? s.seed : s.seed + 1, step: 0, viterbi: false })); play(viz); }

// ---- the state diagram, drawn in a 560 × 350 frame scaled to the canvas ----

const W0 = 560, H0 = 350, R = 35, CY = 200;
const diagram = { labels: [], k: 1, ox: 0, oy: 0 };

function positions(n) {
    const cx = W0 / 2, cy = CY, rad = Math.min(W0, H0) * 0.28;
    if (n === 2) return [{ x: cx - rad * 0.7, y: cy }, { x: cx + rad * 0.7, y: cy }];
    return Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + 2 * Math.PI * i / n; return { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) }; });
}

function renderDiagram(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const k = Math.min(W / W0, H / H0);
    Object.assign(diagram, { k, ox: (W - W0 * k) / 2, oy: (H - H0 * k) / 2, labels: [] });
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(diagram.ox, diagram.oy); ctx.scale(k, k);
    const m = d.model, P = positions(m.states.length), n = P.length;
    const active = d.previous >= 0 ? [d.previous, d.current] : null;
    const hover = viz.ui.hover;
    const mono = `bold 11px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`;
    const label = (text, x, y, on, from, to) => {
        ctx.font = mono; const w = ctx.measureText(text).width + 8, hot = hover && hover[0] === from && hover[1] === to;
        ctx.fillStyle = hot ? col('gold', 0.35) : col('canvas', 0.9); ctx.fillRect(x - w / 2, y - 8, w, 16);
        if (hot) { ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 1.5; ctx.strokeRect(x - w / 2, y - 8, w, 16); }
        ctx.fillStyle = on ? col('gold-strong') : col('ink-soft'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y);
        diagram.labels.push({ from, to, x, y });
    };
    const head = (x, y, ang, len, c) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * Math.cos(ang - 0.4), y - len * Math.sin(ang - 0.4)); ctx.lineTo(x - len * Math.cos(ang + 0.4), y - len * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); };

    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const p = d.A[i][j]; if (p <= 0) continue;
        const on = !!active && active[0] === i && active[1] === j, c = on ? col('gold-strong') : col('axis');
        if (i === j) {
            const a = Math.atan2(P[i].y - CY, P[i].x - W0 / 2), lr = 22;
            const cx = P[i].x + Math.cos(a) * (R + lr - 2), cy = P[i].y + Math.sin(a) * (R + lr - 2);
            ctx.beginPath(); ctx.arc(cx, cy, lr, 0, 2 * Math.PI); ctx.strokeStyle = c; ctx.lineWidth = on ? 3 : 1.5; ctx.stroke();
            const aa = a + Math.PI * 0.7; head(cx + lr * Math.cos(aa), cy + lr * Math.sin(aa), aa + Math.PI / 2, 8, c);
            label(p.toFixed(2), cx + Math.cos(a) * (lr + 12), cy + Math.sin(a) * (lr + 12), on, i, j);
        } else {
            const dx = P[j].x - P[i].x, dy = P[j].y - P[i].y, L = Math.hypot(dx, dy), nx = dx / L, ny = dy / L, ox = -ny * 8, oy = nx * 8;
            const sx = P[i].x + nx * (R + 2) + ox, sy = P[i].y + ny * (R + 2) + oy, ex = P[j].x - nx * (R + 8) + ox, ey = P[j].y - ny * (R + 8) + oy;
            ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.strokeStyle = c; ctx.lineWidth = on ? 3 : 1.5; ctx.stroke();
            head(ex, ey, Math.atan2(ey - sy, ex - sx), 10, c);
            label(p.toFixed(2), (sx + ex) / 2 + ox * 2, (sy + ey) / 2 + oy * 2, on, i, j);
        }
    }
    const sans = getComputedStyle(document.body).fontFamily;
    m.states.forEach((name, i) => {
        const p = P[i], cur = i === d.current, seen = d.visited.has(i);
        if (seen && !cur) { ctx.beginPath(); ctx.arc(p.x, p.y, R + 6, 0, 2 * Math.PI); ctx.fillStyle = col('blue', 0.14); ctx.fill(); }
        if (cur) { ctx.beginPath(); ctx.arc(p.x, p.y, R + 8, 0, 2 * Math.PI); ctx.fillStyle = col('gold', 0.3); ctx.fill(); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 3; ctx.stroke(); }
        ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, 2 * Math.PI); ctx.fillStyle = col('surface'); ctx.fill(); ctx.strokeStyle = stateCol(i); ctx.lineWidth = 3; ctx.stroke();
        ctx.save(); ctx.beginPath(); ctx.arc(p.x, p.y, R - 1.5, 0, 2 * Math.PI); ctx.clip(); ctx.fillStyle = stateCol(i); ctx.fillRect(p.x - R, p.y - R, 2 * R, 14); ctx.restore();
        ctx.fillStyle = col('ink'); ctx.font = `bold 13px ${sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, p.x, p.y + 4);
        if (cur && d.hmm) {   // what the current hidden state emitted
            const o = m.emissions[d.seq.observed[s.step]], below = p.y > CY ? -1 : 1, y = p.y + below * (R + 22);
            ctx.font = `bold 12px ${sans}`; const w = ctx.measureText('emits ' + o).width + 14;
            ctx.fillStyle = emitCol(d.seq.observed[s.step], 0.2); ctx.strokeStyle = emitCol(d.seq.observed[s.step]); ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.roundRect ? ctx.roundRect(p.x - w / 2, y - 11, w, 22, 11) : ctx.rect(p.x - w / 2, y - 11, w, 22); ctx.fill(); ctx.stroke();
            ctx.fillStyle = col('ink'); ctx.fillText('emits ' + o, p.x, y);
        }
    });
    ctx.restore();
    el.querySelector('.mk-readout').textContent = readout(s, d);
}

function readout(s, d) {
    if (!d.seq) return 'Generate a sequence, or tap an arrow’s probability to change it.';
    const m = d.model, t = s.step, st = m.states[d.current];
    if (t === 0) return `Step 1: start in ${st} (probability ${d.model.initial[d.current].toFixed(2)}).${d.hmm ? ` It emits ${m.emissions[d.seq.observed[0]]}.` : ''}`;
    return `Step ${t + 1}: ${m.states[d.previous]} → ${st}, probability ${d.A[d.previous][d.current].toFixed(2)}.${d.hmm ? ` It emits ${m.emissions[d.seq.observed[t]]}.` : ''}`;
}

/** Tap a probability to edit it in place; the rest of its row is rescaled to keep a distribution. */
function bindDiagram(viz) {
    const fig = document.querySelector('#mk-plot'), canvas = fig.querySelector('canvas'), box = fig.querySelector('.mk-editor'), input = box.querySelector('input');
    const hitAt = e => {
        const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left - diagram.ox) / diagram.k, y = (e.clientY - r.top - diagram.oy) / diagram.k;
        return diagram.labels.find(l => Math.hypot(l.x - x, l.y - y) < 18);
    };
    let editing = null;
    const close = () => { box.hidden = true; editing = null; };
    canvas.addEventListener('pointermove', e => {
        const h = hitAt(e), cur = viz.ui.hover;
        canvas.style.cursor = h ? 'pointer' : 'default';
        if ((h ? h.from + ',' + h.to : '') !== (cur ? cur.join(',') : '')) viz.setUI({ hover: h ? [h.from, h.to] : null });
    });
    canvas.addEventListener('pointerleave', () => { if (viz.ui.hover) viz.setUI({ hover: null }); });
    canvas.addEventListener('click', e => {
        const h = hitAt(e);
        if (!h) return close();
        stop(viz);
        editing = h;
        box.style.left = (diagram.ox + h.x * diagram.k) + 'px'; box.style.top = (diagram.oy + h.y * diagram.k) + 'px';
        box.querySelector('label').textContent = `P(${viz.derived().model.states[h.to]} | ${viz.derived().model.states[h.from]})`;
        input.value = viz.derived().A[h.from][h.to].toFixed(2);
        box.hidden = false; input.focus(); input.select();
    });
    const commit = () => {
        if (!editing) return;
        const v = parseFloat(input.value), h = editing;
        close();
        if (!Number.isFinite(v) || v < 0) return;
        viz.set(s => ({ A: setTransition(viz.derived().A, h.from, h.to, v), step: -1, viterbi: false }));
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
    input.addEventListener('blur', () => setTimeout(commit, 0));
}

// ---- the other views ----

function renderBadge(el, s) { el.textContent = MODES[s.mode]; }

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.insertAdjacentHTML('afterbegin', '<div class="mk-play"><button type="button" class="btn btn-sm btn-success" data-act="generate" title="Sample a new sequence and play it"><i class="fa fa-random"></i> Generate</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="play"></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="back" title="One step back"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="next" title="One step on"><i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="reset" title="Clear the sequence; edits to the arrows stay"><i class="fa fa-undo"></i> Reset</button>'
            + '<button type="button" class="btn btn-sm btn-primary" data-act="viterbi" title="The most likely hidden path for these observations"><i class="fa fa-search"></i> Viterbi</button>'
            + '<span class="mk-speed" role="group" aria-label="Speed"><span>Speed</span><button type="button" class="btn btn-default btn-sm" data-act="slower" aria-label="Slower">−</button><output></output><button type="button" class="btn btn-default btn-sm" data-act="faster" aria-label="Faster">+</button></span></div>'
            + '<p class="mk-status" role="status"></p>');
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]'); if (!b) return;
            const a = b.dataset.act;
            if (a === 'generate') generate(viz);
            else if (a === 'play') play(viz);
            else if (a === 'next') { stop(viz); viz.set(st => ({ step: Math.min(st.len - 1, st.step + 1) })); }
            else if (a === 'back') { stop(viz); viz.set(st => ({ step: Math.max(0, st.step - 1) })); }
            else if (a === 'reset') { stop(viz); viz.set({ step: -1, viterbi: false }); }
            else if (a === 'viterbi') { stop(viz); viz.set(st => ({ step: st.step < 0 ? st.len - 1 : st.step, viterbi: !st.viterbi || st.step < 0 })); }
            else viz.setUI({ speed: clamp(viz.ui.speed + (a === 'faster' ? 1 : -1), 1, 10) });
        });
    }
    const ui = viz.ui, $ = q => el.querySelector(q);
    $('[data-act="play"]').innerHTML = ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    $('[data-act="play"]').disabled = !d.seq;
    $('[data-act="back"]').disabled = s.step <= 0;
    $('[data-act="next"]').disabled = !d.seq || d.finished;
    $('[data-act="reset"]').disabled = s.step < 0;
    $('[data-act="viterbi"]').style.display = d.hmm ? '' : 'none';
    $('[data-act="viterbi"]').classList.toggle('active', s.viterbi);
    $('output').textContent = ui.speed;
    $('.mk-status').textContent = !d.seq ? (s.A ? 'Ready: your edited transitions. Press Generate.' : 'Ready. Press Generate.')
        : ui.playing ? `Playing: step ${s.step + 1} of ${s.len}` : d.finished ? `Complete: ${s.len} steps.` : `Step ${s.step + 1} of ${s.len}.`;
}

function token(text, color, cls = '') { return `<span class="mk-token ${cls}" style="--mk-c:${color}">${esc(text)}</span>`; }

function renderSequence(el, s, d) {
    if (!d.seq) { el.innerHTML = '<p class="mk-empty">Press Generate to sample a sequence from the model.</p>'; return; }
    const m = d.model, cls = t => (t === s.step ? 'mk-on' : t > s.step ? 'mk-later' : '');
    const row = (name, items) => `<div class="mk-row"><span class="mk-row-label">${name}</span><div class="mk-strip">${items.join('<i class="fa fa-caret-right mk-arrow" aria-hidden="true"></i>')}</div></div>`;
    let html = row(d.hmm ? 'Hidden' : 'States', d.seq.states.map((j, t) => token(m.states[j], stateCol(j), cls(t))));
    if (d.hmm) html += row('Observed', d.seq.observed.map((o, t) => token(m.emissions[o], emitCol(o), cls(t))));
    if (d.vit) html += row('Viterbi', d.vit.path.map((j, t) => token(m.states[j], stateCol(j), j === d.seq.states[t] ? 'mk-match' : 'mk-miss')));
    if (d.vit) html += `<p class="mk-note">Viterbi recovers ${d.matches} of ${s.len} hidden states from the observations alone (struck through: wrong).</p>`;
    el.innerHTML = html;
}

function renderMetrics(el, s, d) {
    const m = d.model, rows = [['States', m.states.length], ['Step', d.seq ? `${s.step + 1} / ${s.len}` : '–'], ['Current state', d.seq ? m.states[d.current] : '–'],
        ['P(state path so far)', d.seq ? fmtP(d.pathP) : '–']];
    if (d.hmm) rows.push(['P(path and observations so far)', d.seq ? fmtP(d.jointP) : '–'], ['P(all observations)', d.seq ? fmtP(d.evidenceP) : '–']);
    if (d.vit) rows.push(['Viterbi path probability', fmtP(d.vit.probability)], ['Viterbi correct', `${d.matches} / ${s.len}`]);
    let html = '<table class="table table-condensed mk-table"><tbody>' + rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('') + '</tbody></table>';
    const matrix = (title, rowsN, colsN, get, colColor) => `<h5>${title}</h5><table class="mk-matrix"><thead><tr><th></th>${colsN.map((c, j) => `<th style="color:${colColor(j)}">${esc(c)}</th>`).join('')}</tr></thead><tbody>`
        + rowsN.map((r, i) => `<tr><th style="color:${stateCol(i)}">${esc(r)}</th>${colsN.map((_, j) => `<td>${get(i, j).toFixed(2)}</td>`).join('')}</tr>`).join('') + '</tbody></table>';
    html += matrix('Transitions A (row: from, column: to)', m.states, m.states, (i, j) => d.A[i][j], j => stateCol(j));
    if (d.hmm) html += matrix('Emissions B (row: state, column: observation)', m.states, m.emissions, (i, j) => m.emissionMatrix[i][j], j => emitCol(j));
    el.innerHTML = html;
}

function renderTrellis(el, s, d) {
    if (!d.hmm) { el.innerHTML = '<p>Switch the mode to Hidden Markov model to use Viterbi.</p>'; return; }
    if (!d.vit) { el.innerHTML = '<p>Generate a sequence, then press Viterbi. This table fills with V<sub>t</sub>(j): the probability of the best path that ends in state j at step t and explains the observations so far.</p>'; return; }
    const m = d.model, T = s.len;
    let html = '<p>Each cell is V<sub>t</sub>(j) = max<sub>i</sub> V<sub>t−1</sub>(i) A<sub>ij</sub> × B<sub>j</sub>(o<sub>t</sub>). The arrow names the state it came from; the highlighted cells are the path read back from the end.</p>'
        + '<div class="mk-trellis-wrap"><table class="mk-trellis"><thead><tr><th>t</th>' + Array.from({ length: T }, (_, t) => `<th>${t + 1}<br><span style="color:${emitCol(d.seq.observed[t])}">${esc(m.emissions[d.seq.observed[t]])}</span></th>`).join('') + '</tr></thead><tbody>';
    m.states.forEach((name, j) => {
        html += `<tr><th style="color:${stateCol(j)}">${esc(name)}</th>` + d.vit.V.map((row, t) => {
            const on = d.vit.path[t] === j, from = d.vit.ptr[t][j];
            return `<td class="${on ? 'mk-best' : ''}">${fmtP(row[j])}${t && row[j] > 0 ? `<small>← ${esc(m.states[from])}</small>` : ''}</td>`;
        }).join('') + '</tr>';
    });
    el.innerHTML = html + '</tbody></table></div>';
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'markov',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, speed: 5, hover: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings', 'play'] },
    views: {
        badge: { el: '#mk-badge', render: renderBadge },
        diagram: { el: '#mk-plot', figure: true, render: renderDiagram },
        settings: {
            el: '#mk-settings',
            controls: [[
                { key: 'model', type: 'select', label: 'Model', options: Object.entries(MODELS).map(([value, m]) => ({ value, label: m.label })), patch: v => ({ model: v, A: null, step: -1, viterbi: false }) },
                { key: 'mode', type: 'segmented', label: 'Mode', options: Object.entries(MODES).map(([value, label]) => ({ value, label })), patch: v => ({ mode: v, viterbi: false }) },
                { key: 'len', type: 'stepper', label: 'Length', min: MIN_LEN, max: MAX_LEN, step: 1, patch: v => ({ len: v, step: -1, viterbi: false }) },
                { type: 'button', icon: 'fa-undo', label: 'Undo arrow edits', title: 'Back to the preset’s transition probabilities', hidden: s => !s.A,
                  onClick: v => { stop(v); v.set({ A: null, step: -1, viterbi: false }); } },
            ]],
        },
        play: { el: '#mk-play', render: renderPlay },
        sequence: { el: '#mk-sequence', render: renderSequence },
        metrics: { el: '#mk-metrics', render: renderMetrics },
        trellis: { el: '#mk-trellis', render: renderTrellis },
    },
});

viz.on('change', () => { if (timer && !ticking) stop(viz); });
bindDiagram(viz);
