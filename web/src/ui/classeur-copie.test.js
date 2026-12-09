import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { classeur } from "./classeur.js";
import { copieContour, copieCourante, effacerContour } from "./classeur-copie.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));

const ouvrir = (fichier) => Model.fromXlsx(new Uint8Array(readFileSync(`tests/classeurs/${fichier}`)), fichier, "en", "UTC", "en");
const monter = (modele, surChangement = () => {}, nom = "calc.xlsx", etat = {}) => {
  const c = classeur({ nom, modele, etat, surChangement });
  document.body.append(c);
  return c;
};
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const active = (c) => c.querySelector(".ya-classeur-active");
const saisie = (c) => c.querySelector("input.ya-classeur-saisie");
const barre = (c) => c.querySelector(".ya-classeur-barre input");
const reference = (c) => c.querySelector(".ya-classeur-reference").textContent;
const annonce = (c) => c.querySelector('[role="status"]').textContent;
const contours = (c) => [...c.querySelectorAll(".ya-classeur-contour-copie")];
const touche = (cible, key, extra = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  cible.dispatchEvent(e);
  return e;
};
const clic = (c, ligne, colonne) => cell(c, ligne, colonne).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
// Le presse-papiers du système : un faux `clipboardData`, partagé par les événements d'un test.
const evenement = (type, cible, clip) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.clipboardData = clip;
  cible.dispatchEvent(e);
  return e;
};
// Ctrl+C / Ctrl+V comme le navigateur : keydown (non intercepté) puis événement `copy` ou `paste` sur l'élément ayant le focus.
const copier = (c, clip) => {
  expect(touche(document.activeElement, "c", { ctrlKey: true }).defaultPrevented).toBe(false);
  return evenement("copy", document.activeElement, clip);
};
const coller = (c, clip) => {
  expect(touche(document.activeElement, "v", { ctrlKey: true }).defaultPrevented).toBe(false);
  return evenement("paste", document.activeElement, clip);
};
const faux = (texte = "") => ({ texte, setData(_, t) { this.texte = t; }, getData(type) { return type === "text/plain" ? this.texte : ""; } });
const aller = (c, ligne, colonne) => {
  clic(c, ligne, colonne);
  expect(document.activeElement).toBe(cell(c, ligne, colonne));
};
const choisir = (c, ligne, colonne, ligne2, colonne2) => {
  aller(c, ligne, colonne);
  for (let i = ligne; i < ligne2; i++) touche(active(c), "ArrowDown", { shiftKey: true });
  for (let i = colonne; i < colonne2; i++) touche(active(c), "ArrowRight", { shiftKey: true });
};
const nouvelle = () => {
  document.body.replaceChildren();
  effacerContour();
};

test("REQ268_AC1_formules_decalees_un_seul_pas_d_annulation_et_references_fixes", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.setUserInput(0, 1, 4, "=$B$2+B$2+$B2+B2");
  const surChangement = vi.fn();
  const c = monter(m, surChangement);
  const clip = faux();
  aller(c, 4, 2);
  copier(c, clip);
  aller(c, 4, 3);
  expect(surChangement).not.toHaveBeenCalled();
  const e = coller(c, clip);
  expect(e.defaultPrevented).toBe(true);
  expect(reference(c)).toBe("C4");
  expect(barre(c).value).toBe("=SUM(C2:C3)");
  expect(cell(c, 4, 3).textContent).toBe("0");
  expect(surChangement).toHaveBeenCalledTimes(1);
  touche(active(c), "z", { ctrlKey: true });
  expect(m.getCellContent(0, 4, 3)).toBe("");
  expect(cell(c, 4, 3).textContent).toBe("");
  touche(active(c), "y", { ctrlKey: true });
  expect(m.getCellContent(0, 4, 3)).toBe("=SUM(C2:C3)");
  expect(barre(c).value).toBe("=SUM(C2:C3)");
  aller(c, 1, 4);
  copier(c, clip);
  aller(c, 3, 6);
  coller(c, clip);
  expect(barre(c).value).toBe("=$B$2+D$2+$B4+D4");
});

test("REQ268_AC2_plage_avec_styles_autre_feuille_et_autre_fichier", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 1, width: 1, height: 1 }, "font.b", "true");
  const c = monter(m);
  const clip = faux();
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  aller(c, 2, 5);
  coller(c, clip);
  expect([[2, 5], [2, 6], [3, 5], [3, 6]].map(([l, col]) => cell(c, l, col).textContent)).toEqual(["Pomme", "2", "Poire", "3"]);
  expect(cell(c, 2, 5).style.fontWeight).toBe("bold");
  expect(cell(c, 3, 5).style.fontWeight).not.toBe("bold");
  expect(reference(c)).toBe("E2:F3");
  // Autre feuille : la formule se calcule sur « Notes ».
  m.setUserInput(1, 2, 2, "10");
  m.setUserInput(1, 3, 2, "5");
  aller(c, 4, 2);
  copier(c, clip);
  c.choisirFeuille(1);
  aller(c, 4, 2);
  coller(c, clip);
  expect(m.getCellContent(1, 4, 2)).toBe("=SUM(B2:B3)");
  expect(cell(c, 4, 2).textContent).toBe("15");
  // Autre fichier, deux grilles dans la page.
  const ods = ouvrir("calc.xlsx");
  const c2 = monter(ods, () => {}, "calc.ods");
  aller(c2, 4, 3);
  coller(c2, clip);
  expect(ods.getCellContent(0, 4, 3)).toBe("=SUM(C2:C3)");
});

test("REQ268_AC3_texte_du_presse_papiers_valeurs_affichees_et_tabulations", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  const clip = faux("ancien");
  choisir(c, 2, 1, 4, 2);
  const e = copier(c, clip);
  expect(e.defaultPrevented).toBe(true);
  expect(clip.texte).toBe("Pomme\t2\nPoire\t3\n\t5");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 2, width: 1, height: 1 }, "num_fmt", '#,##0.00 "€"');
  c.rafraichir();
  aller(c, 2, 2);
  copier(c, clip);
  expect(clip.texte).toBe("2.00 €");
});

test("REQ268_AC4_texte_d_un_autre_tableur_saisi_comme_au_clavier_et_un_seul_pas", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.setUserInput(0, 1, 5, "");
  const surChangement = vi.fn();
  const c = monter(m, surChangement);
  const clip = faux("Nom\tPrix\r\nThé\t3.5\r\nCafé\t=F2*2\r\n");
  aller(c, 1, 5);
  coller(c, clip);
  expect([[1, 5], [1, 6], [2, 5], [2, 6], [3, 5], [3, 6]].map(([l, col]) => cell(c, l, col).textContent)).toEqual(["Nom", "Prix", "Thé", "3.5", "Café", "7"]);
  expect(cell(c, 2, 6).style.textAlign).toBe("right");
  expect(m.getCellContent(0, 3, 6)).toBe("=F2*2");
  expect(reference(c)).toBe("E1:F3");
  expect(active(c)).toBe(cell(c, 1, 5));
  touche(active(c), "z", { ctrlKey: true });
  for (let l = 1; l <= 3; l++) for (const col of [5, 6]) expect(m.getCellContent(0, l, col)).toBe("");
  expect(surChangement).toHaveBeenCalledTimes(2);
});

test("REQ268_AC5_texte_externe_apres_une_copie_et_ctrl_c_ctrl_v_dans_une_saisie", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  const c = monter(m);
  const clip = faux();
  aller(c, 4, 2);
  copier(c, clip);
  clip.texte = "42";
  aller(c, 4, 3);
  coller(c, clip);
  expect(m.getCellContent(0, 4, 3)).toBe("42");
  expect(cell(c, 4, 3).textContent).toBe("42");
  // Dans la saisie et dans « Contenu de la cellule » : le navigateur copie et colle du texte, la grille n'intercepte rien.
  aller(c, 2, 1);
  touche(active(c), "F2");
  clip.texte = "avant";
  expect(evenement("copy", saisie(c), clip).defaultPrevented).toBe(false);
  expect(clip.texte).toBe("avant");
  clip.texte = "42";
  expect(evenement("paste", saisie(c), clip).defaultPrevented).toBe(false);
  expect(evenement("paste", barre(c), clip).defaultPrevented).toBe(false);
  expect(evenement("copy", barre(c), clip).defaultPrevented).toBe(false);
  expect(m.getCellContent(0, 2, 1)).toBe("Pomme");
  expect(m.getCellContent(0, 2, 2)).toBe("2");
  expect(m.getCellContent(0, 4, 3)).toBe("42");
  expect(contours(c)).toHaveLength(1);
});

test("REQ268_AC6_contour_en_tirets_jusqu_a_echap_nouvelle_copie_ou_saisie_validee", () => {
  nouvelle();
  const c = monter(ouvrir("calc.xlsx"));
  const clip = faux();
  expect(contours(c)).toHaveLength(0);
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  expect(contours(c)).toHaveLength(1);
  const [contour] = contours(c);
  expect(contour.style.left).toBe(cell(c, 2, 1).style.left);
  expect(contour.style.width).toBe(`${parseFloat(cell(c, 2, 1).style.width) + parseFloat(cell(c, 2, 2).style.width)}px`);
  expect(contour.style.height).toBe(`${parseFloat(cell(c, 2, 1).style.height) + parseFloat(cell(c, 3, 1).style.height)}px`);
  expect(contour.getAttributeNames().filter((n) => n.startsWith("aria-"))).toEqual([]);
  expect(cell(c, 2, 1).getAttributeNames().some((n) => n.includes("copi"))).toBe(false);
  aller(c, 2, 5);
  coller(c, clip);
  expect(contours(c)).toHaveLength(1);
  expect(contours(c)[0].style.left).toBe(contour.style.left);
  touche(active(c), "Escape");
  expect(contours(c)).toHaveLength(0);
  // Une nouvelle copie le déplace.
  aller(c, 4, 2);
  copier(c, clip);
  expect(contours(c)).toHaveLength(1);
  aller(c, 1, 1);
  copier(c, clip);
  expect(contours(c)).toHaveLength(1);
  expect(contours(c)[0].style.left).toBe(cell(c, 1, 1).style.left);
  // Une saisie validée, dans une cellule ou dans « Contenu de la cellule », l'efface.
  touche(active(c), "x");
  touche(saisie(c), "Enter");
  expect(contours(c)).toHaveLength(0);
  copier(c, clip);
  expect(contours(c)).toHaveLength(1);
  const b = barre(c);
  b.value = "texte";
  b.dispatchEvent(new Event("input", { bubbles: true }));
  b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(contours(c)).toHaveLength(0);
});

test("REQ268_AC6_contour_efface_par_une_saisie_dans_un_autre_classeur_et_par_la_fermeture_de_l_onglet", () => {
  nouvelle();
  const c = monter(ouvrir("calc.xlsx"));
  const c2 = monter(ouvrir("calc.xlsx"), () => {}, "calc.ods");
  const clip = faux();
  aller(c, 2, 1);
  copier(c, clip);
  expect(contours(c)).toHaveLength(1);
  expect(contours(c2)).toHaveLength(0);
  aller(c2, 1, 1);
  touche(active(c2), "x");
  touche(saisie(c2), "Enter");
  expect(contours(c)).toHaveLength(0);
  aller(c, 2, 1);
  copier(c, clip);
  c.detruire();
  expect(copieContour()).toBeNull();
  expect(copieCourante()).not.toBeNull();
});

test("REQ268_AC7_annonces_plage_collee_contour_conserve_et_copie_encore_collable_apres_echap", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 1, width: 1, height: 1 }, "font.b", "true");
  const c = monter(m);
  const clip = faux();
  expect(c.querySelector('[role="status"]').closest('[role="grid"]')).toBeNull();
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  expect(annonce(c)).toBe("A2:B3 copiée.");
  aller(c, 4, 2);
  copier(c, clip);
  expect(annonce(c)).toBe("B4 copiée.");
  aller(c, 2, 1);
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  aller(c, 2, 5);
  coller(c, clip);
  expect(annonce(c)).toBe("Collé en E2:F3.");
  expect(reference(c)).toBe("E2:F3");
  expect(document.activeElement).toBe(cell(c, 2, 5));
  expect(active(c)).toBe(cell(c, 2, 5));
  expect([[2, 5], [2, 6], [3, 5], [3, 6]].map(([l, col]) => cell(c, l, col).getAttribute("aria-selected"))).toEqual(["true", "true", "true", "true"]);
  expect(cell(c, 2, 7).getAttribute("aria-selected")).toBeNull();
  expect(barre(c).value).toBe("Pomme");
  expect(contours(c)).toHaveLength(1);
  aller(c, 6, 1);
  copier(c, clip);
  aller(c, 6, 3);
  coller(c, clip);
  expect(annonce(c)).toBe("Collé en C6.");
  // Le contour reste après un Échap qui abandonne une saisie ou ferme la barre de mise en forme.
  aller(c, 2, 1);
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  aller(c, 5, 1);
  touche(active(c), "F2");
  touche(saisie(c), "Escape");
  expect(contours(c)).toHaveLength(1);
  touche(c.querySelector('[aria-label="Mise en forme des cellules"]'), "Escape");
  expect(contours(c)).toHaveLength(1);
  // Un autre onglet de feuille : pas de contour ; retour : il est là.
  c.choisirFeuille(1);
  expect(contours(c)).toHaveLength(0);
  c.choisirFeuille(0);
  expect(contours(c)).toHaveLength(1);
  // Échap dans la grille : le contour part, la copie se colle encore, styles compris.
  touche(active(c), "Escape");
  expect(contours(c)).toHaveLength(0);
  aller(c, 1, 8);
  coller(c, clip);
  expect(cell(c, 1, 8).textContent).toBe("Pomme");
  expect(cell(c, 1, 8).style.fontWeight).toBe("bold");
});

test("REQ268_AC2_AC4_collage_coupe_a_la_derniere_colonne_et_a_la_derniere_ligne", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  const c = monter(m, () => {}, "calc.xlsx", { feuille: 0, active: { ligne: 2, colonne: 16384 } });
  const grille = c.querySelector('[role="grid"]');
  const clip = faux("a\tb\nc\td");
  evenement("paste", grille, clip);
  expect([m.getCellContent(0, 2, 16384), m.getCellContent(0, 3, 16384)]).toEqual(["a", "c"]);
  expect(reference(c)).toBe("XFD2:XFD3");
  // Copie de Yaide : même coupe.
  const copie = faux();
  const c2 = monter(ouvrir("calc.xlsx"));
  choisir(c2, 2, 1, 3, 2);
  copier(c2, copie);
  evenement("paste", grille, copie);
  expect([m.getCellContent(0, 2, 16384), m.getCellContent(0, 3, 16384)]).toEqual(["Pomme", "Poire"]);
  // Dernière ligne.
  const bas = monter(ouvrir("calc.xlsx"), () => {}, "calc.xlsx", { feuille: 0, active: { ligne: 1048576, colonne: 1 } });
  evenement("paste", bas.querySelector('[role="grid"]'), faux("x\ny\n"));
  expect(reference(bas)).toBe("A1048576");
  expect(bas.querySelector('[role="status"]').textContent).toBe("Collé en A1048576.");
});

const grisee = (c, l1, c1, l2, c2) => {
  const sel = [];
  for (let l = l1 - 1; l <= l2 + 1; l++) for (let col = c1 - 1; col <= c2 + 1; col++) if (cell(c, l, col)?.getAttribute("aria-selected") === "true") sel.push(`${l},${col}`);
  return sel;
};

test("REQ268_AC9_copie_repetee_sur_la_plage_formules_decalees_et_un_seul_pas", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.setUserInput(0, 1, 4, "=$B$2+B$2+$B2+B2");
  const c = monter(m);
  const clip = faux();
  aller(c, 4, 2);
  copier(c, clip);
  choisir(c, 4, 3, 4, 5);
  coller(c, clip);
  expect([3, 4, 5].map((col) => m.getCellContent(0, 4, col))).toEqual(["=SUM(C2:C3)", "=SUM(D2:D3)", "=SUM(E2:E3)"]);
  expect(reference(c)).toBe("C4:E4");
  expect(annonce(c)).toBe("Collé en C4:E4.");
  touche(active(c), "z", { ctrlKey: true });
  for (const col of [3, 4, 5]) expect(m.getCellContent(0, 4, col)).toBe("");
  aller(c, 1, 4);
  copier(c, clip);
  aller(c, 5, 6);
  touche(active(c), "ArrowUp", { shiftKey: true });
  touche(active(c), "ArrowUp", { shiftKey: true });
  coller(c, clip);
  expect(m.getCellContent(0, 3, 6)).toBe("=$B$2+D$2+$B4+D4");
  expect(m.getCellContent(0, 5, 6)).toBe("=$B$2+D$2+$B6+D6");
});

test("REQ268_AC10_zone_remplie_derniere_repetition_coupee_et_texte_externe_a_sa_taille", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 1, width: 1, height: 1 }, "font.b", "true");
  const c = monter(m);
  const clip = faux();
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  choisir(c, 2, 5, 6, 7);
  coller(c, clip);
  const val = (l, col) => cell(c, l, col).textContent;
  for (const l of [2, 4, 6]) expect([val(l, 5), val(l, 6), val(l, 7)]).toEqual(["Pomme", "2", "Pomme"]);
  for (const l of [3, 5]) expect([val(l, 5), val(l, 6), val(l, 7)]).toEqual(["Poire", "3", "Poire"]);
  expect(cell(c, 6, 7).style.fontWeight).toBe("bold");
  expect(cell(c, 2, 8).textContent).toBe("");
  expect(cell(c, 7, 5).textContent).toBe("");
  expect(reference(c)).toBe("E2:G6");
  // Plage d'une ligne : la zone prend la hauteur de la copie.
  choisir(c, 1, 8, 1, 11);
  coller(c, clip);
  expect([[1, 8], [1, 9], [1, 10], [1, 11], [2, 8], [2, 9], [2, 10], [2, 11]].map(([l, col]) => val(l, col))).toEqual(["Pomme", "2", "Pomme", "2", "Poire", "3", "Poire", "3"]);
  expect(reference(c)).toBe("H1:K2");
  // Texte d'un autre programme : sa taille, sans répétition.
  clip.texte = "x\ty";
  choisir(c, 2, 5, 6, 7);
  coller(c, clip);
  expect([m.getCellContent(0, 2, 5), m.getCellContent(0, 2, 6), m.getCellContent(0, 2, 7), m.getCellContent(0, 3, 5)]).toEqual(["x", "y", "Pomme", "Poire"]);
});

test("REQ268_AC11_annonces_cellule_active_focus_selection_et_contour_sur_la_copie", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  m.setUserInput(0, 1, 4, "=$B$2+B$2+$B2+B2");
  const c = monter(m);
  const clip = faux();
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  choisir(c, 1, 8, 1, 11);
  coller(c, clip);
  expect(annonce(c)).toBe("Collé en H1:K2.");
  expect(reference(c)).toBe("H1:K2");
  expect(document.activeElement).toBe(cell(c, 1, 8));
  expect(grisee(c, 1, 8, 2, 11)).toHaveLength(8);
  expect(cell(c, 1, 12).getAttribute("aria-selected")).toBeNull();
  expect(cell(c, 3, 8).getAttribute("aria-selected")).toBeNull();
  expect(contours(c)).toHaveLength(1);
  expect(contours(c)[0].style.left).toBe(cell(c, 2, 1).style.left);
  aller(c, 1, 4);
  copier(c, clip);
  aller(c, 5, 6);
  touche(active(c), "ArrowUp", { shiftKey: true });
  touche(active(c), "ArrowUp", { shiftKey: true });
  coller(c, clip);
  expect(document.activeElement).toBe(cell(c, 5, 6));
  expect(reference(c)).toBe("F3:F5");
  expect(annonce(c)).toBe("Collé en F3:F5.");
  // Texte externe : seule sa zone est choisie.
  clip.texte = "x\ty";
  choisir(c, 2, 5, 6, 7);
  coller(c, clip);
  expect(annonce(c)).toBe("Collé en E2:F2.");
  expect(reference(c)).toBe("E2:F2");
  expect(grisee(c, 2, 5, 2, 7)).toEqual(["2,5", "2,6"]);
});

test("REQ268_AC8_image_ou_vide_ne_change_rien_hors_de_la_grille_rien_et_aucune_commande", () => {
  nouvelle();
  const m = ouvrir("calc.xlsx");
  const surChangement = vi.fn();
  const c = monter(m, surChangement);
  const clip = faux();
  choisir(c, 2, 1, 3, 2);
  copier(c, clip);
  const avant = annonce(c);
  aller(c, 1, 8);
  const peutAnnuler = m.canUndo();
  clip.texte = ""; // une image : aucun `text/plain`
  const e = coller(c, clip);
  expect(e.defaultPrevented).toBe(true);
  expect(cell(c, 1, 8).textContent).toBe("");
  expect(m.getCellContent(0, 1, 8)).toBe("");
  expect(annonce(c)).toBe(avant);
  expect(m.canUndo()).toBe(peutAnnuler);
  expect(surChangement).not.toHaveBeenCalled();
  // Hors de la grille : « Ajouter une feuille » et un onglet de feuille.
  clip.texte = "zzz";
  const ajouter = c.querySelector('[aria-label="Ajouter une feuille"]');
  expect(ajouter).not.toBeNull();
  expect(evenement("paste", ajouter, clip).defaultPrevented).toBe(false);
  expect(evenement("paste", c.querySelector('[role="tab"]'), clip).defaultPrevented).toBe(false);
  expect(evenement("paste", c.querySelector(".ya-classeur-outils"), clip).defaultPrevented).toBe(false);
  expect(m.getCellContent(0, 1, 8)).toBe("");
  // Aucune commande « Copier » ou « Coller » dans la barre ni dans le menu d'une cellule.
  const noms = [...c.querySelectorAll("button, [role='menuitem'], [aria-label]")].map((b) => `${b.getAttribute("aria-label") ?? ""} ${b.textContent}`);
  expect(noms.filter((n) => /Copier|Coller/.test(n))).toEqual([]);
  cell(c, 1, 8).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(document.body.textContent).not.toMatch(/Copier|Coller/);
  // Couleurs forcées : un `outline` en tirets de 2 px.
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  const forcees = /@media \(forced-colors: active\) \{ \.ya-classeur-contour-copie \{([^}]*)\}/.exec(css)?.[1] ?? "";
  expect(forcees).toMatch(/outline: 2px dashed CanvasText/);
  expect(forcees).toMatch(/outline-offset: -2px/);
});
