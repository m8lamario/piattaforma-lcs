import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTeamForActor } from "@/features/teams/data/invites";
import { requireRepresentativeTeamId } from "@/features/teams/actions";
import { authorize } from "@/shared/authz/authorize";
import { TEAM_COOKIE } from "@/shared/config/app";
import { lazyExpireOpenTeamPaymentBatch, loadTeamBatchCheckout } from "@/features/payments/data/team-batch";
import { actorIsTeamRepresentative, teamBatchAvailable } from "@/features/payments/domain/team-batch";
import { formatEuro, resolveTeamFee } from "@/features/payments/domain/fees";
import { TeamBatchPaymentCard } from "@/features/payments/ui/TeamBatchPaymentCard";
import { TeamPaymentForm } from "@/features/payments/ui/TeamPaymentForm";
import { loadActiveAdminView } from "@/shared/lib/readOnlyGuard";
import { listTeamRoster, listTeamsByIds } from "@/features/teams/data/roster";
import {
  filterRoster,
  parseRosterFilter,
  splitRoster,
  summarizeRoster,
  summarizeRosterCauses,
} from "@/features/teams/domain/roster";
import { STAFF_SLOT_LIMIT, staffOccupiesSlot, teamCoachCompleteness } from "@/features/teams/domain/staff";
import { CoachForm } from "@/features/teams/ui/CoachForm";
import { LiveRefresh } from "@/features/teams/ui/LiveRefresh";
import { resolveSelectedTeamId } from "@/features/teams/domain/selection";
import { TeamRoster } from "@/features/teams/ui/TeamRoster";
import { TeamSwitcher } from "@/features/teams/ui/TeamSwitcher";
import { RosterStrip } from "@/features/teams/ui/RosterStrip";
import { WindowChip, WindowNotice } from "@/features/registrations/ui/WindowNotice";
import { isRegistrationWindowOpen } from "@/features/registrations/domain/window";
import { ButtonLink } from "@/shared/ui/Button";
import { PageHeader } from "@/shared/ui/PageHeader";
import { Panel } from "@/shared/ui/Panel";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "./page.module.css";

type Props = { searchParams: Promise<{ stato?: string }> };

export default async function TeamPage({ searchParams }: Props) {
  const { actor, teamIds } = await requireRepresentativeTeamId();
  const jar = await cookies();
  const teamId = resolveSelectedTeamId(teamIds, jar.get(TEAM_COOKIE)?.value);
  if (!teamId) {
    redirect("/area");
  }

  const query = await searchParams;
  const filter = parseRosterFilter(query.stato);

  const [team, roster, teams, viewing] = await Promise.all([
    getTeamForActor(teamId),
    listTeamRoster(teamId),
    listTeamsByIds(teamIds),
    loadActiveAdminView(),
  ]);
  if (!team) redirect("/area");
  if (
    !authorize(actor, "team:read", {
      teamId: team.id,
      competitionId: team.edition.competitionId,
    }).allow
  ) {
    redirect("/area");
  }

  const teamFee = resolveTeamFee({
    paymentMode: team.edition.paymentMode,
    teamFeeCents: team.teamFeeCents,
    editionTeamFee: team.edition.teamFeeAmount,
  });
  const editionWindow = {
    isActive: team.edition.isActive,
    registrationOpensAt: team.edition.registrationOpensAt,
    registrationClosesAt: team.edition.registrationClosesAt,
  };
  const parts = splitRoster(roster);
  const visible = filterRoster(parts.players, filter);
  const coach = teamCoachCompleteness({
    teamId: team.id,
    coachRegistrationId: team.coachRegistrationId,
    coach: team.coachRegistration,
  });
  const coachName = coach.complete
    ? `${team.coachRegistration?.playerProfile.firstName ?? ""} ${team.coachRegistration?.playerProfile.lastName ?? ""}`.trim()
    : null;

  const counts = summarizeRoster(parts.players);
  const windowOpen = isRegistrationWindowOpen(editionWindow);
  const own = roster.find((row) => row.userId === actor.userId);
  const canJoinStaff = !(own && staffOccupiesSlot(own.registrationStatus)) && windowOpen;
  const showBatch = teamBatchAvailable(team.edition.paymentMode);
  if (showBatch) await lazyExpireOpenTeamPaymentBatch(team.id);
  const batchData = showBatch ? await loadTeamBatchCheckout(team.id) : null;
  const canMutateBatch =
    !viewing &&
    actorIsTeamRepresentative(actor, {
      id: team.id,
      representativeUserId: team.representativeUserId,
    });

  return (
    <main className={styles.main}>
      <LiveRefresh />
      <PageHeader
        kicker={`${team.edition.competition.name} · ${team.edition.name}`}
        title={it.rosterPageTitle}
        description={`${team.name} · ${team.school.name}${team.school.city ? ` · ${team.school.city}` : ""}`}
        actions={
          <div className={styles.headerActions}>
            <WindowChip edition={editionWindow} />
            <TeamSwitcher teams={teams} selectedId={teamId} />
            {team.rosterConfirmedAt ? (
              <ButtonLink href="/squadra/conferma" variant="secondary" icon="fileCheck">
                {it.rosterConfirmLockedCta}
              </ButtonLink>
            ) : (
              <ButtonLink href="/squadra/conferma" icon="fileCheck">
                {it.rosterConfirmOpenCta}
              </ButtonLink>
            )}
            {windowOpen && !team.rosterConfirmedAt ? (
              <ButtonLink href="/squadra/inviti" icon="invite">
                {it.rosterInviteCta}
              </ButtonLink>
            ) : null}
          </div>
        }
      />
      {windowOpen ? null : <WindowNotice edition={editionWindow} />}
      {team.rosterConfirmedAt ? (
        <p className={`${fields.banner} ${fields.bannerOk}`} role="status">
          {it.rosterConfirmLockedHelp}
        </p>
      ) : null}

      <div className={styles.teamGrid}>
        <div className={styles.rosterSection}>
          <RosterStrip counts={counts} causes={summarizeRosterCauses(parts.players)} current={filter} />
          <Panel
            title={it.rosterTitle}
            description={it.rosterHelp}
            icon="users"
            action={<StatusChip tone="neutral">{it.rosterPlayersCount.replace("{count}", String(counts.total))}</StatusChip>}
            flush
          >
            <TeamRoster
              teamId={teamId}
              rows={visible}
              canEditRoster={!team.rosterConfirmedAt}
              emptyLabel={filter ? it.rosterFilterEmpty : undefined}
              emptyHref={filter ? "/squadra" : undefined}
            />
          </Panel>
          <Panel
            title={it.staffRosterTitle}
            description={it.staffRosterHelp}
            icon="stopwatch"
            action={
              <StatusChip tone={parts.staffUsed >= STAFF_SLOT_LIMIT ? "attention" : "neutral"}>
                {it.staffCapacity.replace("{used}", String(parts.staffUsed)).replace("{limit}", String(STAFF_SLOT_LIMIT))}
              </StatusChip>
            }
            flush
          >
            <TeamRoster teamId={teamId} rows={parts.staff} variant="staff" canEditRoster />
          </Panel>
        </div>

        <aside className={styles.sideRail}>
          <Panel
            id="allenatore"
            title={it.coachTitle}
            description={it.coachHelp}
            icon="stopwatch"
            tone={coach.complete ? "default" : "warning"}
          >
            <CoachForm
              teamId={teamId}
              rows={parts.staff}
              coachRegistrationId={coach.complete ? team.coachRegistrationId : null}
              incomplete={!coach.complete}
              coachName={coachName}
              canJoinStaff={canJoinStaff}
            />
          </Panel>
          {teamFee.status !== "not_due" ? (
            <Panel className={styles.sideCard}>
              <TeamPaymentForm
                teamId={team.id}
                covered={team.payments.some((payment) => payment.status === "SUCCEEDED")}
                amountLabel={teamFee.status === "ready" ? formatEuro(teamFee.cents) : null}
                missing={teamFee.status === "missing"}
                currency={team.edition.currency}
              />
            </Panel>
          ) : null}
          {batchData ? (
            <Panel className={styles.sideCard}>
              <TeamBatchPaymentCard
                covered={batchData.summary.covered}
                due={batchData.summary.dueCount}
                residualCents={batchData.summary.residualCents}
                currency={team.edition.currency}
                windowOpen={windowOpen}
                openBatch={Boolean(batchData.openBatch)}
                canMutate={canMutateBatch}
              />
            </Panel>
          ) : null}
        </aside>
      </div>
    </main>
  );
}
