import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => vi.fn());

vi.mock("@/auth", () => ({ auth }));

import { proxy } from "./proxy";

function request(path: string, cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(new URL(path, "http://localhost"), { headers });
}

describe("proxy auth gating", () => {
  beforeEach(() => {
    auth.mockReset();
    auth.mockResolvedValue(null);
  });

  it("non chiama auth() su GET / anche con cookie di sessione", async () => {
    const response = await proxy(request("/", "authjs.session-token=sess"));
    expect(auth).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(response.headers.get("x-nonce")).toBeTruthy();
  });

  it("non chiama auth() su GET /privacy anche con cookie di sessione", async () => {
    const response = await proxy(request("/privacy", "authjs.session-token=sess"));
    expect(auth).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("chiama auth() e redirige /area senza sessione", async () => {
    const response = await proxy(request("/area"));
    expect(auth).toHaveBeenCalledOnce();
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/accedi?next=%2Farea");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});
