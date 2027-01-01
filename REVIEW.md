# Splitwise dashboard review

The baseline is Git revision `f2aad37`. These line references point to its original `index.html`. The review used invented transactions only.

| Goal | Original behavior | Impact |
| --- | --- | --- |
| Load 2022–2026 and earlier | Lines 841–905 read one file and clear both arrays. Dates are grouped only after import. | A combined export works. Sequential yearly files silently replace one another. Reloading loses the session. |
| Review year over year | Lines 927–971 and 1808 onward show one category across years and a monthly chart. The chart reads the full expense array. | Search, amount and year filters can disagree with the chart. Missing months and incomplete years are hard to distinguish from lower spending. |
| Fix categories | Lines 1362–1565 use fixed rules and a single accept/reject decision. Applying those rules still requires an API key. | No manual correction, persistence or export. The README describes a different implementation. |
| Trust spending totals | Lines 866–945 and 1053–1174 combine currencies, count balance rows, omit negative costs by default and treat every nonnegative participant as paying the full cost. | Totals, payer attribution and balances can be materially wrong. Separate transfer handling is worth keeping. |
| Get recommendations | Lines 1567–1807 call Claude using a key entered in the page. The key field only appears on a specific import path. The app builds HTML from imported and generated text. | Recommendations can be unavailable or based on a broader set of expenses than the visible report. Handle external text as text. |
| Model investing | The advice prompt assumes 7% and an S&P 500 ETF over ten years. Removing a large expense only changes spending totals. | There is no reproducible calculation using purchase dates, adjustable assumptions or FTSE All-World prices. |
| Export by year | No file export or Google Sheets integration. | Corrections cannot leave the original page. |

## Reproduced on the original code

A 2022 test file disappeared when a second file loaded. The second contained a €16 meal, a −€3 refund, a £50 hotel, a €25 transfer and a zero balance footer. The page reported 66.00 and three transactions. The correct expense totals are €13 and £50. It also credited the participant with zero balances with the full 66.00. The transfer was correctly separated.

## Order of work

1. Reconcile imports by year, currency and row count. Keep transfers, refunds and repeated legitimate purchases distinct.
2. Store corrections separately from the source category. Reuse the same filtered rows across reports and scenarios.
3. Calculate scenarios locally. Give optional AI a small, inspectable summary and keep calculations out of the model.
4. Export complete calendar years independently of display filters. Test repeat uploads and conflicts before enabling writes to a real workbook.
