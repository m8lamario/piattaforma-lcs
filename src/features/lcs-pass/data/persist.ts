import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import type { PassDesiredStatus } from "../domain/types";

export async function persistIfOwnerAndVersion(input: {
  id: string;
  owner: string;
  sentVersion: number;
  data: Prisma.PassSyncTargetUpdateManyMutationInput;
}): Promise<boolean> {
  const result = await prisma.passSyncTarget.updateMany({
    where: { id: input.id, leaseOwner: input.owner, sourceVersion: input.sentVersion },
    data: input.data,
  });
  return result.count > 0;
}

export async function persistSentFactsIfOwner(input: {
  id: string;
  owner: string;
  data: Prisma.PassSyncTargetUpdateManyMutationInput;
}): Promise<boolean> {
  const result = await prisma.passSyncTarget.updateMany({
    where: { id: input.id, leaseOwner: input.owner },
    data: input.data,
  });
  return result.count > 0;
}

/** Successo allineato: spegne dirty solo se owner e versione sono ancora quelli inviati. */
export async function persistAlignedSuccess(input: {
  id: string;
  owner: string;
  sentVersion: number;
  now: Date;
  lastSentStatus: PassDesiredStatus;
  lastSentFingerprint: string;
  lastSentPassId: string | null;
  lastSyncN: number;
  lastStatusN: number;
  lastEraseN: number;
  clearPayload?: boolean;
}): Promise<"aligned" | "changed"> {
  const aligned: Prisma.PassSyncTargetUpdateManyMutationInput = {
    lastSentStatus: input.lastSentStatus,
    lastSentFingerprint: input.lastSentFingerprint,
    fingerprint: input.lastSentFingerprint,
    lastSentVersion: input.sentVersion,
    lastSentPassId: input.lastSentPassId,
    lastSentAt: input.now,
    lastErrorCode: null,
    blockedReason: null,
    lastSyncN: input.lastSyncN,
    lastStatusN: input.lastStatusN,
    lastEraseN: input.lastEraseN,
    attemptCount: 0,
    dirtyAt: null,
    nextAttemptAt: null,
    explicitEvent: false,
    leaseUntil: null,
    leaseOwner: null,
    ...(input.clearPayload ? { queuedPayload: Prisma.DbNull } : {}),
  };
  if (await persistIfOwnerAndVersion({ id: input.id, owner: input.owner, sentVersion: input.sentVersion, data: aligned })) {
    return "aligned";
  }
  await persistSentFactsIfOwner({
    id: input.id,
    owner: input.owner,
    data: {
      lastSentStatus: input.lastSentStatus,
      lastSentPassId: input.lastSentPassId,
      lastSentAt: input.now,
      lastSyncN: input.lastSyncN,
      lastStatusN: input.lastStatusN,
      lastEraseN: input.lastEraseN,
      ...(input.clearPayload ? { queuedPayload: Prisma.DbNull } : {}),
      leaseUntil: null,
      leaseOwner: null,
    },
  });
  return "changed";
}
