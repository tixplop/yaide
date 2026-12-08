import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";
import { MARGE } from "./classeur-cellule.js";
import { copieContour, effacerContour } from "./classeur-copie.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));
afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.className = "";
  document.head.querySelector("style.test-css")?.remove();
  effacerContour();
});

const ouvrir = () => Model.fromXlsx(new Uint8Array(readFileSync("tests/classeurs/calc.xlsx")), "calc.xlsx", "en", "UTC", "en");
const monter = (modele, nom = "calc.xlsx", surChangement = () => {}) => {
  const c = classeur({ nom, modele, etat: {}, surChangement });
  document.body.append(c);
  return c;
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const active = (c) => c.querySelector(".ya-classeur-active");
const reference = (c) => c.querySelector(".ya-classeur-reference").textContent;
const grille = (c) => c.querySelector('[role="grid"]');
const prise = (c, axe, indice) => c.querySelector(`.ya-classeur-separation[data-axe="${axe}"][data-indice="${indice}"]`);
const traits = (c) => [...c.querySelectorAll(".ya-classeur-trait-taille")];
const touche = (cible, key, extra = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  cible.dispatchEvent(e);
  return e;
};
const pointeur = (cible, type, x, y, extra = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...extra });
  cible.dispatchEvent(e);
  return e;
};
// Appui sur la prise (en 100, 100) ; les mouvements et le relâcher viennent à la grille, qui a la capture du pointeur.
const appuyer = (c, axe, indice) => pointeur(prise(c, axe, indice), "pointerdown", 100, 100);
const bouger = (c, dx, dy = 0) => pointeur(grille(c), "pointermove", 100 + dx, 100 + dy);
const relacher = (c, dx, dy = 0) => pointeur(grille(c), "pointerup", 100 + dx, 100 + dy);
const glisser = (c, axe, indice, dx, dy = 0) => {
  appuyer(c, axe, indice);
  bouger(c, dx, dy);
  relacher(c, dx, dy);
};
const gauche = (c, ligne, colonne) => parseFloat(cell(c, ligne, colonne).style.left);
const haut = (c, ligne) => parseFloat(c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"]`).style.top);

test("REQ269_AC1_AC2_largeur_et_hauteur_glissees_point_et_historique", () => {
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  const largeurB = m.getColumnWidth(0, 2);
  const largeurC = m.getColumnWidth(0, 3);
  const departC = gauche(c, 1, 3);
  glisser(c, "colonne", 2, 60);
  expect(m.getColumnWidth(0, 2)).toBe(largeurB + 60);
  expect(m.getColumnWidth(0, 3)).toBe(largeurC);
  expect(gauche(c, 1, 3)).toBe(departC + 60);
  expect(cell(c, 1, 3).style.width).toBe(`${largeurC}px`);
  expect(surChangement).toHaveBeenCalledTimes(1);
  const hauteur2 = m.getRowHeight(0, 2);
  const hauteur3 = m.getRowHeight(0, 3);
  const depart3 = haut(c, 3);
  glisser(c, "ligne", 2, 0, 30);
  expect(m.getRowHeight(0, 2)).toBeCloseTo(hauteur2 + 30, 3);
  expect(m.getRowHeight(0, 3)).toBeCloseTo(hauteur3, 3);
  expect(haut(c, 3)).toBeCloseTo(depart3 + 30, 3);
  expect(surChangement).toHaveBeenCalledTimes(2);
  // Un pas d'historique par glisser : Ctrl+Z puis Ctrl+Y.
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getRowHeight(0, 2)).toBeCloseTo(hauteur2, 3);
  expect(m.getColumnWidth(0, 2)).toBe(largeurB + 60);
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getColumnWidth(0, 2)).toBe(largeurB);
  expect(gauche(c, 1, 3)).toBe(departC);
  touche(document.activeElement, "y", { ctrlKey: true });
  expect(m.getColumnWidth(0, 2)).toBe(largeurB + 60);
  expect(gauche(c, 1, 3)).toBe(departC + 60);
  touche(document.activeElement, "y", { ctrlKey: true });
  expect(m.getRowHeight(0, 2)).toBeCloseTo(hauteur2 + 30, 3);
});

test("REQ269_AC5_au_plus_juste_10_px_et_echap_abandonne", () => {
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  glisser(c, "colonne", 1, -500);
  expect(m.getColumnWidth(0, 1)).toBe(10);
  expect(cell(c, 1, 1).style.width).toBe("10px");
  glisser(c, "ligne", 1, 0, -500);
  expect(m.getRowHeight(0, 1)).toBeCloseTo(10, 3);
  expect(surChangement).toHaveBeenCalledTimes(2);
  // Échap : la largeur d'avant, pas de point, cellule active et plage inchangées.
  const avant = m.getColumnWidth(0, 2);
  const departC = gauche(c, 1, 3);
  cell(c, 2, 1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(active(c), "ArrowRight", { shiftKey: true });
  const plage = c.querySelectorAll('[aria-selected="true"]').length;
  surChangement.mockClear();
  appuyer(c, "colonne", 2);
  bouger(c, 80);
  expect(gauche(c, 1, 3)).toBe(departC + 80);
  const e = touche(document.body, "Escape");
  expect(e.defaultPrevented).toBe(true);
  expect(m.getColumnWidth(0, 2)).toBe(avant);
  expect(gauche(c, 1, 3)).toBe(departC);
  expect(traits(c)).toHaveLength(0);
  expect(surChangement).not.toHaveBeenCalled();
  expect(reference(c)).toBe("A2:B2");
  expect(c.querySelectorAll('[aria-selected="true"]')).toHaveLength(plage);
  // Les mouvements suivants ne font plus rien.
  bouger(c, 40);
  expect(gauche(c, 1, 3)).toBe(departC);
  // La perte du focus de la fenêtre abandonne aussi.
  const hauteur3 = m.getRowHeight(0, 3);
  appuyer(c, "ligne", 3);
  bouger(c, 0, 25);
  window.dispatchEvent(new Event("blur"));
  expect(m.getRowHeight(0, 3)).toBeCloseTo(hauteur3, 3);
  expect(traits(c)).toHaveLength(0);
  expect(surChangement).not.toHaveBeenCalled();
});

test("REQ269_AC6_AC7_prises_de_6_px_curseurs_et_trait_pendant_le_glisser", () => {
  const style = document.createElement("style");
  style.className = "test-css";
  style.textContent = readFileSync("web/src/ui/composants.css", "utf8");
  document.head.append(style);
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  // Une prise par en-tête visible, dans les en-têtes seulement : ni cellule ni coin.
  const colonnes = c.querySelectorAll('[role="columnheader"]');
  for (const en of colonnes) {
    const p = en.querySelector(".ya-classeur-separation");
    expect(p.dataset.axe).toBe("colonne");
    expect(p.getAttribute("aria-hidden")).toBe("true");
    expect(p.hasAttribute("tabindex")).toBe(false);
    expect(p.hasAttribute("role")).toBe(false);
  }
  expect(c.querySelectorAll('.ya-classeur-separation[data-axe="colonne"]')).toHaveLength(colonnes.length);
  expect(c.querySelectorAll('.ya-classeur-separation[data-axe="ligne"]')).toHaveLength(c.querySelectorAll('[role="rowheader"]').length);
  expect(c.querySelectorAll("[role=gridcell] .ya-classeur-separation, .ya-classeur-coin .ya-classeur-separation")).toHaveLength(0);
  const bas = prise(c, "ligne", 2);
  expect(bas.getAttribute("aria-hidden")).toBe("true");
  expect(bas.hasAttribute("tabindex")).toBe(false);
  expect(bas.hasAttribute("role")).toBe(false);
  const css = (e) => getComputedStyle(e);
  expect(css(prise(c, "colonne", 2)).cursor).toBe("col-resize");
  expect(css(bas).cursor).toBe("row-resize");
  const regle = style.sheet.cssRules;
  const colonneCss = [...regle].find((r) => r.selectorText === ".ya-classeur-separation");
  expect(colonneCss.style.width).toBe("6px");
  expect(colonneCss.style.right).toBe("-3px");
  expect([...regle].find((r) => r.selectorText === '.ya-classeur-separation[data-axe="ligne"]').style.height).toBe("6px");
  // Le survol ne change rien.
  const avant = c.innerHTML;
  pointeur(prise(c, "colonne", 2), "pointerover", 100, 100);
  pointeur(prise(c, "colonne", 2), "pointermove", 100, 100);
  expect(c.innerHTML).toBe(avant);
  // Glisser de la séparation B | C : curseur de la page, un seul trait de 4 px centré sur le nouveau bord de B.
  const bord = () => gauche(c, 1, 3);
  const departBord = bord();
  appuyer(c, "colonne", 2);
  expect(document.documentElement.classList.contains("poignee-glisse-vertical")).toBe(true);
  bouger(c, 40);
  expect(traits(c)).toHaveLength(1);
  const t = traits(c)[0];
  expect(grille(c).contains(t)).toBe(true);
  expect(t.getAttribute("aria-hidden")).toBe("true");
  expect(css(t).position).toBe("absolute");
  expect(parseFloat(t.style.width)).toBe(4);
  expect(parseFloat(t.style.left) + 2).toBeCloseTo(departBord + 40, 0);
  expect(parseFloat(t.style.top)).toBe(grille(c).scrollTop);
  expect(parseFloat(t.style.height)).toBeGreaterThan(100);
  expect(surChangement).not.toHaveBeenCalled();
  relacher(c, 40);
  expect(traits(c)).toHaveLength(0);
  expect(document.documentElement.className).toBe("");
  expect(surChangement).toHaveBeenCalledTimes(1);
  // Une ligne : 4 px de haut sur toute la largeur visible.
  const departBas = haut(c, 3);
  appuyer(c, "ligne", 2);
  expect(document.documentElement.classList.contains("poignee-glisse-horizontal")).toBe(true);
  bouger(c, 0, 20);
  const tl = traits(c)[0];
  expect(traits(c)).toHaveLength(1);
  expect(parseFloat(tl.style.height)).toBe(4);
  expect(parseFloat(tl.style.top) + 2).toBeCloseTo(departBas + 20, 0);
  expect(parseFloat(tl.style.left)).toBe(grille(c).scrollLeft);
  expect(parseFloat(tl.style.width)).toBeGreaterThan(100);
  touche(document.body, "Escape");
  expect(traits(c)).toHaveLength(0);
  expect(document.documentElement.className).toBe("");
});

test("REQ269_AC8_sans_bouger_rien_focus_selection_saisie_et_contour_de_copie", () => {
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  const larg = m.getColumnWidth(0, 2);
  // Appui puis relâcher sans bouger, ou revenu au bord : ni point ni pas d'historique.
  m.setUserInput(0, 9, 1, "avant");
  cell(c, 9, 1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  glisser(c, "colonne", 2, 0);
  appuyer(c, "colonne", 2);
  bouger(c, 30);
  bouger(c, 0);
  relacher(c, 0);
  expect(m.getColumnWidth(0, 2)).toBe(larg);
  expect(surChangement).not.toHaveBeenCalled();
  // Ctrl+Z défait l'action d'avant (ici : une saisie), pas la séparation.
  const saisir = (texte) => {
    touche(active(c), "F2");
    const input = c.querySelector("input.ya-classeur-saisie");
    input.value = texte;
    touche(input, "Enter");
  };
  saisir("après");
  expect(m.getCellContent(0, 9, 1)).toBe("après");
  glisser(c, "colonne", 2, 0);
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getCellContent(0, 9, 1)).toBe("avant");
  expect(m.getColumnWidth(0, 2)).toBe(larg);
  // Après un glisser : focus sur la cellule active, aria-selected gardé, « Cellule active » inchangée.
  cell(c, 2, 1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(active(c), "ArrowDown", { shiftKey: true });
  const ref = reference(c);
  const choisies = [...c.querySelectorAll('[aria-selected="true"]')].map((e) => e.textContent);
  glisser(c, "colonne", 2, 25);
  expect(document.activeElement).toBe(active(c));
  expect(reference(c)).toBe(ref);
  expect([...c.querySelectorAll('[aria-selected="true"]')].map((e) => e.textContent)).toEqual(choisies);
  expect(active(c).getAttribute("tabindex")).toBe("0");
  // Saisie ouverte en B4 puis appui sur une séparation : la saisie est validée.
  cell(c, 4, 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(active(c), "7");
  const input = c.querySelector("input.ya-classeur-saisie");
  input.value = "77";
  const avant = surChangement.mock.calls.length;
  appuyer(c, "colonne", 3);
  expect(c.querySelector("input.ya-classeur-saisie")).toBeNull();
  expect(m.getCellContent(0, 4, 2)).toBe("77");
  expect(surChangement).toHaveBeenCalledTimes(avant + 1);
  relacher(c, 0);
  // A2:B3 copiée (tirets), puis la colonne A glissée : le contour reste sur A2:B3.
  cell(c, 2, 1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  touche(active(c), "ArrowDown", { shiftKey: true });
  touche(active(c), "ArrowRight", { shiftKey: true });
  const clip = { texte: "", setData(_, t) { this.texte = t; }, getData: () => "" };
  const copie = new Event("copy", { bubbles: true, cancelable: true });
  copie.clipboardData = clip;
  document.activeElement.dispatchEvent(copie);
  expect(copieContour().range).toEqual([2, 1, 3, 2]);
  glisser(c, "colonne", 1, 35);
  const tirets = c.querySelectorAll(".ya-classeur-contour-copie");
  expect(tirets).toHaveLength(1);
  expect(parseFloat(tirets[0].style.width)).toBe(m.getColumnWidth(0, 1) + m.getColumnWidth(0, 2));
  expect(parseFloat(tirets[0].style.left)).toBe(gauche(c, 2, 1));
  // L'ordre de Tab ne change pas : mêmes arrêts avant et après un glisser.
  const arrets = () => [...c.querySelectorAll("[tabindex='0']")].map((e) => e.className + e.textContent);
  const ordre = arrets();
  glisser(c, "ligne", 2, 0, 12);
  expect(arrets()).toEqual(ordre);
});

// Double-clic sur une séparation : appui et relâcher sans bouger, puis `dblclick`.
const doubleClic = (c, axe, indice) => {
  appuyer(c, axe, indice);
  relacher(c, 0);
  prise(c, axe, indice).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
};
const style = (m, ligne, colonne, chemin, valeur) => m.updateRangeStyle({ sheet: 0, row: ligne, column: colonne, width: 1, height: 1 }, chemin, valeur);

test("REQ269_AC3_double_clic_ajuste_la_largeur_au_texte_en_un_seul_pas", () => {
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  const defaut = m.getColumnWidth(0, 16384);
  const texte = "Un texte bien plus long que la colonne";
  m.setUserInput(0, 1, 1, texte);
  // Une cellule non vide hors de la zone visible, la plus longue, compte aussi.
  m.setUserInput(0, 5000, 1, `${texte} et encore plus long`);
  const avant = m.getColumnWidth(0, 1);
  doubleClic(c, "colonne", 1);
  const largeur = m.getColumnWidth(0, 1);
  const attendu = [...`${texte} et encore plus long`].length * (11 * 4 / 3) * 0.55; // estimation sans canvas, police du fichier
  expect(largeur).toBeGreaterThan(avant);
  expect(largeur).toBeGreaterThanOrEqual(attendu + 2 * MARGE);
  expect(largeur).toBeLessThanOrEqual(attendu + 20);
  expect(surChangement).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(active(c));
  expect(gauche(c, 1, 2)).toBe(gauche(c, 1, 1) + largeur);
  // Un nombre qui montrait « ### » : le texte entier.
  m.setColumnsWidth(0, 2, 2, 40);
  m.setUserInput(0, 2, 2, "123456789");
  c.querySelector('[role="grid"]').dispatchEvent(new Event("scroll"));
  doubleClic(c, "colonne", 2);
  expect(m.getColumnWidth(0, 2)).toBeGreaterThan(40);
  expect(cell(c, 2, 2).textContent).toBe("123456789");
  // Colonne vide de 200 px : la largeur par défaut.
  m.setColumnsWidth(0, 4, 4, 200);
  doubleClic(c, "colonne", 4);
  expect(m.getColumnWidth(0, 4)).toBe(defaut);
  // Déjà ajustée : rien ne change, pas de point.
  const appels = surChangement.mock.calls.length;
  doubleClic(c, "colonne", 4);
  expect(surChangement).toHaveBeenCalledTimes(appels);
  // Un seul Ctrl+Z défait un double-clic.
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getColumnWidth(0, 4)).toBe(200);
  expect(m.getColumnWidth(0, 2)).toBeGreaterThan(40);
});

test("REQ269_AC3_fusion_sur_plusieurs_colonnes_ignoree", () => {
  const m = ouvrir();
  const c = monter(m);
  m.setUserInput(0, 5, 5, "Un texte très très long dans une fusion");
  m.mergeCells({ sheet: 0, row: 5, column: 5, width: 2, height: 1 });
  m.setColumnsWidth(0, 5, 5, 200);
  doubleClic(c, "colonne", 5);
  expect(m.getColumnWidth(0, 5)).toBe(m.getColumnWidth(0, 16384));
});

test("REQ269_AC4_double_clic_ajuste_la_hauteur_au_contenu", () => {
  const m = ouvrir();
  const surChangement = vi.fn();
  const c = monter(m, "calc.xlsx", surChangement);
  const defaut = m.getRowHeight(0, 1048576);
  // Taille 24 : plus haute que la ligne 3, et le texte (24 pt = 32 px × 1,25) tient.
  style(m, 2, 1, "font.size", "24");
  doubleClic(c, "ligne", 2);
  expect(m.getRowHeight(0, 2)).toBeGreaterThan(m.getRowHeight(0, 3));
  expect(m.getRowHeight(0, 2)).toBeGreaterThanOrEqual(32 * 1.25);
  expect(surChangement).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(active(c));
  expect(haut(c, 3)).toBe(haut(c, 2) + m.getRowHeight(0, 2));
  // Renvoi à la ligne : un texte sur trois lignes dans une colonne étroite.
  m.setColumnsWidth(0, 3, 3, 100);
  m.setUserInput(0, 3, 3, "aaaaaaaaaa bbbbbbbbbb cccccccccc");
  style(m, 3, 3, "alignment.wrap_text", "true");
  m.setRowsHeight(0, 3, 3, 25);
  doubleClic(c, "ligne", 3);
  const police = 11 * 4 / 3;
  expect(m.getRowHeight(0, 3)).toBeGreaterThanOrEqual(3 * police * 1.25);
  expect(m.getRowHeight(0, 3)).toBeLessThan(4 * police * 1.25);
  // Ligne vide de 60 px : la hauteur par défaut.
  m.setRowsHeight(0, 9, 9, 60);
  doubleClic(c, "ligne", 9);
  expect(m.getRowHeight(0, 9)).toBe(defaut);
  // Un seul Ctrl+Z par double-clic.
  touche(document.activeElement, "z", { ctrlKey: true });
  expect(m.getRowHeight(0, 9)).toBe(60);
  expect(m.getRowHeight(0, 3)).toBeGreaterThan(25);
});
