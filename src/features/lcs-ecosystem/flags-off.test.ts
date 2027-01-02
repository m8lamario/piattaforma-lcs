import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  lcsEcosystemRetryEnabled,
  lcsLeagueEventsEnabled,
  lcsLeagueS2sReadEnabled,
  lcsLeagueS2sWriteEnabled,
  lcsLeonessaAccountLinkEnabled,
  lcsLeonessaEventsEnabled,
  lcsPublicProfileConsentEnabled,
} from "./config";
import { lcsPassOnDemandEnabled } from "@/features/lcs-pass/config";

function source(rel: string) {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("flag ecosistema spenti: flusso attuale invariato", () => {
  it("helper flag default spento", () => {
    const keys = [
      "LCS_LEAGUE_S2S_READ_ENABLED",
      "LCS_LEAGUE_S2S_WRITE_ENABLED",
      "LCS_LEAGUE_EVENTS_ENABLED",
      "LCS_ECOSYSTEM_RETRY_ENABLED",
      "LCS_PUBLIC_PROFILE_CONSENT_ENABLED",
      "LCS_PASS_ON_DEMAND_ENABLED",
      "LCS_LEONESSA_ACCOUNT_LINK_ENABLED",
      "LCS_LEONESSA_EVENTS_ENABLED",
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    try {
      expect(lcsLeagueS2sReadEnabled()).toBe(false);
      expect(lcsLeagueS2sWriteEnabled()).toBe(false);
      expect(lcsLeagueEventsEnabled()).toBe(false);
      expect(lcsEcosystemRetryEnabled()).toBe(false);
      expect(lcsPublicProfileConsentEnabled()).toBe(false);
      expect(lcsPassOnDemandEnabled()).toBe(false);
      expect(lcsLeonessaAccountLinkEnabled()).toBe(false);
      expect(lcsLeonessaEventsEnabled()).toBe(false);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("route Lega rispondono 503 LEAGUE_S2S_DISABLED se flag spenti", () => {
    const s2s = source("src/features/lcs-ecosystem/data/s2s.ts");
    expect(s2s).toContain('jsonError("LEAGUE_S2S_DISABLED", 503)');
    expect(s2s).toContain("lcsLeagueS2sReadEnabled");
    expect(s2s).toContain("lcsLeagueS2sWriteEnabled");
  });

  it("nessun POST eventi se LCS_LEAGUE_EVENTS_ENABLED spento", () => {
    expect(source("src/features/lcs-ecosystem/data/outbox.ts")).toContain("if (!lcsLeagueEventsEnabled()) return null");
    const dispatcher = source("src/features/lcs-ecosystem/data/dispatcher.ts");
    expect(dispatcher).toContain("lcsLeagueEventsEnabled()");
    expect(dispatcher).toContain("lcsLeagueOutboundConfigured()");
    expect(dispatcher).toContain('service: "LEGA_CALCIO_STUDENTI"');
    expect(dispatcher).toContain('service: "LEONESSA_APP"');
  });

  it("snapshot massivo resta su target ACTIVE e keepSnapshotQueued", () => {
    const inbound = source("src/features/lcs-pass/data/inbound.ts");
    expect(inbound).toContain('target.desiredStatus !== "ACTIVE"');
    expect(inbound).toContain("keepSnapshotQueued");
    expect(inbound).toContain("getOnDemandSnapshot");
  });

  it("admin /lcs-pass nasconde retry, on-demand e unlink se i flag nuovi sono spenti", () => {
    const page = source("src/app/(hub)/admin/lcs-pass/page.tsx");
    expect(page).toContain("showRetry");
    expect(page).toContain("lcsEcosystemRetryEnabled");
    expect(page).toContain("lcsLeagueEventsEnabled");
    expect(page).toContain("showUnlink");
    expect(page).toContain("lcsLeagueS2sWriteEnabled");
    expect(page).toContain("showLeonessaUnlink");
    expect(page).toContain("lcsLeonessaAccountLinkEnabled");
    expect(page).toContain("onDemand ? ` · ${it.lcsPassOnDemandOn}`");
    expect(page).not.toContain("lcsPassOnDemandOff");
  });

  it("CTA area attiva solo con lastSent ACTIVE se on-demand spento", () => {
    const area = source("src/features/lcs-pass/data/areaPass.ts");
    expect(area).toContain('target.lastSentStatus === "ACTIVE"');
    expect(area).toContain("lcsPassOnDemandEnabled()");
    expect(area).toContain('mode: "activate"');
  });

  it("cron pass-sync sospeso e job orario ecosystem-retry presente", () => {
    const vercel = JSON.parse(source("vercel.json")) as { crons: Array<{ path: string; schedule: string }> };
    expect(vercel.crons).toEqual(
      expect.arrayContaining([{ path: "/api/jobs/ecosystem-retry", schedule: "0 * * * *" }]),
    );
    expect(vercel.crons).not.toEqual(
      expect.arrayContaining([{ path: "/api/jobs/lcs-pass-sync", schedule: "*/15 * * * *" }]),
    );
    const retry = source("src/features/lcs-ecosystem/data/retry.ts");
    expect(retry).toContain("if (!lcsEcosystemRetryEnabled())");
    expect(retry).not.toContain("reconcilePassSync");
  });

  it(".env.example tiene i flag nuovi vuoti", () => {
    const env = source(".env.example");
    expect(env).toContain('LCS_PASS_ON_DEMAND_ENABLED=""');
    expect(env).toContain('LCS_LEAGUE_S2S_READ_ENABLED=""');
    expect(env).toContain('LCS_LEAGUE_S2S_WRITE_ENABLED=""');
    expect(env).toContain('LCS_LEAGUE_EVENTS_ENABLED=""');
    expect(env).toContain('LCS_ECOSYSTEM_RETRY_ENABLED=""');
    expect(env).toContain('LCS_PUBLIC_PROFILE_CONSENT_ENABLED=""');
    expect(env).toContain('LCS_LEAGUE_OTP_PEPPER=""');
    expect(env).toContain('LCS_LEONESSA_ACCOUNT_LINK_ENABLED=""');
    expect(env).toContain('LCS_LEONESSA_EVENTS_ENABLED=""');
    expect(env).toContain('LCS_LEONESSA_OUTBOUND_HMAC_SECRET=""');
    expect(env).toContain('LCS_LEONESSA_INBOUND_HMAC_SECRET=""');
    expect(env).toContain('LCS_LEONESSA_OTP_PEPPER=""');
  });
});
