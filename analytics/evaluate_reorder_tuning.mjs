import {readFileSync, writeFileSync} from 'node:fs';
import {simulateInventory} from '../lib/inventory-backtest.ts';
import {baselinePolicy, originalPolicy, tunedPolicies} from '../lib/reorder.ts';
import {retailCaseLeadTimes} from '../lib/retail-inventory-case.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  throw new Error('Usage: node analytics/evaluate_reorder_tuning.mjs <local tuning cases.json> <results.json>');
}
const {development, original, validation, test} = JSON.parse(readFileSync(input, 'utf8'));

function score(caseStudy, leadDays, policy) {
  return caseStudy.rows.reduce((total, [, onHand, cost, history, demand]) => {
    const row = simulateInventory({leadDays, onHand, incoming: 0, packSize: 1}, history, demand, policy);
    total.stockouts += row.stockoutDays;
    total.unfilled += row.lostUnits;
    total.averageInventory += row.averageInventory;
    total.averageValue += row.averageInventory * cost;
    total.orders += row.orders;
    return total;
  }, {stockouts: 0, unfilled: 0, averageInventory: 0, averageValue: 0, orders: 0});
}

const candidates = [];
for (const window of [7, 14, 21, 28]) {
  for (const recentWeight of window === 7 ? [0] : [0, 50, 75]) {
    for (const bufferDays of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]) {
      candidates.push({window, recentWeight, reviewDays: 1, bufferDays});
    }
  }
}
const selection = [...development, ...original, ...validation];
const results = retailCaseLeadTimes.map(leadDays => {
  const reference = selection.map(caseStudy => score(caseStudy, leadDays, baselinePolicy));
  let best = null;
  let lowest = Infinity;
  for (const candidate of candidates) {
    let total = 0;
    for (const [index, caseStudy] of selection.entries()) {
      const result = score(caseStudy, leadDays, candidate);
      if (result.stockouts > reference[index].stockouts || result.unfilled > reference[index].unfilled) {
        total = Infinity;
        break;
      }
      total += result.averageValue * caseStudy.rows[0][4].length;
    }
    if (total < lowest) {
      best = candidate;
      lowest = total;
    }
  }
  if (JSON.stringify(best) !== JSON.stringify(tunedPolicies[leadDays])) {
    throw new Error(`Selected rule for ${leadDays} days differs from the app policy: ${JSON.stringify(best)}`);
  }
  return {
    leadDays,
    policy: best,
    holdout: test.map(caseStudy => ({
      store: caseStudy.store,
      skus: caseStudy.rows.length,
      baseline: score(caseStudy, leadDays, baselinePolicy),
      tuned: score(caseStudy, leadDays, best),
    })),
    original: {
      baseline: score(original[0], leadDays, baselinePolicy),
      previous: score(original[0], leadDays, originalPolicy),
      tuned: score(original[0], leadDays, best),
    },
  };
});

writeFileSync(output, JSON.stringify({
  developmentWindows: development.length,
  selectionWindows: selection.length,
  candidatesPerLeadTime: candidates.length,
  holdoutFrom: '2026-01-31',
  holdoutTo: '2026-04-24',
  holdoutDays: 84,
  results,
}, null, 2) + '\n');
