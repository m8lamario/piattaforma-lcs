import { describe, expect, it } from "vitest";
import { errorCodeFromBody, isAppliedFalse, isBareNotFound, isSafeOpenUrl, isTypedNotFound } from "./types";

describe("esiti HTTP LCS Pass", () => {
  it("riconosce PASS_NOT_FOUND tipizzato e 404 nudo", () => {
    expect(isTypedNotFound(404, { error: { code: "PASS_NOT_FOUND" } })).toBe(true);
    expect(isBareNotFound(404, "not found")).toBe(true);
    expect(isBareNotFound(404, { error: { code: "PASS_NOT_FOUND" } })).toBe(false);
    expect(errorCodeFromBody({ error: { code: "WALLET_NOT_CONFIGURED" } })).toBe("WALLET_NOT_CONFIGURED");
    expect(isAppliedFalse({ applied: false, erased: false })).toBe(true);
    expect(isAppliedFalse({ applied: true, erased: false })).toBe(false);
    expect(isAppliedFalse({ applied: true, passId: "p1" })).toBe(false);
  });

  it("apre solo https, o http su localhost", () => {
    expect(isSafeOpenUrl("https://pass.example/p/t")).toBe(true);
    expect(isSafeOpenUrl("http://localhost:4015/p/t")).toBe(true);
    expect(isSafeOpenUrl("http://127.0.0.1/p/t")).toBe(true);
    expect(isSafeOpenUrl("http://evil.test/p/t")).toBe(false);
    expect(isSafeOpenUrl("javascript:alert(1)")).toBe(false);
  });
});
