import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_VIEW_COOKIE } from "@/features/admin-view/domain/constants";

const cookieJar = vi.hoisted(() => {
  let entries: { name: string; value: string }[] = [];
  return {
    set(next: { name: string; value: string }[]) {
      entries = next;
    },
    get(name: string) {
      return entries.find((cookie) => cookie.name === name);
    },
    getAll() {
      return entries;
    },
  };
});

const getRequestIdentity = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  cookies: async () => cookieJar,
}));

vi.mock("@/shared/authz/requestIdentity", () => ({
  getRequestIdentity,
}));

vi.mock("@/features/admin-view/actions", () => ({
  endAdminViewAction: vi.fn(),
}));

vi.mock("@/shared/ui/Button", () => ({
  Button: () => null,
}));

vi.mock("./ReadOnlySubmitGuard", () => ({
  ReadOnlySubmitGuard: () => null,
}));

vi.mock("./AdminViewBanner.module.css", () => ({
  default: {},
}));

import { AdminViewBanner } from "./AdminViewBanner";

describe("AdminViewBanner", () => {
  beforeEach(() => {
    cookieJar.set([]);
    getRequestIdentity.mockReset();
  });

  it("ritorna null senza getRequestIdentity se manca ADMIN_VIEW_COOKIE, anche con sessione", async () => {
    cookieJar.set([{ name: "authjs.session-token", value: "sess" }]);
    await expect(AdminViewBanner()).resolves.toBeNull();
    expect(getRequestIdentity).not.toHaveBeenCalled();
  });

  it("chiama getRequestIdentity quando ADMIN_VIEW_COOKIE è presente", async () => {
    cookieJar.set([
      { name: ADMIN_VIEW_COOKIE, value: "sealed-view" },
      { name: "authjs.session-token", value: "sess" },
    ]);
    getRequestIdentity.mockResolvedValue(null);
    await expect(AdminViewBanner()).resolves.toBeNull();
    expect(getRequestIdentity).toHaveBeenCalledOnce();
  });
});
