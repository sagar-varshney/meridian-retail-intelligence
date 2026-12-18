import {demandWindowLabel, historyDays, type ReorderPlan, type ReorderRow} from './reorder.ts';

export const reorderDatasetId = 'reorder-planner';
export type ReviewableReorder = Exclude<ReorderRow, {status: 'needs-data'}>;

export function reorderAction(plan: ReorderPlan, row: ReviewableReorder, quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity % row.packSize !== 0) {
    throw new Error('Use a positive order quantity in full packs.');
  }

  const {reviewDays, bufferDays} = row.policy;
  const title = `Reorder ${row.product}`;
  return {
    datasetId: reorderDatasetId,
    title,
    description: `Review and place an order for ${quantity} units of ${row.product} (SKU ${row.sku}), in packs of ${row.packSize}.`,
    evidence: [
      `Inventory snapshot ${plan.asOf}. Sales from ${plan.salesFrom} to ${plan.asOf}: ${row.unitsSold} units over ${historyDays} days.`,
      `Demand estimate: ${demandWindowLabel(row.policy)}, projected at ${row.dailyRate.toFixed(2)} units/day.`,
      `Coverage: ${row.leadDays} lead + ${reviewDays} review + ${bufferDays} buffer = ${row.coverageDays} days. Target stock: ${row.targetUnits} units.`,
      `Stock position: ${row.onHand} on hand + ${row.incoming} incoming = ${row.inventoryPosition}. Shortfall: ${row.shortfall}.`,
      `Suggested: ${row.suggestedUnits} units after pack rounding. Reviewed: ${quantity} units.`,
    ].join(' '),
  };
}
