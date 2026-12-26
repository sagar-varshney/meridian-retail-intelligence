import {useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {ArrowLeft, Check, Download, FileSpreadsheet, PackagePlus} from 'lucide-react';
import {buildReorderPlan, demandWindowLabel, historyDays, inventoryColumns, orderDraftColumns, reorderLimits, salesColumns, validateReorderInput, type ReorderInput, type ReorderPlan, type ReorderRow} from '@/lib/reorder';
import {downloadCSV, num} from '@/lib/retail';
import {reorderAction, type ReviewableReorder} from '@/lib/reorder-action';
import {deliveryDate, purchaseStockAdjustments, type PurchaseDraft, type PurchaseOrder} from '@/lib/purchase-orders';
import {planFromSnapshot, type InventorySnapshot} from '@/lib/inventory-snapshots';
import SavedInventory, {type SnapshotApi} from './saved-inventory';
import {Badge, Dialog, Logo, Pager} from './ui';
import InventoryBacktestPanel from './inventory-backtest';
import RetailInventoryCase from './retail-inventory-case';
import {PurchaseOrderDraft, type PurchaseOrderApi} from './purchase-orders';
import ThemeControl from './theme-control';
import './reorder-planner.css';
import './inventory-workspace.css';

const files = {
  sales: {label: 'Daily sales CSV', columns: salesColumns, sample: 'meridian-sample-sales.csv'},
  inventory: {label: 'Inventory CSV', columns: inventoryColumns, sample: 'meridian-sample-inventory.csv'},
};
const fileKinds = ['sales', 'inventory'] as const;
const pageSize = 20;
const sampleSnapshot = '2026-10-28';

type CsvFile = {name: string; content: string};
type EligibleRow = ReviewableReorder;
type RecommendationFilter = 'all' | ReorderRow['status'];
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
  return <Dialog title={row.product} subtitle={row.sku} onClose={close} className="inventory-dialog">
    <p className="reorder-decision"><strong>{row.suggestedUnits ? `Suggested order: ${num(row.suggestedUnits)} units` : 'No order suggested'}</strong>
      <span>{row.suggestedUnits
        ? `${num(row.inventoryPosition)} units available or on the way, with ${num(row.targetUnits)} needed to cover expected sales.`
        : 'The stock you have and what’s on the way cover expected sales.'}</span></p>
    <details className="reorder-format">
      <summary>View calculation</summary>
      <dl className="reorder-math">
      <div><dt>Daily sales rate</dt><dd>{demandWindowLabel(row.policy)} · {row.dailyRate.toFixed(2)} units/day</dd></div>
      <div><dt>Coverage period</dt><dd>{row.leadDays} lead + {reviewDays} review + {bufferDays} buffer = {row.coverageDays} days</dd></div>
      <div><dt>Target stock</dt><dd>Daily rate × {row.coverageDays} days, rounded up to {num(row.targetUnits)} units</dd></div>
      <div><dt>Inventory position</dt><dd>{num(row.onHand)} on hand + {num(row.incoming)} incoming = {num(row.inventoryPosition)} units</dd></div>
      <div><dt>Suggested order</dt><dd>{num(row.shortfall)} shortfall rounded up to packs of {num(row.packSize)} = {num(row.suggestedUnits)} units</dd></div>
      </dl>
    </details>
    <form className="form reorder-review" onSubmit={submit}>
      <label>Order quantity<input type="number" inputMode="numeric" min={0} step={row.packSize} required value={quantity} onChange={event => {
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

export default function ReorderPlanner({board, purchasing, snapshots, onOrderCreated, onOpenOrders, replanOrder, onReplanStarted}: {
  board?: ReorderBoard;
  purchasing?: PurchaseOrderApi;
  snapshots?: SnapshotApi;
  onOrderCreated?: (order: PurchaseOrder) => void;
  onOpenOrders?: () => void;
  replanOrder?: PurchaseOrder | null;
  onReplanStarted?: () => void;
}) {
  const [uploads, setUploads] = useState<Partial<Record<ReorderInput, CsvFile>>>({});
  const [fileErrors, setFileErrors] = useState<Partial<Record<ReorderInput, string>>>({});
  const [plan, setPlan] = useState<ReorderPlan | null>(null);
  const [planVersion, setPlanVersion] = useState(0);
  const [reviews, setReviews] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<EligibleRow | null>(null);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<RecommendationFilter>('all');
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [boardError, setBoardError] = useState('');
  const [saved, setSaved] = useState<Map<string, number>>(new Map());
  const [savingSku, setSavingSku] = useState<string | null>(null);
  const [requestIds, setRequestIds] = useState<Map<string, string>>(new Map());
  const startedReplan = useRef<string | undefined>(undefined);
  const [newOrder, setNewOrder] = useState(false);
  const [isSample, setIsSample] = useState(false);
  const [sampleOrderId, setSampleOrderId] = useState<string>();
  const [useOpenOrders, setUseOpenOrders] = useState(false);
  const [orderContext, setOrderContext] = useState('');
  const [savedRun, setSavedRun] = useState<{snapshot: InventorySnapshot; date: string; sampleOrder?: string}>();
  const [inputVersion, setInputVersion] = useState(0);
  const [snapshotWorking, setSnapshotWorking] = useState(false);

  function clearPlan() {
    setPlan(null);
    setReviews(new Map());
    setPage(0);
    setFilter('all');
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
    setSavedRun(undefined);
    setInputVersion(value => value + 1);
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

  function publishPlan(result: ReorderPlan, context = '') {
    clearPlan();
    setPlan(result);
    setPlanVersion(previous => previous + 1);
    setOrderContext(context);
    setNotice(`Recommendations calculated for ${num(result.rows.length)} SKUs.`);
    requestAnimationFrame(() => {
      resultsHeading.current?.focus({preventScroll: true});
      resultsHeading.current?.scrollIntoView({block: 'start'});
    });
  }

  function calculate(sales: CsvFile, inventory: CsvFile, openOrders?: PurchaseOrder[], sampleOrder?: PurchaseOrder) {
    const result = buildReorderPlan(sales.content, inventory.content,
      openOrders ? purchaseStockAdjustments(openOrders, sampleOrder?.id) : undefined);
    publishPlan(result, sampleOrder ? `Includes sample order #${sampleOrder.id.slice(0, 8)}`
      : openOrders ? 'Includes outstanding purchase orders due within each SKU’s lead time' : '');
  }

  function runSaved(snapshot: InventorySnapshot, orders: PurchaseOrder[], date: string, sampleOrder?: string) {
    const result = planFromSnapshot(snapshot, orders, date, sampleOrder);
    const context = `Saved ${snapshot.sample ? 'sample ' : ''}snapshot · Stock estimated for ${deliveryDate(date)}`
      + (sampleOrder ? ` · Sample order #${sampleOrder.slice(0, 8)}` : '');
    setUploads({sales: {name: 'Saved sales CSV', content: snapshot.sales}, inventory: {name: 'Saved inventory CSV', content: snapshot.inventory}});
    setError('');
    setFileErrors({});
    setSavedRun({snapshot, date, sampleOrder});
    setIsSample(snapshot.sample);
    setSampleOrderId(sampleOrder);
    publishPlan(result, context);
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!uploads.sales || !uploads.inventory || snapshotWorking) return;
    setError('');
    setBusy(true);
    try {
      if (savedRun && purchasing) {
        runSaved(savedRun.snapshot, await purchasing.list(), savedRun.date, savedRun.sampleOrder);
        return;
      }
      const sample = isSample || await uploadedSample(uploads.sales, uploads.inventory);
      const incoming = purchasing && (sampleOrderId || (useOpenOrders && !sample)) ? await purchasing.list() : undefined;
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
      calculate(sales, inventory, order ? [order] : undefined, order);
      setSavedRun(undefined);
      setInputVersion(value => value + 1);
      setIsSample(true);
      setSampleOrderId(order?.id);
      setFileErrors({});
      setUploads({sales, inventory});
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!replanOrder || startedReplan.current === replanOrder.id) return;
    startedReplan.current = replanOrder.id;
    onReplanStarted?.();
    void loadSample(replanOrder);
  }, [replanOrder]);

  const reviewed = (plan?.rows ?? []).flatMap(row => {
    const quantity = reviews.get(row.sku);
    return row.status !== 'needs-data' && quantity !== undefined && quantity > 0 ? [{row, quantity}] : [];
  });
  const groups = useMemo(() => {
    const rows = plan?.rows ?? [];
    const grouped: Record<RecommendationFilter, ReorderRow[]> = {all: rows, reorder: [], hold: [], 'needs-data': []};
    for (const row of rows) grouped[row.status].push(row);
    return grouped;
  }, [plan]);
  const filters: {value: RecommendationFilter; name: string}[] = [
    {value: 'all', name: 'All products'}, {value: 'reorder', name: 'To reorder'},
    {value: 'hold', name: 'Hold'}, {value: 'needs-data', name: 'Needs data'},
  ];
  const visibleRows = groups[filter];

  async function createPurchaseOrder(draft: PurchaseDraft) {
    if (!purchasing) return;
    const order = await purchasing.create(draft);
    setNewOrder(false);
    setReviews(new Map());
    setNotice('Purchase order saved as a draft.');
    onOrderCreated?.(order);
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
    <div className={'reorder-main inventory-page'+(board?' reorder-workspace':'')}>
      <div className="page-heading">
        <div>
          <h1>Reorder planner</h1>
          <p>Use one store’s daily sales and stock levels to decide what to order.</p>
        </div>
        <button className="button" disabled={busy || snapshotWorking || savingSku !== null} onClick={() => loadSample()}>
          <FileSpreadsheet size={17}/>Try sample data
        </button>
      </div>
      <section className="panel reorder-panel" aria-labelledby="reorder-inputs">
        <div className="panel-heading">
          <div>
            <h2 id="reorder-inputs">Sales and inventory</h2>
            <p>Upload sales and stock from the same store. Files are processed in your browser.</p>
          </div>
        </div>
        <form className="reorder-inputs" onSubmit={generate}>
          <div className="reorder-file-grid">
            {fileKinds.map(kind => <div className="reorder-file" key={kind}>
              <label className="reorder-file-picker">
                <strong>{files[kind].label}</strong>
                <input aria-label={files[kind].label} aria-describedby={fileErrors[kind] ? `reorder-${kind}-error` : undefined}
                  aria-invalid={Boolean(fileErrors[kind])} type="file" accept=".csv,text/csv" disabled={busy || snapshotWorking || savingSku !== null} onChange={event => chooseFile(kind, event)}/>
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
          {purchasing && !isSample && !savedRun && <label className="purchase-include">
            <input type="checkbox" checked={useOpenOrders} onChange={event => setUseOpenOrders(event.target.checked)}/>
            <span>Include tracked purchase orders<small>Use a fresh on-hand snapshot that includes received stock. Put only incoming units tracked outside Meridian in <code>incoming_units</code>.</small></span>
          </label>}
          {error && <p className="reorder-error negative" role="alert">{error}</p>}
          <button type="submit" className="button primary" disabled={busy || snapshotWorking || savingSku !== null || !uploads.sales || !uploads.inventory}>
            <PackagePlus size={17}/>Generate recommendations
          </button>
        </form>
      </section>
      {snapshots && purchasing && <SavedInventory key={inputVersion} api={snapshots} listOrders={purchasing.list}
        manager={purchasing.manager} busy={busy || savingSku !== null} setWorking={setSnapshotWorking} onSaved={snapshot => setIsSample(snapshot.sample)} run={runSaved}
        input={plan && !savedRun && !sampleOrderId && uploads.sales && uploads.inventory
          ? {sales: uploads.sales.content, inventory: uploads.inventory.content, sample: isSample} : undefined}/>}
      <div className="reorder-status" role="status">{notice}</div>
      {plan && <section className="panel reorder-panel recommendation-panel" aria-labelledby="reorder-results">
        <div className="panel-heading">
          <div>
            <h2 id="reorder-results" ref={resultsHeading} tabIndex={-1}>Recommendations</h2>
            <p>Stock as of {deliveryDate(plan.asOf)} · Sales since {deliveryDate(plan.salesFrom)}</p>
            {orderContext && <p>{orderContext}</p>}
          </div>
        </div>
        <div className="recommendation-toolbar">
          <div className="inventory-filters" role="group" aria-label="Filter recommendations">
            {filters.map(({value, name}) => <button key={value} aria-pressed={value === filter} onClick={() => {setFilter(value); setPage(0);}}>
              {name}<span>{num(groups[value].length)}</span>
            </button>)}
          </div>
        </div>
        <ul className="recommendation-list" aria-label="Product recommendations">
          {visibleRows.slice(page * pageSize, (page + 1) * pageSize).map(row => {
            const quantity = reviews.get(row.sku);
            return <li className="recommendation-row" key={row.sku} data-recommendation={row.status}>
              <div className="recommendation-product"><h3>{row.product || row.sku}</h3>{row.product && <small>{row.sku}</small>}</div>
              {row.status === 'needs-data' ? <div className="recommendation-decision">
                <Badge tone="amber">Needs data</Badge>
                <p>{row.reason === 'missing-inventory' ? 'SKU is missing from the inventory CSV.'
                  : `Missing sales for ${row.missingDates.length} of ${historyDays} days. First missing day ${row.missingDates[0]}.`}</p>
              </div> : <>
                <div className="recommendation-decision">
                  <strong>{row.status === 'reorder' ? `Order ${num(row.suggestedUnits)} units` : 'Hold stock'}</strong>
                  <p>{row.status === 'reorder' ? `${num(row.shortfall)} below target, rounded up to packs of ${num(row.packSize)}.`
                    : 'Available and incoming stock cover the target.'}</p>
                </div>
                <dl className="inventory-metrics">
                  <div><dt>Stock position</dt><dd>{num(row.inventoryPosition)} units<small>{num(row.onHand)} on hand + {num(row.incoming)} incoming</small></dd></div>
                  <div><dt>Target stock</dt><dd>{num(row.targetUnits)} units<small>{row.coverageDays} days of coverage</small></dd></div>
                </dl>
                <div className="recommendation-review">
                  {quantity !== undefined && <span className="reviewed-quantity"><Check size={15} aria-hidden="true"/>
                    {quantity === 0 ? 'Skipped' : `${num(quantity)} approved`}</span>}
                  <button className="button small-button" disabled={savingSku !== null || saved.has(row.sku)} onClick={() => setSelected(row)}
                    aria-label={`${quantity !== undefined ? 'Edit review for' : 'Review'} ${row.sku}`}>
                    {quantity === undefined ? 'Review' : 'Edit review'}
                  </button>
                  {board && quantity !== undefined && quantity > 0 && <div className="reorder-board-save">
                    {saved.has(row.sku) ? <Badge tone="green">Saved to board</Badge> :
                      <button className="text-button" disabled={savingSku !== null}
                        aria-label={`Save ${row.sku} to Action Board`} onClick={() => saveToBoard(row, quantity)}>
                        {savingSku === row.sku ? 'Saving…' : 'Save to Action Board'}
                      </button>}
                  </div>}
                </div>
              </>}
            </li>;
          })}
        </ul>
        {!visibleRows.length && <p className="recommendation-empty">No products match this filter.</p>}
        {visibleRows.length > pageSize && <Pager page={page} total={visibleRows.length} size={pageSize} onChange={setPage}/>}
        <div className="recommendation-draft">
          <div>
            <h3>Order draft <Badge tone="green">{num(reviewed.length)} approved</Badge></h3>
            <p>{purchasing?.manager && !sampleOrderId ? 'Approve up to 100 product lines for the same supplier.' : 'Review suggested quantities to add products to the draft.'}</p>
          </div>
          {boardError && <p className="reorder-error negative" role="alert">{boardError}</p>}
          <div className="reorder-result-actions">
            {purchasing?.manager && !sampleOrderId && <button className="button primary" disabled={!reviewed.length || reviewed.length > 100 || busy || snapshotWorking || savingSku !== null} onClick={() => setNewOrder(true)}>Create purchase order</button>}
            <button className="button" disabled={!reviewed.length} onClick={exportOrder}><Download size={16}/>Export order draft</button>
          </div>
        </div>
        <div className="recommendation-links">
          {snapshots && !savedRun && !sampleOrderId && <a className="text-button" href="#saved-stock-counts">Save this stock count</a>}
          {!orderContext && <a className="text-button" href="#inventory-backtest-heading">Compare reorder policies</a>}
          {board && <button className="text-button" disabled={savingSku !== null} onClick={board.open}>Open Action Board</button>}
          {onOpenOrders && <button className="text-button" onClick={onOpenOrders}>View purchase orders</button>}
        </div>
      </section>}
      {plan && uploads.sales && !orderContext && <InventoryBacktestPanel key={planVersion}
        plan={plan} salesCsv={uploads.sales.content}
        sample={plan.asOf===sampleSnapshot && uploads.sales.name===files.sales.sample && uploads.inventory?.name===files.inventory.sample}/>}
      <RetailInventoryCase/>
    </div>
    {newOrder && plan && <PurchaseOrderDraft snapshotDate={savedRun?.date ?? plan.asOf} sample={isSample} close={() => setNewOrder(false)} create={createPurchaseOrder}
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
