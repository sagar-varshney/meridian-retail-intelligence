import type {SupabaseClient} from '@supabase/supabase-js';
import type {Request, Response} from 'express';
import type {PurchaseOrder} from '../lib/purchase-orders';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
};
const boundedText = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit && !/[\r\n\t]/.test(value);
const units = (value: unknown, maximum: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum;

const selection = `id,supplier,sample,snapshotDate:snapshot_date,expectedOn:expected_on,placedOn:placed_on,
 lines:meridian_purchase_lines(sku,product,quantity,packSize:pack_size),
 receipts:meridian_purchase_receipts(id,sku,units,receivedOn:received_on)`;

export async function servePurchaseOrders(
  db: SupabaseClient, workspaceId: string, manager: boolean, req: Request, res: Response, parts: string[],
) {
  const [, orderId, command] = parts;
  const orders = () => db.from('meridian_purchase_orders').select(selection).eq('workspace_id', workspaceId);
  if (req.method === 'GET' && parts.length === 1) {
    const output: PurchaseOrder[] = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const result = await orders().order('created_at', {ascending: false}).order('id').range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      output.push(...result.data);
      if (result.data.length < pageSize) break;
    }
    res.json(output);
    return;
  }

  if (req.method !== 'POST' || parts.length > 3) {
    res.status(404).json({error: 'Purchase order endpoint not found.'});
    return;
  }
  if (!manager) {
    res.status(403).json({error: 'Only workspace managers can change purchase orders.'});
    return;
  }
  const body = req.body ?? {};
  const id = parts.length === 1 ? body.id : orderId;
  const operation = parts.length === 1 ? 'draft' : command;
  let valid = typeof id === 'string' && uuid.test(id);
  if (operation === 'draft') {
    valid &&= parts.length === 1
      && boundedText(body.supplier, 120) && date(body.snapshotDate) && date(body.expectedOn)
      && body.expectedOn >= body.snapshotDate && typeof body.sample === 'boolean'
      && Array.isArray(body.lines) && body.lines.length >= 1 && body.lines.length <= 100
      && body.lines.every((line: {sku?: unknown; product?: unknown; quantity?: unknown; packSize?: unknown}) =>
        line && boundedText(line.sku, 80) && boundedText(line.product, 120)
        && units(line.packSize, 1_000_000) && units(line.quantity, 100_000_000) && line.quantity % line.packSize === 0)
      && new Set(body.lines.map((line: {sku: string}) => line.sku.trim())).size === body.lines.length;
  } else if (operation === 'place') {
    valid &&= parts.length === 3 && date(body.placedOn);
  } else if (operation === 'receipt') {
    valid &&= parts.length === 3 && typeof body.id === 'string' && uuid.test(body.id) && boundedText(body.sku, 80)
      && date(body.receivedOn) && units(body.units, 100_000_000);
  } else {
    valid = false;
  }
  if (!valid) {
    res.status(400).json({error: 'Check the supplier, dates, and order quantities before saving.'});
    return;
  }

  const result = await db.rpc('meridian_write_purchase_order', {wid: workspaceId, oid: id, operation, payload: body});
  if (result.error?.code === 'P0001') {
    res.status(409).json({error: result.error.message});
    return;
  }
  if (result.error) throw result.error;
  const saved = await orders().eq('id', id).single();
  if (saved.error) throw saved.error;
  res.json(saved.data satisfies PurchaseOrder);
}
