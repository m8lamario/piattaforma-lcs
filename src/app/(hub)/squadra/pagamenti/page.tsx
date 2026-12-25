import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { completeStubTeamPaymentBatch } from "@/features/payments/data/complete";
import { getTeamPaymentBatchById, lazyExpireOpenTeamPaymentBatch, loadTeamBatchCheckout } from "@/features/payments/data/team-batch";
import { actorIsTeamRepresentative, teamBatchAvailable } from "@/features/payments/domain/team-batch";
import { TeamBatchCheckout } from "@/features/payments/ui/TeamBatchCheckout";
import { TeamBatchHistory } from "@/features/payments/ui/TeamBatchHistory";
import { TeamBatchReturnBanner } from "@/features/payments/ui/TeamBatchReturnBanner";
import { requireRepresentativeTeamId } from "@/features/teams/actions";
import { getTeamForActor } from "@/features/teams/data/invites";
import { listTeamsByIds } from "@/features/teams/data/roster";
import { resolveSelectedTeamId } from "@/features/teams/domain/selection";
import { TeamSwitcher } from "@/features/teams/ui/TeamSwitcher";
import { WindowChip, WindowNotice } from "@/features/registrations/ui/WindowNotice";
import { isRegistrationWindowOpen } from "@/features/registrations/domain/window";
import { authorize } from "@/shared/authz/authorize";
import { TEAM_COOKIE } from "@/shared/config/app";
import { shouldCompletePaymentOnReturn } from "@/shared/config/drivers";
import { loadActiveAdminView } from "@/shared/lib/readOnlyGuard";
import { PageHeader } from "@/shared/ui/PageHeader";
import { Panel } from "@/shared/ui/Panel";
import { it } from "@/shared/i18n/it";
import styles from "./page.module.css";

type Props = {
  searchParams: Promise<{ filtro?: string; esito?: string; batchId?: string }>;
};

export default async function TeamPaymentsPage({ searchParams }: Props) {
  const { actor, teamIds } = await requireRepresentativeTeamId();
  const jar = await cookies();
  const teamId = resolveSelectedTeamId(teamIds, jar.get(TEAM_COOKIE)?.value);
  if (!teamId) redirect("/area");

  const query = await searchParams;
  const [team, teams, viewing] = await Promise.all([
    getTeamForActor(teamId),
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
  if (!teamBatchAvailable(team.edition.paymentMode)) {
    redirect("/squadra");
  }

  const lazy = await lazyExpireOpenTeamPaymentBatch(team.id);

  if (query.batchId) {
    const asked = await getTeamPaymentBatchById(query.batchId);
    if (!asked || asked.teamId !== team.id) redirect("/squadra/pagamenti");
    if (shouldCompletePaymentOnReturn() && !viewing && query.esito === "ok") {
      await completeStubTeamPaymentBatch(query.batchId);
    }
  }

  const data = await loadTeamBatchCheckout(team.id);
  if (!data) redirect("/squadra");

  const editionWindow = {
    isActive: team.edition.isActive,
    registrationOpensAt: team.edition.registrationOpensAt,
    registrationClosesAt: team.edition.registrationClosesAt,
  };
  const canMutate =
    !viewing &&
    actorIsTeamRepresentative(actor, {
      id: team.id,
      representativeUserId: team.representativeUserId,
    });
  const returnBatch = query.batchId
    ? data.history.find((row) => row.id === query.batchId) ??
      (data.openBatch?.id === query.batchId ? data.openBatch : null)
    : data.openBatch;

  return (
    <main className={styles.main}>
      <PageHeader
        kicker={`${team.edition.competition.name} · ${team.edition.name}`}
        title={it.teamBatchPageTitle}
        description={it.teamBatchPageHelp}
        actions={
          <div className={styles.headerActions}>
            <WindowChip edition={editionWindow} />
            <TeamSwitcher teams={teams} selectedId={teamId} />
          </div>
        }
      />
      {isRegistrationWindowOpen(editionWindow) ? null : <WindowNotice edition={editionWindow} />}
      <TeamBatchReturnBanner
        outcome={query.esito}
        batchStatus={returnBatch?.status ?? (lazy.completed ? "SUCCEEDED" : null)}
      />
      <Panel title={it.teamBatchCardTitle} description={it.teamBatchPageHelp} icon="payment" flush>
        <TeamBatchCheckout
          teamId={team.id}
          people={data.people}
          currency={team.edition.currency}
          canMutate={canMutate}
          filter={query.filtro ?? "all"}
        />
      </Panel>
      <TeamBatchHistory teamId={team.id} rows={data.history} canMutate={canMutate} />
    </main>
  );
}
