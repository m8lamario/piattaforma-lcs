import { prisma } from "@/shared/lib/prisma";
import { buildDisplayName } from "@/features/lcs-pass/domain/displayName";
import { leagueConsentFlags, leagueExportLastName } from "../domain/consentFlags";
import type { RegistrationEventData } from "../domain/events";

export async function loadRegistrationExportPayload(registrationId: string): Promise<{
  externalUserId: string;
  editionId: string;
  category: "PLAYER" | "STAFF";
  registrationStatus: string;
  userLifecycle: string;
  data: RegistrationEventData;
} | null> {
  const row = await prisma.registration.findUnique({
    where: { id: registrationId },
    select: {
      id: true,
      teamId: true,
      editionId: true,
      category: true,
      status: true,
      playerProfile: {
        select: {
          firstName: true,
          lastName: true,
          birthDate: true,
          userId: true,
          user: { select: { lifecycleStatus: true } },
        },
      },
      team: { select: { id: true, name: true, school: { select: { name: true } } } },
      consentChoices: {
        orderBy: { createdAt: "asc" },
        select: { code: true, accepted: true, value: true, createdAt: true, actorKind: true },
      },
      authorizations: { select: { authorizationType: true, status: true } },
    },
  });
  if (!row) return null;
  const displayName = buildDisplayName(row.playerProfile.firstName, row.playerProfile.lastName) ?? `${row.playerProfile.firstName} ${row.playerProfile.lastName.charAt(0)}.`.trim();
  const enrollment = row.authorizations.find((item) => item.authorizationType === "ENROLLMENT");
  const publication = row.authorizations.find((item) => item.authorizationType === "PUBLICATION");
  const consents = leagueConsentFlags({
    birthDate: row.playerProfile.birthDate,
    choices: row.consentChoices.map((choice) => ({
      code: choice.code,
      accepted: choice.accepted,
      value: choice.value,
      createdAt: choice.createdAt.getTime(),
      actorKind: choice.actorKind,
    })),
    enrollmentAuthorized: enrollment?.status === "AUTHORIZED",
    category: row.category,
    publicationAuthorizationStatus: publication?.status ?? null,
  });
  const membership = await prisma.teamMembership.findFirst({
    where: { userId: row.playerProfile.userId, teamId: row.teamId },
    select: { jerseyNumber: true, rosterRole: true },
  });
  return {
    externalUserId: row.playerProfile.userId,
    editionId: row.editionId,
    category: row.category,
    registrationStatus: row.status,
    userLifecycle: row.playerProfile.user.lifecycleStatus,
    data: {
      displayName,
      firstName: row.playerProfile.firstName,
      lastName: leagueExportLastName({
        lastName: row.playerProfile.lastName,
        fullSurnameAllowed: consents.fullSurnameAllowed,
        registrationStatus: row.status,
      }),
      teamId: row.team.id ?? row.teamId ?? null,
      teamName: row.team.name,
      schoolName: row.team.school.name,
      jerseyNumber: membership?.jerseyNumber ?? null,
      rosterRole: membership?.rosterRole ?? null,
      eligibility: row.status === "APPROVED" ? "APPROVED" : row.status,
      registrationStatus: row.status,
      userLifecycle: row.playerProfile.user.lifecycleStatus,
      consents,
    },
  };
}
