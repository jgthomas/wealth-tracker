function cryptoHeaders_() {
  return ['Crypto owner', 'Base', 'Base units', 'Token', 'Token units',
    'Base GBP', 'Token GBP', 'Redemption rate', 'Oldest quote UTC', 'Feed status'];
}

function setupCrypto() {
  const config = cryptoConfig_();
  const book = trackerBook_();
  const output = book.getSheetByName('Current');
  const headers = cryptoHeaders_();
  const owners = tableRows_(book, 'Owners').map(row => row[1]).filter(Boolean);
  if (!owners.includes(config.owner)) throw Error('Check the configured crypto owner.');
  if (output.getMaxColumns() < 38)
    output.insertColumnsAfter(output.getMaxColumns(), 38 - output.getMaxColumns());
  const block = output.getRange('AC1:AL2');
  const sheet = book.getSheetByName('Crypto') || book.insertSheet('Crypto');
  for (const range of [block, sheet.getRange('A1:J2')]) {
    if (!range.isBlank() && range.getValues()[0].join('|') !== headers.join('|'))
      throw Error('Crypto output area already contains other data.');
  }
  if (sheet.getRange('A1:J2').isBlank()) {
    sheet.getRange('A1:J1').setValues([headers]).setBackground('#16394a').setFontColor('white');
    sheet.getRange('A2:E2').setValues([[config.owner, config.base, '', config.token, '']]);
  }
  checkCryptoPair_(sheet, config);
  sheet.setFrozenRows(1);
  sheet.setColumnWidths(1, 10, 145);
  sheet.setColumnWidth(9, 230);
  sheet.getRange('A2').setBackground('#e1f4ee').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(owners).setAllowInvalid(false).build());
  sheet.getRangeList(['C2','E2']).setBackground('#e1f4ee');
  for (const cell of ['C2','E2']) sheet.getRange(cell).setDataValidation(
    SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false).build());
  block.setValues([headers, Array.from('ABCDEFGHIJ', c =>
    '=IF(ISBLANK(Crypto!' + c + '2),"",Crypto!' + c + '2)')]);
  for (const range of [sheet.getRange('A2:J2'), output.getRange('AC2:AL2')])
    range.setNumberFormats([['@','@','0.0##############','@','0.0##############',
      '0.00########','0.00########','0.0###########','@','@']]);
  SpreadsheetApp.flush();
  refreshCrypto();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'refreshCrypto'))
    ScriptApp.newTrigger('refreshCrypto').timeBased().everyHours(1).create();
}

function checkCryptoPair_(sheet, config) {
  if (sheet.getRange('B2').getValue() !== config.base || sheet.getRange('D2').getValue() !== config.token)
    throw Error('Unexpected crypto symbols. Check Crypto B2 and D2.');
}

function refreshCrypto() {
  const sheet = trackerBook_().getSheetByName('Crypto');
  const config = cryptoConfig_();
  checkCryptoPair_(sheet, config);
  try {
    const quote = fetchCrypto_(config);
    sheet.getRange('F2:J2').setValues([[...quote, 'OK']]);
  } catch (error) {
    sheet.getRange('J2').setValue('Refresh failed');
    throw error;
  }
}

function fetchCrypto_(config) {
  const key = PropertiesService.getScriptProperties().getProperty('COINGECKO_DEMO_KEY');
  const responses = UrlFetchApp.fetchAll([
    {url: 'https://api.coingecko.com/api/v3/simple/price?ids=' + config.ids.join(',') +
      '&vs_currencies=gbp&include_last_updated_at=true', muteHttpExceptions: true,
      headers: key ? {'x-cg-demo-api-key': key} : {}},
    {url: config.rpc, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify([
        {jsonrpc:'2.0', id:1, method:'eth_call', params:[{to:config.contract, data:config.selector}, 'latest']},
        {jsonrpc:'2.0', id:2, method:'eth_getBlockByNumber', params:['latest', false]}
      ])}
  ]);
  const [market, rpc] = responses.map((res, i) => {
    if (res.getResponseCode() !== 200)
      throw Error((i ? 'Redemption' : 'Market') + ' feed HTTP ' + res.getResponseCode());
    return JSON.parse(res.getContentText());
  });
  return cryptoQuotes_(config.ids, market, rpc, Date.now());
}

function cryptoQuotes_(ids, market, rpc, now) {
  const prices = ids.map(id => market[id]);
  const raw = rpc.find(r => r.id === 1)?.result;
  const block = rpc.find(r => r.id === 2)?.result?.timestamp;
  if (!/^0x[0-9a-f]{64}$/i.test(raw) || !/^0x[0-9a-f]+$/i.test(block))
    throw Error('Missing contract rate or block time.');
  const rate = Number(raw) / 1e18;
  if (!rate || prices.some(p => !Number.isFinite(p?.gbp) || p.gbp <= 0))
    throw Error('Missing or invalid crypto price.');
  const times = [...prices.map(p => p.last_updated_at), Number(block)];
  if (times.some(t => !Number.isInteger(t) || now - t*1000 > 900000 || t*1000 > now + 60000))
    throw Error('Stale or invalid crypto feed timestamp.');
  return [...prices.map(p => p.gbp), rate, new Date(Math.min(...times)*1000).toISOString()];
}
