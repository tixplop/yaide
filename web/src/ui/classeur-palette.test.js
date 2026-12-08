import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const neuf = () => new Model("classeur", "en", "UTC", "en");
const monter = (modele, etat) => {
  const surChangement = vi.fn();
  const c = classeur({ nom: "calc.xlsx", modele, etat, surChangement });
  document.body.replaceChildren(c);
  return Object.assign(c, { surChangement });
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const bt = (c, nom) => c.querySelector(`[role="toolbar"] button[aria-label="${nom}"]`);
const dialogue = (nom) => [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === nom);
const dans = (d, nom) => d.querySelector(`button[aria-label="${nom}"]`);
const bouton = (d, texte) => [...d.querySelectorAll("button")].find((b) => b.textContent === texte);
const touche = (el, key, options = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
const saisir = (input, texte) => {
  input.value = texte;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const style = (m, ligne, colonne) => m.getCellStyle(0, ligne, colonne).style;
const A1B1 = { feuille: 0, active: { ligne: 1, colonne: 1 }, plage: { ligne1: 1, colonne1: 1, ligne2: 1, colonne2: 2 } };

test("REQ264_AC1_gras_couleurs_fond_bordure_du_bas_epaisse_et_centre_sur_a1_b1_gardes_par_le_fichier", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "x");
  m.setUserInput(0, 2, 1, "y");
  const c = monter(m, structuredClone(A1B1));
  bt(c, "Gras").click();
  bt(c, "Couleur du texte").click();
  dans(dialogue("Couleur du texte"), "Rouge foncé, #C00000").click();
  bt(c, "Couleur du fond").click();
  dans(dialogue("Couleur du fond"), "Jaune, #FFFF00").click();
  bt(c, "Bordures").click();
  const bordures = dialogue("Bordures");
  bordures.querySelector("select").value = "thick";
  bordures.querySelector("select").dispatchEvent(new Event("change", { bubbles: true }));
  dans(bordures, "Bordure du bas").click();
  bt(c, "Au centre").click();
  for (const col of [1, 2]) {
    const s = style(m, 1, col);
    expect([s.font.b, s.font.color, s.fill.color, s.border.bottom, s.alignment.horizontal]).toEqual([true, "#C00000", "#FFFF00", { style: "thick", color: "#000000" }, "center"]);
  }
  expect(style(m, 2, 1).font.b).toBeFalsy();
  expect(style(m, 2, 1).border.bottom).toBeUndefined();
  expect(c.surChangement).toHaveBeenCalledTimes(5);
  const relu = Model.fromXlsx(m.toXlsx(), "relu", "en", "UTC", "en");
  for (const col of [1, 2]) {
    const s = style(relu, 1, col);
    expect([s.font.b, s.font.color, s.fill.color, s.border.bottom?.style, s.alignment.horizontal]).toEqual([true, "#C00000", "#FFFF00", "thick", "center"]);
  }
  expect(style(relu, 2, 1).fill.color).toBeUndefined();
});

test("REQ264_AC9_palette_du_fond_dialogue_nuancier_code_invalide_refuse_puis_valide_et_autre_format", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "x");
  m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, "num_fmt", "0%");
  const c = monter(m, { feuille: 0, active: { ligne: 1, colonne: 1 } });
  const fond = bt(c, "Couleur du fond");
  expect(fond.getAttribute("aria-expanded")).toBe("false");
  fond.click();
  const d = dialogue("Couleur du fond");
  expect(fond.getAttribute("aria-expanded")).toBe("true");
  expect(d.getAttribute("popover")).toBe("manual");
  expect(bouton(d, "Aucun fond")).toBeTruthy();
  const cases = [...d.querySelectorAll(".ya-classeur-case")];
  expect(cases).toHaveLength(20);
  expect(cases.map((b) => b.getAttribute("aria-label"))).toContain("Jaune, #FFFF00");
  expect(document.activeElement).toBe(cases[0]);
  // Un code invalide : message en alerte, rien ne change, la palette reste ouverte.
  const code = d.querySelector("input");
  expect(code.labels[0].textContent).toBe("Code");
  expect(bouton(d, "Appliquer")).toBeTruthy();
  saisir(code, "#12ZZ00");
  touche(code, "Enter");
  expect(d.querySelector('[role="alert"]').textContent).toBe("Code invalide : # puis six chiffres ou lettres de A à F.");
  expect(code.getAttribute("aria-invalid")).toBe("true");
  expect(style(m, 1, 1).fill.color).toBeUndefined();
  expect(dialogue("Couleur du fond")).toBe(d);
  // Un code valide, casse ignorée : fond jaune, fermeture, focus sur le bouton.
  saisir(code, "#ffff00");
  touche(code, "Enter");
  expect(style(m, 1, 1).fill.color).toBe("#FFFF00");
  expect(cell(c, 1, 1).style.backgroundColor).toBe("rgb(255, 255, 0)");
  expect(dialogue("Couleur du fond")).toBeUndefined();
  expect(document.activeElement).toBe(fond);
  expect(fond.getAttribute("aria-expanded")).toBe("false");
  // La couleur de la cellule est celle du nuancier : sa case est pressée, le focus y va ; « Aucun fond » la retire.
  fond.click();
  const jaune = dans(dialogue("Couleur du fond"), "Jaune, #FFFF00");
  expect(jaune.getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(jaune);
  bouton(dialogue("Couleur du fond"), "Aucun fond").click();
  expect(style(m, 1, 1).fill.color).toBeUndefined();
  // « Autre format… » : un champ « Code du format », rempli du code de la cellule.
  const format = [...c.querySelectorAll("label")].find((l) => l.textContent === "Format des nombres");
  const select = c.querySelector(`#${format.htmlFor}`);
  select.value = "Autre format…";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  const autre = document.querySelector('.ya-classeur-autre-format input');
  expect(autre.labels[0].textContent).toBe("Code du format");
  expect(autre.value).toBe("0%");
  expect(document.activeElement).toBe(autre);
  saisir(autre, "0.0%");
  touche(autre, "Enter");
  expect(style(m, 1, 1).num_fmt).toBe("0.0%");
  expect(document.querySelector(".ya-classeur-autre-format")).toBeNull();
  expect(document.activeElement).toBe(select);
  expect(select.selectedOptions[0].textContent).toBe("0.0%");
});

test("REQ264_AC10_bordures_neuf_boutons_le_dialogue_reste_ouvert_style_et_couleur_gardes_echap_rend_le_focus", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "x");
  const c = monter(m, structuredClone(A1B1));
  const bordures = bt(c, "Bordures");
  bordures.click();
  const d = dialogue("Bordures");
  expect(bordures.getAttribute("aria-expanded")).toBe("true");
  expect(d.querySelector("select").labels[0].textContent).toBe("Style");
  expect([...d.querySelectorAll(".ya-classeur-bordure-cotes button")].map((b) => b.getAttribute("aria-label"))).toEqual([
    "Aucune bordure", "Toutes les bordures", "Contour", "Bordure du haut", "Bordure du bas", "Bordure de gauche", "Bordure de droite", "Diagonale descendante", "Diagonale montante",
  ]);
  const couleur = d.querySelector(".ya-classeur-bordure-couleur");
  expect(couleur.textContent).toBe("Noir");
  // « Bordure du bas » pose la bordure sur la plage ; le dialogue reste ouvert.
  dans(d, "Bordure du bas").click();
  expect(dialogue("Bordures")).toBe(d);
  for (const col of [1, 2]) expect(style(m, 1, col).border.bottom).toEqual({ style: "thin", color: "#000000" });
  // Couleur et style choisis restent pour le côté suivant ; la palette s'ouvre à côté, le dialogue reste ouvert.
  couleur.click();
  dans(dialogue("Couleur"), "Rouge, #FF0000").click();
  expect(couleur.textContent).toBe("Rouge");
  expect(dialogue("Bordures")).toBe(d);
  expect(dialogue("Couleur")).toBeUndefined();
  d.querySelector("select").value = "double";
  d.querySelector("select").dispatchEvent(new Event("change", { bubbles: true }));
  dans(d, "Contour").click();
  expect(style(m, 1, 1).border.top).toEqual({ style: "double", color: "#FF0000" });
  expect(style(m, 1, 2).border.right).toEqual({ style: "double", color: "#FF0000" });
  expect(style(m, 1, 1).border.right).toBeUndefined();
  dans(d, "Diagonale montante").click();
  expect(style(m, 1, 1).border.diagonal_up).toBe(true);
  expect(style(m, 1, 1).border.diagonal).toEqual({ style: "double", color: "#FF0000" });
  // « Aucune bordure » les retire toutes ; un seul Ctrl+Z défait l'action.
  dans(d, "Aucune bordure").click();
  expect(style(m, 1, 1).border.top).toBeUndefined();
  expect(style(m, 1, 1).border.diagonal_up).toBeFalsy();
  touche(cell(c, 1, 1), "z", { ctrlKey: true });
  expect(style(m, 1, 1).border.diagonal_up).toBe(true);
  // Échap ferme, le focus est sur « Bordures » ; rouvert, le style et la couleur sont ceux d'avant.
  touche(d, "Escape");
  expect(dialogue("Bordures")).toBeUndefined();
  expect(document.activeElement).toBe(bordures);
  bordures.click();
  expect(dialogue("Bordures").querySelector("select").value).toBe("double");
  expect(dialogue("Bordures").querySelector(".ya-classeur-bordure-couleur").textContent).toBe("Rouge");
});

test("REQ264_AC7_la_palette_se_ferme_par_echap_et_rend_le_focus_a_son_bouton", () => {
  const m = neuf();
  const c = monter(m, { feuille: 0, active: { ligne: 1, colonne: 1 } });
  const texte = bt(c, "Couleur du texte");
  expect(texte.getAttribute("aria-haspopup")).toBe("dialog");
  texte.click();
  expect(dialogue("Couleur du texte")).toBeTruthy();
  touche(document.activeElement, "ArrowRight");
  expect(document.activeElement.getAttribute("aria-label")).toBe("Rouge, #FF0000");
  touche(document.activeElement, "Tab");
  expect(document.activeElement.tagName).toBe("INPUT");
  touche(document.activeElement, "Escape");
  expect(dialogue("Couleur du texte")).toBeUndefined();
  expect(texte.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(texte);
  expect(style(m, 1, 1).font.color).toBeUndefined();
  // Un clic dehors la ferme aussi ; un second clic sur le bouton la ferme (bascule).
  texte.click();
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(dialogue("Couleur du texte")).toBeUndefined();
  texte.click();
  texte.click();
  expect(dialogue("Couleur du texte")).toBeUndefined();
});
