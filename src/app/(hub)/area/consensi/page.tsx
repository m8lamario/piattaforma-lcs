import { redirect } from "next/navigation";
import { after } from "next/server";
import { requirePageUser } from "@/shared/authz/requestIdentity";
import { maybeSendC1Reminder } from "@/features/consents/data/tokens";
import { getCurrentLegalVersions } from "@/features/consents/data/legal";
import { CONSENT_BOXES, boxesFor, isBoxActive, latestChoices, revocableCodes } from "@/features/consents/domain/boxes";
import {
  majorityReviewOptionalBoxes,
  majorityReviewRequiredBoxes,
} from "@/features/consents/domain/majority";
import { MEDIA_RELEASE_SLUG, privacySlugsFor } from "@/features/consents/domain/pack";
import { ConsentsManager } from "@/features/consents/ui/ConsentsManager";
import { MajorityNoticeBanner } from "@/features/consents/ui/MajorityNoticeBanner";
import { PublicationChips } from "@/features/consents/ui/PublicationChips";
import { toConsentDocumentView } from "@/features/consents/ui/consentDocumentView";
import { loadPlayerWorkspace } from "@/features/registrations/data/workspace";
import { PageHeader } from "@/shared/ui/PageHeader";
import { it } from "@/shared/i18n/it";
import styles from "./page.module.css";

export default async function ConsentsPage() {
  const identity = await requirePageUser("/area/consensi");
  const workspace = await loadPlayerWorkspace(identity.subjectUserId);
  if (!workspace) redirect("/area");
  const pending = workspace.majorityState === "majority_review_pending";
  if (!identity.view && workspace.evidence.isMinor) {
    after(() => maybeSendC1Reminder(workspace.registration.id).catch(() => undefined));
  }

  const map = latestChoices(workspace.choices);
  const revocable = new Set(
    revocableCodes(workspace.evidence.isMinor, workspace.partnersPublished, pending).map((box) => box.code),
  );
  const togglable = new Set(
    !workspace.evidence.isMinor && !pending
      ? majorityReviewOptionalBoxes(workspace.partnersPublished)
      : [],
  );
  const rows = boxesFor({
    isMinor: workspace.evidence.isMinor,
    partnersPublished: workspace.partnersPublished,
  })
    .filter(
      (box) =>
        box.step !== "email" || latestChoices(workspace.choices).has("C1") || workspace.g3 === "OTHER_PARENT",
    )
    .map((box) => {
      const latest = map.get(box.code);
      const active = isBoxActive(box.code, {
        isMinor: workspace.evidence.isMinor,
        needsAgreement: workspace.needsMediaAgreement,
        map,
        marketingOptIn: workspace.marketingOptIn,
        pendingReview: pending,
      });
      return {
        box,
        accepted: latest?.accepted === true,
        active,
        value: latest?.value,
        revocable: revocable.has(box.code) && latest?.accepted === true,
        togglable: togglable.has(box.code),
      };
    });

  const reviewCodes = pending
    ? [
        ...majorityReviewRequiredBoxes(workspace.registration.category, workspace.partnersPublished),
        ...majorityReviewOptionalBoxes(workspace.partnersPublished),
      ]
    : [];
  const reviewBoxes = CONSENT_BOXES.filter((box) => reviewCodes.includes(box.code));
  const reviewDocuments = pending
    ? (
        await getCurrentLegalVersions([...privacySlugsFor(false), MEDIA_RELEASE_SLUG])
      ).map((version) =>
        toConsentDocumentView({
          slug: version.legalDocument.slug,
          title: version.legalDocument.title,
          version: version.version,
          versionId: version.id,
          body: version.body,
        }),
      )
    : [];
  const reviewDefaults: Record<string, boolean> = {};
  for (const [code, value] of Object.entries(workspace.inheritedDefaults)) {
    if (code !== "fullSurname") reviewDefaults[code] = Boolean(value);
  }

  return (
    <main className={styles.main}>
      <PageHeader
        title={it.consentsTitle}
        description={it.consentsHelp}
        aside={
          <div className={styles.publication}>
            <span className={styles.publicationLabel}>{it.consentsPublicationLabel}</span>
            <div className={styles.chips}>
              <PublicationChips flags={workspace.publication} />
            </div>
          </div>
        }
      />
      {pending ? <MajorityNoticeBanner href="/area/consensi" /> : null}
      <ConsentsManager
        rows={rows}
        majorityState={workspace.majorityState}
        guardianHistory={workspace.choiceHistory}
        reviewDefaults={reviewDefaults}
        reviewBoxes={reviewBoxes}
        reviewDocuments={reviewDocuments}
        reviewDisabled={Boolean(identity.view)}
      />
    </main>
  );
}
