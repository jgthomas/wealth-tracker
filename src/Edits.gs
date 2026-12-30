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
  const width = new Map([['Crypto', 4], ['Cash', 6], ['Owners', 4], ['Holdings', 4], ['Balances', 4], ['Fees', 7]]).get(name);
  const expenseEdit = name === 'Cash' && range.getColumn() <= 8 && range.getLastColumn() >= 8 &&
    range.getRow() <= 2 && range.getLastRow() >= 2;
  if (!width || range.getLastRow() < 2 || (range.getColumn() > width && !expenseEdit)) return;
  if (event.source.getId() !== trackerBook_().getId()) return;
  if (name === 'Crypto') return updateCrypto_('edit');
  if (name === 'Cash') return updateCash_(true);

  // An appended row may arrive one cell at a time. A zero is a complete value.
  const first = Math.max(2, range.getRow());
  const rows = sheet.getRange(first, 1, range.getLastRow() - first + 1, width).getValues();
  const pending = rows.findIndex(row => incompleteEdit_(name, row));
  if (pending >= 0) {
    event.source.toast('Complete ' + name + ' row ' + (first + pending) + ' to update Current.');
    return;
  }
  recalculateTracker();
}

function incompleteEdit_(name, row) {
  if (row.every(value => value === '')) return false;
  const [id, second, third, fourth, , share, basis] = row;
  if (!id || !second) return true;
  if (name === 'Balances') return third === '' && fourth === '';
  if (name === 'Holdings' || name === 'Owners') return third === '' || fourth === '';
  return third === '' || (id === 'Platform' &&
    (share === '' || !basis || (basis === 'Separate' && fourth === '')));
}
