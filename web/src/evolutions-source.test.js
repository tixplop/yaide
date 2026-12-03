import { describe, expect, test } from "vitest";
import { grouper, lireEvolutions, verifierHistorique } from "./evolutions-source.js";

const FICHIER = `# Évolutions de Yaide

- v0.8.0 : A.
- T-012 : B.
- T-015 : C.
texte libre
`;
const JOURNAL = [
  "\tchore: départ",
  "\tfeat(T-012): première",
  "tag: v0.9.0\tchore: version 0.9.0",
  "HEAD -> master, origin/master\tfeat(T-015): seconde",
].join("\n");

describe("évolutions", () => {
  test("lireEvolutions lit les lignes - clé : phrase", () => {
    expect(lireEvolutions(FICHIER)).toEqual([
      { cle: "v0.8.0", phrase: "A." },
      { cle: "T-012", phrase: "B." },
      { cle: "T-015", phrase: "C." },
    ]);
  });

  test("REQ241_AC3 regroupe par version tirée du journal git", () => {
    expect(grouper(lireEvolutions(FICHIER), JOURNAL, "0.9.1")).toEqual([
      { version: "v0.9.1", phrases: ["C."] },
      { version: "v0.9.0", phrases: ["B."] },
      { version: "v0.8.0", phrases: ["A."] },
    ]);
  });

  test("REQ241_AC3 tâche sur le commit tagué, tâche absente, tri numérique, phrases dans l'ordre", () => {
    const lignes = lireEvolutions("- T-020 : X.\n- v0.10.0 : Y.\n- v0.9.0 : Z.\n- T-021 : W.\n- T-099 : V.");
    const journal = "tag: v0.10.0, origin/x\tfeat(T-020): a\n\tfeat(T-021): b\ntag: v0.10.1\tfix(T-021): c";
    expect(grouper(lignes, journal, "v0.10.2")).toEqual([
      { version: "v0.10.2", phrases: ["V."] },
      { version: "v0.10.1", phrases: ["W."] },
      { version: "v0.10.0", phrases: ["X.", "Y."] },
      { version: "v0.9.0", phrases: ["Z."] },
    ]);
  });

  test("REQ241_AC3 sans phrase, aucune version", () => {
    expect(grouper([], JOURNAL, "0.9.1")).toEqual([]);
  });

  test("REQ241_AC5 historique superficiel ou git en erreur", () => {
    expect(verifierHistorique("true", "")).toMatch(/^historique git incomplet : .*tout l'historique git et ses tags/);
    expect(verifierHistorique("false", "not a git repository")).toMatch(/^historique git incomplet : not a git repository/);
    expect(verifierHistorique("false", "")).toBeUndefined();
  });
});
