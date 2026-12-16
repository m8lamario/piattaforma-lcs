import ExcelJS from "exceljs";
import { isValidShirtSize } from "@/features/players/domain/shirtSize";

export const LEAGUE_KIT_HEADERS = [
  "Nome",
  "Cognome",
  "Squadra",
  "Taglia",
  "Numero maglia",
  "Ruolo",
] as const;

export type LeagueKitSourceRow = {
  category: "PLAYER" | "STAFF";
  status: string;
  firstName: string;
  lastName: string;
  teamName: string;
  schoolId: string;
  schoolName: string;
  shirtSize: string | null;
  jerseyNumber: string | null;
  rosterRole: string | null;
};

export type LeagueKitRow = {
  firstName: string;
  lastName: string;
  teamName: string;
  shirtSize: string | null;
  jerseyNumber: string | null;
  rosterRole: string | null;
};

export type LeagueKitSchool = {
  schoolId: string;
  schoolName: string;
  players: LeagueKitRow[];
};

function compareIt(a: string, b: string) {
  return a.localeCompare(b, "it", { sensitivity: "base" });
}

export function leagueKitShirtSize(value: string | null | undefined) {
  return isValidShirtSize(value) ? value : null;
}

export function toLeagueKitRow(row: LeagueKitSourceRow): LeagueKitRow | null {
  if (row.category !== "PLAYER") return null;
  if (row.status === "WITHDRAWN" || row.status === "REMOVED") return null;
  return {
    firstName: row.firstName,
    lastName: row.lastName,
    teamName: row.teamName,
    shirtSize: leagueKitShirtSize(row.shirtSize),
    jerseyNumber: row.jerseyNumber?.trim() || null,
    rosterRole: row.rosterRole?.trim() || null,
  };
}

export function leagueKitSheetName(schoolName: string, used: Set<string>) {
  const cleaned = schoolName.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim() || "Scuola";
  let n = 1;
  while (n < 1000) {
    const suffix = n === 1 ? "" : ` (${n})`;
    const name = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    n += 1;
  }
  const fallback = `Scuola ${used.size + 1}`.slice(0, 31);
  used.add(fallback);
  return fallback;
}

export function buildLeagueKitSchools(
  rows: LeagueKitSourceRow[],
  schools: { schoolId: string; schoolName: string }[],
): LeagueKitSchool[] {
  const bySchool = new Map<string, LeagueKitSchool>();
  for (const school of schools) {
    bySchool.set(school.schoolId, { schoolId: school.schoolId, schoolName: school.schoolName, players: [] });
  }
  for (const row of rows) {
    const player = toLeagueKitRow(row);
    if (!player) continue;
    const current = bySchool.get(row.schoolId) ?? {
      schoolId: row.schoolId,
      schoolName: row.schoolName,
      players: [],
    };
    current.players.push(player);
    bySchool.set(row.schoolId, current);
  }
  return [...bySchool.values()]
    .map((school) => ({
      ...school,
      players: [...school.players].sort(
        (a, b) => compareIt(a.lastName, b.lastName) || compareIt(a.firstName, b.firstName) || compareIt(a.teamName, b.teamName),
      ),
    }))
    .sort((a, b) => compareIt(a.schoolName, b.schoolName));
}

export async function leagueKitsToWorkbook(schools: LeagueKitSchool[]) {
  const workbook = new ExcelJS.Workbook();
  const used = new Set<string>();
  const sheets = schools.length > 0 ? schools : [{ schoolId: "empty", schoolName: "Rose", players: [] }];
  for (const school of sheets) {
    const worksheet = workbook.addWorksheet(leagueKitSheetName(school.schoolName, used));
    worksheet.addRow([...LEAGUE_KIT_HEADERS]);
    worksheet.getRow(1).font = { bold: true };
    for (const player of school.players) {
      worksheet.addRow([
        player.firstName,
        player.lastName,
        player.teamName,
        player.shirtSize ?? "",
        player.jerseyNumber ?? "",
        player.rosterRole ?? "",
      ]);
    }
    worksheet.columns = LEAGUE_KIT_HEADERS.map(() => ({ width: 18 }));
  }
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  return Buffer.from(bytes);
}
