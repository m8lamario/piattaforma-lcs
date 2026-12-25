import { redirect } from "next/navigation";
import { after } from "next/server";
import { canReadMedicalFile } from "@/features/admin-view/domain/policy";
import { requirePageUser } from "@/shared/authz/requestIdentity";
import { loadAppShell } from "@/shared/ui/loadAppShell";
import { authorize } from "@/shared/authz/authorize";
import { GuardianForm } from "@/features/players/ui/GuardianForm";
import { GuardianEmailPanel } from "@/features/players/ui/GuardianEmailPanel";
import { GuardianEmailAlert } from "@/features/consents/ui/GuardianEmailAlert";
import { loadGuardianEmailPageView } from "@/features/consents/data/guardianEmail";
import { PersonalDataForm } from "@/features/players/ui/PersonalDataForm";
import { loadPlayerWorkspace } from "@/features/registrations/data/workspace";
import { isPaymentCovered, isTerminalRegistrationStatus } from "@/features/registrations/domain/requirements";
import {
  gateWizardStep,
  isWizardStepId,
  visibleWizardSteps,
} from "@/features/registrations/domain/wizard";
import { getCurrentLegalVersions } from "@/features/consents/data/legal";
import { MEDIA_RELEASE_SLUG, privacySlugsFor } from "@/features/consents/domain/pack";
import { CONSENT_BOXES, mediaFormBoxes, privacyExtraBoxes, withoutHealthConsent } from "@/features/consents/domain/boxes";
import { maybeSendC1Reminder } from "@/features/consents/data/tokens";
import { maybeSendGuardianReminder } from "@/features/consents/data/guardianAuth";
import { toConsentDocumentView } from "@/features/consents/ui/consentDocumentView";
import { MediaConsentForm } from "@/features/consents/ui/MediaConsentForm";
import { PrivacyConsentForm } from "@/features/consents/ui/PrivacyConsentForm";
import { GuardianWaitingView } from "@/features/consents/ui/GuardianWaitingView";
import { EmailVerifyNotice } from "@/features/auth/ui/EmailVerifyNotice";
import { MedicalUploadForm } from "@/features/documents/ui/MedicalUploadForm";
import { PlayerPaymentForm } from "@/features/payments/ui/PlayerPaymentForm";
import { formatEuro, resolveParticipantFee } from "@/features/payments/domain/fees";
import { PlaceholderStep } from "@/features/registrations/ui/PlaceholderStep";
import { SummaryStep } from "@/features/registrations/ui/SummaryStep";
import { WizardShell } from "@/features/registrations/ui/WizardShell";
import { WindowNotice } from "@/features/registrations/ui/WindowNotice";
import { isRegistrationWindowOpen } from "@/features/registrations/domain/window";
import { it } from "@/shared/i18n/it";
import {
  medicalKindLabel,
  medicalStepBox,
  parseMedicalCertificateKind,
} from "@/features/documents/domain/medicalRequirement";
import fields from "@/shared/ui/form.module.css";

type Props = {
  params: Promise<{ step: string }>;
};

export default async function WizardStepPage({ params }: Props) {
  const { step: raw } = await params;
  const identity = await requirePageUser(`/area/registrazione/${raw}`);
  const userId = identity.subjectUserId;

  const [shell, workspace] = await Promise.all([
    loadAppShell(userId),
    loadPlayerWorkspace(userId),
  ]);
  if (!workspace) redirect("/area");

  const allowed = authorize(shell.actor ?? identity.subjectActor, "registration:read", {
    ownerUserId: userId,
    teamId: workspace.registration.teamId,
  });
  if (!allowed.allow) redirect("/area");
  if (isTerminalRegistrationStatus(workspace.registration.status)) {
    redirect("/area");
  }

  if (!isWizardStepId(raw)) {
    redirect("/area/registrazione");
  }

  const gated = gateWizardStep(raw, workspace.checklist);
  if (gated !== raw) {
    redirect(`/area/registrazione/${gated}`);
  }

  if (!identity.view) {
    after(() => {
      void maybeSendC1Reminder(workspace.registration.id).catch(() => undefined);
      void maybeSendGuardianReminder(workspace.registration.id).catch(() => undefined);
    });
  }

  const pendingOtherParent =
    workspace.publication.status === "pending_other_parent" &&
    workspace.guardianAuthorization === "authorized";
  const steps = visibleWizardSteps(workspace.checklist);
  const privacySlugs = privacySlugsFor(workspace.evidence.isMinor);
  const legalVersions =
    raw === "privacy"
      ? await getCurrentLegalVersions(privacySlugs)
      : raw === "liberatorie"
        ? await getCurrentLegalVersions([MEDIA_RELEASE_SLUG])
        : [];
  const guardianEmails =
    raw === "tutore" && workspace.evidence.isMinor
      ? await loadGuardianEmailPageView({
          registrationId: workspace.registration.id,
          primaryEmail: workspace.guardian?.email,
          secondaryEmail: workspace.secondGuardian?.email,
          enrollmentOpen:
            workspace.guardianAuthorization === "pending" ||
            (workspace.guardianAuthorization === "none" && Boolean(workspace.guardian?.email)),
          publicationOpen: workspace.publication.status === "pending_other_parent",
        })
      : null;
  const toView = (slug: string) => {
    const version = legalVersions.find((entry) => entry.legalDocument.slug === slug);
    if (!version) return null;
    return toConsentDocumentView({
      slug,
      title: version.legalDocument.title,
      version: version.version,
      versionId: version.id,
      body: version.body,
    });
  };

  let body;
  switch (raw) {
    case "dati":
      body = workspace.registration.rosterLocked ? (
        <p className={`${fields.banner} ${fields.bannerInfo}`}>{it.rosterLockedNotice}</p>
      ) : (
        <PersonalDataForm
          email={workspace.user.email}
          defaults={workspace.profile}
          registrationId={workspace.registration.id}
          identityConflict={workspace.identityConflict}
          requireShirtSize={workspace.registration.category === "PLAYER"}
        />
      );
      break;
    case "tutore":
      body = workspace.registration.rosterLocked ? (
        <p className={`${fields.banner} ${fields.bannerInfo}`}>{it.rosterLockedNotice}</p>
      ) : (
        <>
          <GuardianForm
            defaults={{
              firstName: workspace.guardian?.firstName ?? "",
              lastName: workspace.guardian?.lastName ?? "",
              relationship: workspace.guardian?.relationship ?? "GENITORE",
              email: workspace.guardian?.email ?? "",
              phone: workspace.guardian?.phone ?? "",
              g3: workspace.g3,
              secondFirstName: workspace.secondGuardian?.firstName ?? "",
              secondLastName: workspace.secondGuardian?.lastName ?? "",
              secondEmail: workspace.secondGuardian?.email ?? "",
            }}
            publicationOpen={pendingOtherParent}
            secondaryDelivery={
              guardianEmails?.secondaryPanel
                ? {
                    email: guardianEmails.secondaryPanel.email,
                    deliveryState: guardianEmails.secondaryPanel.delivery.state,
                    remainingResends: guardianEmails.secondaryPanel.delivery.remainingResends,
                    contactSupport: guardianEmails.secondaryPanel.delivery.contactSupport,
                    resendAvailableAt:
                      guardianEmails.secondaryPanel.delivery.resendAvailableAt?.toISOString() ?? null,
                  }
                : null
            }
          />
          {guardianEmails ? (
            <GuardianEmailAlert notices={guardianEmails.notices.filter((notice) => notice.kind === "primary")} here />
          ) : null}
          {guardianEmails?.primaryPanel ? (
            <GuardianEmailPanel
              email={guardianEmails.primaryPanel.email}
              deliveryState={guardianEmails.primaryPanel.delivery.state}
              remainingResends={guardianEmails.primaryPanel.delivery.remainingResends}
              contactSupport={guardianEmails.primaryPanel.delivery.contactSupport}
              resendAvailableAt={guardianEmails.primaryPanel.delivery.resendAvailableAt?.toISOString() ?? null}
            />
          ) : null}
        </>
      );
      break;
    case "certificato": {
      const deadline = workspace.sportEligibility.uploadDeadline;
      const deadlineLabel = deadline
        ? deadline.toLocaleDateString("it-IT", { dateStyle: "long" })
        : null;
      const requiredKind = parseMedicalCertificateKind(workspace.registration.medicalCertificateKind);
      body = (
        <>
          <div className={`${fields.banner} ${fields.bannerInfo}`}>
            <p>
              {it.medicalRequiredKind}: <strong>{medicalKindLabel(requiredKind)}</strong>
            </p>
            <p>{medicalStepBox(requiredKind, deadlineLabel)}</p>
            <p className={fields.help}>{it.termsPointerMedical}</p>
          </div>
          <MedicalUploadForm
            document={workspace.medicalDocument}
            requiredKind={requiredKind}
            readOnly={Boolean(identity.view)}
            allowFileOpen={canReadMedicalFile({
              viewing: Boolean(identity.view),
              viewerAllowed: authorize(identity.sessionActor, "document:read_file", {
                ownerUserId: userId,
                teamId: workspace.registration.teamId,
              }).allow,
              subjectAllowed: true,
            })}
          />
        </>
      );
      break;
    }
    case "privacy": {
      const documents = privacySlugs
        .map(toView)
        .filter((item): item is NonNullable<ReturnType<typeof toView>> => item !== null);
      const extraBoxes = privacyExtraBoxes(
        workspace.evidence.isMinor,
        workspace.partnersPublished,
        workspace.registration.category,
      );
      const currentBoxes = Object.fromEntries(workspace.choices.map((row) => [row.code, row.accepted]));
      if (workspace.evidence.isMinor) {
        const waitBoxes = withoutHealthConsent(
          CONSENT_BOXES.filter(
            (box) => box.path !== "adult" && (box.step === "privacy" || box.step === "guardian"),
          ).filter((box) => !box.partnersOnly || workspace.partnersPublished),
          workspace.registration.category,
        );
        body =
          documents.length === privacySlugs.length ? (
            <GuardianWaitingView
              status={workspace.guardianAuthorization}
              documents={documents}
              boxes={waitBoxes}
              currentBoxes={currentBoxes}
              medicalKind={parseMedicalCertificateKind(workspace.registration.medicalCertificateKind)}
              pendingOtherParent={pendingOtherParent}
            />
          ) : (
            <PlaceholderStep title={it.stepPrivacy} body={it.placeholderPrivacy} />
          );
        break;
      }
      body =
        documents.length === privacySlugs.length ? (
          <PrivacyConsentForm
            documents={documents}
            extraBoxes={extraBoxes}
            currentBoxes={currentBoxes}
            registrationId={workspace.registration.id}
            medicalKind={parseMedicalCertificateKind(workspace.registration.medicalCertificateKind)}
          />
        ) : (
          <PlaceholderStep title={it.stepPrivacy} body={it.placeholderPrivacy} />
        );
      break;
    }
    case "liberatorie": {
      const media = toView(MEDIA_RELEASE_SLUG);
      const uses = mediaFormBoxes(workspace.evidence.isMinor, workspace.needsMediaAgreement);
      const currentUses = Object.fromEntries(workspace.choices.map((row) => [row.code, row.accepted]));
      if (workspace.evidence.isMinor) {
        const mediaUses = uses.filter((box) => box.code !== "G14");
        const g14 = uses.filter((box) => box.code === "G14");
        body = media ? (
          <>
            <GuardianWaitingView
              status={workspace.guardianAuthorization}
              documents={[media]}
              boxes={mediaUses}
              currentBoxes={currentUses}
              medicalKind={parseMedicalCertificateKind(workspace.registration.medicalCertificateKind)}
              pendingOtherParent={pendingOtherParent}
            />
            {g14.length > 0 ? (
              <MediaConsentForm document={media} uses={g14} currentUses={currentUses} submitted={Boolean(currentUses.G14)} />
            ) : null}
          </>
        ) : (
          <PlaceholderStep title={it.stepLiberatorie} body={it.placeholderMedia} />
        );
        break;
      }
      body = media ? (
        <MediaConsentForm
          document={media}
          uses={uses}
          currentUses={currentUses}
          submitted={workspace.evidence.mediaDecision === "submitted"}
        />
      ) : (
        <PlaceholderStep title={it.stepLiberatorie} body={it.placeholderMedia} />
      );
      break;
    }
    case "pagamento": {
      const presented = resolveParticipantFee({
        category: workspace.registration.category,
        paymentMode: workspace.registration.paymentMode,
        teamPlayerFeeCents: workspace.registration.playerFeeCents,
        teamStaffFeeCents: workspace.registration.staffFeeCents,
        editionPlayerFee: workspace.registration.playerFeeAmount,
        editionStaffFee: workspace.registration.staffFeeAmount,
      });
      body = (
        <PlayerPaymentForm
          covered={isPaymentCovered(workspace.evidence.payment)}
          waived={presented.status === "free"}
          teamOnly={presented.status === "not_due"}
          amountLabel={presented.status === "ready" ? formatEuro(presented.cents) : null}
          missing={presented.status === "missing"}
          currency={workspace.registration.currency}
          coveredByRep={workspace.evidence.payment.coveredByTeamBatch}
          batchOpen={workspace.evidence.payment.batchOpen}
        />
      );
      break;
    }
    case "riepilogo":
      body = (
        <SummaryStep
          checklist={workspace.checklist}
          isMinor={workspace.evidence.isMinor}
          guardianStatus={workspace.guardianAuthorization}
          choices={workspace.choices}
        />
      );
      break;
  }

  const editionWindow = {
    isActive: workspace.registration.isActive,
    registrationOpensAt: workspace.registration.registrationOpensAt,
    registrationClosesAt: workspace.registration.registrationClosesAt,
  };

  return (
    <>
      {isRegistrationWindowOpen(editionWindow) ? null : <WindowNotice edition={editionWindow} />}
      {!workspace.user.emailVerified ? <EmailVerifyNotice /> : null}
      <WizardShell
        step={raw}
        steps={steps}
        checklist={workspace.checklist}
        medicalKind={parseMedicalCertificateKind(workspace.registration.medicalCertificateKind)}
      >
        {body}
      </WizardShell>
    </>
  );
}
