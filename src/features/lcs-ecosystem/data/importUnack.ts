import { prisma } from "@/shared/lib/prisma";
import { findLeagueRecipient } from "./recipients";

type UnackMember = {
  externalUserId: string;
  registrationId: string;
  category: "PLAYER" | "STAFF";
};

function parseMembers(raw: unknown): UnackMember[] | null {
  if (!raw || typeof raw !== "object") return null;
  const members = (raw as { members?: unknown }).members;
  if (!Array.isArray(members) || members.length === 0 || members.length > 100) return null;
  const out: UnackMember[] = [];
  for (const item of members) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    if (typeof row.externalUserId !== "string" || typeof row.registrationId !== "string") return null;
    if (row.category !== "PLAYER" && row.category !== "STAFF") return null;
    out.push({
      externalUserId: row.externalUserId,
      registrationId: row.registrationId,
      category: row.category,
    });
  }
  return out;
}

export async function applyImportUnack(body: unknown) {
  if (!body || typeof body !== "object") return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  const editionId = (body as { editionId?: unknown }).editionId;
  if (typeof editionId !== "string" || !editionId) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const members = parseMembers(body);
  if (!members) return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };

  const now = new Date();
  let accepted = 0;
  const rejected: Array<{ registrationId: string; applied: false; code: string }> = [];

  for (const member of members) {
    const recipient = await findLeagueRecipient({
      externalUserId: member.externalUserId,
      editionId,
      category: member.category,
    });
    if (recipient && recipient.registrationId !== member.registrationId) {
      rejected.push({ registrationId: member.registrationId, applied: false, code: "NOT_ELIGIBLE" });
      continue;
    }
    if (!recipient || recipient.unackedAt) {
      accepted += 1;
      continue;
    }
    const linked = await prisma.leagueAccountLink.findFirst({
      where: { externalUserId: member.externalUserId, status: "LINKED" },
      select: { id: true },
    });
    await prisma.ecosystemRecipient.update({
      where: { id: recipient.id },
      data: linked
        ? { unackedAt: now }
        : { unackedAt: now, revokedAt: now },
    });
    accepted += 1;
  }

  return {
    ok: true as const,
    body: { applied: true, accepted, rejected },
  };
}
