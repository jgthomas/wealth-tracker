// Run once as the workbook owner. Dedicated handlers let us remove only our timers.
function installPriceSchedule() {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  const created = [];
  try {
    const sheet = trackerBook_().getSheetByName('Current');
    if (!sheet || sheet.getRange('A2').getValue() !== 'Provider')
      throw Error('Run recalculateTracker first to initialise Current.');
    const jobs = [['scheduledFullRefresh', 6], ['scheduledEtfRefresh', 18]];
    const triggers = ScriptApp.getProjectTriggers();
    if (triggers.some(t => ['refreshTracker', 'refreshEtfs'].includes(t.getHandlerFunction())))
      throw Error('Review existing refresh triggers before installing the schedule.');
    for (const [handler, hour] of jobs) {
      const count = triggers.filter(t => t.getHandlerFunction() === handler).length;
      if (count > 1) throw Error('Duplicate triggers for ' + handler);
      if (!count) created.push(ScriptApp.newTrigger(handler).timeBased()
        .atHour(hour).everyDays(1).inTimezone('Europe/London').create());
    }
    const start = sheet.getRange('K1').getValue();
    if (!start || created.length === 2)
      sheet.getRange('J1:K1').setValues([['Schedule since', new Date().toISOString()]]);
    SpreadsheetApp.flush();
  } catch (error) {
    created.forEach(t => ScriptApp.deleteTrigger(t));
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function removePriceSchedule() {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const sheet = trackerBook_().getSheetByName('Current');
    for (const t of ScriptApp.getProjectTriggers()) {
      if (['scheduledFullRefresh', 'scheduledEtfRefresh'].includes(t.getHandlerFunction()))
        ScriptApp.deleteTrigger(t);
    }
    if (sheet && sheet.getRange('J1').getValue() === 'Schedule since')
      sheet.getRange('J1:K1').clearContent();
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function scheduledFullRefresh() {
  // Both jobs acquire their own lock. A failure must not skip the other job.
  const failures = [];
  for (const action of [refreshTracker, refreshCash]) {
    try {
      action();
    } catch (error) {
      failures.push(action.name + ': ' + error.message);
    }
  }
  if (failures.length) throw Error(failures.join(' | '));
}

function scheduledEtfRefresh() {
  refreshEtfs();
}

// Keep metadata within Current!A:V so older consumers can ignore these cells.
function refreshSummary_(summary, previous, mode, hasPrices, now) {
  const stamp = hasPrices && mode !== 'stored' ? now.toISOString() : '';
  const full = previous[4] === 'Full refresh' ? previous[5] : '';
  const etfs = previous[6] === 'ETF refresh' ? previous[7] : '';
  summary.splice(4, 4, 'Full refresh', (mode === 'all' && stamp) || full,
    'ETF refresh', stamp || etfs);
  if (previous[9] === 'Schedule since') summary.splice(9, 2, previous[9], previous[10]);
}
