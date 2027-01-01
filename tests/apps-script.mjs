import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Explicit allowlist keeps local Private*.gs files out of the test environment.
export const scripts = [
  "Setup",
  "Quality",
  "Schedule",
  "Valuation",
  "Cash",
  "Crypto",
  "House",
  "Income",
  "Edits",
  "Balances",
  "Fees",
  "RoyalLondon",
  "CurrentFunds",
];
const extension = process.env.WT_MUTATION_COPY === "1" ? ".gs.js" : ".gs";
const source = scripts.map((name) => {
  const url = new URL("../src/" + name + extension, import.meta.url);
  return new vm.Script(readFileSync(url, "utf8"), { filename: fileURLToPath(url) });
});

export function appsScript() {
  const context = vm.createContext({
    Date,
    ...(globalThis.__stryker__ ? { __stryker__: globalThis.__stryker__ } : {}),
    // Only pass the mutation selector into the isolated Apps Script runtime.
    ...(process.env.__STRYKER_ACTIVE_MUTANT__
      ? { process: { env: { __STRYKER_ACTIVE_MUTANT__: process.env.__STRYKER_ACTIVE_MUTANT__ } } }
      : {}),
    Utilities: { formatDate: () => "2024-02-29" },
  });
  for (const script of source) script.runInContext(context);
  return context;
}
