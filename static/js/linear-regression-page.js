/**
 * Linear regression on the shared runtime. The page (static/js/linear-regression.js) keeps its own state;
 * this hands it to defineViz for ?state=, ?embed=, named parts and mirroring (see VIZ_RUNTIME.md, "page mode").
 *
 * State, version 1 (the format chapters already link to; a state without v is read the same way):
 *   { v: 1, degree, method: 'normal'|'gradient', dataset, points?: [{x, y}], axes?, fit?: false, line?: [c0, c1, …] }
 * points travel only when they differ from the named dataset; line only when it is not the least-squares fit.
 */
import { defineViz } from './lib/viz-runtime.js';

export const STATE_VERSION = 1;

defineViz({
    id: 'linear-regression',
    version: STATE_VERSION,
    migrate: s => s,                 // v0 (no v) has the same fields as v1
    page: window.LinearRegressionPage,
    legacyParams: true,              // old links: ?dataset=…&method=…
    views: {
        data: { el: '.lr-vis-header' },                       // dataset, method, MSE and R², add / delete / clear
        plot: { el: '#lr-plot', figure: true },
        fit: { el: '.lr-footer' },                           // Fit, Step, Reset, gradient-descent settings, speed
        equation: { el: '#lr-equation' },                    // the equation and the degree buttons
        loss: { el: '#loss-panel' },
        'loss-curve': { el: '#loss-curve-panel' },
    },
    groups: { controls: ['data', 'fit'] },
});
