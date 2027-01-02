// Cash uses Current!W:AB and AX4:AY5 so it can refresh independently of investment rows.
function refreshCash() {
  updateCash_(false);
}

function updateCash_(editing) {
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    const book = trackerBook_();
    const output = book.getSheetByName('Current');
    if (!output) throw Error('Create Current before setting up Cash.');
    const headers = ['Cash ID', 'Cash account', 'Cash owner', 'Effective date', 'Balance GBP', 'Cash colour'];
    const sheet = book.getSheetByName('Cash') || book.insertSheet('Cash');
    if (!sheet.getLastRow()) {
      const names = typeof initialCashNames_ === 'function' ? initialCashNames_() : [];
      const colours = ['#12877e', '#5474d4', '#c37a20', '#aa60a1'];
      const initial = names.map((name, i) =>
        ['CASH' + String(i + 1).padStart(2, '0'), name, 'Family', '', '', colours[i] || '']);
      sheet.getRange(1, 1, 1 + initial.length, 6).setValues([headers, ...initial]);
      sheet.setFrozenRows(1);
      sheet.setColumnWidths(1, 6, 155);
      sheet.getRange('A1:F1').setBackground('#16394a').setFontColor('white').setFontWeight('bold');
      sheet.getRange('D2:D').setNumberFormat('yyyy-mm-dd');
      sheet.getRange('E2:E').setNumberFormat('£#,##0.00');
      sheet.getRange('D2:E').setBackground('#e1f4ee');
      sheet.getRange('D1').setNote('Append a new row with the same ID for each change. Run refreshCash before exporting Current.');
    }
    const label = 'Base expenses GBP/month';
    const labels = ['Current spending GBP/month', 'Cut back GBP/month', 'Bills only GBP/month'];
    const [heading, amounts] = sheet.getRange('H1:J2').getValues();
    labels.forEach((name, i) => {
      const cell = ['H','I','J'][i];
      if (heading[i] !== name && !(i === 0 && heading[i] === label) &&
          !sheet.getRange(cell + '1:' + cell + '2').isBlank())
        throw Error('Check Cash ' + cell + '1:' + cell + '2 before setting up monthly expenses.');
      if (amounts[i] !== '') {
        if (!cashPence_(amounts[i], 'Cash ' + cell + '2'))
          throw Error('Enter positive monthly expenses or leave the amount blank.');
      }
    });
    if (labels.some((name, i) => heading[i] !== name)) {
      sheet.getRange('H1:J1').setValues([labels]).setBackground('#16394a').setFontColor('white').setFontWeight('bold');
      sheet.getRange('H2:J2').setBackground('#e1f4ee').setNumberFormat('£#,##0.00')
        .setNote('Enter monthly household expenses in pounds. Clear to hide this scenario.')
        .setDataValidation(SpreadsheetApp.newDataValidation().requireNumberGreaterThan(0)
          .setAllowInvalid(false).build());
      sheet.setColumnWidths(8, 3, 235);
    }
    const [titles, ...data] = sheet.getDataRange().getValues();
    if (headers.some((name, i) => titles[i] !== name)) throw Error('Check the Cash headers.');
    // A date and its balance often arrive as separate edits. Keep the last good snapshot.
    const pending = data.findIndex(([id, name, , date, value]) =>
      (date !== '' || value !== '' || Boolean(id) !== Boolean(name)) &&
      (!id || !name || date === '' || value === ''));
    if (pending >= 0) {
      pendingEdit_(book,'Cash','Complete row ' + (pending + 2));
      if (editing) book.toast('Complete Cash row ' + (pending + 2) + ' to update Current.');
      return false;
    }
    const rows = latestCash_(data, trackerDate_(new Date()));
    if (output.getMaxColumns() < 51)
      output.insertColumnsAfter(output.getMaxColumns(), 51 - output.getMaxColumns());
    const previous = output.getRange(2, 23, Math.max(1, output.getLastRow() - 1), 6).getValues();
    if (previous.some(row => row.some(v => v !== '')) &&
        headers.some((name, i) => previous[0][i] !== name))
      throw Error('Current W:AB already contains other data.');
    const summary = output.getRange('W1:X1');
    if (!summary.isBlank() && summary.getValues()[0][0] !== label)
      throw Error('Current W1:X1 already contains other data.');
    const extra = output.getRange('AX4:AY5');
    if (!extra.isBlank() && extra.getValues()[0].some((name, i) => name !== labels[i + 1]))
      throw Error('Current AX4:AY5 already contains other data.');
    summary.setValues([[label, amounts[0]]]);
    output.getRange('X1').setNumberFormat('£#,##0.00');
    extra.setValues([labels.slice(1), amounts.slice(1)]);
    output.getRange('AX5:AY5').setNumberFormat('£#,##0.00');
    const block = [headers, ...rows];
    while (block.length < previous.length) block.push(Array(6).fill(''));
    output.getRange(2, 23, block.length, 6).setValues(block);
    output.getRange('W2:AB2').setBackground('#16394a').setFontColor('white').setFontWeight('bold');
    output.getRange('Z3:Z').setNumberFormat('yyyy-mm-dd');
    output.getRange('AA3:AA').setNumberFormat('£#,##0.00');
    output.setColumnWidths(23, 6, 155);
    output.setColumnWidth(23, 215);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function latestCash_(data, today) {
  const latest = new Map();
  const seen = new Set();
  data.forEach(([id, name, owner, date, value, colour], i) => {
    if (date === '' && value === '') return;
    const where = 'Cash row ' + (i + 2);
    if (!id || !name || !date || !Number.isFinite(value) || value < 0)
      throw Error(where + ' needs an ID, account name, date and non-negative balance.');
    const pence = cashPence_(value, where);
    const day = trackerDate_(date);
    const key = String(id).trim();
    if (!key || !String(name).trim() || [key, name, owner, colour].some(v => String(v).trim().startsWith('=')))
      throw Error(where + ' has invalid account details.');
    if (seen.has(key + '/' + day)) throw Error(where + ' duplicates an account and date.');
    seen.add(key + '/' + day);
    if (day <= today && (!latest.has(key) || latest.get(key)[3] < day))
      latest.set(key, [key, name, owner || 'Family', day, pence / 100, colour || '']);
  });
  return [...latest.values()];
}
