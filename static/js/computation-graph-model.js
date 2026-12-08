/**
 * Computation graph: the model behind static/js/computation-graph.js. Pure: no DOM.
 *
 * Eric's four-part question (Backprop and BPTT chapters, lecture exercises, practice packets, exams):
 *   a.) draw the computation graph;  b.) give the loss as one nested function;
 *   c.) give the derivative chain for one weight or bias;  d.) give the equation you'd use to calculate it.
 *
 * A network is a preset: a feed-forward net from one of those questions (with knobs: 1–3 hidden layers, ReLU or
 * sigmoid each, σ + BCE or softmax + CE), the "Good Luck" RNN of the BPTT slides, a small CNN (1–2 conv blocks) or one
 * pre-norm transformer block. Each is a list of blocks: leaves (inputs, weights, biases, labels) and computed blocks,
 * each computed one with its equation, its shape, where it sits (row, column; column 0 is the middle) and, for each
 * input, its backward rule. From that one list come all four answers:
 *   b.) the loss written inside out (a block used twice is named and defined after: "where X₁ = …");
 *   c.) every path from L back to the parameter, its shared steps factored out, so a weight used twice (the RNN's) is
 *       one product with a sum inside, as the BPTT key writes it;
 *   d.) ∂L/∂ each block on those paths, one line each with its shape, and put together when that is short enough.
 *
 * The notation is the book's: Z = A Ωᵀ + b, shapes <rows, cols> with the batch (or the tokens) first, as PyTorch has
 * them; Ω is <out, in>. Colours are the book's network colours: inputs and the residual stream red, weights blue, biases
 * grey, pre-activations purple, activations, states and ŷ gold, labels green; L and operations plain.
 *
 * The football net (the Backprop chapter's worked example) also has numbers: one game, every value forward and every
 * derivative back.
 */

export const PRESETS = {
    final: { arch: 'ffn', label: 'FFN 1', n0: 784, widths: [100, 64, 32, 16], classes: 10, batch: 'n', layers: 1, acts: 'rrrr', head: 'ce', target: 'b1',
        src: 'Backprop exercise (old final exam question)' },
    lecture: { arch: 'ffn', label: 'FFN 2', n0: 2, widths: [32, 16, 8, 4], classes: 2, batch: 'n', layers: 2, acts: 'rrrr', head: 'bce', target: 'W2',
        src: 'Backprop lecture exercise' },
    pp03: { arch: 'ffn', label: 'FFN 3', n0: 784, widths: [256, 64, 32, 16], classes: 10, batch: 'n', layers: 2, acts: 'ssss', head: 'ce', target: 'b1',
        src: 'Practice Packet 03, Q2' },
    exam3: { arch: 'ffn', label: 'FFN 4', n0: 784, widths: [64, 32, 16, 8], classes: 10, batch: 'n', layers: 1, acts: 'ssss', head: 'ce', target: 'b1',
        src: 'Exam 03 (Fall 2024), Q6' },
    football: { arch: 'ffn', label: 'FFN 5', n0: 2, widths: [2, 2, 2, 2], classes: 2, batch: 141, layers: 1, acts: 'rrrr', head: 'bce', target: 'W1', numbers: true,
        src: 'The Backprop chapter’s worked example (Clemson, 2015)' },
    regress: { arch: 'ffn', label: 'FFN 6 (regression)', n0: 13, widths: [32, 16, 8, 4], classes: 1, batch: 'n', layers: 2, acts: 'rrrr', head: 'mse', target: 'W2',
        src: 'Regression: a linear output and MSE (say, a game’s rushing yards from 13 stats)' },
    custom: { arch: 'ffn', label: 'FFN: your own', n0: 784, widths: [100, 64, 32, 16], classes: 10, batch: 'n', layers: 2, acts: 'rrrr', head: 'ce', target: 'W1',
        src: 'Sizes from the settings, or drawn at random' },
    rnn: { arch: 'rnn', label: 'RNN: “Good Luck”', d: 8, h: 16, V: 22, layers: 1, acts: 'rrr', head: 'ce', target: 'Wx',
        src: 'BPTT lecture (old exam question): two tokens, output at the last' },
    cnn: { arch: 'cnn', label: 'CNN: MNIST', layers: 1, acts: 'rrr', head: 'ce', target: 'K1',
        src: 'The CNN chapter’s Training CNNs questions, made small' },
    transformer: { arch: 'tf', label: 'Transformer: one block', T: 8, d: 768, dff: 3072, V: 50257, layers: 1, acts: 'rrr', head: 'ce', target: 'WV',
        src: 'The Transformer chapter’s pre-norm block, one head' },
};
export const PRESET_ORDER = ['final', 'lecture', 'pp03', 'exam3', 'football', 'regress', 'custom', 'rnn', 'cnn', 'transformer'];

// your own feed-forward net: each layer's width one of these (the sizes exam questions use); at least 2 classes
export const SIZES = [1, 2, 3, 4, 8, 10, 13, 16, 32, 64, 100, 128, 256, 512, 784];
const SIZE_KEYS = ['n0', 'h1', 'h2', 'h3', 'h4', 'nOut'];
export const MAX_HIDDEN = 4;

/** A feed-forward net drawn at random: its depth, widths, activations, output and the parameter asked about. */
export function randomNet(rand = Math.random) {
    const pick = a => a[Math.floor(rand() * a.length)];
    const layers = pick([2, 3, 4]), head = pick(['ce', 'bce', 'mse']);   // regression as often as either classifier
    const hidden = [0, 1, 2, 3].map(() => pick([2, 4, 8, 16, 32, 64, 100, 128, 256])).sort((a, b) => b - a);   // narrowing, as nets usually do
    const k = 1 + Math.floor(rand() * (layers + 1));
    return { preset: 'custom', layers, head, acts: [0, 1, 2, 3].map(() => pick('rrs')).join(''), n0: pick([2, 4, 8, 13, 16, 64, 100, 256, 784]),
             h1: hidden[0], h2: hidden[1], h3: hidden[2], h4: hidden[3], nOut: head === 'mse' ? pick([1, 1, 2, 3]) : pick([2, 3, 4, 10]), target: `${pick('Wb')}${k}`, numbers: false };
}
export const PARTS = ['a', 'b', 'c', 'd'];

const SUB = '₀₁₂₃₄₅₆₇₈₉';
export const sub = n => String(n).split('').map(d => SUB[+d]).join('');

// ---- symbols ----
// { t: text, s: a letter subscript (drawn small), a: what follows it (ᵀ, ²), c: colour name, n: the block it names }
const sy = (t, c, n, s) => (s ? { t, s, c, n } : { t, c, n });
const T = t => ({ t });
const after = (x, a) => (a ? { ...x, a: (x.a || '') + a } : x);
/** A symbol as plain text: Ω_Q for Ω with a small Q. */
export const symText = x => x.t + (x.s ? `_${x.s}` : '') + (x.a || '');
export const symsText = xs => xs.map(symText).join('');

const ACT = { relu: 'relu', sigmoid: 'σ', tanh: 'tanh' };
const HEAD = { bce: { f: 'σ', loss: 'BCE' }, ce: { f: 'softmax', loss: 'CE' }, mse: { f: '', loss: 'MSE' } };   // regression: no activation, ŷ = Z
const shp = (...a) => a;
const st = a => `<${a.join(', ')}>`;

// ---- part d.'s expressions: a small tree, drawn with as few brackets as reading left to right needs ----
// d: ∂L/∂ a block;  s: symbols;  mm: a b;  had: a ⊙ b;  conv: a ⋆ b;  div: a / b;  T: aᵀ;  add: a + b;  minus: a − b;
// pre: Σ_rows a;  call: f(a)
const E = {
    d: n => ({ k: 'd', n }), s: (...syms) => ({ k: 's', syms }), mm: (a, b) => ({ k: 'mm', a, b }), had: (a, b) => ({ k: 'had', a, b }),
    conv: (a, b) => ({ k: 'conv', a, b }), div: (a, b) => ({ k: 'div', a, b }), T: a => ({ k: 'T', a }), add: terms => (terms.length === 1 ? terms[0] : { k: 'add', terms }),
    minus: (a, b) => ({ k: 'minus', a, b }), pre: (f, a) => ({ k: 'pre', f, a }), call: (f, a) => ({ k: 'call', f, a }),
};
const INFIX = { mm: ' ', had: ' ⊙ ', conv: ' ⋆ ', div: ' / ' };
/**
 * { syms, p, k }: p is how tightly it binds (4 an atom, 3 a product, 2 a prefix sum, 1 a sum), k its outer operation.
 * dsym(n) gives ∂L/∂n: its name, or the expression itself when the whole thing is put together.
 */
function draw(e, dsym) {
    const par = r => [T('('), ...r.syms, T(')')];
    switch (e.k) {
        case 'd': return dsym(e.n);
        case 's': return { syms: e.syms, p: 4, k: 's' };
        case 'T': { const a = draw(e.a, dsym); return { syms: [...(a.p < 4 || a.k === 'name' ? par(a) : a.syms), T('ᵀ')], p: 4, k: 'T' }; }   // (∂L/∂Z)ᵀ
        case 'call': return { syms: [T(`${e.f}(`), ...draw(e.a, dsym).syms, T(')')], p: 4, k: 'call' };
        case 'pre': { const a = draw(e.a, dsym); return { syms: [T(`${e.f} `), ...(a.p < 4 ? par(a) : a.syms)], p: 2, k: 'pre' }; }
        case 'add': return { syms: e.terms.flatMap((t, i) => { const r = draw(t, dsym); return [...(i ? [T(' + ')] : []), ...(r.p < 2 ? par(r) : r.syms)]; }), p: 1, k: 'add' };
        case 'minus': { const a = draw(e.a, dsym), b = draw(e.b, dsym); return { syms: [...a.syms, T(' − '), ...(b.p < 2 ? par(b) : b.syms)], p: 1, k: 'minus' }; }
        default: {   // a product: its left side stays bare when that reads the same (a Ω ⊙ d), else in brackets ((a ⊙ d) Ω)
            const a = draw(e.a, dsym), b = draw(e.b, dsym);
            const bareLeft = a.p === 4 || (a.p === 3 && (a.k === e.k || (e.k === 'had' && a.k === 'mm')));
            return { syms: [...(bareLeft ? a.syms : par(a)), T(INFIX[e.k]), ...(b.p < 4 ? par(b) : b.syms)], p: 3, k: e.k };
        }
    }
}

// ---- building a network ----

/**
 * A network under construction. leaf: an input, weight, bias or label. op: a computed block: rhs is its equation's
 * right side (text, and inputs as { r: id, a: 'ᵀ' }); back[input] its backward rule:
 *   form: the local derivative ∂this/∂input, as the key writes it (c.)'s factor, d.)'s in-order answer);
 *   tag: what its arrow says in d.);  go(δ): ∂L/∂input from δ = ∂L/∂this;  note: what that step does to the shape.
 * infix: its equation is a product or a sum (so it goes in brackets inside another one).
 */
function net() {
    const nodes = [], by = {};
    const add = n => { nodes.push(n); by[n.id] = n; return n; };
    return {
        nodes, by,
        leaf: (id, sym, shape, row, col, kind = 'leaf') => { const s = { ...sym, n: id }; return add({ id, kind, sym: s, eq: [s], shape, row, col }); },
        op(id, sym, rhs, shape, row, col, back, o = {}) {
            const s = { ...sym, n: id };
            const parts = rhs.map(p => (p.r ? after(by[p.r].sym, p.a) : T(p)));
            return add({ id, kind: 'op', sym: s, rhs, eq: [s, T(' = '), ...parts], shape, row, col, back, ins: [...new Set(rhs.filter(p => p.r).map(p => p.r))], ...o });
        },
    };
}
const R = (r, a) => ({ r, a });

// backward rules, shared by the networks
const mmNote = (a, b) => `${st(a)} × ${st(b)}`;
const rules = {
    /** Z = … + In Ωᵀ + …: back to In (× Ω), to Ω ((∂L/∂Z)ᵀ In), to b (sum the rows), or a residual In (straight through). */
    toIn: (W, Z, In) => ({ form: [W.sym], tag: [T('× '), W.sym], go: d => E.mm(d, E.s(W.sym)), note: mmNote(Z.shape, W.shape) }),
    toW: (In, Z, W) => ({ form: [In.sym], tag: [T('× '), In.sym], go: d => E.mm(E.T(d), E.s(In.sym)),
        note: `${mmNote([Z.shape[1], Z.shape[0]], In.shape)}: ${Z.shape[0] === 1 ? 'one row' : 'sums over the batch'}` }),
    toB: () => ({ form: [T('1')], tag: [T('× 1')], go: d => E.pre('Σ_rows', d), note: 'one bias per unit: add up the rows' }),
    resid: () => ({ form: [T('1')], tag: [T('+ 1')], go: d => d, note: 'the residual: straight back' }),
    act: (kind, Z, A) => {
        const form = kind === 'relu' ? [T('𝟙['), Z.sym, T(' > 0]')]
            : kind === 'sigmoid' ? [T('σ('), Z.sym, T(')(1 − σ('), Z.sym, T('))')]
                : [T('(1 − '), after(A.sym, '²'), T(')')];
        return { form, tag: [T('⊙ '), ...form], go: d => E.had(d, E.s(...form)), note: 'elementwise: the shape stays' };
    },
};

/** σ + BCE or softmax + CE on Z: ŷ in row `row`, then L (and y beside it). */
function headOn(g, Z, head, row) {
    const yh = sy('ŷ', 'gold', 'yhat');
    g.op('yhat', sy('ŷ', 'gold'), head === 'mse' ? [R(Z.id)] : [`${HEAD[head].f}(`, R(Z.id), ')'], Z.shape, row, 0, {
        [Z.id]: { form: head === 'bce' ? [yh, T('(1 − '), yh, T(')')] : head === 'mse' ? [T('1')] : [T('the softmax Jacobian')] },
    });
    g.leaf('y', sy('y', 'green'), Z.shape, row + 1, 1);
    g.op('L', sy('L'), [`${HEAD[head].loss}(`, R('yhat'), ', ', R('y'), ')'], [1], row + 1, 0, {
        yhat: { form: head === 'bce' ? [T('−(y/ŷ − (1 − y)/(1 − ŷ))')] : head === 'mse' ? [T('2(ŷ − y)/n')] : [T('−y / ŷ')] },
    });
}

/** Z = In Ωᵀ + b in the middle of row `row` (no b when b is null). */
function linear(g, id, sym, In, W, b, shape, row) {
    const Z = { id, shape };
    const back = { [In.id]: rules.toIn(W, Z, In), [W.id]: rules.toW(In, Z, W), ...(b ? { [b.id]: rules.toB() } : {}) };
    return g.op(id, sym, [R(In.id), ' ', R(W.id, 'ᵀ'), ...(b ? [' + ', R(b.id)] : [])], shape, row, 0, back, { infix: true });
}

// ---- the networks ----

/** The feed-forward net: X, then Z_k = A_{k−1} Ω_kᵀ + b_k and A_k = act(Z_k), then ŷ and L. Ω left, b right. */
function ffn(sp) {
    const { K, n, acts, head, batch: B } = sp, g = net();
    let In = g.leaf('X', sy('X', 'red'), shp(B, n[0]), 0, 0), row = 1;
    for (let k = 1; k <= K; k++) {
        const W = g.leaf(`W${k}`, sy(`Ω${sub(k)}`, 'blue'), shp(n[k], n[k - 1]), row, -1, 'param');
        const b = g.leaf(`b${k}`, sy(`b${sub(k)}`, 'gray'), shp(1, n[k]), row, 1, 'param');
        const Z = linear(g, `Z${k}`, sy(`Z${sub(k)}`, 'purple'), In, W, b, shp(B, n[k]), row++);
        if (k === K) { headOn(g, Z, head, row); break; }
        const a = acts[k - 1], A = { id: `A${k}`, sym: sy(`A${sub(k)}`, 'gold') };
        In = g.op(A.id, A.sym, [`${ACT[a]}(`, R(Z.id), ')'], Z.shape, row++, 0, { [Z.id]: rules.act(a, Z, A) }, { act: a, k });
    }
    return g;
}

/**
 * The "Good Luck" RNN: c₀, then for each token Z_t = x_t Ω_xᵀ + c_{t−1} Ω_cᵀ + b_c and c_t = tanh(Z_t); only the last
 * token has an output, Z_y = c₂ Ω_yᵀ + b_y, ŷ = softmax(Z_y). Ω_x, Ω_c and b_c are one block each, in the row
 * between the two steps, feeding both: the same weights at every step. The tokens come in from the far left.
 */
function rnn(sp) {
    const { d, h, V } = sp.P, g = net();
    let c = g.leaf('c0', sy('c₀', 'gold'), shp(1, h), 0, 0);
    const Wx = g.leaf('Wx', sy('Ω', 'blue', 0, 'x'), shp(h, d), 2, -1, 'param');
    const Wc = g.leaf('Wc', sy('Ω', 'blue', 0, 'c'), shp(h, h), 2, 1, 'param');
    g.leaf('bc', sy('b', 'gray', 0, 'c'), shp(1, h), 2, 2, 'param');
    for (let t = 1; t <= 2; t++) {
        const row = 2 * t - 1, x = g.leaf(`x${t}`, sy(`x${sub(t)}`, 'red'), shp(1, d), row, -2);
        const Z = { id: `Z${t}`, shape: shp(1, h) };
        const Zt = g.op(Z.id, sy(`Z${sub(t)}`, 'purple'), [R(x.id), ' ', R('Wx', 'ᵀ'), ' + ', R(c.id), ' ', R('Wc', 'ᵀ'), ' + ', R('bc')], Z.shape, row, 0, {
            [x.id]: rules.toIn(Wx, Z, x), Wx: rules.toW(x, Z, Wx), [c.id]: rules.toIn(Wc, Z, c), Wc: rules.toW(c, Z, Wc), bc: rules.toB(),
        }, { infix: true });
        const C = { id: `c${t}`, sym: sy(`c${sub(t)}`, 'gold') };
        c = g.op(C.id, C.sym, ['tanh(', R(Zt.id), ')'], Z.shape, row + 1, 0, { [Zt.id]: rules.act('tanh', Zt, C) });
    }
    const Wy = g.leaf('Wy', sy('Ω', 'blue', 0, 'y'), shp(V, h), 5, -1, 'param'), by = g.leaf('by', sy('b', 'gray', 0, 'y'), shp(1, V), 5, 1, 'param');
    headOn(g, linear(g, 'Zy', sy('Z', 'purple', 0, 'y'), c, Wy, by, shp(1, V), 5), 'ce', 6);
    return g;
}

/**
 * A small CNN on MNIST: X <n, 1, 28, 28>, then 1 or 2 conv blocks (Z = X ⋆ K + b, A = relu(Z), P = maxpool(A); 3 × 3
 * kernels with padding 1, 8 then 16 filters; pooling halves the size), flatten, one linear layer, softmax + CE.
 */
function cnn(sp) {
    const nb = sp.layers, g = net();
    let In = g.leaf('X', sy('X', 'red'), shp('n', 1, 28, 28), 0, 0), row = 1, ch = 1, side = 28;
    for (let k = 1; k <= nb; k++) {
        const f = 8 * k;
        const K = g.leaf(`K${k}`, sy(`K${sub(k)}`, 'blue'), shp(f, ch, 3, 3), row, -1, 'param');
        const b = g.leaf(`b${k}`, sy(`b${sub(k)}`, 'gray'), shp(f), row, 1, 'param');
        const X0 = In;
        const Z = g.op(`Z${k}`, sy(`Z${sub(k)}`, 'purple'), [R(X0.id), ' ⋆ ', R(K.id), ' + ', R(b.id)], shp('n', f, side, side), row++, 0, {
            [X0.id]: { form: [T('flip('), K.sym, T(')')], tag: [T('⋆ flip('), K.sym, T(')')], go: d => E.conv(d, E.call('flip', E.s(K.sym))),
                note: 'a full convolution with the kernel flipped: back to the input’s size' },
            [K.id]: { form: [X0.sym], tag: [X0.sym, T(' ⋆')], go: d => E.conv(E.s(X0.sym), d), note: 'each kernel weight adds up every place it touched, over the batch' },
            [b.id]: { form: [T('1')], tag: [T('× 1')], go: d => E.pre('Σ_{n,h,w}', d), note: 'one bias per filter: add up the batch and every position' },
        }, { infix: true });
        const A = { id: `A${k}`, sym: sy(`A${sub(k)}`, 'gold') };
        const Ak = g.op(A.id, A.sym, ['relu(', R(Z.id), ')'], Z.shape, row++, 0, { [Z.id]: rules.act('relu', Z, A) });
        side /= 2;
        In = g.op(`P${k}`, sy(`P${sub(k)}`, 'gold'), ['maxpool(', R(Ak.id), ')'], shp('n', f, side, side), row++, 0, {
            [Ak.id]: { form: [T('unpool')], tag: [T('unpool')], go: d => E.call('unpool', d), note: 'each gradient back to the spot that held the max; the rest get 0' },
        });
        ch = f;
    }
    const flat = ch * side * side;
    const Fl = g.op('F', sy('F', 'gold'), ['flatten(', R(In.id), ')'], shp('n', flat), row++, 0, {
        [In.id]: { form: [T('reshape')], tag: [T('reshape')], go: d => E.call('unflatten', d), note: 'just a reshape' },
    });
    const k = nb + 1;
    const W = g.leaf(`W${k}`, sy(`Ω${sub(k)}`, 'blue'), shp(10, flat), row, -1, 'param'), b = g.leaf(`b${k}`, sy(`b${sub(k)}`, 'gray'), shp(1, 10), row, 1, 'param');
    headOn(g, linear(g, `Z${k}`, sy(`Z${sub(k)}`, 'purple'), Fl, W, b, shp('n', 10), row), 'ce', row + 1);
    return g;
}

/**
 * One pre-norm transformer block (the Transformer chapter's: X ← X + Attention(LN(X)), X ← X + FFN(LN(X))), one
 * head, LayerNorm without γ and β, no mask, then an output layer and softmax + CE on every token. Q, K and V sit side
 * by side, each with its weight on its left.
 */
function tf(sp) {
    const { T: n, d, dff, V: vocab } = sp.P, g = net(), X = g.leaf('X', sy('X', 'red'), shp(n, d), 0, 0);
    const ln = (id, sym, In, row) => g.op(id, sym, ['LN(', R(In.id), ')'], In.shape, row, 0, {
        [In.id]: { form: [T('LN′('), In.sym, T(')')], tag: [T('LN′')], go: dd => E.call('LN′', dd),
            note: 'LayerNorm’s backward, row by row: (δ − mean δ − N ⊙ mean(δ ⊙ N)) / σ' },
    });
    const N1 = ln('N1', sy('N₁', 'gold'), X, 1);
    const [Q, K, V] = [['Q', -2, -3], ['K', 0, -1], ['V', 2, 1]].map(([L, c, wc]) => {
        const W = g.leaf(`W${L}`, sy('Ω', 'blue', 0, L), shp(d, d), 2, wc, 'param'), out = { id: L, shape: shp(n, d) };
        return g.op(L, sy(L, 'purple'), [R(N1.id), ' ', R(W.id, 'ᵀ')], out.shape, 2, c, { [N1.id]: rules.toIn(W, out, N1), [W.id]: rules.toW(N1, out, W) }, { infix: true });
    });
    const rk = E.s(T('√dₖ')), Psym = sy('P', 'gold', 'P');
    g.op('S', sy('S', 'purple'), [R('Q'), ' ', R('K', 'ᵀ'), ' / √dₖ'], shp(n, n), 3, 0, {
        Q: { form: [K.sym, T(' / √dₖ')], tag: [T('× '), K.sym, T(' / √dₖ')], go: dd => E.div(E.mm(dd, E.s(K.sym)), rk), note: mmNote([n, n], K.shape) },
        K: { form: [Q.sym, T(' / √dₖ')], tag: [T('ᵀ× '), Q.sym, T(' / √dₖ')], go: dd => E.div(E.mm(E.T(dd), E.s(Q.sym)), rk), note: `${mmNote([n, n], Q.shape)}, turned: K came in as Kᵀ` },
    }, { infix: true });
    g.op('P', sy('P', 'gold'), ['softmax(', R('S'), ')'], shp(n, n), 4, 0, {
        S: { form: [T('softmax′')], tag: [T('softmax′')], go: dd => E.had(E.s(Psym), E.minus(dd, E.pre('Σ_cols', E.had(dd, E.s(Psym))))),
            note: 'softmax, row by row: P ⊙ (δ − each row’s Σ δ ⊙ P)' },
    });
    const C = g.op('C', sy('C', 'purple'), [R('P'), ' ', R('V')], shp(n, d), 5, 0, {
        P: { form: [after(V.sym, 'ᵀ')], tag: [T('× '), after(V.sym, 'ᵀ')], go: dd => E.mm(dd, E.T(E.s(V.sym))), note: mmNote([n, d], [d, n]) },
        V: { form: [after(Psym, 'ᵀ')], tag: [after(Psym, 'ᵀ'), T(' ×')], go: dd => E.mm(E.T(E.s(Psym)), dd), note: mmNote([n, n], [n, d]) },
    }, { infix: true });
    const res = (id, sym, In, A, W, b, row) => {
        const out = { id, shape: In.shape };
        return g.op(id, sym, [R(In.id), ' + ', R(A.id), ' ', R(W.id, 'ᵀ'), ...(b ? [' + ', R(b.id)] : [])], In.shape, row, 0, {
            [In.id]: rules.resid(), [A.id]: rules.toIn(W, out, A), [W.id]: rules.toW(A, out, W), ...(b ? { [b.id]: rules.toB() } : {}),
        }, { infix: true });
    };
    const WO = g.leaf('WO', sy('Ω', 'blue', 0, 'O'), shp(d, d), 6, -1, 'param');
    const X1 = res('X1', sy('X₁', 'red'), X, C, WO, null, 6);
    const N2 = ln('N2', sy('N₂', 'gold'), X1, 7);
    const W1 = g.leaf('W1', sy('Ω₁', 'blue'), shp(dff, d), 8, -1, 'param'), b1 = g.leaf('b1', sy('b₁', 'gray'), shp(1, dff), 8, 1, 'param');
    const Z1 = linear(g, 'Z1', sy('Z₁', 'purple'), N2, W1, b1, shp(n, dff), 8);
    const A = { id: 'A1', sym: sy('A₁', 'gold') };
    const A1 = g.op('A1', A.sym, ['relu(', R('Z1'), ')'], Z1.shape, 9, 0, { Z1: rules.act('relu', Z1, A) });
    const W2 = g.leaf('W2', sy('Ω₂', 'blue'), shp(d, dff), 10, -1, 'param'), b2 = g.leaf('b2', sy('b₂', 'gray'), shp(1, d), 10, 1, 'param');
    const X2 = res('X2', sy('X₂', 'red'), X1, A1, W2, b2, 10);
    const Wy = g.leaf('Wy', sy('Ω', 'blue', 0, 'y'), shp(vocab, d), 11, -1, 'param'), by = g.leaf('by', sy('b', 'gray', 0, 'y'), shp(1, vocab), 11, 1, 'param');
    headOn(g, linear(g, 'Zy', sy('Z', 'purple', 0, 'y'), X2, Wy, by, shp(n, vocab), 11), 'ce', 12);
    return g;
}

const BUILD = { ffn, rnn, cnn, tf };

/** The sizes and pieces a state describes. For the feed-forward net: K linear layers, the hidden ones then the output. */
export function specOf(s) {
    const P = PRESETS[s.preset];
    if (P.arch !== 'ffn') return { P, arch: P.arch, layers: P.arch === 'cnn' ? s.layers : 1, head: 'ce', batch: P.arch === 'cnn' ? 'n' : 1 };
    const own = s.preset === 'custom' ? { n0: s.n0, widths: [s.h1, s.h2, s.h3, s.h4], classes: s.nOut } : {};
    const k = own.classes || P.classes, H = s.layers;
    const out = s.head === 'bce' ? 1 : s.head === 'ce' ? Math.max(2, k) : s.preset === 'custom' || P.head === 'mse' ? k : 1;   // a classifier turned regression: one output
    const n = [own.n0 || P.n0, ...(own.widths || P.widths).slice(0, H), out];
    const acts = s.acts.slice(0, H).split('').map(c => (c === 's' ? 'sigmoid' : 'relu'));
    return { P, arch: 'ffn', K: H + 1, H, n, acts, head: s.head, batch: s.numbers ? 1 : P.batch };
}

/** The graph: its blocks (each with its row and column) and its edges [from, to]; g keeps the backward rules. */
export function graphOf(sp) {
    const g = BUILD[sp.arch](sp);
    const nodes = g.nodes.map(({ back, rhs, ...n }) => n);
    const edges = g.nodes.filter(n => n.ins).flatMap(n => n.ins.map(i => [i, n.id]));
    return { nodes, edges, g };
}

// ---- b.) the loss as one nested function ----

/**
 * A group: { n: block id, parts: [symbol | text | group] }: the loss written inside out. A computed block used by
 * more than one other stays its name and is defined after ("where"), from L's side down.
 */
export function nestedOf(g) {
    const uses = {};
    g.nodes.forEach(n => (n.ins || []).forEach(i => { uses[i] = (uses[i] || 0) + 1; }));
    const named = g.nodes.filter(n => n.kind === 'op' && uses[n.id] > 1).map(n => n.id);
    const body = n => ({
        n: n.id,
        parts: n.rhs.flatMap(p => {
            if (!p.r) return [T(p)];
            const m = g.by[p.r];
            if (m.kind !== 'op' || named.includes(m.id)) return [after(m.sym, p.a)];
            const inner = body(m);
            return (m.infix && n.infix) || p.a ? [{ n: m.id, parts: [T('('), ...inner.parts, T(')'), ...(p.a ? [T(p.a)] : [])] }] : [inner];
        }),
    });
    return { nested: body(g.by.L), where: named.reverse().map(id => ({ n: id, sym: g.by[id].sym, group: body(g.by[id]) })) };
}
export const flat = g => (g.parts ? g.parts.map(flat).join('') : symText(g));

// ---- c.) the derivative chain ----

/** The params a network has, in its order: W1, b1, W2, b2, ... */
export const paramsOf = g => g.nodes.filter(n => n.kind === 'param').map(n => n.id);

/**
 * Every path from L back to the target, as one expression: a factor per edge, edges in a row multiplied, paths that
 * split and meet again added (the shorter first), from L down. Built by reducing the graph of the edges on those
 * paths: a block with one edge in and one out joins them (series); two edges between the same blocks add (parallel).
 * The factors come out in reading order; the tree is { k: 'f', i } | { k: 'seq', items } | { k: 'sum', terms }.
 */
export function chainOf(g, target) {
    const outs = {}, ins = {};
    g.nodes.forEach(n => (n.ins || []).forEach(i => { (outs[i] = outs[i] || []).push(n.id); (ins[n.id] = ins[n.id] || []).push(i); }));
    const from = new Set([target]), toL = new Set(['L']);
    for (const q = [target]; q.length;) for (const v of outs[q.pop()] || []) if (!from.has(v)) { from.add(v); q.push(v); }
    for (const q = ['L']; q.length;) for (const v of ins[q.pop()] || []) if (!toL.has(v)) { toL.add(v); q.push(v); }
    const E2 = new Map();   // "a>b": the expressions for the ways from a to b
    const put = (a, b, e) => { const k = `${a}>${b}`; E2.set(k, [...(E2.get(k) || []), e]); };
    for (const n of g.nodes) for (const i of n.ins || []) if (from.has(i) && toL.has(n.id)) put(i, n.id, { k: 'f', e: [i, n.id] });
    const size = e => (e.k === 'f' ? 1 : (e.items || e.terms).reduce((t, x) => t + size(x), 0));
    const seq = (a, b) => ({ k: 'seq', items: [...(a.k === 'seq' ? a.items : [a]), ...(b.k === 'seq' ? b.items : [b])] });
    for (;;) {
        for (const [k, es] of E2) if (es.length > 1) E2.set(k, [{ k: 'sum', terms: es.slice().sort((x, y) => size(x) - size(y)) }]);
        const keys = [...E2.keys()].map(k => k.split('>'));
        const m = [...from].find(v => v !== target && v !== 'L' && keys.filter(([, b]) => b === v).length === 1 && keys.filter(([a]) => a === v).length === 1);
        if (!m) break;
        const [a] = keys.find(([, b]) => b === m), [, b] = keys.find(([x]) => x === m);
        const e = seq(E2.get(`${m}>${b}`)[0], E2.get(`${a}>${m}`)[0]);
        E2.delete(`${a}>${m}`); E2.delete(`${m}>${b}`); put(a, b, e);
    }
    const factors = [];
    const number = e => (e.k === 'f'
        ? { k: 'f', i: factors.push({ from: e.e[0], to: e.e[1], num: g.by[e.e[1]].sym, den: g.by[e.e[0]].sym, rule: g.by[e.e[1]].back[e.e[0]] }) - 1 }
        : e.k === 'seq' ? { k: 'seq', items: e.items.map(number) } : { k: 'sum', terms: e.terms.map(number) });
    const root = E2.get(`${target}>L`);
    return { factors, tree: root ? number(root[0]) : { k: 'seq', items: [] } };
}

// ---- d.) the gradient ----

/**
 * ∂L/∂ each block on the paths, from L down: each block's is what its users send back, added when there are several
 * (the residual stream, the RNN's shared weights). The output's first two factors meet as ŷ − y. A gradient has the
 * shape of what it is the gradient of. Then the whole thing two ways: in order, as the key writes it (each factor's
 * local derivative), and put together (null when that is too long to read).
 */
export function gradientOf(g, target, chain) {
    const on = new Set(chain.factors.flatMap(f => [f.from, f.to])), expr = {}, lines = [];
    const loss = g.by.L.eq[2].t.slice(0, 3), mse = loss === 'MSE';   // L = BCE(, CE(… or MSE(
    const yy = E.s(T(mse ? '2(' : '('), sy('ŷ', 'gold', 'yhat'), T(' − '), sy('y', 'green', 'y'), T(mse ? ')/n' : ')'));
    for (const v of g.nodes.filter(n => on.has(n.id) && n.id !== 'L' && n.id !== 'yhat').reverse()) {
        const users = chain.factors.filter(f => f.from === v.id), head = users.some(f => f.to === 'yhat');
        expr[v.id] = head ? yy : E.add(users.map(f => f.rule.go(E.d(f.to))));
        const note = head ? `the first two factors: ${{ BCE: 'BCE after σ', 'CE(': 'CE after softmax', MSE: 'MSE, and ŷ = Z (no activation)' }[loss]}`
            : users.length > 1 ? `used ${users.length === 2 ? 'twice' : `${users.length} times`}: the paths add` : users[0].rule.note;
        lines.push({ n: v.id, sym: v.sym, shape: v.shape, note, syms: draw(expr[v.id], n => ({ syms: [T('∂L/∂'), g.by[n].sym], p: 4, k: 'name' })).syms });
    }
    const inl = n => draw(expr[n], inl);
    const whole = on.has(target) ? draw(expr[target], inl).syms : [];
    // in order, in pieces: each factor's local derivative with the factors it stands for (①② meet as ŷ − y)
    const ord = e => {
        if (e.k === 'f') {
            const f = chain.factors[e.i];
            if (f.to === 'L') return [];
            if (f.to === 'yhat') return [{ syms: yy.syms, fs: [e.i - 1, e.i] }];
            return [{ syms: f.rule.form[0].t.startsWith('(') ? f.rule.form : [T('('), ...f.rule.form, T(')')], fs: [e.i] }];
        }
        if (e.k === 'seq') return e.items.flatMap(ord);
        return [{ syms: [T('(')] }, ...e.terms.flatMap((t, i) => [...(i ? [{ syms: [T(' + ')] }] : []), ...ord(t)]), { syms: [T(')')] }];
    };
    const pieces = ord(chain.tree);
    return { lines, matrix: symsText(whole).length <= 150 ? whole : null, inOrder: pieces.flatMap(x => x.syms), pieces, head: mse ? yy.syms : yy.syms.slice(1, -1), shape: g.by[target].shape };
}

// ---- numbers: the football net on one game ----

const GAME = { X: [[0.4407, 1.7996]], label: 'Clemson, 2015 (a loss)' };
const BOOK = { W: [[0.5, 0.2], [-0.3, 0.4]], b: [0.0, 0.1] };
const MORE = [{ W: [[0.4, -0.2], [0.3, 0.5]], b: [0.1, -0.1] }, { W: [[-0.3, 0.6], [0.5, 0.2]], b: [0.0, 0.2] }];
const OUT = { bce: { W: [[0.6, -0.5]], b: [0.2] }, ce: { W: [[0.6, -0.5], [-0.4, 0.3]], b: [0.2, -0.1] } };
const Y = { bce: [[0]], ce: [[0, 1]] };   // win = 1 for BCE; classes [win, loss] for CE

const mm = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((t, v, i) => t + v * B[i][j], 0)));
const tr = A => A[0].map((_, j) => A.map(r => r[j]));
const map = (A, f) => A.map((r, i) => r.map((v, j) => f(v, i, j)));
const sig = z => 1 / (1 + Math.exp(-z));

export function numbersOf(sp) {
    const { K, acts, head } = sp, val = { X: GAME.X, y: Y[head] }, grad = {};
    for (let k = 1; k <= K; k++) {
        const p = k === K ? OUT[head] : k === 1 ? BOOK : MORE[k - 2];
        val[`W${k}`] = p.W; val[`b${k}`] = [p.b];
        const Z = map(mm(val[k === 1 ? 'X' : `A${k - 1}`], tr(p.W)), (v, i, j) => v + p.b[j]);
        val[`Z${k}`] = Z;
        if (k < K) val[`A${k}`] = map(Z, v => (acts[k - 1] === 'relu' ? Math.max(0, v) : sig(v)));
    }
    const ZK = val[`Z${K}`];
    if (head === 'bce') val.yhat = map(ZK, sig);
    else val.yhat = ZK.map(r => { const m = Math.max(...r), e = r.map(v => Math.exp(v - m)), t = e.reduce((a, b) => a + b, 0); return e.map(v => v / t); });
    const yh = val.yhat, y = val.y;
    val.L = [[head === 'bce'
        ? -(y[0][0] * Math.log(yh[0][0]) + (1 - y[0][0]) * Math.log(1 - yh[0][0]))
        : -y[0].reduce((t, v, j) => t + v * Math.log(yh[0][j]), 0)]];
    grad.L = [[1]];
    grad.yhat = map(yh, (v, i, j) => (head === 'bce' ? -(y[i][j] / v - (1 - y[i][j]) / (1 - v)) : -y[i][j] / v));
    grad[`Z${K}`] = map(yh, (v, i, j) => v - y[i][j]);
    for (let k = K; k >= 1; k--) {
        const dZ = grad[`Z${k}`], Ain = val[k === 1 ? 'X' : `A${k - 1}`];
        grad[`W${k}`] = mm(tr(dZ), Ain);
        grad[`b${k}`] = [dZ[0].map((_, j) => dZ.reduce((t, r) => t + r[j], 0))];
        if (k > 1) {
            const dA = mm(dZ, val[`W${k}`]);
            grad[`A${k - 1}`] = dA;
            grad[`Z${k - 1}`] = map(dA, (v, i, j) => {
                const z = val[`Z${k - 1}`][i][j];
                return v * (acts[k - 2] === 'relu' ? (z > 0 ? 1 : 0) : sig(z) * (1 - sig(z)));
            });
        }
    }
    return { val, grad, game: GAME.label };
}

// ---- the code: each network in PyTorch, as the questions write it. n: the block a line makes; c: its comment ----

export function codeOf(sp) {
    const L = [], line = (t, n, c) => L.push({ t, n, c });
    const top = name => { line(`class ${name}(nn.Module):`); line('    def __init__(self):'); line('        super().__init__()'); };
    const end = name => { line(''); line(`model = ${name}()`); };
    if (sp.arch === 'ffn') {
        const { K, n, acts, head } = sp;
        top('Net');
        for (let k = 1; k <= K; k++) line(`        self.fc${k} = nn.Linear(${n[k - 1]}, ${n[k]})`, `Z${k}`, `Ω${sub(k)} is ${n[k]} x ${n[k - 1]}`);
        line(''); line('    def forward(self, x):', 'X');
        for (let k = 1; k < K; k++) line(`        x = ${acts[k - 1] === 'relu' ? 'F.relu' : 'torch.sigmoid'}(self.fc${k}(x))`, `A${k}`);
        if (head === 'bce') line(`        x = torch.sigmoid(self.fc${K}(x))`, 'yhat');
        else if (head === 'mse') line(`        x = self.fc${K}(x)`, 'yhat', 'regression: no activation');
        else line(`        x = self.fc${K}(x)`, `Z${K}`, 'softmax: in the loss');
        line('        return x'); end('Net');
        line(`criterion = ${{ bce: 'nn.BCELoss()', ce: 'nn.CrossEntropyLoss()', mse: 'nn.MSELoss()' }[head]}`, 'L');
        return L;
    }
    if (sp.arch === 'rnn') {
        const { d, h, V } = sp.P;
        top('RNN');
        line(`        self.Wx = nn.Linear(${d}, ${h}, bias=False)`, 'Wx', `Ω_x is ${h} x ${d}`);
        line(`        self.Wc = nn.Linear(${h}, ${h})`, 'Wc', 'Ω_c and b_c');
        line(`        self.Wy = nn.Linear(${h}, ${V})`, 'Zy', 'Ω_y and b_y');
        line(''); line('    def forward(self, xs):', 'x1', '"Good", then "Luck"');
        line(`        c = torch.zeros(1, ${h})`, 'c0');
        line('        for x in xs:', 'Z2', 'the same weights each step');
        line('            c = torch.tanh(self.Wx(x) + self.Wc(c))', 'c2');
        line('        return self.Wy(c)', 'Zy', 'softmax: in the loss');
    } else if (sp.arch === 'cnn') {
        const nb = sp.layers, side = 28 >> nb, f = 8 * nb;
        top('CNN');
        line('        self.conv1 = nn.Conv2d(1, 8, kernel_size=3, padding=1)', 'Z1', 'K₁ is 8 x 1 x 3 x 3');
        if (nb > 1) line('        self.conv2 = nn.Conv2d(8, 16, kernel_size=3, padding=1)', 'Z2', 'K₂ is 16 x 8 x 3 x 3');
        line(`        self.fc = nn.Linear(${f} * ${side} * ${side}, 10)`, `Z${nb + 1}`);
        line(''); line('    def forward(self, x):', 'X');
        for (let k = 1; k <= nb; k++) line(`        x = F.max_pool2d(F.relu(self.conv${k}(x)), 2)`, `P${k}`);
        line('        x = torch.flatten(x, 1)', 'F');
        line('        return self.fc(x)', `Z${nb + 1}`, 'softmax: in the loss');
    } else {
        const { d, dff, V } = sp.P;
        top('Block');
        for (const q of ['q', 'k', 'v', 'o']) line(`        self.W${q} = nn.Linear(${d}, ${d}, bias=False)`, `W${q.toUpperCase()}`);
        line(`        self.ff1 = nn.Linear(${d}, ${dff})`, 'Z1'); line(`        self.ff2 = nn.Linear(${dff}, ${d})`, 'X2');
        line(`        self.out = nn.Linear(${d}, ${V})`, 'Zy');
        line(''); line('    def forward(self, X):', 'X');
        line(`        N = F.layer_norm(X, (${d},))`, 'N1', 'no γ, β');
        line('        Q, K, V = self.Wq(N), self.Wk(N), self.Wv(N)', 'Q');
        line(`        S = Q @ K.T / ${d} ** 0.5`, 'S');
        line('        X = X + self.Wo(torch.softmax(S, dim=-1) @ V)', 'X1');
        line(`        N = F.layer_norm(X, (${d},))`, 'N2');
        line('        X = X + self.ff2(F.relu(self.ff1(N)))', 'X2');
        line('        return self.out(X)', 'Zy', 'softmax: in the loss');
    }
    end({ rnn: 'RNN', cnn: 'CNN', tf: 'Block' }[sp.arch]);
    line('criterion = nn.CrossEntropyLoss()', 'L');
    return L;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { preset: 'final', layers: 1, acts: 'rrrr', head: 'ce', part: 'a', target: 'b1', numbers: false, n0: 784, h1: 100, h2: 64, h3: 32, h4: 16, nOut: 10 };
export const LEGACY_PARAMS = {};
export function migrateState(s) { return s; }

/** A preset's knobs, to set when it is picked. */
export const presetKnobs = name => { const P = PRESETS[name]; return { preset: name, layers: P.layers, acts: P.acts, head: P.head, target: P.target, numbers: false }; };

/** The football net's numbers: its weights cover three hidden layers, and a classifier's output. */
const numberable = s => !!PRESETS[s.preset].numbers && s.head !== 'mse' && s.layers <= MORE.length + 1;

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    if (!PRESETS[out.preset]) out.preset = D.preset;
    const P = PRESETS[out.preset];
    out.layers = [1, 2, 3, 4].includes(+out.layers) ? Math.min(+out.layers, P.arch === 'cnn' ? 2 : MAX_HIDDEN) : D.layers;
    if (typeof out.acts === 'string' && /^[rs]{3}$/.test(out.acts)) out.acts += out.acts[2];   // from before the 4th layer
    out.acts = typeof out.acts === 'string' && /^[rs]{4}$/.test(out.acts) ? out.acts : D.acts;
    if (!['bce', 'ce', 'mse'].includes(out.head)) out.head = D.head;
    if (!PARTS.includes(out.part)) out.part = D.part;
    out.numbers = out.numbers === true && numberable(out);
    for (const k of SIZE_KEYS) out[k] = SIZES.includes(+out[k]) ? +out[k] : D[k];
    if (out.head === 'ce' && out.nOut < 2) out.nOut = 2;   // a classifier has at least two classes
    const params = paramsOf(graphOf(specOf(out)).g);
    if (!params.includes(out.target)) {
        const m = P.arch === 'ffn' && /^([Wb])\d$/.exec(out.target || '');   // a feed-forward layer past the last: the last
        out.target = m ? `${m[1]}${out.layers + 1}` : params.includes(P.target) ? P.target : params[0];
    }
    return out;
}

export function derive(s) {
    const sp = specOf(s), { nodes, edges, g } = graphOf(sp), chain = chainOf(g, s.target), { nested, where } = nestedOf(g);
    return {
        spec: sp, arch: sp.arch, nodes, edges, nested, where, params: paramsOf(g),
        chain: chain.factors, tree: chain.tree, grad: gradientOf(g, s.target, chain),
        num: s.numbers ? numbersOf(sp) : null, canNumber: numberable(s), code: codeOf(sp), by: g.by,
    };
}
