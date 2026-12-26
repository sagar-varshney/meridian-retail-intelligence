import {createHash} from 'node:crypto';
import {json, type Request, type Response} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {buildReorderPlan, reorderLimits} from '../lib/reorder';
import {storeDate} from '../lib/purchase-orders';
import type {InventorySnapshotSummary} from '../lib/inventory-snapshots';

const snapshotBody = json({limit: '40mb'});
const summary = 'id,asOf:as_of,sample,skuCount:sku_count,createdAt:created_at';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function serveInventorySnapshots(
  db: SupabaseClient, workspaceId: string, userId: string, manager: boolean, req: Request, res: Response, parts: string[],
) {
  res.setHeader('Cache-Control', 'no-store');
  const snapshots = () => db.from('meridian_inventory_snapshots');
  if (req.method === 'GET' && parts.length === 1) {
    const output: InventorySnapshotSummary[] = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const {data, error} = await snapshots().select(summary).eq('workspace_id', workspaceId)
        .order('as_of', {ascending: false}).order('created_at', {ascending: false}).order('id').range(offset, offset + pageSize - 1);
      if (error?.code === 'PGRST205' || error?.code === '42P01') {
        res.status(503).json({error: 'Saved inventory snapshots are not enabled for this deployment yet.'});
        return;
      }
      if (error) throw error;
      output.push(...data);
      if (data.length < pageSize) break;
    }
    res.json(output);
    return;
  }

  if (req.method === 'GET' && parts.length === 2 && uuid.test(parts[1])) {
    const {data, error} = await snapshots().select(summary + ',sales:sales_csv,inventory:inventory_csv')
      .eq('workspace_id', workspaceId).eq('id', parts[1]).maybeSingle();
    if (error) throw error;
    if (data) res.json(data);
    else res.status(404).json({error: 'Saved inventory snapshot not found.'});
    return;
  }

  if (req.method !== 'POST' || parts.length !== 1) {
    res.status(404).json({error: 'Inventory snapshot endpoint not found.'});
    return;
  }
  if (!manager) {
    res.status(403).json({error: 'Only workspace managers can save inventory snapshots.'});
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => snapshotBody(req, res, error => error ? reject(error) : resolve()));
  } catch (cause) {
    const tooLarge = (cause as {status?: number}).status === 413;
    res.status(tooLarge ? 413 : 400).json({error: tooLarge ? 'Each snapshot CSV must fit within 3 MB.' : 'Could not read the snapshot request.'});
    return;
  }

  const {sales, inventory, sample} = req.body ?? {};
  const validCsv = (csv: unknown): csv is string => typeof csv === 'string' && Boolean(csv.trim())
    && Buffer.byteLength(csv) <= reorderLimits.bytes && !csv.includes('\0');
  if (!validCsv(sales) || !validCsv(inventory) || typeof sample !== 'boolean') {
    res.status(400).json({error: 'Provide both CSVs, each up to 3 MB, and choose the snapshot type.'});
    return;
  }
  let plan;
  try {
    plan = buildReorderPlan(sales, inventory);
    if (!sample && plan.asOf > storeDate()) throw new Error('A store stock count cannot be dated in the future.');
  } catch (cause) {
    res.status(400).json({error: (cause as Error).message});
    return;
  }

  const digest = createHash('sha256').update(JSON.stringify([sales, inventory])).digest('hex');
  const saved = await snapshots().upsert({
    workspace_id: workspaceId, as_of: plan.asOf, sample, sku_count: plan.rows.length,
    source_digest: digest, sales_csv: sales, inventory_csv: inventory, created_by: userId,
  }, {onConflict: 'workspace_id,sample,source_digest', ignoreDuplicates: true}).select(summary).maybeSingle();
  if (saved.error) throw saved.error;
  if (saved.data) {
    res.status(201).json(saved.data);
    return;
  }
  const existing = await snapshots().select(summary).eq('workspace_id', workspaceId)
    .eq('sample', sample).eq('source_digest', digest).single();
  if (existing.error) throw existing.error;
  res.json(existing.data);
}
