import {useEffect, useState, type FormEvent} from 'react';
import {ArrowRight, CheckCircle2, ChevronDown, PackageCheck, PackagePlus, RefreshCw} from 'lucide-react';
import {deliveryDate, purchaseOrderStatus, receivedUnits, sortPurchaseOrders, storeDate, type PurchaseDraft, type PurchaseLine, type PurchaseOrder, type PurchaseReceipt} from '@/lib/purchase-orders';
import {num} from '@/lib/retail';
import {Badge, Dialog} from './ui';

const orderFilters = [{value: 'all', label: 'All orders'}, {value: 'due', label: 'Awaiting delivery'}, {value: 'sample', label: 'Sample orders'}] as const;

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

  return <Dialog title="Draft purchase order" subtitle={sample ? 'Sample order' : `Inventory snapshot ${snapshotDate}`} onClose={() => {if (!busy) close();}} className="inventory-dialog">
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
  changed: (order: PurchaseOrder, receipt?: {sku: string; units: number}) => void;
}) {
  const [receiptId] = useState(() => crypto.randomUUID());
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
  const received = selected ? receivedUnits(order, sku) : 0;
  const remaining = selected ? selected.quantity - received : 0;
  const parsedQuantity = Number(quantity);
  const validQuantity = Number.isInteger(parsedQuantity) && parsedQuantity > 0 && parsedQuantity <= remaining;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (line && (!selected || !validQuantity)) throw new Error(`Enter 1 to ${num(remaining)} units for this product.`);
      const saved = line
        ? await api.receive(order.id, {id: receiptId, sku, units: parsedQuantity, receivedOn: date})
        : await api.place(order.id, date);
      changed(saved, line ? {sku, units: parsedQuantity} : undefined);
      close();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={line ? 'Record receipt' : 'Mark as ordered'} subtitle={order.sample ? `${order.supplier} · Sample order` : order.supplier}
    onClose={() => {if (!busy) close();}} className={line ? 'inventory-dialog receipt-dialog' : 'inventory-dialog'}>
    <form className="form" onSubmit={submit} aria-busy={busy}>
      <fieldset className="purchase-fields" disabled={busy}>
        {line && <>
          <label>Product<select value={sku} onChange={event => {setSku(event.target.value);setQuantity('');setError('');}}>
            {receivable.map(item => <option key={item.sku} value={item.sku}>{item.product} · {item.sku}</option>)}
          </select></label>
          <dl className="inventory-metrics receipt-metrics">
            <div><dt>Ordered</dt><dd>{num(selected?.quantity ?? 0)}</dd></div>
            <div><dt>Received</dt><dd>{num(received)}</dd></div>
            <div><dt>Still due</dt><dd>{num(remaining)}</dd></div>
          </dl>
          <div className="receipt-quantity">
            <label>Units received<input type="number" inputMode="numeric" required min={1} max={remaining} step={1}
              aria-describedby="receipt-quantity-help" value={quantity} onChange={event => {setQuantity(event.target.value);setError('');}}/></label>
            <button type="button" className="button" disabled={!remaining} onClick={() => {setQuantity(String(remaining));setError('');}}>Receive all</button>
          </div>
          <p id="receipt-quantity-help" className="receipt-preview" aria-live="polite">{validQuantity
            ? (remaining === parsedQuantity ? 'This completes the delivery for this product.' : `${num(remaining - parsedQuantity)} units will still be due for this product.`)
            : `Enter the quantity that arrived, up to ${num(remaining)} units.`}</p>
        </>}
        <label>{line ? 'Receipt date' : 'Order date'}<input type="date" min={line ? placement : order.snapshotDate}
          max={latestDate} required value={date} onChange={event => setDate(event.target.value)}/></label>
      </fieldset>
      {!line && <p>Confirm after you place the order with the supplier.</p>}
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
  const [filter, setFilter] = useState<(typeof orderFilters)[number]['value']>('all');
  const [receiptNotice, setReceiptNotice] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<string | null>();
  const sorted = sortPurchaseOrders(orders, storeDate());
  const visible = sorted.filter(({order, unitsDue}) => filter === 'all' || (filter === 'sample' ? order.sample : !order.sample && unitsDue > 0));
  function updateOrder(order: PurchaseOrder, receipt?: {sku: string; units: number}) {
    changed(order);
    if (!receipt) return;
    const product = order.lines.find(line => line.sku === receipt.sku);
    if (!product) return;
    const remaining = product.quantity - receivedUnits(order, product.sku);
    setReceiptNotice(`Recorded ${num(receipt.units)} units of ${product.product}. ${remaining ? `${num(remaining)} still due.` : 'All units received for this product.'}`);
  }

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

  return <section className="panel reorder-panel orders-panel" aria-labelledby="purchase-orders">
    <div className="panel-heading">
      <div><h2 id="purchase-orders">Orders by supplier</h2><p>Check deliveries and record what arrived.</p></div>
      <button className="button" disabled={loading} onClick={reload}><RefreshCw size={16}/>{loading ? 'Refreshing…' : 'Refresh orders'}</button>
    </div>
    <div className="purchase-list">
      <div className="purchase-toolbar">
        <div className="inventory-filters" role="group" aria-label="Filter purchase orders">
          {orderFilters.map(({value, label}) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        <span>{num(visible.length)} {visible.length === 1 ? 'order' : 'orders'}</span>
      </div>
      {receiptNotice && <div className="receipt-success" role="status"><CheckCircle2 size={18} aria-hidden="true"/>{receiptNotice}</div>}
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
        const canReceive = api.manager && Boolean(order.placedOn) && unitsDue > 0;
        const number = order.id.slice(0, 8);
        function openReceipt(line: PurchaseLine | 'choose') {
          setSelectedOrder(order.id);
          setReceiptNotice('');
          setUpdate({orderId: order.id, line});
        }
        return <article className="purchase-order" key={order.id}>
          <div className="purchase-order-heading">
            <button className="purchase-order-toggle" aria-expanded={expanded} aria-controls={`purchase-order-${order.id}`}
              onClick={() => setSelectedOrder(expanded ? null : order.id)}>
              <ChevronDown size={18} aria-hidden="true"/>
              <span><strong>{order.supplier}</strong><small>#{number} · Due {deliveryDate(order.expectedOn)}</small></span>
            </button>
            <div className="purchase-status">
              <div className="purchase-badges">
                {order.sample && <Badge>Sample</Badge>}
                <Badge tone={status === 'Received' ? 'green' : status === 'Draft' ? 'neutral' : 'blue'}>{status}</Badge>
                {attention === 'overdue' && <Badge tone="rose">Overdue</Badge>}
              </div>
              {unitsDue > 0 && <strong>{num(unitsDue)} still due</strong>}
            </div>
            {api.manager && !order.placedOn && <button className="button" disabled={loading}
              onClick={() => {setSelectedOrder(order.id);setReceiptNotice('');setUpdate({orderId: order.id});}}>Mark as ordered</button>}
            {canReceive && <button className="button primary" disabled={loading}
              aria-label={`Record receipt for ${order.supplier}, order ${number}`} onClick={() => openReceipt('choose')}><PackageCheck size={17}/>Record receipt</button>}
          </div>
          <div id={`purchase-order-${order.id}`} className="purchase-order-detail" hidden={!expanded}>
            {order.placedOn && <div className="purchase-actions">
              <span>Ordered {deliveryDate(order.placedOn)}</span>
              {order.sample && <button className="text-button" disabled={loading} onClick={() => replanSample(order)}>
                Replan with this sample order <ArrowRight size={15}/>
              </button>}
            </div>}
            <ul className="purchase-lines" aria-label={`Order ${number} lines`}>
              {order.lines.map(line => {
                const delivered = receivedUnits(order, line.sku);
                const remaining = line.quantity - delivered;
                const receipts = order.receipts.filter(receipt => receipt.sku === line.sku).sort((a, b) => a.receivedOn.localeCompare(b.receivedOn));
                return <li className="purchase-line" key={line.sku}>
                  <div className="purchase-product"><h3>{line.product}</h3><small>{line.sku}</small></div>
                  <dl className="inventory-metrics">
                    <div><dt>Ordered</dt><dd>{num(line.quantity)}</dd></div>
                    <div><dt>Received</dt><dd>{num(delivered)}</dd></div>
                    <div><dt>Still due</dt><dd>{order.placedOn ? num(remaining) : '—'}</dd></div>
                  </dl>
                  {canReceive && remaining > 0 && <button className="text-button" disabled={loading}
                    onClick={() => openReceipt(line)} aria-label={`Record receipt for ${line.sku}`}>Add receipt</button>}
                  {receipts.length > 0 && <details className="purchase-receipts">
                    <summary>{num(receipts.length)} {receipts.length === 1 ? 'receipt' : 'receipts'}</summary>
                    <ul>{receipts.map(receipt => <li key={receipt.id}>{deliveryDate(receipt.receivedOn)} · {num(receipt.units)} units</li>)}</ul>
                  </details>}
                </li>;
              })}
            </ul>
          </div>
        </article>;
      })}
    </div>
    {update && pendingOrder && <OrderUpdate key={pendingOrder.id} order={pendingOrder} line={update.line} api={api} changed={updateOrder} close={() => setUpdate(null)}/>}
  </section>;
}
