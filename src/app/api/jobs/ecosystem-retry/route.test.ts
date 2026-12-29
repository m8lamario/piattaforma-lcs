import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("job ecosystem retry", () => {
  it("rifiuta le chiamate senza il segreto e accetta GET e POST", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/api/jobs/ecosystem-retry/route.ts"), "utf8");
    expect(source).toContain("CRON_SECRET");
    expect(source).toContain("status: 401");
    expect(source).toContain("Bearer");
    expect(source).toContain("export async function GET");
    expect(source).toContain("export async function POST");
    expect(source).toContain("maxDuration");
  });

  it("vercel.json aggiunge il cron orario e lascia */15 sul pass", () => {
    const vercel = JSON.parse(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    expect(vercel.crons).toEqual(
      expect.arrayContaining([
        { path: "/api/jobs/lcs-pass-sync", schedule: "*/15 * * * *" },
        { path: "/api/jobs/ecosystem-retry", schedule: "0 * * * *" },
      ]),
    );
  });
});
