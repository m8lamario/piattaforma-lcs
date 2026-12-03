import Link from "next/link";
import type { RosterGap } from "@/features/teams/domain/rosterConfirmation";
import { TaskList, type TaskItem } from "@/shared/ui/TaskList";
import { playersLabel } from "@/shared/i18n/format";
import { it } from "@/shared/i18n/it";
import styles from "./RosterConfirm.module.css";

const COPY: Record<RosterGap["id"], string> = {
  empty: it.rosterConfirmGapEmpty,
  personal: it.rosterConfirmGapPersonal,
  guardian: it.rosterConfirmGapGuardian,
  privacy: it.rosterConfirmGapPrivacy,
  media: it.rosterConfirmGapMedia,
  payment: it.rosterConfirmGapPayment,
  jersey: it.rosterConfirmGapJersey,
  jerseyDuplicate: it.rosterConfirmGapJerseyDuplicate,
};

export function RosterConfirmGaps({ gaps }: { gaps: RosterGap[] }) {
  const items: TaskItem[] = gaps.map((gap) => ({
    id: gap.id,
    title: COPY[gap.id],
    meta: gap.count > 0 ? playersLabel(gap.count) : undefined,
    href: gap.href,
    icon: gap.id === "jersey" || gap.id === "jerseyDuplicate" ? "team" : "alert",
    tone: "attention",
  }));

  return (
    <div className={styles.stack}>
      <p>{it.rosterConfirmGapsLead}</p>
      <TaskList items={items} />
      <p>
        <Link href="/squadra">{it.repNextCtaRoster}</Link>
      </p>
    </div>
  );
}
