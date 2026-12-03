import { isInactiveRegistrationStatus } from "@/features/registrations/domain/requirements";
import {
  isValidShirtSize,
  PLAYER_SHIRT_SIZE_VALUES,
  type PlayerShirtSize,
} from "@/features/players/domain/shirtSize";
import {
  duplicateJerseyIds,
  normalizeJerseyNumber,
  rosterFilterHref,
  type RosterGuardianState,
  type RosterRow,
} from "./roster";

export type RosterConfirmPlayer = {
  registrationId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: string | null;
  shirtSize: string | null;
  personalDataComplete: boolean;
  guardianState: RosterGuardianState;
  privacyComplete: boolean;
  mediaComplete: boolean;
  paymentCovered: boolean;
};

export type RosterGapId =
  | "empty"
  | "personal"
  | "guardian"
  | "privacy"
  | "media"
  | "payment"
  | "jersey"
  | "jerseyDuplicate";

export type RosterGap = {
  id: RosterGapId;
  count: number;
  href: string;
  registrationIds: string[];
};

export type ShirtSizeTally = { size: PlayerShirtSize; count: number };

export type RosterConfirmationSnapshotPlayer = {
  registrationId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: string;
  shirtSize: string;
};

export type RosterConfirmationSnapshot = {
  players: RosterConfirmationSnapshotPlayer[];
};

export function isActiveRosterPlayer(row: Pick<RosterRow, "category" | "registrationStatus">) {
  if (row.category === "STAFF") return false;
  return !isInactiveRegistrationStatus(row.registrationStatus);
}

export function activeRosterConfirmPlayers(rows: RosterRow[]): RosterConfirmPlayer[] {
  return rows.filter(isActiveRosterPlayer).map((row) => ({
    registrationId: row.registrationId,
    firstName: row.firstName,
    lastName: row.lastName,
    jerseyNumber: row.jerseyNumber,
    shirtSize: row.shirtSize,
    personalDataComplete: row.personalDataComplete,
    guardianState: row.guardianState,
    privacyComplete: row.privacyComplete,
    mediaComplete: row.mediaComplete,
    paymentCovered: row.paymentCovered,
  }));
}

export function rosterIdentityFingerprint(players: RosterConfirmPlayer[]) {
  return JSON.stringify(
    [...players]
      .map((player) => ({
        id: player.registrationId,
        firstName: player.firstName.trim(),
        lastName: player.lastName.trim(),
        jerseyNumber: normalizeJerseyNumber(player.jerseyNumber) ?? "",
        shirtSize: player.shirtSize ?? "",
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
}

export function shirtSizeTally(players: Pick<RosterConfirmPlayer, "shirtSize">[]): ShirtSizeTally[] {
  const counts = new Map<PlayerShirtSize, number>(PLAYER_SHIRT_SIZE_VALUES.map((size) => [size, 0]));
  for (const player of players) {
    if (isValidShirtSize(player.shirtSize)) {
      counts.set(player.shirtSize, (counts.get(player.shirtSize) ?? 0) + 1);
    }
  }
  return PLAYER_SHIRT_SIZE_VALUES.map((size) => ({ size, count: counts.get(size) ?? 0 })).filter(
    (row) => row.count > 0,
  );
}

export function toRosterConfirmationSnapshot(players: RosterConfirmPlayer[]): RosterConfirmationSnapshot {
  return {
    players: players.map((player) => ({
      registrationId: player.registrationId,
      firstName: player.firstName.trim(),
      lastName: player.lastName.trim(),
      jerseyNumber: normalizeJerseyNumber(player.jerseyNumber) ?? "",
      shirtSize: isValidShirtSize(player.shirtSize) ? player.shirtSize : "",
    })),
  };
}

function gap(id: RosterGapId, ids: string[], href: string): RosterGap | null {
  if (ids.length === 0) return null;
  return { id, count: ids.length, href, registrationIds: ids };
}

export function projectRosterConfirmation(rows: RosterRow[]) {
  const players = activeRosterConfirmPlayers(rows);
  const gaps: RosterGap[] = [];
  if (players.length === 0) {
    gaps.push({ id: "empty", count: 0, href: "/squadra/inviti", registrationIds: [] });
  } else {
    const listed = [
      gap(
        "personal",
        players.filter((player) => !player.personalDataComplete).map((player) => player.registrationId),
        rosterFilterHref("inProgress"),
      ),
      gap(
        "guardian",
        players
          .filter(
            (player) =>
              player.guardianState === "none" ||
              player.guardianState === "pending" ||
              player.guardianState === "refused",
          )
          .map((player) => player.registrationId),
        rosterFilterHref("guardian"),
      ),
      gap(
        "privacy",
        players.filter((player) => !player.privacyComplete).map((player) => player.registrationId),
        rosterFilterHref("inProgress"),
      ),
      gap(
        "media",
        players.filter((player) => !player.mediaComplete).map((player) => player.registrationId),
        rosterFilterHref("publication"),
      ),
      gap(
        "payment",
        players.filter((player) => !player.paymentCovered).map((player) => player.registrationId),
        rosterFilterHref("unpaid"),
      ),
    ];
    const jerseyMissing = players
      .filter((player) => !normalizeJerseyNumber(player.jerseyNumber))
      .map((player) => player.registrationId);
    const jerseyDup = duplicateJerseyIds(players);
    listed.push(gap("jersey", jerseyMissing, rosterFilterHref("jersey")));
    listed.push(gap("jerseyDuplicate", jerseyDup, rosterFilterHref("jersey")));
    for (const item of listed) {
      if (item) gaps.push(item);
    }
  }

  return {
    ready: gaps.length === 0,
    players,
    gaps,
    shirtSizes: shirtSizeTally(players),
    fingerprint: rosterIdentityFingerprint(players),
  };
}

export function sameIdSet(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const set = new Set(left);
  return right.every((id) => set.has(id));
}

export function confirmRosterDecision(input: {
  locked: boolean;
  ready: boolean;
  fingerprint: string;
  submittedFingerprint: string;
  reviewedIds: string[];
  activeIds: string[];
}): { ok: true; action: "already" | "confirm" } | { ok: false; reason: "not_ready" | "stale" | "review_incomplete" } {
  if (input.locked) return { ok: true, action: "already" };
  if (!input.ready) return { ok: false, reason: "not_ready" };
  if (input.fingerprint !== input.submittedFingerprint) return { ok: false, reason: "stale" };
  if (!sameIdSet(input.reviewedIds, input.activeIds)) return { ok: false, reason: "review_incomplete" };
  return { ok: true, action: "confirm" };
}

export function parseRosterConfirmationSnapshot(value: unknown): RosterConfirmationSnapshot {
  if (!value || typeof value !== "object" || !("players" in value)) return { players: [] };
  const players = (value as { players: unknown }).players;
  if (!Array.isArray(players)) return { players: [] };
  return {
    players: players.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const player = row as Record<string, unknown>;
      if (typeof player.registrationId !== "string") return [];
      return [
        {
          registrationId: player.registrationId,
          firstName: typeof player.firstName === "string" ? player.firstName : "",
          lastName: typeof player.lastName === "string" ? player.lastName : "",
          jerseyNumber: typeof player.jerseyNumber === "string" ? player.jerseyNumber : "",
          shirtSize: typeof player.shirtSize === "string" ? player.shirtSize : "",
        },
      ];
    }),
  };
}

export function revokeRosterDecision(input: { locked: boolean; reason: string }) {
  if (!input.locked) return { ok: false as const, reason: "not_locked" as const };
  if (input.reason.trim().length < 8) return { ok: false as const, reason: "reason_required" as const };
  return { ok: true as const };
}
