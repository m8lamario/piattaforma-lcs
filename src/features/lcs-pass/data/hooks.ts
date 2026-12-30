import { after } from "next/server";
import { logger } from "@/shared/lib/logger";
import { prisma } from "@/shared/lib/prisma";
import type { PassCanonicalKey, PassCategory } from "../domain/types";
import { applyRegistrationId } from "./project";
import { markEditionTargetsDirty, markKeysRevoked, markSchoolTargetsDirty, markTeamTargetsDirty, markUserErased } from "./targets";
import { runPassSyncAfterFlush } from "./worker";
import { runLeagueFlush } from "@/features/lcs-ecosystem/data/dispatcher";

function scheduleFlush() {
  try {
    after(() => {
      void runPassSyncAfterFlush();
      void runLeagueFlush();
    });
  } catch {
    // fuori da un request Next: il cron copre il retry
  }
}

async function safe(label: string, work: () => Promise<void>) {
  try {
    await work();
    scheduleFlush();
  } catch {
    logger.error("lcs_pass.hook_failed", { label });
  }
}

export async function hookRegistrationPassSync(registrationId: string) {
  await safe("registration", async () => {
    await applyRegistrationId(registrationId);
  });
}

export async function hookRegistrationsPassSync(registrationIds: string[]) {
  await safe("registrations", async () => {
    for (const registrationId of registrationIds) {
      await applyRegistrationId(registrationId);
    }
  });
}

export async function hookUserPassSync(userId: string) {
  await safe("user", async () => {
    const rows = await prisma.registration.findMany({
      where: { playerProfile: { userId } },
      select: { id: true },
    });
    for (const row of rows) {
      await applyRegistrationId(row.id);
    }
  });
}

export async function hookEditionPassSync(editionId: string) {
  await safe("edition", async () => {
    await markEditionTargetsDirty(editionId);
  });
}

export async function hookTeamPassSync(teamId: string) {
  await safe("team", async () => {
    await markTeamTargetsDirty(teamId);
    const { hookTeamEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
    await hookTeamEcosystem(teamId);
  });
}

export async function hookSchoolPassSync(schoolId: string) {
  await safe("school", async () => {
    await markSchoolTargetsDirty(schoolId);
    const { hookSchoolEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
    await hookSchoolEcosystem(schoolId);
  });
}

export async function hookCategoryChange(input: {
  userId: string;
  editionId: string;
  previousCategory: PassCategory;
  nextCategory: PassCategory;
  registrationId: string;
}) {
  await safe("category_change", async () => {
    if (input.previousCategory !== input.nextCategory) {
      await markKeysRevoked([
        {
          externalUserId: input.userId,
          editionId: input.editionId,
          category: input.previousCategory,
        },
      ]);
    }
    await applyRegistrationId(input.registrationId);
  });
}

export async function hookAccountErased(userId: string, lifecycle: "DELETED" | "ANONYMIZED" = "DELETED") {
  await safe("account_erased", async () => {
    await markUserErased(userId);
    const { hookAccountErasedEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
    await hookAccountErasedEcosystem(userId, lifecycle);
  });
}

export async function hookKeysRevoked(keys: PassCanonicalKey[]) {
  await safe("keys_revoked", async () => {
    await markKeysRevoked(keys);
  });
}
