const { test } = require('node:test');
const assert = require('node:assert/strict');

const model = () => import('../static/js/expert-model.js');
const last = r => r.steps[r.steps.length - 1];
const TIGER = { has_hair: true, eats_meat: true, has_tawny_color: true, has_black_stripes: true };

test('the rule bases: every condition and conclusion is a listed fact; goals are derived', async () => {
    const { KBS, cond, isDerived } = await model();
    for (const [kb, K] of Object.entries(KBS)) {
        const ids = new Set(K.facts.map(f => f[0]));
        for (const r of K.rules) { r[2].forEach(c => assert.ok(ids.has(cond(c).fact), `${kb} ${r[0]}`)); assert.ok(ids.has(r[3])); }
        K.goals.forEach(g => assert.ok(isDerived(kb, g), g));
    }
});

test('forward chaining: hair, meat, tawny and stripes give a tiger, through mammal and carnivore', async () => {
    const { run } = await model();
    const r = run('animal', TIGER, 'forward');
    assert.deepEqual(last(r).found, ['tiger']);
    assert.deepEqual(r.why, { mammal: 'R1', carnivore: 'R5', tiger: 'R10' });
    assert.deepEqual(last(r).fired, ['R1', 'R5', 'R10']);
    assert.ok(r.steps.some(s => s.type === 'pass' && s.k === 2));            // R5 fires in pass 1; a second pass finds nothing new
    const noTawny = run('animal', { ...TIGER, has_tawny_color: undefined }, 'forward');
    assert.deepEqual(last(noTawny).found, []);                                // the old Try-it recipe left tawny out
});

test('a negated condition needs the fact set to False', async () => {
    const { run } = await model();
    const base = { has_feathers: true, has_long_neck: true, has_long_legs: true };
    assert.deepEqual(last(run('animal', base, 'forward')).found, []);
    assert.deepEqual(last(run('animal', { ...base, can_fly: false }, 'forward')).found, ['ostrich']);
    assert.deepEqual(last(run('medical', { sneezing: true, runny_nose: true, fever: false }, 'forward')).found, ['allergy']);
});

test('backward chaining: proves through subgoals; with nothing known it names what it needed', async () => {
    const { run } = await model();
    const r = run('animal', TIGER, 'backward', 'tiger');
    assert.equal(last(r).type, 'proved');
    assert.deepEqual(r.steps.filter(s => s.type === 'rule-ok').map(s => s.rule), ['R1', 'R5', 'R10']);
    const mid = r.steps.find(s => s.type === 'try-rule' && s.rule === 'R1');
    assert.deepEqual(mid.stack, ['tiger', 'carnivore', 'mammal']);
    const e = run('animal', {}, 'backward', 'tiger');
    assert.deepEqual([last(e).type, last(e).asked], ['failed', ['has_hair', 'gives_milk']]);
    assert.equal(last(run('troubleshoot', { power_on: true, screen_on: false, fan_running: true }, 'backward', 'display_issue')).type, 'proved');
});

test('cycleFact and normalizeState', async () => {
    const { cycleFact, normalizeState, STATE_DEFAULTS, goalOf } = await model();
    assert.deepEqual(cycleFact({}, 'fever'), { fever: true });
    assert.deepEqual(cycleFact({ fever: true }, 'fever'), { fever: false });
    assert.deepEqual(cycleFact({ fever: false }, 'fever'), {});
    const n = s => normalizeState({ ...STATE_DEFAULTS, ...s });
    assert.deepEqual(n({ kb: 'medical', facts: { fever: 'true', cough: 0, flu: true, nope: true }, goal: 'fever' }).facts, { fever: true, cough: false });
    assert.equal(n({ kb: 'medical', goal: 'fever' }).goal, null);              // an observable is not a goal
    assert.equal(goalOf(n({ kb: 'medical' })), 'cold');
    assert.equal(n({ goal: 'mammal' }).goal, 'mammal');                        // any derived fact can be proved
    assert.deepEqual([n({ mode: 'sideways' }).mode, n({ kb: 'x' }).kb, n({ step: null }).step], ['forward', 'animal', null]);
});
