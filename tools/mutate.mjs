import { readFileSync, globSync, mkdtempSync, cpSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { scripts } from "../tests/apps-script.mjs";

if (process.env.CI) throw Error("Mutation runs are local only");
const targets = [
  ...scripts.map((s) => "src/" + s + ".gs"),
  ...["portfolio", "fees", "quality", "freshness", "net-worth"].map((s) => "dashboard/" + s + ".ts"),
];
const [selection = "all"] = process.argv.slice(2);
const [file, range] = selection.split(":");
if (selection !== "all" && (!targets.includes(file) || !/^([^:]+)(:\d+-\d+)?$/.test(selection)))
  throw Error("Select a module and optional :start-end from " + targets.join(", "));

// Stryker recognises JS extensions. Rename only the isolated copies used by the VM.
const dir = mkdtempSync(".mutation-");
try {
  for (const path of [
    ...targets,
    "shared",
    "dashboard/public/sample.csv",
    "fees.test.mjs",
    "tests",
    "package.json",
  ]) {
    cpSync(path, dir + "/" + path, {
      recursive: true,
      filter: (p) =>
        !p.startsWith("tests/") ||
        p === "tests/fixtures" ||
        p === "tests/fixtures/factsheet.html" ||
        p === "tests/fixtures/reference.json" ||
        p.endsWith(".mjs"),
    });
    if (path.endsWith(".gs")) renameSync(dir + "/" + path, dir + "/" + path + ".js");
  }
  const full = selection === "all";
  if (full) {
    for (const name of ["fees.test.mjs", ...globSync("tests/*.test.mjs", { cwd: dir })]) {
      const file = resolve(dir, name);
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace(
          'import test from "node:test";',
          "const test=globalThis.registerCalculation;",
        ),
      );
    }
  }
  const config = {
    mutate: (selection === "all" ? targets : [file]).map(
      (path) => path + (path.endsWith(".gs") ? ".js" : "") + (range ? ":" + range : ""),
    ),
    jsonReporter: { fileName: resolve("reports/mutation.json") },
    testRunner: full ? "calculations" : "command",
    plugins: [resolve("tools/mutation-runner.mjs")],
    commandRunner: { command: "node --test --test-isolation=none tests/*.test.mjs fees.test.mjs" },
    coverageAnalysis: full ? "perTest" : "off",
    concurrency: 3,
    reporters: ["clear-text", "html", "json", "progress"],
    htmlReporter: { fileName: resolve("reports/mutation.html") },
  };
  writeFileSync(dir + "/stryker.conf.json", JSON.stringify(config));
  const result = spawnSync(resolve("node_modules/.bin/stryker"), ["run"], {
    cwd: dir,
    stdio: "inherit",
    env: { ...process.env, WT_MUTATION_COPY: "1" },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
