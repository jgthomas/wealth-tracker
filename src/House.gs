// Safe to rerun when adding sale scenarios to an existing House sheet.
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
    if (output.getMaxColumns() < 68)
      output.insertColumnsAfter(output.getMaxColumns(), 68 - output.getMaxColumns());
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
    const scenarios = ['Scenario 1', 'Scenario 2', 'Scenario 3', 'Scenario 4'];
    const exportHeaders = ['Sale price GBP', 'Scenario equity GBP', 'Selected scenario'];
    const block = output.getRange('BN1:BP5');
    const inputs = sheet.getRange('A5:C9');
    const choice = sheet.getRange('E1:E2');
    const headings = ['Scenario', 'Sale price GBP', 'Equity GBP'];
    if (!block.isBlank() && exportHeaders.some((name,i) => block.getValues()[0][i] !== name))
      throw Error('Current BN1:BP5 contains other data.');
    if (!inputs.isBlank() && (headings.some((name,i) => inputs.getValues()[0][i] !== name) ||
        scenarios.some((name,i) => inputs.getValues()[i+1][0] !== name)))
      throw Error('House A5:C9 contains other data.');
    if (!choice.isBlank() && choice.getValues()[0][0] !== 'Use scenario')
      throw Error('House E1:E2 contains other data.');
    sheet.getRange('A5:C5').setValues([headings]).setBackground('#16394a').setFontColor('white').setFontWeight('bold');
    sheet.getRange('A6:A9').setValues(scenarios.map(name => [name]));
    sheet.getRange('B6:C9').setBackground('#e1f4ee').setNumberFormat('£#,##0.00;-£#,##0.00')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(
        '=OR(ISBLANK(B6),AND(ISNUMBER(B6),OR(COLUMN(B6)=3,B6>0)))').setAllowInvalid(false).build());
    sheet.getRange('E1').setValue('Use scenario').setBackground('#16394a').setFontColor('white').setFontWeight('bold');
    sheet.getRange('E2').setBackground('#e1f4ee').setNote('Choose a completed row below. Clear to use A2.')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(scenarios,true).setAllowInvalid(false).build());
    block.setValues([exportHeaders, ...scenarios.map((_,i) => [
      '=IF(ISNUMBER(House!B' + (6+i) + '),House!B' + (6+i) + ',"")',
      '=IF(ISNUMBER(House!C' + (6+i) + '),House!C' + (6+i) + ',"")',
      i === 0 ? '=IF(House!E2="","",MATCH(House!E2,House!A6:A9,0))' : ''
    ])]);
    output.getRange('BN2:BO5').setNumberFormat('0.00');
    sheet.getRange('A1:D1').setValues([[...headers, 'Effective date']]).setBackground('#16394a')
      .setFontColor('white').setFontWeight('bold');
    sheet.setColumnWidths(1, 5, 180);
    sheet.setFrozenRows(1);
    if (sheet.getRange('B2:C2').isBlank()) sheet.getRange('B2:C2').setValues([owners]);
    sheet.getRange('D2').setBackground('#e1f4ee').setNumberFormat('dd/mm/yyyy')
      .setNote('Enter the effective date for the valuation.')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
    dates.setValues([[title], ['=IF(ISNUMBER(House!D2),TEXT(House!D2,"yyyy-mm-dd"),"")']]);
    sheet.getRange('A2').setBackground('#e1f4ee').setNumberFormat('£#,##0.00;-£#,##0.00')
      .setNote('Manual full equity in pounds. Used only when E2 is blank.')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireFormulaSatisfied(
        '=OR(ISBLANK(A2),ISNUMBER(A2))').setAllowInvalid(false).build());
    summary.setValues([[label, '=IF(House!E2="",IF(ISNUMBER(House!A2),House!A2,""),IF(AND(ISNUMBER(INDEX(BO2:BO5,BP2)),INDEX(BN2:BN5,BP2)>0,ISNUMBER(INDEX(BN2:BN5,BP2))),INDEX(BO2:BO5,BP2),NA()))', '=House!B2', '=House!C2']]);
    output.getRange('Z1').setNumberFormat('£#,##0.00;-£#,##0.00');
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}
