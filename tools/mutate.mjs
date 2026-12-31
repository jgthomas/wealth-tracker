import { mkdtempSync, cpSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { scripts } from "../tests/apps-script.mjs";

if (process.env.CI) throw Error("Mutation runs are local only");
const targets = [
  ...scripts.map((s) => "src/" + s + ".gs"),
  ...["portfolio", "fees", "quality", "freshness"].map((s) => "dashboard/" + s + ".ts"),
];
const [selection = "src/CurrentFunds.gs"] = process.argv.slice(2);
const [file, range] = selection.split(":");
if (!targets.includes(file) || !/^([^:]+)(:\d+-\d+)?$/.test(selection))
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
  const config = {
    mutate: [file + (file.endsWith(".gs") ? ".js" : "") + (range ? ":" + range : "")],
    testRunner: "command",
    commandRunner: { command: "node --test --test-isolation=none tests/*.test.mjs fees.test.mjs" },
    coverageAnalysis: "off",
    concurrency: 2,
    reporters: ["clear-text", "html"],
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
