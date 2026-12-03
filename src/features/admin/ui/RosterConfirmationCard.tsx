import { authorize } from "@/shared/authz/authorize";
import type { Actor } from "@/shared/authz/types";
import { parseRosterConfirmationSnapshot, shirtSizeTally } from "@/features/teams/domain/rosterConfirmation";
import { RosterRevokeForm } from "@/features/admin/ui/RosterRevokeForm";
import { StatusChip } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import styles from "./admin.module.css";
import confirmStyles from "@/features/teams/ui/RosterConfirm.module.css";

type Latest = {
  confirmedAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
  snapshot: unknown;
  confirmedBy: { name: string | null };
};

type Props = {
  teamId: string;
  actor: Actor;
  locked: boolean;
  confirmedAt: Date | null;
  confirmedByName: string | null;
  latest: Latest | null;
};

function dateLabel(value: Date) {
  return value.toLocaleString("it-IT", { dateStyle: "long", timeStyle: "short" });
}

export function RosterConfirmationCard({ teamId, actor, locked, confirmedAt, confirmedByName, latest }: Props) {
  const canRevoke = authorize(actor, "platform:admin").allow;
  const snapshot = parseRosterConfirmationSnapshot(latest?.snapshot);
  const sizes = shirtSizeTally(snapshot.players);
  const who = confirmedByName?.trim() || latest?.confirmedBy.name?.trim() || it.adminNoRepresentative;
  const when = confirmedAt ?? latest?.confirmedAt ?? null;

  return (
    <div className={styles.sideCard}>
      <h2 className={styles.sectionTitle}>{it.adminRosterConfirmTitle}</h2>
      {locked && when ? (
        <p>
          <StatusChip tone="complete">{it.rosterConfirmLockedCta}</StatusChip>
          <span className={styles.meta}>
            {it.adminRosterConfirmActive.replace("{date}", dateLabel(when)).replace("{name}", who)}
          </span>
        </p>
      ) : latest?.revokedAt ? (
        <p>
          <StatusChip tone="attention">{it.adminRosterRevokeTitle}</StatusChip>
          <span className={styles.meta}>
            {it.adminRosterConfirmRevoked
              .replace("{date}", dateLabel(latest.revokedAt))
              .replace("{reason}", latest.revokeReason?.trim() || "—")}
          </span>
        </p>
      ) : (
        <p>
          <StatusChip tone="todo">{it.adminRosterConfirmOpen}</StatusChip>
          <span className={styles.meta}>{it.adminRosterConfirmNone}</span>
        </p>
      )}

      {sizes.length > 0 ? (
        <>
          <h3 className={styles.sectionTitle}>{it.adminRosterShirtTally}</h3>
          <ul className={confirmStyles.tally}>
            {sizes.map((row) => (
              <li key={row.size}>
                <strong>{row.count}</strong>
                <span>{row.size}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {snapshot.players.length > 0 ? (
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
      ) : null}

      {locked && canRevoke ? (
        <>
          <h3 className={styles.sectionTitle}>{it.adminRosterRevokeTitle}</h3>
          <RosterRevokeForm teamId={teamId} />
        </>
      ) : null}
    </div>
  );
}
