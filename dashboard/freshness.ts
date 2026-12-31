type Refresh = { since?: string; full?: string; etfs?: string };
const london = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const display = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

// Compare London calendar dates and clock times, including the two DST change days.
function wallTime(date: Date | number) {
  const p = Object.fromEntries(london.formatToParts(date).map((part) => [part.type, part.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}

export function refreshStatus(refresh: Refresh, now = new Date()) {
  const current = wallTime(now);
  const day = 86400000;
  const start = Date.parse(refresh.since ?? "");
  const full = Date.parse(refresh.full ?? "");
  const etfs = Date.parse(refresh.etfs ?? "");
  const latest = Math.max(full || 0, etfs || 0);
  const overdue = [];
  if (Number.isFinite(start)) {
    for (const [label, hour, last] of [
      ["Full", 6, full],
      ["ETF", 18, etfs],
    ] as const) {
      let due = current - (current % day) + hour * 3600000;
      // Allow the entire trigger hour plus fifteen minutes to complete.
      if (current < due + 75 * 60000) due -= day;
      if (wallTime(start) <= due && (!last || wallTime(last) < due)) overdue.push(label);
    }
  }
  return { last: latest ? display.format(latest) : "", overdue };
}
