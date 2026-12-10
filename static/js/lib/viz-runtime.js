/**
 * viz-runtime: the shared runtime for visualizer pages (see VIZ_RUNTIME.md).
 *
 *   const viz = defineViz({
 *     id: 'knn', version: 1,
 *     state: {...},            // shared state: URLs, eai-state / eai-set-state / eai-changed, mirroring
 *     ui: {...},               // local UI state (tool mode, playing, hover): never leaves the page
 *     normalize(state) {...},  // optional: clamp / repair a state (controls clamp their own keys first)
 *     derive(state) {...},     // pure model output, recomputed when the state changes
 *     views: { plot: { el, figure: true, render(el, state, derived, viz) }, controls: { el, controls: [...] } },
 *     legacy: { 'old-url-param': 'stateKey' },
 *   });
 *   viz.set({ k: 5 }); viz.setUI({ mode: 'add' }); viz.get(); viz.on('change', fn); await viz.ready;
 *
 * URLs: ?state=<b64 JSON> (the old EAIFigure encoding), ?embed=1|viz|fig as before, and
 * ?embed=part&parts=plot,controls[&layout=row] to show named parts alone. In ?embed=fig the figure fills the frame,
 * its plot as large as it fits, and the other parts it shows (&parts=, by default "caption": the figure's caption and
 * legend) in one column below it or beside it (&side=right|left, &sw= that column's share of the width in percent).
 * Messages (from the parent frame, or the page itself when top-level): eai-get-state, eai-set-state,
 * eai-snapshot {part?}. Posted: eai-ready {v: 2, parts, state}, eai-state, eai-snapshot, and eai-changed {state}
 * after a local change (never after a remote one, so two mirrored copies cannot loop).
 *
 * A page that keeps its own state (an older page moved onto the runtime without a rebuild) passes page instead of
 * state and controls:
 *   defineViz({ id, version: 1, page: { get(), set(state), resize() }, views: { plot: { el, figure: true } },
 *               groups: { controls: ['data', 'fit'] }, legacyParams: true, dropParams: ['regression-data'] });
 * page.get() returns the page's state; page.set(state) applies a saved one (missing fields keep their defaults);
 * page.resize() redraws after a part moves or the window changes size. The runtime notices a change by comparing
 * page.get() after each input event and twice a second (for animations), or at once when the page calls
 * page.notify(). legacyParams applies the old URLStateManager params (dataset-select=…) once, before ?state=.
 */
import { renderControls } from './viz-controls.js';

// ---- pure helpers (tested in tests/viz-runtime.test.cjs) ----

export function encodeState(o) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeState(t) {
    try { return JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(t).replace(/-/g, '+').replace(/_/g, '/'))))); }
    catch (e) { return null; }
}

/** Read a query string: embed mode, the parts asked for, their layout, ?state= and the other params. */
export function parseQuery(search) {
    const p = new URLSearchParams(search || '');
    const embed = p.get('embed');
    const parts = (p.get('parts') || '').split(',').map(s => s.trim()).filter(Boolean);
    const params = {};
    p.forEach((v, k) => { if (!['embed', 'parts', 'layout', 'state', 'dpr', 'theme', 'readonly', 'side', 'sw'].includes(k)) params[k] = v; });
    const side = ['left', 'right'].includes(p.get('side')) ? p.get('side') : 'below';
    const sw = Math.min(60, Math.max(15, Number(p.get('sw')) || 30));
    return { embed, parts, layout: p.get('layout') === 'row' ? 'row' : 'stack', readonly: p.get('readonly') === '1', side, sw,
             state: p.has('state') ? decodeState(p.get('state')) : null, params };
}

/** Turn an old URLStateManager param value into the type of the default it replaces. */
function coerce(v, like) {
    if (typeof like === 'boolean') return v === '1' || v === 'true' || v === 'on';
    if (typeof like === 'number') { const n = Number(v); return Number.isFinite(n) ? n : like; }
    return v;
}

/**
 * Read a saved state of any version: never rejected. A state's version is its v (none = 0, the format from before
 * the page had versions). migrate(state, fromVersion) maps an older state to the current one; then only the keys the
 * page knows are kept, and any it lacks come from base (the defaults).
 */
export function migrateState(raw, { version = 1, migrate } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const from = Number.isInteger(raw.v) ? raw.v : 0;
    let s = { ...raw };
    if (migrate && from < version) { try { s = migrate(s, from) || s; } catch (e) { console.warn('[viz-runtime] migrate failed; using the fields as they are', e); } }
    delete s.v;
    return s;
}

export function adoptState(base, raw, opts = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...base };
    const s = migrateState(raw, opts);
    const out = { ...base };
    for (const k of Object.keys(base)) if (k in s && s[k] !== undefined) out[k] = s[k];
    return out;
}

/** Start from the defaults, then old-style params through the legacy map, then ?state= (which wins). */
export function initialState(defaults, query, legacy = {}, opts = {}) {
    const s = { ...defaults };
    for (const [param, key] of Object.entries(legacy)) {
        if (query.params[param] !== undefined && key in defaults) s[key] = coerce(query.params[param], defaults[key]);
    }
    return query.state ? adoptState(s, query.state, opts) : s;
}

/** Clamp and validate the keys that controls own: a stepper stays an integer in range, a select stays one of its options. */
export function clampByControls(state, controls) {
    const s = { ...state };
    for (const c of controls) {
        if (!c.key || !(c.key in s)) continue;
        const v = s[c.key];
        if (c.type === 'stepper' || c.type === 'slider') {
            let n = Number(v);
            if (!Number.isFinite(n)) n = c.default ?? c.min ?? 0;
            if (c.min !== undefined) n = Math.max(c.min, n);
            if (typeof c.max === 'number') n = Math.min(c.max, n);   // a max(state) is the page's normalize's to keep
            if (c.type === 'stepper') n = Math.round(n);
            s[c.key] = n;
        } else if ((c.type === 'select' || c.type === 'segmented') && c.options) {
            if (!c.options.some(o => o.value === v)) s[c.key] = c.options[0].value;
        } else if (c.type === 'toggle') {
            s[c.key] = !!v;
        }
    }
    return s;
}

export function flatControls(views) {
    const out = [];
    const walk = list => list.forEach(c => Array.isArray(c) ? walk(c) : c.part ? walk(c.controls) : out.push(c));
    Object.values(views).forEach(v => v.controls && walk(v.controls));
    return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The parts to show: names asked for, a group name standing for its parts, unknown names dropped, no repeats. */
export function expandParts(asked, known, groups = {}) {
    const out = [];
    asked.forEach(n => (groups[n] || [n]).forEach(m => { if (known.includes(m) && !out.includes(m)) out.push(m); }));
    return out;
}

// ---- canvas helper for views ----

/** Size a canvas's backing store to its CSS box at the device pixel ratio; returns a context in CSS pixels. */
export function fitCanvas(canvas) {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width: r.width, height: r.height };
}

/** The infoTabs() macro's button tabs (each page used to wire these itself). */
export function bindInfoTabs(root) {
    root.querySelectorAll('.info-panel-tabs').forEach(group => {
        if (group.dataset.bound) return;
        group.dataset.bound = '1';
        const body = group.closest('.panel').querySelector('.info-panel-body');
        group.addEventListener('click', e => {
            const btn = e.target.closest('[data-tab]');
            if (!btn) return;
            group.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b === btn));
            body.querySelectorAll(':scope > .info-tab-content').forEach(p => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
        });
    });
}

// ---- the runtime ----

export function defineViz(spec) {
    const F = window.EAIFigure || { mode: null, post: (m) => window.parent.postMessage(m, '*') };
    F.managed = true;                                       // base.njk's timers and listener step aside
    const query = parseQuery(location.search);
    if (F.pendingState) F.pendingState();                   // base.njk decoded ?state= too; it's ours now
    const views = spec.views || {};
    const controls = flatControls(views);
    const uiKeys = new Set(Object.keys(spec.ui || {}));
    // the page's normalize first (it may map an old value, e.g. dataset blobs3 -> blobs), then the controls clamp their keys
    const normalize = s => clampByControls(spec.normalize ? spec.normalize(s) : s, controls.filter(c => !uiKeys.has(c.key)));

    const version = spec.version || 1, versioning = { version, migrate: spec.migrate };
    const page = spec.page || null;                     // a page that keeps its own state (see the top of this file)
    const pageState = () => { const { v, ...s } = page.get() || {}; return s; };
    let state = page ? null : normalize(initialState(spec.state, query, spec.legacy, versioning));
    let lastPage = null, settleUntil = 0;              // page mode: the state last seen, as JSON
    const dropParams = new Set([...Object.keys(spec.legacy || {}), ...(spec.dropParams || [])]);
    let ui = { ...(spec.ui || {}) };
    let derived = null, derivedFor = null, frame = 0, changedFrame = 0, urlTimer = 0, ready = false;
    const queue = [], listeners = { change: [] };
    const els = {}, controlSets = {}, groups = { ...(spec.groups || {}) };

    const viz = {
        id: spec.id,
        version,
        get: () => JSON.parse(JSON.stringify({ v: version, ...(page ? pageState() : state) })),   // what leaves the page always carries its version
        get state() { return page ? pageState() : state; },
        get ui() { return ui; },
        derived() { if (derivedFor !== state) { derived = spec.derive ? spec.derive(state) : null; derivedFor = state; } return derived; },
        /** Load a saved or mirrored state, of any version; fields it lacks take the defaults. */
        load(raw, opts = {}) {
            if (!page) return viz.set(adoptState(spec.state, raw, versioning), { source: 'remote', ...opts });
            try { page.set(migrateState(raw, versioning)); } catch (e) { console.warn('[viz-runtime] the page could not apply a state', e); }
            settleUntil = performance.now() + 700;      // what the page does next on its own (rounding, easing) is not news
            commit(opts.source || 'remote');
        },
        /** Page mode: say the page's state may have changed (it is compared, so a call that changes nothing sends nothing). */
        changed() { if (page) commit('local'); },
        set(patch, opts = {}) {
            if (page) { page.set({ ...pageState(), ...((typeof patch === 'function' ? patch(pageState()) : patch) || {}) }); return commit(opts.source || 'local'); }
            const { v, ...p } = (typeof patch === 'function' ? patch(state) : patch) || {};
            const next = normalize({ ...state, ...p });
            if (same(next, state)) return;
            state = next;
            const source = opts.source || 'local';
            schedule();
            writeURL();
            if (source === 'local') sendChanged();
            listeners.change.forEach(fn => fn(state, source));
        },
        setUI(patch) { const next = { ...ui, ...patch }; if (same(next, ui)) return; ui = next; schedule(); },
        on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return () => { listeners[ev] = listeners[ev].filter(f => f !== fn); }; },
        render: () => schedule(),
        /** The model's inputs changed outside the state (data fetched after load): derive again, then render. */
        refresh() { derivedFor = null; schedule(); },
        url() { return location.origin + location.pathname + '?state=' + encodeState(viz.get()); },
        parts: Object.keys(views),
        embed: query.embed,
    };

    // page mode: a change is whatever makes page.get() differ from what was last seen
    function commit(source) {
        let now;
        try { now = JSON.stringify(pageState()); } catch (e) { return; }
        if (now === lastPage) return;
        lastPage = now;
        writeURL();
        if (source === 'local') sendChanged();
        listeners.change.forEach(fn => fn(viz.state, source));
    }

    // the Share button copies an address that rebuilds this view
    function bindShare() {
        const btn = document.getElementById('share-btn');
        if (!btn || btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', async e => {
            e.preventDefault();
            const url = viz.url(), html = btn.innerHTML;
            try { await navigator.clipboard.writeText(url); }
            catch (err) { const i = document.createElement('input'); i.value = url; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); }
            btn.innerHTML = '<i class="fa fa-check"></i> Copied!';
            btn.classList.add('share-btn--copied');
            setTimeout(() => { btn.innerHTML = html; btn.classList.remove('share-btn--copied'); }, 2000);
        });
    }

    // parts: ?embed=part&parts=a,b moves those views into one container and hides everything else
    function mountParts() {
        for (const [name, v] of Object.entries(views)) {
            const el = typeof v.el === 'string' ? document.querySelector(v.el) : v.el;
            if (!el) { console.warn('[viz-runtime] no element for part', name); continue; }
            el.setAttribute('data-viz-part', name);
            if (v.figure) el.setAttribute('data-viz-figure', '');
            els[name] = el;
            if (v.controls) controlSets[name] = renderControls(el, v.controls, viz);
            // its named rows of controls are parts too; when every row is named, the view's name stands for them all
            const rows = [...el.querySelectorAll('[data-row-part]')];
            rows.forEach(r => { const n = r.getAttribute('data-row-part'); r.setAttribute('data-viz-part', n); els[n] = r; });
            if (rows.length && rows.length === el.querySelectorAll('.vc-row').length) groups[name] = rows.map(r => r.getAttribute('data-row-part'));
        }
        // a view's pieces (its spec's subs: ['prompt', 'math', ...], rendered in it with data-sub): asked for without the
        // view, the view comes with only those shown, so a slide takes just the piece it needs (Eric, 2026-12-09)
        const subOf = {};
        for (const [name, v] of Object.entries(views)) (v.subs || []).forEach(n => { subOf[n] = name; });
        const pieces = query.parts.filter(n => subOf[n] && !query.parts.includes(subOf[n]));
        if (pieces.length) {
            const hide = Object.entries(views).filter(([name]) => pieces.some(n => subOf[n] === name))
                .flatMap(([name, v]) => v.subs.filter(n => !pieces.includes(n)).flatMap(n => [name, ...(groups[name] || [])]   // (its control rows: a slide moves them out of it)
                    .map(at => `[data-viz-part="${at}"] [data-sub="${n}"] { display: none !important; }`)));
            // a control view's controls: those not asked for go, tagged or not, and so does a row left with none
            for (const [name, v] of Object.entries(views)) {
                const mine = pieces.filter(n => subOf[n] === name);
                if (!mine.length || !v.controls) continue;
                const not = mine.map(n => `:not([data-sub="${n}"])`).join(''), any = mine.map(n => `> [data-sub="${n}"]`).join(', ');
                for (const at of [name, ...(groups[name] || [])]) hide.push(`[data-viz-part="${at}"] .vc${not} { display: none !important; }`,
                    `[data-viz-part="${at}"].vc-row:not(:has(${any})), [data-viz-part="${at}"] .vc-row:not(:has(${any})) { display: none !important; }`);
            }
            const st = document.createElement('style');
            st.textContent = hide.join('\n');
            document.head.appendChild(st);
            query.parts = [...new Set(query.parts.map(n => subOf[n] || n))];
            // and the view hears which, for pieces it draws itself (a canvas can't be hidden in part): data-subs="backward"
            for (const name of new Set(pieces.map(n => subOf[n]))) if (els[name]) els[name].dataset.subs = pieces.filter(n => subOf[n] === name).join(' ');
        }
        if (!page) bindInfoTabs(document);              // an older page wires its own tabs
        bindShare();
        // ?readonly=1: a mirror (the projector copy of the iPad's controls) shows everything but takes no input
        if (query.readonly) {
            document.documentElement.setAttribute('data-readonly', '');
            (document.getElementById('main-content') || document.body).inert = true;
        }
        if (query.embed === 'part') {
            document.documentElement.setAttribute('data-embed', 'part');
            const asked = query.parts.length ? query.parts : [Object.keys(views).find(n => views[n].figure) || Object.keys(views)[0]];
            const want = expandParts(asked, Object.keys(els), groups);
            const box = document.createElement('div');
            box.className = 'viz-parts';
            box.setAttribute('data-layout', query.layout);
            want.forEach(n => { const w = document.createElement('div'); w.className = 'viz-part-slot'; w.setAttribute('data-slot', n); w.appendChild(els[n]); box.appendChild(w); });
            (document.getElementById('main-content') || document.body).appendChild(box);
            // the figure's canvas may use the height the other parts leave: --viz-rest is the page down to the parts' end, less that canvas
            const fig = want.find(n => views[n]?.figure);
            const cv = fig && els[fig].querySelector('canvas');
            if (cv && window.ResizeObserver) {
                const fit = () => box.style.setProperty('--viz-rest', Math.ceil(box.getBoundingClientRect().bottom + window.scrollY - cv.getBoundingClientRect().height) + 'px');
                new ResizeObserver(fit).observe(box);
                fit();
            }
        }
        if (query.embed === 'fig' || F.mode === 'fig') fitFigure();
    }

    // ?embed=fig: the figure fills the frame. Its canvas (or the box it sits in) is the plot, sized to the canvas's own
    // aspect-ratio when it has one (any shape when it is auto), as large as fits beside or above the other parts asked
    // for (&parts=; "caption" is the figure's caption and legend, the default), which go in one column below the plot
    // or, with &side=left|right, at that side, &sw percent of the width.
    function fitFigure() {
        const name = figureName(), el = name && els[name], cv = el && el.querySelector('canvas');
        if (!cv) return;
        const plot = [...el.children].find(c => c === cv || c.contains(cv));
        if (!plot) return;
        const asked = query.parts.length ? expandParts(query.parts, [...Object.keys(els), 'caption'], groups) : [name, 'caption'];
        const side = query.side, showPlot = asked.includes(name);
        document.documentElement.setAttribute('data-side', showPlot ? side : 'alone');
        // the figure alone: what the page shows beside it (its tools, buttons, other plots) is left out
        for (let n = el; n.parentElement && n !== document.body; n = n.parentElement)
            for (const c of n.parentElement.children) if (c !== n && !['SCRIPT', 'STYLE', 'LINK'].includes(c.tagName)) c.setAttribute('data-viz-off', '');
        const ar = getComputedStyle(cv).aspectRatio, m = /(\d*\.?\d+)\s*\/\s*(\d*\.?\d+)/.exec(ar);
        const ratio = m && !/auto/.test(ar) ? m[1] / m[2] : 0;   // (read before the plot's own size takes over)
        plot.setAttribute('data-viz-plot', '');
        if (!showPlot) plot.setAttribute('data-viz-off', '');
        // the column: the asked parts in their order, the caption and legend standing for "caption" (a layer drawn over
        // the plot, data-fig-overlay, stays with it)
        const caption = [...el.children].filter(c => c !== plot && !c.hasAttribute('data-fig-overlay')), col = document.createElement('div');
        col.setAttribute('data-viz-side', '');
        for (const n of asked) {
            if (n === 'caption') caption.forEach(c => col.appendChild(c));
            else if (n !== name) { els[n].removeAttribute('data-viz-off'); col.appendChild(els[n]); }
        }
        caption.filter(c => c.parentElement === el).forEach(c => c.setAttribute('data-viz-off', ''));
        if (col.children.length) el.appendChild(col);
        const fit = () => {
            const W = window.innerWidth, H = window.innerHeight, beside = side !== 'below' && col.children.length;
            const colW = !showPlot ? W : beside ? Math.round(W * query.sw / 100) : 0;
            el.style.setProperty('--viz-side-w', colW + 'px');
            if (!showPlot) return;
            // as large as the frame, then smaller by whatever runs past its foot (the column below it, wrapping at the
            // plot's width, or a column beside it taller than the plot), until nothing does
            let w = beside ? W - colW - 16 : W, h = H;
            for (let i = 0; i < 6; i++) {
                let pw = w, ph = h;
                if (ratio) { if (pw / ph > ratio) pw = ph * ratio; else ph = pw / ratio; }
                pw = Math.max(1, Math.floor(pw)); ph = Math.max(1, Math.floor(ph));
                el.style.setProperty('--viz-plot-w', pw + 'px');
                el.style.setProperty('--viz-plot-h', ph + 'px');
                const over = Math.ceil(document.documentElement.scrollHeight - H);
                if (over <= 0 || ph <= 40) break;
                h = Math.max(40, ph - over);
            }
        };
        fit();
        addEventListener('resize', fit);
        if (window.ResizeObserver) new ResizeObserver(fit).observe(document.documentElement);
    }
    function figureName() { return Object.keys(views).find(n => views[n].figure); }
    /** The parts a figure-mode embed may show: the views, and "caption" when the figure has one. */
    function partNames() {
        const name = figureName(), el = name && els[name];
        const cap = el && [...el.children].some(c => !c.querySelector('canvas') && c.tagName !== 'CANVAS');
        return [...Object.keys(els), ...Object.values(views).flatMap(v => v.subs || []), ...(cap ? ['caption'] : [])];
    }

    function shown(name) { const el = els[name]; return el && el.getClientRects().length > 0; }

    function renderNow() {
        frame = 0;
        if (page) { if (page.resize) page.resize(); return; }
        const d = viz.derived();
        for (const [name, v] of Object.entries(views)) {
            if (!els[name]) continue;
            if (controlSets[name]) controlSets[name].sync(state, ui, d);
            if (v.render && shown(name)) v.render(els[name], state, d, viz);
        }
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(renderNow); }

    // ?state= is kept current; other params (embed, parts, theme, dpr) are kept as they are
    function writeURL() {
        clearTimeout(urlTimer);
        urlTimer = setTimeout(() => {
            const p = new URLSearchParams(location.search);
            dropParams.forEach(k => p.delete(k));
            p.set('state', encodeState(viz.get()));
            history.replaceState(history.state, '', location.pathname + '?' + p.toString() + location.hash);
        }, 250);
    }

    // eai-changed: one per task (a burst of sets from one event coalesces), the last state wins. Not tied to
    // animation frames, which a hidden page or a backgrounded pane throttles to about one a second.
    function sendChanged() {
        if (window.parent === window || changedFrame) return;
        changedFrame = 1;
        queueMicrotask(() => { changedFrame = 0; post({ type: 'eai-changed', state: viz.get() }); });
    }

    function post(msg, to, origin) {
        msg.page = location.pathname.split('/').pop();
        (to || window.parent).postMessage(msg, origin && origin !== 'null' ? origin : '*');
    }

    // a snapshot of a part: its canvases and SVGs drawn at their places, at the backing-store resolution
    async function snapshot(partName) {
        const name = partName || Object.keys(views).find(n => views[n].figure) || Object.keys(views)[0];
        const v = views[name], el = els[name];
        if (!el) return { png: null, width: 0, height: 0 };
        if (v.snapshot) return v.snapshot(el, state, viz.derived());
        renderNow();
        const layers = [...el.querySelectorAll('canvas, svg')].filter(n => !(n.ownerSVGElement) && n.getClientRects().length);
        if (!layers.length) { const r = el.getBoundingClientRect(); return { png: null, width: r.width, height: r.height }; }
        // the picture is the drawn layers' bounding box (HTML text around them, like a caption, is left out)
        const rs = layers.map(n => n.getBoundingClientRect());
        const left = Math.min(...rs.map(r => r.left)), top = Math.min(...rs.map(r => r.top));
        const box = { left, top, width: Math.max(...rs.map(r => r.right)) - left, height: Math.max(...rs.map(r => r.bottom)) - top };
        const first = layers.find(n => n.tagName === 'CANVAS');
        const k = first ? first.width / (first.getBoundingClientRect().width || 1) : (window.devicePixelRatio || 1);
        const out = document.createElement('canvas');
        out.width = Math.round(box.width * k); out.height = Math.round(box.height * k);
        const ctx = out.getContext('2d');
        for (const n of layers) {
            const b = n.getBoundingClientRect(), x = (b.left - box.left) * k, y = (b.top - box.top) * k;
            if (n.tagName === 'CANVAS') { ctx.drawImage(n, x, y, b.width * k, b.height * k); continue; }
            const copy = n.cloneNode(true), src = n.querySelectorAll('*'), dst = copy.querySelectorAll('*');
            for (let i = 0; i < src.length; i++) {
                const cs = getComputedStyle(src[i]);
                ['stroke', 'stroke-width', 'stroke-dasharray', 'fill', 'opacity', 'font-size', 'font-family', 'font-weight'].forEach(p => dst[i].style.setProperty(p, cs.getPropertyValue(p)));
            }
            copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); copy.setAttribute('width', b.width); copy.setAttribute('height', b.height);
            await new Promise(done => {
                const img = new Image();
                img.onload = () => { ctx.drawImage(img, x, y, b.width * k, b.height * k); done(); };
                img.onerror = done;
                img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
            });
        }
        let png = null;
        try { png = out.toDataURL('image/png'); } catch (e) { /* tainted */ }
        return { png, width: box.width, height: box.height };
    }

    window.addEventListener('message', async (e) => {
        if (e.source !== window.parent && e.source !== window) return;      // only our frame host, or ourselves top-level
        const d = e.data;
        if (!d || typeof d !== 'object' || d.page !== undefined) return;    // our own posts carry page
        if (d.type === 'eai-get-state') post({ type: 'eai-state', url: viz.url(), full: true, state: viz.get() }, e.source, e.origin);
        else if (d.type === 'eai-set-state' && d.state && typeof d.state === 'object') {
            if (ready) viz.load(d.state); else queue.push(d.state);
        } else if (d.type === 'eai-snapshot') {
            await viz.ready;
            post({ type: 'eai-snapshot', ...(await snapshot(d.part)) }, e.source, e.origin);
        }
    });

    // EAIFigure.url() and older callers still work through register
    if (F.register) F.register(() => viz.get(), s => viz.load(s));

    // page mode: the old URLStateManager params (dataset-select=…, reg-lambda=…) are applied once, then ?state= on top
    function startPage() {
        page.notify = () => viz.changed();
        let legacy = false;
        if (spec.legacyParams && window.VizLib && window.VizLib.URLStateManager) {
            const u = new window.VizLib.URLStateManager();
            u.controls.forEach((c, name) => { dropParams.add(name); if (name in query.params) legacy = true; });
            if (legacy) u.applyFromURL();
        }
        if (query.state) { try { page.set(migrateState(query.state, versioning)); } catch (e) { console.warn('[viz-runtime] the page could not apply ?state=', e); } }
        lastPage = JSON.stringify(pageState());
        if (legacy) writeURL();
        // a user's input changes the page's state in its own handlers; look once they have run
        let soon = 0;
        const look = () => { if (!soon) soon = setTimeout(() => { soon = 0; commit('local'); }, 0); };
        ['pointerup', 'click', 'change', 'input', 'keyup', 'wheel'].forEach(t => document.addEventListener(t, look, { passive: true }));
        document.addEventListener('pointermove', e => { if (e.buttons) look(); }, { passive: true });
        setInterval(() => commit(performance.now() < settleUntil ? 'remote' : 'local'), 500);     // animations and timers
    }

    viz.ready = (async () => {
        if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
        mountParts();
        if (page) startPage();
        if (document.fonts && document.fonts.ready) { document.fonts.load('16px "AI2AI Omega"', 'Ω').catch(() => {}); await document.fonts.ready; }   // canvas text needs Ω's font loaded first
        renderNow();
        ready = true;
        while (queue.length) viz.load(queue.shift());
        if (window.ResizeObserver) {
            const ro = new ResizeObserver(() => schedule());
            Object.values(els).forEach(el => ro.observe(el));
        }
        if (!page) new MutationObserver(() => schedule()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        if (F.mode || query.embed) post({ type: 'eai-ready', v: 2, parts: partNames(), figure: figureName() || null, state: viz.get() });
        return viz;
    })();

    window.viz = viz;   // for the console and tests
    return viz;
}
