// Current has two parallel rows of headings. All offsets are zero based.
// Row 1 carries summary fields, crypto headings and check headings.
// Row 2 carries investment and cash headings, crypto data and check values.
export const investmentHeaders = [
  "Provider",
  "Account",
  "Portfolio",
  "Investment",
  "Units",
  "Price date",
  "Unit price",
  "Value",
  "Status",
] as const;
export const portfolioHeaders = [
  ...investmentHeaders,
  "Owner",
  "Theme",
  "Display order",
  "Wrapper",
  "Platform colour",
  "Show portfolio name",
  "Display name",
  "Fund colour",
  "Account ID",
  "Platform rate",
  "Fund rate",
  "All-in rate",
  "Profit share",
] as const;
export const cashHeaders = [
  "Cash ID",
  "Cash account",
  "Cash owner",
  "Effective date",
  "Balance GBP",
  "Cash colour",
] as const;
export const cryptoHeaders = [
  "Crypto owner",
  "Asset",
  "Units",
  "CoinGecko ID",
  "Price GBP",
  "Value GBP",
  "Quote UTC",
  "Feed status",
  "Redeem into",
  "Redemption rate",
] as const;
export const checkHeaders = [
  "Investment checks",
  "Crypto checks",
  "Holdings",
  "Balances",
  "Fees",
  "Accounts",
  "Instruments",
  "Owners",
  "Cash",
  "Crypto",
] as const;
const cash = portfolioHeaders.length;
const crypto = cash + cashHeaders.length;
const houseDate = crypto + cryptoHeaders.length;
const checks = houseDate + 1;
export const column = {
  totalLabel: 0,
  total: 1,
  asOf: 2,
  fullLabel: 4,
  full: 5,
  etfLabel: 6,
  etfs: 7,
  sinceLabel: 9,
  since: 10,
  expensesLabel: cash,
  expenses: cash + 1,
  houseLabel: cash + 2,
  equity: cash + 3,
  owners: cash + 4,
  crypto,
  legacyBase: crypto + 1,
  houseDate,
  checks,
  cryptoChecks: checks + 1,
  pending: checks + 2,
  end: checks + checkHeaders.length,
} as const;

// Fixed read boundary. A contract test requires explicit review before widening it.
export const currentRange = "Current!A:BP";

// Income follows the quality block in both Sheets and CSV exports.
export const incomeHeaders = [
  "DC owner",
  "Teachers owner",
  "State accrued 1",
  "State forecast 1",
  "State accrued 2",
  "State forecast 2",
  "Teachers annual",
  "DC base percent",
  "DC step percent",
  "DC rates",
] as const;

export const scenarioHeaders = [
  "Years to retirement",
  "Real growth %",
  "Market fall %",
  "Withdrawal %",
] as const;

export const annuityHeaders = ["Annuity payout %", "Real discount rate %"] as const;

export const houseRangeHeaders = ["Sale price GBP", "Scenario equity GBP", "Selected scenario"] as const;
export const houseRangeStart =
  column.end + incomeHeaders.length + scenarioHeaders.length + annuityHeaders.length;
