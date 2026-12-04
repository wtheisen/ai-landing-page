const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = () => import('../static/js/diffusion-model.js');

test('schedules: ᾱ starts at 1, falls every step, ends near pure noise for any number of steps', async () => {
    const m = await model();
    for (const name of ['linear', 'cosine']) for (const T of [10, 37, 50, 200]) {
        const s = m.schedule(name, T);
        assert.equal(s.abar[0], 1);
        for (let t = 1; t <= T; t++) {
            assert.ok(s.abar[t] < s.abar[t - 1]);
            assert.ok(Math.abs(s.abar[t] - s.abar[t - 1] * s.alpha[t]) < 1e-12);
            assert.ok(Math.abs(s.alpha[t] + s.beta[t] - 1) < 1e-12);
        }
        assert.ok(s.abar[T] < 1e-4, `${name} ${T}: ${s.abar[T]}`);
    }
    // halfway the cosine schedule keeps far more signal than the linear one
    assert.ok(m.schedule('cosine', 50).abar[25] > 0.4 && m.schedule('linear', 50).abar[25] < 0.1);
});

test('forward chain: one data point copied many times spreads as N(√ᾱ x₀, 1 − ᾱ)', async () => {
    const m = await model();
    const x0 = [1.5, -1], data = Array.from({ length: 4000 }, () => x0), sch = m.schedule('linear', 50);
    const f = m.forward(data, sch, 3);
    for (const t of [5, 15, 50]) {
        const P = f[t], n = P.length, mx = P.reduce((a, p) => a + p[0], 0) / n, vx = P.reduce((a, p) => a + (p[0] - mx) ** 2, 0) / n;
        const r = Math.sqrt(sch.abar[t]);
        assert.ok(Math.abs(mx - r * x0[0]) < 0.05, `t ${t} mean ${mx}`);
        assert.ok(Math.abs(vx - (1 - sch.abar[t])) < 0.06, `t ${t} var ${vx}`);
    }
});

test('denoiser: at no noise it returns the nearby point; at pure noise, the mean of the data', async () => {
    const m = await model();
    const data = [[0, 0], [2, 0], [0, 2]];
    const a = m.denoise(data, [2.01, 0.02], 1 - 1e-9);
    assert.ok(Math.abs(a[0] - 2.01) < 1e-3 && Math.abs(a[1] - 0.02) < 1e-3);   // x̂₀ = x itself when there is no noise
    const b = m.denoise(data, [5, -3], 1e-9);
    assert.ok(Math.abs(b[0] - 2 / 3) < 1e-3 && Math.abs(b[1] - 2 / 3) < 1e-3);
});

test('reverse: starts from the forward chain\'s last frame and lands on the data, as new points', async () => {
    const m = await model();
    for (const dist of m.DIST_ORDER) {
        const r = m.run(dist, 50, 'linear', 1);
        assert.deepEqual(r.rev[50], r.fwd[50]);
        assert.ok(m.nearShare(r.data, r.rev[0]) > 0.9, dist);
        assert.ok(m.nearShare(r.data, r.fwd[50]) < 0.45, dist);
        const copies = r.rev[0].filter(x => m.nearestData(r.data, x).d2 < 1e-4).length;
        assert.ok(copies < 30, `${dist}: ${copies} copies`);
        assert.equal(r.revBand.length, m.N);
    }
    // the same seed gives the same points; another gives others
    assert.deepEqual(m.run('ring', 20, 'cosine', 4).rev[0], m.run('ring', 20, 'cosine', 4).rev[0]);
    assert.notDeepEqual(m.run('ring', 20, 'cosine', 4).rev[0], m.run('ring', 20, 'cosine', 5).rev[0]);
});

test('frames: forward, reverse and both map k to (phase, t) and back; the last frame is null', async () => {
    const m = await model();
    const base = m.normalizeState({ steps: 20 });
    for (const mode of ['forward', 'reverse', 'both']) {
        const n = m.frameCount({ ...base, mode });
        for (let k = 0; k < n; k++) {
            const s = m.normalizeState({ ...base, mode, k });
            const { phase, t } = m.frameOf(s);
            assert.equal(m.frameFor(s, phase, t), k === n - 1 ? null : k);
        }
    }
    assert.deepEqual(m.frameOf(m.normalizeState({ ...base, mode: 'reverse', k: null })), { phase: 'reverse', t: 0 });
    assert.deepEqual(m.frameOf(m.normalizeState({ ...base, mode: 'both', k: 25 })), { phase: 'reverse', t: 15 });
    assert.equal(m.normalizeState({ ...base, k: 20 }).k, null);
});

test('derive: the picked point\'s path runs from the data (or the noise) to the current step', async () => {
    const m = await model();
    const f = m.derive(m.normalizeState({ steps: 20, mode: 'forward', k: 8, pick: 5 }));
    assert.equal(f.path.length, 9);
    assert.deepEqual(f.path[0], f.run.data[5]);
    const b = m.derive(m.normalizeState({ steps: 20, mode: 'both', k: 30, pick: 5 }));
    assert.equal(b.phase, 'reverse'); assert.equal(b.t, 10);
    assert.equal(b.path.length, 21 + 11);
    assert.deepEqual(b.path[b.path.length - 1], b.points[5]);
    assert.ok(m.describe(m.normalizeState({}), m.derive(m.normalizeState({}))).startsWith('Adding noise'));
});
