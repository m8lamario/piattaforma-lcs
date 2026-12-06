import Link from "next/link";
import type { SchoolRegistrationStatus } from "@generated/client";
import { listSchoolAccessRequestsForEdition } from "@/features/school-access/data/requests";
import { LeagueFrame } from "@/features/league/ui/LeagueFrame";
import { requireLeagueSupervisor } from "@/shared/authz/requireStaff";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { PageHeader } from "@/shared/ui/PageHeader";
import { StatusChip, type StatusTone } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import styles from "@/features/league/ui/league.module.css";
import fields from "@/shared/ui/form.module.css";

const STATUSES: SchoolRegistrationStatus[] = ["PENDING", "APPROVED", "REJECTED"];

const STATUS_COPY: Record<SchoolRegistrationStatus, string> = {
  PENDING: it.schoolAccessStatusPending,
  APPROVED: it.schoolAccessStatusApproved,
  REJECTED: it.schoolAccessStatusRejected,
};

function statusTone(status: SchoolRegistrationStatus): StatusTone {
  if (status === "APPROVED") return "complete";
  if (status === "REJECTED") return "danger";
  return "attention";
}

type Props = {
  searchParams: Promise<{ status?: string }>;
};

export default async function LeagueRequestsPage({ searchParams }: Props) {
  const query = await searchParams;
  const status = STATUSES.includes(query.status as SchoolRegistrationStatus)
    ? (query.status as SchoolRegistrationStatus)
    : "PENDING";
  const { editionId } = await requireLeagueSupervisor("/lega/richieste");
  const rows = await listSchoolAccessRequestsForEdition(editionId, status);

  return (
    <LeagueFrame>
      <PageHeader title={it.navLeagueRequests} description={it.leagueRequestsHelp} />
      <form className={styles.filters} method="get">
        <div className={styles.filtersRow}>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="status">
              {it.adminStatus}
            </label>
            <select id="status" name="status" className={fields.input} defaultValue={status}>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_COPY[value]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Button type="submit">{it.filterApply}</Button>
          </div>
        </div>
      </form>
      {rows.length === 0 ? (
        <EmptyState icon="inbox" title={it.leagueRequestsEmpty}>
          <p>{it.leagueRequestsHelp}</p>
        </EmptyState>
      ) : (
        <div className={styles.cards}>
          {rows.map((row) => (
            <Link key={row.id} href={`/lega/richieste/${row.id}`} className={styles.card}>
              <div className={styles.cardHead}>
                <strong>{row.schoolName}</strong>
                <StatusChip tone={statusTone(row.status)}>{STATUS_COPY[row.status]}</StatusChip>
              </div>
              <p className={styles.cardMeta}>
                {row.city} · {row.firstName} {row.lastName} · {row.email}
              </p>
            </Link>
          ))}
        </div>
      )}
    </LeagueFrame>
  );
}
