// Optional smoke test. Requires Playwright and installed Chrome. Uses an ephemeral profile.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const header = 'Date,Description,Category,Cost,Currency,A,B\n';
function file(name, text) {
  return { name, mimeType: 'text/csv', buffer: Buffer.from(text) };
}
const current = file(
  '2026.csv',
  header +
    '2026-03-01,REWE,Other,10,EUR,-5,5\n2026-04-04,"Movie, two",Entertainment,40,EUR,20,-20\n2026-04-09,Refund,Entertainment,-4,EUR,2,-2\n2026-04-10,Transfer,Payment,32,EUR,-32,32\n,Total balance,,0,EUR,0,0',
);
const previous = file(
  '2025.csv',
  header +
    '2025-03-04,REWE,Groceries,8,EUR,4,-4\n2025-02-02,<b>test</b>,Other,7,USD,3.5,-3.5\n2025-13-05,Invalid,Invalid,200,EUR,100,-100',
);
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 940 } });
    const errors = [],
      requests = [];
    page.setDefaultTimeout(4500);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (req.url().startsWith('http')) requests.push(req.url());
    });
    page.on('dialog', (dlg) => dlg.accept());
    const text = (sel) => page.locator(sel).innerText();
    const click = (sel) => page.locator(sel).first().click();
    const tab = (name) => click('nav [data-tab="' + name + '"]');
    await page.goto(pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href);
    assert.equal(await page.locator('.history tbody tr').count(), 5);
    const chooserEvent = page.waitForEvent('filechooser');
    await click('#upload');
    const chooser = await chooserEvent;
    assert.equal(chooser.isMultiple(), true);
    await chooser.setFiles([previous, current, current]);
    await page.waitForSelector('#accept');
    assert.match(await text('#modalBody'), /4 overlapping/);
    assert.match(await text('#modalBody'), /1 invalid/);
    await click('#saveLocal');
    await click('#accept');
    assert.match(await text('#review .stats'), /46\.00/);
    await click('#matched');
    assert.match(await text('#review .stats'), /10\.00/);
    await click('#matched');
    await click('[data-action="suggestions"]');
    assert.match(await text('#transactions'), /Apply all 1 suggestion/);
    await click('[data-action="applyAll"]');
    await page.reload();
    assert.match(await text('#review'), /Groceries/);
    await click('.breakdown [data-cat="Groceries"]');
    assert.match(await text('#ledgerNav'), /Back to Overview/);
    assert.match(await text('#filterInfo'), /Category:\s*Groceries/);
    await click('[data-action="back"]');
    assert.equal(await page.locator('#filterInfo .chip').count(), 0);
    await click('.breakdown [data-cat="Groceries"]');
    await tab('review');
    assert.equal(await page.locator('#filterInfo .chip').count(), 0);
    await click('.breakdown [data-cat="Groceries"]');
    await click('[data-unfilter-cat="Groceries"]');
    assert.equal(await page.locator('#filterInfo .chip').count(), 0);
    await click('#filter');
    await page.locator('dialog .tags label', { hasText: 'Groceries' }).click();
    await click('#go');
    await tab('review');
    assert.equal(await page.locator('.breakdown [data-cat="Groceries"][aria-pressed="true"]').count(), 1);
    await click('.breakdown [data-cat="Groceries"]');
    assert.equal(await page.locator('#filterInfo .chip').count(), 0);
    await page.setInputFiles('#files', current);
    await page.waitForSelector('#accept');
    assert.ok(await page.isDisabled('#accept'));
    await click('#close');
    await tab('ledger');
    await page.fill('#query', 'Movie');
    await click('[data-edit]');
    await page.fill('#category', 'Arts & crafts');
    await click('#commit');
    assert.match(await text('#transactions'), /Arts & crafts/);
    await click('[data-row]');
    await click('[data-action="simulate"]');
    assert.equal(await page.inputValue('#share'), '50');
    assert.match(await text('#result'), /20\.00/);
    await page.selectOption('#mode', 'quotes');
    await page.setInputFiles(
      '#prices',
      file('prices.csv', 'Date,Close,Currency\n2026-04-06,10,EUR\n2026-04-30,15,EUR'),
    );
    await page.getByText('Based on your price file').waitFor();
    assert.match(await text('#result'), /30\.00/);
    await page.fill('#share', '25');
    assert.match(await text('#result'), /15\.00/);
    await tab('insights');
    assert.doesNotMatch(await page.inputValue('#prompt'), /Movie|REWE|2026\.csv/);
    await click('[data-action="reset"]');
    await tab('ledger');
    await page.selectOption('#show', 'payments');
    assert.match(await text('#transactions'), /32\.00/);
    await page.selectOption('#currency', 'USD');
    assert.equal(await page.locator('#transactions td b').count(), 0);
    assert.match(await text('#transactions'), /<b>test<[/]b>/);
    await page.selectOption('#currency', 'EUR');
    await click('#manage');
    const download = async (selector) => {
      const pending = page.waitForEvent('download');
      await click(selector);
      return fs.readFile(await (await pending).path(), 'utf8');
    };
    const exported = await download('[data-csv="2026"]');
    assert.match(exported, /Arts & crafts/);
    assert.match(exported, /Groceries/);
    assert.match(exported, /Transfer/);
    assert.doesNotMatch(exported, /2025/);
    const backup = await download('#backup');
    assert.equal(JSON.parse(backup).rows.length, 6);
    await click('#clear');
    assert.ok(await page.isVisible('#sample'));
    await page.setInputFiles('#restore', {
      name: 'history.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backup),
    });
    await page.waitForSelector('#sample', { state: 'hidden' });
    assert.match(await text('#review'), /Arts & crafts/);
    await page.setViewportSize({ width: 375, height: 840 });
    for (const section of ['review', 'compare', 'ledger', 'invest', 'insights', 'plan']) {
      await tab(section);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Overflow on ' + section,
      );
    }
    const older = [2021, 2022, 2023, 2024].map((year) =>
      file(year + '.csv', header + year + '-04-01,Dinner,Dining,24,EUR,12,-12'),
    );
    await page.setInputFiles('#files', older);
    await click('#accept');
    assert.equal(await page.locator('.history tbody tr').count(), 6);
    assert.deepEqual(await page.locator('.breakdown th:visible').allTextContents(), [
      'Category',
      '2026',
      '2025',
      'YoY',
    ]);
    assert.equal(await page.locator('.breakdown tbody tr:first-child td:visible').count(), 4);
    assert.ok(
      await page.locator('.history > .scroller').evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        return (
          node.clientHeight <= 335 &&
          node.getBoundingClientRect().bottom <=
            node.parentElement.nextElementSibling.getBoundingClientRect().top &&
          node.querySelector('tbody tr:last-child').getBoundingClientRect().bottom <=
            node.getBoundingClientRect().bottom + 1
        );
      }),
    );
    await click('[data-year="2021"]');
    assert.match(await text('#review .stats'), /24\.00/);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log(
      'Chrome passed multi-file import, filters, editing, reload, duplicate detection, projection, privacy, exports, restore and mobile widths.',
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
