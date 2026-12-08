// The visualizer page layout (CLAUDE.md "Layout & Design Rules"), checked so a restyle can't quietly drop it (Eric,
// 2026-12-08: restyles merged cards and moved the tabs below the plot; the rule was written down and broken anyway).
// Each page in src/visualizations/ is two columns, col-md-7 left and col-md-5 right, nothing above or below. Every
// panel has a title (.panel-title or .panel-title-text) in its heading, except the main plot's, which may hold its
// mode buttons instead. The right column holds the one infoTabs() call (at least three tabs), with any live readout
// panel above it. What doesn't fit one screen goes into a tab, not into another card. (Whether a card that should be
// there is there, the test can't know: that's for the before/after screenshots.) A page that has to differ gets its
// own skip here, with the reason, so the exception shows in a diff.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'src', 'visualizations');
/** Pages that are not two-column visualizers: a standalone page, and a redirect. */
const NOT_VIZ = new Set(['irishqwen', 'pca']);

/** The element a `<div class="...cls...">` opens, from that tag to its matching </div> (Nunjucks tags are left in). */
function divBlock(src, cls) {
    const open = src.search(new RegExp(`<div[^>]*class="[^"]*\\b${cls}\\b[^"]*"`));
    if (open < 0) return null;
    const re = /<div\b|<\/div>/g;
    re.lastIndex = open;
    let depth = 0, m;
    while ((m = re.exec(src))) {
        depth += m[0] === '</div>' ? -1 : 1;
        if (depth === 0) return { start: open, end: re.lastIndex, text: src.slice(open, re.lastIndex) };
    }
    return null;
}

/** Each panel's title: the text of the .panel-title or .panel-title-text in its heading ('' when it has none). */
function panelTitles(html) {
    const out = [];
    const re = /<div[^>]*class="panel panel-default[^"]*"/g;
    let m;
    while ((m = re.exec(html))) {
        const panel = divBlock(html.slice(m.index), 'panel');
        const head = panel && divBlock(panel.text, 'panel-heading');
        const t = head && head.text.match(/<(h3|span)[^>]*class="[^"]*\bpanel-title(?:-text)?\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/);
        out.push(t ? t[2].replace(/<[^>]+>/g, '').replace(/\{[{%#][\s\S]*?[}%#]\}/g, '').trim() : '');
        re.lastIndex = m.index + (panel ? panel.text.length : 1);
    }
    return out;
}

const pages = fs.readdirSync(DIR).filter(f => f.endsWith('.njk')).map(f => f.slice(0, -4)).filter(n => !NOT_VIZ.has(n));

for (const name of pages) {
    test(`${name}: two columns of titled panels, the tabs on the right`, () => {
        const src = fs.readFileSync(path.join(DIR, name + '.njk'), 'utf8');
        const left = divBlock(src, 'col-md-7'), right = divBlock(src, 'col-md-5');
        assert.ok(left, 'a left column, col-md-7');
        assert.ok(right, 'a right column, col-md-5');
        assert.ok(left.end <= right.start, 'the left column comes first, the right column beside it (not below)');
        const cols = src.match(/\bcol-(xs|sm|md|lg)-\d+/g) || [];
        assert.deepEqual(cols.sort(), ['col-md-5', 'col-md-7'], 'no other columns: no full-width row (col-md-12) above or below the two');
        // the right column: the tabs (one infoTabs() call, at least three tabs), and any other panel titled
        const r = right.text, call = r.indexOf('infoTabs(');
        assert.equal((r.match(/infoTabs\(/g) || []).length, 1, 'one infoTabs() call in the right column');
        const labels = r.slice(call).match(/label:\s*['"][^'"]+['"]/g) || [];
        assert.ok(labels.length >= 3, `at least three tabs (has ${labels.length})`);
        const outside = (r.slice(0, r.lastIndexOf('{{', call)) + r.slice(r.indexOf(') }}', call)))
            .replace(/\{%\s*set\s+\w+\s*%\}[\s\S]*?\{%\s*endset\s*%\}/g, '');   // (tab contents built with {% set %})
        panelTitles(outside).forEach((t, i) => assert.ok(t.length > 0, `right panel ${i + 1} (outside the tabs) has a titled heading`));
        // the left column: the main plot's panel (its heading may hold its mode buttons instead of a title, as
        // naive-bayes does), then panels that each have a title
        const titles = panelTitles(left.text);
        assert.ok(titles.length >= 1, 'at least one panel on the left');
        titles.slice(1).forEach((t, i) => assert.ok(t.length > 0, `left panel ${i + 2} has a title in its heading`));
    });
}
