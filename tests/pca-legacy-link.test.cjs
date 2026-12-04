// pca.html was merged into the PCA Explorer (Eric, 2026-12-04): its links redirect there. The old page kept only
// URLStateManager params (dataset, show-projections, show-mean, show-pc-axes; a checkbox is '1' when checked).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/pca-explorer-model.js');
const link = () => import('../static/js/pca-legacy-link.js');

/** What the Explorer opens for an old pca.html query, through the redirect. */
async function opens(oldSearch) {
    const { explorerSearch } = await link();
    const { initialState, parseQuery } = await rt();
    const m = await model();
    const q = parseQuery(explorerSearch(oldSearch));
    return { q, s: m.normalizeState(initialState(m.STATE_DEFAULTS, q, m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState })) };
}

test('a plain pca.html link opens the default data with the axes on the eigenvectors and the true PCs shown', async () => {
    const { s } = await opens('');
    const m = await model();
    assert.equal(s.dataset, m.STATE_DEFAULTS.dataset);
    assert.equal(s.lock, true);
    assert.equal(s.answer, true);
    assert.equal(s.show, 'none');
    const d = m.derive(s);
    const pc1 = m.nearestPC(d.st ?? m.stats(m.pointsOf(s)), 0, s.t1);
    assert.ok(Math.abs(m.wrap(pc1 - s.t1)) < 1e-3, 'axis 1 lies on PC1');
});

test('each old dataset keeps its data; custom (the old empty canvas) and unknown names open the default', async () => {
    for (const name of ['correlated', 'uncorrelated', 'anisotropic', 'circular']) assert.equal((await opens('?dataset=' + name)).s.dataset, name);
    const m = await model();
    assert.equal((await opens('?dataset=custom')).s.dataset, m.STATE_DEFAULTS.dataset);
    assert.equal((await opens('?dataset=nonsense')).s.dataset, m.STATE_DEFAULTS.dataset);
});

test('show-projections=1 projects onto PC1; the mean and PC-axis checkboxes are ignored', async () => {
    assert.equal((await opens('?dataset=correlated&show-projections=1&show-mean=1&show-pc-axes=1')).s.show, 'project');
    assert.equal((await opens('?dataset=correlated&show-mean=1')).s.show, 'none');
});

test('embed, theme, read-only and dpr pass through; nothing else leaks into the params', async () => {
    const { q } = await opens('?dataset=anisotropic&embed=fig&theme=dark&readonly=1&dpr=2&show-mean=1');
    assert.equal(q.embed, 'fig');
    assert.equal(q.readonly, true);
    assert.deepEqual(q.params, {});
    const { explorerSearch } = await link();
    const p = new URLSearchParams(explorerSearch('?theme=dark&dpr=2'));
    assert.equal(p.get('theme'), 'dark');
    assert.equal(p.get('dpr'), '2');
});

test('the redirect state is versioned', async () => {
    const { explorerState } = await link();
    const m = await model();
    assert.equal(explorerState('').v, m.STATE_VERSION);
});
