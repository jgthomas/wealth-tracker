export default ({ mode }) => ({
  server: {
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/private/**", "**/.clasp.json"] },
  },
  publicDir: mode === "cloudflare" ? false : "public",
});
