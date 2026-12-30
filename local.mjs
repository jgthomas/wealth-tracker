import { networkInterfaces } from "node:os";
import { build, preview } from "vite";

const networks = networkInterfaces();
const wifi =
  process.env.LAN_INTERFACE ||
  Object.keys(networks).find((name) => name.startsWith("wl"));
const host = networks[wifi]?.find(
  (address) => address.family === "IPv4" && !address.internal,
)?.address;

const hosts = ["127.0.0.1"];
if (Object.values(networks).flat().some(({ address }) => address === "::1")) hosts.push("::1");
if (host) hosts.push(host);
else console.warn("Localhost only. Connect to Wi-Fi or set LAN_INTERFACE for LAN access.");

const watcher = await build({ root: "dashboard", build: { watch: {} } });
let started = false;
watcher.on("event", async (event) => {
  if (event.code !== "END" || started) return;
  started = true;
  try {
    for (const host of hosts) {
      await preview({
        root: "dashboard",
        logLevel: "error",
        preview: { host, port: 4173, strictPort: true },
      });
    }
    console.log("Local: http://localhost:4173/");
    if (host) console.log(`LAN:   http://${host}:4173/`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
});
