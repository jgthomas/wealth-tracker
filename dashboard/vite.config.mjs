export default ({ mode }) => ({
  publicDir: mode === "cloudflare" ? false : "public",
});
