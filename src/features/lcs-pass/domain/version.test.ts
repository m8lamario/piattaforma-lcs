import { describe, expect, it } from "vitest";
import { fingerprintOf } from "./fingerprint";
import { assignVersionIfChanged } from "./fingerprint";
import { isPassIssued, type QueuedSyncPayload } from "./types";

const payload = (name: string): QueuedSyncPayload => ({
  displayName: name,
  teamName: "A",
  schoolName: "S",
  editionLabel: "Cup",
  editionEndsAt: "2026-06-01T22:00:00.000Z",
  eligibility: "APPROVED",
  userLifecycle: "ACTIVE",
});

describe("versioni per chiave", () => {
  it("non crea una versione nuova se il fingerprint è uguale", () => {
    const fp = fingerprintOf({ desiredStatus: "ACTIVE", payload: payload("Marco R."), blockedReason: null });
    const next = assignVersionIfChanged({
      previousFingerprint: fp,
      previousVersion: 4,
      previousVersionedAt: new Date("2026-01-01T00:00:00.000Z"),
      previousPayload: payload("Marco R."),
      nextFingerprint: fp,
      nextPayload: payload("Marco R."),
      nextVersion: 99,
      now: new Date("2026-02-01T00:00:00.000Z"),
    });
    expect(next.bumped).toBe(false);
    expect(next.sourceVersion).toBe(4);
    expect(next.versionedAt.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("A → B → A produce tre versioni crescenti, non riusa quella di A", () => {
    const a = fingerprintOf({ desiredStatus: "ACTIVE", payload: payload("Marco R."), blockedReason: null });
    const b = fingerprintOf({ desiredStatus: "ACTIVE", payload: payload("Marco R."), blockedReason: null });
    const a2 = fingerprintOf({
      desiredStatus: "ACTIVE",
      payload: { ...payload("Marco R."), teamName: "B" },
      blockedReason: null,
    });
    const a3 = fingerprintOf({ desiredStatus: "ACTIVE", payload: payload("Marco R."), blockedReason: null });
    expect(a).toBe(b);
    expect(a2).not.toBe(a);
    expect(a3).toBe(a);
    const first = assignVersionIfChanged({
      previousFingerprint: "",
      previousVersion: 0,
      previousVersionedAt: new Date(0),
      previousPayload: null,
      nextFingerprint: a,
      nextPayload: payload("Marco R."),
      nextVersion: 1,
      now: new Date("2026-01-01T00:00:00.000Z"),
    });
    const second = assignVersionIfChanged({
      previousFingerprint: first.fingerprint,
      previousVersion: first.sourceVersion,
      previousVersionedAt: first.versionedAt,
      previousPayload: first.payload,
      nextFingerprint: a2,
      nextPayload: { ...payload("Marco R."), teamName: "B" },
      nextVersion: 2,
      now: new Date("2026-01-02T00:00:00.000Z"),
    });
    const third = assignVersionIfChanged({
      previousFingerprint: second.fingerprint,
      previousVersion: second.sourceVersion,
      previousVersionedAt: second.versionedAt,
      previousPayload: second.payload,
      nextFingerprint: a3,
      nextPayload: payload("Marco R."),
      nextVersion: 3,
      now: new Date("2026-01-03T00:00:00.000Z"),
    });
    expect([first.sourceVersion, second.sourceVersion, third.sourceVersion]).toEqual([1, 2, 3]);
  });

  it("una versione fuori ordine non deve essere applicata dal destinatario: applied:false non emette", () => {
    const olderIgnored = { applied: false as const };
    const issued = { passId: "p1", applied: true as const };
    expect(isPassIssued(olderIgnored)).toBe(false);
    expect(isPassIssued(issued)).toBe(true);
  });

  it("con freeze (anonimizzato) tiene i nomi precedenti ma nuova versione per ERASED", () => {
    const previous = payload("Marco R.");
    const frozenFp = fingerprintOf({ desiredStatus: "ERASED", payload: previous, blockedReason: null });
    const next = assignVersionIfChanged({
      previousFingerprint: fingerprintOf({ desiredStatus: "ACTIVE", payload: previous, blockedReason: null }),
      previousVersion: 2,
      previousVersionedAt: new Date("2026-01-01T00:00:00.000Z"),
      previousPayload: previous,
      nextFingerprint: frozenFp,
      nextPayload: previous,
      nextVersion: 3,
      now: new Date("2026-01-02T00:00:00.000Z"),
    });
    expect(next.payload?.displayName).toBe("Marco R.");
    expect(next.sourceVersion).toBe(3);
    expect(next.bumped).toBe(true);
  });
});
