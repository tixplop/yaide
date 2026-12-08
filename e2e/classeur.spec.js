import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { depotExemple, gardeContient, lancerYaide, nomLigne, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(() => yaide?.arreter());

// DEC-162 : le moteur WebAssembly se charge dans Chromium sous la règle de sécurité de la page (`'wasm-unsafe-eval'`) et calcule.
test("REQ263_AC2_moteur_charge_sous_la_csp_et_calcule", async ({ page }) => {
  yaide = await lancerYaide({ dossier: depotExemple() });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const violations = [];
  page.on("console", (m) => /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  const valeur = await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/classeur.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("classeur.js"));
      document.head.append(s);
    });
    const { init, Model } = window.yaideClasseur;
    await init({ module_or_path: "/classeur.wasm" });
    const m = new Model("essai", "en", "UTC", "en");
    m.setUserInput(0, 1, 1, "=SUM(1,2)*2");
    m.evaluate();
    return m.getFormattedCellValue(0, 1, 1);
  });
  expect(valeur).toBe("6");
  expect(violations).toEqual([]);
});

const classeurs = (nom) => path.join("tests", "classeurs", nom);
/** Un dépôt d'exemple avec les classeurs de `tests/classeurs/`, dont `docs/calc.xlsx`. */
function depotClasseurs() {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"));
  for (const f of fs.readdirSync("tests/classeurs").filter((n) => n !== "calc.xlsx")) fs.copyFileSync(classeurs(f), path.join(dossier, f));
  fs.copyFileSync(classeurs("calc.xlsx"), path.join(dossier, "docs", "calc.xlsx"));
  return dossier;
}
/** Le fichier relu par la bibliothèque du format (DEC-162) : `{ valeur, contenu }` d'une cellule de la première feuille. */
function relire(fichier) {
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const m = Model.fromXlsx(new Uint8Array(fs.readFileSync(fichier)), "relu", "en", "UTC", "en");
  return (ligne, colonne, feuille = 0) => ({ valeur: m.getFormattedCellValue(feuille, ligne, colonne), contenu: m.getCellContent(feuille, ligne, colonne) });
}
/** `calc.xlsx` avec B2 changée, écrit par un autre programme que Yaide. */
function classeurModifie(valeur) {
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const m = Model.fromXlsx(new Uint8Array(fs.readFileSync(classeurs("calc.xlsx"))), "calc", "en", "UTC", "en");
  m.setUserInput(0, 2, 2, String(valeur));
  m.evaluate();
  return m.toXlsx();
}
/** Ouverture rapide : Entrée seulement quand la ligne du fichier est proposée (la liste des chemins arrive après le dialogue). */
async function ouvrirParCtrlP(page, chemin) {
  await page.keyboard.press("Control+p");
  const dialogue = page.getByRole("dialog", { name: "Ouvrir un fichier" });
  await page.keyboard.type(chemin);
  await expect(dialogue.getByRole("option").first()).toContainText("calc.xlsx");
  await page.keyboard.press("Enter");
  await expect(dialogue).toHaveCount(0);
}
const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
/** La cellule `colonne` (1 pour A) `l` de la grille ouverte. */
const cellule = (page, colonne, l) => page.getByRole("grid").locator(`[role="row"][aria-rowindex="${l + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const onglet = (page, nom) => page.getByRole("tab", { name: nomLigne(nom) });

// P-227 : ouvrir calc.xlsx, changer B2, enregistrer, puis ce qui arrive à l'onglet.
test("REQ262_AC1_AC2_AC3_AC8_AC9_REQ263_AC8_REQ264_AC8_parcours_P227_ouvrir_modifier_enregistrer", async ({ page }) => {
  const dossier = depotClasseurs();
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const fichier = path.join(dossier, "docs", "calc.xlsx");
  const avant = fs.readFileSync(fichier);
  await test.step("REQ262_AC1_ouverture_par_l_arborescence_et_par_Ctrl_P_sans_doublon", async () => {
    await ligne(page, "docs").click();
    await ligne(page, "calc.xlsx").click();
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Stats", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab").filter({ hasText: /^(Stats|Notes)$/ })).toHaveText(["Stats", "Notes"]);
    await expect(cellule(page, 2, 4)).toHaveText("5");
    await expect(cellule(page, 3, 1)).toHaveText("8");
    await expect(page.getByLabel("Cellule active")).toHaveText("A1");
    await cellule(page, 2, 4).click();
    await expect(page.getByRole("textbox", { name: "Contenu de la cellule" })).toHaveValue("=SUM(B2:B3)");
    await ouvrirParCtrlP(page, "docs/calc.xlsx");
    await expect(onglet(page, "calc.xlsx")).toHaveCount(1);
  });
  await test.step("REQ262_AC8_ordre_des_blocs_et_de_Tab_et_REQ264_AC8_barre_sur_un_rang", async () => {
    const barre = page.getByRole("toolbar", { name: "Mise en forme des cellules" });
    await expect(page.getByRole("grid", { name: "Feuille Stats de calc.xlsx" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Feuilles" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Aperçu" })).toHaveCount(0);
    // Dans l'ordre, de haut en bas : la barre, la barre de formule, la grille, les feuilles.
    const hauts = await Promise.all([barre, page.getByLabel("Cellule active"), page.getByRole("grid"), page.getByRole("tablist", { name: "Feuilles" })].map(async (l) => (await l.boundingBox()).y));
    expect(hauts).toEqual([...hauts].sort((a, b) => a - b));
    const boutons = await barre.getByRole("button").evaluateAll((l) => l.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(boutons).size).toBe(1);
    // Tab depuis l'onglet de l'éditeur.
    await onglet(page, "calc.xlsx").focus();
    await page.keyboard.press("Tab");
    expect(await barre.evaluate((b) => b.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("textbox", { name: "Contenu de la cellule" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(".ya-classeur-active")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Ajouter une feuille" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tab", { name: "Stats", exact: true })).toBeFocused();
  });
  await test.step("REQ263_AC8_plage_graisse_des_en_tetes_et_contour", async () => {
    await cellule(page, 2, 4).click();
    await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Shift+ArrowUp");
    await expect(page.getByLabel("Cellule active")).toHaveText("B2:B4");
    for (const l of [2, 3, 4]) await expect(cellule(page, 2, l)).toHaveAttribute("aria-selected", "true");
    for (const nom of ["B", "2", "3", "4"]) await expect(page.getByRole("grid").locator("[role=columnheader], [role=rowheader]").getByText(nom, { exact: true })).toHaveCSS("font-weight", "600");
    await page.getByRole("button", { name: "Gras" }).focus(); // le contour reste, même hors de la grille
    await expect(cellule(page, 2, 4)).toHaveCSS("outline-color", "rgb(0, 95, 184)");
    await expect(cellule(page, 2, 4)).toHaveCSS("outline-width", "2px");
  });
  await test.step("REQ262_AC9_couleurs_en_theme_sombre", async () => {
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(cellule(page, 3, 4)).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(cellule(page, 1, 2)).toHaveCSS("color", "rgb(0, 0, 0)");
    const fond = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
    const jeton = (nom) => page.evaluate((n) => { const d = document.createElement("div"); d.style.background = `var(${n})`; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }, nom);
    expect(await fond(page.getByRole("toolbar", { name: "Mise en forme des cellules" }))).toBe(await jeton("--bg-200"));
    expect(await fond(page.locator(".ya-classeur-barre"))).toBe(await jeton("--bg-200"));
    expect(await fond(page.locator(".ya-feuilles"))).toBe(await jeton("--bg-100"));
  });
  await test.step("REQ262_AC2_modifier_B2_le_point_puis_Ctrl_S", async () => {
    await cellule(page, 2, 2).click();
    await page.keyboard.type("4");
    await page.keyboard.press("Enter");
    await expect(cellule(page, 2, 4)).toHaveText("7");
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("data-modifie", /./);
    expect(fs.readFileSync(fichier).equals(avant)).toBe(true);
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "calc.xlsx")).not.toHaveAttribute("data-modifie", /./);
    const lu = relire(fichier);
    expect(lu(2, 2)).toEqual({ valeur: "4", contenu: "4" });
    expect(lu(4, 2)).toEqual({ valeur: "7", contenu: "=SUM(B2:B3)" });
    expect(lu(1, 1, 1).valeur).toBe("4");
  });
  await test.step("REQ262_AC3_rechargement_fermeture_et_disque", async () => {
    await cellule(page, 2, 3).click();
    await page.keyboard.type("9");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("data-modifie", /./);
    await gardeContient(page, '"texte"'); // la garde est écrite après un délai
    await page.reload();
    await expect(cellule(page, 2, 3)).toHaveText("9", { timeout: 15000 });
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("data-modifie", /./);
    await page.getByRole("button", { name: "Fermer calc.xlsx" }).click();
    const dlg = page.getByRole("dialog", { name: "Sauvegarder calc.xlsx ?" });
    await dlg.getByRole("button", { name: "Abandonner" }).click();
    await ouvrirParCtrlP(page, "docs/calc.xlsx");
    await expect(cellule(page, 2, 3)).toHaveText("3");
    // Fichier remplacé par un shell, onglet sans modification : la grille suit.
    fs.writeFileSync(fichier, classeurModifie(40));
    await expect(cellule(page, 2, 2)).toHaveText("40", { timeout: 8000 });
  });
  await test.step("REQ262_AC3_onglet_modifie_et_fichier_change_sur_le_disque_pose_la_question", async () => {
    await cellule(page, 2, 3).click();
    await page.keyboard.type("7");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("data-modifie", /./);
    fs.writeFileSync(fichier, classeurModifie(41));
    await expect(page.getByText("calc.xlsx a changé sur le disque. Quelle version garder ?")).toBeVisible({ timeout: 8000 });
    await page.getByRole("button", { name: "Prendre celle du disque" }).click();
    await expect(cellule(page, 2, 2)).toHaveText("41");
    await expect(onglet(page, "calc.xlsx")).not.toHaveAttribute("data-modifie", /./);
  });
  await test.step("REQ262_AC3_renomme_puis_supprime_dans_Yaide", async () => {
    if ((await ligne(page, "calc.xlsx").count()) === 0) await ligne(page, "docs").click(); // l'arbre peut s'être replié au rechargement
    await ligne(page, "calc.xlsx").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renommer" }).click();
    await page.getByLabel("Nouveau chemin").fill("docs/budget.xlsx");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "budget.xlsx")).toBeVisible();
    await expect(page.getByRole("grid", { name: /de budget\.xlsx$/ })).toBeVisible();
    await ligne(page, "budget.xlsx").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Supprimer" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
    await expect(onglet(page, "budget.xlsx")).toHaveCount(0);
  });
  await test.step("REQ262_AC1_AC2_calc_ods_s_ouvre_et_reste_un_ods_apres_Ctrl_S", async () => {
    await ligne(page, "calc.ods").click();
    await expect(onglet(page, "calc.ods")).toHaveAttribute("aria-selected", "true");
    await expect(cellule(page, 2, 4)).toHaveText("5");
    await expect(cellule(page, 3, 1)).toHaveText("8");
    await cellule(page, 2, 2).click();
    await page.keyboard.type("4");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "calc.ods")).toHaveAttribute("data-modifie", /./);
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "calc.ods")).not.toHaveAttribute("data-modifie", /./);
    const ods = path.join(dossier, "calc.ods");
    const dans = (entree) => spawnSync("unzip", ["-p", ods, entree]).stdout.toString();
    expect(dans("mimetype")).toBe("application/vnd.oasis.opendocument.spreadsheet");
    expect(dans("content.xml")).toContain("of:=SUM([.B2:.B3])");
  });
});

// P-229 : un classeur avec des éléments que Yaide n'affiche pas, puis un fichier illisible.
test("REQ262_AC5_AC12_parcours_P229_elements_non_affiches_et_fichier_illisible", async ({ page }) => {
  const dossier = depotClasseurs();
  yaide = await lancerYaide({ dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "graphique.xlsx").click();
  const message = page.getByRole("status").filter({ hasText: "Ce classeur contient des éléments que Yaide n'affiche pas" });
  await expect(message).toHaveText("Ce classeur contient des éléments que Yaide n'affiche pas (graphiques, images…). Les enregistrer depuis Yaide les retire.");
  await expect(message.getByRole("button")).toHaveCount(0);
  const hauts = await Promise.all([message, page.locator(".ya-crumbs-nom")].map(async (l) => (await l.boundingBox()).y));
  expect(hauts[0]).toBeLessThan(hauts[1]);
  await expect(cellule(page, 1, 1)).toBeFocused();
  await ligne(page, "casse.xlsx").click();
  await expect(page.getByRole("status").filter({ hasText: "casse.xlsx n'est pas un classeur lisible." })).toBeVisible();
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Mise en forme des cellules" })).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Feuilles" })).toHaveCount(0);
  const casse = fs.readFileSync(path.join(dossier, "casse.xlsx"));
  await page.getByRole("button", { name: "Fermer casse.xlsx" }).click();
  await expect(onglet(page, "casse.xlsx")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(fs.readFileSync(path.join(dossier, "casse.xlsx")).equals(casse)).toBe(true);
});

/** Un fichier du `.ods` posé sur le disque, lu par `unzip` (le `.ods` est une archive zip). */
const dansOds = (fichier, membre) => spawnSync("unzip", ["-p", fichier, membre], { encoding: "utf8" }).stdout;

// P-231 : créer un classeur depuis le menu de l'arborescence, saisir en A1, enregistrer.
test("REQ267_AC1_AC4_AC6_AC7_parcours_P231_nouveau_classeur_cree_ouvert_sur_A1_puis_enregistre", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"));
  fs.writeFileSync(path.join(dossier, "docs/a.md"), "# A\n");
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "docs").click();
  await ligne(page, "a.md").click();
  await ligne(page, "a.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Nouveau…" }).click();
  await page.getByRole("menuitem", { name: "Nouveau classeur" }).click();
  const dialogue = page.getByRole("dialog", { name: "Nouveau classeur" });
  await expect(dialogue.getByRole("textbox", { name: "Chemin" })).toHaveValue("docs/");
  await page.keyboard.type("budget");
  await page.keyboard.press("Enter");
  const fichier = path.join(dossier, "docs/budget.ods");
  await expect.poll(() => fs.existsSync(fichier)).toBe(true);
  // AC-267-1 : un vrai classeur ODS d'une feuille vide.
  expect(dansOds(fichier, "mimetype")).toBe("application/vnd.oasis.opendocument.spreadsheet");
  const contenu = dansOds(fichier, "content.xml");
  expect([...contenu.matchAll(/<table:table /g)].length).toBe(1);
  expect(contenu).toContain('table:name="Feuil1"');
  expect(contenu).not.toContain("<text:p");
  // AC-267-7 : onglet actif, fil d'Ariane, grille, feuilles, arbre et sélection.
  await expect(onglet(page, "budget.ods")).toHaveAttribute("aria-selected", "true");
  await expect(onglet(page, "budget.ods")).not.toHaveAttribute("data-modifie", /./);
  // Le séparateur « › » est dessiné en CSS : le texte des segments se suit sans lui.
  await expect(page.locator(".ya-crumbs:visible")).toHaveText("docsbudget.ods");
  await expect(page.getByRole("grid", { name: "Feuille Feuil1 de budget.ods" })).toBeVisible();
  const feuilles = page.getByRole("tablist", { name: "Feuilles" }).getByRole("tab");
  await expect(feuilles).toHaveText(["Feuil1"]);
  await expect(feuilles).toHaveAttribute("aria-selected", "true");
  await expect(ligne(page, "budget.ods")).toBeVisible();
  await expect(arbre(page).locator('[role=treeitem][aria-selected="true"]')).toHaveCount(1);
  await expect(ligne(page, "a.md")).toHaveAttribute("aria-selected", "true");
  // AC-267-6 : le focus est sur A1.
  await expect(cellule(page, 1, 1)).toBeFocused();
  // AC-267-4 : « Bonjour » en A1, Ctrl+S.
  await page.keyboard.type("Bonjour");
  await page.keyboard.press("Enter");
  await expect(onglet(page, "budget.ods")).toHaveAttribute("data-modifie", /./);
  await page.keyboard.press("Control+s");
  await expect(onglet(page, "budget.ods")).not.toHaveAttribute("data-modifie", /./);
  expect(dansOds(fichier, "mimetype")).toBe("application/vnd.oasis.opendocument.spreadsheet");
  expect(dansOds(fichier, "content.xml")).toContain("<text:p>Bonjour</text:p>");
});
