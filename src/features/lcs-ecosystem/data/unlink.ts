import { prisma } from "@/shared/lib/prisma";
import { isRfc4122Uuid } from "../domain/uuid";
import { bumpUserEcosystemVersion, enqueueUserEvent } from "./outbox";
import { findLeagueRecipient, upsertLeagueRecipient } from "./recipients";

export async function persistLeagueUnlink(input: {
  leagueAccountId: string;
  externalUserId: string;
}) {
  const now = new Date();
  const link = await prisma.leagueAccountLink.findFirst({
    where: {
      leagueAccountId: input.leagueAccountId,
      externalUserId: input.externalUserId,
    },
    orderBy: { createdAt: "desc" },
  });
  if (!link) return { unlinked: true as const, changed: false };
  if (link.status !== "LINKED") return { unlinked: true as const, changed: false };

  const bumped = await prisma.$transaction(async (tx) => {
    await tx.leagueAccountLink.update({
      where: { id: link.id },
      data: { status: "REVOKED", revokedAt: now },
    });
    const recipients = await tx.ecosystemRecipient.findMany({
      where: { service: "LEGA_CALCIO_STUDENTI", externalUserId: input.externalUserId, reason: "ACCOUNT_LINKED" },
    });
    for (const recipient of recipients) {
      const reason = recipient.unackedAt ? recipient.reason : "ROSTER_IMPORTED";
      await upsertLeagueRecipient(
        {
          externalUserId: recipient.externalUserId,
          editionId: recipient.editionId,
          category: recipient.category,
          registrationId: recipient.registrationId,
          reason: recipient.unackedAt ? recipient.reason : "ROSTER_IMPORTED",
          sourceVersion: recipient.sourceVersion,
          importedAt: recipient.importedAt,
          linkedAt: recipient.linkedAt,
          unackedAt: recipient.unackedAt,
          revokedAt: recipient.unackedAt ? now : null,
        },
        tx,
      );
      void reason;
    }
    return bumpUserEcosystemVersion(input.externalUserId, tx);
  });

  await enqueueUserEvent({
    externalUserId: input.externalUserId,
    type: "ACCOUNT_LINK_REVOKED",
    sourceVersion: bumped.ecosystemVersion,
    data: { linkStatus: "REVOKED" },
  });
  return { unlinked: true as const, changed: true };
}

export async function unlinkLeagueAccount(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leagueAccountId = typeof row.leagueAccountId === "string" ? row.leagueAccountId : "";
  const externalUserId = typeof row.externalUserId === "string" ? row.externalUserId : "";
  if (!isRfc4122Uuid(leagueAccountId) || !externalUserId) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }

  const linked = await prisma.leagueAccountLink.findFirst({
    where: { leagueAccountId, externalUserId, status: "LINKED" },
  });
  const anyPair = await prisma.leagueAccountLink.findFirst({
    where: { leagueAccountId, externalUserId },
  });
  if (!linked && anyPair) {
    return { ok: true as const, body: { unlinked: true } };
  }
  if (!linked && !anyPair) {
    const other = await prisma.leagueAccountLink.findFirst({
      where: { status: "LINKED", OR: [{ leagueAccountId }, { externalUserId }] },
    });
    if (other) return { ok: true as const, body: { unlinked: false } };
    return { ok: true as const, body: { unlinked: true } };
  }

  await persistLeagueUnlink({ leagueAccountId, externalUserId });
  return { ok: true as const, body: { unlinked: true } };
}

void findLeagueRecipient;
