/**
 * Bayesian belief networks, on the shared runtime (static/js/lib/viz-runtime.js). The networks, inference and the state
 * are in bbn-model.js. Parts: badge, settings (group controls), plot, evidence, calc, beliefs.
 */
import { defineViz, fitCanvas } from './lib/viz-runtime.js';
import { NETWORKS, STATE_VERSION, STATE_DEFAULTS, LEGACY_PARAMS, DROP_PARAMS, migrateState, normalizeState, derive, rowKeys, nodeOf,
         setCell } from './bbn-model.js';

const col = (name, a) => window.EAIColor(name, a);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mono = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).getPropertyValue('--viz-mono-font') || 'monospace'}`;
const sans = (px, bold) => `${bold ? 'bold ' : ''}${px}px ${getComputedStyle(document.body).fontFamily}`;
const ab = v => (v === 'True' ? 'T' : v === 'False' ? 'F' : v);
/** A probability as a percent with the places it needs: 0.1% shows, not 0%. */
export const pct = p => (p === null ? '–' : p === 0 ? '0%' : p === 1 ? '100%' : p < 0.001 ? (p * 100).toFixed(3) + '%' : p < 0.01 ? (p * 100).toFixed(2) + '%' : (p * 100).toFixed(1) + '%');
const num = p => (p === 0 ? '0' : p === 1 ? '1' : p < 0.001 ? p.toExponential(2) : p < 0.1 ? p.toFixed(4) : p.toFixed(3));
/** A CPT entry with the places it has (up to 4): 0.999 must not read as 1. */
const cell = p => { const s = String(parseFloat(p.toFixed(4))); return /\.\d$/.test(s) ? s + '0' : s; };

// ---- layout: layered by depth, in a world frame scaled to the canvas ----

const NW = 206, HEAD = 24, ROW = 20, CPT_HEAD = 16, CPT_ROW = 15, PAD = 6, GAP_X = 26, GAP_Y = 44, MARGIN = 14;
const nodeH = (net, n) => HEAD + n.values.length * ROW + PAD + CPT_HEAD + rowKeys(net, n).length * CPT_ROW + PAD;

const layouts = {};
function layout(net) {
    if (layouts[net]) return layouts[net];
    const nodes = NETWORKS[net].nodes, depth = {};
    const d = id => (depth[id] ??= Math.max(0, ...nodeOf(net, id).parents.map(p => d(p) + 1)));
    nodes.forEach(n => d(n.id));
    const layers = [];
    nodes.forEach(n => (layers[depth[n.id]] ||= []).push(n));
    const width = Math.max(...layers.map(l => l.length)) * (NW + GAP_X) - GAP_X + 2 * MARGIN;
    const pos = {};
    let y = MARGIN;
    for (const l of layers) {
        const h = Math.max(...l.map(n => nodeH(net, n))), lw = l.length * (NW + GAP_X) - GAP_X;
        l.forEach((n, i) => { pos[n.id] = { x: (width - lw) / 2 + i * (NW + GAP_X), y, h: nodeH(net, n) }; });
        y += h + GAP_Y;
    }
    return (layouts[net] = { pos, width, height: y - GAP_Y + MARGIN });
}

const fig = { k: 1, ox: 0, oy: 0, hits: [] };   // hits: rectangles in world coordinates, with what a tap there does

function renderPlot(el, s, d, viz) {
    const canvas = el.querySelector('canvas'), L = layout(s.network);
    canvas.style.aspectRatio = `${L.width} / ${L.height}`;
    const { ctx, width: W, height: H } = fitCanvas(canvas);
    const k = Math.min(W / L.width, H / L.height, 1.3);
    Object.assign(fig, { k, ox: (W - L.width * k) / 2, oy: (H - L.height * k) / 2, hits: [] });
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col('canvas'); ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(fig.ox, fig.oy); ctx.scale(k, k);
    const preview = viz.ui.preview, used = d.work ? new Set(d.work.ids) : null;
    for (const n of d.nodes) for (const p of n.parents) drawEdge(ctx, L.pos[p], L.pos[n.id], !used || (used.has(p) && used.has(n.id)));
    for (const n of d.nodes) drawNode(ctx, s, d, viz, n, L.pos[n.id], used && !used.has(n.id), preview);
    ctx.restore();
    el.querySelector('.bn-readout').textContent = readout(s, d);
}

function drawEdge(ctx, a, b, on) {
    const x1 = a.x + NW / 2, y1 = a.y + a.h, x2 = b.x + NW / 2, y2 = b.y - 3, my = (y1 + y2) / 2;
    ctx.strokeStyle = on ? col('axis') : col('grid'); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(x1, my, x2, my, x2, y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - 5, y2 - 9); ctx.lineTo(x2 + 5, y2 - 9); ctx.closePath(); ctx.fillStyle = on ? col('axis') : col('grid'); ctx.fill();
}

function drawNode(ctx, s, d, viz, n, P, faded, preview) {
    const ev = s.evidence[n.id], observed = ev !== undefined, post = d.post[n.id], prior = d.prior[n.id];
    ctx.save();
    if (faded) ctx.globalAlpha = 0.35;
    ctx.fillStyle = col('surface'); ctx.strokeStyle = observed ? col('green') : col('grid'); ctx.lineWidth = observed ? 2 : 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(P.x, P.y, NW, P.h, 5) : ctx.rect(P.x, P.y, NW, P.h); ctx.fill(); ctx.stroke();
    // header
    ctx.fillStyle = observed ? col('green', 0.85) : col('sunken'); ctx.fillRect(P.x + 1, P.y + 1, NW - 2, HEAD - 1);
    ctx.fillStyle = observed ? col('surface') : col('navy'); ctx.font = sans(12, true); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(n.name, P.x + 8, P.y + HEAD / 2 + 1);
    if (observed) { ctx.font = sans(10); ctx.textAlign = 'right'; ctx.fillText('observed', P.x + NW - 8, P.y + HEAD / 2 + 1); }
    // value rows: label (tap: observe it) | bar with the prior's tick | percent (tap: how is it computed?)
    const bx = P.x + 64, bw = NW - 64 - 58;
    n.values.forEach((v, i) => {
        const y = P.y + HEAD + i * ROW, p = post ? post[i] : null, q = s.query && s.query[0] === n.id && s.query[1] === i;
        const pv = preview && preview[n.id] === v, hov = viz.ui.hover;
        if (q) { ctx.fillStyle = col('gold', 0.3); ctx.fillRect(P.x + 1, y, NW - 2, ROW); }
        if (pv) { ctx.strokeStyle = col('purple'); ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.strokeRect(P.x + 3, y + 1, NW - 6, ROW - 2); ctx.setLineDash([]); }
        const hl = hov && hov[0] === n.id && hov[1] === i;
        ctx.fillStyle = observed && ev === i ? col('green') : hl === 'label' ? col('blue') : col('ink');
        ctx.font = sans(11, observed && ev === i); ctx.textAlign = 'left'; ctx.fillText(v, P.x + 8, y + ROW / 2);
        if (hov && hov[0] === n.id && hov[1] === i) { ctx.strokeStyle = col('blue', 0.6); ctx.lineWidth = 1; ctx.strokeRect(hov[2] === 'label' ? P.x + 3 : bx - 3, y + 2, hov[2] === 'label' ? 58 : NW - 64, ROW - 4); }
        ctx.fillStyle = col('grid', 0.6); ctx.fillRect(bx, y + 6, bw, ROW - 12);
        if (p !== null) { ctx.fillStyle = observed ? col('green', 0.8) : col('blue', 0.75); ctx.fillRect(bx, y + 6, bw * p, ROW - 12); }
        if (prior && !observed && Object.keys(s.evidence).length) {   // where it started
            const tx = bx + bw * prior[i]; ctx.strokeStyle = col('ink'); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(tx, y + 3); ctx.lineTo(tx, y + ROW - 3); ctx.stroke();
        }
        ctx.fillStyle = q ? col('gold-strong') : col('ink'); ctx.font = mono(10, q); ctx.textAlign = 'right'; ctx.fillText(pct(p), P.x + NW - 6, y + ROW / 2);
        fig.hits.push({ x0: P.x, x1: bx - 4, y0: y, y1: y + ROW, act: 'label', node: n.id, i });
        fig.hits.push({ x0: bx - 4, x1: P.x + NW, y0: y, y1: y + ROW, act: 'query', node: n.id, i });
    });
    // the CPT: parents' values, then P(each value | them); tap a cell to change it
    const cy = P.y + HEAD + n.values.length * ROW + PAD, cols = n.parents.length + n.values.length, cw = (NW - 12) / cols, cx0 = P.x + 6;
    ctx.strokeStyle = col('grid'); ctx.lineWidth = 1; ctx.strokeRect(cx0, cy, NW - 12, CPT_HEAD + rowKeys(s.network, n).length * CPT_ROW);
    ctx.fillStyle = col('sunken'); ctx.fillRect(cx0 + 0.5, cy + 0.5, NW - 13, CPT_HEAD - 1);
    ctx.font = sans(9, true); ctx.textAlign = 'center'; ctx.fillStyle = col('ink-soft');
    n.parents.forEach((p, j) => ctx.fillText(nodeOf(s.network, p).short, cx0 + (j + 0.5) * cw, cy + CPT_HEAD / 2));
    n.values.forEach((v, j) => ctx.fillText(n.parents.length ? `${ab(v)}` : `P(${ab(v)})`, cx0 + (n.parents.length + j + 0.5) * cw, cy + CPT_HEAD / 2));
    const edits = (s.cpt && s.cpt[n.id]) || {}, ed = viz.ui.editing;
    rowKeys(s.network, n).forEach((key, r) => {
        const y = cy + CPT_HEAD + r * CPT_ROW, pvals = key ? key.split(',') : [];
        const live = preview && n.parents.every((p, j) => preview[p] === pvals[j]) && preview[n.id] !== undefined;
        if (live) { ctx.fillStyle = col('purple', 0.14); ctx.fillRect(cx0 + 0.5, y, NW - 13, CPT_ROW); }
        ctx.font = mono(9); ctx.fillStyle = col('muted');
        pvals.forEach((v, j) => ctx.fillText(ab(v), cx0 + (j + 0.5) * cw, y + CPT_ROW / 2));
        d.cpts[n.id][key].forEach((p, j) => {
            const x = cx0 + (n.parents.length + j) * cw, on = live && n.values[j] === preview[n.id], edited = !!edits[key];
            const isEd = ed && ed.node === n.id && ed.key === key && ed.i === j;
            if (isEd) { ctx.fillStyle = col('gold', 0.4); ctx.fillRect(x + 1, y + 1, cw - 2, CPT_ROW - 2); }
            ctx.font = mono(9, on || edited); ctx.fillStyle = on ? col('purple') : edited ? col('gold-text') : col('ink');
            ctx.fillText(cell(p), x + cw / 2, y + CPT_ROW / 2);
            fig.hits.push({ x0: x, x1: x + cw, y0: y, y1: y + CPT_ROW, act: 'cpt', node: n.id, key, i: j, cx: x + cw / 2, cy: y + CPT_ROW / 2 });
        });
    });
    ctx.restore();
}

function readout(s, d) {
    if (d.impossible) return 'This evidence is impossible under the network (P(e) = 0): no posterior exists. Remove an observation.';
    const obs = Object.entries(s.evidence).map(([id, i]) => `${nodeOf(s.network, id).name} = ${nodeOf(s.network, id).values[i]}`);
    if (!obs.length) return 'No evidence: every bar is a prior. Tap a value’s name to observe it; tap a percentage to see how it is computed.';
    return `Given ${obs.join(', ')} (P(e) = ${num(d.pe)}). The black tick on each bar is the prior.`;
}

function bindPlot(viz) {
    const fig0 = document.querySelector('#bn-plot'), canvas = fig0.querySelector('canvas'), box = fig0.querySelector('.bn-editor'), input = box.querySelector('input');
    const hitAt = e => {
        const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left - fig.ox) / fig.k, y = (e.clientY - r.top - fig.oy) / fig.k;
        return fig.hits.find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
    };
    const close = () => { box.hidden = true; if (viz.ui.editing) viz.setUI({ editing: null }); };
    canvas.addEventListener('pointermove', e => {
        const h = hitAt(e), cur = viz.ui.hover, next = h && h.act !== 'cpt' ? [h.node, h.i, h.act] : null;
        canvas.style.cursor = h ? 'pointer' : 'default';
        if (JSON.stringify(next) !== JSON.stringify(cur)) viz.setUI({ hover: next });
    });
    canvas.addEventListener('pointerleave', () => { if (viz.ui.hover) viz.setUI({ hover: null }); });
    canvas.addEventListener('pointerdown', e => {
        const h = hitAt(e);
        if (!h) return close();
        if (h.act === 'label') {
            close();
            viz.set(s => { const ev = { ...s.evidence }; if (ev[h.node] === h.i) delete ev[h.node]; else ev[h.node] = h.i; return { evidence: ev }; });
        } else if (h.act === 'query') {
            close();
            viz.set(s => ({ query: s.query && s.query[0] === h.node && s.query[1] === h.i ? null : [h.node, h.i] }));
        } else {
            e.preventDefault();   // the canvas would take the focus from the input
            const n = nodeOf(viz.state.network, h.node), pv = h.key ? h.key.split(',') : [];
            const given = n.parents.map((p, j) => `${nodeOf(viz.state.network, p).short}=${ab(pv[j])}`).join(', ');
            box.querySelector('label').textContent = `P(${n.short}=${ab(n.values[h.i])}${given ? ' | ' + given : ''})`;
            input.value = viz.derived().cpts[h.node][h.key][h.i];
            box.style.left = (fig.ox + h.cx * fig.k) + 'px'; box.style.top = (fig.oy + (h.cy + 22) * fig.k) + 'px';
            box.hidden = false; viz.setUI({ editing: { node: h.node, key: h.key, i: h.i } });
            input.focus(); input.select();
        }
    });
    const commit = () => {
        const ed = viz.ui.editing;
        if (!ed || box.hidden) return;
        const v = parseFloat(input.value);
        close();
        if (!Number.isFinite(v) || v < 0 || v > 1) return;
        viz.set(s => {
            const row = setCell(viz.derived().cpts[ed.node][ed.key], ed.i, v), cpt = JSON.parse(JSON.stringify(s.cpt || {}));
            (cpt[ed.node] ||= {})[ed.key] = row;
            return { cpt };
        });
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
    input.addEventListener('blur', () => setTimeout(commit, 0));
}

// ---- the other views ----

function renderBadge(el, s, d) { el.textContent = `${d.nodes.length} nodes · ${d.observed} observed${d.edited ? ' · CPT edited' : ''}`; }

function renderEvidence(el, s, d, viz) {
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.addEventListener('click', e => { const b = e.target.closest('[data-node]'); if (b) viz.set(st => { const ev = { ...st.evidence }; delete ev[b.dataset.node]; return { evidence: ev }; }); });
    }
    const chips = Object.entries(s.evidence).map(([id, i]) => { const n = nodeOf(s.network, id);
        return `<button type="button" class="bn-chip" data-node="${id}" title="Stop observing ${esc(n.name)}">${esc(n.name)} = <b>${esc(n.values[i])}</b> <i class="fa fa-xmark" aria-hidden="true"></i></button>`; });
    el.innerHTML = `<span class="bn-ev-label">Evidence</span>${chips.join('') || '<span class="bn-none">none: tap a value’s name in a node</span>'}`;
}

/** P(Q = q | e) worked out: Bayes’ rule, one sum per value of Q over the hidden ancestors, then normalising. */
function renderCalc(el, s, d, viz) {
    if (!s.query) { el.innerHTML = '<p class="bn-empty"><i class="fa fa-hand-pointer"></i> Tap a percentage in any node to see how that probability is computed from the CPTs.</p>'; return; }
    const net = s.network, [qid, qi] = s.query, Q = nodeOf(net, qid), w = d.work, q = Q.values[qi];
    const evs = Object.entries(s.evidence).filter(([id]) => id !== qid).map(([id, i]) => `${nodeOf(net, id).short}=${ab(nodeOf(net, id).values[i])}`);
    const given = evs.length ? ' | ' + evs.join(', ') : '';
    if (s.evidence[qid] !== undefined) {
        el.innerHTML = `<p class="bn-empty">${esc(Q.name)} is observed (= ${esc(Q.values[s.evidence[qid]])}), so P(${esc(Q.short)} = ${esc(q)}) is ${s.evidence[qid] === qi ? 1 : 0}. Tap its name again to stop observing it.</p>`;
        return;
    }
    const head = `P(${Q.short}=${ab(q)}${given})`;
    let html = `<div class="bn-calc-head"><span class="bn-q">${esc(head)}</span><span class="bn-ans">${w.pe > 0 ? pct(w.post[qi]) : 'undefined'}</span></div>`;
    html += `<p class="bn-step"><b>1. Bayes’ rule.</b> ${esc(head)} = P(${esc(Q.short)}=${esc(ab(q))}, e) / P(e), and P(e) is the sum of P(${esc(Q.short)}=v, e) over every value v.</p>`;
    html += `<p class="bn-step"><b>2. Sum the joint.</b> Each P(${esc(Q.short)}=v, e) adds up the product of the CPT entries over every value of the hidden variables`
        + (w.hidden.length ? ` (${w.hidden.map(id => esc(nodeOf(net, id).name)).join(', ')})` : ' (here there are none)') + '.'
        + (w.skipped.length ? ` ${w.skipped.map(id => esc(nodeOf(net, id).name)).join(', ')} ${w.skipped.length > 1 ? 'are' : 'is'} left out: nothing below ${w.skipped.length > 1 ? 'them is' : 'it is'} observed, so ${w.skipped.length > 1 ? 'their' : 'its'} values sum to 1 (faded in the network).` : '')
        + ' Hover a row to see its values in the network.</p>';
    w.groups.forEach((g, gi) => {
        html += `<div class="bn-group${gi === qi ? ' bn-group-q' : ''}"><div class="bn-group-head">P(${esc(Q.short)}=${esc(ab(g.value))}, e)</div><table class="table table-condensed bn-terms"><thead><tr>`
            + w.hidden.map(id => `<th>${esc(nodeOf(net, id).short)}</th>`).join('') + '<th>product of the CPT entries</th><th>=</th></tr></thead><tbody>';
        g.rows.forEach((r, ri) => {
            const f = r.factors.map(x => `<span title="${esc(`P(${nodeOf(net, x.id).short}=${ab(x.value)}${x.given.length ? ' | ' + x.given.map(([p, v]) => `${nodeOf(net, p).short}=${ab(v)}`).join(', ') : ''})`)}">${cell(x.p)}</span>`).join(' × ');
            html += `<tr data-row="${gi}:${ri}">` + w.hidden.map(id => `<td>${esc(ab(r.assign[id]))}</td>`).join('') + `<td class="bn-f">${f}</td><td>${num(r.p)}</td></tr>`;
        });
        html += `<tr class="bn-sum"><td colspan="${w.hidden.length + 1}">sum</td><td>${num(g.sum)}</td></tr></tbody></table></div>`;
    });
    html += `<p class="bn-step"><b>3. Normalise.</b> P(e) = ${w.groups.map(g => num(g.sum)).join(' + ')} = ${num(w.pe)}. `
        + (w.pe > 0 ? `So ${esc(head)} = ${num(w.groups[qi].sum)} / ${num(w.pe)} = <b>${num(w.post[qi])}</b> (${pct(w.post[qi])}).` : 'The evidence is impossible: there is nothing to divide by.') + '</p>';
    el.innerHTML = html;
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        const set = tr => { const ref = tr && tr.dataset.row, cur = viz.ui.previewRef; if (ref === cur) return;
            if (!ref) return viz.setUI({ preview: null, previewRef: null });
            const [gi, ri] = ref.split(':').map(Number); viz.setUI({ preview: viz.derived().work.groups[gi].rows[ri].assign, previewRef: ref }); };
        el.addEventListener('pointerover', e => set(e.target.closest('tr[data-row]')));
        el.addEventListener('pointerleave', () => set(null));
    }
    if (viz.ui.previewRef) { const tr = el.querySelector(`tr[data-row="${viz.ui.previewRef}"]`); if (tr) tr.classList.add('bn-on'); }
}

function renderBeliefs(el, s, d) {
    let html = '<table class="table table-condensed bn-beliefs"><thead><tr><th>Variable</th><th>Value</th><th>Prior</th><th>Now</th><th></th></tr></thead><tbody>';
    for (const n of d.nodes) n.values.forEach((v, i) => {
        const a = d.prior[n.id][i], b = d.post[n.id] ? d.post[n.id][i] : null, diff = b === null ? 0 : b - a;
        const arrow = s.evidence[n.id] !== undefined ? '<span class="bn-obs">observed</span>' : Math.abs(diff) < 5e-4 ? '' : diff > 0 ? `<span class="bn-up">▲ ${pct(diff)}</span>` : `<span class="bn-down">▼ ${pct(-diff)}</span>`;
        html += `<tr${i === 0 ? ' class="bn-first"' : ''}><td>${i === 0 ? esc(n.name) : ''}</td><td>${esc(v)}</td><td>${pct(a)}</td><td>${pct(b)}</td><td>${arrow}</td></tr>`;
    });
    el.innerHTML = html + '</tbody></table>';
}

// ---- the visualizer ----

const viz = defineViz({
    id: 'bbn',
    version: STATE_VERSION,
    state: STATE_DEFAULTS,
    ui: { hover: null, preview: null, previewRef: null, editing: null },
    legacy: LEGACY_PARAMS,
    dropParams: DROP_PARAMS,
    migrate: migrateState,
    normalize: normalizeState,
    derive,
    groups: { controls: ['settings'] },
    views: {
        badge: { el: '#bn-badge', render: renderBadge },
        settings: {
            el: '#bn-settings',
            controls: [[
                { key: 'network', type: 'select', label: 'Network', options: Object.entries(NETWORKS).map(([value, n]) => ({ value, label: n.label })),
                  patch: v => ({ network: v, evidence: {}, cpt: null, query: null }) },
                { type: 'button', icon: 'fa-rotate-left', label: 'Clear evidence', disabled: s => !Object.keys(s.evidence).length, onClick: v => v.set({ evidence: {} }) },
                { type: 'button', icon: 'fa-undo', label: 'Undo CPT edits', title: 'Back to the network’s own tables', hidden: s => !s.cpt, onClick: v => v.set({ cpt: null }) },
            ]],
        },
        plot: { el: '#bn-plot', figure: true, render: renderPlot },
        evidence: { el: '#bn-evidence', render: renderEvidence },
        calc: { el: '#bn-calc', render: renderCalc },
        beliefs: { el: '#bn-beliefs', render: renderBeliefs },
    },
});

bindPlot(viz);
