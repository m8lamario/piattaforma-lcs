"use client";

import { useActionState } from "react";
import { requestOwnedPassLinkAction } from "@/features/lcs-pass/actions";
import { Button } from "@/shared/ui/Button";
import { ActionError } from "@/shared/ui/ActionError";
import { it } from "@/shared/i18n/it";
import styles from "./PassButton.module.css";

type Props = {
  registrationId: string;
  walletPreferred?: boolean;
};

export function PassButton({ registrationId, walletPreferred = true }: Props) {
  const [state, formAction, pending] = useActionState(
    async (prev: Awaited<ReturnType<typeof requestOwnedPassLinkAction>> | undefined, formData: FormData) => {
      const result = await requestOwnedPassLinkAction(prev, formData);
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
        {pending ? it.lcsPassOpening : walletPreferred ? it.lcsPassAddWallet : it.lcsPassOpenWeb}
      </Button>
      <p className={styles.help}>{it.lcsPassButtonHelp}</p>
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}
    </form>
  );
}
