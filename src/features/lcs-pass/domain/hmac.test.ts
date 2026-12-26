import { describe, expect, it } from "vitest";
import {
  buildSigningString,
  hmacHeaders,
  HMAC_MAX_SKEW_SECONDS,
  HMAC_NONCE_TTL_SECONDS,
  isTimestampFresh,
  signHmacSha256,
  verifyHmacSha256,
} from "./hmac";

/** Stesso segreto finto di lcs-pass `src/lib/crypto/hmac.test.ts`. */
const SECRET = "ci-fake-hmac-secret-piattaforma-lcs-32b";

describe("HMAC S2S (vettori condivisi con lcs-pass)", () => {
  it("verifies a valid signature", () => {
    const signing = buildSigningString({
      timestamp: "1700000000",
      nonce: "abc",
      method: "POST",
      pathWithQuery: "/api/v1/passes/sync",
      rawBody: "{}",
    });
    const sig = signHmacSha256(SECRET, signing);
    expect(verifyHmacSha256([SECRET], signing, sig)).toBe(true);
  });

  it("produce il vettore fisso allineato all'algoritmo lcs-pass", () => {
    const signing = buildSigningString({
      timestamp: "1700000000",
      nonce: "abc",
      method: "POST",
      pathWithQuery: "/api/v1/passes/sync",
      rawBody: "{}",
    });
    expect(signing).toBe(
      "1700000000.abc.POST./api/v1/passes/sync.44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    );
    expect(signHmacSha256(SECRET, signing)).toBe(
      "caed8cfef7209263bf0934aba1f2e947deddc7215c01e1b4c6dedf91bf103698",
    );
  });

  it("rejects an altered body", () => {
    const signing = buildSigningString({
      timestamp: "1700000000",
      nonce: "abc",
      method: "POST",
      pathWithQuery: "/api/v1/passes/sync",
      rawBody: "{}",
    });
    const sig = signHmacSha256(SECRET, signing);
    const other = buildSigningString({
      timestamp: "1700000000",
      nonce: "abc",
      method: "POST",
      pathWithQuery: "/api/v1/passes/sync",
      rawBody: '{"x":1}',
    });
    expect(verifyHmacSha256([SECRET], other, sig)).toBe(false);
  });

  it("firma GET con query nello stesso ordine del path ricevuto", () => {
    const signing = buildSigningString({
      timestamp: "1700000000",
      nonce: "n1",
      method: "GET",
      pathWithQuery: "/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1&editionId=e1&category=PLAYER",
      rawBody: "",
    });
    const sig = signHmacSha256(SECRET, signing);
    expect(verifyHmacSha256([SECRET], signing, sig)).toBe(true);
    expect(signing.startsWith("1700000000.n1.GET./api/s2s/lcs-pass/pass-snapshot?")).toBe(true);
  });

  it("detects timestamp drift beyond 300s", () => {
    const now = 1_700_000_000;
    expect(isTimestampFresh(now, now)).toBe(true);
    expect(isTimestampFresh(now - 300, now)).toBe(true);
    expect(isTimestampFresh(now - 301, now)).toBe(false);
  });

  it("keeps nonces long enough that a +skew timestamp cannot be replayed", () => {
    expect(HMAC_NONCE_TTL_SECONDS).toBeGreaterThanOrEqual(2 * HMAC_MAX_SKEW_SECONDS);
  });

  it("emette gli header X-LCS-* attesi da lcs-pass", () => {
    const headers = hmacHeaders({
      serviceId: "piattaforma-lcs",
      secret: SECRET,
      method: "POST",
      pathWithQuery: "/api/v1/passes/sync",
      rawBody: "{}",
      nowSeconds: 1_700_000_000,
      nonce: "abc",
    });
    expect(headers["X-LCS-Service-Id"]).toBe("piattaforma-lcs");
    expect(headers["X-LCS-Timestamp"]).toBe("1700000000");
    expect(headers["X-LCS-Nonce"]).toBe("abc");
    expect(headers["X-LCS-Signature"]).toBe(
      "caed8cfef7209263bf0934aba1f2e947deddc7215c01e1b4c6dedf91bf103698",
    );
  });
});
