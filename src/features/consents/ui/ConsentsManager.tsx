import type { ConsentBoxDef } from "@/features/consents/domain/boxes";
import type { MajorityConsentState } from "@/features/consents/domain/majority";
import { ErasureForm } from "@/features/consents/ui/ErasureForm";
import { MajorityConsentReviewForm } from "@/features/consents/ui/MajorityConsentReviewForm";
import { OptionalConsentToggleForm } from "@/features/consents/ui/OptionalConsentToggleForm";
import { RevokeConsentForm } from "@/features/consents/ui/RevokeConsentForm";
import { ButtonLink } from "@/shared/ui/Button";
import { Panel } from "@/shared/ui/Panel";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import type { ConsentDocumentView } from "./consentDocument";
import styles from "./ConsentsManager.module.css";

export type ConsentRowView = {
  box: ConsentBoxDef;
  accepted: boolean;
  active: boolean;
  value?: string | null;
  revocable: boolean;
  togglable?: boolean;
};

type HistoryRow = {
  code: string;
  accepted: boolean;
  value?: string | null;
  actorKind?: string;
};

type Props = {
  rows: ConsentRowView[];
  majorityState?: MajorityConsentState;
  guardianHistory?: HistoryRow[];
  reviewDefaults?: Record<string, boolean>;
  reviewBoxes?: ConsentBoxDef[];
  reviewDocuments?: ConsentDocumentView[];
  reviewDisabled?: boolean;
};

export function ConsentsManager({
  rows,
  majorityState = "adult_enrolled",
  guardianHistory = [],
  reviewDefaults = {},
  reviewBoxes = [],
  reviewDocuments = [],
  reviewDisabled = false,
}: Props) {
  const activeCount = rows.filter((row) => row.active).length;
  const pending = majorityState === "majority_review_pending";
  const adult = majorityState !== "minor" && !pending;
  const history = guardianHistory.filter((row) => row.code.startsWith("G") || row.code === "C1");

  return (
    <>
      {pending && reviewDocuments.length > 0 ? (
        <Panel title={it.majorityReviewTitle} icon="privacy">
          <MajorityConsentReviewForm
            documents={reviewDocuments}
            boxes={reviewBoxes}
            defaults={reviewDefaults}
            disabled={reviewDisabled}
          />
        </Panel>
      ) : null}

      {history.length > 0 ? (
        <Panel title={it.majorityGuardianHistoryTitle} icon="privacy">
          <ul className={styles.list}>
            {history.map((row) => (
              <li key={`${row.code}-${row.actorKind ?? "choice"}-${row.accepted}`} className={styles.row}>
                <div className={styles.copy}>
                  <span className={styles.code}>{row.code}</span>
                  {row.value ? <span className={styles.value}>{row.value}</span> : null}
                </div>
                <StatusChip tone={row.accepted ? "complete" : "neutral"}>
                  {row.accepted ? it.consentsActive : it.consentsInactive}
                </StatusChip>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title={it.consentsChoicesPanel}
        icon="privacy"
        flush
        action={
          <StatusChip tone={activeCount > 0 ? "complete" : "neutral"}>
            {it.consentsActiveCount.replace("{active}", String(activeCount)).replace("{total}", String(rows.length))}
          </StatusChip>
        }
      >
        <ul className={styles.list}>
          {rows.map((row) => {
            const [title, ...rest] = it[row.box.labelKey].split(" — ");
            const detail = rest.join(" — ");
            return (
              <li key={row.box.code} className={`${styles.row} ${row.active ? styles.rowActive : ""}`}>
                <div className={styles.copy}>
                  <span className={styles.code}>{row.box.code}</span>
                  <h3 className={styles.label}>{title}</h3>
                  {detail ? <p className={styles.detail}>{detail}</p> : null}
                  {row.value ? <span className={styles.value}>{row.value}</span> : null}
                </div>
                <div className={styles.side}>
                  <StatusChip tone={row.active ? "complete" : "neutral"}>
                    {row.active ? it.consentsActive : it.consentsInactive}
                  </StatusChip>
                  {row.revocable ? <RevokeConsentForm code={row.box.code} /> : null}
                  {adult && row.togglable ? (
                    <OptionalConsentToggleForm code={row.box.code} accepted={row.accepted} />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title={it.consentsDataPanel} icon="download">
        <p className={fields.help}>{it.consentsExportLead}</p>
        <div className={fields.actions}>
          <ButtonLink href="/area/consensi/export?format=json" variant="secondary" icon="download">
            {it.consentsExportJson}
          </ButtonLink>
          <ButtonLink href="/area/consensi/export?format=txt" variant="secondary" icon="download">
            {it.consentsExportText}
          </ButtonLink>
        </div>
        <ErasureForm />
      </Panel>
    </>
  );
}
