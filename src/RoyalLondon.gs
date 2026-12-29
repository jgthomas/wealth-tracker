function getRoyalLondonPrice(date) {
  const funds = [...instruments_(trackerBook_()).values()].filter(f => f.source === 'Royal London');
  if (funds.length !== 1) throw Error('Expected one configured pension fund');
  return pensionPrice_(funds[0], date);
}

function pensionPrice_(fund, date) {
  if (!fund.guid || !fund.sedol || !fund.isin || !fund.name || fund.sourceId !== fund.sedol ||
      fund.currency !== 'GBP' || fund.denomination !== 'GBX' || fund.basis !== 'Bid')
    throw Error('Check pension settings for ' + fund.id);
  const today = Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd');
  if (date !== undefined) {
    if (!validDate_(date) || date > today) throw Error('Invalid or future date');
    return fetchRoyalLondon_(fund, date, false);
  }

  if (!fund.forward) return fetchRoyalLondon_(fund, today, true);
  const tomorrow = nextCalendarDay_(today);
  let current;
  try {
    current = fetchRoyalLondon_(fund, today, true);
  } catch (error) {
    console.warn('Royal London today: ' + error.message);
  }
  try {
    const next = fetchRoyalLondon_(fund, tomorrow, false);
    return {...next, status: 'FORWARD_DATED'};
  } catch (error) {
    if (!current) throw Error('No usable Royal London quote for either day: ' + error.message);
    console.warn('Using current Royal London quote. Tomorrow: ' + error.message);
    return current;
  }
}

function nextCalendarDay_(day) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function fetchRoyalLondon_(fund, requested, allowEarlier) {
  const properties = PropertiesService.getScriptProperties();
  const client = properties.getProperty('fundCentreClient');
  const widget = properties.getProperty('fundListWidget');
  if (!client || !widget) throw Error('Configure the fund centre Script Properties');
  const payload = {
    ClientId: client, Language: 'en-gb', Variant: 'pension', OutputType: 'embedded',
    BrandingName: 'default',
    Filter: {
      name: 'pension-funds', pageNumber: 1, pageSize: 10,
      filters: [{
        name: 'Price Date', fieldNames: ['staticData.launchDetails.unitLaunchDate'],
        fieldValue: requested, fieldText: requested, filterType: 'DateSelect'
      }],
      search: {
        fieldNames: ['staticData.identification.sedolCode'],
        fieldValue: fund.sedol, fieldText: fund.sedol, name: 'search'
      }
    },
    Widgets: [{Id: widget, Name: 'fund-list'}]
  };
  const response = UrlFetchApp.fetch('https://investmentdesktop.fundslibrary.net/fundcentre/' + client, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload),
    muteHttpExceptions: true, followRedirects: false
  });
  const status = response.getResponseCode();
  if (status !== 200) throw Error('FundsLibrary HTTP ' + status);
  return parseRoyalLondon_(fund, JSON.parse(response.getContentText()), requested, allowEarlier);
}

function validDate_(date) {
  return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
}

function parseRoyalLondon_(fund, data, requested, latest) {
  const rows = data?.layouts?.[0]?.layout?.contents;
  if (!Array.isArray(rows) || rows.length !== 1) throw Error('Expected one fund row');
  const row = rows[0];
  const fundName = fund.name;
  if (row.sedol !== fund.sedol || row.guid !== fund.guid ||
      !row.name?.includes(fundName)) throw Error('Unexpected fund identity');

  const priceDate = String(row.priceDate).split('/').reverse().join('-');
  if (!validDate_(priceDate) || priceDate > requested || (!latest && priceDate !== requested))
    throw Error('Requested ' + requested + ', received ' + row.priceDate);

  function pence(value) {
    if (!/^\d+\.\d{2}p$/.test(value)) throw Error('Invalid price format');
    const amount = Number(value.slice(0, -1));
    if (!Number.isFinite(amount) || amount <= 0) throw Error('Invalid price');
    return amount;
  }
  const bidGBX = pence(row.bidPrice);
  const offerGBX = pence(row.offerPrice);
  if (offerGBX < bidGBX) throw Error('Offer below bid');
  return {
    isin: fund.isin, sedol: row.sedol, fundName, priceDate,
    bidGBX, bidGBP: Number((bidGBX / 100).toFixed(4)), offerGBX,
    currency: 'GBP', source: 'Royal London', requested,
    status: priceDate === requested ? 'MATCH' : 'EARLIER_DATE_REVIEW_REQUIRED'
  };
}
