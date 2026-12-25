import { test, expect, type Page } from "@playwright/test";
import { rejectOptionalCookies } from "./cookies";
import { ensureE2eTeam, ensureRepPassword, registrationStatus, seedTeamBatchPeople } from "./db";

async function loginRep(page: Page) {
  await ensureRepPassword();
  await ensureE2eTeam();
  await rejectOptionalCookies(page.context());
  await page.goto("/accedi");
  await page.getByLabel("Email").fill("rep@gmail.com");
  await page.getByLabel("Password").fill("CiaoCiao");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/(area|squadra)/);
}

async function loginPlayer(page: Page, email: string) {
  await rejectOptionalCookies(page.context());
  await page.goto("/accedi");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("CiaoCiao");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/area/);
}

async function openE2eTeamPayments(page: Page) {
  await page.goto("/squadra/pagamenti");
  const switcher = page.locator("#team-switch");
  if (await switcher.isVisible()) {
    const e2eOption = switcher.locator("option", { hasText: "E2E Squadra" });
    const e2eId = await e2eOption.getAttribute("value");
    if (e2eId && (await switcher.inputValue()) !== e2eId) {
      await switcher.selectOption(e2eId);
      await expect(switcher).toHaveValue(e2eId);
    }
  }
  await expect(page.getByRole("heading", { name: "Pagamenti squadra" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Ada Batch", exact: true })).toBeVisible();
}

test("referente paga le quote residue e il giocatore vede il canale referente", async ({ page, browser }) => {
  await ensureE2eTeam();
  const people = await seedTeamBatchPeople();
  await loginRep(page);
  await openE2eTeamPayments(page);
  await page.getByRole("button", { name: "Seleziona tutti i pagabili" }).click();
  await page.getByRole("button", { name: "Paga con Stripe" }).click();
  await expect(page).toHaveURL(/\/squadra\/pagamenti/);
  await expect(page.getByText("Pagamento riuscito")).toBeVisible();

  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  await loginPlayer(player, people.playerA);
  await player.goto("/area/registrazione/pagamento");
  await expect(player.getByText("Pagato dal referente della squadra.")).toBeVisible();
  await playerContext.close();
});

test("pagamento parziale lascia il residuo e non approva il minore senza genitore", async ({ page }) => {
  await ensureE2eTeam();
  const people = await seedTeamBatchPeople();
  await loginRep(page);
  await openE2eTeamPayments(page);
  await page.getByRole("checkbox", { name: "Ada Batch", exact: true }).check();
  await page.getByRole("button", { name: "Paga con Stripe" }).click();
  await expect(page.getByText("Pagamento riuscito")).toBeVisible();
  await page.goto("/squadra/pagamenti");
  await expect(page.getByRole("checkbox", { name: "Bruno Batch", exact: true })).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: "Ada Batch", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Seleziona tutti i pagabili" }).click();
  await page.getByRole("button", { name: "Paga con Stripe" }).click();
  await expect(page.getByText("Pagamento riuscito")).toBeVisible();
  expect(registrationStatus(people.minor)).not.toBe("APPROVED");
});
