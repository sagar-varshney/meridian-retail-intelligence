# Meridian Retail Intelligence — Render + Supabase

Meridian combines retail analytics, inventory planning and a shared Action Board in one workspace.

**Live website:** [Open Meridian Retail Intelligence](https://meridian-retail-intelligence.onrender.com)

Create an account or sign in with your email and password. The free Render service may take a moment to wake after being idle.

An independent React/TypeScript application with a Node/Express API. Render hosts the application; Supabase provides email/password authentication, Postgres and private upload storage. There is no ChatGPT, Sites, Cloudflare Worker, D1 or R2 runtime dependency.

## Workspace navigation

**Overview** shows deliveries that need attention, followed by sales metrics, filters and saved views. On phones, use the bottom bar for **Overview**, **Reorder** and **Orders**. Open **More** for the full workspace navigation.

Use the account menu in the header to change the appearance, open workspace settings, find the glossary or sign out. The appearance setting offers **System**, **Light** and **Dark**. Press **Ctrl+K** or **⌘K** to search products and customers.

## Action Board and Data Studio

On **Action Board**, search by title, owner, description or evidence, and filter by source, priority and status. Drag cards between columns on desktop or use **Move to** on a card. Open the card to add comments or record an outcome.

In **Data Studio**, start with **Import a CSV** or choose **Use sample** in the sample library. Choose the file and currency, match the six required columns, then review the first rows before importing. Customer ID and country are optional. Use **Import history** to reopen a dataset, archive it, or restore it.

## GitHub workflow

Start a branch from `main` for each feature or fix and open a pull request. Describe the change and how you tested it; include desktop and mobile screenshots for UI changes. GitHub Actions runs **Test and build** for pull requests and pushes to `main`. Review the diff and wait for the checks before squash-merging. The checks run without a production database or deployment credentials.

## Reorder planner

Run `pnpm install --frozen-lockfile` and `pnpm dev`, then open [the local reorder planner](http://127.0.0.1:5180/reorder). This route runs in the browser and opens without signing in or configuring Supabase.

1. Click **Try sample data**, or download the two synthetic CSVs and upload them separately to test the full import flow. [Sample sales CSV](public/data/reorder/meridian-sample-sales.csv) · [Sample inventory CSV](public/data/reorder/meridian-sample-inventory.csv)
2. Click **Generate recommendations** after a manual upload. The sample suggests 42 units of Stovetop Kettle and 24 units of Coffee Filter Pack, holds two SKUs, and flags one SKU with a missing sales day.
3. Filter recommendations with **To reorder**, **Hold**, or **Needs data**. Each product shows its suggested quantity or status, the reason, and the stock and target figures when available.
4. Open **Review** and expand **View calculation** for the lead time, demand estimate and pack rounding. Approve the suggested quantity, enter a different multiple of the pack size, or enter zero to skip.
5. In **Order draft**, click **Export order draft** to download the approved items and compare the suggested and reviewed quantities. Export before leaving the page to keep a copy of your review.

The sales CSV takes `date,sku,units_sold`, with one total per SKU per calendar day. Include explicit zero-sale rows and at least the 28 days ending on the snapshot date. The inventory CSV takes `as_of,sku,product,on_hand,incoming_units,lead_time_days,pack_size`, with one row per SKU and one common end-of-day snapshot date. Include incoming stock due within that SKU’s lead time. Match SKU codes exactly across files. Each file supports up to 20,000 rows and 3 MB.

The planner uses a daily review for supplier lead times of exactly 3, 7 or 14 days. The demand estimates and buffers are 14 days of sales plus a 7-day buffer for a 3-day lead time, a 50/50 blend of the last 7 and 21 days plus a 9-day buffer for a 7-day lead time, and 14 days of sales plus a 9-day buffer for a 14-day lead time. Other lead times use the weekly baseline with the last 7 days of sales and a 3-day buffer. The planner subtracts on-hand and incoming units from the target and rounds the shortfall up to a full pack. Incomplete histories are flagged before generating a recommendation.

### Save a stock count for later

In the signed-in Reorder Planner, generate recommendations from the paired sales and inventory CSVs. Under **Saved inventory snapshots**, confirm how the store files were prepared, then select **Save inventory snapshot**. The original CSVs are retained as a dated, read-only record. Re-saving the same files for the same store or sample type reuses the existing entry. Workspace managers can save counts, and members can reopen them.

Use an end-of-day count. Put receipts from that date and earlier in `on_hand`. Include only supplier orders tracked outside Meridian in `incoming_units`. When you run a saved snapshot, choose a planning date on or after the count. Meridian adds recorded receipts strictly after the count and through the planning date. Orders placed by that date contribute only their remaining units, and only when due by the lead-time horizon. Overdue open units are included in that horizon. A newer count that includes a receipt keeps it in `on_hand` once. The plan uses sales through the count, so recent sales and other stock changes need a new count for an accurate current position.

To practise, upload both sample CSVs, generate recommendations, and save the sample snapshot. Create an order for 42 kettles, place it, and record a partial receipt of 18. Reopen the October 28 count from **Saved inventory snapshots**, choose the sample order, and set the planning date to the receipt date. This shows 30 on hand and 32 incoming, including the 24 units still due plus eight from the original CSV. A newer sample count can be saved using **Save as sample data for practice**. Sample snapshots only use the sample order you select, and store snapshots use store orders.

Apply [the additive snapshot migration](supabase/inventory-snapshots.sql) after the workspace schema before deploying the feature. It creates a private, workspace-scoped table and leaves current records intact. The existing upload and public planner flows also work on deployments that have yet to apply it.

### Inventory backtest

Load the sample inputs and choose **Compare reorder policies → Run sample backtest**, or supply your own replay demand CSV in the daily sales format. The replay starts the day after the snapshot. It requires 7–365 days with explicit zero-demand rows and complete coverage for each scored SKU. The synthetic sample includes 42 replay days. [Download sample replay](public/data/reorder/meridian-sample-replay.csv)

Both policies calculate orders from completed days at the previous close. Starting stock, incoming stock, supplier lead times and pack sizes are identical. Initial incoming stock arrives at the end of its lead time. Unfilled demand is lost, with no budget cap.

The results show stockout days summed across SKUs, average end-of-day stock, unfilled units and positive SKU order lines. The synthetic sample ties at four stockout SKU-days and 17 unfilled units. Meridian averages 78.69 units versus 78.31 for the baseline. One SKU has a missing historical day.

### Real retail case

Choose **Run real retail backtest** on the Reorder planner. This compares the two policies for 109 SKUs at store STR-1006 over 84 days (31 January–24 April 2026), using Jimmy Smith’s published sales, starting stock and unit costs. The replay uses gross units sold as a demand proxy and fills days without a recorded sale with zero. The highest-volume store was selected using only the preceding 28 days, with eligible SKUs required to have a positive sale in that window, unambiguous daily stock coverage over the window, and a positive unit cost at the snapshot. For interval-based records, the date endpoints are treated as inclusive and the snapshot value is treated as end-of-day stock.

Set the annual carrying rate and cost per SKU order line to compare the weekly baseline, Meridian's current policy and the cost-tuned candidate. Carrying cost is average on-hand value × annual rate × replay days / 365. Ordering cost is the number of positive SKU order lines × the assumed cost per line. The default rates are 20% and 5.00 in the source's unspecified currency. Shared purchase-order costs, freight and lost margin fall outside the estimate. Editing the rates reprices the three policies with their existing settings.

The selection searched 980 settings per lead time across 22 store-periods, including earlier test stores. It considered review cadence, demand window, recent-demand weight and buffer. A candidate had to lower combined costs against the current policy across selection and match or improve stockout SKU-days and unfilled units against both comparators in each selection period. The 3- and 14-day settings retained the current policy because no qualifying candidate reduced cost. At seven days the candidate uses daily review, with 75% weight on the last seven days, 25% on the last 21 days and an eight-day buffer.

At seven days, the candidate saved 1.13 against the weekly baseline and 13.29 against the current policy in STR-1006, a store included in selection. The three policies recorded six, three and three stockout SKU-days for the baseline, the current policy and the candidate respectively. In six fresh test stores (346 store-SKU series) the candidate saved 222.07 versus the weekly baseline and stockout SKU-days fell from three to one. It cost 4.18 more than the current policy across those stores, with the same stockout counts, so the planner continues to use the current policy for its reorder recommendations. At 3 and 14 days, some stores had more stockouts than the weekly baseline under the retained rules. Recorded sales can understate demand, and lead times, open orders and packs are assumed. [Per-store evidence](public/data/reorder/retail-case/cost-tuning-results.json)

After downloading [the publisher archive](https://data.mendeley.com/datasets/27x8mjm8k4/1), reproduce the extract and the tuning evidence:

```sh
python3 analytics/build_retail_inventory_case.py /path/to/unzipped/retail/files --tuning-output /tmp/meridian-tuning.json
node analytics/evaluate_reorder_tuning.mjs /tmp/meridian-tuning.json public/data/reorder/retail-case/cost-tuning-results.json
```

The extractor checks both published CSV hashes. The evaluator uses the same inventory simulator as the planner. [Attribution and licence](DATA_LICENSES.md)

### Save a reorder to the Action Board

Sign in to the [Meridian workspace](https://meridian-retail-intelligence.onrender.com/?view=reorder), review a quantity, then use **Save to Action Board**. Open the board and select **Reorder planner** as the action source to see the task and its calculation. Workspace members can assign, update, and comment on that task using the usual board controls.

The [public planner](https://meridian-retail-intelligence.onrender.com/reorder) supports CSV upload, review and export without an account. Use **Workspace** to sign in and save tasks.

### Track purchase orders and receipts

Each workspace represents one store. Managers can turn approved quantities into an order for one supplier, with an expected delivery date. Use **Mark as ordered** after placing the draft with the supplier.

Open **Purchase Orders** from the sidebar or **Orders** in the phone navigation. Use **Awaiting delivery** to find open deliveries or **Sample orders** to practise. Open a supplier order to see its product lines, quantities received, quantities still due and receipt history. Use **Record receipt** on the order, **Add receipt** on a product, or the shortcut under **Needs attention** on Overview.

For a partial delivery, choose the product and enter the units that arrived. The form previews how many will still be due. Use **Receive all** to fill the remaining quantity for that product, check the date, and choose **Save receipt**. On phones, the save button stays at the bottom of the receipt form.

To try the whole flow, sign in as a manager and open **Reorder planner**. Choose **Try sample data**, review **KETTLE-01**, and approve 42 units. Choose **Create purchase order**, keep the sample supplier and delivery date, and mark it as ordered. On **Overview**, choose **Record a sample receipt**, enter and save 18 units, then choose **Replan with this sample order**. The starting 12 on hand and 8 incoming become 30 on hand and 32 incoming. The 24 units still due from the purchase order make up the difference in incoming stock. Return to **Purchase Orders** and record the remaining 24 with **Receive all** to complete the order. Each sample replan uses the frozen CSVs and the selected sample order.

For real data, upload a new end-of-day snapshot with received stock already in `on_hand`. Choose **Include tracked purchase orders** and put only incoming units tracked outside Meridian in `incoming_units`. The planner adds confirmed outstanding units due within each SKU's lead time as of the snapshot. Drafts and sample orders are excluded.

### Deployment

The production Render web service builds from `main` with `pnpm run build` and starts with `node dist-server/index.js`. It uses the existing Supabase URL and publishable key. Set up the database using the instructions below. The [redirect Blueprint](render.yaml) keeps old planner and workspace bookmarks pointed at the production site.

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

For a new project, apply [the Meridian schema](supabase/schema.sql) once. Apply [the purchase order migration](supabase/purchase-orders.sql) on new and existing projects before deploying the purchase order feature.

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

To keep the Render backend warm, apply [the Supabase keepalive schedule](supabase/meridian-keepalive.sql) in the project SQL editor. It calls the original site's public health endpoint every 10 minutes. Check the job in **Integrations → Cron** and check `net._http_response` for its HTTP responses. For a 31-day month, continuously running one free service can use about 744 of the Render workspace's 750 free hours. To disable the schedule, run `select cron.unschedule('meridian-health-check');`. [Render's free usage limits](https://render.com/docs/free#monthly-usage-limits)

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
