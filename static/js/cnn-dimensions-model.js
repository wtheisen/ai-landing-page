/**
 * CNN dimensions: the model behind static/js/cnn-dimensions.js. Pure: no DOM.
 *
 * A network from one of the book's two (the CIFAR-10 net of lec-architecture, the MNIST exercise of Q7), with knobs
 * that apply to every convolution: how many conv blocks, the first block's filters (doubling each block), kernel size,
 * padding, stride, and whether each block ends in 2 × 2 max pooling. Each block is conv (+ ReLU) then pool; then
 * flatten and the preset's fully connected layers, then 10 outputs.
 *
 * Shapes are channels × height × width (PyTorch's order). A conv's output side is ⌊(n + 2p − k) / s⌋ + 1; a 2 × 2
 * pool halves it, rounding down. Weights: a conv has out × (k · k · in) + out (one bias per filter); a fully
 * connected layer in × out + out; ReLU, pooling and flatten have none.
 */

export const PRESETS = {
    cifar: { label: 'CIFAR-10 net', input: [3, 32, 32], what: 'a colour photo', blocks: 2, filters: 32, k: 3, pad: 1, stride: 1, pool: true, fc: [512, 256], out: 10 },
    mnist: { label: 'MNIST exercise', input: [1, 28, 28], what: 'a grayscale digit', blocks: 2, filters: 32, k: 3, pad: 1, stride: 1, pool: true, fc: [128], out: 10 },
};
export const PRESET_ORDER = ['cifar', 'mnist'];
export const CHOICES = { blocks: [1, 2, 3], filters: [8, 16, 32, 64], k: [1, 3, 5, 7], pad: [0, 1, 2, 3], stride: [1, 2] };

export const outSize = (n, k, p, s) => Math.floor((n + 2 * p - k) / s) + 1;

/** The layers, input first. A layer that can't be made (the map got too small) ends the list as kind 'error'. */
export function layers(s) {
    const P = PRESETS[s.preset];
    let [C, H] = P.input, f = s.filters;
    const L = [{ kind: 'input', name: 'input', shape: [C, H, H], weights: 0 }];
    for (let b = 1; b <= s.blocks; b++) {
        const o = outSize(H, s.k, s.pad, s.stride);
        if (o < 1) { L.push({ kind: 'error', name: `conv ${b}`, n: H, msg: `a ${s.k} × ${s.k} kernel doesn't fit a ${H} × ${H} map` }); return L; }
        L.push({ kind: 'conv', name: `conv ${b}`, block: b, cin: C, cout: f, k: s.k, pad: s.pad, stride: s.stride, n: H, shape: [f, o, o], weights: f * s.k * s.k * C + f });
        C = f; H = o;
        if (s.pool) {
            if (H < 2) { L.push({ kind: 'error', name: 'pool', n: H, msg: `a 2 × 2 pool doesn't fit a ${H} × ${H} map` }); return L; }
            L.push({ kind: 'pool', name: 'pool', block: b, n: H, shape: [C, H >> 1, H >> 1], weights: 0 });
            H >>= 1;
        }
        f *= 2;
    }
    const flat = C * H * H;
    L.push({ kind: 'flatten', name: 'flatten', from: [C, H, H], shape: [flat], weights: 0 });
    let nin = flat;
    P.fc.forEach((n, i) => { L.push({ kind: 'fc', name: `fc ${i + 1}`, nin, nout: n, shape: [n], weights: nin * n + n }); nin = n; });
    L.push({ kind: 'fc', name: 'output', out: true, nin, nout: P.out, shape: [P.out], weights: nin * P.out + P.out });
    return L;
}

export const shapeText = (shape, sep = ' × ') => shape.join(sep);

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = { preset: 'cifar', blocks: 2, filters: 32, k: 3, pad: 1, stride: 1, pool: true, at: 1 };
export const LEGACY_PARAMS = {};
export function migrateState(s) { return s; }

/** A preset's knobs, to set when it is picked. */
export const presetKnobs = name => { const P = PRESETS[name]; return { preset: name, blocks: P.blocks, filters: P.filters, k: P.k, pad: P.pad, stride: P.stride, pool: P.pool }; };

export function normalizeState(s) {
    const out = { ...s }, D = STATE_DEFAULTS;
    if (!PRESETS[out.preset]) out.preset = D.preset;
    for (const [key, list] of Object.entries(CHOICES)) if (!list.includes(+out[key])) out[key] = D[key]; else out[key] = +out[key];
    out.pool = out.pool !== false;
    const n = layers(out).length;
    out.at = Number.isInteger(out.at) && out.at >= 0 ? Math.min(out.at, n - 1) : null;
    return out;
}

export function derive(s) {
    const L = layers(s), total = L.reduce((t, l) => t + l.weights, 0);
    const big = L.reduce((b, l, i) => (l.weights > L[b].weights ? i : b), 0);
    return { layers: L, total, biggest: big, share: total ? L[big].weights / total : 0, broken: L[L.length - 1].kind === 'error' };
}
