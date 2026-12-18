import {useState, type ChangeEvent} from 'react';
import {ChartNoAxesCombined, Download} from 'lucide-react';
import {backtestInventory, inventoryBacktestPolicy, type InventoryBacktest} from '@/lib/inventory-backtest';
import {reorderLimits, type ReorderPlan} from '@/lib/reorder';
import {num} from '@/lib/retail';
import {Pager} from './ui';

const sampleUrl = '/data/reorder/meridian-sample-replay.csv';
const pageSize = 10;
const unitsFormat = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2});

export default function InventoryBacktestPanel({plan, salesCsv, sample}: {
  plan: ReorderPlan;
  salesCsv: string;
  sample: boolean;
}) {
  const [result, setResult] = useState<InventoryBacktest | null>(null);
  const [file, setFile] = useState<{name: string; content: string} | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function resetResult() {
    setResult(null);
    setPage(0);
    setError('');
  }

  async function chooseReplay(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    resetResult();
    setFile(null);
    setBusy(true);
    try {
      if (selected.size > reorderLimits.bytes) throw new Error('Replay demand CSV exceeds 3 MB.');
      setFile({name: selected.name, content: await selected.text()});
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function run(useSample: boolean) {
    if (!useSample && !file) return;
    resetResult();
    setBusy(true);
    try {
      let replay = file;
      if (useSample) {
        const response = await fetch(sampleUrl);
        if (!response.ok) throw new Error('Could not load the sample replay. Try again or download the CSV.');
        replay = {name: 'meridian-sample-replay.csv', content: await response.text()};
        setFile(replay);
      }
      if (replay) setResult(backtestInventory(plan, salesCsv, replay.content));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel reorder-panel inventory-backtest" aria-labelledby="inventory-backtest-heading">
    <div className="panel-heading">
      <div>
        <h2 id="inventory-backtest-heading">Inventory backtest</h2>
        <p>Replay daily demand from the {plan.asOf} stock snapshot against two reorder policies.</p>
      </div>
      {sample && <button className="button primary" disabled={busy} onClick={() => run(true)}>
        <ChartNoAxesCombined size={16}/>Run sample backtest
      </button>}
    </div>
    <div className="reorder-inputs">
      <div className="backtest-upload">
        <label className="reorder-file-picker">
          <strong>Replay demand CSV</strong>
          <input aria-label="Replay demand CSV" type="file" accept=".csv,text/csv" disabled={busy} onChange={chooseReplay}/>
          <span className="button small-button" aria-hidden="true">Choose replay file</span>
        </label>
        <span className="reorder-filename">{file?.name ?? 'Use the daily sales format for the period after the snapshot.'}</span>
        <button className="button" disabled={busy || !file} onClick={() => run(false)}>Run backtest</button>
        <a className="text-button" href={sampleUrl} download><Download size={14}/>Download sample replay</a>
      </div>
      <details className="reorder-format">
        <summary>Inputs and simulation assumptions</summary>
        <p>Use <code>date,sku,units_sold</code> with a daily quantity for every SKU in the replay, including explicit zeros. Start the day after the inventory snapshot and include {inventoryBacktestPolicy.minimumDays}–{inventoryBacktestPolicy.maximumDays} calendar days. SKUs need complete sales history and replay coverage to be scored.</p>
        <p>Meridian reviews daily for 3-, 7- and 14-day lead times, with the demand window and buffer fitted to each lead time. The baseline reviews weekly using a 7-day sales average and a 3-day buffer. Meridian uses the same weekly policy for other lead times. Both policies see completed days only and share starting stock, incoming stock, supplier lead times and pack sizes.</p>
        <p>We place orders at the previous close and receive them before sales on the due date. Initial incoming stock is assumed to arrive at the end of the stated lead time. Zero- and one-day lead times arrive before the next day’s sales. Unfilled demand is lost and orders have no budget cap.</p>
        <p>Stockout days count days with unmet demand per SKU and are added across SKUs. Average inventory is the mean end-of-day stock on hand, in units. Recorded sales can understate demand during real stockouts. The sample replay is synthetic.</p>
      </details>
      {error && <p className="reorder-error negative" role="alert">{error}</p>}
    </div>
    {result && <div className="backtest-results">
      <p className="backtest-period" role="status">{result.from} to {result.to} · {result.days} days · {num(result.rows.length)} SKUs compared · {num(result.excluded.length)} excluded</p>
      {result.rows.length ? <>
        <div className="reorder-table-wrap" role="region" aria-label="Inventory policy comparison" tabIndex={0}>
          <table className="backtest-table">
            <thead><tr><th scope="col">Policy</th><th scope="col">Stockout days <small>SKU-days</small></th><th scope="col">Average inventory <small>Store units per day</small></th><th scope="col">Unfilled units</th><th scope="col">SKU order lines</th></tr></thead>
            <tbody>
              {(['meridian', 'baseline'] as const).map(policy => <tr key={policy}>
                <th scope="row">{policy === 'meridian' ? 'Meridian · tuned' : 'Baseline · weekly'}</th>
                <td>{num(result[policy].stockoutDays)}</td>
                <td>{unitsFormat.format(result[policy].averageInventory)}</td>
                <td>{num(result[policy].lostUnits)}</td>
                <td>{num(result[policy].orders)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <details className="backtest-breakdown">
          <summary>Results by SKU</summary>
          <div className="reorder-table-wrap" role="region" aria-label="Inventory comparison by SKU" tabIndex={0}>
            <table className="backtest-table">
              <thead><tr><th scope="col">Product</th><th scope="col">Meridian stockout days</th><th scope="col">Baseline stockout days</th><th scope="col">Meridian avg. units</th><th scope="col">Baseline avg. units</th></tr></thead>
              <tbody>{result.rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <tr key={row.sku}>
                <th scope="row">{row.product}<small>{row.sku}</small></th>
                <td>{num(row.meridian.stockoutDays)}</td><td>{num(row.baseline.stockoutDays)}</td>
                <td>{unitsFormat.format(row.meridian.averageInventory)}</td><td>{unitsFormat.format(row.baseline.averageInventory)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {result.rows.length > pageSize && <Pager page={page} total={result.rows.length} size={pageSize} onChange={setPage}/>}
        </details>
      </> : <p className="backtest-period">No SKUs had both a complete sales history and a complete replay. Check the exclusions below.</p>}
      {!!result.excluded.length && <details className="backtest-breakdown">
        <summary>Excluded SKUs ({num(result.excluded.length)})</summary>
        <ul>{result.excluded.map(row => <li key={row.sku}><strong>{row.sku}</strong> · {row.reason}</li>)}</ul>
      </details>}
    </div>}
  </section>;
}
