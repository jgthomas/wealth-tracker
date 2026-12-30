// Safe to rerun when adding the effective date to an existing House sheet.
function setupHouse() {
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    const book = trackerBook_();
    const output = book.getSheetByName('Current');
    if (!output) throw Error('Create Current first.');
    const owners = typeof houseOwners_ === 'function' ? houseOwners_() : [];
    const names = tableRows_(book, 'Owners').map(row => row[1]);
    if (owners.length !== 2 || new Set(owners).size !== 2 ||
        owners.some(name => !name || !names.includes(name) || name.startsWith('=')))
      throw Error('Configure houseOwners_ in PrivateHouse.gs with two distinct Owners display names.');
    if (output.getMaxColumns() < 39)
      output.insertColumnsAfter(output.getMaxColumns(), 39 - output.getMaxColumns());
    const summary = output.getRange('Y1:AB1');
    const label = 'Home equity GBP';
    if (!summary.isBlank() && summary.getValues()[0][0] !== label)
      throw Error('Current Y1:AB1 already contains other data.');
    const sheet = book.getSheetByName('House') || book.insertSheet('House');
    const headers = [label, 'Owner 1 (50%)', 'Owner 2 (50%)'];
    if (sheet.getLastRow() && headers.some((title, i) => sheet.getRange(1, i + 1).getValue() !== title))
      throw Error('House already contains other data.');
    const dates = output.getRange('AM1:AM2');
    const title = 'Home equity date';
    if (!dates.isBlank() && dates.getCell(1, 1).getValue() !== title)
      throw Error('Current AM1:AM2 already contains other data.');
    if (!sheet.getRange('D1:D2').isBlank() && sheet.getRange('D1').getValue() !== 'Effective date')
      throw Error('House D1:D2 already contains other data.');
    sheet.getRange('A1:D1').setValues([[...headers, 'Effective date']]).setBackground('#16394a')
      .setFontColor('white').setFontWeight('bold');
    sheet.setColumnWidths(1, 4, 180);
    sheet.setFrozenRows(1);
    if (sheet.getRange('B2:C2').isBlank()) sheet.getRange('B2:C2').setValues([owners]);
    sheet.getRange('D2').setBackground('#e1f4ee').setNumberFormat('dd/mm/yyyy')
      .setNote('Enter the effective date of the equity figure in A2.')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
    dates.setValues([[title], ['=IF(ISNUMBER(House!D2),TEXT(House!D2,"yyyy-mm-dd"),"")']]);
    sheet.getRange('A2').setBackground('#e1f4ee').setNumberFormat('£#,##0.00;-£#,##0.00')
      .setNote('Enter the full equity in pounds after deducting any outstanding mortgage.')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(
        '=OR(ISBLANK(A2),ISNUMBER(A2))').setAllowInvalid(false).build());
    summary.setValues([[label, '=IF(ISNUMBER(House!A2),House!A2,"")', '=House!B2', '=House!C2']]);
    output.getRange('Z1').setNumberFormat('£#,##0.00;-£#,##0.00');
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}
