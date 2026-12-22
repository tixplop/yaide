import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { oublierJetonApercu } from "../api.js";
import { ecrireJdiag, lireJdiag } from "../jdiag.js";
import { evt, fauxTransfert, ptr, simulerDecodage } from "./aide-glisse.js";
import { liste } from "./liste.js";
import { tableau } from "./tableau.js";
import { placerImage } from "./tableau-image.js";
import { zoneToasts } from "./toasts.js";

const LIGNES = [
  { id: "img", libelle: "img", enfants: true, ouvert: true },
  ...["logo.png", "casse.png", "photo.jpg", "photo.jpeg", "anim.gif", "image.webp", "PHOTO.JPG", "notes.md", "dessin.svg", "image.bmp"].map((n) => ({ id: `img/${n}`, libelle: n, niveau: 1 })),
  { id: "img/dossier.png", libelle: "dossier.png", niveau: 1, enfants: true },
  { id: "src", libelle: "src", enfants: true, ouvert: true },
  { id: "src/b.txt", libelle: "b.txt", niveau: 1 },
  { id: "a.txt", libelle: "a.txt" },
];
const fin = { id: "b2", x: 560, y: 160, width: 160, height: 80, text: "Fin" };
const DOC = (boxes = [fin]) => ({ version: 1, boxes, links: [], arrows: [] });

let arbre;
let surDepot;
let surSelection;
let surActiver;
let tableaux;
let reponse; // ce que rend la route d'aperçu : un statut, "coupure" ou "sans-jeton"
let appels;

function monterTableau(nom = "plan.jdiag", doc = DOC(), vue = { x: 0, y: 0, zoom: 1 }) {
  const changements = [];
  const surVue = vi.fn();
  const t = tableau({ nom, document: doc, vue, surChangement: (d) => changements.push(d), surVue });
  document.body.append(t.element);
  const w = {
    t,
    changements,
    surVue,
    get surface() {
      return t.element.querySelector("[role=application]");
    },
    get doc() {
      return changements.at(-1) ?? doc;
    },
    image: () => w.doc.boxes.find((b) => b.shape === "image"),
    statut: () => t.element.querySelector("[role=status]"),
  };
  tableaux.push(w);
  return w;
}

beforeEach(() => {
  tableaux = [];
  reponse = 200;
  appels = [];
  oublierJetonApercu();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  vi.stubGlobal("requestAnimationFrame", (f) => (f(), 0));
  vi.stubGlobal("fetch", vi.fn(async (adresse, options) => {
    appels.push([adresse, options]);
    if (adresse === "/api/apercu") {
      if (reponse === "sans-jeton") return { ok: false, status: 500 };
      return { ok: true, status: 200, json: async () => ({ jeton: "j" }) };
    }
    if (reponse === "coupure") throw new TypeError("réseau");
    return { ok: reponse === 200, status: reponse, blob: async () => new Blob([new Uint8Array(8)], { type: "image/png" }) };
  }));
  simulerDecodage();
  surDepot = vi.fn();
  surSelection = vi.fn();
  surActiver = vi.fn();
  arbre = liste({ variante: "arbre", multiple: true, lignes: LIGNES, selection: ["a.txt"], surDepot, surSelection, surActiver });
  document.body.append(arbre, zoneToasts());
});
afterEach(() => {
  evt("dragend", ligne("a.txt"));
  for (const w of tableaux) w.t.detruire();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ligne = (id) => arbre.querySelectorAll(".liste-ligne")[LIGNES.findIndex((l) => l.id === id)];
const saisir = (id) => evt("dragstart", ligne(id));
const finir = (id) => evt("dragend", ligne(id));
const survoler = (cible, extra = {}) => evt("dragover", cible, { clientX: 500, clientY: 300, ...extra });
const lacher = (cible, x = 500, y = 300) => evt("drop", cible, { clientX: x, clientY: y });
const toasts = () => [...document.querySelectorAll(".ya-toast")];
const textes = () => toasts().map((e) => e.querySelector(".message-texte").textContent);
const marques = () => [...document.querySelectorAll("[data-depot]")];
const touche = (w, key) => w.surface.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
const selection = () => [...arbre.querySelectorAll('[aria-selected="true"]')].map((e) => e.textContent);
const attendre = () => new Promise((r) => setTimeout(r, 0));

// Glisser la ligne sur la surface et l'y lâcher.
function deposer(w, id = "img/logo.png", x = 500, y = 300) {
  saisir(id);
  survoler(w.surface, { clientX: x, clientY: y });
  const e = lacher(w.surface, x, y);
  finir(id);
  return e;
}
const ajoutee = (w) => vi.waitFor(() => expect(w.statut().textContent).toBe("Image ajoutée."));
const refusee = (texte) => vi.waitFor(() => expect(textes()).toEqual([texte]));

test("REQ294_AC1_l_image_est_centree_sur_le_point_choisie_au_premier_plan_et_s_annule", async () => {
  const w = monterTableau();
  expect(deposer(w).defaultPrevented).toBe(true);
  await ajoutee(w);
  expect(w.changements).toHaveLength(1);
  expect(w.doc.boxes.map((b) => b.id)).toEqual(["b2", "b1"]);
  expect(w.image()).toMatchObject({ x: 300, y: 200, width: 400, height: 200, shape: "image", text: "" });
  expect(w.image().image).toMatch(/^data:image\/png;base64,/);
  expect([...w.t.element.querySelectorAll(".choisie")].map((e) => e.getAttribute("data-id"))).toEqual(["b1"]);
  // Le fichier du projet n'est que lu.
  expect(appels.map(([a, o]) => [a, o.method, o.cache])).toEqual([["/api/apercu", undefined, undefined], ["/apercu/j/img/logo.png", undefined, "no-store"]]);
  expect(surDepot).not.toHaveBeenCalled();
  // Enregistré dans le `.jdiag` : relu, la même image à la même place.
  expect(lireJdiag(ecrireJdiag(w.doc)).boxes.at(-1)).toMatchObject(w.image());
  touche(w, "z");
  expect(w.doc.boxes.map((b) => b.id)).toEqual(["b2"]);
  touche(w, "y");
  expect(w.image()).toMatchObject({ x: 300, y: 200 });
});

test("REQ294_AC2_placer_sur_un_point_reduit_a_la_vue", () => {
  const zone = { largeur: 900, hauteur: 684 };
  const taille = { width: 2000, height: 1000 };
  expect(placerImage(taille, { x: 0, y: 0, zoom: 1 }, zone, { x: 500, y: 300 })).toEqual({ x: 74, y: 87, width: 852, height: 426 });
});

test("REQ294_AC2_vue_deplacee_et_zoomee_le_point_de_lacher_reste_le_centre", async () => {
  Element.prototype.getBoundingClientRect.mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 900, height: 684, right: 900, bottom: 684 });
  simulerDecodage(2000, 1000);
  const w = monterTableau("plan.jdiag", DOC(), { x: 100, y: 50, zoom: 2 });
  deposer(w);
  await ajoutee(w);
  // (500, 300) à l'écran : (350, 200) dans le dessin.
  expect(w.image()).toMatchObject({ x: 137, y: 94, width: 426, height: 213 });
});

test("REQ294_AC2_le_point_de_lacher_ne_bouge_pas_si_la_vue_bouge_pendant_la_lecture", async () => {
  const w = monterTableau();
  deposer(w);
  expect(w.surface.classList.contains("ya-attente")).toBe(true);
  w.surface.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
  expect(w.surVue).toHaveBeenCalled();
  await ajoutee(w);
  expect(w.image()).toMatchObject({ x: 300, y: 200 });
  expect(w.surface.classList.contains("ya-attente")).toBe(false);
});

test("REQ294_AC3_les_formats_du_collage_sont_acceptes_quelle_que_soit_la_casse", async () => {
  for (const nom of ["photo.jpg", "photo.jpeg", "anim.gif", "image.webp", "PHOTO.JPG"]) {
    const w = monterTableau();
    deposer(w, `img/${nom}`);
    await ajoutee(w);
    expect(w.image(), nom).toBeDefined();
    w.t.element.remove();
  }
});

test("REQ294_AC3_AC8_un_autre_fichier_un_dossier_ou_deux_images_sont_refuses_sans_marque_ni_message", async () => {
  const w = monterTableau();
  const refus = async (id) => {
    saisir(id);
    expect(survoler(w.surface).defaultPrevented, id).toBe(false);
    expect(marques(), id).toEqual([]);
    expect(lacher(w.surface).defaultPrevented, id).toBe(false);
    finir(id);
    await attendre();
    expect(w.changements, id).toEqual([]);
    expect(toasts(), id).toEqual([]);
    expect(appels, id).toEqual([]);
  };
  for (const id of ["img/notes.md", "img/dessin.svg", "img/image.bmp", "img/dossier.png"]) await refus(id);
  ligne("img/logo.png").click();
  ligne("img/photo.jpg").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  expect(selection()).toEqual(["logo.png", "photo.jpg"]);
  await refus("img/logo.png");
});

test("REQ294_AC3_un_glisse_venu_d_une_autre_fenetre_est_refuse", () => {
  const w = monterTableau();
  expect(survoler(w.surface).defaultPrevented).toBe(false);
  expect(marques()).toEqual([]);
});

const refus = [
  ["casse.png n'est pas une image", "img/casse.png", 200, "Image non ajoutée : casse.png n'est pas une image lisible.", () => simulerDecodage(0)],
  ["fichier supprimé", "img/logo.png", 404, "Image non ajoutée : logo.png n'existe plus."],
  ["lecture refusée", "img/logo.png", 403, "Image non ajoutée : logo.png ne peut pas être lu."],
  ["erreur du serveur", "img/logo.png", 500, "Image non ajoutée : logo.png ne peut pas être lu."],
  ["coupure", "img/logo.png", "coupure", "Connexion perdue. Réessayez au retour."],
  ["pas de jeton", "img/logo.png", "sans-jeton", "Connexion perdue. Réessayez au retour."],
  ["whiteboard trop lourd", "img/logo.png", 200, "Image non ajoutée : le whiteboard dépasserait 20 Mo.", null, [{ id: "i9", x: 0, y: 0, width: 10, height: 10, shape: "image", text: "", image: `data:image/png;base64,${"A".repeat(20 * 1024 * 1024 - 200)}` }]],
];
test.each(refus)("REQ294_AC4_AC10_%s_un_seul_toast_et_rien_ne_change", async (_, id, statut, message, preparer, boites) => {
  preparer?.();
  reponse = statut;
  const doc = DOC(boites ?? [fin]);
  const w = monterTableau("plan.jdiag", doc);
  const choisie = doc.boxes[0].id;
  w.t.element.querySelector(`[data-id="${choisie}"] .forme`).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  deposer(w, id);
  await refusee(message);
  deposer(w, id);
  await refusee(message);
  await attendre();
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0].getAttribute("role")).toBe("alert");
  expect(toasts()[0].querySelector("button").getAttribute("aria-label")).toBe("Fermer");
  expect(document.activeElement).toBe(w.surface);
  expect(w.changements).toEqual([]);
  expect(w.surVue).not.toHaveBeenCalled();
  expect([...w.t.element.querySelectorAll(".choisie")].map((e) => e.getAttribute("data-id"))).toEqual([choisie]);
  touche(w, "z");
  expect(w.changements).toEqual([]);
  ptr(w.surface, "pointerdown", 20, 20);
  expect(toasts()).toEqual([]);
});

test("REQ294_AC10_un_nouveau_depot_retire_le_toast_d_avant", async () => {
  reponse = 404;
  const w = monterTableau();
  deposer(w);
  await refusee("Image non ajoutée : logo.png n'existe plus.");
  reponse = 200;
  deposer(w);
  expect(toasts()).toEqual([]);
  await ajoutee(w);
});

test("REQ294_AC4_onglet_ferme_ou_whiteboard_devenu_illisible_pendant_la_lecture_rien", async () => {
  for (const fermer of [(w) => w.t.detruire(), (w) => w.t.definirDocument(null)]) {
    reponse = 404;
    const w = monterTableau();
    deposer(w);
    fermer(w);
    await attendre();
    await attendre();
    expect(toasts()).toEqual([]);
    expect(w.changements).toEqual([]);
  }
});

test("REQ294_AC5_whiteboard_illisible_refuse_et_seul_celui_sous_le_pointeur_recoit", async () => {
  const illisible = monterTableau("casse.jdiag", null);
  saisir("img/logo.png");
  expect(survoler(illisible.t.element.querySelector(".ya-tableau-illisible")).defaultPrevented).toBe(false);
  expect(marques()).toEqual([]);
  finir("img/logo.png");
  const gauche = monterTableau("a.jdiag");
  const droite = monterTableau("b.jdiag");
  deposer(droite);
  await ajoutee(droite);
  expect(droite.image()).toBeDefined();
  expect(gauche.changements).toEqual([]);
});

test("REQ294_AC6_apres_un_depot_ou_un_abandon_l_arbre_deplace_comme_avant", async () => {
  const w = monterTableau();
  const deplacer = () => {
    surDepot.mockClear();
    saisir("a.txt");
    expect(survoler(ligne("src")).defaultPrevented).toBe(true);
    lacher(ligne("src"));
    expect(surDepot).toHaveBeenCalledWith(["a.txt"], "src", "a.txt");
  };
  deposer(w);
  await ajoutee(w);
  deplacer();
  saisir("img/logo.png");
  survoler(w.surface);
  evt("dragleave", w.surface, { relatedTarget: null });
  finir("img/logo.png");
  deplacer();
});

test("REQ294_AC7_la_surface_sous_le_pointeur_est_seule_marquee_et_rien_ne_change", () => {
  const w = monterTableau("a.jdiag");
  const autre = monterTableau("b.jdiag");
  const dessin = w.surface.querySelector("svg").innerHTML;
  saisir("img/logo.png");
  survoler(ligne("src"));
  expect(marques()).toEqual([ligne("src")]);
  const dt = fauxTransfert();
  expect(evt("dragenter", w.surface, { dt }).defaultPrevented).toBe(true);
  // Sur un objet de la surface aussi.
  expect(survoler(w.surface.querySelector(".forme"), { dt }).defaultPrevented).toBe(true);
  expect(dt.dropEffect).toBe("copy");
  expect(marques()).toEqual([w.surface]);
  evt("dragleave", w.surface.querySelector(".forme"), { relatedTarget: w.surface });
  expect(marques()).toEqual([w.surface]);
  evt("dragleave", w.surface, { relatedTarget: autre.surface });
  survoler(autre.surface);
  expect(marques()).toEqual([autre.surface]);
  evt("dragleave", autre.surface, { relatedTarget: document.body });
  expect(marques()).toEqual([]);
  survoler(w.surface);
  // Échap : le navigateur n'envoie que `dragend`.
  finir("img/logo.png");
  expect(marques()).toEqual([]);
  expect(w.surface.querySelector("svg").innerHTML).toBe(dessin);
  expect(w.changements).toEqual([]);
  saisir("img/logo.png");
  survoler(w.surface);
  lacher(w.surface);
  expect(marques()).toEqual([]);
  finir("img/logo.png");
});

test("REQ294_AC7_css_de_la_cible", () => {
  expect(readFileSync("web/src/ui/composants.css", "utf8")).toContain(".ya-tableau-surface[data-depot] { background: var(--accent-soft); outline: var(--trait-fort) solid var(--accent-fg); outline-offset: calc(-1 * var(--trait-fort)); }");
});

test("REQ294_AC7_detruire_retire_l_ecouteur_du_document", () => {
  const w = monterTableau();
  const retraits = vi.spyOn(document, "removeEventListener");
  saisir("img/logo.png");
  survoler(w.surface);
  w.t.detruire();
  expect(retraits.mock.calls.filter(([type]) => type === "dragend")).toHaveLength(1);
  finir("img/logo.png");
});

test("REQ294_AC8_boite_a_outils_recherche_fil_d_ariane_et_onglets_refusent", async () => {
  const w = monterTableau();
  w.t.recherche.ouvrir();
  const ailleurs = document.createElement("div");
  ailleurs.className = "fil-ariane-ou-onglets";
  document.body.append(ailleurs);
  const cibles = [w.t.element.querySelector(".ya-tableau-outils button"), w.t.element.querySelector(".ya-recherche-fichier input"), ailleurs];
  saisir("img/logo.png");
  for (const cible of cibles) {
    survoler(w.surface);
    evt("dragleave", w.surface, { relatedTarget: cible });
    expect(survoler(cible).defaultPrevented, cible.className).toBe(false);
    expect(marques(), cible.className).toEqual([]);
    expect(lacher(cible).defaultPrevented, cible.className).toBe(false);
  }
  finir("img/logo.png");
  await attendre();
  expect(toasts()).toEqual([]);
  expect(w.changements).toEqual([]);
});

test("REQ294_AC9_focus_annonce_et_rien_d_autre_ne_change", async () => {
  const w = monterTableau();
  const avant = selection();
  deposer(w);
  expect(document.activeElement).toBe(w.surface);
  await ajoutee(w);
  expect(document.activeElement).toBe(w.surface);
  expect(w.statut().classList.contains("masque")).toBe(true);
  expect(document.getElementById(w.surface.getAttribute("aria-activedescendant")).getAttribute("aria-label")).toBe("Image");
  expect(toasts()).toEqual([]);
  expect(w.surVue).not.toHaveBeenCalled();
  expect(selection()).toEqual(avant);
  expect(surSelection).not.toHaveBeenCalled();
  expect(surActiver).not.toHaveBeenCalled();
});

test("REQ050_AC19_un_fichier_ordinaire_au_dessus_d_un_whiteboard_ou_d_un_editeur_est_refuse", () => {
  const w = monterTableau();
  const editeur = document.createElement("div");
  editeur.className = "cm-content";
  document.body.append(editeur);
  saisir("a.txt");
  for (const cible of [w.surface, editeur]) expect(survoler(cible).defaultPrevented).toBe(false);
  finir("a.txt");
  saisir("img/logo.png");
  expect(survoler(editeur).defaultPrevented).toBe(false);
  expect(survoler(w.surface).defaultPrevented).toBe(true);
  finir("img/logo.png");
});

test("REQ050_AC23_au_dessus_d_un_dossier_le_depot_deplace_meme_avec_ctrl", () => {
  for (const id of ["a.txt", "img/logo.png"]) {
    for (const ctrlKey of [false, true]) {
      surDepot.mockClear();
      saisir(id);
      const dt = fauxTransfert();
      survoler(ligne("src"), { dt, ctrlKey });
      expect(dt.dropEffect).toBe("move");
      lacher(ligne("src"));
      expect(surDepot).toHaveBeenCalledWith([id], "src", id);
    }
  }
});

test("REQ294_AC3_l_image_glissee_est_oubliee_a_la_fin_du_glisse", () => {
  const w = monterTableau();
  saisir("img/logo.png");
  finir("img/logo.png");
  expect(survoler(w.surface).defaultPrevented).toBe(false);
});
