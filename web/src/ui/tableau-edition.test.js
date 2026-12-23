import { expect, test } from "vitest";
import { auPlan, coller, copier, rattacher, suivrePoints } from "./tableau-edition.js";

const DOC = () => ({
  version: 1,
  boxes: [{ id: "b1" }, { id: "b2" }, { id: "b3" }],
  links: [{ id: "l1" }, { id: "l2" }],
  arrows: [{ id: "a1" }, { id: "a2" }],
});
const ids = (l) => l.map((o) => o.id);

test("REQ141_AC1_premier_plan_et_arriere_plan_d_une_boite", () => {
  const d = auPlan(DOC(), ["b1"], "premier");
  expect(ids(d.boxes)).toEqual(["b2", "b3", "b1"]);
  expect(ids(auPlan(d, ["b1"], "arriere").boxes)).toEqual(["b1", "b2", "b3"]);
});

test("REQ141_AC2_ordre_relatif_gardé_et_chaque_liste_a_part", () => {
  const d = auPlan(DOC(), ["b1", "b2"], "premier");
  expect(ids(d.boxes)).toEqual(["b3", "b1", "b2"]);
  expect(ids(auPlan(DOC(), ["b3", "b1"], "arriere").boxes)).toEqual(["b1", "b3", "b2"]);
  const f = auPlan(DOC(), ["a1"], "premier");
  expect(ids(f.arrows)).toEqual(["a2", "a1"]);
  expect(ids(f.boxes)).toEqual(["b1", "b2", "b3"]);
  expect(ids(auPlan(DOC(), ["l2"], "arriere").links)).toEqual(["l2", "l1"]);
});

test("REQ141_AC3_rien_ne_bouge_le_meme_document", () => {
  const d = DOC();
  expect(auPlan(d, ["b3"], "premier")).toBe(d);
  expect(auPlan(d, ["b1", "a1"], "arriere")).toBe(d);
  expect(auPlan(d, [], "premier")).toBe(d);
  const sans = { version: 1, boxes: [{ id: "b1" }, { id: "b2" }], links: [] };
  expect(auPlan(sans, ["b1"], "premier").arrows).toBeUndefined();
});

const CDOC = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 40, y: 80, width: 160, height: 80, text: "Début" },
    { id: "b2", x: 300, y: 80, width: 160, height: 80, text: "Fin" },
    { id: "b3", x: 40, y: 400, width: 160, height: 80, text: "Bas" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2" }],
  arrows: [{ id: "a1", x1: 100, y1: 300, x2: 300, y2: 300 }],
});

test("REQ137_AC4_copier_et_coller_nouveaux_id_positions_et_lien", () => {
  const copie = copier(CDOC(), ["b1", "b2", "l1"]);
  expect(ids(copie.boxes)).toEqual(["b1", "b2"]);
  expect(ids(copie.links)).toEqual(["l1"]);
  const r = coller(CDOC(), copie, 1);
  expect(r.ids).toEqual(["b4", "b5", "l2"]);
  expect(r.doc.boxes.slice(3).map((b) => [b.id, b.x, b.y, b.text])).toEqual([["b4", 60, 100, "Début"], ["b5", 320, 100, "Fin"]]);
  expect(r.doc.links[1]).toMatchObject({ id: "l2", from: "b4", to: "b5" });
  const r2 = coller(r.doc, copie, 2);
  expect(r2.doc.boxes.slice(5).map((b) => [b.x, b.y])).toEqual([[80, 120], [340, 120]]);
});

test("REQ137_AC4_flèche_libre_collée_et_lien_seul_ne_copie_rien", () => {
  expect(copier(CDOC(), ["l1"])).toBeNull();
  expect(copier(CDOC(), ["b1", "l1"]).links).toEqual([]);
  const r = coller(CDOC(), copier(CDOC(), ["a1"]), 1);
  expect(r.ids).toEqual(["a2"]);
  expect(r.doc.arrows[1]).toMatchObject({ x1: 120, y1: 320, x2: 320, y2: 320 });
});

const DOC_LIENS = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 0, y: 0, width: 160, height: 80, text: "Début" },
    { id: "b2", x: 400, y: 0, width: 160, height: 80, text: "Fin" },
    { id: "b3", x: 0, y: 300, width: 160, height: 80, text: "Autre" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", color: "red" }],
});

test("REQ142_AC1_rattacher_l_arrivee_garde_id_style_et_cote_de_depart", () => {
  const d = rattacher(DOC_LIENS(), "l1", "arrivee", "b3", "top");
  expect(d.links).toEqual([{ id: "l1", from: "b1", to: "b3", fromSide: "right", toSide: "top", color: "red" }]);
});

test("REQ142_AC2_rattacher_le_depart_sur_sa_boite_change_le_cote_ou_passe_a_une_autre", () => {
  expect(rattacher(DOC_LIENS(), "l1", "depart", "b1", "bottom").links[0]).toEqual({ id: "l1", from: "b1", to: "b2", fromSide: "bottom", toSide: "left", color: "red" });
  expect(rattacher(DOC_LIENS(), "l1", "depart", "b3", "right").links[0]).toMatchObject({ from: "b3", to: "b2", fromSide: "right", toSide: "left" });
});

test("REQ142_AC3_lien_sans_cote_l_autre_bout_prend_le_cote_le_plus_proche", () => {
  const doc = { ...DOC_LIENS(), links: [{ id: "l1", from: "b1", to: "b2" }] };
  expect(rattacher(doc, "l1", "arrivee", "b2", "top").links[0]).toEqual({ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "top" });
});

test("REQ142_AC4_rattacher_refuse_boite_de_l_autre_bout_lien_existant_et_rien_a_changer", () => {
  const d = DOC_LIENS();
  expect(rattacher(d, "l1", "arrivee", "b1", "top")).toBe(d);
  expect(rattacher(d, "l1", "arrivee", "b2", "left")).toBe(d);
  expect(rattacher(d, "l1", "arrivee", "inconnue", "left")).toBe(d);
  expect(rattacher(d, "inconnu", "arrivee", "b3", "top")).toBe(d);
  const deux = { ...d, links: [...d.links, { id: "l2", from: "b1", to: "b3" }] };
  expect(rattacher(deux, "l1", "arrivee", "b3", "top")).toBe(deux);
  const inverse = { ...d, links: [...d.links, { id: "l2", from: "b3", to: "b1" }] };
  expect(rattacher(inverse, "l1", "arrivee", "b3", "top").links[0].to).toBe("b3");
  expect(() => rattacher(d, "l1", "milieu", "b3", "top")).toThrow();
});

test("REQ130_AC12_rattacher_au_centre_et_lien_sans_cote_l_autre_bout_prend_le_cote_le_plus_proche", () => {
  const doc = {
    version: 1,
    boxes: [{ id: "b1", x: 100, y: 100, width: 160, height: 80 }, { id: "b2", x: 400, y: 100, width: 160, height: 80 }],
    links: [{ id: "l1", from: "b1", to: "b2" }],
  };
  expect(rattacher(doc, "l1", "arrivee", "b2", "center").links[0]).toEqual({ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "center" });
  const deux = { ...doc, links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left" }] };
  expect(rattacher(deux, "l1", "depart", "b1", "center").links[0]).toMatchObject({ fromSide: "center", toSide: "left" });
});

const AVEC_POINTS = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 0, y: 0, width: 160, height: 80 },
    { id: "b2", x: 480, y: 0, width: 160, height: 80 },
    { id: "b3", x: 0, y: 300, width: 160, height: 80 },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "top", toSide: "top", route: "orthogonal", points: [[80, -56], [560, -56]] }],
});
const bouge = (doc, id, patch) => ({ ...doc, boxes: doc.boxes.map((b) => (b.id === id ? { ...b, ...patch } : b)) });

test("REQ135_AC9_suivrePoints_decale_les_points_quand_les_deux_boites_bougent_du_meme_vecteur", () => {
  const avant = AVEC_POINTS();
  const apres = bouge(bouge(avant, "b1", { x: 40, y: 10 }), "b2", { x: 520, y: 10 });
  expect(suivrePoints(avant, apres).links[0].points).toEqual([[120, -46], [600, -46]]);
  expect(suivrePoints(avant, apres).boxes).toBe(apres.boxes);
});

test("REQ244_AC4_suivrePoints_vaut_pour_une_courbe_a_un_point", () => {
  const avant = AVEC_POINTS();
  avant.links[0] = { ...avant.links[0], route: "curved", points: [[320, -56]] };
  const deux = bouge(bouge(avant, "b1", { x: 40, y: 10 }), "b2", { x: 520, y: 10 });
  expect(suivrePoints(avant, deux).links[0].points).toEqual([[360, -46]]);
  expect(suivrePoints(avant, bouge(avant, "b1", { x: 40 })).links[0].points).toBeUndefined();
});

test("REQ135_AC8_suivrePoints_retire_les_points_dans_tous_les_autres_cas", () => {
  const avant = AVEC_POINTS();
  const sans = (apres) => suivrePoints(avant, apres).links[0].points;
  expect(sans(bouge(avant, "b1", { x: 40 }))).toBeUndefined();
  expect(sans(bouge(bouge(avant, "b1", { x: 40 }), "b2", { x: 530 }))).toBeUndefined();
  expect(sans(bouge(avant, "b1", { width: 200 }))).toBeUndefined();
  expect(sans(bouge(bouge(avant, "b1", { width: 200 }), "b2", { width: 200 }))).toBeUndefined();
  expect(sans(rattacher(avant, "l1", "arrivee", "b3", "top"))).toBeUndefined();
  expect(sans(rattacher(avant, "l1", "arrivee", "b2", "left"))).toBeUndefined();
  expect(sans({ ...avant, links: [{ ...avant.links[0], route: undefined }] })).toBeUndefined();
  expect(sans({ ...avant, links: [{ ...avant.links[0], toSide: "bottom" }] })).toBeUndefined();
  expect(sans({ ...avant, boxes: avant.boxes.filter((b) => b.id !== "b2") })).toBeUndefined();
});

test("REQ135_AC8_suivrePoints_ne_touche_rien_sans_geste_sur_les_boites_ni_pour_des_points_changes_ou_un_lien_nouveau", () => {
  const avant = AVEC_POINTS();
  const texte = { ...avant, links: [{ ...avant.links[0], text: "oui" }] };
  expect(suivrePoints(avant, texte)).toBe(texte);
  const route = { ...avant, links: [{ ...avant.links[0], points: [[1, 2]] }] };
  expect(suivrePoints(avant, route)).toBe(route);
  const neuf = { ...avant, links: [...avant.links, { id: "l2", from: "b1", to: "b3", points: [[5, 5]] }] };
  expect(suivrePoints(avant, neuf)).toBe(neuf);
  expect(suivrePoints(avant, avant)).toBe(avant);
  expect(suivrePoints(null, avant)).toBe(avant);
  const sansPoints = { ...avant, links: [{ id: "l1", from: "b1", to: "b2" }] };
  expect(suivrePoints(sansPoints, bouge(sansPoints, "b1", { x: 9 }))).toEqual(bouge(sansPoints, "b1", { x: 9 }));
});

test("REQ135_AC9_coller_decale_les_points_du_lien_copie_comme_ses_boites", () => {
  const doc = AVEC_POINTS();
  const r = coller(doc, copier(doc, ["b1", "b2", "l1"]), 2);
  expect(r.doc.links[1].points).toEqual([[120, -16], [600, -16]]);
  expect(r.doc.boxes[3]).toMatchObject({ x: 40, y: 40 });
  expect(doc.links[0].points).toEqual([[80, -56], [560, -56]]);
});

// Objets d'AC-132-20 : le départ de `l1` est écarté du milieu du côté droit de `b1`.
const AVEC_ECART = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 0, y: 0, width: 160, height: 400 },
    { id: "b2", x: 320, y: 0, width: 160, height: 80 },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", fromOffset: -160, toOffset: 20, route: "orthogonal" }],
});

test("REQ135_AC14_rattacher_le_meme_cote_recentre_le_seul_bout_deplace", () => {
  const depart = rattacher(AVEC_ECART(), "l1", "depart", "b1", "right").links[0];
  expect(depart).toStrictEqual({ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", toOffset: 20, route: "orthogonal" });
  const arrivee = rattacher(AVEC_ECART(), "l1", "arrivee", "b2", "left").links[0];
  expect(arrivee).toStrictEqual({ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", fromOffset: -160, route: "orthogonal" });
});

test("REQ135_AC14_suivrePoints_un_ecart_retire_retire_les_points", () => {
  const avant = AVEC_ECART();
  avant.links[0].points = [[200, 40], [200, 60]];
  for (const [bout, boite, cote] of [["depart", "b1", "right"], ["arrivee", "b2", "left"]]) {
    expect(suivrePoints(avant, rattacher(avant, "l1", bout, boite, cote)).links[0].points).toBeUndefined();
  }
});

test("REQ135_AC12_l_ecart_reste_quand_une_boite_bouge_ou_change_de_taille_quand_le_trace_change_et_sur_la_copie", () => {
  const avant = AVEC_ECART();
  const ecarts = { fromOffset: -160, toOffset: 20 };
  expect(suivrePoints(avant, bouge(avant, "b2", { y: 40 })).links[0]).toMatchObject(ecarts);
  expect(suivrePoints(avant, bouge(avant, "b1", { height: 500 })).links[0]).toMatchObject(ecarts);
  expect(suivrePoints(avant, { ...avant, links: [{ ...avant.links[0], route: "curved" }] }).links[0]).toMatchObject(ecarts);
  expect(coller(avant, copier(avant, ["b1", "b2", "l1"]), 1).doc.links[1]).toMatchObject(ecarts);
});
