import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, expect, test } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { lireBalise } from "../classeur-balise.js";
import { dessinerClasseur } from "./classeur-image.js";

const XHTML = "http://www.w3.org/1999/xhtml";
beforeAll(() => {
  initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const style = document.createElement("style");
  style.textContent = ["tokens.css", "composants.css"].map((f) => readFileSync(`web/src/ui/${f}`, "utf8")).join("\n");
  document.head.append(style);
});

const neuf = () => new Model("classeur", "en", "UTC", "en");
const dessiner = (m, texte = "calc.xlsx") => dessinerClasseur(m, lireBalise(texte));
const racine = (d) => new DOMParser().parseFromString(d.svg, "image/svg+xml").documentElement;
const cellules = (r) => [...r.getElementsByTagNameNS(XHTML, "div")].slice(1);
const dans = (r, texte) => cellules(r).find((e) => e.textContent === texte);
const style = (e, p) => e.style.getPropertyValue(p);

test("REQ266_AC4_gras_fond_jaune_format_fusion_et_colonne_large_sur_fond_blanc", () => {
  const m = neuf();
  ["Produit", "Prix", "Qté"].forEach((v, i) => m.setUserInput(0, 1, i + 1, v));
  m.setUserInput(0, 2, 1, "Pomme");
  m.setUserInput(0, 2, 2, "2");
  m.setUserInput(0, 6, 1, "Total");
  m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 2, height: 1 }, "font.b", "true");
  m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 2, height: 1 }, "fill.bg_color", "#FFFF00");
  m.updateRangeStyle({ sheet: 0, row: 2, column: 2, width: 1, height: 1 }, "num_fmt", '#,##0.00 "€"');
  m.mergeCells({ sheet: 0, row: 6, column: 1, width: 3, height: 1 });
  m.setColumnsWidth(0, 1, 1, 210);
  m.evaluate();
  document.documentElement.dataset.theme = "dark";
  const d = dessiner(m, "calc.xlsx:Sheet1:A1:C6");
  delete document.documentElement.dataset.theme;
  const r = racine(d);
  const produit = dans(r, "Produit");
  expect(style(produit, "font-weight")).toBe("bold");
  expect(style(produit, "background-color")).toMatch(/^(#ffff00|rgb\(255, 255, 0\))$/i);
  expect(dans(r, "2.00 €")).toBeDefined();
  // Une seule cellule sur A6:C6 : la largeur des trois colonnes.
  expect(style(dans(r, "Total"), "width")).toBe(`${210 + m.getColumnWidth(0, 2) + m.getColumnWidth(0, 3)}px`);
  expect(cellules(r).filter((e) => style(e, "top") === style(dans(r, "Total"), "top"))).toHaveLength(1);
  expect(parseFloat(style(dans(r, "Produit"), "width"))).toBeGreaterThan(parseFloat(style(dans(r, "Prix"), "width")));
  expect(r.querySelector("rect").getAttribute("fill")).toBe("#ffffff");
  expect(document.body.children.length).toBe(0);
});

test("REQ266_AC7_texte_tel_quel_lien_sans_adresse_et_aucune_balise_active", () => {
  const m = neuf();
  m.setUserInput(0, 1, 1, "<script>alert(1)</script>");
  m.setUserInput(0, 2, 1, '<img src="https://exemple.org/x.png">');
  m.setUserInput(0, 3, 1, '=HYPERLINK("https://exemple.org","lien")');
  m.evaluate();
  const d = dessiner(m);
  const r = racine(d);
  expect(cellules(r).map((e) => e.textContent)).toEqual(["<script>alert(1)</script>", '<img src="https://exemple.org/x.png">', "lien"]);
  expect(r.querySelector("script, img, a, [href], [src]")).toBeNull();
  expect(r.getElementsByTagNameNS(XHTML, "script")).toHaveLength(0);
  expect(r.getElementsByTagNameNS(XHTML, "img")).toHaveLength(0);
  expect(d.svg).not.toMatch(/<script|<img|<a[ >]|href=|url\(/);
});

test("REQ266_AC10_taille_naturelle_du_dessin_et_meme_adresse_dans_les_deux_themes", () => {
  const m = neuf();
  for (let l = 1; l <= 4; l++) for (let c = 1; c <= 3; c++) m.setUserInput(0, l, c, `${l}${c}`);
  m.setColumnsWidth(0, 1, 1, 100);
  m.setColumnsWidth(0, 2, 3, 80);
  m.setRowsHeight(0, 1, 4, 20);
  m.evaluate();
  const clair = dessiner(m, "calc.xlsx:Sheet1:A1:C4");
  document.documentElement.dataset.theme = "dark";
  const sombre = dessiner(m, "calc.xlsx:Sheet1:A1:C4");
  delete document.documentElement.dataset.theme;
  expect([clair.largeur, clair.hauteur]).toEqual([261, 81]);
  const r = racine(clair);
  expect([r.getAttribute("width"), r.getAttribute("height")]).toEqual(["261", "81"]);
  expect(cellules(r)).toHaveLength(12);
  expect(r.textContent).not.toMatch(/[A-C]\b/);
  expect(sombre.svg).toBe(clair.svg);
});

test("REQ266_AC3_pas_de_dessin_quand_la_plage_est_vide_ou_la_feuille_absente", () => {
  const m = neuf();
  expect(dessiner(m)).toBeNull();
  m.setUserInput(0, 1, 1, "x");
  expect(dessiner(m, "calc.xlsx:Inconnue")).toBeNull();
  expect(dessiner(m, "calc.xlsx|300")).toBeNull();
});
