// Annual amounts are entered manually. Current mirrors edits without a trigger.
function setupIncome() {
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
      throw Error('Check owner names in PrivateHouse.gs before setting up Income.');
    const headers = ['Owner', 'State accrued GBP/year', 'State at 68 GBP/year', 'Teachers GBP/year'];
    const settings = ['DC base rate', 'Rate increment', 'Number of rates'];
    const sheet = book.getSheetByName('Income') || book.insertSheet('Income');
    const fresh = !sheet.getLastRow();
    if (!fresh && [headers, settings].some((row, i) =>
      row.some((label, j) => sheet.getRange(i ? 5 : 1, j + 1).getValue() !== label)))
      throw Error('Income contains other data. Check the headings.');
    const labels = ['DC owner', 'Teachers owner', 'State accrued 1', 'State forecast 1',
      'State accrued 2', 'State forecast 2', 'Teachers annual', 'DC base percent',
      'DC step percent', 'DC rates'];
    const scenario = ['Years to retirement', 'Real growth %', 'Market fall %', 'Withdrawal %'];
    const addScenario = sheet.getRange('A8:D9').isBlank();
    if (!addScenario && scenario.some((label, i) => sheet.getRange(8, i + 1).getValue() !== label))
      throw Error('Income A8:D9 contains other data.');
    const annuity = ['Annuity payout %', 'Real discount rate %'];
    const addAnnuity = sheet.getRange('A11:B12').isBlank();
    if (!addAnnuity && annuity.some((label, i) => sheet.getRange(11, i + 1).getValue() !== label))
      throw Error('Income A11:B12 contains other data.');
    const width = output.getMaxColumns();
    if (width < 65) output.insertColumnsAfter(width, 65 - width);
    const block = output.getRange('AX1:BG2');
    if (!block.isBlank() && labels.some((label, i) => block.getCell(1, i + 1).getValue() !== label))
      throw Error('Current AX1:BG2 contains other data.');
    const extra = output.getRange('BH1:BK2');
    if (!extra.isBlank() && scenario.some((label, i) => extra.getCell(1, i + 1).getValue() !== label))
      throw Error('Current BH1:BK2 contains other data.');
    const rates = output.getRange('BL1:BM2');
    if (!rates.isBlank() && annuity.some((label, i) => rates.getCell(1, i + 1).getValue() !== label))
      throw Error('Current BL1:BM2 contains other data.');
    if (addAnnuity) {
      sheet.getRange('A11:B11').setValues([annuity]);
      sheet.getRange('A12:B12').setValues([[0.05, 0.015]]);
    }
    sheet.getRange('A11').setNote('Assumed initial annual payout for an inflation-linked lifetime annuity at retirement.');
    sheet.getRange('B11').setNote('Annual real discount rate applied over the years in A9.');
    sheet.getRange('A12:B12').setBackground('#e1f4ee').setNumberFormat('0.00%');
    ['A12>0,A12<=1', 'B12>-1,B12<=1'].forEach((rule, i) => {
      const cell = 'AB'[i] + '12';
      sheet.getRange(cell).setDataValidation(SpreadsheetApp.newDataValidation()
        .requireFormulaSatisfied('=AND(ISNUMBER(' + cell + '),' + rule + ')')
        .setAllowInvalid(false).build());
    });
    if (addScenario) {
      sheet.getRange('A8:D8').setValues([scenario]);
      sheet.getRange('A9:D9').setValues([[23, 0.016, 0.30, 0.04]]);
    }
    sheet.getRange('A8').setNote('Shared by DC and annuity valuations. Update the years remaining manually.');
    sheet.getRange('A9:D9').setBackground('#e1f4ee');
    sheet.getRange('B9:D9').setNumberFormat('0.00%');
    ['A9=INT(A9),A9>=0,A9<=100', 'B9>-1,B9<=1', 'C9>=0,C9<1', 'D9>0,D9<=1'].forEach((rule, i) => {
      const cell = 'ABCD'[i] + '9';
      sheet.getRange(cell).setDataValidation(SpreadsheetApp.newDataValidation()
        .requireFormulaSatisfied('=AND(ISNUMBER(' + cell + '),' + rule + ')')
        .setAllowInvalid(false).build());
    });
    if (fresh) {
      sheet.getRange('A1:D1').setValues([headers]);
      sheet.getRange('A2:A3').setValues(owners.map(name => [name]));
      sheet.getRange('A5:C5').setValues([settings]);
      sheet.getRange('A6:C6').setValues([[0.03, 0.005, 4]]);
    }
    sheet.setColumnWidths(1, 4, 195);
    sheet.setFrozenRows(1);
    sheet.getRangeList(['A1:D1', 'A5:C5', 'A8:D8', 'A11:B11']).setBackground('#16394a').setFontColor('white').setFontWeight('bold');
    sheet.getRange('A2').setNote('DC owner. Uses all Equity holdings for this person, including ISAs.');
    sheet.getRange('A3').setNote('Teachers pension owner.');
    sheet.getRange('C1').setNote('Enter the annual government forecast at age 68. Excluded from current income.');
    sheet.getRange('D2').setBackground('#e2e8ea').setNote('Unused. Enter the Teachers pension in D3.');
    for (const ref of ['B2:C3', 'D3']) {
      sheet.getRange(ref).setBackground('#e1f4ee').setNumberFormat('£#,##0.00')
        .setDataValidation(SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0)
          .setAllowInvalid(false).build());
    }
    sheet.getRange('A6:C6').setBackground('#e1f4ee');
    sheet.getRange('A6:B6').setNumberFormat('0.##%')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireNumberBetween(0.0001, 1)
        .setAllowInvalid(false).build());
    sheet.getRange('C6').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireFormulaSatisfied('=AND(ISNUMBER(C6),C6=INT(C6),C6>=1,C6<=100)')
      .setAllowInvalid(false).build());
    const values = ['A2','A3','B2','C2','B3','C3','D3','A6','B6','C6','A9','B9','C9','D9','A12','B12'].map((cell,i) => {
      const ref = 'Income!' + cell;
      if (i < 2) return '=IF(ISBLANK(' + ref + '),"",' + ref + ')';
      return '=IF(ISNUMBER(' + ref + '),' + ref + (i === 7 || i === 8 || i >= 11 ? '*100' : '') + ',"")';
    });
    block.setValues([labels, values.slice(0, labels.length)]);
    extra.setValues([scenario, values.slice(labels.length, labels.length + scenario.length)]);
    rates.setValues([annuity, values.slice(labels.length + scenario.length)]);
    output.getRange('AZ2:BM2').setNumberFormat('0.00########');
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}
