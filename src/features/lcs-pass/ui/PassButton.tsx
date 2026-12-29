"use client";

import { useActionState } from "react";
import { activateOwnedPassAction, requestOwnedPassLinkAction } from "@/features/lcs-pass/actions";
import { Button } from "@/shared/ui/Button";
import { ActionError } from "@/shared/ui/ActionError";
import { it } from "@/shared/i18n/it";
import styles from "./PassButton.module.css";

type Props = {
  registrationId: string;
  walletPreferred?: boolean;
  mode?: "open" | "activate";
};

export function PassButton({ registrationId, walletPreferred = true, mode = "open" }: Props) {
  const [state, formAction, pending] = useActionState(
    async (
      prev: Awaited<ReturnType<typeof requestOwnedPassLinkAction | typeof activateOwnedPassAction>> | undefined,
      formData: FormData,
    ) => {
      if (mode === "activate") {
        return activateOwnedPassAction(prev as never, formData);
      }
      const result = await requestOwnedPassLinkAction(prev as never, formData);
      if ("url" in result && result.url) {
        window.location.assign(result.url);
      }
      return result;
    },
    undefined,
  );

  return (
    <form action={formAction} className={styles.wrap}>
      <input type="hidden" name="registrationId" value={registrationId} />
      <Button type="submit" variant="accent" icon="link" disabled={pending} aria-busy={pending}>
        {pending
          ? it.lcsPassOpening
          : mode === "activate"
            ? it.lcsPassActivate
            : walletPreferred
              ? it.lcsPassAddWallet
              : it.lcsPassOpenWeb}
      </Button>
      <p className={styles.help}>{mode === "activate" ? it.lcsPassActivateHelp : it.lcsPassButtonHelp}</p>
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
      {state && "activated" in state && state.activated ? <p className={styles.help}>{it.lcsPassActivated}</p> : null}
    </form>
  );
}
