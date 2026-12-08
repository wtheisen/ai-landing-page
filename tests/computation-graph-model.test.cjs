// Computation graph: each preset against its question's answer key (ai2ai-book chapters/backprop/questions.html).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/computation-graph-model.js');
const at = async (o = {}) => { const m = await model(); const s = m.normalizeState({ ...m.STATE_DEFAULTS, ...o }); return { m, s, d: m.derive(s) }; };
let M; import('../static/js/computation-graph-model.js').then(m => { M = m; });
const text = syms => M.symsText(syms);
const chainText = c => c.map(f => `∂${M.symText(f.num)}/∂${M.symText(f.den)}`).join(' · ');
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
    assert.deepEqual(d.grad.lines.map(l => `∂L/∂${text([l.sym])} = ${text(l.syms)} ${shape(l.shape)}`), [
        '∂L/∂Z₃ = (ŷ − y) <n, 1>', '∂L/∂A₂ = ∂L/∂Z₃ Ω₃ <n, 16>', '∂L/∂Z₂ = ∂L/∂A₂ ⊙ 𝟙[Z₂ > 0] <n, 16>', '∂L/∂Ω₂ = (∂L/∂Z₂)ᵀ A₁ <16, 32>']);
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
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, acts: 'rx' }).acts, 'rrrr');
});

const tree = (d, e) => (e.k === 'f' ? `∂${M.symText(d.chain[e.i].num)}/∂${M.symText(d.chain[e.i].den)}` : e.k === 'seq' ? e.items.map(x => tree(d, x)).join(' · ') : `(${e.terms.map(x => tree(d, x)).join(' + ')})`);

test('the "Good Luck" RNN: Ω_x is used twice, so the chain adds two paths and d.) is the BPTT slide\'s answer', async () => {
    const { m, d } = await at({ ...(await model()).presetKnobs('rnn'), target: 'Wx' });
    assert.equal(m.flat(d.nested), 'CE(softmax(tanh(x₂ Ω_xᵀ + tanh(x₁ Ω_xᵀ + c₀ Ω_cᵀ + b_c) Ω_cᵀ + b_c) Ω_yᵀ + b_y), y)');
    assert.equal(tree(d, d.tree), '∂L/∂ŷ · ∂ŷ/∂Z_y · ∂Z_y/∂c₂ · ∂c₂/∂Z₂ · (∂Z₂/∂Ω_x + ∂Z₂/∂c₁ · ∂c₁/∂Z₁ · ∂Z₁/∂Ω_x)');
    assert.equal(text(d.grad.matrix), '((ŷ − y) Ω_y ⊙ (1 − c₂²))ᵀ x₂ + (((ŷ − y) Ω_y ⊙ (1 − c₂²)) Ω_c ⊙ (1 − c₁²))ᵀ x₁');
    assert.equal(shape(d.grad.shape), '<16, 8>');
    assert.deepEqual(d.params, ['Wx', 'Wc', 'bc', 'Wy', 'by']);
});

test('the RNN\'s hidden bias (Exam 02 Q19c): two paths, the direct one first', async () => {
    const { d } = await at({ ...(await model()).presetKnobs('rnn'), target: 'bc' });
    assert.equal(tree(d, d.tree), '∂L/∂ŷ · ∂ŷ/∂Z_y · ∂Z_y/∂c₂ · ∂c₂/∂Z₂ · (∂Z₂/∂b_c + ∂Z₂/∂c₁ · ∂c₁/∂Z₁ · ∂Z₁/∂b_c)');
});

test('the CNN with two conv blocks: the Training CNNs chain for K₁, through pools, flatten and a flipped kernel', async () => {
    const { m, d } = await at({ ...(await model()).presetKnobs('cnn'), layers: 2 });
    assert.equal(m.flat(d.nested), 'CE(softmax(flatten(maxpool(relu(maxpool(relu(X ⋆ K₁ + b₁)) ⋆ K₂ + b₂))) Ω₃ᵀ + b₃), y)');
    assert.equal(chainText(d.chain), '∂L/∂ŷ · ∂ŷ/∂Z₃ · ∂Z₃/∂F · ∂F/∂P₂ · ∂P₂/∂A₂ · ∂A₂/∂Z₂ · ∂Z₂/∂P₁ · ∂P₁/∂A₁ · ∂A₁/∂Z₁ · ∂Z₁/∂K₁');
    assert.equal(text(d.grad.lines.find(l => l.n === 'P1').syms), '∂L/∂Z₂ ⋆ flip(K₂)');
    assert.equal(shape(d.by.F.shape), '<n, 784>');
    assert.equal(shape(d.grad.shape), '<8, 1, 3, 3>');
    assert.equal((await at({ ...(await model()).presetKnobs('cnn'), layers: 3 })).s.layers, 2);
});

test('the transformer block: the residual stream adds a path round the feed-forward layer; X₁ and N₁ are named in b.)', async () => {
    const { m, d } = await at((await model()).presetKnobs('transformer'));
    assert.equal(m.flat(d.nested), 'CE(softmax((X₁ + relu(LN(X₁) Ω₁ᵀ + b₁) Ω₂ᵀ + b₂) Ω_yᵀ + b_y), y)');
    assert.deepEqual(d.where.map(w => m.symText(w.sym)), ['X₁', 'N₁']);
    assert.equal(tree(d, d.tree), '∂L/∂ŷ · ∂ŷ/∂Z_y · ∂Z_y/∂X₂ · (∂X₂/∂X₁ + ∂X₂/∂A₁ · ∂A₁/∂Z₁ · ∂Z₁/∂N₂ · ∂N₂/∂X₁) · ∂X₁/∂C · ∂C/∂V · ∂V/∂Ω_V');
    assert.equal(text(d.grad.lines.find(l => l.n === 'X1').syms), '∂L/∂X₂ + LN′(∂L/∂N₂)');
    assert.equal(text(d.grad.lines.find(l => l.n === 'WV').syms), '(∂L/∂V)ᵀ N₁');
    const q = (await at({ ...(await model()).presetKnobs('transformer'), target: 'WQ' })).d;
    assert.equal(text(q.grad.lines.find(l => l.n === 'S').syms), 'P ⊙ (∂L/∂P − Σ_cols (∂L/∂P ⊙ P))');
    assert.equal(q.grad.matrix, null);   // too long for one line: the table carries it
});

test('normalize: a target the network doesn\'t have becomes its preset\'s', async () => {
    const m = await model();
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, preset: 'rnn', target: 'W2' }).target, 'Wx');
    assert.equal(m.normalizeState({ ...m.STATE_DEFAULTS, preset: 'transformer', target: 'b2' }).target, 'b2');
});

test('your own FFN: each layer as wide as its setting; sizes off the list take the defaults', async () => {
    const { d } = await at({ preset: 'custom', layers: 2, head: 'ce', n0: 16, h1: 8, h2: 4, nOut: 3, target: 'W2' });
    const by = id => d.nodes.find(n => n.id === id);
    assert.equal(shape(by('W1').shape), '<8, 16>');
    assert.equal(shape(by('W2').shape), '<4, 8>');
    assert.equal(shape(by('W3').shape), '<3, 4>');
    const { s } = await at({ preset: 'custom', n0: 5, nOut: 1 });
    assert.equal(s.n0, 784);
    assert.equal(s.nOut, 2);
});

test('random networks: every one is a valid state that the four parts can answer', async () => {
    const m = await model();
    let seed = 7; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 60; i++) {
        const r = m.randomNet(rand), s = m.normalizeState({ ...m.STATE_DEFAULTS, ...r });
        assert.deepEqual(s, { ...m.STATE_DEFAULTS, ...r }, 'normalize leaves a random net as drawn');
        const d = m.derive(s);
        assert.ok(d.chain.length >= 3 && d.grad.lines.length >= 1);
        assert.deepEqual(d.grad.shape, d.by[s.target].shape);
    }
});

test('regression (FFN 6, linear + MSE): ŷ = Z, the chain starts 2(ŷ − y)/n, and the code uses nn.MSELoss', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, ...m.presetKnobs('regress'), part: 'd' });
    const d = m.derive(s);
    assert.equal(m.symsText(d.nodes.find(n => n.id === 'yhat').eq), 'ŷ = Z₃');
    assert.equal(m.symsText(d.nodes.find(n => n.id === 'L').eq), 'L = MSE(ŷ, y)');
    assert.ok(m.symsText(d.grad.inOrder).startsWith('2(ŷ − y)/n'));
    assert.ok(d.code.some(l => l.t.includes('nn.MSELoss()')));
    assert.ok(!d.canNumber);
});

test('four hidden layers: five weights, and the chain to W1 runs through every layer', async () => {
    const m = await model();
    const s = m.normalizeState({ ...m.STATE_DEFAULTS, preset: 'custom', layers: 4, target: 'W1' });
    const d = m.derive(s);
    assert.ok(d.by.W5 && !d.by.W6);
    assert.equal(d.chain.at(-1).den.t ?? m.symText(d.chain.at(-1).den), 'Ω₁');
    assert.deepEqual(d.grad.shape, d.by.W1.shape);
});
