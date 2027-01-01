const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../ledger.js');
const header = 'Date,Description,Category,Cost,Currency,A,B\n';
const meal = '2026-02-01,Dinner,Dining,12.50,EUR,-6.25,6.25';
const parse = (body) => L.parse(header + body, 'test.csv');
test('BOM, quoted commas, newlines and escaped quotes survive', () => {
  const { rows, errors } = L.parse(
    '\uFEFF' + header + '2023-12-31,"A, ""B""\r\nCafe",Other,25,EUR,,0',
    'a.csv',
  );
  assert.deepEqual(errors, []);
  assert.equal(rows[0].description, 'A, "B"\nCafe');
  assert.deepEqual(rows[0].amounts, [
    ['A', null],
    ['B', 0],
  ]);
  assert.throws(() => parse('"bad'), /closing quote/);
});
test('amounts include refunds and locale-specific decimals without accepting bad rows', () => {
  const data = L.parse(
    'Date;Description;Category;Cost;Currency;A;B\n29.02.2024;Hotel;Travel;1.234,56;eur;10,2;-10,2\n2022-01-03;Refund;Travel;-4,56;EUR;;',
    'test.csv',
  );
  assert.equal(L.sum(data.rows), 123000);
  assert.deepEqual(data.rows[0].amounts, [
    ['A', 1020],
    ['B', -1020],
  ]);
  const rejected = parse(
    '2024-02-30,Invalid,Other,10,EUR\n2024-03-01,Invalid,Other,oops,EUR\n,Total balance,,0,EUR,2,-2\n2024-04-04,Total balance,,0.00,EUR,,',
  );
  assert.equal(rejected.footers, 2);
  assert.equal(rejected.errors.length, 2);
  assert.equal(rejected.rows.length, 0);
  assert.throws(() => L.parse('Date,Cost,Oops\n2025,2,x'), /Expected/);
});
test('multiple years, exact overlap, corrected reimport and identical purchases', () => {
  const one = parse(meal + '\n' + meal).rows;
  const more = parse(meal + '\n' + meal.replace('2026', '2023')).rows;
  one[0].category = 'Eating out';
  const merged = L.merge(one, [more, one]);
  assert.equal(merged.overlaps, 3);
  assert.equal(merged.rows.length, 3);
  assert.equal(merged.rows[0].category, 'Eating out');
  assert.equal(L.merge(one, [more], true).added, 2);
  assert.equal(L.merge(more, [one]).added, 1);
  assert.deepEqual(L.years(merged.rows), ['2023', '2026']);
  const reversed = L.parse(
    'Date,Description,Category,Cost,Currency,B,A\n2026-02-01,Dinner,Dining,12.50,EUR,6.25,-6.25',
    'x',
  );
  assert.equal(L.merge(one, [reversed.rows]).added, 0);
});
test('filter group costs, exclude transfers, handle missing years and match activity months', () => {
  const data = parse(
    [
      meal,
      meal.replace('2026', '2025'),
      meal.replace('2026-02', '2025-01'),
      '2026-02-02,Pay,Payment,100,EUR,100,-100',
      '2024-04-23,Taxi,Travel,42,GBP,,',
      '2026-02-05,Refund,Dining,-2.5,EUR,,',
    ].join('\n'),
  ).rows;
  const eur = L.select(
    data.filter((r) => !L.isPayment(r.original)),
    { currency: 'EUR', period: 'Q1' },
  );
  assert.equal(L.sum(eur), 3500);
  assert.equal(L.sum(L.select(eur, { year: '2026', max: 0 })), -250);
  const c = L.compare(eur, eur, 2026, true);
  assert.deepEqual(c.shared, ['02']);
  assert.equal(c.deltas[0].diff, -250);
  assert.equal(L.compare(eur, eur, 2026, false).deltas[0].diff, -1500);
  assert.equal(L.compare(eur, eur, 2025, false).comparable, false);
  assert.equal(L.select(eur, { categories: ['Dining'], search: 'dIN', period: '2', min: 12 }).length, 2);
});
test('rule suggestions and backup preserve original category, participants and negative costs', () => {
  const r = parse('2022-03-01,REWE,Other,-2.00,EUR,-1,1').rows[0];
  assert.equal(L.suggest(r), 'Groceries');
  r.category = 'Food';
  assert.equal(L.suggest(r), '');
  assert.deepEqual(L.restore(JSON.stringify({ version: 1, rows: [r] })), [r]);
  assert.throws(() => L.restore(JSON.stringify({ version: 1, rows: [{ ...r, cents: '2' }] })));
  const sheet = L.sheet([r]);
  assert.deepEqual(sheet[1].slice(2, 7), ['Other', 'Food', -2, 'EUR', 'Expense']);
  assert.match(L.toCSV([['=IMPORTDATA("a")', -1]]), /^"'=IMPORTDATA\(""a""\)",-1/);
});
test('fractional ETF contributions, dated compounding, refunds and losses', () => {
  const data = parse(meal + '\n2026-03-01,Refund,Dining,-2,EUR,,').rows;
  const opts = { today: '2027-01-01', share: 50, rate: 0, horizon: 10 };
  const flat = L.scenario(data, opts);
  assert.equal(flat.paid, 525);
  assert.equal(flat.future, 525);
  const result = L.scenario([data[0]], { ...opts, rate: 5 });
  assert.ok(Math.abs(result.future - 625 * 1.05 ** (10 + 334 / 365.2425)) < 1e-8);
  assert.ok(L.scenario(data, { ...opts, rate: -10 }).gain < 0);
  assert.throws(() => L.scenario(data, { ...opts, share: 110 }));
  assert.throws(() => L.scenario([{ ...data[0], currency: 'USD' }, data[1]], opts));
});
test('historical quotes use next session and never apply the assumed rate retroactively', () => {
  const items = parse(meal).rows;
  const prices = L.parsePrices(
    'Date,Adj Close,Close,Currency\n2026-03-05,150,151,EUR\n2026-02-02,100,101,EUR',
    'EUR',
  );
  const opts = { today: '2027-01-01', share: 50, rate: 10, horizon: 1, prices };
  const s = L.scenario(items, opts);
  assert.equal(s.value, 937.5);
  assert.equal(s.gain, 312.5);
  assert.equal(s.end, '2026-03-05');
  assert.ok(Math.abs(s.future - 1031.25) < 1e-6);
  assert.throws(() => L.scenario(items, { ...opts, prices: prices.slice(1) }), /7 days/);
  assert.throws(() => L.parsePrices('Date,Close,Currency\n2026-03-01,100,USD', 'EUR'), /currency/);
  assert.throws(() => L.scenario(items, { ...opts, today: '2026-01-01' }), /valuation date/);
});
