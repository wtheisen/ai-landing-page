/**
 * Markov babbler, on the viz runtime (see VIZ_RUNTIME.md). The n-gram model, generation and the state are in
 * markov-babbler-model.js; the corpora in markov-babbler-corpora.js.
 *
 * Parts: badge, graph (figure: the context of the picked word, its candidates with their probabilities, and the draw
 * that chose one), text (the generated text; click a word to see how it was chosen), play (step through the words),
 * table (the candidates; click one to choose it), source (corpus, start word, custom text), settings (order, length),
 * stats (the Math tab). Group controls = play + source + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { CORPORA, CORPUS_ORDER, END, MIN_ORDER, MAX_ORDER, MIN_LEN, MAX_LEN, MAX_TEXT, STATE_VERSION, STATE_DEFAULTS,
         LEGACY_PARAMS, migrateState, normalizeState, derive, describe, tokenize } from './markov-babbler-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = w => (w === END ? '·' : w);
const pct = p => (p >= 0.995 ? '100%' : p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);
const MAX_SHOWN = 10;

/** Choose `word` at position i; later choices are dropped (what follows is drawn again). */
function choose(viz, i, word) {
    const picks = {};
    for (const [k, v] of Object.entries(viz.state.picks)) if (+k < i) picks[k] = v;
    picks[i] = word;
    viz.set({ picks, at: i });
}

// ---- the figure: context → candidates → the draw ----

let hits = [];

function renderGraph(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const hitAt = e => { const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; return hits.find(h => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) || null; };
        canvas.addEventListener('pointermove', e => {
            const h = hitAt(e);
            canvas.style.cursor = h && !readonly() ? 'pointer' : '';
            const w = h ? h.word : null;
            if (w !== viz.ui.hover) viz.setUI({ hover: w });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const h = hitAt(e); if (h) { stop(viz); choose(viz, viz.derived().at, h.word); }
        });
    }
    const st = d.step, cands = st.cands ? st.cands.slice(0, MAX_SHOWN) : [];
    const width = canvas.getBoundingClientRect().width || 600;
    const narrow = width < 480, rowH = narrow ? 24 : 26;
    const fanH = Math.max(3, cands.length) * rowH;
    const height = 14 + fanH + 80;
    canvas.style.aspectRatio = (width / height).toFixed(4);
    const { ctx, width: W, height: Ht } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, Ht);
    hits = [];
    const M = mono(), fs = narrow ? 12 : 13;

    if (!st.cands) {
        ctx.fillStyle = col('ink-soft'); ctx.font = `${fs}px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(`"${s.order === 1 ? st.word : d.steps.slice(0, s.order).map(x => x.word).join(' ')}" is the starting context:`, 10, Ht / 2 - 12);
        ctx.fillText(`a sentence beginning${s.start ? ` with "${s.start}"` : ''}, drawn from ${d.model.starts.length} in the corpus.`, 10, Ht / 2 + 10);
        el.querySelector('figcaption').textContent = 'Click a later word in the text to see how it was chosen.';
        return;
    }

    // the context, as a chain of boxes on the left
    ctx.font = `${fs}px ${M}`;
    const ctxWords = st.ctx.map(show), boxH = 24;
    const cw = ctxWords.map(w => ctx.measureText(w).width + 14);
    let ctxW = cw.reduce((a, b) => a + b, 0) + 4 * (cw.length - 1);
    const maxCtxW = narrow ? W * 0.42 : W * 0.38;
    const scale = ctxW > maxCtxW ? maxCtxW / ctxW : 1;
    const cy = 14 + fanH / 2;
    let x = 8;
    ctx.font = `${fs * Math.max(0.75, scale)}px ${M}`;
    ctxWords.forEach((w, i) => {
        const bw = cw[i] * scale;
        ctx.fillStyle = col('blue', 0.14); ctx.fillRect(x, cy - boxH / 2, bw, boxH);
        ctx.strokeStyle = col('blue', 0.7); ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, cy - boxH / 2 + 0.5, bw - 1, boxH - 1);
        ctx.fillStyle = col('ink'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(w, x + bw / 2, cy + 0.5);
        x += bw + 4;
    });
    const ctxRight = x - 4;
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(st.used < s.order ? `backed off to ${st.used} word${st.used === 1 ? '' : 's'}` : `context: last ${st.used} word${st.used === 1 ? '' : 's'}`, 8, cy + boxH / 2 + 4);

    // the candidates, fanned out on the right, edge width by probability
    const fanX = Math.max(ctxRight + (narrow ? 34 : 60), W * (narrow ? 0.5 : 0.48)), barMax = W - fanX - 64;
    const maxP = Math.max(...cands.map(c => c.p));
    cands.forEach((c, i) => {
        const y = 14 + i * rowH + rowH / 2, chosen = c.word === st.word, hov = viz.ui.hover === c.word && !readonly();
        ctx.strokeStyle = chosen ? col('gold-strong') : col('axis', 0.3 + 0.6 * c.p / maxP);
        ctx.lineWidth = 0.8 + 7 * c.p;
        ctx.beginPath(); ctx.moveTo(ctxRight + 2, cy); ctx.bezierCurveTo(ctxRight + (fanX - ctxRight) * 0.55, cy, ctxRight + (fanX - ctxRight) * 0.45, y, fanX - 4, y); ctx.stroke();
        ctx.font = `${chosen ? '600 ' : ''}${fs}px ${M}`;
        const tw = ctx.measureText(show(c.word)).width + 12;
        ctx.fillStyle = chosen ? col('gold', 0.45) : hov ? col('blue', 0.14) : col('surface');
        ctx.fillRect(fanX, y - rowH / 2 + 2, tw, rowH - 4);
        ctx.strokeStyle = col(chosen ? 'gold-strong' : 'axis'); ctx.lineWidth = chosen ? 1.8 : 1;
        ctx.strokeRect(fanX + 0.5, y - rowH / 2 + 2.5, tw - 1, rowH - 5);
        ctx.fillStyle = col('ink'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(show(c.word), fanX + 6, y + 0.5);
        const bx = fanX + tw + 6, bw = Math.max(1, (barMax - tw) * c.p / maxP);
        ctx.fillStyle = col(chosen ? 'gold' : 'blue', chosen ? 0.8 : 0.4); ctx.fillRect(bx, y - 4, bw, 8);
        ctx.fillStyle = col('ink-soft'); ctx.font = `11px ${M}`; ctx.fillText(`${pct(c.p)} (${c.count})`, bx + bw + 5, y + 0.5);
        hits.push({ word: c.word, x: fanX, y: y - rowH / 2, w: W - fanX, h: rowH });
    });
    if (st.cands.length > cands.length) {
        ctx.fillStyle = col('muted'); ctx.font = `10px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(`+ ${st.cands.length - cands.length} more (see the table)`, fanX, 14 + fanH + 1);
    }

    // the draw: the candidates laid end to end on 0…1, and where the random number fell
    const ry = 14 + fanH + 32, rx = 8, rw = W - 16, rh = 16;
    let acc = 0;
    st.cands.forEach((c, i) => {
        const x0 = rx + acc * rw, w = c.p * rw, chosen = c.word === st.word;
        ctx.fillStyle = chosen ? col('gold', 0.7) : col(i % 2 ? 'blue' : 'axis', i % 2 ? 0.25 : 0.2);
        ctx.fillRect(x0, ry, w, rh);
        ctx.strokeStyle = col('surface'); ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, ry + 0.5, w - 1, rh - 1);
        ctx.font = `10px ${M}`;
        if (w > ctx.measureText(show(c.word)).width + 6) { ctx.fillStyle = col('ink'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(show(c.word), x0 + w / 2, ry + rh / 2 + 0.5); }
        acc += c.p;
    });
    ctx.font = `10px ${M}`; ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(st.picked ? 'You chose this word; the draw was not used.' : `The draw: a random number u = ${st.u.toFixed(3)} lands in "${show(st.word)}".`, rx, ry - 3);
    if (!st.picked) {
        const ux = rx + st.u * rw;
        ctx.strokeStyle = col('red'); ctx.fillStyle = col('red'); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(ux, ry - 1); ctx.lineTo(ux, ry + rh + 6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ux, ry + rh + 2); ctx.lineTo(ux - 4, ry + rh + 9); ctx.lineTo(ux + 4, ry + rh + 9); ctx.closePath(); ctx.fill();
    }
    el.querySelector('figcaption').textContent = readonly() ? ''
        : `Word ${d.at + 1}. Click a candidate to choose it instead; everything after it is drawn again.`;
}

// ---- the generated text ----

function renderText(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const w = e.target.closest('[data-i]'); if (!w || readonly()) return;
            stop(viz); viz.set({ at: +w.dataset.i });
        });
    }
    const at = d.at, st = d.step, ctxFrom = st.cands ? at - st.ctx.length : -1, upto = s.sweep ? at : d.steps.length - 1;
    let cap = true, html = '';
    d.steps.slice(0, upto + 1).forEach((x, i) => {
        const cls = ['mb-w'];
        if (x.start) cls.push('mb-start');
        if (x.picked) cls.push('mb-picked');
        if (x.used && x.used < s.order) cls.push('mb-backoff');
        if (i >= ctxFrom && i < at) cls.push('mb-ctx');
        if (i === at) cls.push('mb-at');
        let t = x.word === END ? '.' : cap ? x.word[0].toUpperCase() + x.word.slice(1) : x.word;
        cap = x.word === END;
        html += (x.word === END ? '' : ' ') + `<span class="${cls.join(' ')}" data-i="${i}">${esc(t)}</span>`;
    });
    if (s.sweep && upto < d.steps.length - 1) html += ' <span class="mb-more">…</span>';
    el.innerHTML = `<p class="mb-text">${html.trim()}</p>`;
}

// ---- stepping ----

/** Animation speed 1–10 (the page's own setting, not saved); 5 is the old fixed pace. */
const pace = (viz, ms) => Math.round(ms * Math.pow(0.7, (viz.ui.speed || 5) - 5));
let timer = 0;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (timer) return stop(viz);
    const n = viz.derived().steps.length, s = viz.state;
    if (!s.sweep || s.at >= n - 1) viz.set({ at: Math.min(s.order, n - 1), sweep: true });
    viz.setUI({ playing: true });
    const tick = () => {
        const st = viz.state, m = viz.derived().steps.length;
        if (st.at >= m - 1) { stop(viz); return viz.set({ sweep: false }); }
        viz.set({ at: st.at + 1, sweep: true });
        timer = setTimeout(tick, pace(viz, 380));
    };
    timer = setTimeout(tick, pace(viz, 380));
}

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="mb-play"><span class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-success" data-act="roll" title="Generate new text (a new random draw)"><i class="fa fa-random"></i> Generate</button>'
            + '<button type="button" class="btn btn-default" data-act="prev" title="Previous word"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="next" title="Next word">Step <i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="all" title="Show all the text">All</button></span>'
            + '<button type="button" class="btn btn-default btn-sm" data-act="unpick" title="Forget the words you chose"><i class="fa fa-undo"></i> Undo choices</button>'
            + '<span class="mb-pos" role="status"></span></div>';
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            if (a === 'play') return play(viz);
            stop(viz);
            const st = viz.state, n = viz.derived().steps.length, at = viz.derived().at;
            if (a === 'roll') viz.set({ roll: (st.roll % 1e9) + 1, picks: {}, at: null, sweep: false });
            else if (a === 'unpick') viz.set({ picks: {} });
            else if (a === 'all') viz.set({ at: null, sweep: false });
            else if (a === 'next') viz.set(at >= n - 1 ? { at: null, sweep: false } : { at: at + 1, sweep: true });
            else viz.set({ at: Math.max(0, at - 1), sweep: true });
        });
    }
    el.querySelector('[data-act="play"]').innerHTML = viz.ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Play';
    el.querySelector('[data-act="prev"]').disabled = d.at === 0;
    el.querySelector('[data-act="next"]').disabled = d.at >= d.steps.length - 1 && !s.sweep;
    el.querySelector('[data-act="all"]').disabled = !s.sweep && s.at === null;
    el.querySelector('[data-act="unpick"]').disabled = !Object.keys(s.picks).length;
    el.querySelector('.mb-pos').textContent = `word ${d.at + 1} of ${d.steps.length}`;
}

// ---- the candidates table ----

function renderTable(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const r = e.target.closest('[data-w]'); if (!r || readonly()) return;
            stop(viz); choose(viz, viz.derived().at, r.dataset.w);
        });
    }
    const st = d.step;
    if (!st.cands) { el.innerHTML = '<p class="mb-empty">The starting context: no candidates. Pick a later word.</p>'; return; }
    const total = st.cands.reduce((a, c) => a + c.count, 0);
    el.innerHTML = `<div class="mb-table-head">After <strong>"${esc(st.ctx.map(show).join(' '))}"</strong> (${total} time${total === 1 ? '' : 's'} in the corpus)</div>`
        + '<table class="table table-condensed mb-table"><thead><tr><th>Next word</th><th>Count</th><th>P</th></tr></thead><tbody>'
        + st.cands.map(c => `<tr data-w="${esc(c.word)}" class="${c.word === st.word ? 'mb-chosen' : ''}" title="Choose this word"><td>${esc(show(c.word))}</td><td>${c.count}</td><td>${c.count}/${total} = ${c.p.toFixed(3)}</td></tr>`).join('')
        + '</tbody></table>';
}

// ---- the source: corpus, start word, custom text ----

let typing = 0;
function renderSource(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="mb-source">'
            + '<div class="vc vc-select"><label for="mb-corpus">Corpus</label><select id="mb-corpus" class="form-control input-sm">'
            + CORPUS_ORDER.map(k => `<option value="${k}">${CORPORA[k].label}</option>`).join('') + '<option value="custom">Your own text…</option></select></div>'
            + '<div class="vc vc-select"><label for="mb-start">Start with</label><select id="mb-start" class="form-control input-sm"></select></div></div>'
            + `<div class="mb-custom"><textarea class="form-control" rows="4" maxlength="${MAX_TEXT}" aria-label="Your own text" placeholder="Paste text here: a few paragraphs work best."></textarea>`
            + '<div class="mb-help"></div></div>';
        el.querySelector('#mb-corpus').addEventListener('change', e => {
            if (readonly()) return;
            stop(viz);
            const v = e.target.value;
            viz.set({ corpus: v, start: '', picks: {}, at: null, sweep: false, text: v === 'custom' && !viz.state.text ? CORPORA[viz.state.corpus]?.text || '' : viz.state.text });
        });
        el.querySelector('#mb-start').addEventListener('change', e => {
            if (readonly()) return;
            stop(viz); viz.set({ start: e.target.value, picks: {}, at: null, sweep: false });
        });
        const ta = el.querySelector('textarea');
        ta.addEventListener('input', () => {
            if (readonly()) { ta.value = viz.state.text; return; }
            clearTimeout(typing);
            typing = setTimeout(() => {
                if (tokenize(ta.value).filter(w => w !== END).length >= 10) { stop(viz); viz.set({ text: ta.value, start: '', picks: {}, at: null, sweep: false }); }
            }, 350);
        });
        ta.addEventListener('blur', () => { ta.value = viz.state.text; });
    }
    const corpus = el.querySelector('#mb-corpus'), start = el.querySelector('#mb-start');
    corpus.value = s.corpus; corpus.disabled = readonly();
    const opts = '<option value="">(random sentence)</option>' + d.startWords.map(w => `<option value="${esc(w)}">${esc(w)}</option>`).join('');
    if (start.dataset.opts !== opts) { start.innerHTML = opts; start.dataset.opts = opts; }
    start.value = s.start; start.disabled = readonly();
    const box = el.querySelector('.mb-custom');
    box.hidden = s.corpus !== 'custom';
    const ta = el.querySelector('textarea');
    if (document.activeElement !== ta && ta.value !== s.text) ta.value = s.text;
    ta.readOnly = readonly();
    el.querySelector('.mb-help').textContent = `${d.words} words, ${d.model.vocab.length - 1} different. Sentence ends (. ! ?) are kept; other punctuation is dropped.`;
}

// ---- the Math tab ----

function renderStats(el, s, d) {
    const st = d.step;
    let live = '';
    if (st.cands) {
        const total = st.cands.reduce((a, c) => a + c.count, 0), c = st.cands.find(x => x.word === st.word);
        const ctxT = st.ctx.map(show).join(' ');
        live = `<p class="mb-live"><code>P(${esc(show(st.word))} | ${esc(ctxT)}) = count(${esc(ctxT)} ${esc(show(st.word))}) / count(${esc(ctxT)}) = ${c.count} / ${total} = ${c.p.toFixed(3)}</code></p>`
            + `<p class="mb-live"><code>H = ${d.H.toFixed(3)} bits, perplexity 2<sup>H</sup> = ${Math.pow(2, d.H).toFixed(2)}</code></p>`
            + `<p class="formula-desc">${st.cands.length === 1 ? 'Only one word ever follows this context: no choice at all.' : `As uncertain as a fair choice among ${Math.pow(2, d.H).toFixed(1)} words.`}</p>`;
    }
    el.innerHTML = '<h4><i class="fa fa-superscript"></i> Conditional probability</h4>'
        + '<div class="math-formula-display"><code>P(w | context) = count(context w) / count(context)</code></div>'
        + (live || '<p class="formula-desc">Pick a word after the starting context to see its numbers.</p>')
        + '<div class="math-formula-display"><code>H = −Σ<sub>w</sub> P(w | context) log<sub>2</sub> P(w | context)</code></div>'
        + '<h4><i class="fa fa-copy"></i> Order and copying</h4>'
        + '<table class="table table-condensed mb-stats"><tbody>'
        + `<tr><td>Corpus</td><td>${d.words} words, ${d.model.vocab.length - 1} different</td></tr>`
        + `<tr><td>Contexts of ${s.order} word${s.order === 1 ? '' : 's'}</td><td>${d.contexts}</td></tr>`
        + `<tr><td>with only one next word</td><td><strong>${Math.round(d.singleShare * 100)}%</strong></td></tr>`
        + `<tr><td>Longest run copied from the corpus</td><td><strong>${d.copied}</strong> words of ${d.steps.length}</td></tr>`
        + (d.backedOff ? `<tr><td>Words drawn after backing off</td><td>${d.backedOff}</td></tr>` : '')
        + '</tbody></table>'
        + '<p class="formula-desc">A longer context makes the text more fluent but leaves fewer choices: with a small corpus, most contexts were seen once, and the babbler recites the corpus. Raise the order and watch the copied run grow.</p>';
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

const viz = defineViz({
    id: 'markov-babbler',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null, playing: false, speed: 5 },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'source', 'settings'] },
    views: {
        badge: { el: '#mb-badge', render: renderBadge },
        graph: { el: '#mb-graph', figure: true, render: renderGraph },
        text: { el: '#mb-text', render: renderText },
        play: { el: '#mb-play', render: renderPlay },
        table: { el: '#mb-table', render: renderTable },
        source: { el: '#mb-source', render: renderSource },
        settings: {
            el: '#mb-settings',
            controls: [
                [{ type: 'stepper', key: 'order', label: 'Context (words)', min: MIN_ORDER, max: MAX_ORDER, patch: v => ({ order: v, start: '', picks: {}, at: null, sweep: false }) },
                 { type: 'stepper', key: 'length', label: 'Length', min: MIN_LEN, max: MAX_LEN, step: 10, patch: v => ({ length: v, at: null, sweep: false }) }],
                [{ type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1 }],
            ],
        },
        stats: { el: '#mb-stats', render: renderStats },
    },
});

viz.on('change', (s, source) => { if (timer && source !== 'local') stop(viz); });
