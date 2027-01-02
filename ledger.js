/* Shared by the offline dashboard and the Node tests. Amounts use integer cents. */
'use strict';
const Ledger = (() => {
  const unique = (values) => [...new Set(values)].sort();
  const sum = (rows) => rows.reduce((total, row) => total + row.cents, 0);
  const isPayment = (category) => /^(payment|payments|settlement|settle up)$/i.test(category);
  const day = (date) => Date.parse(date + 'T00:00:00Z') / 86400000;
  const byDate = (a, b) => a.date.localeCompare(b.date);
  const lower = (text) => text.trim().toLowerCase();
  const months = (rows) => unique(rows.map((r) => r.date.slice(0, 7)));
  const years = (rows) => unique(rows.map((r) => r.date.slice(0, 4)));
  function group(rows, key) {
    const groups = new Map();
    for (const row of rows) {
      const k = key(row);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    }
    return groups;
  }
  function csvRows(text) {
    text = text
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
    const first = text.split('\n', 1)[0];
    const delimiter = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const records = [];
    let field = '',
      record = [],
      quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const c = text[i] ?? '\n';
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (quoted || !field.trim()) quoted = !quoted;
        else field += c;
      } else if (!quoted && (c === delimiter || c === '\n')) {
        record.push(field.trim());
        field = '';
        if (c === '\n') {
          if (record.some(Boolean)) records.push(record);
          record = [];
        }
      } else field += c;
    }
    if (quoted) throw Error('A quoted field has no closing quote.');
    return records;
  }
  function dateOf(text) {
    const parts = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
    const date = parts ? parts[3] + '-' + parts[2].padStart(2, '0') + '-' + parts[1].padStart(2, '0') : text;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(day(date)) ||
      new Date(day(date) * 86400000).toISOString().slice(0, 10) !== date
    )
      throw Error('Use a valid YYYY-MM-DD or DD.MM.YYYY date.');
    return date;
  }
  function numberOf(text, decimals = 2) {
    let v = text.replace(/[\s\u00a0]/g, '').replace(/^−/, '-');
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(v)) v = v.replaceAll(',', '');
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(v)) v = v.replaceAll('.', '');
    v = v.replace(',', '.');
    if (!new RegExp('^[+-]?\\d+(\\.\\d{1,' + decimals + '})?$').test(v) || Math.abs(Number(v)) > 1e10)
      throw Error('Invalid amount or unsupported precision.');
    return Number(v);
  }
  function currencies(value) {
    const code = value.toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw Error('Use a three-letter currency.');
    return code;
  }
  function parse(text, source) {
    const [header, ...records] = csvRows(text);
    const required = ['date', 'description', 'category', 'cost', 'currency'];
    if (!header || required.some((name, i) => lower(header[i] || '') !== name))
      throw Error('Expected Date, Description, Category, Cost, Currency, then any participant columns.');
    const people = header.slice(5);
    while (people.at(-1) === '') people.pop();
    if (new Set(people).size !== people.length || people.includes(''))
      throw Error('Participant columns need distinct, non-empty names.');
    const rows = [],
      errors = [];
    let footers = 0;
    records.forEach((values, i) => {
      const [rawDate, description, original, cost, currency, ...nets] = values;
      if (
        (/^(total balance|gesamtbilanz)$/i.test(description) &&
          !original &&
          (!cost || /^[+-]?0+([,.]0+)?$/.test(cost))) ||
        (!rawDate && /^(total balance|total|balance|gesamtbilanz)\b/i.test(description)) ||
        /^total balance\b/i.test(rawDate)
      ) {
        footers++;
        return;
      }
      try {
        if (values.length < 5 || nets.slice(people.length).some(Boolean))
          throw Error('Unexpected column count. Check commas and quotes.');
        const date = dateOf(rawDate);
        const amounts = people.map((name, i) => [name, nets[i] ? Math.round(numberOf(nets[i]) * 100) : null]);
        rows.push({
          date,
          description,
          original,
          category: original || 'Uncategorized',
          cents: Math.round(numberOf(cost) * 100),
          currency: currencies(currency),
          amounts,
          source,
          record: i + 2,
        });
      } catch (e) {
        errors.push('Record ' + (i + 2) + ' · ' + e.message);
      }
    });
    return { rows, errors, footers };
  }

  // Count occurrences per source, so two identical purchases inside one file both survive.
  function fingerprint(r) {
    const amounts = r.amounts.filter(([, v]) => v !== null && v !== 0).sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify([r.date, r.description, r.original, r.cents, r.currency, amounts]);
  }
  function merge(previous, batches, keepOverlaps = false) {
    const rows = [...previous],
      seen = new Map();
    const count = (map, key) => {
      const n = (map.get(key) || 0) + 1;
      map.set(key, n);
      return n;
    };
    for (const r of previous) count(seen, fingerprint(r));
    let overlaps = 0;
    for (const batch of batches) {
      const within = new Map();
      for (const row of batch) {
        const key = fingerprint(row);
        if (count(within, key) <= (seen.get(key) || 0)) {
          overlaps++;
          if (!keepOverlaps) continue;
        }
        rows.push(row);
        count(seen, key);
      }
    }
    return { rows, overlaps, added: rows.length - previous.length };
  }
  function suggest(row) {
    const current = row.original || 'Uncategorized';
    if (row.category !== current || isPayment(row.original)) return '';
    const desc = row.description || '';
    const finish = (target) => (target && lower(target) !== lower(current) ? target : '');
    if (/(?<![\p{L}\p{N}])(cash|atm|bargeld|geldautomat|withdrawal|abhebung)(?![\p{L}\p{N}])/iu.test(desc)) {
      return finish('Cash');
    }
    if (
      /^taxes$/i.test(current.trim()) ||
      /(?<![\p{L}\p{N}])(tax|taxes|steuer(?:n|nachzahlung|berater|erklärung|erklaerung)?|[\p{L}]+steuer|kurtaxe|finanzamt)(?![\p{L}\p{N}])/iu.test(
        desc,
      )
    ) {
      return finish('Tax');
    }
    if (/hotel|plane|flight/i.test(row.original)) return finish('Travel');
    if (/^dining out$/i.test(current.trim())) return finish('Dining');
    if (/^(gas\/fuel|gas|fuel)$/i.test(current.trim())) return finish('Car');
    if (
      /(?<![\p{L}\p{N}])((?:amex|american\s*express)\s*(?:monthly|annual|yearly|card|gold|platinum|green)?\s*(?:fees?|gebühr|gebuehr|jahresgebühr|jahresgebuehr|membership)|(?:amex|american\s*express)\s+(?:monthly|annual|yearly)|splitwise\s*pro|1\s*year\s*card\s*discount|bahncard|spotify|apple\s*(?:music|one)|youtube\s*premium|amazon\s*prime|audible|icloud|google\s*one|dropbox|onedrive|1password|bitwarden|chatgpt|openai|claude|notion|adobe|(?:microsoft|office)\s*365|patreon|substack|linkedin\s*premium)(?![\p{L}\p{N}])/iu.test(
        desc,
      )
    ) {
      return finish('Subscriptions');
    }
    if (
      /(?<![\p{L}\p{N}])(schufa|shufa|immoscout(?:24)?|immobilien\s*scout|hause?geld)(?![\p{L}\p{N}])/iu.test(desc)
    ) {
      return finish('Home');
    }
    const generic = /\b(other|general|uncategorized)\b|^$/i.test(row.original);
    const household = /^household\s*supplies$/i.test(current.trim());
    const transport = /transport|\bcar\b/i.test(row.original);
    const media = /entertainment|tv\/phone\/internet/i.test(row.original);
    if (generic || household || transport || media) {
      const rules = [
        [
          /(?<![\p{L}\p{N}])(netflix|disney\+?|apple\s*tv\+?|paramount\+?|prime\s*video|hbo|wow|sky|dazn|crunchyroll|mubi|joyn|rtl\+)(?![\p{L}\p{N}])/iu,
          'Movies',
          generic || media,
        ],
        [
          /(?<![\p{L}\p{N}])(telekom|vodafone|congstar|o2|1&1|gez|rundfunk)(?![\p{L}\p{N}])/iu,
          'TV/Phone/Internet',
          generic,
        ],
        [
          /(?<![\p{L}\p{N}])(flink|rewe|edeka|aldi|lidl|kaufland|penny|netto|alnatura|bio\s*company|denns|nahkauf|picnic|knuspr|tegut|dm|rossmann|tampons?|soap|seife|xmas\s*tree|christmas\s*tree|weihnachtsbaum)(?![\p{L}\p{N}])/iu,
          'Groceries',
          generic || household,
        ],
        [
          /(?<![\p{L}\p{N}])(restaurant|lieferando|wolt|u[e]?ber\s*eats|über\s*eats|bolt\s*food|caf[eé]|coffee|kaffee|bäckerei|baeckerei|bakery|pizza|sushi|döner|doener|bistro|starbucks|pub|kneipe)(?![\p{L}\p{N}])/iu,
          'Dining',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(airbnb|booking(?:\.com)?|lufthansa|ryanair|eurowings|easyjet)(?![\p{L}\p{N}])/iu,
          'Travel',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(tolls?|maut|autobahnmaut|vignette|p[eé]age|telepass)(?![\p{L}\p{N}])/iu,
          'Toll',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(u[e]?ber|über|taxi|bolt|miles|free\s*now)(?![\p{L}\p{N}])/iu,
          'Taxi',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(deutsche\s*bahn|db|bvg|mvg|hvv|s-?bahn|u-?bahn|flixbus|flixtrain|deutschlandticket)(?![\p{L}\p{N}])/iu,
          'Bus/train',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(aral|shell|jet|esso|tankstelle|tanken|benzin|diesel|fuel|gas\s*station)(?![\p{L}\p{N}])/iu,
          'Car',
          generic || transport,
        ],
        [
          /(?<![\p{L}\p{N}])(parking|parkhaus|parken|easypark|parkticket|parkschein)(?![\p{L}\p{N}])/iu,
          'Parking',
          generic || transport,
        ],
      ];
      const match = rules.find(([regex, , enabled]) => enabled && regex.test(desc))?.[1] || '';
      if (match) return finish(match);
    }
    if (household) return finish('Home');
    const otherParent = /^(.+?)\s*-\s*other$/i.exec(current.trim());
    if (otherParent) {
      const parent = otherParent[1].trim();
      return finish(/^food and drink$/i.test(parent) ? 'Dining' : parent);
    }
    return '';
  }
  function select(rows, filters) {
    const { currency, year, period, categories, search, min, max } = filters;
    return rows.filter((r) => {
      const month = Number(r.date.slice(5, 7));
      return (
        (!currency || currency === r.currency) &&
        (!year || r.date.startsWith(year + '-')) &&
        (!period ||
          (period.startsWith('Q') ? Math.ceil(month / 3) === Number(period[1]) : month === Number(period))) &&
        (!categories?.length || categories.includes(r.category)) &&
        (!search || lower(r.description).includes(lower(search))) &&
        (min == null || min === '' || r.cents >= Math.round(Number(min) * 100)) &&
        (max == null || max === '' || r.cents <= Math.round(Number(max) * 100))
      );
    });
  }
  function compare(rows, coverage, year, matched) {
    const a = String(year),
      b = String(Number(year) - 1);
    const inYear = (data, y) => data.filter((r) => r.date.startsWith(y + '-'));
    const available = (y) => months(inYear(coverage, y)).map((s) => s.slice(5));
    const currentMonths = available(a),
      priorMonths = available(b);
    const shared = currentMonths.filter((m) => priorMonths.includes(m));
    const useShared = matched && priorMonths.length > 0;
    const take = (y) => inYear(rows, y).filter((r) => !useShared || shared.includes(r.date.slice(5, 7)));
    const current = take(a),
      previous = take(b);
    const deltas = unique([...current, ...previous].map((r) => r.category))
      .map((category) => {
        const amount = (data) => sum(data.filter((r) => r.category === category));
        const now = amount(current),
          then = amount(previous);
        return { category, now, then, diff: now - then };
      })
      .sort((a, b) => b.now - a.now);
    return {
      current,
      previous,
      currentMonths,
      priorMonths,
      shared,
      deltas,
      comparable: !!(currentMonths.length && priorMonths.length && (!matched || shared.length)),
    };
  }
  function compareYears(rows, coverage, selectedYears, matched) {
    const years = unique(selectedYears.map(String));
    const inYear = (data, y) => data.filter((r) => r.date.startsWith(y + '-'));
    const monthsByYear = Object.fromEntries(
      years.map((y) => [y, months(inYear(coverage, y)).map((s) => s.slice(5))]),
    );
    const shared = years.length
      ? monthsByYear[years[0]].filter((m) => years.every((y) => monthsByYear[y].includes(m)))
      : [];
    const useShared = Boolean(matched && years.length > 1);
    const buckets = new Map(
      years.map((y) => [
        y,
        inYear(rows, y).filter((r) => !useShared || shared.includes(r.date.slice(5, 7))),
      ]),
    );
    const totals = years.map((y) => sum(buckets.get(y)));
    const allCategories = unique([...buckets.values()].flat().map((r) => r.category));
    const series = allCategories
      .map((category) => {
        const values = years.map((y) => sum(buckets.get(y).filter((r) => r.category === category)));
        const first = values[0] || 0;
        const last = values.at(-1) || 0;
        const total = values.reduce((a, b) => a + b, 0);
        return { category, values, first, last, diff: last - first, total };
      })
      .sort((a, b) => b.last - a.last || b.total - a.total);
    return {
      years,
      monthsByYear,
      shared,
      totals,
      series,
      comparable: years.length >= 2 && (!useShared || shared.length > 0),
    };
  }
  function parsePrices(text, currency) {
    const [head, ...records] = csvRows(text);
    const names = head?.map(lower) || [];
    const index = names.includes('adj close') ? names.indexOf('adj close') : names.indexOf('close');
    if (!names.includes('date') || index < 0 || !records.length)
      throw Error('Expected Date and Close or Adj Close columns.');
    const prices = records
      .map((record, i) => {
        try {
          const date = dateOf(record[names.indexOf('date')]);
          if (names.includes('currency') && currencies(record[names.indexOf('currency')]) !== currency)
            throw Error('The quote currency must match ' + currency + '.');
          const close = numberOf(record[index], 10);
          if (close <= 0) throw Error('Use positive prices.');
          return { date, close };
        } catch (e) {
          throw Error('Price record ' + (i + 2) + ' · ' + e.message);
        }
      })
      .sort(byDate);
    if (unique(prices.map((q) => q.date)).length !== prices.length)
      throw Error('More than one quote on the same date.');
    return prices;
  }
  function scenario(rows, { share, rate, horizon, inflation = 0, today, prices }) {
    if (
      ![share, rate, horizon, inflation].every(Number.isFinite) ||
      share < 0 ||
      share > 100 ||
      rate <= -100 ||
      rate > 100 ||
      inflation < 0 ||
      inflation > 50 ||
      horizon < 0 ||
      horizon > 50 ||
      !Number.isInteger(horizon)
    )
      throw Error('Check the percentage, return, inflation and years.');
    if (unique(rows.map((r) => r.currency)).length > 1) throw Error('Select one currency.');
    const end = prices ? prices.at(-1).date : today;
    if (end > today || rows.some((r) => r.date > end))
      throw Error('The valuation date must cover the last selected expense and cannot be in the future.');
    let value = 0,
      paid = 0,
      index = 0;
    const entries = [];
    for (const r of [...rows].sort(byDate)) {
      const amount = (r.cents * share) / 100;
      let factor;
      if (prices) {
        while (prices[index]?.date < r.date) index++;
        const q = prices[index];
        if (!q || day(q.date) - day(r.date) > 7)
          throw Error('Missing a price within 7 days after ' + r.date + '. Check the date range.');
        factor = prices.at(-1).close / q.close;
      } else factor = Math.pow(1 + rate / 100, (day(end) - day(r.date)) / 365.2425);
      paid += amount;
      value += amount * factor;
      entries.push({ year: r.date.slice(0, 4), amount, value: amount * factor });
    }
    const future = value * Math.pow(1 + rate / 100, horizon);
    const realFuture = future / Math.pow(1 + inflation / 100, horizon);
    return { end, paid, value, gain: value - paid, future, realFuture, entries };
  }
  function bucketOf(category) {
    const c = lower(category || '');
    if (/^(rent|mortgage|home|utilities|insurance|tax|health|tv\/phone\/internet|subscriptions|bus\/train)$/.test(c))
      return 'fixed';
    if (/^(travel|car|maintenance|toll|cash|general|other|uncategorized|parking)$/.test(c)) return 'irregular';
    return 'flexible';
  }
  function allocationPlan(buckets, monthlyContribution) {
    const clean = buckets.map((b) => ({
      name: String(b.name || '').trim() || 'Untitled',
      targetPct: Math.max(0, Number(b.targetPct) || 0),
      current: Math.max(0, Number(b.current) || 0),
      paused: Boolean(b.paused),
    }));
    const targetSum = clean.reduce((s, b) => s + b.targetPct, 0);
    const totalCurrent = clean.reduce((s, b) => s + b.current, 0);
    const contrib = Math.max(0, Number(monthlyContribution) || 0);
    const projectedTotal = totalCurrent + contrib;
    const rows = clean.map((b) => {
      const currentPct = totalCurrent > 0 ? (b.current * 100) / totalCurrent : 0;
      const targetAtCurrent = targetSum > 0 ? (totalCurrent * b.targetPct) / targetSum : 0;
      const targetAtNext = targetSum > 0 ? (projectedTotal * b.targetPct) / targetSum : 0;
      const gap = targetAtCurrent - b.current;
      const need = b.paused ? 0 : Math.max(0, targetAtNext - b.current);
      return { ...b, currentPct, gap, need, monthly: 0 };
    });
    const active = rows.filter((r) => !r.paused && r.targetPct > 0);
    const totalNeed = active.reduce((s, r) => s + r.need, 0);
    if (contrib > 0 && active.length) {
      if (totalNeed > 0) {
        for (const r of active) r.monthly = (contrib * r.need) / totalNeed;
      } else {
        const activeTarget = active.reduce((s, r) => s + r.targetPct, 0);
        for (const r of active) r.monthly = activeTarget > 0 ? (contrib * r.targetPct) / activeTarget : 0;
      }
    }
    return { rows, totalCurrent, targetSum, monthlyContribution: contrib };
  }
  function debtPayoff(debt, debtRate, monthlyDebt) {
    let loan = Math.max(0, Number(debt) || 0);
    if (loan === 0) return { months: 0, interest: 0, stalls: false };
    const payAmt = Math.max(0, Number(monthlyDebt) || 0);
    const rDebt = Math.max(0, Number(debtRate) || 0) / 100 / 12;
    if (payAmt <= loan * rDebt) return { months: null, interest: null, stalls: true };
    let months = 0,
      interest = 0;
    while (loan >= 0.01 && months < 600) {
      const i = loan * rDebt;
      interest += i;
      const due = loan + i;
      loan = Math.max(0, due - Math.min(due, payAmt));
      months++;
    }
    return { months: loan < 0.01 ? months : null, interest, stalls: false };
  }
  function projectPlan({
    portfolio = 0,
    reserve = 0,
    debt = 0,
    debtRate = 0,
    cashRate = 0,
    monthlyInvest = 0,
    monthlyDebt = 0,
    monthlyReserve = 0,
    years = 5,
    rate = 5,
    inflation = 2,
  }) {
    const monthsTotal = Math.max(1, Math.round(years * 12));
    const step = years <= 1 ? 3 : 12;
    const rInv = Math.pow(1 + rate / 100, 1 / 12) - 1;
    const rCash = Math.pow(1 + Math.max(0, cashRate) / 100, 1 / 12) - 1;
    const rDebt = Math.max(0, debtRate) / 100 / 12;
    const startPortfolio = Math.max(0, portfolio),
      startReserve = Math.max(0, reserve),
      startDebt = Math.max(0, debt);
    let inv = startPortfolio,
      cash = startReserve,
      loan = startDebt;
    let contributed = 0,
      reserveContributed = 0,
      debtPaid = 0,
      interestPaid = 0,
      debtFreeMonth = loan === 0 ? 0 : null;
    const points = [
      {
        month: 0,
        year: 0,
        portfolio: inv,
        reserve: cash,
        debt: loan,
        netWorth: inv + cash - loan,
        nominalNetWorth: inv + cash - loan,
        nominalPortfolio: inv,
        nominalReserve: cash,
        nominalDebt: loan,
      },
    ];
    for (let m = 1; m <= monthsTotal; m++) {
      let extraToInvest = 0;
      if (loan > 0) {
        const interest = loan * rDebt;
        interestPaid += interest;
        const due = loan + interest;
        const pay = Math.min(due, Math.max(0, monthlyDebt));
        loan = Math.max(0, due - pay);
        debtPaid += pay;
        extraToInvest = Math.max(0, monthlyDebt - pay);
        if (loan < 0.01) {
          loan = 0;
          if (debtFreeMonth === null) debtFreeMonth = m;
        }
      } else {
        extraToInvest = Math.max(0, monthlyDebt);
      }
      const invAdd = Math.max(0, monthlyInvest) + extraToInvest;
      inv = Math.max(0, inv * (1 + rInv) + invAdd);
      contributed += invAdd;
      const resAdd = Math.max(0, monthlyReserve);
      cash = Math.max(0, cash * (1 + rCash) + resAdd);
      reserveContributed += resAdd;
      if (m % step === 0 || m === monthsTotal) {
        const deflator = Math.pow(1 + Math.max(0, inflation) / 100, m / 12);
        points.push({
          month: m,
          year: m / 12,
          portfolio: inv / deflator,
          reserve: cash / deflator,
          debt: loan / deflator,
          netWorth: (inv + cash - loan) / deflator,
          nominalNetWorth: inv + cash - loan,
          nominalPortfolio: inv,
          nominalReserve: cash,
          nominalDebt: loan,
        });
      }
    }
    const end = points.at(-1);
    const startNetWorth = startPortfolio + startReserve - startDebt;
    const totalContributions = contributed + reserveContributed + debtPaid;
    const nominalGrowth = end.nominalNetWorth - startNetWorth - totalContributions;
    return {
      points,
      startNetWorth,
      endPortfolio: end.portfolio,
      endReserve: end.reserve,
      endDebt: end.debt,
      endNetWorth: end.netWorth,
      nominalNetWorth: end.nominalNetWorth,
      contributed,
      reserveContributed,
      debtPaid,
      totalContributions,
      principalReduced: startDebt - loan,
      nominalGrowth,
      interestPaid,
      debtFreeMonth,
      fullPayoff: debtPayoff(startDebt, debtRate, monthlyDebt),
    };
  }
  function sheet(rows) {
    const people = unique(rows.flatMap((r) => r.amounts.map(([name]) => name)));
    return [
      [
        'Date',
        'Description',
        'Original category',
        'Corrected category',
        'Cost',
        'Currency',
        'Type',
        'Source',
        'Record',
        ...people.map((p) => 'Net · ' + p),
      ],
      ...[...rows].sort(byDate).map((r) => {
        const values = new Map(r.amounts);
        return [
          r.date,
          r.description,
          r.original,
          r.category,
          r.cents / 100,
          r.currency,
          isPayment(r.original) ? 'Transfer' : 'Expense',
          r.source,
          r.record,
          ...people.map((name) => (values.get(name) == null ? '' : values.get(name) / 100)),
        ];
      }),
    ];
  }
  function toCSV(table) {
    return (
      table
        .map((row) =>
          row
            .map((cell) => {
              if (typeof cell === 'number') return String(cell);
              const text = /^[\s]*[=+\-@＝＋－＠\t\r\n]/u.test(cell) ? "'" + cell : cell;
              return '"' + text.replaceAll('"', '""') + '"';
            })
            .join(','),
        )
        .join('\r\n') + '\r\n'
    );
  }
  function restore(text) {
    const data = JSON.parse(text);
    if (data.version !== 1 || !Array.isArray(data.rows) || !data.rows.length)
      throw Error('Choose a dashboard JSON backup.');
    return data.rows.map((r) => {
      if (
        ![r.description, r.original, r.category, r.source, r.currency, r.date].every(
          (s) => typeof s === 'string',
        ) ||
        !r.category.trim() ||
        isPayment(r.category) !== isPayment(r.original) ||
        dateOf(r.date) !== r.date ||
        currencies(r.currency) !== r.currency ||
        !Number.isSafeInteger(r.cents) ||
        !Number.isSafeInteger(r.record) ||
        !Array.isArray(r.amounts) ||
        !r.amounts.every(
          (p) =>
            Array.isArray(p) &&
            p.length === 2 &&
            typeof p[0] === 'string' &&
            (p[1] === null || Number.isSafeInteger(p[1])),
        )
      )
        throw Error('Invalid backup row.');
      return r;
    });
  }
  return {
    unique,
    sum,
    isPayment,
    months,
    years,
    group,
    parse,
    merge,
    select,
    suggest,
    compare,
    compareYears,
    scenario,
    bucketOf,
    allocationPlan,
    debtPayoff,
    projectPlan,
    parsePrices,
    sheet,
    toCSV,
    restore,
    byDate,
  };
})();
if (typeof module !== 'undefined') module.exports = Ledger;
