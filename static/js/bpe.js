/**
 * BPE visualizer, on the viz runtime (see VIZ_RUNTIME.md). Training, encoding and the state are in bpe-model.js.
 *
 * Parts: badge, corpus (figure: every word as its current tokens; the pair the next merge takes outlined), play (step
 * through the merges), pairs (the pair counts now), rules (the merges learned, click one to go there), encode
 * (tokenize a new word with the rules so far), words (the custom corpus), settings, vocab (the Vocabulary tab),
 * math (the Math tab). Group controls = play + words + settings.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { EOW, PRESETS, PRESET_ORDER, MAX_MERGES, MAX_WORD_LEN, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, migrateState,
         normalizeState, derive, describe, parseWords } from './bpe-model.js';

const col = (name, a) => window.EAIColor(name, a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const readonly = () => document.documentElement.hasAttribute('data-readonly');
const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--viz-mono-font').trim() || 'monospace';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const chip = (t, cls = '') => `<span class="bpe-chip${t.length > 1 ? ' bpe-merged' : ''}${t === EOW || t.endsWith(EOW) ? ' bpe-eow' : ''} ${cls}">${esc(t)}</span>`;
const pairText = p => `${p.a} + ${p.b}`;

// ---- the corpus: each word as its tokens ----

let geo = null;

function layout(ctx, d, width) {
    const M = mono(), fs = clamp(width / 34, 11, 19), ch = fs * 1.7, pad = fs * 0.45, gap = 3;
    ctx.font = `${fs}px ${M}`;
    const groups = [];
    let x = 8, y = 8;
    const rowGap = fs * 0.9, groupGap = fs * 1.4;
    d.types.forEach((t, i) => {
        const tk = d.at.tokens[i];
        const countW = t.count > 1 ? ctx.measureText(`×${t.count}`).width + 4 : 0;
        const widths = tk.map(s => ctx.measureText(s).width + 2 * pad);
        const w = widths.reduce((a, b) => a + b, 0) + gap * (tk.length - 1) + countW;
        if (x > 8 && x + w > width - 8) { x = 8; y += ch + rowGap; }
        let cx = x;
        const chips = tk.map((s, j) => { const c = { s, x: cx, w: widths[j] }; cx += widths[j] + gap; return c; });
        groups.push({ i, x, y, w, chips, countX: cx - gap + 4 });
        x += w + groupGap;
    });
    return { fs, ch, groups, height: y + ch + 10 };
}

function renderCorpus(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        const groupAt = e => {
            if (!geo) return null;
            const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            return geo.groups.find(g => x >= g.x - 3 && x <= g.x + g.w + 3 && y >= g.y - 3 && y <= g.y + geo.ch + 3) || null;
        };
        canvas.addEventListener('pointermove', e => {
            const g = groupAt(e);
            canvas.style.cursor = g && !readonly() ? 'pointer' : '';
            const word = g ? g.i : null;
            if (word !== viz.ui.word) viz.setUI({ word });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ word: null }));
        canvas.addEventListener('pointerdown', e => {
            if (readonly() || e.button !== 0) return;
            const g = groupAt(e);
            if (g) viz.set({ probe: viz.derived().types[g.i].word });
        });
    }
    const width = canvas.getBoundingClientRect().width || 600;
    const probe = document.createElement('canvas').getContext('2d');
    geo = layout(probe, d, width);
    canvas.style.aspectRatio = (width / geo.height).toFixed(4);
    const { ctx, width: W, height: Ht } = fitCanvas(canvas);
    geo = layout(ctx, d, W);
    ctx.clearRect(0, 0, W, Ht);
    const M = mono(), { fs, ch } = geo;
    const hp = viz.ui.pair, next = d.next, last = d.last;
    for (const g of geo.groups) {
        const t = d.types[g.i];
        if (viz.ui.word === g.i && !readonly()) { ctx.fillStyle = col('ink', 0.05); ctx.fillRect(g.x - 4, g.y - 4, g.w + 8, ch + 8); }
        g.chips.forEach((c, j) => {
            const merged = c.s.length > 1, fresh = last && c.s === last.merged;
            ctx.fillStyle = fresh ? col('gold', 0.42) : merged ? col('blue', 0.16) : col('surface');
            ctx.fillRect(c.x, g.y, c.w, ch);
            ctx.strokeStyle = col(merged ? 'blue' : 'axis', merged ? 0.6 : 1); ctx.lineWidth = 1;
            ctx.strokeRect(c.x + 0.5, g.y + 0.5, c.w - 1, ch - 1);
            ctx.fillStyle = c.s === EOW ? col('muted') : col('ink');
            ctx.font = `${fs}px ${M}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(c.s, c.x + c.w / 2, g.y + ch / 2 + 0.5);
        });
        // the pair the next merge takes (or the hovered pair), outlined across both tokens
        for (const [p, colour, dash] of [[next, 'gold-strong', null], [hp, 'red', [3, 2]]]) {
            if (!p) continue;
            for (let j = 0; j + 1 < g.chips.length; j++) {
                if (g.chips[j].s === p.a && g.chips[j + 1].s === p.b) {
                    const a = g.chips[j], b = g.chips[j + 1];
                    ctx.strokeStyle = col(colour); ctx.lineWidth = 2.2; if (dash) ctx.setLineDash(dash);
                    ctx.strokeRect(a.x - 2, g.y - 2, b.x + b.w - a.x + 4, ch + 4); ctx.setLineDash([]);
                    j++;   // the next merge does not overlap
                }
            }
        }
        if (t.count > 1) {
            ctx.fillStyle = col('muted'); ctx.font = `${fs * 0.82}px ${M}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.fillText(`×${t.count}`, g.countX, g.y + ch / 2 + 0.5);
        }
    }
    el.querySelector('figcaption').textContent = readonly() ? ''
        : d.next ? `Outlined: ${pairText(d.next)}, the pair the next merge takes (${d.next.count} times). Click a word to tokenize it below.`
            : 'No merges left. Click a word to tokenize it below.';
}

// ---- stepping through the merges ----

/** Animation speed 1–10 (the page's own setting, not saved); 5 is the old fixed pace. */
const pace = (viz, ms) => Math.round(ms * Math.pow(0.7, (viz.ui.speed || 5) - 5));
let timer = 0;
function stop(viz) { clearTimeout(timer); timer = 0; if (viz.ui.playing) viz.setUI({ playing: false }); }
function play(viz) {
    if (timer) return stop(viz);
    if (viz.derived().done) viz.set({ step: 0 });
    viz.setUI({ playing: true });
    const tick = () => {
        if (viz.derived().done) return stop(viz);
        viz.set({ step: viz.state.step + 1 });
        if (viz.derived().done) return stop(viz);
        timer = setTimeout(tick, pace(viz, 900));
    };
    timer = setTimeout(tick, pace(viz, 500));
}

function renderPlay(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="bpe-play"><span class="btn-group btn-group-sm">'
            + '<button type="button" class="btn btn-default" data-act="first" title="Back to characters"><i class="fa fa-fast-backward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="prev" title="Undo one merge"><i class="fa fa-step-backward"></i></button>'
            + '<button type="button" class="btn btn-primary" data-act="play"></button>'
            + '<button type="button" class="btn btn-default" data-act="next" title="Make the next merge">Merge <i class="fa fa-step-forward"></i></button>'
            + '<button type="button" class="btn btn-default" data-act="last" title="Make every merge"><i class="fa fa-fast-forward"></i></button></span>'
            + '<span class="bpe-pos" role="status"></span></div>';
        el.addEventListener('click', e => {
            const a = e.target.closest('[data-act]')?.dataset.act; if (!a || readonly()) return;
            if (a === 'play') return play(viz);
            stop(viz);
            const st = viz.state, n = viz.derived().n;
            viz.set({ step: a === 'first' ? 0 : a === 'last' ? n : clamp(st.step + (a === 'next' ? 1 : -1), 0, n) });
        });
    }
    el.querySelector('[data-act="play"]').innerHTML = viz.ui.playing ? '<i class="fa fa-pause"></i> Pause' : '<i class="fa fa-play"></i> Run';
    el.querySelectorAll('[data-act="first"],[data-act="prev"]').forEach(b => { b.disabled = s.step === 0; });
    el.querySelectorAll('[data-act="next"],[data-act="last"]').forEach(b => { b.disabled = d.done; });
    el.querySelector('.bpe-pos').innerHTML = `merge ${s.step} of ${d.n}`
        + (d.last ? ` · made <strong>${esc(d.last.merged)}</strong>` : '')
        + (d.next ? ` · next: ${esc(pairText(d.next))}` : ' · done');
}

// ---- pair counts ----

function renderPairs(el, s, d, viz) {
    const canvas = el.querySelector('canvas');
    const pairs = [...d.at.pairs].sort((a, b) => b.count - a.count).slice(0, 12);   // a stable sort keeps first-seen order on ties
    if (!canvas.dataset.bound) {
        canvas.dataset.bound = '1';
        canvas.addEventListener('pointermove', e => {
            const b = canvas.getBoundingClientRect(), i = Math.floor((e.clientY - b.top - 6) / (canvas._rowH || 20));
            const p = canvas._pairs?.[i] || null;
            const cur = viz.ui.pair;
            if ((p && p.a + '\t' + p.b) !== (cur && cur.a + '\t' + cur.b)) viz.setUI({ pair: p ? { a: p.a, b: p.b } : null });
        });
        canvas.addEventListener('pointerleave', () => viz.setUI({ pair: null }));
    }
    const rowH = 20, height = 12 + Math.max(1, pairs.length) * rowH;
    const width = canvas.getBoundingClientRect().width || 300;
    canvas.style.aspectRatio = (width / height).toFixed(4);
    const { ctx, width: W, height: Ht } = fitCanvas(canvas);
    ctx.clearRect(0, 0, W, Ht);
    canvas._pairs = pairs; canvas._rowH = rowH;
    const M = mono(), max = Math.max(1, ...pairs.map(p => p.count));
    ctx.font = `12px ${M}`;
    const labelW = Math.min(W * 0.45, Math.max(60, ...pairs.map(p => ctx.measureText(pairText(p)).width + 12)));
    if (!pairs.length) {
        ctx.fillStyle = col('muted'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText('No pairs left: every word is one token.', 4, 16);
    }
    pairs.forEach((p, i) => {
        const y = 6 + i * rowH, best = d.next && p.a === d.next.a && p.b === d.next.b;
        const hov = viz.ui.pair && viz.ui.pair.a === p.a && viz.ui.pair.b === p.b;
        ctx.fillStyle = col(best ? 'ink' : 'ink-soft'); ctx.font = `${best ? '600 ' : ''}12px ${M}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(pairText(p), labelW - 6, y + rowH / 2);
        const bw = (W - labelW - 34) * p.count / max;
        ctx.fillStyle = best ? col('gold', 0.85) : hov ? col('red', 0.55) : col('blue', 0.45);
        ctx.fillRect(labelW, y + 3, Math.max(1, bw), rowH - 6);
        ctx.fillStyle = col('ink-soft'); ctx.font = `11px ${M}`; ctx.textAlign = 'left';
        ctx.fillText(String(p.count), labelW + bw + 5, y + rowH / 2);
    });
    el.querySelector('.bpe-pairs-note').textContent = d.at.pairs.length > pairs.length ? `Top ${pairs.length} of ${d.at.pairs.length} pairs.` : `${d.at.pairs.length} pairs.`;
}

// ---- the merges learned ----

function renderRules(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const li = e.target.closest('[data-i]'); if (!li || readonly()) return;
            stop(viz); viz.set({ step: +li.dataset.i + 1 });
        });
    }
    el.innerHTML = d.n ? '<ol class="bpe-rules">' + d.rules.map((r, i) =>
        `<li data-i="${i}" class="${i < s.step ? 'bpe-done' : 'bpe-later'}${i === s.step ? ' bpe-next' : ''}${i === s.step - 1 ? ' bpe-last' : ''}" title="Go to after this merge">`
        + `${chip(r.a)}<span class="bpe-plus">+</span>${chip(r.b)}<span class="bpe-arrow">→</span>${chip(r.merged)}<span class="bpe-count">${r.count}</span></li>`).join('') + '</ol>'
        : '<p class="bpe-empty">No pairs to merge.</p>';
}

// ---- tokenize a new word ----

function renderEncode(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="bpe-encode-row"><label for="bpe-probe">Word</label>'
            + `<input id="bpe-probe" type="text" class="form-control input-sm" maxlength="${MAX_WORD_LEN}" autocomplete="off" spellcheck="false">`
            + '<span class="bpe-result" role="status"></span></div><ol class="bpe-trace"></ol>';
        const inp = el.querySelector('input');
        inp.addEventListener('input', () => {
            if (readonly()) { inp.value = viz.state.probe; return; }
            const w = inp.value.toLowerCase().replace(/[^a-z0-9']/g, '');
            if (w) viz.set({ probe: w });
        });
        inp.addEventListener('blur', () => { inp.value = viz.state.probe; });
    }
    const inp = el.querySelector('input');
    if (document.activeElement !== inp && inp.value !== s.probe) inp.value = s.probe;
    inp.readOnly = readonly();
    const known = d.types.some(t => t.word === s.probe);
    el.querySelector('.bpe-result').innerHTML = `${d.enc.tokens.map(t => chip(t)).join('')} <span class="bpe-n">${d.enc.tokens.length} token${d.enc.tokens.length === 1 ? '' : 's'}${known ? ', in the corpus' : ', not in the corpus'}</span>`;
    el.querySelector('.bpe-trace').innerHTML = d.enc.trace.map(t =>
        `<li>${t.rule === null ? '<span class="bpe-why">characters</span>' : `<span class="bpe-why">rule ${t.rule + 1}: ${esc(pairText(d.rules[t.rule]))}</span>`}${t.tokens.map(x => chip(x)).join('')}</li>`).join('')
        + (s.step === 0 ? '<li class="bpe-empty">No rules learned yet: make a merge.</li>' : '');
}

// ---- the custom corpus ----

function renderWords(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.innerHTML = '<div class="bpe-words"><label for="bpe-words-input">Words</label>'
            + '<input id="bpe-words-input" type="text" class="form-control input-sm" autocomplete="off" spellcheck="false" placeholder="low×5 lower×2 newest×6 widest×3">'
            + '<div class="bpe-help">Separate words with spaces or commas; <code>word×3</code> repeats a word.</div></div>';
        const inp = el.querySelector('input');
        inp.addEventListener('input', () => {
            if (readonly()) { inp.value = viz.state.words; return; }
            if (parseWords(inp.value).length) { stop(viz); viz.set({ words: inp.value, step: 0 }); }
        });
        inp.addEventListener('blur', () => { inp.value = viz.state.words; });
    }
    const box = el.querySelector('.bpe-words');
    box.hidden = s.corpus !== 'custom';
    const inp = el.querySelector('input');
    if (document.activeElement !== inp && inp.value !== s.words) inp.value = s.words;
    inp.readOnly = readonly();
}

// ---- the Vocabulary and Math tabs ----

function renderVocab(el, s, d) {
    const { base, merged } = d.vocab;
    el.innerHTML = `<h4><i class="fa fa-book"></i> Vocabulary: ${base.length + merged.length} tokens</h4>`
        + `<p class="formula-desc">${base.length} base symbols (every character in the corpus, and <code>_</code> for the end of a word), then one token per merge.</p>`
        + `<div class="bpe-vocab">${base.map(t => chip(t)).join('')}</div>`
        + (merged.length ? `<div class="bpe-vocab bpe-vocab-merged">${merged.map((t, i) => chip(t, i === merged.length - 1 ? 'bpe-newest' : '')).join('')}</div>`
            : '<p class="bpe-empty">No merges yet.</p>');
}

function renderMath(el, s, d) {
    const p = d.next;
    let freq = '';
    if (p) {
        const terms = [];
        d.types.forEach((t, i) => {
            const tk = d.at.tokens[i]; let n = 0;
            for (let j = 0; j + 1 < tk.length; j++) if (tk[j] === p.a && tk[j + 1] === p.b) n++;
            if (n) terms.push(`${n > 1 ? n + '·' : ''}${t.count} (${esc(t.word)})`);
        });
        freq = `<p class="bpe-live"><code>freq(${esc(p.a)}, ${esc(p.b)}) = ${terms.join(' + ')} = ${p.count}</code></p>`;
    }
    el.innerHTML = '<h4><i class="fa fa-superscript"></i> Pair frequency</h4>'
        + '<div class="math-formula-display"><code>freq(a, b) = Σ<sub>w</sub> count(w) · (times a b appears in w)</code></div>'
        + (freq || '<p class="formula-desc">No pairs left.</p>')
        + '<h4><i class="fa fa-compress"></i> Compression</h4>'
        + '<div class="math-formula-display"><code>ratio = tokens at the start / tokens now</code></div>'
        + `<p class="bpe-live"><code>${d.initial} / ${d.total} = ${d.ratio.toFixed(2)}×</code></p>`
        + (d.last ? `<p class="formula-desc">The last merge removed ${d.last.count} tokens: every occurrence of the pair became one.</p>` : '')
        + '<h4><i class="fa fa-book"></i> Vocabulary</h4>'
        + '<div class="math-formula-display"><code>|V<sub>k</sub>| = |V<sub>0</sub>| + k</code></div>'
        + `<p class="bpe-live"><code>${d.vocab.base.length} + ${s.step} = ${d.vocab.base.length + s.step}</code></p>`
        + '<p class="formula-desc">Real tokenizers start from the 256 bytes rather than characters, so any text can be encoded, and run tens of thousands of merges on a huge corpus (GPT-2: 50,000).</p>';
}

function renderBadge(el, s, d) { el.textContent = describe(s, d); }

// ---- the page ----

const viz = defineViz({
    id: 'bpe',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { word: null, pair: null, playing: false, speed: 5 },
    legacy: LEGACY_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['play', 'words', 'settings'] },
    views: {
        badge: { el: '#bpe-badge', render: renderBadge },
        corpus: { el: '#bpe-corpus', figure: true, render: renderCorpus },
        play: { el: '#bpe-play', render: renderPlay },
        pairs: { el: '#bpe-pairs', render: renderPairs },
        rules: { el: '#bpe-rules', render: renderRules },
        encode: { el: '#bpe-encode', render: renderEncode },
        words: { el: '#bpe-words', render: renderWords },
        settings: {
            el: '#bpe-settings',
            controls: [
                [{ type: 'select', key: 'corpus', label: 'Corpus', options: [...PRESET_ORDER.map(k => ({ value: k, label: PRESETS[k].label })), { value: 'custom', label: 'Your own words…' }],
                   patch: (v, st) => ({ corpus: v, step: 0, words: v === 'custom' && !st.words ? PRESETS[st.corpus]?.text || '' : st.words }) },
                 { type: 'stepper', key: 'max', label: 'Merges', min: 1, max: MAX_MERGES }],
                [{ type: 'slider', key: 'speed', label: 'Speed', min: 1, max: 10, step: 1 }],
            ],
        },
        vocab: { el: '#bpe-vocab', render: renderVocab },
        math: { el: '#bpe-math', render: renderMath },
    },
});

viz.on('change', (s, source) => { if (timer && source !== 'local') stop(viz); });
