import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { depotExemple, lancerYaide, nomLigne, ouvrirYaide, ouvrirPourEcrire } from "./aides.js";

// P-189 : « Renommer le symbole » passé à Ctrl+Maj+R depuis « Raccourcis clavier », enregistré dans les réglages communs et appliqué sans recharger (REQ-234, REQ-235).
let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });

test("REQ234_AC3_REQ235_AC1_AC2_parcours_P189_renommer_passe_a_Ctrl_Maj_R_et_s_applique_a_tous_les_onglets", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "src", "lib.rs"), "pub fn aide() {}\n");
  fs.mkdirSync(path.join(dossier, ".yaide"), { recursive: true });
  const avant = fs.readdirSync(path.join(dossier, ".yaide"));
  const fichierRaccourcis = path.join(path.dirname(dossier), "cfg", "yaide", "raccourcis.json");
  yaide = await lancerYaide({ dossier, env: { FAUX_LSP_RICHE: "1", FAUX_LSP_CAPACITES: JSON.stringify({ renameProvider: true }) } });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  const code = page.getByRole("textbox", { name: "Éditeur main.rs" });
  await expect(code).toBeFocused();
  await expect(async () => {
    await page.keyboard.press("F2");
    await expect(page.getByRole("dialog", { name: "Renommer" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 }); // le serveur de langage se relie après l'ouverture
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Renommer" })).toHaveCount(0);
  await expect(code).toBeFocused();

  // Étape 2 : Ctrl+P, `>racc`, Entrée ; `renom` ; « Modifier » sur « Renommer le symbole ».
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">racc");
  await page.keyboard.press("Enter");
  const dialogue = page.getByRole("dialog", { name: "Raccourcis clavier" });
  await expect(dialogue.getByRole("textbox", { name: "Filtrer" })).toBeFocused();
  await expect(dialogue.getByRole("listitem")).toHaveCount(21);
  await page.keyboard.type("renom");
  await expect(dialogue.getByRole("listitem")).toHaveCount(1);
  await dialogue.getByRole("button", { name: "Modifier le raccourci de Renommer le symbole" }).click();
  const champ = dialogue.getByRole("textbox", { name: "Nouveau raccourci de Renommer le symbole" });
  await expect(champ).toBeFocused();
  await expect(dialogue.getByText("Tapez le raccourci, puis Entrée.")).toBeVisible();

  // Ctrl+P refusé, Ctrl+S en conflit, puis Ctrl+Maj+R.
  await page.keyboard.press("Control+p");
  await expect(dialogue.getByText("Ctrl+P est déjà pris par Yaide et ne se change pas.")).toBeVisible();
  await expect(champ).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Control+s");
  await expect(dialogue.getByText("Ctrl+S est déjà le raccourci de « Enregistrer ». Entrée le lui prend.")).toBeVisible();
  await page.keyboard.press("Control+Shift+r");
  await expect(champ).toHaveValue("Ctrl+Maj+R");
  await page.keyboard.press("Enter");
  const modifier = dialogue.getByRole("button", { name: "Modifier le raccourci de Renommer le symbole" });
  await expect(modifier).toBeFocused();
  await expect(dialogue.getByRole("listitem")).toContainText("Ctrl+Maj+R");
  await expect(dialogue.getByRole("button", { name: "Rétablir F2 pour Renommer le symbole" })).toBeVisible();
  await expect.poll(() => JSON.parse(fs.readFileSync(fichierRaccourcis, "utf8"))).toEqual({ renommer: "Ctrl-Shift-r" });
  expect(fs.readdirSync(path.join(dossier, ".yaide"))).toEqual(avant);

  // Échap hors attente : le dialogue se ferme. Dans main.rs, F2 ne fait plus rien et Ctrl+Maj+R ouvre « Renommer ».
  await page.keyboard.press("Escape");
  await expect(dialogue).toHaveCount(0);
  await expect(code).toBeFocused();
  await page.keyboard.press("F2");
  await expect(page.getByRole("dialog", { name: "Renommer" })).toHaveCount(0);
  await page.keyboard.press("Control+Shift+r");
  await expect(page.getByRole("dialog", { name: "Renommer" })).toBeVisible();
  await page.keyboard.press("Escape");

  // De même dans lib.rs, ouvert ensuite.
  await ouvrirPourEcrire(page, "lib.rs");
  const lib = page.getByRole("textbox", { name: "Éditeur lib.rs" });
  await expect(lib).toBeFocused();
  await expect(async () => {
    await page.keyboard.press("Control+Shift+r");
    await expect(page.getByRole("dialog", { name: "Renommer" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("F2");
  await expect(page.getByRole("dialog", { name: "Renommer" })).toHaveCount(0);
});
