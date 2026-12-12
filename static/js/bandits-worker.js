/** Runs testbed lines off the page's thread (a Thompson line is ~1.5 s of normal draws). See bandits.js. */
import { testbed } from './bandits-model.js';

self.onmessage = e => {
    const { key, cfg, opts } = e.data;
    const r = testbed(cfg, opts);
    self.postMessage({ key, reward: r.reward, best: r.best, regret: r.regret, summary: r.summary },
        [r.reward.buffer, r.best.buffer, r.regret.buffer]);
};
