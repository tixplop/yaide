import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { lancerYaide, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

const VERSION = `v${JSON.parse(fs.readFileSync("package.json", "utf8")).version}`;

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

const contourVisible = (loc) => loc.evaluate((e) => getComputedStyle(e).outlineStyle !== "none" && getComputedStyle(e).outlineWidth !== "0px");

test("REQ241_AC1_AC8_AC9_AC12_parcours_P193_clic_focus_sur_la_version_installee_fin_echap", async ({ page }) => {
  yaide = await lancerYaide();
  await ouvrirYaide(page, yaide.origine);
  const version = page.getByRole("button", { name: `Yaide ${VERSION}` });
  await expect(version).toHaveText(`Yaide ${VERSION}`);
  await expect(version).toHaveAttribute("aria-haspopup", "dialog");
  const repos = await version.evaluate((e) => {
    const s = getComputedStyle(e);
    return { fond: s.backgroundColor, bordure: s.borderTopWidth, couleur: s.color };
  });
  expect(repos.fond).toBe("rgba(0, 0, 0, 0)");
  expect(repos.bordure).toBe("0px");

  // Dernier arrêt de Tab de la page (AC-241-8).
  await page.getByRole("button", { name: /^Logs/ }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Processus", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(version).toBeFocused();
  expect(await contourVisible(version)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(version).not.toBeFocused();
  const dernier = await page.evaluate(() => {
    const tabulables = [...document.querySelectorAll("button, a[href], input, textarea, [tabindex]")].filter((e) => e.tabIndex >= 0 && e.offsetParent);
    return tabulables.at(-1).closest(".ya-status-version") !== null;
  });
  expect(dernier).toBe(true);

  // Clic : le dialogue s'ouvre, le focus est sur le titre de la version installée, contour visible.
  await version.click();
  const dialogue = page.getByRole("dialog", { name: "Évolutions de Yaide" });
  await expect(dialogue).toBeVisible();
  const titre = dialogue.getByRole("heading", { level: 3 }).first();
  await expect(titre).toHaveText(`${VERSION} Version installée`);
  await expect(titre).toBeFocused();
  expect(await contourVisible(titre)).toBe(true);
  const survol = await version.evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(survol).not.toBe("rgba(0, 0, 0, 0)");

  // Fin fait défiler la liste (le focus sur elle).
  const liste = dialogue.getByRole("region", { name: "Versions" });
  await liste.focus();
  await page.keyboard.press("End");
  await expect.poll(() => liste.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);

  // Tab : « Fermer », puis la liste ; Échap rend le focus à la version, contour visible.
  await page.keyboard.press("Tab");
  await expect(dialogue.getByRole("button", { name: "Fermer" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(liste).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialogue).toBeHidden();
  await expect(version).toBeFocused();
  expect(await contourVisible(version)).toBe(true);

  // Rouvert : en haut, le focus sur la version installée.
  await version.click();
  await expect(titre).toBeFocused();
  expect(await liste.evaluate((e) => e.scrollTop)).toBe(0);
});

test("REQ241_AC1_AC8_AC9_parcours_P194_800x480_connexion_coupee_espace_et_fermer_a_l_entree", async ({ page }) => {
  yaide = await lancerYaide();
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine);
  const version = page.getByRole("button", { name: `Yaide ${VERSION}` });
  await expect(version).toBeVisible();
  await page.context().setOffline(true);
  const requetes = [];
  page.on("request", (r) => requetes.push(r.url()));
  await version.focus();
  await page.keyboard.press("Space");
  const dialogue = page.getByRole("dialog", { name: "Évolutions de Yaide" });
  await expect(dialogue).toBeVisible();
  await expect(dialogue.getByRole("heading", { level: 3 }).first()).toBeFocused();
  const b = await dialogue.boundingBox();
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(800);
  expect(b.y + b.height).toBeLessThanOrEqual(480);
  const defile = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth);
  expect(defile).toBe(false);
  expect(requetes.filter((u) => /\/api\//.test(u))).toEqual([]);

  await page.keyboard.press("Tab");
  const fermer = dialogue.getByRole("button", { name: "Fermer" });
  await expect(fermer).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialogue).toBeHidden();
  await expect(version).toBeFocused();
  await page.context().setOffline(false);
});
