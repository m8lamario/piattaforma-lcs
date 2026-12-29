import { describe, expect, it } from "vitest";
import {
  buildSigningString,
  HMAC_BODY_MAX_BYTES,
  HMAC_MAX_SKEW_SECONDS,
  HMAC_NONCE_TTL_SECONDS,
  isTimestampFresh,
  signHmacSha256,
  verifyHmacSha256,
} from "@/features/lcs-pass/domain/hmac";

const CURRENT = "ci-fake-hmac-secret-lega-current-32bytes";
const PREVIOUS = "ci-fake-hmac-secret-lega-previous-32b";
const PASS_SECRET = "ci-fake-hmac-secret-piattaforma-lcs-32b";

describe("HMAC inbound Lega", () => {
  const signing = buildSigningString({
    timestamp: "1700000000",
    nonce: "n-lega-1",
    method: "POST",
    pathWithQuery: "/api/s2s/lega-calcio-studenti/roster/import-ack?x=1",
    rawBody: '{"registrationId":"reg-demo"}',
  });

  it("usa timestamp Unix in secondi, metodo maiuscolo, pathWithQuery invariato, firma hex minuscola", () => {
    expect(signing.startsWith("1700000000.n-lega-1.POST./api/s2s/lega-calcio-studenti/roster/import-ack?x=1.")).toBe(
      true,
    );
    const sig = signHmacSha256(CURRENT, signing);
    expect(sig).toMatch(/^[0-9a-f]+$/);
    expect(sig).toBe(sig.toLowerCase());
    expect(verifyHmacSha256([CURRENT], signing, sig)).toBe(true);
  });

  it("accetta chiave corrente e precedente, rifiuta il secret pass", () => {
    const currentSig = signHmacSha256(CURRENT, signing);
    const previousSig = signHmacSha256(PREVIOUS, signing);
    const passSig = signHmacSha256(PASS_SECRET, signing);
    expect(verifyHmacSha256([CURRENT, PREVIOUS], signing, currentSig)).toBe(true);
    expect(verifyHmacSha256([CURRENT, PREVIOUS], signing, previousSig)).toBe(true);
    expect(verifyHmacSha256([CURRENT, PREVIOUS], signing, passSig)).toBe(false);
  });

  it("skew ±300 s e nonce TTL 660 s, body max 16 KiB", () => {
    const now = 1_700_000_000;
    expect(HMAC_MAX_SKEW_SECONDS).toBe(300);
    expect(isTimestampFresh(now - 300, now)).toBe(true);
    expect(isTimestampFresh(now + 300, now)).toBe(true);
    expect(isTimestampFresh(now - 301, now)).toBe(false);
    expect(HMAC_NONCE_TTL_SECONDS).toBe(660);
    expect(HMAC_BODY_MAX_BYTES).toBe(16 * 1024);
  });
});
