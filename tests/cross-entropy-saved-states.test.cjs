// The cross-entropy page never saved ?state= before the runtime. Its old links carry URLStateManager params: the epoch
// slider (a snapshot index, 0 to 10) and the speed select. Its mode buttons, chosen sample and dragged bars were never
// saved, so an old link always opened MNIST. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = async () => {
    const m = await import('../static/js/cross-entropy-model.js');
    for (const [mode, file] of Object.entries(m.DATA_PATHS)) if (!m.dataOf(mode)) m.setData(mode, JSON.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8')));
    return m;
};

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: an address the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?epoch-slider=6&playback-speed=500'), { ...STATE_DEFAULTS, snap: 6 });
    assert.deepEqual(await loadFrom('?epoch-slider=10'), { ...STATE_DEFAULTS, snap: 10 });
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0', '?playback-speed=250'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, mode: 'imagenet', sample: 40, snap: -3, label: 'x', p: [1, 2], extra: 1 }));
    assert.deepEqual(f, { ...STATE_DEFAULTS, sample: 9 });
    const g = await loadFrom('?state=' + encodeState({ mode: 'manual', p: [2, 0, 0, 0, 0, 0, 0, 0, 0, 2] }));
    assert.deepEqual(g.p, [0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0.5]);
});

test('v1, frozen: a CIFAR-10 bird at epoch 10; a manual prediction', async () => {
    const { derive } = await model();
    const s = await loadFrom('?state=eyJ2IjoxLCJtb2RlIjoiY2lmYXIxMCIsInNhbXBsZSI6Miwic25hcCI6NywibGFiZWwiOjAsInAiOm51bGx9');
    assert.deepEqual(s, { mode: 'cifar10', sample: 2, snap: 7, label: 0, p: null });
    const d = derive(s);
    assert.deepEqual([d.epoch, d.labels[d.sample.label], d.L.toFixed(4), d.labels[d.top], d.correct], [10, 'bird', '0.4869', 'bird', true]);
    const m = await loadFrom('?state=eyJ2IjoxLCJtb2RlIjoibWFudWFsIiwic2FtcGxlIjowLCJzbmFwIjowLCJsYWJlbCI6NCwicCI6WzAuMDIsMC4wMiwwLjAyLDAuMDIsMC44MiwwLjAyLDAuMDIsMC4wMiwwLjAyLDAuMDJdfQ');
    assert.deepEqual([m.label, m.p[4]], [4, 0.82]);
    assert.equal(derive(m).L.toFixed(4), (-Math.log(0.82)).toFixed(4));
});
