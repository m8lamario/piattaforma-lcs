"use client";

import { useActionState, useCallback, useState } from "react";
import { confirmMajorityConsentsAction } from "@/features/consents/actions";
import type { ConsentBoxDef } from "@/features/consents/domain/boxes";
import { ActionError } from "@/shared/ui/ActionError";
import { Button } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import { ConsentBoxList } from "./ConsentBoxList";
import { LegalReader } from "./LegalReader";
import styles from "./ConsentForm.module.css";
import type { ConsentDocumentView } from "./consentDocument";

type Props = {
  documents: ConsentDocumentView[];
  boxes: ConsentBoxDef[];
  defaults: Record<string, boolean>;
  disabled?: boolean;
};

export function MajorityConsentReviewForm({ documents, boxes, defaults, disabled }: Props) {
  const [state, action, pending] = useActionState(confirmMajorityConsentsAction, undefined);
  const [readSlugs, setReadSlugs] = useState<Record<string, boolean>>({});
  const [boxValues, setBoxValues] = useState<Record<string, boolean>>(() => ({
    ...defaults,
    M1: false,
  }));
  const allRead = documents.every((document) => readSlugs[document.slug]);
  const markRead = useCallback((slug: string) => {
    setReadSlugs((current) => ({ ...current, [slug]: true }));
  }, []);

  if (state && "done" in state && state.done) {
    return <p className={`${fields.banner} ${fields.bannerOk}`}>{it.majorityReviewDone}</p>;
  }

  return (
    <form className={fields.form} action={action} aria-busy={pending}>
      <h2 className={fields.heading}>{it.majorityReviewTitle}</h2>
      <p className={fields.help}>{it.majorityReviewHelp}</p>
      {state && "error" in state && state.error ? <ActionError error={state.error} code={state.code} /> : null}

      {documents.map((document) => (
        <article key={document.slug} className={styles.block}>
          <LegalReader
            document={document}
            read={Boolean(readSlugs[document.slug])}
            onRead={() => markRead(document.slug)}
          />
          <input type="hidden" name={`version:${document.slug}`} value={document.versionId} />
          <label className={styles.check} htmlFor={`accept-${document.slug}`}>
            <input
              id={`accept-${document.slug}`}
              type="checkbox"
              name={`accept:${document.slug}`}
              disabled={pending || disabled || !readSlugs[document.slug]}
            />
            {it.consentAcceptLabel} {document.version}
          </label>
        </article>
      ))}

      <ConsentBoxList
        boxes={boxes}
        values={boxValues}
        disabled={pending || disabled || !allRead}
        grouped
        onToggle={(code, accepted) => setBoxValues((current) => ({ ...current, [code]: accepted }))}
      />

      <div className={fields.actions}>
        <Button type="submit" disabled={pending || disabled || !allRead}>
          {pending ? it.saving : it.majorityReviewSubmit}
        </Button>
      </div>
    </form>
  );
}
