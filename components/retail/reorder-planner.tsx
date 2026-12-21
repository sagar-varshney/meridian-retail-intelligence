import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {ArrowLeft, Download, FileSpreadsheet, PackagePlus} from 'lucide-react';
import {buildReorderPlan, demandWindowLabel, historyDays, inventoryColumns, orderDraftColumns, reorderLimits, salesColumns, validateReorderInput, type ReorderInput, type ReorderPlan, type ReorderRow} from '@/lib/reorder';
import {downloadCSV, num} from '@/lib/retail';
import {reorderAction, type ReviewableReorder} from '@/lib/reorder-action';
import {purchaseStockAdjustments, type PurchaseDraft, type PurchaseOrder} from '@/lib/purchase-orders';
import {Badge, Dialog, Logo, Pager} from './ui';
import InventoryBacktestPanel from './inventory-backtest';
import RetailInventoryCase from './retail-inventory-case';
import {PurchaseOrderDraft, PurchaseOrders, type PurchaseOrderApi} from './purchase-orders';
import ThemeControl from './theme-control';
import './reorder-planner.css';

const files = {
  sales: {label: 'Daily sales CSV', columns: salesColumns, sample: 'meridian-sample-sales.csv'},
  inventory: {label: 'Inventory CSV', columns: inventoryColumns, sample: 'meridian-sample-inventory.csv'},
};
const fileKinds = ['sales', 'inventory'] as const;
const pageSize = 20;
const sampleSnapshot = '2026-10-28';

type CsvFile = {name: string; content: string};
type EligibleRow = ReviewableReorder;
type OrderReview = {sku: string; quantity: number};
type ReorderBoard = {
  save: (action: ReturnType<typeof reorderAction>, requestId: string) => Promise<void>;
  open: () => void;
};

function sampleUrl(kind: ReorderInput) {
  return '/data/reorder/' + files[kind].sample;
}

async function loadSampleFile(kind: ReorderInput): Promise<CsvFile> {
  const response = await fetch(sampleUrl(kind));
  if (!response.ok) throw new Error('The sample files could not be loaded. Try again or upload the CSVs.');
  return {name: files[kind].sample, content: await response.text()};
}

async function uploadedSample(sales: CsvFile, inventory: CsvFile) {
  if (sales.name !== files.sales.sample || inventory.name !== files.inventory.sample) return false;
  const normalize = (content: string) => content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd();
  try {
    const [sampleSales, sampleInventory] = await Promise.all(fileKinds.map(loadSampleFile));
    return normalize(sales.content) === normalize(sampleSales.content)
      && normalize(inventory.content) === normalize(sampleInventory.content);
  } catch {
    return false;
  }
}

function QuantityReview({row, priorQuantity, save, close}: {
  row: EligibleRow;
  priorQuantity?: number;
  save: (review: OrderReview) => void;
  close: () => void;
}) {
  const [quantity, setQuantity] = useState(String(priorQuantity ?? row.suggestedUnits));
  const [error, setError] = useState('');
  const {reviewDays, bufferDays} = row.policy;
  function submit(event: FormEvent) {
    event.preventDefault();
    const units = Number(quantity);
    if (!quantity.trim() || !Number.isSafeInteger(units) || units < 0 || units % row.packSize !== 0) {
      setError(`Enter zero to skip this SKU or a whole multiple of ${num(row.packSize)}.`);
      return;
    }
    save({sku: row.sku, quantity: units});
  }
  return <Dialog title={row.product} subtitle={row.sku} onClose={close}>
    <dl className="reorder-math">
      <div><dt>Daily sales rate</dt><dd>{demandWindowLabel(row.policy)} · {row.dailyRate.toFixed(2)} units/day</dd></div>
      <div><dt>Coverage period</dt><dd>{row.leadDays} lead + {reviewDays} review + {bufferDays} buffer = {row.coverageDays} days</dd></div>
      <div><dt>Target stock</dt><dd>Daily rate × {row.coverageDays} days, rounded up to {num(row.targetUnits)} units</dd></div>
      <div><dt>Inventory position</dt><dd>{num(row.onHand)} on hand + {num(row.incoming)} incoming = {num(row.inventoryPosition)} units</dd></div>
      <div><dt>Suggested order</dt><dd>{num(row.shortfall)} shortfall rounded up to packs of {num(row.packSize)} = {num(row.suggestedUnits)} units</dd></div>
    </dl>
    <form className="form reorder-review" onSubmit={submit}>
      <label>Order quantity<input type="number" min={0} step={row.packSize} required value={quantity} onChange={event => {
        setQuantity(event.target.value);
        setError('');
      }}/></label>
      <p>Enter units in multiples of {num(row.packSize)}. Use zero to skip this SKU.</p>
      {error && <p className="negative" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" onClick={close}>Cancel</button>
        <button className="button primary">Save review</button>
      </div>
    </form>
  </Dialog>;
}

export default function ReorderPlanner({board, purchasing}: {board?: ReorderBoard; purchasing?: PurchaseOrderApi}) {
  const [uploads, setUploads] = useState<Partial<Record<ReorderInput, CsvFile>>>({});
  const [fileErrors, setFileErrors] = useState<Partial<Record<ReorderInput, string>>>({});
  const [plan, setPlan] = useState<ReorderPlan | null>(null);
  const [planVersion, setPlanVersion] = useState(0);
  const [reviews, setReviews] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<EligibleRow | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [boardError, setBoardError] = useState('');
  const [saved, setSaved] = useState<Map<string, number>>(new Map());
  const [savingSku, setSavingSku] = useState<string | null>(null);
  const [requestIds, setRequestIds] = useState<Map<string, string>>(new Map());
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const ordersRequest = useRef(0);
  const [ordersError, setOrdersError] = useState('');
  const [ordersBusy, setOrdersBusy] = useState(Boolean(purchasing));
  const [newOrder, setNewOrder] = useState(false);
  const [isSample, setIsSample] = useState(false);
  const [sampleOrderId, setSampleOrderId] = useState<string>();
  const [useOpenOrders, setUseOpenOrders] = useState(false);
  const [orderContext, setOrderContext] = useState('');

  useEffect(() => {
    if (!purchasing) return;
    const request = ++ordersRequest.current;
    purchasing.list().then(data => {
      if (request === ordersRequest.current) setOrders(data);
    }).catch(cause => {
      if (request === ordersRequest.current) setOrdersError((cause as Error).message);
    }).finally(() => {
      if (request === ordersRequest.current) setOrdersBusy(false);
    });
    return () => {++ordersRequest.current;};
  }, []);

  async function refreshOrders() {
    if (!purchasing) return [];
    const request = ++ordersRequest.current;
    setOrdersBusy(true);
    setOrdersError('');
    try {
      const data = await purchasing.list();
      if (request === ordersRequest.current) setOrders(data);
      return data;
    } catch (cause) {
      if (request === ordersRequest.current) setOrdersError((cause as Error).message);
      throw cause;
    } finally {
      if (request === ordersRequest.current) setOrdersBusy(false);
    }
  }

  function updateOrder(order: PurchaseOrder) {
    setOrders(previous => previous.some(item => item.id === order.id)
      ? previous.map(item => item.id === order.id ? order : item) : [order, ...previous]);
  }

  function clearPlan() {
    setPlan(null);
    setReviews(new Map());
    setPage(0);
    setNotice('');
    setBoardError('');
    setSaved(new Map());
    setRequestIds(new Map());
    setOrderContext('');
  }

  async function chooseFile(kind: ReorderInput, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setIsSample(false);
    setSampleOrderId(undefined);
    setBusy(true);
    setError('');
    setFileErrors(previous => ({...previous, [kind]: undefined}));
    clearPlan();
    setUploads(previous => ({...previous, [kind]: undefined}));
    try {
      if (file.size > reorderLimits.bytes) throw new Error(`${files[kind].label} exceeds 3 MB.`);
      const content = await file.text();
      validateReorderInput(content, kind);
      setUploads(previous => ({...previous, [kind]: {name: file.name, content}}));
    } catch (cause) {
      setFileErrors(previous => ({...previous, [kind]: (cause as Error).message}));
    } finally {
      setBusy(false);
    }
  }

  function calculate(sales: CsvFile, inventory: CsvFile, openOrders?: PurchaseOrder[], sampleOrder?: PurchaseOrder) {
    const result = buildReorderPlan(sales.content, inventory.content,
      openOrders ? purchaseStockAdjustments(openOrders, sampleOrder?.id) : undefined);
    clearPlan();
    setPlan(result);
    setPlanVersion(previous => previous + 1);
    setOrderContext(sampleOrder ? `Includes sample order #${sampleOrder.id.slice(0, 8)}` : openOrders ? 'Includes outstanding purchase orders due within each SKU’s lead time' : '');
    setNotice(`Recommendations calculated for ${num(result.rows.length)} SKUs.`);
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!uploads.sales || !uploads.inventory) return;
    setError('');
    setBusy(true);
    try {
      const sample = isSample || await uploadedSample(uploads.sales, uploads.inventory);
      const incoming = purchasing && (sampleOrderId || (useOpenOrders && !sample)) ? await refreshOrders() : undefined;
      const sampleOrder = sampleOrderId ? incoming?.find(order => order.id === sampleOrderId) : undefined;
      if (sampleOrderId && !sampleOrder) throw new Error('This sample purchase order could not be loaded.');
      calculate(uploads.sales, uploads.inventory, incoming, sampleOrder);
      setIsSample(sample);
    } catch (cause) {
      clearPlan();
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadSample(order?: PurchaseOrder) {
    setBusy(true);
    setError('');
    try {
      const [sales, inventory] = await Promise.all(fileKinds.map(loadSampleFile));
      const freshOrder = order ? (await refreshOrders()).find(current => current.id === order.id) : undefined;
      if (order && !freshOrder) throw new Error('This sample purchase order could not be loaded.');
      calculate(sales, inventory, freshOrder ? [freshOrder] : undefined, freshOrder);
      setIsSample(true);
      setSampleOrderId(freshOrder?.id);
      setFileErrors({});
      setUploads({sales, inventory});
      if (freshOrder) requestAnimationFrame(() => document.getElementById('reorder-results')?.scrollIntoView({block: 'start'}));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const reviewed = (plan?.rows ?? []).flatMap(row => {
    const quantity = reviews.get(row.sku);
    return row.status !== 'needs-data' && quantity !== undefined && quantity > 0 ? [{row, quantity}] : [];
  });
  const reorderCount = plan?.rows.filter(row => row.status === 'reorder').length ?? 0;
  const missingCount = plan?.rows.filter(row => row.status === 'needs-data').length ?? 0;

  async function createPurchaseOrder(draft: PurchaseDraft) {
    if (!purchasing) return;
    const order = await purchasing.create(draft);
    updateOrder(order);
    setNewOrder(false);
    setReviews(new Map());
    setNotice('Purchase order saved as a draft.');
    document.getElementById('purchase-orders')?.scrollIntoView({block: 'start'});
  }

  function exportOrder() {
    if (!plan || !reviewed.length) return;
    downloadCSV(`meridian-order-draft-${plan.asOf}.csv`,
      [...orderDraftColumns],
      reviewed.map(({row, quantity}) => [plan.asOf, row.sku, row.product, row.suggestedUnits, quantity, row.packSize]));
    setNotice('Reviewed order draft exported.');
  }

  async function saveToBoard(row: EligibleRow, quantity: number) {
    if (!board || !plan || savingSku !== null) return;
    const requestId = requestIds.get(row.sku) ?? crypto.randomUUID();
    setRequestIds(previous => new Map(previous).set(row.sku, requestId));
    setSavingSku(row.sku);
    setBoardError('');
    try {
      await board.save(reorderAction(plan, row, quantity), requestId);
      setSaved(previous => new Map(previous).set(row.sku, quantity));
      setNotice(`${row.sku} saved to the Action Board.`);
    } catch (cause) {
      setBoardError((cause as Error).message);
    } finally {
      setSavingSku(null);
    }
  }

  return <div className="reorder-screen">
    {!board && <header className="topbar reorder-topbar">
      <a href="/" aria-label="Meridian home"><Logo/></a>
      <div className="reorder-top-actions">
        <ThemeControl/>
        <a className="button" href="/?view=reorder"><ArrowLeft size={15}/>Workspace</a>
      </div>
    </header>}
    <div className={'reorder-main'+(board?' reorder-workspace':'')}>
      <div className="page-heading">
        <div>
          <h1>Reorder planner</h1>
          <p>Use one store’s daily sales and stock levels to decide what to order.</p>
        </div>
        <button className="button primary" disabled={busy || savingSku !== null} onClick={() => loadSample()}>
          <FileSpreadsheet size={17}/>Try sample data
        </button>
      </div>
      <section className="panel reorder-panel" aria-labelledby="reorder-inputs">
        <div className="panel-heading">
          <div>
            <h2 id="reorder-inputs">Sales and inventory</h2>
            <p>Synthetic sample files cover five SKUs. Uploaded files are processed in this browser.</p>
          </div>
        </div>
        <form className="reorder-inputs" onSubmit={generate}>
          <div className="reorder-file-grid">
            {fileKinds.map(kind => <div className="reorder-file" key={kind}>
              <label className="reorder-file-picker">
                <strong>{files[kind].label}</strong>
                <input aria-label={files[kind].label} aria-describedby={fileErrors[kind] ? `reorder-${kind}-error` : undefined}
                  aria-invalid={Boolean(fileErrors[kind])} type="file" accept=".csv,text/csv" disabled={busy || savingSku !== null} onChange={event => chooseFile(kind, event)}/>
                <span className="button small-button" aria-hidden="true">Choose {kind} file</span>
              </label>
              {fileErrors[kind] ?
                <p className="reorder-error negative" id={`reorder-${kind}-error`} role="alert">{fileErrors[kind]}</p> :
                <p className="reorder-filename">{uploads[kind]?.name ?? 'Choose a CSV or load the sample.'}</p>}
              <a className="text-button" href={sampleUrl(kind)} download><Download size={14}/>Download sample {kind}</a>
            </div>)}
          </div>
          <details className="reorder-format">
            <summary>CSV formats and reorder policy</summary>
            <p>Sales columns <code>{files.sales.columns.join(', ')}</code></p>
            <p>Inventory columns <code>{files.inventory.columns.join(', ')}</code></p>
            <p>Use the same SKU codes in both files and one inventory snapshot taken after the store closes. Include one total for each of the {historyDays} calendar days ending on the snapshot date, with explicit zeros on days with no sales.</p>
            <p>For 3-, 7- and 14-day supplier lead times, Meridian uses a daily review with a buffer fitted to that lead time. Other lead times use the weekly 7-day-average baseline. Count incoming stock due within the lead time. Meridian subtracts on-hand and incoming stock from the target, then rounds the shortfall up to a full pack.</p>
            <p>Each file supports up to 20,000 rows and 3 MB. Use dates in YYYY-MM-DD format and sales in whole units. For a backtest, load the replay period separately after generating recommendations.</p>
          </details>
          {purchasing && !isSample && <label className="purchase-include">
            <input type="checkbox" checked={useOpenOrders} onChange={event => setUseOpenOrders(event.target.checked)}/>
            <span>Include tracked purchase orders<small>Use a fresh on-hand snapshot that includes received stock. Put only incoming units tracked outside Meridian in <code>incoming_units</code>.</small></span>
          </label>}
          {error && <p className="reorder-error negative" role="alert">{error}</p>}
          <button type="submit" className="button primary" disabled={busy || savingSku !== null || !uploads.sales || !uploads.inventory || (ordersBusy && useOpenOrders && !isSample)}>
            <PackagePlus size={17}/>Generate recommendations
          </button>
        </form>
      </section>
      <div className="reorder-status" role="status">{notice}</div>
      {plan && <section className="panel reorder-panel" aria-labelledby="reorder-results">
        <div className="panel-heading">
          <div>
            <h2 id="reorder-results">Recommendations</h2>
            <p>Stock as of {plan.asOf} · Sales from {plan.salesFrom} to {plan.asOf}</p>
            {orderContext && <p>{orderContext}</p>}
          </div>
          <div className="reorder-result-actions">
            {!orderContext && <a className="button" href="#inventory-backtest-heading">Compare reorder policies</a>}
            {board && <button className="button" disabled={savingSku !== null} onClick={board.open}>Open Action Board</button>}
            {purchasing?.manager && !sampleOrderId && <button className="button primary" disabled={!reviewed.length || reviewed.length > 100 || busy || ordersBusy || Boolean(ordersError) || savingSku !== null} onClick={() => setNewOrder(true)}>Create purchase order</button>}
            <button className="button" disabled={!reviewed.length} onClick={exportOrder}><Download size={16}/>Export order draft</button>
          </div>
        </div>
        <div className="reorder-summary">
          <Badge tone="blue">{num(reorderCount)} to reorder</Badge>
          <Badge tone="amber">{num(missingCount)} need data</Badge>
          <Badge tone="green">{num(reviewed.length)} in order draft</Badge>
          <p>{purchasing?.manager && !sampleOrderId ? 'Review up to 100 lines for the same supplier, then create a purchase order.' : 'Review each suggested quantity before exporting.'}</p>
          {boardError && <p className="reorder-error negative" role="alert">{boardError}</p>}
        </div>
        <div className="reorder-table-wrap" role="region" aria-label="Recommendations table" tabIndex={0}>
          <table className="reorder-table">
            <thead><tr><th scope="col">Product</th><th scope="col" className="reorder-stock-column">Stock position</th><th scope="col" className="reorder-stock-column">Target stock</th><th scope="col">Suggested order</th><th scope="col">Review</th></tr></thead>
            <tbody>{plan.rows.slice(page * pageSize, (page + 1) * pageSize).map(row => {
              const quantity = reviews.get(row.sku);
              return <tr key={row.sku}>
                <th scope="row"><strong>{row.product || row.sku}</strong>{row.product && <small>{row.sku}</small>}</th>
                {row.status === 'needs-data' ?
                  <td colSpan={4}>
                    <Badge tone="amber">Needs data</Badge>
                    <span className="reorder-data-reason">{row.reason === 'missing-inventory'
                      ? 'SKU is missing from the inventory CSV.'
                      : `Missing sales for ${row.missingDates.length} of ${historyDays} days. First missing day ${row.missingDates[0]}.`}</span>
                  </td> :
                  <>
                    <td className="reorder-stock-column">{num(row.inventoryPosition)} units<small>{num(row.onHand)} on hand + {num(row.incoming)} incoming</small></td>
                    <td className="reorder-stock-column">{num(row.targetUnits)} units<small>{row.coverageDays} days of coverage</small></td>
                    <td><Badge tone={row.status === 'reorder' ? 'blue' : 'neutral'}>{row.status === 'reorder' ? `${num(row.suggestedUnits)} units` : 'Hold'}</Badge></td>
                    <td>
                      <button className="button small-button" disabled={savingSku !== null || saved.has(row.sku)} onClick={() => setSelected(row)}
                        aria-label={`${quantity !== undefined ? 'Edit review for' : 'Review'} ${row.sku}`}>
                        {quantity === undefined ? 'Review' : quantity === 0 ? 'Skipped' : `${num(quantity)} units approved`}
                      </button>
                      {board && quantity !== undefined && quantity > 0 && <div className="reorder-board-save">
                        {saved.has(row.sku) ? <Badge tone="green">Saved to board</Badge> :
                          <button className="button small-button" disabled={savingSku !== null}
                            aria-label={`Save ${row.sku} to Action Board`} onClick={() => saveToBoard(row, quantity)}>
                            {savingSku === row.sku ? 'Saving…' : 'Save to Action Board'}
                          </button>}
                      </div>}
                    </td>
                  </>}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {plan.rows.length > pageSize && <Pager page={page} total={plan.rows.length} size={pageSize} onChange={setPage}/>}
      </section>}
      {purchasing && <PurchaseOrders api={purchasing} orders={orders} reload={() => {void refreshOrders().catch(() => {});}}
        loading={ordersBusy || busy} error={ordersError} changed={updateOrder} replanSample={order => {void loadSample(order);}}/>}
      {plan && uploads.sales && !orderContext && <InventoryBacktestPanel key={planVersion}
        plan={plan} salesCsv={uploads.sales.content}
        sample={plan.asOf===sampleSnapshot && uploads.sales.name===files.sales.sample && uploads.inventory?.name===files.inventory.sample}/>}
      <RetailInventoryCase/>
    </div>
    {newOrder && plan && <PurchaseOrderDraft snapshotDate={plan.asOf} sample={isSample} close={() => setNewOrder(false)} create={createPurchaseOrder}
      lines={reviewed.map(({row, quantity}) => ({sku: row.sku, product: row.product, packSize: row.packSize, quantity}))}/>}
    {selected && <QuantityReview row={selected} priorQuantity={reviews.get(selected.sku)} close={() => setSelected(null)}
      save={({sku, quantity}) => {
        setReviews(previous => new Map(previous).set(sku, quantity));
        const previousQuantity = reviews.get(sku);
        if (previousQuantity !== quantity) setRequestIds(previous => {
          const next = new Map(previous);
          next.delete(sku);
          return next;
        });
        setSelected(null);
        setNotice(quantity ? `${num(quantity)} units of ${sku} added to the order draft.` : `${sku} skipped.`);
      }}/>}
  </div>;
}
