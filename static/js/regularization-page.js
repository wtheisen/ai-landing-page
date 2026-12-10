/**
 * L1/L2 regularization on the shared runtime. The page (static/js/regularization.js) keeps its own state;
 * this hands it to defineViz for ?state=, ?embed=, named parts and mirroring (see VIZ_RUNTIME.md, "page mode").
 *
 * State, version 1 (the format chapters already link to; a state without v is read the same way):
 *   { v: 1, reg: 'none'|'l1'|'l2'|'elastic', alpha, lambda, budget, drive: 'penalty'|'budget',
 *     view: '3d'|'top'|'side'|'contour', yaw, pitch, zoom, pan: [x, y],
 *     layers: { showLoss, showPenalty, showTotal, showConstraint }, components, intercept,
 *     points: [{x, y}], weights: {w1, w2} | null }
 * ?regression-data=[{x, y}…] (from the linear regression page) still seeds the points.
 */
import { defineViz } from './lib/viz-runtime.js';

export const STATE_VERSION = 1;

defineViz({
    id: 'regularization',
    version: STATE_VERSION,
    migrate: s => s,                 // v0 (no v) has the same fields as v1
    page: window.RegularizationPage,
    legacyParams: true,              // old links: ?reg-lambda=…&reg-budget=…
    dropParams: ['regression-data'], // read once at load; the points then travel in ?state=
    views: {
        scene: { el: '.reg-scene', figure: true },          // the 3D landscape, its view buttons and Reset
        penalty: { el: '#reg-penalty' },                    // None, L1, L2, Elastic
        surfaces: { el: '#reg-surface-toggles' },          // the surfaces shown
        budget: { el: '#reg-budget-control' },             // budget t
        strength: { el: '#reg-lambda-control' },           // strength λ (linked to t)
        data: { el: '#reg-data-panel' },                   // the points and the fitted lines
        math: { el: '#reg-math-panel' },
        view: { el: '.reg-controls-panel' },               // camera, height and display settings
    },
    groups: { options: ['penalty', 'surfaces'], sliders: ['budget', 'strength'], controls: ['penalty', 'surfaces', 'budget', 'strength'] },
});
