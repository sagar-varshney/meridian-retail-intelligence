import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildReorderPlan, orderDraftColumns, validateReorderInput} from '../lib/reorder.ts';
import {reorderAction, reorderDatasetId} from '../lib/reorder-action.ts';
import {backtestInventory} from '../lib/inventory-backtest.ts';
import {compareInventoryCosts, runRetailInventoryCase} from '../lib/retail-inventory-case.ts';

const sales = readFileSync(new URL('../public/data/reorder/meridian-sample-sales.csv', import.meta.url), 'utf8');
const inventory = readFileSync(new URL('../public/data/reorder/meridian-sample-inventory.csv', import.meta.url), 'utf8');
const replay = readFileSync(new URL('../public/data/reorder/meridian-sample-replay.csv', import.meta.url), 'utf8');

test('the tuned policy lowers inventory value without worse service on the original retail case', () => {
  const readCaseFile = name => readFileSync(new URL(`../public/data/reorder/retail-case/${name}`, import.meta.url), 'utf8');
  const source = JSON.parse(readCaseFile('metadata.json'));
  const scenarios = runRetailInventoryCase(readCaseFile('sales.csv'), readCaseFile('inventory.csv'), readCaseFile('replay.csv'), source);
  assert.equal(source.scoredSkus, 109);
  assert.deepEqual(scenarios.map(scenario => scenario.leadDays), [3, 7, 14]);
  const scenario = scenarios[1];
  assert.equal(scenario.days, 84);
  assert.equal(scenario.meridian.stockoutDays, 3);
  assert.equal(scenario.baseline.stockoutDays, 6);
  assert.equal(scenario.meridian.lostUnits, 3);
  assert.equal(scenario.baseline.lostUnits, 7);
  const reduction = scenario.baselineValue - scenario.meridianValue;
  assert.equal(reduction.toFixed(2), '1256.53');
  const estimate = (run, orderCost) => compareInventoryCosts(
    {averageValue: run.baselineValue, orders: run.baseline.orders},
    {averageValue: run.meridianValue, orders: run.meridian.orders},
    run.days, 20, orderCost,
  );
  assert.equal(estimate(scenario, 0).savings.toFixed(2), '57.84');
  const costs = estimate(scenario, 2);
  assert.equal(costs.baseline.total.toFixed(2), '910.09');
  assert.equal(costs.tuned.total.toFixed(2), '880.26');
  assert.equal(costs.savings.toFixed(2), '29.84');
  assert.equal(costs.breakEvenOrderCost.toFixed(2), '4.13');
  assert.ok(Math.abs(estimate(scenario, costs.breakEvenOrderCost).savings) < 1e-9);
  assert.equal(estimate(scenario, 5).savings.toFixed(2), '-12.16');
  assert.ok(scenarios.every(run => estimate(run, 2).savings > 0));
  assert.ok(scenarios.every(run => run.meridian.stockoutDays <= run.baseline.stockoutDays &&
    run.meridian.lostUnits <= run.baseline.lostUnits && run.meridianValue < run.baselineValue));
});

test('all three held-out stores meet the service and inventory conditions at each tested lead time', () => {
  const evidence = JSON.parse(readFileSync(new URL('../public/data/reorder/retail-case/tuning-results.json', import.meta.url), 'utf8'));
  for (const {holdout} of evidence.results) {
    assert.equal(holdout.length, 3);
    for (const {baseline, tuned} of holdout) {
      assert.ok(tuned.averageValue < baseline.averageValue);
      assert.ok(tuned.stockouts <= baseline.stockouts);
      assert.ok(tuned.unfilled <= baseline.unfilled);
      assert.ok(compareInventoryCosts(baseline, tuned, evidence.holdoutDays, 20, 2).savings > 0);
    }
  }
});

test('the cost comparison credits fewer SKU order lines and handles equal order counts', () => {
  const baseline = {averageValue: 100, orders: 10};
  const tuned = {averageValue: 80, orders: 7};
  assert.equal(compareInventoryCosts(baseline, tuned, 365, 20, 2).savings, 10);
  assert.equal(compareInventoryCosts(baseline, tuned, 365, 20, 2).breakEvenOrderCost, null);
  assert.equal(compareInventoryCosts(baseline, {...tuned, orders: 10}, 365, 20, 2).savings, 4);
});

test('the sample replays the same 42 days for both policies and reports comparable totals', () => {
  const result = backtestInventory(buildReorderPlan(sales, inventory), sales, replay);
  assert.equal(result.days, 42);
  assert.equal(result.rows.length, 4);
  assert.deepEqual(result.excluded, [{sku: 'PAPER-05', reason: 'Incomplete 28-day sales history.'}]);
  assert.equal(result.meridian.stockoutDays, 4);
  assert.equal(result.baseline.stockoutDays, 4);
  assert.equal(result.meridian.lostUnits, 17);
  assert.equal(result.baseline.lostUnits, 17);
  assert.equal(result.meridian.averageInventory.toFixed(2), '78.69');
  assert.equal(result.baseline.averageInventory.toFixed(2), '78.31');
});

test('orders cannot see future demand or arrive before their lead time', () => {
  const stock = 'as_of,sku,product,on_hand,incoming_units,lead_time_days,pack_size\n2026-10-28,TEST,Test SKU,0,2,2,2';
  const history = 'date,sku,units_sold\n' +
    Array.from({length: 28}, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')},TEST,0`).join('\n');
  const demand = 'date,sku,units_sold\n2026-10-29,TEST,3\n2026-10-30,TEST,1\n2026-10-31,TEST,1\n' +
    '2026-11-01,TEST,0\n2026-11-02,TEST,0\n2026-11-03,TEST,0\n2026-11-04,TEST,0';
  const result = backtestInventory(buildReorderPlan(history, stock), history, demand);
  assert.deepEqual(result.meridian, {stockoutDays: 1, averageInventory: 1 / 7, lostUnits: 3, orders: 0});
  assert.deepEqual(result.baseline, result.meridian);
});

test('the backtest rejects overlapping and too-short replays and excludes gaps', () => {
  const plan = buildReorderPlan(sales, inventory);
  assert.throws(() => backtestInventory(plan, sales, replay.replace('2026-10-29', '2026-10-28')), /after the inventory snapshot/);
  assert.throws(() => backtestInventory(plan, sales, replay.split('\n').slice(0, 6).join('\n')), /between 7 and 365/);
  const gapped = replay.split('\n').filter(line => !line.startsWith('2026-10-29,KETTLE-01,')).join('\n');
  assert.ok(backtestInventory(plan, sales, gapped).excluded.some(row => row.sku === 'KETTLE-01' && row.reason.includes('2026-10-29')));
});

test('upload validation identifies an exported draft in either file slot', () => {
  const draft = '\uFEFF' + orderDraftColumns.map(column => `"${column}"`).join(',') +
    '\r\n"2026-10-28","KETTLE-01","Stovetop Kettle","42","48","6"';
  assert.doesNotThrow(() => validateReorderInput(sales, 'sales'));
  assert.doesNotThrow(() => validateReorderInput(inventory, 'inventory'));
  assert.throws(() => validateReorderInput(draft, 'sales'), /exported order draft.*daily sales CSV/);
  assert.throws(() => validateReorderInput(draft, 'inventory'), /exported order draft.*inventory CSV/);
  assert.throws(() => validateReorderInput(inventory, 'sales'), /missing columns: date, units_sold/);
  assert.throws(() => buildReorderPlan(sales, draft), /exported order draft/);
});

test('sample files join SKUs and apply lead time, stock position and pack rounding', () => {
  const plan = buildReorderPlan(sales, inventory);
  assert.equal(plan.asOf, '2026-10-28');
  assert.equal(plan.salesFrom, '2026-10-01');
  assert.equal(plan.rows.length, 5);
  const rows = new Map(plan.rows.map(row => [row.sku, row]));
  assert.equal(rows.get('KETTLE-01').unitsSold, 112);
  assert.equal(rows.get('KETTLE-01').targetUnits, 60);
  assert.equal(rows.get('KETTLE-01').inventoryPosition, 20);
  assert.equal(rows.get('KETTLE-01').shortfall, 40);
  assert.equal(rows.get('KETTLE-01').suggestedUnits, 42);
  assert.equal(rows.get('FILTER-02').suggestedUnits, 24);
  assert.equal(rows.get('MUG-03').status, 'hold');
  assert.equal(rows.get('TIN-04').suggestedUnits, 0);
  assert.equal(rows.get('PAPER-05').status, 'needs-data');
  assert.deepEqual(rows.get('PAPER-05').missingDates, ['2026-10-09']);
});

test('a reviewed reorder carries its own board source and preserves suggested and approved quantities', () => {
  const plan = buildReorderPlan(sales, inventory);
  const kettle = plan.rows.find(row => row.sku === 'KETTLE-01');
  const draft = reorderAction(plan, kettle, 48);
  assert.equal(draft.datasetId, reorderDatasetId);
  assert.match(draft.description, /48 units.*SKU KETTLE-01/);
  assert.match(draft.evidence, /Inventory snapshot 2026-10-28/);
  assert.match(draft.evidence, /Suggested: 42 units after pack rounding. Reviewed: 48 units/);
  assert.throws(() => reorderAction(plan, kettle, 41), /full packs/);
  assert.throws(() => reorderAction(plan, kettle, 0), /positive/);
});

test('dates before the window are ignored and unmatched recent sales are flagged', () => {
  const original = buildReorderPlan(sales, inventory);
  const extended = buildReorderPlan(sales + '2026-09-30,KETTLE-01,100\n2026-10-02,UNKNOWN,3\n', inventory);
  assert.deepEqual(extended.rows.find(row => row.sku === 'KETTLE-01'), original.rows.find(row => row.sku === 'KETTLE-01'));
  assert.equal(extended.rows.find(row => row.sku === 'UNKNOWN').reason, 'missing-inventory');
});

test('the importer rejects duplicate, future, invalid and ambiguous records', () => {
  assert.throws(() => buildReorderPlan(sales + '2026-10-28,KETTLE-01,1\n', inventory), /duplicates/);
  assert.throws(() => buildReorderPlan(sales + '2026-10-29,KETTLE-01,1\n', inventory), /after the inventory snapshot/);
  assert.throws(() => buildReorderPlan(sales + '2026-09-31,KETTLE-01,1\n', inventory), /calendar date/);
  assert.throws(() => buildReorderPlan(sales + '2026-10-12,NEW,\n', inventory), /units_sold must be a whole number/);
  assert.throws(() => buildReorderPlan(sales, inventory.replace(',12,8,5,6', ',12,8,5,0')), /pack_size must be a whole number from 1/);
  assert.throws(() => buildReorderPlan(sales, inventory + inventory.split('\n')[1] + '\n'), /repeats SKU/);
  assert.throws(() => buildReorderPlan(sales, inventory.replace('2026-10-28,KETTLE', '2026-10-27,KETTLE')), /one snapshot date/);
  assert.throws(() => buildReorderPlan(sales.replace('units_sold', 'units'), inventory), /missing columns: units_sold/);
  assert.throws(() => buildReorderPlan(sales.replace('sku,units_sold', 'sku,SKU,units_sold'), inventory), /unique/);
});
