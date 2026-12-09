import { afterEach, expect, test, vi } from "vitest";
import { ecrireGraphique, lireGraphique, rafraichirGraphique } from "./api.js";
import { lireBalise } from "./classeur-balise.js";
import { ecrirePlage, lirePlage, nomPropose, rectangleRenseigne, remplissage, versDialogue, versParametres } from "./graphique.js";

afterEach(() => vi.unstubAllGlobals());

const grille = (lignes) => (l, c) => lignes[l - 1]?.[c - 1];
const VENTES = [
  ["mois", "ventes", "coûts"],
  ["jan", 10, 4],
  ["fév", 20, 6],
  ["mar", 15, 5],
];

test("REQ273_AC1_remplissage_d_apres_A1_C4_categories_noms_et_series", () => {
  const r = remplissage({ fichier: "ventes.ods", feuille: "Feuil1", plage: { ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 }, cellule: grille(VENTES) });
  expect(r).toEqual({
    type: "bar",
    categories: "ventes.ods:Feuil1:A2:A4",
    series: [
      { nom: "ventes", source: "plage", plage: "ventes.ods:Feuil1:B2:B4" },
      { nom: "coûts", source: "plage", plage: "ventes.ods:Feuil1:C2:C4" },
    ],
    legende: true,
    format: "svg",
    fichier: "ventes-graphique.svg",
  });
});

test("REQ273_AC1_sans_texte_en_premiere_ligne_pas_de_noms_une_colonne_sans_categories", () => {
  const nombres = [
    ["jan", 10],
    ["fév", 20],
  ];
  const deux = remplissage({ fichier: "d/v.ods", feuille: "S", plage: { ligne1: 1, colonne1: 1, ligne2: 2, colonne2: 2 }, cellule: grille(nombres) });
  expect(deux.categories).toBe("d/v.ods:S:A1:A2");
  expect(deux.series).toEqual([{ source: "plage", plage: "d/v.ods:S:B1:B2" }]);
  // Une seule colonne : une série, pas de catégories ; son texte en tête donne le nom.
  const une = remplissage({ fichier: "d/v.ods", feuille: "S", plage: { ligne1: 1, colonne1: 2, ligne2: 3, colonne2: 2 }, cellule: grille([["", "ventes"], ["", 1], ["", 2]]) });
  expect(une.categories).toBe("");
  expect(une.series).toEqual([{ nom: "ventes", source: "plage", plage: "d/v.ods:S:B2:B3" }]);
  // Une plage d'une seule ligne : pas d'en-tête, la ligne est une donnée.
  const ligne = remplissage({ fichier: "v.ods", feuille: "S", plage: { ligne1: 2, colonne1: 1, ligne2: 2, colonne2: 2 }, cellule: grille([[], ["a", "b"]]) });
  expect(ligne.series).toEqual([{ source: "plage", plage: "v.ods:S:B2:B2" }]);
});

test("REQ273_AC2_nom_propose_a_cote_de_la_source_extension_et_suffixes", () => {
  expect(nomPropose("docs/ventes.ods", "svg", [])).toBe("docs/ventes-graphique.svg");
  expect(nomPropose("ventes.ods", "png", ["ventes-graphique.svg"])).toBe("ventes-graphique.png");
  const pris = ["ventes-graphique.svg", "ventes-graphique.png"];
  expect(nomPropose("ventes.ods", "svg", pris)).toBe("ventes-graphique-2.svg");
  expect(nomPropose("ventes.ods", "svg", [...pris, "ventes-graphique-2.svg"])).toBe("ventes-graphique-3.svg");
  const r = remplissage({ fichier: "ventes.ods", feuille: "Feuil1", plage: { ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 }, cellule: grille(VENTES), fichiers: ["ventes-graphique.svg"] });
  expect(r.fichier).toBe("ventes-graphique-2.svg");
});

test("REQ273_AC3_toutes_les_cellules_d_un_csv_plage_sans_feuille", () => {
  const csv = [
    [],
    ["", "mois", "ventes"],
    ["", "jan", 10],
    ["", "fév", 20],
    ["", "mar", 15],
    [],
  ];
  const cellule = grille(csv);
  const rect = rectangleRenseigne(cellule, 10, 10);
  expect(rect).toEqual({ ligne1: 2, colonne1: 2, ligne2: 5, colonne2: 3 });
  expect(rectangleRenseigne(grille([[], [""]]), 5, 5)).toBeNull();
  const r = remplissage({ fichier: "ventes.csv", feuille: null, plage: rect, cellule });
  expect(r.categories).toBe("ventes.csv:B3:B5");
  expect(r.series).toEqual([{ nom: "ventes", source: "plage", plage: "ventes.csv:C3:C5" }]);
  expect(r.fichier).toBe("ventes-graphique.svg");
  // La plage écrite se relit comme une balise, avec `.csv` seulement à la demande.
  expect(lireBalise("ventes.csv:B3:B5")).toBeNull();
  expect(lireBalise("ventes.csv:B3:B5", true)).toMatchObject({ fichier: "ventes.csv", feuille: null, debut: { ligne: 3, colonne: 2 }, fin: { ligne: 5, colonne: 2 } });
  expect(lirePlage("ventes.csv:B3:B5")).toEqual({ file: "ventes.csv", range: "B3:B5" });
  expect(lirePlage("docs/ventes.ods:Feuil1:B2:B13")).toEqual({ file: "docs/ventes.ods", sheet: "Feuil1", range: "B2:B13" });
  expect(ecrirePlage("ventes.csv", null, 2, 3, 2, 5)).toBe("ventes.csv:B3:B5");
  expect(lirePlage("n'importe quoi")).toEqual({ file: "n'importe quoi" });
});

const DIALOGUE = {
  type: "line",
  titre: "Ventes",
  categories: "jan; fév; mar",
  series: [
    { nom: "ventes", source: "plage", plage: "docs/ventes.ods:Feuil1:B2:B4" },
    { nom: "", source: "valeurs", valeurs: "10; 20; 15" },
    { nom: "carré", source: "fonction", fonction: "x^2", de: "0", a: "3" },
  ],
  legende: false,
  format: "png",
  fichier: "g/v.png",
};

test("REQ274_AC3_valeurs_du_dialogue_vers_les_reglages_du_serveur_x_label_et_y_label_gardes", () => {
  const p = versParametres(DIALOGUE, { x_label: "Mois", y_label: "€", title: "autre" });
  expect(p).toEqual({
    type: "line",
    title: "Ventes",
    x_label: "Mois",
    y_label: "€",
    legend: false,
    categories: ["jan", "fév", "mar"],
    series: [
      { name: "ventes", file: "docs/ventes.ods", sheet: "Feuil1", range: "B2:B4" },
      { values: [10, 20, 15] },
      { name: "carré", function: "x^2", from: 0, to: 3 },
    ],
  });
  // Catégories en plage ; titre vide et catégories vides absents ; borne illisible : `null`, refusée par le serveur.
  const q = versParametres({ ...DIALOGUE, titre: " ", categories: "a.csv:A2:A4", series: [{ nom: "", source: "fonction", fonction: "x", de: "", a: "2,5" }] });
  expect(q).toEqual({ type: "line", legend: false, categories: { file: "a.csv", range: "A2:A4" }, series: [{ function: "x", from: null, to: 2.5 }] });
  expect(versParametres({ ...DIALOGUE, categories: "" }).categories).toBeUndefined();
});

test("REQ274_AC3_aller_retour_reglages_dialogue_reglages", () => {
  const reglages = {
    type: "area",
    title: "Ventes",
    x_label: "Mois",
    y_label: "€",
    categories: { file: "ventes.csv", range: "A2:A4" },
    series: [
      { name: "ventes", file: "ventes.csv", range: "B2:B4" },
      { name: "feuille", file: "calc.xlsx", sheet: "Stats", range: "B2:B4" },
      { values: [1, 2.5] },
      { name: "cos", function: "cos(x)", from: 0, to: 3 },
    ],
  };
  const v = versDialogue(reglages, "g/w.svg");
  expect(v).toEqual({
    type: "area",
    titre: "Ventes",
    categories: "ventes.csv:A2:A4",
    series: [
      { nom: "ventes", source: "plage", plage: "ventes.csv:B2:B4" },
      { nom: "feuille", source: "plage", plage: "calc.xlsx:Stats:B2:B4" },
      { nom: "", source: "valeurs", valeurs: "1; 2.5" },
      { nom: "cos", source: "fonction", fonction: "cos(x)", de: "0", a: "3" },
    ],
    legende: true,
    format: "svg",
    fichier: "g/w.svg",
  });
  expect(versParametres(v, reglages)).toEqual({ ...reglages, legend: true });
  expect(versDialogue({ ...reglages, legend: false, categories: ["a", "b"] }, "x.png")).toMatchObject({ legende: false, categories: "a; b", format: "png" });
});

test("REQ273_AC4_routes_de_api_corps_chemin_erreurs_et_coupure", async () => {
  const appels = [];
  vi.stubGlobal("fetch", async (url, options) => {
    appels.push([url, options?.method, options?.body]);
    if (url === "/api/graphique" && JSON.parse(options.body).chemin === "pris.svg") return Response.json({ cause: "existe", message: "Ce nom est déjà pris. Choisissez-en un autre." }, { status: 409 });
    if (url === "/api/graphique") return Response.json({ cause: "refus", message: "Série 2 : fonction illisible", partie: "serie-2" }, { status: 400 });
    return Response.json({ parametres: { type: "bar", series: [] } });
  });
  expect(await lireGraphique("g/v.svg")).toEqual({ parametres: { type: "bar", series: [] } });
  expect(await rafraichirGraphique("g/v.svg")).toEqual({ parametres: { type: "bar", series: [] } });
  expect(await ecrireGraphique("pris.svg", { type: "bar" }, false)).toEqual({ cause: "existe", message: "Ce nom est déjà pris. Choisissez-en un autre." });
  expect(await ecrireGraphique("g/v.svg", { type: "bar" }, true)).toEqual({ cause: "refus", message: "Série 2 : fonction illisible", partie: "serie-2" });
  expect(appels[0].slice(0, 2)).toEqual(["/api/graphique?chemin=g%2Fv.svg", undefined]);
  expect(appels[1].slice(0, 2)).toEqual(["/api/graphique/rafraichir?chemin=g%2Fv.svg", "POST"]);
  expect(JSON.parse(appels[3][2])).toEqual({ chemin: "g/v.svg", parametres: { type: "bar" }, remplacer: true });
  // Connexion coupée : rien n'est écrit, `coupure`.
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("réseau");
  });
  expect(await ecrireGraphique("g/v.svg", { type: "bar" }, false)).toEqual({ coupure: true });
  expect(await lireGraphique("g/v.svg")).toEqual({ coupure: true });
  expect(await rafraichirGraphique("g/v.svg")).toEqual({ coupure: true });
});
