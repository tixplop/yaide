import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, expect, test } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { rapports } from "./aide-contraste.js";
import { classeur } from "./classeur.js";
import { nomColonne } from "./classeur-grille.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));

const ouvrir = (fichier) => Model.fromXlsx(new Uint8Array(readFileSync(`tests/classeurs/${fichier}`)), fichier, "en", "UTC", "en");
const neuf = () => new Model("classeur", "en", "UTC", "en");
const monter = (modele, etat) => {
  const c = classeur({ nom: "calc.xlsx", modele, etat });
  document.body.replaceChildren(c);
  return c;
};
// Cellule « B3 » de la grille : `ligne` 3, `colonne` 2.
const cell = (c, ligne, colonne) => c.querySelector(`[role="row"][aria-rowindex="${ligne + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);
const ligne = (c, l) => c.querySelector(`[role="row"][aria-rowindex="${l + 1}"]`);

test("REQ263_AC7_nombre_a_droite_texte_a_gauche_erreur_et_booleen_au_centre", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "12.5");
  m.setUserInput(0, 1, 2, "Texte");
  m.setUserInput(0, 1, 3, "=1/0");
  m.setUserInput(0, 1, 4, "=TRUE");
  m.evaluate();
  const c = monter(m);
  expect([1, 2, 3, 4].map((i) => cell(c, 1, i).style.textAlign)).toEqual(["right", "left", "center", "center"]);
  expect([1, 2, 3, 4].map((i) => cell(c, 1, i).textContent)).toEqual(["12.5", "Texte", "#DIV/0!", "TRUE"]);
});

test("REQ263_AC7_texte_long_deborde_sur_les_cellules_vides_et_est_coupe_sinon", () => {
  const m = neuf();
  const long = "Un texte bien plus long que sa cellule de départ";
  // Gauche : déborde à droite sur D2 et E2 vides ; la ligne 3 a une cellule voisine pleine : coupé.
  m.setUserInput(0, 2, 2, long);
  m.setUserInput(0, 3, 2, long);
  m.setUserInput(0, 3, 3, "x");
  // Droite : déborde à gauche ; centré : des deux côtés.
  m.setUserInput(0, 4, 5, long);
  m.updateRangeStyle({ sheet: 0, row: 4, column: 5, width: 1, height: 1 }, "alignment.horizontal", "right");
  m.setUserInput(0, 5, 5, long);
  m.updateRangeStyle({ sheet: 0, row: 5, column: 5, width: 1, height: 1 }, "alignment.horizontal", "center");
  const c = monter(m);
  const texte = (l, col) => cell(c, l, col).querySelector(".ya-classeur-texte").style;
  const debord = (s) => Number(/calc\(100% \+ (\d+)px\)/.exec(s.width)?.[1] ?? 0);
  expect(debord(texte(2, 2))).toBeGreaterThanOrEqual(180);
  expect(texte(2, 2).marginLeft).toBe("0px");
  expect(cell(c, 2, 2).style.overflow).toBe("visible");
  expect(texte(3, 2).width).toBe("");
  expect(cell(c, 3, 2).style.overflow).toBe("");
  expect(texte(4, 5).marginLeft).toMatch(/^-\d+px$/);
  expect(debord(texte(4, 5))).toBe(-parseInt(texte(4, 5).marginLeft));
  expect(parseInt(texte(5, 5).marginLeft)).toBeLessThan(0);
  expect(debord(texte(5, 5))).toBeGreaterThan(-parseInt(texte(5, 5).marginLeft));
});

test("REQ263_AC10_colonne_de_40_px_nombre_trop_large_en_dieses", () => {
  const m = neuf();
  m.setColumnsWidth(0, 2, 2, 40);
  m.setUserInput(0, 2, 2, "123456789");
  m.setUserInput(0, 2, 3, "123456789");
  const c = monter(m);
  expect(cell(c, 2, 2).style.width).toBe("40px");
  expect(cell(c, 2, 2).textContent).toBe("###");
  expect(cell(c, 2, 3).textContent).toBe("123456789");
  expect(m.getCellContent(0, 2, 2)).toBe("123456789");
});

test("REQ263_AC10_nombre_trop_large_avec_renvoi_a_la_ligne_affiche_aussi_des_dieses", () => {
  const m = neuf();
  m.setColumnsWidth(0, 2, 2, 40);
  m.setUserInput(0, 2, 2, "123456789");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 2, width: 1, height: 1 }, "alignment.wrap_text", "true");
  expect(cell(monter(m), 2, 2).textContent).toBe("###");
});

test("REQ264_AC4_styles_xlsx_police_fond_de_theme_diagonale_renvoi_dimensions", () => {
  const m = ouvrir("styles.xlsx");
  const c = monter(m);
  const a1 = cell(c, 1, 1).style;
  expect(a1.fontFamily).toBe('"Arial", "Liberation Sans", sans-serif');
  expect(a1.fontSize).toBe("18.67px");
  expect(a1.fontStyle).toBe("italic");
  expect(a1.textDecoration).toBe("underline line-through");
  expect(cell(c, 1, 2).style.backgroundColor).toBe("rgb(143, 171, 220)");
  const traits = [...cell(c, 1, 3).querySelectorAll("svg.ya-classeur-diagonale line")];
  expect(traits.map((t) => [t.getAttribute("stroke"), t.getAttribute("stroke-dasharray"), t.getAttribute("y1"), t.getAttribute("y2")])).toEqual([["#FF0000", "6 4", "0", "100"], ["#FF0000", "6 4", "100", "0"]]);
  const a2 = cell(c, 2, 1);
  expect(a2.style.whiteSpace).toBe("normal");
  expect(a2.style.justifyContent).toBe("flex-start");
  expect(a2.style.width).toBe("270px");
  expect(ligne(c, 2).style.height).toBe("62.5px");
  expect(a2.style.height).toBe("62.5px");
  expect(a2.style.fontFamily).toBe('"Calibri", "Carlito", sans-serif');
});

test("REQ264_AC6_conditionnel_xlsx_fond_rouge_suit_le_modele_et_survit_a_l_enregistrement", () => {
  const m = ouvrir("conditionnel.xlsx");
  const c = monter(m);
  expect(cell(c, 3, 2).style.backgroundColor).toBe("rgb(255, 0, 0)");
  expect(cell(c, 2, 2).style.backgroundColor).toBe("var(--classeur-papier)");
  m.setUserInput(0, 2, 2, "11");
  m.evaluate();
  c.rafraichir();
  expect(cell(c, 2, 2).style.backgroundColor).toBe("rgb(255, 0, 0)");
  const relu = Model.fromXlsx(m.toXlsx(), "relu", "en", "UTC", "en");
  expect(relu.getConditionalFormattingList(0)).toMatchObject([{ range: "B2:B3", cf_rule: { type: "CellIs", operator: "GreaterThan", formula: "10" } }]);
});

test("REQ262_AC9_grille_en_theme_clair_fond_papier_et_texte_encre", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "a");
  const c = monter(m);
  const grille = c.querySelector('[role="grid"]');
  expect(grille.dataset.theme).toBe("light");
  expect(grille.getAttribute("aria-label")).toBe("Feuille Sheet1 de calc.xlsx");
  expect(cell(c, 1, 1).style.backgroundColor).toBe("var(--classeur-papier)");
  expect(cell(c, 1, 1).style.color).toBe("var(--classeur-encre)");
  const jetons = readFileSync("web/src/ui/tokens.css", "utf8");
  expect(jetons.match(/--classeur-papier: var\(--apercu-page\);/g)).toHaveLength(2);
  expect(jetons.match(/--classeur-quadrillage: #d4d4d4;/g)).toHaveLength(2);
  expect(jetons.match(/--classeur-encre: #000000;/g)).toHaveLength(2);
});

test("REQ262_AC9_contrastes_des_tokens_classeur", () => {
  const [encre, accent, entete, filet, quadrillage] = rapports([["classeur-encre", "apercu-page"], ["accent-fg", "apercu-page"], ["ink-muted", "bg-100"], ["line-strong", "bg-100"], ["classeur-quadrillage", "apercu-page"]]);
  // La grille est toujours en thème clair : seule la colonne claire compte.
  expect(encre.clair).toBeGreaterThanOrEqual(4.5);
  expect(encre.clair).toBeCloseTo(21, 1);
  expect(accent.clair).toBeGreaterThanOrEqual(3);
  expect(entete.clair).toBeGreaterThanOrEqual(4.5);
  expect(filet.clair).toBeGreaterThanOrEqual(3);
  expect(quadrillage.clair).toBeCloseTo(1.48, 2);
});

test("REQ262_grille_virtualisee_en_tetes_collants_roles_et_derniere_cellule", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "a");
  m.setColumnsHidden(0, 2, 2, true);
  m.setRowsHeight(0, 2, 2, 0);
  const c = monter(m);
  const g = c.querySelector('[role="grid"]');
  expect(g.getAttribute("aria-rowcount")).toBe("1048577");
  expect(g.querySelectorAll('[role="gridcell"]').length).toBeLessThan(2000);
  const colonnes = [...g.querySelectorAll('[role="columnheader"]')].map((e) => e.textContent);
  expect(colonnes.slice(0, 3)).toEqual(["A", "C", "D"]);
  const lignes = [...g.querySelectorAll('[role="rowheader"]')].map((e) => e.textContent);
  expect(lignes.slice(0, 3)).toEqual(["1", "3", "4"]);
  expect(cell(c, 1, 1).tabIndex).toBe(0);
  expect(cell(c, 1, 3).tabIndex).toBe(-1);
  expect(cell(c, 1, 3).getAttribute("aria-colindex")).toBe("4");
  g.scrollTop = 1e12;
  g.dispatchEvent(new Event("scroll"));
  expect(ligne(c, 1048576)).not.toBeNull();
  expect(nomColonne(16384)).toBe("XFD");
  g.scrollLeft = 1e12;
  g.dispatchEvent(new Event("scroll"));
  expect([...g.querySelectorAll('[role="columnheader"]')].at(-1).textContent).toBe("XFD");
});

test("REQ262_grille_cellule_fusionnee_et_cellule_active_et_plage", () => {
  const m = neuf();
  m.setUserInput(0, 2, 1, "Fusion");
  m.mergeCells({ sheet: 0, row: 2, column: 1, width: 3, height: 2 });
  const etat = { feuille: 0, active: { ligne: 2, colonne: 1 }, plage: { ligne1: 2, colonne1: 1, ligne2: 4, colonne2: 3 } };
  const c = monter(m, etat);
  const f = cell(c, 2, 1);
  expect(f.style.width).toBe("270px");
  expect(f.style.height).toBe("50px");
  expect(f.getAttribute("aria-colspan")).toBe("3");
  expect(cell(c, 2, 2)).toBeNull();
  expect(cell(c, 3, 1)).toBeNull();
  expect(f.tabIndex).toBe(0);
  expect(f.getAttribute("aria-selected")).toBe("true");
  expect(cell(c, 4, 4)?.getAttribute("aria-selected")).toBeNull();
});

test("REQ262_classeur_illisible_dit_le_message_sans_grille", () => {
  const c = monter(null);
  expect(c.querySelector('[role="status"]').textContent).toBe("calc.xlsx n'est pas un classeur lisible.");
  expect(c.querySelector('[role="grid"]')).toBeNull();
});
