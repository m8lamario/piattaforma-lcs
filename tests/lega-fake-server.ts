/**
 * Finto receiver LegaCalcioStudenti: verifica HMAC e accetta POST /api/v1/ecosystem/events.
 * Uso: npx tsx tests/lega-fake-server.ts
 * Env: LCS_LEAGUE_FAKE_PORT (default 4016), LCS_LEAGUE_OUTBOUND_HMAC_SECRET, LCS_LEAGUE_OUTBOUND_SERVICE_ID.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  buildSigningString,
  isTimestampFresh,
  parseUnixTimestamp,
  verifyHmacSha256,
} from "../src/features/lcs-pass/domain/hmac";

export const FAKE_LEAGUE_HMAC_SECRET = "ci-fake-hmac-secret-lega-current-32bytes";

export type FakeLeagueState = {
  events: Array<Record<string, unknown>>;
  nonces: Set<string>;
};

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(payload);
}

export function createFakeLeagueServer(input?: {
  secret?: string;
  expectedServiceId?: string;
  state?: FakeLeagueState;
}) {
  const secret = input?.secret ?? process.env.LCS_LEAGUE_OUTBOUND_HMAC_SECRET ?? FAKE_LEAGUE_HMAC_SECRET;
  const expectedServiceId =
    input?.expectedServiceId ?? process.env.LCS_LEAGUE_OUTBOUND_SERVICE_ID ?? "piattaforma-lcs";
  const state: FakeLeagueState = input?.state ?? { events: [], nonces: new Set() };

  const server: Server = createServer(async (req, res) => {
    const host = req.headers.host ?? "127.0.0.1";
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true, events: state.events.length });
      return;
    }
    if (req.method !== "POST" || url.pathname !== "/api/v1/ecosystem/events") {
      json(res, 404, { error: { code: "NOT_FOUND" } });
      return;
    }

    const rawBody = await readBody(req);
    const serviceId = String(req.headers["x-lcs-service-id"] ?? "");
    const timestampRaw = String(req.headers["x-lcs-timestamp"] ?? "");
    const nonce = String(req.headers["x-lcs-nonce"] ?? "");
    const signature = String(req.headers["x-lcs-signature"] ?? "");
    if (!serviceId || !timestampRaw || !nonce || !signature) {
      json(res, 401, { error: { code: "UNAUTHENTICATED" } });
      return;
    }
    if (serviceId !== expectedServiceId) {
      json(res, 401, { error: { code: "UNAUTHENTICATED" } });
      return;
    }
    const timestamp = parseUnixTimestamp(timestampRaw);
    if (timestamp === null || !isTimestampFresh(timestamp)) {
      json(res, 401, { error: { code: "STALE_TIMESTAMP" } });
      return;
    }
    const signing = buildSigningString({
      timestamp: timestampRaw,
      nonce,
      method: "POST",
      pathWithQuery: url.pathname + url.search,
      rawBody,
    });
    if (!verifyHmacSha256([secret], signing, signature)) {
      json(res, 401, { error: { code: "BAD_SIGNATURE" } });
      return;
    }
    const nonceKey = `${serviceId}:${nonce}`;
    if (state.nonces.has(nonceKey)) {
      json(res, 401, { error: { code: "REPLAY_NONCE" } });
      return;
    }
    state.nonces.add(nonceKey);

    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawBody.length === 0 ? {} : (JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>);
    } catch {
      json(res, 400, { error: { code: "INVALID_PAYLOAD" } });
      return;
    }
    if (typeof parsed.externalUserId !== "string" || typeof parsed.type !== "string") {
      json(res, 400, { error: { code: "INVALID_PAYLOAD" } });
      return;
    }
    state.events.push(parsed);
    json(res, 202, { accepted: true, eventId: parsed.eventId ?? null });
  });

  return { server, state, secret, expectedServiceId };
}

export function listenFakeLeague(port = Number.parseInt(process.env.LCS_LEAGUE_FAKE_PORT ?? "4016", 10)) {
  const { server, state } = createFakeLeagueServer();
  return new Promise<{ server: Server; port: number; state: FakeLeagueState }>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({ server, port: bound, state });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("lega-fake-server.ts")) {
  listenFakeLeague()
    .then(({ port }) => {
      process.stdout.write(`Lega finta in ascolto su http://127.0.0.1:${port}\n`);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
