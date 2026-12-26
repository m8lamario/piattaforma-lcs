import { afterEach, describe, expect, it } from "vitest";
import { consumeOutboundSlot, resetOutboundRateLimitForTests } from "./outbound-limit";

describe("limitatore outbound 60/min per path", () => {
  afterEach(() => {
    resetOutboundRateLimitForTests();
  });

  it("ammette 60 sync e poi attende; status è indipendente", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 60; i += 1) {
      expect(consumeOutboundSlot("sync", t0 + i)).toBe(0);
    }
    expect(consumeOutboundSlot("sync", t0 + 60)).toBeGreaterThan(0);
    expect(consumeOutboundSlot("status", t0)).toBe(0);
    expect(consumeOutboundSlot("erase", t0)).toBe(0);
  });
});
