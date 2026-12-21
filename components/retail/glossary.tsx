import {useState} from 'react';
import {Search} from 'lucide-react';
import {Dialog} from './ui';

type Term = [label: string, definition: string];
const terms: Record<string, Term[]> = {
  Inventory: [
    ['SKU', 'Your store’s code for a particular product or variant. Use the same code in sales files, stock counts, and orders.'],
    ['Stock snapshot', 'A count of what you physically had in stock on a specific date, typically after closing.'],
    ['On hand', 'Units physically in the store and available to sell.'],
    ['Incoming or still due', 'Units already ordered from a supplier that have yet to arrive.'],
    ['Stock position', 'On-hand units plus incoming units that the reorder calculation includes.'],
    ['Lead time', 'The number of days between placing an order and receiving it.'],
    ['Buffer stock', 'Extra stock held to cover unexpected demand or delays.'],
    ['Pack size', 'The number of units in a supplier’s pack. Meridian rounds suggested orders up to whole packs.'],
    ['Partial receipt', 'A delivery that fills only part of an order. A receipt records the units you actually received.'],
    ['Stockout', 'A period when demand could not be filled because there was too little stock. A stockout SKU-day counts one affected product on one day.'],
  ],
  'Sales and customers': [
    ['Gross merchandise sales', 'The value of positive product purchases before merchandise credits are deducted.'],
    ['Merchandise credits', 'Credit adjustments recorded for merchandise, such as returns. Meridian shows these separately from gross sales.'],
    ['Customer segment (RFM)', 'A group with similar buying habits, based on how recently customers bought, how often they bought, and how much they spent.'],
    ['Cohort', 'Customers first seen buying in the same period. Cohort charts show how many of them return later.'],
    ['Market basket', 'The products bought together in a single customer order.'],
    ['Support', 'The share of customer orders that contain all products in a rule.'],
    ['Confidence', 'Among orders containing the first product or group, the share that also contain the suggested product.'],
    ['Lift', 'How much more often products appear together than expected from how often customers buy them separately. Lift above 1 indicates a positive association.'],
  ],
  'Forecasts and costs': [
    ['Forecast', 'An estimate of future sales based on earlier sales patterns.'],
    ['Baseline', 'A simple comparison rule. Meridian uses it to check whether a more involved approach improves the result.'],
    ['Backtest', 'A replay on historical data to see how a forecasting or ordering rule would have performed.'],
    ['Forecast error (WAPE)', 'Total absolute forecast error divided by total actual sales, expressed as a percentage. Lower is better on the same dates.'],
    ['Carrying cost', 'The estimated expense of holding inventory, such as storage and capital tied up in stock.'],
    ['Ordering cost', 'An assumed cost to place a SKU order line in the backtest.'],
    ['Break-even', 'The point at which estimated costs and benefits balance.'],
  ],
};

export default function Glossary({page, close, openMethod}: {page: string; close: () => void; openMethod: () => void}) {
  const [query, setQuery] = useState('');
  const filter = query.trim().toLowerCase();
  const first = /Reorder|Purchase/.test(page) ? 'Inventory' : /Forecast|Business/.test(page) ? 'Forecasts and costs' : 'Sales and customers';
  const groups = [first, ...Object.keys(terms).filter(group => group !== first)].map(group => ({
    group, matches: terms[group].filter(term => term.some(value => value.toLowerCase().includes(filter))),
  })).filter(entry => entry.matches.length);

  return <Dialog title="Meridian glossary" subtitle="Plain-language explanations for terms you’ll see in the workspace." onClose={close} wide>
    <label className="glossary-search"><Search size={17} aria-hidden="true"/>
      <input aria-label="Find a term" type="search" placeholder="Search for lead time, lift, or forecast error" value={query} onChange={e => setQuery(e.target.value)}/>
    </label>
    <div className="glossary-groups">
      {!groups.length && <p role="status">No matching terms. Try a different word.</p>}
      {groups.map(({group, matches}) => <section key={group} className="glossary-group">
        <h3>{group}</h3><dl>{matches.map(([label, definition]) => <div key={label}><dt>{label}</dt><dd>{definition}</dd></div>)}</dl>
      </section>)}
    </div>
    <div className="modal-actions"><button className="button" onClick={openMethod}>View data and methodology</button>
      <button className="button primary" onClick={close}>Done</button></div>
  </Dialog>;
}
