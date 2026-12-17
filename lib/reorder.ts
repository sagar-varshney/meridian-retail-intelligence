import {parseCSV} from './import-analysis.ts';

export const reorderPolicy = {historyDays: 28, reviewDays: 7, bufferDays: 3};
export const reorderLimits = {bytes: 3_000_000, rows: 20_000};
export const salesColumns = ['date', 'sku', 'units_sold'] as const;
export const inventoryColumns = ['as_of', 'sku', 'product', 'on_hand', 'incoming_units', 'lead_time_days', 'pack_size'] as const;
export const orderDraftColumns = ['as_of', 'sku', 'product', 'suggested_units', 'reviewed_units', 'pack_size'] as const;

const inputFiles = {
  sales: {columns: salesColumns, label: 'Daily sales'},
  inventory: {columns: inventoryColumns, label: 'Inventory'},
};

export type ReorderInput = keyof typeof inputFiles;

const millisecondsPerDay = 86_400_000;
const maxUnits = 1_000_000;

type Stock = {
  product: string;
  onHand: number;
  incoming: number;
  leadDays: number;
  packSize: number;
};

export type ReorderRow =
  | {sku: string; product: string; status: 'needs-data'; reason: 'missing-inventory' | 'missing-sales'; missingDates: string[]}
  | (Stock & {
    sku: string;
    status: 'reorder' | 'hold';
    unitsSold: number;
    inventoryPosition: number;
    coverageDays: number;
    targetUnits: number;
    shortfall: number;
    suggestedUnits: number;
  });

export type ReorderPlan = {asOf: string; salesFrom: string; rows: ReorderRow[]};

function readTable<const Header extends readonly string[]>(csv: string, columns: Header, label: string) {
  if (new TextEncoder().encode(csv).byteLength > reorderLimits.bytes) {
    throw new Error(`${label} CSV exceeds 3 MB.`);
  }
  let parsed: string[][];
  try {
    parsed = parseCSV(csv);
  } catch (error) {
    throw new Error(`${label} CSV: ${(error as Error).message}`);
  }
  const [header, ...rows] = parsed;
  if (!header || !rows.length) throw new Error(`${label} CSV needs headers and at least one data row.`);
  if (rows.length > reorderLimits.rows) throw new Error(`${label} CSV supports up to 20,000 data rows.`);
  const names = header.map(value => value.trim().toLowerCase());
  if (orderDraftColumns.every(name => names.includes(name)) && columns.some(name => !names.includes(name))) {
    throw new Error(`This CSV is an exported order draft. Choose the ${label.toLowerCase()} CSV or use Try sample data.`);
  }
  if (names.some(name => !name) || new Set(names).size !== names.length) {
    throw new Error(`${label} CSV headers must be present and unique.`);
  }
  const missing = columns.filter(name => !names.includes(name));
  if (missing.length) throw new Error(`${label} CSV is missing columns: ${missing.join(', ')}.`);
  const indices = columns.map(name => names.indexOf(name));
  return rows.map((row, index) => {
    const source = `${label} CSV record ${index + 2}`;
    if (row.length !== names.length) throw new Error(`${source} has the wrong number of fields.`);
    const fields = Object.fromEntries(columns.map((name, i) => [name, row[indices[i]].trim()]));
    return {fields: fields as Record<Header[number], string>, source};
  });
}

export function validateReorderInput(csv: string, kind: ReorderInput) {
  const {columns, label} = inputFiles[kind];
  readTable(csv, columns, label);
}

function parseDate(value: string, label: string) {
  const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error(`${label} must be a calendar date in YYYY-MM-DD format.`);
  }
  return timestamp;
}

function readWholeNumber(value: string, label: string, min = 0, max = maxUnits) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || number < min || number > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

function checkSku(sku: string, source: string) {
  if (!sku || sku.length > 80 || /[\r\n\t]/.test(sku)) {
    throw new Error(`${source} needs a single-line SKU of up to 80 characters.`);
  }
}

export function buildReorderPlan(salesCsv: string, inventoryCsv: string): ReorderPlan {
  const inventory = new Map<string, Stock>();
  let asOf = '';
  let snapshotDay = 0;
  for (const {fields, source} of readTable(inventoryCsv, inputFiles.inventory.columns, inputFiles.inventory.label)) {
    const {as_of: date, sku, product} = fields;
    const day = parseDate(date, `${source} as_of`);
    if (asOf && asOf !== date) throw new Error('Inventory must use one snapshot date across all SKUs.');
    asOf = date;
    snapshotDay = day;
    checkSku(sku, source);
    if (inventory.has(sku)) throw new Error(`${source} repeats SKU ${sku}.`);
    if (!product || product.length > 120 || /[\r\n\t]/.test(product)) {
      throw new Error(`${source} needs a single-line product name of up to 120 characters.`);
    }
    inventory.set(sku, {
      product,
      onHand: readWholeNumber(fields.on_hand, `${source} on_hand`),
      incoming: readWholeNumber(fields.incoming_units, `${source} incoming_units`),
      leadDays: readWholeNumber(fields.lead_time_days, `${source} lead_time_days`, 0, 365),
      packSize: readWholeNumber(fields.pack_size, `${source} pack_size`, 1),
    });
  }

  const {historyDays, reviewDays, bufferDays} = reorderPolicy;
  const dates = Array.from({length: historyDays}, (_, index) =>
    new Date(snapshotDay - (historyDays - 1 - index) * millisecondsPerDay).toISOString().slice(0, 10));
  const salesFrom = dates[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(salesFrom)) {
    throw new Error('The inventory snapshot needs at least 28 preceding calendar dates including the snapshot day.');
  }
  const sales = new Map<string, Map<string, number>>();
  const seen = new Map<string, Set<string>>();
  for (const {fields, source} of readTable(salesCsv, inputFiles.sales.columns, inputFiles.sales.label)) {
    const {date, sku} = fields;
    const day = parseDate(date, `${source} date`);
    checkSku(sku, source);
    const units = readWholeNumber(fields.units_sold, `${source} units_sold`);
    if (day > snapshotDay) throw new Error(`${source} includes sales after the inventory snapshot (${asOf}).`);
    const skuDates = seen.get(sku) ?? new Set<string>();
    if (skuDates.has(date)) throw new Error(`${source} duplicates the daily sales total for ${sku} on ${date}.`);
    skuDates.add(date);
    seen.set(sku, skuDates);
    if (date < salesFrom) continue;
    const daily = sales.get(sku) ?? new Map<string, number>();
    daily.set(date, units);
    sales.set(sku, daily);
  }

  const rows: ReorderRow[] = [];
  for (const [sku, stock] of inventory) {
    const daily = sales.get(sku);
    const missingDates = dates.filter(date => !daily?.has(date));
    if (!daily || missingDates.length) {
      rows.push({sku, product: stock.product, status: 'needs-data', reason: 'missing-sales', missingDates});
      continue;
    }

    const unitsSold = [...daily.values()].reduce((total, units) => total + units, 0);
    const coverageDays = stock.leadDays + reviewDays + bufferDays;
    const targetUnits = Math.ceil(unitsSold * coverageDays / historyDays);
    const inventoryPosition = stock.onHand + stock.incoming;
    const shortfall = Math.max(0, targetUnits - inventoryPosition);
    const suggestedUnits = Math.ceil(shortfall / stock.packSize) * stock.packSize;
    rows.push({
      ...stock, sku, status: suggestedUnits ? 'reorder' : 'hold', unitsSold,
      coverageDays, targetUnits, inventoryPosition, shortfall, suggestedUnits,
    });
  }
  for (const sku of sales.keys()) {
    if (inventory.has(sku)) continue;
    rows.push({sku, product: '', status: 'needs-data', reason: 'missing-inventory', missingDates: []});
  }
  const priority = {reorder: 0, 'needs-data': 1, hold: 2};
  rows.sort((a, b) => priority[a.status] - priority[b.status] || a.sku.localeCompare(b.sku));
  return {asOf, salesFrom, rows};
}
