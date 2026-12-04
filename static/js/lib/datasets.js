/**
 * Seeded 2D datasets for runtime pages: the same shapes as dataset-generators.js, but reproducible from
 * (name, seed, n) so a page's state can name its data instead of listing it. Pure: no DOM, no globals.
 *
 *   generate('moons', { n: 100, seed: 1 })  ->  [[x, y, cls], ...] in [0, 1]², y up, 3 decimals
 */

export const DATASETS = {
    moons: { label: 'Moons', classes: 2, info: 'Two interleaving half circles: a classic non-linear problem.' },
    circles: { label: 'Circles', classes: 2, info: 'Concentric rings: the boundary has to close around the middle.' },
    blobs: { label: 'Blobs', classes: 3, info: 'Three Gaussian clusters: a three-class problem.' },
    linear: { label: 'Linear', classes: 2, info: 'Two classes split by a line, with a gap between them.' },
    xor: { label: 'XOR', classes: 2, info: 'Opposite corners share a class: no single line separates them.' },
    spiral: { label: 'Spiral', classes: 2, info: 'Two interleaved spirals: neighbours along the arm matter.' },
    overlap: { label: 'Overlap', classes: 2, info: 'Two classes either side of a line, mixed near it: no line separates them all.' },
    blobs5: { label: '5 clusters', classes: 5, info: 'Five Gaussian clusters: a five-class problem.' },
    custom: { label: 'Custom', classes: 3, info: 'Empty: add your own points.' },
};

/** mulberry32: a small fast seeded generator, uniform on [0, 1). */
export function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const r3 = v => Math.round(v * 1000) / 1000;
const clamp01 = (v, lo = 0.02, hi = 0.98) => Math.max(lo, Math.min(hi, v));

export function generate(name, { n = 100, seed = 1 } = {}) {
    const R = rng(seed);
    const noise = s => (R() - 0.5) * 2 * s;
    const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
    const out = [];
    const push = (x, y, c) => out.push([r3(clamp01(x)), r3(clamp01(y)), c]);
    const half = Math.floor(n / 2);

    if (name === 'moons') {
        const rx = v => (v + 1.5) / 4, ry = v => (v + 0.6) / 2.2;
        for (let i = 0; i < half; i++) {
            const a = Math.PI * i / half;
            push(rx(Math.cos(a) + noise(0.1)), ry(Math.sin(a) + noise(0.1)), 0);
            push(rx(1 - Math.cos(a) + noise(0.1)), ry(0.5 - Math.sin(a) + noise(0.1)), 1);
        }
    } else if (name === 'circles') {
        for (let i = 0; i < half; i++) {
            const a = 2 * Math.PI * R();
            const r1 = 0.25 * (0.8 + 0.4 * R()) + noise(0.05), r2 = 0.5 * (0.8 + 0.4 * R()) + noise(0.05);
            push(0.5 + r1 * Math.cos(a), 0.5 + r1 * Math.sin(a), 0);
            push(0.5 + r2 * Math.cos(a) * 0.9, 0.5 + r2 * Math.sin(a) * 0.9, 1);
        }
    } else if (name === 'blobs') {
        const centers = [[0.25, 0.75], [0.75, 0.75], [0.5, 0.25]];
        const per = Math.floor(n / 3);
        centers.forEach(([cx, cy], c) => { for (let i = 0; i < per; i++) push(cx + gauss() * 0.08, cy + gauss() * 0.08, c); });
    } else if (name === 'linear') {
        for (let i = 0; i < half; i++) {
            const x0 = 0.1 + 0.8 * R(); push(x0, Math.max(0.05, R() * (x0 + 0.05) * 0.8 + noise(0.08)), 0);
            const x1 = 0.1 + 0.8 * R(), lo = x1 + 0.15; push(x1, Math.min(0.95, lo + (0.95 - lo) * R() + noise(0.08)), 1);
        }
    } else if (name === 'xor') {
        const quads = [[0.25, 0.75, 0], [0.75, 0.75, 1], [0.25, 0.25, 1], [0.75, 0.25, 0]];
        const per = Math.floor(n / 4);
        quads.forEach(([cx, cy, c]) => { for (let i = 0; i < per; i++) push(cx + (R() - 0.5) * 0.35 + noise(0.05), cy + (R() - 0.5) * 0.35 + noise(0.05), c); });
    } else if (name === 'overlap') {
        for (let i = 0; i < n; i++) {
            const x = 0.05 + 0.9 * R(), y = 0.05 + 0.9 * R();
            push(x, y, y > x + (R() - 0.5) * 0.4 ? 1 : 0);
        }
    } else if (name === 'blobs5') {
        const centers = [[0.2, 0.78], [0.8, 0.78], [0.5, 0.5], [0.2, 0.22], [0.8, 0.22]];
        const per = Math.floor(n / 5);
        centers.forEach(([cx, cy], c) => { for (let i = 0; i < per; i++) push(cx + gauss() * 0.07, cy + gauss() * 0.07, c); });
    } else if (name === 'spiral') {
        for (let i = 0; i < half; i++) {
            const t = i / half, a = 1.5 * 2 * Math.PI * t, rad = 0.05 + 0.4 * t;
            push(0.5 + rad * Math.cos(a) + noise(0.03), 0.5 + rad * Math.sin(a) + noise(0.03), 0);
            push(0.5 + rad * Math.cos(a + Math.PI) + noise(0.03), 0.5 + rad * Math.sin(a + Math.PI) + noise(0.03), 1);
        }
    }
    return out;
}
