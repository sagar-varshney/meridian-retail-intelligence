import {useState} from 'react';
import {ChartNoAxesCombined} from 'lucide-react';
import {compareInventoryCosts, runRetailInventoryCase, type RetailCaseMetadata, type TuningEvidence} from '@/lib/retail-inventory-case';
import {num} from '@/lib/retail';

const sourceUrl = 'https://data.mendeley.com/datasets/27x8mjm8k4/1';
const folder = '/data/reorder/retail-case/';
const amount = new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const signedAmount = new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'});

export default function RetailInventoryCase() {
  const [data, setData] = useState<{metadata: RetailCaseMetadata; scenarios: ReturnType<typeof runRetailInventoryCase>; evidence: TuningEvidence} | null>(null);
  const [rate, setRate] = useState('20');
  const [orderCost, setOrderCost] = useState('2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    try {
      const [sales, inventory, replay, metadataText, evidenceText] = await Promise.all(['sales.csv', 'inventory.csv', 'replay.csv', 'metadata.json', 'tuning-results.json'].map(async name => {
        const response = await fetch(folder + name);
        if (!response.ok) throw new Error('Could not load the retail files. Try again.');
        return response.text();
      }));
      const metadata: RetailCaseMetadata = JSON.parse(metadataText);
      const scenarios = runRetailInventoryCase(sales, inventory, replay, metadata);
      setData({metadata, scenarios, evidence: JSON.parse(evidenceText)});
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const percentage = Number(rate);
  const costPerLine = Number(orderCost);
  const validRate = rate.trim() !== '' && Number.isFinite(percentage) && percentage >= 0 && percentage <= 100;
  const validOrderCost = orderCost.trim() !== '' && Number.isFinite(costPerLine) && costPerLine >= 0;
  const validCosts = validRate && validOrderCost;
  const standard = data?.scenarios.find(scenario => scenario.leadDays === 7);

  return <section className="panel reorder-panel inventory-backtest" aria-labelledby="retail-case-heading">
    <div className="panel-heading">
      <div>
        <h2 id="retail-case-heading">Real retail backtest</h2>
        <p>Compare the two reorder policies using published sales, starting inventory and unit costs from one store.</p>
      </div>
      <button className="button primary" disabled={busy} onClick={load}>
        <ChartNoAxesCombined size={16}/>{busy ? 'Running…' : 'Run real retail backtest'}
      </button>
    </div>
    <div className="reorder-inputs retail-case-copy">
      <p>Jimmy Smith, Retail Transactions and Stocks Data (2026). <a className="text-button" href={sourceUrl} target="_blank" rel="noreferrer">Dataset and CC BY 4.0 licence</a></p>
      {error && <p className="reorder-error negative" role="alert">{error}</p>}
      {data && standard && <>
        <p role="status">Store {data.metadata.store} · {standard.from} to {standard.to} · {standard.days} days · {num(data.metadata.scoredSkus)} SKUs · {num(data.metadata.replayUnits)} recorded sales units</p>
        <div className="retail-case-cost-inputs">
          <label>Annual carrying-cost rate (%)
            <input type="number" value={rate} min={0} max={100} step="any" onChange={event => setRate(event.target.value)} aria-invalid={!validRate}/>
          </label>
          <label>Cost per SKU order line
            <input type="number" value={orderCost} min={0} step="any" onChange={event => setOrderCost(event.target.value)} aria-invalid={!validOrderCost}/>
          </label>
        </div>
        {!validRate && <p className="reorder-error negative" role="alert">Enter a rate from 0% to 100%.</p>}
        {!validOrderCost && <p className="reorder-error negative" role="alert">Enter a cost of zero or more per SKU order line.</p>}
        <p>Inventory values use the source’s unspecified currency. At a 7-day lead time, the tuned policy holds {amount.format(standard.meridianValue)} on average versus {amount.format(standard.baselineValue)} for the baseline, and has {num(standard.meridian.stockoutDays)} versus {num(standard.baseline.stockoutDays)} stockout SKU-days.</p>
        <p>The rates are assumptions. Total cost combines carrying and ordering costs. Positive savings mean the tuned policy costs less. The break-even rate is the cost per order line at which extra orders cancel the carrying savings.</p>
      </>}
    </div>
    {data && standard && <>
      <div className="reorder-table-wrap" role="region" aria-label="Real retail backtest comparison" tabIndex={0}>
        <table className="backtest-table retail-case-table">
          <thead><tr>
            <th scope="col">Assumed lead time</th><th scope="col">Policy</th><th scope="col">Stockout SKU-days</th>
            <th scope="col">Unfilled units</th><th scope="col">SKU order lines</th><th scope="col">Average stock units</th><th scope="col">Average stock value</th>
            <th scope="col">Total cost <small>{standard.days} days</small></th>
            <th scope="col">Net savings</th><th scope="col">Break-even <small>Per order line</small></th>
          </tr></thead>
          {data.scenarios.map(scenario => {
            const costs = validCosts ? compareInventoryCosts(
              {averageValue: scenario.baselineValue, orders: scenario.baseline.orders},
              {averageValue: scenario.meridianValue, orders: scenario.meridian.orders},
              scenario.days, percentage, costPerLine,
            ) : null;
            return <tbody key={scenario.leadDays}>
              <tr>
                <th scope="rowgroup" rowSpan={2}>{scenario.leadDays} days</th>
                <th scope="row">Meridian · tuned</th><td>{num(scenario.meridian.stockoutDays)}</td><td>{num(scenario.meridian.lostUnits)}</td><td>{num(scenario.meridian.orders)}</td>
                <td>{amount.format(scenario.meridian.averageInventory)}</td><td>{amount.format(scenario.meridianValue)}</td>
                <td>{costs ? <>{amount.format(costs.tuned.total)}<small>{amount.format(costs.tuned.carrying)} carrying + {amount.format(costs.tuned.ordering)} ordering</small></> : '—'}</td>
                <td rowSpan={2}>{costs ? signedAmount.format(costs.savings) : '—'}</td>
                <td rowSpan={2}>{costs?.breakEvenOrderCost != null ? amount.format(costs.breakEvenOrderCost) : '—'}</td>
              </tr>
              <tr>
                <th scope="row">Baseline · weekly</th><td>{num(scenario.baseline.stockoutDays)}</td><td>{num(scenario.baseline.lostUnits)}</td><td>{num(scenario.baseline.orders)}</td>
                <td>{amount.format(scenario.baseline.averageInventory)}</td><td>{amount.format(scenario.baselineValue)}</td>
                <td>{costs ? <>{amount.format(costs.baseline.total)}<small>{amount.format(costs.baseline.carrying)} carrying + {amount.format(costs.baseline.ordering)} ordering</small></> : '—'}</td>
              </tr>
            </tbody>;
          })}
        </table>
      </div>
      <details className="backtest-breakdown retail-case-copy" open>
        <summary>Results on three held-out stores</summary>
        <p>{data.evidence.holdoutFrom} to {data.evidence.holdoutTo} · {data.evidence.results[0].holdout.reduce((total, store) => total + store.skus, 0)} store-SKU series. Policy settings were selected using {data.evidence.selectionWindows} other store-periods.</p>
        <div className="reorder-table-wrap" role="region" aria-label="Held-out retail comparison" tabIndex={0}>
          <table className="backtest-table">
            <thead><tr><th scope="col">Lead time</th><th scope="col">Stockout SKU-days <small>Baseline → Tuned</small></th><th scope="col">Unfilled units <small>Baseline → Tuned</small></th><th scope="col">Average stock value <small>Baseline → Tuned</small></th><th scope="col">SKU order lines <small>Baseline → Tuned</small></th><th scope="col">Total cost <small>Baseline → Tuned</small></th><th scope="col">Net savings</th><th scope="col">Break-even <small>Per order line</small></th></tr></thead>
            <tbody>{data.evidence.results.map(result => {
              const total = (policy: 'baseline' | 'tuned', metric: 'stockouts' | 'unfilled' | 'averageValue' | 'orders') =>
                result.holdout.reduce((sum, store) => sum + store[policy][metric], 0);
              const baseline = {averageValue: total('baseline', 'averageValue'), orders: total('baseline', 'orders')};
              const tuned = {averageValue: total('tuned', 'averageValue'), orders: total('tuned', 'orders')};
              const costs = validCosts ? compareInventoryCosts(baseline, tuned, data.evidence.holdoutDays, percentage, costPerLine) : null;
              return <tr key={result.leadDays}><th scope="row">{result.leadDays} days</th>
                <td>{num(total('baseline', 'stockouts'))} → {num(total('tuned', 'stockouts'))}</td>
                <td>{num(total('baseline', 'unfilled'))} → {num(total('tuned', 'unfilled'))}</td>
                <td>{amount.format(baseline.averageValue)} → {amount.format(tuned.averageValue)}</td>
                <td>{num(baseline.orders)} → {num(tuned.orders)}</td>
                <td>{costs ? `${amount.format(costs.baseline.total)} → ${amount.format(costs.tuned.total)}` : '—'}</td>
                <td>{costs ? signedAmount.format(costs.savings) : '—'}</td>
                <td>{costs?.breakEvenOrderCost != null ? amount.format(costs.breakEvenOrderCost) : '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p><a className="text-button" href={folder + 'tuning-results.json'} download>Download per-store results</a></p>
      </details>
      <details className="backtest-breakdown retail-case-copy">
        <summary>Data selection and assumptions</summary>
        <p>The store was selected by sales volume in the 28 days before the replay. {num(data.metadata.scoredSkus)} of {num(data.metadata.candidateSkus)} SKUs with sales passed the stock coverage and unit-cost checks. Returns were excluded and days with no recorded sale were filled with zero.</p>
        <p>Both policies start from the same published stock levels, with no initial open orders and single-unit packs. Meridian reviews daily using 14 days of sales with a 7-day buffer at a 3-day lead time, a 50/50 blend of 7- and 21-day averages with a 9-day buffer at 7 days, and 14 days of sales with a 9-day buffer at 14 days. The baseline reviews weekly with a 7-day average and a 3-day buffer. Each SKU uses its snapshot unit cost.</p>
        <p>Recorded sales are a demand proxy. The source shows stock at or below zero on {num(data.metadata.observedAtOrBelowZero)} of {num(data.metadata.observedStockSkuDays)} observable replay SKU-days. Unobserved demand may have been higher. The baseline is a simulated policy.</p>
        <p>Carrying cost is average stock value × annual rate × replay days / 365. Ordering cost is charged when a positive quantity is ordered for a SKU. Several SKU lines can share a purchase order. The estimates exclude shared purchase-order costs, freight and lost margin.</p>
      </details>
    </>}
  </section>;
}
