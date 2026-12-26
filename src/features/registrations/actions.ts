"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/shared/lib/prisma";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId, isStaff } from "@/shared/authz/getActor";
import { writeAuditLog } from "@/shared/lib/audit";
import { Prisma } from "@generated/client";
import { clearIdentityConflict } from "@/features/players/domain/identity";
import { createNotification } from "@/features/notifications/data/notifications";
import { fail, type ActionFailure } from "@/shared/errors";
import { syncTeamBankTransferSlots } from "@/features/payments/data/bank-transfer-slots";
import { refreshProjectedRegistrationStatus } from "@/features/registrations/data/workspace";
import { teamHasRosterLock } from "@/features/teams/data/rosterConfirmation";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { purgeDocumentBlob } from "@/features/documents/data/retention";

export async function withdrawRegistrationAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
): Promise<ActionFailure | undefined> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");

  const registrationId = String(formData.get("registrationId") ?? "");
  const registration = await prisma.registration.findUnique({
    where: { id: registrationId },
    include: { playerProfile: true, team: true },
  });
  if (!registration) return fail("REGISTRATION_NOT_FOUND");

  const owner = authorize(actor, "registration:withdraw", {
    ownerUserId: registration.playerProfile.userId,
    teamId: registration.teamId,
  });
  const staff = isStaff(actor) && authorize(actor, "admin:manage").allow;
  if (!owner.allow && !staff) return fail("FORBIDDEN_RESOURCE");
  if (registration.status === "WITHDRAWN") return fail("REGISTRATION_WITHDRAWN");
  if (registration.status === "REMOVED") return fail("LIFECYCLE_REGISTRATION_REMOVED");
  if (registration.category === "PLAYER" && (await teamHasRosterLock(registration.teamId))) {
    return fail("TEAM_ROSTER_LOCKED");
  }

  const synced = await prisma.$transaction(async (tx) => {
    await tx.registration.update({
      where: { id: registration.id },
      data: { status: "WITHDRAWN" },
    });
    await tx.playerProfile.update({
      where: { id: registration.playerProfileId },
      data: {
        metadata: clearIdentityConflict(registration.playerProfile.metadata) as Prisma.InputJsonValue,
      },
    });
    return syncTeamBankTransferSlots(tx, registration.teamId);
  });
  await refreshProjectedRegistrationStatus(
    synced.touchedUserIds.filter((userId) => userId !== registration.playerProfile.userId),
  );
  const medicalFiles = await prisma.document.findMany({
    where: { registrationId: registration.id, blobPurgedAt: null },
    select: { id: true },
  });
  for (const document of medicalFiles) {
    await purgeDocumentBlob(document.id);
  }
  await createNotification({
    userId: registration.playerProfile.userId,
    type: "REGISTRATION_WITHDRAWN",
    title: "Iscrizione ritirata",
    body: "L’iscrizione risulta ritirata. I dati restano conservati.",
  });
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "REGISTRATION_WITHDRAW",
    entityType: "Registration",
    entityId: registration.id,
  });
  try {
    const { hookRegistrationPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookRegistrationPassSync(registration.id);
  } catch {
    // il cron copre il retry
  }
  revalidatePath("/area");
  revalidatePath("/area", "layout");
  revalidatePath("/squadra");
  revalidatePath("/admin/registrazioni");
  revalidatePath(`/admin/giocatori/${registration.playerProfileId}`);
}
