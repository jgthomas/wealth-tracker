function installTrackerEditTrigger() {
  const book = trackerBook_();
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    const exists = ScriptApp.getProjectTriggers().some(t =>
      ['cashEdited', 'trackerEdited'].includes(t.getHandlerFunction()) && t.getTriggerSourceId() === book.getId() &&
      t.getEventType() === ScriptApp.EventType.ON_EDIT);
    if (!exists) ScriptApp.newTrigger('trackerEdited').forSpreadsheet(book).onEdit().create();
  } finally {
    lock.releaseLock();
  }
  refreshCash();
  book.getSheetByName('Cash').getRange('D1').setNote(
    'Append a dated balance with the same ID. Complete edits update Current automatically.');
}

// Retain the entry points referenced by previously installed Cash triggers.
function installCashEditTrigger() {
  installTrackerEditTrigger();
}

function cashEdited(event) {
  trackerEdited(event);
}

function trackerEdited(event) {
  const range = event.range;
  const sheet = range.getSheet();
  const name = sheet.getName();
  if (name === 'RefreshLog' && event.source.getId() === trackerBook_().getId()) return approveQuote_(event);
  const width = new Map([['Accounts', 9], ['Instruments', 18], ['Crypto', 4], ['Cash', 6], ['Owners', 4], ['Holdings', 4], ['Balances', 4], ['Fees', 7]]).get(name);
  const expenseEdit = name === 'Cash' && range.getColumn() <= 10 && range.getLastColumn() >= 8 &&
    range.getRow() <= 2 && range.getLastRow() >= 2;
  if (!width || range.getLastRow() < 2 || (range.getColumn() > width && !expenseEdit)) return;
  if (event.source.getId() !== trackerBook_().getId()) return;
  const book = event.source;
  try {
    if (name === 'Cash' || name === 'Crypto') {
      const applied = name === 'Cash' ? updateCash_(true) : updateCrypto_('edit');
      if (applied === false) return;
    } else {
      // Check the entire edited table. Completing one row cannot hide a second unfinished row.
      const rows = tableRows_(book,name);
      const pending = rows.findIndex(row => incompleteEdit_(name,row));
      if (pending >= 0) {
        pendingEdit_(book,name,'Complete row ' + (pending + 2));
        book.toast('Complete ' + name + ' row ' + (pending + 2) + ' to update Current.');
        return;
      }
      pendingEdit_(book,name,'');
      recalculateTracker();
      return;
    }
    pendingEdit_(book,name,'');
  } catch (error) {
    pendingEdit_(book,name,'Check changes in Sheets');
    throw error;
  }
}

function incompleteEdit_(name, row) {
  if (row.every(value => value === '')) return false;
  const [id, second, third, fourth, , share, basis] = row;
  // Balances seeds one unused row per portfolio.
  if (name === 'Balances' && id && second === '' && third === '' && fourth === '') return false;
  if (!id || !second) return true;
  if (name === 'Accounts') return !third || !fourth || !row[5];
  if (name === 'Instruments') return !row[6] || !row[7] || !row[8] || !row[10];
  if (name === 'Owners') return false;
  if (name === 'Balances') return third === '' && fourth === '';
  if (name === 'Holdings') return third === '' || fourth === '';
  return third === '' || (id === 'Platform' &&
    (share === '' || !basis || (basis === 'Separate' && fourth === '')));
}
