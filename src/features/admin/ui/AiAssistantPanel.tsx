import Link from "next/link";
import {
  applyAiPlayerFixAction,
  cancelAiEmailDraftAction,
  cancelAiPlayerFixAction,
  confirmAiEmailDraftAction,
  revertAiPlayerFixAction,
  revokeAiApprovalFromAssistantAction,
} from "@/features/admin/aiAssistantActions";
import type {
  aiAssistantCounters,
  listAiAssistantFeed,
  listAppliedAiFixes,
  listPendingAiDrafts,
  listPendingAiFixes,
  listSchoolsForAssistantFilter,
} from "@/features/admin/data/aiAssistant";
import { Button, ButtonLink } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import styles from "./admin.module.css";
import fields from "@/shared/ui/form.module.css";

type FeedRow = Awaited<ReturnType<typeof listAiAssistantFeed>>[number];
type Counters = Awaited<ReturnType<typeof aiAssistantCounters>>;

type Props = {
  filters: {
    toolName: string;
    from: string;
    to: string;
    schoolId: string;
    outcome: string;
    confirmedBy: string;
    includeReads: boolean;
  };
  schools: Awaited<ReturnType<typeof listSchoolsForAssistantFilter>>;
  counters: Counters;
  feed: FeedRow[];
  drafts: Awaited<ReturnType<typeof listPendingAiDrafts>>;
  pendingFixes: Awaited<ReturnType<typeof listPendingAiFixes>>;
  appliedFixes: Awaited<ReturnType<typeof listAppliedAiFixes>>;
  done?: string;
};

function formatWhen(date: Date) {
  return date.toISOString().replace("T", " ").slice(0, 16);
}

export function AiAssistantPanel({
  filters,
  schools,
  counters,
  feed,
  drafts,
  pendingFixes,
  appliedFixes,
  done,
}: Props) {
  const exportQuery = new URLSearchParams();
  if (filters.toolName) exportQuery.set("toolName", filters.toolName);
  if (filters.from) exportQuery.set("from", filters.from);
  if (filters.to) exportQuery.set("to", filters.to);
  if (filters.schoolId) exportQuery.set("schoolId", filters.schoolId);
  if (filters.outcome) exportQuery.set("outcome", filters.outcome);
  if (filters.confirmedBy) exportQuery.set("confirmedBy", filters.confirmedBy);
  if (filters.includeReads) exportQuery.set("includeReads", "1");

  return (
    <>
      {done === "email" ? <p className={fields.bannerOk}>{it.adminAiDoneEmail}</p> : null}
      {done === "fix" ? <p className={fields.bannerOk}>{it.adminAiDoneFix}</p> : null}
      {done === "cancelled" ? <p className={fields.bannerOk}>{it.adminAiDoneCancelled}</p> : null}
      {done === "reverted" ? <p className={fields.bannerOk}>{it.adminAiDoneReverted}</p> : null}
      {done === "revoked" ? <p className={fields.bannerOk}>{it.adminAiDoneRevoked}</p> : null}
      {done === "error" ? <p className={fields.banner}>{it.adminAiDoneError}</p> : null}
      {done === "conflict" ? <p className={fields.banner}>{it.adminAiDoneConflict}</p> : null}

      <div className={styles.stats}>
        <p className={styles.stat}>
          <strong>{counters.approvedToday}</strong>
          <span>{it.adminAiApprovedToday}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.approvedWeek}</strong>
          <span>{it.adminAiApprovedWeek}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.approvedTotal}</strong>
          <span>{it.adminAiApprovedTotal}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.flaggedToday}</strong>
          <span>{it.adminAiFlaggedToday}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.flaggedWeek}</strong>
          <span>{it.adminAiFlaggedWeek}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.flaggedTotal}</strong>
          <span>{it.adminAiFlaggedTotal}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.emailsSent}</strong>
          <span>{it.adminAiEmailsSent}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.openProposals}</strong>
          <span>{it.adminAiOpenProposals}</span>
        </p>
        <p className={styles.stat}>
          <strong>{counters.errorsToday}</strong>
          <span>{it.adminAiErrorsToday}</span>
        </p>
      </div>

      <form className={styles.filters} method="get">
        <div className={styles.filtersRow}>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="toolName">
              {it.adminAiFilterType}
            </label>
            <input id="toolName" name="toolName" className={fields.input} defaultValue={filters.toolName} />
          </div>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="from">
              {it.adminAiFilterFrom}
            </label>
            <input id="from" name="from" type="date" className={fields.input} defaultValue={filters.from} />
          </div>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="to">
              {it.adminAiFilterTo}
            </label>
            <input id="to" name="to" type="date" className={fields.input} defaultValue={filters.to} />
          </div>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="schoolId">
              {it.adminAiFilterSchool}
            </label>
            <select id="schoolId" name="schoolId" className={fields.input} defaultValue={filters.schoolId}>
              <option value="">{it.filterAll}</option>
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </select>
          </div>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="outcome">
              {it.adminAiFilterOutcome}
            </label>
            <select id="outcome" name="outcome" className={fields.input} defaultValue={filters.outcome}>
              <option value="">{it.filterAll}</option>
              <option value="ok">ok</option>
              <option value="error">error</option>
            </select>
          </div>
          <div className={fields.field}>
            <label className={fields.label} htmlFor="confirmedBy">
              {it.adminAiFilterConfirmedBy}
            </label>
            <input id="confirmedBy" name="confirmedBy" className={fields.input} defaultValue={filters.confirmedBy} />
          </div>
          <label className={styles.check}>
            <input type="checkbox" name="includeReads" value="1" defaultChecked={filters.includeReads} />
            {it.adminAiIncludeReads}
          </label>
          <Button type="submit">{it.filterApply}</Button>
          <ButtonLink href={`/admin/assistente/export?${exportQuery.toString()}`} variant="secondary">
            {it.adminAiExport}
          </ButtonLink>
        </div>
      </form>

      {drafts.length > 0 ? (
        <section>
          <h2 className={styles.sectionTitle}>{it.adminAiPendingEmails}</h2>
          <ul className={styles.list}>
            {drafts.map((draft) => (
              <li key={draft.id} className={styles.item}>
                <span>
                  <strong>{draft.subject}</strong>
                  <span className={styles.meta}>
                    {draft.templateKey} · {draft.recipientCount} · {formatWhen(draft.expiresAt)}
                  </span>
                </span>
                <span className={styles.chips}>
                  <form action={confirmAiEmailDraftAction}>
                    <input type="hidden" name="draftId" value={draft.id} />
                    <Button type="submit">{it.adminAiSendDraft}</Button>
                  </form>
                  <form action={cancelAiEmailDraftAction}>
                    <input type="hidden" name="draftId" value={draft.id} />
                    <Button type="submit" variant="dangerQuiet">
                      {it.adminAiCancelDraft}
                    </Button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {pendingFixes.length > 0 ? (
        <section>
          <h2 className={styles.sectionTitle}>{it.adminAiPendingFixes}</h2>
          <ul className={styles.list}>
            {pendingFixes.map((row) => (
              <li key={row.id} className={styles.item}>
                <span>
                  <strong>
                    {row.beforeFirstName} {row.beforeLastName} → {row.afterFirstName} {row.afterLastName}
                  </strong>
                  <span className={styles.meta}>{row.motivo}</span>
                </span>
                <span className={styles.chips}>
                  <form action={applyAiPlayerFixAction}>
                    <input type="hidden" name="proposalId" value={row.id} />
                    <Button type="submit">{it.adminAiApplyFix}</Button>
                  </form>
                  <form action={cancelAiPlayerFixAction}>
                    <input type="hidden" name="proposalId" value={row.id} />
                    <Button type="submit" variant="dangerQuiet">
                      {it.adminAiCancelFix}
                    </Button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {appliedFixes.length > 0 ? (
        <section>
          <h2 className={styles.sectionTitle}>{it.adminAiAppliedFixes}</h2>
          <ul className={styles.list}>
            {appliedFixes.map((row) => (
              <li key={row.id} className={styles.item}>
                <span>
                  <strong>
                    {row.afterFirstName} {row.afterLastName}
                  </strong>
                  <span className={styles.meta}>
                    {it.adminAiRevertTo} {row.beforeFirstName} {row.beforeLastName}
                  </span>
                </span>
                <form action={revertAiPlayerFixAction}>
                  <input type="hidden" name="proposalId" value={row.id} />
                  <Button type="submit" variant="secondary">
                    {it.adminAiRevertFix}
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {feed.length === 0 ? (
        <p className={styles.empty}>{it.adminAiEmpty}</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{it.adminAiColWhen}</th>
                <th>{it.adminAiColTool}</th>
                <th>{it.adminAiColOutcome}</th>
                <th>{it.adminAiColEntity}</th>
                <th>{it.adminAiFilterSchool}</th>
                <th>{it.adminAiColConfirm}</th>
                <th>{it.adminAiColUndo}</th>
              </tr>
            </thead>
            <tbody>
              {feed.map((row) => (
                <tr key={row.id}>
                  <td>{formatWhen(row.createdAt)}</td>
                  <td>
                    {row.toolName}
                    {row.isRead ? ` · ${it.adminAiRead}` : ""}
                  </td>
                  <td>{row.outcome === "error" ? row.errorCode ?? "error" : "ok"}</td>
                  <td>
                    {row.entityType === "Document" && row.entityId ? (
                      <Link href={`/admin/documenti/${row.entityId}`}>{row.entityId}</Link>
                    ) : (
                      row.entityId
                    )}
                  </td>
                  <td>{row.school?.name ?? "—"}</td>
                  <td>{row.confirmedBy?.email ?? row.actor?.email ?? "—"}</td>
                  <td>
                    {row.toolName === "approve_certificate" && row.entityId ? (
                      <form action={revokeAiApprovalFromAssistantAction}>
                        <input type="hidden" name="documentId" value={row.entityId} />
                        <Button type="submit" variant="dangerQuiet">
                          {it.adminAiRevokeApproval}
                        </Button>
                      </form>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
