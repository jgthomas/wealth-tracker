// Percentages are stored as fractions. Blank fees never imply a zero charge.
function feeNumber_(cell, rate) {
  if (typeof cell === 'string' && /^\d+(\.\d+)?%$/.test(cell) && rate)
    cell = parseFloat(cell) / 100;
  if (typeof cell === 'string' && /^\d+(\.\d+)?$/.test(cell)) cell = Number(cell);
  return Number.isFinite(cell) && cell >= 0 && (!rate || cell <= 1) ? cell : null;
}

function appendFees_(view, rules) {
  const headers = ['Platform rate', 'Fund rate', 'All-in rate', 'Profit share'];
  const index = new Map();
  for (const [kind, id, ...cells] of rules) {
    const key = JSON.stringify([kind, id]);
    index.set(key, index.has(key) ? null : cells);
  }
  const lookup = (kind, id) => index.get(JSON.stringify([kind, id]));
  const totals = new Map();
  // Group across wrappers and portfolios before splitting an annual minimum or cap.
  const group = row => JSON.stringify([row[9], row[0]]);
  const invested = view.slice(2).filter(row => row[8] !== 'Manual balance');
  for (const row of invested) {
    const key = group(row);
    totals.set(key, (totals.get(key) ?? 0) + (row[7] === '' ? NaN : Number(row[7])));
  }
  const blank = headers.map(() => '');
  function rates(row) {
    const total = totals.get(group(row));
    if (row[8] === 'Manual balance' || !Number.isFinite(total) || total <= 0) return blank;
    const platform = lookup('Platform', row[0]);
    if (!platform) return blank;
    const [base, min, max, share] = platform;
    const rate = feeNumber_(base, true);
    const offset = feeNumber_(share, true);
    if (rate === null || offset === null) return blank;
    if (platform[4] === 'All-in')
      return offset <= rate ? ['', '', rate, offset] : blank;
    if (platform[4] !== 'Separate') return blank;
    const fund = feeNumber_(lookup('Fund', row[3])?.[0], true);
    const floor = feeNumber_(min, false);
    const cap = max === '' ? Infinity : feeNumber_(max, false);
    if (fund === null || floor === null || cap === null || cap < floor) return blank;
    const effective = Math.min(cap, Math.max(floor, rate * total)) / total;
    return offset <= effective + fund ? [effective, fund, '', offset] : blank;
  }
  view[0].push(...blank);
  view[1].push(...headers);
  for (const row of view.slice(2)) row.push(...rates(row));
  return view;
}
