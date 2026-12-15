import { test, expect } from "@playwright/test";
import { lancerYaide, ouvrirYaide, deuxImages } from "./aides.js";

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

// P-251 : au survol, la bulle du bouton « Processus » a deux lignes, au-dessus, calée à gauche, et ne bouge pas à la relecture ;
// au clavier, Tab depuis « Logs » l'affiche, Échap la ferme et le focus reste sur le bouton.
test("REQ287_AC11_AC13_AC14_parcours_P251_info_bulle_du_bouton_processus", async ({ page }) => {
  yaide = await lancerYaide();
  await page.clock.install();
  await ouvrirYaide(page, yaide.origine);
  const bouton = page.getByRole("button", { name: "Processus", exact: true });
  const bulle = page.getByRole("tooltip");
  await bouton.hover();
  await expect(bulle).toBeVisible();
  const ligne = bulle.locator(".ya-tooltip-detail");
  await expect(ligne).toHaveText(/^Yaide : CPU \d+,\d\s%\s·\smémoire \d+,\d\s%\s\(\d+,\d\d\sGo\)$/u);
  await expect(bulle.locator("> *")).toHaveCount(2);
  await expect(bulle.locator("> *").first()).toHaveText("Processus");
  await expect(ligne).toHaveCSS("font-variant-numeric", "tabular-nums");
  const boite = async (l) => l.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { gauche: r.left, haut: r.top, bas: r.bottom };
  });
  const b = await boite(bouton);
  const avant = await boite(bulle);
  expect(Math.abs(avant.gauche - b.gauche)).toBeLessThanOrEqual(1);
  expect(avant.bas).toBeLessThanOrEqual(b.haut + 1);
  // Une relecture a lieu pendant ce temps (toutes les 2 s) : la bulle ne bouge pas.
  const relecture = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/processus");
  await page.clock.fastForward(2000);
  await (await relecture).finished();
  await deuxImages(page);
  const apres = await boite(bulle);
  expect(apres).toEqual(avant);
  await expect(bouton).not.toHaveAttribute("aria-describedby");
  expect(await bulle.evaluate((e) => !!e.closest("[aria-live]") || e.hasAttribute("aria-live"))).toBe(false);
  await expect(bouton).not.toHaveAttribute("aria-live");

  // Clavier : Tab depuis « Logs ».
  await page.mouse.move(0, 0);
  await expect(bulle).toHaveCount(0);
  await page.getByRole("button", { name: /^Logs/ }).focus();
  await page.keyboard.press("Tab");
  await expect(bouton).toBeFocused();
  await expect(bulle.locator(".ya-tooltip-detail")).toHaveText(/^Yaide : CPU/);
  await page.keyboard.press("Escape");
  await expect(bulle).toHaveCount(0);
  await expect(bouton).toBeFocused();
});
