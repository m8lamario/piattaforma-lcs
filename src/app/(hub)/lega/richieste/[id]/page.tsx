import Link from "next/link";
import { notFound } from "next/navigation";
import {
  approveLeagueSchoolAccessAction,
  rejectLeagueSchoolAccessAction,
  resendLeagueSchoolAccessActivationAction,
} from "@/features/school-access/actions";
import { getSchoolAccessRequestForEdition } from "@/features/school-access/data/requests";
import { AdminRequestActions } from "@/features/school-access/ui/AdminRequestActions";
import { LeagueFrame } from "@/features/league/ui/LeagueFrame";
import { requireLeagueSupervisor } from "@/shared/authz/requireStaff";
import { PageHeader } from "@/shared/ui/PageHeader";
import { StatusChip, type StatusTone } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import styles from "@/features/league/ui/league.module.css";

const ROLE_COPY = {
  INSTITUTE_REPRESENTATIVE: it.schoolAccessRoleInstitute,
  TEACHER: it.schoolAccessRoleTeacher,
  OTHER: it.schoolAccessRoleOther,
} as const;

const STATUS_COPY = {
  PENDING: it.schoolAccessStatusPending,
  APPROVED: it.schoolAccessStatusApproved,
  REJECTED: it.schoolAccessStatusRejected,
} as const;

function statusTone(status: keyof typeof STATUS_COPY): StatusTone {
  if (status === "APPROVED") return "complete";
  if (status === "REJECTED") return "danger";
  return "attention";
}

function formatWhen(value: Date | null | undefined) {
  if (!value) return "—";
  return value.toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
}

type Props = { params: Promise<{ id: string }> };

export default async function LeagueRequestDetailPage({ params }: Props) {
  const { id } = await params;
  const { editionId } = await requireLeagueSupervisor(`/lega/richieste/${id}`);
  const request = await getSchoolAccessRequestForEdition(id, editionId);
  if (!request) notFound();

  const canResend = request.status === "APPROVED" && !request.activatedAt && !request.user?.passwordHash;

  return (
    <LeagueFrame>
      <PageHeader
        kicker={`${request.edition.competition.name} · ${request.edition.name}`}
        title={request.schoolName}
        description={it.leagueRequestDetailHelp}
        aside={<StatusChip tone={statusTone(request.status)}>{STATUS_COPY[request.status]}</StatusChip>}
      />

      <div className={styles.detail}>
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.schoolAccessRequester}</span>
          <strong>
            {request.firstName} {request.lastName}
          </strong>
        </p>
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.email}</span>
          <strong>{request.email}</strong>
        </p>
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.schoolAccessPhone}</span>
          <strong>{request.phone}</strong>
        </p>
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.schoolAccessCity}</span>
          <strong>{request.city}</strong>
        </p>
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.schoolAccessRole}</span>
          <strong>{ROLE_COPY[request.requesterRole]}</strong>
        </p>
        {request.institutionalEmail ? (
          <p className={styles.detailRow}>
            <span className={styles.detailLabel}>{it.schoolAccessInstitutionalEmail}</span>
            <strong>{request.institutionalEmail}</strong>
          </p>
        ) : null}
        <p className={styles.detailRow}>
          <span className={styles.detailLabel}>{it.schoolAccessCompetition}</span>
          <strong>
            {request.edition.competition.name} · {request.edition.name}
          </strong>
        </p>
        {request.reviewedBy ? (
          <p className={styles.detailRow}>
            <span className={styles.detailLabel}>{it.schoolAccessReviewedBy}</span>
            <strong>{request.reviewedBy.email}</strong>
          </p>
        ) : null}
        {request.reviewedAt ? (
          <p className={styles.detailRow}>
            <span className={styles.detailLabel}>{it.schoolAccessReviewedAt}</span>
            <strong>{formatWhen(request.reviewedAt)}</strong>
          </p>
        ) : null}
        {request.rejectionReason ? (
          <p className={styles.detailRow}>
            <span className={styles.detailLabel}>{it.schoolAccessRejectionReason}</span>
            <strong>{request.rejectionReason}</strong>
          </p>
        ) : null}
        {request.activatedAt ? (
          <p className={styles.detailRow}>
            <span className={styles.detailLabel}>{it.schoolAccessActivatedAt}</span>
            <strong>{formatWhen(request.activatedAt)}</strong>
          </p>
        ) : null}
        {request.schoolId ? (
          <p className={styles.detailRow}>
            <Link href={`/lega/scuole/${request.schoolId}`}>{it.leagueOpenSchool}</Link>
          </p>
        ) : null}
      </div>

      <AdminRequestActions
        id={request.id}
        status={request.status}
        canResend={canResend}
        approve={approveLeagueSchoolAccessAction}
        reject={rejectLeagueSchoolAccessAction}
        resend={resendLeagueSchoolAccessActivationAction}
      />
    </LeagueFrame>
  );
}
