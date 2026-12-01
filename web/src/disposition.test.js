import { describe, expect, it } from "vitest";
import {
  appliquer,
  bornesAria,
  cibles,
  couper,
  feuilles,
  limitesPoignee,
  minimum,
  partDe,
  partDepuis,
  poserADroite,
  placeVisee,
  poserPart,
  retirerGroupe,
  valider,
  zoneVisee,
} from "./disposition.js";

const f = (id, actif = null) => ({ id, actif });
const MIN = { largeur: 320, hauteur: 120 };
const ids = (a) => feuilles(a).map((x) => x.id);

describe("disposition", () => {
  it("feuilles : a puis b", () => {
    const arbre = { sens: "ligne", a: f("g1"), b: { sens: "colonne", a: f("g2"), b: f("g3") } };
    expect(ids(arbre)).toEqual(["g1", "g2", "g3"]);
    expect(ids(f("g1"))).toEqual(["g1"]);
  });

  it("REQ079_AC3_redecoupe_un_seul_groupe", () => {
    const arbre = { sens: "ligne", a: f("g1", "x"), b: f("g2", "y") };
    const copie = JSON.stringify(arbre);
    const r = couper(arbre, "g2", "haut", "g3");
    expect(r).toEqual({ sens: "ligne", a: f("g1", "x"), b: { sens: "colonne", a: f("g3"), b: f("g2", "y") } });
    expect(r.a).toBe(arbre.a);
    expect(JSON.stringify(arbre)).toBe(copie);
    expect(couper(f("g1"), "g1", "gauche", "g2")).toEqual({ sens: "ligne", a: f("g2"), b: f("g1") });
    expect(couper(f("g1"), "g1", "droite", "g2")).toEqual({ sens: "ligne", a: f("g1"), b: f("g2") });
    expect(couper(f("g1"), "g1", "bas", "g2")).toEqual({ sens: "colonne", a: f("g1"), b: f("g2") });
    expect(() => couper(f("g1"), "g1", "centre", "g2")).toThrow();
    expect(() => couper(f("g1"), "absent", "bas", "g2")).toThrow();
  });

  it("REQ079_AC5_le_voisin_prend_la_place", () => {
    const simple = { sens: "ligne", a: f("g1"), b: f("g2") };
    expect(retirerGroupe(simple, "g1")).toEqual(f("g2"));
    expect(retirerGroupe(simple, "g2")).toEqual(f("g1"));
    const imbrique = { sens: "ligne", a: f("g1"), b: { sens: "colonne", a: f("g2"), b: { sens: "ligne", a: f("g3"), b: f("g4") } } };
    expect(retirerGroupe(imbrique, "g2")).toEqual({ sens: "ligne", a: f("g1"), b: { sens: "ligne", a: f("g3"), b: f("g4") } });
    expect(retirerGroupe(imbrique, "g4")).toEqual({ sens: "ligne", a: f("g1"), b: { sens: "colonne", a: f("g2"), b: f("g3") } });
    expect(retirerGroupe(imbrique, "g1")).toEqual(imbrique.b);
    expect(retirerGroupe(f("g1"), "g1")).toEqual(f("g1"));
    expect(retirerGroupe(simple, "absent")).toEqual(simple);
  });

  it("REQ079_AC6_cibles_du_propre_groupe", () => {
    const g = { largeur: 900, hauteur: 444, min: MIN };
    expect(cibles({ ...g, source: false, seulOnglet: false }).sort()).toEqual(["bas", "centre", "droite", "gauche", "haut"]);
    expect(cibles({ ...g, source: true, seulOnglet: false }).sort()).toEqual(["bas", "droite", "gauche", "haut"]);
    expect(cibles({ ...g, source: true, seulOnglet: true })).toEqual([]);
    expect(cibles({ ...g, source: false, seulOnglet: true }).sort()).toEqual(["bas", "centre", "droite", "gauche", "haut"]);
  });

  it("REQ079_AC19_seuils_639_640_et_239_240", () => {
    const base = { source: false, seulOnglet: false, min: MIN };
    const l639 = cibles({ ...base, largeur: 639, hauteur: 500 });
    expect(l639).not.toContain("gauche");
    expect(l639).not.toContain("droite");
    expect(l639).toContain("haut");
    const l640 = cibles({ ...base, largeur: 640, hauteur: 500 });
    expect(l640).toContain("gauche");
    expect(l640).toContain("droite");
    const h239 = cibles({ ...base, largeur: 900, hauteur: 239 });
    expect(h239).not.toContain("haut");
    expect(h239).not.toContain("bas");
    expect(h239).toContain("gauche");
    const h240 = cibles({ ...base, largeur: 900, hauteur: 240 });
    expect(h240).toContain("haut");
    expect(h240).toContain("bas");
    expect(cibles({ ...base, largeur: 100, hauteur: 100 })).toEqual(["centre"]);
  });

  it("REQ079_AC21_zone_visee", () => {
    const tout = ["gauche", "droite", "haut", "bas", "centre"];
    const z = (px, py, cs = tout) => zoneVisee({ px, py, cibles: cs });
    expect(z(0.1, 0.5)).toBe("gauche");
    expect(z(0.9, 0.5)).toBe("droite");
    expect(z(0.5, 0.1)).toBe("haut");
    expect(z(0.5, 0.9)).toBe("bas");
    expect(z(0.5, 0.5)).toBe("centre");
    // coins : le plus proche, en proportion
    expect(z(0.2, 0.1)).toBe("haut");
    expect(z(0.1, 0.2)).toBe("gauche");
    expect(z(0.9, 0.8)).toBe("droite");
    expect(z(0.8, 0.9)).toBe("bas");
    // égalité : gauche ou droite
    expect(z(0.1, 0.1)).toBe("gauche");
    expect(z(0.9, 0.1)).toBe("droite");
    expect(z(0.1, 0.9)).toBe("gauche");
    expect(z(0.9, 0.9)).toBe("droite");
    // côté refusé : seuls les côtés cibles comptent
    const sansGD = ["haut", "bas", "centre"];
    expect(z(0.1, 0.5, sansGD)).toBe("centre");
    expect(z(0.1, 0.2, sansGD)).toBe("haut");
    expect(z(0.1, 0.5, ["gauche", "droite", "haut", "bas"])).toBe("gauche");
    // propre groupe sans centre : refus
    expect(z(0.5, 0.5, ["gauche", "droite"])).toBe(null);
    expect(z(0.1, 0.5, [])).toBe(null);
  });

  it("REQ079_AC28_quart_224_225_et_egalite", () => {
    const tout = ["gauche", "droite", "haut", "bas", "centre"];
    expect(zoneVisee({ px: 224 / 900, py: 0.5, cibles: tout })).toBe("gauche");
    expect(zoneVisee({ px: 225 / 900, py: 0.5, cibles: tout })).toBe("centre");
    expect(zoneVisee({ px: 676 / 900, py: 0.5, cibles: tout })).toBe("droite");
    expect(zoneVisee({ px: 675 / 900, py: 0.5, cibles: tout })).toBe("centre");
    expect(zoneVisee({ px: 0.2, py: 0.2, cibles: tout })).toBe("gauche");
  });

  it("REQ200_AC2_AC3_place_visee_sur_la_barre", () => {
    // trois onglets de 100 px : 0-100, 100-200, 200-300 ; actionsDroite au-delà de 300
    const cellules = [0, 100, 200].map((g) => ({ gauche: g, droite: g + 100 }));
    const p = (x, rang = null, cs = cellules) => placeVisee({ x, cellules: cs, rang });
    // moitié gauche : avant l'onglet ; moitié droite : après lui
    expect(p(10)).toBe(0);
    expect(p(49)).toBe(0);
    expect(p(50)).toBe(1);
    expect(p(149)).toBe(1);
    expect(p(150)).toBe(2);
    expect(p(299)).toBe(3);
    // partie vide ou actionsDroite : après le dernier
    expect(p(450)).toBe(3);
    expect(p(-20)).toBe(0);
    // les deux places qui touchent l'onglet glissé (rang 1) : refus
    expect(p(10, 1)).toBe(0);
    expect(p(60, 1)).toBe(null);
    expect(p(140, 1)).toBe(null);
    expect(p(260, 1)).toBe(3);
    expect(p(450, 1)).toBe(3);
    // un seul onglet dans son groupe : aucune cible
    const un = [{ gauche: 0, droite: 100 }];
    expect(p(10, 0, un)).toBe(null);
    expect(p(90, 0, un)).toBe(null);
    expect(p(500, 0, un)).toBe(null);
    // le seul onglet d'un autre groupe : avant ou après lui
    expect(p(10, null, un)).toBe(0);
    expect(p(90, null, un)).toBe(1);
  });

  it("REQ079_valider_rejette_un_arbre_abime", () => {
    expect(valider(f("g1"))).toBe(true);
    expect(valider(f("g1", "fichier:a"))).toBe(true);
    expect(valider({ sens: "colonne", a: f("g1"), b: { sens: "ligne", a: f("g2"), b: f("g3") } })).toBe(true);
    const mauvais = [
      null, undefined, 3, "g1", [], {},
      { id: "g1" },
      { id: 1, actif: null },
      { id: "", actif: null },
      { id: "g1", actif: 4 },
      { id: "g1", actif: null, extra: 1 },
      { sens: "diagonale", a: f("g1"), b: f("g2") },
      { sens: "ligne", a: f("g1") },
      { sens: "ligne", a: f("g1"), b: null },
      { sens: "ligne", a: f("g1"), b: f("g1") },
      { sens: "ligne", a: f("g1"), b: { sens: "colonne", a: f("g2"), b: f("g1") } },
      { sens: "ligne", a: f("g1"), b: f("g2"), c: f("g3") },
    ];
    for (const m of mauvais) expect(valider(m), JSON.stringify(m)).toBe(false);
    let profond = f("x0");
    for (let i = 1; i < 100; i++) profond = { sens: "ligne", a: profond, b: f("x" + i) };
    expect(valider(profond)).toBe(false);
  });

  const deux = (part) => ({ sens: "ligne", a: f("A"), b: f("B"), ...(part === undefined ? {} : { part }) });

  it("REQ080_AC5_minimum_avec_groupes_emboites", () => {
    expect(minimum(f("A"), "ligne", MIN)).toBe(320);
    expect(minimum(f("A"), "colonne", MIN)).toBe(120);
    expect(minimum(deux(), "ligne", MIN)).toBe(1 + 640);
    expect(minimum(deux(0.4), "ligne", MIN)).toBe(1 + 800);
    const croix = { sens: "colonne", a: deux(), b: f("C") };
    expect(minimum(croix, "ligne", MIN)).toBe(641);
    expect(minimum(croix, "colonne", MIN)).toBe(1 + 240);
  });

  it("REQ080_AC6_sans_partage_et_partage_hors_bornes", () => {
    expect(partDe(deux())).toBe(0.5);
    for (const p of [0, 1, -1, 2, "x", NaN, null]) {
      expect(partDe(deux(p))).toBe(0.5);
      expect(valider(deux(p))).toBe(true);
    }
    expect(partDe(deux(0.3))).toBe(0.3);
    expect(valider(deux(0.3))).toBe(true);
    expect(valider({ ...deux(), extra: 1 })).toBe(false);
  });

  it("REQ080_AC7_couper_et_retirer_gardent_le_partage", () => {
    const arbre = { sens: "ligne", part: 0.3, a: f("A"), b: f("B") };
    const coupe = couper(arbre, "B", "bas", "C");
    expect(coupe.part).toBe(0.3);
    expect(partDe(coupe.b)).toBe(0.5);
    const triple = { sens: "ligne", part: 0.3, a: f("A"), b: { sens: "colonne", part: 0.7, a: f("B"), b: f("C") } };
    const sans = retirerGroupe(triple, "C");
    expect(sans).toEqual({ sens: "ligne", part: 0.3, a: f("A"), b: f("B") });
    const imbrique = { sens: "colonne", part: 0.6, a: { sens: "ligne", part: 0.2, a: f("A"), b: f("B") }, b: f("C") };
    const r = retirerGroupe(imbrique, "B");
    expect(r).toEqual({ sens: "colonne", part: 0.6, a: f("A"), b: f("C") });
    const r2 = retirerGroupe({ sens: "ligne", part: 0.3, a: f("X"), b: imbrique }, "A");
    expect(r2.part).toBe(0.3);
    expect(r2.b.part).toBe(0.6);
    expect(r2.b.a).toEqual(f("B"));
  });

  it("poserPart pose le partage de la découpe désignée", () => {
    const arbre = { sens: "ligne", a: { sens: "colonne", a: f("A"), b: f("B") }, b: f("C") };
    const r = poserPart(arbre, "B", 0.25);
    expect(r.part).toBe(0.25);
    const r2 = poserPart(arbre, "A", 0.25);
    expect(r2.part).toBeUndefined();
    expect(r2.a.part).toBe(0.25);
    expect(arbre.part).toBeUndefined();
  });

  it("REQ080_AC9_AC18_sans_place", () => {
    const l = limitesPoignee({ noeud: deux(), S: 460, min: MIN });
    expect(l).toEqual({ min: 320, max: 139 });
    for (const valeur of [100, 230, 300, 400]) {
      expect(bornesAria({ ...l, valeur })).toEqual({ min: valeur, max: valeur, valeur });
      for (const demande of [0, 200, 450]) expect(appliquer({ demande, valeur, ...l })).toBe(valeur);
    }
    expect(bornesAria({ ...l, valeur: 229.6 }).valeur).toBe(230);
  });

  it("REQ080_AC11_limites_a_900_px", () => {
    const l = limitesPoignee({ noeud: deux(), S: 900, min: MIN });
    expect(l).toEqual({ min: 320, max: 579 });
    expect(bornesAria({ ...l, valeur: 450 })).toEqual({ min: 320, max: 579, valeur: 450 });
  });

  it("REQ080_AC19_partie_sous_son_minimum", () => {
    const l = limitesPoignee({ noeud: deux(), S: 800, min: MIN });
    expect(bornesAria({ ...l, valeur: 240 })).toEqual({ min: 240, max: 479, valeur: 240 });
    expect(appliquer({ demande: 200, valeur: 240, ...l })).toBe(240);
    expect(appliquer({ demande: 300, valeur: 240, ...l })).toBe(320);
    expect(appliquer({ demande: 700, valeur: 240, ...l })).toBe(479);
  });

  it("REQ080_AC20_limites_a_1500_px", () => {
    const noeud = { sens: "ligne", a: f("A"), b: { sens: "ligne", part: 0.4, a: f("B"), b: f("C") } };
    expect(limitesPoignee({ noeud, S: 1500, min: MIN })).toEqual({ min: 320, max: 698 });
  });

  it("colonne : la partie mesurée est b ; partDepuis", () => {
    const noeud = { sens: "colonne", a: f("A"), b: f("B") };
    expect(limitesPoignee({ noeud, S: 500, min: MIN })).toEqual({ min: 120, max: 379 });
    expect(partDepuis({ taille: 100, S: 501, sens: "ligne" })).toBe(0.2);
    expect(partDepuis({ taille: 100, S: 501, sens: "colonne" })).toBe(0.8);
  });
});

describe("poserADroite (REQ-221)", () => {
  it("REQ221_AC2_nouvelle_racine_a_droite_l_arbre_d_avant_intact_en_a", () => {
    const avant = couper({ id: "g1", actif: null }, "g1", "bas", "g2");
    const copie = JSON.parse(JSON.stringify(avant));
    const r = poserADroite(avant, "g3");
    expect(r).toEqual({ sens: "ligne", a: avant, b: { id: "g3", actif: null }, part: 0.5 });
    expect(r.a).toBe(avant);
    expect(avant).toEqual(copie);
    expect(feuilles(r).map((f) => f.id)).toEqual(["g1", "g2", "g3"]);
  });
});
