import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/client";

function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function client() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL mancante");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

async function main() {
  const [command, value] = process.argv.slice(2);
  if (!command || !value) throw new Error("Uso: db-cli.ts <command> <value>");
  const prisma = client();
  try {
    if (command === "verify-email") {
      await prisma.user.update({ where: { email: value }, data: { emailVerified: new Date() } });
      process.stdout.write("ok");
      return;
    }
    if (command === "user-exists") {
      const user = await prisma.user.findUnique({ where: { email: value }, select: { id: true } });
      const e2eCount = await prisma.user.count({ where: { email: { startsWith: "e2e." } } });
      const raw = process.env.DATABASE_URL ?? "";
      let host = "missing";
      try {
        host = new URL(raw.replace(/^prisma\+/, "").replace(/^postgres(ql)?:/, "http:")).host;
      } catch {
        host = "parse-fail";
      }
      // #region agent log
      fetch("http://127.0.0.1:7693/ingest/5c6b6d7d-171d-41fc-8f12-2fa6a7b3b82d", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "3862ef" },
        body: JSON.stringify({
          sessionId: "3862ef",
          runId: "post-fix",
          hypothesisId: "J",
          location: "e2e/db-cli.ts:user-exists",
          message: "db-cli user lookup",
          data: {
            found: Boolean(user),
            emailLength: value.length,
            emailStartsE2e: value.startsWith("e2e."),
            e2eCount,
            dbHost: host,
            pooled: host.includes("pooler"),
          },
          timestamp: Date.now(),
        }),
      }).catch(() => undefined);
      // #endregion
      process.stdout.write(user ? "yes" : "no");
      return;
    }
    if (command === "guardian-email-queued") {
      const user = await prisma.user.findUnique({ where: { email: value }, select: { id: true } });
      const count = user
        ? await prisma.emailMessage.count({
            where: { templateKey: "GUARDIAN_AUTHORIZE", userId: user.id },
          })
        : 0;
      process.stdout.write(String(count > 0));
      return;
    }
    if (command === "ensure-rep-password") {
      const { hashPassword, verifyPassword } = await import("../src/features/auth/domain/password");
      const passwordHash = await hashPassword("CiaoCiao");
      const user = await prisma.user.update({
        where: { email: value },
        data: { passwordHash },
        select: { passwordHash: true },
      });
      const seedMatches = user.passwordHash
        ? await verifyPassword("CiaoCiao", user.passwordHash)
        : false;
      process.stdout.write(seedMatches ? "ok" : "mismatch");
      return;
    }
    if (command === "ensure-e2e-team") {
      const user = await prisma.user.findUnique({ where: { email: value }, select: { id: true } });
      if (!user) throw new Error("Utente rappresentante assente");

      const competition = await prisma.competition.upsert({
        where: { slug: "e2e-playwright" },
        update: { name: "E2E Playwright Cup" },
        create: { slug: "e2e-playwright", name: "E2E Playwright Cup" },
      });
      const edition = await prisma.edition.upsert({
        where: {
          competitionId_year_name: {
            competitionId: competition.id,
            year: 2026,
            name: "E2E",
          },
        },
        update: {
          isActive: true,
          paymentMode: "PLAYER",
          playerFeeAmount: 40,
          registrationOpensAt: new Date(Date.now() - 86_400_000),
          registrationClosesAt: new Date(Date.now() + 365 * 86_400_000),
        },
        create: {
          competitionId: competition.id,
          name: "E2E",
          year: 2026,
          paymentMode: "PLAYER",
          playerFeeAmount: 40,
          teamFeeAmount: 200,
          isActive: true,
          registrationOpensAt: new Date(Date.now() - 86_400_000),
          registrationClosesAt: new Date(Date.now() + 365 * 86_400_000),
        },
      });
      await prisma.editionRequirement.createMany({
        data: [
          { editionId: edition.id, code: "PERSONAL_DATA", required: true, appliesTo: "ALL" },
          { editionId: edition.id, code: "GUARDIAN_IF_MINOR", required: true, appliesTo: "MINOR" },
          { editionId: edition.id, code: "MEDICAL_CERT", required: true, appliesTo: "ALL" },
          { editionId: edition.id, code: "PRIVACY", required: true, appliesTo: "ALL" },
          { editionId: edition.id, code: "MEDIA_RELEASE", required: true, appliesTo: "ALL" },
          { editionId: edition.id, code: "PAYMENT", required: true, appliesTo: "ALL" },
        ],
        skipDuplicates: true,
      });
      const school = await prisma.school.upsert({
        where: { id: "e2e-school-demo" },
        update: { name: "E2E Scuola" },
        create: { id: "e2e-school-demo", name: "E2E Scuola", city: "Torino" },
      });
      let team = await prisma.team.findFirst({
        where: { name: "E2E Squadra", editionId: edition.id },
      });
      if (!team) {
        team = await prisma.team.create({
          data: {
            editionId: edition.id,
            schoolId: school.id,
            name: "E2E Squadra",
            inviteCode: `T-${randomBytes(4).toString("hex").toUpperCase()}`,
            registrationToken: randomBytes(32).toString("base64url"),
            representativeUserId: user.id,
          },
        });
      } else if (team.representativeUserId !== user.id) {
        team = await prisma.team.update({
          where: { id: team.id },
          data: { representativeUserId: user.id },
        });
      }
      const role = await prisma.userRole.findFirst({
        where: { userId: user.id, role: "TEAM_REPRESENTATIVE", teamId: team.id },
      });
      if (!role) {
        await prisma.userRole.create({
          data: { userId: user.id, role: "TEAM_REPRESENTATIVE", teamId: team.id },
        });
      }
      process.stdout.write(team.id);
      return;
    }
    if (command === "clear-rate-limits") {
      await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: value } } });
      process.stdout.write("ok");
      return;
    }
    if (command === "set-birth-date") {
      const [email, iso] = value.split("|");
      if (!email || !iso) throw new Error("Uso: set-birth-date email|YYYY-MM-DD");
      await prisma.playerProfile.updateMany({
        where: { user: { email } },
        data: { birthDate: new Date(`${iso}T00:00:00.000Z`) },
      });
      process.stdout.write("ok");
      return;
    }
    if (command === "seed-guardian-choices") {
      const user = await prisma.user.findUnique({
        where: { email: value },
        select: { id: true, playerProfile: { select: { id: true, registrations: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true } } } } },
      });
      const registrationId = user?.playerProfile?.registrations[0]?.id;
      if (!user || !registrationId) throw new Error("Iscrizione assente");
      await prisma.consentChoice.createMany({
        data: [
          { userId: user.id, registrationId, code: "T1", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G1", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G2", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G4", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G9", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G10", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G11", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G12", accepted: true, actorKind: "GUARDIAN_LINK" },
          { userId: user.id, registrationId, code: "G13", accepted: true, actorKind: "GUARDIAN_LINK" },
        ],
      });
      process.stdout.write("ok");
      return;
    }
    if (command === "seed-team-batch-people") {
      const { hashPassword } = await import("../src/features/auth/domain/password");
      const user = await prisma.user.findUnique({ where: { email: value }, select: { id: true } });
      if (!user) throw new Error("Utente rappresentante assente");
      const team = await prisma.team.findFirst({
        where: { name: "E2E Squadra", representativeUserId: user.id },
        include: { edition: true },
      });
      if (!team) throw new Error("Squadra E2E assente");
      const teamId = team.id;
      const editionId = team.editionId;
      const passwordHash = await hashPassword("CiaoCiao");
      const people = [
        {
          email: "e2e.batch.ada@example.test",
          firstName: "Ada",
          birthDate: new Date("1990-01-15T00:00:00.000Z"),
          fiscalCode: "E2EBATCHADA01",
          phone: "3330000001",
        },
        {
          email: "e2e.batch.bruno@example.test",
          firstName: "Bruno",
          birthDate: new Date("1990-01-15T00:00:00.000Z"),
          fiscalCode: "E2EBATCHBRUNO01",
          phone: "3330000002",
        },
        {
          email: "e2e.batch.clara@example.test",
          firstName: "Clara",
          birthDate: new Date("2009-06-01T00:00:00.000Z"),
          fiscalCode: "E2EBATCHCLARA01",
          phone: "3330000003",
        },
      ] as const;
      const canonicalEmails = people.map((row) => row.email);

      await prisma.playerProfile.updateMany({
        where: {
          user: {
            AND: [{ email: { startsWith: "e2e.batch." } }, { email: { notIn: [...canonicalEmails] } }],
          },
        },
        data: { lastName: "BatchAltro" },
      });
      await prisma.registration.updateMany({
        where: {
          teamId,
          status: { notIn: ["WITHDRAWN", "REMOVED"] },
          playerProfile: {
            user: {
              AND: [{ email: { startsWith: "e2e.batch." } }, { email: { notIn: [...canonicalEmails] } }],
            },
          },
        },
        data: { status: "WITHDRAWN" },
      });

      const openBatches = await prisma.teamPaymentBatch.findMany({
        where: { teamId, status: "OPEN" },
        select: { id: true },
      });
      if (openBatches.length > 0) {
        const openIds = openBatches.map((row) => row.id);
        await prisma.teamPaymentBatch.updateMany({
          where: { id: { in: openIds } },
          data: {
            status: "CANCELLED",
            checkoutUrl: null,
            cancelledAt: new Date(),
            failureCode: "E2E_RESET",
          },
        });
        await prisma.payment.updateMany({
          where: { batchId: { in: openIds }, status: "PENDING" },
          data: { status: "FAILED", paidAt: null, failureCode: "E2E_RESET" },
        });
      }

      async function upsertPerson(spec: (typeof people)[number]) {
        const existing = await prisma.user.findUnique({
          where: { email: spec.email },
          select: {
            id: true,
            playerProfile: { select: { id: true } },
            teamMemberships: { where: { teamId }, select: { id: true } },
          },
        });
        const profileData = {
          firstName: spec.firstName,
          lastName: "Batch",
          birthDate: spec.birthDate,
          fiscalCode: spec.fiscalCode,
          phone: spec.phone,
          shirtSize: "M",
        };
        let profileId: string;
        if (!existing) {
          const created = await prisma.user.create({
            data: {
              email: spec.email,
              name: `${spec.firstName} Batch`,
              emailVerified: new Date(),
              passwordHash,
              playerProfile: {
                create: {
                  ...profileData,
                  registrations: {
                    create: {
                      teamId,
                      editionId,
                      category: "PLAYER",
                      status: "IN_PROGRESS",
                    },
                  },
                },
              },
              teamMemberships: { create: { teamId, role: "PLAYER" } },
            },
            select: { playerProfile: { select: { id: true } } },
          });
          profileId = created.playerProfile?.id ?? "";
        } else {
          await prisma.user.update({
            where: { id: existing.id },
            data: {
              name: `${spec.firstName} Batch`,
              emailVerified: new Date(),
              passwordHash,
              lifecycleStatus: "ACTIVE",
            },
          });
          if (existing.playerProfile) {
            profileId = existing.playerProfile.id;
            await prisma.playerProfile.update({
              where: { id: profileId },
              data: profileData,
            });
          } else {
            const profile = await prisma.playerProfile.create({
              data: { userId: existing.id, ...profileData },
            });
            profileId = profile.id;
          }
          if (existing.teamMemberships.length === 0) {
            await prisma.teamMembership.create({ data: { teamId, userId: existing.id, role: "PLAYER" } });
          }
        }
        if (!profileId) throw new Error(`Profilo assente per ${spec.email}`);
        const registration = await prisma.registration.findUnique({
          where: { playerProfileId_editionId: { playerProfileId: profileId, editionId } },
          select: { id: true },
        });
        const registrationId = registration
          ? (
              await prisma.registration.update({
                where: { id: registration.id },
                data: { teamId, category: "PLAYER", status: "IN_PROGRESS" },
                select: { id: true },
              })
            ).id
          : (
              await prisma.registration.create({
                data: {
                  playerProfileId: profileId,
                  teamId,
                  editionId,
                  category: "PLAYER",
                  status: "IN_PROGRESS",
                },
                select: { id: true },
              })
            ).id;
        await prisma.payment.deleteMany({ where: { registrationId } });
        return spec.email;
      }

      const playerA = await upsertPerson(people[0]);
      const playerB = await upsertPerson(people[1]);
      const minor = await upsertPerson(people[2]);
      process.stdout.write(`${playerA}|${playerB}|${minor}`);
      return;
    }
    if (command === "registration-status") {
      const row = await prisma.registration.findFirst({
        where: { playerProfile: { user: { email: value } } },
        orderBy: { createdAt: "desc" },
        select: { status: true },
      });
      process.stdout.write(row?.status ?? "missing");
      return;
    }
    if (command === "ensure-admin-password") {
      const { hashPassword } = await import("../src/features/auth/domain/password");
      const passwordHash = await hashPassword("CiaoCiao");
      await prisma.user.update({ where: { email: value }, data: { passwordHash } });
      process.stdout.write("ok");
      return;
    }
    if (command === "prepare-lcs-pass-e2e") {
      const { hashPassword } = await import("../src/features/auth/domain/password");
      await prisma.user.update({
        where: { email: "it@estudentsleague.it" },
        data: { passwordHash: await hashPassword("CiaoCiao") },
      });
      const competition = await prisma.competition.upsert({
        where: { slug: "e2e-lcs-pass" },
        update: { name: "E2E LCS Pass Cup" },
        create: { slug: "e2e-lcs-pass", name: "E2E LCS Pass Cup" },
      });
      const registrationClosesAt = new Date(Date.now() + 90 * 86_400_000);
      const endsAt = new Date(Date.now() + 365 * 86_400_000);
      const edition = await prisma.edition.upsert({
        where: {
          competitionId_year_name: {
            competitionId: competition.id,
            year: 2026,
            name: "E2E LCS Pass",
          },
        },
        update: {
          isActive: true,
          paymentMode: "PLAYER",
          playerFeeAmount: 0,
          staffFeeAmount: 0,
          endsAt,
          passSyncStartedAt: null,
          registrationOpensAt: new Date(Date.now() - 86_400_000),
          registrationClosesAt,
        },
        create: {
          competitionId: competition.id,
          name: "E2E LCS Pass",
          year: 2026,
          paymentMode: "PLAYER",
          playerFeeAmount: 0,
          staffFeeAmount: 0,
          teamFeeAmount: 0,
          isActive: true,
          endsAt,
          passSyncStartedAt: null,
          registrationOpensAt: new Date(Date.now() - 86_400_000),
          registrationClosesAt,
        },
      });
      await prisma.editionRequirement.deleteMany({ where: { editionId: edition.id } });
      await prisma.editionRequirement.createMany({
        data: [
          { editionId: edition.id, code: "PERSONAL_DATA", required: true, appliesTo: "ALL" },
          { editionId: edition.id, code: "GUARDIAN_IF_MINOR", required: false, appliesTo: "MINOR" },
          { editionId: edition.id, code: "MEDICAL_CERT", required: false, appliesTo: "ALL" },
          { editionId: edition.id, code: "PRIVACY", required: false, appliesTo: "ALL" },
          { editionId: edition.id, code: "MEDIA_RELEASE", required: false, appliesTo: "ALL" },
          { editionId: edition.id, code: "PAYMENT", required: false, appliesTo: "ALL" },
        ],
      });
      const school = await prisma.school.upsert({
        where: { id: "e2e-lcs-pass-school" },
        update: { name: "E2E LCS Pass Scuola" },
        create: { id: "e2e-lcs-pass-school", name: "E2E LCS Pass Scuola", city: "Torino" },
      });
      let team = await prisma.team.findFirst({
        where: { name: "E2E LCS Pass Squadra", editionId: edition.id },
      });
      if (!team) {
        team = await prisma.team.create({
          data: {
            editionId: edition.id,
            schoolId: school.id,
            name: "E2E LCS Pass Squadra",
            inviteCode: `T-${randomBytes(4).toString("hex").toUpperCase()}`,
            registrationToken: randomBytes(32).toString("base64url"),
          },
        });
      }
      const playerEmail = "e2e.lcspass.elena@example.test";
      const passwordHash = await hashPassword("CiaoCiao");
      const player = await prisma.user.upsert({
        where: { email: playerEmail },
        update: {
          passwordHash,
          emailVerified: new Date(),
          lifecycleStatus: "ACTIVE",
          name: "Elena Rossi",
        },
        create: {
          email: playerEmail,
          passwordHash,
          emailVerified: new Date(),
          lifecycleStatus: "ACTIVE",
          name: "Elena Rossi",
        },
      });
      const profile = await prisma.playerProfile.upsert({
        where: { userId: player.id },
        update: {
          firstName: "Elena",
          lastName: "Rossi",
          birthDate: new Date("1998-03-12T00:00:00.000Z"),
          fiscalCode: "E2ELCSPASSELENA01",
          phone: "3331111222",
          shirtSize: "M",
        },
        create: {
          userId: player.id,
          firstName: "Elena",
          lastName: "Rossi",
          birthDate: new Date("1998-03-12T00:00:00.000Z"),
          fiscalCode: "E2ELCSPASSELENA01",
          phone: "3331111222",
          shirtSize: "M",
        },
      });
      const existingReg = await prisma.registration.findFirst({
        where: { playerProfileId: profile.id, editionId: edition.id },
      });
      const registration = existingReg
        ? await prisma.registration.update({
            where: { id: existingReg.id },
            data: { status: "APPROVED", category: "PLAYER", teamId: team.id },
          })
        : await prisma.registration.create({
            data: {
              playerProfileId: profile.id,
              editionId: edition.id,
              teamId: team.id,
              category: "PLAYER",
              status: "APPROVED",
            },
          });
      await prisma.passSyncTarget.deleteMany({ where: { editionId: edition.id } });
      process.stdout.write(
        JSON.stringify({
          editionId: edition.id,
          playerEmail,
          registrationId: registration.id,
        }),
      );
      return;
    }
    if (command === "replace-guardian-token") {
      const row = await prisma.guardianLinkToken.findFirst({
        where: {
          purpose: "AUTHORIZE",
          usedAt: null,
          registration: { playerProfile: { user: { email: value } } },
        },
        orderBy: { createdAt: "desc" },
      });
      if (!row) throw new Error("Token di autorizzazione genitore assente");
      const token = randomBytes(32).toString("base64url");
      await prisma.guardianLinkToken.update({
        where: { id: row.id },
        data: { tokenHash: hashInviteToken(token) },
      });
      process.stdout.write(token);
      return;
    }
    throw new Error(`Comando sconosciuto: ${command}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
