import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { consentCookieOptions } from "@/shared/cookies/consent";
import {
  ADOBE_FONTS_ORIGINS,
  CONSENT_COOKIE_NAME,
  RETIRED_COOKIE_NAMES,
  VERCEL_SCRIPTS_ORIGIN,
  isAuthSessionCookieName,
  optionalTechnologies,
} from "@/shared/cookies/inventory";

const protectedPrefixes = ["/area", "/squadra", "/admin", "/lega"];

function csp(nonce: string) {
  const isDev = process.env.NODE_ENV === "development";
  const scriptSrc = isDev ? `'self' 'nonce-${nonce}' 'unsafe-eval'` : `'self' 'nonce-${nonce}'`;
  const fontSources = ADOBE_FONTS_ORIGINS.join(" ");
  const vercelScripts = isDev ? ` ${VERCEL_SCRIPTS_ORIGIN}` : "";
  return [
    "default-src 'self'",
    "img-src 'self' data: blob:",
    `style-src 'self' 'unsafe-inline' ${fontSources}`,
    `script-src ${scriptSrc}${vercelScripts}`,
    `font-src 'self' ${fontSources}`,
    `connect-src 'self'${vercelScripts}`,
    // I PDF dei certificati si aprono in iframe same-origin o blob: (anteprima in memoria).
    "frame-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

function dropUnusedCookies(request: NextRequest, response: NextResponse) {
  const secure = request.nextUrl.protocol === "https:";
  const clear = consentCookieOptions({ secure, maxAge: 0 });
  if (optionalTechnologies().length === 0 && request.cookies.get(CONSENT_COOKIE_NAME)) {
    response.cookies.set(CONSENT_COOKIE_NAME, "", clear);
  }
  for (const name of RETIRED_COOKIE_NAMES) {
    if (request.cookies.get(name)) response.cookies.set(name, "", clear);
  }
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  const { pathname } = request.nextUrl;
  requestHeaders.set("x-pathname", pathname);
  const needsAuth = protectedPrefixes.some((prefix) => pathname.startsWith(prefix));
  const hasSessionCookie = request.cookies.getAll().some((cookie) => isAuthSessionCookieName(cookie.name));
  const session = needsAuth || hasSessionCookie ? await auth() : null;

  if (pathname === "/sw.js") {
    const swResponse = NextResponse.next({
      request: { headers: requestHeaders },
    });
    swResponse.headers.set("Content-Security-Policy", csp(nonce));
    swResponse.headers.set("Cache-Control", "no-cache");
    swResponse.headers.set("Service-Worker-Allowed", "/");
    return swResponse;
  }

  if (pathname === "/api/documents/file") {
    const fileResponse = NextResponse.next({
      request: { headers: requestHeaders },
    });
    fileResponse.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'self'");
    return fileResponse;
  }

  if (pathname.startsWith("/api/s2s/") || pathname.startsWith("/api/jobs/")) {
    return NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  if (pathname === "/api/mcp/file" || pathname === "/mcp") {
    const mcpResponse = NextResponse.next({
      request: { headers: requestHeaders },
    });
    mcpResponse.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    mcpResponse.headers.set("Cache-Control", "no-store");
    return mcpResponse;
  }

  if (needsAuth && !session?.user) {
    const url = request.nextUrl.clone();
    url.pathname = "/accedi";
    url.searchParams.set("next", pathname);
    const redirectResponse = NextResponse.redirect(url);
    redirectResponse.headers.set("Content-Security-Policy", csp(nonce));
    dropUnusedCookies(request, redirectResponse);
    return redirectResponse;
  }

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp(nonce));
  response.headers.set("x-nonce", nonce);
  dropUnusedCookies(request, response);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
