import { describe, expect, test } from "vitest";
import { ajusterCourbe, ajusterSegment, finirAjustement, poigneesSegments } from "./tableau-ajustement.js";
import { geometrieLien } from "./tableau-calculs.js";

const boite = (id, x, y) => ({ id, x, y, width: 160, height: 80, shape: "rectangle" });
const doc = (lien) => ({ boxes: [boite("b1", 0, 0), boite("b2", 400, 200)], links: [lien], arrows: [] });
const base = { id: "l1", from: "b1", to: "b2", route: "orthogonal", fromSide: "right", toSide: "left" };
const polyligne = (d, l) => (geometrieLien(d, l, 1).entier.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

describe("tableau-ajustement", () => {
  test("REQ244_AC1 : trois poignées, segment glissé, voisins à angle droit", () => {
    const d = doc(base);
    expect(poigneesSegments(d, base, 1)).toEqual([
      { x: 220, y: 40, sens: "horizontal", rang: 0 },
      { x: 280, y: 140, sens: "vertical", rang: 1 },
      { x: 340, y: 240, sens: "horizontal", rang: 2 },
    ]);
    const l = ajusterSegment(d, base, 1, { x: 340, y: 170 });
    expect(l.points).toEqual([[340, 40], [340, 240]]);
    expect(polyligne(doc(l), l)).toEqual([160, 40, 340, 40, 340, 240, 400, 240]);
    expect(finirAjustement(doc(l), l).points).toEqual([[340, 40], [340, 240]]);
  });

  test("REQ244_AC2 : segment de bout, sortie de 16 px et segment nouveau ; borne de l'entrée", () => {
    const d = doc(base);
    const l = ajusterSegment(d, base, 0, { x: 220, y: 140 });
    expect(l.points).toEqual([[176, 40], [176, 140], [280, 140], [280, 240]]);
    expect(polyligne(doc(l), l)).toEqual([160, 40, 176, 40, 176, 140, 280, 140, 280, 240, 400, 240]);
    expect(ajusterSegment(d, base, 1, { x: 395, y: 140 }).points).toEqual([[384, 40], [384, 240]]);
    expect(ajusterSegment(d, base, 1, { x: 100, y: 140 }).points).toEqual([[176, 40], [176, 240]]);
  });

  test("REQ244_AC3 : la marche de moins de 16 px est fusionnée au lâcher seulement", () => {
    const d = doc(base);
    const l = ajusterSegment(d, base, 0, { x: 220, y: 230 });
    expect(l.points).toEqual([[176, 40], [176, 230], [280, 230], [280, 240]]);
    expect(finirAjustement(doc(l), l).points).toEqual([[176, 40], [176, 240]]);
  });

  test("REQ244_AC4 : la courbe a une poignée au milieu et passe par le pointeur", () => {
    const c = { ...base, route: "curved" };
    const [h] = poigneesSegments(doc(c), c, 1);
    expect(h).toMatchObject({ sens: "courbe", rang: 0 });
    const l = ajusterCourbe(doc(c), c, { x: 200.2, y: 200 });
    expect(l.points).toEqual([[200, 200]]);
    const [m] = poigneesSegments(doc(l), l, 1);
    expect(Math.abs(m.x - 200)).toBeLessThan(1);
    expect(Math.abs(m.y - 200)).toBeLessThan(1);
  });

  test("REQ244_AC5 : pas de poignée sur un lien droit ; côtés fixés sans côté ou au centre", () => {
    const droit = { ...base, route: "direct" };
    expect(poigneesSegments(doc(droit), droit, 1)).toEqual([]);
    const sans = { id: "l1", from: "b1", to: "b2", route: "orthogonal" };
    const l = ajusterSegment(doc(sans), sans, 1, { x: 340, y: 170 });
    expect(l).toMatchObject({ fromSide: "right", toSide: "left", points: [[340, 40], [340, 240]] });
    const centre = { ...base, route: "curved", toSide: "center" };
    expect(ajusterCourbe(doc(centre), centre, { x: 200, y: 200 })).toMatchObject({ fromSide: "right", toSide: "left" });
  });

  test("REQ244_AC8 : un segment de moins de 24 px à l'écran n'a pas de poignée", () => {
    const l = { ...base, points: [[176, 40], [176, 140], [280, 140], [280, 240]] };
    const rangs = (z) => poigneesSegments(doc(l), l, z).map((h) => h.rang);
    expect(rangs(1)).toEqual([1, 2, 3, 4]);
    expect(rangs(2)).toEqual([0, 1, 2, 3, 4]);
  });
});
