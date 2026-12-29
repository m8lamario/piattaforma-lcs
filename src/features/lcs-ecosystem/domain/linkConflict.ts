export type MatchOutcome = { result: "linked"; externalUserId: string; roles: string[] } | { result: "not_matched" };

export type VerifyConflict = { kind: "conflict" };

export function matchMiss(): MatchOutcome {
  return { result: "not_matched" };
}

export function matchLinked(externalUserId: string, roles: string[]): MatchOutcome {
  return { result: "linked", externalUserId, roles };
}

export function verifyConflictCode() {
  return "LINK_UNAVAILABLE" as const;
}

export function otpInvalidCode() {
  return "OTP_INVALID" as const;
}
