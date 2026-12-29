import { describe, expect, it } from "vitest";
import { activateIdempotencyKey, parseIdempotencyKey } from "./idempotencyKey";
import { editionIdempotencyKey, userIdempotencyKey } from "./events";
import { matchLinked, matchMiss, verifyConflictCode } from "./linkConflict";
import { decodeOpaqueCursor, encodeOpaqueCursor, parseLimit } from "./pagination";
import { isRfc4122Uuid } from "./uuid";

describe("idempotenza, match, paginazione", () => {
  it("Idempotency-Key 8–128 charset sicuro", () => {
    expect(parseIdempotencyKey("short")).toBeNull();
    expect(parseIdempotencyKey("key-ok-01")).toBe("key-ok-01");
    expect(parseIdempotencyKey("bad key")).toBeNull();
    expect(activateIdempotencyKey("tgt-1", 4, 0)).toBe("plt:tgt-1:activate:4:0");
  });

  it("chiavi eventi edizione vs user-level", () => {
    expect(
      editionIdempotencyKey({
        type: "ROSTER_UPSERT",
        externalUserId: "u1",
        editionId: "e1",
        category: "PLAYER",
        sourceVersion: 2,
      }),
    ).toBe("plt:lega:ROSTER_UPSERT:u1:e1:PLAYER:2");
    expect(userIdempotencyKey({ type: "ACCOUNT_ERASED", externalUserId: "u1", sourceVersion: 3 })).toBe(
      "plt:lega:ACCOUNT_ERASED:u1:3",
    );
  });

  it("match anti-enum: solo linked/not_matched; verify conflict LINK_UNAVAILABLE", () => {
    expect(matchMiss()).toEqual({ result: "not_matched" });
    expect(matchLinked("user-demo-1", ["PLAYER"])).toEqual({
      result: "linked",
      externalUserId: "user-demo-1",
      roles: ["PLAYER"],
    });
    expect(verifyConflictCode()).toBe("LINK_UNAVAILABLE");
    expect(isRfc4122Uuid("not-a-uuid")).toBe(false);
    expect(isRfc4122Uuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
  });

  it("cursore opaco e limit max 100", () => {
    const cursor = encodeOpaqueCursor({ id: "reg-1" });
    expect(cursor).not.toContain("{");
    expect(decodeOpaqueCursor(cursor)).toEqual({ id: "reg-1" });
    expect(parseLimit("999")).toBe(100);
    expect(parseLimit(null)).toBe(20);
  });
});
