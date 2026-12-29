function setupTracker() {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const properties = PropertiesService.getUserProperties();
    const id = properties.getProperty('trackerSpreadsheetId');
    const book = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('Personal investment tracker');
    if (!id) {
      properties.setProperty('trackerSpreadsheetId', book.getId());
      book.setSpreadsheetTimeZone('Europe/London');
      book.getSheets()[0].setName('Accounts');
    }
    for (const [name, headers] of Object.entries(trackerHeaders_())) {
      const sheet = book.getSheetByName(name) || book.insertSheet(name);
      const range = sheet.getRange(1, 1, 1, headers.length);
      const existing = range.getValues()[0];
      if (existing.some((title, i) => title && title !== headers[i])) {
        throw Error('Unexpected column order in ' + name);
      }
      const previous = existing.findIndex(title => !title);
      if (previous < 0) continue;
      if (sheet.getLastColumn() > previous) throw Error('Check unnamed columns in ' + name);
      sheet.setFrozenRows(1);
      range.setValues([headers]).setBackground('#16394a').setFontColor('white').setFontWeight('bold');
      if (name === 'Accounts') sheet.getRange('E2:I').setBackground('#e1f4ee');
      if (name === 'Fees') {
        sheet.getRange('C2:C').setNumberFormat('0.000%');
        sheet.getRange('F2:F').setNumberFormat('0.000%');
      }
      if (name === 'Holdings') {
        sheet.getRange('C2:C').setNumberFormat('yyyy-mm-dd');
        sheet.getRange('C2:D').setBackground('#e1f4ee');
      }
      sheet.autoResizeColumns(1, headers.length);
    }
    ensureBalances_(book, tableRows_(book, 'Accounts'));
    SpreadsheetApp.flush();
    console.log(book.getUrl());
  } finally {
    lock.releaseLock();
  }
}

// Column order is shared by setup, price retrieval and valuation. Append new fields on the right.
function trackerHeaders_() {
  return {
    Accounts: ['Portfolio ID', 'Account ID', 'Provider', 'Account type', 'Portfolio name',
      'Owner', 'Wrapper', 'Platform colour', 'Show portfolio name'],
    Fees: ['Type', 'Provider or instrument ID', 'Annual rate', 'Minimum GBP', 'Maximum GBP', 'Profit share', 'Basis'],
    Owners: ['Owner ID', 'Display name', 'Theme', 'Display order'],
    Instruments: ['Instrument ID', 'Fund name', 'ISIN', 'SEDOL', 'Ticker', 'Exchange',
      'Currency', 'Denomination', 'Source', 'Source ID', 'Basis', 'Display name',
      'Fund colour', 'Asset class', 'Refresh', 'Allow forward price', 'Fund GUID', 'Factsheet slug'],
    Holdings: ['Portfolio ID', 'Instrument ID', 'Effective date', 'Units'],
    Prices: ['Instrument ID', 'Price date', 'Original price', 'Currency', 'Denomination',
      'GBP price', 'Source', 'Retrieved at', 'Status']
  };
}

function trackerBook_() {
  const id = PropertiesService.getUserProperties().getProperty('trackerSpreadsheetId');
  if (!id) throw Error('Run setupTracker first');
  return SpreadsheetApp.openById(id);
}

function tableRows_(book, name) {
  const sheet = book.getSheetByName(name);
  if (!sheet) throw Error('Missing ' + name + '. Run setupTracker first.');
  return sheet.getDataRange().getValues().slice(1);
}

function uniqueRows_(book, name) {
  const result = new Map();
  for (const row of tableRows_(book, name)) {
    if (row.every(value => value === '')) continue;
    if (!row[0] || result.has(row[0])) throw Error('Missing or duplicate ID in ' + name);
    result.set(row[0], row);
  }
  return result;
}

function instruments_(book) {
  const funds = new Map();
  for (const [id, row] of uniqueRows_(book, 'Instruments')) {
    const [, name, isin, sedol, ticker, exchange, currency, denomination, source, sourceId,
      basis, display, colour, asset, refresh, forward, guid, slug] = row;
    funds.set(id, {id, name, isin, sedol, ticker, exchange, currency, denomination, source,
      sourceId, basis, display, colour, asset, refresh, forward: forward === true, guid, slug});
  }
  return funds;
}
