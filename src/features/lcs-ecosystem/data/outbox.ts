import type { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import {
  buildRegistrationEnvelope,
  buildUserEnvelope,
  editionIdempotencyKey,
  eventPriority,
  leonessaUserIdempotencyKey,
  nextOutboxAttemptAt,
  userIdempotencyKey,
  type EcosystemEventType,
  type RegistrationEventData,
  type RegistrationEventType,
  type UserEventType,
} from "../domain/events";
import { lcsLeagueEventsEnabled } from "../config";
import { isLeagueRecipientActive } from "./recipients";
import { loadRegistrationExportPayload } from "./payload";

type OutboxClient = Prisma.TransactionClient | typeof prisma;

export async function enqueueRegistrationEvent(input: {
  registrationId: string;
  type: RegistrationEventType;
  client?: OutboxClient;
}) {
  if (!lcsLeagueEventsEnabled()) return null;
  const client = input.client ?? prisma;
  const recipient = await client.ecosystemRecipient.findFirst({
    where: { service: "LEGA_CALCIO_STUDENTI", registrationId: input.registrationId },
  });
  if (!recipient || !isLeagueRecipientActive(recipient)) return null;
  const payload = await loadRegistrationExportPayload(input.registrationId);
  if (!payload) return null;
  const registration = await client.registration.findUnique({
    where: { id: input.registrationId },
    select: { ecosystemVersion: true },
  });
  if (!registration) return null;
  const sourceVersion = registration.ecosystemVersion;
  const idempotencyKey = editionIdempotencyKey({
    type: input.type,
    externalUserId: payload.externalUserId,
    editionId: payload.editionId,
    category: payload.category,
    sourceVersion,
  });
  const existing = await client.ecosystemOutbox.findUnique({ where: { idempotencyKey } });
  if (existing) return existing;
  const created = await client.ecosystemOutbox.create({
    data: {
      service: "LEGA_CALCIO_STUDENTI",
      type: input.type,
      externalUserId: payload.externalUserId,
      editionId: payload.editionId,
      category: payload.category,
      registrationId: input.registrationId,
      sourceVersion,
      idempotencyKey,
      payload: {},
      status: "PENDING",
      nextAttemptAt: new Date(),
    },
  });
  const envelope = buildRegistrationEnvelope({
    eventId: created.id,
    type: input.type,
    occurredAt: created.createdAt,
    externalUserId: payload.externalUserId,
    editionId: payload.editionId,
    registrationId: input.registrationId,
    category: payload.category,
    sourceVersion,
    data: payload.data,
  });
  return client.ecosystemOutbox.update({
    where: { id: created.id },
    data: { payload: envelope as Prisma.InputJsonValue },
  });
}

export async function enqueueUserEvent(input: {
  externalUserId: string;
  type: UserEventType;
  sourceVersion: number;
  data: Record<string, unknown>;
  client?: OutboxClient;
}) {
  if (!lcsLeagueEventsEnabled()) return null;
  const client = input.client ?? prisma;
  const idempotencyKey = userIdempotencyKey({
    type: input.type,
    externalUserId: input.externalUserId,
    sourceVersion: input.sourceVersion,
  });
  const existing = await client.ecosystemOutbox.findUnique({ where: { idempotencyKey } });
  if (existing) return existing;
  const created = await client.ecosystemOutbox.create({
    data: {
      service: "LEGA_CALCIO_STUDENTI",
      type: input.type,
      externalUserId: input.externalUserId,
      editionId: null,
      category: null,
      registrationId: null,
      sourceVersion: input.sourceVersion,
      idempotencyKey,
      payload: {},
      status: "PENDING",
      nextAttemptAt: new Date(),
    },
  });
  const envelope = buildUserEnvelope({
    eventId: created.id,
    type: input.type,
    occurredAt: created.createdAt,
    externalUserId: input.externalUserId,
    sourceVersion: input.sourceVersion,
    data: input.data,
  });
  return client.ecosystemOutbox.update({
    where: { id: created.id },
    data: { payload: envelope as Prisma.InputJsonValue },
  });
}

export type LeonessaOutboxEnvelope = {
  eventId: string;
  type: UserEventType;
  occurredAt: string;
  externalUserId: string;
  leonessaUserId: string;
  sourceVersion: number;
};

/** Accoda sempre (anche a flag spenti). L'invio dipende da LCS_LEONESSA_EVENTS_ENABLED. */
export async function enqueueLeonessaUserEvent(input: {
  externalUserId: string;
  leonessaUserId: string;
  type: UserEventType;
  sourceVersion: number;
  client?: OutboxClient;
}) {
  const client = input.client ?? prisma;
  const idempotencyKey = leonessaUserIdempotencyKey({
    type: input.type,
    externalUserId: input.externalUserId,
    leonessaUserId: input.leonessaUserId,
    sourceVersion: input.sourceVersion,
  });
  const existing = await client.ecosystemOutbox.findUnique({ where: { idempotencyKey } });
  if (existing) return existing;
  const created = await client.ecosystemOutbox.create({
    data: {
      service: "LEONESSA_APP",
      type: input.type,
      externalUserId: input.externalUserId,
      editionId: null,
      category: null,
      registrationId: null,
      sourceVersion: input.sourceVersion,
      idempotencyKey,
      payload: {},
      status: "PENDING",
      nextAttemptAt: new Date(),
    },
  });
  const envelope: LeonessaOutboxEnvelope = {
    eventId: created.id,
    type: input.type,
    occurredAt: created.createdAt.toISOString(),
    externalUserId: input.externalUserId,
    leonessaUserId: input.leonessaUserId,
    sourceVersion: input.sourceVersion,
  };
  return client.ecosystemOutbox.update({
    where: { id: created.id },
    data: { payload: envelope as Prisma.InputJsonValue },
  });
}

export async function bumpRegistrationEcosystemVersion(registrationId: string, client: OutboxClient = prisma) {
  return client.registration.update({
    where: { id: registrationId },
    data: { ecosystemVersion: { increment: 1 } },
    select: { ecosystemVersion: true },
  });
}

export async function bumpUserEcosystemVersion(userId: string, client: OutboxClient = prisma) {
  return client.user.update({
    where: { id: userId },
    data: { ecosystemVersion: { increment: 1 } },
    select: { ecosystemVersion: true },
  });
}

export function outboxRetryAt(attemptCount: number, now = new Date()) {
  return nextOutboxAttemptAt(attemptCount, now);
}

export function compareOutboxPriority(a: { type: string }, b: { type: string }) {
  return eventPriority(a.type) - eventPriority(b.type);
}

export type { EcosystemEventType, RegistrationEventData };
