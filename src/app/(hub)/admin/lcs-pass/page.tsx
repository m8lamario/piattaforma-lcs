import { AdminFrame } from "@/features/admin/ui/AdminFrame";
import { requireStaff } from "@/shared/authz/requireStaff";
import { PageHeader } from "@/shared/ui/PageHeader";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import { lcsPassS2sReadEnabled, lcsPassSyncEnabled } from "@/features/lcs-pass/config";
import { listBlockedTargets, listPassEditions, previewEditionPass } from "@/features/lcs-pass/data/preview";
import { loadMassHalt } from "@/features/lcs-pass/data/reconcile";
import {
  confirmMassHaltAction,
  retryBlockedPassAction,
  startEditionPassAction,
  stopEditionPassAction,
  syncNowPassAction,
} from "@/features/lcs-pass/actions";
import { CopyIdButton } from "@/features/lcs-pass/ui/CopyIdButton";
import { formatRomeDateTime } from "@/features/lcs-pass/domain/endsAt";
import {
  passBlockedReasonLabel,
  passCategoryLabel,
  passDesiredStatusLabel,
  passErrorCodeLabel,
} from "@/features/lcs-pass/domain/statusCopy";
import styles from "@/features/admin/ui/admin.module.css";
import fields from "@/shared/ui/form.module.css";
import { PassAdminForm } from "@/features/lcs-pass/ui/PassAdminForm";

type Props = { searchParams: Promise<{ editionId?: string; cursor?: string }> };

export default async function AdminLcsPassPage({ searchParams }: Props) {
  const [{ actor }, params, editions, halt] = await Promise.all([
    requireStaff("/admin/lcs-pass"),
    searchParams,
    listPassEditions(),
    loadMassHalt(),
  ]);
  const editionId = params.editionId || editions[0]?.id || "";
  const preview = editionId ? await previewEditionPass({ editionId, cursor: params.cursor }) : null;
  const blocked = await listBlockedTargets(editionId || undefined);
  const selected = editions.find((row) => row.id === editionId) ?? editions[0] ?? null;

  return (
    <AdminFrame path="/admin/lcs-pass" actor={actor}>
      <PageHeader title={it.navAdminLcsPass} description={it.lcsPassAdminLead} />
      <p className={styles.meta}>
        {it.lcsPassFlags}: {lcsPassSyncEnabled() ? it.lcsPassSyncOn : it.lcsPassSyncOff}
        {" · "}
        {lcsPassS2sReadEnabled() ? it.lcsPassReadOn : it.lcsPassReadOff}
      </p>

      {halt?.massHaltAt && !halt.confirmedAt ? (
        <div className={styles.dangerCard}>
          <p>
            {it.lcsPassMassHalt
              .replace("{count}", String(halt.massHaltCount ?? 0))
              .replace("{active}", String(halt.massHaltActiveCount ?? 0))}
          </p>
          <PassAdminForm action={confirmMassHaltAction} idle={it.lcsPassMassConfirm} variant="danger" />
        </div>
      ) : null}

      <section>
        <h2 className={styles.sectionTitle}>{it.lcsPassEditions}</h2>
        {editions.length === 0 ? (
          <p className={styles.empty}>{it.adminEditionsHelp}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{it.adminEdition}</th>
                  <th>ID</th>
                  <th>{it.lcsPassEndsAt}</th>
                  <th>{it.lcsPassStarted}</th>
                  <th className={styles.num}>{it.adminRegistrationsCount}</th>
                </tr>
              </thead>
              <tbody>
                {editions.map((edition) => (
                  <tr key={edition.id}>
                    <td>
                      <a href={`/admin/lcs-pass?editionId=${edition.id}`}>
                        {edition.competition.name} · {edition.name}
                      </a>
                    </td>
                    <td>
                      <code>{edition.id}</code>{" "}
                      <CopyIdButton value={edition.id} label={it.lcsPassCopyId} />
                    </td>
                    <td>{edition.endsAt ? formatRomeDateTime(edition.endsAt) : "—"}</td>
                    <td>
                      <StatusChip tone={edition.passSyncStartedAt ? "complete" : "todo"}>
                        {edition.passSyncStartedAt ? it.lcsPassStartedYes : it.lcsPassStartedNo}
                      </StatusChip>
                    </td>
                    <td className={styles.num}>{edition._count.registrations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && preview ? (
        <section>
          <h2 className={styles.sectionTitle}>{preview.editionName}</h2>
          <p className={styles.meta}>
            {it.lcsPassPreviewMeta
              .replace("{eligible}", String(preview.eligible))
              .replace("{blocked}", String(preview.blocked))
              .replace("{queued}", String(preview.queued))}
          </p>
          <p className={`${fields.banner} ${fields.bannerInfo}`}>{it.lcsPassPreviewNoWrites}</p>
          <div className={fields.actions}>
            {selected.passSyncStartedAt ? (
              <PassAdminForm action={stopEditionPassAction} editionId={selected.id} idle={it.lcsPassStop} variant="danger" />
            ) : (
              <PassAdminForm action={startEditionPassAction} editionId={selected.id} idle={it.lcsPassStart} />
            )}
            <PassAdminForm action={syncNowPassAction} editionId={selected.id} idle={it.lcsPassSyncNow} variant="secondary" />
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{it.lcsPassDisplayName}</th>
                  <th>{it.adminTeam}</th>
                  <th>{it.adminSchool}</th>
                  <th>{it.categoryPlayer}</th>
                  <th>{it.lcsPassDesired}</th>
                  <th>{it.lcsPassBlocked}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.registrationId}>
                    <td>{row.displayName}</td>
                    <td>{row.teamName}</td>
                    <td>{row.schoolName}</td>
                    <td>{passCategoryLabel(row.category)}</td>
                    <td>{passDesiredStatusLabel(row.desiredStatus)}</td>
                    <td>
                      {row.blockedReason
                        ? passBlockedReasonLabel(row.blockedReason)
                        : row.alreadyQueued
                          ? it.lcsPassQueued
                          : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.nextCursor ? (
            <p>
              <a href={`/admin/lcs-pass?editionId=${selected.id}&cursor=${preview.nextCursor}`}>{it.lcsPassNextPage}</a>
            </p>
          ) : null}
        </section>
      ) : null}

      <section>
        <h2 className={styles.sectionTitle}>{it.lcsPassBlockedRows}</h2>
        {blocked.length === 0 ? (
          <p className={styles.empty}>{it.lcsPassBlockedEmpty}</p>
        ) : (
          <ul className={styles.list}>
            {blocked.map((row) => (
              <li key={row.id} className={styles.item}>
                <span>
                  <strong>{passBlockedReasonLabel(row.blockedReason ?? "")}</strong>
                  <span className={styles.meta}>
                    {row.editionId} · {passCategoryLabel(row.category)} · v{row.sourceVersion}
                    {row.lastErrorCode ? ` · ${passErrorCodeLabel(row.lastErrorCode)}` : ""}
                  </span>
                </span>
                {row.blockedReason === "AUTH" || row.blockedReason === "PASS_TOMBSTONED" ? (
                  <PassAdminForm
                    action={retryBlockedPassAction}
                    targetId={row.id}
                    idle={it.lcsPassRetry}
                    variant="secondary"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </AdminFrame>
  );
}
