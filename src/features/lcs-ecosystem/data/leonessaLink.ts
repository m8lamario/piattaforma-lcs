import { Prisma } from "@generated/client";
import { after } from "next/server";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import { normalizeAccountEmail } from "@/features/auth/domain/verify";
import { buildDisplayName } from "@/features/lcs-pass/domain/displayName";
import { editionLabelOf } from "@/features/lcs-pass/data/project";
import {
  lcsPassOnDemandEnabled,
  lcsPassS2sReadEnabled,
  lcsPassSyncEnabled,
} from "@/features/lcs-pass/config";
import { outboundReady } from "@/features/lcs-pass/data/client";
import {
  LCS_LEONESSA_MATCH_EMAIL_HASH_PER_HOUR,
  LCS_LEONESSA_MATCH_PER_ACCOUNT_PER_HOUR,
  LCS_LEONESSA_STATUS_PER_MIN,
} from "../config";
import { isRfc4122Uuid } from "../domain/uuid";
import { hashEmailForLimit } from "./accountLink";
import { bumpUserEcosystemVersion, enqueueLeonessaUserEvent } from "./outbox";
import { runLeonessaFlush } from "./dispatcher";

export type LeonessaRegistrationView = {
  editionId: string;
  editionLabel: string;
  category: "PLAYER" | "STAFF";
  registrationStatus: string;
  passAvailable: boolean;
};

export function scheduleLeonessaFlush() {
  try {
    after(() => {
      void runLeonessaFlush();
    });
  } catch {
    void runLeonessaFlush();
  }
}

function passAvailableOf(input: {
  edition: { passSyncStartedAt: Date | null; endsAt: Date | null };
  registrationStatus: string;
  lifecycleStatus: string;
  firstName: string;
  lastName: string;
  now: Date;
}) {
  return (
    lcsPassOnDemandEnabled() &&
    lcsPassSyncEnabled() &&
    outboundReady() &&
    lcsPassS2sReadEnabled() &&
    Boolean(input.edition.passSyncStartedAt) &&
    Boolean(input.edition.endsAt && input.edition.endsAt.getTime() > input.now.getTime()) &&
    input.registrationStatus === "APPROVED" &&
    input.lifecycleStatus === "ACTIVE" &&
    Boolean(buildDisplayName(input.firstName, input.lastName))
  );
}

const activeEditionFilter = (now: Date) => ({
  isActive: true,
  OR: [{ endsAt: null }, { endsAt: { gt: now } }],
});

export async function listLeonessaRegistrations(input: {
  userId: string;
  approvedOnly: boolean;
  now?: Date;
}): Promise<LeonessaRegistrationView[]> {
  const now = input.now ?? new Date();
  const [user, rows, blockedTargets] = await Promise.all([
    prisma.user.findUnique({
      where: { id: input.userId },
      select: { lifecycleStatus: true },
    }),
    prisma.registration.findMany({
      where: {
        playerProfile: { userId: input.userId },
        ...(input.approvedOnly ? { status: "APPROVED" } : {}),
        edition: activeEditionFilter(now),
      },
      select: {
        status: true,
        category: true,
        editionId: true,
        edition: {
          select: { name: true, year: true, endsAt: true, passSyncStartedAt: true },
        },
        playerProfile: { select: { firstName: true, lastName: true } },
      },
      orderBy: { id: "asc" },
    }),
    prisma.passSyncTarget.findMany({
      where: { externalUserId: input.userId, blockedReason: { not: null } },
      select: { editionId: true, category: true },
    }),
  ]);
  const blockedKeys = new Set(blockedTargets.map((row) => `${row.editionId}:${row.category}`));
  return rows.map((row) => ({
    editionId: row.editionId,
    editionLabel: editionLabelOf(row.edition.name, row.edition.year),
    category: row.category,
    registrationStatus: row.status,
    passAvailable:
      passAvailableOf({
        edition: row.edition,
        registrationStatus: row.status,
        lifecycleStatus: user?.lifecycleStatus ?? "DELETED",
        firstName: row.playerProfile.firstName,
        lastName: row.playerProfile.lastName,
        now,
      }) && !blockedKeys.has(`${row.editionId}:${row.category}`),
  }));
}

export async function loadLeonessaEligibleUser(email: string) {
  const normalized = normalizeAccountEmail(email);
  if (!normalized) return null;
  const user = await prisma.user.findFirst({
    where: { email: normalized, emailVerified: { not: null }, lifecycleStatus: "ACTIVE" },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      lifecycleStatus: true,
    },
  });
  if (!user) return null;
  const now = new Date();
  const approved = await prisma.registration.findFirst({
    where: {
      playerProfile: { userId: user.id },
      status: "APPROVED",
      edition: activeEditionFilter(now),
    },
    select: { id: true },
  });
  if (!approved) return null;
  return user;
}

async function linkedConflict(input: { leonessaUserId: string; externalUserId: string }) {
  return prisma.leonessaAccountLink.findFirst({
    where: {
      status: "LINKED",
      OR: [{ leonessaUserId: input.leonessaUserId }, { externalUserId: input.externalUserId }],
    },
  });
}

export async function matchLeonessaAccount(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leonessaUserId = typeof row.leonessaUserId === "string" ? row.leonessaUserId : "";
  if (!isRfc4122Uuid(leonessaUserId)) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const emailRaw = typeof row.email === "string" ? row.email : "";
  const email = normalizeAccountEmail(emailRaw);

  try {
    const accountOk = await consumeRateLimitStrict(
      `s2s:leonessa:match:account:${leonessaUserId}`,
      LCS_LEONESSA_MATCH_PER_ACCOUNT_PER_HOUR,
      60 * 60 * 1000,
    );
    const emailOk = email
      ? await consumeRateLimitStrict(
          `s2s:leonessa:match:email:${hashEmailForLimit(email)}`,
          LCS_LEONESSA_MATCH_EMAIL_HASH_PER_HOUR,
          60 * 60 * 1000,
        )
      : true;
    if (!accountOk || !emailOk) {
      return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter: 3600 };
    }
  } catch {
    return { ok: false as const, status: 503, code: "LEONESSA_S2S_UNAVAILABLE" as const };
  }

  if (row.emailVerified !== true || !email) {
    return { ok: true as const, body: { result: "not_matched" as const } };
  }

  const user = await loadLeonessaEligibleUser(email);
  if (!user) return { ok: true as const, body: { result: "not_matched" as const } };

  const existingSame = await prisma.leonessaAccountLink.findFirst({
    where: { externalUserId: user.id, leonessaUserId, status: "LINKED" },
  });
  if (existingSame) {
    const registrations = await listLeonessaRegistrations({ userId: user.id, approvedOnly: true });
    return {
      ok: true as const,
      body: { result: "linked" as const, externalUserId: user.id, registrations },
    };
  }

  const revoked = await prisma.leonessaAccountLink.findFirst({
    where: {
      status: "REVOKED",
      OR: [{ leonessaUserId }, { leonessaUserId, externalUserId: user.id }],
    },
  });
  if (revoked) return { ok: true as const, body: { result: "not_matched" as const } };

  const conflict = await linkedConflict({ leonessaUserId, externalUserId: user.id });
  if (conflict) return { ok: true as const, body: { result: "not_matched" as const } };

  try {
    await prisma.leonessaAccountLink.create({
      data: {
        externalUserId: user.id,
        leonessaUserId,
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: true as const, body: { result: "not_matched" as const } };
    }
    throw error;
  }

  const registrations = await listLeonessaRegistrations({ userId: user.id, approvedOnly: true });
  return {
    ok: true as const,
    body: { result: "linked" as const, externalUserId: user.id, registrations },
  };
}

export async function leonessaLinkStatus(input: { leonessaUserId: string | null }) {
  if (!input.leonessaUserId || !isRfc4122Uuid(input.leonessaUserId)) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  try {
    const allowed = await consumeRateLimitStrict(
      `s2s:leonessa:status:account:${input.leonessaUserId}`,
      LCS_LEONESSA_STATUS_PER_MIN,
      60_000,
    );
    if (!allowed) return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter: 60 };
  } catch {
    return { ok: false as const, status: 503, code: "LEONESSA_S2S_UNAVAILABLE" as const };
  }

  const linked = await prisma.leonessaAccountLink.findFirst({
    where: { leonessaUserId: input.leonessaUserId, status: "LINKED" },
  });
  if (linked) {
    const registrations = await listLeonessaRegistrations({ userId: linked.externalUserId, approvedOnly: false });
    return {
      ok: true as const,
      body: { status: "LINKED" as const, externalUserId: linked.externalUserId, registrations },
    };
  }
  const revoked = await prisma.leonessaAccountLink.findFirst({
    where: { leonessaUserId: input.leonessaUserId, status: "REVOKED" },
    select: { id: true },
  });
  if (revoked) return { ok: true as const, body: { status: "REVOKED" as const } };
  return { ok: true as const, body: { status: "NOT_LINKED" as const } };
}

export async function persistLeonessaUnlink(input: {
  leonessaUserId: string;
  revokedBy: "LEONESSA_S2S" | "ADMIN";
}) {
  const now = new Date();
  const link = await prisma.leonessaAccountLink.findFirst({
    where: { leonessaUserId: input.leonessaUserId, status: "LINKED" },
  });
  if (!link) return { unlinked: true as const, changed: false, externalUserId: undefined as string | undefined };

  const bumped = await prisma.$transaction(async (tx) => {
    await tx.leonessaAccountLink.update({
      where: { id: link.id },
      data: { status: "REVOKED", revokedAt: now, revokedBy: input.revokedBy },
    });
    return bumpUserEcosystemVersion(link.externalUserId, tx);
  });

  await enqueueLeonessaUserEvent({
    externalUserId: link.externalUserId,
    leonessaUserId: input.leonessaUserId,
    type: "ACCOUNT_LINK_REVOKED",
    sourceVersion: bumped.ecosystemVersion,
  });
  return { unlinked: true as const, changed: true, externalUserId: link.externalUserId };
}

export async function unlinkLeonessaAccount(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leonessaUserId = typeof row.leonessaUserId === "string" ? row.leonessaUserId : "";
  if (!isRfc4122Uuid(leonessaUserId)) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const result = await persistLeonessaUnlink({ leonessaUserId, revokedBy: "LEONESSA_S2S" });
  if (result.changed) scheduleLeonessaFlush();
  return { ok: true as const, body: { unlinked: true } };
}

export { linkedConflict };
