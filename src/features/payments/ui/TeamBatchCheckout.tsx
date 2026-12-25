"use client";

import { useActionState, useMemo, useState } from "react";
import { startTeamBatchCheckoutAction } from "@/features/payments/actions";
import { formatEuro } from "@/features/payments/domain/fees";
import { teamBatchSelectionCounts, type TeamBatchPersonView } from "@/features/payments/domain/team-batch";
import type { ActionFailure } from "@/shared/errors";
import { ActionError } from "@/shared/ui/ActionError";
import { Avatar } from "@/shared/ui/Avatar";
import { Button } from "@/shared/ui/Button";
import { StatusChip, type StatusTone } from "@/shared/ui/StatusChip";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "./TeamBatchCheckout.module.css";

const FILTERS = [
  { id: "all", label: it.teamBatchFilterAll },
  { id: "players", label: it.teamBatchFilterPlayers },
  { id: "staff", label: it.teamBatchFilterStaff },
  { id: "due", label: it.teamBatchFilterDue },
  { id: "paid", label: it.teamBatchFilterPaid },
  { id: "pending", label: it.teamBatchFilterPending },
] as const;

type FilterId = (typeof FILTERS)[number]["id"];

const REASON: Record<string, string> = {
  withdrawn: it.teamBatchReasonWithdrawn,
  paid: it.teamBatchReasonPaid,
  free: it.teamBatchReasonFree,
  missing: it.teamBatchReasonMissing,
  not_due: it.teamBatchReasonNotDue,
  batch_open: it.teamBatchReasonOpen,
  team_covered: it.teamBatchReasonTeamCovered,
};

function statusOf(person: TeamBatchPersonView): { label: string; tone: StatusTone } {
  if (person.covered) return { label: it.teamBatchFilterPaid, tone: "complete" };
  if (person.reason === "batch_open") return { label: it.teamBatchStatusOpen, tone: "attention" };
  if (person.payable) return { label: it.teamBatchFilterDue, tone: "todo" };
  return { label: person.reason ? REASON[person.reason] ?? person.reason : it.teamBatchFilterDue, tone: "neutral" };
}

function matchesFilter(person: TeamBatchPersonView, filter: FilterId) {
  if (filter === "players") return person.category === "PLAYER";
  if (filter === "staff") return person.category === "STAFF";
  if (filter === "due") return person.payable;
  if (filter === "paid") return person.covered;
  if (filter === "pending") return person.reason === "batch_open";
  return true;
}

type Props = {
  teamId: string;
  people: TeamBatchPersonView[];
  currency: string;
  canMutate: boolean;
  filter: string;
};

export function TeamBatchCheckout({ teamId, people, currency, canMutate, filter }: Props) {
  const current: FilterId = FILTERS.some((row) => row.id === filter) ? (filter as FilterId) : "all";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [state, action, pending] = useActionState(
    async (_prev: ActionFailure | undefined, formData: FormData) =>
      (await startTeamBatchCheckoutAction(formData)) ?? undefined,
    undefined,
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return people.filter((person) => {
      if (!matchesFilter(person, current)) return false;
      if (!needle) return true;
      return person.name.toLowerCase().includes(needle);
    });
  }, [people, current, query]);

  const payableVisible = visible.filter((person) => person.payable);
  const selectedPeople = people.filter((person) => selected.includes(person.registrationId) && person.payable);
  const counts = teamBatchSelectionCounts(selectedPeople);
  const totalCents = selectedPeople.reduce((sum, person) => sum + person.cents, 0);

  function toggle(id: string, payable: boolean) {
    if (!payable || !canMutate) return;
    setSelected((currentIds) =>
      currentIds.includes(id) ? currentIds.filter((row) => row !== id) : [...currentIds, id],
    );
  }

  function selectIds(ids: string[]) {
    setSelected((currentIds) => [...new Set([...currentIds, ...ids])]);
  }

  return (
    <form className={styles.form} action={action}>
      <input type="hidden" name="teamId" value={teamId} />
      {selectedPeople.map((person) => (
        <input key={person.registrationId} type="hidden" name="registrationId" value={person.registrationId} />
      ))}

      <div className={styles.toolbar}>
        <nav className={styles.filters} aria-label={it.teamBatchPageTitle}>
          {FILTERS.map((row) => (
            <a
              key={row.id}
              href={row.id === "all" ? "/squadra/pagamenti" : `/squadra/pagamenti?filtro=${row.id}`}
              className={row.id === current ? styles.filterCurrent : styles.filter}
            >
              {row.label}
            </a>
          ))}
        </nav>
        <label className={styles.search}>
          <span className={styles.visuallyHidden}>{it.teamBatchSearch}</span>
          <input
            className={fields.input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={it.teamBatchSearch}
            type="search"
          />
        </label>
      </div>

      {canMutate ? (
        <div className={styles.selectAll}>
          <Button
            type="button"
            variant="secondary"
            disabled={payableVisible.length === 0}
            onClick={() => selectIds(payableVisible.map((person) => person.registrationId))}
          >
            {current === "players"
              ? it.teamBatchSelectPlayers
              : current === "staff"
                ? it.teamBatchSelectStaff
                : it.teamBatchSelectPayable}
          </Button>
        </div>
      ) : (
        <p className={`${fields.banner} ${fields.bannerInfo}`}>{it.teamBatchAdminReadonly}</p>
      )}

      {visible.length === 0 ? (
        <p className={styles.empty}>{it.teamBatchEmpty}</p>
      ) : (
        <fieldset className={styles.list}>
          <legend className={styles.visuallyHidden}>{it.teamBatchPageTitle}</legend>
          {visible.map((person) => {
            const chip = statusOf(person);
            const checked = selected.includes(person.registrationId);
            return (
              <label
                key={person.registrationId}
                className={styles.row}
                data-disabled={!person.payable || !canMutate ? "true" : undefined}
              >
                <input
                  className={styles.box}
                  type="checkbox"
                  checked={checked}
                  disabled={!person.payable || !canMutate}
                  aria-label={person.name}
                  onChange={() => toggle(person.registrationId, person.payable)}
                />
                <Avatar name={person.name} />
                <span className={styles.who}>
                  <strong>{person.name}</strong>
                  <span className={styles.meta}>
                    {person.category === "STAFF" ? it.categoryStaff : it.categoryPlayer}
                    {person.reason && !person.payable ? ` · ${REASON[person.reason] ?? person.reason}` : ""}
                  </span>
                </span>
                <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                <span className={styles.amount}>
                  {person.payable ? `${formatEuro(person.cents)} ${currency}` : "—"}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {state?.error ? <ActionError error={state.error} code={state.code} /> : null}

      <div className={`${fields.sticky} ${styles.bar}`}>
        <p className={styles.live} aria-live="polite">
          {it.teamBatchSelected.replace("{count}", String(selectedPeople.length))}
          {" · "}
          {it.teamBatchSelectionSummary
            .replace("{players}", String(counts.players))
            .replace("{staff}", String(counts.staff))}
          {" · "}
          <strong>
            {formatEuro(totalCents)} {currency}
          </strong>
        </p>
        <Button
          type="submit"
          variant="success"
          icon="payment"
          disabled={!canMutate || pending || selectedPeople.length === 0}
          aria-busy={pending}
        >
          {pending ? it.redirecting : it.teamBatchPayStripe}
        </Button>
      </div>
    </form>
  );
}
