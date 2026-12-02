import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { depotExemple, lancerYaide, nomLigne, ouvrirYaide } from "./aides.js";

// P-187 puis P-188 (étapes 1 et 2) : renommer `aide` dans trois fichiers avec un aperçu, puis une action de code par commande dont le serveur demande une modification (REQ-230, REQ-231).
let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });

test("REQ230_AC1_AC2_REQ231_AC2_parcours_P187_F2_aide_en_aider_apercu_de_trois_fichiers_puis_P188_action_par_commande_et_applyEdit", async ({ page }) => {
  const dossier = depotExemple();
  const main = path.join(dossier, "src", "main.rs");
  const outils = path.join(dossier, "src", "outils.rs");
  const essai = path.join(dossier, "tests", "aide.rs");
  fs.mkdirSync(path.dirname(essai));
  const texteMain = "fn main() {\n    aide();\n    let x = foo;\n}\n\nfn aide() {}\n";
  fs.writeFileSync(main, texteMain);
  fs.writeFileSync(outils, "// outils\n\npub fn aide() {}\n");
  fs.writeFileSync(essai, "fn essai() { aide(); }\n");
  const uri = (f) => pathToFileURL(f).href;
  const renommage = {
    changes: {
      [uri(main)]: [{ range: plage(1, 4, 8), newText: "aider" }, { range: plage(5, 3, 7), newText: "aider" }],
      [uri(outils)]: [{ range: plage(2, 7, 11), newText: "aider" }],
      [uri(essai)]: [{ range: plage(0, 13, 17), newText: "aider" }],
    },
  };
  const importation = { changes: { [uri(main)]: [{ range: plage(0, 0, 0), newText: "use outils::importe;\n" }], [uri(outils)]: [{ range: plage(0, 0, 0), newText: "// importé\n" }] } };
  const reponses = {
    "textDocument/rename": renommage,
    "textDocument/codeAction": [{ title: "Importer outils", kind: "quickfix", command: { title: "Importer outils", command: "yaide.importer", arguments: [importation] } }],
  };
  yaide = await lancerYaide({ dossier, env: { FAUX_LSP_RICHE: "1", FAUX_LSP_CAPACITES: JSON.stringify({ renameProvider: true, codeActionProvider: true }), FAUX_LSP_REPONSES: JSON.stringify(reponses) } });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ligne(page, "main.rs").click();
  const code = page.getByRole("textbox", { name: "Éditeur main.rs" });
  await expect(code).toBeFocused();
  await expect(page.locator(".cm-lintRange-error")).toHaveText("foo"); // le serveur est relié

  // P-187 : curseur sur `aide` (ligne 2), F2 : « Renommer », `aide` sélectionné ; `aider`, Entrée : l'aperçu de trois fichiers.
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("F2");
  const saisie = page.getByRole("dialog", { name: "Renommer" }).getByRole("textbox", { name: "Nouveau nom" });
  await expect(saisie).toHaveValue("aide");
  await page.keyboard.type("aider");
  await page.keyboard.press("Enter");
  const apercu = page.getByRole("dialog", { name: "Renommer aide en aider" });
  await expect(apercu).toBeVisible();
  await expect(apercu).toHaveAccessibleDescription(/4 modifications dans 3 fichiers/);
  await expect(apercu.getByRole("listitem")).toHaveText(["src/main.rs2 modifications", "src/outils.rs1 modification", "tests/aide.rs1 modification"]);
  expect(fs.readFileSync(outils, "utf8")).toContain("fn aide()");

  // « Appliquer » : l'onglet est modifié sans être enregistré, les deux autres fichiers sont écrits sur le disque.
  await apercu.getByRole("button", { name: "Appliquer" }).click();
  await expect(apercu).toHaveCount(0);
  await expect(code).toBeFocused();
  await expect(page.getByRole("tab", { name: "main.rs, modifié" })).toBeVisible();
  await expect(code).toContainText("fn aider() {}");
  expect(fs.readFileSync(main, "utf8")).toBe(texteMain);
  await expect.poll(() => fs.readFileSync(outils, "utf8")).toBe("// outils\n\npub fn aider() {}\n");
  await expect.poll(() => fs.readFileSync(essai, "utf8")).toBe("fn essai() { aider(); }\n");

  // P-188 : curseur sur `foo`, Ctrl+. : le menu « Actions de code » ; Entrée : la commande part, le serveur demande deux modifications.
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+.");
  const menu = page.getByRole("menu", { name: "Actions de code" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Importer outils"]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(code).toBeFocused();
  await expect(code).toContainText("use outils::importe;");
  await expect.poll(() => fs.readFileSync(outils, "utf8")).toBe("// importé\n// outils\n\npub fn aider() {}\n");
  expect(fs.readFileSync(main, "utf8")).toBe(texteMain);
});
