"""Build the Meridian case study from the two published CC BY 4.0 CSVs."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import date, timedelta
from decimal import Decimal
import hashlib
import json
from pathlib import Path


FIRST_HISTORY = date(2026, 1, 3)
SNAPSHOT = date(2026, 1, 30)
LAST_REPLAY = date(2026, 4, 24)
INPUTS = {
    "sales": ("retail_sales_ml_apl.csv", "da4763939baed1f46bfca7e893f9512a0294544494b1e794e5b8f2c59efbd2a1"),
    "inventory": ("retail_inventory_ml_apl.csv", "c765678a26c2d024e8300b8f5b4a67cb2e2bde6e24213f202914557d000ce37d"),
}
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/reorder/retail-case"


def file_rows(folder, kind):
    filename, expected_hash = INPUTS[kind]
    with (folder / filename).open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected_hash:
            raise ValueError(f"{filename} differs from the published version 1 file")
    with (folder / filename).open(encoding="utf-8-sig", newline="") as source:
        yield from csv.DictReader(source)


def days(first, last):
    return [first + timedelta(days=offset) for offset in range((last - first).days + 1)]


def write_csv(folder, name, columns, rows):
    with (folder / name).open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(columns)
        writer.writerows(rows)


def build_tuning_cases(source, target):
    sales = defaultdict(Counter)
    stock = defaultdict(list)
    for row in file_rows(source, "sales"):
        if row["Is Return"] == "0":
            key = row["Store"], row["Product No"]
            sales[key][date.fromisoformat(row["Transaction Date"])] += int(Decimal(row["Qty Sold"]))
    for row in file_rows(source, "inventory"):
        key = row["Store"], row["Product No"]
        stock[key].append((
            date.fromisoformat(row["Start Date"]), date.fromisoformat(row["End Date"]),
            int(row["Qty on hand"]), float(row["Stock Unit Cost Price"]),
        ))

    def cases_at(snapshot, length, excluded, count):
        history = days(snapshot - timedelta(days=27), snapshot)
        replay = days(snapshot + timedelta(days=1), snapshot + timedelta(days=length))
        volume = Counter()
        for (store, _), series in sales.items():
            volume[store] += sum(series[day] for day in history)
        ranked = sorted((store for store in volume if store not in excluded), key=lambda store: (-volume[store], store))
        cases = []
        for store in ranked[:count]:
            rows = []
            for (store_id, sku), series in sales.items():
                if store_id != store:
                    continue
                observed = [series[day] for day in history]
                if not any(observed):
                    continue
                intervals = stock[store, sku]
                snapshots = [[row for row in intervals if row[0] <= day <= row[1]] for day in history]
                if any(len(day) != 1 for day in snapshots):
                    continue
                _, _, on_hand, unit_cost = snapshots[-1][0]
                if on_hand >= 0 and unit_cost > 0:
                    rows.append([sku, on_hand, unit_cost, observed, [series[day] for day in replay]])
            cases.append({"store": store, "snapshot": snapshot.isoformat(), "rows": sorted(rows)})
        return cases

    development = []
    for snapshot in [date(2025, 8, 22), date(2025, 10, 3), date(2025, 11, 14)]:
        development.extend(cases_at(snapshot, 42, set(), 3))
    original = cases_at(SNAPSHOT, 84, set(), 1)
    used = {case["store"] for case in development + original}
    validation = cases_at(SNAPSHOT, 84, used, 3)
    used.update(case["store"] for case in validation)
    previous_holdout = cases_at(SNAPSHOT, 84, used, 3)
    used.update(case["store"] for case in previous_holdout)
    cost_validation = cases_at(SNAPSHOT, 84, used, 6)
    used.update(case["store"] for case in cost_validation)
    test = cases_at(SNAPSHOT, 84, used, 6)
    target.write_text(json.dumps({
        "development": development, "original": original, "validation": validation,
        "previousHoldout": previous_holdout, "costValidation": cost_validation, "test": test,
    }) + "\n", encoding="utf-8")


def build(source, output):
    history_dates = days(FIRST_HISTORY, SNAPSHOT)
    replay_dates = days(SNAPSHOT + timedelta(days=1), LAST_REPLAY)
    sales = defaultdict(Counter)
    volume_by_store = Counter()
    for row in file_rows(source, "sales"):
        day = date.fromisoformat(row["Transaction Date"])
        if row["Is Return"] != "0" or not FIRST_HISTORY <= day <= LAST_REPLAY:
            continue
        units = int(Decimal(row["Qty Sold"]))
        store, sku = row["Store"], row["Product No"]
        sales[store, sku][day] += units
        if day <= SNAPSHOT:
            volume_by_store[store] += units

    # Select by pre-replay volume alone, before looking at the policy results.
    store = min(volume_by_store, key=lambda store: (-volume_by_store[store], store))
    candidates = {sku for (store_id, sku), counts in sales.items()
                  if store_id == store and sum(counts[day] for day in history_dates) > 0}
    stock_intervals = defaultdict(list)
    for row in file_rows(source, "inventory"):
        sku = row["Product No"]
        if row["Store"] != store or sku not in candidates:
            continue
        first = date.fromisoformat(row["Start Date"])
        last = date.fromisoformat(row["End Date"])
        if first <= LAST_REPLAY and last >= FIRST_HISTORY:
            stock_intervals[sku].append((
                first, last, int(row["Qty on hand"]), Decimal(row["Stock Unit Cost Price"]),
            ))

    stock = {}
    costs = {}
    coverage = Counter()
    for sku in sorted(candidates):
        intervals = stock_intervals[sku]
        snapshots = {
            day: [row for row in intervals if row[0] <= day <= row[1]]
            for day in history_dates + replay_dates
        }
        if any(len(snapshots[day]) != 1 for day in history_dates):
            continue
        _, _, on_hand, unit_cost = snapshots[SNAPSHOT][0]
        if on_hand < 0 or unit_cost <= 0:
            continue
        stock[sku] = on_hand
        costs[sku] = float(unit_cost)
        for day in replay_dates:
            observed = snapshots[day]
            if len(observed) == 1:
                coverage["observed"] += 1
                if observed[0][2] <= 0:
                    coverage["atOrBelowZero"] += 1
    if not stock:
        raise ValueError("No eligible SKUs in the selected store")

    output.mkdir(parents=True, exist_ok=True)
    for name, dates in [("sales.csv", history_dates), ("replay.csv", replay_dates)]:
        write_csv(output, name, ("date", "sku", "units_sold"),
                  ((day, sku, sales[store, sku][day]) for day in dates for sku in stock))
    write_csv(output, "inventory.csv", ("as_of", "sku", "product", "on_hand", "incoming_units", "lead_time_days", "pack_size"),
              ((SNAPSHOT, sku, sku, units, 0, 7, 1) for sku, units in stock.items()))
    metadata = {
        "store": store,
        "candidateSkus": len(candidates),
        "scoredSkus": len(stock),
        "warmupUnitsInStore": volume_by_store[store],
        "replayUnits": sum(sales[store, sku][day] for sku in stock for day in replay_dates),
        "replaySkuDays": len(stock) * len(replay_dates),
        "observedStockSkuDays": coverage["observed"],
        "observedAtOrBelowZero": coverage["atOrBelowZero"],
        "unitCosts": costs,
        "inputHashes": {kind: sha for kind, (_, sha) in INPUTS.items()},
    }
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {len(stock)} SKUs for {store} with {len(replay_dates)} replay days")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Folder containing the two original publisher CSVs")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--tuning-output", type=Path, help="Write tuning and held-out cases to a local JSON file")
    arguments = parser.parse_args()
    build(arguments.source, arguments.output)
    if arguments.tuning_output:
        build_tuning_cases(arguments.source, arguments.tuning_output)
