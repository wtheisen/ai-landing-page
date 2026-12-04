// The chapters' saved states for the pages moved onto the runtime in page mode (linear-regression, regularization).
// The pages apply them in the browser, so dev/saved-states.html loads each one into the real page and checks it
// comes back unchanged; here we check that the runtime hands every one to the page intact.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const runtime = () => import('../static/js/lib/viz-runtime.js');
const fixtures = () => import('../static/js/dev/saved-states.js');

test('every frozen chapter state decodes and is version 1', async () => {
    const { decodeState } = await runtime();
    const { SAVED_STATES } = await fixtures();
    for (const [page, list] of Object.entries(SAVED_STATES)) {
        assert.ok(list.length > 0, page);
        for (const t of list) {
            const s = decodeState(t);
            assert.ok(s && typeof s === 'object', `${page}: ${t.slice(0, 24)}… decodes`);
            assert.equal(s.v, 1, `${page}: version 1`);
        }
    }
});

test('the runtime passes a chapter state to the page whole (only v is taken off)', async () => {
    const { decodeState, migrateState } = await runtime();
    const { SAVED_STATES } = await fixtures();
    const migrate = s => s;
    for (const list of Object.values(SAVED_STATES)) {
        for (const t of list) {
            const { v, ...rest } = decodeState(t);
            assert.deepEqual(migrateState(decodeState(t), { version: 1, migrate }), rest);
        }
    }
});

test('linear-regression chapter states carry what the page reads', async () => {
    const { decodeState } = await runtime();
    const { SAVED_STATES } = await fixtures();
    for (const t of SAVED_STATES['linear-regression']) {
        const s = decodeState(t);
        assert.ok(Number.isInteger(s.degree) && s.degree >= 1 && s.degree <= 8);
        assert.ok(['normal', 'gradient'].includes(s.method));
        assert.equal(typeof s.dataset, 'string');
        if (s.dataset === 'custom') assert.ok(Array.isArray(s.points) && s.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
        if (s.line) assert.equal(s.line.length, s.degree + 1);
    }
});

test('regularization chapter states carry what the page reads', async () => {
    const { decodeState } = await runtime();
    const { SAVED_STATES } = await fixtures();
    for (const t of SAVED_STATES.regularization) {
        const s = decodeState(t);
        assert.ok(['none', 'l1', 'l2', 'elastic'].includes(s.reg));
        assert.ok(['3d', 'top', 'side', 'contour'].includes(s.view));
        assert.ok(['budget', 'penalty'].includes(s.drive));
        assert.ok(Array.isArray(s.points) && s.points.length >= 2);
        for (const k of ['showLoss', 'showPenalty', 'showTotal', 'showConstraint']) assert.equal(typeof s.layers[k], 'boolean');
    }
});
