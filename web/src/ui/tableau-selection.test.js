import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tableau } from "./tableau.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const DOC = () => ({
  version: 1,
  boxes: [
    { id: "b1", x: 40, y: 80, width: 160, height: 80, text: "Début" },
    { id: "b2", x: 300, y: 80, width: 160, height: 80, text: "Fin" },
    { id: "b3", x: 40, y: 400, width: 160, height: 80, text: "Bas" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2" }],
  arrows: [{ id: "a1", x1: 100, y1: 300, x2: 300, y2: 300 }],
});

let t;
let changements;
function monter(doc = DOC()) {
  changements = [];
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  t = tableau({ nom: "plan.jdiag", document: doc, vue: { x: 0, y: 0, zoom: 1 }, surChangement: (d) => changements.push(d) });
  document.body.append(t.element);
  return t;
}
beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  t?.detruire();
  vi.restoreAllMocks();
});

const surface = () => t.element.querySelector("[role=application]");
const barre = () => t.element.querySelector("[role=toolbar]");
const bt = (nom) => [...barre().querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === nom);
const obj = (id) => t.element.querySelector(`[data-id="${id}"]`);
const dernier = () => changements.at(-1);
const choisis = () => [...t.element.querySelectorAll("g.choisie")].map((g) => g.getAttribute("data-id"));
const statut = () => t.element.querySelector("[role=status]");
const ptr = (cible, type, x, y) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  cible.dispatchEvent(e);
};
function glisser(cible, de, vers) {
  ptr(cible, "pointerdown", de[0], de[1]);
  ptr(surface(), "pointermove", (de[0] + vers[0]) / 2, (de[1] + vers[1]) / 2);
  ptr(surface(), "pointermove", vers[0], vers[1]);
  ptr(surface(), "pointerup", vers[0], vers[1]);
}
// Ctrl+V : le navigateur envoie ensuite l'événement `paste`, que la surface reçoit.
const touche = (key, opts = {}, cible = surface()) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts });
  cible.dispatchEvent(e);
  if (opts.ctrlKey && key === "v" && !e.defaultPrevented) cible.dispatchEvent(new Event("paste", { bubbles: true, cancelable: true }));
  return e;
};
function choisirTrois() {
  bt("Sélection").click();
  glisser(surface(), [20, 60], [480, 180]);
}

test("REQ137_AC1_AC7_selection_glisser_depuis_un_objet_choisit_et_revient_a_choisir", () => {
  monter();
  bt("Sélection").click();
  expect(surface().classList.contains("crosshair")).toBe(true);
  glisser(obj("b3").querySelector("rect"), [20, 60], [480, 180]);
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
  expect(bt("Choisir").getAttribute("aria-pressed")).toBe("true");
  expect(surface().classList.contains("crosshair")).toBe(false);
  expect(changements).toHaveLength(0);
});

test("REQ137_AC7_AC9_rectangle_provisoire_tirets_choix_d_avant_garde_ni_poignee_ni_connecteur", async () => {
  monter();
  t.element.querySelector("[data-id=b3]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  bt("Sélection").click();
  ptr(surface(), "pointerdown", 20, 60);
  ptr(surface(), "pointermove", 100, 100);
  ptr(surface(), "pointermove", 300, 200);
  const r = t.element.querySelector("g.provisoire rect");
  expect(r.getAttribute("x")).toBe("20");
  expect(r.getAttribute("width")).toBe("280");
  expect(choisis()).toEqual(["b3"]);
  expect(css).toMatch(/\.ya-tableau \.provisoire \.forme \{ fill: none; stroke: var\(--accent-fg\); stroke-width: 1\.5px; stroke-dasharray: 4 4; \}/);
  ptr(surface(), "pointerup", 300, 200);
  expect(t.element.querySelector("g.provisoire")).toBeNull();
  choisirTrois();
  expect(t.element.querySelector(".poignees")).toBeNull();
  ptr(surface(), "pointermove", 120, 100);
  expect(t.element.querySelector(".connecteurs").childElementCount).toBe(0);
  await new Promise((fin) => setTimeout(fin, 5));
  obj("a1").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  obj("b1").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  ptr(surface(), "pointermove", 121, 100);
  expect(t.element.querySelector(".connecteurs").childElementCount).toBeGreaterThan(0);
  touche("a", { ctrlKey: true });
  bt("Sélection").click();
  glisser(surface(), [20, 60], [320, 500]);
  expect(choisis()).toEqual(["b1", "b3", "a1"]);
  expect(t.element.querySelector("[data-poignee]")).toBeNull();
  const e = touche("Enter");
  expect(t.element.querySelector("[role=textbox]")).toBeNull();
  expect(e.defaultPrevented).toBe(false);
});

test("REQ137_AC6_moins_de_3_px_ne_fait_rien_rectangle_vide_efface_le_choix", () => {
  monter();
  obj("b3").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  bt("Sélection").click();
  glisser(surface(), [600, 500], [602, 500]);
  surface().querySelector("svg").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(choisis()).toEqual(["b3"]);
  expect(bt("Sélection").getAttribute("aria-pressed")).toBe("true");
  glisser(surface(), [600, 500], [700, 560]);
  expect(choisis()).toEqual([]);
  expect(bt("Choisir").getAttribute("aria-pressed")).toBe("true");
});

test("REQ137_AC9_echap_pendant_le_glisser_efface_le_rectangle_sans_changer_le_choix", () => {
  monter();
  obj("b3").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  bt("Sélection").click();
  ptr(surface(), "pointerdown", 20, 60);
  ptr(surface(), "pointermove", 300, 200);
  expect(t.element.querySelector("g.provisoire")).not.toBeNull();
  touche("Escape");
  expect(t.element.querySelector("g.provisoire")).toBeNull();
  expect(choisis()).toEqual(["b3"]);
  expect(bt("Choisir").getAttribute("aria-pressed")).toBe("true");
  ptr(surface(), "pointerup", 300, 200);
  expect(choisis()).toEqual(["b3"]);
});

test("REQ137_AC2_glisser_un_objet_choisi_deplace_les_boites_et_fleches_choisies_fleches_clavier", () => {
  monter();
  choisirTrois();
  glisser(obj("b1").querySelector("rect"), [100, 120], [200, 120]);
  const d = dernier();
  expect(d.boxes.map((b) => [b.id, b.x])).toEqual([["b1", 140], ["b2", 400], ["b3", 40]]);
  expect(d.arrows[0]).toMatchObject({ x1: 100, x2: 300 });
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
  touche("ArrowDown");
  expect(dernier().boxes.map((b) => b.y)).toEqual([90, 90, 400]);
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
});

test("REQ137_AC2_glisser_une_boite_non_choisie_la_choisit_seule", () => {
  monter();
  choisirTrois();
  glisser(obj("b3").querySelector("rect"), [100, 440], [100, 500]);
  expect(choisis()).toEqual(["b3"]);
  expect(dernier().boxes.map((b) => b.x)).toEqual([40, 300, 40]);
  expect(dernier().boxes[2].y).toBe(460);
});

test("REQ137_AC3_ctrl_a_choisit_tout_suppr_efface_les_choisis_avec_leurs_liens", () => {
  monter();
  const e = touche("a", { ctrlKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(choisis()).toEqual(["b1", "b2", "b3", "l1", "a1"]);
  touche("Escape");
  bt("Sélection").click();
  glisser(surface(), [20, 60], [320, 500]);
  expect(choisis()).toEqual(["b1", "b3", "a1"]);
  touche("Delete");
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2"]);
  expect(dernier().links).toEqual([]);
  expect(dernier().arrows).toEqual([]);
  expect(choisis()).toEqual([]);
});

test("REQ137_AC6_ctrl_a_en_saisie_n_est_pas_intercepte", () => {
  monter();
  t.element.querySelector("g.boite rect").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, button: 0 }));
  const zone = t.element.querySelector("[role=textbox]");
  const e = touche("a", { ctrlKey: true }, zone);
  expect(e.defaultPrevented).toBe(false);
  expect(t.element.querySelector("[role=textbox]")).not.toBeNull();
  expect(choisis()).toEqual(["b1"]);
});

test("REQ137_AC8_aria_activedescendant_statut_tab_et_echap", () => {
  monter();
  expect(statut().textContent).toBe("");
  choisirTrois();
  expect(surface().getAttribute("aria-activedescendant")).toBe(obj("b1").id);
  expect(statut().textContent).toBe("3 objets choisis");
  expect(statut().classList.contains("masque")).toBe(true);
  touche("Tab");
  expect(choisis()).toEqual(["b2"]);
  expect(statut().textContent).toBe("");
  choisirTrois();
  touche("Escape");
  expect(choisis()).toEqual([]);
  expect(surface().hasAttribute("aria-activedescendant")).toBe(false);
  expect(statut().textContent).toBe("");
});

test("REQ137_AC8_AC129_13_aide_cite_ctrl_a_c_v", () => {
  monter();
  const aide = document.getElementById(surface().getAttribute("aria-describedby")).textContent;
  expect(aide).toContain("Ctrl+A : tout choisir. Ctrl+C, Ctrl+V : copier, coller.");
  expect(bt("Sélection").getAttribute("aria-label")).toBe("Sélection");
});

test("REQ133_AC10_outil_selection_pointeur_crosshair", () => {
  monter();
  expect(surface().classList.contains("crosshair")).toBe(false);
  bt("Sélection").click();
  expect(surface().classList.contains("crosshair")).toBe(true);
});

test("REQ137_AC4_copier_coller_deux_fois_puis_autre_onglet_et_lien_seul", async () => {
  monter();
  const a = t;
  const pa = changements;
  choisirTrois();
  touche("c", { ctrlKey: true });
  const e = touche("v", { ctrlKey: true });
  expect(e.defaultPrevented).toBe(false); // le collage se fait à l'événement `paste`, que le navigateur envoie ensuite
  expect(dernier().boxes.slice(3).map((b) => [b.id, b.x, b.y])).toEqual([["b4", 60, 100], ["b5", 320, 100]]);
  expect(choisis()).toEqual(["b4", "b5", "l2"]);
  expect(statut().textContent).toBe("3 objets choisis");
  touche("v", { ctrlKey: true });
  expect(dernier().boxes.slice(5).map((b) => [b.x, b.y])).toEqual([[80, 120], [340, 120]]);
  // autre instance : le presse-papiers est partagé
  const b = tableau({ nom: "b.jdiag", document: { version: 1, boxes: [], links: [], arrows: [] }, vue: { x: 0, y: 0, zoom: 1 }, surChangement: (d) => changements.push(d) });
  document.body.append(b.element);
  t = b;
  changements = [];
  touche("v", { ctrlKey: true }, b.element.querySelector("[role=application]"));
  expect(dernier().boxes.map((x) => [x.id, x.text, x.x])).toEqual([["b1", "Début", 100], ["b2", "Fin", 360]]);
  expect(dernier().links).toHaveLength(1);
  b.detruire();
  t = a;
  expect(pa.length).toBeGreaterThan(0);
  // lien seul : rien copié, rien collé
  await new Promise((r) => setTimeout(r, 0));
  t.element.querySelector("[data-id=l1]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  touche("c", { ctrlKey: true });
  expect(choisis()).toEqual(["l1"]);
  const n = changements.length;
  touche("v", { ctrlKey: true });
  expect(changements).toHaveLength(n);
});

test("REQ137_AC6_ctrl_c_et_v_en_saisie_ne_sont_pas_interceptes", () => {
  monter();
  t.element.querySelector("g.boite rect").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, button: 0 }));
  const zone = t.element.querySelector("[role=textbox]");
  expect(touche("v", { ctrlKey: true }, zone).defaultPrevented).toBe(false);
  expect(touche("c", { ctrlKey: true }, zone).defaultPrevented).toBe(false);
});

// Le document d'AC-137-1 avec `ajout`, boîte non choisie placée derrière les autres (début de liste) ou devant.
const avecBoite = (ajout, devant = false) => {
  const d = DOC();
  d.boxes = devant ? [...d.boxes, ajout] : [ajout, ...d.boxes];
  return d;
};
const B4 = { id: "b4", x: 0, y: 0, width: 600, height: 300, text: "Fond" };
const vueSvg = () => surface().querySelector("svg").getAttribute("viewBox");
const positions = (d) => Object.fromEntries(d.boxes.map((b) => [b.id, [b.x, b.y]]));
const clic = (cible) => cible.dispatchEvent(new MouseEvent("click", { bubbles: true }));
// Laisse passer le `click` ignoré après un rectangle de sélection.
const apresSelection = () => new Promise((fin) => setTimeout(fin, 5));
const survol = (x, y) => ptr(surface(), "pointermove", x, y);
const pointeurs = () => ["sur-groupe", "tire-groupe", "crosshair", "tiree"].filter((c) => surface().classList.contains(c));

test("REQ137_AC12_glisser_depuis_un_vide_ou_un_lien_du_groupe_deplace_tout_en_un_pas", () => {
  for (const depart of [() => surface().querySelector("svg"), () => obj("l1").querySelector("path")]) {
    document.body.innerHTML = "";
    t?.detruire();
    monter();
    choisirTrois();
    const vue = vueSvg();
    const y = depart().tagName === "svg" ? 90 : 120;
    glisser(depart(), [250, y], [350, y]);
    expect(positions(dernier())).toEqual({ b1: [140, 80], b2: [400, 80], b3: [40, 400] });
    expect(dernier().arrows).toEqual(DOC().arrows);
    expect(dernier().links).toEqual(DOC().links);
    expect(vueSvg()).toBe(vue);
    expect(choisis()).toEqual(["b1", "b2", "l1"]);
    touche("z", { ctrlKey: true });
    expect(dernier()).toEqual(DOC());
    const n = changements.length;
    touche("z", { ctrlKey: true });
    expect(changements).toHaveLength(n);
  }
});

test("REQ137_AC13_un_objet_non_choisi_sous_le_groupe_ne_bouge_pas_hors_du_rectangle_il_se_choisit_seul", () => {
  monter(avecBoite(B4));
  choisirTrois();
  glisser(obj("b4").querySelector("rect"), [250, 90], [350, 90]);
  expect(positions(dernier())).toEqual({ b4: [0, 0], b1: [140, 80], b2: [400, 80], b3: [40, 400] });
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
  glisser(obj("b4").querySelector("rect"), [550, 250], [580, 250]);
  expect(choisis()).toEqual(["b4"]);
  expect(positions(dernier())).toEqual({ b4: [30, 0], b1: [140, 80], b2: [400, 80], b3: [40, 400] });
});

test("REQ137_AC14_clic_dans_un_vide_du_groupe_annule_le_choix_hors_du_groupe_la_vue_bouge", async () => {
  monter();
  choisirTrois();
  await apresSelection();
  ptr(surface(), "pointerdown", 250, 90);
  ptr(surface(), "pointerup", 250, 90);
  clic(surface().querySelector("svg"));
  expect(choisis()).toEqual([]);
  expect(changements).toHaveLength(0);

  choisirTrois();
  let vue = vueSvg();
  glisser(surface().querySelector("svg"), [250, 220], [250, 260]);
  expect(vueSvg()).not.toBe(vue);
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
  expect(changements).toHaveLength(0);

  touche("Escape");
  await apresSelection();
  clic(obj("b1").querySelector("rect"));
  vue = vueSvg();
  expect(choisis()).toEqual(["b1"]);
  glisser(surface().querySelector("svg"), [250, 90], [250, 130]);
  expect(vueSvg()).not.toBe(vue);
  expect(changements).toHaveLength(0);
});

test("REQ137_AC14_outil_rectangle_dans_le_rectangle_du_groupe_trace_une_forme", () => {
  monter();
  choisirTrois();
  bt("Rectangle").click();
  glisser(surface().querySelector("svg"), [250, 90], [350, 190]);
  expect(dernier().boxes).toHaveLength(4);
  expect(dernier().boxes.slice(0, 3)).toEqual(DOC().boxes);
});

test("REQ137_AC15_pointeur_du_groupe_selon_la_place_le_choix_et_l_outil_sans_cadre", async () => {
  monter();
  choisirTrois();
  await apresSelection();
  survol(250, 90);
  expect(pointeurs()).toEqual(["sur-groupe"]);
  survol(250, 120);
  expect(pointeurs()).toEqual(["sur-groupe"]);
  survol(250, 220);
  expect(pointeurs()).toEqual([]);
  survol(250, 90);
  ptr(surface(), "pointerleave", 900, 90);
  expect(pointeurs()).toEqual([]);

  // Pointeur immobile : le clavier et l'outil changent le pointeur.
  survol(250, 90);
  touche("Escape");
  expect(pointeurs()).toEqual([]);
  touche("a", { ctrlKey: true });
  expect(pointeurs()).toEqual(["sur-groupe"]);
  bt("Sélection").click();
  expect(pointeurs()).toEqual(["crosshair"]);
  bt("Choisir").click();
  survol(250, 90);
  bt("Rectangle").click();
  expect(pointeurs()).toEqual(["crosshair"]);
  touche("Escape");
  expect(pointeurs()).toEqual(["sur-groupe"]);
  touche("Escape");
  clic(obj("b1").querySelector("rect"));
  expect(choisis()).toEqual(["b1"]);
  expect(pointeurs()).toEqual([]);

  // Glisser du groupe, depuis un vide puis depuis une boîte choisie.
  choisirTrois();
  for (const depart of [() => surface().querySelector("svg"), () => obj("b1").querySelector("rect")]) {
    ptr(depart(), "pointerdown", 100, 90);
    ptr(surface(), "pointermove", 130, 90);
    expect(pointeurs()).toContain("tire-groupe");
    expect(t.element.querySelector("g.provisoire, rect[width='420']")).toBeNull();
    ptr(surface(), "pointerup", 130, 90);
    expect(pointeurs()).toEqual(["sur-groupe"]);
    expect(statut().textContent).toBe("3 objets choisis");
  }
});

test("REQ137_AC15_pointeur_recalcule_au_lacher_et_a_la_molette", () => {
  monter();
  // Sans recalcul au lâcher, le dernier point survolé, dans le groupe, garderait le pointeur du déplacement.
  survol(250, 90);
  bt("Sélection").click();
  glisser(surface(), [20, 60], [480, 180]);
  expect(pointeurs()).toEqual([]);
  survol(250, 90);
  expect(pointeurs()).toEqual(["sur-groupe"]);
  glisser(surface().querySelector("svg"), [600, 500], [600, 450]);
  expect(pointeurs()).toEqual([]);
  // La molette amène sous la souris immobile un point hors du groupe (250, 340), puis de nouveau dedans.
  const molette = (deltaY) => surface().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 250, clientY: 40, deltaY }));
  molette(0);
  expect(pointeurs()).toEqual(["sur-groupe"]);
  molette(200);
  expect(pointeurs()).toEqual([]);
});

test("REQ137_AC15_objet_non_choisi_dans_le_groupe_move_et_connecteur_crosshair_regles_de_style", () => {
  monter();
  choisirTrois();
  // Posée après le choix : le rectangle de sélection l'aurait choisie.
  t.definirDocument(avecBoite({ id: "b5", x: 218, y: 88, width: 64, height: 64, text: "" }, true));
  expect(choisis()).toEqual(["b1", "b2", "l1"]);
  survol(235, 100);
  expect(pointeurs()).toEqual(["sur-groupe"]);
  survol(250, 88);
  expect(t.element.querySelector('.connecteurs [data-boite="b5"][data-connecteur="top"]')).not.toBeNull();
  const regle = css.indexOf(".ya-tableau-surface.sur-groupe, .ya-tableau-surface.sur-groupe * { cursor: move; }");
  expect(regle).toBeGreaterThan(-1);
  // À spécificité égale, l'attente, écrite après, garde `progress` ; le connecteur, plus spécifique, garde `crosshair`.
  expect(css.indexOf(".ya-tableau-surface.ya-attente *")).toBeGreaterThan(regle);
  expect(css).toMatch(/\.ya-tableau \.connecteurs \.prise \{[^}]*cursor: crosshair/);
  expect(css).toContain(".ya-tableau-surface.tire-groupe, .ya-tableau-surface.tire-groupe * { cursor: grabbing !important; }");
});
