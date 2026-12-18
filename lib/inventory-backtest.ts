import {baselinePolicy, historyDays, millisecondsPerDay, parseDate, policyForLeadTime, readDailySales, replenishment, type ReorderPlan, type ReorderPolicy, type ReorderRow} from './reorder.ts';

export const inventoryBacktestPolicy = {minimumDays: 7, maximumDays: 365};

type Stock = Exclude<ReorderRow, {status: 'needs-data'}>;
export type InventoryMetrics = {stockoutDays: number; averageInventory: number; lostUnits: number; orders: number};
type BacktestSku = {sku: string; product: string; meridian: InventoryMetrics; baseline: InventoryMetrics};

export function simulateInventory(stock: Pick<Stock, 'leadDays' | 'incoming' | 'onHand' | 'packSize'>, history: number[], demand: number[], policy: ReorderPolicy): InventoryMetrics {
  // Orders are placed at the previous close. Zero- and one-day lead times arrive before the next day's sales.
  const delay = Math.max(0, stock.leadDays - 1);
  const arrivals = Array<number>(demand.length + delay).fill(0);
  arrivals[delay] = stock.incoming;
  let pending = stock.incoming;
  let onHand = stock.onHand;
  let stockoutDays = 0;
  let inventorySum = 0;
  let lostUnits = 0;
  let orders = 0;
  const sales = [...history, ...demand];

  for (let day = 0; day < demand.length; day++) {
    if (day % policy.reviewDays === 0) {
      const decision = history.length + day;
      const {suggestedUnits} = replenishment(sales.slice(decision - policy.window, decision), stock.leadDays, onHand + pending, stock.packSize, policy);
      if (suggestedUnits > 0) orders++;
      arrivals[day + delay] += suggestedUnits;
      pending += suggestedUnits;
    }
    onHand += arrivals[day];
    pending -= arrivals[day];
    const fulfilled = Math.min(onHand, demand[day]);
    if (fulfilled < demand[day]) stockoutDays++;
    lostUnits += demand[day] - fulfilled;
    onHand -= fulfilled;
    inventorySum += onHand;
  }

  return {stockoutDays, averageInventory: inventorySum / demand.length, lostUnits, orders};
}

export function backtestInventory(plan: ReorderPlan, historyCsv: string, demandCsv: string, selectPolicy = policyForLeadTime) {
  const history = readDailySales(historyCsv, 'Daily sales');
  const demand = readDailySales(demandCsv, 'Replay demand');
  const snapshotDay = parseDate(plan.asOf, 'Inventory snapshot');
  const start = snapshotDay + millisecondsPerDay;
  let first = Infinity;
  let end = start;
  for (const skuDemand of demand.values()) {
    for (const day of skuDemand.keys()) {
      if (day < start) throw new Error('Replay demand must be dated after the inventory snapshot.');
      first = Math.min(first, day);
      end = Math.max(end, day);
    }
  }

  if (first !== start) throw new Error('Start the replay on the day after the inventory snapshot.');
  const days = (end - start) / millisecondsPerDay + 1;
  const {minimumDays, maximumDays} = inventoryBacktestPolicy;
  if (days < minimumDays || days > maximumDays) {
    throw new Error(`Include between ${minimumDays} and ${maximumDays} replay days.`);
  }
  const rows: BacktestSku[] = [];
  const excluded: {sku: string; reason: string}[] = [];
  for (const row of plan.rows) {
    if (row.status === 'needs-data') {
      excluded.push({sku: row.sku, reason: row.reason === 'missing-sales' ? 'Incomplete 28-day sales history.' : 'Missing inventory snapshot.'});
      continue;
    }

    const demandByDay = demand.get(row.sku);
    const replay = Array.from({length: days}, (_, day) => demandByDay?.get(start + day * millisecondsPerDay));
    const firstGap = replay.indexOf(undefined);
    if (firstGap !== -1) {
      excluded.push({sku: row.sku, reason: `Missing replay demand on ${new Date(start + firstGap * millisecondsPerDay).toISOString().slice(0, 10)}.`});
      continue;
    }

    const salesByDay = history.get(row.sku);
    const training = Array.from({length: historyDays}, (_, day) =>
      salesByDay?.get(start - (historyDays - day) * millisecondsPerDay));
    if (!training.every(units => units !== undefined) || !replay.every(units => units !== undefined)) {
      throw new Error(`The sales history for ${row.sku} changed. Regenerate the recommendations first.`);
    }

    rows.push({
      sku: row.sku,
      product: row.product,
      meridian: simulateInventory(row, training, replay, selectPolicy(row.leadDays)),
      baseline: simulateInventory(row, training, replay, baselinePolicy),
    });
  }
  const knownSkus = new Set(plan.rows.map(row => row.sku));
  for (const sku of demand.keys()) {
    if (!knownSkus.has(sku)) excluded.push({sku, reason: 'Missing inventory snapshot or sales history.'});
  }

  function totals(policy: 'meridian' | 'baseline') {
    return rows.reduce((sum, row) => ({
      stockoutDays: sum.stockoutDays + row[policy].stockoutDays,
      averageInventory: sum.averageInventory + row[policy].averageInventory,
      lostUnits: sum.lostUnits + row[policy].lostUnits,
      orders: sum.orders + row[policy].orders,
    }), {stockoutDays: 0, averageInventory: 0, lostUnits: 0, orders: 0});
  }

  return {
    from: new Date(start).toISOString().slice(0, 10),
    to: new Date(end).toISOString().slice(0, 10),
    days, rows, excluded, meridian: totals('meridian'), baseline: totals('baseline'),
  };
}

export type InventoryBacktest = ReturnType<typeof backtestInventory>;
