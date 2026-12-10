/**
 * FigureStyle - the AI2AI textbook's figure look for canvas drawing
 *
 * Reads the --book-* tokens (static/css/visualizations.css) for the current theme, so a canvas
 * and a figure in the book share colours and type. Call it at the top of each render: it follows
 * the theme toggle.
 *
 * SIZE is the look of Eric's lecture slides, in CSS px. A slide's live figure (?embed=fig) is drawn at
 * 4/3 px per slide point, so these are the same on every slide whatever the figure's size: labels at
 * the slides' figure-label size (13.5pt), small text 11.25pt, dots, lines and dashes as in his slide
 * figures. Every visualizer draws with these, on the site too, so the two look the same.
 *
 * @example
 * const fs = VizLib.FigureStyle.get(), z = FigureStyle.SIZE;
 * ctx.fillStyle = fs.blue; ctx.font = fs.font(z.text, 'bold');
 * VizLib.FigureStyle.arrow(ctx, x1, y1, x2, y2, fs.purple, 2.5);
 */
const NAMES = ['navy', 'gold', 'gold-text', 'blue', 'purple', 'purple-light', 'green', 'red', 'ink', 'muted', 'axis', 'grid'];
const FIG = { label: 15, caption: 17, number: 15, operator: 24, line: 1, mark: 3, guide: 1.5, dash: 5, corner: 3 };   // (a page without the tokens)
const camel = n => n.replace(/-(\w)/g, (_, c) => c.toUpperCase());

export const FigureStyle = {
    SIZE: { text: 18, small: 15, dot: 6, line: 3, thin: 1.5, dash: [5, 4], gap: 8 },
    get() {
        const s = getComputedStyle(document.documentElement), v = n => s.getPropertyValue(n).trim();
        const out = { bg: v('--viz-canvas-bg') };
        for (const n of NAMES) out[camel(n)] = v('--book-' + n);
        const sans = v('--book-font') || 'Arial, sans-serif', mono = v('--book-mono') || 'monospace';
        out.font = (px, style = '') => style + ' ' + px + 'px ' + sans;   // style: '', 'bold', 'italic'
        out.mono = (px, style = '') => style + ' ' + px + 'px ' + mono;
        // the figure sizes the slides' drawings use (--fig-*, from ai2ai-book style/style.json), so a live piece on a
        // slide is drawn like the drawing beside it: px here are slide pt there
        out.fig = { axis: v('--fig-axis') || '#9aa5b1', dash: [] };
        for (const n of ['label', 'caption', 'number', 'operator', 'line', 'mark', 'guide', 'dash', 'corner'])
            out.fig[n] = parseFloat(v('--fig-' + n)) || FIG[n];
        out.fig.dash = [out.fig.dash, out.fig.dash];
        return out;
    },
    /** A straight arrow with a filled head, as in the book's figures. */
    arrow(ctx, x1, y1, x2, y2, color, width = 2, head = 9) {
        const a = Math.atan2(y2 - y1, x2 - x1), back = head * 0.8;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'butt';
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - back * Math.cos(a), y2 - back * Math.sin(a)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(a - 0.38), y2 - head * Math.sin(a - 0.38));
        ctx.lineTo(x2 - head * Math.cos(a + 0.38), y2 - head * Math.sin(a + 0.38));
        ctx.closePath(); ctx.fill();
        ctx.restore();
    },
    /** A data point: filled disc with a thin background-coloured rim so overlapping points separate. */
    point(ctx, x, y, r, color, rim) {
        ctx.save();
        ctx.fillStyle = color; ctx.strokeStyle = rim; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); if (rim) ctx.stroke();
        ctx.restore();
    }
};
