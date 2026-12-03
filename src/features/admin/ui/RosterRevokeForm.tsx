"use client";

import { useActionState } from "react";
import { revokeRosterConfirmationAction } from "@/features/admin/actions";
import { ActionError } from "@/shared/ui/ActionError";
import { Button } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";

export function RosterRevokeForm({ teamId }: { teamId: string }) {
  const [state, action, pending] = useActionState(revokeRosterConfirmationAction, undefined);

  if (state && "ok" in state && state.ok) {
    return (
      <p className={fields.bannerOk} role="status">
        {it.adminRosterRevoked}
      </p>
    );
  }

  return (
    <form action={action} className={fields.form} noValidate aria-busy={pending}>
      <input type="hidden" name="teamId" value={teamId} />
      <p className={fields.help}>{it.adminRosterRevokeHelp}</p>
      <div className={fields.field}>
        <label className={fields.label} htmlFor="roster-revoke-reason">
          {it.adminRosterRevokeReason}
        </label>
        <textarea
          id="roster-revoke-reason"
          name="reason"
          className={fields.textarea}
          required
          minLength={8}
          maxLength={500}
          disabled={pending}
        />
      </div>
      {state && "error" in state && state.error ? (
        <ActionError error={state.error} code={"code" in state ? state.code : undefined} />
      ) : null}
      <div className={fields.actions}>
        <Button type="submit" variant="danger" disabled={pending} aria-busy={pending}>
          {pending ? it.adminRosterRevoking : it.adminRosterRevokeSubmit}
        </Button>
      </div>
    </form>
  );
}
