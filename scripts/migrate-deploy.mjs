import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

/** Prisma `migrate deploy` advisory lock (see Prisma migrate engine). */
const PRISMA_MIGRATE_LOCK_ID = 72707369;

function databaseUrlFromEnv() {
  return (
    process.env.DIRECT_DATABASE_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    ""
  );
}

/** Neon pooled hostnames break advisory locks; migrate must use the direct host. */
function toDirectDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("-pooler.")) {
      parsed.hostname = parsed.hostname.replace("-pooler.", ".");
    }
    return parsed.toString();
  } catch {
    return url.replace("-pooler.", ".");
  }
}

function redactedHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "(invalid)";
  }
}

async function releaseStalePrismaLock(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT a.pid, a.state
       FROM pg_locks l
       JOIN pg_stat_activity a ON a.pid = l.pid
       WHERE l.locktype = 'advisory'
         AND l.objid = $1
         AND a.pid <> pg_backend_pid()`,
      [PRISMA_MIGRATE_LOCK_ID],
    );
    for (const row of rows) {
      if (row.state !== "idle" && row.state !== "idle in transaction") continue;
      console.warn(`migrate-deploy: terminating stale Prisma lock pid=${row.pid} state=${row.state}`);
      await client.query("SELECT pg_terminate_backend($1)", [row.pid]);
    }
  } finally {
    await client.end();
  }
}

const rawUrl = databaseUrlFromEnv();
if (!rawUrl) {
  if (process.env.VERCEL) {
    console.error("migrate-deploy: DATABASE_URL is required on Vercel so prisma migrate deploy can run at build.");
    process.exit(1);
  }
  console.warn("migrate-deploy: no DATABASE_URL, skip.");
  process.exit(0);
}

const migrateUrl = toDirectDatabaseUrl(rawUrl);
console.log(`migrate-deploy: prisma migrate deploy → ${redactedHost(migrateUrl)}`);

try {
  await releaseStalePrismaLock(migrateUrl);
} catch (error) {
  const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  console.warn(`migrate-deploy: could not inspect advisory lock (${message}); continuing.`);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const prismaBin = path.join(root, "node_modules", "prisma", "build", "index.js");
const result = spawnSync(process.execPath, [prismaBin, "migrate", "deploy"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: migrateUrl },
});

process.exit(result.status ?? 1);
