import { notFound } from "next/navigation";
import { getTeamAdmin, listRemovedRegistrations } from "@/features/admin/data/catalog";
import { AdminFrame } from "@/features/admin/ui/AdminFrame";
import { RemovedFromTeamList } from "@/features/admin/ui/RemovedFromTeamList";
import { RosterConfirmationCard } from "@/features/admin/ui/RosterConfirmationCard";
import { requireStaff } from "@/shared/authz/requireStaff";
import { StaffInviteForm } from "@/features/admin/ui/StaffInviteForm";
import { ButtonLink } from "@/shared/ui/Button";
import { PageHeader } from "@/shared/ui/PageHeader";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import styles from "@/features/admin/ui/admin.module.css";

type Props = { params: Promise<{ id: string }> };

export default async function AdminTeamDetailPage({ params }: Props) {
  const { id } = await params;
  const [{ actor }, team, removed] = await Promise.all([
    requireStaff(`/admin/squadre/${id}`),
    getTeamAdmin(id),
    listRemovedRegistrations({ teamId: id }),
  ]);
  if (!team) notFound();
  return (
    <AdminFrame path={`/admin/squadre/${id}`} actor={actor}>
      <PageHeader
        kicker={`${team.edition.competition.name} · ${team.edition.name}`}
        title={team.name}
        description={`${team.school.name}${team.school.city ? ` · ${team.school.city}` : ""}`}
        aside={<ButtonLink href={`/admin/scuole/${team.school.id}`}>{it.schoolLifecycleOpen}</ButtonLink>}
      />

      <div className={styles.twoColGrid}>
        <section className={styles.colMain}>
          <div className={styles.sideCard}>
            <p className={styles.meta}>
              {it.adminRepresentative}: <strong>{team.representative?.email ?? it.adminNoRepresentative}</strong>
            </p>
            <StaffInviteForm teamId={team.id} />
          </div>
          <RosterConfirmationCard
            teamId={team.id}
            actor={actor}
            locked={Boolean(team.rosterConfirmedAt)}
            confirmedAt={team.rosterConfirmedAt}
            confirmedByName={team.rosterConfirmedBy?.name ?? null}
            latest={team.rosterConfirmations[0] ?? null}
          />
          <RemovedFromTeamList rows={removed} layout="team" />
        </section>

        <aside className={styles.colSide}>
          <div className={styles.sideCard}>
            <h2 className={styles.sectionTitle}>{it.invitesNav}</h2>
            {team.staffInvites.length > 0 ? (
              <ul className={styles.list}>
                {team.staffInvites.map((invite) => (
                  <li key={invite.id} className={styles.item}>
                    <span>
                      <strong>{invite.email}</strong>
                      <span className={styles.meta}>{invite.createdAt.toISOString().slice(0, 10)}</span>
                    </span>
                    <StatusChip tone={invite.status === "ACCEPTED" ? "complete" : "attention"}>{invite.status}</StatusChip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>{it.emptyInvites}</p>
            )}
          </div>
        </aside>
      </div>
    </AdminFrame>
  );
}
