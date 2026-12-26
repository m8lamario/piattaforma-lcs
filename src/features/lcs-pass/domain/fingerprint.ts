import { createHash } from "node:crypto";
import type { PassDesiredStatus, QueuedSyncPayload } from "./types";

export function fingerprintOf(input: {
  desiredStatus: PassDesiredStatus;
  payload: QueuedSyncPayload | null;
  blockedReason: string | null;
}): string {
  const payload = input.payload;
  const material = [
    input.desiredStatus,
    input.blockedReason ?? "",
    payload?.displayName ?? "",
    payload?.teamName ?? "",
    payload?.schoolName ?? "",
    payload?.editionLabel ?? "",
    payload?.editionEndsAt ?? "",
    payload?.sourceRegistrationId ?? "",
    payload?.eslMemberId ?? "",
  ].join("\n");
  return createHash("sha256").update(material).digest("hex");
}

export function assignVersionIfChanged(input: {
  previousFingerprint: string;
  previousVersion: number;
  previousVersionedAt: Date;
  previousPayload: QueuedSyncPayload | null;
  nextFingerprint: string;
  nextPayload: QueuedSyncPayload | null;
  nextVersion: number;
  now: Date;
}): {
  fingerprint: string;
  sourceVersion: number;
  versionedAt: Date;
  payload: QueuedSyncPayload | null;
  bumped: boolean;
} {
  if (input.previousVersion > 0 && input.nextFingerprint === input.previousFingerprint) {
    return {
      fingerprint: input.previousFingerprint,
      sourceVersion: input.previousVersion,
      versionedAt: input.previousVersionedAt,
      payload: input.previousPayload,
      bumped: false,
    };
  }
  return {
    fingerprint: input.nextFingerprint,
    sourceVersion: input.nextVersion,
    versionedAt: input.now,
    payload: input.nextPayload,
    bumped: true,
  };
}
