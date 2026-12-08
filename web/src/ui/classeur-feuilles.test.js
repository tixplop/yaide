import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";
import { reduireReferences } from "./classeur-menus.js";

beforeAll(() => {
  initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  // jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => document.body.replaceChildren());

const ouvrir = (fichier) => Model.fromXlsx(new Uint8Array(readFileSync(`tests/classeurs/${fichier}`)), fichier, "en", "UTC", "en");
const monter = (modele, surChangement = () => {}) => {
  const c = classeur({ nom: "calc.xlsx", modele, etat: {}, surChangement });
  document.body.replaceChildren(c);
  return c;
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const onglets = (c) => [...c.querySelectorAll('[role="tablist"] [role="tab"]')];
const noms = (c) => onglets(c).map((t) => t.getAttribute("aria-label"));
const actif = (c) => onglets(c).find((t) => t.getAttribute("aria-selected") === "true");
const tab = (c, nom) => onglets(c).find((t) => t.getAttribute("aria-label") === nom);
const touche = (cible, key, extra = {}) => cible.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
const menuOuvert = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((m) => m.textContent);
const choisir = (libelle) => [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === libelle).click();
const clicDroit = (el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 30, clientY: 30 }));
const entete = (c, texte) => [...c.querySelectorAll(".ya-classeur-entete-ligne, .ya-classeur-entete-colonne")].find((e) => e.textContent === texte);
const dialogueOuvert = () => document.querySelector("dialog[open]");

test("REQ262_AC6_ajouter_renommer_supprimer_une_feuille_les_formules_suivent", () => {
  const m = ouvrir("calc.xlsx");
  const surChangement = vi.fn();
  const c = monter(m, surChangement);
  expect(noms(c)).toEqual(["Stats", "Notes"]);
  c.querySelector('button[aria-label="Ajouter une feuille"]').click();
  expect(noms(c)).toEqual(["Stats", "Notes", "Feuil1"]);
  expect(actif(c).getAttribute("aria-label")).toBe("Feuil1");
  expect(surChangement).toHaveBeenCalled();
  // Le plus petit `Feuil<n>` libre.
  c.querySelector('button[aria-label="Ajouter une feuille"]').click();
  expect(noms(c)).toEqual(["Stats", "Notes", "Feuil1", "Feuil2"]);
  // Renommer « Notes » : Stats!C1 suit.
  tab(c, "Notes").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  tab(c, "Notes").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const champ = c.querySelector(".ya-feuille-nom input");
  champ.value = "Remarques";
  touche(champ, "Enter");
  expect(noms(c)).toEqual(["Stats", "Remarques", "Feuil1", "Feuil2"]);
  expect(m.getCellContent(0, 1, 3)).toBe("=Remarques!A1*2");
  expect(m.getFormattedCellValue(0, 1, 3)).toBe("8");
  // Supprimer « Remarques » : annuler ne change rien ; confirmer met #REF!.
  clicDroit(tab(c, "Remarques"));
  choisir("Supprimer la feuille");
  dialogueOuvert().querySelectorAll("button")[0].click();
  expect(noms(c)).toEqual(["Stats", "Remarques", "Feuil1", "Feuil2"]);
  clicDroit(tab(c, "Remarques"));
  choisir("Supprimer la feuille");
  [...dialogueOuvert().querySelectorAll("button")].find((b) => b.textContent === "Supprimer").click();
  expect(noms(c)).toEqual(["Stats", "Feuil1", "Feuil2"]);
  expect(m.getFormattedCellValue(0, 1, 3)).toBe("#REF!");
  expect(actif(c).getAttribute("aria-label")).toBe("Stats");
  expect(document.activeElement).toBe(actif(c));
});

test("REQ262_AC6_classeur_d_une_seule_feuille_sans_suppression_et_noms_refuses", () => {
  const m = new Model("classeur", "en", "UTC", "en");
  const c = monter(m);
  clicDroit(tab(c, "Sheet1"));
  expect(menuOuvert()).toEqual(["Renommer"]);
  choisir("Renommer");
  const champ = c.querySelector(".ya-feuille-nom input");
  for (const [saisie, message] of [["", "Donnez un nom à la feuille."], ["a".repeat(32), "31 caractères au plus, sans : \\ / ? * [ ]"], ["a/b", "31 caractères au plus, sans : \\ / ? * [ ]"]]) {
    champ.value = saisie;
    touche(champ, "Enter");
    expect(c.querySelector('[role="alert"]').textContent).toBe(message);
  }
  touche(champ, "Escape");
  expect(m.getWorksheetsProperties().map((p) => p.name)).toEqual(["Sheet1"]);
});

test("REQ262_AC10_renommage_champ_refus_bulle_echap_menu_et_confirmation", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  tab(c, "Notes").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  tab(c, "Notes").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const champ = c.querySelector(".ya-feuille-nom input");
  expect(champ.getAttribute("aria-label") ?? c.querySelector(`label[for="${champ.id}"]`).textContent).toBe("Nom de la feuille");
  expect(document.activeElement).toBe(champ);
  expect([champ.selectionStart, champ.selectionEnd, champ.value]).toEqual([0, 5, "Notes"]);
  champ.value = "Stats";
  touche(champ, "Enter");
  expect(champ.isConnected).toBe(true);
  expect(champ.getAttribute("aria-invalid")).toBe("true");
  expect(c.querySelector('[role="alert"]').textContent).toBe("Ce nom est déjà pris.");
  champ.value = "";
  touche(champ, "Enter");
  expect(c.querySelector('[role="alert"]').textContent).toBe("Donnez un nom à la feuille.");
  touche(champ, "Escape");
  expect(c.querySelector(".ya-feuille-nom")).toBeNull();
  expect(c.querySelector('[role="alert"]')).toBeNull();
  expect(noms(c)).toEqual(["Stats", "Notes"]);
  expect(document.activeElement).toBe(tab(c, "Notes"));
  // Menu de l'onglet, puis confirmation de la suppression.
  clicDroit(tab(c, "Notes"));
  expect(menuOuvert()).toEqual(["Renommer", "Supprimer la feuille"]);
  choisir("Supprimer la feuille");
  const d = dialogueOuvert();
  expect(d.querySelector("h2").textContent).toBe("Supprimer la feuille « Notes » ?");
  expect(d.textContent).toContain("Les formules qui la citent afficheront #REF!.");
  expect(d.querySelector("button.ya-btn-danger").textContent).toBe("Supprimer");
  expect(document.activeElement.textContent).toBe("Annuler");
  d.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(dialogueOuvert()).toBeNull();
  expect(noms(c)).toEqual(["Stats", "Notes"]);
  expect(document.activeElement).toBe(tab(c, "Notes"));
});

test("REQ262_AC10_clic_dehors_applique_le_nom_ou_revient_a_l_ancien", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  tab(c, "Notes").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  let champ = c.querySelector(".ya-feuille-nom input");
  champ.value = "Remarques";
  champ.dispatchEvent(new FocusEvent("blur"));
  expect(noms(c)).toEqual(["Stats", "Remarques"]);
  tab(c, "Remarques").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  champ = c.querySelector(".ya-feuille-nom input");
  champ.value = "Stats";
  champ.dispatchEvent(new FocusEvent("blur"));
  expect(noms(c)).toEqual(["Stats", "Remarques"]);
  expect(c.querySelector(".ya-feuille-nom")).toBeNull();
});

test("REQ262_AC11_ajout_focus_en_A1_fleches_sur_les_onglets_et_ctrl_page_dans_la_grille", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  c.querySelector('button[aria-label="Ajouter une feuille"]').click();
  expect(actif(c).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(cell(c, 1, 1));
  expect(c.querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Feuil1 de calc.xlsx");
  tab(c, "Stats").focus();
  touche(tab(c, "Stats"), "ArrowRight");
  expect(c.querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Notes de calc.xlsx");
  expect(document.activeElement).toBe(tab(c, "Notes"));
  expect(actif(c)).toBe(tab(c, "Notes"));
  expect(c.querySelector('[role="tablist"]').getAttribute("aria-label")).toBe("Feuilles");
  expect(tab(c, "Notes").getAttribute("aria-haspopup")).toBe("menu");
  // Dans la grille : Ctrl+Page précédente, puis suivante ; le focus reste dans la grille.
  cell(c, 1, 1).focus();
  touche(cell(c, 1, 1), "PageUp", { ctrlKey: true });
  expect(c.querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Stats de calc.xlsx");
  expect(actif(c)).toBe(tab(c, "Stats"));
  expect(c.querySelector('[role="grid"]').contains(document.activeElement)).toBe(true);
  touche(document.activeElement, "PageDown", { ctrlKey: true });
  touche(document.activeElement, "PageDown", { ctrlKey: true });
  expect(c.querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Feuil1 de calc.xlsx");
  expect(c.querySelector('[role="grid"]').contains(document.activeElement)).toBe(true);
});

test("REQ263_AC6_feuille_ajoutee_puis_ctrl_z_elle_n_est_plus_la_et_ctrl_y_la_remet", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  c.querySelector('button[aria-label="Ajouter une feuille"]').click();
  expect(noms(c)).toEqual(["Stats", "Notes", "Feuil1"]);
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(noms(c)).toEqual(["Stats", "Notes"]);
  expect(m.getWorksheetsProperties().map((p) => p.name)).toEqual(["Stats", "Notes"]);
  expect(actif(c).getAttribute("aria-label")).toBe("Notes");
  expect(c.querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Notes de calc.xlsx");
  touche(document.activeElement, "y", { ctrlKey: true });
  expect(noms(c)).toEqual(["Stats", "Notes", "Feuil1"]);
});

test("REQ263_AC6_suppression_de_feuille_annulee_par_ctrl_z", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  clicDroit(tab(c, "Notes"));
  choisir("Supprimer la feuille");
  [...dialogueOuvert().querySelectorAll("button")].find((b) => b.textContent === "Supprimer").click();
  expect(noms(c)).toEqual(["Stats"]);
  c.querySelector('[role="grid"]').querySelector(".ya-classeur-active").focus();
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(noms(c)).toEqual(["Stats", "Notes"]);
  expect(m.getFormattedCellValue(0, 1, 3)).toBe("8");
});

test("REQ263_AC9_menus_en_tete_de_ligne_et_cellule_libelles_dans_l_ordre", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  clicDroit(entete(c, "3"));
  expect(menuOuvert()).toEqual(["Insérer une ligne au-dessus", "Supprimer la ligne 3"]);
  // Le menu est dans la grille : il prend son thème clair.
  expect(c.querySelector('[role="grid"] [role="menu"]')).not.toBeNull();
  expect(entete(c, "3").classList.contains("ya-classeur-entete-menu")).toBe(true);
  touche(document.activeElement, "Escape");
  expect(entete(c, "3").classList.contains("ya-classeur-entete-menu")).toBe(false);
  clicDroit(entete(c, "B"));
  expect(menuOuvert()).toEqual(["Insérer une colonne à gauche", "Supprimer la colonne B"]);
  touche(document.activeElement, "Escape");
  cell(c, 2, 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(document.activeElement, "F10", { shiftKey: true });
  expect(menuOuvert()).toEqual(["Insérer une ligne au-dessus", "Supprimer la ligne 2", "Insérer une colonne à gauche", "Supprimer la colonne B"]);
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  // Les touches du menu ne remontent pas à la grille : Bas change de commande, une lettre n'ouvre pas la saisie, Maj+F10 n'ouvre pas un second menu.
  const avant = document.activeElement;
  touche(avant, "ArrowDown");
  expect(document.activeElement).not.toBe(avant);
  expect(document.activeElement.getAttribute("role")).toBe("menuitem");
  touche(document.activeElement, "x");
  touche(document.activeElement, "F10", { shiftKey: true });
  expect(c.querySelector("input.ya-classeur-saisie")).toBeNull();
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  expect(c.querySelector(".ya-classeur-active")).toBe(cell(c, 2, 2));
});

test("REQ263_AC5_ligne_inseree_ligne_supprimee_colonne_supprimee_les_formules_suivent", () => {
  const m = ouvrir("calc.xlsx");
  const surChangement = vi.fn();
  const c = monter(m, surChangement);
  clicDroit(entete(c, "3"));
  choisir("Insérer une ligne au-dessus");
  expect(m.getCellContent(0, 4, 1)).toBe("Poire");
  expect(m.getCellContent(0, 5, 2)).toBe("=SUM(B2:B4)");
  expect(m.getFormattedCellValue(0, 5, 2)).toBe("5");
  expect(cell(c, 4, 1).textContent).toBe("Poire");
  expect(surChangement).toHaveBeenCalledTimes(1);
  // Une seule annulation défait l'insertion, un seul rétablissement la refait.
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getCellContent(0, 4, 2)).toBe("=SUM(B2:B3)");
  touche(document.activeElement, "y", { ctrlKey: true });
  expect(m.getCellContent(0, 5, 2)).toBe("=SUM(B2:B4)");
  clicDroit(entete(c, "2"));
  choisir("Supprimer la ligne 2");
  expect(m.getCellContent(0, 4, 2)).toBe("=SUM(B2:B3)");
  expect(m.getFormattedCellValue(0, 4, 2)).toBe("3");
  clicDroit(entete(c, "A"));
  choisir("Supprimer la colonne A");
  expect(m.getCellContent(0, 4, 1)).toBe("=SUM(A2:A3)");
  expect(document.activeElement).toBe(c.querySelector(".ya-classeur-active"));
});

test("REQ263_AC5_insertion_la_cellule_active_suit_son_contenu_suppression_elle_reste_en_place", () => {
  const m = ouvrir("calc.xlsx");
  const etat = {};
  const c = classeur({ nom: "calc.xlsx", modele: m, etat, surChangement: () => {} });
  document.body.replaceChildren(c);
  cell(c, 3, 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(document.activeElement, "F10", { shiftKey: true });
  choisir("Insérer une colonne à gauche");
  expect(etat.active).toEqual({ ligne: 3, colonne: 3 });
  touche(document.activeElement, "F10", { shiftKey: true });
  choisir("Supprimer la ligne 3");
  expect(etat.active).toEqual({ ligne: 3, colonne: 3 });
  expect(c.querySelector(".ya-classeur-reference").textContent).toBe("C3");
});

test("REQ263_AC5_plage_dont_une_borne_est_supprimee_retrecit_comme_dans_excel", () => {
  expect(reduireReferences("=SUM(B2:B4)", "Stats", "Stats", "ligne", 2)).toBe("=SUM(B3:B4)");
  expect(reduireReferences("=SUM(B2:B4)", "Stats", "Stats", "ligne", 4)).toBe("=SUM(B2:B3)");
  expect(reduireReferences("=SUM(B2:B4)", "Stats", "Stats", "ligne", 3)).toBe("=SUM(B2:B4)");
  expect(reduireReferences("=SUM($B$2:C4)+A2", "Stats", "Stats", "colonne", 2)).toBe("=SUM($C$2:C4)+A2");
  expect(reduireReferences("=SUM(B2:B2)", "Stats", "Stats", "ligne", 2)).toBe("=SUM(B2:B2)");
  expect(reduireReferences("=SUM(2:4)+SUM(B:D)", "Stats", "Stats", "ligne", 2)).toBe("=SUM(3:4)+SUM(B:D)");
  expect(reduireReferences("=SUM(2:4)+SUM(B:D)", "Stats", "Stats", "colonne", 4)).toBe("=SUM(2:4)+SUM(B:C)");
  // Seules comptent les plages de la feuille dont on supprime la ligne.
  expect(reduireReferences("=SUM(Notes!B2:B4)+SUM(B2:B4)", "Stats", "Notes", "ligne", 2)).toBe("=SUM(Notes!B3:B4)+SUM(B2:B4)");
  expect(reduireReferences("=SUM('Mes notes'!B2:B4)", "Stats", "Mes notes", "ligne", 2)).toBe("=SUM('Mes notes'!B3:B4)");
  expect(reduireReferences('="B2:B4"&LOG10(B2:B4)', "Stats", "Stats", "ligne", 2)).toBe('="B2:B4"&LOG10(B3:B4)');
});

test("REQ263_AC5_suppression_avec_formules_corrigees_reste_un_seul_ctrl_z_et_un_seul_ctrl_y", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  clicDroit(entete(c, "2"));
  choisir("Supprimer la ligne 2");
  expect(m.getCellContent(0, 3, 2)).toBe("=SUM(B2:B2)");
  expect(m.getFormattedCellValue(0, 3, 2)).toBe("3");
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getCellContent(0, 4, 2)).toBe("=SUM(B2:B3)");
  expect(m.getCellContent(0, 2, 1)).toBe("Pomme");
  touche(document.activeElement, "y", { ctrlKey: true });
  expect(m.getCellContent(0, 3, 2)).toBe("=SUM(B2:B2)");
});
