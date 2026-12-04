/**
 * Expert systems: the model behind static/js/expert.js. No DOM. Three rule bases (the old page's, unchanged), forward
 * and backward chaining recorded step by step, so a link or a mirror lands on the same step.
 *
 * A rule: [id, name, conditions, conclusion]. A condition is a fact id that must be true, or '!id' for one that must be
 * false. Nothing is assumed false: a '!' condition needs the fact set to False (no closed world), as in the old page.
 */

export const KBS = {
    animal: {
        label: 'Animal Identification',
        facts: [
            // observable
            ['has_hair', 'Hair'], ['gives_milk', 'Milk'], ['has_feathers', 'Feathers'], ['can_fly', 'Flies'],
            ['lays_eggs', 'Eggs'], ['eats_meat', 'Meat'], ['has_pointed_teeth', 'Teeth'], ['has_claws', 'Claws'],
            ['has_forward_eyes', 'Fwd Eyes'], ['has_hooves', 'Hooves'], ['chews_cud', 'Cud'],
            ['has_long_neck', 'Long Neck'], ['has_long_legs', 'Long Legs'], ['has_dark_spots', 'Spots'],
            ['has_black_stripes', 'Stripes'], ['has_tawny_color', 'Tawny'], ['swims', 'Swims'],
            ['is_black_white', 'B&W'],
            // derived
            ['mammal', 'Mammal'], ['bird', 'Bird'], ['carnivore', 'Carnivore'], ['ungulate', 'Ungulate'],
            ['cheetah', 'Cheetah'], ['tiger', 'Tiger'], ['giraffe', 'Giraffe'], ['zebra', 'Zebra'],
            ['ostrich', 'Ostrich'], ['penguin', 'Penguin'], ['albatross', 'Albatross'],
        ],
        rules: [
            ['R1', 'Mammal (hair)', ['has_hair'], 'mammal'],
            ['R2', 'Mammal (milk)', ['gives_milk'], 'mammal'],
            ['R3', 'Bird (feathers)', ['has_feathers'], 'bird'],
            ['R4', 'Bird (flies+eggs)', ['can_fly', 'lays_eggs'], 'bird'],
            ['R5', 'Carnivore (meat)', ['mammal', 'eats_meat'], 'carnivore'],
            ['R6', 'Carnivore (teeth)', ['mammal', 'has_pointed_teeth', 'has_claws', 'has_forward_eyes'], 'carnivore'],
            ['R7', 'Ungulate (hooves)', ['mammal', 'has_hooves'], 'ungulate'],
            ['R8', 'Ungulate (cud)', ['mammal', 'chews_cud'], 'ungulate'],
            ['R9', 'Cheetah', ['carnivore', 'has_tawny_color', 'has_dark_spots'], 'cheetah'],
            ['R10', 'Tiger', ['carnivore', 'has_tawny_color', 'has_black_stripes'], 'tiger'],
            ['R11', 'Giraffe', ['ungulate', 'has_long_neck', 'has_long_legs', 'has_dark_spots'], 'giraffe'],
            ['R12', 'Zebra', ['ungulate', 'has_black_stripes'], 'zebra'],
            ['R13', 'Ostrich', ['bird', 'has_long_neck', 'has_long_legs', '!can_fly'], 'ostrich'],
            ['R14', 'Penguin', ['bird', 'swims', '!can_fly', 'is_black_white'], 'penguin'],
            ['R15', 'Albatross', ['bird', 'can_fly'], 'albatross'],
        ],
        goals: ['cheetah', 'tiger', 'giraffe', 'zebra', 'ostrich', 'penguin', 'albatross'],
    },
    medical: {
        label: 'Medical Diagnosis',
        facts: [
            // observable
            ['fever', 'Fever'], ['cough', 'Cough'], ['runny_nose', 'Runny Nose'], ['body_aches', 'Body Aches'],
            ['sore_throat', 'Sore Throat'], ['fatigue', 'Fatigue'], ['sneezing', 'Sneezing'], ['chills', 'Chills'],
            ['chest_pain', 'Chest Pain'], ['loss_taste', 'No Taste'],
            // derived
            ['cold', 'Cold'], ['flu', 'Flu'], ['allergy', 'Allergy'], ['covid', 'COVID-19'],
            ['bronchitis', 'Bronchitis'],
        ],
        rules: [
            ['R1', 'Common Cold', ['runny_nose', 'sore_throat', 'sneezing'], 'cold'],
            ['R2', 'Influenza', ['fever', 'body_aches', 'fatigue', 'chills'], 'flu'],
            ['R3', 'Allergies', ['sneezing', 'runny_nose', '!fever'], 'allergy'],
            ['R4', 'COVID-19', ['fever', 'cough', 'loss_taste'], 'covid'],
            ['R5', 'Bronchitis', ['cough', 'chest_pain', 'fatigue'], 'bronchitis'],
        ],
        goals: ['cold', 'flu', 'allergy', 'covid', 'bronchitis'],
    },
    troubleshoot: {
        label: 'Computer Troubleshooting',
        facts: [
            // observable
            ['power_on', 'Power On'], ['screen_on', 'Screen On'], ['beeps', 'Beeps'], ['fan_running', 'Fan'],
            ['os_loads', 'OS Loads'], ['overheating', 'Hot'], ['random_shutdowns', 'Shutdowns'],
            ['blue_screen', 'BSOD'], ['clicking_sound', 'Clicking'], ['slow_performance', 'Slow'],
            // derived
            ['power_issue', 'PSU Issue'], ['display_issue', 'Display Issue'], ['memory_issue', 'RAM Issue'],
            ['os_issue', 'OS Issue'], ['cooling_issue', 'Cooling Issue'], ['hard_drive_issue', 'HDD Issue'],
        ],
        rules: [
            ['R1', 'Power Supply', ['!power_on'], 'power_issue'],
            ['R2', 'Display', ['power_on', '!screen_on', 'fan_running'], 'display_issue'],
            ['R3', 'Memory (beeps)', ['power_on', 'beeps', '!screen_on'], 'memory_issue'],
            ['R4', 'OS Problem', ['power_on', 'screen_on', '!os_loads'], 'os_issue'],
            ['R5', 'Cooling', ['overheating', 'random_shutdowns'], 'cooling_issue'],
            ['R6', 'Hard Drive', ['clicking_sound', 'slow_performance'], 'hard_drive_issue'],
            ['R7', 'Memory (BSOD)', ['blue_screen', 'random_shutdowns'], 'memory_issue'],
        ],
        goals: ['power_issue', 'display_issue', 'memory_issue', 'os_issue', 'cooling_issue', 'hard_drive_issue'],
    },
};

export const factOf = (kb, id) => { const f = KBS[kb].facts.find(x => x[0] === id); return f ? { id: f[0], label: f[1], derived: isDerived(kb, id) } : null; };
export const isDerived = (kb, id) => KBS[kb].rules.some(r => r[3] === id);
export const observables = kb => KBS[kb].facts.map(f => f[0]).filter(id => !isDerived(kb, id));
export const derivedFacts = kb => KBS[kb].facts.map(f => f[0]).filter(id => isDerived(kb, id));
export const ruleOf = (kb, id) => KBS[kb].rules.find(r => r[0] === id);
/** A condition as { fact, value }. */
export const cond = c => (c[0] === '!' ? { fact: c.slice(1), value: false } : { fact: c, value: true });

/**
 * Run the inference. A step: { type, wm (fact → true/false, known so far), fired (rule ids), derived (fact ids), asked
 * (observables the proof needed but nobody set), stack (backward: the goals being proved, outermost first) } plus:
 *   forward:  start {n} · pass {k} · check {rule} · fail {rule, cond, reason: unknown | mismatch} · match {rule} ·
 *             fire {rule, fact} · done {found}
 *   backward: goal {fact} · known {fact, value} · rules-for {fact, rules} · try-rule {rule, fact} · need {rule, cond} ·
 *             cond-ok {cond} · cond-proved {cond} · cond-fail {cond, reason: mismatch | unproved | unknown} ·
 *             ask {fact} · rule-ok {rule, fact} · rule-fail {rule, fact} · proved {fact} · failed {fact}
 * `why`: fact → the rule that derived it.
 */
export function run(kb, facts, mode, goal) {
    const K = KBS[kb], wm = { ...facts }, fired = [], derived = [], asked = [], stack = [], steps = [], why = {};
    const push = (type, extra) => steps.push({ type, wm: { ...wm }, fired: fired.slice(), derived: derived.slice(), asked: asked.slice(), stack: stack.slice(), ...extra });

    if (mode === 'forward') {
        push('start', { n: Object.keys(facts).length });
        let changed = true, k = 0;
        while (changed) {
            changed = false;
            if (++k > 1) push('pass', { k });
            for (const r of K.rules) {
                if (fired.includes(r[0])) continue;
                push('check', { rule: r[0] });
                const bad = r[2].map(cond).find(c => wm[c.fact] !== c.value);
                if (bad) { push('fail', { rule: r[0], cond: bad, reason: bad.fact in wm ? 'mismatch' : 'unknown' }); continue; }
                push('match', { rule: r[0] });
                fired.push(r[0]);
                changed = true;
                if (wm[r[3]] !== true) { wm[r[3]] = true; derived.push(r[3]); why[r[3]] = r[0]; }
                push('fire', { rule: r[0], fact: r[3] });
            }
        }
        push('done', { found: K.goals.filter(g => wm[g] === true) });
        return { steps, why };
    }

    // backward: depth first, rules in order, conditions left to right
    function prove(id, visited) {
        if (visited.has(id)) return false;          // a cycle would prove nothing
        visited.add(id);
        stack.push(id);
        const done = ok => { stack.pop(); return ok; };
        if (id in wm) { push('known', { fact: id, value: wm[id] }); return done(wm[id] === true); }
        const rules = K.rules.filter(r => r[3] === id);
        if (!rules.length) {
            if (!asked.includes(id)) asked.push(id);
            push('ask', { fact: id });
            return done(false);
        }
        push('rules-for', { fact: id, rules: rules.map(r => r[0]) });
        for (const r of rules) {
            push('try-rule', { rule: r[0], fact: id });
            let ok = true;
            for (const c of r[2].map(cond)) {
                push('need', { rule: r[0], cond: c });
                if (c.fact in wm) {
                    if (wm[c.fact] === c.value) { push('cond-ok', { rule: r[0], cond: c }); continue; }
                    push('cond-fail', { rule: r[0], cond: c, reason: 'mismatch' }); ok = false; break;
                }
                if (!c.value) { push('cond-fail', { rule: r[0], cond: c, reason: 'unknown' }); ok = false; break; }
                if (prove(c.fact, new Set(visited))) { push('cond-proved', { rule: r[0], cond: c }); continue; }
                push('cond-fail', { rule: r[0], cond: c, reason: 'unproved' }); ok = false; break;
            }
            if (ok) {
                fired.push(r[0]); wm[id] = true; derived.push(id); why[id] = r[0];
                push('rule-ok', { rule: r[0], fact: id });
                return done(true);
            }
            push('rule-fail', { rule: r[0], fact: id });
        }
        return done(false);
    }
    push('goal', { fact: goal });
    const ok = prove(goal, new Set());
    push(ok ? 'proved' : 'failed', { fact: goal });
    return { steps, why };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    kb: 'animal',
    mode: 'forward',     // forward | backward
    facts: {},           // observable fact id → true / false; unset is unknown
    goal: null,          // backward: the fact to prove; null is the rule base's first goal
    step: 0,             // the step shown; null: the finished run
};

/** The old page's URLStateManager params: its rule-base select and its goal select (its add-fact select is dropped). */
export const LEGACY_PARAMS = { kb: 'kb', 'kb-select': 'kb', goal: 'goal', 'goal-select': 'goal' };
export const DROP_PARAMS = ['fact', 'fact-select'];

/** v0 never wrote a ?state=. */
export function migrateState(s) { return s; }

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.kb = KBS[out.kb] ? out.kb : D.kb;
    out.mode = out.mode === 'backward' ? 'backward' : 'forward';
    const obs = observables(out.kb), f = {};
    if (out.facts && typeof out.facts === 'object' && !Array.isArray(out.facts))
        for (const id of obs) { const v = out.facts[id]; if (v === true || v === 'true' || v === 1) f[id] = true; else if (v === false || v === 'false' || v === 0) f[id] = false; }
    out.facts = f;
    out.goal = typeof out.goal === 'string' && isDerived(out.kb, out.goal) ? out.goal : null;
    const t = Number(out.step);
    out.step = out.step === null ? null : out.step === undefined || out.step === '' || typeof out.step === 'boolean' || !Number.isFinite(t) ? D.step : Math.max(0, Math.round(t));
    return out;
}

/** Unknown → True → False → unknown. */
export function cycleFact(facts, id) {
    const f = { ...facts };
    if (!(id in f)) f[id] = true; else if (f[id]) f[id] = false; else delete f[id];
    return f;
}

export const goalOf = s => s.goal || KBS[s.kb].goals[0];

let cache = { key: null, value: null };
export function derive(s) {
    const key = JSON.stringify([s.kb, s.mode, s.facts, s.mode === 'backward' ? goalOf(s) : null]);
    if (cache.key !== key) cache = { key, value: { ...run(s.kb, s.facts, s.mode, goalOf(s)), goal: goalOf(s) } };
    const v = cache.value, n = v.steps.length, t = s.step === null || s.step >= n ? n - 1 : s.step;
    return { ...v, n, t, at: v.steps[t], finished: t === n - 1 };
}
