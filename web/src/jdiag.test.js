import { describe, expect, test } from "vitest";
import { ecrireJdiag, estImage, idLibre, lireJdiag, FORMES_PLEINES, normaliserSpans, positionTexte, SYMBOLES, TAILLES } from "./jdiag.js";

const VIDE = '{\n  "version": 1,\n  "boxes": [],\n  "links": []\n}\n';
const DEUX =
  '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 40, "y": 80, "width": 160, "height": 80, "text": "Début"},\n    {"id": "b2", "x": 300, "y": 80, "width": 160, "height": 80, "text": "Fin"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2"}\n  ]\n}\n';

describe("jdiag", () => {
  test("REQ132_AC1 : whiteboard vide", () => {
    expect(ecrireJdiag({ version: 1, boxes: [], links: [] })).toBe(VIDE);
    expect(lireJdiag("")).toEqual({ version: 1, boxes: [], links: [], arrows: [] });
    expect(ecrireJdiag(lireJdiag(VIDE))).toBe(VIDE);
  });

  test("REQ132_AC2 : deux boîtes reliées, relecture identique", () => {
    const doc = lireJdiag(DEUX);
    expect(doc.boxes).toHaveLength(2);
    expect(ecrireJdiag(doc)).toBe(DEUX);
  });

  test("REQ132_AC3 : autre mise en forme, clé inconnue ignorée et non réécrite", () => {
    const autre =
      '{"links":[{"to":"b2","from":"b1","id":"l1"}],"boxes":[{"text":"Début","height":80,"width":160,"y":80,"x":40,"id":"b1","couleur":"rouge"},{"id":"b2","x":300,"y":80,"width":160,"height":80,"text":"Fin"}],"version":1}';
    const doc = lireJdiag(autre);
    expect(doc).toEqual(lireJdiag(DEUX));
    expect(ecrireJdiag(doc)).toBe(DEUX);
    expect(ecrireJdiag(doc)).not.toContain("couleur");
  });

  test.each([
    "[]",
    "pas du json",
    '{"version": 2, "boxes": [], "links": []}',
    '{"version": 1, "links": []}',
    '{"version": 1, "boxes": {}, "links": []}',
    '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "height": 80, "text": ""}], "links": []}',
    '{"version": 1, "boxes": [{"id": "b1", "x": "40", "y": 0, "width": 1, "height": 80, "text": ""}], "links": []}',
    '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 80, "text": ""},{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 80, "text": ""}], "links": []}',
    '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 80, "text": ""}], "links": [{"id": "l1", "from": "b1", "to": "b9"}]}',
    '{"version": 1, "boxes": [], "links": [{"id": "l1", "from": 1, "to": "b9"}]}',
  ])("REQ132_AC4 : illisible %s", (texte) => {
    expect(lireJdiag(texte)).toBeNull();
  });

  test("REQ132_AC15 REQ149_AC12 REQ156_AC6 : vingt-cinq symboles, dot et bar, relus et réécrits à l'identique ; router illisible", () => {
    expect(SYMBOLES).toHaveLength(25);
    expect(SYMBOLES[0]).toEqual({ shape: "database", nom: "Base de données" });
    expect(SYMBOLES[19]).toEqual({ shape: "firewall", nom: "Pare-feu" });
    expect(SYMBOLES.slice(20).map((s) => s.shape)).toEqual(["disk", "internet", "happy", "neutral", "sad"]);
    expect(FORMES_PLEINES).toEqual([{ shape: "dot", nom: "Point" }, { shape: "bar", nom: "Barre" }]);
    expect(positionTexte({ shape: "sad" }).valign).toBe("top");
    expect(positionTexte({ shape: "dot" }).valign).toBe("middle");
    expect(positionTexte({ shape: "bar" }).valign).toBe("middle");
    expect(TAILLES.dot).toEqual([16, 16]);
    expect(TAILLES.bar).toEqual([120, 8]);
    expect(TAILLES.disk).toEqual([100, 100]);
    for (const { shape } of [...SYMBOLES, ...FORMES_PLEINES]) {
      const t = `{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 1, "y": 2, "width": 100, "height": 100, "text": "${shape === "dot" || shape === "bar" ? "" : "A"}", "shape": "${shape}"}\n  ],\n  "links": []\n}\n`;
      const doc = lireJdiag(t);
      expect(doc.boxes[0].shape).toBe(shape);
      expect(ecrireJdiag(doc)).toBe(t);
    }
    const t = '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": "", "shape": "router"}], "links": []}';
    expect(lireJdiag(t)).toBeNull();
  });

  test("REQ132_AC5 : plus petit id libre, texte à caractères spéciaux", () => {
    const b = (id) => ({ id, x: 0, y: 0, width: 1, height: 1, text: "" });
    const doc = { version: 1, boxes: [b("b1"), b("b3")], links: [{ id: "l2", from: "b1", to: "b3" }] };
    expect(idLibre("b", doc)).toBe("b2");
    expect(idLibre("l", doc)).toBe("l1");
    expect(idLibre("b", { version: 1, boxes: [], links: [] })).toBe("b1");
    const texte = 'dit "oui" \\ non\nligne é';
    const relu = lireJdiag(ecrireJdiag({ version: 1, boxes: [{ ...b("b1"), text: texte }], links: [] }));
    expect(relu.boxes[0].text).toBe(texte);
  });

  const GRAND =
    '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 40, "y": 80, "width": 100, "height": 100, "text": "Début", "shape": "ellipse", "color": "green"},\n    {"id": "b2", "x": 300, "y": 80, "width": 160, "height": 80, "text": "Fin"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2", "fromSide": "right", "toSide": "left", "route": "orthogonal", "ends": "both", "line": "dashed"}\n  ],\n  "arrows": [\n    {"id": "a1", "x1": 100, "y1": 300, "x2": 300, "y2": 300, "ends": "none"}\n  ]\n}\n';

  test("REQ132_AC6 : styles, côtés et flèche libre, relus à l'identique", () => {
    const doc = lireJdiag(GRAND);
    expect(doc.boxes[0]).toMatchObject({ shape: "ellipse", color: "green" });
    expect(doc.boxes[1]).toMatchObject({ shape: "rectangle", color: "default" });
    expect(doc.links[0]).toMatchObject({ fromSide: "right", toSide: "left", route: "orthogonal", ends: "both", line: "dashed" });
    expect(doc.arrows[0]).toEqual({ id: "a1", x1: 100, y1: 300, x2: 300, y2: 300, route: "direct", ends: "none", line: "solid", color: "default", weight: "thin" });
    expect(lireJdiag(DEUX).links[0]).toMatchObject({ fromSide: null, toSide: null, route: "direct", ends: "end", line: "solid" });
    expect(ecrireJdiag(doc)).toBe(GRAND);
  });

  test("REQ132_AC11 : center admis pour fromSide et toSide, middle refusé", () => {
    const centre = GRAND.replace('"fromSide": "right", "toSide": "left"', '"fromSide": "center", "toSide": "center"');
    expect(centre).not.toBe(GRAND);
    const doc = lireJdiag(centre);
    expect(doc.links[0]).toMatchObject({ fromSide: "center", toSide: "center" });
    expect(ecrireJdiag(doc)).toBe(centre);
    expect(lireJdiag(centre.replace('"toSide": "center"', '"toSide": "middle"'))).toBeNull();
  });

  const BOITE = '{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": ""}';
  const doc7 = (liens, arrows) => `{"version": 1, "boxes": [${BOITE}, ${BOITE.replace("b1", "b2")}], "links": [${liens}], "arrows": ${arrows}}`;
  test.each([
    `{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": "", "shape": "triangle"}], "links": []}`,
    doc7('{"id": "l1", "from": "b1", "to": "b2", "route": "zigzag"}', "[]"),
    doc7('{"id": "l1", "from": "b1", "to": "b2", "fromSide": "right"}', "[]"),
    doc7('{"id": "l1", "from": "b1", "to": "b2", "fromSide": "right", "toSide": "dessus"}', "[]"),
    doc7("", "{}"),
    doc7("", '[{"id": "a1", "x1": "1", "y1": 0, "x2": 0, "y2": 0}]'),
    doc7("", '[{"id": "a1", "x1": 1, "y1": 0, "x2": 0}]'),
    doc7('{"id": "l1", "from": "b1", "to": "b2"}', '[{"id": "l1", "x1": 1, "y1": 0, "x2": 0, "y2": 0}]'),
  ])("REQ132_AC7 : illisible %s", (texte) => {
    expect(lireJdiag(texte)).toBeNull();
  });

  test("REQ132_AC8 : valeurs par défaut non réécrites, id de flèche libre", () => {
    const explicite = DEUX.replace('"text": "Début"', '"text": "Début", "shape": "rectangle", "color": "default"')
      .replace('"to": "b2"', '"to": "b2", "route": "direct", "ends": "end", "line": "solid"')
      .replace('"links": [\n    {"id": "l1", "from": "b1", "to": "b2", "route": "direct", "ends": "end", "line": "solid"}\n  ]', '"links": [\n    {"id": "l1", "from": "b1", "to": "b2", "route": "direct", "ends": "end", "line": "solid"}\n  ], "arrows": []');
    const doc = lireJdiag(explicite);
    expect(doc).not.toBeNull();
    expect(ecrireJdiag(doc)).toBe(DEUX);
    const libre = (id) => ({ id, x1: 0, y1: 0, x2: 1, y2: 1 });
    expect(idLibre("a", { version: 1, boxes: [], links: [], arrows: [libre("a1"), libre("a3")] })).toBe("a2");
    expect(idLibre("a", { version: 1, boxes: [], links: [] })).toBe("a1");
  });

  const STYLES =
    '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 40, "y": 80, "width": 160, "height": 80, "text": "Début", "color": "blue", "line": "dashed", "weight": "thick", "opacity": 50, "textSize": "large"},\n    {"id": "b2", "x": 300, "y": 80, "width": 160, "height": 80, "text": "Fin"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2", "color": "red", "weight": "medium"}\n  ],\n  "arrows": [\n    {"id": "a1", "x1": 100, "y1": 300, "x2": 300, "y2": 300, "line": "dotted", "color": "green", "weight": "thick"}\n  ]\n}\n';

  test("REQ132_AC9 : contours, opacité, taille du texte, couleur et épaisseur des traits", () => {
    const doc = lireJdiag(STYLES);
    expect(doc.boxes[0]).toMatchObject({ color: "blue", line: "dashed", weight: "thick", opacity: 50, textSize: "large" });
    expect(doc.boxes[1]).toMatchObject({ line: "solid", weight: "thin", opacity: 100, textSize: "normal" });
    expect(doc.links[0]).toMatchObject({ color: "red", weight: "medium" });
    expect(doc.arrows[0]).toMatchObject({ line: "dotted", color: "green", weight: "thick" });
    expect(lireJdiag(DEUX).links[0]).toMatchObject({ color: "default", weight: "thin" });
    expect(ecrireJdiag(doc)).toBe(STYLES);
    const explicite = STYLES.replace('"text": "Fin"', '"text": "Fin", "weight": "thin", "opacity": 100, "textSize": "normal"');
    expect(ecrireJdiag(lireJdiag(explicite))).toBe(STYLES);
  });

  test.each([
    ['"weight": "huge"'],
    ['"opacity": 30'],
    ['"opacity": "50"'],
    ['"textSize": "tiny"'],
  ])("REQ132_AC10 : boîte illisible %s", (extra) => {
    expect(lireJdiag(`{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": "", ${extra}}], "links": []}`)).toBeNull();
  });

  test.each([
    doc7('{"id": "l1", "from": "b1", "to": "b2", "color": "pink"}', "[]"),
    doc7("", '[{"id": "a1", "x1": 0, "y1": 0, "x2": 0, "y2": 0, "weight": 2}]'),
  ])("REQ132_AC10 : lien ou flèche illisible %s", (texte) => {
    expect(lireJdiag(texte)).toBeNull();
  });

  const SPANS =
    '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 40, "y": 80, "width": 160, "height": 80, "text": "Début du flux", "spans": [{"start": 0, "end": 5, "bold": true, "color": "red"}, {"start": 9, "end": 13, "italic": true, "underline": true, "strike": true}]},\n    {"id": "b2", "x": 300, "y": 80, "width": 160, "height": 80, "text": "Fin"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2", "color": "red", "text": "par mail", "spans": [{"start": 4, "end": 8, "bold": true}], "textSize": "large"}\n  ]\n}\n';

  test("REQ132_AC12 : parties du texte et texte d'un lien, texte exact, relu et réécrit à l'identique", () => {
    const doc = lireJdiag(SPANS);
    expect(doc.boxes[0].spans).toEqual([
      { start: 0, end: 5, bold: true, color: "red" },
      { start: 9, end: 13, italic: true, underline: true, strike: true },
    ]);
    expect(doc.boxes[1].spans).toEqual([]);
    expect(doc.links[0]).toMatchObject({ text: "par mail", textSize: "large", spans: [{ start: 4, end: 8, bold: true }] });
    expect(lireJdiag(DEUX).links[0]).toMatchObject({ text: "", spans: [], textSize: "normal" });
    expect(ecrireJdiag(doc)).toBe(SPANS);
  });

  test("REQ132_AC13 : normalisation, lien sans texte, caractères hors plan de base", () => {
    const autre = SPANS.replace(
      '"spans": [{"start": 0, "end": 5, "bold": true, "color": "red"}, {"start": 9, "end": 13, "italic": true, "underline": true, "strike": true}]',
      '"spans": [{"start": 9, "end": 13, "strike": true, "italic": true, "underline": true, "bold": false, "color": "default"}, {"start": 6, "end": 8, "italic": false}, {"start": 2, "end": 5, "bold": true, "color": "red"}, {"start": 0, "end": 2, "color": "red", "bold": true, "color2": 1}]',
    )
      .replace('"text": "Fin"}', '"text": "Fin", "spans": []}')
      .replace('"color": "red", "text": "par mail"', '"color": "red", "text": "par mail", "color": "red"');
    expect(autre).not.toBe(SPANS);
    const doc = lireJdiag(autre);
    expect(doc).not.toBeNull();
    expect(ecrireJdiag(doc)).toBe(SPANS);
    const vide = lireJdiag(SPANS.replace('"text": "par mail", "spans": [{"start": 4, "end": 8, "bold": true}]', '"text": ""'));
    expect(vide.links[0].text).toBe("");
    expect(ecrireJdiag(vide)).not.toContain('"text": ""');
    expect(ecrireJdiag(vide)).not.toContain('"spans": [{"start": 4');
    const emoji = '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": "A😀B", "spans": [{"start": 2, "end": 3, "bold": true}]}], "links": []}';
    const d = lireJdiag(emoji);
    expect(d.boxes[0].spans).toEqual([{ start: 2, end: 3, bold: true }]);
    expect(ecrireJdiag(d)).toBe('{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": "A😀B", "spans": [{"start": 2, "end": 3, "bold": true}]}\n  ],\n  "links": []\n}\n');
    expect(normaliserSpans("A😀B", [{ start: 0, end: 4 }])).toBeNull();
    expect(normaliserSpans("abcd", [{ start: 2, end: 4, bold: true }, { start: 0, end: 2, bold: true }])).toEqual([{ start: 0, end: 4, bold: true }]);
    expect(normaliserSpans("abcd", undefined)).toEqual([]);
  });

  test.each([
    ["boîte", '"text": "Début du flux", "spans": [{"start": 0, "end": 14, "bold": true}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": 5, "end": 5, "bold": true}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": -1, "end": 3, "bold": true}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": 0, "end": 5, "bold": true}, {"start": 3, "end": 8, "italic": true}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": 0, "end": 5, "bold": "yes"}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": 0, "end": 5, "color": "pink"}]'],
    ["boîte", '"text": "Début du flux", "spans": [{"start": 1.5, "end": 5, "bold": true}]'],
    ["boîte", '"text": "Début du flux", "spans": {}'],
    ["boîte", '"text": "Début du flux", "spans": [3]'],
    ["lien", '"text": 3'],
    ["lien", '"text": "mail", "textSize": "tiny"'],
    ["lien", '"spans": [{"start": 0, "end": 1, "bold": true}]'],
  ])("REQ132_AC14 : %s illisible %s", (genre, extra) => {
    const boite = (id, e) => `{"id": "${id}", "x": 0, "y": 0, "width": 1, "height": 1, ${e}}`;
    const b1 = genre === "boîte" ? boite("b1", extra) : boite("b1", '"text": ""');
    const lien = genre === "lien" ? `{"id": "l1", "from": "b1", "to": "b2", ${extra}}` : "";
    const texte = `{"version": 1, "boxes": [${b1}, ${boite("b2", '"text": ""')}], "links": [${lien}]}`;
    expect(lireJdiag(texte)).toBeNull();
  });
});

describe("REQ132_AC20 : bouts de lien écartés du milieu", () => {
  const fichier = (extra) =>
    `{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 400, "text": ""},\n    {"id": "b2", "x": 320, "y": 0, "width": 160, "height": 80, "text": ""}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2"${extra}}\n  ]\n}\n`;
  const COTES = ', "fromSide": "right", "toSide": "left"';
  const reecrit = (extra) => ecrireJdiag(lireJdiag(fichier(extra)));

  test("lu puis réécrit à l'identique, les écarts juste après toSide", () => {
    for (const extra of [`${COTES}, "fromOffset": -160, "route": "orthogonal"`, `${COTES}, "toOffset": 12.5`, `${COTES}, "fromOffset": -160, "toOffset": 20, "route": "curved"`]) {
      expect(reecrit(extra)).toBe(fichier(extra));
    }
    expect(lireJdiag(fichier(`${COTES}, "fromOffset": -160`)).links[0].fromOffset).toBe(-160);
  });

  test.each([
    ["à 0", `${COTES}, "fromOffset": 0, "toOffset": 0`, COTES],
    ["bout au centre", ', "fromSide": "center", "toSide": "left", "fromOffset": 5', ', "fromSide": "center", "toSide": "left"'],
    ["arrivée au centre", ', "fromSide": "right", "toSide": "center", "toOffset": 5', ', "fromSide": "right", "toSide": "center"'],
    ["sans côtés", ', "fromOffset": -160', ""],
  ])("ignoré et non réécrit : %s", (nom, extra, attendu) => {
    expect(reecrit(extra)).toBe(fichier(attendu));
    expect(lireJdiag(fichier(extra)).links[0].fromOffset).toBeUndefined();
    expect(lireJdiag(fichier(extra)).links[0].toOffset).toBeUndefined();
  });

  test("un écart posé sur un document sans côté ou au centre n'est pas écrit", () => {
    const doc = lireJdiag(fichier(""));
    doc.links[0].fromOffset = 3;
    expect(ecrireJdiag(doc)).toBe(fichier(""));
  });

  test.each([`"fromOffset": "3"`, `"toOffset": null`, `"fromOffset": 1e999`])("illisible : %s", (p) => {
    expect(lireJdiag(fichier(`${COTES}, ${p}`))).toBeNull();
    expect(lireJdiag(fichier(`, ${p}`))).toBeNull();
  });
});

describe("REQ132_AC17 : points de passage d'un lien coudé", () => {
  const lien = (extra) => `{"id": "l1", "from": "b1", "to": "b2", ${extra}}`;
  const fichier = (l) =>
    `{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 80, "text": ""},\n    {"id": "b2", "x": 480, "y": 0, "width": 160, "height": 80, "text": ""}\n  ],\n  "links": [\n    ${l}\n  ]\n}\n`;
  const BASE = '"fromSide": "top", "toSide": "top", "route": "orthogonal", "points": [[80, -56], [560, -56]]';

  test("lu puis réécrit à l'identique, points juste après route", () => {
    const texte = fichier(lien(BASE));
    const doc = lireJdiag(texte);
    expect(doc.links[0].points).toEqual([[80, -56], [560, -56]]);
    expect(ecrireJdiag(doc)).toBe(texte);
    const avecBouts = fichier(lien(`${BASE}, "ends": "both"`));
    expect(ecrireJdiag(lireJdiag(avecBouts))).toBe(avecBouts);
  });

  test.each([
    ["route direct", '"fromSide": "top", "toSide": "top", "route": "direct", "points": [[80, -56]]', '"fromSide": "top", "toSide": "top"'],
    ["toSide center", '"fromSide": "top", "toSide": "center", "route": "orthogonal", "points": [[80, -56]]', '"fromSide": "top", "toSide": "center", "route": "orthogonal"'],
    ["sans côtés", '"route": "orthogonal", "points": [[80, -56]]', '"route": "orthogonal"'],
    ["liste vide", '"fromSide": "top", "toSide": "top", "route": "orthogonal", "points": []', '"fromSide": "top", "toSide": "top", "route": "orthogonal"'],
  ])("ignoré et non réécrit : %s", (_, entree, sortie) => {
    const doc = lireJdiag(fichier(lien(entree)));
    expect(doc.links[0].points).toBeUndefined();
    expect(ecrireJdiag(doc)).toBe(fichier(lien(sortie)));
  });

  test.each(["{}", "[[1]]", '[["1", 2]]', "[[1, 2, 3]]", "3"])("illisible : points %s", (p) => {
    expect(lireJdiag(fichier(lien(`"fromSide": "top", "toSide": "top", "route": "orthogonal", "points": ${p}`)))).toBeNull();
  });

  test("un demi s'écrit 0.5, un entier sans .0", () => {
    const doc = lireJdiag(fichier(lien(BASE.replace("[[80, -56], [560, -56]]", "[[80.0, -56.5]]"))));
    expect(ecrireJdiag(doc)).toContain('"points": [[80, -56.5]]');
  });
});

describe("REQ132_AC18 : point d'un lien courbe", () => {
  const lien = (extra) => `{"id": "l1", "from": "b1", "to": "b2", ${extra}}`;
  const fichier = (l) =>
    `{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 80, "text": ""},\n    {"id": "b2", "x": 480, "y": 0, "width": 160, "height": 80, "text": ""}\n  ],\n  "links": [\n    ${l}\n  ]\n}\n`;
  const COURBE = '"fromSide": "top", "toSide": "top", "route": "curved"';

  test("un point gardé et réécrit à l'identique, juste après route", () => {
    const texte = fichier(lien(`${COURBE}, "points": [[320, -90]]`));
    expect(lireJdiag(texte).links[0].points).toEqual([[320, -90]]);
    expect(ecrireJdiag(lireJdiag(texte))).toBe(texte);
  });

  test.each([
    ["deux points", `${COURBE}, "points": [[1, 2], [3, 4]]`, COURBE],
    ["liste vide", `${COURBE}, "points": []`, COURBE],
    ["toSide center", '"fromSide": "top", "toSide": "center", "route": "curved", "points": [[1, 2]]', '"fromSide": "top", "toSide": "center", "route": "curved"'],
    ["sans côtés", '"route": "curved", "points": [[1, 2]]', '"route": "curved"'],
  ])("ignoré et non réécrit : %s", (_, entree, sortie) => {
    const doc = lireJdiag(fichier(lien(entree)));
    expect(doc.links[0].points).toBeUndefined();
    expect(ecrireJdiag(doc)).toBe(fichier(lien(sortie)));
  });

  test("points illisible : refus", () => {
    expect(lireJdiag(fichier(lien(`${COURBE}, "points": [["1", 2]]`)))).toBeNull();
  });
});

describe("REQ147_AC10 : texte de lien blanc", () => {
  const doc = (text) =>
    `{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": ""}, {"id": "b2", "x": 9, "y": 0, "width": 1, "height": 1, "text": ""}], "links": [{"id": "l1", "from": "b1", "to": "b2", "text": ${JSON.stringify(text)}, "spans": [{"start": 0, "end": 1, "bold": true}]}]}`;
  test("lireJdiag rend un texte vide et aucune partie", () => {
    for (const t of ["  \n", "\t \n"]) {
      const l = lireJdiag(doc(t)).links[0];
      expect(l.text).toBe("");
      expect(l.spans).toEqual([]);
    }
    expect(lireJdiag(doc(" par mail ")).links[0].text).toBe(" par mail ");
  });
  test("ecrireJdiag n'écrit ni text ni spans", () => {
    const d = lireJdiag(doc(" par mail "));
    d.links[0].text = "  \n";
    d.links[0].spans = [{ start: 0, end: 1, bold: true }];
    const f = ecrireJdiag(d);
    expect(f).toContain('{"id": "l1", "from": "b1", "to": "b2"}');
    expect(f).not.toContain("spans");
    d.links[0].text = " par mail ";
    expect(ecrireJdiag(d)).toContain('"text": " par mail "');
  });

  const boiteJ = (extra) => `{"id": "b1", "x": 0, "y": 0, "width": 100, "height": 100, "text": "a"${extra}}`;
  const docJ = (...boites) => `{\n  "version": 1,\n  "boxes": [\n    ${boites.join(",\n    ")}\n  ],\n  "links": []\n}\n`;

  test("REQ150_AC7 : align et valign, défaut selon la forme, écriture à l'identique", () => {
    const ecrit = docJ(boiteJ(', "textSize": "large", "align": "right", "valign": "bottom"'), boiteJ(', "shape": "database"').replace("b1", "b2"), boiteJ(', "shape": "database", "valign": "middle"').replace("b1", "b3"));
    const doc = lireJdiag(ecrit);
    expect(doc.boxes[0]).toMatchObject({ align: "right", valign: "bottom" });
    expect(doc.boxes[1]).toMatchObject({ align: "center", valign: "top" });
    expect(doc.boxes[2]).toMatchObject({ align: "center", valign: "middle" });
    expect(ecrireJdiag(doc)).toBe(ecrit);
    // Valeur par défaut de la forme écrite à la main : relue, non réécrite.
    const explicite = docJ(boiteJ(', "align": "center", "valign": "middle"'), boiteJ(', "shape": "cloud", "valign": "top"').replace("b1", "b2"));
    expect(ecrireJdiag(lireJdiag(explicite))).toBe(docJ(boiteJ(""), boiteJ(', "shape": "cloud"').replace("b1", "b2")));
    // Un rectangle en haut écrit "top", un symbole en bas écrit "bottom".
    expect(ecrireJdiag(lireJdiag(docJ(boiteJ(', "valign": "top"'))))).toContain('"valign": "top"');
    expect(ecrireJdiag({ version: 1, links: [], boxes: [{ id: "b1", x: 0, y: 0, width: 1, height: 1, text: "", shape: "cloud", valign: "top" }] })).not.toContain("valign");
  });

  test("REQ150_AC7 : positionTexte donne la position effective", () => {
    expect(positionTexte({ shape: "rectangle" })).toEqual({ align: "center", valign: "middle" });
    expect(positionTexte({})).toEqual({ align: "center", valign: "middle" });
    expect(positionTexte({ shape: "server" })).toEqual({ align: "center", valign: "top" });
    expect(positionTexte({ shape: "server", valign: "middle", align: "left" })).toEqual({ align: "left", valign: "middle" });
    expect(positionTexte({ shape: "ellipse", valign: "bottom", align: "right" })).toEqual({ align: "right", valign: "bottom" });
  });

  test.each([['"align": "justify"'], ['"align": 1'], ['"valign": "center"'], ['"valign": null']])("REQ150_AC7 : boîte illisible %s", (extra) => {
    expect(lireJdiag(docJ(boiteJ(", " + extra)))).toBeNull();
  });

  test("REQ150_AC7 : align et valign d'un lien ou d'une flèche libre sont ignorés", () => {
    const texte =
      '{"version": 1, "boxes": [{"id": "b1", "x": 0, "y": 0, "width": 1, "height": 1, "text": ""}], "links": [{"id": "l1", "from": "b1", "to": "b1", "align": "left", "valign": "top"}], "arrows": [{"id": "a1", "x1": 0, "y1": 0, "x2": 1, "y2": 1, "align": "zzz"}]}';
    const doc = lireJdiag(texte);
    expect(doc).not.toBeNull();
    expect(ecrireJdiag(doc)).not.toContain("align");
  });

  test("REQ151_AC1_model_apres_version_echappements_et_relecture", () => {
    const model = 'Flux : "Début" \\ 😀\nSuite.';
    const texte = ecrireJdiag({ ...lireJdiag(DEUX), model });
    expect(texte).toBe(DEUX.replace('"version": 1,\n', `"version": 1,\n  "model": ${JSON.stringify(model)},\n`));
    expect(lireJdiag(texte).model).toBe(model);
    expect(ecrireJdiag(lireJdiag(texte))).toBe(texte);
    const apres = '{"boxes": [], "links": [], "model": "m", "version": 1}';
    expect(ecrireJdiag(lireJdiag(apres))).toBe('{\n  "version": 1,\n  "model": "m",\n  "boxes": [],\n  "links": []\n}\n');
    expect(lireJdiag(DEUX)).not.toHaveProperty("model");
  });

  test("REQ151_AC3_model_non_texte_refuse_vide_non_reecrit", () => {
    expect(lireJdiag('{"version": 1, "model": 3, "boxes": [], "links": []}')).toBeNull();
    expect(lireJdiag('{"version": 1, "model": ["a"], "boxes": [], "links": []}')).toBeNull();
    for (const m of ["", "  \n "]) {
      const doc = lireJdiag(`{"version": 1, "model": ${JSON.stringify(m)}, "boxes": [], "links": []}`);
      expect(doc).not.toBeNull();
      expect(ecrireJdiag(doc)).toBe(VIDE);
    }
  });

  // Mêmes cas que `req132_ac19_…` de `jdiag.rs`.
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const imageJ = (extra) => `{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 40, "y": 80, "width": 60, "height": 30, "text": ""${extra}},\n    {"id": "b2", "x": 300, "y": 80, "width": 160, "height": 80, "text": "Fin"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2"}\n  ]\n}\n`;

  test("REQ132_AC19 : une image reliée se relit et se réécrit à l'identique", () => {
    for (const image of [PNG, "data:image/jpeg;base64,AAA=", "data:image/gif;base64,AAAA", "data:image/webp;base64,AA+/", `data:image/png;base64,${"A".repeat(4 * 1024 * 1024)}`]) {
      const texte = imageJ(`, "shape": "image", "image": "${image}"`);
      const doc = lireJdiag(texte);
      expect(estImage(doc.boxes[0])).toBe(true);
      expect(estImage(doc.boxes[1])).toBe(false);
      expect(doc.boxes[0].image === image).toBe(true);
      expect(ecrireJdiag(doc) === texte).toBe(true);
    }
    // La clé `image` s'écrit la dernière, et pour la seule forme "image".
    const desordre = imageJ(`, "image": "${PNG}", "color": "blue", "shape": "image"`);
    expect(ecrireJdiag(lireJdiag(desordre))).toBe(imageJ(`, "shape": "image", "color": "blue", "image": "${PNG}"`));
    expect(ecrireJdiag(lireJdiag(imageJ(`, "image": "${PNG}"`)))).toBe(imageJ(""));
  });

  test.each([
    [""],
    [', "image": 3'],
    [', "image": "https://exemple.org/x.png"'],
    [', "image": "data:image/svg+xml;base64,PHN2Zy8+"'],
    [', "image": "data:image/png;base64,@@"'],
    [', "image": "data:image/png;base64,@@@@"'],
    [', "image": "data:image/png;base64,"'],
    [', "image": "data:image/png;base64,AAAAA"'],
    [', "image": "data:image/png;base64,A==="'],
    [', "image": "data:image/png;base64,AA=A"'],
    [', "image": " data:image/png;base64,AAAA"'],
  ])("REQ132_AC19 : image illisible %s", (extra) => {
    expect(lireJdiag(imageJ(`, "shape": "image"${extra}`))).toBeNull();
  });
});
