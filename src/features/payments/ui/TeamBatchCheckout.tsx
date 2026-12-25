"use client";

import { useActionState, useMemo, useState } from "react";
import { startTeamBatchCheckoutAction } from "@/features/payments/actions";
import { formatEuro } from "@/features/payments/domain/fees";
import { teamBatchSelectionCounts, type TeamBatchPersonView } from "@/features/payments/domain/team-batch";
import type { ActionFailure } from "@/shared/errors";
import { ActionError } from "@/shared/ui/ActionError";
import { Avatar } from "@/shared/ui/Avatar";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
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

function rowDetail(person: TeamBatchPersonView) {
  if (person.reason === "batch_open") return it.teamBatchRowBlocked;
  if (person.reason && !person.payable) return REASON[person.reason] ?? person.reason;
  return null;
}

function selectAllLabel(filter: FilterId, allVisibleSelected: boolean) {
  if (allVisibleSelected) return it.teamBatchDeselectAll;
  if (filter === "players") return it.teamBatchSelectPlayers;
  if (filter === "staff") return it.teamBatchSelectStaff;
  return it.teamBatchSelectPayable;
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

  const filterCounts = useMemo(() => {
    let players = 0;
    let staff = 0;
    let due = 0;
    let paid = 0;
    let pendingCount = 0;
    for (const person of people) {
      if (person.category === "PLAYER") players += 1;
      else staff += 1;
      if (person.payable) due += 1;
      if (person.covered) paid += 1;
      if (person.reason === "batch_open") pendingCount += 1;
    }
    return { all: people.length, players, staff, due, paid, pending: pendingCount };
  }, [people]);

  const payableVisible = visible.filter((person) => person.payable);
  const selectedPeople = people.filter((person) => selected.includes(person.registrationId) && person.payable);
  const counts = teamBatchSelectionCounts(selectedPeople);
  const totalCents = selectedPeople.reduce((sum, person) => sum + person.cents, 0);
  const allVisibleSelected =
    payableVisible.length > 0 && payableVisible.every((person) => selected.includes(person.registrationId));

  function toggle(id: string, payable: boolean) {
    if (!payable || !canMutate) return;
    setSelected((currentIds) =>
      currentIds.includes(id) ? currentIds.filter((row) => row !== id) : [...currentIds, id],
    );
  }

  function toggleVisiblePayable() {
    const ids = payableVisible.map((person) => person.registrationId);
    setSelected((currentIds) =>
      allVisibleSelected
        ? currentIds.filter((id) => !ids.includes(id))
        : [...new Set([...currentIds, ...ids])],
    );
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
              {row.label} ({filterCounts[row.id]})
            </a>
          ))}
        </nav>
        <label className={styles.search}>
          <span className={styles.visuallyHidden}>{it.teamBatchSearch}</span>
          <span className={styles.searchIcon} aria-hidden="true">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none">
              <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.6" />
              <path d="M10.2 10.2 13.5 13.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
          <input
            className={styles.searchInput}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            placeholder={it.teamBatchSearch}
            type="search"
            autoComplete="off"
          />
          {query ? (
            <button type="button" className={styles.searchClear} onClick={() => setQuery("")} aria-label={it.teamBatchSearchClear}>
              <Icon name="close" size={16} />
            </button>
          ) : null}
        </label>

        {canMutate ? (
          <div className={styles.selectAll}>
            <p className={styles.selectHint}>
              {it.teamBatchSelected.replace("{count}", String(selectedPeople.length))}
              {" · "}
              {it.teamBatchPayableCount.replace("{count}", String(payableVisible.length))}
            </p>
            <Button
              type="button"
              variant="secondary"
              className={styles.selectAllBtn}
              disabled={payableVisible.length === 0}
              onClick={toggleVisiblePayable}
            >
              {selectAllLabel(current, allVisibleSelected)}
            </Button>
          </div>
        ) : (
          <p className={`${fields.banner} ${fields.bannerInfo}`}>{it.teamBatchAdminReadonly}</p>
        )}
      </div>

      {visible.length === 0 ? (
        <p className={styles.empty}>{it.teamBatchEmpty}</p>
      ) : (
        <fieldset className={styles.list}>
          <legend className={styles.visuallyHidden}>{it.teamBatchPageTitle}</legend>
          {visible.map((person) => {
            const chip = statusOf(person);
            const checked = selected.includes(person.registrationId);
            const selectable = person.payable && canMutate;
            const detail = rowDetail(person);
            return (
              <label
                key={person.registrationId}
                className={styles.row}
                data-disabled={selectable ? undefined : "true"}
                data-selected={checked ? "true" : undefined}
                data-category={person.category}
              >
                <input
                  className={styles.box}
                  type="checkbox"
                  checked={checked}
                  disabled={!selectable}
                  aria-label={person.name}
                  onChange={() => toggle(person.registrationId, person.payable)}
                />
                <Avatar name={person.name} muted={!person.payable} className={styles.face} />
                <span className={styles.who}>
                  <strong>{person.name}</strong>
                  <span className={styles.meta}>
                    <span className={person.category === "STAFF" ? styles.roleStaff : styles.rolePlayer}>
                      {person.category === "STAFF" ? it.teamBatchFilterStaff : it.categoryPlayer}
                    </span>
                    {detail ? <span className={styles.detail}> · {detail}</span> : null}
                  </span>
                </span>
                <span className={styles.end}>
                  <span className={styles.amount}>
                    {person.payable ? `${formatEuro(person.cents)} ${currency}` : "—"}
                  </span>
                  <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {state?.error ? <ActionError error={state.error} code={state.code} /> : null}

      <div className={styles.bar}>
        <p className={styles.live} aria-live="polite">
          <strong className={styles.total}>
            {formatEuro(totalCents)} {currency}
          </strong>
          <span className={styles.liveMeta}>
            {selectedPeople.length === 0
              ? it.teamBatchSelected.replace("{count}", "0")
              : it.teamBatchSelectionSummary
                  .replace("{players}", String(counts.players))
                  .replace("{staff}", String(counts.staff))}
          </span>
        </p>
        <Button
          type="submit"
          variant="success"
          icon="payment"
          className={styles.pay}
          disabled={!canMutate || pending || selectedPeople.length === 0}
          aria-busy={pending}
        >
          {pending ? it.redirecting : it.teamBatchPayStripe}
        </Button>
      </div>
    </form>
  );
}
