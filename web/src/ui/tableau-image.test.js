import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tableau } from "./tableau.js";
import { lireImage, placerImage, redimensionner, REFUS_FORMAT, REFUS_TAILLE } from "./tableau-image.js";
import { zoneToasts } from "./toasts.js";
import { ptr, simulerDecodage } from "./aide-glisse.js";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const image = (extra = {}) => ({ id: "i1", x: 100, y: 100, width: 400, height: 200, shape: "image", text: "", image: PNG, ...extra });
const fin = { id: "b2", x: 560, y: 160, width: 160, height: 80, text: "Fin" };
const DOC = (boxes = [image(), fin], links = []) => ({ version: 1, boxes, links, arrows: [] });

let t;
let changements;
let surVue;
function monter(doc = DOC(), vue = { x: 0, y: 0, zoom: 1 }) {
  t?.detruire();
  document.body.innerHTML = "";
  changements = [];
  surVue = vi.fn();
  t = tableau({ nom: "plan.jdiag", document: doc, vue, surChangement: (d) => changements.push(d), surVue });
  document.body.append(t.element);
}
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  vi.stubGlobal("requestAnimationFrame", (f) => (f(), 0));
});
afterEach(() => {
  t?.detruire();
  t = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete navigator.clipboard;
});

const surface = () => t.element.querySelector("[role=application]");
const obj = (id) => t.element.querySelector(`[data-id="${id}"]`);
const noeud = (id = "i1") => obj(id).querySelector("image");
const dernier = () => changements.at(-1);
const boite = (id = "i1") => dernier().boxes.find((b) => b.id === id);
const clic = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const choisir = (id = "i1") => clic(obj(id).querySelector(".forme"));
const glisser = (depuis, [x0, y0], [x1, y1]) => {
  ptr(depuis, "pointerdown", x0, y0);
  ptr(surface(), "pointermove", x1, y1);
  ptr(surface(), "pointerup", x1, y1);
};
const touche = (key, opts = {}) => surface().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
const poignee = () => t.element.querySelector('[data-poignee="taille"]');
const connecteur = (cote) => t.element.querySelector(`[data-connecteur="${cote}"]`);
const num = (el, a) => Number(el.getAttribute(a));
const rect = (el) => [num(el, "x"), num(el, "y"), num(el, "width"), num(el, "height")];
const centres = (selecteur) => [...t.element.querySelectorAll(selecteur)].map((r) => [num(r, "cx"), num(r, "cy")]);
const bouton = (nom) => t.element.querySelector(`.ya-tableau-outils [aria-label="${nom}"]`);
const cotes = () => [...t.element.querySelectorAll("[data-connecteur]")].map((p) => p.getAttribute("data-connecteur")).sort();

test("REQ293_AC5_redimensionner_le_long_de_la_diagonale_jamais_sous_8_px", () => {
  const origine = { width: 400, height: 200 };
  expect(redimensionner(origine, 100, 50)).toEqual({ width: 500, height: 250 });
  expect(redimensionner(origine, -100, -50)).toEqual({ width: 300, height: 150 });
  expect(redimensionner(origine, 100, 0)).toEqual({ width: 480, height: 240 });
  expect(redimensionner(origine, -2000, -2000)).toEqual({ width: 16, height: 8 });
  expect(redimensionner({ width: 200, height: 400 }, -2000, -2000)).toEqual({ width: 8, height: 16 });
  expect(redimensionner(origine, 1, 0)).toEqual({ width: 401, height: 200 });
});

test("REQ293_AC5_glisser_la_poignee_garde_les_proportions_et_un_seul_ctrl_z_rend_la_taille", () => {
  monter();
  choisir();
  ptr(poignee(), "pointerdown", 504, 304);
  ptr(surface(), "pointermove", 560, 330);
  // 100 px à droite seulement : mesurés le long de la diagonale.
  ptr(surface(), "pointermove", 604, 304);
  ptr(surface(), "pointerup", 604, 304);
  expect(boite()).toMatchObject({ x: 100, y: 100, width: 480, height: 240, image: PNG });
  touche("z", { ctrlKey: true });
  expect(boite()).toMatchObject({ width: 400, height: 200 });
  touche("z", { ctrlKey: true });
  expect(boite()).toMatchObject({ width: 400, height: 200 });
});

test("REQ293_AC6_connecteurs_liens_dans_les_deux_sens_suivi_et_suppression", () => {
  monter();
  ptr(surface(), "pointermove", 300, 200);
  expect(cotes()).toEqual(["bottom", "center", "left", "right", "top"]);
  glisser(connecteur("right"), [500, 200], [640, 200]);
  expect(dernier().links[0]).toMatchObject({ from: "i1", to: "b2", fromSide: "right" });
  ptr(surface(), "pointermove", 640, 200);
  glisser(connecteur("top"), [640, 160], [300, 200]);
  expect(dernier().links[1]).toMatchObject({ from: "b2", to: "i1" });
  const traits = () => [...t.element.querySelectorAll("g.lien .trait")].map((p) => p.getAttribute("d"));
  let avant = traits();
  glisser(obj("i1").querySelector(".forme"), [300, 200], [300, 260]);
  expect(traits()[0]).not.toBe(avant[0]);
  expect(traits()[1]).not.toBe(avant[1]);
  choisir();
  avant = traits();
  glisser(poignee(), [504, 364], [604, 414]);
  expect(traits()[0]).not.toBe(avant[0]);
  expect(traits()[1]).not.toBe(avant[1]);
  choisir();
  touche("Delete");
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2"]);
  expect(dernier().links).toEqual([]);
});

test("REQ293_AC7_pas_de_saisie_ni_de_style_arriere_plan_et_rouge_au_seul_rectangle", () => {
  monter(DOC([fin, image()]));
  obj("i1").querySelector(".forme").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, button: 0, clientX: 300, clientY: 200 }));
  expect(t.element.querySelector("[role=textbox]")).toBeNull();
  expect(obj("i1").classList.contains("choisie")).toBe(true);
  touche("Enter");
  expect(t.element.querySelector("[role=textbox]")).toBeNull();
  for (const nom of ["Rouge", "50 %", "Épais", "Gras", "Grand", "À gauche"]) clic(bouton(nom));
  expect(changements).toEqual([]);
  clic(bouton("Arrière-plan"));
  expect(dernier().boxes.map((b) => b.id)).toEqual(["i1", "b2"]);
  clic(bouton("Par défaut"));
  touche("a", { ctrlKey: true });
  clic(bouton("Rouge"));
  expect(boite("b2").color).toBe("red");
  expect(boite("i1")).toEqual(image());
});

test("REQ293_AC12_anneau_a_3_px_poignee_au_coin_et_ni_fond_ni_contour_a_tout_zoom", () => {
  for (const zoom of [0.25, 1, 2]) {
    monter(DOC([image({ weight: "thick" }), fin]), { x: 0, y: 0, zoom });
    choisir();
    const marge = 4 / zoom;
    const anneau = t.element.querySelector(".anneau");
    expect(anneau.tagName).toBe("rect");
    expect(anneau.getAttribute("rx")).toBeNull();
    expect(rect(anneau)).toEqual([100 - marge, 100 - marge, 400 + 2 * marge, 200 + 2 * marge]);
    const carre = t.element.querySelector(".poignees .carre");
    expect([num(carre, "x") + 4 / zoom, num(carre, "y") + 4 / zoom]).toEqual([500 + marge, 300 + marge]);
    expect(t.element.querySelector("[data-connecteur]")).toBeNull();
    expect(obj("i1").getAttribute("class")).toBe("boite forme-image choisie");
  }
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toContain(".ya-tableau .boite.forme-image .forme { fill: transparent; stroke: none; pointer-events: all; }");
  expect(css).toContain(".ya-tableau .anneaux .anneau { fill: none; stroke: var(--accent-fg); stroke-width: 2px; }");
});

test("REQ293_AC12_plusieurs_sans_poignee_clic_a_vide_et_curseur_pendant_le_geste", () => {
  monter();
  touche("a", { ctrlKey: true });
  expect(t.element.querySelectorAll(".anneau")).toHaveLength(1);
  expect(poignee()).toBeNull();
  clic(surface().querySelector("svg"));
  expect(t.element.querySelector(".anneau")).toBeNull();
  choisir();
  ptr(poignee(), "pointerdown", 504, 304);
  ptr(surface(), "pointermove", 604, 354);
  expect(surface().classList.contains("redimensionne")).toBe(true);
  expect(t.element.querySelector("[data-connecteur]")).toBeNull();
  expect(rect(t.element.querySelector(".anneau"))).toEqual([96, 96, 508, 258]);
  expect(rect(noeud())).toEqual([100, 100, 500, 250]);
  ptr(surface(), "pointerup", 604, 354);
  expect(surface().classList.contains("redimensionne")).toBe(false);
  expect(readFileSync("web/src/ui/composants.css", "utf8")).toContain(".ya-tableau-surface.redimensionne, .ya-tableau-surface.redimensionne * { cursor: nwse-resize !important; }");
});

test("REQ293_AC14_reglages_du_texte_inactifs_plan_actif_et_rouge_pour_la_suite", () => {
  monter();
  choisir();
  const inactifs = [...t.element.querySelectorAll('.ya-tableau-outils [aria-disabled="true"]')];
  expect(inactifs).toHaveLength(11 + 6);
  expect(bouton("Premier plan").getAttribute("aria-disabled")).not.toBe("true");
  expect(bouton("Arrière-plan").getAttribute("aria-disabled")).not.toBe("true");
  clic(bouton("Rouge"));
  expect(bouton("Rouge").getAttribute("aria-pressed")).toBe("true");
  expect(changements).toEqual([]);
  t.ajouterBoite();
  expect(dernier().boxes.at(-1).color).toBe("red");
});

test("REQ293_AC16_petite_image_quatre_connecteurs_hors_des_cotes_deplacement_et_lien", () => {
  const petite = image({ width: 16, height: 16 });
  monter(DOC([petite, fin]));
  ptr(surface(), "pointermove", 108, 108);
  expect(cotes()).toEqual(["bottom", "left", "right", "top"]);
  expect(centres(".connecteur").sort()).toEqual([[108, 122], [108, 94], [122, 108], [94, 108]].sort());
  expect(rect(connecteur("right"))).toEqual([116, 100, 14, 16]);
  glisser(obj("i1").querySelector(".forme"), [108, 108], [128, 128]);
  expect(boite()).toMatchObject({ x: 120, y: 120 });
  expect(dernier().links).toEqual([]);
  ptr(surface(), "pointermove", 128, 128);
  glisser(connecteur("right"), [142, 128], [640, 200]);
  expect(dernier().links[0]).toMatchObject({ from: "i1", to: "b2", fromSide: "right" });
});

test("REQ293_AC16_le_seuil_de_40_par_24_px_suit_le_zoom", () => {
  for (const [largeur, hauteur, zoom] of [[40, 24, 1], [39, 200, 1], [200, 23, 1], [200, 200, 0.1]]) {
    monter(DOC([image({ width: largeur, height: hauteur })]), { x: 0, y: 0, zoom });
    ptr(surface(), "pointermove", 101 * zoom, 101 * zoom);
    const bas = connecteur("bottom");
    // Petite : la zone commence au côté ; sinon elle est centrée sur lui.
    const petite = largeur * zoom < 40 || hauteur * zoom < 24;
    expect(num(bas, "y")).toBeCloseTo(petite ? 100 + hauteur : 100 + hauteur - 8 / zoom);
    expect(cotes()).toHaveLength(4);
  }
});

test("REQ293_AC6_image_en_cible_d_un_lien_rectangle_de_l_anneau_sous_l_image", () => {
  monter();
  ptr(surface(), "pointermove", 640, 200);
  ptr(connecteur("left"), "pointerdown", 560, 200);
  ptr(surface(), "pointermove", 300, 200);
  const g = obj("i1");
  expect(g.classList.contains("cible")).toBe(true);
  expect(g.firstElementChild.getAttribute("class")).toBe("surcouche");
  expect(rect(g.firstElementChild)).toEqual([96, 96, 408, 208]);
});

test("REQ293_AC10_le_noeud_image_est_garde_d_un_dessin_a_l_autre_et_oublie_apres_effacement", () => {
  monter();
  const n = noeud();
  expect(n.getAttribute("href")).toBe(PNG);
  expect(n.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
  expect(n.getAttribute("aria-hidden")).toBe("true");
  expect(obj("i1").querySelector("foreignObject")).toBeNull();
  glisser(obj("i1").querySelector(".forme"), [300, 200], [340, 220]);
  expect(noeud()).toBe(n);
  expect(rect(n)).toEqual([140, 120, 400, 200]);
  choisir();
  touche("Delete");
  touche("z", { ctrlKey: true });
  expect(noeud()).not.toBe(n);
  expect(noeud().getAttribute("href")).toBe(PNG);
});

test("REQ293_AC6_image_nommee_et_son_lien_aussi", () => {
  monter(DOC([image(), fin], [{ id: "l1", from: "i1", to: "b2" }]));
  expect(obj("i1").getAttribute("aria-label")).toBe("Image");
  expect(obj("i1").getAttribute("aria-roledescription")).toBe("boîte");
  expect(obj("l1").getAttribute("aria-label")).toBe("De Image vers Fin");
});

const fichier = (type = "image/png", octets = 8) => new File([new Uint8Array(octets)], "capture", { type });
const attendre = () => new Promise((r) => setTimeout(r, 0));
const statut = () => t.element.querySelector("[role=status]");
const toasts = () => [...document.querySelectorAll(".ya-toast")];
const texteToasts = () => toasts().map((e) => e.querySelector(".message-texte").textContent).join("");
function collerPar(files, texte = "", cible = surface()) {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  e.clipboardData = { getData: () => texte, files, setData: vi.fn() };
  cible.dispatchEvent(e);
  return e;
}
function monterPourColler(doc = DOC([fin]), vue) {
  monter(doc, vue);
  document.body.append(zoneToasts());
  surface().focus();
}
// Le presse-papiers du système vu par « Coller » : un seul élément, des types donnés.
function pressePapiers(types) {
  const read = vi.fn(async () => [{ types: Object.keys(types), getType: async (type) => (type === "text/plain" ? { text: async () => types[type] } : types[type]) }]);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
  return read;
}
function commandeColler() {
  surface().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 700, clientY: 500, button: 2 }));
  const commande = [...document.querySelectorAll("[role=menuitem]")].find((c) => c.querySelector(".menu-libelle").textContent === "Coller");
  commande.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
}
const collee = () => vi.waitFor(() => expect(statut().textContent).toBe("Image collée."));
const refusee = (texte) => vi.waitFor(() => expect(texteToasts()).toBe(texte));
const CENTREE = { x: 200, y: 200, width: 400, height: 200, shape: "image", text: "" };

test("REQ293_AC2_place_au_centre_reduite_a_la_vue_jamais_agrandie", () => {
  const zone = { largeur: 900, hauteur: 684 };
  expect(placerImage({ width: 2000, height: 1000 }, { x: 0, y: 0, zoom: 1 }, zone)).toEqual({ x: 24, y: 129, width: 852, height: 426 });
  expect(placerImage({ width: 2000, height: 1000 }, { x: 10, y: 20, zoom: 2 }, zone)).toMatchObject({ width: 426, height: 213, x: 22, y: 85 });
  expect(placerImage({ width: 16, height: 16 }, { x: 0, y: 0, zoom: 1 }, zone)).toEqual({ x: 442, y: 334, width: 16, height: 16 });
  expect(placerImage({ width: 10000, height: 1 }, { x: 0, y: 0, zoom: 1 }, zone)).toMatchObject({ width: 852, height: 1 });
});

test("REQ293_AC8_lire_une_image_refuse_le_format_puis_la_taille_puis_l_image_illisible", async () => {
  const decodees = simulerDecodage();
  for (const type of ["image/tiff", "image/svg+xml"]) expect(await lireImage(fichier(type, 4_000_000))).toEqual({ refus: REFUS_FORMAT });
  // Le base64 de 15 728 640 octets fait juste 20 Mo ; un octet de plus le dépasse.
  expect(await lireImage(fichier("image/png", 15_728_641))).toEqual({ refus: REFUS_TAILLE });
  expect(decodees).toEqual([]);
  expect(await lireImage(fichier("image/png", 15_728_640))).toMatchObject({ width: 400, height: 200 });
  expect(await lireImage(fichier("image/webp", 3))).toEqual({ image: "data:image/webp;base64,AAAA", width: 400, height: 200 });
  simulerDecodage(0);
  expect(await lireImage(fichier())).toEqual({ refus: REFUS_FORMAT });
});

test("REQ293_AC1_AC13_ctrl_v_pose_l_image_au_centre_choisie_et_s_annule", async () => {
  simulerDecodage();
  const vue = { x: 0, y: 0, zoom: 1 };
  monterPourColler(DOC([fin]), vue);
  expect(collerPar([fichier()]).defaultPrevented).toBe(true);
  await collee();
  expect(changements).toHaveLength(1);
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2", "b1"]);
  expect(boite("b1")).toMatchObject(CENTREE);
  expect(boite("b1").image).toMatch(/^data:image\/png;base64,/);
  expect(obj("b1").classList.contains("choisie")).toBe(true);
  expect(document.activeElement).toBe(surface());
  expect(toasts()).toEqual([]);
  expect(surVue).not.toHaveBeenCalled();
  expect(surface().getAttribute("aria-activedescendant")).toBe(obj("b1").id);
  expect(obj("b1").getAttribute("aria-label")).toBe("Image");
  expect(rect(noeud("b1"))).toEqual([200, 200, 400, 200]);
  touche("z", { ctrlKey: true });
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2"]);
  touche("y", { ctrlKey: true });
  expect(boite("b1")).toMatchObject(CENTREE);
});

test("REQ293_AC18_le_fichier_copie_dans_l_explorateur_de_windows_se_colle_comme_une_image", async () => {
  simulerDecodage();
  monterPourColler();
  expect(collerPar([new File([new Uint8Array(8)], "logo.png", { type: "image/png" })]).defaultPrevented).toBe(true);
  await collee();
  expect(changements).toHaveLength(1);
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2", "b1"]);
  expect(boite("b1")).toMatchObject(CENTREE);
  expect(boite("b1").image).toMatch(/^data:image\/png;base64,/);
  expect(obj("b1").classList.contains("choisie")).toBe(true);
  expect(document.activeElement).toBe(surface());
  expect(toasts()).toEqual([]);
  touche("z", { ctrlKey: true });
  expect(dernier().boxes.map((b) => b.id)).toEqual(["b2"]);
  touche("y", { ctrlKey: true });
  expect(boite("b1")).toMatchObject(CENTREE);
});

test("REQ293_AC3_coller_du_menu_colle_l_image_comme_ctrl_v", async () => {
  simulerDecodage();
  monterPourColler();
  const read = pressePapiers({ "image/png": fichier() });
  commandeColler();
  expect(read).toHaveBeenCalledTimes(1);
  await collee();
  expect(boite("b1")).toMatchObject(CENTREE);
  expect(document.activeElement).toBe(surface());
  expect(toasts()).toEqual([]);
  expect(surVue).not.toHaveBeenCalled();
});

test("REQ293_AC3_coller_du_menu_prend_le_png_d_une_copie_qui_offre_aussi_un_svg", async () => {
  simulerDecodage();
  monterPourColler();
  pressePapiers({ "image/svg+xml": fichier("image/svg+xml"), "image/png": fichier() });
  commandeColler();
  await collee();
  expect(boite("b1").image).toMatch(/^data:image\/png;base64,/);
  expect(toasts()).toEqual([]);
});

test("REQ293_AC3_coller_du_menu_colle_le_diagramme_mermaid_les_boites_copiees_ou_rien", async () => {
  monterPourColler();
  const read = pressePapiers({ "text/plain": "" });
  commandeColler();
  await attendre();
  expect(changements).toEqual([]);
  expect(texteToasts()).toBe("");
  choisir("b2");
  touche("c", { ctrlKey: true });
  commandeColler();
  await vi.waitFor(() => expect(changements).toHaveLength(1));
  expect(dernier().boxes.at(-1)).toMatchObject({ x: 580, y: 180, text: "Fin" });
  read.mockImplementation(async () => [{ types: ["text/plain"], getType: async () => ({ text: async () => "graph TD\n  A --> B" }) }]);
  commandeColler();
  await vi.waitFor(() => expect(dernier().boxes.map((b) => b.text)).toEqual(["A", "B"]));
});

test("REQ293_AC4_texte_mermaid_avant_l_image_autre_texte_apres_et_copie_plus_recente", async () => {
  simulerDecodage();
  monterPourColler();
  collerPar([fichier()], "graph TD\n  A --> B");
  expect(dernier().boxes.map((b) => b.text)).toEqual(["A", "B"]);
  collerPar([fichier()], "une note");
  await collee();
  expect(dernier().boxes.at(-1).shape).toBe("image");
  // Des boîtes copiées, puis une image copiée ailleurs : l'image.
  monterPourColler();
  choisir("b2");
  touche("c", { ctrlKey: true });
  collerPar([fichier()]);
  await collee();
  expect(dernier().boxes.at(-1).shape).toBe("image");
  // Une image du whiteboard copiée après : sa copie, décalée de 20 px ; le presse-papiers n'a plus d'image.
  const image1 = dernier().boxes.at(-1);
  touche("c", { ctrlKey: true });
  const copie = new Event("copy", { bubbles: true, cancelable: true });
  copie.clipboardData = { setData: vi.fn() };
  surface().dispatchEvent(copie);
  collerPar([], "");
  expect(dernier().boxes.at(-1)).toEqual({ ...image1, id: "b3", x: image1.x + 20, y: image1.y + 20 });
});

test("REQ293_AC4_ctrl_maj_v_ne_colle_pas_d_image", async () => {
  const decodees = simulerDecodage();
  monterPourColler();
  touche("v", { ctrlKey: true, shiftKey: true });
  collerPar([fichier()]);
  await attendre();
  // Les objets copiés peuvent être collés, l'image du presse-papiers n'est jamais lue.
  expect(decodees).toEqual([]);
});

test("REQ293_AC4_pendant_une_saisie_ni_image_ni_texte_de_l_image", async () => {
  const decodees = simulerDecodage();
  monterPourColler();
  choisir("b2");
  touche("Enter");
  const editeur = t.element.querySelector("[contenteditable]");
  // Le navigateur garde la main sur la saisie, puis envoie son `beforeinput`, sans texte.
  expect(collerPar([fichier()], "", editeur).defaultPrevented).toBe(false);
  const insertion = new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true });
  Object.defineProperty(insertion, "dataTransfer", { value: { getData: () => "" } });
  document.getSelection().selectAllChildren(editeur);
  editeur.dispatchEvent(insertion);
  expect(insertion.defaultPrevented).toBe(true);
  await attendre();
  expect(decodees).toEqual([]);
  expect(editeur.textContent).toBe("Fin");
  expect(editeur.querySelector("img")).toBeNull();
  expect(changements).toEqual([]);
});

test("REQ293_AC4_saisie_commencee_ou_onglet_ferme_pendant_le_decodage_rien_n_est_colle", async () => {
  for (const interrompre of [() => (choisir("b2"), touche("Enter")), () => t.detruire(), () => t.definirDocument(null)]) {
    const decodees = simulerDecodage();
    monterPourColler();
    collerPar([fichier()]);
    interrompre();
    await vi.waitFor(() => expect(decodees).toHaveLength(1));
    await attendre();
    expect(changements).toEqual([]);
  }
});

test("REQ293_AC4_le_collage_part_du_document_courant", async () => {
  simulerDecodage();
  monterPourColler();
  collerPar([fichier()]);
  choisir("b2");
  touche("ArrowRight");
  await collee();
  expect(dernier().boxes.map((b) => [b.id, b.x])).toEqual([["b2", 570], ["b1", 200]]);
});

test("REQ293_AC8_AC15_chaque_refus_est_un_seul_toast_et_ne_change_rien", async () => {
  const lourde = image({ image: `data:image/png;base64,${"A".repeat(20 * 1024 * 1024 - 600)}` });
  const cas = [
    { message: REFUS_TAILLE, doc: DOC([lourde]), essai: () => collerPar([fichier("image/png", 600)]) },
    { message: REFUS_FORMAT, doc: DOC([fin]), essai: () => collerPar([fichier("image/tiff")]) },
    { message: "Collage impossible : le navigateur a refusé l'accès au presse-papiers. Utilisez Ctrl+V.", doc: DOC([fin]), essai: commandeColler },
  ];
  simulerDecodage();
  for (const { message, doc, essai } of cas) {
    monterPourColler(doc);
    const id = doc.boxes[0].id;
    choisir(id);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: () => Promise.reject(new DOMException("refus", "NotAllowedError")) } });
    essai();
    await refusee(message);
    essai();
    await refusee(message);
    await attendre();
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].getAttribute("role")).toBe("alert");
    expect(toasts()[0].dataset.cause).toMatch(/^whiteboard:/);
    expect(toasts()[0].querySelector("button").getAttribute("aria-label")).toBe("Fermer");
    expect(document.activeElement).toBe(surface());
    expect(changements).toEqual([]);
    expect(surVue).not.toHaveBeenCalled();
    expect(obj(id).classList.contains("choisie")).toBe(true);
    touche("z", { ctrlKey: true });
    expect(changements).toEqual([]);
    ptr(surface(), "pointerdown", 20, 20);
    ptr(surface(), "pointerup", 20, 20);
    clic(surface().querySelector("svg"));
    expect(texteToasts()).toBe("");
  }
});

test("REQ293_AC8_sans_lecture_du_presse_papiers_le_meme_refus_avec_cmd_sur_mac", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  monterPourColler();
  commandeColler();
  await refusee("Collage impossible : le navigateur a refusé l'accès au presse-papiers. Utilisez Cmd+V.");
});
