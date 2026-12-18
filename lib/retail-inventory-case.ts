import {backtestInventory} from './inventory-backtest.ts';
import {buildReorderPlan} from './reorder.ts';

export const retailCaseLeadTimes = [3, 7, 14] as const;
type CaseMetrics = {stockouts: number; unfilled: number; averageInventory: number; averageValue: number; orders: number};
export type TuningEvidence = {
  holdoutFrom: string;
  holdoutTo: string;
  holdoutDays: number;
  selectionWindows: number;
  candidatesPerLeadTime: number;
  results: {
    leadDays: number;
    holdout: {store: string; skus: number; baseline: CaseMetrics; tuned: CaseMetrics}[];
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

export function runRetailInventoryCase(sales: string, inventory: string, replay: string, metadata: RetailCaseMetadata) {
  const plan = buildReorderPlan(sales, inventory);
  return retailCaseLeadTimes.map(leadDays => {
    const adjustedPlan = {...plan, rows: plan.rows.map(row => row.status === 'needs-data' ? row : {...row, leadDays})};
    const {rows, meridian, baseline, days, from, to} = backtestInventory(adjustedPlan, sales, replay);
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
