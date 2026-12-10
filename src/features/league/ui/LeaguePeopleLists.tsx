import { it } from "@/shared/i18n/it";
import type { LeaguePlayerRecord } from "@/features/league/domain/status";
import { LeaguePlayerTable } from "./LeaguePlayerTable";
import styles from "./league.module.css";

export function LeaguePeopleLists({
  players,
  staff,
  showSchool = true,
  playersEmpty,
  staffEmpty,
}: {
  players: LeaguePlayerRecord[];
  staff: LeaguePlayerRecord[];
  showSchool?: boolean;
  playersEmpty: string;
  staffEmpty: string;
}) {
  return (
    <div className={styles.lists}>
      <section className={styles.listSection} aria-labelledby="league-players">
        <h2 id="league-players" className={styles.listHeading}>
          {it.leaguePlayersSection}
        </h2>
        {players.length === 0 ? (
          <p className={styles.listEmpty}>{playersEmpty}</p>
        ) : (
          <LeaguePlayerTable players={players} showSchool={showSchool} />
        )}
      </section>
      <section className={styles.listSection} aria-labelledby="league-staff">
        <h2 id="league-staff" className={styles.listHeading}>
          {it.staffRosterTitle}
        </h2>
        {staff.length === 0 ? (
          <p className={styles.listEmpty}>{staffEmpty}</p>
        ) : (
          <LeaguePlayerTable players={staff} showSchool={showSchool} showMedical={false} />
        )}
      </section>
    </div>
  );
}
