import { AGE_OF_MAJORITY, AGE_OF_MEDIA_AGREEMENT } from "@/shared/config/app";

export type CivilDate = { year: number; month: number; day: number };

export function romeCalendarDate(on: Date): CivilDate {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(on);
  const [year, month, day] = ymd.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

export function birthCalendarDate(birthDate: Date): CivilDate {
  return {
    year: birthDate.getUTCFullYear(),
    month: birthDate.getUTCMonth() + 1,
    day: birthDate.getUTCDate(),
  };
}

export function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

export function civilDateYmd(date: CivilDate) {
  return `${date.year}-${pad2(date.month)}-${pad2(date.day)}`;
}

/** Data civile del 18° compleanno (art. 2963 c.c.: 29/02 → 1/03 negli anni non bisestili). */
export function eighteenthBirthdayRome(birthDate: Date): CivilDate {
  const birth = birthCalendarDate(birthDate);
  const year = birth.year + 18;
  if (birth.month === 2 && birth.day === 29 && !isLeapYear(year)) {
    return { year, month: 3, day: 1 };
  }
  return { year, month: birth.month, day: birth.day };
}

export function ageOn(birthDate: Date, on: Date = new Date()): number {
  const today = romeCalendarDate(on);
  const birth = birthCalendarDate(birthDate);
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) {
    age -= 1;
  }
  return age;
}

export function isMinor(
  birthDate: Date,
  on: Date = new Date(),
  ageOfMajority = AGE_OF_MAJORITY,
): boolean {
  return ageOn(birthDate, on) < ageOfMajority;
}

export function needsMediaAgreement(
  birthDate: Date,
  on: Date = new Date(),
  ageOfMajority = AGE_OF_MAJORITY,
  ageOfAgreement = AGE_OF_MEDIA_AGREEMENT,
) {
  if (!isMinor(birthDate, on, ageOfMajority)) return false;
  return ageOn(birthDate, on) >= ageOfAgreement;
}
