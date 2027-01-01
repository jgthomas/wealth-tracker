import type { Snapshot } from "../shared/types.ts";
import { portfolio, wrapperType } from "./portfolio.ts";

export const relevantValuationFactor = 20;
export function rvfValuation(annual: number | null) {
  if (annual === null || annual < 0) return null;
  const value = annual * relevantValuationFactor;
  return Number.isSafeInteger(Math.round(value * 100)) ? value : null;
}

function parseSettings(settings: string[], count: number) {
  if (settings.length !== count || settings.some((v) => !/^-?\d+(?:\.\d+)?$/.test(v.trim()))) return null;
  const values = settings.map((v, i) => Number(v) / (i ? 100 : 1));
  const years = values[0];
  return Number.isInteger(years) && years >= 0 && years <= 100 ? values : null;
}

export function annuityEquivalent(annual: number | null, settings: string[]) {
  const parsed = parseSettings(settings, 3);
  if (!parsed) return null;
  const [years, payout, discount] = parsed;
  if (payout <= 0 || payout > 1 || discount <= -1 || discount > 1) return null;
  const multiple = 1 / (payout * (1 + discount) ** years);
  const purchase = annual === null ? null : annual / payout;
  const today = annual === null ? null : annual * multiple;
  if (
    [multiple, purchase, today].some(
      (value) => value !== null && !Number.isSafeInteger(Math.round(value * 100)),
    )
  )
    return null;
  return { years, payout, discount, multiple, purchase, today };
}

export function dcEquivalent(annual: number | null, settings: string[]) {
  const parsed = parseSettings(settings, 4);
  if (!parsed) return null;
  const [years, growth, drawdown, withdrawal] = parsed;
  if (growth <= -1 || growth > 1 || drawdown < 0 || drawdown >= 1 || withdrawal <= 0 || withdrawal > 1)
    return null;
  const multiple = 1 / (withdrawal * (1 - drawdown) * (1 + growth) ** years);
  if (!Number.isSafeInteger(Math.round(multiple * (annual || 1) * 100))) return null;
  return { years, growth, drawdown, withdrawal, multiple, today: annual === null ? null : annual * multiple };
}

function amount(cell?: string) {
  const text = cell?.trim();
  if (!text || !/^\d+(?:\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(Math.round(value * 100)) ? value : null;
}

export function pensionValuation(snapshot: Snapshot, sample = false) {
  const fields = snapshot.income;
  const first = (sample ? "Alex" : (fields?.[0] ?? "")).trim();
  const second = (sample ? "Robin" : (fields?.[1] ?? "")).trim();
  const annual = sample ? 5000 : amount(fields?.[6]);
  const validOwners = !!first && !!second && first !== second;
  const assigned = validOwners && snapshot.rows.some((row) => row.owner === second);
  return { first, second, validOwners, annual, value: assigned ? rvfValuation(annual) : null };
}

export function incomeEstimate(snapshot: Snapshot, sample = false) {
  const fields = snapshot.income;
  const { first, second, validOwners, annual: teachers, value: rvf } = pensionValuation(snapshot, sample);
  if (!validOwners) return null;
  const [state1, forecast1, state2, forecast2, base, step, count] = sample
    ? [11200, 12500, 9600, 12100, 3, 0.5, 4]
    : [2, 3, 4, 5, 7, 8, 9].map((i) => amount(fields?.[i]));
  const assumptions = sample ? ["23", "1.6", "30", "4", "5", "1.5"] : (fields?.slice(10) ?? []);
  const owner = first;
  const holdings = owner ? snapshot.rows.filter((row) => row.owner === owner) : [];
  const eligible = holdings.filter((row) => wrapperType(row) !== "Other");
  const balance = (wrapper: "ISA" | "Pension") =>
    eligible.length ? portfolio(eligible.filter((row) => wrapperType(row) === wrapper)).total : null;
  const isaPot = balance("ISA");
  const pensionPot = balance("Pension");
  const percentages: number[] = [];
  if (
    base &&
    step &&
    count &&
    Number.isInteger(count) &&
    count <= 100 &&
    base >= 0.01 &&
    step >= 0.01 &&
    step <= 100 &&
    base + step * (count - 1) <= 100
  ) {
    for (let i = 0; i < count; i++) {
      const rate = Number((base + i * step).toFixed(8));
      percentages.push(rate);
    }
  }
  const rate = percentages.find((value) => value === 4) ?? percentages[0];
  function withdrawals(pot: number | null) {
    const rates =
      pot === null ? [] : percentages.map((rate) => ({ rate, annual: Math.round(pot * rate) / 100 }));
    const selected = rates.find((row) => row.rate === rate);
    return { pot, rates, selected };
  }
  const isaIncome = withdrawals(isaPot);
  const privateIncome = withdrawals(pensionPot);
  const isa = isaIncome.selected?.annual ?? null;
  const pension = privateIncome.selected?.annual ?? null;
  // Sum the displayed annual amounts so the two pages reconcile to the penny.
  const combined = isa === null || pension === null ? null : Math.round((isa + pension) * 100) / 100;
  const totals =
    combined !== null && teachers !== null && state1 !== null && state2 !== null
      ? {
          first: combined + state1,
          second: teachers + state2,
          state: state1 + state2,
          teachers,
          annual: combined + state1 + teachers + state2,
        }
      : null;
  return {
    first,
    second,
    state1,
    state2,
    forecast1,
    forecast2,
    teachers,
    rvf,
    dc: dcEquivalent(teachers, assumptions.slice(0, 4)),
    annuity: annuityEquivalent(teachers, [assumptions[0] ?? "", ...assumptions.slice(4)]),
    isaIncome,
    privateIncome,
    combined,
    rate,
    isa,
    pension,
    totals,
  };
}
