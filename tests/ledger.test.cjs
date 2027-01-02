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
test('multi-year comparison aligns selected years and shared months', () => {
  const data = parse(
    [
      '2023-02-01,Dinner,Dining,10,EUR,-5,5',
      '2023-05-01,Market,Groceries,40,EUR,-20,20',
      '2024-02-01,Dinner,Dining,15,EUR,-7.5,7.5',
      '2024-05-01,Market,Groceries,50,EUR,-25,25',
      '2025-02-01,Dinner,Dining,20,EUR,-10,10',
      '2025-08-01,Trip,Travel,100,EUR,-50,50',
      '2026-02-01,Dinner,Dining,30,EUR,-15,15',
    ].join('\n'),
  ).rows;
  const full = L.compareYears(data, data, ['2026', '2023', '2025', '2024'], false);
  assert.deepEqual(full.years, ['2023', '2024', '2025', '2026']);
  assert.deepEqual(full.shared, ['02']);
  assert.deepEqual(full.totals, [5000, 6500, 12000, 3000]);
  assert.equal(full.series[0].category, 'Dining');
  assert.deepEqual(full.series[0].values, [1000, 1500, 2000, 3000]);
  assert.equal(full.series[0].diff, 2000);
  const matched = L.compareYears(data, data, ['2023', '2024', '2025', '2026'], true);
  assert.deepEqual(matched.totals, [1000, 1500, 2000, 3000]);
  assert.equal(matched.series.length, 1);
  assert.equal(matched.comparable, true);
  assert.equal(L.compareYears(data, data, ['2026'], false).comparable, false);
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
test('categorization suggestions cover Taxi, Toll, consolidation and everyday merchants', () => {
  const cases = [
    ['2026-01-02,Ueber to airport,Transportation-Other,24.50,EUR,-12.25,12.25', 'Taxi'],
    ['2026-01-03,Über,Other,15.00,EUR,-7.50,7.50', 'Taxi'],
    ['2026-01-04,Uber,Transportation,18.00,EUR,-9,9', 'Taxi'],
    ['2026-01-05,Bolt ride,Transportation - Other,12.00,EUR,-6,6', 'Taxi'],
    ['2026-01-06,Miles,Car,29.00,EUR,-14.50,14.50', 'Taxi'],
    ['2026-01-07,MILES trip,General,19.00,EUR,-9.50,9.50', 'Taxi'],
    ['2026-01-08,Toll,Transportation-Other,8.40,EUR,-4.20,4.20', 'Toll'],
    ['2026-01-09,Highway tolls,Transportation - Other,14.00,EUR,-7,7', 'Toll'],
    ['2026-01-10,Autobahn Maut,Transportation,11.00,EUR,-5.50,5.50', 'Toll'],
    ['2026-01-11,Vignette Austria,Car,12.40,EUR,-6.20,6.20', 'Toll'],
    ['2026-01-12,Uber Eats,Other,31.00,EUR,-15.50,15.50', 'Dining'],
    ['2026-01-13,Bolt Food,Transportation-Other,22.00,EUR,-11,11', 'Dining'],
    ['2026-01-14,Ueberweisung,Other,50.00,EUR,-25,25', ''],
    ['2026-01-15,Uber,Taxi,16.00,EUR,-8,8', ''],
    ['2026-01-16,Toll,Toll,6.00,EUR,-3,3', ''],
    ['2026-01-17,Miles,Healthcare,20.00,EUR,-10,10', ''],
    ['2026-01-18,ATM withdrawal,TV/Phone/Internet,100.00,EUR,-50,50', 'Cash'],
    ['2026-01-19,Bargeld,Cash,50.00,EUR,-25,25', ''],
    ['2026-01-20,Thai dinner,Dining out,44.00,EUR,-22,22', 'Dining'],
    ['2026-01-21,Snacks,Food and drink - Other,12.00,EUR,-6,6', 'Dining'],
    ['2026-01-22,Light bulbs,Home - Other,15.00,EUR,-7.50,7.50', 'Home'],
    ['2026-01-23,Bike lock,Transportation-Other,18.00,EUR,-9,9', 'Transportation'],
    ['2026-01-24,Random item,Other,10.00,EUR,-5,5', ''],
    ['2026-01-25,dm drogerie,Other,23.00,EUR,-11.50,11.50', 'Groceries'],
    ['2026-01-26,Kaufland,General,64.00,EUR,-32,32', 'Groceries'],
    ['2026-01-27,Bäckerei Junge,Other,9.50,EUR,-4.75,4.75', 'Dining'],
    ['2026-01-28,Café Central,General,14.00,EUR,-7,7', 'Dining'],
    ['2026-01-29,Airbnb Lisbon,Other,240.00,EUR,-120,120', 'Travel'],
    ['2026-01-30,Deutsche Bahn,Transportation-Other,59.00,EUR,-29.50,29.50', 'Bus/train'],
    ['2026-01-31,BVG ticket,Other,3.50,EUR,-1.75,1.75', 'Bus/train'],
    ['2026-02-01,Aral Tankstelle,Transportation-Other,68.00,EUR,-34,34', 'Car'],
    ['2026-02-06,Shell station,Gas/fuel,55.00,EUR,-27.50,27.50', 'Car'],
    ['2026-02-07,Diesel,Fuel,60.00,EUR,-30,30', 'Car'],
    ['2026-02-02,EasyPark,Car,6.50,EUR,-3.25,3.25', 'Parking'],
    ['2026-02-03,Telekom DSL,Other,45.00,EUR,-22.50,22.50', 'TV/Phone/Internet'],
    ['2026-02-15,Amex Monthly fee,Other,12.00,EUR,-6,6', 'Subscriptions'],
    ['2026-02-16,Amex Platinum fee,Services,55.00,EUR,-27.50,27.50', 'Subscriptions'],
    ['2026-02-22,Amex Fee,General,12.00,EUR,-6,6', 'Subscriptions'],
    ['2026-02-23,Amex monthly,Banking,12.00,EUR,-6,6', 'Subscriptions'],
    ['2026-02-24,Splitwise Pro,General,39.99,EUR,-20,20', 'Subscriptions'],
    ['2026-02-25,1 year card discount,Transportation,62.00,EUR,-31,31', 'Subscriptions'],
    ['2026-02-26,Tampons,Household supplies,5.50,EUR,-2.75,2.75', 'Groceries'],
    ['2026-02-27,Soap,Other,4.00,EUR,-2,2', 'Groceries'],
    ['2026-02-28,Xmas tree,Home - Other,45.00,EUR,-22.50,22.50', 'Groceries'],
    ['2026-03-01,Cleaning brush,Household supplies,9.00,EUR,-4.50,4.50', 'Home'],
    ['2026-03-03,Shufa,Mortgage,29.95,EUR,-15,15', 'Home'],
    ['2026-03-04,Immoscout,Mortgage,29.95,EUR,-15,15', 'Home'],
    ['2026-03-05,Hausegeld,Mortgage,35.00,EUR,-17.50,17.50', 'Home'],
    ['2026-03-06,Hausgeld,Other,35.00,EUR,-17.50,17.50', 'Home'],
    ['2026-03-02,Tax - city,General,35.00,EUR,-17.50,17.50', 'Tax'],
    ['2026-02-17,Spotify,Other,14.99,EUR,-7.50,7.50', 'Subscriptions'],
    ['2026-02-18,iCloud storage,TV/Phone/Internet,2.99,EUR,-1.50,1.50', 'Subscriptions'],
    ['2026-02-19,Amazon Prime,General,8.99,EUR,-4.50,4.50', 'Subscriptions'],
    ['2026-02-20,ChatGPT Plus,Other,20.00,EUR,-10,10', 'Subscriptions'],
    ['2026-02-21,Amex refund,Other,-20.00,EUR,10,-10', ''],
    ['2026-02-08,Netflix,TV/Phone/Internet,17.99,EUR,-9,9', 'Movies'],
    ['2026-02-09,Apple TV+,Other,9.99,EUR,-5,5', 'Movies'],
    ['2026-02-10,Paramount,Entertainment - Other,7.99,EUR,-4,4', 'Movies'],
    ['2026-02-11,Nachzahlung Übernachtungssteuer,Mortgage,42.00,EUR,-21,21', 'Tax'],
    ['2026-02-12,Tax,Mortgage,180.00,EUR,-90,90', 'Tax'],
    ['2026-02-13,Mortgage payment,Mortgage,1200.00,EUR,-600,600', ''],
    ['2026-02-14,Taxi to hotel,Other,25.00,EUR,-12.50,12.50', 'Taxi'],
    ['2026-02-04,bar bezahlt,Other,15.00,EUR,-7.50,7.50', ''],
    ['2026-02-05,Rail pass,Transportation,95.00,EUR,-47.50,47.50', ''],
  ];
  for (const [line, expected] of cases) {
    const row = parse(line).rows[0];
    assert.equal(L.suggest(row), expected, line);
  }
});
test('fractional ETF contributions, dated compounding, refunds and losses', () => {
  const data = parse(meal + '\n2026-03-01,Refund,Dining,-2,EUR,,').rows;
  const opts = { today: '2027-01-01', share: 50, rate: 0, horizon: 10 };
  const flat = L.scenario(data, opts);
  assert.equal(flat.paid, 525);
  assert.equal(flat.future, 525);
  const result = L.scenario([data[0]], { ...opts, rate: 5 });
  assert.ok(Math.abs(result.future - 625 * 1.05 ** (10 + 334 / 365.2425)) < 1e-8);
  assert.equal(result.realFuture, result.future);
  const inflated = L.scenario([data[0]], { ...opts, rate: 5, inflation: 2 });
  assert.ok(Math.abs(inflated.realFuture - result.future / 1.02 ** 10) < 1e-8);
  assert.ok(L.scenario(data, { ...opts, rate: -10 }).gain < 0);
  assert.throws(() => L.scenario(data, { ...opts, share: 110 }));
  assert.throws(() => L.scenario(data, { ...opts, inflation: -1 }));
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
test('plan buckets, allocation gaps, and multi-scenario debt+investment projections', () => {
  assert.equal(L.bucketOf('Rent'), 'fixed');
  assert.equal(L.bucketOf('Subscriptions'), 'fixed');
  assert.equal(L.bucketOf('Dining'), 'flexible');
  assert.equal(L.bucketOf('Travel'), 'irregular');

  const alloc = L.allocationPlan(
    [
      { name: 'Global Equity', targetPct: 60, current: 5000, paused: false },
      { name: 'Bonds', targetPct: 20, current: 1000, paused: false },
      { name: 'Private', targetPct: 20, current: 4000, paused: true },
    ],
    1000,
  );
  assert.equal(alloc.totalCurrent, 10000);
  assert.equal(alloc.targetSum, 100);
  assert.equal(alloc.rows[2].monthly, 0);
  assert.ok(alloc.rows[0].monthly > alloc.rows[1].monthly);
  assert.ok(Math.abs(alloc.rows[0].monthly + alloc.rows[1].monthly - 1000) < 1e-6);

  const proj = L.projectPlan({
    portfolio: 10000,
    reserve: 12000,
    debt: 4800,
    debtRate: 0,
    cashRate: 0,
    monthlyInvest: 500,
    monthlyDebt: 400,
    monthlyReserve: 200,
    years: 2,
    rate: 0,
    inflation: 0,
  });
  assert.equal(proj.debtFreeMonth, 12);
  assert.equal(proj.endDebt, 0);
  // Year 1: 500/mo -> +6000; Year 2: 500+400 redirected -> +10800; total = 26800
  assert.equal(Math.round(proj.endPortfolio), 26800);
  assert.equal(Math.round(proj.endReserve), 16800);
  assert.equal(Math.round(proj.endNetWorth), 43600);

  const inflated = L.projectPlan({
    portfolio: 10000,
    reserve: 0,
    debt: 0,
    monthlyInvest: 0,
    years: 5,
    rate: 5,
    inflation: 2,
  });
  assert.ok(inflated.endNetWorth < inflated.nominalNetWorth);

  // Full-horizon debtPayoff: zero debt, normal payoff, and stalled payment <= interest
  assert.deepEqual(L.debtPayoff(0, 5, 300), { months: 0, interest: 0, stalls: false });
  assert.equal(L.debtPayoff(10000, 6, 50).stalls, true); // 10000 * 0.06 / 12 = 50/mo interest
  assert.equal(L.debtPayoff(10000, 6, 0).stalls, true);
  const payoff = L.debtPayoff(12000, 5, 260);
  assert.equal(payoff.stalls, false);
  assert.equal(payoff.months, 52);
  assert.ok(payoff.interest > 1300 && payoff.interest < 1400);

  // 1Y quarterly granularity & exact nominal accounting identity
  const oneYr = L.projectPlan({
    portfolio: 10000,
    reserve: 5000,
    debt: 12000,
    debtRate: 5,
    cashRate: 2.5,
    monthlyInvest: 800,
    monthlyDebt: 260,
    monthlyReserve: 200,
    years: 1,
    rate: 5,
    inflation: 3,
  });
  assert.deepEqual(
    oneYr.points.map((pt) => pt.month),
    [0, 3, 6, 9, 12],
  );
  assert.equal(oneYr.debtFreeMonth, null); // not paid off within 1Y window
  assert.equal(oneYr.fullPayoff.months, 52); // fullPayoff still reports true payoff
  assert.ok(
    Math.abs(oneYr.startNetWorth + oneYr.totalContributions + oneYr.nominalGrowth - oneYr.nominalNetWorth) < 1e-6,
  );
});
