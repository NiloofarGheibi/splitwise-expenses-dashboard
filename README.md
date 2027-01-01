# Splitwise expense dashboard

Open **index.html** in a desktop browser. Keep dashboard.css, dashboard.js and ledger.js beside it. There is no build step or external script. The demo has fictional expenses for 2022–2026. A first import replaces them.

Read [the project review](REVIEW.md) for what the original dashboard offered and the issues reproduced with test data. The original source is available in Git at revision `f2aad37`.

## First review

1. Choose **Import CSVs** and select multiple Splitwise group exports together. You can add older files later. Check the preview for years, overlaps and skipped records before importing. If any rows were skipped, fix the source CSV and import again.
2. Select **Remember history and corrections in this browser** on a private device if you want to reload the data automatically. Otherwise the session ends on reload. Use **Data & export → Download backup** regularly. The unencrypted JSON backup includes source filenames, participants and the full history. Keep it private.
3. **Overview** starts on the latest imported year in EUR when present. Change currency for other expenses. Use the year control, quarter or month selector, clickable bars, or **Filters** for descriptions, multiple categories and amounts. Select **All years** for totals across the history. The comparison panels then use the latest expense year and its immediate predecessor.
4. **Match months** compares only months with expense activity in both years. It also narrows the current transactions, insights and ETF selection. Year by year always shows the imported period in each year. Activity in a month does not prove complete coverage. A blank comparison means the prior year or a meaningful percentage baseline is missing.
5. In **Transactions**, click a category to edit it or select rows for a bulk change. Filter to **With suggestions** to review rule-based matches. Undo the last change or restore original labels. Search applies across views. Excluding a large purchase in Overview is temporary.
6. **Data & export** downloads a calendar-year CSV or one JSON backup covering every year. Exports retain original and corrected categories, transfers, source file, record number and signed participant amounts. Filters and exclusions do not delete data. Restore using the JSON backup. A yearly report CSV is intended for spreadsheets.

Browser storage is specific to the browser and location. It may be unavailable, limited or cleared for local files and private windows. Download a backup before moving the folder, switching to the optional server or clearing storage. Restoring replaces the current history. Clear local history returns to the example data.

## Supported inputs

Use UTF-8 exports with English headings in this order. The number of participant columns may vary.

```csv
Date,Description,Category,Cost,Currency,Alex,Sam
2025-12-20,"Dinner, two people",Dining,40.00,EUR,20,-20
2026-01-05,REWE,Other,62.10,EUR,-31.05,31.05
2026-01-06,Reimbursement,Payment,30,EUR,30,-30
```

- Dates use YYYY-MM-DD or DD.MM.YYYY. Comma, semicolon and tab delimiters, quoted fields and decimal commas are supported. Amounts use up to two decimals. Check the review if using a localized export.
- The spending measure is the full Cost, including negative refunds. Signed participant balances appear separately. A net balance cannot establish the exact amount each person paid. Payment, Payments, Settle up and Settlement rows stay out of spending and investing.
- Each currency is separate. There is no foreign exchange conversion. Totals and projections use one currency at a time.
- The overlap check matches date, description, original category, amount, currency and nonzero participant balances. Identical expenses within one file retain their count. When files overlap, the largest occurrence count is kept by default and existing corrections win. Choose **Keep overlapping rows** if independent purchases coincide. Changed source data may create additional rows because the CSV has no durable transaction ID.

## Investment comparison

Choose **ETF what-if** and select categories, or select individual transactions and choose **Model expenses**. The initial investment is **50%** of each selected full bill. Adjust the percentage to match the amount you could actually redirect.

**Illustrative constant rate** uses an editable 5% annual assumption and initially projects another 10 years. It compounds each signed amount from its expense date to today using elapsed days divided by 365.2425. The rate is a scenario parameter, not a forecast or actual fund performance. Negative rates and a zero return are supported.

**Historical prices from CSV** requires a daily price series for a single accumulating FTSE All-World ETF in the same currency as the spending. One EUR example is VWCE, ISIN IE00BK5BQT80, in [Vanguard's listing information](https://www.vanguard.co.uk/professional/product/etf/equity/9679/ftse-all-world-ucits-etf-usd-accumulating). Use Date and Close or Adj Close. The optional Currency column is checked when present. Without that column you must check the currency. The dashboard cannot verify the security or data provider. Prices stay in the current session.

```csv
Date,Close,Currency
2026-01-05,100.00,EUR
2026-01-06,101.50,EUR
```

These are fictional example quotes. Each contribution buys fractional units on the first available date on or after the expense, up to seven days later. The last quote values all units. The dashboard flags missing coverage. The annual assumption only applies to the additional years in this mode. Refunds reduce contributions on their dates. Gains are the modeled balance less contributions. There are no additional contributions, FX adjustments, trading costs, personal taxes or inflation adjustments.

## Spending insights

Offline insights analyze filtered totals, repeated purchases, changes in spending and potential reductions. **Copy for ChatGPT** copies an editable summary. Paste it into ChatGPT yourself if you want AI feedback. Review category names because they may be sensitive. This action does not send anything to a model.

For optional Claude access, use Node.js 20+ and set `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in your shell. Choose a model available to your account. Keep the key outside the project. See [Anthropic's API key guide](https://platform.claude.com/docs/en/manage-claude/api-keys). From this directory run

```sh
node server.mjs
```

Open [the local dashboard](http://127.0.0.1:4173) and restore a backup if needed. **Send to Claude** sends only the displayed, editable summary through the local server to the [Messages API](https://platform.claude.com/docs/en/api/messages/create). Charges may apply. Stop the server with Ctrl+C. The offline dashboard never requires an API key.

## Optional Google Sheets import

No workbook is linked automatically. For a single year, download its CSV and use **File → Import → Insert new sheet(s)** in the destination spreadsheet. Turn off conversion to formulas when available.

For repeated multi-year imports, install [Sheets.gs](Sheets.gs) once in the intended workbook. No public deployment or web endpoint is needed. The script runs in the spreadsheet where you install it. See [Google's guide to bound dialogs](https://developers.google.com/apps-script/guides/dialogs).

1. Open the destination spreadsheet and choose **Extensions → Apps Script**. Add the contents of Sheets.gs to the bound project, save and reload the workbook. Preserve any existing scripts. If there is already an `onOpen` function, merge the menu setup into it.
2. Download a dashboard JSON backup after correcting categories. Under **Splitwise → Import backup** in Sheets, select the JSON file, check the years and row counts, then choose **Import all listed years**. Google may request authorization. The built-in sample is blocked.
3. Each year gets one tab named `Splitwise 2026`, `Splitwise 2025` and so on. The import checks written cell values and counts. Check the result against **Data & export** before using the reports. For expense totals filter Type to Expense and group by Currency.
4. Keep corrections in the dashboard and import the complete backup again to update those tabs. Manual content changes, unmanaged tabs with the same name and missing prior rows in an updated year stop the import. Tabs for absent years are left alone. Formatting edits on managed tabs can be reset. Rename a conflicting tab if you need to preserve it.

This is a manual one-way import. It sends full expense details including participant names to the selected workbook. Check sharing first. The script preflights all years but writes one tab at a time. If a quota or execution error interrupts it, inspect the affected tabs before retrying. It has been exercised against a simulated workbook only.

## Verification

Run the offline suite with `node --test tests/*.test.cjs`. The integrations use a fake workbook and a stub Claude response. With Playwright and Google Chrome available, `node tests/browser.cjs` runs the browser smoke test on temporary files and a fresh profile. No real financial data or credentials are required.

The original project's MIT license applies.
