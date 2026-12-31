import { readFileSync } from "node:fs";
import vm from "node:vm";

// Explicit allowlist keeps local Private*.gs files out of the test environment.
const source = ["Setup", "Quality", "Schedule", "Valuation", "Cash", "Crypto", "House", "Edits", "Balances", "Fees", "RoyalLondon", "CurrentFunds"]
  .map(name => readFileSync(new URL("../src/" + name + ".gs", import.meta.url), "utf8"))
  .join("\n");

export function appsScript() {
  const context = vm.createContext({
    Date,
    Utilities: { formatDate: () => "2024-02-29" },
  });
  vm.runInContext(source, context);
  return context;
}
