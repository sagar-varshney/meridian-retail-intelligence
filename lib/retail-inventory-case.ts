import {backtestInventory} from './inventory-backtest.ts';
import {buildReorderPlan, costTunedPolicies} from './reorder.ts';

export const retailCaseLeadTimes = [3, 7, 14] as const;
export const retailTuningCosts = {annualRatePercent: 20, costPerOrderLine: 5} as const;
type CaseMetrics = {stockouts: number; unfilled: number; averageInventory: number; averageValue: number; orders: number};
export type TuningEvidence = {
  holdoutFrom: string;
  holdoutTo: string;
  holdoutDays: number;
  selectionWindows: number;
  candidatesPerLeadTime: number;
  costs: typeof retailTuningCosts;
  results: {
    leadDays: number;
    holdout: {store: string; skus: number; baseline: CaseMetrics; previous: CaseMetrics; tuned: CaseMetrics}[];
    original: {baseline: CaseMetrics; previous: CaseMetrics; tuned: CaseMetrics};
  }[];
};

export type RetailCaseMetadata = {
  store: string;
  candidateSkus: number;
  scoredSkus: number;
  replayUnits: number;
  replaySkuDays: number;
  observedStockSkuDays: number;
  observedAtOrBelowZero: number;
  unitCosts: Record<string, number>;
};

type InventoryCostInputs = {averageValue: number; orders: number};

export function compareInventoryCosts(
  baseline: InventoryCostInputs,
  tuned: InventoryCostInputs,
  days: number,
  annualRatePercent: number,
  costPerOrderLine: number,
) {
  const carryFactor = annualRatePercent / 100 * days / 365;
  const costs = ({averageValue, orders}: InventoryCostInputs) => {
    const carrying = averageValue * carryFactor;
    const ordering = orders * costPerOrderLine;
    return {carrying, ordering, total: carrying + ordering};
  };
  const carryingSavings = (baseline.averageValue - tuned.averageValue) * carryFactor;
  const additionalOrders = tuned.orders - baseline.orders;

  return {
    baseline: costs(baseline),
    tuned: costs(tuned),
    savings: carryingSavings - additionalOrders * costPerOrderLine,
    breakEvenOrderCost: additionalOrders > 0 && carryingSavings >= 0 ? carryingSavings / additionalOrders : null,
  };
}

export function runRetailInventoryCase(sales: string, inventory: string, replay: string, metadata: RetailCaseMetadata) {
  const plan = buildReorderPlan(sales, inventory);
  return retailCaseLeadTimes.map(leadDays => {
    const adjustedPlan = {...plan, rows: plan.rows.map(row => row.status === 'needs-data' ? row : {...row, leadDays})};
    const {rows, meridian, baseline, days, from, to} = backtestInventory(adjustedPlan, sales, replay, () => costTunedPolicies[leadDays]);
    if (rows.length !== metadata.scoredSkus || rows.length * days !== metadata.replaySkuDays) {
      throw new Error('The retail case files have incomplete coverage.');
    }
    let meridianValue = 0;
    let baselineValue = 0;
    for (const row of rows) {
      const unitCost = metadata.unitCosts[row.sku];
      if (!Number.isFinite(unitCost) || unitCost <= 0) throw new Error(`Missing published unit cost for ${row.sku}.`);
      meridianValue += row.meridian.averageInventory * unitCost;
      baselineValue += row.baseline.averageInventory * unitCost;
    }
    return {leadDays, days, from, to, meridian, baseline, meridianValue, baselineValue};
  });
}
