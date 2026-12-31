// Current AN:AO contains one compact snapshot per feed group. AP:AW holds edit flags.
function qualityHeaders_() {
  return ['Investment checks', 'Crypto checks', 'Holdings', 'Balances', 'Fees', 'Accounts',
    'Instruments', 'Owners', 'Cash', 'Crypto'];
}

function qualityBlock_(output) {
  const names = qualityHeaders_();
  const end = 39 + names.length;
  if (output.getMaxColumns() < end)
    output.insertColumnsAfter(output.getMaxColumns(), end - output.getMaxColumns());
  const block = output.getRange(1, 40, 2, names.length).getValues();
  if (block.every(row => row.every(v => v === ''))) {
    output.getRange(1, 40, 1, names.length).setValues([names]);
  } else if (names.some((name,i) => name !== block[0][i])) {
    throw Error('Current AN:AW contains other data. Check the quality headers.');
  }
  return block[1];
}

function qualityState_(output, column) {
  const json = qualityBlock_(output)[column - 40];
  return new Map((json ? JSON.parse(json) : []).map(item => [item.id,item]));
}

function saveQuality_(output, column, state) {
  output.getRange(2,column,1,1).setValues([[JSON.stringify([...state.values()])]]);
}

function pendingEdit_(book, name, message) {
  const output = book.getSheetByName('Current');
  const index = qualityHeaders_().indexOf(name);
  if (index < 2) throw Error('Unknown edit source');
  qualityBlock_(output);
  output.getRange(2,40 + index,1,1).setValues([[message]]);
}

function auditHeaders_() {
  return ['Attempt UTC','Group','Instrument','Source','Effective date','Previous price','Candidate price',
    'Movement','Result','Reason','Duration ms','Review'];
}

function auditSheet_(book) {
  const sheet = book.getSheetByName('RefreshLog') || book.insertSheet('RefreshLog');
  const headers = auditHeaders_();
  const titles = sheet.getRange(1,1,1,headers.length);
  if (!sheet.getLastRow()) {
    titles.setValues([headers]).setBackground('#16394a').setFontColor('white');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1,220);
    sheet.setColumnWidth(10,260);
    sheet.getRange('H2:H').setNumberFormat('0.00%');
    sheet.getRange('L1').setNote('After independent verification enter APPROVE beside a quarantined quote.');
  } else if (titles.getValues()[0].join('|') !== headers.join('|')) {
    throw Error('RefreshLog has unexpected headers.');
  }
  return sheet;
}

function setupReliability() {
  const book = trackerBook_();
  const output = book.getSheetByName('Current');
  qualityBlock_(output);
  output.getRange('AN2:AO2').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  auditSheet_(book);
}

// Log only controlled diagnostics, never exception bodies, URLs or credentials.
function failureReason_(error) {
  const message = String(error?.message || '');
  const http = /HTTP \d{3}/.exec(message);
  if (http) return http[0];
  if (/conversion/.test(message)) return 'GBP conversion mismatch';
  if (/identity|listing|denomination/.test(message)) return 'Instrument or currency mismatch';
  if (/date/.test(message)) return 'Invalid effective date';
  return 'Price unavailable or invalid';
}

function appendAudit_(book, events, now = new Date()) {
  if (!events.length) return;
  try {
    const sheet = auditSheet_(book);
    const rows = events.map(e => [e.attempt,e.group,e.id,e.source,e.date || '',e.previous ?? '',
      e.candidate ?? '',e.movement ?? '',e.result,e.reason,e.ms,''].map(v =>
        typeof v === 'string' && v.startsWith('=') ? "'" + v : v));
    const last = sheet.getLastRow();
    if (last + rows.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),Math.max(500,rows.length));
    sheet.getRange(last+1,1,rows.length,rows[0].length).setValues(rows);
    // Entries are appended in time order. Drop only an expired prefix.
    const cutoff = new Date(now);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear()-1);
    if (last > 1 && Date.parse(sheet.getRange(2,1).getValue()) < +cutoff) {
      let remaining = last - 1;
      while (remaining > 0) {
        const dates = sheet.getRange(2,1,Math.min(500,remaining),1).getValues();
        let count = 0;
        while (count < dates.length && Date.parse(dates[count][0]) < +cutoff) count++;
        if (count) sheet.deleteRows(2,count);
        if (count < dates.length) break;
        remaining -= count;
      }
    }
  } catch (_) {
    console.warn('Unable to append or trim RefreshLog. Check sheet permissions and headings.');
  }
}

// An approval is specific to a logged baseline and candidate. Never use the log as a price source.
function approveQuote_(event) {
  const range = event.range;
  if (range.getColumn() !== 12 || event.value !== 'APPROVE' || range.getRow() < 2) return;
  const sheet = auditSheet_(event.source);
  const [time,group,id,source,,previous,candidate,,result] = sheet.getRange(range.getRow(),1,1,12).getValues()[0];
  if (group !== 'Investments' || result !== 'Quarantined' || !(candidate > 0) || !(previous > 0) ||
      !(Math.abs(Date.now()-Date.parse(time)) < 86400000)) throw Error('Select a quarantined quote from the last 24 hours.');
  const key = 'review:' + group + ':' + id;
  PropertiesService.getUserProperties().setProperty(key, JSON.stringify({source,previous,candidate,expires:Date.now()+86400000}));
  range.setValue('Review queued');
}

function consumeReview_(event) {
  const key = 'review:' + event.group + ':' + event.id;
  const properties = PropertiesService.getUserProperties();
  const raw = properties.getProperty(key);
  if (!raw) return false;
  properties.deleteProperty(key);
  const review = JSON.parse(raw);
  return review.expires >= Date.now() && review.source === event.source &&
    review.previous === event.previous && Math.abs(event.candidate / review.candidate - 1) <= 0.010000000001;
}

function assessQuote_(event, previousDate, review = consumeReview_) {
  const {candidate, previous, date} = event;
  if (!(candidate > 0) || !Number.isFinite(candidate)) {
    event.result = 'Failed';
    event.reason = event.reason || 'Price unavailable or invalid';
    return false;
  }
  if (previous > 0) event.movement = (candidate - previous) / previous;
  if (previousDate && date < previousDate) {
    event.result = 'Older quote';
    event.reason = 'Kept more recent price';
    return false;
  }
  // Keep the observed movement in the audit log for every feed.
  if (event.group !== 'Investments') {
    event.result = previous === candidate ? 'Unchanged' : 'Updated';
    return true;
  }
  const change = Math.abs(event.movement || 0);
  if (change >= 0.25 - 1e-12) {
    // Review storage failures must fail closed.
    let approved = false;
    try { approved = review(event); } catch (_) { console.warn('Unable to verify price review.'); }
    event.result = approved ? 'Approved' : 'Quarantined';
    if (!approved) event.reason = 'Movement of at least 25%';
    return approved;
  }
  event.result = change >= 0.10 - 1e-12 ? 'Large move' : previous === candidate ? 'Unchanged' : 'Updated';
  return true;
}

function recordCheck_(state, events, event, accepted, started) {
  const old = state.get(event.id) || {};
  const attempt = new Date().toISOString();
  const changed = accepted && event.previous !== event.candidate;
  const keepWarning = event.group === 'Investments' && accepted && event.result === 'Unchanged' && old.result === 'Large move' &&
    old.date === event.date;
  state.set(event.id, {
    id:event.id, attempt, etf:event.etf, fullAttempt:event.full ? attempt : old.fullAttempt,
    success:accepted ? attempt : old.success || event.lastSuccess || '',
    changed:changed ? attempt : old.changed || '',
    date:accepted ? event.date : old.date || event.previousDate || '',
    result:keepWarning ? old.result : event.result,
    movement:keepWarning ? old.movement : event.movement, reason:event.reason || '',
  });
  events.push({...event,reason:event.reason || '',attempt,ms:Date.now()-started});
}

// Crypto owners share the same market quote. Evaluate once per ID, including the
// redemption rate separately so a contract outage cannot block GBP valuation.
function checkCrypto_(ids, pair, quotes, cache, checks, events, started) {
  const results = new Map();
  for (const id of ids) {
    const old = cache.get(id);
    const quote = quotes.get(id);
    const prior = old?.[4] || undefined;
    const event = {id,group:'Crypto',source:'CoinGecko',previous:prior,
      candidate:quote?.price,date:quote?.stamp,previousDate:old?.[6],reason:quotes.problem || ''};
    const accepted = assessQuote_(event,old?.[6]);
    recordCheck_(checks,events,event,accepted,started);
    const price = accepted ? quote.price : prior || '';
    const stamp = accepted ? quote.stamp : old?.[6] || '';
    let status = accepted ? 'OK' : event.result === 'Failed' ? 'Refresh failed' : event.result;
    let rate = '';
    if (pair && id === pair.ids[1]) {
      const key = id + ':rate';
      const previous = old?.[9] || checks.get(key)?.verified || undefined;
      const redemption = {id:key,group:'Crypto',source:'Redemption',previous,
        candidate:quote?.rate || undefined,date:quote?.rateStamp || quote?.stamp,reason:quotes.rateProblem || ''};
      const valid = assessQuote_(redemption,checks.get(key)?.date);
      recordCheck_(checks,events,redemption,valid,started);
      rate = valid ? quote.rate : '';
      checks.get(key).verified = rate || previous;
      if (!valid && accepted) status = 'Redemption unavailable';
    }
    results.set(id,{price,stamp,status,rate});
  }
  return results;
}
