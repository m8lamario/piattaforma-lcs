import { Prisma } from "@generated/client";
import { BANK_TRANSFER_PROVIDER, isActiveForBankTransfer } from "@/features/payments/domain/bank-transfer";
import { planBankTransferSlots, type BankSlotPerson } from "@/features/payments/domain/bank-transfer-slots";
import { centsToDecimalString, decimalToCents, resolveParticipantFee } from "@/features/payments/domain/fees";

type SlotDb = Prisma.TransactionClient;

export async function syncTeamBankTransferSlots(tx: SlotDb, teamId: string) {
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
  const team = await tx.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      editionId: true,
      playerFeeCents: true,
      staffFeeCents: true,
      edition: {
        select: {
          paymentMode: true,
          currency: true,
          playerFeeAmount: true,
          staffFeeAmount: true,
        },
      },
      bankTransfers: {
        select: {
          id: true,
          createdAt: true,
          playerSlots: true,
          staffSlots: true,
          paidAt: true,
          recordedByUserId: true,
          currency: true,
        },
        orderBy: { createdAt: "asc" },
      },
      registrations: {
        select: {
          id: true,
          status: true,
          category: true,
          createdAt: true,
          playerProfile: { select: { userId: true } },
          payments: {
            where: { status: "SUCCEEDED" },
            select: {
              id: true,
              provider: true,
              amount: true,
              bankTransferId: true,
            },
          },
        },
      },
    },
  });
  if (!team || team.edition.paymentMode === "TEAM") {
    return { touchedUserIds: [] as string[] };
  }

  const slotTransfers = team.bankTransfers.filter(
    (transfer) => transfer.playerSlots != null && transfer.staffSlots != null,
  );
  if (slotTransfers.length === 0) return { touchedUserIds: [] as string[] };

  const slotIds = new Set(slotTransfers.map((transfer) => transfer.id));
  const nameIds = new Set(
    team.bankTransfers
      .filter((transfer) => transfer.playerSlots == null && transfer.staffSlots == null)
      .map((transfer) => transfer.id),
  );

  const people: BankSlotPerson[] = team.registrations.map((registration) => {
    const succeeded = registration.payments[0] ?? null;
    const occupant =
      succeeded?.provider === BANK_TRANSFER_PROVIDER &&
      succeeded.bankTransferId &&
      slotIds.has(succeeded.bankTransferId)
        ? {
            paymentId: succeeded.id,
            transferId: succeeded.bankTransferId,
            cents: decimalToCents(succeeded.amount),
          }
        : null;
    const nameCovered =
      succeeded?.provider === BANK_TRANSFER_PROVIDER &&
      succeeded.bankTransferId != null &&
      nameIds.has(succeeded.bankTransferId);
    const otherProvider = Boolean(succeeded) && !occupant && !nameCovered;

    let skip: BankSlotPerson["skip"] = null;
    let feeCents: number | null = null;
    if (!isActiveForBankTransfer(registration.status)) skip = "inactive";
    else if (otherProvider) skip = "other_provider";
    else if (nameCovered) skip = "name_covered";
    else {
      const fee = resolveParticipantFee({
        category: registration.category,
        paymentMode: team.edition.paymentMode,
        teamPlayerFeeCents: team.playerFeeCents,
        teamStaffFeeCents: team.staffFeeCents,
        editionPlayerFee: team.edition.playerFeeAmount,
        editionStaffFee: team.edition.staffFeeAmount,
      });
      if (fee.status === "free") skip = "free";
      else if (fee.status === "ready") feeCents = fee.cents;
      else if (occupant?.cents != null && occupant.cents > 0) feeCents = occupant.cents;
      else skip = "fee_missing";
    }

    return {
      registrationId: registration.id,
      userId: registration.playerProfile.userId,
      category: registration.category,
      createdAt: registration.createdAt.getTime(),
      feeCents,
      skip,
      occupant: occupant ? { paymentId: occupant.paymentId, transferId: occupant.transferId } : null,
    };
  });

  const plan = planBankTransferSlots({
    pools: slotTransfers.map((transfer) => ({
      id: transfer.id,
      createdAt: transfer.createdAt.getTime(),
      playerSlots: transfer.playerSlots ?? 0,
      staffSlots: transfer.staffSlots ?? 0,
    })),
    people,
  });

  const byId = new Map(people.map((person) => [person.registrationId, person]));
  const touched = new Set<string>();
  for (const person of people) {
    if (person.occupant && plan.removePaymentIds.includes(person.occupant.paymentId)) {
      touched.add(person.userId);
    }
  }
  for (const row of plan.assign) touched.add(row.userId);

  if (plan.removePaymentIds.length > 0) {
    await tx.payment.deleteMany({
      where: {
        id: { in: plan.removePaymentIds },
        provider: BANK_TRANSFER_PROVIDER,
        status: "SUCCEEDED",
      },
    });
  }

  const poolById = new Map(slotTransfers.map((transfer) => [transfer.id, transfer]));
  for (const row of plan.assign) {
    const pool = poolById.get(row.transferId);
    const person = byId.get(row.registrationId);
    if (!pool || !person || row.cents < 1) continue;
    await tx.payment.create({
      data: {
        editionId: team.editionId,
        teamId: team.id,
        registrationId: row.registrationId,
        amount: new Prisma.Decimal(centsToDecimalString(row.cents)),
        currency: pool.currency || team.edition.currency,
        status: "SUCCEEDED",
        provider: BANK_TRANSFER_PROVIDER,
        paidAt: pool.paidAt,
        recordedByUserId: pool.recordedByUserId,
        bankTransferId: pool.id,
      },
    });
  }

  return { touchedUserIds: [...touched] };
}
