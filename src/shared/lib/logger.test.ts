import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "./logger";

describe("logger redaction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("non registra email, code, otp in chiaro", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    logger.info("lcs_ecosystem.otp", { email: "player@example.test", code: "123456", otp: "654321", challengeId: "c1" });
    const payload = JSON.parse(String(spy.mock.calls[0]?.[0]));
    expect(payload.email).toBe("[redacted]");
    expect(payload.code).toBe("[redacted]");
    expect(payload.otp).toBe("[redacted]");
    expect(payload.challengeId).toBe("c1");
    expect(JSON.stringify(payload)).not.toContain("player@example.test");
    expect(JSON.stringify(payload)).not.toContain("123456");
  });
});
