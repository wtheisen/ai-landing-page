/**
 * Code shown on a visualizer, in the book's code look (ai2ai-book app/book.css b-code; styles in viz-runtime.css
 * `.viz-code`): a gutter of line numbers, bold navy keywords, bold red numbers and strings, green comments. A page
 * builds the box itself (`<div class="viz-code"><div class="gutter">…</div><div class="src"><div class="ln">…`) and
 * colours each line with highlight(); `.ln.viz-at` marks a line.
 */

export const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** One line of Python, coloured: words in `kw` as keywords, in `bi` as built-ins; a # starts the comment. */
export function highlight(t, { kw = [], bi = [] } = {}) {
    const cm = t.indexOf('#'), code = cm < 0 ? t : t.slice(0, cm);
    const out = code.replace(/("[^"]*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|([^"\w]+)/g, (m, st, nu, id, rest) =>
        st ? `<span class="st">${esc(st)}</span>` : nu ? `<span class="nu">${nu}</span>`
        : id ? (kw.includes(id) ? `<span class="kw">${id}</span>` : bi.includes(id) ? `<span class="bi">${id}</span>` : id) : esc(rest));
    return out + (cm < 0 ? '' : `<span class="cm">${esc(t.slice(cm))}</span>`);
}

/** Shrink the code's type (down to 9px) until its longest line fits; again whenever `el` resizes. */
export function fitCode(el, max) {
    const fit = () => {
        const box = el.querySelector('.viz-code'), src = box && box.querySelector('.src'); if (!src) return;
        box.style.fontSize = max + 'px';
        const need = src.scrollWidth, room = src.clientWidth;
        if (need > room && room > 0) box.style.fontSize = Math.max(9, Math.floor(max * room / need * 10) / 10) + 'px';
    };
    fit();
    if (!el.dataset.fit) { el.dataset.fit = '1'; new ResizeObserver(fit).observe(el); }
}
