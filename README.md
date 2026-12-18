# Meridian Retail Intelligence — Render + Supabase

The submitted minor project is tagged `v1.0.0` at commit `9a22829`. This branch develops the individual v2 portfolio project on top of that version.

**Live website:** [Open Meridian Retail Intelligence](https://meridian-retail-intelligence.onrender.com)

Create an account or sign in with your email and password. The free Render service may take a moment to wake after being idle.

An independent React/TypeScript application with a Node/Express API. Render hosts the application; Supabase provides email/password authentication, Postgres and private upload storage. There is no ChatGPT, Sites, Cloudflare Worker, D1 or R2 runtime dependency.

## V2 reorder planner

Run `pnpm install --frozen-lockfile` and `pnpm dev`, then open [the local reorder planner](http://127.0.0.1:5180/reorder). This route runs in the browser and opens without signing in or configuring Supabase.

1. Click **Try sample data**, or download the two synthetic CSVs and upload them separately to test the full import flow. [Sample sales CSV](public/data/reorder/meridian-sample-sales.csv) · [Sample inventory CSV](public/data/reorder/meridian-sample-inventory.csv)
2. Click **Generate recommendations** after a manual upload. The sample suggests 42 units of Stovetop Kettle and 24 units of Coffee Filter Pack, holds two SKUs, and flags one SKU with a missing sales day.
3. Open **Review** on either recommendation. Check its lead time, target and pack size, then approve the suggested quantity, enter a different multiple of the pack size, or enter zero to skip.
4. Click **Export order draft** to download the approved items and compare the suggested and reviewed quantities. Export before leaving the page to keep a copy of your review.

The sales CSV takes `date,sku,units_sold`, with one total per SKU per calendar day. Include explicit zero-sale rows and at least the 28 days ending on the snapshot date. The inventory CSV takes `as_of,sku,product,on_hand,incoming_units,lead_time_days,pack_size`, with one row per SKU and one common end-of-day snapshot date. Include incoming stock due within that SKU’s lead time. Match SKU codes exactly across files. Each file supports up to 20,000 rows and 3 MB.

The planner uses a daily review for supplier lead times of exactly 3, 7 or 14 days. The demand estimates and buffers are 14 days of sales plus a 7-day buffer for a 3-day lead time, a 50/50 blend of the last 7 and 21 days plus a 9-day buffer for a 7-day lead time, and 14 days of sales plus a 9-day buffer for a 14-day lead time. Other lead times use the weekly baseline with the last 7 days of sales and a 3-day buffer. The planner subtracts on-hand and incoming units from the target and rounds the shortfall up to a full pack. Incomplete histories are flagged before generating a recommendation.

### Inventory backtest

Load the sample inputs and choose **Compare reorder policies → Run sample backtest**, or supply your own replay demand CSV in the daily sales format. The replay starts the day after the snapshot. It requires 7–365 days with explicit zero-demand rows and complete coverage for each scored SKU. The synthetic sample includes 42 replay days. [Download sample replay](public/data/reorder/meridian-sample-replay.csv)

Both policies calculate orders from completed days at the previous close. Starting stock, incoming stock, supplier lead times and pack sizes are identical. Initial incoming stock arrives at the end of its lead time. Unfilled demand is lost, with no budget cap.

The results show stockout days summed across SKUs, average end-of-day stock, unfilled units and positive SKU order lines. The synthetic sample ties at four stockout SKU-days and 17 unfilled units. Meridian averages 78.69 units versus 78.31 for the baseline. One SKU has a missing historical day.

### Real retail case

Choose **Run real retail backtest** on the Reorder planner. This compares the two policies for 109 SKUs at store STR-1006 over 84 days (31 January–24 April 2026), using Jimmy Smith’s published sales, starting stock and unit costs. The replay uses gross units sold as a demand proxy and fills days without a recorded sale with zero. The highest-volume store was selected using only the preceding 28 days, with eligible SKUs required to have a positive sale in that window, unambiguous daily stock coverage over the window, and a positive unit cost at the snapshot. For interval-based records, the date endpoints are treated as inclusive and the snapshot value is treated as end-of-day stock.

With a seven-day lead time, the tuned policy holds 301.58 units on average versus 326.85 for the baseline. Average inventory value drops by 1,256.53 (8.7%) in the source's unspecified currency. Stockout SKU-days fall from six to three and unfilled units from seven to three. The tuned policy places 137 positive SKU order lines versus 123 for the baseline.

Set the annual carrying rate and cost per SKU order line to compare total costs. Carrying cost is average on-hand value × annual rate × replay days / 365. Ordering cost is the number of positive SKU order lines × the assumed cost per line. At a 20% annual carrying rate and 2.00 per line, the tuned policy saves 29.84 at a seven-day lead time after 28.00 in additional ordering costs. It breaks even at about 4.13 per line and costs 12.16 more at 5.00 per line. Shared purchase-order costs, freight and lost margin fall outside the estimate.

The selection screened 140 daily-review settings per lead time using nine earlier store-periods, the original case and three additional validation stores. It minimized stock value across those periods subject to no increase in either stockout SKU-days or unfilled units in any selection case. Three stores kept entirely out of selection supplied the 84-day final test (256 store-SKU series). Each store met both service conditions and lowered average inventory value at all three lead times. At seven days, pooled inventory value fell by 5.9%, stockout days fell from four to one, and unfilled units fell from four to one. At the default cost assumptions, pooled net savings were 85.43. See the [per-store evidence](public/data/reorder/retail-case/tuning-results.json) for all scenarios. Recorded sales can understate demand, and lead times, open orders and packs are assumed.

After downloading [the publisher archive](https://data.mendeley.com/datasets/27x8mjm8k4/1), reproduce the extract and the tuning evidence:

```sh
python3 analytics/build_retail_inventory_case.py /path/to/unzipped/retail/files --tuning-output /tmp/meridian-tuning.json
node analytics/evaluate_reorder_tuning.mjs /tmp/meridian-tuning.json public/data/reorder/retail-case/tuning-results.json
```

The extractor checks both published CSV hashes. The evaluator uses the same inventory simulator as the planner. [Attribution and licence](DATA_LICENSES.md)

### Render preview

The [v2 workspace preview](https://meridian-v2-workspace.onrender.com/) includes the analytics workspace and Action Board. Sign in with your Meridian account, open **Reorder planner** from the sidebar, review a quantity, then use **Save to Action Board**. Open the board and select **Reorder planner** as the action source to see the task and its calculation. Workspace members can assign, update, and comment on that task using the usual board controls.

The [public planner](https://meridian-v2-preview.onrender.com/reorder) also supports CSV upload, review and export without an account. Open **Workspace** from there to save tasks after signing in.

The [Render Blueprint](render.yaml) on `v2/reorder-recommendations` defines the static planner and a separate web service for the full workspace. Configure the web service with the existing Supabase URL and publishable key. Apply [the v2 SQL migration](supabase/v2-schema.sql) once to create the `meridian_v2_*` tables and private `meridian-v2-uploads` bucket. The preview shares Supabase Auth with the submitted app. Its own workspace records start empty. Add the workspace preview origin to the Supabase Auth redirect allowlist.

## Features and data

The header includes sign-out and System / Light / Dark appearance controls. Theme choice is remembered on the device. Managers can use **Add data** beside the dataset selector to import another CSV; imported datasets are stored privately in their workspace.

Google and GitHub sign-in controls appear automatically when the corresponding Supabase provider is enabled. Configure each provider in Authentication → Sign In / Providers with its OAuth client ID and secret. Provider callback URL: `https://huzwxbquiwpalzxtuhkb.supabase.co/auth/v1/callback`. Application redirect URL: `https://meridian-retail-intelligence.onrender.com`. Keep client secrets in Supabase, never in this repository. These providers are not enabled merely by deploying the frontend.

Provider setup: [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [GitHub](https://supabase.com/docs/guides/auth/social-sign-in/auth-github).

Seven working areas: sales overview, customer segmentation/cohorts, Apriori market baskets, forecast evaluation, business impact, CSV imports/data quality, and an evidence-linked team action board. The built-in study processes all 1,067,371 UCI transaction lines. Interactive imports support 20,000 rows / 3 MB. The Python pipeline and its analytical tests are preserved in `analytics/`.

Source: Chen, D. (2012). Online Retail II. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D. Data licence: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Data is cleaned and aggregated. The 120-invoice CSV sample is for testing imports, not a complete trading history.

The records describe one UK giftware retailer in 2009–2011. They support historical sales analysis, customer grouping, basket associations and observed-sales forecasting. Product costs, inventory levels and intervention outcomes are absent, so the study does not establish profit, stockout prevention or causal revenue uplift.

## Dataset library and business evidence

Data studio contains **11 importable transaction studies**: eight country subsets from UCI Online Retail II and three 2017 quarter subsets from the separate Brazilian E-Commerce Public Dataset by Olist. Country/quarter subsets are not independent retailers. The original quick sample remains available. Source filters, citations, per-file SHA-256 hashes, preparation notes and licences appear in the library and `DATA_LICENSES.md`.

UCI amounts stay in GBP. Olist amounts stay in BRL; no currency conversion or cross-source pooling is performed. Olist samples include delivered purchases only, join customer_unique_id for repeat-buyer identity, use stable identifier aliases, and combine repeated unit lines into quantities. Categories and SKU aliases stand in for unavailable product names. They exclude cancelled orders, refunds and freight. Olist data and its adapted outputs are **CC BY-NC-SA 4.0 for noncommercial educational use**. UCI data is CC BY 4.0. Exact known CSVs retain their own source attribution on import, and their currencies are enforced.

Each import has a row reconciliation and an availability summary. Small or sparse studies do not receive fabricated basket rules or forecasts. Customer, basket and forecast pages explain the results and suggest evidence-linked actions.

**Business impact** presents three evidence levels:

- A comparison with previous-week forecasting on identical observed target weeks, later-period basket evidence and internal clustering diagnostics for the selected dataset.
- An independent UCI Sales Transactions Weekly benchmark: 811 products, 52 raw weekly quantities per product. Select a global method on W32–W43, then evaluate all methods on W44–W51. The selected four-week average has WAPE 0.26999894 versus 0.31741792 for the previous-week baseline: **14.94% lower absolute error** over 6,488 product-week predictions. The expanding historical mean is slightly better on the later window; it was not selected because its earlier-window error was worse. This retrospective baseline comparison is not profit evidence. Original indexed weeks are retained; no dates or prices are invented.
- An interactive **assumption-based profit scenario**. It charges incentives on all treatment purchases, includes contact and fixed costs, can report a loss, and computes ROI and a break-even purchase rate. Inputs are not learned campaign outcomes. A prospective randomized retailer trial with net contribution per assigned customer and uncertainty is still needed to establish profit caused by Meridian. The page includes a trial plan and exports a JSON evidence pack.

Reproduce the datasets and independent benchmark after downloading the original sources:

```sh
python analytics/build_samples.py --input /absolute/path/online_retail_II.xlsx
python analytics/build_external_studies.py --olist /absolute/path/olist.zip --weekly /absolute/path/weekly.zip
```

Official Olist download: https://www.kaggle.com/api/v1/datasets/download/olistbr/brazilian-ecommerce

Official weekly dataset: https://archive.ics.uci.edu/dataset/396/sales+transactions+dataset+weekly

The scripts, source hashes, CSVs and benchmark JSON are versioned. Missing product costs, campaign assignments and intervention outcomes mean **no realized profit uplift is claimed**.

## Development

Use Node 24 and pnpm 11.25.0:

```sh
pnpm install --frozen-lockfile
cp .env.example .env
# Set the Supabase project URL and publishable key in .env.
pnpm run build
pnpm start
```

The app opens at http://localhost:3000. For frontend HMR, run `pnpm run dev` in another terminal; Vite proxies API requests to port 3000. Set APP_ORIGIN=http://127.0.0.1:5180 when testing mutations through that dev origin.

## Supabase setup

Apply `supabase/v2-schema.sql` once for this branch. It defines the v2 tables, RLS policies, a private upload bucket, transactional action-history triggers and a workspace bootstrap RPC. The submitted v1 release uses `supabase/schema.sql`.

Only the project URL and publishable key are needed. The API verifies each bearer token with `auth.getUser` and queries Supabase as that user; no service-role key is used. RLS independently protects workspace records and files. New members are linked by a confirmed email address. User metadata is used for display names, never role authorization.

Set Authentication → URL Configuration → Site URL and Redirect URLs to the final Render HTTPS origin. Keep email confirmations enabled. Supabase's default email sender has delivery restrictions/rate limits; configure custom SMTP before offering unrestricted public registration. Signup and sign-in are standard Supabase email/password flows. Your teammate needs their own account; they can then join the workspace after you add their email in Workspace settings.

## Render deployment

Connect the GitHub repository to Render. One Node web service serves both the frontend and API. No local disk/database is required for durable records.

- Build: `corepack pnpm install --frozen-lockfile && corepack pnpm run build`
- Start: `node dist-server/index.js`
- Variables: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `NODE_VERSION=24`
- Optional `APP_ORIGIN`: exact public HTTPS origin. When omitted, Render's own `RENDER_EXTERNAL_URL` is used.
- Health endpoint: `/api/health`

Free Render instances can sleep when idle, share a workspace-level monthly free-hour allowance and take time to wake. Supabase persists users, actions, saved views and uploads across Render restarts. Hosted data is independent of any laptop.

## Verification

```sh
pnpm test
pnpm run build
python -m unittest discover -s analytics -p 'test_*.py'
```

`tests/analytics.test.mjs` covers CSV parsing, invalid mappings, dates, credits, duplicates, anonymous customers, invoice identity conflicts, cohort maturity and full-study financial reconciliation. Python tests verify Apriori triple support and forecast look-ahead. `supabase/rls-test.sql` tests roles, isolation and transactional action history inside a rolled-back transaction.

Large study rebuild:

```sh
python -m pip install -r analytics/requirements-study.txt
python analytics/prepare.py --input /absolute/path/online_retail_II.xlsx
pnpm run build
```

The original workbook is downloadable from https://archive.ics.uci.edu/dataset/502/online+retail+ii. Preserve attribution when distributing derived reports. The original study's forecasts are a chronological backtest, not an untouched external benchmark.

GitHub: https://github.com/sagar-varshney/meridian-retail-intelligence (made public by the owner for Render access).

The previous Healthy Route AI project was paused to free the account's active-project slot. BriefActions was not changed. The earlier Sites deployment is retained as a fallback; it is not used by this application.
