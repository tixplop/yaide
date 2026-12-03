import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { depotExemple, lancerYaide, nomLigne, ouvrirYaide, ouvrirPourEcrire } from "./aides.js";

// P-187 puis P-188 (étapes 1 et 2), puis P-191 (étapes 1, 3, 4 et le placement au clavier : REQ-240) : renommer `aide` dans trois fichiers avec un aperçu, puis une action de code par commande dont le serveur demande une modification (REQ-230, REQ-231).
let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });

/** Le centre (x, y) du texte `mot` dans la ligne de code qui contient `ligneTexte`. */
const centreDuMot = (page, ligneTexte, mot) =>
  page.evaluate(
    ([l, m]) => {
      const ligne = [...document.querySelectorAll(".cm-line")].find((e) => e.textContent.includes(l));
      const marcheur = document.createTreeWalker(ligne, NodeFilter.SHOW_TEXT);
      for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) {
        const i = n.data.indexOf(m);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + m.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, haut: b.y, bas: b.y + b.height };
      }
      throw new Error(`${m} introuvable`);
    },
    [ligneTexte, mot],
  );
/** Le curseur du texte : sa boîte (x, y du haut, hauteur), lue sur la sélection du navigateur, qui reste dans l'éditeur pendant que le menu a le focus. */
const curseur = (page) =>
  page.evaluate(() => {
    const sel = document.getSelection();
    const r = sel.getRangeAt(0).cloneRange();
    let b = r.getClientRects()[0];
    if (!b) {
      const n = r.startContainer;
      const t = n.nodeType === 3 ? n : n.childNodes[r.startOffset] ?? n;
      const e = document.createRange();
      e.selectNodeContents(t);
      b = e.getClientRects()[0] ?? e.getBoundingClientRect();
    }
    return { x: b.x, y: b.y, height: b.height };
  });
const clicDroit = (page, p) => page.mouse.click(p.x, p.y, { button: "right" });
const NEUF = ["Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références", "Renommer le symbole", "Actions de code", "Organiser les imports", "Formater le document", "Formater la sélection"];

test("REQ240_AC1_AC2_AC3_AC7_AC9_REQ230_AC1_AC2_REQ231_AC2_parcours_P187_F2_aide_en_aider_apercu_de_trois_fichiers_puis_P188_action_par_commande_et_applyEdit", async ({ page }) => {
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
  yaide = await lancerYaide({ dossier, env: { FAUX_LSP_RICHE: "1", FAUX_LSP_CAPACITES: JSON.stringify({ renameProvider: true, codeActionProvider: true, documentFormattingProvider: true, documentRangeFormattingProvider: true }), FAUX_LSP_REPONSES: JSON.stringify(reponses) } });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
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

  // P-191 étape 1 : clic droit au milieu de `aider`, ligne 3 → le curseur va au point du clic, le menu s'ouvre à ce point (AC-240-1, AC-240-7).
  const mot = await centreDuMot(page, "aider();", "aider");
  await clicDroit(page, mot);
  const actions = page.getByRole("menu", { name: "Actions sur le code" });
  await expect(actions).toBeVisible();
  const items = actions.getByRole("menuitem");
  await expect(items).toHaveCount(9);
  for (const [i, nom] of NEUF.entries()) await expect(items.nth(i)).toHaveAccessibleName(nom);
  await expect(actions.getByRole("separator")).toHaveCount(2);
  await expect(items.first()).toBeFocused();
  const c = await curseur(page);
  expect(Math.abs(c.x - mot.x)).toBeLessThan(10);
  expect(c.y).toBeGreaterThan(mot.haut - 2);
  expect(c.y).toBeLessThan(mot.bas);
  const boite = await actions.boundingBox();
  expect(Math.abs(boite.x - mot.x)).toBeLessThan(1.5);
  expect(Math.abs(boite.y - mot.y)).toBeLessThan(1.5);
  const fenetre = page.viewportSize();
  expect(boite.x + boite.width).toBeLessThanOrEqual(fenetre.width);
  expect(boite.y + boite.height).toBeLessThanOrEqual(fenetre.height);

  // Étape 3 : « Renommer le symbole » → le dialogue « Renommer » avec `aider` (AC-240-2) ; Échap, le focus revient dans l'éditeur.
  await items.nth(4).click();
  await expect(actions).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Renommer" }).getByRole("textbox", { name: "Nouveau nom" })).toHaveValue("aider");
  await page.keyboard.press("Escape");
  await expect(code).toBeFocused();

  // Étape 4 : lignes 3 à 5 sélectionnées, clic droit dans la sélection → elle reste ; hors de la sélection → elle disparaît (AC-240-3).
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  const fond = page.locator(".cm-selectionBackground");
  await expect(fond.first()).toBeVisible();
  await clicDroit(page, await centreDuMot(page, "let x", "foo"));
  await expect(actions).toBeVisible();
  await expect(fond.first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toHaveCount(0);
  await expect(code).toBeFocused();
  const hors = await centreDuMot(page, "fn aider() {}", "aider");
  await clicDroit(page, hors);
  await expect(actions).toBeVisible();
  await expect(fond).toHaveCount(0);
  const c2 = await curseur(page);
  expect(Math.abs(c2.x - hors.x)).toBeLessThan(10);
  expect(c2.y).toBeGreaterThan(hors.haut - 2);
  expect(c2.y).toBeLessThan(hors.bas);

  // AC-240-9 : clic gauche ailleurs, menu ouvert → il se ferme, le curseur reste ; clic droit ailleurs → un seul menu, au nouveau pointeur, le curseur là.
  await page.mouse.click(...Object.values(await centreDuMot(page, "let x", "foo")).slice(0, 2));
  await expect(actions).toHaveCount(0);
  const reste = await curseur(page);
  expect(Math.abs(reste.y - c2.y)).toBeLessThan(2);
  await clicDroit(page, hors);
  await expect(actions).toBeVisible();
  const autre = await centreDuMot(page, "let x", "foo");
  await clicDroit(page, autre);
  await expect(actions).toHaveCount(1);
  const b2 = await actions.boundingBox();
  expect(Math.abs(b2.x - autre.x)).toBeLessThan(1.5);
  expect(Math.abs(b2.y - autre.y)).toBeLessThan(1.5);
  const c3 = await curseur(page);
  expect(c3.y).toBeGreaterThan(autre.haut - 2);
  expect(c3.y).toBeLessThan(autre.bas);

  // Au clavier : Maj+F10 → le menu s'ouvre 4 px sous la ligne du curseur, aligné sur lui, le curseur ne bouge pas (AC-240-7).
  await page.keyboard.press("Escape");
  await expect(actions).toHaveCount(0);
  await page.keyboard.press("Shift+F10");
  await expect(actions).toBeVisible();
  const b3 = await actions.boundingBox();
  const c4 = await curseur(page);
  expect(Math.abs(c4.y - c3.y)).toBeLessThan(1);
  // Le bas de la ligne du curseur, lu sur la vue CodeMirror : le menu est exactement 4 px dessous, à gauche du curseur.
  const ligneCurseur = await page.evaluate(() => {
    const vue = [...document.querySelectorAll(".zone-code")].find((z) => z.vue && z.offsetParent !== null).vue;
    const c = vue.coordsAtPos(vue.state.selection.main.head);
    return { x: c.left, bas: c.bottom };
  });
  expect(Math.abs(b3.x - ligneCurseur.x)).toBeLessThan(1.5);
  expect(Math.abs(b3.y - (ligneCurseur.bas + 4))).toBeLessThan(1.5);
  await page.keyboard.press("Escape");
});
