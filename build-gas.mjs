import { build } from "vite";
import { writeFile } from "node:fs/promises";

// HtmlService serves a single document without an asset directory.
const result = await build({
  root: "dashboard",
  publicDir: false,
  build: {
    write: false,
    assetsInlineLimit: Infinity,
    modulePreload: false,
    cssCodeSplit: false,
  },
});
const { output } = Array.isArray(result) ? result[0] : result;
const html = output.find(file => file.fileName === "index.html");
const css = output.find(file => file.fileName.endsWith(".css"));
const script = output.find(file => file.type === "chunk" && file.isEntry);
if (!html || !css || !script || output.length !== 3) {
  throw new Error("Expected one HTML document, one stylesheet and one script.");
}
const page = html.source
  .replace(/<link [^>]*rel="stylesheet"[^>]*>/, () => "<style>" + css.source + "</style>")
  .replace(/<script [^>]*src="[^"]+"[^>]*><\/script>/, () =>
    '<script type="module">' + script.code.replace(/<\/script/gi, "<\\/script") + "</script>");
if (page.includes("/assets/") || !page.includes("<style>") || !page.includes("refreshEtfs")) {
  throw new Error("Incomplete Apps Script bundle");
}
await writeFile("src/Dashboard.html", page);
