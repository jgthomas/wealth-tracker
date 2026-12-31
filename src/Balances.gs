function ensureBalances_(book, accounts) {
  const sheet = book.getSheetByName('Balances') || book.insertSheet('Balances');
  const headers = ['Portfolio ID', 'Effective date', 'Cash GBP', 'Pending SIPP relief GBP'];
  if (sheet.getLastRow()) {
    const existing = sheet.getRange(1, 1, 1, 4).getValues()[0];
    if (headers.some((title, i) => existing[i] !== title)) throw Error('Check the Balances column headings');
    return;
  }
  const ids = accounts.map(row => row[0]).filter(Boolean);
  sheet.setFrozenRows(1);
  sheet.getRange('A1:D1').setBackground('#16394a').setFontColor('white').setFontWeight('bold');
  sheet.getRange('A2:A').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(book.getSheetByName('Accounts').getRange('A2:A'), true)
    .setAllowInvalid(false).build());
  sheet.getRange('B2:B').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('C2:D').setNumberFormat('£#,##0.00');
  sheet.getRange('B2:D').setBackground('#e1f4ee');
  sheet.getRange('C1:D1').setNotes([[
    'Total cash on this date. Leave blank for no change. Enter 0 to clear.',
    'Total outstanding relief for the SIPP. Enter 0 when credited. Leave blank for no change.'
  ]]);
  sheet.getRange(1, 1, ids.length + 1, 4).setValues([headers, ...ids.map(id => [id, '', '', ''])]);
  sheet.setColumnWidths(1, 3, 150);
  sheet.setColumnWidth(4, 225);
}

function cashPence_(amount, location) {
  const pence = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(pence) ||
      (amount > 0 && !pence) || Math.abs(amount * 100 - pence) > 1e-6)
    throw Error(location + ' has an invalid amount. Enter whole pence.');
  return pence;
}

function balanceRows_(balances, portfolios, today) {
  const latest = new Map();
  const seen = new Set();
  balances.forEach(([id, date, cash, relief], index) => {
    if (cash === '' && relief === '') return;
    const account = portfolios.get(id);
    const location = 'Balances row ' + (index + 2);
    if (!account || !date) throw Error(location + ' needs a portfolio ID and effective date');
    const day = trackerDate_(date);
    const type = account[3];
    if (relief !== '' && relief !== 0 && type !== 'SIPP') throw Error(location + ' requires a SIPP for tax relief');
    for (const [label, amount] of [['Cash', cash], ['Pending tax relief', relief]]) {
      if (amount === '') continue;
      const pence = cashPence_(amount, location + ' ' + label);
      const key = id + '/' + label;
      if (seen.has(key + day)) throw Error(location + ' duplicates ' + key + ' on ' + day);
      seen.add(key + day);
      if (day > today || (latest.has(key) && latest.get(key).day > day)) continue;
      latest.set(key, {id, label, day, amount: pence / 100});
    }
  });
  return [...latest.values()].filter(row => row.amount > 0);
}
