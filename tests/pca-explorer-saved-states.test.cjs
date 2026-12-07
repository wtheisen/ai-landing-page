// States the PCA Explorer saved before the runtime (v0: {pts, t1, t2, lock, proj, p1, p2}), and its old
// URLStateManager params. The two links are frozen from the AI2AI PCA chapter (chapters/pca/chapter.pre-split.html
// in wtheisen/ai2ai-book, 2026-12-04); the page must keep reading them. Never edit them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rt = () => import('../static/js/lib/viz-runtime.js');
const model = () => import('../static/js/pca-explorer-model.js');

async function loadFrom(search) {
    const { initialState, parseQuery } = await rt();
    const m = await model();
    return m.normalizeState(initialState(m.STATE_DEFAULTS, parseQuery(search), m.LEGACY_PARAMS, { version: m.STATE_VERSION, migrate: m.migrateState }));
}

const CHAPTER = [
    '?pce-toggle-proj1=1&pce-dataset=custom&pce-noise-x1=0.5&pce-noise-x2=0.5&pce-lock-ortho=1&state=eyJwdHMiOltbMC44MzMzLDAuODU3MV0sWzAuOTE2NywwLjU3MTRdLFswLjY2NjcsMC43MTQzXSxbMC4yNSwwLjQyODZdLFswLjA4MzMsMC40NTcxXSxbMC4xNjY3LDAuMTQyOV1dLCJ0MSI6MC4zLCJ0MiI6LTEuMjcwOCwibG9jayI6MSwicHJvaiI6MSwicDEiOjEsInAyIjowfQ',
    '?pce-dataset=correlated&pce-noise-x1=0.5&pce-noise-x2=0.5&pce-lock-ortho=1&state=eyJwdHMiOltbMC40OTQ5LDAuNDUyOV0sWzAuNTA2OSwwLjQ5OTVdLFswLjY1MzMsMC42NzExXSxbMC40NzczLDAuMzYyNF0sWzAuMzUyNSwwLjQ4OTddLFswLjcwMDYsMC43MzEzXSxbMC40NTk1LDAuNDI4N10sWzAuNjYzOSwwLjY3NzhdLFswLjc5NDYsMC43MTQ2XSxbMC40OTI3LDAuNDI3MV0sWzAuNDczNCwwLjYyODFdLFswLjQ0MjcsMC4zNTU2XSxbMC42Njg4LDAuNTM2MV0sWzAuNDE4MywwLjUwMzldLFswLjQ3ODMsMC40OTQzXSxbMC41Mjk1LDAuNDg3NV0sWzAuMzEzOCwwLjQ0NDldLFswLjY0NjEsMC41ODMxXSxbMC41NzM2LDAuMzk1NV0sWzAuNzQxMSwwLjY0M10sWzAuMzcwNiwwLjM2MjNdLFswLjYzNzUsMC41Nl0sWzAuNTY4LDAuNTk5N10sWzAuNTc1OCwwLjU4NTNdLFswLjQ1MTEsMC40NTc1XSxbMC41ODgzLDAuNjE5OF0sWzAuMjY4MiwwLjI4NDldLFswLjQxNTMsMC4zNTMxXSxbMC41MDM4LDAuNjA2Nl0sWzAuNTQ4NywwLjU3NzJdLFswLjQ0MjQsMC40Njg5XSxbMC43MjAyLDAuNjY2N10sWzAuNDQ1NSwwLjQwMzFdLFswLjQ1NywwLjM3OTddLFswLjY0MjksMC42MTldLFswLjU1MzEsMC41NDc4XSxbMC40MjExLDAuNDE3XSxbMC40MzI4LDAuMzg4MV0sWzAuNjQzNywwLjUxNzNdLFswLjMwNjEsMC4zMzY1XSxbMC4yNjI4LDAuMjQ3OV0sWzAuNTIyMiwwLjU1NDRdLFswLjU1MTMsMC41Njg3XSxbMC4zNjksMC40ODIxXSxbMC4yOTE0LDAuMTUzN11dLCJ0MSI6MC43NzQxLCJ0MiI6Mi4zNDQ5LCJsb2NrIjoxLCJwcm9qIjowLCJwMSI6MCwicDIiOjB9',
];

test('v0, the chapter: six points of my own, PC1 at 0.3, locked, projected onto PC1 only', async () => {
    const s = await loadFrom(CHAPTER[0]);
    assert.equal(s.dataset, 'custom');
    assert.deepEqual(s.points, [[0.8333, 0.8571], [0.9167, 0.5714], [0.6667, 0.7143], [0.25, 0.4286], [0.0833, 0.4571], [0.1667, 0.1429]]);
    assert.equal(s.t1, 0.3);
    assert.equal(s.t2, -1.2708);   // locked: t1 − π/2, as saved
    assert.equal(s.lock, true);
    assert.equal(s.show, 'project');
});

test('v0, the chapter: the saved points win over the dataset param; nothing drawn', async () => {
    const s = await loadFrom(CHAPTER[1]);
    assert.equal(s.dataset, 'custom');
    assert.equal(s.points.length, 45);
    assert.deepEqual(s.points[0], [0.4949, 0.4529]);
    assert.equal(s.t1, 0.7741);
    assert.equal(s.show, 'none');
});

test('v0: both projection steps on shows the coordinates in the new axes; no projection fields keeps the default', async () => {
    const { encodeState } = await rt();
    assert.equal((await loadFrom('?state=' + encodeState({ pts: [[0.1, 0.2], [0.3, 0.5]], proj: 2, p1: 1, p2: 1 }))).show, 'rotate');
    assert.equal((await loadFrom('?state=' + encodeState({ pts: [[0.1, 0.2], [0.3, 0.5]], t1: 1 }))).show, 'project');
});

test('v0: the old params alone', async () => {
    const s = await loadFrom('?pce-dataset=anisotropic&pce-noise-x1=0.2&pce-noise-x2=0.9&pce-lock-ortho=1&pce-toggle-proj1=0');
    assert.equal(s.dataset, 'anisotropic');
    assert.equal(s.noise1, 0.2);
    assert.equal(s.noise2, 0.9);
    assert.equal(s.lock, true);
    assert.equal(s.points, null);
});

test('bare page, embeds, damaged and future states, and the editor fixtures', async () => {
    const { encodeState } = await rt();
    const { STATE_DEFAULTS, normalizeState } = await model();
    const bare = normalizeState({ ...STATE_DEFAULTS });   // the defaults, with the axes on the eigenvectors
    assert.ok(Number.isFinite(bare.t1) && Number.isFinite(bare.t2) && bare.t1 !== 0);
    for (const q of ['', '?embed=1', '?embed=viz', '?embed=fig', '?state=%%%', '?state=eyJrIjoxfQ']) assert.deepEqual(await loadFrom(q), bare);
    const f = await loadFrom('?state=' + encodeState({ v: 9, dataset: 'circular', t1: 1.25, extra: 1 }));
    assert.equal(f.dataset, 'circular');
    assert.equal(f.t1, 1.25);
});

test('v1, frozen: a state written by the rebuilt page', async () => {
    const s = await loadFrom('?state=eyJ2IjoxLCJkYXRhc2V0IjoiY2x1c3RlcmVkIiwic2VlZCI6Miwibm9pc2UxIjowLjMsIm5vaXNlMiI6MC43LCJwb2ludHMiOm51bGwsInQxIjowLjY4MzEsInQyIjoyLjI1MzksImxvY2siOmZhbHNlLCJzaG93Ijoicm90YXRlIiwiZWxsaXBzZSI6dHJ1ZSwiYW5zd2VyIjp0cnVlfQ');
    assert.deepEqual(s, { dataset: 'clustered', seed: 2, noise1: 0.3, noise2: 0.7, points: null, t1: 0.6831, t2: 2.2539, lock: false, show: 'rotate', ellipse: true, answer: true });
});
