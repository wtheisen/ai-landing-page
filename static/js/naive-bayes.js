/**
 * Naive Bayes visualizer, on the shared runtime (static/js/lib/viz-runtime.js). The maths and the state are in
 * naive-bayes-model.js. Two modes share one state:
 *   continuous  2-D points; each feature's density per class (Gaussian, KDE, Laplace, exponential); drag the query
 *   discrete    spam / ham words with add-α smoothing; type a message, edit the training messages
 * Parts: mode, badge, plot, message, words, training, controls, fit, calc.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { DATASETS } from './lib/datasets.js';
import { TEXT_CLASSES, DEFAULT_TRAINING, DISTS, POINT_DATASETS, RANGE, MAX_TRAIN, MAX_TEXT, logPdf, paramValues, regionGrid,
         STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState, derive } from './naive-bayes-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = p => (p * 100).toFixed(1) + ' %';
const LABEL = { spam: 'Spam', ham: 'Ham' }, ICON = { spam: 'fa-ban', ham: 'fa-check' };
const SHAPE = ['●', '✕', '▲', '◆', '■'];
const fmtP = p => (p === 0 ? '0' : p < 0.001 ? p.toExponential(2) : p.toFixed(4));
const fmtLog = x => (x === -Infinity ? '−∞' : x === Infinity ? '+∞' : (x < 0 ? '−' : '') + Math.abs(x).toFixed(3));
const fmtLR = x => (x === null ? '—' : x === Infinity ? '+∞' : x === -Infinity ? '−∞' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2));
/** A density from its log: the number when it fits a double, e^x when it underflows. */
const fmtDens = lp => (lp === -Infinity ? '0' : lp < -700 ? `e<sup>${fmtLog(lp)}</sup>` : Math.exp(lp).toPrecision(3));
const fmtNum = v => (Number.isInteger(v) ? String(v) : v.toFixed(3));

// ---- shared: the mode, the badge ----

function setMode(s) { const m = document.getElementById('main-content'); if (m && m.dataset.mode !== s.mode) m.dataset.mode = s.mode; }

function renderBadge(el, s, d) {
    let cls = '', text;
    if (s.mode === 'discrete') {
        const r = d.result;
        if (!r) text = 'Type a message';
        else if (r.none) { cls = 'nb-none'; text = 'No class: probability 0'; }
        else { cls = 'nb-' + r.label; text = `${r.label === 'spam' ? 'Spam' : 'Ham'} ${pct(r.probs[r.predicted])}`; }
    } else {
        const p = d.point;
        if (p.none) { cls = 'nb-none'; text = 'No class: density 0'; }
        else { cls = 'nb-class'; text = `${SHAPE[p.predictedClass] || '●'} Class ${p.predictedClass + 1} ${pct(p.probs[p.predicted])}`; }
    }
    el.className = 'viz-badge nb-badge ' + cls;
    el.style.setProperty('--nb-badge', s.mode === 'continuous' && !d.point.none ? `var(--viz-class-${d.point.predictedClass})` : '');
    el.textContent = text;
}

// ---- continuous: the plot ----

function marker(ctx, x, y, k, r) {
    ctx.beginPath();
    if (k === 1) { ctx.lineWidth = Math.max(1.5, r * 0.55); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); return; }
    if (k === 0) ctx.arc(x, y, r, 0, 2 * Math.PI);
    else if (k === 2) { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.1, y + r * 0.8); ctx.lineTo(x - r * 1.1, y + r * 0.8); ctx.closePath(); }
    else if (k === 3) { ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.2, y); ctx.lineTo(x, y + r * 1.2); ctx.lineTo(x - r * 1.2, y); ctx.closePath(); }
    else ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
    ctx.fill();
}

function queryMarker(ctx, x, y, r, font) {
    ctx.fillStyle = col('purple-fill'); ctx.strokeStyle = col('purple'); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    ctx.fillStyle = col('purple'); ctx.font = `700 ${Math.round(r * 1.3)}px ${font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', x, y + 1);
}

/** Where everything sits on the canvas: the scatter, and the two density strips (x₁ below it, x₂ to its left). */
function layout(width, height) {
    const L = Math.round(width * 0.19), B = Math.round(height * 0.19), pad = 8, gap = 6;
    const x0 = L, y0 = pad, w = width - L - pad, h = height - B - pad;
    return { x0, y0, w, h, gap, bottom: { y: y0 + h + gap, h: B - gap - 18 }, left: { x: 18, w: L - gap - 18 } };
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const { ctx, width, height } = fitCanvas(canvas);
    const Lz = layout(width, height), [lo, hi] = RANGE, unit = Math.min(width, height) / 500;
    const font = getComputedStyle(document.body).fontFamily;
    canvas._nb = Lz;
    const X = u => Lz.x0 + (u - lo) / (hi - lo) * Lz.w, Y = v => Lz.y0 + Lz.h - (v - lo) / (hi - lo) * Lz.h;
    const model = d.model, focus = s.focus, dim = k => focus !== null && k !== focus;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = col('surface'); ctx.fillRect(Lz.x0, Lz.y0, Lz.w, Lz.h);

    // the predicted class everywhere: Naive Bayes's decision regions for this distribution
    if (s.regions) {
        // one pixel per cell on a small canvas, scaled up without smoothing: no seams where cells meet
        const G = 96, grid = regionGrid(model, G, lo, hi);
        const off = renderPlot.off || (renderPlot.off = document.createElement('canvas'));
        off.width = off.height = G;
        const o = off.getContext('2d');
        o.clearRect(0, 0, G, G);
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
            const k = grid[j * G + i];
            if (k < 0) continue;
            o.fillStyle = col('class-' + k, dim(k) ? 0.05 : 0.16);
            o.fillRect(i, G - 1 - j, 1, 1);
        }
        ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(off, Lz.x0, Lz.y0, Lz.w, Lz.h); ctx.restore();
    }
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1;
    for (let t = 0; t <= 1.0001; t += 0.25) {
        ctx.beginPath(); ctx.moveTo(X(t), Lz.y0); ctx.lineTo(X(t), Lz.y0 + Lz.h); ctx.moveTo(Lz.x0, Y(t)); ctx.lineTo(Lz.x0 + Lz.w, Y(t)); ctx.stroke();
    }
    ctx.strokeStyle = col('axis'); ctx.strokeRect(Lz.x0 + 0.5, Lz.y0 + 0.5, Lz.w - 1, Lz.h - 1);

    const r = Math.max(2.5, 3.4 * unit);
    for (const p of d.points) {
        ctx.globalAlpha = dim(p[2]) ? 0.15 : 0.85;
        ctx.fillStyle = ctx.strokeStyle = col('class-' + p[2]);
        marker(ctx, X(p[0]), Y(p[1]), p[2], r);
    }
    ctx.globalAlpha = 1;

    // the two density strips: p(x₁ | class) below, p(x₂ | class) to the left (growing away from the scatter)
    const N = 140, at = i => lo + (hi - lo) * i / N;
    const curves = model.classes.map(c => [0, 1].map(f => Array.from({ length: N + 1 }, (_, i) => Math.exp(logPdf(model.dist, at(i), c.params[f])))));
    const peak = [0, 1].map(f => Math.max(1e-9, ...curves.flatMap(cv => cv[f])));
    const bx = (u, dens) => [X(u), Lz.bottom.y + Lz.bottom.h - dens / peak[0] * Lz.bottom.h * 0.92];
    const lx = (v, dens) => [Lz.x0 - Lz.gap - dens / peak[1] * Lz.left.w * 0.92, Y(v)];
    ctx.strokeStyle = col('axis'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Lz.x0, Lz.bottom.y + Lz.bottom.h + 0.5); ctx.lineTo(Lz.x0 + Lz.w, Lz.bottom.y + Lz.bottom.h + 0.5);
    ctx.moveTo(Lz.x0 - Lz.gap - 0.5, Lz.y0); ctx.lineTo(Lz.x0 - Lz.gap - 0.5, Lz.y0 + Lz.h); ctx.stroke();
    model.classes.forEach((c, m) => {
        ctx.globalAlpha = dim(c.k) ? 0.15 : 1;
        ctx.strokeStyle = col('class-' + c.k); ctx.lineWidth = Math.max(1.5, 2 * unit);
        [[0, bx], [1, lx]].forEach(([f, map]) => {
            ctx.beginPath();
            curves[m][f].forEach((dens, i) => { const [x, y] = map(at(i), dens); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
            ctx.stroke();
        });
    });
    ctx.globalAlpha = 1;
    ctx.fillStyle = col('muted'); ctx.font = `${Math.max(11, Math.round(12 * unit))}px ${font}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('p(x₁ | class)', Lz.x0 + Lz.w, Lz.bottom.y + Lz.bottom.h + 3);
    ctx.textAlign = 'center'; ctx.fillText('x₁', X(0.5), Lz.bottom.y + Lz.bottom.h + 3);
    ctx.save(); ctx.translate(4, Lz.y0 + Lz.h / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'top'; ctx.fillText('x₂', 0, 0);
    ctx.textAlign = 'right'; ctx.translate(Lz.h / 2, 0); ctx.fillText('p(x₂ | class)', 0, 0); ctx.restore();

    // the query: its lines into both strips, where it meets each class's density, and the marker
    const [qx, qy] = [X(s.query[0]), Y(s.query[1])];
    ctx.strokeStyle = col('purple', 0.7); ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(qx, Lz.bottom.y + Lz.bottom.h); ctx.moveTo(qx, qy); ctx.lineTo(Lz.left.x, qy); ctx.stroke(); ctx.setLineDash([]);
    d.point.rows.forEach(row => {
        if (dim(row.k)) return;
        ctx.fillStyle = col('class-' + row.k); ctx.strokeStyle = col('surface'); ctx.lineWidth = 1.5;
        [bx(s.query[0], Math.exp(row.logPdf[0])), lx(s.query[1], Math.exp(row.logPdf[1]))].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, Math.max(3.5, 4.5 * unit), 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); });
    });
    queryMarker(ctx, qx, qy, Math.max(8, 10 * unit), font);

    const p = d.point, q = `(${s.query[0].toFixed(2)}, ${s.query[1].toFixed(2)})`;
    el.querySelector('.nb-caption').textContent = p.none
        ? `Point ${q}: every class gives it density 0 (an exponential is 0 left of x = 0), so no class can be chosen.`
        : `Point ${q}: class ${p.predictedClass + 1}, ${pct(p.probs[p.predicted])}. Each class's prior × its density for x₁ × its density for x₂, then normalised.`;
    const legend = el.querySelector('.nb-legend'), key = model.classes.map(c => c.k).join() + s.regions;
    if (legend.dataset.key !== key) {
        legend.dataset.key = key;
        legend.innerHTML = model.classes.map(c => `<span class="nb-key" style="color:var(--viz-class-${c.k})">${SHAPE[c.k] || '●'} <span>Class ${c.k + 1}</span></span>`).join('')
            + (s.regions ? '<span class="nb-key"><i class="nb-swatch"></i>Region: the class predicted there</span>' : '')
            + '<span class="nb-key"><i class="nb-q">?</i>The point to classify: drag it</span>';
    }
}

function bindPlot(viz) {
    const canvas = document.querySelector('#nb-plot canvas');
    let drag = false;
    const toData = e => {
        const Lz = canvas._nb, r = canvas.getBoundingClientRect();
        if (!Lz) return null;
        const x = e.clientX - r.left, y = e.clientY - r.top, [lo, hi] = RANGE;
        const u = lo + (x - Lz.x0) / Lz.w * (hi - lo), v = lo + (Lz.y0 + Lz.h - y) / Lz.h * (hi - lo);
        return { inside: x >= Lz.x0 && x <= Lz.x0 + Lz.w && y >= Lz.y0 && y <= Lz.y0 + Lz.h, q: [Math.max(lo, Math.min(hi, u)), Math.max(lo, Math.min(hi, v))] };
    };
    canvas.addEventListener('pointerdown', e => {
        const p = toData(e);
        if (!p || !p.inside) return;
        drag = true; canvas.setPointerCapture(e.pointerId);
        viz.set({ query: p.q });
    });
    canvas.addEventListener('pointermove', e => { if (drag) { const p = toData(e); if (p) viz.set({ query: p.q }); } });
    ['pointerup', 'pointercancel'].forEach(ev => canvas.addEventListener(ev, () => { drag = false; }));
}

// ---- discrete: the message, the words, the training messages ----

function renderMessage(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<label class="sr-only" for="nb-text">Message to classify</label>'
            + '<textarea id="nb-text" class="form-control nb-textarea" rows="2" maxlength="500" placeholder="Type a message: Claim your free prize now"></textarea>'
            + '<div class="nb-update"></div><p class="nb-note"></p><div class="nb-logline"></div>';
        el.querySelector('textarea').addEventListener('input', e => viz.set({ message: e.target.value }));
    }
    const ta = el.querySelector('textarea');
    if (ta.value !== s.message && document.activeElement !== ta) ta.value = s.message;
    const r = d.result, up = el.querySelector('.nb-update'), note = el.querySelector('.nb-note'), logline = el.querySelector('.nb-logline');
    if (!r) {
        up.innerHTML = '';
        note.textContent = !d.text.n ? 'There are no training messages: add some below.' : 'Type a message to classify it.';
        logline.innerHTML = '';
        return;
    }
    up.innerHTML = '<span></span><span class="nb-head">Prior</span><span></span><span class="nb-head">After the words</span>'
        + TEXT_CLASSES.map((c, k) => {
            const pr = Math.exp(r.logPriors[k]), po = r.probs[k];
            return `<span class="nb-cls nb-${c}"><i class="fa ${ICON[c]}"></i> ${LABEL[c]}</span>`
                + `<span class="nb-bar-cell"><span class="nb-track"><span class="nb-bar nb-${c}" style="width:${pr * 100}%"></span></span><span class="nb-num">${pct(pr)}</span></span>`
                + '<span class="nb-arrow">→</span>'
                + `<span class="nb-bar-cell"><span class="nb-track"><span class="nb-bar nb-${c}" style="width:${po === null ? 0 : po * 100}%"></span></span><span class="nb-num${r.predicted === k ? ' nb-win' : ''}">${po === null ? '—' : pct(po)}</span></span>`;
        }).join('');
    // with α = 0, a word a class never used gives that class probability 0: name the word that rules each class out
    const q = w => `“${esc(w.word)}”`;
    const killS = r.details.find(w => w.pSpam === 0), killH = r.details.find(w => w.pHam === 0);
    const unseen = r.details.find(w => w.pSpam === 0 && w.pHam === 0);
    note.innerHTML = r.none
        ? (unseen ? `With α = 0, no training message contains ${q(unseen)}` : `With α = 0, ${q(killS)} never appears in spam and ${q(killH)} never in ham`)
          + ', so both classes give this message probability 0 and neither can be chosen. Smoothing (α &gt; 0) is the fix.'
        : killS || killH
            ? `With α = 0, ${q(killS || killH)} never appears in ${killS ? 'spam' : 'ham'}, so that one word rules ${killS ? 'spam' : 'ham'} out.`
            : r.details.some(w => !w.inVocab) ? 'Words not in the training messages (marked new) get α / (words in the class + α·|V|) in both classes.' : '';
    logline.innerHTML = s.logs
        ? TEXT_CLASSES.map((c, k) => `<div><span class="nb-${c}">log P(${LABEL[c]}) + Σ log P(w | ${LABEL[c]})</span> = <b>${fmtLog(r.logScores[k])}</b></div>`).join('')
        : '';
}

function renderWords(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const th = e.target.closest('[data-sort]');
            if (th) viz.set(st => ({ sort: th.dataset.sort, asc: st.sort === th.dataset.sort ? !st.asc : th.dataset.sort === 'word' }));
        });
    }
    const r = d.result;
    const head = (key, label) => `<th data-sort="${key}" class="nb-sortable${s.sort === key ? ' nb-sorted' : ''}" role="button" tabindex="0">${label} <i class="fa fa-sort${s.sort === key ? (s.asc ? '-asc' : '-desc') : ''}"></i></th>`;
    const P = s.logs ? 'log P' : 'P';
    let rows = '';
    if (!r) rows = '<tr><td colspan="5" class="nb-empty">Type a message to see its words.</td></tr>';
    else {
        const val = (w, k) => (k === 'word' ? w.word : k === 'pSpam' ? w.pSpam : k === 'pHam' ? w.pHam : w.logLR === null ? -Infinity : w.logLR);
        const list = r.details.slice().sort((a, b) => {
            const A = val(a, s.sort), B = val(b, s.sort);
            const c = typeof A === 'string' ? A.localeCompare(B) : A === B ? 0 : A < B ? -1 : 1;
            return s.asc ? c : -c;
        });
        const maxLR = Math.max(1, ...list.map(w => (Number.isFinite(w.logLR) ? Math.abs(w.logLR) : 0)));
        rows = list.map(w => {
            const lr = w.logLR, side = lr === null || lr === 0 ? '' : lr > 0 ? 'nb-spam' : 'nb-ham';
            const width = lr === null ? 0 : Number.isFinite(lr) ? Math.abs(lr) / maxLR * 50 : 50;
            const p = v => (s.logs ? fmtLog(Math.log(v)) : fmtP(v));
            return `<tr${w.inVocab ? '' : ' class="nb-new"'} title="In training: ${w.countSpam} × spam, ${w.countHam} × ham">`
                + `<td>${esc(w.word)}${w.inVocab ? '' : ' <small>(new)</small>'}</td><td class="nb-n">${p(w.pSpam)}</td><td class="nb-n">${p(w.pHam)}</td>`
                + `<td class="nb-n ${side}">${fmtLR(lr)}</td>`
                + `<td class="nb-lr"><span class="nb-lr-track"><span class="nb-lr-bar ${side}" style="width:${width}%;${lr > 0 ? 'left:50%' : `right:50%`}"></span></span></td></tr>`;
        }).join('');
    }
    el.innerHTML = `<p class="nb-sub">${r ? `${r.words.length} word${r.words.length === 1 ? '' : 's'}. ` : ''}The log likelihood ratio, log P(w | Spam) − log P(w | Ham), is how far a word pushes towards spam (+) or ham (−).</p>`
        + `<div class="nb-table-box"><table class="table table-condensed nb-table"><thead><tr>${head('word', 'Word')}${head('pSpam', P + '(w | Spam)')}${head('pHam', P + '(w | Ham)')}${head('ratio', 'Log LR')}<th class="nb-lr-head"><span>ham</span><span>spam</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderTraining(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<p class="nb-sub nb-train-count"></p><ul class="nb-train"></ul>'
            + '<div class="nb-add"><label class="sr-only" for="nb-add-text">New training message</label><input id="nb-add-text" class="form-control input-sm" maxlength="300" placeholder="Add a training message">'
            + '<div class="btn-group btn-group-sm nb-add-label" role="group" aria-label="Its class">'
            + TEXT_CLASSES.map(c => `<button type="button" class="btn btn-default" data-label="${c}">${LABEL[c]}</button>`).join('') + '</div>'
            + '<button type="button" class="btn btn-sm btn-success" data-act="add"><i class="fa fa-plus"></i> Add</button>'
            + '<button type="button" class="btn btn-sm btn-default" data-act="reset" title="Back to the 24 example messages"><i class="fa fa-undo"></i> Examples</button></div>';
        const input = el.querySelector('#nb-add-text');
        const add = () => {
            const text = input.value.trim();
            if (!text) return;
            viz.set(st => ({ train: [...(st.train || DEFAULT_TRAINING), [viz.ui.addLabel, text.slice(0, MAX_TEXT)]].slice(0, MAX_TRAIN) }));
            input.value = '';
        };
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act], [data-label], [data-remove]');
            if (!b) return;
            if (b.dataset.label) viz.setUI({ addLabel: b.dataset.label });
            else if (b.dataset.remove !== undefined) viz.set(st => ({ train: (st.train || DEFAULT_TRAINING).filter((_, i) => i !== +b.dataset.remove) }));
            else if (b.dataset.act === 'add') add();
            else if (b.dataset.act === 'reset') viz.set({ train: null });
        });
    }
    const list = s.train || DEFAULT_TRAINING, key = JSON.stringify(list);
    const ul = el.querySelector('.nb-train');
    if (ul.dataset.key !== key) {
        ul.dataset.key = key;
        ul.innerHTML = list.map(([l, t], i) => `<li class="nb-${l}"><span class="nb-tag nb-${l}">${l}</span><span class="nb-train-text">${esc(t)}</span>`
            + `<button type="button" class="nb-x" data-remove="${i}" title="Remove this message" aria-label="Remove">×</button></li>`).join('');
    }
    el.querySelector('.nb-train-count').textContent = `${d.text.docs.spam} spam and ${d.text.docs.ham} ham messages; |V| = ${d.text.vocab.size} distinct words.`
        + (s.train ? '' : ' These are the examples; any change makes them yours.');
    el.querySelectorAll('[data-label]').forEach(b => b.classList.toggle('active', b.dataset.label === viz.ui.addLabel));
}

// ---- the Math tab ----

function renderFit(el, s, d, viz) {
    bindFocus(el, viz);
    if (s.mode === 'discrete') {
        const m = d.text, V = m.vocab.size;
        el.innerHTML = '<div class="nb-calc-title">Training: counting words in each class</div>'
            + TEXT_CLASSES.map(c => `<div class="nb-block"><div class="nb-block-head nb-${c}">${LABEL[c]} <span>${m.docs[c]} messages, prior ${(m.n ? m.docs[c] / m.n : 0).toFixed(3)}</span></div>`
                + `<table class="nb-fit"><tr><th>Words</th><th>Distinct</th><th>Denominator: words + α·|V|</th></tr>`
                + `<tr><td>${m.total[c]}</td><td>${Object.keys(m.words[c]).length}</td><td>${m.total[c]} + ${s.alpha}·${V} = ${fmtNum(m.total[c] + s.alpha * V)}</td></tr></table></div>`).join('')
            + `<p class="nb-sub">|V| = ${V} distinct words, α = ${s.alpha}. P(w | class) = (count of w in the class + α) / (words in the class + α·|V|).</p>`;
        return;
    }
    const dist = DISTS[s.dist];
    el.innerHTML = `<div class="nb-calc-title">Training: a ${dist.label} for each feature in each class. Tap a class to pick it out.</div>`
        + d.model.classes.map(c => `<div class="nb-block nb-pick${s.focus === c.k ? ' active' : s.focus !== null ? ' dim' : ''}" data-focus="${c.k}" role="button" tabindex="0">`
            + `<div class="nb-block-head" style="color:var(--viz-class-${c.k})">${SHAPE[c.k] || '●'} Class ${c.k + 1} <span>${c.n} points, prior ${c.prior.toFixed(3)}</span></div>`
            + `<table class="nb-fit"><tr><th></th>${dist.params.map(p => `<th>${p}</th>`).join('')}</tr>`
            + [0, 1].map(f => `<tr><td>x${f ? '₂' : '₁'}</td>${paramValues(s.dist, c.params[f]).map(v => `<td>${fmtNum(v)}</td>`).join('')}</tr>`).join('')
            + '</table></div>').join('');
}

function renderCalc(el, s, d, viz) {
    bindFocus(el, viz);
    if (s.mode === 'discrete') {
        const r = d.result, m = d.text, V = m.vocab.size;
        if (!r) { el.innerHTML = '<p class="nb-sub">Type a message to see the calculation.</p>'; return; }
        el.innerHTML = '<div class="nb-calc-title">log P(class | message) = log P(class) + Σ log P(w | class) − log Z</div>'
            + '<p class="nb-sub">Logs, because a product of many small probabilities underflows to 0.</p>'
            + TEXT_CLASSES.map((c, k) => `<div class="nb-block"><div class="nb-block-head nb-${c}">${LABEL[c]}</div>`
                + `<div class="nb-row"><span>log P(${LABEL[c]})</span><span class="nb-n">${fmtLog(r.logPriors[k])}</span></div>`
                + r.details.map(w => { const n = k ? w.countHam : w.countSpam, p = k ? w.pHam : w.pSpam;
                    return `<div class="nb-row"><span>+ log P(<b>${esc(w.word)}</b> | ${LABEL[c]}) <small>(${n} + ${s.alpha}) / (${m.total[c]} + ${s.alpha}·${V})</small></span><span class="nb-n">${fmtLog(Math.log(p))}</span></div>`; }).join('')
                + `<div class="nb-row nb-total"><span>score</span><span class="nb-n">${fmtLog(r.logScores[k])}</span></div></div>`).join('')
            + '<div class="nb-result">' + (r.none ? 'Both scores are −∞: the message has probability 0 under both classes.'
                : TEXT_CLASSES.map((c, k) => `<div class="nb-row nb-${c}"><span>P(${LABEL[c]} | message)</span><span class="nb-n">${pct(r.probs[k])}${r.predicted === k ? ' ← predicted' : ''}</span></div>`).join('')) + '</div>';
        return;
    }
    const p = d.point, q = s.query;
    el.innerHTML = `<div class="nb-calc-title">P(class | x) ∝ P(class) · p(x₁ | class) · p(x₂ | class)</div>`
        + `<p class="nb-sub">The point: x₁ = ${q[0].toFixed(3)}, x₂ = ${q[1].toFixed(3)}. Densities can be above 1; only their ratios matter.</p>`
        + p.rows.map((row, m) => `<div class="nb-block nb-pick${s.focus === row.k ? ' active' : s.focus !== null ? ' dim' : ''}" data-focus="${row.k}" role="button" tabindex="0">`
            + `<div class="nb-block-head" style="color:var(--viz-class-${row.k})">${SHAPE[row.k] || '●'} Class ${row.k + 1}</div>`
            + `<div class="nb-row"><span>P(class)</span><span class="nb-n">${Math.exp(row.logPrior).toFixed(3)}</span></div>`
            + `<div class="nb-row"><span>p(x₁ = ${q[0].toFixed(2)} | class)</span><span class="nb-n">${fmtDens(row.logPdf[0])}</span></div>`
            + `<div class="nb-row"><span>p(x₂ = ${q[1].toFixed(2)} | class)</span><span class="nb-n">${fmtDens(row.logPdf[1])}</span></div>`
            + `<div class="nb-row nb-total"><span>product</span><span class="nb-n">${fmtDens(row.logScore)}</span></div></div>`).join('')
        + '<div class="nb-result">' + (p.none ? 'Every product is 0: no class can be chosen here.'
            : p.rows.map((row, m) => `<div class="nb-row" style="color:var(--viz-class-${row.k})"><span>P(class ${row.k + 1} | x)</span><span class="nb-n">${pct(p.probs[m])}${p.predicted === m ? ' ← predicted' : ''}</span></div>`).join('')) + '</div>';
}

function bindFocus(el, viz) {
    if (el.dataset.bound) return;
    el.dataset.bound = '1';
    const pick = e => { const b = e.target.closest('[data-focus]'); if (b) viz.set(st => ({ focus: st.focus === +b.dataset.focus ? null : +b.dataset.focus })); };
    el.addEventListener('click', pick);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
}

// ---- the visualizer ----

const discrete = s => s.mode !== 'discrete', continuous = s => s.mode !== 'continuous';

const viz = defineViz({
    id: 'naive-bayes',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { addLabel: 'spam' },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    views: {
        mode: {
            el: '#nb-mode',
            controls: [[{ key: 'mode', type: 'segmented', label: '', options: [
                { value: 'continuous', icon: 'fa-area-chart', label: 'Continuous', title: 'Points with two continuous features' },
                { value: 'discrete', icon: 'fa-font', label: 'Discrete', title: 'Words: spam or ham' }] }]],
        },
        badge: { el: '#nb-badge', render: renderBadge },
        plot: { el: '#nb-plot', figure: true, render: renderPlot },
        message: { el: '#nb-message', render: renderMessage },
        words: { el: '#nb-words', render: renderWords },
        training: { el: '#nb-training', render: renderTraining },
        controls: {
            el: '#nb-controls',
            controls: [
                [{ key: 'alpha', type: 'slider', label: 'Smoothing α', min: 0, max: 2, step: 0.1, format: v => v.toFixed(1), hidden: discrete }],
                [{ key: 'logs', type: 'toggle', label: 'Show log probabilities', hidden: discrete },
                 { type: 'button', icon: 'fa-undo', label: 'Reset', title: 'α = 1 and the example messages', hidden: discrete, onClick: v => v.set({ alpha: 1, logs: false, train: null }) }],
                [{ key: 'dataset', type: 'select', label: 'Dataset', options: POINT_DATASETS.map(k => ({ value: k, label: DATASETS[k].label })), patch: v => ({ dataset: v, focus: null }), hidden: continuous },
                 { key: 'dist', type: 'select', label: 'Density', options: Object.entries(DISTS).map(([value, x]) => ({ value, label: x.label })), hidden: continuous }],
                [{ key: 'n', type: 'slider', label: 'Points', min: 40, max: 300, step: 10, hidden: continuous },
                 { key: 'ratio', type: 'segmented', label: 'Class 1 : each other', title: 'How many times as often class 1 appears as each other class',
                   options: [1, 2, 3, 4].map(r => ({ value: r, label: r + ':1', title: `Class 1 appears ${r} × as often as each other class` })), hidden: continuous }],
                [{ key: 'regions', type: 'toggle', label: 'Regions', hidden: continuous },
                 { type: 'button', icon: 'fa-random', label: 'New data', title: 'Draw another sample of this dataset', hidden: continuous, onClick: v => v.set(st => ({ seed: st.seed + 1 })) },
                 { type: 'button', icon: 'fa-undo', label: 'Reset', title: 'Back to the defaults', hidden: continuous,
                   onClick: v => v.set({ dataset: 'moons', seed: 1, n: 100, ratio: 1, dist: 'gaussian', regions: true, query: [0.5, 0.5], focus: null }) }],
            ],
        },
        fit: { el: '#nb-fit', render: renderFit },
        calc: { el: '#nb-calc', render: renderCalc },
    },
});

setMode(viz.state);
viz.on('change', setMode);
bindPlot(viz);
