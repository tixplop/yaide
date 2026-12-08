import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));

const ouvrir = (fichier) => Model.fromXlsx(new Uint8Array(readFileSync(`tests/classeurs/${fichier}`)), fichier, "en", "UTC", "en");
const neuf = () => new Model("classeur", "en", "UTC", "en");
const monter = (modele, etat = {}, surChangement = () => {}) => {
  const c = classeur({ nom: "calc.xlsx", modele, etat, surChangement });
  document.body.replaceChildren(c);
  return c;
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const active = (c) => c.querySelector(".ya-classeur-active");
const saisie = (c) => c.querySelector("input.ya-classeur-saisie");
const barre = (c) => c.querySelector(".ya-classeur-barre input");
const touche = (cible, key, extra = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  cible.dispatchEvent(e);
  return e;
};
const clic = (c, ligne, colonne) => cell(c, ligne, colonne).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
const ecrire = (input, texte) => {
  input.value = texte;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
// Tape `texte` sur la cellule active : le premier caractère ouvre la saisie, le reste s'y ajoute.
const taper = (c, texte) => {
  touche(active(c), texte[0]);
  ecrire(saisie(c), texte);
  return saisie(c);
};
const valeur = (c, ligne, colonne) => cell(c, ligne, colonne).textContent;

test("REQ263_AC1_saisie_validee_recalcule_les_dependantes_sur_toutes_les_feuilles", () => {
  const m = ouvrir("calc.xlsx");
  const surChangement = vi.fn();
  const c = monter(m, { feuille: 0, active: { ligne: 2, colonne: 2 } }, surChangement);
  expect(valeur(c, 4, 2)).toBe("5");
  touche(active(c), "1");
  ecrire(saisie(c), "10");
  touche(saisie(c), "Enter");
  expect(valeur(c, 2, 2)).toBe("10");
  expect(valeur(c, 4, 2)).toBe("13");
  expect(active(c)).toBe(cell(c, 3, 2));
  expect(active(c).tabIndex).toBe(0);
  expect(surChangement).toHaveBeenCalledTimes(1);
  expect(m.getCellContent(0, 2, 2)).toBe("10");
  c.choisirFeuille(1);
  expect(valeur(c, 1, 1)).toBe("4");
  touche(active(c), "5");
  touche(saisie(c), "Enter");
  expect(valeur(c, 1, 1)).toBe("5");
  c.choisirFeuille(0);
  expect(valeur(c, 1, 3)).toBe("10");
  expect(active(c)).toBe(cell(c, 3, 2));
});

test("REQ263_AC2_formules_valeurs_erreurs_et_formule_illisible_gardee_dans_la_barre", () => {
  const m = neuf();
  m.setUserInput(0, 2, 2, "2");
  m.setUserInput(0, 3, 2, "3");
  m.setUserInput(0, 2, 1, "Pomme");
  m.setUserInput(0, 3, 1, "Poire");
  const c = monter(m);
  const cas = [
    ['=VLOOKUP("Poire",A2:B3,2,FALSE)', "3"],
    ['=XLOOKUP("Pomme",A2:A3,B2:B3)', "2"],
    ['=IF(B2>1,"oui","non")', "oui"],
    ['=SUMIFS(B2:B3,A2:A3,"P*")', "5"],
    ["=MATCH(3,B2:B3,0)", "2"],
    ["=ROUND(3.14159,2)", "3.14"],
    ['=TEXT(0.5,"0%")', "50%"],
    ['=CONCATENATE("a","b")', "ab"],
    ["=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,31))", "22"],
    ["=ROUND(PMT(0.05/12,60,10000),2)", "-188.71"],
    ['=IFERROR(1/0,"erreur")', "erreur"],
    ["=1/0", "#DIV/0!"],
    ["=FOO(1)", "#NAME?"],
    ["=SUM(B2:", "#ERROR!"],
  ];
  cas.forEach(([formule], i) => {
    clic(c, i + 1, 4);
    taper(c, formule);
    touche(saisie(c), "Enter");
  });
  cas.forEach(([formule, attendu], i) => expect([formule, valeur(c, i + 1, 4)]).toEqual([formule, attendu]));
  clic(c, 9, 2);
  taper(c, "=B9");
  touche(saisie(c), "Enter");
  expect(valeur(c, 9, 2)).toBe("#CIRC!");
  clic(c, cas.length, 4);
  expect(barre(c).value).toBe("=SUM(B2:");
});

test("REQ263_AC4_clavier_tab_f2_echap_double_clic_suppr_et_barre_de_formule", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m, { feuille: 0, active: { ligne: 2, colonne: 2 } });
  touche(active(c), "7");
  ecrire(saisie(c), "7");
  touche(saisie(c), "Tab");
  expect(valeur(c, 2, 2)).toBe("7");
  expect(active(c)).toBe(cell(c, 2, 3));
  clic(c, 2, 2);
  touche(active(c), "F2");
  expect(saisie(c).value).toBe("7");
  ecrire(saisie(c), "99");
  touche(saisie(c), "Escape");
  expect(saisie(c)).toBeNull();
  expect(valeur(c, 2, 2)).toBe("7");
  expect(document.activeElement).toBe(cell(c, 2, 2));
  cell(c, 2, 1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  cell(c, 2, 1).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(saisie(c).value).toBe("Pomme");
  expect(saisie(c).selectionStart).toBe(5);
  ecrire(saisie(c), "Pom");
  touche(saisie(c), "Enter");
  expect(valeur(c, 2, 1)).toBe("Pom");
  expect(active(c)).toBe(cell(c, 3, 1));
  clic(c, 2, 2);
  touche(active(c), "ArrowDown", { shiftKey: true });
  touche(active(c), "Delete");
  expect([valeur(c, 2, 2), valeur(c, 3, 2), valeur(c, 4, 2)]).toEqual(["", "", "0"]);
  clic(c, 1, 2);
  ecrire(barre(c), "=1+1");
  expect(valeur(c, 1, 2)).toBe("=1+1");
  touche(barre(c), "Enter");
  expect(valeur(c, 1, 2)).toBe("2");
  expect(m.getCellContent(0, 1, 2)).toBe("=1+1");
  expect(active(c)).toBe(cell(c, 2, 2));
  expect(document.activeElement).toBe(active(c));
});

test("REQ263_AC6_annuler_et_retablir_puis_rien_sur_un_composant_recree", () => {
  const m = ouvrir("calc.xlsx");
  const surChangement = vi.fn();
  const c = monter(m, { feuille: 0, active: { ligne: 2, colonne: 2 } }, surChangement);
  touche(active(c), "1");
  ecrire(saisie(c), "10");
  touche(saisie(c), "Enter");
  surChangement.mockClear();
  clic(c, 2, 2);
  const e = touche(active(c), "z", { ctrlKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect([valeur(c, 2, 2), valeur(c, 4, 2)]).toEqual(["2", "5"]);
  expect(surChangement).toHaveBeenCalledTimes(1);
  touche(active(c), "y", { ctrlKey: true });
  expect([valeur(c, 2, 2), valeur(c, 4, 2)]).toEqual(["10", "13"]);
  expect(surChangement).toHaveBeenCalledTimes(2);
  const recree = monter(ouvrir("calc.xlsx"));
  touche(active(recree), "z", { ctrlKey: true });
  expect([valeur(recree, 2, 2), valeur(recree, 4, 2)]).toEqual(["2", "5"]);
});

test("REQ263_AC6_une_feuille_ajoutee_disparait_avec_ctrl_z", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  m.newSheet();
  expect(m.getWorksheetsProperties()).toHaveLength(3);
  touche(active(c), "z", { ctrlKey: true });
  expect(m.getWorksheetsProperties()).toHaveLength(2);
});

test("REQ263_AC8_reference_contenu_plage_en_tetes_choisis_et_contour", () => {
  const c = monter(ouvrir("calc.xlsx"));
  clic(c, 4, 2);
  const sortie = c.querySelector('output[aria-label="Cellule active"]');
  expect(sortie.textContent).toBe("B4");
  expect(barre(c).value).toBe("=SUM(B2:B3)");
  expect(barre(c).labels[0].textContent).toBe("Contenu de la cellule");
  touche(active(c), "ArrowUp", { shiftKey: true });
  touche(active(c), "ArrowUp", { shiftKey: true });
  expect(sortie.textContent).toBe("B2:B4");
  expect([2, 3, 4].map((l) => cell(c, l, 2).getAttribute("aria-selected"))).toEqual(["true", "true", "true"]);
  expect(cell(c, 1, 2).getAttribute("aria-selected")).toBeNull();
  expect(active(c)).toBe(cell(c, 4, 2));
  const choisis = [...c.querySelectorAll(".ya-classeur-entete-choisi")].map((e) => e.textContent);
  expect(choisis.sort()).toEqual(["2", "3", "4", "B"]);
  expect(c.querySelector(".ya-classeur-contour-plage")).not.toBeNull();
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.ya-classeur-entete-choisi \{[^}]*font-weight: 600/);
  expect(css).toMatch(/\.ya-classeur-active \{ outline: 2px solid var\(--accent-fg\)/);
  expect(css).toMatch(/\.ya-classeur-contour-plage \{[^}]*border: 2px solid var\(--accent-fg\)/);
});

test("REQ263_AC9_entree_tab_frappe_dans_la_barre_role_textbox_et_focus_rendu", () => {
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  clic(c, 2, 2);
  const avant = m.getCellContent(0, 2, 2);
  touche(active(c), "Enter");
  expect(active(c)).toBe(cell(c, 3, 2));
  expect(m.getCellContent(0, 2, 2)).toBe(avant);
  const tab = touche(active(c), "Tab");
  const majTab = touche(active(c), "Tab", { shiftKey: true });
  expect([tab.defaultPrevented, majTab.defaultPrevented]).toEqual([false, false]);
  expect([...c.querySelectorAll('[role="grid"] [tabindex="0"]')]).toEqual([cell(c, 3, 2)]);
  clic(c, 2, 2);
  touche(active(c), "x");
  ecrire(saisie(c), "xy");
  expect(barre(c).value).toBe("xy");
  expect(saisie(c).getAttribute("aria-label")).toBe("B2");
  expect(saisie(c).matches("input[type=text]")).toBe(true);
  touche(saisie(c), "Escape");
  expect(barre(c).value).toBe("2");
  touche(active(c), "F2");
  touche(saisie(c), "Escape");
  expect(document.activeElement).toBe(cell(c, 2, 2));
});

test("REQ263_AC9_saisie_validee_par_un_clic_ailleurs_et_haut_bas_sans_effet_dans_la_saisie", () => {
  const m = neuf();
  const c = monter(m);
  touche(active(c), "a");
  ecrire(saisie(c), "abc");
  expect(touche(saisie(c), "ArrowDown").defaultPrevented).toBe(true);
  expect(active(c)).toBe(cell(c, 1, 1));
  clic(c, 3, 3);
  expect(m.getCellContent(0, 1, 1)).toBe("abc");
  expect(active(c)).toBe(cell(c, 3, 3));
});

test("REQ263_AC10_nombre_trop_large_en_dieses_contenu_dans_la_barre_et_raccourcis_inertes", () => {
  const m = neuf();
  m.setColumnsWidth(0, 2, 2, 40);
  m.setUserInput(0, 2, 2, "123456789");
  const c = monter(m);
  clic(c, 2, 2);
  expect(valeur(c, 2, 2)).toBe("###");
  expect(barre(c).value).toBe("123456789");
  for (const k of ["f", "h", "c", "v"]) {
    const e = touche(active(c), k, { ctrlKey: true });
    expect(e.defaultPrevented).toBe(true);
  }
  expect(saisie(c)).toBeNull();
  expect(m.getCellContent(0, 2, 2)).toBe("123456789");
  expect(m.getCellContent(0, 3, 2)).toBe("");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("REQ263_AC4_clic_ailleurs_valide_sans_voler_le_focus_et_altgr_ouvre_la_saisie", () => {
  const m = neuf();
  const c = monter(m);
  const bouton = document.createElement("button");
  document.body.append(bouton);
  touche(active(c), "q", { ctrlKey: true, altKey: true });
  expect(saisie(c)).not.toBeNull();
  ecrire(saisie(c), "@");
  saisie(c).focus();
  bouton.focus();
  expect(m.getCellContent(0, 1, 1)).toBe("@");
  expect(document.activeElement).toBe(bouton);
});
