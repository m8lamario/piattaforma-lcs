import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTeamForActor } from "@/features/teams/data/invites";
import { requireRepresentativeTeamId } from "@/features/teams/actions";
import { listTeamRoster, listTeamsByIds } from "@/features/teams/data/roster";
import { getTeamRosterConfirmation } from "@/features/teams/data/rosterConfirmation";
import {
  parseRosterConfirmationSnapshot,
  projectRosterConfirmation,
  shirtSizeTally,
} from "@/features/teams/domain/rosterConfirmation";
import { resolveSelectedTeamId } from "@/features/teams/domain/selection";
import { RosterConfirmGaps } from "@/features/teams/ui/RosterConfirmGaps";
import { RosterConfirmWizard } from "@/features/teams/ui/RosterConfirmWizard";
import { TeamSwitcher } from "@/features/teams/ui/TeamSwitcher";
import { authorize } from "@/shared/authz/authorize";
import { TEAM_COOKIE } from "@/shared/config/app";
import { ButtonLink } from "@/shared/ui/Button";
import { PageHeader } from "@/shared/ui/PageHeader";
import { Panel } from "@/shared/ui/Panel";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "../page.module.css";
import confirmStyles from "@/features/teams/ui/RosterConfirm.module.css";

function dateLabel(value: Date) {
  return value.toLocaleString("it-IT", { dateStyle: "long", timeStyle: "short" });
}

export default async function RosterConfirmPage() {
  const { actor, teamIds } = await requireRepresentativeTeamId();
  const jar = await cookies();
  const teamId = resolveSelectedTeamId(teamIds, jar.get(TEAM_COOKIE)?.value);
  if (!teamId) redirect("/area");

  const [team, roster, teams, confirmation] = await Promise.all([
    getTeamForActor(teamId),
    listTeamRoster(teamId),
    listTeamsByIds(teamIds),
    getTeamRosterConfirmation(teamId),
  ]);
  if (!team) redirect("/area");
  if (
    !authorize(actor, "team:update_roster", {
      teamId: team.id,
      competitionId: team.edition.competitionId,
    }).allow
  ) {
    redirect("/area");
  }

  const projected = projectRosterConfirmation(roster);
  const locked = confirmation.locked;
  const snapshot = parseRosterConfirmationSnapshot(confirmation.snapshot);
  const sizes = locked ? shirtSizeTally(snapshot.players) : projected.shirtSizes;
  const who = confirmation.confirmedByName?.trim() || it.adminNoRepresentative;
  const when = confirmation.confirmedAt ? dateLabel(confirmation.confirmedAt) : null;

  return (
    <main className={styles.main}>
      <PageHeader
        kicker={`${team.edition.competition.name} · ${team.edition.name}`}
        title={it.rosterConfirmPageTitle}
        description={`${team.name} · ${team.school.name}`}
        actions={<TeamSwitcher teams={teams} selectedId={teamId} />}
      />

      {locked && when ? (
        <p className={`${fields.banner} ${fields.bannerOk}`} role="status">
          {who === it.adminNoRepresentative
            ? it.rosterConfirmLockedBannerAnon.replace("{date}", when)
            : it.rosterConfirmLockedBanner.replace("{date}", when).replace("{name}", who)}
        </p>
      ) : null}

      <Panel
        title={locked ? it.rosterConfirmLockedCta : projected.ready ? it.rosterConfirmIntroTitle : it.rosterConfirmGapsTitle}
        description={locked ? it.rosterConfirmLockedHelp : it.rosterConfirmPageLead}
        icon="fileCheck"
      >
        {locked ? (
          <div className={confirmStyles.stack}>
            {sizes.length > 0 ? (
              <ul className={confirmStyles.tally}>
                {sizes.map((row) => (
                  <li key={row.size}>
                    <strong>{row.count}</strong>
                    <span>{row.size}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <ul className={confirmStyles.snapshot}>
              {snapshot.players.map((player) => (
                <li key={player.registrationId}>
                  <strong>
                    {player.firstName} {player.lastName}
                  </strong>
                  <span>
                    #{player.jerseyNumber} · {player.shirtSize}
                  </span>
                </li>
              ))}
            </ul>
            <ButtonLink href="/squadra" variant="secondary">
              {it.repNextCtaRoster}
            </ButtonLink>
          </div>
        ) : projected.ready ? (
          <RosterConfirmWizard
            teamId={team.id}
            fingerprint={projected.fingerprint}
            players={projected.players}
            shirtSizes={projected.shirtSizes}
          />
        ) : (
          <RosterConfirmGaps gaps={projected.gaps} />
        )}
      </Panel>
    </main>
  );
}
