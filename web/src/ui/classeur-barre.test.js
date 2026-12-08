import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";
import { noterPas } from "./classeur-historique.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));
afterEach(() => vi.useRealTimers());

const neuf = () => new Model("classeur", "en", "UTC", "en");
const monter = (modele, etat = {}) => {
  const surChangement = vi.fn();
  const c = classeur({ nom: "calc.xlsx", modele, etat, surChangement });
  document.body.replaceChildren(c);
  return Object.assign(c, { surChangement });
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const barre = (c) => c.querySelector('[role="toolbar"]');
const bt = (c, nom) => barre(c).querySelector(`button[aria-label="${nom}"]`);
const liste = (c, nom) => {
  const label = [...barre(c).querySelectorAll("label")].find((l) => l.textContent === nom);
  return barre(c).querySelector(`#${label.htmlFor}`);
};
const controles = (c) => [...barre(c).querySelectorAll("button, select")];
const nomDe = (el) => el.getAttribute("aria-label") ?? barre(el.closest(".ya-classeur")).querySelector(`label[for="${el.id}"]`).textContent;
const touche = (el, key, options = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  el.dispatchEvent(ev);
  return ev;
};
const choisir = (select, valeur) => {
  select.value = valeur;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};
const A2 = { feuille: 0, active: { ligne: 2, colonne: 1 } };

test("REQ264_AC5_ctrl_b_i_u_basculent_le_style_et_aria_pressed_puis_ctrl_z_rend_l_avant", () => {
  const m = neuf();
  m.setUserInput(0, 2, 1, "Pomme");
  const c = monter(m, structuredClone(A2));
  const a2 = () => cell(c, 2, 1);
  for (const [nom, key, propriete, valeur] of [["Gras", "b", "fontWeight", "bold"], ["Italique", "i", "fontStyle", "italic"], ["Souligné", "u", "textDecoration", "underline"]]) {
    expect(bt(c, nom).getAttribute("aria-pressed")).toBe("false");
    expect(touche(a2(), key, { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(a2().style[propriete]).toBe(valeur);
    expect(bt(c, nom).getAttribute("aria-pressed")).toBe("true");
    touche(a2(), key, { ctrlKey: true });
    expect(a2().style[propriete]).not.toBe(valeur);
    expect(bt(c, nom).getAttribute("aria-pressed")).toBe("false");
  }
  expect(c.surChangement).toHaveBeenCalledTimes(6);
  // Un seul Ctrl+Z défait un Ctrl+B ; un fond changé (par le moteur, comme le fera la palette) se défait de même.
  touche(a2(), "b", { ctrlKey: true });
  m.updateRangeStyle({ sheet: 0, row: 2, column: 1, width: 1, height: 1 }, "fill.color", "#FF0000");
  noterPas(m);
  m.updateRangeStyle({ sheet: 0, row: 2, column: 1, width: 1, height: 1 }, "fill.color", "#FFFF00");
  noterPas(m);
  c.rafraichir();
  touche(a2(), "z", { ctrlKey: true });
  expect(a2().style.backgroundColor).toBe("rgb(255, 0, 0)");
  touche(a2(), "z", { ctrlKey: true });
  touche(a2(), "z", { ctrlKey: true });
  expect(a2().style.fontWeight).not.toBe("bold");
  expect(bt(c, "Gras").getAttribute("aria-pressed")).toBe("false");
});

test("REQ264_AC5_un_choix_sur_une_plage_est_un_seul_pas_d_annulation", () => {
  const m = neuf();
  const c = monter(m, { feuille: 0, active: { ligne: 1, colonne: 1 }, plage: { ligne1: 1, colonne1: 1, ligne2: 2, colonne2: 2 } });
  bt(c, "Gras").click();
  expect([cell(c, 1, 1), cell(c, 2, 2)].map((e) => e.style.fontWeight)).toEqual(["bold", "bold"]);
  touche(cell(c, 1, 1), "z", { ctrlKey: true });
  expect([cell(c, 1, 1), cell(c, 2, 2)].map((e) => e.style.fontWeight)).not.toContain("bold");
});

test("REQ264_AC7_barre_d_outils_noms_accessibles_et_aria_pressed_des_bascules", () => {
  const c = monter(neuf());
  expect(barre(c).getAttribute("aria-label")).toBe("Mise en forme des cellules");
  const boutons = [...barre(c).querySelectorAll("button")];
  expect(boutons).toHaveLength(16);
  for (const b of boutons) expect(b.getAttribute("aria-label"), b.outerHTML).toBeTruthy();
  const pressables = boutons.filter((b) => b.hasAttribute("aria-pressed")).map((b) => b.getAttribute("aria-label"));
  expect(pressables).toEqual(["Gras", "Italique", "Souligné", "Barré", "À gauche", "Au centre", "À droite", "Justifié", "En haut", "Au milieu", "En bas", "Renvoyer à la ligne", "Fusionner"]);
  for (const select of barre(c).querySelectorAll("select")) expect(nomDe(select)).toBeTruthy();
});

test("REQ264_AC8_ordre_des_controles_etat_de_A2_info_bulle_et_clavier_de_la_barre", () => {
  vi.useFakeTimers();
  const m = neuf();
  m.setUserInput(0, 2, 1, "Pomme");
  const c = monter(m, structuredClone(A2));
  expect(controles(c).map(nomDe)).toEqual([
    "Police", "Taille de la police", "Gras", "Italique", "Souligné", "Barré", "Couleur du texte", "Couleur du fond", "Bordures", "À gauche", "Au centre", "À droite", "Justifié",
    "En haut", "Au milieu", "En bas", "Renvoyer à la ligne", "Fusionner", "Format des nombres",
  ]);
  const presses = Object.fromEntries([...barre(c).querySelectorAll("button[aria-pressed]")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]));
  expect(Object.entries(presses).filter(([, v]) => v === "true").map(([k]) => k)).toEqual(["En bas"]);
  expect(bt(c, "Fusionner").getAttribute("aria-disabled")).toBe("true");
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("Standard");
  expect([...liste(c, "Police").options].map((o) => o.textContent).slice(1)).toEqual(["Calibri", "Arial", "Times New Roman", "Courier New", "Verdana", "Georgia", "Liberation Sans"]);
  expect([...liste(c, "Taille de la police").options].map((o) => o.value)).toContain("72");
  expect([...liste(c, "Format des nombres").options].map((o) => o.textContent)).toEqual(["Standard", "Nombre", "Monétaire", "Pourcentage", "Date", "Heure", "Texte", "Autre format…"]);
  // Info-bulle de « Gras », avec sa touche.
  expect(bt(c, "Gras").getAttribute("aria-keyshortcuts")).toBe("Control+B");
  bt(c, "Gras").enveloppe.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect([...document.querySelectorAll('[role="tooltip"]')].find((t) => t.dataset.ouverte === "true").textContent).toBe("Gras (Ctrl+B)");
  // Un seul arrêt de Tab ; Droite passe au contrôle suivant, Fin va sur « Format des nombres ».
  const arrets = () => controles(c).filter((e) => e.tabIndex === 0).map(nomDe);
  expect(arrets()).toEqual(["Police"]);
  liste(c, "Police").focus();
  expect(touche(liste(c, "Police"), "ArrowRight").defaultPrevented).toBe(true);
  expect(nomDe(document.activeElement)).toBe("Taille de la police");
  touche(document.activeElement, "ArrowRight");
  expect(nomDe(document.activeElement)).toBe("Gras");
  expect(arrets()).toEqual(["Gras"]);
  touche(document.activeElement, "End");
  expect(nomDe(document.activeElement)).toBe("Format des nombres");
  touche(document.activeElement, "ArrowRight");
  expect(nomDe(document.activeElement)).toBe("Format des nombres");
  touche(document.activeElement, "Home");
  expect(nomDe(document.activeElement)).toBe("Police");
});

test("REQ264_AC8_etat_de_la_cellule_active_bascules_alignements_police_taille_et_format_hors_liste", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "x");
  const zone = { sheet: 0, row: 1, column: 1, width: 1, height: 1 };
  for (const [chemin, valeur] of [["font.b", "true"], ["font.strike", "true"], ["alignment.horizontal", "center"], ["alignment.vertical", "top"], ["alignment.wrap_text", "true"], ["font.size", "13"], ["num_fmt", "0.0%"]]) m.updateRangeStyle(zone, chemin, valeur);
  const c = monter(m);
  const presses = [...barre(c).querySelectorAll("button[aria-pressed=true]")].map((b) => b.getAttribute("aria-label"));
  expect(presses).toEqual(["Gras", "Barré", "Au centre", "En haut", "Renvoyer à la ligne"]);
  expect(liste(c, "Taille de la police").value).toBe("13");
  expect(liste(c, "Taille de la police").options[0].textContent).toBe("13");
  expect(liste(c, "Police").options[0].textContent).toBe("Inter");
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("0.0%");
});

test("REQ264_AC8_choix_de_la_barre_police_taille_alignements_renvoi_sur_la_plage", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "x");
  const c = monter(m, { feuille: 0, active: { ligne: 1, colonne: 1 }, plage: { ligne1: 1, colonne1: 1, ligne2: 1, colonne2: 2 } });
  choisir(liste(c, "Police"), "Arial");
  choisir(liste(c, "Taille de la police"), "20");
  bt(c, "Au centre").click();
  bt(c, "En haut").click();
  bt(c, "Renvoyer à la ligne").click();
  bt(c, "Barré").click();
  for (const col of [1, 2]) {
    const { style } = m.getCellStyle(0, 1, col);
    expect([style.font.name, style.font.sz, style.alignment.horizontal, style.alignment.vertical, style.alignment.wrap_text, style.font.strike]).toEqual(["Arial", 20, "center", "top", true, true]);
  }
  expect(cell(c, 1, 1).style.fontFamily).toContain("Arial");
  expect(bt(c, "Au centre").getAttribute("aria-pressed")).toBe("true");
  expect(liste(c, "Police").value).toBe("Arial");
  // Un bouton d'alignement pressé, cliqué de nouveau, revient à l'alignement standard.
  bt(c, "Au centre").click();
  expect(m.getCellStyle(0, 1, 1).style.alignment?.horizontal ?? "general").toBe("general");
  expect(bt(c, "Au centre").getAttribute("aria-pressed")).toBe("false");
  // Le choix de police est un seul pas d'annulation.
  const avant = c.surChangement.mock.calls.length;
  choisir(liste(c, "Police"), "Verdana");
  expect(c.surChangement).toHaveBeenCalledTimes(avant + 1);
  touche(cell(c, 1, 1), "z", { ctrlKey: true });
  expect(m.getCellStyle(0, 1, 2).style.font.name).toBe("Arial");
});

test("REQ264_AC11_clic_sans_perte_du_focus_alt_f10_sur_la_barre_et_echap_rend_la_cellule", () => {
  const m = neuf();
  m.setUserInput(0, 2, 1, "Pomme");
  const c = monter(m, structuredClone(A2));
  cell(c, 2, 1).focus();
  expect(document.activeElement).toBe(cell(c, 2, 1));
  const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
  bt(c, "Gras").dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  bt(c, "Gras").click();
  expect(document.activeElement).toBe(cell(c, 2, 1));
  expect(cell(c, 2, 1).style.fontWeight).toBe("bold");
  // Alt+F10 : le dernier contrôle qui a eu le focus, « Police » au départ.
  expect(touche(cell(c, 2, 1), "F10", { altKey: true }).defaultPrevented).toBe(true);
  expect(nomDe(document.activeElement)).toBe("Police");
  touche(document.activeElement, "Escape");
  expect(document.activeElement).toBe(cell(c, 2, 1));
  bt(c, "Italique").focus();
  cell(c, 2, 1).focus();
  touche(cell(c, 2, 1), "F10", { altKey: true });
  expect(nomDe(document.activeElement)).toBe("Italique");
  // Au clavier, le focus reste dans la barre ; après un choix à la souris dans une liste, il retourne à la grille.
  touche(document.activeElement, "Escape");
  liste(c, "Taille de la police").focus();
  choisir(liste(c, "Taille de la police"), "14");
  expect(nomDe(document.activeElement)).toBe("Taille de la police");
  liste(c, "Taille de la police").dispatchEvent(new Event("pointerdown", { bubbles: true }));
  choisir(liste(c, "Taille de la police"), "16");
  expect(document.activeElement).toBe(cell(c, 2, 1));
});

test("REQ264_AC2_formats_monetaire_pourcentage_et_date_la_barre_de_formule_garde_la_valeur", () => {
  const m = neuf();
  m.setUserInput(0, 2, 2, "2");
  m.setUserInput(0, 3, 2, "0.5");
  m.setUserInput(0, 4, 2, "46024");
  m.setColumnsWidth(0, 2, 2, 120); // la date entière tient : pas de « ### » dans le texte estimé de jsdom
  const c = monter(m, { feuille: 0, active: { ligne: 2, colonne: 2 } });
  const contenu = () => c.querySelector(".ya-classeur-barre input").value;
  choisir(liste(c, "Format des nombres"), '#,##0.00 "€"');
  expect(cell(c, 2, 2).textContent).toBe("2.00 €");
  expect(contenu()).toBe("2");
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("Monétaire");
  // « 0.0% » est un code hors de la liste : la liste le montre tel quel.
  m.updateRangeStyle({ sheet: 0, row: 3, column: 2, width: 1, height: 1 }, "num_fmt", "0.0%");
  c.rafraichir();
  expect(cell(c, 3, 2).textContent).toBe("50.0%");
  touche(cell(c, 2, 2), "ArrowDown");
  expect(contenu()).toBe("0.5");
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("0.0%");
  touche(cell(c, 3, 2), "ArrowDown");
  choisir(liste(c, "Format des nombres"), "dd/mm/yyyy");
  expect(cell(c, 4, 2).textContent).toBe("02/01/2026");
  // Le moteur donne le contenu d'une cellule au format date sous forme de date (celle que la saisie relit) ; la valeur reste 46024.
  expect(contenu()).toBe("02/01/2026");
  expect(m.getCellStyle(0, 4, 2).style.num_fmt).toBe("dd/mm/yyyy");
  expect(m.getFormattedCellValue(0, 4, 2)).toBe("02/01/2026");
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("Date");
  // « Autre format… » ouvre « Code du format » ; Échap : rien ne change, la liste reprend le format de la cellule.
  choisir(liste(c, "Format des nombres"), "Autre format…");
  expect(document.querySelector(".ya-classeur-autre-format")).not.toBeNull();
  touche(document.activeElement, "Escape");
  expect(document.querySelector(".ya-classeur-autre-format")).toBeNull();
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("Date");
  // Un clic dehors le ferme aussi, sans rien changer, et le focus va à la grille.
  choisir(liste(c, "Format des nombres"), "Autre format…");
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(document.querySelector(".ya-classeur-autre-format")).toBeNull();
  expect(document.activeElement).toBe(cell(c, 4, 2));
  expect(liste(c, "Format des nombres").selectedOptions[0].textContent).toBe("Date");
  expect(cell(c, 4, 2).textContent).toBe("02/01/2026");
});

test("REQ264_AC3_fusionner_a6_c6_garde_la_valeur_de_a6_puis_defusionne", () => {
  const m = neuf();
  m.setUserInput(0, 6, 1, "Titre");
  const c = monter(m, { feuille: 0, active: { ligne: 6, colonne: 1 }, plage: { ligne1: 6, colonne1: 1, ligne2: 6, colonne2: 3 } });
  expect(bt(c, "Fusionner").getAttribute("aria-disabled")).toBeNull();
  expect(bt(c, "Fusionner").getAttribute("aria-pressed")).toBe("false");
  bt(c, "Fusionner").click();
  expect(m.getMergedCells(0)).toEqual([{ row: 6, column: 1, width: 3, height: 1 }]);
  expect(cell(c, 6, 1).getAttribute("aria-colspan")).toBe("3");
  expect(cell(c, 6, 2)).toBeNull();
  expect(cell(c, 6, 1).textContent).toBe("Titre");
  expect(bt(c, "Fusionner").getAttribute("aria-pressed")).toBe("true");
  expect(c.surChangement).toHaveBeenCalledTimes(1);
  // Le fichier relu garde la fusion.
  const relu = Model.fromXlsx(m.toXlsx(), "relu", "en", "UTC", "en");
  expect(relu.getMergedCells(0)).toEqual([{ row: 6, column: 1, width: 3, height: 1 }]);
  // Sur la cellule fusionnée : trois cellules de nouveau, un seul Ctrl+Z refait la fusion.
  bt(c, "Fusionner").click();
  expect(m.getMergedCells(0)).toEqual([]);
  expect(cell(c, 6, 3)).not.toBeNull();
  expect(cell(c, 6, 1).textContent).toBe("Titre");
  expect(bt(c, "Fusionner").getAttribute("aria-pressed")).toBe("false");
  touche(cell(c, 6, 1), "z", { ctrlKey: true });
  expect(m.getMergedCells(0)).toHaveLength(1);
  touche(cell(c, 6, 1), "z", { ctrlKey: true });
  expect(m.getMergedCells(0)).toEqual([]);
});
