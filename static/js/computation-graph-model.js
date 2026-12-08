/**
 * Computation graph: the model behind static/js/computation-graph.js. Pure: no DOM.
 *
 * Eric's four-part question on a feed-forward network (Backprop chapter, lecture exercise, practice packets, exams):
 *   a.) draw the computation graph;  b.) give the loss as one nested function;
 *   c.) give the derivative chain for one weight or bias;  d.) give the equation you'd use to calculate it.
 *
 * A network is a preset (one of those questions' networks) with knobs: how many hidden layers (1–3), each one's
 * activation (ReLU or sigmoid), and the head (sigmoid + BCE, or softmax + cross-entropy). The notation is the book's:
 * Z_k = A_{k−1} Ω_kᵀ + b_k (A_0 = X), A_k = act(Z_k), ŷ = head(Z_K), L = loss(ŷ, y). Shapes are <rows, cols> with the
 * batch first, as PyTorch has them; Ω_k is <out, in>.
 *
 * Every symbol carries a colour name from the book's network colours (FFN notes, 2026-10-22): input red, weights
 * blue, biases grey, pre-activations purple, activations and ŷ gold, labels green; L and operations plain.
 *
 * The book's worked example (the football net, Backprop chapter "graph-back") also has numbers: one game, its starting
 * weights, every value forward and every derivative back. Layers it doesn't have get fixed small weights.
 */

export const PRESETS = {
    final: { label: 'Old final: Model4_1', n0: 784, widths: [100, 64, 32], classes: 10, batch: 'n', layers: 1, acts: 'rrr', head: 'ce', target: 'b1',
        src: 'Backprop exercise (old final exam question)' },
    lecture: { label: 'Lecture exercise: SimpleNetwork', n0: 2, widths: [32, 16, 8], classes: 2, batch: 'n', layers: 2, acts: 'rrr', head: 'bce', target: 'W2',
        src: 'Backprop lecture exercise' },
    pp03: { label: 'Practice packet 3: MNIST', n0: 784, widths: [256, 64, 32], classes: 10, batch: 'n', layers: 2, acts: 'sss', head: 'ce', target: 'b1',
        src: 'Practice Packet 03, Q2' },
    exam3: { label: 'Exam 3: MNIST', n0: 784, widths: [64, 32, 16], classes: 10, batch: 'n', layers: 1, acts: 'sss', head: 'ce', target: 'b1',
        src: 'Exam 03 (Fall 2024), Q6' },
    football: { label: 'Book: football net', n0: 2, widths: [2, 2, 2], classes: 2, batch: 141, layers: 1, acts: 'rrr', head: 'bce', target: 'W1', numbers: true,
        src: 'The Backprop chapter’s worked example (Clemson, 2015)' },
};
export const PRESET_ORDER = ['final', 'lecture', 'pp03', 'exam3', 'football'];
export const PARTS = ['a', 'b', 'c', 'd'];

const SUB = '₀₁₂₃₄₅₆₇₈₉';
export const sub = n => String(n).split('').map(d => SUB[+d]).join('');

// ---- the network ----

/** The sizes and pieces a state describes. K linear layers: the hidden ones, then the output. */
export function specOf(s) {
    const P = PRESETS[s.preset], H = s.layers;
    const out = s.head === 'bce' ? 1 : P.classes;
    const n = [P.n0, ...P.widths.slice(0, H), out];
    const acts = s.acts.slice(0, H).split('').map(c => (c === 's' ? 'sigmoid' : 'relu'));
    return { P, K: H + 1, H, n, acts, head: s.head, batch: s.numbers ? 1 : P.batch };
}

// A symbol: { t: text, c: colour name or undefined, n: the node it names }
const S = {
    X: () => ({ t: 'X', c: 'red', n: 'X' }),
    W: (k, T = '') => ({ t: `Ω${sub(k)}${T}`, c: 'blue', n: `W${k}` }),
    b: k => ({ t: `b${sub(k)}`, c: 'gray', n: `b${k}` }),
    Z: k => ({ t: `Z${sub(k)}`, c: 'purple', n: `Z${k}` }),
    A: k => (k === 0 ? S.X() : { t: `A${sub(k)}`, c: 'gold', n: `A${k}` }),
    yhat: () => ({ t: 'ŷ', c: 'gold', n: 'yhat' }),
    y: () => ({ t: 'y', c: 'green', n: 'y' }),
    L: () => ({ t: 'L', n: 'L' }),
};
const T = t => ({ t });   // plain text
export const ACT = { relu: 'relu', sigmoid: 'σ' };
const HEAD = { bce: { f: 'σ', loss: 'BCE' }, ce: { f: 'softmax', loss: 'CE' } };
export const paramName = id => (id[0] === 'W' ? `Ω${sub(id.slice(1))}` : `b${sub(id.slice(1))}`);
export const nodeColour = id => ({ X: 'red', W: 'blue', b: 'gray', Z: 'purple', A: 'gold', y: id === 'yhat' ? 'gold' : 'green', L: undefined })[id[0]];

const shp = (r, c) => [r, c];

/**
 * The graph: computed nodes down the middle (X, then each Z and A, then ŷ and L), each weight beside its Z on the
 * left, each bias (and y) on the right. A node's eq is its defining equation as symbols; shape is <rows, cols>.
 */
export function graphOf(sp) {
    const { K, n, acts, head, batch: B } = sp, nodes = [], edges = [];
    nodes.push({ id: 'X', kind: 'x', col: 0, eq: [S.X()], shape: shp(B, n[0]) });
    for (let k = 1; k <= K; k++) {
        nodes.push({ id: `W${k}`, kind: 'w', col: -1, k, eq: [S.W(k)], shape: shp(n[k], n[k - 1]), beside: `Z${k}` });
        nodes.push({ id: `b${k}`, kind: 'b', col: 1, k, eq: [S.b(k)], shape: shp(1, n[k]), beside: `Z${k}` });
        nodes.push({ id: `Z${k}`, kind: 'z', col: 0, k, eq: [S.Z(k), T(' = '), S.A(k - 1), T(' '), S.W(k, 'ᵀ'), T(' + '), S.b(k)], shape: shp(B, n[k]) });
        edges.push([k === 1 ? 'X' : `A${k - 1}`, `Z${k}`], [`W${k}`, `Z${k}`], [`b${k}`, `Z${k}`]);
        if (k < K) {
            nodes.push({ id: `A${k}`, kind: 'a', col: 0, k, act: acts[k - 1], eq: [S.A(k), T(` = ${ACT[acts[k - 1]]}(`), S.Z(k), T(')')], shape: shp(B, n[k]) });
            edges.push([`Z${k}`, `A${k}`]);
        }
    }
    nodes.push({ id: 'yhat', kind: 'yhat', col: 0, eq: [S.yhat(), T(` = ${HEAD[head].f}(`), S.Z(K), T(')')], shape: shp(B, n[K]) });
    nodes.push({ id: 'y', kind: 'y', col: 1, eq: [S.y()], shape: shp(B, n[K]), beside: 'L' });
    nodes.push({ id: 'L', kind: 'L', col: 0, eq: [S.L(), T(` = ${HEAD[head].loss}(`), S.yhat(), T(', '), S.y(), T(')')], shape: [1] });
    edges.push([`Z${K}`, 'yhat'], ['yhat', 'L'], ['y', 'L']);
    return { nodes, edges };
}

// ---- b.) the loss as one nested function ----

/** A group: { n: node id, parts: [symbol | text | group] }. The loss written inside out. */
export function nestedOf(sp) {
    const { K, acts, head } = sp;
    const A = k => (k === 0 ? S.X() : { n: `A${k}`, parts: [T(`${ACT[acts[k - 1]]}(`), Z(k), T(')')] });
    const Z = k => ({ n: `Z${k}`, parts: [A(k - 1), T(' '), S.W(k, 'ᵀ'), T(' + '), S.b(k)] });
    const yhat = { n: 'yhat', parts: [T(`${HEAD[head].f}(`), Z(K), T(')')] };
    return { n: 'L', parts: [T(`${HEAD[head].loss}(`), yhat, T(', '), S.y(), T(')')] };
}
export const flat = g => (g.parts ? g.parts.map(flat).join('') : g.t);

// ---- c.) the derivative chain ----

const d = (num, den) => ({ num, den });
/** The params a network has, in order: W1, b1, W2, b2, ... */
export const paramsOf = sp => Array.from({ length: sp.K }, (_, i) => [`W${i + 1}`, `b${i + 1}`]).flat();

/** ∂L/∂target as factors, from L back: ∂L/∂ŷ · ∂ŷ/∂Z_K · (∂Z_{j+1}/∂A_j · ∂A_j/∂Z_j for j = K−1 … k) · ∂Z_k/∂target. */
export function chainOf(sp, target) {
    const k = +target.slice(1), f = [d(S.L(), S.yhat()), d(S.yhat(), S.Z(sp.K))];
    for (let j = sp.K - 1; j >= k; j--) f.push(d(S.Z(j + 1), S.A(j)), d(S.A(j), S.Z(j)));
    f.push(d(S.Z(k), target[0] === 'W' ? S.W(k) : S.b(k)));
    return f;
}

// ---- d.) the gradient ----

/**
 * Each factor's local derivative, and the whole thing two ways: in order, as the answer keys write it, and in matrix
 * form, with the transposes and elementwise products the shapes need, step by step with each step's shape.
 */
export function gradientOf(sp, target) {
    const { K, n, acts, head, batch: B } = sp, k = +target.slice(1), isW = target[0] === 'W';
    const dact = j => (acts[j - 1] === 'relu'
        ? [T('𝟙['), S.Z(j), T(' > 0]')]
        : [T('σ('), S.Z(j), T(')(1 − σ('), S.Z(j), T('))')]);
    const local = [
        { f: 0, form: head === 'bce' ? [T('−(y/ŷ − (1 − y)/(1 − ŷ))')] : [T('−y / ŷ')], shape: shp(B, n[K]) },
        { f: 1, form: head === 'bce' ? [S.yhat(), T('(1 − '), S.yhat(), T(')')] : [T('the softmax Jacobian')], shape: shp(B, n[K]) },
    ];
    let f = 2;
    for (let j = K - 1; j >= k; j--) {
        local.push({ f: f++, form: [S.W(j + 1)], shape: shp(n[j + 1], n[j]) });
        local.push({ f: f++, form: dact(j), shape: shp(B, n[j]), elementwise: true });
    }
    local.push({ f: f++, form: isW ? [S.A(k - 1)] : [T('1')], shape: isW ? shp(B, n[k - 1]) : shp(1, 1) });

    // in order: (ŷ − y)(Ω_K)(act'(Z_{K−1}))…(A_{k−1})
    const yy = [T('('), S.yhat(), T(' − '), S.y(), T(')')];
    const inOrder = [...yy];
    for (let j = K - 1; j >= k; j--) inOrder.push(T('('), S.W(j + 1), T(')'), T('('), ...dact(j), T(')'));
    inOrder.push(T('('), ...(isW ? [S.A(k - 1)] : [T('1')]), T(')'));

    // matrix form: δ_K = ŷ − y; δ_j = (δ_{j+1} Ω_{j+1}) ⊙ act'(Z_j); ∂L/∂Ω_k = δ_kᵀ A_{k−1}, ∂L/∂b_k = Σ_rows δ_k
    let expr = yy.slice();
    const steps = [{ what: [...yy], shape: shp(B, n[K]), note: head === 'bce' ? 'the first two factors: BCE after σ' : 'the first two factors: CE after softmax' }];
    for (let j = K - 1; j >= k; j--) {
        steps.push({ what: [T('× '), S.W(j + 1)], shape: shp(B, n[j]), note: `<${B}, ${n[j + 1]}> × <${n[j + 1]}, ${n[j]}>` });
        steps.push({ what: [T('⊙ '), ...dact(j)], shape: shp(B, n[j]), note: 'elementwise: the shape stays' });
        expr = [T('('), ...expr, T(' '), S.W(j + 1), T(' ⊙ '), ...dact(j), T(')')];
    }
    let matrix;
    if (isW) {
        steps.push({ what: [T('transpose ᵀ')], shape: shp(n[k], B), note: 'turn it so the batch meets the batch' });
        steps.push({ what: [T('× '), S.A(k - 1)], shape: shp(n[k], n[k - 1]), note: `<${n[k]}, ${B}> × <${B}, ${n[k - 1]}>: sums over the batch` });
        matrix = [...expr, T('ᵀ '), S.A(k - 1)];
    } else {
        steps.push({ what: [T('sum the rows')], shape: shp(1, n[k]), note: 'one bias per unit: add up the batch' });
        matrix = [T('Σ_rows '), ...expr];
    }
    return { local, inOrder, matrix, steps, shape: isW ? shp(n[k], n[k - 1]) : shp(1, n[k]) };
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

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { preset: 'final', layers: 1, acts: 'rrr', head: 'ce', part: 'a', target: 'b1', numbers: false };
export const LEGACY_PARAMS = {};
export function migrateState(s) { return s; }

/** A preset's knobs, to set when it is picked. */
export const presetKnobs = name => { const P = PRESETS[name]; return { preset: name, layers: P.layers, acts: P.acts, head: P.head, target: P.target, numbers: false }; };

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    if (!PRESETS[out.preset]) out.preset = D.preset;
    out.layers = [1, 2, 3].includes(+out.layers) ? +out.layers : D.layers;
    out.acts = typeof out.acts === 'string' && /^[rs]{3}$/.test(out.acts) ? out.acts : D.acts;
    if (!['bce', 'ce'].includes(out.head)) out.head = D.head;
    if (!PARTS.includes(out.part)) out.part = D.part;
    out.numbers = out.numbers === true && !!PRESETS[out.preset].numbers;
    const K = out.layers + 1, m = /^([Wb])([1-4])$/.exec(out.target || '');
    out.target = m ? `${m[1]}${Math.min(+m[2], K)}` : 'b1';
    return out;
}

export function derive(s) {
    const sp = specOf(s), g = graphOf(sp);
    return {
        spec: sp, ...g, nested: nestedOf(sp), params: paramsOf(sp),
        chain: chainOf(sp, s.target), grad: gradientOf(sp, s.target),
        num: s.numbers ? numbersOf(sp) : null, canNumber: !!sp.P.numbers,
    };
}
