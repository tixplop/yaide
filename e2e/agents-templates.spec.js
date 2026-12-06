import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple } from "./aides.js";
import { lancerFauxProvider, reponse } from "./faux-provider.js";

let yaide;
let faux;
test.afterEach(async () => {
  await faux?.arreter();
  await yaide?.arreter();
  faux = yaide = undefined;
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

test("REQ256_AC2_AC6_AC8_AC9_parcours_217_218_supprimer_des_agents", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  faux = await lancerFauxProvider([reponse({ texte: "Bonjour, je suis Relecteur." })]);
  const dossier = depotExemple();
  yaide = await lancerYaide({ dossier });
  const agents = path.join(dossier, ".yaide", "agents");
  for (const [nom, couleur] of [["Architecte", "violet"], ["Relecteur", "vert"], ["Testeur", "orange"], ["Comptable", "rose"]]) {
    const d = path.join(agents, nom.toLowerCase());
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "agent.json"), JSON.stringify({ nom, avatar: "", couleur }));
  }
  const relecteur = path.join(agents, "relecteur");
  fs.writeFileSync(path.join(relecteur, "MEMOIRE.md"), "memoire-relecteur\n");
  fs.mkdirSync(path.join(relecteur, "skills", "relire"), { recursive: true });
  fs.writeFileSync(path.join(relecteur, "skills", "relire", "SKILL.md"), "---\nname: relire\ndescription: relire\n---\nRelis.\n");
  const colonne = page.locator("aside.cadre-agent");
  const supprimer = colonne.getByRole("button", { name: "Supprimer", exact: true });
  const dialogue = page.getByRole("dialog", { name: "Supprimer 2 agents ?" });

  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await page.evaluate(
    async ([adresse]) => {
      const envoi = (m, c, b) => fetch(c, { method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      await envoi("PUT", "/api/agent/providers/anthropic", { adresse, cle: "sk-test" });
      await envoi("PUT", "/api/agent/profils", { nom: "sonnet", provider: "anthropic", modele: "claude-sonnet-4-5", fenetre: 200000, defaut: true });
    },
    [faux.adresse],
  );
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  // Une conversation avec Relecteur, ouverte dans un onglet de l'éditeur.
  await colonne.getByRole("checkbox", { name: "Relecteur" }).check();
  await colonne.getByRole("button", { name: "Démarrer une conversation" }).click();
  await page.getByRole("textbox", { name: "Message à l'agent" }).fill("Bonjour");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  const fil = page.getByRole("log", { name: "Conversation" });
  await expect(fil.getByText("Bonjour, je suis Relecteur.")).toBeVisible();
  await colonne.getByRole("checkbox", { name: "Relecteur" }).uncheck();
  await expect(supprimer).toHaveCount(0);

  // P-217 : Relecteur et Testeur cochés, Tab jusqu'à « Supprimer », Échap puis confirmer.
  await colonne.getByRole("checkbox", { name: "Relecteur" }).check();
  await colonne.getByRole("checkbox", { name: "Testeur" }).check();
  await colonne.getByRole("button", { name: "Démarrer une conversation" }).focus();
  await page.keyboard.press("Tab");
  await expect(supprimer).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialogue).toBeVisible();
  await expect(dialogue.getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialogue).toHaveCount(0);
  await expect(supprimer).toBeFocused();
  expect(fs.existsSync(relecteur)).toBe(true);
  await expect(colonne.getByRole("checkbox", { name: "Relecteur" })).toBeChecked();
  await expect(colonne.getByRole("checkbox", { name: "Testeur" })).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(dialogue.getByRole("list", { name: "Agents à supprimer" }).getByRole("listitem")).toHaveText(["Relecteur", "Testeur"]);
  await dialogue.getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(dialogue).toHaveCount(0);
  expect(fs.readdirSync(agents).sort()).toEqual(["architecte", "comptable"]);
  await expect(colonne.getByRole("checkbox")).toHaveCount(2);
  await expect(colonne.getByRole("checkbox", { name: "Architecte" })).toBeFocused();
  for (const c of await colonne.getByRole("checkbox").all()) await expect(c).not.toBeChecked();
  await expect(supprimer).toHaveCount(0);
  // L'onglet de la conversation garde son fil, son avatar et son nom.
  const onglet = page.getByRole("tab", { name: "Relecteur", exact: true });
  await expect(onglet).toBeVisible();
  await onglet.click();
  await expect(fil.getByText("Bonjour, je suis Relecteur.")).toBeVisible();
  await expect(onglet.locator(".ya-avatar")).toHaveText("R");

  // P-218, colonne à 240 px, un agent coché : rien ne défile en largeur, les deux boutons sont entiers.
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  const poignee = await page.getByRole("separator", { name: "Largeur de l'agent" }).boundingBox();
  const x = poignee.x + poignee.width / 2;
  const y = poignee.y + poignee.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 600, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => colonne.evaluate((e) => e.offsetWidth)).toBe(240);
  await colonne.getByRole("checkbox", { name: "Architecte" }).check();
  const demarrer = colonne.getByRole("button", { name: "Démarrer une conversation" });
  await expect(supprimer).toBeVisible();
  const [bd, bs] = [await demarrer.boundingBox(), await supprimer.boundingBox()];
  expect(bs.y).toBeGreaterThan(bd.y + bd.height - 1);
  expect(await demarrer.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  expect(await supprimer.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  const zone = await colonne.boundingBox();
  for (const b of [bd, bs]) {
    expect(b.x).toBeGreaterThanOrEqual(zone.x);
    expect(b.x + b.width).toBeLessThanOrEqual(zone.x + zone.width);
  }
  expect(await colonne.evaluate((e) => [e, ...e.querySelectorAll("*")].every((n) => n.scrollWidth <= n.clientWidth || getComputedStyle(n).overflowX !== "visible"))).toBe(true);
});
