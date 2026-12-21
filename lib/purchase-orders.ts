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
