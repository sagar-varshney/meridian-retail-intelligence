import {useState} from 'react';
import {ChartNoAxesCombined} from 'lucide-react';
import {runRetailInventoryCase, type RetailCaseMetadata} from '@/lib/retail-inventory-case';
import {num} from '@/lib/retail';

const sourceUrl = 'https://data.mendeley.com/datasets/27x8mjm8k4/1';
const folder = '/data/reorder/retail-case/';
const amount = new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2});

export default function RetailInventoryCase() {
  const [data, setData] = useState<{metadata: RetailCaseMetadata; scenarios: ReturnType<typeof runRetailInventoryCase>} | null>(null);
  const [rate, setRate] = useState('20');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    try {
      const [sales, inventory, replay, metadataText] = await Promise.all(['sales.csv', 'inventory.csv', 'replay.csv', 'metadata.json'].map(async name => {
        const response = await fetch(folder + name);
        if (!response.ok) throw new Error('Could not load the retail files. Try again.');
        return response.text();
      }));
      const metadata: RetailCaseMetadata = JSON.parse(metadataText);
      const scenarios = runRetailInventoryCase(sales, inventory, replay, metadata);
      setData({metadata, scenarios});
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const percentage = Number(rate);
  const validRate = rate.trim() !== '' && Number.isFinite(percentage) && percentage >= 0 && percentage <= 100;
  const standard = data?.scenarios[1];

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
        <label className="retail-case-rate">Annual carrying-cost rate (%)
          <input type="number" value={rate} min={0} max={100} step="any" onChange={event => setRate(event.target.value)} aria-invalid={!validRate}/>
        </label>
        {!validRate && <p className="reorder-error negative" role="alert">Enter a rate from 0% to 100%.</p>}
        <p>Inventory values use the source’s unspecified currency. With a 7-day lead time, Meridian averages <strong>{amount.format(standard.baselineValue - standard.meridianValue)} less in stock value</strong> and records <strong>{num(standard.meridian.stockoutDays - standard.baseline.stockoutDays)} additional stockout SKU-days</strong>.</p>
        <p>Estimated carrying-cost reduction equals the difference in average inventory value × annual rate × {standard.days}/365. The calculation excludes lost margin, ordering costs and other effects on profit.</p>
      </>}
    </div>
    {data && standard && <>
      <div className="reorder-table-wrap" role="region" aria-label="Real retail backtest comparison" tabIndex={0}>
        <table className="backtest-table retail-case-table">
          <thead><tr>
            <th scope="col">Assumed lead time</th><th scope="col">Policy</th><th scope="col">Stockout SKU-days</th>
            <th scope="col">Unfilled units</th><th scope="col">Average stock units</th><th scope="col">Average stock value</th>
            <th scope="col">Carrying-cost reduction ({standard.days} days)</th>
          </tr></thead>
          {data.scenarios.map(scenario => <tbody key={scenario.leadDays}>
            <tr>
              <th scope="rowgroup" rowSpan={2}>{scenario.leadDays} days</th>
              <th scope="row">Meridian · 28-day average</th><td>{num(scenario.meridian.stockoutDays)}</td><td>{num(scenario.meridian.lostUnits)}</td>
              <td>{amount.format(scenario.meridian.averageInventory)}</td><td>{amount.format(scenario.meridianValue)}</td>
              <td rowSpan={2}>{validRate ? amount.format((scenario.baselineValue - scenario.meridianValue) * percentage / 100 * scenario.days / 365) : '—'}</td>
            </tr>
            <tr>
              <th scope="row">Baseline · 7-day average</th><td>{num(scenario.baseline.stockoutDays)}</td><td>{num(scenario.baseline.lostUnits)}</td>
              <td>{amount.format(scenario.baseline.averageInventory)}</td><td>{amount.format(scenario.baselineValue)}</td>
            </tr>
          </tbody>)}
        </table>
      </div>
      <details className="backtest-breakdown retail-case-copy">
        <summary>Data selection and assumptions</summary>
        <p>The store was selected by sales volume in the 28 days before the replay. {num(data.metadata.scoredSkus)} of {num(data.metadata.candidateSkus)} SKUs with sales passed the stock coverage and unit-cost checks. Returns were excluded and days with no recorded sale were filled with zero.</p>
        <p>Both policies start from the same published stock levels. The replay assumes no initial open orders, single-unit packs, and the same weekly review and three-day buffer. Each SKU is valued at its published snapshot unit cost throughout.</p>
        <p>Recorded sales are a demand proxy. The source shows stock at or below zero on {num(data.metadata.observedAtOrBelowZero)} of {num(data.metadata.observedStockSkuDays)} observable replay SKU-days. Unobserved demand may have been higher. The baseline is a simulated policy and the estimated holding-cost reductions apply to this sample.</p>
      </details>
    </>}
  </section>;
}
