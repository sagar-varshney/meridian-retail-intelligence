import {useEffect, useState, type FormEvent} from 'react';
import {ArrowRight, ChevronDown, PackagePlus, RefreshCw} from 'lucide-react';
import {deliveryDate, purchaseOrderStatus, receivedUnits, sortPurchaseOrders, storeDate, type PurchaseDraft, type PurchaseLine, type PurchaseOrder, type PurchaseReceipt} from '@/lib/purchase-orders';
import {num} from '@/lib/retail';
import {Badge, Dialog} from './ui';

export type PurchaseOrderApi = {
  list: () => Promise<PurchaseOrder[]>;
  create: (draft: PurchaseDraft) => Promise<PurchaseOrder>;
  place: (orderId: string, placedOn: string) => Promise<PurchaseOrder>;
  receive: (orderId: string, receipt: PurchaseReceipt) => Promise<PurchaseOrder>;
  manager: boolean;
};

export function PurchaseOrderDraft({lines, snapshotDate, sample, close, create}: {
  lines: PurchaseLine[];
  snapshotDate: string;
  sample: boolean;
  close: () => void;
  create: (draft: PurchaseDraft) => Promise<void>;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState(sample ? 'Sample supplier' : '');
  const [expectedOn, setExpectedOn] = useState(sample ? '2026-11-01' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await create({id, supplier, snapshotDate, expectedOn, sample, lines});
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Draft purchase order" subtitle={sample ? 'Sample order' : `Inventory snapshot ${snapshotDate}`} onClose={() => {if (!busy) close();}}>
    <form className="form" onSubmit={submit}>
      <fieldset className="purchase-fields" disabled={busy}>
        <label>Supplier<input value={supplier} required maxLength={120} onChange={e => setSupplier(e.target.value)}/></label>
        <label>Expected delivery<input type="date" value={expectedOn} required min={snapshotDate} onChange={e => setExpectedOn(e.target.value)}/></label>
      </fieldset>
      <details className="reorder-format" open={lines.length <= 5}>
        <summary>{lines.length} approved {lines.length === 1 ? 'line' : 'lines'}</summary>
        <ul>{lines.map(line => <li key={line.sku}>{line.product} · {num(line.quantity)} units</li>)}</ul>
      </details>
      {error && <p className="negative" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save purchase order'}</button>
      </div>
    </form>
  </Dialog>;
}

function OrderUpdate({order, line, close, api, changed}: {
  order: PurchaseOrder;
  line?: PurchaseLine | 'choose';
  close: () => void;
  api: PurchaseOrderApi;
  changed: (order: PurchaseOrder) => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const placement = order.placedOn ?? order.snapshotDate;
  const today = storeDate();
  const [date, setDate] = useState(order.sample ? (line && order.expectedOn > placement ? order.expectedOn : placement) : today);
  const latestDate = order.sample ? (line ? undefined : order.expectedOn)
    : line || order.expectedOn > today ? today : order.expectedOn;
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receivable = order.lines.filter(item => item.quantity > receivedUnits(order, item.sku));
  const [sku, setSku] = useState(typeof line === 'object' ? line.sku : receivable[0]?.sku ?? '');
  const selected = receivable.find(item => item.sku === sku);
  const remaining = selected ? selected.quantity - receivedUnits(order, sku) : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (line && !selected) throw new Error('Choose a product that still has units due.');
      const saved = line
        ? await api.receive(order.id, {id, sku, units: Number(quantity), receivedOn: date})
        : await api.place(order.id, date);
      changed(saved);
      close();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={line ? 'Record receipt' : 'Mark as ordered'} subtitle={order.supplier} onClose={() => {if (!busy) close();}}>
    <form className="form" onSubmit={submit}>
      <fieldset className="purchase-fields" disabled={busy}>
        {line && <label>Product<select value={sku} onChange={e => {setSku(e.target.value);setQuantity('');}}>
          {receivable.map(item => <option key={item.sku} value={item.sku}>{item.product} · {item.sku}</option>)}
        </select></label>}
        <label>{line ? 'Receipt date' : 'Order date'}<input type="date" min={line ? placement : order.snapshotDate}
          max={latestDate}
          required value={date} onChange={e => setDate(e.target.value)}/></label>
        {line && <label>Units received<input type="number" required min={1} max={remaining} step={1} value={quantity} onChange={e => setQuantity(e.target.value)}/></label>}
      </fieldset>
      <p>{line ? `${num(remaining)} units still due. Enter the quantity that arrived.` : 'Confirm after you place the order with the supplier.'}</p>
      {error && <p className="negative" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : line ? 'Save receipt' : 'Confirm order'}</button>
      </div>
    </form>
  </Dialog>;
}

export function PurchaseOrders({api, orders, reload, error, loading, changed, replanSample, openPlanner, target, clearTarget}: {
  api: PurchaseOrderApi;
  orders: PurchaseOrder[];
  reload: () => void;
  error: string;
  loading: boolean;
  changed: (order: PurchaseOrder) => void;
  replanSample: (order: PurchaseOrder) => void;
  openPlanner: () => void;
  target: {id: string; receipt: boolean} | null;
  clearTarget: () => void;
}) {
  const [update, setUpdate] = useState<{orderId: string; line?: PurchaseLine | 'choose'} | null>(null);
  const [filter, setFilter] = useState<'all' | 'due' | 'sample'>('all');
  const [selectedOrder, setSelectedOrder] = useState<string | null>();
  const sorted = sortPurchaseOrders(orders, storeDate());
  const visible = sorted.filter(({order, unitsDue}) => filter === 'all' || (filter === 'sample' ? order.sample : !order.sample && unitsDue > 0));
  const pendingOrder = orders.find(order => order.id === update?.orderId);
  const targetOrder = orders.find(order => order.id === target?.id);

  useEffect(() => {
    if (!target || loading) return;
    if (targetOrder) {
      setSelectedOrder(targetOrder.id);
      setFilter(targetOrder.sample ? 'sample' : 'all');
      if (target.receipt && api.manager && targetOrder.placedOn && purchaseOrderStatus(targetOrder) !== 'Received') {
        setUpdate({orderId: targetOrder.id, line: 'choose'});
      }
    }
    clearTarget();
  }, [target, targetOrder, loading, api.manager, clearTarget]);

  return <section className="panel reorder-panel" aria-labelledby="purchase-orders">
    <div className="panel-heading">
      <div><h2 id="purchase-orders">Orders by supplier</h2><p>See what’s due and record what arrived.</p></div>
      <button className="button" disabled={loading} onClick={reload}><RefreshCw size={15}/>{loading ? 'Refreshing…' : 'Refresh orders'}</button>
    </div>
    <div className="purchase-list">
      <div className="purchase-toolbar">
        <label>Show <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="all">All orders</option><option value="due">Awaiting delivery</option><option value="sample">Sample orders</option>
        </select></label>
        <span>{num(visible.length)} {visible.length === 1 ? 'order' : 'orders'}</span>
      </div>
      {error && <p className="negative" role="alert">{error}</p>}
      {loading && orders.length === 0 && <p role="status">Loading purchase orders…</p>}
      {!loading && !error && visible.length === 0 && <div className="purchase-empty">
        <PackagePlus size={24} aria-hidden="true"/>
        <div><strong>{filter === 'all' ? 'No purchase orders yet' : filter === 'due' ? 'No orders awaiting delivery' : 'No sample orders yet'}</strong>
          <p>Review a reorder recommendation to start an order.</p></div>
        <button className="button" onClick={openPlanner}>Open reorder planner <ArrowRight size={15}/></button>
      </div>}
      {visible.map(({order, unitsDue, attention}) => {
        const status = purchaseOrderStatus(order);
        const expanded = order.id === (selectedOrder === undefined ? visible[0]?.order.id : selectedOrder);
        return <article className="purchase-order" key={order.id}>
          <button className="purchase-order-toggle" aria-expanded={expanded} aria-controls={`purchase-order-${order.id}`}
            onClick={() => setSelectedOrder(expanded ? null : order.id)}>
            <ChevronDown size={17} aria-hidden="true"/><strong>{order.supplier}</strong><span>#{order.id.slice(0, 8)} · Due {deliveryDate(order.expectedOn)}</span>
            {order.sample && <Badge tone="neutral">Sample</Badge>}<Badge tone={status === 'Received' ? 'green' : 'blue'}>{status}</Badge>
            {attention === 'overdue' && <Badge tone="rose">Overdue</Badge>}{unitsDue > 0 && <span>{num(unitsDue)} still due</span>}
          </button>
          <div id={`purchase-order-${order.id}`} hidden={!expanded}>
          <div className="purchase-actions">
            {order.placedOn && <span>Ordered {deliveryDate(order.placedOn)}</span>}
            {api.manager && !order.placedOn && <button className="button small-button" disabled={loading} onClick={() => setUpdate({orderId: order.id})}>Mark as ordered</button>}
            {api.manager && order.placedOn && unitsDue > 0 && <button className="button primary small-button" disabled={loading}
              onClick={() => setUpdate({orderId: order.id, line: 'choose'})}>Record receipt</button>}
            {order.sample && order.placedOn && <button className="button small-button" disabled={loading} onClick={() => replanSample(order)}>Replan with this sample order</button>}
          </div>
          <div className="reorder-table-wrap" role="region" aria-label={`Order ${order.id.slice(0,8)} lines`} tabIndex={0}>
            <table className="reorder-table">
              <thead><tr><th scope="col">Product</th><th scope="col">Ordered</th><th scope="col">Received</th><th scope="col">Still due</th><th scope="col">Receipts</th></tr></thead>
              <tbody>{order.lines.map(line => {
                const delivered = receivedUnits(order, line.sku);
                const remaining = line.quantity - delivered;
                return <tr key={line.sku}><th scope="row">{line.product}<small>{line.sku}</small></th>
                  <td>{num(line.quantity)}</td><td>{num(delivered)}</td><td>{order.placedOn ? num(remaining) : '—'}</td>
                  <td>{order.receipts.filter(receipt => receipt.sku === line.sku).sort((a, b) => a.receivedOn.localeCompare(b.receivedOn)).map(receipt =>
                    <small key={receipt.id}>{receipt.receivedOn} · {num(receipt.units)} units</small>)}
                    {api.manager && order.placedOn && remaining > 0 && <button className="text-button" disabled={loading} onClick={() => setUpdate({orderId: order.id, line})} aria-label={`Record receipt for ${line.sku}`}>Add receipt</button>}
                  </td></tr>;
              })}</tbody>
            </table>
          </div>
          </div>
        </article>;
      })}
    </div>
    {update && pendingOrder && <OrderUpdate key={pendingOrder.id} order={pendingOrder} line={update.line} api={api} changed={changed} close={() => setUpdate(null)}/>}
  </section>;
}
