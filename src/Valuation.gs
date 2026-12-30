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
    const changes = [];
    let hasPrices = false;
    if (mode !== 'stored') {
      const quotes = marketPrices_(funds, mode);
      if (mode === 'all') {
        for (const fund of funds.values()) {
          if (fund.source !== 'Royal London' || fund.refresh === 'Stored') continue;
          const pension = pensionPrice_(fund);
          const forwardIndex = index.get(fund.id + '/' + nextCalendarDay_(today));
          if (forwardIndex !== undefined && pension.status !== 'FORWARD_DATED') {
            prices[forwardIndex][8] = 'UNCONFIRMED_FORWARD';
            changes.push(forwardIndex);
          }
          quotes.push({...pension, symbol: fund.id, price: pension.bidGBX,
            denomination: 'GBX', priceGBP: pension.bidGBP});
        }
      }
      hasPrices = quotes.length > 0;
      for (const q of quotes) {
        const key = q.symbol + '/' + q.priceDate;
        const i = index.has(key) ? index.get(key) : prices.length;
        prices[i] = [q.symbol, q.priceDate, q.price, 'GBP', q.denomination,
          q.priceGBP, q.source, new Date(), q.status];
        changes.push(i);
      }
    }

    ensureBalances_(book, accounts);
    const view = valuationRows_(accounts, tableRows_(book, 'Holdings'), prices, today,
      tableRows_(book, 'Balances'), funds, owners);
    appendFees_(view, book.getSheetByName('Fees') ? tableRows_(book, 'Fees') : []);
    const width = view[0].length;
    const sheet = book.getSheetByName('Prices');
    for (const i of changes) {
      const row = i + 2;
      if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 500);
      sheet.getRange(row, 1, 1, 9).setValues([prices[i]]);
    }
    const output = book.getSheetByName('Current') || book.insertSheet('Current');
    const oldLength = output.getLastRow();
    refreshSummary_(view[0], output.getRange(1, 1, 1, width).getValues()[0], mode, hasPrices, new Date());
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
  const latest = new Map();
  const tomorrow = nextCalendarDay_(today);
  for (const [symbol, date, , , , price, , , status] of prices) {
    if (!symbol) continue;
    const day = trackerDate_(date);
    if (status === 'UNCONFIRMED_FORWARD') continue;
    const forward = funds.get(symbol)?.forward && day === tomorrow && status === 'FORWARD_DATED';
    if (!Number.isFinite(price) || price <= 0 || (day > today && !forward)) throw Error('Invalid price for ' + symbol);
    if (!latest.has(symbol) || day > latest.get(symbol).day) latest.set(symbol, {day, price});
  }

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
    if (units === '' || !quote) {
      missing++;
      status = units === '' ? 'Enter date and units' : 'Missing price';
    } else {
      value = units * quote.price;
      total += value;
      status = quote.day < today ? 'Earlier price — review' : 'Current';
      if (quote.day > today) status = 'Forward-dated bid';
    }
    rows.push(currentRow_(portfolios.get(id), owners, funds.get(symbol),
      [symbol, units, quote?.day || '', quote?.price ?? '', value, status]));
  }
  for (const balance of balanceRows_(balances, portfolios, today)) {
    rows.push(currentRow_(portfolios.get(balance.id), owners, null,
      [balance.label, '', balance.day, '', balance.amount, 'Manual balance']));
    total += balance.amount;
  }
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
