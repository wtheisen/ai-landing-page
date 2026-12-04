// The expert page never saved ?state= before the runtime. The site's URLStateManager saved its selects: the rule base
// (?kb=), the backward-chaining goal (?goal=) and the add-fact picker (?fact=, meaningless, dropped). The mode and the
// facts were never saved. The chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/expert-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('v0: addresses the old Share button wrote', async () => {
    const { STATE_DEFAULTS } = await model();
    assert.deepEqual(await loadFrom('?kb=animal'), { ...STATE_DEFAULTS });
    assert.deepEqual(await loadFrom('?kb=medical&goal=&fact='), { ...STATE_DEFAULTS, kb: 'medical' });
    assert.deepEqual(await loadFrom('?kb=troubleshoot&goal=os_issue&fact=beeps'), { ...STATE_DEFAULTS, kb: 'troubleshoot', goal: 'os_issue' });
    assert.deepEqual(await loadFrom('?kb=medical&goal=tiger'), { ...STATE_DEFAULTS, kb: 'medical' });   // a goal from another rule base
});

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0', '?kb=zoo'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, kb: 'animal', mode: 'backward', facts: { has_hair: true, tiger: true, swims: 'maybe' }, goal: 'zebra', step: 'x', extra: 1 }));
    assert.deepEqual(f, { kb: 'animal', mode: 'backward', facts: { has_hair: true }, goal: 'zebra', step: 0 });
});

test('v1, frozen: backward chaining on flu, at the condition that fails', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJrYiI6Im1lZGljYWwiLCJtb2RlIjoiYmFja3dhcmQiLCJmYWN0cyI6eyJmZXZlciI6dHJ1ZSwiYm9keV9hY2hlcyI6dHJ1ZSwiZmF0aWd1ZSI6dHJ1ZSwiY2hpbGxzIjpmYWxzZX0sImdvYWwiOiJmbHUiLCJzdGVwIjoxMH0');
    assert.deepEqual(s, { kb: 'medical', mode: 'backward', facts: { fever: true, body_aches: true, fatigue: true, chills: false }, goal: 'flu', step: 10 });
    const { derive } = await model();
    const d = derive(s);
    assert.deepEqual([d.n, d.at.type, d.at.rule, d.at.cond, d.at.reason, d.at.stack], [13, 'cond-fail', 'R2', { fact: 'chills', value: true }, 'mismatch', ['flu']]);
});
