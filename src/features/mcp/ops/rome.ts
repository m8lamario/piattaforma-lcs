import { calendarDateInRome } from "./payments";

function startOfRomeYmd(ymd: string) {
  for (const offset of ["+02:00", "+01:00"] as const) {
    const instant = new Date(`${ymd}T00:00:00${offset}`);
    if (Number.isNaN(instant.getTime())) continue;
    if (calendarDateInRome(instant) !== ymd) continue;
    const hour = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(instant);
    if (hour === "00") return instant;
  }
  return new Date(`${ymd}T00:00:00+01:00`);
}

export function startOfRomeDay(now = new Date()) {
  return startOfRomeYmd(calendarDateInRome(now));
}

export function startOfRomeWeek(now = new Date()) {
  const ymd = calendarDateInRome(now);
  const [year, month, day] = ymd.split("-").map(Number);
  const utcNoon = Date.UTC(year, month - 1, day, 12);
  const weekday = new Date(utcNoon).getUTCDay();
  const mondayOffset = (weekday + 6) % 7;
  const monday = new Date(Date.UTC(year, month - 1, day - mondayOffset, 12));
  return startOfRomeYmd(calendarDateInRome(monday));
}
