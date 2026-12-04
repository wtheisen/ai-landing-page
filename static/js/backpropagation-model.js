/**
 * Backpropagation on a 2-3-1 network: the model behind static/js/backpropagation.js. Pure: no DOM.
 *
 * One training sample (x₁, x₂) with target t. Hidden units use the chosen activation; the output is a sigmoid, so
 * ŷ stays in (0, 1) like the target; the loss is L = ½(t − ŷ)². A training step is one gradient-descent update on
 * that sample. The state names the step count and the run is replayed from the starting weights (a preset, or the
 * weights an old link carried), so the same link always opens on the same network.
 *
 * The walkthrough splits one training step into stages (WALK): forward through each hidden unit and the output, the
 * loss, the output delta, the output-layer gradients, each hidden delta, the input-layer gradients, the update.
 */

export const PRESETS = {
    balanced: { label: 'Balanced gradients', wh: [[0.45, -0.35], [0.20, 0.55], [-0.50, 0.40]], bh: [0.10, -0.10, 0.05], wo: [0.60, -0.45, 0.35], bo: -0.05 },
    saturated: { label: 'Saturated units', wh: [[6.20, 5.40], [-5.80, -6.40], [7.10, 5.90]], bh: [2.20, -2.00, 1.60], wo: [-5.60, 5.20, -6.10], bo: -1.80 },
    small: { label: 'Tiny weights', wh: [[0.04, -0.03], [0.02, 0.05], [-0.05, 0.04]], bh: [0.01, -0.01, 0.005], wo: [0.06, -0.045, 0.035], bo: -0.005 },
};

const sig = z => 1 / (1 + Math.exp(-z));
export const ACTIVATIONS = {
    sigmoid: { label: 'Sigmoid', name: 'σ', f: sig, df: z => { const s = sig(z); return s * (1 - s); }, dname: 'σ(z)(1 − σ(z))' },
    tanh: { label: 'Tanh', name: 'tanh', f: z => Math.tanh(z), df: z => 1 - Math.tanh(z) ** 2, dname: '1 − tanh²(z)' },
    relu: { label: 'ReLU', name: 'ReLU', f: z => Math.max(0, z), df: z => (z > 0 ? 1 : 0), dname: '1 if z > 0, else 0' },
};

export const MAX_STEPS = 500;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r4 = v => Math.round(v * 1e4) / 1e4;

// ---- the network ----

export const cloneNet = n => ({ wh: n.wh.map(r => r.slice()), bh: n.bh.slice(), wo: n.wo.slice(), bo: n.bo });
export const startNet = s => cloneNet(s.start || PRESETS[s.preset]);

export function forward(net, x, activation) {
    const f = ACTIVATIONS[activation].f;
    const zh = net.wh.map((row, j) => row[0] * x[0] + row[1] * x[1] + net.bh[j]);
    const ah = zh.map(f);
    const zo = net.wo.reduce((s, w, j) => s + w * ah[j], net.bo);
    return { x, zh, ah, zo, yhat: sig(zo) };
}

export const lossOf = (yhat, t) => 0.5 * (t - yhat) ** 2;

/** Every factor of the backward pass and every parameter's gradient. */
export function backward(net, fw, t, activation) {
    const df = ACTIVATIONS[activation].df;
    const dyhat = fw.yhat - t, dsig = fw.yhat * (1 - fw.yhat), dzo = dyhat * dsig;
    const gwo = fw.ah.map(a => dzo * a), gbo = dzo;
    const dah = net.wo.map(w => dzo * w), dfz = fw.zh.map(df), dzh = dah.map((v, j) => v * dfz[j]);
    const gwh = dzh.map(d => [d * fw.x[0], d * fw.x[1]]), gbh = dzh.slice();
    return { dyhat, dsig, dzo, gwo, gbo, dah, dfz, dzh, gwh, gbh };
}

export function update(net, g, lr) {
    return {
        wh: net.wh.map((row, j) => row.map((w, i) => w - lr * g.gwh[j][i])), bh: net.bh.map((b, j) => b - lr * g.gbh[j]),
        wo: net.wo.map((w, j) => w - lr * g.gwo[j]), bo: net.bo - lr * g.gbo,
    };
}

// ---- parameters: ids wh-j-i (input i → hidden j), bh-j, wo-j (hidden j → output), bo ----

export const PARAM_IDS = [0, 1, 2].flatMap(j => [`wh-${j}-0`, `wh-${j}-1`]).concat(['bh-0', 'bh-1', 'bh-2', 'wo-0', 'wo-1', 'wo-2', 'bo']);
const sub = n => '₀₁₂₃₄₅₆₇₈₉'[n];

export function paramLabel(id) {
    const [k, a, b] = id.split('-').map((v, i) => (i ? +v : v));
    if (k === 'wh') return `x${sub(b + 1)} → h${sub(a + 1)}`;
    if (k === 'bh') return `bias of h${sub(a + 1)}`;
    if (k === 'wo') return `h${sub(a + 1)} → ŷ`;
    return 'bias of ŷ';
}

export function getParam(net, id) {
    const [k, a, b] = id.split('-').map((v, i) => (i ? +v : v));
    return k === 'wh' ? net.wh[a][b] : k === 'bh' ? net.bh[a] : k === 'wo' ? net.wo[a] : net.bo;
}
export function setParam(net, id, v) {
    const n = cloneNet(net), [k, a, b] = id.split('-').map((x, i) => (i ? +x : x));
    if (k === 'wh') n.wh[a][b] = v; else if (k === 'bh') n.bh[a] = v; else if (k === 'wo') n.wo[a] = v; else n.bo = v;
    return n;
}
export function getGrad(g, id) {
    const [k, a, b] = id.split('-').map((v, i) => (i ? +v : v));
    return k === 'wh' ? g.gwh[a][b] : k === 'bh' ? g.gbh[a] : k === 'wo' ? g.gwo[a] : g.gbo;
}

/** The chain rule for one parameter: its factors, outermost (the loss) first; their product is the gradient. */
export function chain(id, net, fw, g, t, activation) {
    const A = ACTIVATIONS[activation], [k, a, b] = id.split('-').map((v, i) => (i ? +v : v));
    const top = [
        { sym: '∂L/∂ŷ', what: 'ŷ − t', value: g.dyhat, calc: `${f4(fw.yhat)} − ${f4(t)}` },
        { sym: '∂ŷ/∂z_out', what: 'σ(z)(1 − σ(z))', value: g.dsig, calc: `${f4(fw.yhat)} × (1 − ${f4(fw.yhat)})` },
    ];
    if (k === 'wo') return [...top, { sym: '∂z_out/∂w', what: `a${sub(a + 1)}`, value: fw.ah[a], calc: `h${sub(a + 1)}'s output` }];
    if (k === 'bo') return [...top, { sym: '∂z_out/∂b', what: '1', value: 1, calc: 'a bias adds 1 × itself' }];
    const mid = [
        { sym: `∂z_out/∂a${sub(a + 1)}`, what: `w(h${sub(a + 1)} → ŷ)`, value: net.wo[a], calc: 'the weight it travels back along' },
        { sym: `∂a${sub(a + 1)}/∂z${sub(a + 1)}`, what: `${A.name}′(z) = ${A.dname}`, value: g.dfz[a], calc: `at z = ${f4(fw.zh[a])}` },
    ];
    if (k === 'wh') return [...top, ...mid, { sym: `∂z${sub(a + 1)}/∂w`, what: `x${sub(b + 1)}`, value: fw.x[b], calc: 'the input on this connection' }];
    return [...top, ...mid, { sym: `∂z${sub(a + 1)}/∂b`, what: '1', value: 1, calc: 'a bias adds 1 × itself' }];
}

/** The central-difference slope of the loss in one parameter. */
export function numericGrad(net, id, x, t, activation, eps = 1e-5) {
    const v = getParam(net, id);
    const L = w => lossOf(forward(setParam(net, id, w), x, activation).yhat, t);
    return (L(v + eps) - L(v - eps)) / (2 * eps);
}

export const f4 = v => (Number.isFinite(v) ? (Math.abs(v) < 5e-5 ? '0.0000' : v.toFixed(4)) : '–');

// ---- runs: the network after each step, replayed from the start ----

const runs = new Map();
function runKey(s) { return JSON.stringify([s.start || s.preset, s.activation, s.x1, s.x2, s.target, s.lr]); }

export function runTo(s, steps) {
    const key = runKey(s), x = [s.x1, s.x2];
    let run = runs.get(key);
    if (!run) {
        const net = startNet(s);
        run = { nets: [net], losses: [lossOf(forward(net, x, s.activation).yhat, s.target)] };
        runs.set(key, run);
        if (runs.size > 8) runs.delete(runs.keys().next().value);
    }
    while (run.nets.length <= steps) {
        const net = run.nets[run.nets.length - 1], fw = forward(net, x, s.activation);
        const next = update(net, backward(net, fw, s.target, s.activation), s.lr);
        run.nets.push(next);
        run.losses.push(lossOf(forward(next, x, s.activation).yhat, s.target));
    }
    return run;
}

// ---- the walkthrough: one training step in stages ----

export const WALK = [
    { id: 'in', phase: 'forward', title: 'Inputs' },
    { id: 'h0', phase: 'forward', title: 'Hidden unit h₁' },
    { id: 'h1', phase: 'forward', title: 'Hidden unit h₂' },
    { id: 'h2', phase: 'forward', title: 'Hidden unit h₃' },
    { id: 'out', phase: 'forward', title: 'Output ŷ' },
    { id: 'loss', phase: 'loss', title: 'Loss' },
    { id: 'dout', phase: 'backward', title: 'Output delta' },
    { id: 'gout', phase: 'backward', title: 'Output-layer gradients' },
    { id: 'd0', phase: 'backward', title: 'Hidden delta δ₁' },
    { id: 'd1', phase: 'backward', title: 'Hidden delta δ₂' },
    { id: 'd2', phase: 'backward', title: 'Hidden delta δ₃' },
    { id: 'gin', phase: 'backward', title: 'Input-layer gradients' },
    { id: 'upd', phase: 'update', title: 'Update every weight' },
];
export const STAGE = Object.fromEntries(WALK.map((w, i) => [w.id, i]));

/** The equation for one stage, with this network's numbers. */
/** A sum written the way it is said: a + b − c, not a + -c. Each term is [coefficient, factor?]. */
function sumText(terms) {
    return terms.map(([c, x], k) => {
        const mag = f4(Math.abs(c)) + (x === undefined ? '' : `×${f4(x)}`);
        return k === 0 ? (c < 0 ? '−' : '') + mag : (c < 0 ? ' − ' : ' + ') + mag;
    }).join('');
}
/** A factor in a product: negatives in parentheses, so × −0.4 reads as × (−0.4000). */
const fac = v => (v < 0 ? `(−${f4(-v)})` : f4(v));

export function stageText(i, s, net, fw, g) {
    const A = ACTIVATIONS[s.activation], id = WALK[i].id, x = fw.x;
    if (id === 'in') return `x = (${f4(x[0])}, ${f4(x[1])}), target t = ${f4(s.target)}`;
    if (id[0] === 'h') { const j = +id[1], w = net.wh[j];
        return `z${sub(j + 1)} = ${sumText([[w[0], x[0]], [w[1], x[1]], [net.bh[j]]])} = ${f4(fw.zh[j])};  a${sub(j + 1)} = ${A.name}(${f4(fw.zh[j])}) = ${f4(fw.ah[j])}`; }
    if (id === 'out') return `z_out = ${sumText([...net.wo.map((w, j) => [w, fw.ah[j]]), [net.bo]])} = ${f4(fw.zo)};  ŷ = σ(z_out) = ${f4(fw.yhat)}`;
    if (id === 'loss') return `L = ½(t − ŷ)² = ½(${f4(s.target)} − ${f4(fw.yhat)})² = ${f4(lossOf(fw.yhat, s.target))}`;
    if (id === 'dout') return `δ_out = (ŷ − t) × σ′(z_out) = ${fac(g.dyhat)} × ${fac(g.dsig)} = ${f4(g.dzo)}`;
    if (id === 'gout') return `∂L/∂w(hⱼ → ŷ) = δ_out × aⱼ: ${g.gwo.map(f4).join(', ')};  ∂L/∂b_out = δ_out = ${f4(g.gbo)}`;
    if (id[0] === 'd') { const j = +id[1];
        return `δ${sub(j + 1)} = δ_out × w(h${sub(j + 1)} → ŷ) × ${A.name}′(z${sub(j + 1)}) = ${fac(g.dzo)} × ${fac(net.wo[j])} × ${fac(g.dfz[j])} = ${f4(g.dzh[j])}`; }
    if (id === 'gin') return `∂L/∂w(xᵢ → hⱼ) = δⱼ × xᵢ:  ${g.gwh.map((r, j) => `h${sub(j + 1)}: ${f4(r[0])}, ${f4(r[1])}`).join(';  ')}`;
    return `w ← w − η ∂L/∂w with η = ${f4(s.lr)}, for all ${PARAM_IDS.length} parameters`;
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    preset: 'balanced', activation: 'sigmoid', x1: 0.5, x2: 0.8, target: 1, lr: 0.5,
    start: null, steps: 0, walk: null, sel: 'wo-0', view: 'gradient',
};

/** The old page's params: its selects and sliders, and `training` (its trained weights, base64 JSON). */
export const LEGACY_PARAMS = {
    'weight-preset': 'preset', 'weight-preset-select': 'preset', activation: 'activation', 'activation-select': 'activation',
    x1: 'x1', 'x1-slider': 'x1', x2: 'x2', 'x2-slider': 'x2', target: 'target', 'target-slider': 'target', lr: 'lr', 'lr-slider': 'lr',
    training: 'start',
};

/** No saved state before v1. */
export function migrateState(s) { return s; }

/** The old `training` param: {step, hidden, hiddenBias, output, outputBias, ...}. Its weights become the start. */
export function decodeTraining(text) {
    try {
        const b = String(text).replace(/-/g, '+').replace(/_/g, '/');
        const p = JSON.parse(atob(b + '='.repeat((4 - b.length % 4) % 4)));
        return { wh: p.hidden, bh: p.hiddenBias, wo: p.output, bo: p.outputBias };
    } catch (e) { return null; }
}

function validNet(n) {
    const fin = (a, len) => Array.isArray(a) && a.length === len && a.every(v => Number.isFinite(v));
    return n && typeof n === 'object' && Array.isArray(n.wh) && n.wh.length === 3 && n.wh.every(r => fin(r, 2))
        && fin(n.bh, 3) && fin(n.wo, 3) && Number.isFinite(n.bo);
}

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    const num = (v, lo, hi, d) => (v !== null && v !== '' && Number.isFinite(+v) ? r4(clamp(+v, lo, hi)) : d);
    if (!PRESETS[out.preset]) out.preset = D.preset;
    if (!ACTIVATIONS[out.activation]) out.activation = D.activation;
    out.x1 = num(out.x1, 0, 1, D.x1); out.x2 = num(out.x2, 0, 1, D.x2); out.target = num(out.target, 0, 1, D.target);
    out.lr = num(out.lr, 0.001, 2, D.lr);
    if (typeof out.start === 'string') out.start = decodeTraining(out.start);
    out.start = validNet(out.start) ? cloneNet(out.start) : null;
    out.steps = Number.isFinite(+out.steps) ? clamp(Math.round(+out.steps), 0, MAX_STEPS) : 0;
    out.walk = out.walk === null || out.walk === undefined || !Number.isFinite(+out.walk) ? null : clamp(Math.round(+out.walk), 0, WALK.length - 1);
    if (!PARAM_IDS.includes(out.sel)) out.sel = D.sel;
    if (out.view !== 'forward' && out.view !== 'gradient') out.view = D.view;
    return out;
}

export function derive(s) {
    const run = runTo(s, s.steps), net = run.nets[s.steps], x = [s.x1, s.x2];
    const fw = forward(net, x, s.activation), g = backward(net, fw, s.target, s.activation);
    const loss = lossOf(fw.yhat, s.target), next = update(net, g, s.lr);
    const sel = { id: s.sel, label: paramLabel(s.sel), value: getParam(net, s.sel), grad: getGrad(g, s.sel), after: getParam(next, s.sel),
                  chain: chain(s.sel, net, fw, g, s.target, s.activation), numeric: numericGrad(net, s.sel, x, s.target, s.activation) };
    const params = PARAM_IDS.map(id => ({ id, label: paramLabel(id), value: getParam(net, id), grad: getGrad(g, id), after: getParam(next, id) }));
    const maxGrad = Math.max(...params.map(p => Math.abs(p.grad)));
    return { net, fw, g, loss, next, sel, params, maxGrad, losses: run.losses.slice(0, s.steps + 1),
             stage: s.walk === null ? null : { ...WALK[s.walk], index: s.walk, text: stageText(s.walk, s, net, fw, g) } };
}
