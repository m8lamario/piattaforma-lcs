import { notFound } from "next/navigation";
import Link from "next/link";
import { getPlayerAdmin, listRemovedRegistrations } from "@/features/admin/data/catalog";
import { RemovedFromTeamList } from "@/features/admin/ui/RemovedFromTeamList";
import { loadPlayerWorkspace } from "@/features/registrations/data/workspace";
import { registrationStatusLabel } from "@/features/registrations/domain/statusCopy";
import { prisma } from "@/shared/lib/prisma";
import { AdminFrame } from "@/features/admin/ui/AdminFrame";
import { AccountLifecycleForm } from "@/features/admin/ui/AccountLifecycleForm";
import { AdminMedicalUploadForm } from "@/features/documents/ui/AdminMedicalUploadForm";
import { OpenDocumentButton } from "@/features/documents/ui/OpenDocumentButton";
import { PublicationChips } from "@/features/consents/ui/PublicationChips";
import { PageHeader } from "@/shared/ui/PageHeader";
import { StatusChip } from "@/shared/ui/StatusChip";
import { WithdrawForm } from "@/features/registrations/ui/WithdrawForm";
import { ResetGuardianAuthorizationForm } from "@/features/admin/ui/ResetGuardianAuthorizationForm";
import { AdminGuardianEmailResend } from "@/features/admin/ui/AdminGuardianEmailResend";
import { canAdminResendGuardianAuthorization } from "@/features/consents/domain/guardianAuth";
import {
  latestEnrollmentAuthorization,
  latestPublicationAuthorization,
} from "@/features/consents/data/guardianAuth";
import { authorize } from "@/shared/authz/authorize";
import { requireStaff } from "@/shared/authz/requireStaff";
import { shirtSizeLabel } from "@/features/players/domain/shirtSize";
import { medicalKindLabel, parseMedicalCertificateKind } from "@/features/documents/domain/medicalRequirement";
import { isMinor } from "@/features/players/domain/age";
import { it } from "@/shared/i18n/it";
import styles from "@/features/admin/ui/admin.module.css";

type Props = { params: Promise<{ id: string }> };

export default async function AdminPlayerPage({ params }: Props) {
  const [{ actor }, { id }] = await Promise.all([requireStaff("/admin/giocatori"), params]);
  const [profile, workspace, removed] = await Promise.all([
    getPlayerAdmin(id),
    prisma.playerProfile
      .findUnique({ where: { id }, select: { userId: true } })
      .then((row) => (row ? loadPlayerWorkspace(row.userId) : null)),
    listRemovedRegistrations({ playerProfileId: id }),
  ]);
  if (!profile) notFound();
  const registration = profile.registrations[0];
  const primaryGuardian =
    profile.guardians.find((row) => row.kind !== "SECONDARY") ?? profile.guardians[0] ?? null;
  const secondaryGuardian = profile.guardians.find((row) => row.kind === "SECONDARY") ?? null;
  const [enrollmentAuth, publicationAuth] = registration
    ? await Promise.all([
        latestEnrollmentAuthorization(registration.id),
        latestPublicationAuthorization(registration.id),
      ])
    : [null, null];
  const canResendGuardianEmail = authorize(actor, "platform:admin").allow;
  const document = registration?.documents[0];
  const canUploadForPlayer = Boolean(
    registration &&
      registration.category === "PLAYER" &&
      registration.status !== "WITHDRAWN" &&
      registration.status !== "REMOVED" &&
      authorize(actor, "document:upload_for_player", {
        ownerUserId: profile.user.id,
        teamId: registration.team.id,
      }).allow,
  );

  return (
    <AdminFrame path={`/admin/giocatori/${id}`} actor={actor}>
      <PageHeader
        kicker={registration?.category === "STAFF" ? it.categoryStaff : it.adminPlayer}
        title={`${profile.firstName} ${profile.lastName}`}
        aside={
          registration ? (
            <StatusChip tone={registration.status === "APPROVED" ? "complete" : "attention"}>
              {registrationStatusLabel(registration.status)}
            </StatusChip>
          ) : null
        }
      />

      <div className={styles.twoColGrid}>
        {/* Main Column: Anagrafica, Checklist, Consents */}
        <section className={styles.colMain}>
          <div className={styles.sideCard}>
            <h2 className={styles.sectionTitle}>{it.fieldGroupIdentity}</h2>
            <p className={styles.meta}>
              {it.email}: <strong>{profile.user.email}</strong>
            </p>
            <p className={styles.meta}>
              {it.birthDate}:{" "}
              <strong>
                {profile.birthDate
                  ? profile.birthDate.toLocaleDateString("it-IT", { timeZone: "UTC" })
                  : "—"}
              </strong>
            </p>
            {workspace ? (
              <p className={styles.meta}>
                {it.majorityBannerTitle}:{" "}
                <StatusChip
                  tone={
                    workspace.majorityState === "majority_review_pending"
                      ? "attention"
                      : workspace.majorityState === "majority_review_complete"
                        ? "complete"
                        : "neutral"
                  }
                >
                  {workspace.majorityState === "majority_review_pending"
                    ? it.majorityStatePending
                    : workspace.majorityState === "majority_review_complete"
                      ? it.majorityStateComplete
                      : workspace.majorityState === "adult_enrolled"
                        ? it.majorityStateAdultEnrolled
                        : workspace.majorityState === "adult_wizard"
                          ? it.majorityStateAdultWizard
                          : it.majorityStateMinor}
                </StatusChip>
              </p>
            ) : null}
            <p className={styles.meta}>
              {it.fiscalCode}: <strong>{profile.fiscalCode ?? "—"}</strong>
            </p>
            <p className={styles.meta}>
              {it.phone}: <strong>{profile.phone ?? "—"}</strong>
            </p>
            {registration?.category === "STAFF" ? null : (
              <p className={styles.meta}>
                {it.shirtSize}: <strong>{shirtSizeLabel(profile.shirtSize) ?? profile.shirtSize ?? "—"}</strong>
              </p>
            )}
            {primaryGuardian ? (
              <p className={styles.meta}>
                {it.guardianTitle}:{" "}
                <strong>
                  {primaryGuardian.firstName} {primaryGuardian.lastName}
                </strong>{" "}
                · {primaryGuardian.email}
              </p>
            ) : null}
            {secondaryGuardian ? (
              <p className={styles.meta}>
                {it.guardianAdminResendSecondary}:{" "}
                <strong>
                  {secondaryGuardian.firstName} {secondaryGuardian.lastName}
                </strong>{" "}
                · {secondaryGuardian.email}
              </p>
            ) : null}
            {registration ? (
              <p className={styles.meta}>
                {it.teamTitle}: <strong>{registration.team.edition.competition.name} · {registration.team.name}</strong>
              </p>
            ) : null}
          </div>

          {workspace ? (
            <div className={styles.sideCard}>
              <h2 className={styles.sectionTitle}>{it.navConsents}</h2>
              <p className={styles.meta} style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                <PublicationChips flags={workspace.publication} />
              </p>
              {workspace.choiceHistory.some((row) => row.code.startsWith("G") || row.code === "C1") ? (
                <>
                  <p className={styles.meta}>{it.majorityGuardianHistoryTitle}</p>
                  <ul className={styles.list}>
                    {workspace.choiceHistory
                      .filter((row) => row.code.startsWith("G") || row.code === "C1")
                      .map((row) => (
                        <li key={`${row.code}-${row.createdAt}`} className={styles.item}>
                          <strong>{row.code}</strong>
                          <StatusChip tone={row.accepted ? "complete" : "neutral"}>
                            {row.accepted ? it.consentsActive : it.consentsInactive}
                          </StatusChip>
                        </li>
                      ))}
                  </ul>
                </>
              ) : null}
              <ul className={styles.list}>
                {workspace.choices
                  .filter((row) => row.code === "T1" || row.code.startsWith("M"))
                  .map((row) => (
                    <li key={`${row.code}-${row.createdAt}`} className={styles.item}>
                      <strong>{row.code}</strong>
                      <StatusChip tone={row.accepted ? "complete" : "neutral"}>
                        {row.accepted ? it.consentsActive : it.consentsInactive}
                      </StatusChip>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {workspace ? (
            <div>
              <h2 className={styles.sectionTitle}>{it.checklistTitle}</h2>
              <ul className={styles.list}>
                {workspace.checklist
                  .filter((item) => item.status !== "not_applicable")
                  .map((item) => (
                    <li key={item.code} className={styles.item}>
                      <strong>{item.code}</strong>
                      <StatusChip tone={item.status === "complete" ? "complete" : item.status === "attention" ? "attention" : "todo"}>
                        {item.status}
                      </StatusChip>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {registration?.consentRecords.length ? (
            <div>
              <h2 className={styles.sectionTitle}>{it.consentVersion}</h2>
              <ul className={styles.list}>
                {registration.consentRecords.map((record) => (
                  <li key={record.id} className={styles.item}>
                    <span>
                      <strong>{record.legalDocumentVersion.legalDocument.title}</strong>
                      <span className={styles.meta}>
                        {record.legalDocumentVersion.version} · {record.acceptedAt.toLocaleString("it-IT")} ·{" "}
                        {record.accepted ? it.consentMediaAccept : it.consentMediaRefuse}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Side Column: Document review, Registration withdraw, Account lifecycle */}
        <aside className={styles.colSide}>
          <RemovedFromTeamList rows={removed} layout="player" />
          {registration?.category === "STAFF" ? (
            <div className={styles.sideCard}>
              <h2 className={styles.sectionTitle}>{it.stepCertificato}</h2>
              <p className={styles.meta}>{it.staffNoMedical}</p>
            </div>
          ) : registration?.category === "PLAYER" || document ? (
            <div className={styles.sideCard}>
              <h2 className={styles.sectionTitle}>{it.adminDocumentTitle}</h2>
              {registration ? (
                <p className={styles.meta}>
                  {it.medicalRequiredKind}:{" "}
                  <strong>
                    {medicalKindLabel(parseMedicalCertificateKind(registration.team.edition.medicalCertificateKind))}
                  </strong>
                </p>
              ) : null}
              {document ? (
                <>
                  <p className={styles.meta}>
                    {it.adminStatus}:{" "}
                    <StatusChip tone={document.status === "APPROVED" ? "complete" : "attention"}>{document.status}</StatusChip>
                  </p>
                  <p className={styles.meta}>{document.originalFilename}</p>
                  <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", marginTop: "var(--space-2)" }}>
                    <Link href={`/admin/documenti/${document.id}`} className={styles.item} style={{ padding: "var(--space-2) var(--space-3)", border: "1px solid var(--color-hairline)" }}>
                      <strong>{it.navAdminDocuments}</strong>
                    </Link>
                    <OpenDocumentButton documentId={document.id} />
                  </div>
                </>
              ) : null}
              {canUploadForPlayer && registration ? (
                <AdminMedicalUploadForm
                  profileId={id}
                  requiredKind={parseMedicalCertificateKind(registration.team.edition.medicalCertificateKind)}
                  existingFilename={document?.originalFilename ?? null}
                />
              ) : null}
            </div>
          ) : null}

          {registration &&
          registration.status !== "WITHDRAWN" &&
          registration.status !== "REMOVED" &&
          canResendGuardianEmail &&
          profile.birthDate &&
          isMinor(profile.birthDate) &&
          (primaryGuardian?.email || secondaryGuardian?.email) ? (
            <div className={styles.sideCard}>
              <AdminGuardianEmailResend
                registrationId={registration.id}
                profileId={id}
                primary={
                  primaryGuardian?.email
                    ? {
                        kind: "enrollment",
                        title: it.guardianAdminResendPrimary,
                        name: `${primaryGuardian.firstName} ${primaryGuardian.lastName}`.trim(),
                        email: primaryGuardian.email,
                        canSend: canAdminResendGuardianAuthorization(enrollmentAuth?.status),
                        unavailableHint: it.guardianAdminResendPrimaryUnavailable,
                      }
                    : null
                }
                secondary={
                  secondaryGuardian?.email
                    ? {
                        kind: "publication",
                        title: it.guardianAdminResendSecondary,
                        name: `${secondaryGuardian.firstName} ${secondaryGuardian.lastName}`.trim(),
                        email: secondaryGuardian.email,
                        canSend:
                          canAdminResendGuardianAuthorization(publicationAuth?.status) ||
                          enrollmentAuth?.status === "AUTHORIZED",
                      }
                    : null
                }
              />
            </div>
          ) : null}

          {registration &&
          registration.status !== "WITHDRAWN" &&
          registration.status !== "REMOVED" &&
          workspace &&
          profile.birthDate &&
          isMinor(profile.birthDate) &&
          workspace.guardianAuthorization !== "none" ? (
            <div className={styles.sideCard}>
              <ResetGuardianAuthorizationForm
                registrationId={registration.id}
                profileId={id}
                status={workspace.guardianAuthorization}
              />
            </div>
          ) : null}

          {registration && registration.status !== "WITHDRAWN" && registration.status !== "REMOVED" ? (
            <div className={styles.sideCard}>
              <h2 className={styles.sectionTitle}>{it.withdraw}</h2>
              <WithdrawForm registrationId={registration.id} />
            </div>
          ) : null}

          <div className={styles.sideCard}>
            <h2 className={styles.sectionTitle}>{it.lifecycleUsersTitle}</h2>
            {authorize(actor, "platform:admin").allow ? (
              <p>
                <Link href={`/admin/utenti/${profile.user.id}`}>{it.lifecycleUsersTitle}</Link>
              </p>
            ) : null}
            <AccountLifecycleForm
              userId={profile.user.id}
              email={profile.user.email}
              lifecycleStatus={profile.user.lifecycleStatus}
              canDelete={authorize(actor, "user:delete", { ownerUserId: profile.user.id }).allow}
              canAnonymize={authorize(actor, "user:anonymize", { ownerUserId: profile.user.id }).allow}
            />
          </div>
        </aside>
      </div>
    </AdminFrame>
  );
}
