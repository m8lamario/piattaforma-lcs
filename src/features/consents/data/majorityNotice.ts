import { ageOn, civilDateYmd, eighteenthBirthdayRome, romeCalendarDate } from "@/features/players/domain/age";
import { majorityConsentState } from "@/features/consents/domain/majority";
import { createNotification, hasNotification } from "@/features/notifications/data/notifications";
import { appOrigin } from "@/shared/config/app";
import { it } from "@/shared/i18n/it";
import { prisma } from "@/shared/lib/prisma";

export function majorityNoticeFingerprint(userId: string, birthDate: Date) {
  return `majority:${userId}:${civilDateYmd(eighteenthBirthdayRome(birthDate))}`;
}

export async function runMajorityNotice(now = new Date()) {
  const today = romeCalendarDate(now);
  const profiles = await prisma.playerProfile.findMany({
    where: {
      birthDate: { not: null },
      user: { lifecycleStatus: "ACTIVE" },
      registrations: { some: { status: { notIn: ["WITHDRAWN", "REMOVED"] } } },
    },
    select: {
      birthDate: true,
      userId: true,
      registrations: {
        where: { status: { notIn: ["WITHDRAWN", "REMOVED"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          category: true,
          consentChoices: {
            orderBy: { createdAt: "asc" },
            select: { code: true, accepted: true, value: true, createdAt: true, actorKind: true },
          },
          authorizations: {
            where: { authorizationType: "ENROLLMENT" },
            orderBy: { requestedAt: "desc" },
            take: 1,
            select: { status: true },
          },
        },
      },
    },
  });

  let scanned = 0;
  let notified = 0;
  let skipped = 0;
  const consentsUrl = `${appOrigin()}/area/consensi`;

  for (const profile of profiles) {
    const registration = profile.registrations[0];
    const birthDate = profile.birthDate;
    if (!registration || !birthDate) {
      skipped += 1;
      continue;
    }
    scanned += 1;
    const age = ageOn(birthDate, now);
    const eighteenth = eighteenthBirthdayRome(birthDate);
    const turnsEighteenToday =
      eighteenth.year === today.year && eighteenth.month === today.month && eighteenth.day === today.day;
    const state = majorityConsentState({
      birthDate,
      choices: registration.consentChoices.map((row) => ({
        code: row.code,
        accepted: row.accepted,
        value: row.value,
        createdAt: row.createdAt.getTime(),
        actorKind: row.actorKind,
      })),
      enrollmentAuthorized: registration.authorizations[0]?.status === "AUTHORIZED",
      category: registration.category,
      now,
    });
    if (!turnsEighteenToday && state !== "majority_review_pending") {
      skipped += 1;
      continue;
    }
    if (age < 18) {
      skipped += 1;
      continue;
    }
    if (
      await hasNotification({
        userId: profile.userId,
        type: "MAJORITY_NOTICE",
        key: "registrationId",
        value: registration.id,
      })
    ) {
      skipped += 1;
      continue;
    }
    await createNotification({
      userId: profile.userId,
      type: "MAJORITY_NOTICE",
      title: it.notificationMajorityNoticeTitle,
      body: it.notificationMajorityNoticeBody,
      metadata: {
        registrationId: registration.id,
        fingerprint: majorityNoticeFingerprint(profile.userId, birthDate),
      },
      emailVariables: { link: consentsUrl, areaUrl: consentsUrl },
    });
    notified += 1;
    if (state === "majority_review_pending") {
      try {
        const { hookMajorityPendingEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
        await hookMajorityPendingEcosystem(registration.id);
      } catch {
        /* retry orario */
      }
    }
  }

  return { scanned, notified, skipped };
}
