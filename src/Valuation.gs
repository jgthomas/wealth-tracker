function refreshTracker() {
  updateTracker_('all');
}

function refreshEtfs() {
  return updateTracker_('etfs');
}

function recalculateTracker() {
  return updateTracker_('stored');
}

function trackerDate_(value) {
  const date = value instanceof Date ? Utilities.formatDate(value, 'Europe/London', 'yyyy-MM-dd') : value;
  if (!validDate_(date)) throw Error('Invalid tracker date ' + value);
  return date;
}

function updateTracker_(mode) {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const book = trackerBook_();
    const funds = instruments_(book);
    const owners = uniqueRows_(book, 'Owners');
    const accounts = [...uniqueRows_(book, 'Accounts').values()];
    const today = trackerDate_(new Date());
    const prices = tableRows_(book, 'Prices');
    const index = new Map();
    prices.forEach(([symbol, date], i) => {
      if (!symbol && !date) return;
      const key = symbol + '/' + trackerDate_(date);
      if (index.has(key)) throw Error('Duplicate price ' + key);
      index.set(key, i);
    });
    const output = book.getSheetByName('Current') || book.insertSheet('Current');
    const checks = qualityState_(output,40);
    const events = [];
    const changes = new Set();
    const latest = latestPrices_(prices,today,funds);
    if (mode !== 'stored') {
      for (const fund of funds.values()) {
        if (fund.refresh === 'Stored' || (mode === 'etfs' &&
            (fund.source !== 'London Stock Exchange' || fund.refresh === 'Daily'))) continue;
        const started = Date.now();
        const prior = latest.get(fund.id);
        const event = {group:'Investments',id:fund.id,source:fund.source,previous:prior?.price,
          etf:fund.source === 'London Stock Exchange' && fund.refresh !== 'Daily',
          full:mode === 'all', previousDate:prior?.day,
          lastSuccess:prior?.row[7] instanceof Date ? prior.row[7].toISOString() : ''};
        let accepted = false;
        try {
          const q = investmentQuote_(fund,mode);
          if (q.symbol !== fund.id || !validDate_(q.priceDate) ||
              (q.priceDate > today && !(fund.forward && q.status === 'FORWARD_DATED' &&
                q.priceDate === nextCalendarDay_(today)))) throw Error('Invalid quote date or identity');
          const row = [fund.id,q.priceDate,q.price,'GBP',q.denomination,q.priceGBP,q.source,new Date(),q.status];
          validatePrice_(row,fund);
          event.date = q.priceDate;
          event.candidate = q.priceGBP;
          let baseline = prior;
          if (fund.source === 'Royal London' && prior?.day > today && q.status !== 'FORWARD_DATED') {
            // A valid current response can withdraw a provisional bid. A total outage cannot.
            prior.row[8] = 'UNCONFIRMED_FORWARD';
            changes.add(index.get(fund.id + '/' + prior.day));
            baseline = latestPrices_(prices,today,funds).get(fund.id);
            event.previous = baseline?.price ?? prior.price;
          }
          accepted = assessQuote_(event,baseline?.day);
          if (accepted) {
            const i = index.get(fund.id + '/' + q.priceDate) ?? prices.length;
            prices[i] = row;
            changes.add(i);
          }
        } catch (error) {
          event.result = 'Failed';
          event.reason = failureReason_(error);
        }
        recordCheck_(checks,events,event,accepted,started);
      }
    }
    const accepted = event => ['Updated','Unchanged','Large move','Approved'].includes(event.result);
    const complete = events.length > 0 && events.every(accepted);
    const sheet = book.getSheetByName('Prices');
    for (const i of changes) {
      const row = i + 2;
      if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 500);
      sheet.getRange(row, 1, 1, 9).setValues([prices[i]]);
    }
    if (events.length) {
      saveQuality_(output,40,checks);
      appendAudit_(book,events);
    }

    // Keep the last complete investment snapshot during multi-cell edits.
    // Quotes are still recorded, and the final edit rebuilds Current from Prices.
    if (output.getRange(2,42,1,6).getValues()[0].some(Boolean)) {
      console.warn('Current retained while investment edits are pending.');
      return;
    }
    ensureBalances_(book, accounts);
    const view = valuationRows_(accounts, tableRows_(book, 'Holdings'), prices, today,
      tableRows_(book, 'Balances'), funds, owners);
    appendFees_(view, book.getSheetByName('Fees') ? tableRows_(book, 'Fees') : []);
    const width = view[0].length;
    const oldLength = output.getLastRow();
    refreshSummary_(view[0], output.getRange(1, 1, 1, width).getValues()[0], mode, complete, new Date());
    // A failed daily fund does not invalidate a successful ETF run.
    const etfs = events.filter(e => e.etf);
    if (!complete && etfs.length && etfs.every(accepted)) view[0][7] = new Date().toISOString();
    output.getRange(1, 1, view.length, width).setValues(view);
    if (oldLength > view.length) output.getRange(view.length + 1, 1, oldLength - view.length, width).clearContent();
    output.setFrozenRows(2);
    output.getRange(1, 1, 2, width).setBackground('#16394a').setFontColor('white').setFontWeight('bold');
    output.getRange('B1').setNumberFormat('£#,##0.00');
    output.getRange('G3:G').setNumberFormat('£0.0000##');
    output.getRange('H3:H').setNumberFormat('£#,##0.00');
    output.getRange('S3:V').setNumberFormat('0.000000%');
    output.autoResizeColumns(1, width);
    console.log(book.getUrl() + '#gid=' + output.getSheetId());
    return view;
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

function valuationRows_(accounts, holdings, prices, today, balances, funds, owners) {
  const portfolios = new Map(accounts.map(row => [row[0], row]));
  const latest = latestPrices_(prices,today,funds);
  const positions = new Map();
  const seen = new Set();
  holdings.forEach(([id, symbol, date, units], i) => {
    if ([id, symbol, date, units].every(value => value === '')) return;
    if (!portfolios.has(id) || !funds.has(symbol)) throw Error('Check IDs in Holdings row ' + (i + 2));
    const key = id + '/' + symbol;
    if (!positions.has(key)) positions.set(key, {id, symbol, day: '', units: ''});
    if (date === '' && units === '') return;
    if (!date || !Number.isFinite(units) || units < 0) throw Error('Check date and units in Holdings row ' + (i + 2));
    const day = trackerDate_(date);
    if (seen.has(key + day)) throw Error('Duplicate holding ' + key + ' on ' + day);
    seen.add(key + day);
    if (day <= today && day > positions.get(key).day) positions.set(key, {id, symbol, day, units});
  });

  const rows = [];
  let total = 0;
  let missing = 0;
  for (const {id, symbol, units} of positions.values()) {
    const quote = latest.get(symbol);
    let value = '';
    let status = '';
    if (units === 0) {
      value = 0;
      status = 'Closed';
    } else if (units === '' || !quote) {
      missing++;
      status = units === '' ? 'Enter date and units' : 'Missing price';
    } else {
      value = units * quote.price;
      if (!Number.isFinite(value)) throw Error('Invalid valuation for ' + symbol);
      total += value;
      status = quote.day < today ? 'Earlier price — review' : 'Current';
      if (quote.day > today) status = 'Forward-dated bid';
    }
    rows.push(currentRow_(portfolios.get(id), owners, funds.get(symbol),
      [symbol, units, quote?.day || '', quote?.price ?? '', value, status]));
  }
  let balancePence = 0;
  for (const balance of balanceRows_(balances, portfolios, today)) {
    rows.push(currentRow_(portfolios.get(balance.id), owners, null,
      [balance.label, '', balance.day, '', balance.amount, 'Manual balance']));
    balancePence += Math.round(balance.amount * 100);
  }
  total += balancePence / 100;
  const headers = ['Provider', 'Account', 'Portfolio', 'Investment', 'Units', 'Price date',
    'Unit price', 'Value', 'Status', 'Owner', 'Theme', 'Display order', 'Wrapper',
    'Platform colour', 'Show portfolio name', 'Display name', 'Fund colour', 'Account ID'];
  const summary = Array(headers.length).fill('');
  summary.splice(0, 4, missing ? 'Partial value' : 'Total value', total, 'As of', today);
  if (missing) summary[8] = missing + ' incomplete';
  return [summary, headers, ...rows];
}

function currentRow_(account, owners, fund, position) {
  const [, accountId, provider, type, portfolio, owner, wrapper, colour, show] = account;
  const person = owners.get(owner);
  return [provider, type, portfolio || '', ...position, person?.[1] || owner || '',
    person?.[2] || '', person?.[3] ?? '', wrapper || '', colour || '', show !== false,
    fund?.display || '', fund?.colour || '', accountId || ''];
}

function validatePrice_(row, fund) {
  const [symbol, , original, currency, denomination, gbp, source, , status] = row;
  const fail = reason => { throw Error('Invalid price for ' + symbol + ': ' + reason); };
  if (!fund || !source || source !== fund.source || currency !== 'GBP' || currency !== fund.currency ||
      !['GBP', 'GBX'].includes(denomination) || denomination !== fund.denomination)
    fail('check instrument, source and denomination');
  if (!['MATCH', 'EARLIER_DATE_REVIEW_REQUIRED'].includes(status) &&
      !(status === 'FORWARD_DATED' && fund.forward) &&
      !(status === 'STORED' && fund.refresh === 'Stored')) fail('unknown or incompatible status');
  if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(gbp) || gbp <= 0)
    fail('expected positive original and GBP prices');
  // GBX providers store conversions rounded to at most eight decimal places.
  const expected = denomination === 'GBX' ? original / 100 : original;
  const tolerance = denomination === 'GBX' ? Math.min(5e-9, expected * 0.001) : 0;
  if (Math.abs(gbp - expected) > tolerance + expected * 1e-14) fail('GBP conversion mismatch');
}

function latestPrices_(prices,today,funds) {
  const latest = new Map();
  const tomorrow = nextCalendarDay_(today);
  for (const row of prices) {
    const [symbol, date, , , , price, , , status] = row;
    if (row.every(cell => cell === '')) continue;
    const day = trackerDate_(date);
    const fund = funds.get(symbol);
    if (!fund) throw Error('Invalid price instrument ' + symbol);
    if (status === 'UNCONFIRMED_FORWARD') continue;
    const forward = fund.forward && day === tomorrow && status === 'FORWARD_DATED';
    if (day > today && !forward) throw Error('Invalid price date for ' + symbol);
    if (!latest.has(symbol) || day > latest.get(symbol).day) latest.set(symbol, {day, price, row});
  }
  // Older history may have used another provider. Validate the actual selected quote.
  for (const [symbol, quote] of latest) validatePrice_(quote.row, funds.get(symbol));

  return latest;
}

function investmentQuote_(fund,mode) {
  if (fund.source !== 'Royal London') return marketPrices_([fund],mode)[0];
  const bid = pensionPrice_(fund);
  return {...bid,symbol:fund.id,price:bid.bidGBX,denomination:'GBX',priceGBP:bid.bidGBP};
}
