import Link from "next/link";
import type { listRemovedRegistrations } from "@/features/admin/data/catalog";
import { RestorePlayerForm } from "@/features/admin/ui/RestorePlayerForm";
import { it } from "@/shared/i18n/it";
import styles from "./admin.module.css";

type Row = Awaited<ReturnType<typeof listRemovedRegistrations>>[number];

function locked(row: Row) {
  return row.category === "PLAYER" && row.team.rosterConfirmedAt != null;
}

export function RemovedFromTeamList({ rows, layout }: { rows: Row[]; layout: "team" | "player" }) {
  if (rows.length === 0) return null;

  if (layout === "player") {
    return (
      <>
        {rows.map((row) => (
          <div key={row.id} className={styles.sideCard}>
            <RestorePlayerForm
              registrationId={row.id}
              rosterLocked={locked(row)}
              staff={row.category === "STAFF"}
              teamLabel={`${row.team.edition.competition.name} · ${row.team.name}`}
            />
          </div>
        ))}
      </>
    );
  }

  return (
    <div className={styles.sideCard}>
      <h2 className={styles.sectionTitle}>{it.adminRestoreListTitle}</h2>
      <p className={styles.meta}>{it.adminRestoreListHelp}</p>
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.id} className={styles.item}>
            <span>
              <Link href={`/admin/giocatori/${row.playerProfile.id}`}>
                <strong>
                  {row.playerProfile.firstName} {row.playerProfile.lastName}
                </strong>
              </Link>
              <span className={styles.meta}>
                {row.category === "STAFF" ? it.categoryStaff : it.categoryPlayer}
                {" · "}
                {it.adminRestoreRemovedOn.replace("{date}", row.updatedAt.toLocaleDateString("it-IT"))}
              </span>
            </span>
            <RestorePlayerForm
              registrationId={row.id}
              rosterLocked={locked(row)}
              staff={row.category === "STAFF"}
              compact
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
