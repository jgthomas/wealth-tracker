import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("src/appsscript.json", "utf8"));
if (manifest.webapp?.access !== "MYSELF" || manifest.webapp.executeAs !== "USER_DEPLOYING") {
  throw new Error("Expected an owner-only web app.");
}

function clasp(...args) {
  const output = execFileSync("clasp", ["--json", ...args], {encoding: "utf8"});
  return JSON.parse(output);
}

const description = "Private portfolio dashboard";
const deployments = clasp("list-deployments").filter(d => d.versionNumber);
const matches = deployments.filter(d => d.description === description);
if (matches.length > 1 || (deployments.length && !matches.length)) {
  throw new Error("Check deployment names in Apps Script before updating.");
}
execFileSync("clasp", ["push", "--force"], {stdio: "inherit"});
const target = matches[0];
const args = target ? ["--deploymentId", target.deploymentId] : [];
const release = clasp("deploy", "--description", description, ...args);
console.log("Version", release.versionNumber);
console.log("https://script.google.com/macros/s/" + release.deploymentId + "/exec");
