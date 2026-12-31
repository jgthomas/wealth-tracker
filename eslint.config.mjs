import tseslint from "typescript-eslint";
import js from "@eslint/js";
import globals from "globals";
import { readFileSync, readdirSync } from "node:fs";

const scripts = readdirSync("src").filter((name) => name.endsWith(".gs") && !name.startsWith("Private"));
const shared = scripts.flatMap((name) =>
  Array.from(
    readFileSync("src/" + name, "utf8").matchAll(/^(?:function|const|let|var) (\w+)/gm),
    (m) => m[1],
  ),
);
export default [
  {
    ignores: [
      "**/dist/**",
      ".cloudflare-dist/**",
      "**/Private*.gs",
      "**/.*/**",
      "private/**",
      "exports/**",
      "reports/**",
      "test-results/**",
      "playwright-report/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ["dashboard/**/*.ts", "worker/**/*.ts", "shared/**/*.ts"],
  })),
  {
    files: [
      "*.cjs",
      "*.mjs",
      "tools/**",
      "browser/**",
      "tests/**",
      "**/*.test.mjs",
      "dashboard/vite.config.mjs",
    ],
    languageOptions: { globals: globals.node },
  },
  { files: ["dashboard/main.js", "dashboard/*.mjs"], languageOptions: { globals: globals.browser } },
  { files: ["worker/index.mjs"], languageOptions: { globals: globals.serviceworker } },
  {
    files: ["src/*.gs"],
    languageOptions: {
      sourceType: "script",
      globals: Object.fromEntries(
        [
          ...shared,
          "initialCashNames_",
          "cryptoConfig_",
          "houseOwners_",
          "SpreadsheetApp",
          "ScriptApp",
          "PropertiesService",
          "LockService",
          "Utilities",
          "UrlFetchApp",
          "Session",
          "Logger",
          "console",
        ].map((k) => [k, "readonly"]),
      ),
    },
    rules: {
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["error", { vars: "local", caughtErrorsIgnorePattern: "^_$" }],
    },
  },
];
