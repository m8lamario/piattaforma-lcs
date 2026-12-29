import { prisma } from "@/shared/lib/prisma";
import { findLeagueRecipient, upsertLeagueRecipient } from "./recipients";

type AckMember = {
  externalUserId: string;
  registrationId: string;
  category: "PLAYER" | "STAFF";
  sourceVersion: number;
};

function parseMembers(raw: unknown): AckMember[] | null {
  if (!raw || typeof raw !== "object") return null;
  const members = (raw as { members?: unknown }).members;
  if (!Array.isArray(members) || members.length === 0 || members.length > 100) return null;
  const out: AckMember[] = [];
  for (const item of members) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    if (typeof row.externalUserId !== "string" || typeof row.registrationId !== "string") return null;
    if (row.category !== "PLAYER" && row.category !== "STAFF") return null;
    if (typeof row.sourceVersion !== "number" || !Number.isInteger(row.sourceVersion) || row.sourceVersion < 1) {
      return null;
    }
    out.push({
      externalUserId: row.externalUserId,
      registrationId: row.registrationId,
      category: row.category,
      sourceVersion: row.sourceVersion,
    });
  }
  return out;
}

export async function applyImportAck(body: unknown) {
  if (!body || typeof body !== "object") return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  const editionId = (body as { editionId?: unknown }).editionId;
  if (typeof editionId !== "string" || !editionId) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const members = parseMembers(body);
  if (!members) return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };

  const now = new Date();
  let accepted = 0;
  const rejected: Array<{ registrationId: string; applied: false; code: "NOT_ELIGIBLE" }> = [];

  for (const member of members) {
    const registration = await prisma.registration.findFirst({
      where: {
        id: member.registrationId,
        editionId,
        category: member.category,
        playerProfile: { userId: member.externalUserId },
      },
      select: {
        id: true,
        status: true,
        playerProfile: { select: { user: { select: { lifecycleStatus: true } } } },
      },
    });
    if (
      !registration ||
      registration.status !== "APPROVED" ||
      registration.playerProfile.user.lifecycleStatus !== "ACTIVE"
    ) {
      rejected.push({ registrationId: member.registrationId, applied: false, code: "NOT_ELIGIBLE" });
      continue;
    }
    const existing = await findLeagueRecipient({
      externalUserId: member.externalUserId,
      editionId,
      category: member.category,
    });
    if (existing && existing.registrationId !== member.registrationId) {
      rejected.push({ registrationId: member.registrationId, applied: false, code: "NOT_ELIGIBLE" });
      continue;
    }
    const linked = await prisma.leagueAccountLink.findFirst({
      where: { externalUserId: member.externalUserId, status: "LINKED" },
      select: { id: true },
    });
    await upsertLeagueRecipient({
      externalUserId: member.externalUserId,
      editionId,
      category: member.category,
      registrationId: member.registrationId,
      reason: linked ? "ACCOUNT_LINKED" : "ROSTER_IMPORTED",
      sourceVersion: member.sourceVersion,
      importedAt: now,
      linkedAt: linked ? existing?.linkedAt ?? now : existing?.linkedAt ?? null,
      unackedAt: null,
      revokedAt: null,
    });
    accepted += 1;
  }

  return {
    ok: true as const,
    body: { applied: true, accepted, rejected },
  };
}
