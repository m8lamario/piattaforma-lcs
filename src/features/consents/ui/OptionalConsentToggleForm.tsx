"use client";

import { useActionState } from "react";
import { setOptionalConsentAction } from "@/features/consents/actions";
import { ActionError } from "@/shared/ui/ActionError";
import { Button } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";

type Props = {
  code: string;
  accepted: boolean;
  disabled?: boolean;
};

export function OptionalConsentToggleForm({ code, accepted, disabled }: Props) {
  const [state, action, pending] = useActionState(setOptionalConsentAction, undefined);
  return (
    <form action={action}>
      {state?.error ? <ActionError error={state.error} code={state.code} /> : null}
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="accepted" value={accepted ? "false" : "true"} />
      <Button type="submit" variant="quiet" disabled={pending || disabled}>
        {pending ? it.saving : accepted ? it.consentsDeactivate : it.consentsActivate}
      </Button>
    </form>
  );
}
