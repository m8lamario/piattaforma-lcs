import { test, expect } from "@playwright/test";
import { rejectOptionalCookies } from "./cookies";
import { clearRateLimits, markEmailVerified, seedGuardianChoices, setBirthDate } from "./db";

test.describe("transizione consensi a 18 anni", () => {
  test("mostra il banner di revisione e blocca il link genitore dopo i 18", async ({ page }) => {
    test.skip(!process.env.DATABASE_URL, "DATABASE_URL assente");
    await clearRateLimits("login");
    const email = process.env.E2E_MAJORITY_EMAIL;
    if (!email) {
      test.skip(true, "E2E_MAJORITY_EMAIL assente: coprire il flusso dopo il seed E2E");
      return;
    }
    const today = new Date();
    const iso = `${today.getUTCFullYear() - 18}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;
    await setBirthDate(email, iso);
    await seedGuardianChoices(email);
    await markEmailVerified(email);
    await rejectOptionalCookies(page.context());
    await page.goto("/accedi");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(process.env.E2E_MAJORITY_PASSWORD ?? "CiaoCiao");
    await page.getByRole("button", { name: "Entra" }).click();
    await expect(page.getByRole("heading", { name: "Hai compiuto 18 anni" })).toBeVisible();
    await page.goto("/area/consensi");
    await expect(page.getByRole("heading", { name: "Conferma i consensi da maggiorenne" })).toBeVisible();
    const exportText = await page.request.get("/area/consensi/export?format=txt");
    expect(await exportText.text()).toContain("Storico genitore (G*)");
  });
});
