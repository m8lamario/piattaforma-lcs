import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const routes = [
  "src/app/api/s2s/leonessa-app/account-links/match/route.ts",
  "src/app/api/s2s/leonessa-app/account-links/otp/request/route.ts",
  "src/app/api/s2s/leonessa-app/account-links/otp/verify/route.ts",
  "src/app/api/s2s/leonessa-app/account-links/status/route.ts",
  "src/app/api/s2s/leonessa-app/account-links/unlink/route.ts",
];

describe("route S2S Leonessa App", () => {
  it("esistono e usano withLeonessaRead/Write", () => {
    for (const rel of routes) {
      const source = readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(source, rel).toMatch(/withLeonessaRead|withLeonessaWrite/);
    }
  });
});
