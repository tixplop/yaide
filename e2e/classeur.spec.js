import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { avancer, depotExemple, gardeContient, lancerYaide, nomLigne, ouvrirYaide } from "./aides.js";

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
/** Le classeur des octets `.xlsx`, chargé par la bibliothèque du format (DEC-162). */
function modeleDe(octets) {
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  return Model.fromXlsx(new Uint8Array(octets), "relu", "en", "UTC", "en");
}
/** Le fichier relu par la bibliothèque du format (DEC-162) : `{ valeur, contenu }` d'une cellule de la première feuille. */
function relire(fichier) {
  const m = modeleDe(fs.readFileSync(fichier));
  return (ligne, colonne, feuille = 0) => ({ valeur: m.getFormattedCellValue(feuille, ligne, colonne), contenu: m.getCellContent(feuille, ligne, colonne) });
}
/** `calc.xlsx` avec B2 changée, écrit par un autre programme que Yaide. */
function classeurModifie(valeur) {
  const m = modeleDe(fs.readFileSync(classeurs("calc.xlsx")));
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
  await page.clock.install();
  yaide = await lancerYaide({ dossier, intervalle: 300 });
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
    await avancer(page, () => expect(cellule(page, 2, 2)).toHaveText("40", { timeout: 300 }), { limite: 5000 });
  });
  await test.step("REQ262_AC3_onglet_modifie_et_fichier_change_sur_le_disque_pose_la_question", async () => {
    await cellule(page, 2, 3).click();
    await page.keyboard.type("7");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "calc.xlsx")).toHaveAttribute("data-modifie", /./);
    fs.writeFileSync(fichier, classeurModifie(41));
    await avancer(page, () => expect(page.getByText("calc.xlsx a changé sur le disque. Quelle version garder ?")).toBeVisible({ timeout: 300 }));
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
  await expect(async () => {
    const hauts = await Promise.all([message, page.locator(".ya-crumbs-nom")].map(async (l) => (await l.boundingBox()).y));
    expect(hauts[0]).toBeLessThan(hauts[1]);
  }).toPass();
  await expect(ligne(page, "graphique.xlsx")).toBeFocused(); // un clic dans l'arborescence laisse le focus à la ligne (AC-180-15)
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

// P-233 et P-234 : copier et coller de cellules avec les vrais Ctrl+C et Ctrl+V, en Yaide et avec un autre programme.
test("REQ268_AC1_AC6_AC7_parcours_P233_et_REQ268_AC3_AC4_AC8_parcours_P234_copier_coller", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dossier = depotClasseurs();
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "docs").click();
  await ligne(page, "calc.xlsx").click();
  await expect(cellule(page, 2, 4)).toHaveText("5");
  const annonce = page.locator('[role="status"]').filter({ hasText: /copiée|Collé/ });
  const contour = page.locator(".ya-classeur-contour-copie");
  const formule = page.getByRole("textbox", { name: "Contenu de la cellule" });
  const lirePresse = () => page.evaluate(() => navigator.clipboard.readText());
  const plage = async (c1, l1, c2, l2) => {
    await cellule(page, c1, l1).click();
    for (let i = c1; i < c2; i++) await page.keyboard.press("Shift+ArrowRight");
    for (let i = l1; i < l2; i++) await page.keyboard.press("Shift+ArrowDown");
  };

  await test.step("REQ268_AC6_AC7_copie_A2_B3_contour_en_tirets_et_annonce", async () => {
    await plage(1, 2, 2, 3);
    await expect(page.getByLabel("Cellule active")).toHaveText("A2:B3");
    await expect(contour).toHaveCount(0);
    await page.keyboard.press("Control+c");
    await expect(annonce).toHaveText("A2:B3 copiée.");
    await expect(contour).toHaveCount(1);
    // Les tirets : un dégradé répété noir et blanc posé sur A2:B3.
    await expect(contour).toHaveCSS("background-image", /repeating-linear-gradient\(90deg, rgb\(0, 0, 0\) 0px, rgb\(0, 0, 0\) 4px, rgb\(255, 255, 255\) 4px, rgb\(255, 255, 255\) 8px\)/);
    const [c, a2, b3] = await Promise.all([contour, cellule(page, 1, 2), cellule(page, 2, 3)].map((l) => l.boundingBox()));
    expect(Math.abs(c.x - a2.x)).toBeLessThan(2);
    expect(Math.abs(c.y - a2.y)).toBeLessThan(2);
    expect(Math.abs(c.x + c.width - (b3.x + b3.width))).toBeLessThan(2);
    expect(Math.abs(c.y + c.height - (b3.y + b3.height))).toBeLessThan(2);
  });
  await test.step("REQ268_AC7_collage_en_E2_plage_choisie_annonce_et_contour_gardé", async () => {
    await cellule(page, 5, 2).click();
    await page.keyboard.press("Control+v");
    await expect(annonce).toHaveText("Collé en E2:F3.");
    await expect(page.getByLabel("Cellule active")).toHaveText("E2:F3");
    for (const [c, l, t] of [[5, 2, "Pomme"], [6, 2, "2"], [5, 3, "Poire"], [6, 3, "3"]]) {
      await expect(cellule(page, c, l)).toHaveText(t);
      await expect(cellule(page, c, l)).toHaveAttribute("aria-selected", "true");
    }
    await expect(cellule(page, 5, 2)).toBeFocused();
    await expect(contour).toHaveCount(1);
  });
  await test.step("REQ268_AC1_B4_vers_C4_formule_décalée_et_annulation", async () => {
    await cellule(page, 2, 4).click();
    await page.keyboard.press("Control+c");
    await expect(annonce).toHaveText("B4 copiée.");
    await cellule(page, 3, 4).click();
    await page.keyboard.press("Control+v");
    await expect(annonce).toHaveText("Collé en C4.");
    await expect(formule).toHaveValue("=SUM(C2:C3)");
    await expect(cellule(page, 3, 4)).toHaveText("0");
    await page.keyboard.press("Control+z");
    await expect(cellule(page, 3, 4)).toHaveText("");
    await page.keyboard.press("Control+y");
    await expect(formule).toHaveValue("=SUM(C2:C3)");
  });
  await test.step("REQ268_AC6_AC7_contour_gardé_après_changement_de_feuille_puis_effacé", async () => {
    await plage(1, 2, 2, 3);
    await page.keyboard.press("Control+c");
    await expect(contour).toHaveCount(1);
    await page.getByRole("tab", { name: "Notes", exact: true }).click();
    await expect(page.getByRole("grid", { name: "Feuille Notes de calc.xlsx" })).toBeVisible();
    await expect(contour).toHaveCount(0);
    await page.getByRole("tab", { name: "Stats", exact: true }).click();
    await expect(contour).toHaveCount(1);
    await cellule(page, 1, 2).click();
    await page.keyboard.press("Escape");
    await expect(contour).toHaveCount(0);
    // Échap a retiré le contour, pas la copie : Ctrl+V la colle encore.
    await cellule(page, 8, 1).click();
    await page.keyboard.press("Control+v");
    await expect(cellule(page, 8, 1)).toHaveText("Pomme");
    // Une saisie validée efface le contour d'une nouvelle copie.
    await plage(1, 2, 2, 3);
    await page.keyboard.press("Control+c");
    await expect(contour).toHaveCount(1);
    await cellule(page, 8, 6).click();
    await page.keyboard.type("7");
    await page.keyboard.press("Enter");
    await expect(cellule(page, 8, 6)).toHaveText("7");
    await expect(contour).toHaveCount(0);
  });
  await test.step("REQ268_AC3_presse_papiers_du_système_après_Ctrl_C", async () => {
    await plage(1, 2, 2, 4);
    await page.keyboard.press("Control+c");
    await expect(annonce).toHaveText("A2:B4 copiée.");
    expect((await lirePresse()).replace(/\r\n/g, "\n").replace(/\n$/, "")).toBe("Pomme\t2\nPoire\t3\n\t5");
  });
  await test.step("REQ268_AC4_texte_d_un_autre_programme_collé_en_cellules_puis_annulé", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("Nom\tPrix\r\nThé\t3.5\r\nCafé\t=I10*2\r\n"));
    await cellule(page, 8, 9).click(); // H9
    await page.keyboard.press("Control+v");
    await expect(annonce).toHaveText("Collé en H9:I11.");
    await expect(cellule(page, 8, 9)).toHaveText("Nom");
    await expect(cellule(page, 9, 9)).toHaveText("Prix");
    await expect(cellule(page, 8, 10)).toHaveText("Thé");
    await expect(cellule(page, 9, 10)).toHaveText("3.5");
    await expect(cellule(page, 9, 10)).toHaveCSS("text-align", "right");
    await cellule(page, 9, 11).click();
    await expect(formule).toHaveValue("=I10*2");
    await expect(cellule(page, 9, 11)).toHaveText("7");
    await page.keyboard.press("Control+z");
    for (const [c, l] of [[8, 9], [9, 9], [8, 10], [9, 10], [8, 11], [9, 11]]) await expect(cellule(page, c, l)).toHaveText("");
  });
  await test.step("REQ268_AC8_une_image_dans_le_presse_papiers_ne_change_rien", async () => {
    await page.evaluate(async () => {
      const toile = document.createElement("canvas");
      toile.width = toile.height = 4;
      const png = await new Promise((r) => toile.toBlob(r, "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    });
    await cellule(page, 8, 12).click();
    await expect(cellule(page, 8, 12)).toHaveText("");
    const avant = await annonce.textContent();
    await page.keyboard.press("Control+v");
    await expect(cellule(page, 8, 12)).toHaveText("");
    await expect(annonce).toHaveText(avant);
    // Aucun pas d'annulation de plus : Ctrl+Z défait la saisie de H6 « 7 » (le pas d'avant), pas un collage.
    await page.keyboard.press("Control+z");
    await expect(cellule(page, 8, 6)).toHaveText("");
  });
  await test.step("REQ268_AC8_contour_sous_forced_colors_en_tirets_de_2_px", async () => {
    await plage(1, 2, 2, 3);
    await page.keyboard.press("Control+c");
    await page.emulateMedia({ forcedColors: "active" });
    await expect(contour).toHaveCSS("outline-style", "dashed");
    await expect(contour).toHaveCSS("outline-width", "2px");
  });
});

// P-235 et P-236 : redimensionner colonnes et lignes avec la vraie souris, enregistrer, rouvrir ; ajuster par double-clic (mesure réelle du texte).
test("REQ269_AC1_AC2_parcours_P235_et_REQ269_AC3_AC4_AC7_parcours_P236_taille_des_colonnes_et_des_lignes", async ({ page }) => {
  const dossier = depotClasseurs();
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "docs").click();
  const entete = (colonne) => page.getByRole("grid").locator(`[role="columnheader"][aria-colindex="${colonne + 1}"]`);
  const enteteLigne = (l) => page.getByRole("grid").locator(`[role="row"][aria-rowindex="${l + 1}"] [role="rowheader"]`);
  const largeur = async (c) => (await entete(c).boundingBox()).width;
  const hauteur = async (l) => (await enteteLigne(l).boundingBox()).height;
  const prise = (axe, indice) => page.getByRole("grid").locator(`.ya-classeur-separation[data-axe="${axe}"][data-indice="${indice}"]`);
  const trait = page.getByRole("grid").locator(".ya-classeur-trait-taille");
  const centre = async (l) => {
    const b = await l.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  /** Vrai glisser de la séparation de la colonne ou de la ligne `indice`, `ecart` px ; renvoie sans relâcher si `relacher` est faux. */
  const glisser = async (axe, indice, ecart, relacher = true) => {
    const p = await centre(prise(axe, indice));
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + (axe === "colonne" ? ecart : 0), p.y + (axe === "ligne" ? ecart : 0), { steps: 5 });
    if (relacher) await page.mouse.up();
    return p;
  };
  const doubleClic = async (axe, indice) => {
    const p = await centre(prise(axe, indice));
    await page.mouse.dblclick(p.x, p.y);
  };
  const proche = (a, b) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
  const lireModele = async (chemin) => {
    const r = await page.request.get(`${yaide.origine}/api/classeur?chemin=${encodeURIComponent(chemin)}`);
    expect(r.ok()).toBe(true);
    return modeleDe(await r.body());
  };

  for (const [nom, chemin, ouvrir] of [["calc.ods", "calc.ods", () => ligne(page, "calc.ods").click()], ["calc.xlsx", "docs/calc.xlsx", () => ligne(page, "calc.xlsx").click()]]) {
    await test.step(`REQ269_AC1_AC2_${nom}_glisser_B_C_et_sous_2_Ctrl_S_relire_rouvrir`, async () => {
      await ouvrir();
      await expect(page.getByRole("grid", { name: `Feuille Stats de ${nom}` })).toBeVisible();
      await expect(cellule(page, 2, 4)).toHaveText("5");
      await expect(entete(3)).toBeVisible();
      const [bAvant, cAvant, cX, l2Avant, l3Avant] = [await largeur(2), await largeur(3), (await entete(3).boundingBox()).x, await hauteur(2), await hauteur(3)];
      await glisser("colonne", 2, 60);
      await expect(onglet(page, nom)).toHaveAttribute("data-modifie", /./);
      proche(await largeur(2), bAvant + 60);
      proche(await largeur(3), cAvant);
      proche((await entete(3).boundingBox()).x, cX + 60);
      await glisser("ligne", 2, 30);
      proche(await hauteur(2), l2Avant + 30);
      proche(await hauteur(3), l3Avant);
      await page.keyboard.press("Control+z"); // un seul pas pour la ligne
      proche(await hauteur(2), l2Avant);
      proche(await largeur(2), bAvant + 60);
      await page.keyboard.press("Control+y");
      proche(await hauteur(2), l2Avant + 30);
      await page.keyboard.press("Control+s");
      await expect(onglet(page, nom)).not.toHaveAttribute("data-modifie", /./);
      const relu = await lireModele(chemin);
      proche(relu.getColumnWidth(0, 2), bAvant + 60);
      proche(relu.getRowHeight(0, 2), l2Avant + 30);
      await page.getByRole("button", { name: `Fermer ${nom}` }).click();
      await expect(onglet(page, nom)).toHaveCount(0);
      await ouvrir();
      await expect(page.getByRole("grid", { name: `Feuille Stats de ${nom}` })).toBeVisible();
      await expect(cellule(page, 2, 4)).toHaveText("5");
      proche(await largeur(2), bAvant + 60);
      proche(await largeur(3), cAvant);
      proche(await hauteur(2), l2Avant + 30);
      proche(await hauteur(3), l3Avant);
    });
  }

  await test.step("REQ269_AC7_pendant_le_glisser_curseur_trait_de_4_px_et_Echap", async () => {
    const bAvant = await largeur(2);
    const b = await entete(2).boundingBox();
    const grille = await page.getByRole("grid").boundingBox();
    await expect(onglet(page, "calc.xlsx")).not.toHaveAttribute("data-modifie", /./);
    await glisser("colonne", 2, 25, false);
    expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).toBe("col-resize");
    await expect(trait).toHaveCount(1);
    await expect(trait).toHaveAttribute("aria-hidden", "true");
    const t = await trait.boundingBox();
    proche(t.width, 4);
    proche(t.x + t.width / 2, b.x + bAvant + 25);
    proche(t.y, b.y);
    expect(t.y + t.height).toBeGreaterThan(grille.y + grille.height - 30);
    await expect(onglet(page, "calc.xlsx")).not.toHaveAttribute("data-modifie", /./);
    await page.keyboard.press("Escape");
    await expect(trait).toHaveCount(0);
    proche(await largeur(2), bAvant);
    await page.mouse.up();
    await expect(onglet(page, "calc.xlsx")).not.toHaveAttribute("data-modifie", /./);
    // Une ligne : trait de 4 px de haut sur toute la largeur visible.
    const l3 = await enteteLigne(3).boundingBox();
    await glisser("ligne", 3, 20, false);
    expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).toBe("row-resize");
    const tl = await trait.boundingBox();
    proche(tl.height, 4);
    proche(tl.y + tl.height / 2, l3.y + l3.height + 20);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(trait).toHaveCount(0);
    proche(await hauteur(3), l3.height);
  });

  await test.step("REQ269_AC3_double_clic_sur_les_colonnes_texte_long_et_diese_et_colonne_vide", async () => {
    await cellule(page, 1, 1).click();
    await page.keyboard.type("Un texte bien plus long que la colonne");
    await page.keyboard.press("Enter");
    await doubleClic("colonne", 1);
    const mesure = () => cellule(page, 1, 1).evaluate((c) => {
      const r = document.createRange();
      r.selectNodeContents(c);
      return { texte: r.getBoundingClientRect().width, cellule: c.getBoundingClientRect().width, coupe: c.scrollWidth > c.clientWidth };
    });
    await expect.poll(async () => (await mesure()).cellule).toBeGreaterThan(150);
    const m = await mesure();
    expect(m.cellule).toBeGreaterThanOrEqual(m.texte);
    expect(m.cellule).toBeLessThanOrEqual(m.texte + 20);
    expect(m.coupe).toBe(false);
    // B2 = 123456789 dans une colonne de 40 px : `###`, puis tout le nombre.
    await cellule(page, 2, 2).click();
    await page.keyboard.type("123456789");
    await page.keyboard.press("Enter");
    await glisser("colonne", 2, 40 - (await largeur(2)));
    proche(await largeur(2), 40);
    await expect(cellule(page, 2, 2)).toHaveText(/^#+$/);
    await doubleClic("colonne", 2);
    await expect(cellule(page, 2, 2)).toHaveText("123456789");
    await page.keyboard.press("Control+z");
    await expect.poll(async () => Math.abs((await largeur(2)) - 40)).toBeLessThanOrEqual(1);
    await expect(cellule(page, 2, 2)).toHaveText(/^#+$/);
    // Colonne G vide de 200 px (H reste à la largeur par défaut) : la largeur par défaut, celle d'une autre colonne vide.
    await glisser("colonne", 7, 200 - (await largeur(7)));
    proche(await largeur(7), 200);
    await doubleClic("colonne", 7);
    await expect.poll(async () => Math.abs((await largeur(7)) - (await largeur(8)))).toBeLessThanOrEqual(1);
  });

  await test.step("REQ269_AC4_double_clic_sur_les_lignes_taille_24_et_ligne_vide", async () => {
    await cellule(page, 1, 2).click();
    await page.getByRole("toolbar", { name: "Mise en forme des cellules" }).getByLabel("Taille de la police").selectOption("24");
    // La ligne 2 avait gagné 30 px plus haut : on la ramène à 10 px, plus basse que la ligne 3, avec A2 coupée.
    const coupee = () => cellule(page, 1, 2).evaluate((c) => {
      const r = document.createRange();
      r.selectNodeContents(c);
      return r.getBoundingClientRect().height > c.getBoundingClientRect().height + 1;
    });
    await glisser("ligne", 2, 10 - (await hauteur(2)));
    proche(await hauteur(2), 10);
    expect(await hauteur(2)).toBeLessThan(await hauteur(3));
    expect(await coupee()).toBe(true);
    await doubleClic("ligne", 2);
    await expect.poll(async () => (await hauteur(2)) - (await hauteur(3))).toBeGreaterThan(0);
    expect(await coupee()).toBe(false);
    await glisser("ligne", 9, 60);
    expect(await hauteur(9)).toBeGreaterThan(70);
    await doubleClic("ligne", 9);
    await expect.poll(async () => Math.abs((await hauteur(9)) - (await hauteur(12)))).toBeLessThanOrEqual(1);
  });
});
