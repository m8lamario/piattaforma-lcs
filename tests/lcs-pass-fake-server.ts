/**
 * Finto LCS Pass locale: verifica davvero la firma HMAC e espone sync/status/erase/web-link/wallet-link.
 * Uso: npx tsx tests/lcs-pass-fake-server.ts
 * Env: LCS_PASS_FAKE_PORT (default 4015), LCS_PASS_HMAC_SECRET, LCS_PASS_SERVICE_ID.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { verifyHmacSha256, buildSigningString, isTimestampFresh, parseUnixTimestamp } from "../src/features/lcs-pass/domain/hmac";

export const FAKE_HMAC_SECRET = "ci-fake-hmac-secret-piattaforma-lcs-32b";

type PassRecord = {
  passId: string;
  key: string;
  sourceVersion: number;
  status: string;
  body: Record<string, unknown>;
};

export type FakeLcsPassState = {
  passes: Map<string, PassRecord>;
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

function keyOf(body: { externalUserId?: string; editionId?: string; category?: string }) {
  return `${body.externalUserId ?? ""}:${body.editionId ?? ""}:${body.category ?? ""}`;
}

export function createFakeLcsPassServer(input?: {
  secret?: string;
  expectedServiceId?: string;
  state?: FakeLcsPassState;
}) {
  const secret = input?.secret ?? process.env.LCS_PASS_HMAC_SECRET ?? FAKE_HMAC_SECRET;
  const expectedServiceId = input?.expectedServiceId ?? process.env.LCS_PASS_SERVICE_ID ?? "piattaforma-lcs";
  const state: FakeLcsPassState = input?.state ?? { passes: new Map(), nonces: new Set() };
  let seq = 0;

  const server: Server = createServer(async (req, res) => {
    const host = req.headers.host ?? "127.0.0.1";
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true, passes: state.passes.size });
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/p/")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>Pass finto</body></html>");
      return;
    }
    if (req.method !== "POST") {
      json(res, 405, { error: { code: "METHOD_NOT_ALLOWED" } });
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

    const key = keyOf({
      externalUserId: String(parsed.externalUserId ?? ""),
      editionId: String(parsed.editionId ?? ""),
      category: String(parsed.category ?? ""),
    });
    const incomingVersion = typeof parsed.sourceVersion === "number" ? parsed.sourceVersion : 0;
    const existing = state.passes.get(key);

    if (url.pathname === "/api/v1/passes/sync") {
      if (existing && incomingVersion < existing.sourceVersion) {
        json(res, 200, { applied: false });
        return;
      }
      seq += 1;
      const passId = existing?.passId ?? `fake-pass-${seq}`;
      state.passes.set(key, {
        passId,
        key,
        sourceVersion: Math.max(incomingVersion, existing?.sourceVersion ?? 0),
        status: "ACTIVE",
        body: parsed,
      });
      json(res, 200, { applied: true, passId, status: "ACTIVE" });
      return;
    }

    if (url.pathname === "/api/v1/passes/status") {
      if (!existing) {
        json(res, 404, { error: { code: "PASS_NOT_FOUND" } });
        return;
      }
      if (incomingVersion < existing.sourceVersion) {
        json(res, 200, { applied: false, passId: existing.passId });
        return;
      }
      existing.status = String(parsed.status ?? existing.status);
      existing.sourceVersion = Math.max(incomingVersion, existing.sourceVersion);
      json(res, 200, { applied: true, passId: existing.passId, status: existing.status });
      return;
    }

    if (url.pathname === "/api/v1/passes/erase") {
      if (!existing) {
        json(res, 200, { applied: true, erased: false });
        return;
      }
      if (incomingVersion < existing.sourceVersion) {
        json(res, 200, { applied: false, erased: false });
        return;
      }
      state.passes.delete(key);
      json(res, 200, { applied: true, erased: true });
      return;
    }

    if (url.pathname === "/api/v1/passes/web-link") {
      if (!existing) {
        json(res, 404, { error: { code: "PASS_NOT_FOUND" } });
        return;
      }
      const origin = `http://127.0.0.1:${(server.address() as { port: number } | null)?.port ?? 4015}`;
      json(res, 200, { passId: existing.passId, webPassUrl: `${origin}/p/${existing.passId}` });
      return;
    }

    if (url.pathname === "/api/v1/passes/wallet-link") {
      json(res, 503, { error: { code: "WALLET_NOT_CONFIGURED" } });
      return;
    }

    if (url.pathname === "/api/v1/passes/activate") {
      const forced = process.env.LCS_PASS_FAKE_ACTIVATE_ERROR;
      const forcedStatus = Number.parseInt(process.env.LCS_PASS_FAKE_ACTIVATE_STATUS ?? "", 10);
      if (forced) {
        json(res, Number.isFinite(forcedStatus) ? forcedStatus : 404, { error: { code: forced } });
        return;
      }
      if (existing) {
        json(res, 200, {
          applied: true,
          created: false,
          passId: existing.passId,
          opaqueId: existing.passId,
          status: existing.status,
        });
        return;
      }
      const snapshotVersion = typeof parsed.sourceVersion === "number" ? parsed.sourceVersion : 1;
      seq += 1;
      const passId = `fake-pass-${seq}`;
      state.passes.set(key, {
        passId,
        key,
        sourceVersion: snapshotVersion,
        status: "ACTIVE",
        body: parsed,
      });
      json(res, 200, {
        applied: true,
        created: true,
        passId,
        opaqueId: passId,
        status: "ACTIVE",
        sourceVersion: snapshotVersion,
      });
      return;
    }

    json(res, 404, { error: { code: "PASS_NOT_FOUND" } });
  });

  return { server, state, secret, expectedServiceId };
}

export function listenFakeLcsPass(port = Number.parseInt(process.env.LCS_PASS_FAKE_PORT ?? "4015", 10)) {
  const { server, state } = createFakeLcsPassServer();
  return new Promise<{ server: Server; port: number; state: FakeLcsPassState }>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({ server, port: bound, state });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("lcs-pass-fake-server.ts")) {
  listenFakeLcsPass()
    .then(({ port }) => {
      process.stdout.write(`LCS Pass finto in ascolto su http://127.0.0.1:${port}\n`);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

