export const leagueRegistrationSelect = {
  id: true,
  status: true,
  reviewedAt: true,
  category: true,
  editionId: true,
  team: {
    select: {
      id: true,
      name: true,
      schoolId: true,
      playerFeeCents: true,
      staffFeeCents: true,
      school: { select: { id: true, name: true, city: true } },
      edition: { select: { playerFeeAmount: true, staffFeeAmount: true } },
    },
  },
  playerProfile: {
    select: { firstName: true, lastName: true },
  },
  documents: {
    where: { status: { not: "REPLACED" }, type: { code: "MEDICAL_CERTIFICATE" } },
    select: { status: true, expiresAt: true },
    take: 1,
    orderBy: { uploadedAt: "desc" as const },
  },
  payments: { select: { status: true } },
} as const;
