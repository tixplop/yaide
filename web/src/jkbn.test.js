import { describe, expect, test } from "vitest";
import { ajouterCarte, ajouterColonne, ajouterSwimlane, changerCarte, deplacerCarte, ecrireJkbn, identifiant, lireJkbn, nouvelId, renommer, supprimerCarte, supprimerColonne, supprimerSwimlane } from "./jkbn.js";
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

  test("REQ212_AC2 ajouterColonne : « Colonne <n> » à droite, id libre", () => {
    const d1 = ajouterColonne(lireJkbn(VIDE));
    const d2 = ajouterColonne(d1);
    expect(d2.columns).toEqual([{ id: "col1", name: "Colonne 1" }, { id: "col2", name: "Colonne 2" }]);
    expect(ecrireJkbn(renommer(d2, "col2", "Fait"))).toContain('{"id": "col2", "name": "Fait"}');
    expect(() => renommer(d2, "nope", "x")).toThrow(/renommer/);
  });

  test("REQ212_AC3 ajouterSwimlane : la première reçoit toutes les cartes, la suivante est vide", () => {
    const d1 = ajouterSwimlane(lireJkbn(DEUX));
    expect(d1.lanes).toEqual([{ id: "lane1", name: "Swimlane 1" }]);
    expect(d1.cards.map((c) => [c.id, c.lane])).toEqual([["card1", "lane1"], ["card2", "lane1"]]);
    const d2 = ajouterSwimlane(d1);
    expect(d2.lanes[1]).toEqual({ id: "lane2", name: "Swimlane 2" });
    expect(d2.cards).toEqual(d1.cards);
    expect(lireJkbn(ecrireJkbn(d2))).not.toBeNull();
  });

  test("REQ212_AC4 supprimerColonne retire la colonne et ses cartes seulement", () => {
    const d = supprimerColonne(lireJkbn(DEUX), "col2");
    expect(d.columns.map((c) => c.id)).toEqual(["col1"]);
    expect(d.cards.map((c) => c.id)).toEqual(["card1"]);
    expect(() => supprimerColonne(d, "col2")).toThrow(/inconnue/);
  });

  test("REQ212_AC5 supprimerSwimlane : avec d'autres, ses cartes partent ; la dernière, les cartes restent sans lane", () => {
    const d = supprimerSwimlane(lireJkbn(LANES), "lane2");
    expect(d.lanes.map((l) => l.id)).toEqual(["lane1"]);
    expect(d.cards.map((c) => c.id)).toEqual(["card1"]);
    const seul = supprimerSwimlane(ajouterSwimlane(lireJkbn(DEUX)), "lane1");
    expect(seul.lanes).toEqual([]);
    expect(seul.cards).toEqual(lireJkbn(DEUX).cards);
    expect(ecrireJkbn(seul)).toBe(DEUX);
    expect(() => supprimerSwimlane(seul, "lane1")).toThrow(/inconnue/);
  });
});

describe("cartes (REQ-213)", () => {
  const ids = (d) => d.cards.map((c) => c.id);

  test("REQ213_AC1 ajouterCarte : card3 en fin de cards, écrite comme dans la spec", () => {
    const doc = ajouterCarte(lireJkbn(DEUX), { column: "col1", name: "Tester", description: "Cas 1\nCas 2", color: "green" });
    expect(doc.cards.at(-1)).toEqual({ id: "card3", column: "col1", name: "Tester", description: "Cas 1\nCas 2", color: "green" });
    expect(ecrireJkbn(doc)).toContain('{"id": "card3", "column": "col1", "name": "Tester", "description": "Cas 1\\nCas 2", "color": "green"}');
    expect(() => ajouterCarte(lireJkbn(DEUX), { column: "nope", name: "x" })).toThrow();
    expect(() => ajouterCarte(lireJkbn(LANES), { column: "col1", name: "x" })).toThrow();
  });

  test("REQ213_AC3_AC4 changerCarte et supprimerCarte", () => {
    const doc = changerCarte(lireJkbn(DEUX), "card1", { name: "Écrire le guide", description: "", color: "none" });
    expect(ecrireJkbn(doc)).toContain('{"id": "card1", "column": "col1", "name": "Écrire le guide"}');
    expect(ids(supprimerCarte(doc, "card1"))).toEqual(["card2"]);
    expect(() => changerCarte(doc, "x", { name: "" })).toThrow();
    expect(() => supprimerCarte(doc, "x")).toThrow();
  });

  test("REQ213_AC5 deplacerCarte : colonne et place dans cards, avant la carte qui suit", () => {
    const doc = lireJkbn(DEUX);
    const d = deplacerCarte(doc, "card1", { column: "col2", avant: "card2" });
    expect(d.cards.map((c) => [c.id, c.column])).toEqual([["card1", "col2"], ["card2", "col2"]]);
    const f = deplacerCarte(doc, "card1", { column: "col2" });
    expect(ids(f)).toEqual(["card2", "card1"]);
    expect(f.cards[1]).toMatchObject({ column: "col2", name: "Écrire la doc", color: "blue" });
  });

  test("REQ213_AC5 deplacerCarte : swimlane, et rien ne change à sa place", () => {
    const doc = lireJkbn(LANES);
    const d = deplacerCarte(doc, "card1", { column: "col2", lane: "lane2" });
    expect(ids(d)).toEqual(["card2", "card1"]);
    expect(d.cards[1]).toMatchObject({ column: "col2", lane: "lane2" });
    expect(deplacerCarte(doc, "card1", { column: "col1", lane: "lane1" })).toBe(doc);
    expect(deplacerCarte(doc, "card1", { column: "col1", lane: "lane1", avant: null })).toBe(doc);
    const trois = { ...doc, cards: [...doc.cards, { id: "card3", column: "col1", lane: "lane1", name: "C", description: "", color: "none" }] };
    expect(deplacerCarte(trois, "card1", { column: "col1", lane: "lane1", avant: "card3" })).toBe(trois);
    expect(ids(deplacerCarte(trois, "card3", { column: "col1", lane: "lane1", avant: "card1" }))).toEqual(["card3", "card1", "card2"]);
    expect(() => deplacerCarte(doc, "card1", { column: "col2", lane: "lane2", avant: "card1" })).toThrow();
    expect(() => deplacerCarte(doc, "card1", { column: "col2", lane: "nope" })).toThrow();
    expect(() => deplacerCarte(doc, "zzz", { column: "col2", lane: "lane2" })).toThrow();
  });
});

const ECHEANCE =
  '{\n  "version": 1,\n  "columns": [\n    {"id": "col1", "name": "À faire"},\n    {"id": "col2", "name": "Fait"}\n  ],\n  "cards": [\n    {"id": "card1", "column": "col1", "name": "Écrire la doc", "description": "Partie 1\\nPartie 2", "color": "blue", "complexity": "M", "due": "2026-03-12"},\n    {"id": "card2", "column": "col2", "name": "Relire"}\n  ]\n}\n';

describe("complexité et échéance (REQ-218)", () => {
  test("REQ218_AC1 octet près, ordre canonique, valeurs refusées", () => {
    const doc = lireJkbn(ECHEANCE);
    expect(doc.cards[0]).toMatchObject({ complexity: "M", due: "2026-03-12" });
    expect(doc.cards[1]).not.toHaveProperty("complexity");
    expect(doc.cards[1]).not.toHaveProperty("due");
    const [a, b] = doc.cards;
    expect(ecrireJkbn({ ...doc, cards: [b, a] })).not.toBe(ECHEANCE);
    expect(ecrireJkbn({ ...doc, cards: [a, b] })).toBe(ECHEANCE);
    const autre = ECHEANCE.replace('"color": "blue", "complexity": "M", "due": "2026-03-12"', '"due": "2026-03-12", "complexity": "M", "color": "blue"');
    expect(ecrireJkbn(lireJkbn(autre))).toBe(ECHEANCE);
    for (const taille of ["XS", "S", "M", "L", "XL", "XXL"]) expect(lireJkbn(ECHEANCE.replace('"M"', `"${taille}"`))).not.toBeNull();
    for (const [de, vers] of [
      ['"complexity": "M"', '"complexity": "XXXL"'],
      ['"complexity": "M"', '"complexity": 2'],
      ['"due": "2026-03-12"', '"due": "12/03/2026"'],
      ['"due": "2026-03-12"', '"due": "2026-02-30"'],
      ['"due": "2026-03-12"', '"due": "2026-3-12"'],
      ['"due": "2026-03-12"', '"due": 20260312'],
    ]) expect(lireJkbn(ECHEANCE.replace(de, vers)), vers).toBeNull();
    expect(lireJkbn(ECHEANCE.replace('"2026-03-12"', '"2024-02-29"'))).not.toBeNull();
    expect(lireJkbn(ECHEANCE.replace('"2026-03-12"', '"2026-02-29"'))).toBeNull();
  });

  test("REQ218_AC3 ajouterCarte et changerCarte posent et retirent les clés", () => {
    let doc = ajouterCarte(lireJkbn(DEUX), { column: "col1", name: "Tester", complexity: "L", due: "2026-03-12" });
    expect(doc.cards.at(-1)).toEqual({ id: "card3", column: "col1", name: "Tester", description: "", color: "none", complexity: "L", due: "2026-03-12" });
    expect(ecrireJkbn(doc)).toContain('{"id": "card3", "column": "col1", "name": "Tester", "complexity": "L", "due": "2026-03-12"}');
    doc = changerCarte(doc, "card3", { name: "Tester", description: "", color: "none", complexity: "", due: "" });
    expect(ecrireJkbn(doc)).toContain('{"id": "card3", "column": "col1", "name": "Tester"}');
    expect(doc.cards.at(-1)).not.toHaveProperty("due");
    const garde = changerCarte(lireJkbn(ECHEANCE), "card1", { name: "N", description: "", color: "none" });
    expect(garde.cards[0]).toMatchObject({ complexity: "M", due: "2026-03-12" });
    expect(ajouterCarte(lireJkbn(DEUX), { column: "col1", name: "T" }).cards.at(-1)).not.toHaveProperty("complexity");
  });
});

const NUM = DEUX.replace('  "columns"', '  "numbering": "T-{n}",\n  "columns"').replace('"id": "card1", ', '"id": "card1", "number": 1, ').replace('"id": "card2", ', '"id": "card2", "number": 2, ');

describe("numérotation (REQ-222)", () => {
  test("REQ222_AC1 octet près, modèle vide, refus", () => {
    const doc = lireJkbn(NUM);
    expect(doc.numbering).toBe("T-{n}");
    expect(doc.cards.map((c) => c.number)).toEqual([1, 2]);
    expect(ecrireJkbn(doc)).toBe(NUM);
    expect(NUM).toContain('  "version": 1,\n  "numbering": "T-{n}",\n  "columns"');
    const vide = lireJkbn(NUM.replace('"T-{n}"', '""'));
    expect(vide).not.toBeNull();
    expect(ecrireJkbn(vide)).not.toContain("numbering");
    for (const [de, vers] of [
      ['"numbering": "T-{n}"', '"numbering": 3'],
      ['"number": 1', '"number": 0'],
      ['"number": 1', '"number": "1"'],
      ['"number": 1', '"number": 1.5'],
      ['"number": 1', '"number": 2'],
    ]) expect(lireJkbn(NUM.replace(de, vers)), vers).toBeNull();
  });

  test("REQ222_AC3 identifiant, numéro gardé, nouveau numéro, modèle vidé", () => {
    expect(identifiant("T-{n}", 1)).toBe("T-1");
    expect(identifiant("BUG-", 1)).toBe("BUG-1");
    expect(identifiant("{n}/{n}", 3)).toBe("3/3");
    expect(identifiant(" T-{n} ", 4)).toBe("T-4");
    expect(identifiant("", 1)).toBeNull();
    expect(identifiant("   ", 1)).toBeNull();
    expect(identifiant(undefined, 1)).toBeNull();
    expect(identifiant("T-", undefined)).toBeNull();
    let doc = lireJkbn(NUM);
    doc = deplacerCarte(doc, "card1", { column: "col2" });
    expect(doc.cards.find((c) => c.id === "card1").number).toBe(1);
    doc = ajouterCarte(doc, { column: "col1", name: "Tester" });
    expect(lireJkbn(ecrireJkbn(doc)).cards.at(-1).number).toBe(3);
    doc = supprimerCarte(lireJkbn(ecrireJkbn(doc)), "card3");
    expect(lireJkbn(ecrireJkbn(ajouterCarte(doc, { column: "col1", name: "N" }))).cards.at(-1).number).toBe(3);
    doc = supprimerCarte(lireJkbn(ecrireJkbn(doc)), "card2");
    expect(lireJkbn(ecrireJkbn(ajouterCarte(doc, { column: "col1", name: "N" }))).cards.at(-1).number).toBe(2);
    const sans = ecrireJkbn({ ...lireJkbn(NUM), numbering: undefined });
    expect(sans).not.toContain("numbering");
    expect(sans).toContain('"number": 2');
    const blanc = ecrireJkbn({ ...lireJkbn(DEUX), numbering: "  " });
    expect(blanc).not.toContain('"number"');
  });

  test("REQ222_AC4 carte sans numéro lue sans identifiant, numérotée à l'écriture", () => {
    const texte = NUM.replace('"number": 1, ', "").replace('"number": 2', '"number": 5');
    const doc = lireJkbn(texte);
    expect(doc.cards[0]).not.toHaveProperty("number");
    expect(identifiant(doc.numbering, doc.cards[0].number)).toBeNull();
    expect(identifiant(doc.numbering, doc.cards[1].number)).toBe("T-5");
    expect(ecrireJkbn(doc)).toContain('"id": "card1", "number": 6, ');
  });
});
