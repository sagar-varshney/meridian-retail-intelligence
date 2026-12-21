export type PurchaseLine = {
  sku: string;
  product: string;
  quantity: number;
  packSize: number;
};

export type PurchaseOrder = {
  id: string;
  supplier: string;
  snapshotDate: string;
  expectedOn: string;
  placedOn: string | null;
  sample: boolean;
  lines: PurchaseLine[];
  receipts: {id: string; sku: string; units: number; receivedOn: string}[];
};

export type PurchaseDraft = Pick<PurchaseOrder, 'id' | 'supplier' | 'snapshotDate' | 'expectedOn' | 'sample' | 'lines'>;
export type PurchaseReceipt = PurchaseOrder['receipts'][number];
export type StockAdjustment = {received: number; incoming: number};
export type AdjustStock = (sku: string, asOf: string, dueBy: string) => StockAdjustment;

export function receivedUnits(order: PurchaseOrder, sku: string, through?: string) {
  return order.receipts.reduce((units, receipt) =>
    receipt.sku === sku && (!through || receipt.receivedOn <= through) ? units + receipt.units : units, 0);
}

export function purchaseOrderStatus(order: PurchaseOrder) {
  if (!order.placedOn) return 'Draft';
  if (order.lines.every(line => receivedUnits(order, line.sku) === line.quantity)) return 'Received';
  return order.receipts.length ? 'Partially received' : 'Ordered';
}

export function storeDate(now = new Date()) {
  return new Date(now.valueOf() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function deliveryDate(date: string) {
  return new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeZone: 'UTC'}).format(new Date(date));
}

export function purchaseOrderSummary(order: PurchaseOrder, today: string) {
  const unitsDue = order.placedOn ? order.lines.reduce((total, line) =>
    total + Math.max(0, line.quantity - receivedUnits(order, line.sku)), 0) : 0;
  let attention: 'overdue' | 'due-soon' | 'partial' | null = null;
  if (unitsDue && !order.sample) {
    const dueSoon = new Date(Date.parse(today) + 3 * 86_400_000).toISOString().slice(0, 10);
    if (order.expectedOn < today) attention = 'overdue';
    else if (order.expectedOn <= dueSoon) attention = 'due-soon';
    else if (order.receipts.length) attention = 'partial';
  }
  return {unitsDue, attention};
}

export function sortPurchaseOrders(orders: PurchaseOrder[], today: string) {
  const priority = {overdue: 0, 'due-soon': 1, partial: 2};
  return orders.map(order => ({order, ...purchaseOrderSummary(order, today)})).sort((a, b) => {
    const rank = ({attention, order, unitsDue}: typeof a) =>
      attention ? priority[attention] : order.sample ? 6 : unitsDue ? 3 : order.placedOn ? 5 : 4;
    return rank(a) - rank(b) || a.order.expectedOn.localeCompare(b.order.expectedOn);
  });
}

export function purchaseStockAdjustments(orders: PurchaseOrder[], sampleOrderId?: string): AdjustStock {
  const bySku = new Map<string, {order: PurchaseOrder; quantity: number}[]>();
  for (const order of orders) {
    if (!order.placedOn || (sampleOrderId ? !order.sample || order.id !== sampleOrderId : order.sample)) continue;
    for (const line of order.lines) {
      const entries = bySku.get(line.sku) ?? [];
      entries.push({order, quantity: line.quantity});
      bySku.set(line.sku, entries);
    }
  }

  return (sku, asOf, dueBy) => {
    let received = 0;
    let incoming = 0;
    for (const {order, quantity} of bySku.get(sku) ?? []) {
      // The frozen sample simulates receipts against its unchanged starting snapshot.
      if (!sampleOrderId && order.placedOn! > asOf) continue;
      const delivered = receivedUnits(order, sku, sampleOrderId ? undefined : asOf);
      if (sampleOrderId) received += delivered;
      if (order.expectedOn <= dueBy) incoming += quantity - delivered;
    }
    return {received, incoming};
  };
}
