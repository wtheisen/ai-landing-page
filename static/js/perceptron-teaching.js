/**
 * The perceptron page's teaching panels as markup: the neuron picture, the mat-mul and pseudocode views, the update
 * equations, the numerical working and the mistakes-per-epoch chart. Pure (strings in, strings out), so the old
 * page's walkthrough tests run in node. Tested in tests/perceptron-model.test.cjs.
 *
 * v: { phase ('inspect' | activation | prediction | update | redraw), before [w₁, w₂, b], params (the weights shown
 * now), x, y, z, predicted, target, error, lr, delta [Δw₁, Δw₂, Δb], inspecting, animating }.
 * col(name, alpha): a palette colour (EAIColor in the page).
 */
import { PHASES } from './perceptron-model.js';

export const fmt = (value, decimals = 2) => {
    if (!Number.isFinite(value)) return '-';
    if (value !== 0 && Math.abs(value) < 0.5 * 10 ** -decimals) return value.toExponential(1);
    return value.toFixed(decimals);
};
const n = v => fmt(v, 2);

export function caption(v) {
    const sum = n(v.z), output = v.predicted === 1 ? '1' : '0', [w1, w2, b] = v.params;
    if (v.inspecting) return 'This point’s values feed the perceptron. Step by Calculation to follow the weighted sum, prediction, and update.';
    if (v.phase === 'update' && v.animating) return `Applying correction: w = [${n(w1)}, ${n(w2)}], b = ${n(b)}.`;
    return {
        activation: `Weighted sum: ${n(v.before[0])} × ${n(v.x)} + ${n(v.before[1])} × ${n(v.y)} + ${n(v.before[2])} = ${sum}.`,
        prediction: `${sum} ${v.z >= 0 ? '≥' : '<'} 0 → prediction ${output}. Target ${v.target}: ${v.error ? 'a mistake' : 'correct'}.`,
        update: v.error ? `Applied correction with η = ${fmt(v.lr, 3)}. Weights [${n(w1)}, ${n(w2)}], bias ${n(b)}.` : 'Correct prediction. Skip the weight and bias updates.',
        redraw: 'The boundary now reflects these weights. Continue to the next point.',
    }[v.phase];
}

export function equations(v) {
    const num = x => `<mn>${x}</mn>`, sym = i => `<msub><mi>w</mi><mn>${i}</mn></msub>`;
    return [v.before[2], v.before[0], v.before[1]].map((weight, i) => {
        const input = [1, v.x, v.y][i], change = v.lr * v.error * input;
        return `<div class="pc-weight-equation"><math display="block"><mtable columnalign="right left" columnspacing="0.5em" rowspacing="0.5em">`
            + `<mtr><mtd><msup>${sym(i)}<mo>′</mo></msup></mtd><mtd><mo>=</mo>${num(n(weight))}<mo>+</mo>${num(fmt(v.lr, 3))}<mo>×</mo><mo>(</mo>${num(v.target)}<mo>−</mo>${num(v.predicted)}<mo>)</mo><mo>×</mo>${num(i === 0 ? '1' : n(input))}</mtd></mtr>`
            + `<mtr><mtd></mtd><mtd><mo>=</mo>${num(n(weight))}<mo>+</mo><mo>(</mo>${num(n(change))}<mo>)</mo><mo>=</mo><mstyle class="pc-equation-result">${num(n(weight + change))}</mstyle></mtd></mtr>`
            + `</mtable></math></div>`;
    }).join('');
}

export function diagram(v, col) {
    const stage = v.inspecting ? -1 : PHASES.indexOf(v.phase), revealed = v.inspecting || stage >= 1;
    const current = name => (v.phase === name ? 'pc-node-active' : '');
    const extent = Math.max(0.01, Math.abs(v.z) * 1.5), stepX = 313 + 34 * Math.max(-1, Math.min(1, v.z / extent)), stepY = v.z >= 0 ? 105 : 130;
    const sum = n(v.z), output = revealed ? String(v.predicted) : '?';
    const cls = i => col('class-' + i), weightColour = i => (i === 0 ? col('blue-mid') : cls(i - 1));
    const weights = [v.before[2], v.before[0], v.before[1]];
    const nodes = [1, v.x, v.y].map((value, i) => {
        const y = 40 + i * 90, c = i === 0 ? 'blue-mid' : 'class-' + (i - 1);
        return `<g data-motion="input${i}" class="pc-node"><circle cx="43" cy="${y}" r="25"/><text class="pc-number" x="43" y="${y + 4}">${i === 0 ? '1' : n(value)}</text><text x="43" y="${y + 41}">x${['₀', '₁', '₂'][i]}</text></g>`
            + `<g class="pc-wires"><path d="M68 ${y} H78 M92 ${y} H103"/></g><text x="85" y="${y}" dominant-baseline="central" aria-label="times">×</text>`
            + `<g data-motion="${i === 0 ? 'bias' : 'weight' + i}" class="pc-node"><circle cx="128" cy="${y}" r="25" style="stroke:${weightColour(i)};fill:${col(c, 0.12)};stroke-width:2"/><text class="pc-number" x="128" y="${y + 4}">${n(weights[i])}</text><text x="128" y="${y + 41}">w${['₀', '₁', '₂'][i]}</text></g>`;
    }).join('');
    const comparison = revealed ? (() => {
        const fromY = 160 - v.predicted * 60, toY = 130, dx = 91, dy = toY - fromY, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, mx = 447.5, my = (fromY + toY) / 2;
        return `<g class="pc-comparison ${v.error ? 'pc-comparison-wrong' : ''}"><path d="M${402 + ux * 20} ${fromY + uy * 20} L${mx - ux * 10} ${my - uy * 10} M${mx + ux * 10} ${my + uy * 10} L${493 - ux * 20} ${toY - uy * 20}"/><text x="${mx}" y="${my}" dominant-baseline="central">${v.error ? '≠' : '='}</text></g>`;
    })() : '';
    return `<svg class="pc-neuron" viewBox="0 0 530 280" role="img" aria-label="Inputs x0 = 1, x1 and x2 multiply bias, w1 and w2 and feed a weighted sum, then a threshold produces the prediction. ${v.phase}">
        <defs><marker id="pc-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="currentColor"/></marker></defs>
        <g class="pc-wires ${current('activation')}" marker-end="url(#pc-arrowhead)">
            <path d="M144.4 58.9 L162.4 79.7" marker-end="none"/><path d="M171.6 90.3 L189.6 111.1"/>
            <path d="M153 130 L160 130" marker-end="none"/><path d="M174 130 L181 130"/>
            <path d="M144.4 201.1 L162.4 180.3" marker-end="none"/><path d="M171.6 169.7 L189.6 148.9"/>
            <path d="M231 130 L263 130"/><path d="M363 130 L385 111"/><path d="M363 130 L385 149"/>
        </g>
        ${nodes}
        <text x="167" y="85" dominant-baseline="central">+</text><text x="167" y="130" dominant-baseline="central">+</text><text x="167" y="175" dominant-baseline="central">+</text>
        <g data-motion="sum" class="pc-node ${current('activation')}"><circle cx="206" cy="130" r="25" style="stroke:${col('purple')};stroke-width:2;fill:${col('purple', 0.14)}"/><text class="pc-number" x="206" y="134">${sum}</text><text x="206" y="171">z</text></g>
        <g data-motion="threshold" class="pc-node ${current('prediction')}">
            <rect x="264" y="80" width="98" height="100" rx="6"/>
            <path d="M270 80 H313 V180 H270 Q264 180 264 174 V86 Q264 80 270 80 Z" style="fill:${cls(0)};fill-opacity:.10;stroke:none"/>
            <path d="M313 80 H356 Q362 80 362 86 V174 Q362 180 356 180 H313 Z" style="fill:${cls(1)};fill-opacity:.10;stroke:none"/>
            <path class="pc-step-axis" d="M274 130 H352 M313 91 V169"/>
            <path class="pc-threshold" d="M279 130 H313 M313 105 H347"/>
            <circle class="pc-step-open" cx="313" cy="130" r="2"/><circle class="pc-step-closed" cx="313" cy="105" r="2"/>
            <text class="pc-step-label" x="303" y="100">1</text><text class="pc-step-label" x="303" y="141">0</text><text class="pc-step-label" x="349" y="141">z</text>
            <path data-motion="step-trace" class="pc-step-trace" d="M${stepX} 130 V${stepY} H313" opacity="${revealed ? 1 : 0}"/>
            <circle class="pc-step-input" cx="${stepX}" cy="130" r="2.7"/>
            <circle data-motion="step-dot" class="pc-step-result" cx="${stepX}" cy="${stepY}" r="3" opacity="${revealed ? 1 : 0}"/>
            <text class="pc-number" x="313" y="197">step(z)</text>
        </g>
        <g data-motion="output" aria-label="Prediction ${output}">
            ${[0, 1].map(value => { const on = revealed && v.predicted === value; return `<g class="pc-node ${on ? 'pc-output-selected' : ''}"><circle cx="402" cy="${160 - value * 60}" r="20" style="stroke:${cls(value)};stroke-width:${on ? 3 : 1};fill:${col('class-' + value, on ? 0.22 : 0.04)}"/><text x="402" y="${165 - value * 60}">${value}</text></g>`; }).join('')}
            <text class="pc-number" x="402" y="202">ŷ</text>
        </g>
        <g class="pc-node pc-output-selected" aria-label="Ground truth ${v.target}">
            <circle cx="493" cy="130" r="20" style="stroke:${cls(v.target)};stroke-width:2;fill:${col('class-' + v.target, 0.22)}"/><text x="493" y="135">${v.target}</text>
            <text class="pc-number" x="493" y="172">y</text>
        </g>
        ${comparison}
        <text class="pc-number ${revealed ? (v.error ? 'pc-match-wrong' : 'pc-match-correct') : ''}" x="448" y="226">${revealed ? (v.error ? 'Mismatch' : 'Match') : 'Awaiting prediction'}</text>
    </svg>`;
}

export function matrix(v) {
    const revealed = v.inspecting || PHASES.indexOf(v.phase) >= 1, sum = n(v.z), output = revealed ? String(v.predicted) : '?';
    const expr = (inputs, weights, y) => `<g transform="translate(0 ${y})">
        <text x="26" y="52">ŷ =</text><text x="78" y="52">step</text>
        <path d="M111 10 Q96 50 111 90 M407 10 Q422 50 407 90" class="pc-threshold"/>
        <path d="M130 34 H124 V66 H130 M267 34 H273 V66 H267 M306 10 H300 V90 H306 M383 10 H389 V90 H383" class="pc-threshold"/>
        ${inputs.map((value, i) => `<text class="pc-number" x="${148 + i * 49}" y="54">${value}</text>`).join('')}
        <text x="286" y="54">×</text>
        ${weights.map((value, i) => `<text class="pc-number" x="344" y="${27 + i * 27}">${value}</text>`).join('')}
    </g>`;
    return `<svg class="pc-neuron" viewBox="0 0 440 270" role="img" aria-label="Prediction equals step of the input row vector times the weight column vector. Inputs 1, ${n(v.x)}, ${n(v.y)}; weights ${n(v.before[2])}, ${n(v.before[0])}, ${n(v.before[1])}. Weighted sum ${sum}. Prediction ${output}.">
        ${expr(['x₀', 'x₁', 'x₂'], ['w₀', 'w₁', 'w₂'], 0)}
        ${expr(['1', n(v.x), n(v.y)], [n(v.before[2]), n(v.before[0]), n(v.before[1])], 105)}
        <text x="220" y="238">ŷ = step(${sum}) = ${output}</text>
    </svg>`;
}

export function pseudocode(v) {
    const stage = v.inspecting ? -1 : PHASES.indexOf(v.phase);
    const rows = [
        ['For each epoch:', false],
        ['  For each point (x, y):', stage === 0],
        ['    z ← w₀x₀ + w₁x₁ + w₂x₂  (x₀ = 1)', stage === 0],
        ['    ŷ ← 1 if z ≥ 0, else 0', stage === 1],
        ['    if ŷ ≠ y:', stage === 2],
        ['      w ← w + η(y − ŷ)x', stage === 2 && !!v.error],
        ['      w₀ ← w₀ + η(y − ŷ)x₀', stage === 2 && !!v.error],
        ['    redraw boundary and count mistakes', stage === 3],
        ['  stop if this epoch made no mistakes', false],
    ];
    return `<ol class="pc-pseudocode">${rows.map(([line, on]) => `<li class="${on ? 'active' : ''}" ${on ? 'aria-current="step"' : ''}><code>${line}</code></li>`).join('')}</ol>`;
}

/** The numerical working under the walkthrough (rounded; training keeps full precision). */
export function working(v, col, open) {
    const f = (title, body, css = '') => `<section class="perceptron-math-step ${css}"><h4>${title}</h4><div>${body}</div></section>`;
    const x = `<span class="pc-input" style="color:${col('class-' + v.target)}">[${n(v.x)}, ${n(v.y)}]</span>`;
    const [w1, w2, b] = v.before, w = `<span class="pc-weight">[${n(w1)}, ${n(w2)}]</span>`;
    const early = v.phase === 'activation' || v.phase === 'prediction';
    let html = `<details ${open ? 'open' : ''}><summary>Numerical working</summary>`;
    html += f('Inputs and weights', `x = ${x}<br>w = ${w} · b = <span class="pc-weight">${n(b)}</span>`);
    html += f('Activation', `z = w·x + b<br>(${n(w1)} × ${n(v.x)}) + (${n(w2)} × ${n(v.y)}) + ${n(b)} = <strong>${n(v.z)}</strong>`);
    if (v.phase !== 'activation') html += f('Prediction', `z ≥ 0 → 1; otherwise 0<br>ŷ = ${v.predicted} · y = ${v.target}<br><strong>${v.error ? (v.inspecting || early ? 'Mistake: update needed' : v.animating ? 'Applying correction…' : 'Correction applied') : 'Correct: weights stay unchanged'}</strong>`);
    if (v.inspecting || v.phase === 'update' || v.phase === 'redraw') html += f(v.inspecting ? 'Proposed correction' : 'Learning update', `η = ${fmt(v.lr, 3)} · (y − ŷ) = ${v.error}<br>Δw = η(y − ŷ)x = ${fmt(v.lr, 3)} × ${v.error} × ${x}<br>Δw = [${n(v.delta[0])}, ${n(v.delta[1])}]<br>Δb = ${fmt(v.lr, 3)} × ${v.error} = ${n(v.delta[2])}<br>w′ = [${n(w1 + v.delta[0])}, ${n(w2 + v.delta[1])}]<br>b′ = ${n(b + v.delta[2])}`, 'pc-update');
    return html + '</details><p class="note">Values are rounded; training uses full precision.</p>';
}

/** Mistakes per completed epoch, as an SVG line, and its caption. */
export function history(done, epochs) {
    if (!done.length) return { svg: '', caption: 'Complete an epoch to see its mistake count.' };
    const max = Math.max(1, ...done.map(e => e.mistakes)), x = e => 40 + (e - 1) * 500 / Math.max(1, epochs - 1), y = m => 115 - m / max * 90;
    const svg = `<path d="M40 20 V115 H540" fill="none" stroke="currentColor"/><text x="5" y="25">${max}</text><text x="20" y="118">0</text><text x="40" y="140">1</text><text x="475" y="140">Epoch ${epochs}</text>`
        + `<polyline points="${done.map(e => `${x(e.epoch)},${y(e.mistakes)}`).join(' ')}" class="pc-history-line"/>`
        + done.map(e => `<circle cx="${x(e.epoch)}" cy="${y(e.mistakes)}" r="3" class="pc-history-dot"><title>Epoch ${e.epoch}: ${e.mistakes} mistakes</title></circle>`).join('');
    const last = done[done.length - 1];
    const tail = last.mistakes === 0 ? ' Converged: a full pass without an update.' : last.epoch === epochs ? ' Epoch limit reached; convergence was not established.' : '';
    return { svg, caption: `Epoch ${last.epoch}: ${last.mistakes} training mistakes.${tail} Counts include mistakes made while weights were changing.` };
}
