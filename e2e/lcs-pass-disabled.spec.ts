import { test, expect } from "@playwright/test";
import { rejectOptionalCookies } from "./cookies";
import { ensureRepPassword } from "./db";

test("senza flag LCS Pass non mostra il pulsante in /area", async ({ page }) => {
  await ensureRepPassword();
  await rejectOptionalCookies(page.context());
  await page.goto("/accedi");
  await page.getByLabel("Email").fill("rep@gmail.com");
  await page.getByLabel("Password").fill("CiaoCiao");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/(area|squadra|admin)/);
  await expect(page.getByRole("button", { name: "Apri il pass" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aggiungi a Google Wallet" })).toHaveCount(0);
});
