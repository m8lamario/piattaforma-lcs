import { execSync } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const SCRIPT = path.join(ROOT, "e2e", "db-cli.ts");

function run(command: string, value: string) {
  const output = execSync(`npx tsx "${SCRIPT}" ${command} ${JSON.stringify(value)}`, {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
  });
  const lines = output.trim().split(/\r?\n/).filter(Boolean);
  return lines[lines.length - 1] ?? "";
}

export async function ensureRepPassword() {
  run("ensure-rep-password", "rep@gmail.com");
}

export async function ensureE2eTeam() {
  run("ensure-e2e-team", "rep@gmail.com");
}

export async function markEmailVerified(email: string) {
  run("verify-email", email);
}

export function userExists(email: string) {
  return run("user-exists", email) === "yes";
}

export async function replaceGuardianAuthorizeToken(playerEmail: string) {
  return run("replace-guardian-token", playerEmail);
}

export async function guardianAuthorizeEmailQueued(playerEmail: string) {
  return run("guardian-email-queued", playerEmail) === "true";
}

export async function clearRateLimits(prefix: string) {
  run("clear-rate-limits", prefix);
}

export async function setBirthDate(email: string, isoDate: string) {
  run("set-birth-date", `${email}|${isoDate}`);
}

export async function seedGuardianChoices(email: string) {
  run("seed-guardian-choices", email);
}

export async function seedTeamBatchPeople() {
  await ensureE2eTeam();
  const raw = run("seed-team-batch-people", "rep@gmail.com");
  const [playerA, playerB, minor] = raw.split("|");
  return { playerA: playerA ?? "", playerB: playerB ?? "", minor: minor ?? "" };
}

export function registrationStatus(email: string) {
  return run("registration-status", email);
}

export function prepareLcsPassE2e() {
  const raw = run("prepare-lcs-pass-e2e", "ok");
  return JSON.parse(raw) as { editionId: string; playerEmail: string; registrationId: string };
}
