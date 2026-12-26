import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { listenFakeLcsPass } from "../tests/lcs-pass-fake-server";

const ROOT = path.resolve(__dirname, "..");
const APP_PORT = Number.parseInt(process.env.LCS_PASS_E2E_APP_PORT ?? "3015", 10);
const FAKE_PORT = Number.parseInt(process.env.LCS_PASS_FAKE_PORT ?? "4015", 10);
const SECRET = process.env.LCS_PASS_HMAC_SECRET ?? "ci-fake-hmac-secret-piattaforma-lcs-32b";

async function main() {
  const fake = await listenFakeLcsPass(FAKE_PORT);
  const child: ChildProcess = spawn("npx", ["next", "start", "-p", String(APP_PORT)], {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      AUTH_URL: `http://localhost:${APP_PORT}`,
      PAYMENT_DRIVER: "stub",
      LCS_PASS_BASE_URL: `http://127.0.0.1:${fake.port}`,
      LCS_PASS_HMAC_SECRET: SECRET,
      LCS_PASS_SERVICE_ID: "piattaforma-lcs",
      LCS_PASS_SYNC_ENABLED: "true",
      LCS_PASS_S2S_READ_ENABLED: "true",
      LCS_PASS_INBOUND_SERVICE_ID: "lcs-pass",
      LCS_PASS_INBOUND_HMAC_SECRET: SECRET,
      CRON_SECRET: process.env.CRON_SECRET || "ci-fake-cron-secret",
    },
  });

  const shutdown = () => {
    child.kill("SIGTERM");
    fake.server.close();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  child.on("exit", (code) => {
    fake.server.close();
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
