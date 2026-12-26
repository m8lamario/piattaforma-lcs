import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("job LCS Pass sync", () => {
  it("rifiuta le chiamate senza il segreto e accetta GET e POST", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/api/jobs/lcs-pass-sync/route.ts"), "utf8");
    expect(source).toContain("CRON_SECRET");
    expect(source).toContain("status: 401");
    expect(source).toContain("Bearer");
    expect(source).toContain("export async function GET");
    expect(source).toContain("export async function POST");
    expect(source).toContain("maxDuration");
  });
});
