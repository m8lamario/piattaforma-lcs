import { describe, expect, it } from "vitest";
import { massProtectionThreshold, shouldHaltMassDemotion } from "./massProtection";

describe("protezione sospensioni di massa", () => {
  it("soglia max(10, 10%)", () => {
    expect(massProtectionThreshold(50)).toBe(10);
    expect(massProtectionThreshold(200)).toBe(20);
  });

  it("si ferma oltre la soglia, non sotto", () => {
    expect(shouldHaltMassDemotion({ implicitDemotions: 11, activeCount: 50 })).toBe(true);
    expect(shouldHaltMassDemotion({ implicitDemotions: 10, activeCount: 50 })).toBe(false);
    expect(shouldHaltMassDemotion({ implicitDemotions: 21, activeCount: 200 })).toBe(true);
  });
});
