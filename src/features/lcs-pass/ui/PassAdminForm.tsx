"use client";

import { useActionState } from "react";
import { ActionError } from "@/shared/ui/ActionError";
import { PendingSubmitButton } from "@/shared/ui/PendingSubmitButton";
import { it } from "@/shared/i18n/it";
import type { ActionFailure } from "@/shared/errors";
import type { ButtonVariant } from "@/shared/ui/Button";

type Props = {
  action: (
    prev: ActionFailure | undefined,
    formData: FormData,
  ) => Promise<ActionFailure | Record<string, never>>;
  editionId?: string;
  targetId?: string;
  idle: string;
  variant?: ButtonVariant;
};

export function PassAdminForm({ action, editionId, targetId, idle, variant }: Props) {
  const [state, formAction] = useActionState(action, undefined);
  return (
    <form action={formAction}>
      {editionId ? <input type="hidden" name="editionId" value={editionId} /> : null}
      {targetId ? <input type="hidden" name="targetId" value={targetId} /> : null}
      <PendingSubmitButton idle={idle} pendingLabel={it.saving} variant={variant} />
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
    </form>
  );
}
