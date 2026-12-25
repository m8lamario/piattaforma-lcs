import { decimalToCents, formatEuro } from "@/features/payments/domain/fees";
import { cancelTeamBatchCheckoutForm, resumeTeamBatchCheckoutForm } from "@/features/payments/actions";
import { Button } from "@/shared/ui/Button";
import { Disclosure } from "@/shared/ui/Disclosure";
import { StatusChip, type StatusTone } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import styles from "./TeamBatchHistory.module.css";

type HistoryRow = {
  id: string;
  status: string;
  amount: { toString(): string };
  currency: string;
  createdAt: Date;
  payments: Array<{
    id: string;
    status: string;
    registration: { category: string; playerProfile: { firstName: string; lastName: string } } | null;
  }>;
};

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  OPEN: { label: it.teamBatchStatusOpen, tone: "attention" },
  SUCCEEDED: { label: it.teamBatchStatusSucceeded, tone: "complete" },
  FAILED: { label: it.teamBatchStatusFailed, tone: "danger" },
  EXPIRED: { label: it.teamBatchStatusExpired, tone: "neutral" },
  CANCELLED: { label: it.teamBatchStatusCancelled, tone: "neutral" },
  REFUNDED: { label: it.teamBatchStatusRefunded, tone: "attention" },
};

type Props = {
  teamId: string;
  rows: HistoryRow[];
  canMutate: boolean;
};

export function TeamBatchHistory({ teamId, rows, canMutate }: Props) {
  if (rows.length === 0) return null;
  return (
    <Disclosure summary={it.teamBatchHistoryTitle} icon="payment">
      <ul className={styles.list}>
        {rows.map((row) => {
          const chip = STATUS[row.status] ?? STATUS.OPEN;
          return (
            <li key={row.id} className={styles.item}>
              <div className={styles.head}>
                <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                <strong>
                  {formatEuro(decimalToCents(row.amount) ?? 0)} {row.currency}
                </strong>
              </div>
              <p className={styles.names}>
                {row.payments
                  .map((payment) =>
                    `${payment.registration?.playerProfile.firstName ?? ""} ${payment.registration?.playerProfile.lastName ?? ""}`.trim(),
                  )
                  .filter(Boolean)
                  .join(", ")}
              </p>
              {row.status === "OPEN" && canMutate ? (
                <div className={styles.actions}>
                  <form action={resumeTeamBatchCheckoutForm}>
                    <input type="hidden" name="teamId" value={teamId} />
                    <Button type="submit" variant="success" icon="payment">
                      {it.teamBatchResume}
                    </Button>
                  </form>
                  <form action={cancelTeamBatchCheckoutForm}>
                    <input type="hidden" name="teamId" value={teamId} />
                    <input type="hidden" name="batchId" value={row.id} />
                    <Button type="submit" variant="ghost">
                      {it.teamBatchCancel}
                    </Button>
                  </form>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
}
