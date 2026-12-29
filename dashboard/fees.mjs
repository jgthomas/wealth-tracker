// Sheets returns numeric fractions via the API and formatted percentages in CSV.
function rate(text) {
  if (!/^\d+(\.\d+)?%?$/.test(text)) return null;
  const value = parseFloat(text) / (text.endsWith("%") ? 100 : 1);
  return Number.isFinite(value) ? value : null;
}

export function feeRates(field) {
  const platform = rate(field("Platform rate"));
  const fund = rate(field("Fund rate"));
  const bundled = rate(field("All-in rate"));
  const share = rate(field("Profit share"));
  if (share === null) return null;
  if (bundled !== null) {
    if (field("Platform rate") || field("Fund rate") || share > bundled) return null;
    return { platform: 0, fund: 0, bundled, share, allIn: true };
  }
  if (field("All-in rate") || platform === null || fund === null || share > platform + fund)
    return null;
  return { platform, fund, bundled: 0, share, allIn: false };
}

export function annualFees(rows) {
  const groups = new Map();
  let invested = 0, gross = 0, offset = 0;
  for (const { manual, value, provider, symbol, displayName, fees } of rows) {
    if (manual || !value) continue;
    invested += value;
    const key = JSON.stringify([provider, symbol]);
    const item = groups.get(key) ?? {
      provider, displayName, value: 0, platform: 0, fund: 0, gross: 0,
      offset: 0, net: 0, allIn: fees?.allIn, missing: false,
    };
    groups.set(key, item);
    item.value += value;
    if (!fees || item.allIn !== fees.allIn) {
      item.missing = true;
      continue;
    }
    const charge = value * (fees.platform + fees.fund + fees.bundled);
    item.platform += value * fees.platform;
    item.fund += value * fees.fund;
    item.gross += charge;
    item.offset += value * fees.share;
    item.net = item.gross - item.offset;
    gross += charge;
    offset += value * fees.share;
  }
  const items = [...groups.values()].sort(
    (a, b) => a.missing - b.missing || b.net / b.value - a.net / a.value,
  );
  const complete = invested > 0 && !items.some(item => item.missing);
  return { items, complete, invested, gross, offset, net: gross - offset };
}

// Compare only the fund charge. Account, wrapper and platform stay unchanged.
export function feeSavings(rows, catalogue) {
  const { complete, invested, net } = annualFees(rows);
  if (!complete) return [];
  const minReduction = 0.001; // 0.10 percentage points on the switched holding.
  const cheapest = new Map();
  const eligible = r => !r.manual && r.fees && !r.fees.allIn && r.value > 0;
  for (const row of catalogue.filter(eligible)) {
    const best = cheapest.get(row.provider);
    if (!best || row.fees.fund < best.fees.fund) cheapest.set(row.provider, row);
  }
  const comparisons = [];
  const bySaving = (a, b) => b.saving - a.saving;
  for (const item of annualFees(rows.filter(eligible)).items) {
    const target = cheapest.get(item.provider);
    if (!target) continue;
    const saving = item.fund - item.value * target.fees.fund;
    if (saving / item.value + Number.EPSILON < minReduction) continue;
    comparisons.push({
      provider: item.provider,
      from: item.displayName,
      to: target.displayName,
      saving,
    });
  }
  return comparisons.sort(bySaving).map(option => ({
    ...option,
    currentRate: net / invested,
    projectedRate: (net - option.saving) / invested,
  }));
}
