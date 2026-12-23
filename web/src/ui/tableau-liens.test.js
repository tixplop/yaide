import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tableau } from "./tableau.js";

const css = readFileSync("web/src/ui/composants.css", "utf8");
const DOC = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 100, y: 100, width: 160, height: 80, text: "Début" },
    { id: "b2", x: 400, y: 100, width: 160, height: 80, text: "Fin" },
    { id: "b3", x: 100, y: 300, width: 160, height: 80, text: "Autre" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", color: "red" }],
});

let t;
let changements;
function monter(doc = DOC()) {
  changements = [];
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  t = tableau({ nom: "plan.jdiag", document: doc, vue: { x: 0, y: 0, zoom: 1 }, surChangement: (d) => changements.push(d) });
  document.body.append(t.element);
}
beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  t?.detruire();
  vi.restoreAllMocks();
});

const surface = () => t.element.querySelector("[role=application]");
const obj = (id) => t.element.querySelector(`[data-id="${id}"]`);
const poignee = (nom) => t.element.querySelector(`[data-poignee="${nom}"]`);
const dernier = () => changements.at(-1);
const ptr = (cible, type, x, y) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  cible.dispatchEvent(e);
};
const clic = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const choisirLien = () => clic(obj("l1").querySelector(".prise"));
// Glisse jusqu'à `vers` ; `pendant` est appelé avant le lâcher.
function glisser(cible, de, vers, pendant) {
  ptr(cible, "pointerdown", de[0], de[1]);
  ptr(surface(), "pointermove", (de[0] + vers[0]) / 2, (de[1] + vers[1]) / 2);
  ptr(surface(), "pointermove", vers[0], vers[1]);
  pendant?.();
  ptr(surface(), "pointerup", vers[0], vers[1]);
}

test("REQ142_AC1_AC7_glisser_la_poignee_d_arrivee_sur_une_autre_boite", () => {
  monter();
  choisirLien();
  expect(poignee("depart")).not.toBeNull();
  expect(poignee("arrivee")).not.toBeNull();
  glisser(poignee("arrivee"), [400, 140], [180, 305]);
  expect(changements).toHaveLength(1);
  expect(dernier().links).toEqual([{ id: "l1", from: "b1", to: "b3", fromSide: "right", toSide: "top", color: "red" }]);
  expect(dernier().boxes).toHaveLength(3);
  expect(obj("l1").classList.contains("choisie")).toBe(true);
  expect(document.activeElement).toBe(surface());
  expect(surface().getAttribute("aria-activedescendant")).toBe(obj("l1").id);
  expect(obj("l1").getAttribute("aria-label")).toBe("De Début vers Autre");
});

test("REQ142_AC2_glisser_la_poignee_de_depart", () => {
  monter();
  choisirLien();
  glisser(poignee("depart"), [260, 140], [180, 175]);
  expect(dernier().links[0]).toMatchObject({ from: "b1", to: "b2", fromSide: "bottom", toSide: "left" });
  glisser(poignee("arrivee"), [400, 140], [180, 305]);
  expect(changements).toHaveLength(2);
  glisser(poignee("depart"), [180, 180], [480, 140]);
  expect(changements).toHaveLength(3);
  expect(dernier().links[0]).toMatchObject({ id: "l1", from: "b2", to: "b3", toSide: "top" });
  expect(dernier().boxes).toHaveLength(3);
});

test("REQ142_AC3_lien_sans_cote_l_autre_bout_prend_le_cote_le_plus_proche", () => {
  const doc = DOC();
  doc.links = [{ id: "l1", from: "b1", to: "b2" }];
  monter(doc);
  choisirLien();
  const p = poignee("arrivee");
  const [cx, cy] = [Number(p.getAttribute("x")) + 8, Number(p.getAttribute("y")) + 8];
  glisser(p, [cx, cy], [480, 105]);
  expect(dernier().links[0]).toEqual({ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "top" });
});

test("REQ142_AC4_lachers_rates_ne_changent_rien_et_le_lien_reste_choisi", () => {
  const doc = DOC();
  doc.links.push({ id: "l2", from: "b1", to: "b3" });
  monter(doc);
  choisirLien();
  glisser(poignee("arrivee"), [400, 140], [700, 500]);
  glisser(poignee("arrivee"), [400, 140], [180, 140]);
  glisser(poignee("arrivee"), [400, 140], [180, 330]);
  ptr(poignee("arrivee"), "pointerdown", 400, 140);
  ptr(surface(), "pointermove", 402, 140);
  ptr(surface(), "pointerup", 402, 140);
  expect(changements).toEqual([]);
  expect(obj("l1").classList.contains("choisie")).toBe(true);
  expect(poignee("arrivee")).not.toBeNull();
  expect(obj("l1")).not.toBeNull();
});

test("REQ142_AC4_un_lien_de_sens_contraire_n_empeche_pas_le_rattachement", () => {
  const doc = DOC();
  doc.links.push({ id: "l2", from: "b3", to: "b1" });
  monter(doc);
  choisirLien();
  glisser(poignee("arrivee"), [400, 140], [180, 305]);
  expect(dernier().links[0]).toMatchObject({ id: "l1", to: "b3", toSide: "top" });
});

test("REQ142_AC5_pas_de_poignee_a_plusieurs_objets_outil_cercle_et_poignee_sur_connecteur", () => {
  monter();
  surface().dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }));
  expect(t.element.querySelector("[data-poignee]")).toBeNull();
  surface().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  choisirLien();
  t.element.querySelector('.ya-tableau-outils [aria-label="Cercle"]').click();
  glisser(poignee("arrivee"), [400, 140], [180, 305]);
  expect(dernier().links[0]).toMatchObject({ to: "b3" });
  expect(dernier().boxes).toHaveLength(3);
  expect(changements).toHaveLength(1);
});

test("REQ142_AC5_AC8_poignee_posee_sur_un_connecteur_passe_devant_lui", () => {
  monter();
  choisirLien();
  ptr(surface(), "pointermove", 400, 140);
  expect(t.element.querySelector(".connecteur.plein")).toBeNull();
  const dessin = t.element.querySelector("svg");
  const ordre = [...dessin.children];
  expect(ordre.indexOf(t.element.querySelector(".poignees"))).toBeGreaterThan(ordre.indexOf(t.element.querySelector(".connecteurs")));
  glisser(poignee("arrivee"), [400, 140], [180, 305]);
  expect(changements).toHaveLength(1);
  expect(dernier().links).toHaveLength(1);
});

test("REQ142_AC6_AC8_ronds_masques_provisoire_surlignage_et_rien_sur_la_boite_de_l_autre_bout", () => {
  monter();
  choisirLien();
  const g = t.element.querySelector(".poignees");
  expect(g.getAttribute("aria-hidden")).toBe("true");
  expect(g.querySelectorAll(".bout")).toHaveLength(2);
  expect(css).toMatch(/\.poignees \.bout \{ fill: var\(--accent-fg\)/);
  expect(css).toMatch(/\.prise\[data-poignee="arrivee"\] \{ cursor: crosshair/);
  // Lien provisoire : 1,5 px `--accent-fg`, en tirets 4 / 4.
  expect(css).toMatch(/:where\(\.lien, \.fleche\) \{ --e: 1\.5px;/);
  expect(css).toMatch(/\.fleche\.provisoire \.trait \{ stroke: var\(--accent-fg\); stroke-dasharray: 4 4; \}/);
  const arrivee = poignee("arrivee");
  ptr(arrivee, "pointerdown", 400, 140);
  ptr(surface(), "pointermove", 300, 200);
  ptr(surface(), "pointermove", 180, 330);
  expect(surface().classList.contains("crosshair")).toBe(true);
  expect(obj("l1")).toBeNull();
  const prov = t.element.querySelector(".fleche.provisoire");
  expect(prov).not.toBeNull();
  expect(prov.querySelectorAll(".pointe")).toHaveLength(1);
  expect(obj("b3").classList.contains("cible")).toBe(true);
  expect(t.element.querySelectorAll(".connecteur.plein")).toHaveLength(1);
  expect(t.element.querySelectorAll("[data-boite]:not([data-boite=b3])")).toHaveLength(0);
  ptr(surface(), "pointermove", 100, 130);
  expect(obj("b1").classList.contains("cible")).toBe(false);
  expect(t.element.querySelector(".connecteur.plein")).toBeNull();
  ptr(surface(), "pointermove", 450, 130);
  expect(obj("b2").classList.contains("cible")).toBe(true);
  ptr(surface(), "pointermove", 130, 130);
  ptr(surface(), "pointerup", 130, 130);
  expect(changements).toEqual([]);
});

test("REQ142_AC6_depart_glisse_sur_la_boite_de_l_autre_bout_n_est_pas_surligne", () => {
  monter();
  choisirLien();
  ptr(poignee("depart"), "pointerdown", 260, 140);
  ptr(surface(), "pointermove", 300, 140);
  ptr(surface(), "pointermove", 480, 140);
  expect(obj("b2").classList.contains("cible")).toBe(false);
  expect(t.element.querySelector(".connecteur.plein")).toBeNull();
  ptr(surface(), "pointermove", 180, 312);
  expect(obj("b3").classList.contains("cible")).toBe(true);
  ptr(surface(), "pointerup", 180, 312);
  expect(dernier().links[0]).toMatchObject({ from: "b3", fromSide: "top", to: "b2" });
});

test("REQ135_AC9_detour_dessine_en_un_seul_path_par_les_points_sans_rond_ni_poignee_pointe_verticale", () => {
  monter({
    version: 1,
    boxes: [
      { id: "b1", x: 0, y: 0, width: 160, height: 80, text: "" },
      { id: "b2", x: 480, y: 0, width: 160, height: 80, text: "" },
      { id: "b3", x: 240, y: -40, width: 160, height: 240, text: "" },
    ],
    links: [{ id: "l1", from: "b1", to: "b2", fromSide: "top", toSide: "top", route: "orthogonal", points: [[80, -56], [560, -56]], text: "direct" }],
  });
  const g = obj("l1");
  const traits = [...g.querySelectorAll("path")].filter((p) => p.getAttribute("class") !== "prise");
  expect(traits).toHaveLength(1);
  expect(traits[0].getAttribute("d")).toMatch(/^M 80 0 L 80 -56 L 560 -56 L 560 /);
  expect(g.querySelector("circle")).toBeNull();
  expect(t.element.querySelector("[data-poignee]")).toBeNull();
  const pointe = g.querySelector("polygon.pointe");
  const sommets = pointe.getAttribute("points").split(" ").map((p) => p.split(",").map(Number));
  expect(sommets[0]).toEqual([560, 0]);
  expect(sommets[1][0]).toBeLessThan(sommets[0][0] + 5);
  expect(sommets[1][1]).toBeLessThan(0);
  const fo = g.querySelector("foreignObject");
  expect(Number(fo.getAttribute("x")) + Number(fo.getAttribute("width")) / 2).toBe(320);
  expect(Number(fo.getAttribute("y")) + Number(fo.getAttribute("height")) / 2).toBe(-56);
});

// Objets d'AC-132-20 : le départ de `l1` est écarté du milieu du côté droit de `b1`.
const ECART = (plus) => ({
  version: 1,
  boxes: [
    { id: "b1", x: 0, y: 0, width: 160, height: 400, text: "" },
    { id: "b2", x: 320, y: 0, width: 160, height: 80, text: "" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", fromOffset: -160, route: "orthogonal", ...plus }],
});
const traitLien = () => [...obj("l1").querySelectorAll("path")].find((p) => p.getAttribute("class") !== "prise").getAttribute("d");
const centrePoignee = () => [...t.element.querySelectorAll(".poignees .bout")].map((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))])[0];
const annuler = () => surface().dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));

test("REQ135_AC12_poignee_au_point_ecarte_ecart_garde_quand_b2_bouge_retire_au_connecteur_du_haut", () => {
  monter(ECART());
  choisirLien();
  expect(centrePoignee()).toEqual([160, 40]);
  glisser(obj("b2").querySelector(".forme"), [400, 40], [400, 80]);
  expect(dernier().boxes[1].y).toBe(40);
  expect(dernier().links[0].fromOffset).toBe(-160);
  choisirLien();
  glisser(poignee("depart"), [160, 40], [80, 2]);
  expect(dernier().links[0]).toMatchObject({ fromSide: "top" });
  expect(dernier().links[0].fromOffset).toBeUndefined();
  expect(traitLien()).toMatch(/^M 80 0 /);
  annuler();
  expect(dernier().links[0]).toMatchObject({ fromSide: "right", fromOffset: -160 });
  expect(traitLien()).toMatch(/^M 160 40 /);
});

test("REQ135_AC13_poignee_au_point_ecarte_connecteurs_au_milieu_au_repos_et_rien_de_dessine_sans_choix", () => {
  monter(ECART());
  ptr(surface(), "pointermove", 700, 500);
  expect(t.element.querySelector(".poignees")).toBeNull();
  expect(t.element.querySelector(".connecteur")).toBeNull();
  expect(obj("l1").querySelector("circle")).toBeNull();
  choisirLien();
  ptr(surface(), "pointermove", 160, 40);
  expect(centrePoignee()).toEqual([160, 40]);
  // Les connecteurs de `b1` au milieu de ses côtés (et au centre), au repos.
  const ronds = [...t.element.querySelectorAll(".connecteur")];
  expect(ronds.map((c) => `${c.getAttribute("cx")},${c.getAttribute("cy")}`).sort()).toEqual(["0,200", "160,200", "80,0", "80,200", "80,400"]);
  expect(ronds.map((c) => c.getAttribute("r"))).toEqual(["4", "4", "4", "4", "4"]);
  expect(t.element.querySelector(".connecteur.plein")).toBeNull();
  const droit = t.element.querySelector('[data-connecteur="right"][data-boite="b1"]');
  glisser(droit, [160, 200], [250, 500]);
  expect(changements).toEqual([]);
  expect(traitLien()).toMatch(/^M 160 40 /);
});

test("REQ135_AC14_poignee_lachee_sur_le_connecteur_du_meme_cote_recentre_le_depart_en_un_pas", () => {
  monter(ECART());
  choisirLien();
  glisser(poignee("depart"), [160, 40], [161, 41]);
  expect(changements).toEqual([]);
  glisser(poignee("depart"), [160, 40], [159, 200]);
  expect(changements).toHaveLength(1);
  expect(dernier().links[0]).toMatchObject({ fromSide: "right" });
  expect(dernier().links[0].fromOffset).toBeUndefined();
  expect(traitLien()).toMatch(/^M 160 200 /);
  expect(obj("l1").classList.contains("choisie")).toBe(true);
  expect(document.querySelector(".ya-toast")).toBeNull();
  annuler();
  expect(dernier().links[0].fromOffset).toBe(-160);
  expect(traitLien()).toMatch(/^M 160 40 /);
  // Un seul pas : rien d'autre à annuler.
  const apres = changements.length;
  annuler();
  expect(changements).toHaveLength(apres);
});

test("REQ135_AC14_recentrer_le_depart_garde_l_ecart_de_l_arrivee", () => {
  monter(ECART({ toOffset: 20 }));
  choisirLien();
  glisser(poignee("depart"), [160, 40], [159, 200]);
  expect(dernier().links[0].fromOffset).toBeUndefined();
  expect(dernier().links[0].toOffset).toBe(20);
});
