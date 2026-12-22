import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  connecteurProche,
  connecteursAffiches,
  connecteurs,
  cotesProches,
  cranVoisin,
  dansRectangle,
  extremitesFleche,
  fusionnerMarches,
  geometrieLien,
  milieuTrace,
  epaisseur,
  pointe,
  tirets,
  pointSortie,
  pointSurBord,
  rectangleFleche,
  rectangleGroupe,
  toutAfficher,
  trace,
  voirObjet,
  zoneTexte,
  zoomerAutour,
} from "./tableau-calculs.js";

const boite = (x, y, width = 160, height = 80) => ({ x, y, width, height });

describe("tableau-calculs", () => {
  test("REQ130_AC1 : la flèche va d'un bord à l'autre sur la droite des centres", () => {
    const { depart, arrivee } = extremitesFleche(boite(40, 80), boite(300, 80));
    expect(depart).toEqual({ x: 200, y: 120 });
    expect(arrivee).toEqual({ x: 300, y: 120 });
    const d = extremitesFleche(boite(0, 0, 100, 100), boite(0, 300, 100, 100));
    expect(d.depart).toEqual({ x: 50, y: 100 });
    expect(d.arrivee).toEqual({ x: 50, y: 300 });
    expect(pointSortie(boite(0, 0, 100, 100), 200, 200)).toEqual({ x: 100, y: 100 });
  });

  test("REQ130_AC7 : deux flèches de sens contraires sont décalées de 4 px sur leur droite", () => {
    const a = boite(40, 80);
    const b = boite(300, 80);
    const aller = extremitesFleche(a, b, 4);
    const retour = extremitesFleche(b, a, 4);
    expect(aller.depart.y).toBe(124);
    expect(aller.arrivee.y).toBe(124);
    expect(retour.depart.y).toBe(116);
    expect(retour.arrivee.y).toBe(116);
    expect(aller.depart.x).toBe(200);
  });

  test("REQ131_AC3 : crans de zoom", () => {
    expect(cranVoisin(1, 1)).toBe(1.25);
    expect(cranVoisin(1.25, -1)).toBe(1);
    expect(cranVoisin(1.13, 1)).toBe(1.25);
    expect(cranVoisin(1.13, -1)).toBe(1);
    expect(cranVoisin(4, 1)).toBe(4);
    expect(cranVoisin(0.25, -1)).toBe(0.25);
    let z = 1;
    const monte = [];
    for (let i = 0; i < 5; i++) monte.push((z = cranVoisin(z, 1)));
    expect(monte).toEqual([1.25, 1.5, 2, 3, 4]);
    z = 1;
    const descend = [];
    for (let i = 0; i < 3; i++) descend.push((z = cranVoisin(z, -1)));
    expect(descend).toEqual([0.75, 0.5, 0.25]);
  });

  test("REQ131_AC2 : le point sous le pointeur ne bouge pas, zoom borné", () => {
    const vue = { x: 100, y: 50, zoom: 1 };
    const v = zoomerAutour(vue, 1.1, 300, 200);
    expect(v.zoom).toBe(1.1);
    expect(400 - (v.x + 300 / v.zoom)).toBeCloseTo(0, 6);
    expect(250 - (v.y + 200 / v.zoom)).toBeCloseTo(0, 6);
    expect(zoomerAutour(vue, 9, 0, 0).zoom).toBe(4);
    expect(zoomerAutour(vue, 0.01, 0, 0).zoom).toBe(0.25);
  });

  test("REQ131_AC4 : tout afficher", () => {
    const taille = { largeur: 1200, hauteur: 900 };
    expect(toutAfficher([], taille)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(toutAfficher([boite(0, 0), boite(200, 0)], taille).zoom).toBe(1);
    const loin = toutAfficher([boite(0, 0), boite(3000, 2000)], taille);
    expect(loin.zoom).toBeCloseTo(Math.min((1200 - 64) / 3160, (900 - 64) / 2080), 9);
    const gauche = (0 - loin.x) * loin.zoom;
    const droite = 1200 - (3160 - loin.x) * loin.zoom;
    const haut = (0 - loin.y) * loin.zoom;
    const bas = 900 - (2080 - loin.y) * loin.zoom;
    expect(Math.min(gauche, droite, haut, bas)).toBeGreaterThanOrEqual(31.999);
    expect(Math.abs(gauche - droite)).toBeLessThan(1e-6);
    expect(Math.abs(haut - bas)).toBeLessThan(1e-6);
    expect(toutAfficher([boite(0, 0), boite(100000, 0)], taille).zoom).toBe(0.25);
  });

  test("REQ137_AC12 : rectangle du groupe des boîtes et flèches libres choisies, sans les liens", () => {
    const doc = { boxes: [{ id: "b1", ...boite(40, 80) }, { id: "b2", ...boite(300, 80) }], links: [{ id: "l1", from: "b1", to: "b2" }], arrows: [{ id: "a1", x1: 300, y1: 300, x2: 10, y2: 20 }] };
    expect(rectangleGroupe(doc, ["b1", "b2", "l1"])).toEqual({ x: 40, y: 80, width: boite(300, 80).x + boite(300, 80).width - 40, height: boite(0, 0).height });
    expect(rectangleGroupe(doc, ["b1", "a1"])).toEqual({ x: 10, y: 20, width: 290, height: 280 });
    expect(rectangleGroupe(doc, ["l1", "absent"])).toBeNull();
  });

  test("REQ131 : un objet hors de la vue y revient à 24 px du bord", () => {
    const taille = { largeur: 800, hauteur: 600 };
    const vue = { x: 0, y: 0, zoom: 1 };
    expect(voirObjet(vue, taille, boite(100, 100))).toEqual(vue);
    expect(voirObjet(vue, taille, boite(1000, 100))).toEqual({ x: 1000 + 160 - 800 + 24, y: 0, zoom: 1 });
    expect(voirObjet(vue, taille, boite(-500, 700)).x).toBe(-524);
    expect(voirObjet(vue, taille, boite(-500, 700)).y).toBe(700 + 80 - 600 + 24);
    expect(voirObjet({ x: 0, y: 0, zoom: 2 }, taille, boite(500, 0)).x).toBe(660 - 400 + 12);
  });

  const debut = boite(40, 80);
  const fin = boite(300, 280);
  const doc = (links) => ({ boxes: [{ id: "b1", ...debut }, { id: "b2", ...fin }], links, arrows: [] });
  const bouts = (de, vers, cd, ca) => ({
    depart: { point: connecteurs(de)[cd], cote: cd },
    arrivee: { point: connecteurs(vers)[ca], cote: ca },
  });
  const segmentsOrthogonaux = (d) => {
    const pts = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
    return pts.slice(1).map((p, i) => ({ de: pts[i], vers: p }));
  };

  test("REQ130_AC1 : connecteurs au milieu des côtés, lien right vers left", () => {
    const c = connecteurs(boite(40, 80));
    expect(c).toEqual({ top: { x: 120, y: 80 }, right: { x: 200, y: 120 }, bottom: { x: 120, y: 160 }, left: { x: 40, y: 120 } });
    expect(connecteurProche(boite(40, 80), { x: 210, y: 130 })).toBe("right");
    expect(connecteurProche(boite(40, 80), { x: 100, y: 90 })).toBe("top");
    const g = geometrieLien(doc([]), { id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left" }, 1);
    expect(g.debut.point).toEqual({ x: 200, y: 120 });
    expect(g.fin.point).toEqual({ x: 300, y: 320 });
    expect(g.d.startsWith("M 200 120")).toBe(true);
  });

  test("REQ130_AC7 : le décalage de 4 px des deux sens contraires est gardé", () => {
    const b = [{ id: "b1", ...boite(40, 80) }, { id: "b2", ...boite(300, 80) }];
    const links = [{ id: "l1", from: "b1", to: "b2" }, { id: "l2", from: "b2", to: "b1" }];
    const d = { boxes: b, links, arrows: [] };
    expect(geometrieLien(d, links[0], 1).debut.point).toEqual({ x: 200, y: 124 });
    expect(geometrieLien(d, links[1], 1).debut.point).toEqual({ x: 300, y: 116 });
    const seul = { boxes: b, links: [links[0]], arrows: [] };
    expect(geometrieLien(seul, links[0], 1).debut.point).toEqual({ x: 200, y: 120 });
  });

  test("REQ134_AC4 : le bout d'un lien est sur le bord de l'ellipse et du losange", () => {
    const rect = boite(0, 0, 100, 100);
    const cercle = { ...boite(300, 0, 100, 100), shape: "ellipse" };
    const losange = { ...boite(300, 300, 160, 100), shape: "diamond" };
    const p = pointSurBord(cercle, { x: 50, y: 50 });
    expect(p.x).toBeCloseTo(300, 0);
    const c = { x: 350, y: 50 };
    const diag = pointSurBord(cercle, { x: 350 + 100, y: 150 });
    expect(Math.hypot((diag.x - c.x) / 50, (diag.y - c.y) / 50)).toBeCloseTo(1, 6);
    const l = pointSurBord(losange, { x: 0, y: 350 });
    expect(l).toEqual({ x: 300, y: 350 });
    const l2 = pointSurBord(losange, { x: 380 + 80, y: 350 + 50 });
    expect(Math.abs(l2.x - 380) / 80 + Math.abs(l2.y - 350) / 50).toBeCloseTo(1, 6);
    const d = { boxes: [{ id: "r", ...rect }, { id: "c", ...cercle }, { id: "x", ...losange }], links: [], arrows: [] };
    const g = geometrieLien(d, { id: "l", from: "r", to: "c" }, 1);
    expect(g.fin.point.x).toBeCloseTo(300 - 0, 0);
    const g2 = geometrieLien(d, { id: "l", from: "r", to: "x" }, 1);
    const q = g2.fin.point;
    expect(Math.abs(q.x - 380) / 80 + Math.abs(q.y - 350) / 50).toBeCloseTo(1, 6);
    expect(pointSurBord(rect, { x: 200, y: 200 })).toEqual({ x: 100, y: 100 });
    expect(pointSurBord({ ...rect, shape: "note" }, { x: 200, y: 50 })).toEqual({ x: 100, y: 50 });
  });

  test("REQ134_AC7 : zone du texte d'un cercle et d'un losange", () => {
    const z = zoneTexte({ ...boite(0, 0, 100, 100), shape: "ellipse" });
    expect(z.width).toBeCloseTo(70.7, 1);
    expect(z.height).toBeCloseTo(70.7, 1);
    expect(z.x).toBeCloseTo(14.6, 1);
    expect(zoneTexte({ ...boite(0, 0, 160, 100), shape: "diamond" })).toEqual({ x: 40, y: 25, width: 80, height: 50 });
    expect(zoneTexte({ ...boite(10, 20, 160, 80), shape: "rounded" })).toEqual({ x: 10, y: 20, width: 160, height: 80 });
  });

  test("REQ135_AC1 : tracé coudé, segments horizontaux et verticaux, sortie et entrée horizontales", () => {
    const t = trace({ route: "orthogonal", ...bouts(debut, fin, "right", "left") });
    const segs = segmentsOrthogonaux(t.d);
    expect(segs.length).toBe(3);
    for (const s of segs) expect(s.de.x === s.vers.x || s.de.y === s.vers.y).toBe(true);
    expect(segs[0].de).toEqual({ x: 200, y: 120 });
    expect(segs[0].de.y).toBe(segs[0].vers.y);
    expect(segs[2].vers).toEqual({ x: 300, y: 320 });
    expect(segs[2].de.y).toBe(segs[2].vers.y);
    expect(segs[0].vers.x).toBe(250);
    // côtés perpendiculaires : un seul coude
    const p = trace({ route: "orthogonal", ...bouts(debut, fin, "right", "top") });
    expect(segmentsOrthogonaux(p.d).length).toBe(2);
    // côtés trop proches : au moins 16 px à la sortie et à l'entrée
    const proche = trace({ route: "orthogonal", ...bouts(boite(0, 0), boite(180, 100), "right", "left") });
    const s = segmentsOrthogonaux(proche.d);
    expect(s[0].vers.x - s[0].de.x).toBeGreaterThanOrEqual(16);
    const dernier = s[s.length - 1];
    expect(dernier.vers.x - dernier.de.x).toBeGreaterThanOrEqual(16);
  });

  test("REQ135_AC1_AC7 : sortie et entrée de 16 px dans le sens de la normale, y compris en repli", () => {
    const sens = (s, nx, ny) => (s.vers.x - s.de.x) * nx + (s.vers.y - s.de.y) * ny;
    const cas = [
      [{ x: 200, y: 120 }, "right", { x: 150, y: 300 }, "top", [1, 0], [0, 1]],
      [{ x: 200, y: 120 }, "right", { x: 300, y: 60 }, "top", [1, 0], [0, 1]],
      [{ x: 200, y: 120 }, "right", { x: 150, y: 120 }, "left", [1, 0], [1, 0]],
    ];
    for (const [pa, ca, pb, cb, n1, n2] of cas) {
      const t = trace({ route: "orthogonal", depart: { point: pa, cote: ca }, arrivee: { point: pb, cote: cb } });
      const segs = segmentsOrthogonaux(t.d);
      for (const s of segs) expect(s.de.x === s.vers.x || s.de.y === s.vers.y).toBe(true);
      expect(sens(segs[0], n1[0], n1[1])).toBeGreaterThanOrEqual(16);
      // l'arrivée va dans le sens opposé à la normale sortante du côté d'arrivée
      expect(sens(segs[segs.length - 1], n2[0], n2[1])).toBeGreaterThanOrEqual(16);
    }
  });

  test("REQ135_AC2 : tracé courbe, et côtés les plus proches sans côté", () => {
    const t = trace({ route: "curved", ...bouts(debut, fin, "right", "left") });
    expect(t.d).toMatch(/^M 200 120 C .* 300 320$/);
    expect(t.d.split("C").length).toBe(2);
    expect(t.debut.point).toEqual({ x: 200, y: 120 });
    expect(t.fin.point).toEqual({ x: 300, y: 320 });
    const loin = geometrieLien(doc([]), { id: "l", from: "b1", to: "b2", route: "curved" }, 1);
    expect(loin.d).toContain("C");
    const dessous = [{ id: "b1", ...boite(0, 0) }, { id: "b2", ...boite(0, 300) }];
    const d = { boxes: dessous, links: [], arrows: [] };
    expect(cotesProches(dessous[0], dessous[1])).toEqual({ de: "bottom", vers: "top" });
    const g = geometrieLien(d, { id: "l", from: "b1", to: "b2", route: "orthogonal" }, 1);
    expect(g.debut.point).toEqual({ x: 80, y: 80 });
    expect(g.fin.point).toEqual({ x: 80, y: 300 });
    expect(geometrieLien(d, { id: "l", from: "b1", to: "b2", route: "curved" }, 1).d.startsWith("M 80 80 C 80 190")).toBe(true);
  });

  test("REQ130_AC11 : bout au centre, droit : pointe sur le bord, sur la droite du départ au centre", () => {
    const d = doc([]);
    const g = geometrieLien(d, { id: "l", from: "b1", to: "b2", fromSide: "right", toSide: "center" }, 1);
    // départ : milieu du côté droit de « Début » (200, 120) ; arrivée : sur le bord de « Fin », vers son centre (380, 320)
    expect(g.debut.point).toEqual({ x: 200, y: 120 });
    const p = g.fin.point;
    const cx = 380;
    const cy = 320;
    expect((p.x - 200) * (cy - 120) - (p.y - 120) * (cx - 200)).toBeCloseTo(0, 6);
    expect(Math.abs(p.x - 300) < 1e-6 || Math.abs(p.y - 280) < 1e-6 || Math.abs(p.y - 360) < 1e-6).toBe(true);
    const dedans = (q) => q.x > 300 + 1e-6 && q.x < 460 - 1e-6 && q.y > 280 + 1e-6 && q.y < 360 - 1e-6;
    const pts = [...g.entier.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
    expect(pts.some(dedans)).toBe(false);
    const depuis = geometrieLien(d, { id: "l", from: "b1", to: "b2", fromSide: "center", toSide: "top" }, 1);
    const h = depuis.debut.point;
    expect(h.y).toBeCloseTo(160, 6);
    expect((h.x - 120) * (280 - 120) - (h.y - 120) * (380 - 120)).toBeCloseTo(0, 6);
    expect(depuis.fin.point).toEqual({ x: 380, y: 280 });
    // « Fin » déplacée en (300, 480), puis en ellipse : la pointe est sur la droite de (200, 120) au centre, sur le bord
    for (const shape of [undefined, "ellipse"]) {
      const f = { id: "b2", x: 300, y: 480, width: 160, height: 80, shape };
      const dd = { boxes: [{ id: "b1", ...debut }, f], links: [], arrows: [] };
      const q = geometrieLien(dd, { id: "l", from: "b1", to: "b2", fromSide: "right", toSide: "center" }, 1).fin.point;
      expect((q.x - 200) * (520 - 120) - (q.y - 120) * (380 - 200)).toBeCloseTo(0, 6);
      const sur = shape ? ((q.x - 380) / 80) ** 2 + ((q.y - 520) / 40) ** 2 : null;
      if (shape) expect(Math.sqrt(sur)).toBeCloseTo(1, 2);
      else expect(Math.abs(q.x - 300) < 1 || Math.abs(q.y - 480) < 1).toBe(true);
    }
    // cercle
    const cercle = { boxes: [{ id: "b1", x: 0, y: 0, width: 100, height: 100, shape: "ellipse" }, { id: "b2", ...fin }], links: [], arrows: [] };
    const gc = geometrieLien(cercle, { id: "l", from: "b1", to: "b2", fromSide: "center", toSide: "left" }, 1);
    expect(Math.hypot(gc.debut.point.x - 50, gc.debut.point.y - 50)).toBeCloseTo(50, 6);
  });

  test("REQ130_AC12 : center/center = lien sans côté ; coudé : côté le plus proche de l'autre bout", () => {
    const d = doc([{ id: "l", from: "b1", to: "b2" }, { id: "m", from: "b2", to: "b1" }]);
    const centre = { id: "l", from: "b1", to: "b2", fromSide: "center", toSide: "center" };
    expect(geometrieLien(d, centre, 1)).toEqual(geometrieLien(d, { id: "l", from: "b1", to: "b2" }, 1));
    expect(geometrieLien(d, { ...centre, route: "orthogonal" }, 1)).toEqual(geometrieLien(d, { id: "l", from: "b1", to: "b2", route: "orthogonal" }, 1));
    expect(geometrieLien(d, { ...centre, route: "curved" }, 1)).toEqual(geometrieLien(d, { id: "l", from: "b1", to: "b2", route: "curved" }, 1));
    const dessousCentre = { boxes: [{ id: "b1", ...boite(0, 0) }, { id: "b2", ...boite(0, 300) }], links: [], arrows: [] };
    const ortho = { id: "l", from: "b1", to: "b2", route: "orthogonal", fromSide: "center", toSide: "center" };
    const coudeD = geometrieLien(doc([]), ortho, 1);
    expect([coudeD.debut.point, coudeD.fin.point]).toEqual([{ x: 200, y: 120 }, { x: 300, y: 320 }]);
    const coudeB = geometrieLien(dessousCentre, ortho, 1);
    expect([coudeB.debut.point, coudeB.fin.point]).toEqual([{ x: 80, y: 80 }, { x: 80, y: 300 }]);
    const sans = doc([]);
    const a = geometrieLien(sans, { id: "l", from: "b1", to: "b2", route: "orthogonal", fromSide: "center", toSide: "left" }, 1);
    const b = geometrieLien(sans, { id: "l", from: "b1", to: "b2", route: "orthogonal", fromSide: "right", toSide: "left" }, 1);
    expect(a).toEqual(b);
    const c = geometrieLien(sans, { id: "l", from: "b1", to: "b2", route: "curved", fromSide: "bottom", toSide: "center" }, 1);
    const e = geometrieLien(sans, { id: "l", from: "b1", to: "b2", route: "curved", fromSide: "bottom", toSide: "left" }, 1);
    expect(c.fin.point).toEqual({ x: 300, y: 320 });
    expect(c.d).toBe(e.d);
    const dessous = { boxes: [{ id: "b1", ...boite(0, 0) }, { id: "b2", ...boite(0, 300) }], links: [], arrows: [] };
    const g = geometrieLien(dessous, { id: "l", from: "b1", to: "b2", route: "orthogonal", fromSide: "center", toSide: "top" }, 1);
    expect(g.debut.point).toEqual({ x: 80, y: 80 });
  });

  test("REQ130_AC16 : lien au centre d'une boîte de 160 × 80, même point à tout zoom", () => {
    const d = { boxes: [{ id: "b1", ...boite(0, 0) }, { id: "b2", ...boite(400, 0) }], links: [], arrows: [] };
    for (const zoom of [0.25, 1, 4]) {
      const g = geometrieLien(d, { id: "l", from: "b1", to: "b2", fromSide: "center", toSide: "left" }, zoom);
      expect(g.debut.point).toEqual({ x: 160, y: 40 });
      expect(g.fin.point).toEqual({ x: 400, y: 40 });
    }
  });

  test("REQ135_AC3 : angle de chaque pointe, bout sur le bord", () => {
    const droit = trace({ route: "direct", depart: { point: { x: 0, y: 0 }, cote: null }, arrivee: { point: { x: 100, y: 0 }, cote: null } });
    expect(droit.fin.angle).toBeCloseTo(0, 9);
    expect(droit.debut.angle).toBeCloseTo(Math.PI, 9);
    const coude = trace({ route: "orthogonal", ...bouts(debut, fin, "right", "top") });
    expect(coude.fin.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(coude.debut.angle).toBeCloseTo(Math.PI, 9);
    const g = geometrieLien(doc([]), { id: "l", from: "b1", to: "b2", fromSide: "bottom", toSide: "left", route: "curved" }, 1);
    expect(g.fin.angle).toBeCloseTo(0, 9);
    expect(g.debut.angle).toBeCloseTo(-Math.PI / 2, 9);
    expect(g.pointeFin[0]).toEqual({ x: 300, y: 320 });
    expect(g.pointeDebut[0]).toEqual({ x: 120, y: 160 });
  });

  test("REQ135_AC7 : 16 px de sortie du dessin à 50 % et 200 %, pointe de 10 × 8 px à l'écran", () => {
    const proche = bouts(boite(0, 0), boite(180, 100), "right", "left");
    const a = segmentsOrthogonaux(trace({ route: "orthogonal", ...proche }).d)[0];
    expect(a.vers.x - a.de.x).toBe(16);
    for (const zoom of [0.5, 2]) {
      const [tip, b1, b2] = pointe({ point: { x: 100, y: 50 }, angle: 0 }, zoom);
      expect(tip).toEqual({ x: 100, y: 50 });
      expect(tip.x - b1.x).toBeCloseTo(10 / zoom, 9);
      expect(Math.hypot(b1.x - b2.x, b1.y - b2.y)).toBeCloseTo(8 / zoom, 9);
      expect(b1.x).toBeCloseTo(b2.x, 9);
    }
    const courbe = trace({ route: "curved", ...bouts(boite(0, 0), boite(100, 0), "right", "left") });
    expect(courbe.d).toContain("C 200 40, 60 40");
  });

  test("REQ136_AC4 : tout afficher montre une flèche libre jusqu'en (3000, 2000)", () => {
    const taille = { largeur: 1200, hauteur: 900 };
    const fleche = { id: "a1", x1: 100, y1: 100, x2: 3000, y2: 2000 };
    expect(rectangleFleche(fleche)).toEqual({ x: 100, y: 100, width: 2900, height: 1900 });
    expect(rectangleFleche({ x1: 300, y1: 180, x2: 100, y2: 100 })).toEqual({ x: 100, y: 100, width: 200, height: 80 });
    const v = toutAfficher([boite(0, 0), rectangleFleche(fleche)], taille);
    const droite = 1200 - (3000 - v.x) * v.zoom;
    const bas = 900 - (2000 - v.y) * v.zoom;
    expect(droite).toBeGreaterThanOrEqual(31.999);
    expect(bas).toBeGreaterThanOrEqual(31.999);
    expect((0 - v.x) * v.zoom).toBeGreaterThanOrEqual(31.999);
  });

  test("REQ136_AC6 : la vue se décale pour montrer une flèche libre à 24 px", () => {
    const taille = { largeur: 800, hauteur: 600 };
    const vue = { x: 0, y: 0, zoom: 1 };
    const f = rectangleFleche({ x1: 700, y1: 100, x2: 810, y2: 100 });
    const v = voirObjet(vue, taille, f);
    expect(v).toEqual({ x: 810 - 800 + 24, y: 0, zoom: 1 });
    expect(800 - (810 - v.x)).toBeGreaterThanOrEqual(24);
  });

  test("REQ140_AC4 : pointe de 18 × 14 px au bord à 1 px près, trait arrêté à sa base", () => {
    for (const zoom of [0.5, 2]) {
      const de = boite(0, 0);
      const vers = boite(400, 0);
      const lien = { from: "a", to: "b", fromSide: "right", toSide: "left", ends: "both", weight: "thick" };
      const g = geometrieLien({ boxes: [{ id: "a", ...de }, { id: "b", ...vers }], links: [lien] }, lien, zoom);
      const fin = g.pointeFin;
      expect(Math.abs(fin[0].x - 400)).toBeLessThanOrEqual(1 / zoom);
      expect(Math.hypot(fin[1].x - fin[2].x, fin[1].y - fin[2].y) * zoom).toBeCloseTo(14, 6);
      expect((fin[0].x - (fin[1].x + fin[2].x) / 2) * zoom).toBeCloseTo(18, 6);
      expect(g.d).toBe(`M ${160 + 18 / zoom} 40 L ${400 - 18 / zoom} 40`);
      expect(g.entier).toBe("M 160 40 L 400 40");
    }
    const p = (weight) => pointe({ point: { x: 0, y: 0 }, angle: 0 }, 1, weight);
    expect([p("thin"), p("medium")].map((t) => [t[0].x - t[1].x, Math.abs(t[1].y - t[2].y)])).toEqual([[10, 8], [14, 11]]);
  });

  test("REQ138_AC1_REQ140_AC2 : tirets et points selon l'épaisseur dessinée", () => {
    expect(tirets("solid", 1)).toBeNull();
    expect([1, 2, 4].map((e) => tirets("dashed", e))).toEqual(["6 4", "6 4", "12 8"]);
    expect([1, 2, 4].map((e) => tirets("dotted", e))).toEqual(["0 4", "0 4", "0 8"]);
    expect([1.5, 3, 5].map((e) => tirets("dashed", e))).toEqual(["6 4", "9 6", "15 10"]);
    expect([1.5, 3, 5].map((e) => tirets("dotted", e))).toEqual(["0 4", "0 6", "0 10"]);
    expect(epaisseur("boite", "thick")).toBe(4);
    expect(epaisseur("trait", undefined)).toBe(1.5);
  });
});

describe("dansRectangle", () => {
  const doc = {
    version: 1,
    boxes: [
      { id: "b1", x: 40, y: 80, width: 160, height: 80, text: "" },
      { id: "b2", x: 300, y: 80, width: 160, height: 80, text: "" },
      { id: "b3", x: 40, y: 400, width: 160, height: 80, text: "" },
    ],
    links: [{ id: "l1", from: "b1", to: "b2" }, { id: "l2", from: "b1", to: "b3" }],
    arrows: [{ id: "a1", x1: 100, y1: 300, x2: 300, y2: 300 }],
  };
  test("REQ137_AC1_boites_entieres_liens_aux_deux_boites_dedans_fleches_aux_deux_bouts", () => {
    expect(dansRectangle(doc, { x: 20, y: 60, width: 460, height: 120 })).toEqual(["b1", "b2", "l1"]);
    expect(dansRectangle(doc, { x: 20, y: 60, width: 300, height: 440 })).toEqual(["b1", "b3", "l2", "a1"]);
  });
  test("REQ137_AC1_boite_a_demi_dedans_flèche_a_un_bout_dehors_et_rectangle_vide", () => {
    expect(dansRectangle(doc, { x: 20, y: 60, width: 100, height: 120 })).toEqual([]);
    expect(dansRectangle(doc, { x: 90, y: 290, width: 100, height: 20 })).toEqual([]);
    expect(dansRectangle({ version: 1, boxes: [], links: [] }, { x: 0, y: 0, width: 9, height: 9 })).toEqual([]);
  });
});

describe("milieuTrace", () => {
  const doc = (b2y = 0, extra = {}) => ({
    boxes: [{ id: "b1", x: 0, y: 0, width: 100, height: 100 }, { id: "b2", x: 400, y: b2y, width: 100, height: 100 }],
    links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", ...extra }],
  });
  const proche = (p, x, y) => {
    expect(Math.abs(p.x - x)).toBeLessThanOrEqual(1);
    expect(Math.abs(p.y - y)).toBeLessThanOrEqual(1);
  };
  test("REQ147_AC3_droit_puis_apres_deplacement", () => {
    const d = doc();
    proche(milieuTrace(d, d.links[0]), 250, 50);
    const d2 = doc(200);
    // (100,50) -> (400,250) : milieu (250,150)
    proche(milieuTrace(d2, d2.links[0]), 250, 150);
  });
  test("REQ147_AC3_coude_a_mi_longueur", () => {
    const d = doc(200, { route: "orthogonal" });
    // 100,50 -> 250,50 -> 250,250 -> 400,250 : longueur 150+200+150 = 500, milieu au point (250,150)
    proche(milieuTrace(d, d.links[0]), 250, 150);
    const e = doc(0, { route: "orthogonal" });
    proche(milieuTrace(e, e.links[0]), 250, 50);
  });
  test("REQ147_AC3_coude_non_symetrique_de_quatre_points", () => {
    const d = doc(200, { route: "orthogonal", fromSide: "right", toSide: "right" });
    // (100,50) -> x = 516 -> (516,250) -> (500,250) : longueur 416 + 200 + 16 = 632, milieu à 316 : (416,50)
    proche(milieuTrace(d, d.links[0]), 416, 50);
  });
  test("REQ147_AC3_courbe_a_mi_longueur", () => {
    const d = doc(200, { route: "curved" });
    // courbe symétrique : le milieu est au centre des bouts
    proche(milieuTrace(d, d.links[0]), 250, 150);
  });
  test("REQ147_AC3_decalage_de_4_px_si_lien_inverse", () => {
    const d = { boxes: [{ id: "b1", x: 0, y: 0, width: 100, height: 100 }, { id: "b2", x: 400, y: 0, width: 100, height: 100 }], links: [{ id: "l1", from: "b1", to: "b2" }, { id: "l2", from: "b2", to: "b1" }] };
    const p = milieuTrace(d, d.links[0]);
    const q = milieuTrace(d, d.links[1]);
    expect(Math.abs(p.y - q.y)).toBeCloseTo(8, 0);
  });
});

const nombres = (d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
const casCommuns = (nom = "") => JSON.parse(readFileSync("src/agent/jdiag_traces.json", "utf8")).filter((c) => c.nom.includes(nom));

// Un cas commun : le tracé de la page est celui que le cas donne. Rend le document et le lien.
function memeTrace(c) {
  const doc = { boxes: c.boxes, links: c.links };
  const lien = c.links.find((l) => l.id === c.lien);
  const attendu = (c.points ?? c.courbe).flat();
  const obtenu = nombres(geometrieLien(doc, lien, 1).entier);
  expect(obtenu.length, c.nom).toBe(attendu.length);
  obtenu.forEach((n, i) => expect(Math.abs(n - attendu[i]), c.nom).toBeLessThanOrEqual(0.01));
  return { doc, lien };
}

describe("cas communs avec le tracé Rust (src/agent/jdiag_traces.json)", () => {
  test("REQ148_AC2_AC3_tous_les_cas_ont_le_meme_trace_et_le_meme_milieu", () => {
    const cas = casCommuns();
    expect(cas.length).toBeGreaterThanOrEqual(20);
    for (const c of cas) {
      const { doc, lien } = memeTrace(c);
      const m = milieuTrace(doc, lien);
      expect(Math.abs(m.x - c.milieu[0]), c.nom).toBeLessThanOrEqual(0.01);
      expect(Math.abs(m.y - c.milieu[1]), c.nom).toBeLessThanOrEqual(0.01);
    }
  });
});

test("REQ135_AC11_bout_ecarte_du_milieu_du_cote_sur_les_trois_traces", () => {
  const doc = { boxes: [{ ...boite(0, 0, 160, 400), id: "b1" }, { ...boite(320, 0, 160, 80), id: "b2" }], links: [] };
  const lien = { id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", fromOffset: -160 };
  const entier = (extra, d = doc) => geometrieLien(d, { ...lien, ...extra }, 1).entier;
  expect(entier({ route: "orthogonal" })).toBe("M 160 40 L 320 40");
  expect(entier({ route: "direct" })).toBe("M 160 40 L 320 40");
  expect(entier({ route: "curved" })).toMatch(/^M 160 40 C /);
  const cercle = { boxes: [{ ...boite(0, 0, 160, 80), id: "b1", shape: "ellipse" }, doc.boxes[1]], links: [] };
  const depart = geometrieLien(cercle, { ...lien, fromOffset: 20 }, 1).debut.point;
  expect(Math.abs(depart.y - 60)).toBeLessThanOrEqual(1);
  expect(Math.abs(Math.hypot((depart.x - 80) / 80, (depart.y - 40) / 40) - 1) * 40).toBeLessThanOrEqual(1);
  expect(geometrieLien(doc, { ...lien, fromOffset: 900 }, 1).debut.point).toEqual({ x: 160, y: 400 });
  // Les cas communs avec le tracé du serveur.
  const cas = casCommuns("REQ-135");
  expect(cas.length).toBe(14);
  cas.forEach(memeTrace);
});

test("REQ135_AC9_lien_a_points_en_segments_droits_du_haut_de_b1_au_haut_de_b2_pointe_verticale", () => {
  const doc = {
    boxes: [{ ...boite(0, 0, 160, 80), id: "b1" }, { ...boite(480, 0, 160, 80), id: "b2" }, { ...boite(240, -40, 160, 240), id: "b3" }],
    links: [{ id: "l1", from: "b1", to: "b2", fromSide: "top", toSide: "top", route: "orthogonal", points: [[80, -56], [560, -56]], ends: "end" }],
  };
  const g = geometrieLien(doc, doc.links[0], 1);
  expect(g.entier).toBe("M 80 0 L 80 -56 L 560 -56 L 560 0");
  expect(g.fin.point).toEqual({ x: 560, y: 0 });
  expect(Math.abs(Math.cos(g.fin.angle))).toBeLessThan(1e-9);
  expect(Math.sin(g.fin.angle)).toBeCloseTo(1);
  expect(milieuTrace(doc, doc.links[0])).toEqual({ x: 320, y: -56 });
  // Droit : les points sont ignorés.
  const droit = geometrieLien(doc, { ...doc.links[0], route: "direct" }, 1);
  expect(droit.entier).not.toContain("-56");
});

test("REQ244_AC4_courbe_a_un_point_passe_par_ce_point_a_mi_parametre_un_seul_C", () => {
  const doc = {
    boxes: [{ ...boite(0, 0, 160, 80), id: "b1" }, { ...boite(400, 300, 160, 80), id: "b2" }],
    links: [{ id: "l1", from: "b1", to: "b2", fromSide: "bottom", toSide: "bottom", route: "curved", points: [[240, 500]], ends: "end" }],
  };
  const g = geometrieLien(doc, doc.links[0], 1);
  expect(g.entier.match(/C/g)).toHaveLength(1);
  const [x0, y0, x1, y1, x2, y2, x3, y3] = g.entier.match(/-?\d+(?:\.\d+)?/g).map(Number);
  expect((x0 + 3 * x1 + 3 * x2 + x3) / 8).toBeCloseTo(240, 1);
  expect((y0 + 3 * y1 + 3 * y2 + y3) / 8).toBeCloseTo(500, 1);
  // Sans point, la courbe habituelle ; les pointes suivent la tangente décalée.
  const sans = geometrieLien(doc, { ...doc.links[0], points: undefined }, 1);
  expect(sans.entier).not.toBe(g.entier);
  expect(g.fin.point).toEqual({ x: 480, y: 380 });
  expect(g.fin.angle).not.toBe(sans.fin.angle);
});

test("REQ149_AC6_zone_de_texte_d_un_symbole_bande_des_deux_cinquiemes_du_bas_marges_de_8_px", () => {
  expect(zoneTexte({ ...boite(10, 20, 100, 100), shape: "database" })).toEqual({ x: 18, y: 80, width: 84, height: 40 });
});

const point = (x, y, w = 16, h = 16) => ({ id: "p", x, y, width: w, height: h, shape: "dot", text: "" });
const barre = (x, y, w = 120, h = 8) => ({ id: "r", x, y, width: w, height: h, shape: "bar", text: "" });

test("REQ156_AC5_quatre_connecteurs_jamais_le_centre_meme_a_400_pour_cent_ronds_a_6_px_hors_du_cote", () => {
  for (const zoom of [1, 4]) {
    for (const b of [point(92, 192), barre(0, 0)]) {
      const c = connecteursAffiches(b, zoom);
      expect(Object.keys(c).sort()).toEqual(["bottom", "left", "right", "top"]);
      const mx = b.x + b.width / 2;
      const my = b.y + b.height / 2;
      expect(c.right.x).toBeCloseTo(b.x + b.width + 6 / zoom);
      expect(c.right.y).toBeCloseTo(my);
      expect(c.left.x).toBeCloseTo(b.x - 6 / zoom);
      expect(c.top.y).toBeCloseTo(b.y - 6 / zoom);
      expect(c.top.x).toBeCloseTo(mx);
      expect(c.bottom.y).toBeCloseTo(b.y + b.height + 6 / zoom);
    }
  }
  // Une boîte ordinaire grande garde son centre.
  expect(connecteursAffiches({ x: 0, y: 0, width: 160, height: 80 }, 1).center).toBeDefined();
});

test("REQ156_AC5_le_lien_s_attache_au_milieu_du_cote_sur_le_bord_de_la_forme", () => {
  const p = point(92, 192);
  expect(connecteurs(p).right).toEqual({ x: 108, y: 200 });
  const b = { id: "b", x: 300, y: 100, width: 160, height: 80, text: "Fin" };
  const g = geometrieLien({ boxes: [p, b], links: [] }, { from: "p", to: "b", fromSide: "right", toSide: "left" }, 1);
  expect(g.debut.point).toEqual({ x: 108, y: 200 });
});

test("REQ156_AC5_point_de_sortie_d_un_point_sur_l_ellipse_et_d_une_barre_sur_le_rectangle", () => {
  const p = point(0, 0, 40, 40);
  const s = pointSortie(p, 100, 100);
  expect(Math.hypot(s.x - 20, s.y - 20)).toBeCloseTo(20, 0);
  const r = barre(0, 0);
  const t = pointSortie(r, 60, 100);
  expect(t.y).toBeCloseTo(8, 0);
  expect(t.x).toBeCloseTo(60, 0);
  const u = pointSortie(r, 300, 4);
  expect(u.x).toBeCloseTo(120, 0);
});

describe("REQ-245 : pas de marches sur les liens coudés", () => {
  const A = { id: "a", x: 0, y: 0, width: 160, height: 80 };
  const lienCoude = (b, extra = {}) => ({
    doc: { boxes: [A, { id: "b", width: 160, height: 80, ...b }], links: [] },
    lien: { id: "l1", from: "a", to: "b", fromSide: "right", toSide: "left", route: "orthogonal", ...extra },
  });
  const entier = ({ doc, lien }) => geometrieLien(doc, lien, 1);

  test("REQ245_AC1_boites_presque_alignees_une_seule_droite_sinon_la_marche_reste", () => {
    const g = entier(lienCoude({ x: 400, y: 6 }));
    expect(g.entier).toBe("M 160 40 L 400 40");
    expect(g.fin.point).toEqual({ x: 400, y: 40 });
    expect(Math.sin(g.fin.angle)).toBeCloseTo(0);
    expect(Math.cos(g.fin.angle)).toBeCloseTo(1);
    expect(entier(lienCoude({ x: 400, y: 30 })).entier).toBe("M 160 40 L 280 40 L 280 70 L 400 70");
  });

  test("REQ245_AC2_cote_court_garde_la_marche_et_le_cercle_est_touche_a_1_px", () => {
    expect(entier(lienCoude({ x: 400, y: 38, height: 24 })).entier).toBe("M 160 40 L 280 40 L 280 50 L 400 50");
    const g = entier(lienCoude({ x: 400, y: 6, shape: "ellipse" }));
    expect(g.entier).toMatch(/^M 160 40 L 4\d\d(\.\d+)? 40$/);
    const fin = g.fin.point;
    expect(fin.y).toBe(40);
    expect(Math.abs(((fin.x - 480) / 80) ** 2 + ((fin.y - 46) / 40) ** 2 - 1)).toBeLessThan(0.02);
  });

  test("REQ245_AC3_les_cas_communs_de_la_fusion_sont_dans_jdiag_traces_json", () => {
    const cas = casCommuns("REQ-245");
    expect(cas.length).toBe(4);
    for (const c of cas) {
      const lien = c.links.find((l) => l.id === c.lien);
      const obtenu = nombres(geometrieLien({ boxes: c.boxes, links: c.links }, lien, 1).entier);
      expect(obtenu, c.nom).toEqual(c.points.flat());
    }
  });

  test("REQ245_AC4_fusion_pure_segments_interieurs_demi_tour_et_refus", () => {
    const p = (...xy) => xy.map(([x, y]) => ({ x, y }));
    const xy = (ps) => ps.map((q) => [q.x, q.y]);
    // Un segment intérieur s'aligne sur le segment de bout : la marche de 10 px part.
    expect(xy(fusionnerMarches(p([0, 0], [0, 50], [10, 50], [10, 100], [60, 100], [60, 140]), null, null))).toEqual([[0, 0], [0, 100], [60, 100], [60, 140]]);
    // Entre deux intérieurs, le plus court s'aligne sur le plus long.
    expect(xy(fusionnerMarches(p([0, 0], [0, 40], [60, 40], [60, 50], [200, 50], [200, 300]), null, null))).toEqual([[0, 0], [0, 50], [200, 50], [200, 300]]);
    // Un demi-tour n'est pas une marche.
    const demiTour = p([0, 0], [40, 0], [40, 10], [20, 10], [20, 60], [0, 60]);
    expect(fusionnerMarches(demiTour, null, null)).toEqual(demiTour);
    // Une sortie de moins de 16 px : pas de fusion.
    const court = p([0, 0], [16, 0], [16, 50], [6, 50], [6, 90], [30, 90]);
    expect(fusionnerMarches(court, null, null)).toEqual(court);
  });

  test("REQ245_AC5_fleche_libre_et_lien_a_points_gardent_leur_trace", () => {
    const libre = trace({ route: "orthogonal", depart: { point: { x: 0, y: 0 }, cote: null }, arrivee: { point: { x: 300, y: 6 }, cote: null } });
    expect(libre.entier).toBe("M 0 0 L 150 0 L 150 6 L 300 6");
    const { doc, lien } = lienCoude({ x: 400, y: 6 }, { points: [[280, 40], [280, 46]] });
    expect(geometrieLien(doc, lien, 1).entier).toBe("M 160 40 L 280 40 L 280 46 L 400 46");
    expect(lien.points).toEqual([[280, 40], [280, 46]]);
  });
});
