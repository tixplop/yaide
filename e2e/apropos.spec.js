import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { depotExemple, lancerYaide, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(() => yaide?.arreter());

const CHEMIN_LONG = "clients/agence-durand/2026/refonte-du-site-vitrine/code/projet";
const tip = (page) => page.locator('[role="tooltip"]:popover-open');
const contourVisible = (loc) => loc.evaluate((e) => getComputedStyle(e).outlineStyle !== "none" && getComputedStyle(e).outlineWidth !== "0px");

// AC-251-10 : la phrase est entière, sur plusieurs lignes, sans défilement du dialogue.
async function phraseEntiere(dialogue) {
  const m = await dialogue.locator(".ya-apropos-phrase").evaluate((e) => {
    const s = getComputedStyle(e);
    return { largeur: e.scrollWidth <= e.clientWidth, hauteur: e.scrollHeight <= e.clientHeight, points: s.textOverflow, lignes: e.getBoundingClientRect().height > parseFloat(s.lineHeight) * 1.5 };
  });
  expect(m).toEqual({ largeur: true, hauteur: true, points: "clip", lignes: true });
  expect(await dialogue.evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true);
}

test("REQ250_AC11_AC12_REQ251_AC5_AC8_AC9_AC10_parcours_P214_puis_P213_etape_2_symbole_tab_dialogue_entier", async ({ page }) => {
  const dossier = depotExemple(CHEMIN_LONG);
  fs.mkdirSync(path.join(dossier, ".yaide"));
  fs.writeFileSync(path.join(dossier, ".yaide", "interface.json"), '{ "couleur": "#2e7d32" }\n');
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });

  // AC-250-12 : symbole de 18 px, bord gauche à 8 px, même fond que l'icône de l'onglet.
  const aPropos = page.getByRole("button", { name: "À propos de Yaide" });
  const symbole = aPropos.locator("svg");
  const fondIcone = decodeURIComponent(await page.locator('link[rel="icon"]').getAttribute("href")).match(/<rect[^>]*fill="([^"]+)"/)[1];
  expect(fondIcone).toBe("#2e7d32");
  const fondSymbole = () => symbole.locator("rect").getAttribute("fill");
  expect(await fondSymbole()).toBe(fondIcone);
  expect(await symbole.getAttribute("viewBox")).toBe("0 0 64 64");
  const boite = await symbole.boundingBox();
  expect([boite.x, boite.width, boite.height]).toEqual([8, 18, 18]);
  await aPropos.hover();
  expect(await fondSymbole()).toBe(fondIcone);
  await page.getByRole("button", { name: "Thème clair", exact: true }).click();
  expect(await fondSymbole()).toBe(fondIcone);
  await page.getByRole("button", { name: "Thème clair", exact: true }).click();

  // AC-251-8 : premier arrêt de Tab, juste avant « Ouverture rapide » ; info-bulle sous lui, bords gauches alignés.
  await page.getByRole("button", { name: "Ouverture rapide" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(aPropos).toBeFocused();
  const premier = await page.evaluate(() => [...document.querySelectorAll("button, a[href], input, textarea, [tabindex]")].find((e) => e.tabIndex >= 0 && e.offsetParent)?.getAttribute("aria-label"));
  expect(premier).toBe("À propos de Yaide");
  await expect(tip(page)).toHaveText("À propos de Yaide");
  const b = await aPropos.boundingBox();
  const t = await tip(page).boundingBox();
  expect(t.y).toBeGreaterThanOrEqual(b.y + b.height);
  expect(Math.abs(t.x - b.x)).toBeLessThanOrEqual(1);

  // AC-251-5, AC-251-9 : 800 × 480, chemin long.
  await page.keyboard.press("Enter");
  const dialogue = page.getByRole("dialog", { name: "À propos de Yaide" });
  await expect(dialogue).toBeVisible();
  await phraseEntiere(dialogue);
  const d = await dialogue.boundingBox();
  expect(d.width).toBe(420);
  expect(d.x).toBeGreaterThanOrEqual(0);
  expect(d.y).toBeGreaterThanOrEqual(0);
  expect(d.x + d.width).toBeLessThanOrEqual(800);
  expect(d.y + d.height).toBeLessThanOrEqual(480);
  expect(await page.evaluate(() => [document.documentElement.scrollHeight <= innerHeight, document.documentElement.scrollWidth <= innerWidth])).toEqual([true, true]);
  const lieu = dialogue.locator(".ya-apropos-chemin");
  expect(await lieu.getAttribute("title")).toBe(yaide.dossier);
  const mesure = await lieu.evaluate((e) => {
    const s = getComputedStyle(e);
    const bdi = e.querySelector("bdi").getBoundingClientRect();
    const p = e.getBoundingClientRect();
    return { rtl: s.direction, points: s.textOverflow, coupe: e.scrollWidth > e.clientWidth, ligne: p.height <= parseFloat(s.lineHeight) + 1, finVisible: bdi.right <= p.right + 1, debutCoupe: bdi.left < p.left };
  });
  expect(mesure).toEqual({ rtl: "rtl", points: "ellipsis", coupe: true, ligne: true, finVisible: true, debutCoupe: true });
  expect(yaide.dossier.endsWith("code/projet")).toBe(true);
  // « Fermer » seul focalisable, avec son contour dès l'ouverture.
  const fermer = dialogue.getByRole("button", { name: "Fermer" });
  await expect(fermer).toBeFocused();
  expect(await contourVisible(fermer)).toBe(true);
  for (const touche of ["Tab", "Shift+Tab"]) {
    await page.keyboard.press(touche);
    await expect(fermer).toBeFocused();
  }
  expect(await aPropos.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await fondSymbole()).toBe(fondIcone);
  await page.keyboard.press("Escape");
  await expect(dialogue).toBeHidden();
  await expect(aPropos).toBeFocused();
  expect(await contourVisible(aPropos)).toBe(true);

  // P-213 étape 2 : 1280 × 800, clic, dialogue entier, le voile ferme.
  await page.setViewportSize({ width: 1280, height: 800 });
  await aPropos.click();
  await expect(dialogue).toBeVisible();
  await phraseEntiere(dialogue);
  const g = await dialogue.boundingBox();
  expect(g.width).toBe(420);
  expect(g.x).toBeGreaterThanOrEqual(0);
  expect(g.y).toBeGreaterThanOrEqual(0);
  expect(g.x + g.width).toBeLessThanOrEqual(1280);
  expect(g.y + g.height).toBeLessThanOrEqual(800);
  await page.mouse.click(10, 400);
  await expect(dialogue).toBeHidden();
  await expect(aPropos).toBeFocused();
});
