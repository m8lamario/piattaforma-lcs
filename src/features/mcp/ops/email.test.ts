import { describe, expect, it } from "vitest";
import { AI_EMAIL_MAX_RECIPIENTS } from "./confirm";
import { finalizeEmailRecipients, isPlatformEmailUser } from "./email";

describe("destinatari email MCP", () => {
  it("esclude chi non ha un account in piattaforma", () => {
    expect(isPlatformEmailUser({ lifecycleStatus: "ACTIVE", email: "anna@example.test" })).toBe(true);
    expect(isPlatformEmailUser({ lifecycleStatus: "ACTIVE", email: null })).toBe(false);
    expect(isPlatformEmailUser({ lifecycleStatus: "DISABLED", email: "anna@example.test" })).toBe(false);
    expect(isPlatformEmailUser(null)).toBe(false);
  });

  it("deduplica e rispetta il tetto di 200", () => {
    expect(finalizeEmailRecipients([])).toEqual({ ok: false, reason: "no_recipients" });
    expect(
      finalizeEmailRecipients([
        { userId: "u1" },
        { userId: "u1" },
        { userId: "u2" },
      ]),
    ).toEqual({ ok: true, recipients: [{ userId: "u1" }, { userId: "u2" }] });
    const tooMany = Array.from({ length: AI_EMAIL_MAX_RECIPIENTS + 1 }, (_, index) => ({ userId: `u${index}` }));
    expect(finalizeEmailRecipients(tooMany)).toEqual({ ok: false, reason: "too_many" });
  });
});
