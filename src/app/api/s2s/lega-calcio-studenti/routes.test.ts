import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const routes = [
  "src/app/api/s2s/lega-calcio-studenti/editions/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/editions/[editionId]/teams/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/roster/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/roster/import-ack/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/roster/import-unack/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/account-links/match/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/account-links/otp/request/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/account-links/otp/verify/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/account-links/status/route.ts",
  "src/app/api/s2s/lega-calcio-studenti/account-links/unlink/route.ts",
];

describe("route S2S Lega", () => {
  it("esistono e usano withLeagueRead/Write", () => {
    for (const rel of routes) {
      const source = readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(source, rel).toMatch(/withLeagueRead|withLeagueWrite/);
    }
  });
});
