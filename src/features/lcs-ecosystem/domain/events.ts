import { retryBackoffMs } from "@/features/lcs-pass/domain/sendPlan";
import { assertExportAllowlist } from "./exportAllowlist";
import type { LeagueConsentFlags } from "./consentFlags";

export const REGISTRATION_EVENT_TYPES = [
  "ROSTER_UPSERT",
  "REGISTRATION_SUSPENDED",
  "REGISTRATION_REVOKED",
  "CONSENT_UPDATED",
  "MAJORITY_REVIEW_PENDING",
  "MAJORITY_REVIEW_COMPLETED",
] as const;

export const USER_EVENT_TYPES = ["ACCOUNT_ERASED", "ACCOUNT_LINK_REVOKED"] as const;

export type RegistrationEventType = (typeof REGISTRATION_EVENT_TYPES)[number];
export type UserEventType = (typeof USER_EVENT_TYPES)[number];
export type EcosystemEventType = RegistrationEventType | UserEventType;

export type RegistrationEventData = {
  displayName: string;
  firstName: string;
  lastName: string | null;
  teamId: string | null;
  teamName: string;
  schoolName: string;
  jerseyNumber: string | null;
  rosterRole: string | null;
  eligibility: string;
  registrationStatus: string;
  userLifecycle: string;
  consents: LeagueConsentFlags;
};

export type EcosystemEventEnvelope = {
  eventId: string;
  type: EcosystemEventType;
  occurredAt: string;
  externalUserId: string;
  editionId: string | null;
  registrationId: string | null;
  category: "PLAYER" | "STAFF" | null;
  sourceVersion: number;
  data: Record<string, unknown>;
};

export function isUserLevelEvent(type: string): type is UserEventType {
  return (USER_EVENT_TYPES as readonly string[]).includes(type);
}

export function editionIdempotencyKey(input: {
  type: string;
  externalUserId: string;
  editionId: string;
  category: string;
  sourceVersion: number;
}) {
  return `plt:lega:${input.type}:${input.externalUserId}:${input.editionId}:${input.category}:${input.sourceVersion}`;
}

export function userIdempotencyKey(input: { type: string; externalUserId: string; sourceVersion: number }) {
  return `plt:lega:${input.type}:${input.externalUserId}:${input.sourceVersion}`;
}

export function leonessaUserIdempotencyKey(input: {
  type: string;
  externalUserId: string;
  leonessaUserId: string;
  sourceVersion: number;
}) {
  return `plt:leonessa:${input.type}:${input.externalUserId}:${input.leonessaUserId}:${input.sourceVersion}`;
}

export function eventPriority(type: string) {
  switch (type) {
    case "ACCOUNT_ERASED":
      return 0;
    case "ACCOUNT_LINK_REVOKED":
      return 1;
    case "REGISTRATION_REVOKED":
      return 2;
    case "REGISTRATION_SUSPENDED":
      return 3;
    case "CONSENT_UPDATED":
    case "MAJORITY_REVIEW_PENDING":
    case "MAJORITY_REVIEW_COMPLETED":
      return 4;
    case "ROSTER_UPSERT":
      return 5;
    default:
      return 9;
  }
}

export function buildRegistrationEnvelope(input: {
  eventId: string;
  type: RegistrationEventType;
  occurredAt: Date;
  externalUserId: string;
  editionId: string;
  registrationId: string;
  category: "PLAYER" | "STAFF";
  sourceVersion: number;
  data: RegistrationEventData;
}): EcosystemEventEnvelope {
  const envelope: EcosystemEventEnvelope = {
    eventId: input.eventId,
    type: input.type,
    occurredAt: input.occurredAt.toISOString(),
    externalUserId: input.externalUserId,
    editionId: input.editionId,
    registrationId: input.registrationId,
    category: input.category,
    sourceVersion: input.sourceVersion,
    data: input.data,
  };
  assertExportAllowlist(envelope);
  return envelope;
}

export function buildUserEnvelope(input: {
  eventId: string;
  type: UserEventType;
  occurredAt: Date;
  externalUserId: string;
  sourceVersion: number;
  data: Record<string, unknown>;
}): EcosystemEventEnvelope {
  const envelope: EcosystemEventEnvelope = {
    eventId: input.eventId,
    type: input.type,
    occurredAt: input.occurredAt.toISOString(),
    externalUserId: input.externalUserId,
    editionId: null,
    registrationId: null,
    category: null,
    sourceVersion: input.sourceVersion,
    data: input.data,
  };
  assertExportAllowlist(envelope);
  return envelope;
}

export function nextOutboxAttemptAt(attemptCount: number, now = new Date()) {
  return new Date(now.getTime() + retryBackoffMs(attemptCount));
}

export function registrationEventTypeForStatus(status: string): RegistrationEventType {
  if (status === "WITHDRAWN" || status === "REMOVED") return "REGISTRATION_REVOKED";
  if (status === "APPROVED") return "ROSTER_UPSERT";
  return "REGISTRATION_SUSPENDED";
}
