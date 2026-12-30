"use client";

import { useActionState } from "react";
import { ActionError } from "@/shared/ui/ActionError";
import { PendingSubmitButton } from "@/shared/ui/PendingSubmitButton";
import { it } from "@/shared/i18n/it";
import type { ActionFailure } from "@/shared/errors";
import type { ButtonVariant } from "@/shared/ui/Button";
import fields from "@/shared/ui/form.module.css";

type Props = {
  action: (
    prev: ActionFailure | undefined,
    formData: FormData,
  ) => Promise<ActionFailure | Record<string, never>>;
  editionId?: string;
  targetId?: string;
  registrationId?: string;
  leagueAccountId?: string;
  externalUserId?: string;
  askRegistrationId?: boolean;
  askUnlink?: boolean;
  askLeonessaUnlink?: boolean;
  idle: string;
  variant?: ButtonVariant;
};

export function PassAdminForm({
  action,
  editionId,
  targetId,
  registrationId,
  leagueAccountId,
  externalUserId,
  askRegistrationId,
  askUnlink,
  askLeonessaUnlink,
  idle,
  variant,
}: Props) {
  const [state, formAction] = useActionState(action, undefined);
  return (
    <form action={formAction}>
      {editionId ? <input type="hidden" name="editionId" value={editionId} /> : null}
      {targetId ? <input type="hidden" name="targetId" value={targetId} /> : null}
      {registrationId ? <input type="hidden" name="registrationId" value={registrationId} /> : null}
      {leagueAccountId ? <input type="hidden" name="leagueAccountId" value={leagueAccountId} /> : null}
      {externalUserId ? <input type="hidden" name="externalUserId" value={externalUserId} /> : null}
      {askRegistrationId ? (
        <p className={fields.field}>
          <label className={fields.label}>
            {it.lcsPassRegistrationId}
            <input name="registrationId" className={fields.input} autoComplete="off" />
          </label>
        </p>
      ) : null}
      {askUnlink ? (
        <>
          <p className={fields.field}>
            <label className={fields.label}>
              leagueAccountId
              <input name="leagueAccountId" className={fields.input} autoComplete="off" />
            </label>
          </p>
          <p className={fields.field}>
            <label className={fields.label}>
              externalUserId
              <input name="externalUserId" className={fields.input} autoComplete="off" />
            </label>
          </p>
        </>
      ) : null}
      {askLeonessaUnlink ? (
        <p className={fields.field}>
          <label className={fields.label}>
            leonessaUserId
            <input name="leonessaUserId" className={fields.input} autoComplete="off" />
          </label>
        </p>
      ) : null}
      <PendingSubmitButton idle={idle} pendingLabel={it.saving} variant={variant} />
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
    </form>
  );
}
