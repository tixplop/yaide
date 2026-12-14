import { test, expect } from "@playwright/test";
import { lancerYaide, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

// P-248 : un shell lance `sleep 300`, l'onglet « Processus » le montre avec le shell ; un `sleep 301` apparaît seul ;
// on choisit `sleep 300`, on l'arrête, la rangée part et le shell reste ouvert.
test("REQ287_AC2_AC3_parcours_P248_les_processus_du_shell_apparaissent_seuls_et_un_arret_les_retire", async ({ page }) => {
  yaide = await lancerYaide();
  await ouvrirYaide(page, yaide.origine);
  const shell = page.locator('.shells-corps .terminal-zone[aria-label^="Shell"]:visible .xterm-helper-textarea');
  await expect(page.locator(".shells-corps .terminal-zone:visible")).toContainText(/[$#]/);
  await shell.focus();
  await page.keyboard.type("sleep 300");
  await page.keyboard.press("Enter");

  await page.getByRole("button", { name: "Processus", exact: true }).click();
  const grille = page.getByRole("grid", { name: "Processus" });
  const rangee = (texte) => grille.getByRole("row").filter({ hasText: texte });
  const arreter = page.getByRole("button", { name: "Arrêter le processus" });
  await expect(rangee("sleep 300")).toBeVisible();
  await expect(rangee("/bin/sh")).toBeVisible();
  for (const r of [rangee("sleep 300"), rangee("/bin/sh")]) {
    const cellules = r.getByRole("gridcell");
    await expect(cellules.nth(0)).toHaveText(/^\d+$/);
    await expect(cellules.nth(2)).toHaveText(/^\d+,\d\sMo$/);
    await expect(cellules.nth(3)).toHaveText(/^\d+,\d\s%$/);
  }

  // Un processus lancé ensuite apparaît en moins de 5 s, onglet « Processus » resté ouvert.
  // Au premier plan, le shell attend `sleep 300` et le libère aussitôt arrêté ; `sleep 301` va dans un second shell.
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await expect(page.getByRole("tab", { name: /^shell \d+$/ })).toHaveCount(2);
  await expect(page.locator('.shells-corps .terminal-zone:visible')).toContainText(/[$#]/);
  await shell.focus();
  await page.keyboard.type("sleep 301");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Processus" }).click();
  await expect(rangee("sleep 301")).toBeVisible({ timeout: 5000 });

  // Rien de choisi : le bouton est grisé ; la rangée choisie l'active.
  await expect(arreter).toBeDisabled();
  await rangee("sleep 300").click();
  await expect(rangee("sleep 300")).toHaveAttribute("aria-selected", "true");
  await expect(arreter).toBeEnabled();
  await arreter.click();
  await expect(rangee("sleep 300")).toHaveCount(0, { timeout: 5000 });
  await expect(arreter).toBeDisabled();
  await expect(rangee("sleep 301")).toBeVisible();
  await expect(page.getByRole("tab", { name: /^shell \d+$/ })).toHaveCount(2);
});
