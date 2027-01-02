import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export default ({ mode }) => ({
  server: {
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/private/**", "**/.clasp.json"] },
  },
  publicDir: mode === "cloudflare" ? false : "public",
  plugins: mode === "cloudflare" ? [{
    name: "apple-touch-icon",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "apple-touch-icon.png",
        source: readFileSync(fileURLToPath(new URL("./public/apple-touch-icon.png", import.meta.url))),
      });
    },
  }] : [],
});
