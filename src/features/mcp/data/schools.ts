import type { RequestTrace } from "@/features/documents/data/aiReview";
import { MEDIA_RELEASE_SLUG } from "@/features/consents/domain/pack";
import { formatDateOnly } from "@/features/players/domain/dates";
import { recordAiAction } from "@/features/mcp/data/actions";
import { resolveEditionIds } from "@/features/mcp/data/editions";
import {
  certificateBucket,
  countSchoolCertificates,
  joinReferentNames,
  memberMatchesIncomplete,
  schoolStatusLabel,
  type IncompletePlayerType,
  type SchoolMemberSnapshot,
} from "@/features/mcp/ops/schools";
import { clampOpsListLimit, decodeOpsCursor, encodeOpsCursor } from "@/features/mcp/ops/cursor";
import { prisma } from "@/shared/lib/prisma";

const INACTIVE: Array<"WITHDRAWN" | "REMOVED"> = ["WITHDRAWN", "REMOVED"];

const rosterSelect = {
  id: true,
  name: true,
  editionId: true,
  schoolId: true,
  representative: { select: { name: true } },
  school: { select: { id: true, name: true } },
  edition: { select: { id: true, name: true, paymentMode: true } },
  registrations: {
    where: { status: { notIn: INACTIVE } },
    select: {
      id: true,
      status: true,
      category: true,
      playerProfileId: true,
      playerProfile: { select: { id: true, firstName: true, lastName: true } },
      documents: {
        where: { status: { not: "REPLACED" as const }, type: { code: "MEDICAL_CERTIFICATE" } },
        select: { status: true, expiresAt: true, aiReviewState: true },
        take: 1,
        orderBy: { uploadedAt: "desc" as const },
      },
      consentRecords: {
        where: {
          accepted: true,
          legalDocumentVersion: { isCurrent: true, legalDocument: { slug: MEDIA_RELEASE_SLUG } },
        },
        select: { id: true },
        take: 1,
      },
      payments: { select: { status: true, registrationId: true } },
    },
  },
};

type TeamRosterRow = {
  id: string;
  name: string;
  editionId: string;
  schoolId: string;
  representative: { name: string | null } | null;
  school: { id: string; name: string };
  edition: { id: string; name: string; paymentMode: "PLAYER" | "TEAM" | "BOTH" };
  registrations: Array<{
    id: string;
    status: string;
    category: "PLAYER" | "STAFF";
    playerProfileId: string;
    playerProfile: { id: string; firstName: string; lastName: string };
    documents: Array<{ status: string; expiresAt: Date | null; aiReviewState: string }>;
    consentRecords: Array<{ id: string }>;
    payments: Array<{ status: string; registrationId: string | null }>;
  }>;
};

export type OpsSchoolRecord = {
  school_id: string;
  nome: string;
  edition_id: string;
  edizione: string;
  referente: string | null;
  stato_iscrizione: string;
  members: SchoolMemberSnapshot[];
  expiresByRegistration: Map<string, Date | null>;
  paymentPending: boolean;
};

function toMember(row: TeamRosterRow["registrations"][number], now: Date): SchoolMemberSnapshot {
  const document = row.documents[0];
  return {
    player_id: row.playerProfile.id,
    registration_id: row.id,
    nome: row.playerProfile.firstName,
    cognome: row.playerProfile.lastName,
    ruolo: row.category === "STAFF" ? "Staff tecnico" : "Giocatore",
    stato_iscrizione: row.status,
    certificato: {
      stato: certificateBucket({
        category: row.category,
        status: document?.status,
        expiresAt: document?.expiresAt,
        aiReviewState: document?.aiReviewState,
        now,
      }),
      scadenza: document?.expiresAt ? formatDateOnly(document.expiresAt) : null,
    },
    liberatoria: row.consentRecords.length > 0 ? "presente" : "mancante",
  };
}

function schoolStatus(members: SchoolMemberSnapshot[], paymentPending: boolean): string {
  if (members.length === 0) return schoolStatusLabel("empty");
  const issues =
    paymentPending ||
    members.some(
      (member) =>
        member.stato_iscrizione === "CHANGES_REQUESTED" ||
        member.certificato.stato === "scaduto" ||
        member.certificato.stato === "rifiutato" ||
        member.certificato.stato === "segnalato",
    );
  if (issues) return schoolStatusLabel("issues");
  if (members.every((member) => member.stato_iscrizione === "APPROVED")) return schoolStatusLabel("completed");
  return schoolStatusLabel("in_progress");
}

export async function loadOpsSchools(editionIds: string[], now = new Date()): Promise<OpsSchoolRecord[]> {
  if (editionIds.length === 0) return [];
  const [teams, teamPaid] = await Promise.all([
    prisma.team.findMany({
      where: { editionId: { in: editionIds }, status: "ACTIVE", school: { status: "ACTIVE" } },
      select: rosterSelect,
      orderBy: [{ edition: { name: "asc" } }, { school: { name: "asc" } }],
    }) as unknown as Promise<TeamRosterRow[]>,
    prisma.payment.findMany({
      where: {
        editionId: { in: editionIds },
        registrationId: null,
        status: "SUCCEEDED",
      },
      select: { teamId: true },
    }),
  ]);
  const paidTeams = new Set(teamPaid.map((row) => row.teamId).filter((id): id is string => Boolean(id)));
  const grouped = new Map<string, OpsSchoolRecord>();
  for (const team of teams) {
    const key = `${team.editionId}|${team.schoolId}`;
    const members = team.registrations.map((row) => toMember(row, now));
    const expiresByRegistration = new Map(team.registrations.map((row) => [row.id, row.documents[0]?.expiresAt ?? null]));
    const paymentPending = team.registrations.some((row) => {
      if (paidTeams.has(team.id)) return false;
      if (team.edition.paymentMode === "TEAM") return !paidTeams.has(team.id);
      return !row.payments.some((payment) => payment.status === "SUCCEEDED" && payment.registrationId === row.id);
    });
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, {
        school_id: team.school.id,
        nome: team.school.name,
        edition_id: team.edition.id,
        edizione: team.edition.name,
        referente: joinReferentNames([team.representative?.name]),
        stato_iscrizione: "",
        members,
        expiresByRegistration,
        paymentPending,
      });
      continue;
    }
    current.members.push(...members);
    for (const [id, expires] of expiresByRegistration) current.expiresByRegistration.set(id, expires);
    current.paymentPending = current.paymentPending || paymentPending;
    current.referente = joinReferentNames([current.referente, team.representative?.name]);
  }
  for (const school of grouped.values()) {
    school.stato_iscrizione = schoolStatus(school.members, school.paymentPending);
  }
  return [...grouped.values()].sort((a, b) => {
    const edition = a.edizione.localeCompare(b.edizione, "it");
    if (edition !== 0) return edition;
    return a.nome.localeCompare(b.nome, "it") || a.school_id.localeCompare(b.school_id);
  });
}

function listItem(school: OpsSchoolRecord) {
  return {
    school_id: school.school_id,
    nome: school.nome,
    edition_id: school.edition_id,
    edizione: school.edizione,
    referente: school.referente,
    stato_iscrizione: school.stato_iscrizione,
    ...countSchoolCertificates(school.members),
  };
}

export async function listSchoolsForAi(input: { edizione?: string; cursor?: string; limit?: number; trace?: RequestTrace }) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  if (input.cursor && !decodeOpsCursor(input.cursor, 2)) {
    return { ok: false as const, reason: "invalid_cursor" as const };
  }
  const schools = await loadOpsSchools(editions.ids);
  const cursor = input.cursor ? decodeOpsCursor(input.cursor, 2) : null;
  const start = cursor
    ? schools.findIndex((school) => school.edition_id === cursor[0] && school.school_id === cursor[1]) + 1
    : 0;
  const take = clampOpsListLimit(input.limit);
  const page = start < 0 ? [] : schools.slice(start, start + take);
  const next = start >= 0 ? schools[start + take] : undefined;
  await recordAiAction({
    toolName: "list_schools",
    isRead: true,
    outcome: "ok",
    entityType: "School",
    entityId: page[0]?.school_id ?? "queue",
    editionId: input.edizione ?? null,
    metadata: { count: page.length },
    trace: input.trace,
  });
  return {
    ok: true as const,
    schools: page.map(listItem),
    next_cursor: next ? encodeOpsCursor([next.edition_id, next.school_id]) : null,
  };
}

export async function getSchoolStatusForAi(input: { schoolId: string; edizione?: string; trace?: RequestTrace }) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  const schools = (await loadOpsSchools(editions.ids)).filter((school) => school.school_id === input.schoolId);
  if (schools.length === 0) return { ok: false as const, reason: "not_found" as const };
  await recordAiAction({
    toolName: "get_school_status",
    isRead: true,
    outcome: "ok",
    entityType: "School",
    entityId: input.schoolId,
    schoolId: input.schoolId,
    editionId: schools[0]?.edition_id ?? null,
    trace: input.trace,
  });
  return {
    ok: true as const,
    scuole: schools.map((school) => ({
      ...listItem(school),
      iscritti: school.members.map((member) => ({
        player_id: member.player_id,
        nome: member.nome,
        cognome: member.cognome,
        ruolo: member.ruolo,
        stato_iscrizione: member.stato_iscrizione,
        certificato: member.certificato,
        liberatoria: member.liberatoria,
      })),
    })),
  };
}

export async function collectIncompletePlayers(input: {
  schoolId?: string;
  tipo?: IncompletePlayerType;
  days?: number;
  edizione?: string;
  now?: Date;
}) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  const days = input.days ?? 30;
  const now = input.now ?? new Date();
  const schools = (await loadOpsSchools(editions.ids, now)).filter((school) =>
    input.schoolId ? school.school_id === input.schoolId : true,
  );
  const rows = schools.flatMap((school) =>
    school.members
      .filter((member) =>
        input.tipo
          ? memberMatchesIncomplete(member, input.tipo, {
              expiresAt: school.expiresByRegistration.get(member.registration_id) ?? null,
              days,
              now,
            })
          : member.certificato.stato === "mancante" ||
            member.certificato.stato === "scaduto" ||
            member.certificato.stato === "segnalato" ||
            member.liberatoria === "mancante" ||
            memberMatchesIncomplete(member, "certificato_in_scadenza", {
              expiresAt: school.expiresByRegistration.get(member.registration_id) ?? null,
              days,
              now,
            }),
      )
      .map((member) => ({
        player_id: member.player_id,
        registration_id: member.registration_id,
        nome: member.nome,
        cognome: member.cognome,
        ruolo: member.ruolo,
        school_id: school.school_id,
        scuola: school.nome,
        edition_id: school.edition_id,
        certificato: member.certificato,
        liberatoria: member.liberatoria,
      })),
  );
  rows.sort((a, b) => a.cognome.localeCompare(b.cognome, "it") || a.player_id.localeCompare(b.player_id));
  return { ok: true as const, players: rows };
}

export async function listIncompletePlayersForAi(input: {
  schoolId?: string;
  tipo?: IncompletePlayerType;
  days?: number;
  edizione?: string;
  cursor?: string;
  limit?: number;
  now?: Date;
  trace?: RequestTrace;
}) {
  if (input.cursor && !decodeOpsCursor(input.cursor, 1)) {
    return { ok: false as const, reason: "invalid_cursor" as const };
  }
  const collected = await collectIncompletePlayers(input);
  if (!collected.ok) return collected;
  const cursor = input.cursor ? decodeOpsCursor(input.cursor, 1)?.[0] : null;
  const start = cursor ? collected.players.findIndex((row) => row.player_id === cursor) + 1 : 0;
  const take = clampOpsListLimit(input.limit);
  const page = start < 0 ? [] : collected.players.slice(start, start + take);
  const next = start >= 0 ? collected.players[start + take] : undefined;
  await recordAiAction({
    toolName: "list_incomplete_players",
    isRead: true,
    outcome: "ok",
    entityType: "PlayerProfile",
    entityId: page[0]?.player_id ?? "queue",
    schoolId: input.schoolId ?? null,
    metadata: { count: page.length, tipo: input.tipo ?? "tutti" },
    trace: input.trace,
  });
  return { ok: true as const, players: page, next_cursor: next ? encodeOpsCursor([next.player_id]) : null };
}

export async function getRegistrationStatsForAi(input: { edizione?: string; trace?: RequestTrace }) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  const schools = await loadOpsSchools(editions.ids);
  const members = schools.flatMap((school) => school.members);
  const counts = countSchoolCertificates(members);
  const stats = {
    n_scuole: schools.length,
    n_scuole_complete: schools.filter((school) => school.stato_iscrizione === "completa").length,
    n_scuole_in_corso: schools.filter((school) => school.stato_iscrizione === "in corso").length,
    n_scuole_con_problemi: schools.filter((school) => school.stato_iscrizione === "con problemi").length,
    ...counts,
  };
  await recordAiAction({
    toolName: "get_registration_stats",
    isRead: true,
    outcome: "ok",
    entityType: "Edition",
    entityId: input.edizione ?? "active",
    editionId: input.edizione ?? null,
    metadata: { n_iscritti: stats.n_iscritti },
    trace: input.trace,
  });
  return { ok: true as const, stats };
}

export async function loadIncompletePlayerIds(input: {
  schoolId?: string;
  tipo?: IncompletePlayerType;
  days?: number;
  edizione?: string;
}) {
  const listed = await collectIncompletePlayers(input);
  if (!listed.ok) return listed;
  return { ok: true as const, playerIds: [...new Set(listed.players.map((row) => row.player_id))] };
}

export async function loadEnrolledPlayerIds(input: { schoolId?: string; edizione?: string }) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return editions;
  if (editions.ids.length === 0) return { ok: true as const, playerIds: [] as string[] };
  const rows = await prisma.registration.findMany({
    where: {
      status: { notIn: INACTIVE },
      team: {
        editionId: { in: editions.ids },
        ...(input.schoolId ? { schoolId: input.schoolId } : {}),
      },
    },
    select: { playerProfileId: true },
  });
  return { ok: true as const, playerIds: [...new Set(rows.map((row) => row.playerProfileId))] };
}
