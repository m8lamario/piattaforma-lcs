"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { confirmRosterAction } from "@/features/teams/actions";
import type { RosterConfirmPlayer, ShirtSizeTally } from "@/features/teams/domain/rosterConfirmation";
import { shirtSizeLabel } from "@/features/players/domain/shirtSize";
import { ActionError } from "@/shared/ui/ActionError";
import { Button, ButtonLink } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "./RosterConfirm.module.css";

type Props = {
  teamId: string;
  fingerprint: string;
  players: RosterConfirmPlayer[];
  shirtSizes: ShirtSizeTally[];
};

export function RosterConfirmWizard({ teamId, fingerprint, players, shirtSizes }: Props) {
  const [step, setStep] = useState(0);
  const [reviewed, setReviewed] = useState<Set<string>>(() => new Set());
  const [state, action, pending] = useActionState(confirmRosterAction, undefined);
  const last = players.length + 1;
  const player = step > 0 && step <= players.length ? players[step - 1] : null;
  const ids = useMemo(() => [...reviewed], [reviewed]);

  if (state && "ok" in state && state.ok) {
    return (
      <p className={fields.bannerOk} role="status">
        {it.rosterConfirmDone}
      </p>
    );
  }

  function toggle(id: string, checked: boolean) {
    setReviewed((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  if (step === 0) {
    return (
      <div className={styles.stack}>
        <ul className={styles.facts}>
          <li>
            <Icon name="alert" size={20} />
            <span>{it.rosterConfirmIntroLock}</span>
          </li>
          <li>
            <Icon name="medical" size={20} />
            <span>{it.rosterConfirmIntroOpen}</span>
          </li>
        </ul>
        <div className={styles.actions}>
          <Button type="button" icon="chevronRight" iconPosition="right" onClick={() => setStep(1)}>
            {it.rosterConfirmStart}
          </Button>
        </div>
      </div>
    );
  }

  if (player) {
    const checked = reviewed.has(player.registrationId);
    return (
      <div className={styles.stack}>
        <p className={fields.help}>
          {it.rosterConfirmPlayerStep.replace("{current}", String(step)).replace("{total}", String(players.length))}
        </p>
        <article className={styles.player}>
          <h2 className={styles.playerName}>
            {player.firstName} {player.lastName}
          </h2>
          <div className={styles.meta}>
            <StatusChip tone={player.jerseyNumber ? "complete" : "attention"}>
              {player.jerseyNumber ? `#${player.jerseyNumber}` : it.rosterJerseyMissing}
            </StatusChip>
            <StatusChip tone={player.shirtSize ? "complete" : "attention"}>
              {player.shirtSize
                ? `${it.rosterShirtSize} ${shirtSizeLabel(player.shirtSize) ?? player.shirtSize}`
                : it.rosterShirtSizeMissing}
            </StatusChip>
          </div>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => toggle(player.registrationId, event.target.checked)}
            />
            {it.rosterConfirmExact}
          </label>
          <p>
            <Link href="/squadra" className={fields.textLink}>
              {it.rosterConfirmFix}
            </Link>
          </p>
        </article>
        <div className={styles.actions}>
          <Button type="button" variant="ghost" icon="back" onClick={() => setStep(step - 1)}>
            {it.rosterConfirmBack}
          </Button>
          <Button
            type="button"
            icon="chevronRight"
            iconPosition="right"
            disabled={!checked}
            onClick={() => setStep(step + 1)}
          >
            {step === players.length ? it.rosterConfirmSummaryTitle : it.rosterConfirmNext}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className={styles.stack} noValidate aria-busy={pending}>
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="fingerprint" value={fingerprint} />
      {ids.map((id) => (
        <input key={id} type="hidden" name="reviewedId" value={id} />
      ))}
      <p className={fields.help}>{it.rosterConfirmSummaryLead}</p>
      <ul className={styles.tally}>
        {shirtSizes.map((row) => (
          <li key={row.size}>
            <strong>{row.count}</strong>
            <span>{row.size}</span>
          </li>
        ))}
      </ul>
      <label className={styles.check}>
        <input type="checkbox" name="lockConfirm" value="on" required />
        {it.rosterConfirmFinal}
      </label>
      {state && "error" in state && state.error ? (
        <ActionError error={state.error} code={"code" in state ? state.code : undefined} />
      ) : null}
      <div className={styles.actions}>
        <Button type="button" variant="ghost" icon="back" disabled={pending} onClick={() => setStep(last - 1)}>
          {it.rosterConfirmBack}
        </Button>
        <Button type="submit" disabled={pending || ids.length !== players.length} aria-busy={pending}>
          {pending ? it.rosterConfirmSubmitting : it.rosterConfirmSubmit}
        </Button>
        <ButtonLink href="/squadra" variant="quiet">
          {it.rosterConfirmFix}
        </ButtonLink>
      </div>
    </form>
  );
}
