// Stryker runs this adapter in a disposable sandbox. Only the calculation
// suites use plain test(name, callback) with no Node TestContext or hooks.
import { declareClassPlugin, PluginKind } from "@stryker-mutator/api/plugin";
import { DryRunStatus, TestStatus, toMutantRunResult } from "@stryker-mutator/api/test-runner";
import { globSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

class CalculationRunner {
  cases = new Map();
  capabilities() {
    return { reloadEnvironment: false };
  }
  async load(activeMutant) {
    if (this.cases.size) return;
    globalThis.__stryker__ = { activeMutant };
    for (const path of ["fees.test.mjs", ...globSync("tests/*.test.mjs")]) {
      const fileName = resolve(path);
      const count = this.cases.size;
      globalThis.registerCalculation = (name, fn) => {
        if (typeof fn !== "function" || fn.length || this.cases.has(name))
          throw Error("Unsupported or duplicate test: " + name);
        this.cases.set(name, { fn, fileName });
      };
      await import(pathToFileURL(fileName));
      if (count === this.cases.size) throw Error("No calculation cases in " + path);
    }
    delete globalThis.registerCalculation;
  }
  async execute(ids) {
    const tests = [];
    for (const id of ids) {
      const { fn, fileName } = this.cases.get(id);
      globalThis.__stryker__.currentTestId = id;
      const start = performance.now();
      const result = { id, name: id, fileName, status: TestStatus.Success };
      try {
        await fn();
      } catch (error) {
        result.status = TestStatus.Failed;
        result.failureMessage = String(error.stack || error);
      }
      result.timeSpentMs = performance.now() - start;
      tests.push(result);
      if (result.status === TestStatus.Failed) break;
    }
    return { tests, status: DryRunStatus.Complete, mutantCoverage: globalThis.__stryker__.mutantCoverage };
  }
  async dryRun() {
    await this.load();
    return this.execute(this.cases.keys());
  }
  async mutantRun({ activeMutant, testFilter }) {
    try {
      await this.load(activeMutant.id);
    } catch (error) {
      return toMutantRunResult({ status: DryRunStatus.Error, errorMessage: String(error) });
    }
    globalThis.__stryker__.activeMutant = activeMutant.id;
    return toMutantRunResult(await this.execute(testFilter ?? this.cases.keys()));
  }
}
export const strykerPlugins = [declareClassPlugin(PluginKind.TestRunner, "calculations", CalculationRunner)];
