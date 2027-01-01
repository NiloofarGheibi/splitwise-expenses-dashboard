const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const L = require('../ledger.js');

function fakeWorkbook() {
  const tabs = new Map(),
    properties = new Map();
  function insertSheet(name) {
    const id = tabs.size + 1;
    const sheet = {
      cells: [],
      getSheetId: () => id,
      getMaxRows: () => 1000,
      getMaxColumns: () => 26,
      getLastColumn: () => sheet.cells[0]?.length || 0,
      getDataRange: () => sheet.getRange(),
      getRange: () => ({
        setValues(v) {
          sheet.cells = JSON.parse(JSON.stringify(v)).map((row) =>
            row.map((c) => (typeof c === 'string' ? c.replace(/^'/, '') : c)),
          );
        },
        getValues: () => sheet.cells,
        getFormulas: () => sheet.cells.map((row) => row.map(() => '')),
        setNumberFormat() {},
        setFontWeight() {
          return this;
        },
        setFontColor() {
          return this;
        },
        setBackground() {},
      }),
      setFrozenRows() {},
      setColumnWidths() {},
      setColumnWidth() {},
    };
    tabs.set(name, sheet);
    return sheet;
  }
  const api = vm.createContext({
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: (n) => tabs.get(n), insertSheet }),
      flush() {},
    },
    LockService: { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getDocumentProperties: () => ({
        getProperty: (key) => properties.get(key),
        setProperty: (key, val) => properties.set(key, val),
      }),
    },
    Utilities: {
      DigestAlgorithm: {},
      Charset: {},
      computeDigest: (_, data) => crypto.createHash('sha256').update(data).digest('base64'),
      base64Encode: (x) => x,
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../Sheets.gs'), 'utf8'), api);
  return { tabs, insertSheet, run: api.importSplitwiseBackup };
}
const rows = () =>
  L.parse(
    'Date,Description,Category,Cost,Currency,A,B\n2026-01-05,=1+2,Other,10,EUR,5,-5\n2026-01-06,Paid,Payment,100,EUR,100,-100\n2023-02-01,Lunch,Dining,80,USD,40,-40',
    'test.csv',
  ).rows;
const backup = (data) => JSON.stringify({ version: 1, sample: false, rows: data });
test('simulated Sheets upload splits years, keeps transfers, verifies rows and updates without duplicating', () => {
  const { tabs, insertSheet, run } = fakeWorkbook();
  const data = rows();
  insertSheet('Sheet1').cells = [['unrelated']];
  assert.match(run(backup(data)), /Splitwise 2026 · 2 rows verified/);
  data[0].category = 'Custom';
  run(backup(data));
  assert.equal(tabs.size, 3);
  assert.deepEqual(tabs.get('Splitwise 2026').cells, L.sheet(data.slice(0, 2)));
  assert.deepEqual(tabs.get('Splitwise 2023').cells, L.sheet(data.slice(2)));
  assert.deepEqual(tabs.get('Sheet1').cells, [['unrelated']]);
  assert.throws(() => run(backup(data.slice(1))), /missing existing/);
  tabs.get('Splitwise 2023').cells[1][3] = 'Edited in Sheet';
  assert.throws(() => run(backup(data)), /manual edits/);
});
test('Sheets stops before writing any year on an unmanaged tab or demo data', () => {
  const { tabs, insertSheet, run } = fakeWorkbook();
  insertSheet('Splitwise 2023').cells = [['keep']];
  assert.throws(() => run(backup(rows())), /unmanaged/);
  assert.equal(tabs.size, 1);
  assert.throws(() => run(JSON.stringify({ version: 1, sample: true, rows: rows() })), /non-sample/);
});
test('Claude relay passes only edited text, rejects cross-site requests and keeps credentials server-side', async () => {
  const { createDashboard } = await import('../server.mjs');
  const sent = [];
  const server = createDashboard(
    { ANTHROPIC_API_KEY: 'fake-secret', ANTHROPIC_MODEL: 'test-model' },
    async (url, options) => {
      sent.push({ url, options });
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Local fixture' }] }) };
    },
  );
  const invoke = (origin, body) =>
    new Promise((resolve) => {
      const req = {
        method: 'POST',
        url: '/insights',
        headers: { host: '127.0.0.1:4173', origin, 'content-type': 'application/json' },
        setEncoding() {},
        async *[Symbol.asyncIterator]() {
          yield JSON.stringify(body);
        },
      };
      server.emit('request', req, {
        writeHead(code) {
          this.code = code;
        },
        end(text) {
          resolve([this.code, JSON.parse(text)]);
        },
      });
    });
  assert.equal((await invoke('https://external.invalid', { prompt: 'x' }))[0], 403);
  const local = 'http://127.0.0.1:4173';
  assert.equal((await invoke(local, {}))[0], 400);
  assert.deepEqual(await invoke(local, { prompt: 'Spend summary', rows: rows() }), [
    200,
    { text: 'Local fixture' },
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(JSON.parse(sent[0].options.body), {
    model: 'test-model',
    max_tokens: 1200,
    messages: [{ role: 'user', content: 'Spend summary' }],
  });
});
