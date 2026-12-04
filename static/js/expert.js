/**
 * Expert systems, on the shared runtime (static/js/lib/viz-runtime.js). The rule bases, the inference and the state are
 * in expert-model.js. Parts: badge, settings, goal, plot, facts, play (group controls = settings + goal + facts + play),
 * rules, log.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { KBS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState, derive, factOf, isDerived, observables,
         derivedFacts, ruleOf, cond, cycleFact } from './expert-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const font = (px, bold, mono) => `${bold ? 'bold ' : ''}${px}px ${mono ? (getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace') : getComputedStyle(document.body).fontFamily}`;
const L = (kb, id) => (factOf(kb, id) || { label: id }).label;
const TF = v => (v ? 'true' : 'false');
const condText = (kb, c) => (c.value ? L(kb, c.fact) : `not ${L(kb, c.fact)}`);
export const ruleText = (kb, id) => { const r = ruleOf(kb, id); return `IF ${r[2].map(c => condText(kb, cond(c))).join(' AND ')} THEN ${L(kb, r[3])}`; };

/** What a step does, in words. */
export function describe(st, s) {
    const kb = s.kb, f = id => L(kb, id);
    switch (st.type) {
        case 'start': return st.n ? `Forward chaining from ${st.n} known fact${st.n === 1 ? '' : 's'}: each pass checks every rule that has not fired yet.` : 'Forward chaining with no facts: nothing can fire. Tap the facts on the left to set them.';
        case 'pass': return `Pass ${st.k}: the last pass derived something, so the rules that have not fired are checked again.`;
        case 'check': return `Check ${st.rule}: ${ruleText(kb, st.rule)}.`;
        case 'fail': return st.reason === 'unknown' ? `${st.rule} cannot fire: ${f(st.cond.fact)} is unknown.` : `${st.rule} cannot fire: it needs ${f(st.cond.fact)} to be ${TF(st.cond.value)}, and it is ${TF(!st.cond.value)}.`;
        case 'match': return `${st.rule} matches: every condition holds.`;
        case 'fire': return `${st.rule} fires: ${f(st.fact)} is now true.`;
        case 'done': return `No rule can fire: done. ${st.found.length ? `Concluded: ${st.found.map(f).join(', ')}.` : 'No final conclusion.'}`;
        case 'goal': return `Goal: prove ${f(st.fact)}.`;
        case 'known': return `${f(st.fact)} is already known: ${TF(st.value)}.`;
        case 'rules-for': return `${st.rules.length} rule${st.rules.length === 1 ? '' : 's'} conclude${st.rules.length === 1 ? 's' : ''} ${f(st.fact)}: ${st.rules.join(', ')}. Try them in order.`;
        case 'try-rule': return `Try ${st.rule}: ${ruleText(kb, st.rule)}.`;
        case 'need': return `${st.rule} needs ${condText(kb, st.cond)}.`;
        case 'cond-ok': return `${condText(kb, st.cond)}: known. ✓`;
        case 'cond-proved': return `${f(st.cond.fact)}: proved. ✓`;
        case 'cond-fail': return st.reason === 'mismatch' ? `${f(st.cond.fact)} is ${TF(!st.cond.value)}: ${st.rule} fails.`
            : st.reason === 'unknown' ? `${f(st.cond.fact)} must be false, but nobody said so: ${st.rule} fails.` : `${f(st.cond.fact)} cannot be proved: ${st.rule} fails.`;
        case 'ask': return `${f(st.fact)} is unknown and no rule concludes it: the system would have to ask.`;
        case 'rule-ok': return `${st.rule} succeeds: ${f(st.fact)} is proved.`;
        case 'rule-fail': return `${st.rule} fails for ${f(st.fact)}.`;
        case 'proved': return `${f(st.fact)} is proved.`;
        case 'failed': return `${f(st.fact)} cannot be proved from these facts.${st.asked.length ? ` It would need: ${st.asked.map(f).join(', ')}.` : ''}`;
        default: return '';
    }
}

// ---- the graph: columns of facts and rules, left to right ----

const FW = 86, RW = 34, NH = 20, GAP = 30, ROW = 26, M = 10;
const layouts = {};
function layout(kb) {
    if (layouts[kb]) return layouts[kb];
    const K = KBS[kb], level = {};
    observables(kb).forEach(id => { level[id] = 0; });
    for (let changed = true; changed;) {
        changed = false;
        for (const r of K.rules) {
            const ls = r[2].map(c => level[cond(c).fact]);
            if (ls.some(x => x === undefined)) continue;
            const l = Math.max(...ls) + 1;
            if (!(level[r[3]] >= l)) { level[r[3]] = l; changed = true; }
        }
    }
    const top = Math.max(...Object.values(level)), cols = [];
    for (let c = 0; c <= 2 * top; c++) cols.push([]);
    K.facts.forEach(f => cols[2 * level[f[0]]].push({ kind: 'fact', id: f[0] }));
    K.rules.forEach(r => cols[2 * level[r[3]] - 1].push({ kind: 'rule', id: r[0] }));
    // neighbours, to order each column by the mean row of what it connects to
    const nb = {};
    const link = (a, b) => { (nb[a] ||= []).push(b); (nb[b] ||= []).push(a); };
    K.rules.forEach(r => { r[2].forEach(c => link('r:' + r[0], 'f:' + cond(c).fact)); link('r:' + r[0], 'f:' + r[3]); });
    const key = n => (n.kind === 'rule' ? 'r:' : 'f:') + n.id, rank = {};
    const setRanks = () => cols.forEach(c => c.forEach((n, i) => { rank[key(n)] = i / Math.max(1, c.length - 1); }));
    setRanks();
    const mean = (n, side) => { const xs = (nb[key(n)] || []).filter(k => side(k)).map(k => rank[k]); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : rank[key(n)]; };
    const colOf = {};
    cols.forEach((c, ci) => c.forEach(n => { colOf[key(n)] = ci; }));
    for (let it = 0; it < 4; it++) {
        for (let ci = 1; ci < cols.length; ci++) { cols[ci].sort((a, b) => mean(a, k => colOf[k] < ci) - mean(b, k => colOf[k] < ci)); setRanks(); }
        for (let ci = cols.length - 2; ci >= 0; ci--) { cols[ci].sort((a, b) => mean(a, k => colOf[k] > ci) - mean(b, k => colOf[k] > ci)); setRanks(); }
    }
    const rows = Math.max(...cols.map(c => c.length)), height = rows * ROW + 2 * M, pos = {};
    let x = M;
    cols.forEach((c, ci) => {
        const w = ci % 2 ? RW : FW, gapY = (height - 2 * M) / c.length;
        c.forEach((n, i) => { pos[key(n)] = { x, y: M + (i + 0.5) * gapY - NH / 2, w }; });
        x += w + GAP;
    });
    return (layouts[kb] = { pos, width: x - GAP + M, height });
}

const fig = { k: 1, ox: 0, oy: 0, hits: [] };

/** Which rule and fact a step is about. */
function focus(st) {
    return { rule: st.rule || null, fact: st.fact || (st.cond && st.cond.fact) || null };
}

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), G = layout(s.kb), st = d.at, kb = s.kb;
    canvas.style.aspectRatio = `${G.width} / ${G.height}`;
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const k = Math.min(W / G.width, H / G.height, 1.6);
    Object.assign(fig, { k, ox: (W - G.width * k) / 2, oy: (H - G.height * k) / 2, hits: [] });
    ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(fig.ox, fig.oy); ctx.scale(k, k);
    const fo = focus(st), hov = viz.ui.hover, fired = new Set(st.fired), stack = new Set(st.stack), asked = new Set(st.asked);
    const failNow = (st.type === 'fail' || st.type === 'cond-fail' || st.type === 'rule-fail') ? st.rule : null;
    const failCond = st.cond && (st.type === 'fail' || st.type === 'cond-fail') ? st.cond.fact : null;
    // edges
    for (const r of KBS[kb].rules) {
        const R = G.pos['r:' + r[0]], hot = fo.rule === r[0] || (hov && hov[0] === 'rule' && hov[1] === r[0]);
        for (const c of r[2].map(cond)) {
            const F = G.pos['f:' + c.fact];
            const bad = hot && failCond === c.fact && failNow === r[0];
            ctx.strokeStyle = bad ? col('red') : hot ? col('gold-strong') : fired.has(r[0]) ? col('green', 0.6) : col('grid');
            ctx.lineWidth = hot ? 2 : 1; ctx.setLineDash(c.value ? [] : [4, 3]);
            curve(ctx, F.x + F.w, F.y + NH / 2, R.x, R.y + NH / 2);
            ctx.setLineDash([]);
            if (!c.value) { ctx.fillStyle = ctx.strokeStyle; ctx.font = font(10, true); ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText('¬', R.x - 2, R.y + NH / 2 - 7); }
        }
        const C = G.pos['f:' + r[3]];
        ctx.strokeStyle = hot ? col('gold-strong') : fired.has(r[0]) ? col('green') : col('grid'); ctx.lineWidth = hot || fired.has(r[0]) ? 2 : 1;
        curve(ctx, R.x + R.w, R.y + NH / 2, C.x - 4, C.y + NH / 2);
        ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.moveTo(C.x, C.y + NH / 2); ctx.lineTo(C.x - 6, C.y + NH / 2 - 4); ctx.lineTo(C.x - 6, C.y + NH / 2 + 4); ctx.closePath(); ctx.fill();
    }
    // rules
    for (const r of KBS[kb].rules) {
        const R = G.pos['r:' + r[0]], cur = fo.rule === r[0], bad = failNow === r[0];
        ctx.fillStyle = bad ? col('red', 0.25) : cur ? col('gold', 0.55) : fired.has(r[0]) ? col('green', 0.3) : col('surface');
        ctx.strokeStyle = bad ? col('red') : cur ? col('gold-strong') : fired.has(r[0]) ? col('green') : col('axis'); ctx.lineWidth = cur || bad ? 2 : 1;
        box(ctx, R.x, R.y, R.w, NH, 3);
        ctx.fillStyle = col('ink'); ctx.font = font(10, cur, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(r[0], R.x + R.w / 2, R.y + NH / 2 + 1);
        fig.hits.push({ x: R.x, y: R.y, w: R.w, kind: 'rule', id: r[0] });
    }
    // facts
    for (const fct of KBS[kb].facts) {
        const id = fct[0], F = G.pos['f:' + id], v = st.wm[id], init = id in s.facts, der = isDerived(kb, id);
        const isGoal = s.mode === 'backward' && d.goal === id, cur = fo.fact === id && !fo.rule || (fo.fact === id && ['need', 'cond-ok', 'cond-proved', 'cond-fail', 'fail'].includes(st.type));
        let bg = col('surface'), bd = col('grid'), fg = col('muted');
        if (init && v === true) { bg = col('blue', 0.18); bd = col('blue'); fg = col('ink'); }
        else if (init && v === false) { bg = col('red', 0.1); bd = col('red', 0.7); fg = col('ink'); }
        else if (v === true) { bg = col('green', 0.28); bd = col('green'); fg = col('ink'); }
        else if (der) { fg = col('ink-soft'); bd = col('axis'); }
        ctx.fillStyle = bg; ctx.strokeStyle = cur ? col('gold-strong') : stack.has(id) ? col('purple') : bd; ctx.lineWidth = cur || stack.has(id) ? 2.5 : 1;
        ctx.setLineDash(asked.has(id) && !(id in st.wm) ? [4, 3] : []);
        if (asked.has(id) && !(id in st.wm)) ctx.strokeStyle = col('gold-strong');
        box(ctx, F.x, F.y, F.w, NH, NH / 2);
        ctx.setLineDash([]);
        const mark = v === true ? '✓ ' : v === false ? '✗ ' : asked.has(id) ? '? ' : '';
        ctx.fillStyle = fg; ctx.font = font(10.5, der || cur); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(fit(ctx, mark + fct[1], F.w - 8), F.x + F.w / 2, F.y + NH / 2 + 1);
        if (isGoal) { ctx.fillStyle = col('purple'); ctx.font = font(11, true); ctx.textAlign = 'right'; ctx.fillText('◎', F.x - 3, F.y + NH / 2 + 1); }
        if (hov && hov[0] === 'fact' && hov[1] === id) { ctx.strokeStyle = col('blue'); ctx.lineWidth = 1; ctx.strokeRect(F.x - 2, F.y - 2, F.w + 4, NH + 4); }
        fig.hits.push({ x: F.x, y: F.y, w: F.w, kind: 'fact', id });
    }
    ctx.restore();
    el.querySelector('.ex-readout').textContent = readout(s, d, viz);
    el.querySelector('.ex-stack').textContent = s.mode === 'backward' && st.stack.length ? 'Proving: ' + st.stack.map(id => L(kb, id)).join(' ← ') : '';
}

function curve(ctx, x1, y1, x2, y2) { const mx = (x1 + x2) / 2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(mx, y1, mx, y2, x2, y2); ctx.stroke(); }
function box(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke(); }
function fit(ctx, t, w) { if (ctx.measureText(t).width <= w) return t; while (t.length > 2 && ctx.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; }

function readout(s, d, viz) {
    const h = viz.ui.hover, kb = s.kb;
    if (h && h[0] === 'rule') return `${h[1]} (${ruleOf(kb, h[1])[1]}): ${ruleText(kb, h[1])}.`;
    if (h && h[0] === 'fact') {
        const id = h[1], v = d.at.wm[id], der = isDerived(kb, id);
        if (!der) return `${L(kb, id)}: ${id in s.facts ? TF(s.facts[id]) : 'unknown'}. Tap to cycle unknown → true → false.`;
        const by = d.why[id] && d.at.derived.includes(id) ? ` (by ${d.why[id]}: ${ruleText(kb, d.why[id])})` : '';
        return `${L(kb, id)}: ${v === true ? 'true' + by : 'not derived yet'}.` + (s.mode === 'backward' ? ' Tap to make it the goal.' : '');
    }
    return describe(d.at, s);
}

function bindPlot(viz) {
    const canvas = document.querySelector('#ex-plot canvas');
    const hitAt = e => {
        const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left - fig.ox) / fig.k, y = (e.clientY - r.top - fig.oy) / fig.k;
        return fig.hits.find(h => x >= h.x - 2 && x <= h.x + h.w + 2 && y >= h.y - 3 && y <= h.y + NH + 3);
    };
    canvas.addEventListener('pointermove', e => {
        const h = hitAt(e), next = h ? [h.kind, h.id] : null, cur = viz.ui.hover;
        canvas.style.cursor = h && (h.kind === 'fact' && (!isDerived(viz.state.kb, h.id) || viz.state.mode === 'backward')) ? 'pointer' : 'default';
        if (JSON.stringify(next) !== JSON.stringify(cur)) viz.setUI({ hover: next });
    });
    canvas.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    canvas.addEventListener('pointerdown', e => {
        const h = hitAt(e);
        if (!h || h.kind !== 'fact') return;
        const s = viz.state;
        if (!isDerived(s.kb, h.id)) viz.set({ facts: cycleFact(s.facts, h.id), step: 0 });
        else if (s.mode === 'backward') viz.set({ goal: h.id, step: 0 });
    });
}

// ---- the other views ----

function renderBadge(el, s, d) {
    const n = Object.keys(s.facts).length, end = d.steps[d.n - 1];
    el.textContent = `${n} fact${n === 1 ? '' : 's'} · ` + (d.finished ? (s.mode === 'forward' ? (end.found.length ? end.found.map(id => L(s.kb, id)).join(', ') : 'no conclusion') : end.type === 'proved' ? 'proved' : 'not proved') : `step ${d.t + 1} / ${d.n}`);
}

function renderGoal(el, s, d, viz) {
    if (el.dataset.kb !== s.kb) {
        el.dataset.kb = s.kb;
        const goals = KBS[s.kb].goals, mid = derivedFacts(s.kb).filter(id => !goals.includes(id));
        el.innerHTML = '<div class="vc vc-select"><label for="ex-goal-sel">Goal</label><select id="ex-goal-sel" class="form-control input-sm">'
            + `<optgroup label="Conclusions">${goals.map(id => `<option value="${id}">${esc(L(s.kb, id))}</option>`).join('')}</optgroup>`
            + (mid.length ? `<optgroup label="Intermediate">${mid.map(id => `<option value="${id}">${esc(L(s.kb, id))}</option>`).join('')}</optgroup>` : '') + '</select></div>';
        el.querySelector('select').addEventListener('change', e => viz.set({ goal: e.target.value, step: 0 }));
    }
    el.firstChild.hidden = s.mode !== 'backward';   // the inner element: an embedded part is display: block whatever [hidden] says
    el.querySelector('select').value = d.goal;
}

function renderFacts(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-f]');
            if (b) viz.set(st => ({ facts: cycleFact(st.facts, b.dataset.f), step: 0 }));
            if (e.target.closest('[data-clear]')) viz.set({ facts: {}, step: 0 });
        });
        el.addEventListener('pointerover', e => { const b = e.target.closest('[data-f]'); const next = b ? ['fact', b.dataset.f] : null; if (JSON.stringify(next) !== JSON.stringify(viz.ui.hover)) viz.setUI({ hover: next }); });
        el.addEventListener('pointerleave', () => viz.setUI({ hover: null }));
    }
    const chip = id => { const v = s.facts[id], st = v === true ? 't' : v === false ? 'f' : 'u';
        return `<button type="button" class="ex-chip ex-${st}" data-f="${id}" title="${esc(L(s.kb, id))}: ${v === undefined ? 'unknown' : TF(v)}. Tap to change."><span class="ex-mark">${v === true ? '✓' : v === false ? '✗' : '?'}</span>${esc(L(s.kb, id))}</button>`; };
    const der = d.at.derived;
    el.innerHTML = `<div class="ex-chips">${observables(s.kb).map(chip).join('')}</div>`
        + `<div class="ex-derived"><span class="ex-dlabel">Derived${d.finished ? '' : ' so far'}:</span> ${der.length ? der.map(id => `<span class="ex-dchip">${esc(L(s.kb, id))}</span>`).join('') : '<span class="ex-none">nothing</span>'}`
        + `<button type="button" class="btn btn-default btn-xs ex-clear" data-clear ${Object.keys(s.facts).length ? '' : 'disabled'}><i class="fa fa-eraser"></i> Clear facts</button></div>`;
}

function renderRules(el, s, d) {
    const st = d.at, fo = focus(st), fired = new Set(st.fired), failNow = ['fail', 'cond-fail', 'rule-fail'].includes(st.type) ? st.rule : null;
    el.innerHTML = '<ol class="ex-rules">' + KBS[s.kb].rules.map(r => {
        const cls = failNow === r[0] ? 'ex-r-fail' : fo.rule === r[0] ? 'ex-r-cur' : fired.has(r[0]) ? 'ex-r-fired' : '';
        return `<li class="${cls}"><span class="ex-rid">${r[0]}</span><span class="ex-rname">${esc(r[1])}</span><span class="ex-rtext">IF ${r[2].map(c => `<b>${esc(condText(s.kb, cond(c)))}</b>`).join(' AND ')} THEN <b>${esc(L(s.kb, r[3]))}</b></span></li>`;
    }).join('') + '</ol>';
}

function renderLog(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => { const li = e.target.closest('[data-t]'); if (li) viz.set({ step: +li.dataset.t }); });
    }
    el.innerHTML = '<ol class="ex-log">' + d.steps.slice(0, d.t + 1).map((st, t) => `<li data-t="${t}" class="ex-log-${st.type}${t === d.t ? ' ex-log-now' : ''}" style="padding-left:${0.4 + 0.9 * Math.max(0, st.stack.length - 1)}em"><span class="ex-log-n">${t + 1}</span>${esc(describe(st, s))}</li>`).join('') + '</ol>';
    const now = el.querySelector('.ex-log-now'), box = el.closest('.ex-log-box') || el;
    if (now && box.scrollHeight > box.clientHeight) box.scrollTop = now.offsetTop - box.clientHeight + now.offsetHeight + 8;
}

// ---- the visualizer ----

const restart = { step: 0 };
const viz = defineViz({
    id: 'expert',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { playing: false, speed: 6, hover: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings', 'goal', 'facts', 'play'] },
    views: {
        badge: { el: '#ex-badge', render: renderBadge },
        settings: {
            el: '#ex-settings',
            controls: [[
                { key: 'kb', type: 'select', label: 'Rules', options: Object.entries(KBS).map(([value, k]) => ({ value, label: k.label })), patch: v => ({ kb: v, facts: {}, goal: null, ...restart }) },
                { key: 'mode', type: 'segmented', label: 'Chaining', options: [{ value: 'forward', label: 'Forward', icon: 'fa-arrow-right' }, { value: 'backward', label: 'Backward', icon: 'fa-arrow-left' }],
                  patch: v => ({ mode: v, ...restart }) },
            ]],
        },
        goal: { el: '#ex-goal', render: renderGoal },
        plot: { el: '#ex-plot', figure: true, render: renderPlot },
        facts: { el: '#ex-facts', render: renderFacts },
        play: {
            el: '#ex-play',
            controls: [[
                { type: 'playback', key: 'step', count: (s, d) => d.n, doneLabel: 'finished' },
                { key: 'speed', type: 'slider', label: 'Speed', min: 1, max: 10, step: 1 },
            ]],
        },
        rules: { el: '#ex-rules', render: renderRules },
        log: { el: '#ex-log', render: renderLog },
    },
});

bindPlot(viz);
