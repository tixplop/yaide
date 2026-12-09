import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));
afterEach(() => document.body.replaceChildren());

// Feuille : `mois`, `ventes`, `coûts` en A1:C1, trois mois en A2:C4.
function ventes() {
  const m = new Model("ventes", "en", "UTC", "en");
  [["mois", "ventes", "coûts"], ["jan", 10, 4], ["fév", 20, 6], ["mar", 15, 5]].forEach((ligne, i) => ligne.forEach((v, j) => m.setUserInput(0, i + 1, j + 1, String(v))));
  m.evaluate();
  return m;
}
const monter = (modele, etat, surGraphique) => {
  const c = classeur({ nom: "ventes.ods", modele, etat, surGraphique });
  document.body.replaceChildren(c);
  return c;
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const clicDroit = (el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 30, clientY: 30 }));
const touche = (cible, key, extra = {}) => cible.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
const menu = () => document.querySelector('[role="menu"]');
const enfants = () => [...menu().children].map((e) => e.getAttribute("role") + ":" + e.textContent);
const choisir = (libelle) => [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === libelle).click();

test("REQ273_AC6_derniere_commande_apres_un_separateur_plage_gardee_au_clic_droit", () => {
  const surGraphique = vi.fn();
  const etat = { feuille: 0, active: { ligne: 1, colonne: 1 }, plage: { ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 } };
  const c = monter(ventes(), etat, surGraphique);
  clicDroit(cell(c, 2, 2));
  // Deux séparateurs : lignes | colonnes | graphique ; « Créer un graphique… » seule dans son groupe, la dernière.
  expect(enfants().slice(-3)).toEqual(["menuitem:Supprimer la colonne A", "separator:", "menuitem:Créer un graphique…"]);
  expect(menu().querySelectorAll('[role="separator"]')).toHaveLength(2);
  // Un clic droit dans la plage la garde.
  expect(etat.plage).toEqual({ ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 });
  choisir("Créer un graphique…");
  expect(surGraphique).toHaveBeenCalledTimes(1);
  const [arg] = surGraphique.mock.calls[0];
  expect(arg.feuille).toBe("Sheet1");
  expect(arg.plage).toEqual({ ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 });
  expect(arg.cellules.cellule(2, 2)).toBe("10");
  // Le focus revient à la cellule active.
  document.activeElement.blur();
  arg.retourFocus();
  expect(document.activeElement).toBe(cell(c, 1, 1));
});

test("REQ273_AC6_sans_plage_toutes_les_cellules_renseignees_et_ouverture_au_clavier", () => {
  const surGraphique = vi.fn();
  const m = ventes();
  const c = monter(m, { feuille: 0, active: { ligne: 1, colonne: 1 } }, surGraphique);
  cell(c, 3, 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(document.activeElement, "F10", { shiftKey: true });
  expect(menu().getAttribute("role")).toBe("menu");
  expect(enfants().at(-1)).toBe("menuitem:Créer un graphique…");
  choisir("Créer un graphique…");
  const [arg] = surGraphique.mock.calls[0];
  expect(arg.plage).toBeNull();
  expect(arg.cellules.lignes).toBe(4);
  expect(arg.cellules.colonnes).toBe(3);
  expect(arg.cellules.cellule(1, 3)).toBe("coûts");
  expect(arg.cellules.cellule(4, 1)).toBe("mar");
});

test("REQ273_AC6_menu_d_en_tete_et_menu_sans_surGraphique_n_ont_pas_la_commande", () => {
  const c = monter(ventes(), { feuille: 0, active: { ligne: 1, colonne: 1 } }, vi.fn());
  clicDroit(c.querySelector(".ya-classeur-entete-ligne"));
  expect(enfants().join()).not.toContain("graphique");
  touche(document.activeElement, "Escape");
  const sans = monter(ventes(), { feuille: 0, active: { ligne: 1, colonne: 1 } });
  clicDroit(cell(sans, 2, 2));
  expect(enfants().join()).not.toContain("graphique");
});
