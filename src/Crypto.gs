function cryptoHeaders_() {
  return ['Crypto owner', 'Asset', 'Units', 'CoinGecko ID', 'Price GBP', 'Value GBP',
    'Quote UTC', 'Feed status', 'Redeem into', 'Redemption rate'];
}

function cryptoPair_() {
  return typeof cryptoConfig_ === 'function' ? cryptoConfig_() : null;
}

function migrateCrypto_(row, pair) {
  const [owner, base, units, token, staked] = row;
  if (!pair || base !== pair.base || token !== pair.token ||
      ![units, staked].every(n => Number.isFinite(n) && n >= 0))
    throw Error('Check the original symbols, quantities and private configuration before migration.');
  return [[owner, base, units, pair.ids[0]], [owner, token, staked, pair.ids[1]]];
}

function setupCrypto() {
  updateCrypto_('setup');
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'refreshCrypto'))
    ScriptApp.newTrigger('refreshCrypto').timeBased().everyHours(1).create();
}

function refreshCrypto() {
  updateCrypto_('refresh');
}

function cryptoInputs_(rows, owners, pair) {
  const seen = new Set();
  const symbols = new Map();
  const ids = new Map();
  if (pair) {
    symbols.set(pair.base, pair.ids[0]);
    symbols.set(pair.token, pair.ids[1]);
    ids.set(pair.ids[0], pair.base);
    ids.set(pair.ids[1], pair.token);
  }
  return rows.map(([owner, symbol, units, id], i) => {
    if ([owner, symbol, units, id].every(x => x === '')) return null;
    const key = JSON.stringify([owner, id]);
    if (!owners.includes(owner) || typeof symbol !== 'string' || typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(symbol) ||
        !Number.isFinite(units) || units < 0 || !/^[a-z0-9][a-z0-9._-]*$/.test(id) ||
        seen.has(key) || (symbols.has(symbol) && symbols.get(symbol) !== id) ||
        (ids.has(id) && ids.get(id) !== symbol))
      throw Error('Check owner, symbol, units and unique CoinGecko ID in Crypto row ' + (i + 2));
    seen.add(key);
    symbols.set(symbol, id);
    ids.set(id, symbol);
    return [owner, symbol, units, id];
  });
}

function updateCrypto_(mode) {
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    const book = trackerBook_();
    const output = book.getSheetByName('Current');
    const sheet = book.getSheetByName('Crypto') || book.insertSheet('Crypto');
    const headers = cryptoHeaders_();
    const pair = cryptoPair_();
    const owners = tableRows_(book, 'Owners').map(row => row[1]).filter(Boolean);
    const [titles, ...data] = sheet.getDataRange().getValues();
    const legacy = titles[0] === 'Crypto owner' && titles[1] === 'Base';
    if (mode !== 'setup' && (legacy || !sheet.getLastRow()))
      throw Error('Run setupCrypto to initialise the new layout.');
    if (legacy && (data.length !== 1 || titles.join('|') !==
        'Crypto owner|Base|Base units|Token|Token units|Base GBP|Token GBP|Redemption rate|Oldest quote UTC|Feed status'))
      throw Error('Unexpected original Crypto layout.');
    if (!legacy && sheet.getLastRow() && headers.some((h,i) => titles[i] !== h))
      throw Error('Check Crypto headers.');
    const inputs = legacy ? migrateCrypto_(data[0], pair) : data;
    if (inputs.some(row => {
      const cells = row.slice(0,4);
      return cells.some(x => x !== '') && cells.includes('');
    })) {
      pendingEdit_(book,'Crypto','Complete columns A to D');
      if (mode === 'edit') book.toast('Complete Crypto columns A to D to update Current.');
      return false;
    }
    const rows = cryptoInputs_(inputs, owners, pair);
    if (output.getMaxColumns() < 38)
      output.insertColumnsAfter(output.getMaxColumns(), 38 - output.getMaxColumns());
    const previous = output.getRange(1,29,Math.max(1,output.getLastRow()),10).getValues();
    const oldBlock = previous[0][0] === 'Crypto owner' && previous[0][1] === 'Base';
    if (oldBlock ? previous.slice(2).some(row => row.some(x => x !== '')) :
        previous.some(row => row.some(x => x !== '')) && previous[0].join('|') !== headers.join('|'))
      throw Error('Current AC:AL already contains other data.');
    const ids = [...new Set(rows.filter(Boolean).map(row => row[3]))];
    const cache = new Map(oldBlock ? [] : previous.slice(1).map(row => [row[3], row]));
    const reuse = mode === 'edit' && ids.every(id => cache.get(id)?.[4] > 0);
    const checks = qualityState_(output,41);
    const events = [];
    const started = Date.now();
    const quotes = reuse || !ids.length ? new Map() : fetchCrypto_(ids, pair);
    if (legacy && ids.some(id => !quotes.get(id)?.price))
      throw Error('Market prices unavailable. Original Crypto sheet unchanged. Retry setupCrypto.');
    const results = reuse ? null : checkCrypto_(ids,pair,quotes,cache,checks,events,started);
    const records = rows.map(row => {
      if (!row) return Array(10).fill('');
      const id = row[3];
      const old = cache.get(id);
      const {price,stamp,status,rate} = reuse
        ? {price:old[4],stamp:old[6],status:old[7],rate:old[9]}
        : results.get(id);
      const target = pair && id === pair.ids[1] ? pair.base : '';
      return [...row, price, price ? price * row[2] : '', stamp, status, target, rate];
    });
    if (mode === 'setup') {
      if (legacy) {
        sheet.copyTo(book).setName('Crypto backup ' + Date.now()).hideSheet();
        sheet.getRange('A2:J2').clearDataValidations().setBackground(null);
      }
      if (legacy) sheet.getRange('A1:J3').setValues([headers,...records]);
      else sheet.getRange('A1:J1').setValues([headers]);
      sheet.getRange('A1:J1').setBackground('#16394a').setFontColor('white');
      sheet.setFrozenRows(1);
      sheet.setColumnWidths(1,10,150);
      sheet.setColumnWidth(7,230);
      sheet.getRange('A2:D').setBackground('#e1f4ee');
      sheet.getRange('A2:A').setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(owners).setAllowInvalid(false).build());
      sheet.getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation()
        .requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false).build());
      sheet.getRange('D1').setNote('Use the ID from the CoinGecko coin URL. Use one row per owner and asset.');
      for (const [tab, col] of [[sheet,1],[output,29]]) {
        tab.getRange(2,col,tab.getMaxRows()-1,10).setNumberFormat('General');
        for (const offset of [2,4,9])
          tab.getRange(2,col+offset,tab.getMaxRows()-1,1).setNumberFormat('0.0##############');
        tab.getRange(2,col+5,tab.getMaxRows()-1,1).setNumberFormat('£#,##0.00');
        tab.getRange(2,col+6,tab.getMaxRows()-1,1).setNumberFormat('@');
      }
      sheet.getRange('B2:B').setNumberFormat('@');
      sheet.getRange('D2:D').setNumberFormat('@');
    }
    if (!legacy && records.length) sheet.getRange(2,5,records.length,6).setValues(records.map(row => row.slice(4)));
    const block = [headers,...records];
    while (block.length < previous.length) block.push(Array(10).fill(''));
    if (block.length > output.getMaxRows())
      output.insertRowsAfter(output.getMaxRows(),block.length-output.getMaxRows());
    output.getRange(1,29,block.length,10).setValues(block);
    if (events.length) {
      saveQuality_(output,41,checks);
      appendAudit_(book,events);
    }
    if (records.some(row => row[7] && row[7] !== 'OK'))
      console.warn('Crypto refresh incomplete. Check column H for affected assets.');
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

function fetchCrypto_(ids, pair) {
  const key = PropertiesService.getScriptProperties().getProperty('COINGECKO_DEMO_KEY');
  const requests = [{url: 'https://api.coingecko.com/api/v3/simple/price?ids=' + ids.join(',') +
    '&vs_currencies=gbp&include_last_updated_at=true', muteHttpExceptions:true,
    headers:key ? {'x-cg-demo-api-key':key} : {}}];
  if (pair && ids.includes(pair.ids[1])) requests.push({
    url:pair.rpc, method:'post', contentType:'application/json', muteHttpExceptions:true,
    payload:JSON.stringify([
      {jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:pair.contract,data:pair.selector},'latest']},
      {jsonrpc:'2.0',id:2,method:'eth_getBlockByNumber',params:['latest',false]}
    ])
  });
  function read(res) {
    try {
      if (res.getResponseCode() === 200) return JSON.parse(res.getContentText());
      console.warn('Crypto feed HTTP ' + res.getResponseCode());
    } catch (_) { console.warn('Invalid crypto response'); }
    return null;
  }
  // Isolate transport failures too. A failing RPC must not discard a valid market response.
  const problems = [];
  const [market,rpc] = requests.map(({url,...options},i) => {
    try {
      const response = UrlFetchApp.fetch(url,options);
      if (response.getResponseCode() !== 200) problems[i] = 'HTTP ' + response.getResponseCode();
      return read(response);
    } catch (_) {
      problems[i] = 'Network failure';
      return null;
    }
  });
  const quotes = cryptoQuotes_(ids,market,rpc,Date.now(),pair?.ids[1]);
  quotes.problem = problems[0];
  quotes.rateProblem = problems[1];
  return quotes;
}

function cryptoQuotes_(ids, market, rpc, now, tokenId) {
  const fresh = t => Number.isInteger(t) && now-t*1000 <= 900000 && t*1000 <= now+60000;
  const raw = Array.isArray(rpc) && rpc.find(r => r.id === 1)?.result;
  const time = Array.isArray(rpc) && rpc.find(r => r.id === 2)?.result?.timestamp;
  const rate = /^0x[0-9a-f]{64}$/i.test(raw) && /^0x[0-9a-f]+$/i.test(time) &&
    fresh(Number(time)) ? Number(raw)/1e18 : 0;
  const quotes = new Map();
  for (const id of ids) {
    const p = market?.[id];
    if (!Number.isFinite(p?.gbp) || p.gbp <= 0 || !fresh(p.last_updated_at)) {
      if (id === tokenId && rate) quotes.set(id,{rate,rateStamp:new Date(Number(time)*1000).toISOString()});
      continue;
    }
    const redeem = id === tokenId;
    const stamp = new Date(p.last_updated_at*1000).toISOString();
    quotes.set(id,{price:p.gbp, stamp, rate:redeem ? rate : 0,
      rateStamp:redeem && rate ? new Date(Number(time)*1000).toISOString() : "",
      status:redeem && !rate ? 'Redemption unavailable' : 'OK'});
  }
  return quotes;
}
