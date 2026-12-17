import {useState, type ChangeEvent, type FormEvent} from 'react';
import {ArrowLeft, Download, FileSpreadsheet, PackagePlus} from 'lucide-react';
import {buildReorderPlan, inventoryColumns, orderDraftColumns, reorderLimits, reorderPolicy, salesColumns, validateReorderInput, type ReorderInput, type ReorderPlan, type ReorderRow} from '@/lib/reorder';
import {downloadCSV, num} from '@/lib/retail';
import {Badge, Dialog, Logo, Pager} from './ui';
import ThemeControl from './theme-control';
import './reorder-planner.css';

const files = {
  sales: {label: 'Daily sales CSV', columns: salesColumns, sample: 'meridian-sample-sales.csv'},
  inventory: {label: 'Inventory CSV', columns: inventoryColumns, sample: 'meridian-sample-inventory.csv'},
};
const fileKinds = ['sales', 'inventory'] as const;
const pageSize = 20;

type CsvFile = {name: string; content: string};
type EligibleRow = Exclude<ReorderRow, {status: 'needs-data'}>;
type OrderReview = {sku: string; quantity: number};

function sampleUrl(kind: ReorderInput) {
  return '/data/reorder/' + files[kind].sample;
}

function QuantityReview({row, priorQuantity, save, close}: {
  row: EligibleRow;
  priorQuantity?: number;
  save: (review: OrderReview) => void;
  close: () => void;
}) {
  const [quantity, setQuantity] = useState(String(priorQuantity ?? row.suggestedUnits));
  const [error, setError] = useState('');
  const {historyDays, reviewDays, bufferDays} = reorderPolicy;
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
      <div><dt>Daily sales rate</dt><dd>{num(row.unitsSold)} units ÷ {historyDays} days = {(row.unitsSold / historyDays).toFixed(2)} units/day</dd></div>
      <div><dt>Coverage period</dt><dd>{row.leadDays} lead + {reviewDays} review + {bufferDays} buffer = {row.coverageDays} days</dd></div>
      <div><dt>Target stock</dt><dd>{num(row.unitsSold)} × {row.coverageDays} ÷ {historyDays}, rounded up to {num(row.targetUnits)} units</dd></div>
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

export default function ReorderPlanner({preview = false}: {preview?: boolean}) {
  const [uploads, setUploads] = useState<Partial<Record<ReorderInput, CsvFile>>>({});
  const [fileErrors, setFileErrors] = useState<Partial<Record<ReorderInput, string>>>({});
  const [plan, setPlan] = useState<ReorderPlan | null>(null);
  const [reviews, setReviews] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<EligibleRow | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function clearPlan() {
    setPlan(null);
    setReviews(new Map());
    setPage(0);
    setNotice('');
  }

  async function chooseFile(kind: ReorderInput, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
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

  function calculate(sales: CsvFile, inventory: CsvFile) {
    const result = buildReorderPlan(sales.content, inventory.content);
    clearPlan();
    setPlan(result);
    setNotice(`Recommendations calculated for ${num(result.rows.length)} SKUs.`);
  }

  function generate(event: FormEvent) {
    event.preventDefault();
    if (!uploads.sales || !uploads.inventory) return;
    setError('');
    try {
      calculate(uploads.sales, uploads.inventory);
    } catch (cause) {
      clearPlan();
      setError((cause as Error).message);
    }
  }

  async function loadSample() {
    setBusy(true);
    setError('');
    try {
      const [sales, inventory] = await Promise.all(fileKinds.map(async kind => {
        const response = await fetch(sampleUrl(kind));
        if (!response.ok) throw new Error('The sample files could not be loaded. Try again or upload the CSVs.');
        return {name: files[kind].sample, content: await response.text()};
      }));
      calculate(sales, inventory);
      setFileErrors({});
      setUploads({sales, inventory});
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

  function exportOrder() {
    if (!plan || !reviewed.length) return;
    downloadCSV(`meridian-order-draft-${plan.asOf}.csv`,
      [...orderDraftColumns],
      reviewed.map(({row, quantity}) => [plan.asOf, row.sku, row.product, row.suggestedUnits, quantity, row.packSize]));
    setNotice('Reviewed order draft exported.');
  }

  return <div className="reorder-screen">
    <header className="topbar reorder-topbar">
      <a href="/" aria-label="Meridian home"><Logo/></a>
      <div className="reorder-top-actions">
        <ThemeControl/>
        {!preview && <a className="button" href="/"><ArrowLeft size={15}/>Workspace</a>}
      </div>
    </header>
    <main className="reorder-main">
      <div className="page-heading">
        <div>
          <h1>Reorder planner</h1>
          <p>Use one store’s daily sales and stock levels to decide what to order.</p>
        </div>
        <button className="button primary" disabled={busy} onClick={loadSample}>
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
                  aria-invalid={Boolean(fileErrors[kind])} type="file" accept=".csv,text/csv" disabled={busy} onChange={event => chooseFile(kind, event)}/>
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
            <p>Use the same SKU codes in both files and one inventory snapshot taken after the store closes. Include one total for each of the {reorderPolicy.historyDays} calendar days ending on the snapshot date, with explicit zeros on days with no sales.</p>
            <p>The target covers supplier lead time plus a {reorderPolicy.reviewDays}-day review cycle and {reorderPolicy.bufferDays} extra days. Count incoming units expected by the end of the lead time. Meridian subtracts stock and incoming units from the target and rounds any shortfall up to a full pack.</p>
            <p>Each file supports up to 20,000 rows and 3 MB. Use dates in YYYY-MM-DD format and sales in whole units.</p>
          </details>
          {error && <p className="reorder-error negative" role="alert">{error}</p>}
          <button type="submit" className="button primary" disabled={busy || !uploads.sales || !uploads.inventory}>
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
          </div>
          <button className="button" disabled={!reviewed.length} onClick={exportOrder}><Download size={16}/>Export order draft</button>
        </div>
        <div className="reorder-summary">
          <Badge tone="blue">{num(reorderCount)} to reorder</Badge>
          <Badge tone="amber">{num(missingCount)} need data</Badge>
          <Badge tone="green">{num(reviewed.length)} in order draft</Badge>
          <p>Review each suggested quantity before exporting. Reviews are kept until you leave this page or generate a fresh plan.</p>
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
                      : `Missing sales for ${row.missingDates.length} of ${reorderPolicy.historyDays} days. First missing day ${row.missingDates[0]}.`}</span>
                  </td> :
                  <>
                    <td className="reorder-stock-column">{num(row.inventoryPosition)} units<small>{num(row.onHand)} on hand + {num(row.incoming)} incoming</small></td>
                    <td className="reorder-stock-column">{num(row.targetUnits)} units<small>{row.coverageDays} days of coverage</small></td>
                    <td><Badge tone={row.status === 'reorder' ? 'blue' : 'neutral'}>{row.status === 'reorder' ? `${num(row.suggestedUnits)} units` : 'Hold'}</Badge></td>
                    <td>
                      <button className="button small-button" onClick={() => setSelected(row)}
                        aria-label={`${quantity !== undefined ? 'Edit review for' : 'Review'} ${row.sku}`}>
                        {quantity === undefined ? 'Review' : quantity === 0 ? 'Skipped' : `${num(quantity)} units approved`}
                      </button>
                    </td>
                  </>}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {plan.rows.length > pageSize && <Pager page={page} total={plan.rows.length} size={pageSize} onChange={setPage}/>}
      </section>}
    </main>
    {selected && <QuantityReview row={selected} priorQuantity={reviews.get(selected.sku)} close={() => setSelected(null)}
      save={({sku, quantity}) => {
        setReviews(previous => new Map(previous).set(sku, quantity));
        setSelected(null);
        setNotice(quantity ? `${num(quantity)} units of ${sku} added to the order draft.` : `${sku} skipped.`);
      }}/>}
  </div>;
}
