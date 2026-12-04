/**
 * Cross-entropy loss, on the shared runtime (static/js/lib/viz-runtime.js). The loss, the recorded runs and the state
 * are in cross-entropy-model.js; this page fetches the runs. Parts: badge, mode, plot, samples, timeline (group
 * controls = mode + samples + timeline), curve, math. Playback is local to the copy that runs it; the snapshot travels
 * through the state, so a mirror follows.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { K, SNAPS, MODES, DATA_PATHS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState,
         derive, setData, hasData, setLinked } from './cross-entropy-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r4 = x => Math.round(x * 1e4) / 1e4;
const mono = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`;
const sans = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).fontFamily}`;

// ---- the recorded runs, fetched on first use ----

const pending = {};
function load(mode, viz) {
    if (hasData(mode) || pending[mode]) return;
    pending[mode] = fetch(DATA_PATHS[mode]).then(r => r.json()).then(json => { setData(mode, json); viz.refresh(); })
        .catch(() => { pending[mode] = null; });
}
const images = new Map();
function imageOf(src, viz) {
    if (!images.has(src)) { const img = new Image(); img.onload = () => viz.render(); img.src = src; images.set(src, img); }
    const img = images.get(src);
    return img.complete && img.naturalWidth ? img : null;
}

// ---- playback ----

let timer = 0, ticking = false;
function stop(viz) { clearInterval(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (viz.state.snap >= SNAPS.length - 1) viz.set({ snap: 0 });
    viz.setUI({ playing: true });
    clearInterval(timer);
    timer = setInterval(() => {
        if (viz.state.snap >= SNAPS.length - 1) return stop(viz);
        ticking = true; viz.set(s => ({ snap: s.snap + 1 })); ticking = false;
    }, 900);
}

// ---- the figure: the label y (dashed) over the prediction ŷ (filled), then the vectors and −y·ln ŷ ----

const HEAD = 46, ROWS = 78;
const fig = { L0: 64, R0: 64, colW: 0, top: 0, bottom: 0, narrow: false };

function fitText(ctx, text, w) {
    if (ctx.measureText(text).width <= w) return text;
    let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > w) t = t.slice(0, -1);
    return t + '…';
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    if (d.loading) {
        load(s.mode, viz);
        ctx.fillStyle = col('muted'); ctx.font = sans(13); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`Loading the ${MODES[s.mode]} training run…`, W / 2, H / 2);
        el.querySelector('.ce-readout').textContent = '';
        return;
    }
    const narrow = W < 480, L0 = narrow ? 56 : 64, R0 = narrow ? 44 : 64;
    const colW = (W - L0 - R0) / K, top = HEAD + 10, bottom = H - ROWS, h = bottom - top;
    Object.assign(fig, { L0, R0, colW, top, bottom, narrow });
    drawHeader(ctx, s, d, viz, W);
    // axis and grid
    ctx.font = mono(10); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [0, 0.25, 0.5, 0.75, 1].forEach(t => {
        const y = bottom - t * h;
        ctx.strokeStyle = t ? col('grid') : col('axis'); ctx.lineWidth = 1; ctx.setLineDash(t ? [3, 3] : []);
        ctx.beginPath(); ctx.moveTo(L0 - 4, y); ctx.lineTo(W - R0, y); ctx.stroke();
        ctx.fillStyle = col('muted'); ctx.fillText(`${t * 100}%`, L0 - 8, y);
    });
    ctx.setLineDash([]);
    const active = d.manual ? (viz.ui.drag ?? viz.ui.hover) : null, bw = Math.min(colW * 0.72, 46);
    for (let i = 0; i < K; i++) {
        const cx = L0 + (i + 0.5) * colW, x = cx - bw / 2, ph = d.p[i] * h, yh = d.y[i] * h;
        const best = i === d.top, on = i === active;
        const fill = on ? col('gold', 0.75) : best ? (d.correct ? col('green', 0.7) : col('red', 0.7)) : col('blue', 0.45);
        ctx.fillStyle = fill; ctx.fillRect(x, bottom - ph, bw, ph);
        ctx.strokeStyle = on ? col('gold-strong') : best ? (d.correct ? col('green') : col('red')) : col('blue'); ctx.lineWidth = on || best ? 2 : 1;
        if (ph > 0) ctx.strokeRect(x, bottom - ph, bw, ph);
        if (yh > 0) { ctx.strokeStyle = col('ink'); ctx.lineWidth = 2.5; ctx.setLineDash([5, 3]); ctx.strokeRect(x - 2, bottom - yh, bw + 4, yh); ctx.setLineDash([]); }
        if (on) { ctx.beginPath(); ctx.arc(cx, bottom - ph, 6, 0, 2 * Math.PI); ctx.fillStyle = col('gold', 0.9); ctx.fill(); ctx.strokeStyle = col('gold-strong'); ctx.lineWidth = 2; ctx.stroke(); }
        if (d.p[i] >= 0.05) {
            const inside = bottom - ph - 14 < top;
            ctx.fillStyle = inside ? col('surface') : col('ink'); ctx.font = mono(10, best); ctx.textAlign = 'center'; ctx.textBaseline = inside ? 'top' : 'bottom';
            ctx.fillText(d.p[i].toFixed(2), cx, inside ? bottom - ph + 4 : bottom - ph - 3);
        }
        ctx.fillStyle = d.y[i] > 0 ? col('ink') : col('ink-soft'); ctx.font = sans(10, d.y[i] > 0); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(fitText(ctx, d.labels[i], colW - 2), cx, bottom + 5);
    }
    // the vectors and the terms
    const rows = [['y', d.y, i => d.y[i] > 0], ['ŷ', d.p, i => i === d.top], ['−y·ln ŷ', d.terms, i => d.terms[i] > 0]];
    rows.forEach(([name, v, strong], r) => {
        const yy = bottom + 24 + r * 16;
        ctx.textBaseline = 'middle'; ctx.textAlign = 'right'; ctx.font = mono(10); ctx.fillStyle = col('muted'); ctx.fillText(name, L0 - 8, yy);
        for (let i = 0; i < K; i++) {
            const cx = L0 + (i + 0.5) * colW, hot = strong(i);
            if (colW < 40 && !hot) continue;   // narrow: only the cells that count
            ctx.textAlign = 'center'; ctx.font = mono(colW < 44 ? 9 : 10, hot);
            ctx.fillStyle = r === 2 && hot ? col('red') : hot ? col('ink') : col('muted');
            ctx.fillText(v[i].toFixed(2), cx, yy);
        }
        if (r === 2) { ctx.textAlign = 'left'; ctx.font = mono(narrow ? 10 : 11, true); ctx.fillStyle = col('red'); ctx.fillText(`= ${d.L.toFixed(narrow ? 2 : 3)}`, W - R0 + 4, yy); }
    });
    el.querySelector('.ce-readout').textContent = readout(s, d);
    el.querySelector('.ce-hint').textContent = d.manual ? 'Drag a bar to change the prediction; the others rescale to keep the total at 100%.' : '';
}

function drawHeader(ctx, s, d, viz, W) {
    const { L0, R0, narrow } = fig;
    let x = narrow ? 8 : L0;
    if (d.sample && d.sample.image) {
        const img = imageOf(d.sample.image, viz);
        ctx.fillStyle = col('surface'); ctx.fillRect(x, 6, 34, 34); ctx.strokeStyle = col('grid'); ctx.strokeRect(x + 0.5, 6.5, 33, 33);
        if (img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, x + 1, 7, 32, 32); ctx.imageSmoothingEnabled = true; }
        x += 44;
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = col('ink');
    let what;
    if (d.manual) what = `True class: ${d.labels[s.label]}`;
    else if (d.sample.context !== null) what = `“${d.sample.context || '[start]'}” → next word?`;
    else what = `Sample ${s.sample + 1}: a ${d.labels[d.sample.label]}`;
    ctx.font = sans(narrow ? 12 : 13, true); ctx.fillText(fitText(ctx, what, W - x - (narrow ? 8 : 200)), x, 17);
    ctx.font = sans(11); ctx.fillStyle = col('ink-soft');
    const when = d.manual ? 'Your prediction' : narrow ? `Epoch ${d.epoch}` : `After ${d.epoch} epoch${d.epoch === 1 ? '' : 's'} of training`;
    ctx.fillText(when, x, 34);
    const tie = d.top === null, verdict = tie ? 'Top guess: none (a tie)' : `Top guess: ${d.labels[d.top]} ${d.correct ? '✓' : '✗'}`;
    ctx.textAlign = 'right'; ctx.font = sans(12, true); ctx.fillStyle = tie ? col('muted') : d.correct ? col('green') : col('red');
    if (narrow) { ctx.fillText(verdict, W - 8, 34); return; }
    ctx.fillText(verdict, W - R0, 17);
    ctx.font = sans(10); ctx.fillStyle = col('muted');
    ctx.fillText('dashed: the label y · filled: the prediction ŷ', W - R0, 34);
}

function readout(s, d) {
    if (d.soft) {
        const ks = d.y.map((v, i) => [v, i]).filter(([v]) => v > 0);
        return `The label splits ${ks.map(([v, i]) => `${Math.round(v * 100)}% ${d.labels[i]}`).join(', ')}, so even a perfect prediction loses H(y) = ${d.Hy.toFixed(3)} nats. `
            + `L = ${d.L.toFixed(3)}: ${d.kl.toFixed(3)} above that (the KL divergence).`;
    }
    const k = d.y.indexOf(1), pk = d.p[k];
    return `Only the true class counts: L = −ln ŷ(${d.labels[k]}) = −ln ${pk.toFixed(3)} = ${d.L.toFixed(3)} nats.`
        + (Math.abs(d.L - d.uniformLoss) < 0.005 ? ' A uniform guess always scores ln 10 = 2.303.' : '');
}

function bindPlot(viz) {
    const canvas = document.querySelector('#ce-plot canvas');
    const at = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const barAt = ({ x, y }) => (y >= fig.top - 6 && y <= fig.bottom + 4 && x >= fig.L0 ? Math.min(K - 1, Math.floor((x - fig.L0) / fig.colW)) : -1);
    const pOf = y => Math.max(0, Math.min(1, (fig.bottom - y) / (fig.bottom - fig.top)));
    const dragTo = (i, y) => viz.set({ p: setLinked(viz.derived().p, i, Math.round(pOf(y) * 1000) / 1000).map(r4) });
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0 || viz.state.mode !== 'manual') return;
        const pt = at(e), i = barAt(pt);
        if (i < 0) return;
        e.preventDefault(); canvas.setPointerCapture(e.pointerId);
        viz.setUI({ drag: i }); dragTo(i, pt.y);
    });
    canvas.addEventListener('pointermove', e => {
        if (viz.state.mode !== 'manual') { canvas.style.cursor = 'default'; return; }
        const pt = at(e);
        if (viz.ui.drag !== null) return dragTo(viz.ui.drag, pt.y);
        const i = barAt(pt), h = i < 0 ? null : i;
        canvas.style.cursor = h === null ? 'default' : 'ns-resize';
        if (h !== viz.ui.hover) viz.setUI({ hover: h });
    });
    const end = () => { if (viz.ui.drag !== null) viz.setUI({ drag: null }); };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (viz.ui.drag === null && viz.ui.hover !== null) viz.setUI({ hover: null }); });
}

// ---- the other views ----

function renderBadge(el, s, d) { el.textContent = d.loading ? 'L = …' : `L = ${d.L.toFixed(3)} nats`; }

function renderSamples(el, s, d, viz) {
    let box = el.querySelector('.ce-gallery');
    if (!box) {
        el.insertAdjacentHTML('beforeend', '<div class="ce-gallery" role="group" aria-label="Samples"></div>');
        box = el.querySelector('.ce-gallery');
        box.addEventListener('click', e => { const b = e.target.closest('[data-sample]'); if (b) viz.set({ sample: Number(b.dataset.sample) }); });
    }
    if (d.loading || d.manual) { box.innerHTML = ''; return; }
    box.innerHTML = d.samples.map((x, i) => {
        const on = i === s.sample ? ' ce-on' : '', name = esc(d.labels[x.label]);
        return x.image
            ? `<button type="button" class="ce-thumb${on}" data-sample="${i}" title="Sample ${i + 1}: ${name}" aria-pressed="${!!on}"><img src="${x.image}" alt="${name}"><span>${name}</span></button>`
            : `<button type="button" class="ce-thumb ce-text${on}" data-sample="${i}" title="Next word: ${name}" aria-pressed="${!!on}"><b>${esc(x.context || '[start]')}</b><span>→ ?</span></button>`;
    }).join('');
}

function renderTimeline(el, s, d) {
    let note = el.querySelector('.ce-time-note');
    if (!note) { el.insertAdjacentHTML('beforeend', '<p class="ce-time-note"></p>'); note = el.querySelector('.ce-time-note'); }
    note.textContent = d.loading || d.manual ? '' : `Snapshot ${s.snap + 1} of ${SNAPS.length}. The network saw the whole training set ${d.epoch} time${d.epoch === 1 ? '' : 's'}.`;
}

/** The loss of this sample at each snapshot, the mean over the 10 samples, and (soft labels) the floor H(y). */
function renderCurve(el, s, d, viz) {
    if (d.loading) { el.innerHTML = '<p class="ce-empty">Loading…</p>'; return; }
    if (d.manual) { el.innerHTML = '<p class="ce-empty">Pick MNIST, CIFAR-10 or Text to see how the loss changes as the network trains.</p>'; return; }
    const W = 320, H = 170, pl = 34, pr = 10, pt = 10, pb = 26, c = d.curve;
    const ymax = Math.max(2.5, ...c.map(p => Math.min(p.loss, 6)), ...c.map(p => p.mean)) * 1.05;
    const xs = e => pl + e / 25 * (W - pl - pr), ys = v => pt + (1 - Math.min(v, ymax) / ymax) * (H - pt - pb);
    const line = key => c.map(p => `${xs(p.epoch).toFixed(1)},${ys(p[key]).toFixed(1)}`).join(' ');
    let svg = `<svg class="ce-curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Loss against epoch for this sample and on average">`;
    for (const v of [0, 1, 2, 3, 4, 5, 6].filter(v => v <= ymax)) svg += `<line class="ce-grid" x1="${pl}" x2="${W - pr}" y1="${ys(v)}" y2="${ys(v)}"/><text x="${pl - 4}" y="${ys(v) + 3}" text-anchor="end">${v}</text>`;
    for (const e of [0, 5, 10, 15, 20, 25]) svg += `<text x="${xs(e)}" y="${H - 12}" text-anchor="middle">${e}</text>`;
    svg += `<text x="${(pl + W - pr) / 2}" y="${H - 1}" text-anchor="middle">epoch</text>`;
    if (d.soft) svg += `<line class="ce-floor" x1="${pl}" x2="${W - pr}" y1="${ys(d.Hy)}" y2="${ys(d.Hy)}"/><text class="ce-floor-l" x="${W - pr}" y="${ys(d.Hy) - 3}" text-anchor="end">H(y) = ${d.Hy.toFixed(2)}</text>`;
    svg += `<polyline class="ce-mean" points="${line('mean')}"/><polyline class="ce-this" points="${line('loss')}"/>`;
    c.forEach((p, t) => { svg += `<circle class="ce-pt${t === s.snap ? ' ce-pt-on' : ''}" data-snap="${t}" cx="${xs(p.epoch)}" cy="${ys(p.loss)}" r="${t === s.snap ? 5.5 : 4}"><title>Epoch ${p.epoch}: loss ${p.loss.toFixed(3)}</title></circle>`; });
    svg += '</svg>';
    const now = c[s.snap];
    el.innerHTML = svg + `<div class="ce-curve-key"><span><i class="ce-key-this"></i>This sample</span><span><i class="ce-key-mean"></i>Mean of the 10</span>${d.soft ? '<span><i class="ce-key-floor"></i>Least possible</span>' : ''}</div>`
        + `<p class="ce-note">At epoch ${now.epoch}: this sample’s loss ${now.loss.toFixed(3)}, the mean ${now.mean.toFixed(3)}, and the top guess right for ${Math.round(now.acc * 10)} of the 10 samples. Tap a point to go to that epoch.</p>`;
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => { const p = e.target.closest('[data-snap]'); if (p) { stop(viz); viz.set({ snap: Number(p.dataset.snap) }); } });
    }
}

function renderMath(el, s, d) {
    if (d.loading) { el.innerHTML = ''; return; }
    let html = '<table class="table table-condensed ce-table"><thead><tr><th>Class</th><th>y</th><th>ŷ</th><th>−y · ln ŷ</th></tr></thead><tbody>';
    for (let i = 0; i < K; i++) {
        const hot = d.y[i] > 0;
        html += `<tr class="${hot ? 'ce-hot' : ''}${i === d.top ? ' ce-top' : ''}"><td>${esc(d.labels[i])}</td><td>${d.y[i].toFixed(2)}</td><td>${d.p[i].toFixed(4)}</td><td>${hot ? d.terms[i].toFixed(4) : '0'}</td></tr>`;
    }
    html += `<tr class="ce-total"><td colspan="3">Loss L</td><td>${d.L.toFixed(4)}</td></tr></tbody></table>`;
    html += d.soft
        ? `<p class="ce-note">The label is soft, so the loss can’t reach 0: its least value is the label’s own entropy, H(y) = ${d.Hy.toFixed(4)} nats, reached when ŷ = y. L − H(y) = ${d.kl.toFixed(4)} is the KL divergence from y to ŷ.</p>`
        : '<p class="ce-note">With a one-hot label every term but one is 0: the loss is −ln of the probability given to the true class.</p>';
    el.innerHTML = html;
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'cross-entropy',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, hover: null, drag: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['mode', 'samples', 'timeline'] },
    views: {
        badge: { el: '#ce-badge', render: renderBadge },
        mode: { el: '#ce-mode', controls: [[{ key: 'mode', type: 'segmented', label: 'Data', options: Object.entries(MODES).map(([value, label]) => ({ value, label })) }]] },
        plot: { el: '#ce-plot', figure: true, render: renderPlot },
        samples: {
            el: '#ce-samples',
            render: renderSamples,
            controls: [[
                { key: 'label', type: 'segmented', label: 'True class', hidden: s => s.mode !== 'manual', options: Array.from({ length: K }, (_, i) => ({ value: i, label: String(i) })) },
                { type: 'button', icon: 'fa-equals', label: 'Uniform', title: 'Give every class 10%', hidden: s => s.mode !== 'manual', onClick: v => v.set({ p: null }) },
                { type: 'button', icon: 'fa-random', label: 'Random', title: 'A random prediction', hidden: s => s.mode !== 'manual',
                  onClick: v => { const r = Array.from({ length: K }, () => Math.random()), t = r.reduce((a, b) => a + b, 0); v.set({ p: r.map(x => r4(x / t)) }); } },
            ]],
        },
        timeline: {
            el: '#ce-timeline',
            render: renderTimeline,
            controls: [[
                { type: 'button', icon: 'fa-play', label: 'Train', title: 'Play the snapshots from the start of training',
                  hidden: (s, u) => s.mode === 'manual' || u.playing, onClick: v => play(v) },
                { type: 'button', icon: 'fa-pause', label: 'Pause', title: 'Stop playing', hidden: (s, u) => s.mode === 'manual' || !u.playing, onClick: v => stop(v) },
                { key: 'snap', type: 'slider', label: 'Epoch', min: 0, max: SNAPS.length - 1, step: 1, format: v => String(SNAPS[v]), hidden: s => s.mode === 'manual' },
            ]],
        },
        curve: { el: '#ce-curve', render: renderCurve },
        math: { el: '#ce-math', render: renderMath },
    },
});

viz.on('change', () => { if (timer && !ticking) stop(viz); });
bindPlot(viz);
