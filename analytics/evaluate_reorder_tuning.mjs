import {readFileSync, writeFileSync} from 'node:fs';
import {simulateInventory} from '../lib/inventory-backtest.ts';
import {baselinePolicy, costTunedPolicies, tunedPolicies} from '../lib/reorder.ts';
import {compareInventoryCosts, retailCaseLeadTimes, retailTuningCosts} from '../lib/retail-inventory-case.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  throw new Error('Usage: node analytics/evaluate_reorder_tuning.mjs <local tuning cases.json> <results.json>');
}
const {development, original, validation, previousHoldout, costValidation, test} = JSON.parse(readFileSync(input, 'utf8'));
const {annualRatePercent, costPerOrderLine} = retailTuningCosts;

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
for (const reviewDays of [1, 2, 3, 4, 5, 6, 7]) {
  for (const window of [7, 14, 21, 28]) {
    for (const recentWeight of window === 7 ? [0] : [0, 50, 75]) {
      for (const bufferDays of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]) {
        candidates.push({window, recentWeight, reviewDays, bufferDays});
      }
    }
  }
}
const selection = [...development, ...original, ...validation, ...previousHoldout, ...costValidation];
const selectionStores = new Set(selection.map(caseStudy => caseStudy.store));
if (test.some(caseStudy => selectionStores.has(caseStudy.store))) {
  throw new Error('Final test stores must be absent from policy selection.');
}
const results = retailCaseLeadTimes.map(leadDays => {
  const previousPolicy = tunedPolicies[leadDays];
  const reference = selection.map(caseStudy => {
    const baseline = score(caseStudy, leadDays, baselinePolicy);
    const previous = score(caseStudy, leadDays, previousPolicy);
    return {
      baseline,
      previous,
      stockouts: Math.min(baseline.stockouts, previous.stockouts),
      unfilled: Math.min(baseline.unfilled, previous.unfilled),
    };
  });
  let best = previousPolicy;
  let lowest = selection.reduce((total, caseStudy, index) => {
    const {baseline, previous} = reference[index];
    const days = caseStudy.rows[0][4].length;
    return total + compareInventoryCosts(baseline, previous, days, annualRatePercent, costPerOrderLine).tuned.total;
  }, 0);
  for (const candidate of candidates) {
    let total = 0;
    for (const [index, caseStudy] of selection.entries()) {
      const result = score(caseStudy, leadDays, candidate);
      if (result.stockouts > reference[index].stockouts || result.unfilled > reference[index].unfilled) {
        total = Infinity;
        break;
      }
      const days = caseStudy.rows[0][4].length;
      total += compareInventoryCosts(reference[index].baseline, result, days, annualRatePercent, costPerOrderLine).tuned.total;
    }
    if (total < lowest) {
      best = candidate;
      lowest = total;
    }
  }
  if (JSON.stringify(best) !== JSON.stringify(costTunedPolicies[leadDays])) {
    throw new Error(`Selected rule for ${leadDays} days differs from the app candidate: ${JSON.stringify(best)}`);
  }
  return {
    leadDays,
    policy: best,
    holdout: test.map(caseStudy => ({
      store: caseStudy.store,
      skus: caseStudy.rows.length,
      baseline: score(caseStudy, leadDays, baselinePolicy),
      previous: score(caseStudy, leadDays, previousPolicy),
      tuned: score(caseStudy, leadDays, best),
    })),
    original: {
      baseline: score(original[0], leadDays, baselinePolicy),
      previous: score(original[0], leadDays, previousPolicy),
      tuned: score(original[0], leadDays, best),
    },
  };
});

writeFileSync(output, JSON.stringify({
  developmentWindows: development.length,
  selectionWindows: selection.length,
  candidatesPerLeadTime: candidates.length,
  costs: retailTuningCosts,
  holdoutFrom: '2026-01-31',
  holdoutTo: '2026-04-24',
  holdoutDays: 84,
  results,
}, null, 2) + '\n');
