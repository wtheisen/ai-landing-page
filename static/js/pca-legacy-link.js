/**
 * The old PCA page (pca.html) was merged into the PCA Explorer (Eric, 2026-12-04). pca.html is now a redirect, and
 * this module turns its query into the Explorer's (tests: tests/pca-legacy-link.test.cjs).
 *
 * The old page kept no state of its own, only its URLStateManager params: `dataset` (custom, correlated,
 * uncorrelated, anisotropic, circular) and the checkboxes `show-projections`, `show-mean`, `show-pc-axes` ('1' when
 * checked, absent otherwise). It drew the principal components themselves, so the link opens with the axes on the
 * eigenvectors and the true PCs shown. Its default was an empty custom canvas; that and an unknown dataset open on
 * the Explorer's default data instead. Mean and PC-axis toggles have no counterpart and are dropped. Embed, theme,
 * read-only and dpr params pass through; the old page had no parts.
 */
import { encodeState } from './lib/viz-runtime.js';
import { DATASETS, STATE_VERSION, STATE_DEFAULTS, generate, stats, nearestPC, wrap } from './pca-explorer-model.js';

const PASS = ['embed', 'theme', 'readonly', 'dpr'];
const r4 = v => Math.round(v * 1e4) / 1e4;

/** The state an old pca.html query opens in the Explorer. */
export function explorerState(search) {
    const p = new URLSearchParams(search || '');
    const asked = p.get('dataset');
    const dataset = asked && asked !== 'custom' && DATASETS[asked] ? asked : STATE_DEFAULTS.dataset;
    const on = k => p.get(k) === '1' || p.get(k) === 'true';
    const st = stats(generate(dataset, STATE_DEFAULTS));
    const t1 = st ? r4(nearestPC(st, 0, 0)) : STATE_DEFAULTS.t1;
    return {
        v: STATE_VERSION, dataset, t1, t2: r4(wrap(t1 - Math.PI / 2)), lock: true,
        show: on('show-projections') ? 'project' : 'none', answer: true,
    };
}

/** The Explorer's query string (with the leading ?) for an old pca.html query. */
export function explorerSearch(search) {
    const p = new URLSearchParams(search || ''), out = new URLSearchParams();
    for (const k of PASS) if (p.has(k)) out.set(k, p.get(k));
    out.set('state', encodeState(explorerState(search)));
    return '?' + out.toString();
}
