# Visualizer runtime: design (draft for review)

Status: approved 2026-12-04. Decisions: build as written; fix both old-protocol issues in base.njk too;
KNN's full page keeps its controls panel under the plot (a noted exception to CLAUDE.md's Controls-tab rule). Branch `viz-runtime`, off origin/main `709b66c`.

## What I found that shapes this

- `base.njk` loads the shared lib as a `type="module"` script and the page's `extraScript` as a classic script
  right after it. Modules are deferred, so the page script runs *before* `VizLib` exists. That is why every page
  waits on `vizlib-ready`. Then `?state=` is applied 400 ms after `load` (controls are restored at +100 ms), and
  `eai-ready` goes out 60 ms after that.
- `post()` returns early when `window.parent === window`. The Deck's LiveFigureSheet loads the visualizer
  **top-level** in a WKWebView and does `postMessage({type:'eai-get-state'}, '*')` to the page itself. Its comment
  says top-level pages "post to themselves", but the guard means they never answer. **Verified** in the browser: top-level
  regularization.html gets no `eai-state` reply.
- The listener answers and obeys any window (`eai-set-state` from anything) and replies with `'*'`.
- KNN never registered with `EAIFigure`, so no published KNN link carries `?state=`. Old KNN links can only carry
  `?embed=viz|fig` and the URLStateManager params (`dataset-select`, `distance-metric`, `show-boundaries`,
  `weighted-knn`). K is a readonly text input, so URLStateManager never saw it.
- `tests/*.test.cjs` load page scripts into `vm` by string-patching the IIFE. A plain ES module model is easier:
  `await import('../static/js/knn-model.js')` from node:test. `package.json` has no `test` script; I'll add
  `"test": "node --test tests/"`.

## Shape

```
static/js/lib/viz-runtime.js     defineViz, the state store, parts, the message bridge, readiness  (~300 lines)
static/js/lib/viz-controls.js    stepper / slider / select / toggle / segmented / playback, pointer-first (~200)
static/css/viz-runtime.css       part layout, embed=part, coarse-pointer sizing
static/js/knn-model.js           pure: seeded datasets, distances, classify, steps, boundary grid. No DOM.
static/js/knn.js                 (module) defineViz({...}) with views plot / controls / neighbors
tests/knn-model.test.cjs, tests/viz-runtime.test.cjs
```

A page opts in with front matter `extraModule: static/js/knn.js`. base.njk emits it as `<script type="module">`,
which runs after the lib, so there's no `vizlib-ready` dance. Pages still on `extraScript` are untouched.

### defineViz

```js
const viz = defineViz({
  id: 'knn',
  version: 1,                                  // state schema version, written into ?state=
  state: { dataset: 'moons', seed: 1, k: 3, metric: 'euclidean', weighted: false,
           boundaries: false, points: null, query: null, step: null },
  ui: { mode: 'classify', addClass: 0, hover: null, playing: false },   // local UI only: not in URLs or eai-changed
  derive: s => knn.classify(s),                // pure model, recomputed (memoized) when state changes
  views: {
    plot:      { el: '[data-viz-part=plot]', figure: true, render(el, s, d, viz) {...} },
    controls:  { el: '[data-viz-part=controls]', controls: [ ...specs ] },  // rendered by viz-controls
    neighbors: { el: '[data-viz-part=neighbors]', render(el, s, d) {...} },
  },
  legacy: { 'dataset-select': 'dataset', 'distance-metric': 'metric',
            'show-boundaries': 'boundaries', 'weighted-knn': 'weighted' },   // old ?param links keep working
  getState, setState,                          // optional: only for pages whose state isn't a plain object
});
viz.set({ k: 5 });  viz.get();  viz.on('change', fn);  await viz.ready;
```

- **One state object.** Every control, URL, message and test goes through `viz.set(patch, {source})`. Control
  specs clamp and validate (`{key:'k', type:'stepper', min:1, max:15}`), so a control can't go dead or out of
  range. That class of bug (KNN's K) goes away.
- **Render** is batched to one `requestAnimationFrame`. Each view gets `(el, state, derived)`. Views don't touch
  each other's DOM, so a part can be shown alone.
- **Datasets are `(name, seed)`**, not point lists, so `?state=` stays short. `points` is filled only once the
  user edits the data (Custom, Add, Delete).

### URLs and embeds (all old forms keep working)

| URL | Result |
|---|---|
| `knn.html` | full page as now |
| `?embed=1` / `?embed=viz` / `?embed=fig` | same CSS as now; `fig` = the `figure: true` view alone, carrying `data-fig-canvas` |
| `?embed=part&parts=plot,controls` | only those parts, in that order, stacked; `&layout=row` puts them side by side |
| `?state=<b64>` | same encoding as now. The runtime applies it **before the first render**, so there's no timer and no flash |
| `?dataset-select=circles` etc. | read once through the `legacy` map |

On a runtime page the URL is written as `?state=` (replaceState, debounced), and URLStateManager is not started.

### Messages

Unchanged and still answered: `eai-get-state → eai-state {url, full}`, `eai-set-state {state}`,
`eai-snapshot → eai-snapshot {png, width, height}`, `eai-embed-height`, `eai-ready`.

New:
- `eai-ready` also carries `{v: 2, parts: ['plot','controls','neighbors'], state}`. It is sent when `viz.ready`
  resolves: DOM parsed, `document.fonts.ready`, state applied, first frame drawn. No fixed delays.
- `eai-changed {state}` goes to the parent after any **local** change (a control, a click on the plot, playback).
  It's coalesced per task (a microtask), not per animation frame: a backgrounded pane throttles frames to about one a
  second, which let two mirrored copies' full states cross in testing.
- `eai-set-state {state}` applies with `source: 'remote'`, and a remote change is **never** echoed as
  `eai-changed`. So editor mirroring (A changed → editor → B set) can't loop.
- `eai-snapshot {part?: 'plot'}` snapshots a named part. A canvas is used directly; SVG/D3 is serialized and
  rasterized. Overlays use the existing `data-fig-overlay` painter, moved into the runtime and reused. A view can
  override this with `snapshot()`.
- `set-state` messages that arrive before ready are queued. Ready flushes them.

**Origin rule:** act only on messages whose `e.source` is `window.parent` (the frame host) or `window` itself (the
Deck's top-level WKWebView). Replies go to `e.source` with `targetOrigin = e.origin`, or `'*'` when the origin is
`"null"`/`file:`. Push messages (`eai-changed`, `eai-ready`, height) go to the parent, and post to self when
top-level. I chose a source check over an origin allowlist because the book app's origin may be a custom scheme
or `file:`. Any window that frames us can already drive us; what this blocks is popups, sibling frames and other
tabs.

**Contract check** (2026-12-07): `/dev/viz-contract.html` frames every page with `extraModule` as Bill's Editor frames a
live figure and checks the part of this the editor relies on: `eai-ready {v: 2, parts, state}` at `?embed=fig`, a local
change posts `eai-changed` with the whole state, `eai-set-state` from the parent is applied and not echoed, one from
another window is ignored, and `&readonly=1` marks `data-readonly` with every part inert. The editor's own tests
(ai2ai-book `LivePartTests`) run against a stand-in that speaks the same, so this page is where the real ones are held to it.

### Old pages beside new ones

The runtime calls `EAIFigure.register(get, set)` and sets `EAIFigure.managed = true`. base.njk's 400 ms path and its
listener skip managed pages, so the runtime owns them. Unmigrated pages behave exactly as today, unless you
approve the two small fixes below.

### Pencil and touch

- Plots use Pointer Events (`pointerdown/move/up`, `touch-action: none` on the plot only). Hover-only features
  get a tap equivalent: tap a neighbor row to highlight it.
- Controls: hit targets are ≥ 44 px under `(pointer: coarse)` or `?embed=part`. Steppers repeat on press-and-hold.
  Sliders get large thumbs and step buttons. Nothing depends on hover or a keyboard.
- Bootstrap 3 classes only, both themes, per CLAUDE.md.

### Playback

`step` is ordinary state, so a mirrored copy follows the presenter's stepping. Only the frame where Play was pressed
runs the timer (`playing` is transient). The `playback` control is built on the existing `PlaybackController`, with
step-back.

## Where this departs from CLAUDE.md

- **ES modules for runtime pages** (`extraModule`), where CLAUDE.md §7–8 asks for an IIFE + `vizlib-ready`. Plain
  modules are what make the model importable in node tests and remove the load-order race. If you agree, I'll
  update CLAUDE.md §7–8.
- **Controls are generated from specs** by viz-controls instead of hand-written from the njk macros
  (stepperControl and friends). They use the same Bootstrap 3 classes and look the same. The macros stay for
  unmigrated pages.
- **KNN keeps its controls panel under the plot** (left column), by choice. `neighbors` stays in the Neighbors tab.
  Parts are moved by DOM, so `?embed=part` doesn't care which column they started in.

## KNN specifics

- Model: `distances`, sorted order, the k neighbors, votes, winner, and an **explicit tie rule**: weighted votes,
  then the nearest neighbor's class. k is clamped to n. Seeded generators for all 7 datasets. `steps()` gives the
  playback frames (distances → sort → pick k → vote). A boundary grid at a resolution set by the caller.
- Views: `plot` (canvas + boundary layer; tap = classify/add/delete by mode), `controls` (dataset, metric, K,
  weighted, boundaries, mode/class, playback), `neighbors` (list + votes). The Compare tab stays on the full page,
  computed from the model.
- Tests: distances per metric, tie rule, k > n, weighted vs unweighted on a hand case, step sequence, seeded
  datasets reproducible, state encode/decode round trip, legacy param mapping.
- Browser check (`npm run serve`): full page; `parts=plot`, `controls`, `neighbors`, `plot,controls`; old
  `embed=viz|fig`; `?state=` round trip; a dev page `/dev/viz-sync.html` with two KNN frames mirrored through
  `eai-changed → eai-set-state` (unlinked, noindex).

## As built (2026-12-04)

Files: `static/js/lib/viz-runtime.js`, `viz-controls.js`, `datasets.js`, `static/css/viz-runtime.css`,
`static/js/knn-model.js`, `static/js/knn.js`, `tests/viz-runtime.test.cjs`, `tests/knn-model.test.cjs`,
`src/dev/viz-sync.njk` (served at `/dev/viz-sync.html`).

Changes from the plan above:
- Local UI state is a `ui` object rather than a `transient` key list. Controls whose key is in `ui` write there.
- In `?embed=part`, the figure view's canvas is capped at `100vh - --viz-rest`, where `--viz-rest` is the page height
  down to the end of the parts, less that canvas. The frame never scrolls, and the height it reports converges
  instead of growing. A view keeps its own aspect inside its canvas (KNN centres a square).
- `eai-snapshot` crops to the bounding box of the part's canvases/SVGs. A part with neither (controls, the
  neighbour list) answers `png: null`.
- The runtime binds the infoTabs buttons itself.
- base.njk: `isViz` (extraScript or extraModule) drives the shared CSS, Open Graph and JSON-LD.

KNN parts: `plot`, `tools` (Classify/Add/Delete/Clear), `controls`, `neighbors`, `compare`.

### Saved states and read-only mirrors (added 2026-12-04, at the editor side's request)

- Every state that leaves a page (`?state=`, `eai-state`, `eai-changed`, `eai-ready`) carries `v`, the page's
  `version`. A state with no `v` is version 0.
- `viz.load(raw)` (used for `?state=`, `eai-set-state` and `EAIFigure.set`) runs `migrate(state, from)` when `from` is
  older than the page's version, keeps only known keys, and takes defaults for the rest. It never rejects a state:
  bad JSON, arrays and future versions all load as far as they can.
- KNN: its state definition (`STATE_VERSION`, `STATE_DEFAULTS`, `LEGACY_PARAMS`, `migrateState`, `normalizeState`)
  lives in knn-model.js, and `tests/knn-saved-states.test.cjs` freezes the forms the page has produced.
- `?readonly=1`: `#main-content` is `inert`. Controls and plot draw as usual (no dimming), take no input, and send
  no `eai-changed`. This is the projector copy, driven by `eai-set-state` from the iPad.

### Page mode: older pages moved without a rebuild (added 2026-12-04)

Regularization and linear-regression keep their own code and state. Each IIFE exposes
`window.{Name}Page = { get, set, resize, notify }` (its old `figureState` / `setFigureState`, and a redraw), and a
small module (`static/js/{name}-page.js`, the page's `extraModule`; the IIFE stays its `extraScript`) passes it to
`defineViz({ page, version, migrate, views, groups, legacyParams, dropParams })`.

- `viz.get()` is `{ v, ...page.get() }`; `viz.load(raw)` migrates and hands the whole state to `page.set`, which
  already fills missing fields from the page's defaults.
- Change detection: the runtime compares `page.get()` after each input event, twice a second (animations, timers),
  and whenever the page calls `notify()` (linear regression's gradient descent does, each step). For 0.7 s after a
  remote load, what the page does on its own (regularization re-frames its zoom) is not sent back, so mirrors settle.
- `legacyParams: true` runs URLStateManager's `applyFromURL()` once, so `?reg-lambda=2.5` and `?dataset=nd-five`
  links still work, then rewrites the address as `?state=`. `dropParams` (`regression-data`) are read once by the page.
- `groups` name a set of parts: `?parts=controls` is `options,sliders` on regularization and `data,fit` on linear
  regression.
- In part mode the figure's canvas never gets under half the frame; when the other parts are taller, the frame scrolls.
- The runtime binds `#share-btn` to copy `viz.url()`.

Parts. Linear regression: `data` (dataset, method, MSE/R², add/delete/clear), `plot`, `fit` (Fit, Step, Reset,
gradient-descent settings, speed), `equation`, `loss`, `loss-curve`. Regularization: `scene` (3D landscape with its
view buttons), `options` (penalty type, surfaces), `sliders` (budget t, λ), `data`, `math`, `view` (camera, height).

Saved states: every regularization and linear-regression `?state=` in the chapters (31, all `v: 1`) is frozen in
`static/js/dev/saved-states.js`. `tests/chapter-saved-states.test.cjs` checks they decode and reach the page whole;
`/dev/saved-states.html` loads each into the real page and checks it comes back (but for fields the page works out
again: regularization's zoom, and λ or t, whichever is not driving) and that loading it twice changes nothing.

## SVM (rebuilt 2026-12-04)

Rebuilt on the KNN template rather than moved in page mode: it had no state functions, random datasets, and a
trainer that chose pairs with Math.random(), so two mirrored copies could disagree about the support vectors.

- `static/js/svm-model.js` (tests: `tests/svm-model.test.cjs`, `tests/svm-saved-states.test.cjs`): kernels, an SMO
  solver with maximal-violating-pair selection (LIBSVM's first-order rule; deterministic, converges to tol 1e-3), one
  machine for two classes and one-vs-rest beyond, the decision grid, and the state definition.
- State v1: `dataset, seed, n, points, kernel, cLog, gammaLog, degree, margin, regions, sv, pick`. C and γ travel as
  log₁₀, as the old sliders had them, so the old `?c=` and `?gamma=` params map straight across. Old `blobs3` is `blobs`.
- Parts: `plot`, `tools` (Move / Add / Delete, class to add), `controls`, `model` (parameters, accuracy, margin, each
  machine), `point` (how the picked point's score adds up). `pick` is in the state, so a mirror shows the same point.
- Datasets `overlap` and `blobs5` were added to `lib/datasets.js` (KNN's menu lists them too).
- Fixed from the old page: added points cycled through classes on their own; the γ slider showed for the polynomial
  kernel, which ignores it; the trainer often stopped short (on Linear data a point was misclassified and points
  deep inside their class were marked as support vectors).
- Runtime change: a page's `normalize` now runs before the controls clamp their keys, so it can map an old value
  (the select would otherwise replace `blobs3` with its first option).

## PCA Explorer (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: its datasets came from Math.random(), and its plot was wrong. It drew each
feature divided by its own standard deviation but measured variance on the raw data, so whenever the two features had
different spreads the axes it drew (and the "true" PC1) pointed elsewhere than the cloud it drew. The rebuilt plot uses
one scale on both axes, so the angles drawn are the angles measured.

- `static/js/pca-explorer-model.js` (tests: `tests/pca-explorer-model.test.cjs`, `tests/pca-explorer-saved-states.test.cjs`):
  seeded datasets, mean and covariance, the 2×2 eigendecomposition, variance along a direction, and the state.
- State v1: `dataset, seed, noise1, noise2, points, t1, t2, lock, show, ellipse, answer`. `points` is null for a
  generated dataset; editing points makes them `custom`. Angles are radians, y up, in the points' own coordinates.
- v0 (`{pts, t1, t2, lock, proj, p1, p2}`) maps across: `pts` become custom points; `proj` 0 or both steps off is
  `show: none`, "PC1 only" is `project`, both steps is `rotate`. Old params `pce-dataset`, `pce-noise-x1/x2`,
  `pce-lock-ortho` still apply. The two chapter links (in the PCA chapter's pre-split backup) are frozen in the tests.
- Parts: `plot`, `tools` (Move / Add / Delete, Clear), `controls`, `variance` (bars with the best possible marked),
  `math` (covariance, eigenvectors, your axes), `spread` (each axis's scores under a normal curve).
- Other changes from the old page: changing the data no longer turns your axes onto the eigenvectors (it did on every
  added point, and on load, so the page opened on the answer); your axes now start on x₁ and x₂. The Projection /
  PC1 only / PC1+PC2 buttons and the two step checkboxes (the buttons only switched the drawing on or off) are one
  Show choice; "Projection onto PC1" draws each point's distance to the PC1 line, which the About text already
  described. "Combined" (100% whenever the axes are at right angles in 2D) is replaced by "Lost": the share of the
  variance that keeping PC1 alone loses. Points can now be moved and deleted. Snap to PCA turns at most a quarter
  turn (an axis and its reverse are the same line).

### pca merged into the Explorer (2026-12-04)

Eric's decision. `pca.html` is now a redirect (`src/visualizations/pca.njk`, noindex, out of the collections, so its
card is gone); `static/js/pca-legacy-link.js` maps its query (tests: `tests/pca-legacy-link.test.cjs`). The old page
kept only URLStateManager params: `dataset` keeps its data (custom, its empty default, and unknown names open the
Explorer's default); the axes open on the eigenvectors with True PCs on, since the old page drew the PCs;
`show-projections=1` is "Projection onto PC1", otherwise Nothing; `show-mean` and `show-pc-axes` are dropped.
`embed`, `theme`, `readonly` and `dpr` pass through. The Explorer gained the raw reconstruction MSE beside Lost (the
old page's metric). `static/js/pca.js` and `static/css/pca.css` are no longer loaded.

## Decision tree (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, random datasets, and a prediction panel that never
showed. Its script wrote the query, class, path and leaf counts into element ids (`metric-prediction`,
`class-distribution`, ...) that were not in the page, so a classified point showed only a popup on the canvas.

- `static/js/dtree-model.js` (tests: `tests/dtree-model.test.cjs`, `tests/dtree-saved-states.test.cjs`): Gini and
  entropy, CART growth (best split by sorting, ties to x then the lower threshold), a spec built against the points
  (regions, counts, impurity, gain), classification, and the state.
- State v1: `dataset, seed, n, points, build, criterion, depth, tree, regions, query, pick`. `tree` is null for a grown
  tree, which is regrown from the points (deterministic); a moved threshold or a designed tree stores the spec
  (`{}` a leaf, `{f, t, l, r}` a split). `cleanSpec` keeps each threshold inside its region; a region narrowed below
  0.02 loses its split. Node ids are root paths: `n`, `nl`, `nlr`. The query and the picked node are in the state, so
  a mirror shows the same prediction and the same node's numbers.
- Old params `dataset-select`, `criterion-select`, `max-depth-value` (1 to 15) and `show-boundaries` still apply.
- Parts: `plot`, `tools` (Classify / Add / Delete, class to add, Clear), `controls`, `tree` (the diagram; tap a node to
  pick it), `predict` (each question on the query's way down, and its leaf's counts), `node` (the picked node's
  impurities and gain; in Design, buttons to split a leaf at its best threshold or remove a split).
- Changed from the old page: the split dialog with its slider is gone (Design splits a leaf at the best threshold for
  the feature you choose; then drag its line); the classification animation and its speed are gone (the Prediction
  tab lists the steps instead); an empty leaf takes its parent's class rather than class 1. Datasets Overlap and
  5 clusters are offered.


## Linear transformation (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, and two wrong answers in its analysis. Its eigenvector
for a row of (W − λI) that was zero took (1, 0) whatever the other row said, so Shear Y showed (1, 0) where W fixes
only (0, 1). Its type check called the reflection across y = x "Reflection + other".

- `static/js/linear-transform-model.js` (tests: `tests/linear-transform-model.test.cjs`,
  `tests/linear-transform-saved-states.test.cjs`): matrix maths, eigenvalues (real or a complex pair), eigenvectors
  from the longer row of W − λI (`{every: λ}` when W = λI), singular values in closed form, rank, type, preset
  matching, `compose` (W_k ⋯ W₁), fixed data points, and the state.
- State v1: `w00, w01, w10, w11, preset, grid, basis, circle, eigen, data, speed, chain, step`. Entries run −5 to 5
  (the plot shows −3 to 3; a composed product can go further). `preset` is recomputed from W, never trusted.
  `chain` holds up to 6 matrices of four numbers; `step` is the chain index being played, or null.
- Old params `w00` … `w11`, `toggle-grid|basis|circle|eigen|data` and `speed-slider` still apply. The old `preset`
  param is ignored, as the old page ignored it (the chapters' link carries `preset=identity` with another W).
- The animation is local to each copy: a mirror receives the target W and animates to it itself. A jump of more than
  0.3 in any entry animates (2200 − 200·speed ms); slider steps and the first draw snap. Chain playback sets W and
  `step` through the state, so a mirror plays along.
- Parts: `plot`, `matrix` (preset, Identity, four entry sliders), `layers` (toggles, speed), `chain` (Add W, One at a
  time, Product, Clear; tap a chip to remove it), `analysis`. Group `controls` = `matrix` + `layers`.
- Changed from the old page: the Transform button is gone (W applies as you change it); number inputs became sliders
  (step 0.05); the data points no longer get new random radii on every load; a Reflect across y = x preset.

## Naive Bayes (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, random data, and two faults the audit named, both
confirmed in the browser. Moving the α slider threw (it wrote to a `metric-alpha` element that was not in the page),
so the message was never reclassified; and with α = 0 a word neither class had seen gave 0 % / 0 % and a NaN log
ratio, because the scores were exponentiated from −∞ − (−∞).

- `static/js/naive-bayes-model.js` (tests: `tests/naive-bayes-model.test.cjs`, `tests/naive-bayes-saved-states.test.cjs`):
  word counts and add-α smoothing; densities (Gaussian, KDE, Laplace, exponential) as log densities; posteriors by
  log-sum-exp. A class whose likelihood is 0 scores −∞; when every class does, the result says `none: true` and the
  page explains which word (or which point) rules each class out. `regionGrid` gives the predicted class on a grid,
  cheaply: each feature's density depends on that feature alone.
- State v1: `mode, message, alpha, logs, train, sort, asc` (discrete) and `dataset, seed, n, ratio, dist, regions, query,
  focus` (continuous). `train` is null for the 24 example messages, else `[[label, text], ...]` (at most 200).
  `ratio` r keeps class 1 r times as often as each other class: a seeded subsample of a larger draw.
- Old links: the old URL manager named params by control id less `-select` / `-slider`, so its addresses carry
  `alpha`, `show-log-probs`, `gnb-dataset`, `gnb-dist`, `gnb-samples` (mapped), and `gnb-noise`,
  `new-training-class` (dropped: `dropParams`). Old datasets map to the shared ones: `imbal-moons` → moons 3:1,
  `imbal-blobs` → blobs 4:1, `imbal-linear` → linear 4:1, `blobs4` → 5 clusters. The chapters do not link the page.
- Parts: `mode`, `badge`, `plot` (continuous: scatter, regions, a density strip per feature; drag the point),
  `message`, `words`, `training` (discrete), `controls` (rows for the current mode), `fit`, `calc` (the Math tab;
  tap a class to pick it out). On the full page only the current mode's parts show; an embed shows what it asks for.
- Changed from the old page: classification is live as you type (no Classify button); the noise slider is gone (the
  shared datasets fix their noise); the prior → posterior canvas became bars beside each other; "Show log
  probabilities" now switches the table to log P rather than appending a breakdown (the Math tab has it); the
  scatter shows the decision regions, which the old About text promised but the page never drew; the data are seeded.

## Logistic regression (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, random data on every load, and its step count was a
text input, which the old URL manager never saved, so a shared link always opened before training. The 2D view's
probability shading also showed cell seams.

- `static/js/logistic-regression-model.js` (tests: `tests/logistic-regression-model.test.cjs`, which carries over the
  old `tests/logistic-regression.test.cjs` checks, and `tests/logistic-regression-saved-states.test.cjs`): sigmoid,
  stable log loss, the mean gradient, batch steps, `boundaryHits`; `project` (the 3D scene) and `blendCamera` (preset
  transitions) are here too, so their geometry is tested without a canvas.
- The run is a replay. State keeps the starting weights `w1, w2, b`, the rate `lr`, the `limit` and the step `iter`;
  the weights shown are `iter` steps replayed from the start (`trajectory`, cached and extended). A link or a mirror
  lands on the same step of the same run, and the loss curve and the latest update come from that replay. Editing a
  weight or the rate starts a new run from the weights shown (`iter` 0), as the old page did.
- State v1: `dataset, seed, n, points` (null for the seeded set; `custom` keeps its own, at most 200), the run fields,
  `view` (`2d`, `score`, `probability`), the camera `camera, yaw, pitch, zoom, pan, corner` (pan is a fraction of the
  canvas, so it survives resizing), `extent` (the score view's fixed scale), `shading, boundary, construction, sel`.
  Training playback (`playing`, `speed`) is ui: each copy runs its own timer; the steps travel through the state.
- Old links: `geometry-view`, `geometry-w1`, `geometry-w2`, `geometry-bias`, `show-construction`, `selected-point`,
  `dataset`, `lr`, `show-probability`, `show-boundary` (and the full ids). The old data were random, so
  `selected-point` can name a different point now. The chapters do not link the page.
- Parts: `tools` (inspect / add / delete, class, Clear), `camera` (view and presets), `plot` (figure), `weights`,
  `sigmoid`, `train`, `play` (group `controls` = train + play), `progress` (metrics, the latest update, loss curve),
  `math` (the Math tab's four stages for the followed point).
- Changed from the old page: seeded data with a points stepper and New sample; the step limit is a stepper; speed is
  − / + rather than a slider; the 2D shading is one smooth image (no seams); canvases fill their panels at any width.

## Perceptron (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, random data and random starting weights on every load,
and a shared link never carried the run. All seven of the old views and the whole walkthrough are kept.

- `static/js/perceptron-model.js` (tests: `tests/perceptron-model.test.cjs`, which carries over the old
  `tests/perceptron.test.cjs` checks, and `tests/perceptron-saved-states.test.cjs`): seeded data (`makePoints`; Linear
  and Blobs are the old page's own generators, so Linear stays separable), `teachingStart` (the old "random" start,
  made deterministic: a line crossing the data with five to ten mistakes), `train` (seeded shuffles, cached),
  `stepAt` / `nextStep` (Next by calculation, sample, mistake or epoch), `boundaryHandles`, the cameras.
- `static/js/perceptron-teaching.js`: the Math tab's markup as pure functions (neuron picture, mat mul, pseudocode,
  update equations, numerical working, mistakes-per-epoch chart), so the walkthrough is tested in node.
- The run is a replay. State keeps the starting weights (`start`, or `init` when none were set by hand), `lr`,
  `epochs`, `shuffle`, `seed` and the phase step `step` (four per sample: activation, prediction, update, redraw).
  A link or a mirror lands on the same phase of the same run. Dragging the boundary or a weight handle, typing a
  weight, or adding / relabelling a point sets `start` to the weights shown and goes back before training.
- State v1: `dataset, seed, n, points` (null for the seeded set; `custom` keeps its own, at most 200), the run fields,
  `view` (`2d`, `projection`, `3d`, `weights`, `shared-box`, `shared-score`), `construction` (the old Construction
  view, now a toggle on 3D score), `camera` (orbit / side / top) and `cam` (once turned), the display toggles
  `boundary, vector, margin, components, direct`, `sel` (−1 follows the step's point) and `mathView`.
  Playback (`playing`, `speed`, `stepBy`) and the plot tool are ui.
- Old links: `dataset`, `pc-dimension` (its `construction` maps to 3D score with the toggle on), `pc-view`, `init`,
  `lr`, `shuffle`, `show-boundary`, `show-vector`, `show-components`, `show-projection`, `show-margin`,
  `pc-camera-view`, and the full ids. `weight-x / -y / -bias` are dropped: they were weights for random data that no
  longer exist. The chapters do not link the page.
- Parts: `badge`, `display` (data, view, camera, construction), `plot` (figure), `play`, `history`, `tool`,
  `weights`, `settings` (group `controls` = play + settings), `steps`, `metrics`, `math`.
- Local motion, never in state: the camera blends between presets, the boundary slides on an update with the old one
  dashed, and the walkthrough's values fly between the neuron's nodes.
- Changed from the old page: seeded data with a points stepper and New data; speed is − / +; Next has a Step by
  select. The default rate η = 0.005 is the old one: Linear needs many epochs to converge at it (raise η to see it).

## Clustering (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, random data and random starting centroids on every
load, and its default was an empty canvas. Its one-option Algorithm select (K-Means) is gone.

- `static/js/clustering-model.js` (tests: `tests/clustering-model.test.cjs`, `tests/clustering-saved-states.test.cjs`):
  seeded data (`makePoints`: Blobs, Five blobs, Moons, Circles from the shared generators; Random, its own),
  `randomStart` (the old start, uniform over the data's padded range, now seeded), `kmeans`, `nextStage`.
- The run is a list of stages: the start, then assign and update for each iteration. It ends at the first assign that
  changes no point (converged), or after 100 iterations. The old page ran assign and update as one step; here Next
  shows them one at a time (or a whole iteration, by "Next goes"). A centroid with no points stays where it is.
- State v1: `dataset, seed, n, points` (null for the seeded set; `custom` keeps its own, at most 300), `k` (2 to 8),
  `initSeed` (New start bumps it), `start` (the centroids once one was dragged), `step`, `voronoi, history`.
  Playback (`playing`, `speed`, `stepBy`) and the tool are ui. Editing the data or dragging a centroid keeps the
  start and goes back to stage 0.
- Old links: `dataset` (and `dataset-select`), `show-voronoi`, `show-history`. `algorithm` and `speed` are dropped;
  K was a read-only text input, never saved. The chapters do not link the page.
- Parts: `tools` (Move / Add / Delete, Clear), `plot` (figure), `data`, `play` (group `controls` = data + play),
  `metrics` (with cluster sizes and inertia per assign), `stage` (the This stage tab).
- Changed from the old page: it opens on Blobs rather than an empty canvas; assign and update are separate stages;
  points that changed cluster are ringed; centroids can be dragged to set the start; inertia is charted.

## Markov (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: no state functions, an unseeded sample on every Generate, and an arrow edit
that renormalized the whole row (a typed 0.9 could show as 0.69).

- `static/js/markov-model.js` (tests: `tests/markov-model.test.cjs`, `tests/markov-saved-states.test.cjs`): the
  presets (Weather, Text, Custom), `setTransition` (the typed value sticks; the rest of the row shares 1 − v),
  a seeded `sample`, `pathProbability`, `jointProbability`, `viterbi` (with its trellis and back-pointers), `forward`.
- State v1: `model, mode` (`mc` or `hmm`), `len` (5 to 20), `seed` (Generate bumps it), `A` (the matrix once an
  arrow was edited; null: the preset's), `step` (−1 before Generate), `viterbi` (HMM only). Playback (`playing`,
  `speed`) and hover are ui. Reset goes back to the start and keeps `A`; "Undo arrow edits" clears it.
- Old links: `model`, `mode` (and their `-select` forms). `speed` is dropped; the length was a span, never saved.
- Parts: `badge`, `diagram` (figure, with the inline arrow editor), `settings`, `play` (group `controls` =
  settings + play), `sequence`, `metrics` (probabilities and the A and B matrices), `trellis` (Viterbi).
- Changed from the old page: a link or mirror shows the same sequence; HMM mode tags the current state with what it
  emits; P(observations) by the forward algorithm sits beside the joint and Viterbi probabilities.

## Minimax (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode. The old page drew pre-computed tic-tac-toe trees (`static/data/tictactoe-*.bin.gz`, removed 2026-12-04,
through a worker and Sigma.js from a CDN). It had no state functions, and most of its controls did nothing: the
Alpha-Beta checkbox, Move Order, the heuristic weights and the cutoff counts were never wired, and Nim only showed an alert.

- `static/js/minimax-model.js` (tests: `tests/minimax-model.test.cjs`, `tests/minimax-saved-states.test.cjs`): both
  games behind one interface, the old heuristic, and `search`, a live depth-limited minimax with optional alpha-beta.
  It records the root and every child of an open node: value, α and β on entry, what the search proved (`lo`, `hi`:
  exact, ≥, ≤ or a range), cuts, and the moves never searched. The search stops past 2,000,000 nodes (shown as "too
  large"). It reproduces the old trees' numbers: a finished game scores ±(win + 10 − ply), ties keep the first move,
  and the empty board to depth 9 is 549,946 nodes.
- Nim: whoever takes the last object wins. MAX is the player to move at the root. The heuristic is 0 (no guess).
- State v1: `game`, `position` (a preset, or `custom` with `board`, set by "Search from here"), `piles`, `depth`
  (1 to the moves left), `alphabeta`, `order` / `nimOrder`, `orderSeed`, the weights `win, two, one, center, corner`,
  `open` (the expanded nodes by path: moves joined with `.`, a Nim move is `pile-take`) and `sel`. Hover is ui.
- Old links: `position-preset`, `use-alphabeta`, `move-ordering`, `nim-preset` and the `h-*` weights. `tree-zoom-slider`
  is dropped; the depth was a span, never saved. The chapters do not link the page.
- Parts: `badge`, `tree` (figure: tap a node to open it, again to close it), `settings`, `actions` (Follow the best
  line, Search from here, Collapse; Nim's piles) (group `controls` = settings + actions), `node`, `metrics`, `heuristic`.
- Changed from the old page: alpha-beta, move order, the weights and Nim work. Pruned moves are drawn dashed, with
  the cut marked; Search compares the node count against plain minimax. The tree is drawn on a canvas, with no CDN.
- The runtime's `clampByControls` now leaves a stepper's `max(state)` function to the page's normalize (before, it
  would have produced NaN).

## A* (rebuilt 2026-12-04)

Rebuilt rather than moved in page mode: 3,500 lines with no state functions; drawn walls and graphs were never
saved; it searched only when Solve was pressed.

- `static/js/astar-model.js` (tests: `tests/astar-model.test.cjs`, `tests/astar-saved-states.test.cjs`): the old maps
  (20 × 15) and graphs (Simple, Trap), `gridProblem` / `graphProblem`, and `search` (A*, Dijkstra, BFS, DFS) kept as
  one step per expansion, with the frontier in the order it will be taken. As before: the frontier is sorted by f
  (stable; ties by the tie-break), a node is expanded once and never reopened, the goal is tested on expansion,
  a diagonal costs √2 and may not cut a wall's corner, and graph edges are directed. `heuristicQuality` checks a
  graph's h: admissible (against the true costs to the goal) and consistent.
- DFS now records a node's parent when it is expanded. The old page overwrote it when the node was pushed again,
  so its path could disagree with the search.
- State v1: `mode` (`grid` | `graph`); `map`, with `walls`, `start` and `goal` once drawn (map `custom`); `graph`,
  with `net` (`{ nodes: [[id, x, y, h]], edges: [[from, to, cost]], start, goal }`) once edited (graph `custom`);
  `algo` (astar, dijkstra, bfs, dfs), `heur` (the grid's heuristic), `moves` (`grid` 4 directions | `free` 8), `tie`,
  `weight` (on h, 1 to 3), `values`, `step` (null: the finished search). Tools, playback and hover are ui.
- Old links: `sample-select` (a `graph-` value switches to the graph), `heuristic-select` (a heuristic means A* with
  it), `movement-mode`, `tiebreaker-select`, `heuristic-weight`, `show-values`. `speed` is dropped.
- Parts: `badge`, `tools`, `plot` (figure: paint walls, or move, add, link and delete nodes; tap a cost to change it),
  `settings`, `play` (group `controls` = tools + settings + play), `hvalues` (a graph's h table, with the checks),
  `step`, `lists`, `log`, `compare`.
- Changed from the old page: the search reruns on every edit, and the finished search shows at once (playback steps
  through it). A path costlier than the cheapest is called out. Compare runs every algorithm on the current space.

## Entropy (rebuilt 2026-12-04)

Rebuilt: 1,900 lines saving only the preset; its add/remove, normalize and uniform handlers were wired to buttons
the page no longer had, and its entropy gauge was drawn below the canvas.

- `static/js/entropy-model.js` (tests: `tests/entropy-model.test.cjs`, `tests/entropy-saved-states.test.cjs`): the old
  presets; `entropy`, `setLinked` (drag one bar, the rest rescale), `resize`, `huffman` (the old page's tree, ties
  in the same order, so the same codes) and `draws` (seeded, by the inverse CDF on a fixed stream of uniforms, so
  editing the distribution redraws the same samples from it).
- Fixed: a bar dragged to 100% can come down again (the rest is shared evenly when the others are all 0).
- State v1: `preset`, `p` (bars, once edited) or `counts` (the bag, once edited), `n` (kept by normalize from them;
  the stepper's patch is `withOutcomes`), `draws`, `seed`. Hover, drag and the colour being added are ui.
  Up to 10 outcomes; the bag has up to 6 colours (in the dark theme class-3 and class-7 are the same colour) and 20
  balls of each.
- Old links: `preset-select`.
- Parts: `badge`, `plot` (figure: drag a bar; in the bag pick a colour, tap the bag to add, tap a ball to remove),
  `settings` (group `controls`), `math` (the sum, with each outcome's Huffman code), `sampling` (draws, a histogram
  against p, and the running average surprise against H).

## Neural network (rebuilt 2026-12-04)

Rebuilt: every control change drew new random data and weights, so no two settings could be compared on the same
points, and nothing was saved. Clicking added points with alternating classes, the diagram traced only the first point,
and accuracy was counted mid-epoch while the weights moved.

- `static/js/neural-network-model.js` (tests: `tests/neural-network-model.test.cjs`, `tests/neural-network-saved-states.test.cjs`):
  shared seeded datasets, a fully connected net (2 inputs, 1–3 hidden layers of 2–8 units, softmax with one unit per
  class), SGD on cross-entropy one point at a time. Starting weights (He into ReLU, Xavier otherwise) and each epoch's
  shuffle are seeded, so `runTo(s, epoch)` replays the run; it keeps every epoch's network (a small LRU of runs) so the
  epoch moves both ways. Inputs enter centred, `(2x − 1, 2y − 1)`. 1000 epochs of the largest net replay in under 1 s.
- State v1: `dataset, n, seed, points, activation, layers, neurons, lr, epoch, pick, unit, regions`. `points` is null
  for a generated dataset; adding or deleting makes them `custom` and resets the epoch. `pick` is a point index (the
  Trace tab); `unit` is `[layer, index]` (1 = first hidden layer; the output layer is `layers + 1`).
- Old params: `dataset`, `activation`, `lr` (from `-select`/`-slider` ids); `speed` is dropped. The steppers were text
  inputs, never saved. Old `blobs` (two blobs) opens the shared three-class blobs.
- Parts: `badge`, `tool`, `plot` (figure), `network` (each hidden and output unit drawn as a map of its value over the
  input square; hover or click to show it on the plot), `play` (several epochs per frame, local), `curve` (loss and
  accuracy; click to go back), `settings` (group `controls` = play + settings), `trace`.

## Backpropagation (rebuilt 2026-12-04)

Rebuilt (the old page was 1650 lines in one IIFE). It already had the right network and presets; the rebuild keeps
their exact weights and adds what it lacked: a link that reopens the same step, a per-parameter chain rule, and a
numerical check.

- `static/js/backpropagation-model.js` (tests: `tests/backpropagation-model.test.cjs`, `tests/backpropagation-saved-states.test.cjs`):
  the 2-3-1 network (sigmoid, tanh or ReLU hidden; sigmoid output; L = ½(t − ŷ)²), `forward`, `backward`, `update`.
  The 13 parameters have ids `wh-j-i`, `bh-j`, `wo-j`, `bo`; `chain(id, …)` gives the factors whose product is that
  gradient, `numericGrad` the central difference. `runTo` replays gradient steps from the start weights, so `steps`
  names the network. `WALK` is the 13-stage walkthrough of one step (inputs, h₁–h₃, output, loss, output delta, output
  gradients, hidden deltas, input gradients, update); `stageText` writes each stage's equation with its numbers.
- State v1: `preset, activation, x1, x2, target, lr, start, steps, walk, sel, view`. `start` is null (the preset's
  weights) or weights from an old `training=` link. `walk` is a stage index or null (everything shown); finishing the
  last stage applies the update (`steps + 1`). Changing the sample, target, rate, preset or activation resets steps.
- Old params: `weight-preset`, `activation`, `x1`, `x2`, `target`, `lr` (with their `-select`/`-slider` ids), and
  `training` (base64 JSON of the old page's trained weights; it becomes `start`).
- Parts: `badge`, `view` (forward values / gradients), `net` (figure; click an edge or a bias box to select it),
  `walk` (phase strip and the stage's equation), `play`, `settings` (group `controls` = play + settings), `params`
  (all 13 with gradient and update), `curve` (loss per step; click to go back), `chain`.
- Gradient edge widths use a fixed log scale (10⁻⁵ to 10⁻¹), not the largest gradient, so the saturated preset's
  vanishing gradients draw as hairlines.

## Normalization (rebuilt 2026-12-04)

Rebuilt: the tensor was random on every load and nothing was saved. GroupNorm allowed any G up to C, so groups could
be unequal (C = 5, G = 2). The page called LayerNorm the transformer choice but only showed the CNN layout, where LN
averages over positions too. Raw and normalized histograms had separate axes, which hid the rescaling.

- `static/js/normalization-model.js` (tests: `tests/normalization-model.test.cjs`, `tests/normalization-saved-states.test.cjs`):
  a seeded tensor `x[n][c][s]` (per-channel means and spreads, plus a shift per sample in image layout or per token in
  sequence layout, so BN and LN visibly differ) and γ, β per channel. `groupOf(norm, layout, …)` names a cell's group;
  `members`, `stats`, `normalizeValue`, `applyNorm`, `describe` (what a group spans, in words). RMSNorm has γ and no β.
- Layouts: `image` [N, C, S] offers BN, LN, IN, GN, RMS (the GroupNorm paper's figure); `sequence` [B, T, D] offers
  BN, LN, RMS, with LN and RMS over one token's D features. In sequence, `c` is the feature and `s` the token.
- State v1: `norm, layout, N, C, S, G, eps (log10), spread, affine, seed, pick ([n, c, s]), show ('x' | 'y')`.
  `G` snaps to the largest divisor of C not above it; `pick` is moved inside a smaller tensor rather than dropped.
- Old params: base.njk binds a URLStateManager to every `extraScript` page, so the old page saved `norm-n`, `norm-c`,
  `norm-s`, `norm-g`, `norm-eps`, `norm-noise` (→ `spread`) and `norm-affine-cb` ('1'; absent when unchecked), and
  rewrote the URL on every load. `legacyDefaults(params)` turns affine off for an old link without the checkbox param.
  An old G that does not divide C snaps down.
- Parts: `norm` (layer buttons), `badge`, `say`, `show`, `tensor` (figure; click a cell, arrow keys move it),
  `strip` (the group before and after on one axis), `groups` (G, divisors of C only), `settings` (group `controls` =
  groups + settings), `axes` (the reduction table, current layer marked), `math`.
- A view that can hide must hide an inner element: the runtime skips rendering views whose own element has no box.

## CNN (rebuilt 2026-12-04)

Rebuilt: the only way to see a computation was to animate or step; the blur kernel summed (outputs near 2300); there
was no ReLU; pooling and metrics sat in panels outside the info tabs; the feature map coloured negatives red.

- `static/js/cnn-model.js` (tests: `tests/cnn-model.test.cjs`, `tests/cnn-saved-states.test.cjs`): an 8 × 8 input in
  0–1 (`IMAGES`: seven, square, x, cross (a plus, the old page's), diagonal, stripes, checker, gradient), `KERNELS` in
  3 × 3 and 5 × 5 (blur averages), `padImage`, `windowAt` (products and sum), `convolve`, `relu`, `pool`, `receptive`
  (a pool cell's patch of the padded input), `sizeText` (the output-size arithmetic written out).
- State v1: `image, pixels (64 values or null), kernel (a preset or custom), weights (k² or null), ksize, stride, pad
  ('valid' | 'same'), relu, pool ('max' | 'avg' | 'none'), at (['conv' | 'pool', r, c] or null), sweep`. `sweep`
  means the kernel is mid-slide: feature cells after `at` are drawn as not yet computed. Custom weights resize about
  their centre when the kernel size changes.
- Old params (base.njk's URLStateManager, rewritten on every load): `input` (checkerboard → checker, random → the
  default), `filter-size`, `stride`, `padding` (none → valid). The kernel was never saved.
- Parts: `badge`, `pipe` (figure; click an output cell, paint input pixels), `calc`, `play`, `kernel`, `settings`
  (group `controls` = play + kernel + settings), `sizes` (Math tab).

## RNN (rebuilt 2026-12-04)

Rebuilt: the old page ran random untrained weights, so its predictions meant nothing; its example menu's labels did not
match the texts it ran; its task and Inference/Training switches only changed which cells showed an output; its size
selects only regenerated random matrices.

- A real network: `scripts/train_rnn.mjs` trains a 17-character, 16-unit tanh RNN (one-hot input, softmax output,
  BPTT with Adam, seeded) on `static/js/rnn-corpus.js` and writes `static/js/rnn-weights.js`. The corpus makes memory
  matter: after "the cat sat on the " it says m, after "the dog sat on the " l. Change the corpus, rerun the script,
  run the tests.
- `static/js/rnn-model.js` (tests: `tests/rnn-model.test.cjs`, `tests/rnn-saved-states.test.cjs`): `cellStep` (every
  intermediate: hPrev, W_xh x, W_hh h, z, h, y, p), `run` (read: teacher forcing, each step scored against the next
  character; generate: the text is a prompt, then predictions are fed back until a '.' or 36 steps), `context`
  (the probability step t gives its target when the network starts fresh at step k), `needed`, `cleanText` (only
  characters the network knows, at most 28).
- State v1: `text, mode ('read' | 'generate'), t (the picked step, 0-based), cut (null, or the step whose incoming
  hidden state is zeroed)`.
- Old params (base.njk's URLStateManager, rewritten on every load): `rnn-example` (0, 1, 2) lands in `text` and becomes
  that example's old label as a prompt (hello world, the cat sat, abcabc); any `rnn-task` lands in `mode` and means
  generate. `rnn-hidden-dim` and `rnn-embed-dim` drop. The timestep and the mode buttons were never saved.
- Parts: `badge`, `unroll` (figure; click a step, click the arrow between cells or a context bar to cut), `cell`
  (inside the picked step), `text`, `steps`, `settings` (group `controls` = text + steps + settings), `math` (Math tab).

## BPE (rebuilt 2026-12-04)

Rebuilt: a fixed 720 × 700 canvas of four zones; a metrics panel outside the info tabs; the "vocabulary" listed only the
tokens present in the corpus, not the base symbols plus one per merge; nothing showed what the learned rules do to a
new word, which is what a tokenizer is for.

- `static/js/bpe-model.js` (tests: `tests/bpe-model.test.cjs`, `tests/bpe-saved-states.test.cjs`): `parseWords` (spaces
  or commas, `word×3` repeats, at most 40 words of 16 characters), `wordTypes`, `countPairs` (weighted by word count,
  in first-seen order), `bestPair` (ties: first seen, as the old page), `applyMerge`, `train` (the corpus before
  every merge, so any step can be shown), `vocabulary`, `encode` (replay the first k rules, with a trace).
- State v1: `corpus ('default' | 'hello' | 'classic' | 'custom'), words (the custom text), max (1–30 merges), step
  (merges made, clamped to those there are), probe (the word to tokenize)`.
- Old params (base.njk's URLStateManager, rewritten on every load): `corpus` (default, hello, custom). The custom words
  and the merge count were never saved; an old custom link opens the default words to edit.
- Parts: `badge`, `corpus` (figure; click a word to tokenize it), `play`, `pairs`, `rules`, `encode`, `words`,
  `settings` (group `controls` = play + words + settings), `vocab` (Vocabulary tab), `math` (Math tab).

## Markov babbler (rebuilt 2026-12-04)

Rebuilt: punctuation was stripped before sentence ends were looked for, so starts were never found and sentences never
ended; generation used Math.random, so no link could show the same text twice; a metrics panel and a candidates panel
sat outside the info tabs.

- `static/js/markov-babbler-corpora.js`: the five corpora, moved unchanged from the old script.
- `static/js/markov-babbler-model.js` (tests: `tests/markov-babbler-model.test.cjs`,
  `tests/markov-babbler-saved-states.test.cjs`): `tokenize` ('.' is a token), `build` (tables for every context length
  up to the order, and sentence starts), `candidates`, `entropy`, `draw`, `generate` (the word at position i is drawn
  with a generator seeded by (roll, i); a pick replaces the draw; backoff to shorter contexts), `longestCopy`.
- State v1: `corpus, text (custom), order (1–4), start (a first word or ''), length (10–100), roll, picks ({position:
  word}), at (the word explained, null = the last), sweep (words after at are not written yet)`. The default opens on
  word 7 of the nursery rhymes, 'clock', one of 25 words seen after 'the'.
- Old params (base.njk's URLStateManager, rewritten on every load): `corpus` and `seed` (the seed word, `__random__` =
  none) → `start`. The order, length and custom text were never saved.
- Parts: `badge`, `graph` (figure; click a candidate to choose it), `text` (click a word), `play`, `table`
  (Candidates tab), `source`, `settings` (group `controls` = play + source + settings), `stats` (Math tab).

## Attention (rebuilt 2026-12-04)

Rebuilt: 3,150 lines of d3 animation; the sentence select's labels did not match the data it loaded (`default` showed
"The cat sat on the mat"), only that select was saved, and a metrics panel sat outside the info tabs.

- `static/js/attention-model.js` (tests: `tests/attention-model.test.cjs`, `tests/attention-saved-states.test.cjs`):
  `attend` (scores, scaled, masked, weights, output for one head), the toy (`toyWords`, `embed` seeded by the word,
  `projections` rounded to 0.1, `toyHead`), `modelHead`, `layerWeights` (the head gallery), `derive(s, data)`
  (`{loading: true}` until the file arrives). The weights computed from the stored Q and K match the files'
  `attention_weights` within 5e-4.
- Data: `static/data/attention/{gpt2,bert}-{0,1,2}.json` (12 layers × 12 heads, Q/K/V 64 wide), unchanged; the page
  fetches one file per (model, sentence) into a module cache and calls `viz.refresh()`.
- State v1: `source (gpt2, bert, toy), sentence (cat, kitties, king), layer, head, query, view (lines, grid), stage
  (null = all, or scores/scaled/masked/weights/output), text (toy words), dim (toy: 4, 6, 8), causal (toy)`.
- Old params: `sentence` → the data it actually showed (default → cat, short → kitties, long → king); `custom` opens
  the toy.
- Parts: `badge`, `pattern` (figure; click a token to make it the query, arrow keys move it), `calc`, `vectors`,
  `steps`, `heads` (click a head), `source` (toy words), `settings` (group `controls` = steps + source + settings),
  `math` (Math tab).

## Transformer (rebuilt 2026-12-04)

Rebuilt: 3,070 lines of d3; its default mode drew random ("synthetic") weights, the layer, head and architecture were
never saved, and the per-token chips that opened Q/K/V matrices repeated what the attention page shows.

- `static/js/transformer-model.js` (tests: `tests/transformer-model.test.cjs`, `tests/transformer-saved-states.test.cjs`):
  `ARCHS` (BERT base, GPT-2 small, MarianMT en → fr with sizes), `headWeights` (from the stored Q and K, exact for any
  temperature; cross-attention stored only Q and the weights, so T is applied as w^(1/T), renormalized), `allWeights`
  (every head, memoized per file and T), `headPattern` (a plain-words reading: itself, previous, next, first, last,
  aligned, broad), `parameters` (by part; 109.5 M, 124.4 M, 74.7 M). Computed weights match the stored ones within 3e-4.
- Data: the same `static/data/attention` files as the attention page (`bert-*`, `gpt2-*`, `marian-*`), unchanged.
- State v1: `arch (bert, gpt2, original), sentence, block (enc, dec, cross; BERT is always enc and GPT-2 dec, so the
  block control's own clamping keeps their value), layer, head, query, temp (0.1–5)`.
- Old params: `tf-example` (0–2) → `sentence`, `tf-temperature` → `temp`. `tf-target`, `tf-num-heads`, `tf-model-dim`
  and `tf-use-pe` shaped the synthetic weights and are ignored.
- Parts: `badge`, `arch` (figure; click a head thumbnail, a layer number or a token), `head` (click a row),
  `settings` (group `controls`), `sizes` (Sizes tab), `math` (Math tab).

## Embeddings / MNIST (rebuilt 2026-12-04)

Rebuilt: 1,440 lines; only the epoch slider and the point size, opacity and axes inputs were saved. Each epoch's
projection was drawn on its own axes, so clusters jumped and flipped between epochs; clicking a point highlighted its
class, and nothing said how well the classes separate.

- `static/js/mnist-model.js` (tests: `tests/mnist-model.test.cjs`, `tests/mnist-saved-states.test.cjs`): `procrustes`
  (aligns every epoch to the last by rotation or reflection, scaled to the same RMS spread; the least-squares scale
  shrank the untrained layout to a dot), `nearest`, `knnVotes` and `knnSummary` (leave-one-out 5-NN accuracy in the
  2-D picture, per class, and the most-confused pair), `views` (aligned sets, one frame for all epochs, memoized).
  MNIST raw: PCA 42%, t-SNE 88%, UMAP 83%; CNN t-SNE 82% → 99%. CIFAR-10 raw t-SNE 25%; CNN t-SNE 22% → 82%.
- Data: `static/json/{mnist,cifar10}-[training-]embeddings[-images].json`, unchanged.
- State v1: `dataset (mnist, cifar10), source (raw, cnn), method (pca, tsne, umap), snap (null = the last epoch),
  hidden (classes), focus, pick (point index), size (2–12), opacity (20–100), axes`.
- Old params: `epoch` → `snap`, `point-size` → `size`, `point-opacity` → `opacity`, `show-axes` → `axes`.
- Parts: `badge`, `plot` (hover for the image; click to pick), `legend` (click a class to focus it; its eye hides
  it), `play` (through the epochs; hidden for raw pixels), `timeline` (training and 5-NN accuracy; click an epoch),
  `pick` (the image, its 8 nearest neighbours, the vote), `settings` (group `controls` = play + settings),
  `classes` (Classes tab), `math` (Math tab).

## Diffusion (rebuilt 2026-12-04)

Rebuilt: 780 lines. Its linear β from 10⁻⁴ to 0.02 was DDPM's 1,000-step schedule used for 10–100 steps, so the data
never became noise (ᾱ ≈ 0.6 after 50 steps); its "reverse" replayed the forward frames backwards; the points were
random on every load and only the controls were saved.

- `static/js/diffusion-model.js` (tests: `tests/diffusion-model.test.cjs`, `tests/diffusion-saved-states.test.cjs`):
  `schedule` (linear or cosine, defined in continuous time so any T ends at ᾱ_T < 10⁻⁴), `forward` (the real chain),
  `denoise` (the exact E[x₀ | x_t] for the 300 points blurred by h = 0.1: what a perfectly trained network would
  output), `reverse` (DDPM ancestral sampling from the forward chain's last frame), `run` (memoized). Seeded: a saved
  state shows the same points. At T = 50, 97–100% of samples land within 0.15 of a data point (pure noise: 15–40%),
  and few are copies of a data point.
- State v1: `dist (swiss-roll, two-moons, gaussian-mixture, ring), steps (10–200), schedule (linear, cosine), mode
  (forward, reverse, both), k (playback frame; null = finished), seed, pick (point index), field (denoiser arrows),
  data (show the data)`. Playback speed is ui, not saved.
- Old params: `distribution-select` → `dist`, `steps-slider` → `steps`, `process-select` → `mode`; `speed-slider` is
  dropped from the address.
- Parts: `badge`, `plot` (click a point to follow its path), `play`, `schedule` (click a step), `settings` (group
  `controls` = play + settings), `math` (Math tab).

## Reinforcement learning (rebuilt 2026-12-04)

Rebuilt: 835 lines. Training ran on Math.random and was never saved (a link opened untrained); ties in a fresh
Q-table always went "up"; the Q-table panel showed only grids of 30 cells or fewer.

- `static/js/reinforcement-learning-model.js` (tests: `tests/reinforcement-learning-model.test.cjs`,
  `tests/reinforcement-learning-saved-states.test.cjs`): `world`, `move` (the old rewards: −1 a step or bump, +100 goal,
  −100 pit; deterministic), `train` (Q-learning or SARSA, ε-greedy with random tie-breaks, seeded; snapshots at
  `checkpoints`: every episode to 20, every 5 to 100, every 25 after; can record a cell's last updates), `greedyPath`,
  `run` (memoized). On the cliff walk at the defaults Q-learning's greedy path is the 13-move edge, SARSA's 15 moves a
  row away, and SARSA's return while training is higher (about 75 against 39); the tests hold this for three seeds.
- State v1: `env (cliff, frozen, custom), algo (qlearning, sarsa), epsilon, alpha, gamma, episodes (100, 200, 500,
  1000), frame (checkpoint; null = trained), seed, q, policy, greedy, pick ([row, col])`. Speed is ui.
- Old params: `env-select`, `algo-select`, `epsilon-slider`, `lr-slider` → `alpha`, `gamma-slider`, `toggle-qvalues`
  → `q`, `toggle-policy` → `policy`; `speed-slider` is dropped from the address.
- Parts: `badge`, `grid` (click a cell), `play`, `returns` (click an episode), `cell`, `settings` (group `controls` =
  play + settings).

## RLHF (rebuilt 2026-12-04)

Rebuilt: 1,420 lines that animated scripted numbers: the average reward followed a hand-written curve, the reward
model's scores were made up per pair, and the KL "penalty" blended the policy back toward uniform when a threshold was
crossed. Only the scenario and β were saved.

- `static/js/rlhf-model.js` (tests: `tests/rlhf-model.test.cjs`, `tests/rlhf-saved-states.test.cjs`): one prompt, five
  whole responses per scenario (the old four plus one that looks better to labelers than it is: `bias`).
  `comparisons` (pairs drawn from π_ref, labeled with P = σ(hᵢ − hⱼ), h = q + bias), `fitRewardModel` (Bradley–Terry
  with a small L2, by Newton; centred under π_ref), `rmAccuracy` (2,000 held-out pairs), `optimize` (exact
  KL-regularized steps on the logits, η = 0.15, converging to π* ∝ π_ref·exp(r̂/β)), `run` (memoized). At the
  defaults true quality rises from 0.34 to 0.86 by step 7, then falls to 0.49 while the reward model's score keeps
  rising; with β = 1 it stays near its peak.
- State v1: `scenario (helpfulness, safety), beta (0.01–2), pairs (20, 100, 500), steps (5–60), frame (0 SFT, 1 reward
  model, 2… RL steps; null = done), seed, pick (response index)`. Speed is ui.
- Old params: `scenario-select` → `scenario`, `beta-slider` → `beta`; `speed-slider` is dropped from the address.
- Parts: `badge`, `stages`, `policy`, `prefs`, `curves`, `play`, `settings` (group `controls` = play + settings),
  `math` (Math tab).

## Cross-entropy (rebuilt 2026-12-04)

Rebuilt: 1,300 lines saving only the epoch slider; the mode, the sample and the dragged bars were never saved.

- `static/js/cross-entropy-model.js` (tests: `tests/cross-entropy-model.test.cjs`, `tests/cross-entropy-saved-states.test.cjs`):
  the loss (nats), `topGuess` (null on a tie), `isCorrect` (with soft labels, any of the label's best classes), and
  `derive`. The three recorded runs (`static/json/cross-entropy-*.json`) reach the model through
  `setData(mode, json)`: the page fetches them, the tests read them from disk. The model never fetches.
- Text run retrained 2026-12-04 (Eric): `scripts/generate_text_data.py` read the guess at the last position of a
  right-padded row, a padding position for any context shorter than the longest, so "X sat on" guessed "mat" (0.58).
  It now reads each row's last real token, with a fixed seed. Same corpus, soft labels and hard training targets.
  Final losses: "X sat on" 1.57–1.61 → 0.697 (floor ln 2 = 0.693); "the"/"a" 0.70 → 0.71; "X sat" 0.67–0.68 →
  0.64. Mean 1.045 → 0.678. MNIST and CIFAR-10 runs unchanged.
- New: with soft labels (Text) the readout, the Math tab and the Training tab show the floor H(y) and the gap, the KL
  divergence; the old page said a loss of 0 was always possible. The Training tab plots this sample's loss and the
  mean of the 10 at each snapshot (tap a point to go there). A uniform guess no longer counts as a correct top guess.
- State v1: `mode` (mnist, cifar10, text, manual), `sample`, `snap` (0 to 10; `SNAPS[snap]` is the epoch), `label` and
  `p` (manual; `p` null is uniform). Playing, hover and drag are ui.
- Old links: `epoch-slider` (a snapshot index). `playback-speed` is dropped.
- Parts: `badge`, `mode`, `plot` (figure; in Manual drag a bar), `samples`, `timeline` (group `controls` = mode +
  samples + timeline), `curve`, `math`.
- The runtime gained `viz.refresh()`: derive again and render, for a model whose inputs change outside the state.

## BBN (rebuilt 2026-12-04)

Rebuilt: 2,554 lines on a fixed 700×500 canvas that clipped the bottom nodes, with whole-percent probabilities and a
CPT the card called editable but was not. Only the network select was saved.

- `static/js/bbn-model.js` (tests: `tests/bbn-model.test.cjs`, `tests/bbn-saved-states.test.cjs`): the three networks
  (alarm, student, sprinkler; each node has `values`, `parents` and a CPT keyed by the parents' values), `infer`
  (P(e) and every posterior by summing the full joint; `post` null when P(e) = 0), `workedSum` (one query, only its
  ancestors and the evidence's: a node with no observed descendant sums to 1 and is listed as `skipped`), `setCell`.
- New: tap a CPT entry to change it (the row rescales); the worked sum names every factor and hovering a row marks its
  assignment and the CPT entries it uses; the prior shows as a tick on each bar; impossible evidence says so.
- State v1: `network`, `evidence` (node id → value index), `cpt` (only edited rows: node id → {row key → distribution};
  null when none), `query` ([node id, value index] or null). Hover, the hovered sum row and the open editor are ui.
- Old links: `network` and `network-select`. Evidence was never saved.
- Parts: `badge`, `settings` (group `controls`), `plot` (figure), `evidence`, `calc`, `beliefs`.

## Shidoku (rebuilt 2026-12-04)

Rebuilt: 2,617 lines that saved nothing in the address.

- `static/js/shidoku-model.js` (tests: `tests/shidoku-model.test.cjs`, `tests/shidoku-saved-states.test.cjs`): cells
  0–15 with bitmask domains, `PEERS` (row, column, box, the old order), `solve(puzzle, opts, record)` recording every
  step (domains, assigned cells, counters, the tree node) and the search tree, `CONFIGS` (the old Compare rows).
- Fixed: a variable is assigned only by the search, and each assignment is checked against its assigned peers. The
  old solver took any one-value domain for an assignment, so forward checking reported invalid grids as solutions
  (the Medium preset, the blank grid). MRV counts the values legal against the assigned peers, so it changes the order
  without inference too (before, it equalled plain backtracking). Forward-checking prunings are counted and shown.
  The old buttons gave the presets 8, 6 and 4 clues; they have 6, 4 and 2. Compare drops the wall-clock column.
- State v1: `preset` (easy, medium, hard, blank, custom), `puzzle` (16 characters, '.' empty), `ac3`, `bt`, `fc`,
  `mrv`, `mac`, `step` (null: the finished run). Playing, speed, hover and the selected cell are ui.
- Old links: none to map (bare page and `?embed=` only).
- Parts: `badge`, `puzzles`, `board` (figure; tap a candidate to make it a clue, a clue to clear it, or type 1–4),
  `settings`, `play` (with jumps to the previous / next decision), `metrics` (group `controls` = puzzles + settings +
  play + metrics), `tree`, `log`, `compare`.

## Expert systems (rebuilt 2026-12-04)

Rebuilt: 1,928 lines whose graph overflowed its canvas. The site's URLStateManager saved its selects (`?kb=`,
`?goal=`, and the add-fact picker as `?fact=`); the mode and the facts were never saved.

- `static/js/expert-model.js` (tests: `tests/expert-model.test.cjs`, `tests/expert-saved-states.test.cjs`): the three
  rule bases (the old ones, written compactly: `[id, name, conditions, conclusion]`, '!fact' for "must be false") and
  `run(kb, facts, mode, goal)`, recording each step's working memory, fired rules, derived and needed facts and (backward)
  the stack of goals. Checked against the old engine on 7,500 random runs: same outcomes.
- Nothing is assumed false (as before): a '!' condition waits for the fact to be set to False. Any derived fact can be a
  backward goal, intermediate ones too. The Try-it recipes for the tiger and flu now name every fact their rules need.
- State v1: `kb`, `mode` (forward, backward), `facts` (observable id → true / false), `goal` (null: the base's first
  goal), `step` (null: the finished run). Playing, speed and hover are ui.
- Old links: `kb`, `goal` (and their `-select` forms); `fact` is dropped.
- Parts: `badge`, `settings`, `goal`, `plot` (figure; tap facts), `facts`, `play` (group `controls` = settings + goal +
  facts + play), `rules`, `log`.

## Bandits (new 2026-12-12, for CSE 40124)

New page for the RL course's Bandits Lecture, written to agree with its Reading (`AI2AI Chapters/rl-bandits`,
`figsrc/figs/banditsim.py`).

- `static/js/bandits-model.js` (tests: `tests/bandits-model.test.cjs`, `tests/bandits-saved-states.test.cjs`): the
  10-armed testbed with banditsim.py's methods (ε-greedy with Q₁ and constant α or 1/n, UCB, Thompson with a 𝒩(prior, 1)
  prior and known noise), random tie-breaks as there. `episode` keeps one agent's estimates, pull counts and decision
  scores before every pull; `manual` is a person's pulls; `testbed` averages 2,000 tasks per step. The Reading's arms are
  numpy's `default_rng(18)` draws, stored to full precision; everything else uses this page's seeded generator, so a
  single run differs from the Reading's but the testbed agrees within run-to-run noise. The tests hold nine of the
  Reading's lines (reward, % best, regret) to it, and the 2026-12-12 review's three claims.
- The testbed lines run in `static/js/bandits-worker.js` (a module worker): a Thompson line is about 1.5 s of normal
  draws. Results are kept by settings; the presets are computed in the background on load. Without workers they run on
  the page.
- State v1: `arms (reading, random), seed, mean (shift of every q*), method (eps, ucb, ts), eps, q1, alpha (0 = 1/n), c,
  prior, look (chart, slots), mode (agent, you), frame (playback: every pull to 30, by 5 to 100, by 25 to 1,000; null = all), pulls (you),
  truth (show q*), next (show the agent's next pull and Thompson's draws), preset (eps, ucbts, optimistic, prior), metric
  (reward, best, regret), mine (add the current agent as a line), reveal, guess (the line the class bet on)`. Speed is ui.
- Predict, then reveal: `next: false` hides the next pull (UCB's bonuses stay: they can be worked out); `truth: false`
  hides q* and the regret, and the value axis stops following q*; `reveal: false` hides the testbed's curves, y-scale
  and numbers until Reveal. A tap on a table row records the guess; the verdict counts a guess within run-to-run noise
  of the winner as right (UCB c = 1 and ½ trade places between seeds).
- One screen (Eric, 2026-12-12): the left column is the arms panel (plot, caption, play row; the canvas is capped at
  36vh, room for This pull) with This pull under it (Eric's choice). The testbed and this run's trace are tabs (Testbed, This run); Math is folded into Algorithm.
- Look (added 2026-12-12, Eric): `look: 'slots'` draws the same arms as ten slot machines showing only each one's
  last payout, plays and average, with a lever and spinning reels on a new pull (local animation; a mirror spins too).
  Choosing Slot machines also sets You pull and hides the true values; Chart shows them again. States without `look`
  open on the chart.
- Parts: `badge`, `look` (the Slot machines / Chart switch), `arms` (figure; tap an arm in You mode), `play`, `trace`, `step`, `question`, `curves`, `numbers`,
  `world` (rows `mode`, `arms-set`), `settings` (rows `method`, `knobs`; subs `eps`, `q1`, `alpha`, `c`, `prior`),
  `compare` (rows `preset`, `metric`). Groups: `controls` = play + world + settings; `testbed` = compare + question +
  curves + numbers.
