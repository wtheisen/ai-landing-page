/**
 * viz-controls: controls built from specs and bound both ways to a viz's state (or its ui state, for keys in spec.ui).
 * Pointer-first: everything works by tap, Pencil or mouse; steppers repeat while held; nothing needs hover.
 *
 * A spec list is rows: each entry is a control, or an array of controls sharing one row.
 *   { key: 'k', type: 'stepper', label: 'K', min: 1, max: 15 }
 *   { key: 'metric', type: 'select', label: 'Distance', options: [{ value, label }] }
 *   { key: 'weighted', type: 'toggle', label: 'Weighted' }
 *   { key: 'mode', type: 'segmented', options: [{ value, label, icon }] }
 *   { key: 'speed', type: 'slider', label: 'Speed', min: 1, max: 10, step: 1 }
 *   { type: 'button', label: 'Clear', icon: 'fa-trash', onClick: viz => ... }
 *   { type: 'playback', key: 'step', count: (state, derived) => n }      // step: null = the finished answer
 * Optional on any control: hidden(state, ui, derived), disabled(state, ui, derived), title.
 */

let uid = 0;

function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(c => c && el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return el;
}
const icon = name => h('i', { class: 'fa ' + name, 'aria-hidden': 'true' });

/** Run fn now, then again and again while the pointer stays down (press-and-hold). */
function holdRepeat(btn, fn) {
    let t = 0;
    const stop = () => { clearTimeout(t); t = 0; };
    btn.addEventListener('pointerdown', e => {
        if (e.button !== 0 || btn.disabled) return;
        e.preventDefault();
        fn();
        const again = (ms) => { t = setTimeout(() => { fn(); again(70); }, ms); };
        again(420);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, stop));
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
}

export function renderControls(root, specs, viz) {
    const binds = [];
    const read = key => (key in viz.ui ? viz.ui : viz.state)[key];
    const box = h('div', { class: 'viz-controls' });

    function build(c) {
        // c.patch(value, state) can turn one control's value into a wider change (a new dataset drops edited points)
        const write = (key, value) => (key in viz.ui ? viz.setUI({ [key]: value }) : viz.set(c.patch ? c.patch(value, viz.state) : { [key]: value }));
        const id = 'vc-' + (c.key || c.type) + '-' + (++uid);
        let el, sync;
        if (c.type === 'select') {
            const sel = h('select', { id, class: 'form-control input-sm' }, c.options.map(o => h('option', { value: o.value, text: o.label })));
            sel.addEventListener('change', () => write(c.key, sel.value));
            el = h('div', { class: 'vc vc-select' }, h('label', { for: id, text: c.label }), sel);
            sync = () => { if (sel.value !== String(read(c.key))) sel.value = read(c.key); };
        } else if (c.type === 'stepper') {
            const out = h('output', { id, class: 'vc-value', 'aria-live': 'polite' });
            const minus = h('button', { type: 'button', class: 'btn btn-default btn-sm vc-step', title: 'Decrease ' + c.label, 'aria-label': 'Decrease ' + c.label }, '−');
            const plus = h('button', { type: 'button', class: 'btn btn-default btn-sm vc-step', title: 'Increase ' + c.label, 'aria-label': 'Increase ' + c.label }, '+');
            const by = d => write(c.key, read(c.key) + d * (c.step || 1));
            holdRepeat(minus, () => by(-1)); holdRepeat(plus, () => by(1));
            el = h('div', { class: 'vc vc-stepper', role: 'group', 'aria-label': c.label }, h('label', { for: id, text: c.label }), h('span', { class: 'vc-stepper-box' }, minus, out, plus));
            sync = () => {
                const v = read(c.key); out.textContent = v;
                const max = typeof c.max === 'function' ? c.max(viz.state, viz.derived()) : c.max;
                minus.disabled = c.min !== undefined && v <= c.min; plus.disabled = max !== undefined && v >= max;
            };
        } else if (c.type === 'toggle') {
            const cb = h('input', { id, type: 'checkbox' });
            cb.addEventListener('change', () => write(c.key, cb.checked));
            el = h('label', { class: 'vc vc-toggle', for: id }, cb, ' ' + c.label);
            sync = () => { cb.checked = !!read(c.key); };
        } else if (c.type === 'segmented') {
            const btns = c.options.map(o => {
                const b = h('button', { type: 'button', class: 'btn btn-default btn-sm', title: o.title || o.label, 'aria-pressed': 'false', 'data-value': o.value },
                    o.icon ? icon(o.icon) : null, o.swatch !== undefined ? h('span', { class: 'vc-swatch', style: `background:${o.swatch}` }) : null, o.label ? h('span', { class: 'vc-seg-label', text: o.label }) : null);
                b.addEventListener('click', () => write(c.key, o.value));
                return b;
            });
            el = h('div', { class: 'vc vc-segmented', role: 'group', 'aria-label': c.label || c.key }, c.label ? h('span', { class: 'vc-label', text: c.label }) : null, h('div', { class: 'btn-group btn-group-sm' }, btns));
            sync = () => btns.forEach((b, i) => { const on = c.options[i].value === read(c.key); b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
        } else if (c.type === 'slider') {
            const r = h('input', { id, type: 'range', min: c.min, max: c.max, step: c.step || 1 });
            const out = h('output', { class: 'vc-value', for: id });
            r.addEventListener('input', () => write(c.key, Number(r.value)));
            el = h('div', { class: 'vc vc-slider' }, h('label', { for: id }, c.icon ? icon(c.icon) : null, c.label ? ' ' + c.label : null), r, out);
            sync = () => { const v = read(c.key); if (Number(r.value) !== v) r.value = v; out.textContent = c.format ? c.format(v) : v; };
        } else if (c.type === 'button') {
            const b = h('button', { type: 'button', class: 'btn btn-default btn-sm ' + (c.className || ''), title: c.title || c.label }, c.icon ? icon(c.icon) : null, c.label ? ' ' + c.label : null);
            b.addEventListener('click', () => c.onClick(viz));
            el = h('div', { class: 'vc vc-button' }, b);
            sync = () => {};
        } else if (c.type === 'playback') {
            ({ el, sync } = playback(c));
        } else throw new Error('viz-controls: unknown control type ' + c.type);
        binds.push(() => {
            sync();
            const s = viz.state, u = viz.ui, d = viz.derived();
            el.hidden = !!(c.hidden && c.hidden(s, u, d));
            if (c.disabled) {
                const off = c.disabled(s, u, d), own = c.type === 'stepper' || c.type === 'playback';   // these set their own
                el.querySelectorAll('button, input, select').forEach(x => { if (off) x.disabled = true; else if (!own) x.disabled = false; });
            }
        });
        return el;
    }

    // Playback drives an integer state key through 0..count-1; null means "no walkthrough: show the answer".
    // Only this page runs the timer (ui.playing is local); a mirrored copy follows through eai-changed.
    function playback(c) {
        let timer = 0;
        const count = () => c.count(viz.state, viz.derived());
        const go = v => viz.set({ [c.key]: v });
        const stop = () => { clearInterval(timer); timer = 0; viz.setUI({ playing: false }); };
        const tick = () => { const s = viz.state[c.key], n = count(); if (n <= 0 || s === null || s >= n - 1) return stop(); go(s + 1); };
        const play = () => {
            const s = viz.state[c.key], n = count(); if (n <= 0) return;
            if (s === null || s >= n - 1) go(0);
            viz.setUI({ playing: true });
            clearInterval(timer); timer = setInterval(tick, 1100 - 100 * (viz.ui.speed || 5));
        };
        const btn = (ic, title, fn, cls) => { const b = h('button', { type: 'button', class: 'btn btn-sm ' + cls, title, 'aria-label': title }, icon(ic)); b.addEventListener('click', fn); return b; };
        const bPlay = btn('fa-play', 'Play the steps', () => (viz.ui.playing ? stop() : play()), 'btn-success');
        const bBack = btn('fa-step-backward', 'Step back', () => { stop(); const s = viz.state[c.key]; go(s === null ? count() - 1 : Math.max(0, s - 1)); }, 'btn-default');
        const bFwd = btn('fa-step-forward', 'Step forward', () => { stop(); const s = viz.state[c.key], n = count(); go(s === null ? 0 : s + 1 >= n ? null : s + 1); }, 'btn-default');
        const bDone = btn('fa-forward-fast', 'Show the answer', () => { stop(); go(null); }, 'btn-default');
        const label = h('span', { class: 'vc-step-label', 'aria-live': 'polite' });
        const el = h('div', { class: 'vc vc-playback', role: 'group', 'aria-label': 'Steps' }, h('div', { class: 'btn-group btn-group-sm' }, bBack, bPlay, bFwd, bDone), label);
        const sync = () => {
            const s = viz.state[c.key], n = count();
            [bPlay, bBack, bFwd, bDone].forEach(b => { b.disabled = n <= 0; });
            bDone.disabled = n <= 0 || s === null;
            bPlay.firstChild.className = 'fa ' + (viz.ui.playing ? 'fa-pause' : 'fa-play');
            bPlay.title = viz.ui.playing ? 'Pause' : 'Play the steps';
            label.textContent = n <= 0 ? '' : s === null ? (c.doneLabel || 'answer') : `step ${s + 1} / ${n}`;
            if (viz.ui.playing && (s === null || n <= 0)) stop();
        };
        return { el, sync };
    }

    // a row is a list of controls, one control, or { part, controls }: a named row, which the runtime offers as a part
    // of its own (a slide can take the Show switch alone)
    // a control with a sub ({ sub: 'layers' }) is tagged with it: one of its view's pieces (the view's subs), so a slide
    // can take a few controls of a row
    const one = c => { const e = build(c); if (c.sub && e && e.setAttribute) e.setAttribute('data-sub', c.sub); return e; };
    const row = r => r.part ? h('div', { class: 'vc-row', 'data-row-part': r.part }, r.controls.map(one))
        : h('div', { class: 'vc-row' }, Array.isArray(r) ? r.map(one) : one(r));
    specs.forEach(r => box.appendChild(row(r)));
    root.appendChild(box);
    return { sync: () => binds.forEach(f => f()) };
}
