"use client";

import { useActionState } from "react";
import { uploadMedicalCertificateForPlayerAction } from "@/features/documents/actions";
import {
  medicalAdminConfirm,
  medicalKindLabel,
  type MedicalCertificateKind,
} from "@/features/documents/domain/medicalRequirement";
import { ActionError } from "@/shared/ui/ActionError";
import { FileDropzone } from "@/shared/ui/FileDropzone";
import { PendingSubmitButton } from "@/shared/ui/PendingSubmitButton";
import { MAX_UPLOAD_BYTES } from "@/shared/config/app";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";

type Props = {
  profileId: string;
  requiredKind: MedicalCertificateKind;
  existingFilename?: string | null;
};

export function AdminMedicalUploadForm({ profileId, requiredKind, existingFilename }: Props) {
  const [state, action, pending] = useActionState(uploadMedicalCertificateForPlayerAction, undefined);
  const maxMb = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
  const dateId = requiredKind === "NON_COMPETITIVE" ? "issuedAt" : "expiresAt";

  return (
    <form className={fields.form} action={action} aria-busy={pending}>
      <p className={fields.legend}>{it.adminUploadForPlayerTitle}</p>
      <p className={fields.help}>
        {it.adminUploadForPlayerHelp} {existingFilename ? it.adminUploadForPlayerReplace : null}
      </p>
      <p className={fields.help}>
        {it.medicalRequiredKind}: <strong>{medicalKindLabel(requiredKind)}</strong>
      </p>
      {state?.error ? <ActionError error={state.error} code={state.code} /> : null}
      <input type="hidden" name="profileId" value={profileId} />
      <FileDropzone
        id="admin-medical-file"
        name="file"
        label={existingFilename ? it.replaceFile : it.uploadFile}
        help={`${it.medicalAccept} ${maxMb} MB.`}
        accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
        maxBytes={MAX_UPLOAD_BYTES}
        required
        disabled={pending}
        uploading={pending}
        existingName={existingFilename}
        copy={{
          invalidType: it.fileDropInvalidType,
          tooLarge: it.fileDropTooLarge,
          existing: it.fileExisting,
          selected: it.fileSelected,
          uploading: it.fileUploading,
          drop: it.fileDropDrop,
          hint: it.fileDropHint,
          browse: it.fileDropBrowse,
          loading: it.loadingUpload,
        }}
      />
      <div className={fields.field}>
        <label className={fields.label} htmlFor={dateId}>
          {requiredKind === "NON_COMPETITIVE" ? it.adminVisitDate : it.adminExpiry}
        </label>
        <input
          id={dateId}
          name={dateId}
          type="date"
          className={fields.input}
          required
          disabled={pending}
        />
        {requiredKind === "NON_COMPETITIVE" ? (
          <p className={fields.help}>{it.adminVisitDateHelpNON_COMPETITIVE}</p>
        ) : null}
      </div>
      <label className={fields.radio} htmlFor="admin-medical-kind-confirm">
        <input id="admin-medical-kind-confirm" type="checkbox" name="kindConfirm" value="on" required />
        {medicalAdminConfirm(requiredKind)}
      </label>
      <PendingSubmitButton
        idle={it.adminUploadForPlayerSubmit}
        pendingLabel={it.adminUploadForPlayerPending}
        disabled={pending}
      />
    </form>
  );
}
