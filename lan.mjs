import { networkInterfaces } from "node:os";
import { preview } from "vite";

const networks = networkInterfaces();
const wifi =
  process.env.LAN_INTERFACE ||
  Object.keys(networks).find((name) => name.startsWith("wl"));
const host = networks[wifi]?.find(
  (address) => address.family === "IPv4" && !address.internal,
)?.address;

if (!host)
  throw new Error(
    "Connect to Wi-Fi or set LAN_INTERFACE to your network interface.",
  );

const server = await preview({
  root: "dashboard",
  preview: { host, port: 4173, strictPort: true },
});
server.printUrls();
