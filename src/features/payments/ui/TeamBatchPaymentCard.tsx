import { formatEuro } from "@/features/payments/domain/fees";
import { ButtonLink } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "./TeamBatchPaymentCard.module.css";

type Props = {
  covered: number;
  due: number;
  residualCents: number;
  currency: string;
  windowOpen: boolean;
  openBatch?: boolean;
  canMutate: boolean;
};

export function TeamBatchPaymentCard({
  covered,
  due,
  residualCents,
  currency,
  windowOpen,
  openBatch,
  canMutate,
}: Props) {
  return (
    <div className={styles.card}>
      <h2 className={fields.heading}>{it.teamBatchCardTitle}</h2>
      <p className={fields.help}>
        {it.teamBatchCardHelp}
        {windowOpen ? null : ` ${it.teamBatchCardWindowClosed}`}
      </p>
      {openBatch ? (
        <p className={`${fields.banner} ${fields.bannerInfo}`} role="status">
          {it.teamBatchReasonOpen}
        </p>
      ) : null}
      <dl className={styles.stats}>
        <div>
          <dt>{it.teamBatchCardCovered}</dt>
          <dd>{covered}</dd>
        </div>
        <div>
          <dt>{it.teamBatchCardDue}</dt>
          <dd>{due}</dd>
        </div>
        <div>
          <dt>{it.teamBatchCardResidual}</dt>
          <dd>
            {formatEuro(residualCents)} {currency}
          </dd>
        </div>
      </dl>
      {canMutate ? (
        <ButtonLink href="/squadra/pagamenti" variant="success" icon="payment">
          {openBatch ? it.teamBatchResume : it.teamBatchCardCta}
        </ButtonLink>
      ) : (
        <ButtonLink href="/squadra/pagamenti" variant="secondary">
          {it.teamBatchPageTitle}
        </ButtonLink>
      )}
    </div>
  );
}
