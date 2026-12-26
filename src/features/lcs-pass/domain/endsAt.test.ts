import { describe, expect, it } from "vitest";
import { formatRomeDateTime, romeDatetimeLocalToUtc, utcToRomeDatetimeLocal, validateEditionEndsAt } from "./endsAt";

describe("endsAt Europe/Rome", () => {
  it("converte ora solare (CET, UTC+1)", () => {
    const utc = romeDatetimeLocalToUtc("2026-01-15T12:00");
    expect(utc?.toISOString()).toBe("2026-01-15T11:00:00.000Z");
    expect(utcToRomeDatetimeLocal(utc!)).toBe("2026-01-15T12:00");
  });

  it("converte ora legale (CEST, UTC+2)", () => {
    const utc = romeDatetimeLocalToUtc("2026-07-15T12:00");
    expect(utc?.toISOString()).toBe("2026-07-15T10:00:00.000Z");
    expect(utcToRomeDatetimeLocal(utc!)).toBe("2026-07-15T12:00");
  });

  it("rifiuta un orario inesistente al cambio ora legale", () => {
    expect(romeDatetimeLocalToUtc("2026-03-29T02:30")).toBeNull();
  });

  it("formatta data/ora civile italiana", () => {
    expect(formatRomeDateTime(new Date("2027-03-26T14:12:00.000Z"))).toBe("26/03/2027, 15:12");
  });

  it("valida ordine rispetto a startsAt e chiusura iscrizioni", () => {
    const endsAt = new Date("2026-06-01T00:00:00.000Z");
    expect(
      validateEditionEndsAt({
        endsAt,
        startsAt: new Date("2026-06-02T00:00:00.000Z"),
        registrationClosesAt: null,
      }),
    ).toBeTruthy();
    expect(
      validateEditionEndsAt({
        endsAt,
        startsAt: new Date("2026-05-01T00:00:00.000Z"),
        registrationClosesAt: new Date("2026-06-02T00:00:00.000Z"),
      }),
    ).toBeTruthy();
    expect(
      validateEditionEndsAt({
        endsAt,
        startsAt: new Date("2026-05-01T00:00:00.000Z"),
        registrationClosesAt: new Date("2026-05-15T00:00:00.000Z"),
      }),
    ).toBeNull();
  });
});
