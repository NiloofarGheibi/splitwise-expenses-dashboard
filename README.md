# Splitwise Expenses Dashboard

**[Live Demo → niloofargheibi.github.io/splitwise-expenses-dashboard](https://niloofargheibi.github.io/splitwise-expenses-dashboard/)**

A local-first, zero-dependency expense dashboard for reviewing multi-year Splitwise CSV exports, cleaning up categories, comparing spending across years, exploring insights, and modeling what-if ETF scenarios — all privately in your browser.

No build step, no external scripts, no cloud uploads. Try the **[live demo](https://niloofargheibi.github.io/splitwise-expenses-dashboard/)** or open **[index.html](index.html)** locally to explore five fictional sample years (2022–2026), then import your own Splitwise CSV exports (everything stays in your browser).

![Spending overview](docs/screenshots/overview.png)

## Highlights

- **Multi-year CSV import & deduplication**: Import several yearly exports together or add older files later. Automatically separates `Payment` / `Settlement` transfers from expenses, keeps refunds accurate, and detects overlapping rows without losing existing category corrections.
- **Smart local categorization**: Built-in offline rules clean up noisy Splitwise exports (`Uber`/`Ueber`/`Bolt`/`Miles` → `Taxi`, `Toll`/`Maut`/`Vignette` → `Toll`, `Dining out` → `Dining`, `Hotel`/`Plane` → `Travel`, `X - Other` parent cleanup, ATM/cash detection, and common grocery, transit, fuel, and dining merchants). Apply suggestions across **all years** in one click so YoY trends stay accurate, or bulk-update every expense with the same description when editing manually.
- **Interactive Overview & drag-to-reorder categories**: Inspect monthly spending vs the prior year, click bars or years to scope, drag category rows into your preferred order (persisted locally), and drill into any category's transactions with clear removable filter chips and a **Back to Overview** button.
- **Multi-year Compare tab**: Compare 2, 3, 4, or more years side by side with `3Y · 4Y · 5Y · All` presets, cumulative total and dashed yearly average line, category spotlighting, inline trend sparklines, optional YoY % deltas, and **Match months** for partial years.
- **Visual Insights & AI Agent Prompt Studio**: Monthly pace line chart, category spending mix donut, YoY category movers, repeated-spend signals, and a one-click copy-pastable prompt builder (**Habit coach**, **Spending audit**, **Budget plan**, **Multi-year**) that strips descriptions, participant names, and filenames before sharing with ChatGPT, Claude, or any AI agent.
- **ETF what-if (with inflation adjustment)**: Pick categories or individual expenses at the top, choose what `% of each bill` to invest (50% models your half of shared bills), set expected annual return, **inflation rate** (shows both today's purchasing power and nominal value), and holding horizon — or upload daily accumulating ETF prices (e.g. VWCE in EUR).
- **Wealth & savings Plan tab**: Connects your actual median Splitwise spending to a private, browser-local personal finance plan (all reconciled in EUR with optional custom income currency & FX rate): Conscious Spending split (Fixed / Flexible / Irregular) with interactive savings trims, Cash Flow & low-month stress test, Emergency Reserve coverage, Invest-alongside-Debt 3-scenario projections, Portfolio target allocation & monthly contribution guide, and a Living AI Financial Advisor brief combining your private local system prompt with live anonymized expense facts.
- **Clean yearly CSV & JSON exports**: Download one CSV per calendar year with both `Original category` and `Corrected category` columns (ready for **File → Import** in Google Sheets or Excel), plus full JSON backup and restore.

## Screenshots

| Multi-year comparison | Spending insights & charts |
| --- | --- |
| ![Compare years](docs/screenshots/compare.png) | ![Spending insights](docs/screenshots/insights.png) |

| ETF what-if (inflation-adjusted) | Wealth & savings Plan |
| --- | --- |
| ![ETF what-if](docs/screenshots/etf.png) | ![Wealth & savings plan](docs/screenshots/plan.png) |

| Transactions & bulk categorization |
| --- |
| ![Transactions](docs/screenshots/transactions.png) |

*(All screenshots show the built-in fictional sample dataset — no real personal or financial data is included in this repository.)*

## Quick start

1. Open the **[live dashboard](https://niloofargheibi.github.io/splitwise-expenses-dashboard/)**, or clone this repository and open **`index.html`** locally (keep `dashboard.css`, `dashboard.js`, and `ledger.js` beside it).
2. Click **Import CSVs** and select one or more Splitwise CSV exports. Review the import preview (years, valid rows, overlaps, and skipped records) and confirm.
3. Optional: check **Remember history and corrections in this browser** on a private device, and download a JSON backup from **Data & export** whenever you want a portable copy.

### Supported CSV format

Use UTF-8 Splitwise exports with English headers in this order (any number of participant columns is supported):

```csv
Date,Description,Category,Cost,Currency,Alex,Sam
2025-12-20,"Dinner, two people",Dining,40.00,EUR,20,-20
2026-01-05,REWE,Other,62.10,EUR,-31.05,31.05
2026-01-06,Reimbursement,Payment,30,EUR,30,-30
```

- Dates support `YYYY-MM-DD` or `DD.MM.YYYY`; comma, semicolon, and tab delimiters plus quoted fields and decimal commas are supported.
- Spending totals use the full `Cost` (including negative refunds). Signed participant balances appear separately in **Transactions**. `Payment`, `Payments`, `Settle up`, and `Settlement` rows stay out of spending and investing.
- Currencies are kept strictly separate (no automatic FX conversion).

## Privacy & local-first design

- **100% client-side by default**: All CSV parsing, categorization, charts, and ETF projections run locally in your browser with a strict Content Security Policy (`connect-src 'self'; script-src 'self'`).
- **Session-only by default**: Data is only stored in `localStorage` if you explicitly opt in. Clear it anytime via **Data & export → Clear local history**.
- **Anonymized AI prompts**: The editable prompt in **Insights** includes only category names, aggregated totals, and active month counts — never descriptions, participant names, or source filenames.

## Optional integrations

- **Local Claude relay (`server.mjs`)**: If you want to send the anonymized summary in **Insights** directly to Anthropic's Messages API without exposing an API key in the browser, run with Node.js 20+:
  ```sh
  ANTHROPIC_API_KEY=... ANTHROPIC_MODEL=... node server.mjs
  ```
  Then open `http://127.0.0.1:4173`. Only the editable summary text is sent when you click **Send to Claude**.
- **Google Sheets (`Sheets.gs`)**: For a single year, download its CSV from **Data & export** and use **File → Import** in Google Sheets. For multi-year workbook tabs via a bound Apps Script, see [Sheets.gs](Sheets.gs).

## Development & verification

Run the offline unit and integration test suite (no external dependencies required):

```sh
node --test tests/*.test.cjs
```

With Playwright and Chrome installed, `node tests/browser.cjs` runs an end-to-end browser smoke test using temporary synthetic files and a fresh profile.

See [REVIEW.md](REVIEW.md) for the original architecture review notes.

## License

MIT
