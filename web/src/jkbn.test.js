import { describe, expect, test } from "vitest";
import { ecrireJkbn, lireJkbn, nouvelId } from "./jkbn.js";
import { estKanban } from "./onglets-fichiers.js";

const VIDE = '{\n  "version": 1,\n  "columns": [],\n  "cards": []\n}\n';
const DEUX =
  '{\n  "version": 1,\n  "columns": [\n    {"id": "col1", "name": "À faire"},\n    {"id": "col2", "name": "Fait"}\n  ],\n  "cards": [\n    {"id": "card1", "column": "col1", "name": "Écrire la doc", "description": "Partie 1\\nPartie 2", "color": "blue"},\n    {"id": "card2", "column": "col2", "name": "Relire"}\n  ]\n}\n';
const LANES =
  '{\n  "version": 1,\n  "columns": [\n    {"id": "col1", "name": "À faire"},\n    {"id": "col2", "name": "Fait"}\n  ],\n  "lanes": [\n    {"id": "lane1", "name": "Équipe A"},\n    {"id": "lane2", "name": "Équipe B"}\n  ],\n  "cards": [\n    {"id": "card1", "column": "col1", "lane": "lane1", "name": "Écrire la doc", "description": "Partie 1\\nPartie 2", "color": "blue"},\n    {"id": "card2", "column": "col2", "lane": "lane2", "name": "Relire"}\n  ]\n}\n';

describe("jkbn", () => {
  test("REQ210_AC1 kanban vide", () => {
    expect(ecrireJkbn({ columns: [], lanes: [], cards: [] })).toBe(VIDE);
    expect(ecrireJkbn(lireJkbn(VIDE))).toBe(VIDE);
    expect(lireJkbn("")).toEqual({ columns: [], lanes: [], cards: [] });
  });

  test("REQ210_AC2 colonnes et cartes, identique à l'octet près", () => {
    const doc = lireJkbn(DEUX);
    expect(doc.cards[0].description).toBe("Partie 1\nPartie 2");
    expect(ecrireJkbn(doc)).toBe(DEUX);
  });

  test("REQ210_AC3 swimlanes", () => {
    const doc = lireJkbn(LANES);
    expect(doc.lanes).toHaveLength(2);
    expect(doc.cards[1].lane).toBe("lane2");
    expect(ecrireJkbn(doc)).toBe(LANES);
  });

  test("REQ210_AC4 fichier écrit autrement, réécrit au format canonique", () => {
    const autre = JSON.stringify({
      cards: [
        { name: "Écrire la doc", color: "blue", column: "col1", id: "card1", description: "Partie 1\nPartie 2", priorite: 3 },
        { color: "none", description: "", name: "Relire", column: "col2", id: "card2" },
      ],
      lanes: [],
      columns: [{ name: "À faire", id: "col1" }, { name: "Fait", id: "col2" }],
      version: 1,
    });
    const doc = lireJkbn(autre);
    expect(doc).toEqual(lireJkbn(DEUX));
    const [a, b] = doc.cards;
    expect(ecrireJkbn({ ...doc, cards: [b, a] })).not.toBe(DEUX);
    expect(ecrireJkbn({ ...doc, cards: [a, b] })).toBe(DEUX);
  });

  test.each([
    ["[]"],
    ["pas du json"],
    ['{"version": 2, "columns": [], "cards": []}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c"}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","name":3}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","name":"x","description":1}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","name":"x","color":"pink"}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"card1","column":"c","name":"x"},{"id":"card1","column":"c","name":"y"}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"col9","name":"x"}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"lanes":[{"id":"lane1","name":"L"}],"cards":[{"id":"k","column":"c","name":"x"}]}'],
    ['{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","lane":"lane1","name":"x"}]}'],
    ['{"version":1,"columns":[],"lanes":{},"cards":[]}'],
  ])("REQ210_AC5 refusé : %s", (texte) => {
    expect(lireJkbn(texte)).toBeNull();
  });

  test("REQ210_AC5 un nom vide se lit", () => {
    expect(lireJkbn('{"version":1,"columns":[{"id":"c","name":""}],"cards":[]}')).not.toBeNull();
  });

  test("REQ210_AC6 nouvelId prend le plus petit libre ; textes à caractères spéciaux relus", () => {
    const doc = { columns: [{ id: "col1", name: "A" }], lanes: [], cards: [{ id: "card1", column: "col1", name: "a" }, { id: "card3", column: "col1", name: "b" }] };
    expect(nouvelId(doc, "card")).toBe("card2");
    expect(nouvelId(doc, "col")).toBe("col2");
    expect(nouvelId(doc, "lane")).toBe("lane1");
    const nom = 'a "b" \\ c\nd';
    const relu = lireJkbn(ecrireJkbn({ columns: doc.columns, lanes: [], cards: [{ id: "card1", column: "col1", name: nom, description: nom, color: "red" }] }));
    expect(relu.cards[0]).toMatchObject({ name: nom, description: nom, color: "red" });
  });

  test("estKanban par extension, casse ignorée", () => {
    expect(["a.jkbn", "d/B.JKBN"].map(estKanban)).toEqual([true, true]);
    expect(["a.jkbn.txt", "jkbn", "a.json"].map(estKanban)).toEqual([false, false, false]);
  });
});
