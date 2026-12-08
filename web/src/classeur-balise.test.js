import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { lireBalise, plageDessinee } from "./classeur-balise.js";

beforeAll(() => initSync({ module: readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) }));

const c = (ligne, colonne) => ({ ligne, colonne });

/** « Stats » : A1:C4 (Produit/Prix/Qté, Pomme, Poire, Kiwi), « Notes » : A1 = 4. */
function classeur() {
  const m = new Model("classeur", "en", "UTC", "en");
  m.newSheet();
  m.renameSheet(0, "Stats");
  m.renameSheet(1, "Notes");
  const lignes = [["Produit", "Prix", "Qté"], ["Pomme", "2", "5"], ["Poire", "3", "8"], ["Kiwi", "4", "1"]];
  lignes.forEach((l, i) => l.forEach((v, j) => m.setUserInput(0, i + 1, j + 1, v)));
  m.setUserInput(1, 1, 1, "4");
  m.evaluate();
  return m;
}
const plage = (m, texte) => plageDessinee(m, lireBalise(texte));

describe("lireBalise", () => {
  test("REQ266_AC1 chaque forme de la balise", () => {
    const rien = { debut: null, fin: null };
    expect(lireBalise("calc.xlsx")).toEqual({ fichier: "calc.xlsx", feuille: null, ...rien });
    expect(lireBalise("![[calc.xlsx]]")).toEqual({ fichier: "calc.xlsx", feuille: null, ...rien });
    expect(lireBalise("calc.xlsx#Notes")).toEqual({ fichier: "calc.xlsx", feuille: "Notes", ...rien });
    expect(lireBalise("calc.xlsx:Notes")).toEqual({ fichier: "calc.xlsx", feuille: "Notes", ...rien });
    expect(lireBalise("calc.xlsx:Stats:A1:B2")).toEqual({ fichier: "calc.xlsx", feuille: "Stats", debut: c(1, 1), fin: c(2, 2) });
    expect(lireBalise("calc.xlsx#Stats:A1:B:2")).toEqual({ fichier: "calc.xlsx", feuille: "Stats", debut: c(1, 1), fin: c(2, 2) });
    expect(lireBalise("calc.xlsx:Stats:A3")).toEqual({ fichier: "calc.xlsx", feuille: "Stats", debut: c(3, 1), fin: null });
    expect(lireBalise("calc.xlsx#A1:A2")).toMatchObject({ fichier: "calc.xlsx", feuille: null, debut: c(1, 1), fin: c(2, 1), autre: { feuille: "A1", debut: c(2, 1), fin: null } });
    expect(lireBalise("CALC.ODS")).toMatchObject({ fichier: "CALC.ODS" });
    expect(lireBalise("../calc.xlsx:Stats:C12")).toMatchObject({ fichier: "../calc.xlsx", debut: c(12, 3) });
  });

  test("REQ266_AC1_AC3 ce qui n'est pas une balise de classeur", () => {
    for (const t of ["image.png", "calc.xlsx|300", "calc.xlsx:Stats:ZZZ", "calc.xlsx:Stats:A1:B", "calc.xlsx:Stats:A1:B:2:3", "calc.xlsx:", "calc.xlsx:Stats:XFE1", "calc.xlsx:Stats:A0", "calc.xlsx:Stats:A1:B1x"]) {
      expect(lireBalise(t), t).toBeNull();
    }
  });
});

describe("plageDessinee", () => {
  test("REQ266_AC1 feuille et début donnés, fin ou non", () => {
    const m = classeur();
    expect(plage(m, "calc.xlsx")).toEqual({ feuille: 0, ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 });
    expect(plage(m, "calc.xlsx:Notes")).toEqual({ feuille: 1, ligne1: 1, colonne1: 1, ligne2: 1, colonne2: 1 });
    expect(plage(m, "calc.xlsx:Stats:A1:B:2")).toEqual({ feuille: 0, ligne1: 1, colonne1: 1, ligne2: 2, colonne2: 2 });
    expect(plage(m, "calc.xlsx:Stats:A3")).toEqual({ feuille: 0, ligne1: 3, colonne1: 1, ligne2: 4, colonne2: 3 });
    // Début sans fin : jusqu'à la dernière ligne et la dernière colonne non vides de toute la feuille.
    m.setUserInput(0, 1, 5, "Total");
    expect(plage(m, "calc.xlsx:Stats:A3")).toEqual({ feuille: 0, ligne1: 3, colonne1: 1, ligne2: 4, colonne2: 5 });
    expect(plage(m, "calc.xlsx:Stats:D3")).toBeNull();
  });

  test("REQ266_AC1 sans feuille : la première, sauf une feuille de ce nom", () => {
    const m = classeur();
    expect(plage(m, "calc.xlsx#A1:A2")).toEqual({ feuille: 0, ligne1: 1, colonne1: 1, ligne2: 2, colonne2: 1 });
    m.newSheet();
    m.renameSheet(2, "A1");
    m.setUserInput(2, 2, 2, "x");
    expect(plage(m, "calc.xlsx#A1:A2")).toEqual({ feuille: 2, ligne1: 2, colonne1: 1, ligne2: 2, colonne2: 2 });
    expect(plage(m, "calc.xlsx#A1:B2")).toEqual({ feuille: 2, ligne1: 2, colonne1: 2, ligne2: 2, colonne2: 2 });
  });

  test("REQ266_AC2 plage des cellules non vides : un style seul ne compte pas", () => {
    const m = new Model("classeur", "en", "UTC", "en");
    m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, "fill.bg_color", "#FFFF00");
    m.setUserInput(0, 3, 3, "a");
    m.setUserInput(0, 5, 5, "=1+1");
    m.evaluate();
    expect(plage(m, "x.xlsx")).toEqual({ feuille: 0, ligne1: 3, colonne1: 3, ligne2: 5, colonne2: 5 });
  });

  test("REQ266_AC3 pas de dessin : feuille inconnue, plage sans donnée, feuille vide, trop grande", () => {
    const m = classeur();
    expect(plage(m, "calc.xlsx:Inconnue")).toBeNull();
    expect(plage(m, "calc.xlsx:Stats:H40")).toBeNull();
    expect(plage(m, "calc.xlsx:Stats:F1:G3")).toBeNull();
    expect(plage(new Model("vide", "en", "UTC", "en"), "vide.xlsx")).toBeNull();
    const grand = new Model("grand", "en", "UTC", "en");
    grand.setUserInput(0, 1, 1, "a");
    grand.setUserInput(0, 100, 101, "b");
    expect(plage(grand, "grand.xlsx")).toBeNull();
    grand.setUserInput(0, 99, 100, "c");
    expect(plageDessinee(grand, lireBalise("grand.xlsx:Sheet1:A1:CV100"))).toMatchObject({ ligne2: 100, colonne2: 100 });
    expect(plage(grand, "grand.xlsx:Sheet1:A1:CW100")).toBeNull();
  });
});
