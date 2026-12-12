"use client";

import { useActionState } from "react";
import { restorePlayerAction } from "@/features/admin/actions";
import { ActionError } from "@/shared/ui/ActionError";
import { PendingSubmitButton } from "@/shared/ui/PendingSubmitButton";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";

type Props = {
  registrationId: string;
  rosterLocked: boolean;
  staff?: boolean;
  teamLabel?: string;
  compact?: boolean;
};

export function RestorePlayerForm({ registrationId, rosterLocked, staff = false, teamLabel, compact = false }: Props) {
  const [state, action] = useActionState(restorePlayerAction, undefined);
  if (state && "ok" in state && state.ok) {
    return (
      <p className={`${fields.banner} ${fields.bannerOk}`} role="status">
        {it.adminRestoreDone}
      </p>
    );
  }

  return (
    <form action={action} className={compact ? fields.formCompact : fields.form}>
      {compact ? null : (
        <h2 className={fields.heading}>{staff ? it.adminRestoreTitleStaff : it.adminRestoreTitle}</h2>
      )}
      {teamLabel ? <p className={fields.help}>{teamLabel}</p> : null}
      {compact ? null : <p className={fields.help}>{staff ? it.adminRestoreHelpStaff : it.adminRestoreHelp}</p>}
      {rosterLocked ? (
        <p className={fields.help}>{it.adminRestoreLocked}</p>
      ) : (
        <>
          {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
          <input type="hidden" name="registrationId" value={registrationId} />
          <label className={fields.radio} htmlFor={`restore-confirm-${registrationId}`}>
            <input id={`restore-confirm-${registrationId}`} type="checkbox" name="confirm" value="on" required />
            {it.adminRestoreConfirm}
          </label>
          <div className={fields.actions}>
            <PendingSubmitButton
              idle={staff ? it.adminRestoreSubmitStaff : it.adminRestoreSubmit}
              pendingLabel={it.adminRestorePending}
            />
          </div>
        </>
      )}
    </form>
  );
}
