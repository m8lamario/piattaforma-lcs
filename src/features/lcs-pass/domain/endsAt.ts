export const ROME_TIME_ZONE = "Europe/Rome";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function zoneParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const hour = map.hour === "24" ? 0 : Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function zoneOffsetMs(date: Date, timeZone: string) {
  const zoned = zoneParts(date, timeZone);
  const asUtc = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second);
  return asUtc - date.getTime();
}

/** Interpreta `YYYY-MM-DDTHH:mm` come orario civile Europe/Rome e restituisce l'istante UTC. */
export function romeDatetimeLocalToUtc(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  let utcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  const firstOffset = zoneOffsetMs(new Date(utcMs), ROME_TIME_ZONE);
  utcMs -= firstOffset;
  const secondOffset = zoneOffsetMs(new Date(utcMs), ROME_TIME_ZONE);
  if (secondOffset !== firstOffset) {
    utcMs = Date.UTC(year, month - 1, day, hour, minute, 0) - secondOffset;
  }
  const result = new Date(utcMs);
  if (Number.isNaN(result.getTime())) return null;
  if (utcToRomeDatetimeLocal(result) !== `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}`) {
    return null;
  }
  return result;
}

export function utcToRomeDatetimeLocal(date: Date): string {
  const zoned = zoneParts(date, ROME_TIME_ZONE);
  return `${zoned.year}-${pad(zoned.month)}-${pad(zoned.day)}T${pad(zoned.hour)}:${pad(zoned.minute)}`;
}

/** Data/ora civile Europe/Rome per l’UI, es. `26/03/2027, 15:12`. */
export function formatRomeDateTime(date: Date): string {
  const zoned = zoneParts(date, ROME_TIME_ZONE);
  return `${pad(zoned.day)}/${pad(zoned.month)}/${zoned.year}, ${pad(zoned.hour)}:${pad(zoned.minute)}`;
}

export function validateEditionEndsAt(input: {
  endsAt: Date | null;
  startsAt: Date | null;
  registrationClosesAt: Date | null;
}): string | null {
  if (!input.endsAt) return null;
  if (input.startsAt && input.endsAt.getTime() <= input.startsAt.getTime()) {
    return "La fine edizione deve essere successiva all’inizio.";
  }
  if (input.registrationClosesAt && input.endsAt.getTime() < input.registrationClosesAt.getTime()) {
    return "La fine edizione non può precedere la chiusura delle iscrizioni.";
  }
  return null;
}
