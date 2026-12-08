// Computation graph: each preset against its question's answer key (ai2ai-book chapters/backprop/questions.html).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/computation-graph-model.js');
const at = async (o = {}) => { const m = await model(); const s = m.normalizeState({ ...m.STATE_DEFAULTS, ...o }); return { m, s, d: m.derive(s) }; };
const text = syms => syms.map(x => x.t).join('');
const chainText = c => c.map(f => `∂${f.num.t}/∂${f.den.t}`).join(' · ');
const shape = a => `<${a.join(', ')}>`;

test('a.) the lecture exercise graph: Z = A Ωᵀ + b down the middle, weights left, biases and y right', async () => {
    const { m, d } = await at((await model()).presetKnobs('lecture'));
    const mid = d.nodes.filter(n => n.col === 0).map(n => text(n.eq));
    assert.deepEqual(mid, ['X', 'Z₁ = X Ω₁ᵀ + b₁', 'A₁ = relu(Z₁)', 'Z₂ = A₁ Ω₂ᵀ + b₂', 'A₂ = relu(Z₂)', 'Z₃ = A₂ Ω₃ᵀ + b₃', 'ŷ = σ(Z₃)', 'L = BCE(ŷ, y)']);
    assert.deepEqual(d.nodes.filter(n => n.col === -1).map(n => n.id), ['W1', 'W2', 'W3']);
    assert.deepEqual(d.nodes.filter(n => n.col === 1).map(n => n.id), ['b1', 'b2', 'b3', 'y']);
    const by = id => d.nodes.find(n => n.id === id);
    assert.equal(shape(by('W1').shape), '<32, 2>');
    assert.equal(shape(by('W2').shape), '<16, 32>');
    assert.equal(shape(by('Z3').shape), '<n, 1>');
    assert.ok(m.PARTS.length === 4);
});

test('b.) the lecture exercise loss, as the key writes it', async () => {
    const { m, d } = await at((await model()).presetKnobs('lecture'));
    assert.equal(m.flat(d.nested), 'BCE(σ(relu(relu(X Ω₁ᵀ + b₁) Ω₂ᵀ + b₂) Ω₃ᵀ + b₃), y)');
});

test('c.) and d.) the lecture exercise ∂L/∂Ω₂: the key\'s chain, ((ŷ − y) Ω₃ ⊙ 𝟙[Z₂ > 0])ᵀ A₁, 16 × 32', async () => {
    const { d } = await at({ ...(await model()).presetKnobs('lecture'), target: 'W2' });
    assert.equal(chainText(d.chain), '∂L/∂ŷ · ∂ŷ/∂Z₃ · ∂Z₃/∂A₂ · ∂A₂/∂Z₂ · ∂Z₂/∂Ω₂');
    assert.equal(text(d.grad.matrix), '((ŷ − y) Ω₃ ⊙ 𝟙[Z₂ > 0])ᵀ A₁');
    assert.equal(shape(d.grad.shape), '<16, 32>');
    assert.deepEqual(d.grad.steps.map(st => shape(st.shape)), ['<n, 1>', '<n, 16>', '<n, 16>', '<16, n>', '<16, 32>']);
    assert.equal(d.grad.local.length, d.chain.length);
});

test('PP03 Q2: ∂L/∂b₁ with two sigmoid layers, in the key\'s order', async () => {
    const { m, d } = await at((await model()).presetKnobs('pp03'));
    assert.equal(m.flat(d.nested), 'CE(softmax(σ(σ(X Ω₁ᵀ + b₁) Ω₂ᵀ + b₂) Ω₃ᵀ + b₃), y)');
    assert.equal(chainText(d.chain), '∂L/∂ŷ · ∂ŷ/∂Z₃ · ∂Z₃/∂A₂ · ∂A₂/∂Z₂ · ∂Z₂/∂A₁ · ∂A₁/∂Z₁ · ∂Z₁/∂b₁');
    assert.equal(text(d.grad.inOrder), '(ŷ − y)(Ω₃)(σ(Z₂)(1 − σ(Z₂)))(Ω₂)(σ(Z₁)(1 − σ(Z₁)))(1)');
    assert.equal(shape(d.grad.shape), '<1, 256>');
});

test('the old final (Model4_1): 784 → 100 → 10, the chain for b₁', async () => {
    const { d } = await at();
    assert.equal(chainText(d.chain), '∂L/∂ŷ · ∂ŷ/∂Z₂ · ∂Z₂/∂A₁ · ∂A₁/∂Z₁ · ∂Z₁/∂b₁');
    assert.equal(text(d.grad.matrix), 'Σ_rows ((ŷ − y) Ω₂ ⊙ 𝟙[Z₁ > 0])');
    assert.deepEqual(d.params, ['W1', 'b1', 'W2', 'b2']);
});

test('the last layer\'s weights: (ŷ − y)ᵀ A, no extra brackets', async () => {
    const { d } = await at({ target: 'W2' });
    assert.equal(text(d.grad.matrix), '(ŷ − y)ᵀ A₁');
    assert.equal(shape(d.grad.shape), '<10, 100>');
});

test('numbers: the football net matches the book\'s graph-back figure', async () => {
    const { d } = await at({ ...(await model()).presetKnobs('football'), numbers: true });
    const r = v => Math.round(v * 100) / 100, R = M => M.map(row => row.map(r));
    const { val, grad } = d.num;
    assert.equal(r(val.yhat[0][0]), 0.55);
    assert.deepEqual(R(grad.yhat), [[2.23]]);
    assert.deepEqual(R(grad.Z2), [[0.55]]);
    assert.deepEqual(R(grad.A1), [[0.33, -0.28]]);
    assert.deepEqual(R(grad.Z1), [[0.33, -0.28]]);
    assert.deepEqual(R(grad.W1), [[0.15, 0.59], [-0.12, -0.5]]);
    assert.deepEqual(R(grad.b1), [[0.33, -0.28]]);
    assert.deepEqual(R(grad.W2), [[0.32, 0.38]]);
    assert.deepEqual(R(grad.b2), [[0.55]]);
    assert.equal(d.spec.batch, 1);
});

test('numbers: a softmax head\'s ŷ − y, checked against a finite difference', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.presetKnobs('football'), layers: 2, acts: 'srr', head: 'ce', numbers: true });
    const sp = m.specOf(s), { grad } = m.numbersOf(sp);
    // nudge one weight of layer 1 and watch the loss
    const loss = () => m.numbersOf(sp).val.L[0][0];
    const W = m.numbersOf(sp).val.W1;   // the shared table: nudge it in place, then put it back
    const h = 1e-6, before = loss(); W[0][1] += h; const after = loss(); W[0][1] -= h;
    assert.ok(Math.abs((after - before) / h - grad.W1[0][1]) < 1e-4);
});

test('normalize: numbers only on the football net; a target past the last layer comes back in range', async () => {
    const m = await model();
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, numbers: true }).numbers, false);
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, layers: 1, target: 'W4' }).target, 'W2');
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, target: 'junk' }).target, 'b1');
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, acts: 'rx' }).acts, 'rrr');
});
