import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {purchaseOrderStatus, purchaseStockAdjustments, sortPurchaseOrders} from '../lib/purchase-orders.ts';
import {buildReorderPlan, orderDraftColumns, validateReorderInput} from '../lib/reorder.ts';
import {planFromSnapshot} from '../lib/inventory-snapshots.ts';
import {reorderAction, reorderDatasetId} from '../lib/reorder-action.ts';
import {backtestInventory} from '../lib/inventory-backtest.ts';
import {compareInventoryCosts, retailTuningCosts, runRetailInventoryCase} from '../lib/retail-inventory-case.ts';

const sales = readFileSync(new URL('../public/data/reorder/meridian-sample-sales.csv', import.meta.url), 'utf8');
const inventory = readFileSync(new URL('../public/data/reorder/meridian-sample-inventory.csv', import.meta.url), 'utf8');
const replay = readFileSync(new URL('../public/data/reorder/meridian-sample-replay.csv', import.meta.url), 'utf8');

test('order attention prioritizes overdue and upcoming deliveries while excluding drafts and sample orders', () => {
  const entry = {placedOn: '2026-10-28', expectedOn: '2026-11-01', sample: false, lines: [{sku: 'KETTLE-01', quantity: 42}],
    receipts: [{sku: 'KETTLE-01', units: 18}]};
  const orders = sortPurchaseOrders([
    {...entry, id: 'sample', sample: true},
    {...entry, id: 'later', expectedOn: '2026-11-14'},
    {...entry, id: 'draft', placedOn: null, receipts: []},
    {...entry, id: 'due', expectedOn: '2026-11-05'},
    {...entry, id: 'late'},
    {...entry, id: 'received', receipts: [{sku: 'KETTLE-01', units: 42}]},
  ], '2026-11-02');
  assert.deepEqual(orders.filter(row => row.attention).map(({order, attention, unitsDue}) => [order.id, attention, unitsDue]), [
    ['late', 'overdue', 24], ['due', 'due-soon', 24], ['later', 'partial', 24],
  ]);
});

test('sample purchase receipts move kettles from incoming to on hand without double counting', () => {
  const order = {
    id: 'sample', sample: true, snapshotDate: '2026-10-28', expectedOn: '2026-11-01',
    placedOn: null, lines: [{sku: 'KETTLE-01', quantity: 42}], receipts: [],
  };
  const kettle = () => buildReorderPlan(sales, inventory, purchaseStockAdjustments([order], order.id))
    .rows.find(row => row.sku === 'KETTLE-01');
  assert.equal(purchaseOrderStatus(order), 'Draft');
  assert.equal(kettle().suggestedUnits, 42);
  order.placedOn = order.snapshotDate;
  assert.equal(purchaseOrderStatus(order), 'Ordered');
  assert.deepEqual([kettle().onHand, kettle().incoming, kettle().suggestedUnits], [12, 50, 0]);
  order.receipts.push({sku: 'KETTLE-01', units: 18, receivedOn: '2026-11-01'});
  assert.equal(purchaseOrderStatus(order), 'Partially received');
  assert.deepEqual([kettle().onHand, kettle().incoming, kettle().suggestedUnits], [30, 32, 0]);
  order.receipts.push({sku: 'KETTLE-01', units: 24, receivedOn: '2026-11-02'});
  assert.equal(purchaseOrderStatus(order), 'Received');
  assert.deepEqual([kettle().onHand, kettle().incoming, kettle().suggestedUnits], [54, 8, 0]);
  assert.deepEqual(purchaseStockAdjustments([order])('KETTLE-01', '2026-11-02', '2026-11-07'), {received: 0, incoming: 0});
});

test('real replanning adds only confirmed stock still due at the snapshot within lead time', () => {
  const order = {
    id: 'real', sample: false, placedOn: '2026-10-28', expectedOn: '2026-11-01',
    lines: [{sku: 'KETTLE-01', quantity: 42}],
    receipts: [{sku: 'KETTLE-01', units: 18, receivedOn: '2026-10-30'}],
  };
  const adjustments = purchaseStockAdjustments([order]);
  assert.deepEqual(adjustments('KETTLE-01', '2026-10-27', '2026-11-01'), {received: 0, incoming: 0});
  assert.deepEqual(adjustments('KETTLE-01', '2026-10-28', '2026-10-31'), {received: 0, incoming: 0});
  assert.deepEqual(adjustments('KETTLE-01', '2026-10-28', '2026-11-02'), {received: 0, incoming: 42});
  assert.deepEqual(adjustments('KETTLE-01', '2026-10-30', '2026-11-04'), {received: 0, incoming: 24});
  assert.deepEqual(adjustments('FILTER-02', '2026-10-30', '2026-11-04'), {received: 0, incoming: 0});
});

test('saved snapshots add a partial receipt once, including when a new end-of-day count contains it', () => {
  const snapshot = {id: 'initial', asOf: '2026-10-28', sample: true, sales, inventory};
  const kettle = plan => plan.rows.find(row => row.sku === 'KETTLE-01');
  const counts = plan => [kettle(plan).onHand, kettle(plan).incoming, kettle(plan).suggestedUnits];
  const order = {
    id: 'sample-order', snapshotDate: snapshot.asOf, sample: true, placedOn: snapshot.asOf, expectedOn: '2026-10-29',
    lines: [{sku: 'KETTLE-01', quantity: 42}], receipts: [{sku: 'KETTLE-01', units: 18, receivedOn: '2026-10-29'}],
  };
  const orders = [order, {...order, id: 'store-order', sample: false}, {...order, id: 'unrelated-sample'}];

  assert.deepEqual(counts(planFromSnapshot(snapshot, orders, snapshot.asOf)), [12, 8, 42]);
  assert.deepEqual(counts(planFromSnapshot(snapshot, orders, snapshot.asOf, order.id)), [12, 50, 0]);
  assert.deepEqual(counts(planFromSnapshot(snapshot, orders, '2026-10-29', order.id)), [30, 32, 0]);
  assert.deepEqual(counts(planFromSnapshot(snapshot, orders, '2026-10-29', order.id)), [30, 32, 0]);

  const newer = {...snapshot, id: 'next-count', asOf: '2026-10-29',
    inventory: inventory.replaceAll('2026-10-28', '2026-10-29').replace('Kettle,12,8', 'Kettle,30,8'),
    sales: sales.trimEnd() + '\n2026-10-29,KETTLE-01,4\n',
  };
  assert.deepEqual(counts(planFromSnapshot(newer, orders, '2026-10-29', order.id)), [30, 32, 6]);
  assert.deepEqual(counts(planFromSnapshot({...newer, sample: false}, orders, '2026-10-29')), [30, 32, 6]);
  assert.throws(() => planFromSnapshot(newer, orders, '2026-10-28'), /on or after/);
  assert.throws(() => planFromSnapshot(newer, orders, '2026-10-29', 'store-order'), /sample order/);
});

test('saved counts include later placed stock within the planning lead time and ignore drafts and future receipts', () => {
  const snapshot = {id: 'store', asOf: '2026-10-28', sample: false, sales, inventory};
  const entry = {sample: false, placedOn: '2026-10-29', expectedOn: '2026-11-04',
    lines: [{sku: 'KETTLE-01', quantity: 42}], receipts: [{sku: 'KETTLE-01', units: 18, receivedOn: '2026-10-31'}]};
  const orders = [
    {...entry, id: 'later-delivery'},
    {...entry, id: 'draft', placedOn: null},
    {...entry, id: 'sample', sample: true},
    {...entry, id: 'future-order', placedOn: '2026-11-01'},
  ];
  const counts = date => {
    const row = planFromSnapshot(snapshot, orders, date).rows.find(row => row.sku === 'KETTLE-01');
    return [row.onHand, row.incoming];
  };
  assert.deepEqual(counts('2026-10-29'), [12, 8]);
  assert.deepEqual(counts('2026-10-30'), [12, 50]);
  assert.deepEqual(counts('2026-10-31'), [30, 32]);
});

test('the cost-tuned candidate matches the published replay and saves at five per order line', () => {
  const readCaseFile = name => readFileSync(new URL(`../public/data/reorder/retail-case/${name}`, import.meta.url), 'utf8');
  const source = JSON.parse(readCaseFile('metadata.json'));
  const evidence = JSON.parse(readCaseFile('cost-tuning-results.json'));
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
  assert.equal(reduction.toFixed(2), '1110.78');
  const estimate = (run, orderCost) => compareInventoryCosts(
    {averageValue: run.baselineValue, orders: run.baseline.orders},
    {averageValue: run.meridianValue, orders: run.meridian.orders},
    run.days, retailTuningCosts.annualRatePercent, orderCost,
  );
  assert.equal(estimate(scenario, 0).savings.toFixed(2), '51.13');
  const costs = estimate(scenario, retailTuningCosts.costPerOrderLine);
  assert.equal(costs.baseline.total.toFixed(2), '1279.09');
  assert.equal(costs.tuned.total.toFixed(2), '1277.97');
  assert.equal(costs.savings.toFixed(2), '1.13');
  assert.equal(costs.breakEvenOrderCost.toFixed(2), '5.11');
  assert.ok(Math.abs(estimate(scenario, costs.breakEvenOrderCost).savings) < 1e-9);
  assert.equal(estimate(scenario, 6).savings.toFixed(2), '-8.87');
  for (const [index, run] of scenarios.entries()) {
    const {tuned, previous} = evidence.results[index].original;
    assert.equal(run.meridian.orders, tuned.orders);
    assert.equal(run.meridian.stockoutDays, tuned.stockouts);
    assert.equal(run.meridian.lostUnits, tuned.unfilled);
    assert.ok(Math.abs(run.meridianValue - tuned.averageValue) < 1e-9);
    assert.ok(tuned.stockouts <= Math.min(run.baseline.stockoutDays, previous.stockouts));
    assert.ok(tuned.unfilled <= Math.min(run.baseline.lostUnits, previous.unfilled));
  }
});

test('the seven-day candidate lowers costs against the baseline on each final test store without hurting service', () => {
  const evidence = JSON.parse(readFileSync(new URL('../public/data/reorder/retail-case/cost-tuning-results.json', import.meta.url), 'utf8'));
  const {annualRatePercent, costPerOrderLine} = retailTuningCosts;
  assert.deepEqual(evidence.costs, retailTuningCosts);
  const {holdout} = evidence.results.find(result => result.leadDays === 7);
  assert.equal(holdout.length, 6);
  let savings = 0;
  let againstPrevious = 0;
  for (const {baseline, previous, tuned} of holdout) {
    assert.ok(tuned.stockouts <= Math.min(baseline.stockouts, previous.stockouts));
    assert.ok(tuned.unfilled <= Math.min(baseline.unfilled, previous.unfilled));
    const result = compareInventoryCosts(baseline, tuned, evidence.holdoutDays, annualRatePercent, costPerOrderLine);
    assert.ok(result.savings > 0);
    savings += result.savings;
    againstPrevious += compareInventoryCosts(previous, tuned, evidence.holdoutDays, annualRatePercent, costPerOrderLine).savings;
  }
  assert.equal(savings.toFixed(2), '222.07');
  assert.equal(againstPrevious.toFixed(2), '-4.18');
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
