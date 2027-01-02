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

// Keep address inputs in House only. Reuse the scenario columns below row 5.
function setupLocalSales() {
  const book = trackerBook_();
  const sheet = book.getSheetByName('House');
  const output = book.getSheetByName('Current').getRange('BN7:BP18');
  if (!sheet.getRange('A12:C25').isBlank() && sheet.getRange('A12').getValue() !== 'Street (private)')
    throw Error('House A12:C25 already contains data.');
  if (!output.isBlank() && output.getCell(1,1).getValue() !== 'Local sales checked')
    throw Error('Current BN7:BP18 already contains data.');
  sheet.getRange('A12:C12').setValues([['Street (private)', 'Town (private)', 'Sales limit']]);
  sheet.getRange('A13:C13').setBackground('#e1f4ee');
  if (sheet.getRange('C13').isBlank()) sheet.getRange('C13').setValue(10);
  sheet.getRange('A15:C15').setValues([['Sale date','Property type','Price paid GBP']]);
  sheet.getRange('A16:A25').setNumberFormat('@');
  sheet.getRange('C16:C25').setNumberFormat('£#,##0');
  output.setValues([['Local sales checked','=House!B14',''],['Sale date','Property type','Price paid GBP'],
    ...Array.from({length:10}, (_,i) => ['A','B','C'].map(c =>
      '=IF(House!A' + (16+i) + '="","",House!' + c + (16+i) + ')'))]);
  output.setNumberFormat('General');
}

function localSales_(rows, street, town, limit) {
  const seen = new Set();
  const sales = [];
  for (const row of rows) {
    if (row[9] !== street || row[11] !== town || row[14] !== 'A' ||
        !['S','T'].includes(row[4]) || seen.has(row[0])) continue;
    if (!row[0] || !/^\d{4}-\d{2}-\d{2}$/.test(row[2]) || !Number.isSafeInteger(+row[1]) || +row[1] <= 0)
      throw Error('Invalid Land Registry transaction.');
    seen.add(row[0]);
    sales.push([row[2], row[4] === 'S' ? 'Semi-detached' : 'Terraced', +row[1]]);
  }
  if (!sales.length) throw Error('No matching standard sales. Check the street and postal town in House.');
  return sales.sort((a,b) => b[0].localeCompare(a[0])).slice(0,limit);
}

function refreshLocalSales() {
  const sheet = trackerBook_().getSheetByName('House');
  const inputs = () => sheet.getRange('A13:C13').getDisplayValues()[0].map(v => v.trim().toUpperCase());
  const config = inputs();
  const [street,town,count] = config;
  if (!street || !town || !Number.isInteger(+count) || +count < 1 || +count > 10)
    throw Error('Enter street, postal town and a limit of 1–10 in House A13:C13.');
  const url = 'https://landregistry.data.gov.uk/app/ppd/ppd_data.csv?street=' +
    encodeURIComponent(street) + '&town=' + encodeURIComponent(town) + '&limit=all';
  let response;
  try {
    response = UrlFetchApp.fetch(url, {muteHttpExceptions:true});
  } catch {
    throw Error('Land Registry connection failed.');
  }
  if (response.getResponseCode() !== 200) throw Error('Land Registry HTTP ' + response.getResponseCode());
  const sales = localSales_(Utilities.parseCsv(response.getContentText()), street, town, +count);
  if (inputs().some((v,i) => v !== config[i])) throw Error('House settings changed. Refresh again.');
  while (sales.length < 10) sales.push(['','','']);
  sheet.getRange('A14:C25').setValues([
    ['Local sales checked',Utilities.formatDate(new Date(),'Europe/London','yyyy-MM-dd'),''],
    ['Sale date','Property type','Price paid GBP'], ...sales]);
}

function installLocalSalesTrigger() {
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'refreshLocalSales'))
    ScriptApp.newTrigger('refreshLocalSales').timeBased().onMonthDay(5).atHour(7).create();
}
