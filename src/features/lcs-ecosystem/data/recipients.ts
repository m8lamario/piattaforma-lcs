import type { EcosystemRecipientReason, Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";

export type RecipientClient = Prisma.TransactionClient | typeof prisma;

export function isLeagueRecipientActive(row: {
  revokedAt: Date | null;
  unackedAt: Date | null;
}) {
  return row.revokedAt == null && row.unackedAt == null;
}

export async function findLeagueRecipient(
  input: { externalUserId: string; editionId: string; category: "PLAYER" | "STAFF" },
  client: RecipientClient = prisma,
) {
  return client.ecosystemRecipient.findUnique({
    where: {
      service_externalUserId_editionId_category: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: input.externalUserId,
        editionId: input.editionId,
        category: input.category,
      },
    },
  });
}

export async function upsertLeagueRecipient(input: {
  externalUserId: string;
  editionId: string;
  category: "PLAYER" | "STAFF";
  registrationId: string;
  reason: EcosystemRecipientReason;
  sourceVersion: number;
  importedAt?: Date | null;
  linkedAt?: Date | null;
  unackedAt?: Date | null;
  revokedAt?: Date | null;
}, client: RecipientClient = prisma) {
  const existing = await findLeagueRecipient(input, client);
  const sourceVersion = Math.max(existing?.sourceVersion ?? 0, input.sourceVersion);
  return client.ecosystemRecipient.upsert({
    where: {
      service_externalUserId_editionId_category: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: input.externalUserId,
        editionId: input.editionId,
        category: input.category,
      },
    },
    create: {
      service: "LEGA_CALCIO_STUDENTI",
      externalUserId: input.externalUserId,
      editionId: input.editionId,
      category: input.category,
      registrationId: input.registrationId,
      reason: input.reason,
      sourceVersion,
      importedAt: input.importedAt ?? null,
      linkedAt: input.linkedAt ?? null,
      unackedAt: input.unackedAt ?? null,
      revokedAt: input.revokedAt ?? null,
    },
    update: {
      registrationId: input.registrationId,
      reason: input.reason,
      sourceVersion,
      ...(input.importedAt !== undefined ? { importedAt: input.importedAt } : {}),
      ...(input.linkedAt !== undefined ? { linkedAt: input.linkedAt } : {}),
      ...(input.unackedAt !== undefined ? { unackedAt: input.unackedAt } : {}),
      ...(input.revokedAt !== undefined ? { revokedAt: input.revokedAt } : {}),
    },
  });
}

export async function listActiveLeagueRecipientsForRegistration(registrationId: string, client: RecipientClient = prisma) {
  return client.ecosystemRecipient.findMany({
    where: {
      service: "LEGA_CALCIO_STUDENTI",
      registrationId,
      revokedAt: null,
      unackedAt: null,
    },
  });
}

export async function listLeagueRecipientsForUser(externalUserId: string, client: RecipientClient = prisma) {
  return client.ecosystemRecipient.findMany({
    where: { service: "LEGA_CALCIO_STUDENTI", externalUserId },
  });
}
