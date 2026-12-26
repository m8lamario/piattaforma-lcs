import { test, expect } from "@playwright/test";
import { rejectOptionalCookies } from "./cookies";
import { clearRateLimits, prepareLcsPassE2e, registrationStatus } from "./db";

async function login(page: import("@playwright/test").Page, email: string) {
  await clearRateLimits("login");
  await rejectOptionalCookies(page.context(), "http://localhost:3015");
  await page.goto("/accedi");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("CiaoCiao");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/(area|squadra|admin)/);
}

test.describe("LCS Pass", () => {
  test("endsAt, anteprima, avvio, pulsante in /area e ritiro", async ({ page, browser }) => {
    const prepared = prepareLcsPassE2e();

    await login(page, "it@estudentsleague.it");
    await page.goto(`/admin/lcs-pass?editionId=${prepared.editionId}`);
    await expect(page.getByRole("heading", { name: "LCS Pass", exact: true })).toBeVisible();
    await expect(page.getByText(prepared.editionId)).toBeVisible();
    await expect(page.getByText("Questa anteprima non scrive e non chiama LCS Pass.")).toBeVisible();
    await expect(page.getByText("Elena R.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Avvia pass per questa edizione" })).toBeVisible();

    await page.getByRole("button", { name: "Avvia pass per questa edizione" }).click();
    await expect(page.getByRole("button", { name: "Arresta i pass di questa edizione" })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Sincronizza ora" }).click();
    await expect(page.getByRole("button", { name: "Sincronizza ora" })).toBeEnabled({ timeout: 45_000 });

    const playerContext = await browser.newContext();
    const player = await playerContext.newPage();
    await login(player, prepared.playerEmail);
    await expect(player).toHaveURL(/\/area/);
    await expect(player.getByRole("button", { name: "Apri il pass" })).toBeVisible();
    await player.getByRole("button", { name: "Apri il pass" }).click();
    await expect(player).toHaveURL(/\/p\//, { timeout: 20_000 });

    await player.goto("/area/account");
    await player.getByRole("button", { name: "Ritira iscrizione" }).click();
    await player.getByRole("button", { name: "Ritira iscrizione" }).click();
    await expect.poll(() => registrationStatus(prepared.playerEmail), { timeout: 20_000 }).toBe("WITHDRAWN");

    await player.goto("/area");
    await expect(player.getByText("Questa iscrizione è stata ritirata.")).toBeVisible();

    await page.goto(`/admin/lcs-pass?editionId=${prepared.editionId}`);
    await page.getByRole("button", { name: "Sincronizza ora" }).click();
    await expect(page.getByRole("button", { name: "Sincronizza ora" })).toBeEnabled({ timeout: 45_000 });

    await player.goto("/area");
    await expect(player.getByRole("button", { name: "Apri il pass" })).toHaveCount(0);
    await playerContext.close();
  });
});
