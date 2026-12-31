function getCurrentFundPrices() {
  const funds = instruments_(trackerBook_());
  return marketPrices_(funds, 'all');
}

function readPricePage_(url) {
  const response = UrlFetchApp.fetch(url, {muteHttpExceptions: true, followRedirects: false});
  if (response.getResponseCode() !== 200) throw Error('Price feed HTTP ' + response.getResponseCode());
  return response.getContentText();
}

function marketPrices_(funds, mode) {
  const today = trackerDate_(new Date());
  const prices = [];
  for (const fund of funds.values()) {
    if (fund.source === 'Royal London' || fund.refresh === 'Stored') continue;
    if (mode === 'etfs' && (fund.source !== 'London Stock Exchange' || fund.refresh === 'Daily')) continue;
    if (fund.currency !== 'GBP' || !['GBP', 'GBX'].includes(fund.denomination))
      throw Error('Unsupported price units for ' + fund.id);
    let result;
    if (fund.source === 'London Stock Exchange') result = exchangePrice_(fund);
    else if (fund.source === 'Fidelity UK') result = factsheetPrice_(fund);
    else throw Error('Unsupported price source for ' + fund.id);
    const {priceDate, amount} = result;
    if (!validDate_(priceDate) || priceDate > today) throw Error(fund.id + ' invalid date');
    const price = Number(amount);
    if (!/^\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(price) || price <= 0)
      throw Error(fund.id + ' invalid price');
    const priceGBP = fund.denomination === 'GBX' ? Number((price / 100).toFixed(8)) : price;
    prices.push({symbol: fund.id, source: fund.source, basis: fund.basis, priceDate,
      price, denomination: fund.denomination, priceGBP,
      status: priceDate === today ? 'MATCH' : 'EARLIER_DATE_REVIEW_REQUIRED'});
  }
  return prices;
}

function exchangePrice_(fund) {
  const ric = fund.sourceId || fund.ticker + '.L';
  if (!/^[A-Z0-9]+\.L$/.test(ric) || fund.basis !== 'Official close')
    throw Error('Check exchange source ID and basis for ' + fund.id);
  const url = 'https://apidata.londonstockexchange.com/rdp/v1/pricing?ric=' + encodeURIComponent(ric);
  const {data} = JSON.parse(readPricePage_(url));
  if (data?.RIC !== '/' + ric || data.CURRENCY !== fund.denomination)
    throw Error(fund.id + ' unexpected listing or denomination');
  // During trading the exchange publishes the last completed close in the history fields.
  const missing = value => value == null || value === '' || value === '-';
  const previous = missing(data.OFF_CLS_DT) || missing(data.OFF_CLOSE);
  const closeDate = previous ? data.HSTCLSDATE : data.OFF_CLS_DT;
  const amount = previous ? data.HST_CLOSE : data.OFF_CLOSE;
  const months = 'January February March April May June July August September October November December'.split(' ');
  const [, day, month, year] = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(closeDate) || [];
  if (!day) throw Error(fund.id + ' missing close date');
  const priceDate = [year, String(months.indexOf(month) + 1).padStart(2, '0'), day.padStart(2, '0')].join('-');
  return {priceDate, amount};
}

function factsheetPrice_(fund) {
  if (!/^[a-z0-9-]+$/i.test(fund.slug || '') || fund.denomination !== 'GBP' ||
      fund.basis !== 'Last buy/sell' || fund.sourceId !== fund.isin)
    throw Error('Check factsheet settings for ' + fund.id);
  const url = 'https://www.fidelity.co.uk/factsheet-data/factsheet/' +
    encodeURIComponent(fund.isin) + '-' + fund.slug + '/price-and-performance';
  const text = readPricePage_(url).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const match = /Last buy\/sell price £([\d.]+) .{0,250}?SEDOL (\w+) ISIN (\w+) Prices updated as at (\d{1,2} [A-Za-z]{3} \d{4}) \| Prices in GBP/.exec(text);
  if (!match || match[2] !== fund.sedol || match[3] !== fund.isin)
    throw Error(fund.id + ' identity or price fields missing');
  const [day, month, year] = match[4].split(' ');
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const priceDate = [year, String(months.indexOf(month) + 1).padStart(2, '0'), day.padStart(2, '0')].join('-');
  if (!validDate_(priceDate)) throw Error(fund.id + ' invalid date');
  return {priceDate, amount: match[1]};
}
