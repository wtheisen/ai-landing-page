const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/bbn-model.js');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const at = async (s) => { const m = await model(); return m.derive(m.normalizeState({ ...m.STATE_DEFAULTS, ...s })); };

test('the CPTs are distributions with a row for every parent combination', async () => {
    const { NETWORKS, rowKeys } = await model();
    for (const net of Object.keys(NETWORKS)) for (const n of NETWORKS[net].nodes) {
        assert.deepEqual(Object.keys(n.cpt).sort(), rowKeys(net, n).sort(), n.id);
        for (const row of Object.values(n.cpt)) near(row.reduce((a, b) => a + b, 0), 1, 1e-9);
    }
});

test('alarm: the textbook numbers, and explaining away', async () => {
    // Russell & Norvig: P(B | j, m) ≈ 0.284; P(A) ≈ 0.0025
    const jm = await at({ evidence: { john: 0, mary: 0 } });
    near(jm.post.burglary[0], 0.2842, 1e-3);
    near((await at({})).post.alarm[0], 0.002516, 1e-5);
    const j = await at({ evidence: { john: 0 } });
    near(j.post.burglary[0], 0.01628, 1e-4);                         // the old page showed 1.63%
    const jmq = await at({ evidence: { john: 0, mary: 0, earthquake: 0 } });
    assert.ok(jmq.post.burglary[0] < jm.post.burglary[0]);           // an earthquake explains the alarm away
});

test('sprinkler: wet grass raises both causes; rain then lowers the sprinkler', async () => {
    const base = await at({ network: 'sprinkler' }), wet = await at({ network: 'sprinkler', evidence: { wet: 0 } });
    const wetRain = await at({ network: 'sprinkler', evidence: { wet: 0, rain: 0 } });
    assert.ok(wet.post.rain[0] > base.post.rain[0] && wet.post.sprinkler[0] > base.post.sprinkler[0]);
    assert.ok(wetRain.post.sprinkler[0] < wet.post.sprinkler[0]);
    near(wet.post.rain[0], 0.7079, 1e-3);
});

test('impossible evidence has no posterior', async () => {
    const d = await at({ network: 'sprinkler', evidence: { wet: 0, rain: 1, sprinkler: 1 } });
    assert.deepEqual([d.impossible, d.post.cloudy], [true, null]);
});

test('the worked sum skips nodes with no observed descendant and agrees with the posterior', async () => {
    const d = await at({ evidence: { john: 0 }, query: ['burglary', 0] });
    assert.deepEqual([d.work.ids, d.work.hidden, d.work.skipped], [['burglary', 'earthquake', 'alarm', 'john'], ['earthquake', 'alarm'], ['mary']]);
    assert.equal(d.work.groups[0].rows.length, 4);
    near(d.work.post[0], d.post.burglary[0], 1e-12);
    const s = await at({ network: 'student', evidence: { letter: 0 }, query: ['intelligence', 0] });
    near(s.work.post[0], s.post.intelligence[0], 1e-12);
});

test('CPT edits: a cell set, the row rescaled, kept in the state', async () => {
    const { setCell, normalizeState, STATE_DEFAULTS } = await model();
    assert.deepEqual(setCell([0.3, 0.4, 0.3], 0, 0.65), [0.65, 0.2, 0.15]);
    assert.deepEqual(setCell([1, 0], 0, 0.4), [0.4, 0.6]);
    const s = normalizeState({ ...STATE_DEFAULTS, cpt: { burglary: { '': [0.1, 0.9] } } });
    const d = (await model()).derive(s);
    near(d.prior.burglary[0], 0.1);
    assert.equal(normalizeState({ ...STATE_DEFAULTS, cpt: { burglary: { '': [0.001, 0.999] } } }).cpt, null);   // the same as the default
});
