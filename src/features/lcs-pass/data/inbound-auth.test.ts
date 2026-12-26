import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hmacHeaders } from "../domain/hmac";
import { jsonError } from "./inbound-auth";

const SECRET = "ci-fake-hmac-secret-piattaforma-lcs-32b";

const { nonceCreate, consumeRateLimitStrict } = vi.hoisted(() => ({
  nonceCreate: vi.fn(),
  consumeRateLimitStrict: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    lcsPassInboundNonce: { create: nonceCreate, deleteMany: vi.fn() },
  },
}));

vi.mock("@/shared/lib/request-guard", () => ({
  consumeRateLimitStrict,
}));

describe("HMAC inbound LCS Pass", () => {
  beforeEach(() => {
    vi.stubEnv("LCS_PASS_INBOUND_HMAC_SECRET", SECRET);
    vi.stubEnv("LCS_PASS_INBOUND_SERVICE_ID", "lcs-pass");
    nonceCreate.mockReset();
    consumeRateLimitStrict.mockReset();
    consumeRateLimitStrict.mockResolvedValue(true);
    nonceCreate.mockResolvedValue({ id: "n1" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("risponde nel formato errori di lcs-pass { error: { code } }", async () => {
    const response = jsonError("BAD_SIGNATURE", 401);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: { code: "BAD_SIGNATURE" } });
  });

  it("accetta una firma valida e rifiuta replay e rate limit", async () => {
    const { authenticateInbound } = await import("./inbound-auth");
    const url = "http://localhost/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1&editionId=e1&category=PLAYER";
    const headers = hmacHeaders({
      serviceId: "lcs-pass",
      secret: SECRET,
      method: "GET",
      pathWithQuery: "/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1&editionId=e1&category=PLAYER",
      rawBody: "",
    });
    const requestHeaders = new Headers(headers);
    const ok = await authenticateInbound(new Request(url, { method: "GET", headers: requestHeaders }));
    expect(ok).toMatchObject({ ok: true });

    const { Prisma } = await import("@generated/client");
    nonceCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.0.0",
      }),
    );
    const replay = await authenticateInbound(new Request(url, { method: "GET", headers: requestHeaders }));
    expect(replay).toMatchObject({ ok: false, code: "REPLAY_NONCE", status: 401 });

    consumeRateLimitStrict.mockResolvedValueOnce(false);
    const limited = await authenticateInbound(new Request(url, { method: "GET", headers: requestHeaders }));
    expect(limited).toMatchObject({ ok: false, code: "RATE_LIMITED", status: 429 });
  });

  it("nonce e rate limit fail-closed se il DB non risponde", async () => {
    const { authenticateInbound } = await import("./inbound-auth");
    const url = "http://localhost/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1&editionId=e1&category=PLAYER";
    const headers = hmacHeaders({
      serviceId: "lcs-pass",
      secret: SECRET,
      method: "GET",
      pathWithQuery: "/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1&editionId=e1&category=PLAYER",
      rawBody: "",
    });
    consumeRateLimitStrict.mockRejectedValueOnce(new Error("db down"));
    const rateFail = await authenticateInbound(new Request(url, { method: "GET", headers: new Headers(headers) }));
    expect(rateFail).toMatchObject({ ok: false, status: 503, code: "SNAPSHOT_UNAVAILABLE" });

    consumeRateLimitStrict.mockResolvedValue(true);
    nonceCreate.mockRejectedValueOnce(new Error("db down"));
    const nonceFail = await authenticateInbound(new Request(url, { method: "GET", headers: new Headers(headers) }));
    expect(nonceFail).toMatchObject({ ok: false, status: 503, code: "SNAPSHOT_UNAVAILABLE" });
  });

  it("rifiuta una firma alterata", async () => {
    const { authenticateInbound } = await import("./inbound-auth");
    const headers = hmacHeaders({
      serviceId: "lcs-pass",
      secret: SECRET,
      method: "GET",
      pathWithQuery: "/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1",
      rawBody: "",
    });
    headers["X-LCS-Signature"] = "00".repeat(32);
    const fail = await authenticateInbound(
      new Request("http://localhost/api/s2s/lcs-pass/pass-snapshot?externalUserId=u1", {
        method: "GET",
        headers: new Headers(headers),
      }),
    );
    expect(fail).toMatchObject({ ok: false, code: "BAD_SIGNATURE", status: 401 });
  });
});

describe("vettori HMAC in ingresso (GET snapshot e ricerca)", () => {
  const fixture = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../tests/fixtures/hmac-vectors.json"), "utf8"),
  ) as {
    secret: string;
    serviceId: string;
    vectors: Array<{
      id: string;
      timestamp: string;
      nonce: string;
      pathWithQuery: string;
      signature: string;
    }>;
  };

  beforeEach(() => {
    vi.stubEnv("LCS_PASS_INBOUND_HMAC_SECRET", fixture.secret);
    vi.stubEnv("LCS_PASS_INBOUND_SERVICE_ID", fixture.serviceId);
    nonceCreate.mockReset();
    consumeRateLimitStrict.mockReset();
    consumeRateLimitStrict.mockResolvedValue(true);
    nonceCreate.mockResolvedValue({ id: "n1" });
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000 * 1000);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("accetta GET pass-snapshot e eligible-members", async () => {
    const { authenticateInbound } = await import("./inbound-auth");
    for (const id of ["get-snapshot", "get-eligible-members"]) {
      const vector = fixture.vectors.find((row) => row.id === id)!;
      const ok = await authenticateInbound(
        new Request(`http://localhost${vector.pathWithQuery}`, {
          method: "GET",
          headers: new Headers({
            "X-LCS-Service-Id": fixture.serviceId,
            "X-LCS-Timestamp": vector.timestamp,
            "X-LCS-Nonce": vector.nonce,
            "X-LCS-Signature": vector.signature,
          }),
        }),
      );
      expect(ok).toMatchObject({ ok: true });
    }
  });
});
