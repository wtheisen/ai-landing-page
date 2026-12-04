// The shidoku page saved nothing in its address before the runtime: old links are the bare page (and ?embed=). The
// chapters don't link to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/shidoku-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

test('bare page, embeds, damaged and future states give the defaults', async () => {
    const { STATE_DEFAULTS, PUZZLES } = await model();
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?readonly=1', '?state=%%%', '?state=eyJ6eiI6MX0', '?puzzle=hard'])
        assert.deepEqual(await loadFrom(q), { ...STATE_DEFAULTS }, q);
    const { encodeState } = await rt();
    const f = await loadFrom('?state=' + encodeState({ v: 9, preset: 'medium', puzzle: 'abc', ac3: 'yes', bt: false, mac: true, step: -4, extra: 1 }));
    assert.deepEqual(f, { ...STATE_DEFAULTS, preset: 'medium', puzzle: PUZZLES.medium, bt: true, mac: true, step: 0 });
});

test('v1, frozen: a custom puzzle with forward checking and MRV, at step 30', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJwcmVzZXQiOiJjdXN0b20iLCJwdXp6bGUiOiIxLi4uMy4uLi4uLjIuLi40IiwiYWMzIjpmYWxzZSwiYnQiOnRydWUsImZjIjp0cnVlLCJtcnYiOnRydWUsIm1hYyI6ZmFsc2UsInN0ZXAiOjMwfQ');
    assert.deepEqual(s, { preset: 'custom', puzzle: '1...3......2...4', ac3: false, bt: true, fc: true, mrv: true, mac: false, step: 30 });
    const { derive, NAMES, gridOf } = await model();
    const d = derive(s);
    assert.deepEqual([d.steps, d.at.type, NAMES[d.at.i], d.at.v, d.at.m], [44, 'fc-prune', 'B3', 4, [13, 7, 0, 17]]);
    assert.equal(gridOf(d.run.steps[d.steps - 1].D), '1243342141322314');
});
