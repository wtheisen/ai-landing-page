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
