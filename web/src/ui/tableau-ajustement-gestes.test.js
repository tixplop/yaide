import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tableau } from "./tableau.js";

const css = readFileSync("web/src/ui/composants.css", "utf8");
const DOC = (route = "orthogonal", extra = {}) => ({
  version: 1,
  boxes: [
    { id: "b1", x: 0, y: 0, width: 160, height: 80, text: "" },
    { id: "b2", x: 400, y: 200, width: 160, height: 80, text: "" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", route, ...extra }],
});

let t;
let changements;
function monter(doc = DOC(), vue = { x: 0, y: 0, zoom: 1 }) {
  changements = [];
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  t = tableau({ nom: "plan.jdiag", document: doc, vue, surChangement: (d) => changements.push(d), surVue: () => {} });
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
const dernier = () => changements.at(-1);
const ptr = (cible, type, x, y) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  cible.dispatchEvent(e);
};
const ctrl = (key) => surface().dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
const choisirLien = () => t.element.querySelector('[data-id="l1"] .prise').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const prises = () => [...t.element.querySelectorAll('[data-poignee="segment"]')];
const centre = (r) => [Number(r.getAttribute("x")) + Number(r.getAttribute("width")) / 2, Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2];
const poigneeEn = (x, y) => prises().find((r) => centre(r)[0] === x && centre(r)[1] === y);
function tirer(el, de, vers) {
  ptr(el, "pointerdown", de[0], de[1]);
  ptr(surface(), "pointermove", (de[0] + vers[0]) / 2, (de[1] + vers[1]) / 2);
  ptr(surface(), "pointermove", vers[0], vers[1]);
}
const lacher = (x, y) => ptr(surface(), "pointerup", x, y);
const regle = (sel) => css.split("\n").filter((l) => l.startsWith(sel));

test("REQ244_AC1_trois_poignees_glisser_un_point_ctrl_z_ctrl_y_et_le_lien_reste_choisi", () => {
  monter();
  choisirLien();
  expect(prises().map((r) => centre(r))).toEqual([[220, 40], [280, 140], [340, 240]]);
  expect(t.element.querySelectorAll('[data-poignee="depart"], [data-poignee="arrivee"]')).toHaveLength(2);
  tirer(poigneeEn(280, 140), [280, 140], [340, 170]);
  lacher(340, 170);
  expect(dernier().links[0]).toMatchObject({ points: [[340, 40], [340, 240]], fromSide: "right", toSide: "left" });
  expect(t.element.querySelector('[data-id="l1"]').classList.contains("choisie")).toBe(true);
  expect(document.activeElement).toBe(surface());
  ctrl("z");
  expect(dernier().links[0].points).toBeUndefined();
  ctrl("y");
  expect(dernier().links[0].points).toEqual([[340, 40], [340, 240]]);
  ctrl("z");
  expect(dernier().links[0].points).toBeUndefined();
});

test("REQ244_AC4_lien_courbe_une_poignee_au_milieu_et_le_glisser_ecrit_un_point", () => {
  monter(DOC("curved"));
  choisirLien();
  expect(prises()).toHaveLength(1);
  expect(prises()[0].getAttribute("data-sens")).toBe("courbe");
  const [x, y] = centre(prises()[0]);
  tirer(prises()[0], [x, y], [200, 200]);
  lacher(200, 200);
  expect(dernier().links[0].points).toEqual([[200, 200]]);
  expect(t.element.querySelector('[data-id="l1"]').classList.contains("choisie")).toBe(true);
  t.detruire();
  monter(DOC("direct"));
  choisirLien();
  expect(prises()).toHaveLength(0);
});

test("REQ244_AC6_le_trace_ajuste_suit_deux_boites_deplacees_ensemble_et_se_perd_si_une_seule_bouge", () => {
  monter();
  choisirLien();
  tirer(poigneeEn(280, 140), [280, 140], [340, 170]);
  lacher(340, 170);
  ctrl("a");
  const rect = t.element.querySelector('[data-id="b1"] rect');
  tirer(rect, [80, 40], [120, 40]);
  lacher(120, 40);
  expect(dernier().links[0].points).toEqual([[380, 40], [380, 240]]);
  t.detruire();
  monter(DOC("orthogonal", { points: [[340, 40], [340, 240]] }));
  tirer(t.element.querySelector('[data-id="b2"] rect'), [480, 240], [480, 280]);
  lacher(480, 280);
  expect(dernier().links[0].points).toBeUndefined();
  expect(dernier().boxes[1].y).toBe(240);
  ctrl("z");
  expect(dernier().links[0].points).toEqual([[340, 40], [340, 240]]);
});

test("REQ244_AC7_deux_pixels_ne_changent_rien_double_clic_saisie_deux_objets_sans_poignee_outil_cercle_sans_creation", () => {
  monter();
  choisirLien();
  tirer(poigneeEn(280, 140), [280, 140], [281, 142]);
  lacher(281, 142);
  expect(changements).toEqual([]);
  expect(t.element.querySelector('[data-id="l1"]').classList.contains("choisie")).toBe(true);
  poigneeEn(280, 140).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(t.element.querySelector('[data-id="l1"]').classList.contains("choisie")).toBe(true);
  poigneeEn(280, 140).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
  expect(t.element.querySelector("[role=textbox]")).not.toBeNull();
  t.detruire();
  monter();
  ctrl("a");
  expect(prises()).toHaveLength(0);
  t.detruire();
  monter();
  choisirLien();
  t.element.querySelector(".ya-tableau-outils [aria-label=Cercle]").click();
  tirer(poigneeEn(280, 140), [280, 140], [340, 170]);
  lacher(340, 170);
  expect(dernier().links[0].points).toEqual([[340, 40], [340, 240]]);
  expect(dernier().boxes).toHaveLength(2);
});

test("REQ244_AC8_sortie_de_16_px_sans_poignee_a_100_pour_cent_avec_a_200_masquees_et_au_dessus_de_l_etiquette", () => {
  const points = [[176, 40], [176, 140], [280, 140], [280, 240]];
  monter(DOC("orthogonal", { points, text: "oui" }));
  choisirLien();
  expect(prises().map((r) => r.getAttribute("data-rang"))).toEqual(["1", "2", "3", "4"]);
  expect(prises().some((r) => centre(r)[0] === 168 && centre(r)[1] === 40)).toBe(false);
  t.detruire();
  monter(DOC("orthogonal", { points, text: "oui" }), { x: 0, y: 0, zoom: 2 });
  choisirLien();
  expect(poigneeEn(168, 40)).toBeDefined();
  const groupe = t.element.querySelector(".poignees.segments");
  expect(groupe.getAttribute("aria-hidden")).toBe("true");
  expect(groupe.querySelector("[tabindex]")).toBeNull();
  expect(t.element.querySelector('[data-id="l1"] foreignObject').compareDocumentPosition(groupe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(t.element.querySelector(".connecteurs").compareDocumentPosition(groupe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("REQ244_AC9_barrette_de_12_x_6_a_l_ecran_a_tout_zoom_rond_creux_zone_de_16_et_pointeurs", () => {
  for (const zoom of [0.5, 2]) {
    monter(DOC(), { x: 0, y: 0, zoom });
    choisirLien();
    const [h, v] = [poigneeEn(220, 40), poigneeEn(280, 140)];
    const barrette = (r) => r.parentNode.querySelector(".barrette");
    expect([Number(barrette(h).getAttribute("width")) * zoom, Number(barrette(h).getAttribute("height")) * zoom, Number(barrette(h).getAttribute("rx")) * zoom]).toEqual([12, 6, 3]);
    expect([Number(barrette(v).getAttribute("width")) * zoom, Number(barrette(v).getAttribute("height")) * zoom]).toEqual([6, 12]);
    expect(Number(h.getAttribute("width")) * zoom).toBe(16);
    expect(h.getAttribute("data-sens")).toBe("horizontal");
    expect(v.getAttribute("data-sens")).toBe("vertical");
    t.detruire();
  }
  monter(DOC("curved"));
  choisirLien();
  expect(Number(prises()[0].parentNode.querySelector(".rond").getAttribute("r")) * 2).toBe(9);
  expect(regle(".ya-tableau .poignees.segments .barrette")[0]).toMatch(/fill: var\(--bg-200\); stroke: var\(--accent-fg\); stroke-width: 1\.5px/);
  expect(regle(".ya-tableau .poignees.segments .segment:hover")[0]).toMatch(/fill: var\(--accent-fg\); stroke: var\(--bg-200\); stroke-width: var\(--trait\)/);
  expect(regle('.ya-tableau .poignees .prise[data-sens="horizontal"]')[0]).toContain("cursor: row-resize");
  expect(regle('.ya-tableau .poignees .prise[data-sens="vertical"]')[0]).toContain("cursor: col-resize");
  expect(regle('.ya-tableau .poignees .prise[data-sens="courbe"]')[0]).toContain("cursor: move");
});

test("REQ244_AC10_pendant_le_glisser_seule_la_poignee_tenue_puis_trois_poignees_au_lacher_sans_toast", () => {
  monter(DOC("orthogonal", { text: "oui" }));
  choisirLien();
  const statut = t.element.querySelector("[role=status]").textContent;
  tirer(poigneeEn(280, 140), [280, 140], [340, 170]);
  const lien = t.element.querySelector('[data-id="l1"]');
  expect(lien.classList.contains("choisie")).toBe(true);
  expect(lien.querySelector("path.trait").getAttribute("d")).toContain("340");
  expect(prises().map((r) => centre(r))).toEqual([[340, 140]]);
  const fo = lien.querySelector("foreignObject");
  expect([Number(fo.getAttribute("x")) + Number(fo.getAttribute("width")) / 2, Number(fo.getAttribute("y")) + Number(fo.getAttribute("height")) / 2]).toEqual([340, 80]);
  expect(t.element.querySelector(".segment.tenue")).not.toBeNull();
  expect(t.element.querySelector('[data-poignee="depart"], [data-poignee="arrivee"]')).toBeNull();
  expect(surface().classList.contains("segment-vertical")).toBe(true);
  expect(regle(".ya-tableau-surface.segment-vertical, ")[0]).toContain("cursor: col-resize !important");
  expect(css).toMatch(/segment-courbe\) \* \{ user-select: none/);
  lacher(340, 170);
  expect(prises().map((r) => centre(r))).toEqual([[250, 40], [340, 140], [370, 240]]);
  expect(t.element.querySelectorAll('[data-poignee="depart"], [data-poignee="arrivee"]')).toHaveLength(2);
  expect(surface().classList.contains("segment-vertical")).toBe(false);
  expect(document.querySelector(".ya-toast")).toBeNull();
  expect(t.element.querySelector("[role=status]").textContent).toBe(statut);
});

test("REQ244_AC10_la_marche_de_10_px_est_dessinee_pendant_le_glisser_et_fusionnee_au_lacher", () => {
  monter();
  choisirLien();
  tirer(poigneeEn(220, 40), [220, 40], [220, 230]);
  expect(dernier().links[0].points).toEqual([[176, 40], [176, 230], [280, 230], [280, 240]]);
  lacher(220, 230);
  expect(dernier().links[0].points).toEqual([[176, 40], [176, 240]]);
  ctrl("z");
  expect(dernier().links[0].points).toBeUndefined();
});
