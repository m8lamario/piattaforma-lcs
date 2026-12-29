import { describe, expect, it } from "vitest";
import { leagueConsentFlags, leagueExportLastName } from "./consentFlags";

const adultBirth = new Date("1990-01-15T00:00:00.000Z");
const minorBirth = new Date("2012-06-01T00:00:00.000Z");

describe("flag consenso export Lega", () => {
  it("flag spento: publicProfileAllowed e statsAllowed restano false anche con G9/M7", () => {
    const adult = leagueConsentFlags({
      birthDate: adultBirth,
      choices: [
        { code: "M7", accepted: true, createdAt: 1 },
        { code: "M12", accepted: true, createdAt: 1 },
        { code: "M13", accepted: true, createdAt: 1 },
      ],
      enrollmentAuthorized: false,
      publicProfileEnabled: false,
    });
    expect(adult.publicProfileAllowed).toBe(false);
    expect(adult.statsAllowed).toBe(false);
    expect(adult.channelsAllowed).toBe(true);
    expect(adult.fullSurnameAllowed).toBe(true);

    const minor = leagueConsentFlags({
      birthDate: minorBirth,
      choices: [
        { code: "G1", accepted: true, createdAt: 1 },
        { code: "G3", accepted: true, value: "SOLE", createdAt: 1 },
        { code: "G5", accepted: true, createdAt: 1 },
        { code: "G9", accepted: true, createdAt: 1 },
        { code: "G14", accepted: true, createdAt: 1 },
        { code: "G15", accepted: true, createdAt: 1 },
        { code: "G16", accepted: true, createdAt: 1 },
      ],
      enrollmentAuthorized: true,
      publicProfileEnabled: false,
    });
    expect(minor.publicProfileAllowed).toBe(false);
    expect(minor.statsAllowed).toBe(false);
    expect(minor.fullSurnameAllowed).toBe(true);
  });

  it("flag acceso: M12/M13 e G15/G16 guidano i flag", () => {
    const adult = leagueConsentFlags({
      birthDate: adultBirth,
      choices: [
        { code: "M12", accepted: true, createdAt: 1 },
        { code: "M13", accepted: true, createdAt: 1 },
      ],
      enrollmentAuthorized: false,
      publicProfileEnabled: true,
    });
    expect(adult.publicProfileAllowed).toBe(true);
    expect(adult.statsAllowed).toBe(true);
  });

  it("lastName segue solo fullSurnameAllowed, non publicProfileAllowed", () => {
    expect(leagueExportLastName({ lastName: "Rossi", fullSurnameAllowed: true })).toBe("Rossi");
    expect(leagueExportLastName({ lastName: "Rossi", fullSurnameAllowed: false })).toBeNull();
    expect(
      leagueExportLastName({ lastName: "Rossi", fullSurnameAllowed: true, registrationStatus: "WITHDRAWN" }),
    ).toBeNull();
    expect(
      leagueExportLastName({ lastName: "Rossi", fullSurnameAllowed: true, registrationStatus: "REMOVED" }),
    ).toBeNull();
  });
});
