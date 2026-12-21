import {useState, type FormEvent} from 'react';
import {purchaseOrderStatus, receivedUnits, type PurchaseDraft, type PurchaseLine, type PurchaseOrder, type PurchaseReceipt} from '@/lib/purchase-orders';
import {num} from '@/lib/retail';
import {Badge, Dialog} from './ui';

export type PurchaseOrderApi = {
  list: () => Promise<PurchaseOrder[]>;
  create: (draft: PurchaseDraft) => Promise<PurchaseOrder>;
  place: (orderId: string, placedOn: string) => Promise<PurchaseOrder>;
  receive: (orderId: string, receipt: PurchaseReceipt) => Promise<PurchaseOrder>;
  manager: boolean;
};

function today() {
  const now = new Date();
  return new Date(now.valueOf() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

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
  line?: PurchaseLine;
  close: () => void;
  api: PurchaseOrderApi;
  changed: (order: PurchaseOrder) => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const placement = order.placedOn ?? order.snapshotDate;
  const [date, setDate] = useState(order.sample ? (line && order.expectedOn > placement ? order.expectedOn : placement) : today());
  const latestDate = order.sample ? (line ? undefined : order.expectedOn)
    : line || order.expectedOn > today() ? today() : order.expectedOn;
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remaining = line ? line.quantity - receivedUnits(order, line.sku) : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const saved = line
        ? await api.receive(order.id, {id, sku: line.sku, units: Number(quantity), receivedOn: date})
        : await api.place(order.id, date);
      changed(saved);
      close();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={line ? 'Record receipt' : 'Mark as ordered'} subtitle={line ? line.product + ' · ' + line.sku : order.supplier} onClose={() => {if (!busy) close();}}>
    <form className="form" onSubmit={submit}>
      <fieldset className="purchase-fields" disabled={busy}>
        <label>{line ? 'Receipt date' : 'Order date'}<input type="date" min={line ? placement : order.snapshotDate}
          max={latestDate}
          required value={date} onChange={e => setDate(e.target.value)}/></label>
        {line && <label>Units received<input type="number" required min={1} max={remaining} step={1} value={quantity} onChange={e => setQuantity(e.target.value)}/></label>}
      </fieldset>
      <p>{line ? `${num(remaining)} units outstanding. Enter the quantity that physically arrived.` : 'Confirm after you place the order with the supplier.'}</p>
      {error && <p className="negative" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : line ? 'Save receipt' : 'Confirm order'}</button>
      </div>
    </form>
  </Dialog>;
}

export function PurchaseOrders({api, orders, reload, error, loading, changed, replanSample}: {
  api: PurchaseOrderApi;
  orders: PurchaseOrder[];
  reload: () => void;
  error: string;
  loading: boolean;
  changed: (order: PurchaseOrder) => void;
  replanSample: (order: PurchaseOrder) => void;
}) {
  const [update, setUpdate] = useState<{order: PurchaseOrder; line?: PurchaseLine} | null>(null);
  return <section className="panel reorder-panel" aria-labelledby="purchase-orders">
    <div className="panel-heading">
      <div><h2 id="purchase-orders">Purchase orders</h2><p>Track ordered, received, and outstanding quantities by supplier.</p></div>
      <button className="button" disabled={loading} onClick={reload}>{loading ? 'Refreshing…' : 'Refresh orders'}</button>
    </div>
    <div className="purchase-list">
      {error && <p className="negative" role="alert">{error}</p>}
      {!loading && !error && orders.length === 0 && <p>Review a recommendation to start a purchase order.</p>}
      {orders.map(order => {
        const status = purchaseOrderStatus(order);
        return <details className="purchase-order" key={order.id} open={order.id === orders[0].id ? true : undefined}>
          <summary><strong>{order.supplier}</strong><span>#{order.id.slice(0, 8)} · Due {order.expectedOn}</span>
            {order.sample && <Badge tone="neutral">Sample</Badge>}<Badge tone={status === 'Received' ? 'green' : 'blue'}>{status}</Badge>
          </summary>
          <div className="purchase-actions">
            {order.placedOn && <span>Ordered {order.placedOn}</span>}
            {api.manager && !order.placedOn && <button className="button small-button" disabled={loading} onClick={() => setUpdate({order})}>Mark as ordered</button>}
            {order.sample && order.placedOn && <button className="button small-button" disabled={loading} onClick={() => replanSample(order)}>Replan with this sample order</button>}
          </div>
          <div className="reorder-table-wrap" role="region" aria-label={`Order ${order.id.slice(0,8)} lines`} tabIndex={0}>
            <table className="reorder-table">
              <thead><tr><th scope="col">Product</th><th scope="col">Quantity</th><th scope="col">Received</th><th scope="col">Outstanding</th><th scope="col">Receipts</th></tr></thead>
              <tbody>{order.lines.map(line => {
                const delivered = receivedUnits(order, line.sku);
                const remaining = line.quantity - delivered;
                return <tr key={line.sku}><th scope="row">{line.product}<small>{line.sku}</small></th>
                  <td>{num(line.quantity)}</td><td>{num(delivered)}</td><td>{order.placedOn ? num(remaining) : '—'}</td>
                  <td>{order.receipts.filter(receipt => receipt.sku === line.sku).sort((a, b) => a.receivedOn.localeCompare(b.receivedOn)).map(receipt =>
                    <small key={receipt.id}>{receipt.receivedOn} · {num(receipt.units)} units</small>)}
                    {api.manager && order.placedOn && remaining > 0 && <button className="button small-button" disabled={loading} onClick={() => setUpdate({order, line})} aria-label={`Record receipt for ${line.sku}`}>Record receipt</button>}
                  </td></tr>;
              })}</tbody>
            </table>
          </div>
        </details>;
      })}
    </div>
    {update && <OrderUpdate order={update.order} line={update.line} api={api} changed={changed} close={() => setUpdate(null)}/>}
  </section>;
}
