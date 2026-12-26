import {receivedUnits, type AdjustStock, type PurchaseOrder} from './purchase-orders.ts';
import {buildReorderPlan, parseDate} from './reorder.ts';

export type SnapshotFiles = {sales: string; inventory: string};
export type SnapshotInput = SnapshotFiles & {sample: boolean};
export type InventorySnapshotSummary = {id: string; asOf: string; sample: boolean; skuCount: number; createdAt: string};
export type InventorySnapshot = InventorySnapshotSummary & SnapshotFiles;

export function planFromSnapshot(snapshot: InventorySnapshot, orders: PurchaseOrder[], planningDate: string, sampleOrderId?: string) {
  const planningDay = parseDate(planningDate, 'Planning date');
  const countDay = parseDate(snapshot.asOf, 'Stock count date');
  if (planningDay < countDay) throw new Error('Choose a planning date on or after the stock count.');
  if (sampleOrderId && (!snapshot.sample || !orders.some(order => order.id === sampleOrderId && order.sample && order.placedOn))) {
    throw new Error('Choose a placed sample order from this workspace.');
  }

  const bySku = new Map<string, {order: PurchaseOrder; units: number}[]>();
  for (const order of orders) {
    if (!order.placedOn || order.placedOn > planningDate) continue;
    if (snapshot.sample ? !order.sample || order.id !== sampleOrderId : order.sample) continue;
    for (const line of order.lines) {
      const entries = bySku.get(line.sku) ?? [];
      entries.push({order, units: line.quantity});
      bySku.set(line.sku, entries);
    }
  }

  const adjust: AdjustStock = (sku, countDate, dueBy) => {
    const horizon = parseDate(dueBy, 'Lead-time date') + planningDay - countDay;
    let received = 0;
    let incoming = 0;
    for (const {order, units} of bySku.get(sku) ?? []) {
      const delivered = receivedUnits(order, sku, planningDate);
      received += delivered - receivedUnits(order, sku, countDate);
      if (Date.parse(order.expectedOn) <= horizon) incoming += units - delivered;
    }
    return {received, incoming};
  };
  const plan = buildReorderPlan(snapshot.sales, snapshot.inventory, adjust);
  if (plan.asOf !== snapshot.asOf) throw new Error('The saved CSVs do not match the stock count date.');
  return plan;
}
