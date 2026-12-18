"use client";

import { useActionState } from "react";
import { adminResendGuardianEmailAction } from "@/features/admin/actions";
import { ActionError } from "@/shared/ui/ActionError";
import { PendingSubmitButton } from "@/shared/ui/PendingSubmitButton";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";

type Target = {
  kind: "enrollment" | "publication";
  title: string;
  name: string;
  email: string;
  canSend: boolean;
  unavailableHint?: string;
};

type Props = {
  registrationId: string;
  profileId: string;
  primary?: Target | null;
  secondary?: Target | null;
};

function ResendRow({
  registrationId,
  profileId,
  target,
}: {
  registrationId: string;
  profileId: string;
  target: Target;
}) {
  const [state, action] = useActionState(adminResendGuardianEmailAction, undefined);
  const sent = state && "sent" in state && state.sent;

  return (
    <div className={fields.group}>
      <p className={fields.legend}>{target.title}</p>
      <p className={fields.help}>
        <strong>
          {target.name.trim() || target.email}
        </strong>
        {" · "}
        {target.email}
      </p>
      {sent ? (
        <p className={`${fields.banner} ${fields.bannerOk}`} role="status">
          {it.guardianAdminResendDone.replace("{email}", state.email)}
        </p>
      ) : null}
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
      {target.canSend ? (
        <form className={fields.formCompact} action={action}>
          <input type="hidden" name="registrationId" value={registrationId} />
          <input type="hidden" name="profileId" value={profileId} />
          <input type="hidden" name="kind" value={target.kind} />
          <PendingSubmitButton
            idle={it.guardianAdminResendSubmit}
            pendingLabel={it.guardianAdminResendPending}
            variant="secondary"
            icon="mail"
          />
        </form>
      ) : (
        <p className={fields.help}>{target.unavailableHint ?? it.guardianAdminResendUnavailable}</p>
      )}
    </div>
  );
}

export function AdminGuardianEmailResend({
  registrationId,
  profileId,
  primary = null,
  secondary = null,
}: Props) {
  return (
    <div className={fields.form}>
      <h2 className={fields.heading}>{it.guardianAdminResendTitle}</h2>
      <p className={fields.help}>{it.guardianAdminResendHelp}</p>
      {primary ? <ResendRow registrationId={registrationId} profileId={profileId} target={primary} /> : null}
      {secondary ? <ResendRow registrationId={registrationId} profileId={profileId} target={secondary} /> : null}
    </div>
  );
}
