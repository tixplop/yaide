// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BorderStyle, BorderType, initSync, Model } from "@ironcalc/wasm-xlsx";
import { chargerMoteur, lireClasseur, ouvrirClasseur } from "./classeur-moteur.js";

const wasm = readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm"));

beforeAll(() => {
  globalThis.window = { yaideClasseur: { Model, init: async () => initSync({ module: wasm }) } };
});

/** Feuille de l'exemple : A2 « Pomme », B2 2, A3 « Poire », B3 3. */
async function feuille() {
  const { Model: Modele } = await chargerMoteur();
  const m = new Modele("classeur", "en", "UTC", "en");
  m.setUserInput(0, 2, 1, "Pomme");
  m.setUserInput(0, 2, 2, "2");
  m.setUserInput(0, 3, 1, "Poire");
  m.setUserInput(0, 3, 2, "3");
  return m;
}
/** Valeur affichée d'une formule saisie en D1. */
function calculer(m, formule, ligne = 1, colonne = 4) {
  m.setUserInput(0, ligne, colonne, formule);
  m.evaluate();
  return m.getFormattedCellValue(0, ligne, colonne);
}

describe("moteur de classeur", () => {
  it("REQ263_AC2 formules de l'exemple", async () => {
    const m = await feuille();
    const attendu = [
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
    ];
    for (const [formule, valeur] of attendu) expect(calculer(m, formule), formule).toBe(valeur);
  });

  it("REQ263_AC2 erreurs de formule", async () => {
    const m = await feuille();
    expect(calculer(m, "=1/0")).toBe("#DIV/0!");
    expect(calculer(m, "=FOO(1)")).toBe("#NAME?");
    expect(calculer(m, "=B9", 9, 2)).toBe("#CIRC!");
    expect(calculer(m, "=SUM(B2:")).toBe("#ERROR!");
    expect(m.getCellContent(0, 1, 4)).toBe("=SUM(B2:");
  });

  it("REQ263_AC2 DEC-162 : styles gardés par toXlsx puis fromXlsx", async () => {
    const m = await feuille();
    const zone = { sheet: 0, row: 2, column: 2, width: 1, height: 1 };
    m.updateRangeStyle(zone, "font.b", "true");
    m.updateRangeStyle(zone, "fill.bg_color", "#FFFF00");
    m.setAreaWithBorder(zone, { item: { style: BorderStyle.Thin, color: "#FF0000" }, type: BorderType.All });
    const relu = await ouvrirClasseur(m.toXlsx());
    const style = relu.getCellStyle(0, 2, 2).style;
    expect(style.font.b).toBe(true);
    expect(style.fill.color).toBe("#FFFF00");
    expect(style.border.bottom).toEqual({ style: "thin", color: "#FF0000" });
    expect(relu.getFormattedCellValue(0, 2, 2)).toBe("2");
  });

  it("chargerMoteur : promesse partagée, remise à zéro après un échec", async () => {
    vi.resetModules();
    const frais = await import("./classeur-moteur.js");
    let essais = 0;
    window.yaideClasseur = {
      Model,
      init: async () => {
        if (++essais === 1) throw new Error("coupure");
        initSync({ module: wasm });
      },
    };
    await expect(frais.chargerMoteur()).rejects.toThrow("coupure");
    const moteur = await frais.chargerMoteur();
    expect(await frais.chargerMoteur()).toBe(moteur);
    expect(essais).toBe(2);
  });

  it("lireClasseur : octets, version et éléments ; 422 donne un modèle nul", async () => {
    const octets = (await feuille()).toXlsx();
    const reponses = [
      new Response(octets, { headers: { "x-version": "v1", "x-elements": "1" } }),
      new Response("illisible", { status: 422 }),
    ];
    const fetchMock = vi.fn(async () => reponses.shift());
    vi.stubGlobal("fetch", fetchMock);
    const lu = await lireClasseur("docs/calc.xlsx");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/classeur?chemin=docs%2Fcalc.xlsx");
    expect(lu.version).toBe("v1");
    expect(lu.elements).toBe(1);
    expect(lu.modele.getFormattedCellValue(0, 3, 2)).toBe("3");
    expect(await lireClasseur("casse.xlsx")).toEqual({ modele: null, elements: 0, version: null });
    vi.unstubAllGlobals();
  });
});
