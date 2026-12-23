import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { avancer, depotExemple, lancerYaide, nomLigne, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(() => yaide?.arreter());

/** `ventes.xlsx` (Feuil1 : `mois`, `ventes`, `coûts` en A1:C1, trois mois en A2:C4) dans un dépôt d'exemple. */
function depotVentes() {
  const dossier = depotExemple();
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const m = new Model("ventes", "en", "UTC", "en");
  m.renameSheet(0, "Feuil1");
  [["mois", "ventes", "coûts"], ["jan", 10, 4], ["fév", 20, 6], ["mar", 15, 5]].forEach((l, i) => l.forEach((v, j) => m.setUserInput(0, i + 1, j + 1, String(v))));
  m.evaluate();
  fs.writeFileSync(path.join(dossier, "ventes.xlsx"), m.toXlsx());
  return dossier;
}
const cellule = (page, colonne, l) => page.getByRole("grid").locator(`[role="row"][aria-rowindex="${l + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const onglet = (page, nom) => page.getByRole("tab", { name: nomLigne(nom) });

// P-237 : « Créer un graphique… » depuis la plage A1:C4 d'un classeur, jusqu'à l'image ouverte.
test("REQ273_AC1_AC2_AC4_AC6_parcours_P237_creer_un_graphique_depuis_un_classeur", async ({ page }) => {
  const dossier = depotVentes();
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne("ventes.xlsx") }).click();
  await expect(cellule(page, 2, 1)).toHaveText("ventes");
  await cellule(page, 1, 1).click();
  await cellule(page, 3, 4).click({ modifiers: ["Shift"] });
  const dialogue = page.getByRole("dialog", { name: "Créer un graphique" });
  const ouvrirDialogue = async () => {
    await cellule(page, 2, 2).click({ button: "right" });
    const menu = page.getByRole("menu");
    const commandes = menu.getByRole("menuitem");
    await expect(commandes.last()).toHaveText("Créer un graphique…");
    await expect(menu.getByRole("separator")).toHaveCount(2);
    await commandes.last().click();
    await expect(dialogue).toBeVisible();
  };
  const ecrits = () => fs.readdirSync(dossier).filter((f) => /graphique/.test(f)).sort();

  await test.step("REQ273_AC1_AC6_dialogue_rempli_d_apres_la_plage_puis_creation_et_onglet_focalise", async () => {
    await ouvrirDialogue();
    await expect(dialogue.getByLabel("Type")).toBeFocused();
    await expect(dialogue.getByLabel("Type")).toHaveValue("bar");
    await expect(dialogue.getByLabel("Catégories")).toHaveValue("ventes.xlsx:Feuil1:A2:A4");
    await expect(dialogue.getByRole("group", { name: /^Série \d$/ })).toHaveCount(2);
    await expect(dialogue.getByRole("group", { name: "Série 1" }).getByLabel("Nom")).toHaveValue("ventes");
    await expect(dialogue.getByRole("group", { name: "Série 1" }).getByLabel("Plage")).toHaveValue("ventes.xlsx:Feuil1:B2:B4");
    await expect(dialogue.getByRole("group", { name: "Série 2" }).getByLabel("Nom")).toHaveValue("coûts");
    await expect(dialogue.getByRole("group", { name: "Série 2" }).getByLabel("Plage")).toHaveValue("ventes.xlsx:Feuil1:C2:C4");
    await expect(dialogue.getByLabel("Afficher la légende")).toBeChecked();
    await expect(dialogue.getByLabel("Format")).toHaveValue("svg");
    await expect(dialogue.getByLabel("Fichier")).toHaveValue("ventes-graphique.svg");
    await dialogue.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(dialogue).toHaveCount(0);
    await expect(onglet(page, "ventes-graphique.svg")).toHaveAttribute("aria-selected", "true");
    await expect(onglet(page, "ventes-graphique.svg")).toBeFocused(); // un SVG s'ouvre en dessin seul : le focus va sur l'onglet
    const svg = fs.readFileSync(path.join(dossier, "ventes-graphique.svg"), "utf8");
    expect(svg).toContain("<svg");
    expect(svg).toContain("coûts");
    const reglages = await page.evaluate(async () => (await fetch("/api/graphique?chemin=ventes-graphique.svg")).json());
    expect(reglages.parametres.series.map((x) => x.name)).toEqual(["ventes", "coûts"]);
  });

  await test.step("REQ273_AC4_fonction_illisible_reste_dans_le_dialogue_sans_rien_ecrire", async () => {
    await onglet(page, "ventes.xlsx").click();
    await ouvrirDialogue();
    await expect(dialogue.getByLabel("Fichier")).toHaveValue("ventes-graphique-2.svg");
    await dialogue.getByLabel("Type").selectOption("line");
    await dialogue.getByRole("button", { name: "Ajouter une série" }).click();
    const serie = dialogue.getByRole("group", { name: "Série 3" });
    await serie.getByLabel("Source").selectOption("fonction");
    await serie.getByLabel("Fonction", { exact: true }).fill("sin(");
    await serie.getByLabel("De", { exact: true }).fill("0");
    await serie.getByLabel("À", { exact: true }).fill("3");
    await dialogue.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(dialogue.getByRole("alert")).toContainText("Série 3 :");
    await expect(dialogue).toBeVisible();
    expect(ecrits()).toEqual(["ventes-graphique.svg"]);
  });

  await test.step("REQ273_AC2_format_png_trois_series_puis_nom_suivant_en_svg", async () => {
    const serie = dialogue.getByRole("group", { name: "Série 3" });
    await serie.getByLabel("Fonction", { exact: true }).fill("x^2");
    await dialogue.getByLabel("Format").selectOption("png");
    await expect(dialogue.getByLabel("Fichier")).toHaveValue("ventes-graphique.png");
    await dialogue.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(dialogue).toHaveCount(0);
    await expect(onglet(page, "ventes-graphique.png")).toHaveAttribute("aria-selected", "true");
    expect(ecrits()).toEqual(["ventes-graphique.png", "ventes-graphique.svg"]);
    const reglages = await page.evaluate(async () => (await fetch("/api/graphique?chemin=ventes-graphique.png")).json());
    expect(reglages.parametres.series).toHaveLength(3);
    await onglet(page, "ventes.xlsx").click();
    await ouvrirDialogue();
    await expect(dialogue.getByLabel("Fichier")).toHaveValue("ventes-graphique-2.svg");
    await dialogue.getByRole("button", { name: "Annuler" }).click();
    await expect(dialogue).toHaveCount(0);
    await expect(cellule(page, 1, 1)).toBeFocused();
  });
});

// P-239 : rafraîchir puis modifier un graphique de Yaide d'un clic droit dans Fichiers.
test("REQ274_AC2_AC3_parcours_P239_rafraichir_puis_modifier_un_graphique_depuis_Fichiers", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "ventes.csv"), "mois,ventes\njan,10\nfév,20\nmar,15\n");
  fs.mkdirSync(path.join(dossier, "g"));
  await page.clock.install();
  yaide = await lancerYaide({ dossier, intervalle: 300 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const parametres = { type: "line", series: [{ name: "ventes", file: "ventes.csv", range: "B2:B4" }, { name: "f", function: "sin(x)", from: 0, to: 3 }] };
  const ecrit = await page.evaluate(async (p) => (await fetch("/api/graphique", { method: "POST", body: JSON.stringify({ chemin: "g/v.svg", parametres: p, remplacer: false }) })).status, parametres);
  expect(ecrit).toBe(200);
  const arbre = page.getByRole("tree", { name: "Fichiers" });
  const ligneV = () => arbre.getByRole("treeitem", { name: nomLigne("v.svg") });
  await arbre.getByRole("treeitem", { name: nomLigne("g") }).click();
  await ligneV().click();
  await expect(onglet(page, "v.svg")).toHaveAttribute("aria-selected", "true");
  const avant = fs.readFileSync(path.join(dossier, "g/v.svg"), "utf8");
  const lireReglages = (chemin) => page.evaluate(async (c) => (await fetch(`/api/graphique?chemin=${encodeURIComponent(c)}`)).json(), chemin);

  await test.step("REQ274_AC2_rafraichir_redessine_l_image_et_l_onglet_ouvert_suit_en_moins_de_5_s", async () => {
    fs.writeFileSync(path.join(dossier, "ventes.csv"), "mois,ventes\njan,1000\nfév,2000\nmar,1500\n");
    await ligneV().click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveCount(12);
    await expect(menu.getByRole("menuitem").last()).toHaveText("Modifier le graphique…");
    await menu.getByRole("menuitem", { name: "Rafraîchir le graphique" }).click();
    await expect(page.getByRole("status").filter({ hasText: "v.svg est à jour." })).toBeVisible();
    await expect(ligneV()).toBeFocused();
    const apres = fs.readFileSync(path.join(dossier, "g/v.svg"), "utf8");
    expect(apres).not.toBe(avant);
    expect((await lireReglages("g/v.svg")).parametres.series).toHaveLength(2);
    expect(apres).toContain(">2000</text>");
    await avancer(page, () => expect(page.locator(".cm-content")).toContainText(">2000</text>", { timeout: 300 }), { limite: 5000 });
  });

  await test.step("REQ274_AC3_modifier_type_et_fonction_redessine_g_v_svg_puis_g_w_svg_laisse_v_svg_tel_quel", async () => {
    const dialogue = page.getByRole("dialog", { name: "Modifier le graphique" });
    const ouvrirDialogue = async () => {
      await ligneV().click({ button: "right" });
      await page.getByRole("menuitem", { name: "Modifier le graphique…" }).click();
      await expect(dialogue).toBeVisible();
    };
    await ouvrirDialogue();
    await expect(dialogue.getByLabel("Fichier")).toHaveValue("g/v.svg");
    await expect(dialogue.getByLabel("Type")).toHaveValue("line");
    await expect(dialogue.getByRole("group", { name: "Série 2" }).getByLabel("Fonction", { exact: true })).toHaveValue("sin(x)");
    await page.keyboard.press("Escape");
    await expect(dialogue).toHaveCount(0);
    await expect(ligneV()).toBeFocused();
    await ouvrirDialogue();
    await dialogue.getByLabel("Type").selectOption("area");
    await dialogue.getByRole("group", { name: "Série 2" }).getByLabel("Fonction", { exact: true }).fill("cos(x)");
    await dialogue.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(dialogue).toHaveCount(0);
    await expect(onglet(page, "v.svg")).toHaveAttribute("aria-selected", "true");
    const reglages = (await lireReglages("g/v.svg")).parametres;
    expect(reglages.type).toBe("area");
    expect(reglages.series[1].function).toBe("cos(x)");
    const ecritV = fs.readFileSync(path.join(dossier, "g/v.svg"), "utf8");

    await ouvrirDialogue();
    await dialogue.getByLabel("Fichier").fill("g/w.svg");
    await dialogue.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(dialogue).toHaveCount(0);
    await expect(onglet(page, "w.svg")).toHaveAttribute("aria-selected", "true");
    await expect(onglet(page, "w.svg")).toBeFocused(); // dessin seul : le focus va sur l'onglet
    expect((await lireReglages("g/w.svg")).parametres.type).toBe("area");
    expect(fs.readFileSync(path.join(dossier, "g/v.svg"), "utf8")).toBe(ecritV);
  });
});
