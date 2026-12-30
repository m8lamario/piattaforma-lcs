import { describe, expect, it } from "vitest";
import {
  computeDesiredStatus,
  hasPassAttempt,
  keepRevokedOverSuspended,
  neverAttemptedPass,
  shouldHoldDemotion,
  type DesiredStatusInput,
  type HoldDemotionInput,
} from "./desiredStatus";

const now = new Date("2026-04-01T10:00:00.000Z");
const endsAt = new Date("2026-06-01T22:00:00.000Z");

function base(over: Partial<DesiredStatusInput> = {}): DesiredStatusInput {
  return {
    editionStarted: true,
    endsAt,
    now,
    userLifecycle: "ACTIVE",
    registrationPresent: true,
    storedStatus: "APPROVED",
    projectedStatus: "APPROVED",
    majorityReviewPending: false,
    displayNameMaskable: true,
    firstAttemptAt: null,
    ...over,
  };
}

describe("tabella stato → azione LCS Pass", () => {
  it("mai idoneo: NONE se mai tentato", () => {
    expect(computeDesiredStatus(base({ storedStatus: "IN_PROGRESS", projectedStatus: "IN_PROGRESS" })).desiredStatus).toBe(
      "NONE",
    );
  });

  it("idoneo APPROVED: ACTIVE", () => {
    expect(computeDesiredStatus(base()).desiredStatus).toBe("ACTIVE");
  });

  it("on-demand spento: APPROVED resta ACTIVE (flusso massivo)", () => {
    const result = computeDesiredStatus(base({ onDemandEnabled: false }));
    expect(result.desiredStatus).toBe("ACTIVE");
    expect(result.leaveUnchanged).toBe(false);
  });

  it("on-demand acceso: APPROVED mai richiesto resta NONE", () => {
    const result = computeDesiredStatus(base({ onDemandEnabled: true }));
    expect(result.desiredStatus).toBe("NONE");
    expect(result.leaveUnchanged).toBe(true);
  });

  it("on-demand acceso: dopo activate richiesto diventa ACTIVE", () => {
    const result = computeDesiredStatus(
      base({ onDemandEnabled: true, activationRequestedAt: now, firstAttemptAt: now, lastSentPassId: "pass-1" }),
    );
    expect(result.desiredStatus).toBe("ACTIVE");
  });

  it("hasPassAttempt: firstAttemptAt, activationRequestedAt o lastSentPassId", () => {
    expect(hasPassAttempt({ firstAttemptAt: null })).toBe(false);
    expect(hasPassAttempt({ firstAttemptAt: now })).toBe(true);
    expect(hasPassAttempt({ firstAttemptAt: null, activationRequestedAt: now })).toBe(true);
    expect(hasPassAttempt({ firstAttemptAt: null, lastSentPassId: "p1" })).toBe(true);
  });

  it("on-demand: solo activationRequestedAt o lastSentPassId conta come tentato", () => {
    expect(
      computeDesiredStatus(base({ onDemandEnabled: true, activationRequestedAt: now })).desiredStatus,
    ).toBe("ACTIVE");
    expect(computeDesiredStatus(base({ onDemandEnabled: true, lastSentPassId: "p1" })).desiredStatus).toBe("ACTIVE");
    expect(
      computeDesiredStatus(
        base({
          onDemandEnabled: true,
          activationRequestedAt: now,
          storedStatus: "WITHDRAWN",
          projectedStatus: "WITHDRAWN",
        }),
      ).desiredStatus,
    ).toBe("REVOKED");
  });

  it("staff APPROVED senza certificato: ACTIVE", () => {
    expect(computeDesiredStatus(base({ storedStatus: "APPROVED" })).desiredStatus).toBe("ACTIVE");
  });

  it("majority_review_pending mantiene APPROVED", () => {
    const result = computeDesiredStatus(
      base({
        storedStatus: "APPROVED",
        projectedStatus: "IN_PROGRESS",
        majorityReviewPending: true,
      }),
    );
    expect(result.desiredStatus).toBe("ACTIVE");
  });

  it("perdita APPROVED: SUSPENDED solo se già tentato", () => {
    expect(
      computeDesiredStatus(base({ storedStatus: "PAYMENT_PENDING", projectedStatus: "PAYMENT_PENDING" })).desiredStatus,
    ).toBe("NONE");
    expect(
      computeDesiredStatus(
        base({
          storedStatus: "IN_PROGRESS",
          projectedStatus: "IN_PROGRESS",
          firstAttemptAt: now,
        }),
      ).desiredStatus,
    ).toBe("SUSPENDED");
  });

  it("ritiro e rimozione: REVOKED se già tentato", () => {
    expect(
      computeDesiredStatus(base({ storedStatus: "WITHDRAWN", projectedStatus: "WITHDRAWN", firstAttemptAt: now }))
        .desiredStatus,
    ).toBe("REVOKED");
    expect(
      computeDesiredStatus(base({ storedStatus: "REMOVED", projectedStatus: "REMOVED", firstAttemptAt: now }))
        .desiredStatus,
    ).toBe("REVOKED");
  });

  it("account cancellato o anonimizzato: ERASED e nome congelato", () => {
    const erased = computeDesiredStatus(base({ userLifecycle: "DELETED", firstAttemptAt: now }));
    expect(erased.desiredStatus).toBe("ERASED");
    expect(erased.freezeDisplayName).toBe(true);
    const anon = computeDesiredStatus(base({ userLifecycle: "ANONYMIZED", firstAttemptAt: now }));
    expect(anon.desiredStatus).toBe("ERASED");
    expect(anon.freezeDisplayName).toBe(true);
  });

  it("iscrizione assente: REVOKED se già tentato", () => {
    expect(
      computeDesiredStatus(base({ registrationPresent: false, storedStatus: null, projectedStatus: null, firstAttemptAt: now }))
        .desiredStatus,
    ).toBe("REVOKED");
  });

  it("endsAt assente: nessuna emissione; se già tentato lascia stare", () => {
    const never = computeDesiredStatus(base({ endsAt: null }));
    expect(never.desiredStatus).toBe("NONE");
    expect(never.leaveUnchanged).toBe(false);
    const attempted = computeDesiredStatus(base({ endsAt: null, firstAttemptAt: now }));
    expect(attempted.leaveUnchanged).toBe(true);
  });

  it("now > endsAt: EXPIRED se già tentato", () => {
    expect(computeDesiredStatus(base({ now: new Date("2026-07-01T00:00:00.000Z") })).desiredStatus).toBe("NONE");
    expect(
      computeDesiredStatus(base({ now: new Date("2026-07-01T00:00:00.000Z"), firstAttemptAt: now })).desiredStatus,
    ).toBe("EXPIRED");
  });

  it("nome non mascherabile: PRIVACY, niente prima emissione", () => {
    const result = computeDesiredStatus(base({ displayNameMaskable: false }));
    expect(result.desiredStatus).toBe("NONE");
    expect(result.blockedReason).toBe("PRIVACY");
  });

  it("re-invito dopo ritiro: REVOKED non diventa SUSPENDED", () => {
    expect(keepRevokedOverSuspended("REVOKED", "SUSPENDED")).toBe("REVOKED");
    expect(keepRevokedOverSuspended("REVOKED", "ACTIVE")).toBe("ACTIVE");
  });

  it("edizione non avviata: ignora", () => {
    const result = computeDesiredStatus(base({ editionStarted: false }));
    expect(result.skipBecauseNotStarted).toBe(true);
    expect(result.leaveUnchanged).toBe(true);
  });

  it("nome non mascherabile non retrocede", () => {
    const attempted = computeDesiredStatus(base({ displayNameMaskable: false, firstAttemptAt: now }));
    expect(attempted.desiredStatus).toBe("ACTIVE");
    expect(attempted.blockedReason).toBe("PRIVACY");
    expect(attempted.freezeDisplayName).toBe(true);
  });

  it("nome non mascherabile: revoca e sospensione senza blocco PRIVACY", () => {
    const revoked = computeDesiredStatus(
      base({
        displayNameMaskable: false,
        firstAttemptAt: now,
        storedStatus: "WITHDRAWN",
        projectedStatus: "WITHDRAWN",
      }),
    );
    expect(revoked.desiredStatus).toBe("REVOKED");
    expect(revoked.blockedReason).toBeNull();
    const suspended = computeDesiredStatus(
      base({
        displayNameMaskable: false,
        firstAttemptAt: now,
        storedStatus: "PAYMENT_PENDING",
        projectedStatus: "PAYMENT_PENDING",
      }),
    );
    expect(suspended.desiredStatus).toBe("SUSPENDED");
    expect(suspended.blockedReason).toBeNull();
  });
});

function hold(over: Partial<HoldDemotionInput> = {}): HoldDemotionInput {
  return {
    storedStatus: "APPROVED",
    projectedStatus: "IN_PROGRESS",
    majorityReviewPending: false,
    userLifecycle: "ACTIVE",
    registrationPresent: true,
    endsAt,
    now,
    firstAttemptAt: now,
    lastSentStatus: "ACTIVE",
    ...over,
  };
}

describe("sospesa solo da proiezione live", () => {
  it("APPROVED memorizzato e proiezione no: in sospeso se già tentato", () => {
    expect(shouldHoldDemotion(hold())).toBe(true);
    expect(shouldHoldDemotion(hold({ projectedStatus: "PAYMENT_PENDING" }))).toBe(true);
  });

  it("dati memorizzati si applicano subito", () => {
    expect(shouldHoldDemotion(hold({ storedStatus: "WITHDRAWN", projectedStatus: "WITHDRAWN" }))).toBe(false);
    expect(shouldHoldDemotion(hold({ storedStatus: "REMOVED", projectedStatus: "REMOVED" }))).toBe(false);
    expect(shouldHoldDemotion(hold({ storedStatus: "IN_PROGRESS", projectedStatus: "IN_PROGRESS" }))).toBe(false);
    expect(shouldHoldDemotion(hold({ userLifecycle: "DELETED" }))).toBe(false);
    expect(shouldHoldDemotion(hold({ userLifecycle: "ANONYMIZED" }))).toBe(false);
    expect(shouldHoldDemotion(hold({ registrationPresent: false, storedStatus: null, projectedStatus: null }))).toBe(
      false,
    );
    expect(shouldHoldDemotion(hold({ now: new Date("2026-07-01T00:00:00.000Z") }))).toBe(false);
  });

  it("mai inviato né tentato: applica subito anche da proiezione", () => {
    expect(shouldHoldDemotion(hold({ firstAttemptAt: null, lastSentStatus: null }))).toBe(false);
    expect(neverAttemptedPass({ firstAttemptAt: null, lastSentStatus: null })).toBe(true);
    expect(neverAttemptedPass({ firstAttemptAt: null, lastSentPassId: "p1" })).toBe(false);
    expect(neverAttemptedPass({ firstAttemptAt: null, activationRequestedAt: now })).toBe(false);
  });

  it("majority_review_pending e nome non mascherabile non tengono in sospeso", () => {
    expect(shouldHoldDemotion(hold({ projectedStatus: "IN_PROGRESS", majorityReviewPending: true }))).toBe(false);
    expect(shouldHoldDemotion(hold({ projectedStatus: "APPROVED" }))).toBe(false);
  });
});
