import { describe, expect, it } from "vitest";
import { ageOn, isMinor, needsMediaAgreement, romeCalendarDate } from "./age";

function utcDate(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month - 1, day));
}

describe("isMinor", () => {
  const on = utcDate(2026, 9, 19);

  it("tratta come minore chi compie 18 anni il giorno dopo", () => {
    expect(isMinor(utcDate(2008, 9, 20), on)).toBe(true);
  });

  it("tratta come maggiorenne chi compie 18 anni oggi", () => {
    expect(isMinor(utcDate(2008, 9, 19), on)).toBe(false);
    expect(ageOn(utcDate(2008, 9, 19), on)).toBe(18);
  });

  it("richiede il tutore solo sotto la soglia di 18", () => {
    expect(isMinor(utcDate(2009, 1, 1), on)).toBe(true);
    expect(isMinor(utcDate(2000, 1, 1), on)).toBe(false);
  });

  it("dai 14 anni il minore deve confermare G14; sotto i 14 no", () => {
    expect(needsMediaAgreement(utcDate(2012, 9, 19), on)).toBe(true);
    expect(needsMediaAgreement(utcDate(2013, 9, 19), on)).toBe(false);
    expect(needsMediaAgreement(utcDate(2008, 9, 19), on)).toBe(false);
  });
});

describe("età civile Europe/Rome", () => {
  it("nato il 29/02/2008 ha 17 anni il 28/02/2026 e 18 il 01/03/2026", () => {
    const birth = utcDate(2008, 2, 29);
    expect(ageOn(birth, utcDate(2026, 2, 28))).toBe(17);
    expect(isMinor(birth, utcDate(2026, 2, 28))).toBe(true);
    expect(ageOn(birth, utcDate(2026, 3, 1))).toBe(18);
    expect(isMinor(birth, utcDate(2026, 3, 1))).toBe(false);
  });

  it("compie gli anni a mezzanotte Europe/Rome, non a mezzanotte UTC", () => {
    const birth = utcDate(2008, 9, 19);
    const romeMidnight = new Date("2026-09-18T22:00:00.000Z");
    const stillEighteenthUtc = new Date("2026-09-18T21:59:59.000Z");
    expect(romeCalendarDate(romeMidnight)).toEqual({ year: 2026, month: 9, day: 19 });
    expect(romeCalendarDate(stillEighteenthUtc)).toEqual({ year: 2026, month: 9, day: 18 });
    expect(ageOn(birth, romeMidnight)).toBe(18);
    expect(isMinor(birth, romeMidnight)).toBe(false);
    expect(ageOn(birth, stillEighteenthUtc)).toBe(17);
    expect(isMinor(birth, stillEighteenthUtc)).toBe(true);
  });
});
