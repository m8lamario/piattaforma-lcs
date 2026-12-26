import type { BrowserContext } from "@playwright/test";

export async function rejectOptionalCookies(context: BrowserContext, origin?: string) {
  const urls = origin ? [origin] : ["http://localhost:3000", "http://localhost:3015"];
  await context.addCookies(
    urls.map((url) => ({
      name: "eph-cookie-consent",
      value: "v1.a0.m0",
      url,
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
  );
}
