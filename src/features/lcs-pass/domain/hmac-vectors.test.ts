import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSigningString, hmacHeaders, sha256Hex, signHmacSha256, verifyHmacSha256 } from "./hmac";

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "../../../../tests/fixtures/hmac-vectors.json");

type VectorFile = {
  secret: string;
  serviceId: string;
  vectors: Array<{
    id: string;
    timestamp: string;
    nonce: string;
    method: string;
    pathWithQuery: string;
    body: string;
    bodyHash: string;
    signingString: string;
    signature: string;
  }>;
};

const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as VectorFile;

describe("vettori HMAC condivisi con lcs-pass #12", () => {
  it("riproduce firma e stringa di tutti i vettori", () => {
    for (const vector of fixture.vectors) {
      expect(sha256Hex(vector.body)).toBe(vector.bodyHash);
      const signing = buildSigningString({
        timestamp: vector.timestamp,
        nonce: vector.nonce,
        method: vector.method,
        pathWithQuery: vector.pathWithQuery,
        rawBody: vector.body,
      });
      expect(signing).toBe(vector.signingString);
      expect(signHmacSha256(fixture.secret, signing)).toBe(vector.signature);
      expect(verifyHmacSha256([fixture.secret], signing, vector.signature)).toBe(true);
    }
  });

  it("firma in uscita POST sync ed erase", () => {
    for (const id of ["post-sync", "post-erase"]) {
      const vector = fixture.vectors.find((row) => row.id === id);
      expect(vector).toBeDefined();
      const headers = hmacHeaders({
        serviceId: fixture.serviceId,
        secret: fixture.secret,
        method: vector!.method,
        pathWithQuery: vector!.pathWithQuery,
        rawBody: vector!.body,
        nowSeconds: Number.parseInt(vector!.timestamp, 10),
        nonce: vector!.nonce,
      });
      expect(headers["X-LCS-Signature"]).toBe(vector!.signature);
      expect(headers["X-LCS-Service-Id"]).toBe(fixture.serviceId);
    }
  });
});
