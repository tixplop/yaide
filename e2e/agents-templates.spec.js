import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple } from "./aides.js";

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
  yaide = undefined;
});

const lire = (...chemin) => fs.readFileSync(path.join(...chemin), "utf8");

test("REQ253_AC4_AC5_AC9_AC13_parcours_215_216_creer_un_agent_a_partir_d_un_template", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  const dossier = depotExemple();
  yaide = await lancerYaide({ dossier });
  const agents = path.join(dossier, ".yaide", "agents");
  const colonne = page.locator("aside.cadre-agent");
  const nouveauTemplate = colonne.getByRole("button", { name: "Créer à partir d'un template…" });
  const dialogue = page.getByRole("dialog", { name: "Templates d'agents" });

  // P-215, 1280 × 800 : choix de « Comptable » à la souris, rien d'écrit avant « Enregistrer ».
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine);
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  await colonne.getByRole("button", { name: "Nouvel agent" }).first().click();
  await nouveauTemplate.click();
  await expect(dialogue).toBeVisible();
  await dialogue.getByRole("option", { name: "Comptable" }).click();
  await expect(dialogue).toHaveCount(0);
  await expect(colonne.getByLabel("Nom", { exact: true })).toHaveValue("Comptable");
  await expect(colonne.getByText("Template : Comptable. Ses textes iront dans AGENTS.md et PERSONA.md.")).toBeVisible();
  expect(fs.existsSync(path.join(dossier, ".yaide"))).toBe(false);
  await colonne.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(colonne.getByText("Agent « Comptable » créé.")).toBeVisible();
  await expect(nouveauTemplate).toHaveCount(0);
  const comptable = path.join(agents, "comptable");
  expect(JSON.parse(lire(comptable, "agent.json"))).toMatchObject({ nom: "Comptable", avatar: "🧮", couleur: "vert" });
  expect(lire(comptable, "AGENTS.md")).toBe(lire("src", "agent", "templates", "comptable", "AGENTS.md"));
  expect(lire(comptable, "PERSONA.md")).toBe(lire("src", "agent", "templates", "comptable", "PERSONA.md"));

  // P-216, 800 × 480, colonne à 240 px : dialogue entier, seule la liste défile, bouton sur deux lignes.
  await page.setViewportSize({ width: 800, height: 480 });
  await colonne.getByRole("button", { name: "Retour aux agents" }).click();
  await colonne.getByRole("button", { name: "Nouvel agent" }).first().click();
  const poignee = await page.getByRole("separator", { name: "Largeur de l'agent" }).boundingBox();
  const x = poignee.x + poignee.width / 2;
  const y = poignee.y + poignee.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 600, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => colonne.evaluate((e) => e.offsetWidth)).toBe(240);
  const bouton = await nouveauTemplate.boundingBox();
  expect(bouton.height).toBeGreaterThan(36);
  expect(await nouveauTemplate.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  expect(await colonne.evaluate((e) => [e, ...e.querySelectorAll("*")].every((n) => n.scrollWidth <= n.clientWidth || getComputedStyle(n).overflowX !== "visible"))).toBe(true);
  await nouveauTemplate.click();
  await expect(dialogue).toBeVisible();
  const cadre = await dialogue.boundingBox();
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.y).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(800);
  expect(cadre.y + cadre.height).toBeLessThanOrEqual(480);
  const defilement = await dialogue.evaluate((d) => ({
    dialogue: d.scrollHeight > d.clientHeight,
    liste: d.querySelector('[role="listbox"]').scrollHeight > d.querySelector('[role="listbox"]').clientHeight,
    page: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
  }));
  expect(defilement).toEqual({ dialogue: false, liste: true, page: false });
  await dialogue.getByRole("option", { name: "Comptable" }).click();
  await expect(dialogue).toHaveCount(0);
  // Le nom est déjà pris : refus sous « Nom », rien d'écrit de plus, le template reste retenu.
  await colonne.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(colonne.getByText("Ce nom est déjà pris. Choisissez-en un autre.")).toBeVisible();
  await expect(colonne.getByLabel("Nom", { exact: true })).toBeFocused();
  await expect(colonne.getByText("Template : Comptable.")).toBeVisible();
  expect(fs.readdirSync(agents)).toEqual(["comptable"]);
  // « Compta perso », Gris : le dossier suit le nom.
  await colonne.getByLabel("Nom", { exact: true }).fill("Compta perso");
  await colonne.getByRole("radio", { name: "Gris" }).check({ force: true });
  await colonne.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(colonne.getByText("Agent « Compta perso » créé.")).toBeVisible();
  const perso = path.join(agents, "compta-perso");
  expect(JSON.parse(lire(perso, "agent.json"))).toMatchObject({ nom: "Compta perso", avatar: "🧮", couleur: "gris" });
  expect(lire(perso, "AGENTS.md")).toBe(lire("src", "agent", "templates", "comptable", "AGENTS.md"));
  expect(lire(perso, "PERSONA.md")).toBe(lire("src", "agent", "templates", "comptable", "PERSONA.md"));
});
