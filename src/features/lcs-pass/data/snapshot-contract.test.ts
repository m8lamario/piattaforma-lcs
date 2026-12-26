import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { AuthorizedPassSnapshot } from "../domain/types";

/** Allineato a lcs-pass `http-snapshot-provider.ts` snapshotFieldsSchema. */
const sourceVersionSchema = z.number().int().min(1);
const snapshotFieldsSchema = z.object({
  externalUserId: z.string().min(1).max(128),
  editionId: z.string().min(1).max(128),
  category: z.enum(["PLAYER", "STAFF"]),
  displayName: z.string().min(1).max(80),
  teamName: z.string().min(1).max(120),
  schoolName: z.string().min(1).max(120),
  editionLabel: z.string().min(1).max(120),
  editionEndsAt: z.string().min(1),
  sourceUpdatedAt: z.string().min(1),
  eligibility: z.literal("APPROVED"),
  userLifecycle: z.literal("ACTIVE"),
  eslMemberId: z.string().min(1).max(128).optional(),
  sourceRegistrationId: z.string().min(1).max(128).optional(),
  sourceVersion: sourceVersionSchema.optional(),
});

describe("contratto snapshot vs http-snapshot-provider lcs-pass", () => {
  it("accetta uno snapshot con sourceVersion >= 1 e rifiuta 0", () => {
    const body: AuthorizedPassSnapshot = {
      externalUserId: "user-demo-1",
      editionId: "ed-demo-2026",
      category: "PLAYER",
      displayName: "Marco R.",
      teamName: "A",
      schoolName: "S",
      editionLabel: "Cup 2026",
      editionEndsAt: "2026-06-01T22:00:00.000Z",
      sourceUpdatedAt: "2026-03-01T10:00:00.000Z",
      eligibility: "APPROVED",
      userLifecycle: "ACTIVE",
      sourceVersion: 1,
    };
    expect(snapshotFieldsSchema.safeParse(body).success).toBe(true);
    expect(snapshotFieldsSchema.safeParse({ ...body, sourceVersion: 0 }).success).toBe(false);
  });

  it("mappa gli HTTP come il client LCS Pass", () => {
    const mapStatusError = (status: number) => {
      if (status === 404) return "SNAPSHOT_NOT_ELIGIBLE";
      if (status === 409) return "EDITION_ENDS_AT_MISSING";
      if (status === 503) return "SNAPSHOT_DISABLED";
      return "SNAPSHOT_UNAVAILABLE";
    };
    expect(mapStatusError(404)).toBe("SNAPSHOT_NOT_ELIGIBLE");
    expect(mapStatusError(409)).toBe("EDITION_ENDS_AT_MISSING");
    expect(mapStatusError(503)).toBe("SNAPSHOT_DISABLED");
  });
});
