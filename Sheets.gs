/** @OnlyCurrentDoc */
// Optional bound Google Apps Script. Install only in the intended spreadsheet.
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Splitwise').addItem('Import backup', 'chooseSplitwiseBackup').addToUi();
}
function chooseSplitwiseBackup() {
  const html = HtmlService.createHtmlOutput(`
    <style>body{font:15px/1.5 system-ui;color:#222845}button{padding:9px 14px}p{white-space:pre-line}</style>
    <input id="file" type="file" accept=".json">
    <p id="status">Choose the JSON backup from Data &amp; export. Review the years before uploading.</p>
    <button id="submit" disabled>Import all listed years</button>
    <script>
      const file=document.getElementById('file'), submit=document.getElementById('submit'), statusText=document.getElementById('status');
      let raw;
      file.onchange=async()=>{
        submit.disabled=true;
        try {
          raw=await file.files[0].text();
          const data=JSON.parse(raw);
          if(data.version!==1 || data.sample!==false || !data.rows.length) throw Error();
          const counts=new Map();
          for(const row of data.rows){
            const year=row.date.slice(0,4);
            counts.set(year,(counts.get(year)||0)+1);
          }
          statusText.textContent='Create or refresh these managed tabs\\n'+[...counts].sort().map(([y,n])=>'Splitwise '+y+' · '+n+' rows').join('\\n');
          submit.disabled=false;
        } catch {statusText.textContent='Choose a non-sample dashboard backup.';}
      };
      submit.onclick=()=>{
        submit.disabled=file.disabled=true;
        statusText.textContent='Checking the existing tabs and writing rows…';
        google.script.run.withSuccessHandler(text=>{statusText.textContent=text;file.disabled=false;})
          .withFailureHandler(e=>{statusText.textContent=e.message;file.disabled=false;}).importSplitwiseBackup(raw);
      };
    </script>`);
  SpreadsheetApp.getUi().showModalDialog(html.setWidth(460).setHeight(420), 'Import Splitwise history');
}
function splitwiseTables_(raw) {
  const data = JSON.parse(raw);
  if (data.version !== 1 || data.sample !== false || !Array.isArray(data.rows) || !data.rows.length)
    throw Error('A non-sample dashboard backup is required.');
  const groups = new Map();
  for (const r of data.rows) {
    if (
      ![r.date, r.description, r.original, r.category, r.currency, r.source].every(
        (v) => typeof v === 'string',
      ) ||
      !/^\d{4}-\d\d-\d\d$/.test(r.date) ||
      !/^[A-Z]{3}$/.test(r.currency) ||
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
      throw Error('Invalid row in dashboard backup.');
    const year = r.date.slice(0, 4);
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(r);
  }
  return [...groups].map(([year, rows]) => {
    const people = [...new Set(rows.flatMap((r) => r.amounts.map((p) => p[0])))].sort();
    const values = [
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
    ];
    rows.sort((a, b) => a.date.localeCompare(b.date));
    for (const r of rows) {
      const byName = new Map(r.amounts);
      const type = /^(payment|payments|settlement|settle up)$/i.test(r.original) ? 'Transfer' : 'Expense';
      values.push([
        r.date,
        r.description,
        r.original,
        r.category,
        r.cents / 100,
        r.currency,
        type,
        r.source,
        r.record,
        ...people.map((name) => (byName.get(name) == null ? '' : byName.get(name) / 100)),
      ]);
    }
    return { name: 'Splitwise ' + year, values };
  });
}
function snapshot_(sheet) {
  const range = sheet.getDataRange();
  return Utilities.base64Encode(
    Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      JSON.stringify([range.getValues(), range.getFormulas()]),
      Utilities.Charset.UTF_8,
    ),
  );
}
function checkHistory_(existing, values) {
  // Corrections may change. A partial backup must never silently remove purchases.
  const key = (row) => JSON.stringify([row[0], row[1], row[2], row[4], row[5], row[7], row[8]]);
  const remaining = new Map();
  for (const row of values.slice(1)) remaining.set(key(row), (remaining.get(key(row)) || 0) + 1);
  for (const row of existing.slice(1)) {
    if (!remaining.get(key(row)))
      throw Error('Backup is missing existing rows. Restore the complete backup before updating.');
    remaining.set(key(row), remaining.get(key(row)) - 1);
  }
}
function importSplitwiseBackup(raw) {
  const book = SpreadsheetApp.getActiveSpreadsheet(),
    store = PropertiesService.getDocumentProperties();
  const lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    const plans = splitwiseTables_(raw);
    for (const plan of plans) {
      const sheet = book.getSheetByName(plan.name);
      if (!sheet) continue;
      const key = 'splitwise.v1.' + sheet.getSheetId();
      if (store.getProperty(key) !== snapshot_(sheet))
        throw Error(
          plan.name +
            ' is unmanaged or has manual edits. Rename that tab to keep it intact before importing.',
        );
      checkHistory_(sheet.getDataRange().getValues(), plan.values);
    }
    const result = [];
    for (const { name, values } of plans) {
      const sheet = book.getSheetByName(name) || book.insertSheet(name);
      const height = values.length,
        width = values[0].length;
      if (sheet.getMaxRows() < height) sheet.insertRowsAfter(sheet.getMaxRows(), height - sheet.getMaxRows());
      if (sheet.getMaxColumns() < width)
        sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
      const previousWidth = sheet.getLastColumn();
      const range = sheet.getRange(1, 1, height, width);
      range.setNumberFormat('@');
      sheet.getRange(2, 5, height - 1, 1).setNumberFormat('#,##0.00');
      sheet.getRange(2, 9, height - 1, 1).setNumberFormat('0');
      if (width > 9) sheet.getRange(2, 10, height - 1, width - 9).setNumberFormat('#,##0.00');
      // Keep formula-like descriptions literal.
      range.setValues(
        values.map((row) => row.map((v) => (typeof v === 'string' && /^[=']/.test(v) ? "'" + v : v))),
      );
      if (previousWidth > width) sheet.getRange(1, width + 1, height, previousWidth - width).clearContent();
      sheet.getRange(1, 1, 1, width).setFontWeight('bold').setFontColor('#ffffff').setBackground('#5144c2');
      sheet.setFrozenRows(1);
      sheet.setColumnWidths(1, width, 130);
      sheet.setColumnWidth(2, 245);
      sheet.setColumnWidth(4, 170);
      sheet.setColumnWidth(8, 215);
      SpreadsheetApp.flush();
      if (
        range.getFormulas().some((row) => row.some(Boolean)) ||
        JSON.stringify(range.getValues()) !== JSON.stringify(values)
      )
        throw Error(name + ' could not be verified. Inspect the tab before using it.');
      store.setProperty('splitwise.v1.' + sheet.getSheetId(), snapshot_(sheet));
      result.push(name + ' · ' + (height - 1) + ' rows verified');
    }
    return result.join('\n');
  } finally {
    lock.releaseLock();
  }
}
