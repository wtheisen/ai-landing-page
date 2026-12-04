/**
 * Bayesian belief networks: the model behind static/js/bbn.js. No DOM. Three small networks, exact inference by
 * enumeration, and the worked sum for one query P(Q = q | e).
 */

const TF = ['True', 'False'];
/**
 * Each node: id, name, short (for the CPT's column heads), values, parents (in the order of the CPT's row keys) and a
 * CPT: row key (the parents' values joined by ',', '' for a root) → a distribution over the node's values.
 */
export const NETWORKS = {
    alarm: {
        label: 'Alarm Network',
        nodes: [
            { id: 'burglary', name: 'Burglary', short: 'Burg', values: TF, parents: [], cpt: { '': [0.001, 0.999] } },
            { id: 'earthquake', name: 'Earthquake', short: 'Quake', values: TF, parents: [], cpt: { '': [0.002, 0.998] } },
            { id: 'alarm', name: 'Alarm', short: 'Alarm', values: TF, parents: ['burglary', 'earthquake'],
              cpt: { 'True,True': [0.95, 0.05], 'True,False': [0.94, 0.06], 'False,True': [0.29, 0.71], 'False,False': [0.001, 0.999] } },
            { id: 'john', name: 'John Calls', short: 'John', values: TF, parents: ['alarm'], cpt: { True: [0.9, 0.1], False: [0.05, 0.95] } },
            { id: 'mary', name: 'Mary Calls', short: 'Mary', values: TF, parents: ['alarm'], cpt: { True: [0.7, 0.3], False: [0.01, 0.99] } },
        ],
    },
    student: {
        label: 'Student Network',
        nodes: [
            { id: 'difficulty', name: 'Difficulty', short: 'Diff', values: ['Hard', 'Easy'], parents: [], cpt: { '': [0.4, 0.6] } },
            { id: 'intelligence', name: 'Intelligence', short: 'Intel', values: ['High', 'Low'], parents: [], cpt: { '': [0.3, 0.7] } },
            { id: 'grade', name: 'Grade', short: 'Grade', values: ['A', 'B', 'C'], parents: ['difficulty', 'intelligence'],
              cpt: { 'Hard,High': [0.3, 0.4, 0.3], 'Hard,Low': [0.05, 0.25, 0.7], 'Easy,High': [0.9, 0.08, 0.02], 'Easy,Low': [0.5, 0.3, 0.2] } },
            { id: 'sat', name: 'SAT', short: 'SAT', values: ['High', 'Low'], parents: ['intelligence'], cpt: { High: [0.95, 0.05], Low: [0.2, 0.8] } },
            { id: 'letter', name: 'Letter', short: 'Letter', values: ['Strong', 'Weak'], parents: ['grade'], cpt: { A: [0.9, 0.1], B: [0.6, 0.4], C: [0.1, 0.9] } },
        ],
    },
    sprinkler: {
        label: 'Rain/Sprinkler',
        nodes: [
            { id: 'cloudy', name: 'Cloudy', short: 'Cloudy', values: TF, parents: [], cpt: { '': [0.5, 0.5] } },
            { id: 'rain', name: 'Rain', short: 'Rain', values: TF, parents: ['cloudy'], cpt: { True: [0.8, 0.2], False: [0.2, 0.8] } },
            { id: 'sprinkler', name: 'Sprinkler', short: 'Sprink', values: TF, parents: ['cloudy'], cpt: { True: [0.1, 0.9], False: [0.5, 0.5] } },
            { id: 'wet', name: 'Wet Grass', short: 'Wet', values: TF, parents: ['rain', 'sprinkler'],
              cpt: { 'True,True': [0.99, 0.01], 'True,False': [0.9, 0.1], 'False,True': [0.9, 0.1], 'False,False': [0, 1] } },
        ],
    },
};

export const nodeOf = (net, id) => NETWORKS[net].nodes.find(n => n.id === id);
/** Every combination of the parents' values, in the CPT's row order. */
export function rowKeys(net, node) {
    let keys = [[]];
    for (const pid of node.parents) keys = keys.flatMap(k => nodeOf(net, pid).values.map(v => [...k, v]));
    return keys.map(k => k.join(','));
}

// ---- inference ----

/** The network's CPTs with the state's edits laid over them. */
export function cptsOf(s) {
    const out = {};
    for (const n of NETWORKS[s.network].nodes) out[n.id] = { ...n.cpt, ...((s.cpt && s.cpt[n.id]) || {}) };
    return out;
}

/** P(x) for a full assignment (id → value) of the given nodes, as the list of CPT factors it multiplies. */
export function factors(net, cpts, assign, ids) {
    return NETWORKS[net].nodes.filter(n => ids.includes(n.id)).map(n => {
        const key = n.parents.map(p => assign[p]).join(','), p = cpts[n.id][key][n.values.indexOf(assign[n.id])];
        return { id: n.id, value: assign[n.id], given: n.parents.map(q => [q, assign[q]]), p };
    });
}
const product = fs => fs.reduce((a, f) => a * f.p, 1);

/** Every full assignment of `ids` extending `fixed`, in network order. */
function assignments(net, ids, fixed) {
    let out = [{ ...fixed }];
    for (const n of NETWORKS[net].nodes) if (ids.includes(n.id) && !(n.id in fixed)) out = out.flatMap(a => n.values.map(v => ({ ...a, [n.id]: v })));
    return out;
}

/** The node and all its ancestors. */
export function ancestral(net, ids) {
    const out = new Set(), stack = [...ids];
    while (stack.length) { const id = stack.pop(); if (out.has(id)) continue; out.add(id); stack.push(...nodeOf(net, id).parents); }
    return NETWORKS[net].nodes.map(n => n.id).filter(id => out.has(id));
}

/** P(e) and P(X | e) for every node X, by summing the full joint. With no evidence these are the priors. */
export function infer(net, cpts, evidence) {
    const all = NETWORKS[net].nodes.map(n => n.id), fixed = {};
    for (const [id, vi] of Object.entries(evidence)) fixed[id] = nodeOf(net, id).values[vi];
    const marg = Object.fromEntries(NETWORKS[net].nodes.map(n => [n.id, n.values.map(() => 0)]));
    let pe = 0;
    for (const a of assignments(net, all, fixed)) {
        const p = product(factors(net, cpts, a, all));
        pe += p;
        for (const n of NETWORKS[net].nodes) marg[n.id][n.values.indexOf(a[n.id])] += p;
    }
    const post = {};
    for (const [id, m] of Object.entries(marg)) post[id] = pe > 0 ? m.map(x => x / pe) : null;
    return { pe, post };
}

/**
 * The worked sum for P(Q = · | e): only the ancestors of Q and the evidence take part (summing a node with no observed
 * descendant over its values gives 1). For each value of Q, one row per assignment of the hidden ancestors.
 */
export function workedSum(net, cpts, evidence, qid) {
    const fixed = {};
    for (const [id, vi] of Object.entries(evidence)) fixed[id] = nodeOf(net, id).values[vi];
    const ids = ancestral(net, [qid, ...Object.keys(evidence)]), Q = nodeOf(net, qid);
    const hidden = ids.filter(id => id !== qid && !(id in fixed));
    const skipped = NETWORKS[net].nodes.map(n => n.id).filter(id => !ids.includes(id));
    const groups = Q.values.map(q => {
        const rows = assignments(net, ids, { ...fixed, [qid]: q }).map(a => {
            const fs = factors(net, cpts, a, ids);
            return { assign: a, factors: fs, p: product(fs) };
        });
        return { value: q, rows, sum: rows.reduce((t, r) => t + r.p, 0) };
    });
    const pe = groups.reduce((t, g) => t + g.sum, 0);
    return { ids, hidden, skipped, groups, pe, post: groups.map(g => (pe > 0 ? g.sum / pe : null)) };
}

// ---- state ----

export const STATE_VERSION = 1;
export const STATE_DEFAULTS = {
    network: 'alarm',
    evidence: {},      // node id → index of the observed value
    cpt: null,         // edited rows: node id → { row key → distribution }
    query: null,       // [node id, value index]: the posterior whose sum is shown
};

/** The old page's URLStateManager param: its network select. Evidence was never saved. */
export const LEGACY_PARAMS = { network: 'network', 'network-select': 'network' };
export const DROP_PARAMS = [];

/** v0 never wrote a ?state=. */
export function migrateState(s) { return s; }

const r4 = x => Math.round(x * 1e4) / 1e4;
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);

/** One distribution for a CPT row: non-negative, summing to 1, to 4 places. */
export function cleanRow(row, n) {
    if (!Array.isArray(row) || row.length !== n) return null;
    const v = row.map(x => (x !== null && typeof x !== 'boolean' && Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0)), t = v.reduce((a, b) => a + b, 0);
    if (!(t > 0)) return null;
    const out = v.map(x => r4(x / t));
    out[out.length - 1] = r4(1 - out.slice(0, -1).reduce((a, b) => a + b, 0));   // the last takes the rounding
    return out[out.length - 1] < 0 ? null : out;
}

export function normalizeState(s) {
    const D = STATE_DEFAULTS, out = { ...s };
    out.network = NETWORKS[out.network] ? out.network : D.network;
    const nodes = NETWORKS[out.network].nodes, ev = {};
    if (isObj(out.evidence)) for (const n of nodes) {
        const v = out.evidence[n.id];
        if (v !== undefined && v !== null && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < n.values.length) ev[n.id] = Number(v);
    }
    out.evidence = ev;
    let cpt = null;
    if (isObj(out.cpt)) for (const n of nodes) {
        if (!isObj(out.cpt[n.id])) continue;
        for (const key of rowKeys(out.network, n)) {
            const row = cleanRow(out.cpt[n.id][key], n.values.length);
            if (!row || row.every((x, i) => Math.abs(x - n.cpt[key][i]) < 5e-5)) continue;
            ((cpt = cpt || {})[n.id] = cpt[n.id] || {})[key] = row;
        }
    }
    out.cpt = cpt;
    const q = out.query, qn = Array.isArray(q) ? nodes.find(n => n.id === q[0]) : null;
    out.query = qn && Number.isInteger(Number(q[1])) && q[1] >= 0 && q[1] < qn.values.length ? [qn.id, Number(q[1])] : null;
    return out;
}

/** Set one CPT cell to v; the row's other values are rescaled to keep a distribution (shared evenly if they were 0). */
export function setCell(row, i, v) {
    v = Math.max(0, Math.min(1, v));
    const rest = row.reduce((a, x, j) => (j === i ? a : a + x), 0), n = row.length;
    return row.map((x, j) => (j === i ? v : rest > 0 ? x * (1 - v) / rest : (1 - v) / (n - 1))).map(r4);
}

let cache = { key: null, value: null };
export function derive(s) {
    const key = JSON.stringify([s.network, s.evidence, s.cpt, s.query]);
    if (cache.key === key) return cache.value;
    const cpts = cptsOf(s), prior = infer(s.network, cpts, {}), now = infer(s.network, cpts, s.evidence);
    const work = s.query ? workedSum(s.network, cpts, s.evidence, s.query[0]) : null;
    const value = { nodes: NETWORKS[s.network].nodes, cpts, prior: prior.post, post: now.post, pe: now.pe, impossible: now.pe === 0, work,
                    observed: Object.keys(s.evidence).length, edited: !!s.cpt };
    cache = { key, value };
    return value;
}
