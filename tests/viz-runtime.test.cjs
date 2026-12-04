const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../static/js/lib/viz-runtime.js');

test('state encoding matches the old EAIFigure format and round-trips unicode', async () => {
    const { encodeState, decodeState } = await load();
    const s = { k: 5, label: 'λ → ∞', pts: [[0.1, 0.2, 1]] };
    const t = encodeState(s);
    assert.match(t, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeState(t), s);
    // the same bytes base.njk's enc() would produce
    const old = Buffer.from(JSON.stringify(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.equal(t, old);
    assert.equal(decodeState('%%%not-base64'), null);
});

test('parseQuery reads embed, parts, layout, state and leaves other params', async () => {
    const { parseQuery, encodeState } = await load();
    const q = parseQuery('?embed=part&parts=plot,%20controls&layout=row&state=' + encodeState({ k: 7 }) + '&dataset-select=xor&theme=dark');
    assert.equal(q.embed, 'part');
    assert.deepEqual(q.parts, ['plot', 'controls']);
    assert.equal(q.layout, 'row');
    assert.deepEqual(q.state, { k: 7 });
    assert.deepEqual(q.params, { 'dataset-select': 'xor' });
    assert.equal(parseQuery('').layout, 'stack');
    assert.deepEqual(parseQuery('?embed=fig').parts, []);
});

test('initialState: defaults, then legacy params, then ?state= wins; unknown keys are dropped', async () => {
    const { initialState, parseQuery, encodeState } = await load();
    const defaults = { dataset: 'moons', k: 3, weighted: false, metric: 'euclidean' };
    const legacy = { 'dataset-select': 'dataset', 'weighted-knn': 'weighted', 'k-value': 'k' };
    const a = initialState(defaults, parseQuery('?dataset-select=xor&weighted-knn=1&k-value=9'), legacy);
    assert.deepEqual(a, { dataset: 'xor', k: 9, weighted: true, metric: 'euclidean' });
    const b = initialState(defaults, parseQuery('?dataset-select=xor&state=' + encodeState({ dataset: 'spiral', evil: 1 })), legacy);
    assert.equal(b.dataset, 'spiral');
    assert.equal('evil' in b, false);
});

test('clampByControls keeps steppers integral and in range, selects among their options', async () => {
    const { clampByControls } = await load();
    const controls = [
        { key: 'k', type: 'stepper', min: 1, max: 15 },
        { key: 'metric', type: 'select', options: [{ value: 'euclidean' }, { value: 'manhattan' }] },
        { key: 'weighted', type: 'toggle' },
        { type: 'button' },
    ];
    assert.deepEqual(clampByControls({ k: 99, metric: 'cosine', weighted: 'yes' }, controls), { k: 15, metric: 'euclidean', weighted: true });
    assert.equal(clampByControls({ k: 0.4 }, controls).k, 1);
    assert.equal(clampByControls({ k: 'abc' }, controls).k, 1);
    assert.equal(clampByControls({ k: 4.6 }, controls).k, 5);
});

test('flatControls walks rows', async () => {
    const { flatControls } = await load();
    const views = { a: { controls: [{ key: 'x' }, [{ key: 'y' }, { key: 'z' }]] }, b: { render() {} } };
    assert.deepEqual(flatControls(views).map(c => c.key), ['x', 'y', 'z']);
});

test('adoptState: migrate runs for older versions only, unknown keys drop, missing keys default', async () => {
    const { adoptState } = await load();
    const base = { a: 1, b: 2 };
    const calls = [];
    const migrate = (s, from) => { calls.push(from); if (from < 2) { s.b = s.oldB; delete s.oldB; } return s; };
    assert.deepEqual(adoptState(base, { oldB: 5, junk: 1 }, { version: 2, migrate }), { a: 1, b: 5 });
    assert.deepEqual(adoptState(base, { v: 1, a: 9, oldB: 6 }, { version: 2, migrate }), { a: 9, b: 6 });
    assert.deepEqual(adoptState(base, { v: 2, b: 7 }, { version: 2, migrate }), { a: 1, b: 7 });
    assert.deepEqual(calls, [0, 1]);
    assert.deepEqual(adoptState(base, null), base);
    assert.deepEqual(adoptState(base, { v: 0, a: 3 }, { version: 2, migrate: () => { throw new Error('x'); } }), { a: 3, b: 2 });
});

test('migrateState: maps older versions, drops v, keeps every field (a page with its own state fills the gaps)', async () => {
    const { migrateState } = await load();
    const migrate = (s, from) => (from < 1 ? { ...s, renamed: s.old } : s);
    assert.deepEqual(migrateState({ old: 2, extra: [1] }, { version: 1, migrate }), { old: 2, extra: [1], renamed: 2 });
    assert.deepEqual(migrateState({ v: 1, a: 1 }, { version: 1, migrate }), { a: 1 });
    assert.deepEqual(migrateState({ v: 7, a: 1 }, { version: 1, migrate }), { a: 1 });   // a newer state is read as far as it goes
    assert.deepEqual(migrateState(null), {});
    assert.deepEqual(migrateState([1, 2]), {});
});

test('expandParts: groups stand for their parts, unknown names drop, order kept, no repeats', async () => {
    const { expandParts } = await load();
    const known = ['plot', 'data', 'fit', 'equation'];
    assert.deepEqual(expandParts(['controls', 'plot'], known, { controls: ['data', 'fit'] }), ['data', 'fit', 'plot']);
    assert.deepEqual(expandParts(['plot', 'nope', 'plot'], known), ['plot']);
    assert.deepEqual(expandParts(['controls'], known), []);
});
