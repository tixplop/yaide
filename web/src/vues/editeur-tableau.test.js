import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { lire } from "../stockage.js";
import { ecrireJdiag } from "../jdiag.js";
import { themeWhiteboard } from "../ui/theme.js";
import { vueEditeur } from "./editeur.js";
import { cadre } from "../ui/cadre.js";
import { zoneToasts } from "../ui/toasts.js";

vi.mock("./claude.js", () => ({ vueClaude: () => ({ corps: document.createElement("div"), focus() {}, ajuster() {}, detruire() {} }) }));
vi.mock("./opencode.js", () => ({ vueOpencode: () => ({ corps: document.createElement("div"), focus() {}, detruire() {} }) }));
const faux = vi.hoisted(() => ({ ag: [] }));
vi.mock("./agent.js", () => ({
  vueAgent: (opts) => {
    const v = { ...opts, corps: document.createElement("div"), focuser() {}, majListe() {}, relireReglages() {}, detruire() {} };
    faux.ag.push(v);
    return v;
  },
}));
vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};

const DOC = {
  version: 1,
  boxes: [
    { id: "b1", x: 100, y: 100, width: 160, height: 80, text: "Début" },
    { id: "b2", x: 400, y: 100, width: 160, height: 80, text: "Fin" },
  ],
  links: [{ id: "l1", from: "b1", to: "b2" }],
};
const TEXTE = ecrireJdiag(DOC);

let editeurs = [];
let serveur;
/** Faux serveur de fichiers : `fichiers` (chemin -> texte), `versions`, `ecritures` (chemin, corps). */
function fauxServeur(fichiers) {
  serveur = { fichiers: { ...fichiers }, versions: Object.fromEntries(Object.keys(fichiers).map((c) => [c, "1"])), ecritures: [] };
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const u = new URL(String(url), "http://x");
    const chemin = u.searchParams.get("chemin");
    if (u.pathname === "/api/fichiers/versions") return { ok: true, status: 200, json: async () => ({ ...serveur.versions }) };
    if (init?.method === "PUT") {
      serveur.ecritures.push([chemin, init.body]);
      serveur.fichiers[chemin] = init.body;
      serveur.versions[chemin] = String(Number(serveur.versions[chemin] ?? "0") + 1);
      return { ok: true, status: 200, json: async () => ({ version: serveur.versions[chemin] }) };
    }
    if (!(chemin in serveur.fichiers)) return { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "Introuvable." }) };
    return { ok: true, status: 200, headers: new Headers({ "x-version": serveur.versions[chemin] }), text: async () => serveur.fichiers[chemin] };
  }));
}
/** Ajoute des fichiers au faux serveur courant. */
function fauxServeur2(fichiers) {
  for (const [c, t] of Object.entries(fichiers)) {
    serveur.fichiers[c] = t;
    serveur.versions[c] = "1";
  }
}
/** Un fichier changé « sur le disque » par un autre outil. */
function changerSurDisque(chemin, texte) {
  serveur.fichiers[chemin] = texte;
  serveur.versions[chemin] = String(Number(serveur.versions[chemin]) + 1);
}

function monter(options = {}) {
  const surActif = vi.fn();
  const e = vueEditeur({ dire: vi.fn(), surActif, ...options });
  editeurs.push(e);
  document.body.append(e.fil, e.barre, e.question, e.code);
  e.lecture(false);
  return { e, surActif };
}
async function ouvrir(e, chemin) {
  const l = await (await fetch(`/api/fichier?chemin=${encodeURIComponent(chemin)}`)).text();
  await e.ouvrir({ chemin, contenu: l, version: serveur.versions[chemin] });
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
});
afterEach(() => {
  for (const e of editeurs) e.detruire();
  editeurs = [];
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const onglets = () => [...document.querySelectorAll("[role=tab]")];
const nomsOnglets = () => onglets().map((t) => t.querySelector(".onglet-nom").textContent);
const onglet = (nom) => onglets().find((t) => t.querySelector(".onglet-nom").textContent === nom);
const surface = () => document.querySelector(".ya-tableau-zone:not([hidden]) [role=application]");
const zone = () => document.querySelector(".ya-tableau-zone:not([hidden])");
const textes = () => [...zone().querySelectorAll("[data-id] .ya-tableau-texte")].map((x) => x.textContent);
const touche = (cible, key) => cible.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const ctrlS = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
const bouton = (nom) => document.querySelector(`.onglets-droite button[aria-label="${nom}"]`);
const zoomAffiche = () => document.querySelector(".onglets-droite [role=status]")?.textContent;
// Descend la première boîte de 10 px : Tab la choisit, Bas la déplace.
const deplacerBoite = () => {
  touche(surface(), "Tab");
  touche(surface(), "ArrowDown");
};
const attendre = (ms = 20) => new Promise((r) => setTimeout(r, ms));

test("REQ128_AC1_AC8_AC9_ouverture_par_ouvrir_ouvrirCitee_et_reference_sans_doublon", async () => {
  fauxServeur({ "docs/plan.jdiag": TEXTE, "PLAN.JDIAG": TEXTE, "a.txt": "x" });
  const { e, surActif } = monter();
  await ouvrir(e, "docs/plan.jdiag");
  expect(nomsOnglets()).toEqual(["plan.jdiag"]);
  expect(onglet("plan.jdiag").getAttribute("aria-selected")).toBe("true");
  expect(textes()).toEqual(["Début", "Fin"]);
  expect(zone().querySelectorAll("[aria-roledescription=lien]")).toHaveLength(1);
  expect(e.code.querySelector(".zone-code")).toBeNull();
  expect(document.querySelector("[role=alert]:not(:empty), .ya-message")).toBeNull();
  // AC-128-8 et AC-128-9 : focus sur la surface, rôle, nom, fil d'Ariane, barre d'état.
  expect(document.activeElement).toBe(surface());
  expect(surface().getAttribute("aria-label")).toBe("plan.jdiag");
  expect(surface().getAttribute("role")).toBe("application");
  expect(surface().getAttribute("aria-roledescription")).toBe("whiteboard");
  expect(surface().tabIndex).toBe(0);
  expect([...e.fil.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["docs", "plan.jdiag"]);
  expect(surActif.mock.calls.at(-1)[0]).toEqual({ position: undefined, langage: undefined });
  // Par ouvrirCitee : un autre fichier, puis le même sans doublon.
  await e.ouvrirCitee({ chemin: "PLAN.JDIAG" });
  expect(nomsOnglets()).toEqual(["plan.jdiag", "PLAN.JDIAG"]);
  expect(textes()).toEqual(["Début", "Fin"]);
  await e.ouvrirCitee({ chemin: "docs/plan.jdiag" });
  await e.ouvrirCitee({ chemin: "docs/plan.jdiag" });
  expect(nomsOnglets()).toEqual(["plan.jdiag", "PLAN.JDIAG"]);
  expect(onglet("plan.jdiag").getAttribute("aria-selected")).toBe("true");
  // Par une référence de conversation : deux fois, un seul onglet, les boîtes affichées.
  fauxServeur2({ "ref.jdiag": TEXTE });
  e.ouvrirAgent({ equipe: [] });
  await faux.ag.at(-1).ouvrirReference({ chemin: "ref.jdiag" });
  await faux.ag.at(-1).ouvrirReference({ chemin: "ref.jdiag" });
  expect(nomsOnglets().filter((n) => n === "ref.jdiag")).toHaveLength(1);
  expect(onglet("ref.jdiag").getAttribute("aria-selected")).toBe("true");
  expect(textes()).toEqual(["Début", "Fin"]);
  // Entrée sur l'onglet (un clic) : le focus va sur la surface.
  await ouvrir(e, "a.txt");
  expect(zone()).toBeNull();
  onglet("plan.jdiag").focus();
  onglet("plan.jdiag").click();
  await Promise.resolve();
  expect(document.activeElement).toBe(surface());
});

test("REQ128_AC2_AC7_un_changement_donne_le_point_et_ctrl_s_ecrit_le_format", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  // AC-128-7 : zoomer ne donne pas de point.
  bouton("Zoom avant").click();
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  deplacerBoite();
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  expect(serveur.ecritures).toEqual([]);
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  const attendu = ecrireJdiag({ ...DOC, boxes: [{ ...DOC.boxes[0], y: 110 }, DOC.boxes[1]] });
  expect(serveur.ecritures[0]).toEqual(["plan.jdiag", attendu]);
  await vi.waitFor(() => expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined());
});

test("REQ128_AC7_ni_apercu_ni_hybride_ni_formatage_et_pas_de_point_au_zoom", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  expect(document.querySelector('button[aria-label="Aperçu"], button[aria-label="Mode hybride"]')).toBeNull();
  expect(e.peutFormater()).toBe(false);
  bouton("Tout afficher").click();
  bouton("Zoom arrière").click();
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
});

test("REQ128_AC3_AC10_brouillon_restaure_avec_son_point_puis_abandon_rend_le_disque", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const brouillon = ecrireJdiag({ ...DOC, boxes: [...DOC.boxes, { id: "b3", x: 3000, y: 2000, width: 160, height: 80, text: "Neuf" }] });
  lire.mockResolvedValueOnce({ liste: [{ groupe: "g1", chemin: "plan.jdiag", texte: brouillon, base: TEXTE, version: "1" }], actif: "plan.jdiag" });
  const { e } = monter();
  await e.restaurer();
  expect(textes()).toEqual(["Début", "Fin", "Neuf"]);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  // Ctrl+S écrit le brouillon, le point disparaît.
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toEqual([["plan.jdiag", brouillon]]));
  await vi.waitFor(() => expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined());
  deplacerBoite();
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  // AC-128-10 : à l'ouverture, toutes les boîtes visibles, 100 % au plus.
  expect(zoomAffiche()).toMatch(/^\d+\u00a0%$/);
  expect(Number.parseInt(zoomAffiche(), 10)).toBeLessThan(100);
  onglet("plan.jdiag").closest(".onglet-cellule").querySelector(".onglet-fermer").click();
  const abandonner = [...document.querySelectorAll("dialog button")].find((b) => b.textContent === "Abandonner");
  expect(document.querySelector("dialog").textContent).toContain("Sauvegarder plan.jdiag ?");
  abandonner.click();
  expect(nomsOnglets()).toEqual([]);
  await ouvrir(e, "plan.jdiag");
  expect(textes()).toEqual(["Début", "Fin", "Neuf"]); // le disque : le brouillon écrit par Ctrl+S, sans le déplacement abandonné
  expect(serveur.ecritures).toHaveLength(1);
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
});

test("REQ128_AC4_fichier_change_suit_sans_modification_et_pose_la_question_avec_modification", async () => {
  fauxServeur({ "a.jdiag": TEXTE, "b.jdiag": TEXTE });
  const { e } = monter();
  await e.restaurer();
  await ouvrir(e, "a.jdiag");
  const autre = ecrireJdiag({ ...DOC, boxes: [{ ...DOC.boxes[0], text: "Ailleurs" }], links: [] });
  changerSurDisque("a.jdiag", autre);
  await e.relireDisque();
  await vi.waitFor(() => expect(textes()).toEqual(["Ailleurs"]));
  expect(onglet("a.jdiag").dataset.modifie).toBeUndefined();
  // Avec une modification : la question, puis « Prendre celle du disque ».
  deplacerBoite();
  expect(onglet("a.jdiag").dataset.modifie).toBe("true");
  changerSurDisque("a.jdiag", TEXTE);
  await e.relireDisque();
  await vi.waitFor(() => expect(document.body.textContent).toContain("a.jdiag a changé sur le disque. Quelle version garder ?"));
  expect(textes()).toEqual(["Ailleurs"]);
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Prendre celle du disque").click();
  expect(textes()).toEqual(["Début", "Fin"]);
  expect(onglet("a.jdiag").dataset.modifie).toBeUndefined();
});

test("REQ128_AC5_renommage_suivi_et_suppression_ferme_l_onglet", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  e.renomme({ de: "plan.jdiag", vers: "docs/flux.jdiag" });
  expect(nomsOnglets()).toEqual(["flux.jdiag"]);
  expect(surface().getAttribute("aria-label")).toBe("flux.jdiag");
  expect(textes()).toEqual(["Début", "Fin"]);
  expect([...e.fil.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["docs", "flux.jdiag"]);
  e.supprime({ chemin: "docs/flux.jdiag" });
  expect(nomsOnglets()).toEqual([]);
});

test("REQ128_AC6_AC8_AC9_vide_sans_point_et_ctrl_s_ecrit_le_format_complet", async () => {
  fauxServeur({ "vide.jdiag": "" });
  const { e } = monter();
  await ouvrir(e, "vide.jdiag");
  expect(surface()).not.toBeNull();
  expect(textes()).toEqual([]);
  expect(onglet("vide.jdiag").dataset.modifie).toBeUndefined();
  expect(document.querySelector("[role=alert]:not(:empty), .ya-message")).toBeNull();
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toEqual([["vide.jdiag", ecrireJdiag({ version: 1, boxes: [], links: [] })]]));
  await attendre();
  expect(onglet("vide.jdiag").dataset.modifie).toBeUndefined();
});

test("REQ128_AC6_AC8_AC9_illisible_message_sans_surface_ni_barre_ctrl_s_n_ecrit_rien_puis_relisible", async () => {
  fauxServeur({ "casse.jdiag": '{"boxes": 3}', "texte.jdiag": "pas du json" });
  const { e, surActif } = monter();
  await e.restaurer();
  await ouvrir(e, "casse.jdiag");
  expect(surface()).toBeNull();
  const z = zone();
  expect(z.getAttribute("role")).toBe("region");
  expect(z.getAttribute("aria-label")).toBe("casse.jdiag");
  expect(z.getAttribute("tabindex")).toBe("-1");
  const statut = z.querySelector("[role=status]");
  expect(statut.textContent).toBe("casse.jdiag n'est pas un whiteboard lisible.");
  expect(z.textContent).toContain("Pour le corriger, renommez-le en .json : il s'ouvrira en texte.");
  expect(statut.textContent).not.toContain("Pour le corriger");
  expect(document.activeElement).toBe(z);
  expect(document.querySelector(".onglets-droite")).toBeNull();
  expect(surActif.mock.calls.at(-1)[0]).toEqual({ position: undefined, langage: undefined });
  ctrlS();
  await attendre();
  expect(serveur.ecritures).toEqual([]);
  await ouvrir(e, "texte.jdiag");
  expect(zone().querySelector("[role=status]").textContent).toBe("texte.jdiag n'est pas un whiteboard lisible.");
  ctrlS();
  await attendre();
  expect(serveur.ecritures).toEqual([]);
  // Redevenu lisible sur le disque : le dessin s'affiche, avec sa barre d'outils.
  onglet("casse.jdiag").click();
  changerSurDisque("casse.jdiag", TEXTE);
  await e.relireDisque();
  await vi.waitFor(() => expect(textes()).toEqual(["Début", "Fin"]));
  expect(bouton("Ajouter une boîte")).not.toBeNull();
  expect(onglet("casse.jdiag").dataset.modifie).toBeUndefined();
});

test("REQ131_AC3_AC5_barre_d_outils_ordre_info_bulles_zoom_affiche_et_bornes", async () => {
  fauxServeur({ "plan.jdiag": ecrireJdiag({ version: 1, boxes: [], links: [] }), "a.txt": "x" });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const droite = document.querySelector(".onglets-droite");
  expect([...droite.children].map((x) => x.querySelector("button")?.getAttribute("aria-label") ?? x.getAttribute("role"))).toEqual(["Ajouter une boîte", "Zoom arrière", "status", "Zoom avant", "Tout afficher", "Router les liens", "Réorganiser les boîtes", "Thème clair du whiteboard"]);
  expect([...droite.querySelectorAll("button")].every((b) => b.closest(".bouton-enveloppe"))).toBe(true);
  // Info-bulle de chaque bouton : son nom, sans touche.
  vi.useFakeTimers();
  for (const nom of ["Ajouter une boîte", "Zoom arrière", "Zoom avant", "Tout afficher", "Thème clair du whiteboard"]) {
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(500);
    expect(document.querySelector(".info-bulle[data-ouverte]")?.textContent, nom).toBe(nom);
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerleave"));
  }
  vi.useRealTimers();
  // Ordre de Tab : la surface suit « Tout afficher » et est un arrêt de Tab.
  expect(bouton("Tout afficher").compareDocumentPosition(surface()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(surface().tabIndex).toBe(0);
  expect([...droite.querySelectorAll("button")].every((b) => b.tabIndex === 0)).toBe(true);
  expect(zoomAffiche()).toBe("100\u00a0%");
  expect(droite.querySelector("[role=status]").tabIndex).toBe(-1);
  bouton("Zoom avant").click();
  expect(zoomAffiche()).toBe("125\u00a0%");
  bouton("Zoom arrière").click();
  expect(zoomAffiche()).toBe("100\u00a0%");
  for (let i = 0; i < 5; i++) bouton("Zoom avant").click();
  expect(zoomAffiche()).toBe("400\u00a0%");
  expect(bouton("Zoom avant").getAttribute("aria-disabled")).toBe("true");
  expect(bouton("Zoom avant").disabled).toBe(false);
  bouton("Zoom avant").focus();
  bouton("Zoom avant").click();
  expect(zoomAffiche()).toBe("400\u00a0%");
  expect(document.activeElement).toBe(bouton("Zoom avant"));
  expect(bouton("Zoom arrière").hasAttribute("aria-disabled")).toBe(false);
  for (let i = 0; i < 8; i++) bouton("Zoom arrière").click();
  expect(zoomAffiche()).toBe("25\u00a0%");
  expect(bouton("Zoom arrière").getAttribute("aria-disabled")).toBe("true");
  expect(bouton("Zoom avant").hasAttribute("aria-disabled")).toBe(false);
  // Ajouter une boîte : une boîte en saisie et un point.
  bouton("Ajouter une boîte").click();
  expect(textes()).toEqual([""]);
  expect(zone().querySelector("[contenteditable]")).not.toBeNull();
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  // Onglet qui n'est pas un whiteboard : aucun de ces éléments.
  await ouvrir(e, "a.txt");
  expect(document.querySelector(".onglets-droite [role=status]")).toBeNull();
  expect(bouton("Zoom avant")).toBeNull();
});

test("REQ133_AC6_les_choix_de_la_boite_a_outils_ne_sont_pas_gardes_au_rechargement", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  let m = monter();
  await ouvrir(m.e, "plan.jdiag");
  const presse = (nom) => zone().querySelector(`[role=toolbar] button[aria-label="${nom}"]`).getAttribute("aria-pressed");
  zone().querySelector('[role=toolbar] button[aria-label="Coudé"]').click();
  zone().querySelector('[role=toolbar] button[aria-label="Cercle"]').click();
  expect([presse("Coudé"), presse("Cercle")]).toEqual(["true", "true"]);
  m.e.detruire();
  editeurs.pop();
  document.body.replaceChildren();
  m = monter();
  await ouvrir(m.e, "plan.jdiag");
  expect([presse("Droit"), presse("Choisir"), presse("Coudé"), presse("Cercle")]).toEqual(["true", "true", "false", "false"]);
});

const THEME = "Thème clair du whiteboard";
const zones = () => [...document.querySelectorAll(".ya-tableau-zone")];

test("REQ143_AC1_clic_zone_en_clair_html_inchange_sans_point_aria_pressed_second_clic", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.documentElement.setAttribute("data-theme", "dark");
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  expect(zone().dataset.theme).toBeUndefined();
  expect(bouton(THEME).getAttribute("aria-pressed")).toBe("false");
  bouton(THEME).click();
  expect(zone().dataset.theme).toBe("light");
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  expect(bouton(THEME).getAttribute("aria-pressed")).toBe("true");
  expect(serveur.ecritures).toEqual([]);
  bouton(THEME).click();
  expect(zone().dataset.theme).toBe("dark");
  expect(bouton(THEME).getAttribute("aria-pressed")).toBe("false");
});

test("REQ143_AC2_deux_groupes_ensemble_theme_de_yaide_sans_effet_apres_choix_onglet_cree_avec_le_choix", async () => {
  fauxServeur({ "a.jdiag": TEXTE, "b.jdiag": TEXTE });
  let c = null;
  const { e } = monter({ surGroupes: (arbre, courant) => c?.definirGroupes(arbre, courant) });
  c = cadre({ principal: { groupes: e.groupes() } });
  document.body.append(c);
  await ouvrir(e, "a.jdiag");
  await ouvrir(e, "b.jdiag");
  e.deplacer("b.jdiag", "g1", "droite");
  expect(zones().length).toBe(2);
  bouton(THEME).click();
  expect(zones().map((z) => z.dataset.theme)).toEqual(["light", "light"]);
  expect(themeWhiteboard()).toBe("light");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "dark" }));
  expect(zones().map((z) => z.dataset.theme)).toEqual(["light", "light"]);
  fauxServeur2({ "c.jdiag": TEXTE });
  await ouvrir(e, "c.jdiag");
  expect(zones().map((z) => z.dataset.theme)).toEqual(["light", "light", "light"]);
  bouton(THEME).click();
  expect(zones().map((z) => z.dataset.theme)).toEqual(["dark", "dark", "dark"]);
});

test("REQ143_AC3_sans_choix_suit_le_theme_de_yaide", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.documentElement.setAttribute("data-theme", "light");
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  expect(bouton(THEME).getAttribute("aria-pressed")).toBe("true");
  document.documentElement.setAttribute("data-theme", "dark");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "dark" }));
  expect(bouton(THEME).getAttribute("aria-pressed")).toBe("false");
  expect(zone().dataset.theme).toBeUndefined();
  expect(themeWhiteboard()).toBeNull();
});

test("REQ143_AC4_nom_icone_info_bulle_tab_focus_gardé_et_pas_de_bouton_ailleurs", async () => {
  fauxServeur({ "plan.jdiag": TEXTE, "a.txt": "x", "casse.jdiag": "pas du json" });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const b = bouton(THEME);
  expect(b.querySelector("svg")).not.toBeNull();
  expect(b.innerHTML).toContain('r="4"');
  expect(b.tabIndex).toBe(0);
  const boutons = [...document.querySelectorAll(".onglets-droite button")];
  expect(boutons.at(-4).getAttribute("aria-label")).toBe("Tout afficher");
  expect(boutons.at(-1)).toBe(b);
  vi.useFakeTimers();
  b.closest(".bouton-enveloppe").dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(500);
  expect(document.querySelector(".info-bulle[data-ouverte]")?.textContent).toBe(THEME);
  vi.useRealTimers();
  b.focus();
  b.click();
  expect(document.activeElement).toBe(bouton(THEME));
  await ouvrir(e, "a.txt");
  expect(bouton(THEME)).toBeNull();
  await ouvrir(e, "casse.jdiag");
  expect(bouton(THEME)).toBeNull();
});

const ctrl = (cible, key) => {
  const ev = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true });
  cible.dispatchEvent(ev);
  if (key === "v" && !ev.defaultPrevented) cible.dispatchEvent(new Event("paste", { bubbles: true, cancelable: true }));
  return ev;
};
// Position de `b1` : le `y` de sa forme (une flèche Bas la descend de 10).
const posB1 = () => Number(zone().querySelector('[data-id="b1"] rect.forme').getAttribute("y"));

test("REQ145_AC1_ctrl_z_defait_le_deplacement_sans_point_ctrl_y_le_refait_ctrl_s_ne_vide_pas", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const initial = posB1();
  deplacerBoite();
  const deplace = posB1();
  expect(deplace).not.toBe(initial);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  ctrl(surface(), "z");
  expect(posB1()).toBe(initial);
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  ctrl(surface(), "y");
  expect(posB1()).toBe(deplace);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  ctrlS();
  await vi.waitFor(() => expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined());
  expect(JSON.parse(serveur.ecritures.at(-1)[1]).boxes[0].y).toBe(110);
  ctrl(surface(), "z");
  expect(posB1()).toBe(initial);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
});

test("REQ145_AC6_dessin_repris_du_disque_vide_l_historique_et_100_pas_au_plus", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await e.restaurer();
  await ouvrir(e, "plan.jdiag");
  // Un pas dans l'historique, enregistré : sans vidage, Ctrl+Z le défairait après la reprise.
  deplacerBoite();
  ctrlS();
  await vi.waitFor(() => expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined());
  const autre = ecrireJdiag({ ...DOC, boxes: [{ ...DOC.boxes[0], text: "Ailleurs" }], links: [] });
  changerSurDisque("plan.jdiag", autre);
  await e.relireDisque();
  await vi.waitFor(() => expect(textes()).toEqual(["Ailleurs"]));
  const repris = posB1();
  ctrl(surface(), "z");
  expect(textes()).toEqual(["Ailleurs"]);
  expect(posB1()).toBe(repris);
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  // 101 déplacements au clavier, 101 Ctrl+Z : 100 sont défaits.
  touche(surface(), "Tab");
  const depart = posB1();
  for (let i = 0; i < 101; i++) touche(surface(), "ArrowDown");
  const fin = posB1();
  for (let i = 0; i < 101; i++) ctrl(surface(), "z");
  expect(fin - depart).toBe(1010);
  expect(posB1() - depart).toBe(10); // 100 défaits, le premier reste
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
});

test("REQ145_AC9_ctrl_z_hors_de_la_surface_ne_change_pas_le_dessin", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  deplacerBoite();
  const deplace = posB1();
  // Barre de l'onglet : « Zoom avant » a le focus.
  bouton("Zoom avant").focus();
  ctrl(bouton("Zoom avant"), "z");
  expect(posB1()).toBe(deplace);
  // Ligne d'arborescence.
  const arbre = document.createElement("div");
  arbre.setAttribute("role", "tree");
  const ligneArbre = document.createElement("div");
  ligneArbre.setAttribute("role", "treeitem");
  ligneArbre.tabIndex = 0;
  arbre.append(ligneArbre);
  document.body.append(arbre);
  ligneArbre.focus();
  ctrl(ligneArbre, "z");
  expect(posB1()).toBe(deplace);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
});

const MODELE = "Flux : Début → Fin.\nUne seule étape.";
const AVEC_MODELE = ecrireJdiag({ ...DOC, model: MODELE });

test("REQ151_AC3_model_non_texte_message_illisible_model_vide_ouvert", async () => {
  fauxServeur({ "a.jdiag": '{"version": 1, "model": 3, "boxes": [], "links": []}', "b.jdiag": '{"version": 1, "model": "", "boxes": [], "links": []}' });
  const { e } = monter();
  await ouvrir(e, "a.jdiag");
  expect(surface()).toBeNull();
  expect(zone().querySelector("[role=status]").textContent).toBe("a.jdiag n'est pas un whiteboard lisible.");
  await ouvrir(e, "b.jdiag");
  expect(surface()).not.toBeNull();
});

test("REQ151_AC6_modele_invisible_garde_au_deplacement_ctrl_z_a_l_octet_pres_copie_sans_modele", async () => {
  fauxServeur({ "plan.jdiag": AVEC_MODELE, "sans.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  expect(document.body.textContent).not.toContain("Une seule étape");
  deplacerBoite();
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  const ecrit = serveur.ecritures[0][1];
  expect(ecrit).toContain(`  "version": 1,\n  "model": ${JSON.stringify(MODELE)},\n  "boxes"`);
  expect(ecrit).not.toBe(AVEC_MODELE);
  ctrl(surface(), "z");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(2));
  expect(serveur.ecritures[1][1]).toBe(AVEC_MODELE);
  // Copier b1 (choisie par Tab), coller dans un whiteboard sans modèle.
  touche(surface(), "Tab");
  ctrl(surface(), "c");
  await ouvrir(e, "sans.jdiag");
  touche(surface(), "Tab");
  ctrl(surface(), "v");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(3));
  expect(serveur.ecritures[2][0]).toBe("sans.jdiag");
  expect(serveur.ecritures[2][1]).not.toContain("model");
  expect(JSON.parse(serveur.ecritures[2][1]).boxes).toHaveLength(3);
});

test("REQ154_AC8_collage_mermaid_enregistre_defait_a_l_octet_pres_et_refait_avec_le_modele", async () => {
  fauxServeur({ "plan.jdiag": AVEC_MODELE });
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const p = new Event("paste", { bubbles: true, cancelable: true });
  p.clipboardData = { getData: () => "graph TD\r\nA --> B\r\n\r\n" };
  surface().dispatchEvent(p);
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  const ecrit = serveur.ecritures[0][1];
  expect(ecrit.startsWith('{\n  "version": 1,\n  "model": "graph TD\\nA --> B"')).toBe(true);
  const colle = JSON.parse(ecrit);
  expect(colle.boxes).toEqual([
    { id: "b1", x: 40, y: 50, width: 160, height: 80, text: "A" },
    { id: "b2", x: 40, y: 230, width: 160, height: 80, text: "B" },
  ]);
  expect(colle.links).toEqual([{ id: "l1", from: "b1", to: "b2" }]);
  ctrl(surface(), "z");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(2));
  expect(serveur.ecritures[1][1]).toBe(AVEC_MODELE);
  ctrl(surface(), "y");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(3));
  expect(serveur.ecritures[2][1]).toBe(ecrit);
});

test("REQ208_AC2_whiteboard_renomme_garde_son_title", async () => {
  fauxServeur({ "docs/plan.jdiag": TEXTE });
  const { e } = monter();
  await ouvrir(e, "docs/plan.jdiag");
  document.querySelector("[role=tab]").closest(".onglet-cellule").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 20 }));
  [...document.querySelectorAll("[role=menuitem]")].find((c) => c.textContent === "Renommer l'onglet…").click();
  const saisie = document.querySelector("dialog input");
  saisie.value = "Plan";
  saisie.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(nomsOnglets()).toEqual(["Plan"]);
  expect(onglet("Plan").title).toBe("docs/plan.jdiag");
  expect(e.fil.textContent).toContain("plan.jdiag");
});

// ---- REQ-242, REQ-243 : « Router les liens » et « Réorganiser les boîtes » (le serveur calcule : réponses simulées) ----
const ROUTE = ecrireJdiag({ ...DOC, links: [{ id: "l1", from: "b1", to: "b2", fromSide: "right", toSide: "left", route: "orthogonal" }] });
const RANGE = ecrireJdiag({ ...DOC, boxes: [DOC.boxes[0], { ...DOC.boxes[1], x: 100, y: 260 }] });
/** Enveloppe le faux serveur : `/api/whiteboard/disposition` répond par `repondre(corps)` (une promesse, rendue à la main par le test). */
function fauxDisposition(repondre) {
  const fichiers = fetch;
  const appels = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url) !== "/api/whiteboard/disposition") return fichiers(url, init);
    const corps = JSON.parse(init.body);
    appels.push(corps);
    return repondre(corps);
  }));
  return appels;
}
const reponse = (texte, liens, boites = 0) => ({ ok: true, status: 200, json: async () => ({ texte, liens, boites }) });
const statutTableau = () => zone().querySelector(".masque[role=status]").textContent;
const toast = () => document.querySelector(".ya-toast");

test("REQ242_AC9_deux_boutons_apres_tout_afficher_inactifs_sans_lien_aucun_effet", async () => {
  fauxServeur({ "vide.jdiag": ecrireJdiag({ ...DOC, links: [] }), "plan.jdiag": TEXTE, "casse.jdiag": "pas du json" });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "vide.jdiag");
  const appels = fauxDisposition(async () => reponse(ROUTE, 1));
  expect([...document.querySelectorAll(".onglets-droite button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Ajouter une boîte", "Zoom arrière", "Zoom avant", "Tout afficher", "Router les liens", "Réorganiser les boîtes", "Thème clair du whiteboard"]);
  for (const nom of ["Router les liens", "Réorganiser les boîtes"]) {
    expect(bouton(nom).getAttribute("aria-disabled")).toBe("true");
    bouton(nom).focus();
    expect(document.activeElement).toBe(bouton(nom));
    bouton(nom).click();
  }
  await attendre();
  vi.useFakeTimers();
  for (const nom of ["Router les liens", "Réorganiser les boîtes"]) {
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(500);
    expect(document.querySelector(".info-bulle[data-ouverte]")?.textContent).toBe(nom);
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerleave"));
    vi.advanceTimersByTime(500);
  }
  vi.useRealTimers();
  expect(appels).toEqual([]);
  expect(onglet("vide.jdiag").dataset.modifie).toBeUndefined();
  expect(toast()).toBeNull();
  await ouvrir(e, "plan.jdiag");
  expect(bouton("Router les liens").getAttribute("aria-disabled")).toBeNull();
  expect(bouton("Réorganiser les boîtes").getAttribute("aria-disabled")).toBeNull();
  // Un objet choisi : les noms et les info-bulles le disent, à la même place ; Échap les rend.
  const ordre = () => [...document.querySelectorAll(".onglets-droite button")].map((b) => b.getAttribute("aria-label")).slice(4, 7);
  touche(surface(), "Tab");
  expect(ordre()).toEqual(["Router les liens de la sélection", "Réorganiser les boîtes choisies", "Thème clair du whiteboard"]);
  vi.useFakeTimers();
  for (const nom of ["Router les liens de la sélection", "Réorganiser les boîtes choisies"]) {
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(500);
    expect(document.querySelector(".info-bulle[data-ouverte]")?.textContent).toBe(nom);
    bouton(nom).closest(".bouton-enveloppe").dispatchEvent(new Event("pointerleave"));
    vi.advanceTimersByTime(500);
  }
  vi.useRealTimers();
  touche(surface(), "Escape");
  expect(ordre()).toEqual(["Router les liens", "Réorganiser les boîtes", "Thème clair du whiteboard"]);
  await ouvrir(e, "casse.jdiag");
  expect(bouton("Router les liens")).toBeNull();
  expect(bouton("Réorganiser les boîtes")).toBeNull();
});

test("REQ242_AC6_AC10_routage_attente_un_pas_rien_a_changer_saisie_finie", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  deplacerBoite(); // changements non enregistrés ; b1 choisie
  const texteAvant = ecrireJdiag({ ...DOC, boxes: [{ ...DOC.boxes[0], y: 110 }, DOC.boxes[1]] });
  const routeAttendu = ecrireJdiag({ ...JSON.parse(ROUTE), boxes: [{ ...DOC.boxes[0], y: 110 }, DOC.boxes[1]] });
  let rendre;
  const appels = fauxDisposition(() => new Promise((r) => (rendre = r)));
  const zoomAvant = zoomAffiche();
  bouton("Router les liens de la sélection").focus();
  bouton("Router les liens de la sélection").click();
  await vi.waitFor(() => expect(appels).toHaveLength(1));
  expect(appels[0]).toEqual({ texte: texteAvant, mode: "liens", selection: ["b1"] });
  expect(bouton("Router les liens de la sélection").getAttribute("aria-disabled")).toBe("true");
  expect(bouton("Réorganiser les boîtes choisies").getAttribute("aria-disabled")).toBe("true");
  expect(surface().classList.contains("ya-attente")).toBe(true);
  rendre(reponse(routeAttendu, 1));
  await vi.waitFor(() => expect(surface().classList.contains("ya-attente")).toBe(false));
  expect(bouton("Router les liens de la sélection").getAttribute("aria-disabled")).toBeNull();
  await vi.waitFor(() => expect(statutTableau()).toBe("1 lien routé."));
  expect(toast()).toBeNull();
  expect(document.activeElement).toBe(bouton("Router les liens de la sélection"));
  expect(zoomAffiche()).toBe(zoomAvant);
  expect(zone().querySelector("[data-id$=b1]").classList.contains("choisie")).toBe(true);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  // Ctrl+S écrit le texte rendu, Relancé : texte identique -> « Rien à changer ».
  fauxDisposition(async () => reponse(routeAttendu, 1));
  bouton("Router les liens de la sélection").click();
  await vi.waitFor(() => expect(toast()?.querySelector(".message-texte")?.textContent).toContain("Rien à changer : les liens sont déjà au mieux."));
  expect(toast().getAttribute("role")).toBe("status");
  // Ctrl+Z : un seul pas, le whiteboard d'avant le routage ; Ctrl+Y le rend de nouveau.
  ctrl(surface(), "z");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  expect(serveur.ecritures[0][1]).toBe(texteAvant);
  ctrl(surface(), "y");
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(2));
  expect(serveur.ecritures[1][1]).toBe(routeAttendu);
});

// Trois boîtes : b1 -> b2 (lien l1) ; b3 seule.
const TROIS = ecrireJdiag({ ...DOC, boxes: [...DOC.boxes, { id: "b3", x: 100, y: 400, width: 160, height: 80, text: "Seule" }] });

test("REQ242_AC18_REQ243_AC12_selection_sans_rien_a_traiter_aucune_requete_toast_info_focus_garde_sinon_requete_avec_selection", async () => {
  fauxServeur({ "plan.jdiag": TROIS });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const route3 = ecrireJdiag({ ...JSON.parse(TROIS), links: JSON.parse(ROUTE).links });
  const appels = fauxDisposition(async () => reponse(route3, 1));
  // b3 seule (aucun lien) : rien à router, rien à réorganiser.
  touche(surface(), "Tab"); // b1
  touche(surface(), "Tab"); // b2
  touche(surface(), "Tab"); // b3
  expect(bouton("Router les liens de la sélection")).not.toBeNull();
  bouton("Router les liens de la sélection").focus();
  bouton("Router les liens de la sélection").click();
  await vi.waitFor(() => expect(toast()?.querySelector(".message-texte")?.textContent).toContain("Aucun lien à router : choisissez un lien, ou une boîte qu'il relie."));
  expect(toast().getAttribute("role")).toBe("status");
  expect(document.activeElement).toBe(bouton("Router les liens de la sélection"));
  expect(surface().classList.contains("ya-attente")).toBe(false);
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  ctrl(surface(), "z"); // la commande sans effet n'a laissé aucun pas
  await vi.waitFor(() => expect(statutTableau()).toBe("Rien à annuler."));
  bouton("Réorganiser les boîtes choisies").focus();
  bouton("Réorganiser les boîtes choisies").click();
  await vi.waitFor(() => expect([...document.querySelectorAll(".ya-toast .message-texte")].map((x) => x.textContent).join("|")).toContain("Aucune boîte à réorganiser : choisissez des boîtes reliées entre elles."));
  expect(document.activeElement).toBe(bouton("Réorganiser les boîtes choisies"));
  expect(appels).toEqual([]);
  // b1 seule : un lien la touche, mais aucun lien entre deux boîtes choisies.
  touche(surface(), "Escape");
  touche(surface(), "Tab");
  bouton("Réorganiser les boîtes choisies").click();
  await vi.waitFor(() => expect(document.querySelectorAll(".ya-toast .message-texte")).toHaveLength(2));
  expect(appels).toEqual([]);
  bouton("Router les liens de la sélection").click();
  await vi.waitFor(() => expect(appels).toHaveLength(1));
  expect(appels[0]).toEqual({ texte: TROIS, mode: "liens", selection: ["b1"] });
  await vi.waitFor(() => expect(surface().classList.contains("ya-attente")).toBe(false));
  // « A », « B » et « C » choisies (Ctrl+A) : la réorganisation part avec la sélection, les noms « choisies » restent, la vue est « Tout afficher », Ctrl+Z en un pas.
  const rangee = ecrireJdiag({ ...JSON.parse(route3), boxes: JSON.parse(route3).boxes.map((b) => (b.id === "b2" ? { ...b, x: 100, y: 260 } : b)) });
  const appels2 = fauxDisposition(async () => reponse(rangee, 1, 2));
  ctrl(surface(), "a");
  bouton("Zoom avant").click();
  bouton("Réorganiser les boîtes choisies").focus();
  bouton("Réorganiser les boîtes choisies").click();
  await vi.waitFor(() => expect(appels2).toHaveLength(1));
  expect(appels2[0].mode).toBe("boites");
  expect([...appels2[0].selection].sort()).toEqual(["b1", "b2", "b3", "l1"]);
  await vi.waitFor(() => expect(statutTableau()).toBe("2 boîtes réorganisées, 1 lien routé."));
  expect(document.querySelectorAll(".ya-toast .message-texte")).toHaveLength(2); // les deux toasts d'avant seulement
  expect(document.activeElement).toBe(bouton("Réorganiser les boîtes choisies"));
  for (const id of ["b1", "b2"]) expect(surface().querySelector(`[data-id=${id}]`).classList.contains("choisie")).toBe(true);
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  const cadrage = () => surface().querySelector("svg").getAttribute("viewBox");
  const [vue, zoom] = [cadrage(), zoomAffiche()];
  bouton("Tout afficher").click();
  expect([cadrage(), zoomAffiche()]).toEqual([vue, zoom]);
  ctrl(surface(), "z");
  expect([cadrage(), zoomAffiche()]).toEqual([vue, zoom]);
  expect(bouton("Réorganiser les boîtes choisies")).not.toBeNull();
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  expect(serveur.ecritures[0][1]).toBe(route3);
});

test("REQ242_AC10_saisie_en_cours_finie_au_lancement", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const appels = fauxDisposition(async () => reponse(ROUTE, 1));
  surface().querySelector("[data-id=b2]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  const champ = zone().querySelector("[contenteditable]");
  champ.textContent = "Refus";
  champ.dispatchEvent(new InputEvent("input", { bubbles: true }));
  bouton("Router les liens de la sélection").click();
  await vi.waitFor(() => expect(appels).toHaveLength(1));
  expect(JSON.parse(JSON.stringify(lireTexteBoites(appels[0].texte)))).toContain("Refus");
  expect(appels[0].selection).toEqual(["b2"]);
});
const lireTexteBoites = (t) => JSON.parse(t).boxes.map((b) => b.text);

test("REQ242_AC11_REQ243_AC7_echec_serveur_et_changement_pendant_le_calcul", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  // Serveur injoignable : toast d'erreur, rien ne change ; un clic sur la surface le retire.
  fauxDisposition(async () => { throw new TypeError("coupé"); });
  bouton("Router les liens").click();
  await vi.waitFor(() => expect(toast()?.getAttribute("role")).toBe("alert"));
  await vi.waitFor(() => expect(toast().querySelector(".message-texte").textContent).toContain("Liens non routés : le serveur de Yaide ne répond pas. Réessayez."));
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  surface().dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(toast()).toBeNull());
  fauxDisposition(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  bouton("Réorganiser les boîtes").click();
  await vi.waitFor(() => expect(toast()?.querySelector(".message-texte")?.textContent).toContain("Boîtes non réorganisées : le serveur de Yaide ne répond pas. Réessayez."));
  expect(onglet("plan.jdiag").dataset.modifie).toBeUndefined();
  // Une boîte déplacée pendant le calcul : résultat jeté, toast d'information.
  let rendre;
  const appels = fauxDisposition(() => new Promise((r) => (rendre = r)));
  bouton("Router les liens").click();
  await vi.waitFor(() => expect(appels).toHaveLength(1));
  deplacerBoite();
  rendre(reponse(ROUTE, 1));
  await vi.waitFor(() => expect(toast()?.querySelector(".message-texte")?.textContent).toContain("Liens non routés : le whiteboard a changé pendant le calcul. Relancez la commande."));
  expect(toast().getAttribute("role")).toBe("status");
  expect(JSON.parse(serveurTexte()).links).toEqual(DOC.links);
  rendre = null;
  const appels2 = fauxDisposition(() => new Promise((r) => (rendre = r)));
  touche(surface(), "Escape"); // rien de choisi : tout le whiteboard
  bouton("Réorganiser les boîtes").click();
  await vi.waitFor(() => expect(appels2).toHaveLength(1));
  ctrl(surface(), "z");
  rendre(reponse(RANGE, 1, 2));
  await vi.waitFor(() => expect([...document.querySelectorAll(".ya-toast .message-texte")].map((x) => x.textContent).join("|")).toContain("Boîtes non réorganisées : le whiteboard a changé pendant le calcul. Relancez la commande."));
});
const serveurTexte = () => {
  ctrlS();
  return serveur.ecritures.at(-1)?.[1] ?? "{}";
};

test("REQ243_AC5_AC7_reorganisation_un_pas_tout_afficher_annonce_rien_a_changer", async () => {
  fauxServeur({ "plan.jdiag": TEXTE });
  document.body.append(zoneToasts());
  const { e } = monter();
  await ouvrir(e, "plan.jdiag");
  const appels = fauxDisposition(async () => reponse(RANGE, 1, 2));
  bouton("Zoom avant").click();
  bouton("Réorganiser les boîtes").focus();
  bouton("Réorganiser les boîtes").click();
  await vi.waitFor(() => expect(statutTableau()).toBe("2 boîtes réorganisées, 1 lien routé."));
  expect(appels[0].mode).toBe("boites");
  expect(toast()).toBeNull();
  expect(document.activeElement).toBe(bouton("Réorganiser les boîtes"));
  expect(onglet("plan.jdiag").dataset.modifie).toBe("true");
  // La vue est celle de « Tout afficher » : zoom (espace insécable) et cadrage identiques, et différents de ceux d'avant.
  const vueApres = zoomAffiche();
  const cadrage = () => surface().querySelector("svg").getAttribute("viewBox");
  expect(vueApres).not.toBe("125\u00a0%");
  const cadrageApres = cadrage();
  bouton("Tout afficher").click();
  expect(zoomAffiche()).toBe(vueApres);
  expect(cadrage()).toBe(cadrageApres);
  ctrl(surface(), "z");
  expect(zoomAffiche()).toBe(vueApres); // Ctrl+Z ne bouge pas la vue
  ctrlS();
  await vi.waitFor(() => expect(serveur.ecritures).toHaveLength(1));
  expect(serveur.ecritures[0][1]).toBe(TEXTE); // toutes les boîtes reviennent, en un pas
  ctrl(surface(), "y");
  fauxDisposition(async () => reponse(RANGE, 1, 2));
  bouton("Réorganiser les boîtes").click();
  await vi.waitFor(() => expect(toast()?.querySelector(".message-texte")?.textContent).toContain("Rien à changer : les boîtes sont déjà rangées."));
});

test("REQ242_AC6_le_focus_remis_apres_la_barre_refaite_reste_dans_le_groupe_de_l_action", async () => {
  fauxServeur({ "a.jdiag": TEXTE, "b.jdiag": TEXTE });
  document.body.append(zoneToasts());
  let c = null;
  const { e } = monter({ surGroupes: (arbre, courant) => c?.definirGroupes(arbre, courant) });
  c = cadre({ principal: { groupes: e.groupes() } });
  document.body.append(c);
  await ouvrir(e, "a.jdiag");
  await ouvrir(e, "b.jdiag");
  e.deplacer("b.jdiag", "g1", "droite");
  const barres = () => [...document.querySelectorAll(".onglets-droite")];
  expect(barres()).toHaveLength(2);
  fauxDisposition(async () => reponse(ROUTE, 1));
  const gauche = barres()[0].querySelector('button[aria-label="Router les liens"]');
  gauche.focus();
  gauche.click();
  await vi.waitFor(() => expect(onglet("a.jdiag").dataset.modifie).toBe("true"));
  await vi.waitFor(() => expect(barres()[0].contains(document.activeElement)).toBe(true));
  expect(document.activeElement.getAttribute("aria-label")).toBe("Router les liens");
  expect(barres()[1].contains(document.activeElement)).toBe(false);
});
