import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { leagueExportFilename } from "./csv";
import {
  buildLeagueKitSchools,
  leagueKitSheetName,
  leagueKitsToWorkbook,
  toLeagueKitRow,
  type LeagueKitSourceRow,
} from "./kit";

function source(overrides: Partial<LeagueKitSourceRow> = {}): LeagueKitSourceRow {
  return {
    category: "PLAYER",
    status: "APPROVED",
    firstName: "Anna",
    lastName: "Bianchi",
    teamName: "Alfa",
    schoolId: "school-a",
    schoolName: "Liceo Alfa",
    shirtSize: "M",
    jerseyNumber: "7",
    rosterRole: "Playmaker",
    ...overrides,
  };
}

describe("league kit export", () => {
  it("tiene i giocatori attivi e lascia vuote le celle non inserite", () => {
    expect(toLeagueKitRow(source({ shirtSize: null, jerseyNumber: "  ", rosterRole: null }))).toEqual({
      firstName: "Anna",
      lastName: "Bianchi",
      teamName: "Alfa",
      shirtSize: null,
      jerseyNumber: null,
      rosterRole: null,
    });
    expect(toLeagueKitRow(source({ shirtSize: "3XL" }))?.shirtSize).toBeNull();
  });

  it("esclude staff, ritirati e rimossi", () => {
    expect(toLeagueKitRow(source({ category: "STAFF" }))).toBeNull();
    expect(toLeagueKitRow(source({ status: "WITHDRAWN" }))).toBeNull();
    expect(toLeagueKitRow(source({ status: "REMOVED" }))).toBeNull();
  });

  it("raggruppa per scuola e include le scuole senza giocatori", () => {
    const schools = buildLeagueKitSchools(
      [
        source(),
        source({
          firstName: "Luca",
          lastName: "Verdi",
          schoolId: "school-b",
          schoolName: "Liceo Beta",
          teamName: "Beta",
          jerseyNumber: null,
          rosterRole: null,
        }),
        source({ category: "STAFF", firstName: "Marta", lastName: "Neri" }),
      ],
      [
        { schoolId: "school-b", schoolName: "Liceo Beta" },
        { schoolId: "school-a", schoolName: "Liceo Alfa" },
        { schoolId: "school-c", schoolName: "Istituto Vuoto" },
      ],
    );
    expect(schools.map((school) => school.schoolName)).toEqual(["Istituto Vuoto", "Liceo Alfa", "Liceo Beta"]);
    expect(schools[0]?.players).toEqual([]);
    expect(schools[1]?.players).toHaveLength(1);
    expect(schools[2]?.players[0]).toMatchObject({ firstName: "Luca", jerseyNumber: null });
  });

  it("accoda i nomi foglio lunghi o duplicati", () => {
    const used = new Set<string>();
    expect(leagueKitSheetName("Liceo Alfa", used)).toBe("Liceo Alfa");
    expect(leagueKitSheetName("Liceo Alfa", used)).toBe("Liceo Alfa (2)");
    expect(leagueKitSheetName("A".repeat(40), used)).toHaveLength(31);
  });

  it("scrive intestazioni e una riga senza campi sanitari o di contatto", async () => {
    const buffer = await leagueKitsToWorkbook(
      buildLeagueKitSchools([source()], [{ schoolId: "school-a", schoolName: "Liceo Alfa" }]),
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Liceo Alfa"]);
    const sheet = workbook.worksheets[0]!;
    const cells = (row: number) => [1, 2, 3, 4, 5, 6].map((col) => sheet.getCell(row, col).value);
    expect(cells(1)).toEqual(["Nome", "Cognome", "Squadra", "Taglia", "Numero maglia", "Ruolo"]);
    expect(cells(2)).toEqual(["Anna", "Bianchi", "Alfa", "M", "7", "Playmaker"]);
    const encoded = JSON.stringify(cells(2));
    expect(encoded).not.toContain("storageKey");
    expect(encoded).not.toContain("fiscalCode");
    expect(encoded).not.toContain("receiptUrl");
    expect(encoded).not.toContain("@");
  });

  it("usa l'estensione xlsx per le rose", () => {
    expect(leagueExportFilename("rose", { competitionName: "Leonessa Cup", editionName: "2026" })).toBe(
      "leonessa-cup-2026-rose.xlsx",
    );
  });
});
