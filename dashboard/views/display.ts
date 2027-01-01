import { createIcons, Bitcoin, Moon, Sun, Upload, RefreshCw, Eye, EyeOff, ChevronDown, Clock3 } from "lucide";

type Controls = {
  "#file": HTMLInputElement;
  "#refresh": HTMLButtonElement;
  dialog: HTMLDialogElement;
  canvas: HTMLCanvasElement;
};
export function $<K extends string>(selector: K) {
  return document.querySelector(selector) as K extends keyof Controls ? Controls[K] : HTMLElement;
}
export const icons = () =>
  createIcons({
    icons: { Bitcoin, Moon, Sun, Upload, RefreshCw, Eye, EyeOff, ChevronDown, Clock3 },
  });

const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});
export const escape = (value: unknown) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export let hidden = false;
export function togglePrivacy() {
  hidden = !hidden;
}
export const money = (amount: number) => (hidden ? "••••••" : currency.format(amount));
export const formatDate = (d: string) =>
  new Date(d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export const cloudflare = import.meta.env.MODE === "cloudflare";
const canvas = $("canvas");
export function drawWave(target = canvas) {
  const canvas = target;
  const w = (canvas.width = canvas.clientWidth * 2);
  const h = (canvas.height = canvas.clientHeight * 2);
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--wave").trim();
  for (let i = 0; i < 55; i++) {
    ctx.beginPath();
    ctx.globalAlpha = 0.18 + i * 0.006;
    ctx.lineWidth = 1.4;
    for (let x = 0; x <= w; x += 3) {
      const t = x / w;
      const y =
        0.69 +
        i * 0.012 -
        0.46 * t +
        0.21 * Math.sin(t * 10 + i * 0.046) +
        0.09 * Math.sin(t * 5 - i * 0.055);
      ctx.lineTo(x, h * y);
    }
    ctx.stroke();
  }
}
new ResizeObserver(() => drawWave()).observe(canvas);
