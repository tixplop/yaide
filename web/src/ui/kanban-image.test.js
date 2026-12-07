import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { dessinerKanban } from "./kanban-image.js";
import { ecrireJkbn } from "../jkbn.js";

// jsdom n'a pas `CSS.escape`.
globalThis.CSS ??= { escape: (s) => String(s).replace(/[^\w-]/g, "\\$&") };

const COLS = [{ id: "col1", name: "à faire" }, { id: "col2", name: "Fait" }];
const carte = (id, column, name, extra = {}) => ({ id, column, name, description: "", color: "none", ...extra });
const SANS = ecrireJkbn({ columns: COLS, lanes: [], cards: [carte("card1", "col1", "Écrire la doc", { color: "blue" }), carte("card2", "col2", "Relire")] });
const LANES = ecrireJkbn({
  columns: COLS,
  lanes: [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }],
  cards: [carte("card1", "col1", "Écrire la doc", { lane: "lane1", color: "blue" }), carte("card2", "col2", "Relire", { lane: "lane2" })],
});
// Les styles recopiés viennent de la feuille : on charge les vraies.
beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = ["tokens.css", "composants.css"].map((f) => readFileSync(`web/src/ui/${f}`, "utf8")).join("\n");
  document.head.append(style);
});
const racine = (d) => new DOMParser().parseFromString(d.svg, "image/svg+xml").documentElement;
const XHTML = "http://www.w3.org/1999/xhtml";
const textes = (r, sel) => [...r.getElementsByTagNameNS(XHTML, sel)].map((e) => e.textContent);

const style = (e, p) => e.style.getPropertyValue(p);
const dans = (r, texte) => [...r.getElementsByTagNameNS(XHTML, "*")].find((e) => e.children.length === 0 && e.textContent === texte);

test("REQ261_AC2_colonnes_cartes_couleur_et_aucune_commande", () => {
  const r = racine(dessinerKanban(SANS));
  expect(textes(r, "h3")).toEqual(["À faire", "Fait"]);
  const colonnes = [...r.getElementsByTagNameNS(XHTML, "li")].map((c) => c.closest("div[style*='display']").parentElement.querySelector("h3").textContent);
  expect(colonnes).toEqual(["À faire", "Fait"]);
  const [doc, relire] = ["Écrire la doc", "Relire"].map((n) => dans(r, n).parentElement);
  // jsdom ne résout pas `var()` : la couleur bleue se lit à la bande et au retrait de la carte colorée (règle `[data-couleur]`).
  expect(style(doc, "padding-left")).toBe("14px");
  expect(style(relire, "padding-left")).toBe("10px");
  expect(style(r.getElementsByTagNameNS(XHTML, "h3")[0], "text-align")).toBe("center");
  expect(style(r.getElementsByTagNameNS(XHTML, "ul")[0], "padding")).toMatch(/^0/);
  expect(r.textContent).not.toContain("Ajouter une carte");
  expect(r.textContent).not.toContain("Mode Édition");
  expect(r.querySelector("button")).toBeNull();
  expect(r.querySelector("[title]")).toBeNull();
  expect(r.querySelector("[tabindex], [draggable]")).toBeNull();
});

test("REQ261_AC2_la_page_laisse_son_thème_et_le_dessin_est_clair_sur_fond_blanc", () => {
  document.documentElement.dataset.theme = "dark";
  const d = dessinerKanban(SANS);
  delete document.documentElement.dataset.theme;
  const r = racine(d);
  expect(r.querySelector("rect").getAttribute("fill")).toBe("#ffffff");
  expect(document.body.children.length).toBe(0);
});

test("REQ261_AC2_swimlanes_et_carte_avec_echeance_complexite_et_numero", () => {
  const avec = racine(dessinerKanban(LANES));
  expect(textes(avec, "h3")).toEqual(["À faire", "Fait", "Équipe A", "Équipe B"]);
  expect(style(dans(avec, "Équipe A"), "text-transform")).toBe("uppercase");
  const numerote = ecrireJkbn({ numbering: "T-{n}", columns: COLS, lanes: [], cards: [carte("card1", "col1", "Écrire la doc", { due: "2026-03-12", complexity: "M" })] });
  const r = racine(dessinerKanban(numerote));
  const t = r.textContent;
  expect(t).toContain("T-1");
  expect(t).toContain("12/03/2026");
  expect(t).toContain("M");
  expect(t).not.toContain("Échéance :");
  expect(t).not.toContain("Identifiant :");
});

test("REQ261_AC6_les_noms_restent_du_texte", () => {
  const a = "<script>alert(1)</script>";
  const b = '<img src="https://exemple.org/x.png">';
  const d = dessinerKanban(ecrireJkbn({ columns: COLS, lanes: [], cards: [carte("card1", "col1", a), carte("card2", "col1", b)] }));
  const r = racine(d);
  expect(textes(r, "li")).toEqual([a, b]);
  expect(r.querySelector("script")).toBeNull();
  expect(r.querySelector("img")).toBeNull();
  expect(d.svg).not.toContain("<script");
  expect(d.svg).not.toContain("<img");
  const adresses = [...r.querySelectorAll("*")].flatMap((e) => [...e.attributes]).filter((x) => x.name !== "xmlns" && x.value.includes("http"));
  expect(adresses).toEqual([]);
});

test("REQ261_AC3_sans_colonne_ou_illisible_donne_null", () => {
  expect(dessinerKanban(ecrireJkbn({ columns: [], lanes: [], cards: [] }))).toBeNull();
  expect(dessinerKanban('{"cards": 3}')).toBeNull();
  expect(dessinerKanban("")).toBeNull();
  expect(dessinerKanban("pas du json {")).toBeNull();
});

test("REQ261_AC11_largeur_annoncee_et_kanban_sans_carte", () => {
  const d = dessinerKanban(SANS);
  expect(d.largeur).toBe(588);
  expect(racine(d).getAttribute("width")).toBe("588");
  const huit = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `Colonne ${i}` }));
  expect(dessinerKanban(ecrireJkbn({ columns: huit, lanes: [], cards: [] })).largeur).toBe(2292);
  const neuf = racine(dessinerKanban(ecrireJkbn({ columns: COLS, lanes: [], cards: [] })));
  expect(textes(neuf, "h3")).toEqual(["À faire", "Fait"]);
  expect(neuf.textContent).not.toContain("Aucune carte");
  expect(neuf.getElementsByTagNameNS(XHTML, "li")).toHaveLength(0);
});
