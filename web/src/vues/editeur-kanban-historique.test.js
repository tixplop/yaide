import { afterEach, expect, test, vi } from "vitest";
import { ecrireJkbn, lireJkbn } from "../jkbn.js";
import { KB, SUIVI, boutonKb, dernierEcrit, sectionKb, serveurKb, toucheKb } from "./editeur-kanban-outils.js";
import { vueEditeur } from "./editeur.js";

vi.mock("./claude.js", () => ({ vueClaude: vi.fn() })); // sans xterm
vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

// jsdom n'a ni `CSS.escape`, ni `showModal`.
globalThis.CSS ??= { escape: (s) => String(s).replace(/[^\w-]/g, "\\$&") };
HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};

let editeurs = [];
afterEach(() => {
  for (const e of editeurs) e.detruire();
  editeurs = [];
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Un éditeur avec `suivi.jkbn` ouvert sur `texte`, et son faux serveur. */
function monter(texte = SUIVI) {
  const fichiers = { "suivi.jkbn": { contenu: texte, version: "1" } };
  const ecrits = serveurKb(fichiers);
  const e = vueEditeur({ dire: vi.fn(), surActif: vi.fn() });
  editeurs.push(e);
  document.body.append(e.fil, e.barre, e.question, e.code);
  e.lecture(false);
  e.ouvrir({ chemin: "suivi.jkbn", contenu: texte, version: "1" });
  return { e, fichiers, ecrits };
}

const actif = () => document.activeElement;
const ctrl = (key, cible = actif()) => toucheKb(cible, { key, ctrlKey: true });
const annuler = (cible) => ctrl("z", cible);
const retablir = (cible) => ctrl("y", cible);
const statut = () => [...sectionKb().querySelectorAll('[role="status"]')].at(-1).textContent;
const dit = (texte) => vi.waitFor(() => expect(statut()).toBe(texte));
/** Chaque case et les noms de ses cartes. */
const cases = () => Object.fromEntries([...sectionKb().querySelectorAll('[role="group"]')].map((g) => [g.getAttribute("aria-label"), [...g.querySelectorAll(".ya-kanban-carte-nom")].map((c) => c.textContent)]));
const carte = (id) => sectionKb().querySelector(`[data-cle="carte-${id}"]`);
const deplacer = (id, key = "ArrowRight") => {
  carte(id).focus();
  toucheKb(carte(id), { key, shiftKey: true });
};
const champs = () => [...sectionKb().querySelectorAll("input")];
const champ = (libelle) => champs().find((i) => i.labels[0]?.textContent === libelle);
const taper = (input, valeur) => {
  input.value = valeur;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const mode = () => document.querySelector('button[aria-label="Mode Édition"]');
const basculer = () => {
  mode().focus();
  mode().click();
};
const clic = (nom) => {
  boutonKb(nom).focus();
  boutonKb(nom).click();
};
const bouton = (libelle) => [...document.querySelectorAll("dialog button")].find((b) => b.textContent === libelle);
/** Le kanban écrit égale celui de `texte`. */
const ecrit = (ecrits, texte) => dernierEcrit(ecrits, (d) => expect(ecrireJkbn(lireJkbn(JSON.stringify(d)))).toBe(ecrireJkbn(lireJkbn(texte))));

const DEPART = { "À faire": ["Écrire la doc"], Fait: ["Relire"] };
const DEPLACEE = { "À faire": [], Fait: ["Relire", "Écrire la doc"] };

test("REQ296_AC1_glisser_puis_ctrl_z_et_ctrl_y_dans_l_onglet_et_le_fichier_l_ecriture_ne_vide_pas", async () => {
  const { ecrits } = monter();
  const g = () => sectionKb().querySelector('[role="group"][aria-label="Fait"]');
  carte("card1").focus();
  carte("card1").dispatchEvent(new Event("dragstart", { bubbles: true }));
  g().dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
  const colonne = (nom) => dernierEcrit(ecrits, (d) => expect(d.cards.find((c) => c.id === "card1").column).toBe(nom));
  await colonne("col2");
  const glissee = { "À faire": [], Fait: ["Écrire la doc", "Relire"] };
  expect(cases()).toEqual(glissee);
  expect(annuler().valueOf()).toBe(false); // `preventDefault`
  expect(cases()).toEqual(DEPART);
  await colonne("col1");
  retablir();
  expect(cases()).toEqual(glissee);
  await colonne("col2");
  annuler();
  expect(cases()).toEqual(DEPART);
  await colonne("col1");
});

test("REQ296_AC1_cmd_sur_macos_et_ni_alt_ni_maj", () => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  monter();
  deplacer("card1");
  for (const init of [{ ctrlKey: true }, { metaKey: true, altKey: true }, { metaKey: true, shiftKey: true }]) {
    toucheKb(sectionKb(), { key: "z", ...init });
    expect(cases()).toEqual(DEPLACEE);
  }
  toucheKb(sectionKb(), { key: "z", metaKey: true });
  expect(cases()).toEqual(DEPART);
  toucheKb(sectionKb(), { key: "y", metaKey: true });
  expect(cases()).toEqual(DEPLACEE);
});

test("REQ296_AC2_creer_modifier_supprimer_defaits_un_a_un_puis_refaits", async () => {
  const texte = ecrireJkbn({
    numbering: "T-{n}",
    columns: [{ id: "col1", name: "À faire" }],
    lanes: [],
    cards: [
      { id: "card1", number: 1, column: "col1", name: "A", description: "", color: "none" },
      { id: "card2", number: 2, column: "col1", name: "B", description: "détail", color: "red", complexity: "L", due: "2026-03-04" },
    ],
  });
  vi.useFakeTimers(); // l'intervalle entre deux écritures passe sans attente
  const { ecrits } = monter(texte);
  const passer = () => vi.advanceTimersByTimeAsync(300);
  const etats = [texte];
  const noterEtat = async (n) => {
    await passer();
    const d = await dernierEcrit(ecrits, (x) => expect(x.cards).toHaveLength(n));
    etats.push(ecrireJkbn(lireJkbn(JSON.stringify(d))));
  };
  const saisir = (selecteur, valeur) => (document.querySelector(`dialog ${selecteur}`).value = valeur);
  // Créer.
  clic("Ajouter une carte dans À faire");
  saisir("input", "C");
  bouton("Créer").click();
  await noterEtat(3);
  // Modifier.
  carte("card1").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  saisir("input", "A2");
  saisir("textarea", "texte");
  document.querySelector('dialog input[type=radio][aria-label="Vert"]').click();
  saisir("select", "M");
  saisir("input[type=date]", "2026-05-06");
  bouton("Valider").click();
  await passer();
  await dernierEcrit(ecrits, (d) => expect(d.cards[0]).toMatchObject({ name: "A2", description: "texte", color: "green", complexity: "M", due: "2026-05-06" }));
  etats.push(ecrits.at(-1).contenu);
  // Supprimer.
  carte("card2").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  bouton("Supprimer la carte").click();
  bouton("Supprimer").click();
  await noterEtat(2);

  for (const attendu of [etats[2], etats[1], etats[0]]) {
    annuler();
    await passer();
    await ecrit(ecrits, attendu);
  }
  expect(cases()).toEqual({ "À faire": ["A", "B"] });
  expect(lireJkbn(ecrits.at(-1).contenu).cards[1]).toEqual(lireJkbn(texte).cards[1]);
  for (const attendu of [etats[1], etats[2], etats[3]]) {
    retablir();
    await passer();
    await ecrit(ecrits, attendu);
  }
  expect(cases()).toEqual({ "À faire": ["A2", "C"] });
});

test("REQ296_AC3_colonne_et_swimlane_supprimees_rendues_avec_leurs_cartes_et_colonne_ajoutee", async () => {
  const texte = KB(
    [["col1", "À faire"], ["col2", "Fait"]],
    [["card1", "col1", "A", null, "lane1"], ["card2", "col2", "B", null, "lane1"], ["card3", "col1", "C", null, "lane2"]],
    [["lane1", "Équipe A"], ["lane2", "Équipe B"]],
  );
  const { ecrits } = monter(texte);
  basculer();
  const noms = () => champs().filter((i) => i.dataset.champNom).map((i) => i.value);
  const cartes = () => Object.values(cases()).flat();
  const DE_DEPART = ["À faire", "Fait", "Équipe A", "Équipe B"];
  /** Clic sur la corbeille `nom`, puis sa question, dont le titre est `question`. */
  const supprimer = async (nom, question) => {
    clic(nom);
    expect(document.querySelector("dialog h2").textContent).toBe(question);
    bouton("Supprimer").click();
    await vi.waitFor(() => expect(boutonKb(nom)).toBeUndefined());
  };
  for (const [nom, question, restantes] of [
    ["Supprimer la colonne À faire", "Supprimer la colonne « À faire » et ses 2 cartes ?", ["B"]],
    ["Supprimer la swimlane Équipe A", "Supprimer la swimlane « Équipe A » et ses 2 cartes ?", ["C"]],
  ]) {
    await supprimer(nom, question);
    expect(cartes()).toEqual(restantes);
    annuler();
    expect(noms()).toEqual(DE_DEPART);
    expect(cartes()).toEqual(["A", "B", "C"]);
    await ecrit(ecrits, texte);
  }
  // La dernière swimlane part sans question et garde les cartes ; annulée, elle les reprend.
  await supprimer("Supprimer la swimlane Équipe B", "Supprimer la swimlane « Équipe B » et sa carte ?");
  clic("Supprimer la swimlane Équipe A");
  expect(document.querySelector("dialog")).toBeNull();
  await vi.waitFor(() => expect(noms()).toEqual(["À faire", "Fait"]));
  annuler();
  expect(noms()).toEqual(["À faire", "Fait", "Équipe A"]);
  expect(Object.keys(cases())).toEqual(["À faire, Équipe A", "Fait, Équipe A"]);
  expect(cartes()).toEqual(["A", "B"]);
  annuler();
  await ecrit(ecrits, texte);
  clic("Ajouter une colonne");
  expect(noms()).toHaveLength(5);
  annuler();
  expect(noms()).toEqual(DE_DEPART);
  retablir();
  expect(noms()).toEqual(["À faire", "Fait", "Colonne 3", "Équipe A", "Équipe B"]);
});

test("REQ296_AC4_un_champ_donne_un_seul_pas_a_sa_sortie_et_le_texte_change_reste_au_navigateur", async () => {
  const texte = ecrireJkbn({ numbering: "A{n}", columns: [{ id: "col1", name: "À faire" }, { id: "col2", name: "Fait" }], lanes: [], cards: [{ id: "card1", number: 1, column: "col1", name: "A", description: "", color: "none" }] });
  const { ecrits } = monter(texte);
  deplacer("card1");
  basculer();
  const nom = () => champ("Nom de la colonne 2");
  nom().focus();
  taper(nom(), "T");
  nom().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); // la fenêtre perd le focus : le champ reste actif
  taper(nom(), "Terminé");
  expect(annuler().valueOf()).toBe(true); // le navigateur agit
  expect(retablir().valueOf()).toBe(true);
  expect(nom().value).toBe("Terminé");
  expect(cases()).toEqual({ "À faire": [], "Terminé": ["A"] }); // aucun changement d'avant n'est défait
  mode().focus(); // Tab
  annuler();
  expect(nom().value).toBe("Fait");
  expect(cases()).toEqual({ "À faire": [], Fait: ["A"] }); // le déplacement, lui, est resté
  await dernierEcrit(ecrits, (d) => expect(d.cards[0].column).toBe("col2"));

  const modele = () => champ("Numérotation des cartes");
  modele().focus();
  taper(modele(), "T");
  taper(modele(), "T-{n}");
  mode().focus();
  expect(sectionKb().textContent).toContain("T-1");
  annuler();
  expect(modele().value).toBe("A{n}");
  expect(sectionKb().textContent).toContain("A1");
  expect(sectionKb().textContent).not.toContain("T-1");

  // Champ quitté sans changement : pas de pas, ce qui était à rétablir reste.
  nom().focus();
  taper(nom(), "Faite");
  taper(nom(), "Fait");
  mode().focus();
  retablir();
  expect(modele().value).toBe("T-{n}");
});

test("REQ296_AC5_nouveau_changement_efface_le_retablir_le_mode_reste_et_chaque_onglet_a_le_sien", async () => {
  const { e } = monter();
  deplacer("card1");
  annuler();
  deplacer("card2", "ArrowLeft");
  retablir();
  expect(cases()).toEqual({ "À faire": ["Écrire la doc", "Relire"], Fait: [] });
  await dit("Rien à rétablir.");
  basculer();
  annuler();
  expect(mode().getAttribute("aria-pressed")).toBe("true");
  expect(Object.values(cases())).toEqual([["Écrire la doc"], ["Relire"]]);
  basculer();
  deplacer("card1");
  e.ouvrir({ chemin: "autre.jkbn", contenu: SUIVI, version: "1" });
  deplacer("card2", "ArrowLeft");
  annuler();
  expect(cases()).toEqual(DEPART);
  annuler();
  await dit("Rien à annuler."); // le second onglet n'a qu'un pas
  e.ouvrir({ chemin: "suivi.jkbn", contenu: SUIVI, version: "1" });
  expect(cases()).toEqual(DEPLACEE);
});

test("REQ296_AC6_reprise_du_disque_vide_l_historique_et_rien_a_defaire_n_ecrit_pas", async () => {
  const { e, fichiers, ecrits } = monter();
  annuler(sectionKb());
  await dit("Rien à annuler.");
  retablir(sectionKb());
  await dit("Rien à rétablir.");
  expect(ecrits).toEqual([]);
  await e.restaurer();
  deplacer("card1");
  await dernierEcrit(ecrits, (d) => expect(d.cards[0].column).toBe("col2"));
  await e.relireDisque();
  fichiers["suivi.jkbn"] = { contenu: KB([["col1", "Repris"]]), version: "9" };
  await e.relireDisque();
  await vi.waitFor(() => expect(sectionKb().textContent).toContain("Repris"));
  const n = ecrits.length;
  annuler(sectionKb());
  retablir(sectionKb());
  expect(sectionKb().textContent).toContain("Repris");
  await dit("Rien à rétablir.");
  expect(ecrits).toHaveLength(n);
});

test("REQ296_AC7_dialogue_question_ou_focus_hors_du_kanban_rien_ne_change", async () => {
  monter();
  deplacer("card1");
  carte("card2").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  annuler(document.querySelector("dialog input"));
  bouton("Supprimer la carte").click();
  annuler(document.querySelectorAll("dialog")[1].querySelector("button"));
  const dehors = document.body.appendChild(document.createElement("button")); // comme l'arborescence
  dehors.focus();
  annuler();
  expect(cases()).toEqual(DEPLACEE);
});

test("REQ296_AC8_focus_garde_defilement_immobile_et_annonces_dans_les_deux_modes", async () => {
  const places = new WeakMap();
  for (const cle of ["scrollLeft", "scrollTop"]) {
    vi.spyOn(HTMLElement.prototype, cle, "get").mockImplementation(function () {
      return places.get(this)?.[cle] ?? 0;
    });
    vi.spyOn(HTMLElement.prototype, cle, "set").mockImplementation(function (v) {
      places.set(this, { ...places.get(this), [cle]: v });
    });
  }
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  monter();
  deplacer("card1");
  Object.assign(sectionKb(), { scrollLeft: 40, scrollTop: 7 });
  focus.mockClear();
  annuler();
  expect(actif()).toBe(carte("card1"));
  expect([sectionKb().scrollLeft, sectionKb().scrollTop]).toEqual([40, 7]);
  expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }]);
  await dit("Modification annulée.");
  retablir();
  expect(actif()).toBe(carte("card1"));
  await dit("Modification rétablie.");
  basculer();
  annuler();
  await dit("Modification annulée.");
  retablir();
  await dit("Modification rétablie.");
  // L'élément disparu rend le focus à la zone, qui répond encore.
  clic("Supprimer la colonne Fait");
  bouton("Supprimer").click();
  await vi.waitFor(() => expect(boutonKb("Supprimer la colonne Fait")).toBeUndefined());
  annuler(sectionKb());
  champ("Nom de la colonne 2").focus();
  retablir();
  expect(actif()).toBe(sectionKb());
  annuler();
  expect(boutonKb("Supprimer la colonne Fait")).toBeDefined();
  // Sans aucune colonne : l'annonce est dite aussi.
  for (const nom of ["Supprimer la colonne Fait", "Supprimer la colonne À faire"]) {
    clic(nom);
    bouton("Supprimer")?.click(); // sans carte, la colonne part sans question
    await vi.waitFor(() => expect(boutonKb(nom)).toBeUndefined());
  }
  annuler(sectionKb());
  await dit("Modification annulée.");
  retablir(sectionKb());
  expect(champs().filter((i) => i.dataset.champNom)).toEqual([]);
  await dit("Modification rétablie.");
});

test("REQ296_AC10_focus_apres_annulation_bouton_carte_mode_zone_et_rien_pendant_un_glisser", async () => {
  monter();
  const ajouter = () => boutonKb("Ajouter une carte dans Fait");
  carte("card2").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  bouton("Supprimer la carte").click();
  bouton("Supprimer").click();
  ajouter().focus();
  annuler();
  expect(cases()).toEqual(DEPART);
  expect(actif()).toBe(ajouter());

  deplacer("card1");
  annuler();
  expect(cases()).toEqual(DEPART);
  expect(actif()).toBe(carte("card1"));

  deplacer("card1");
  basculer();
  annuler();
  expect(Object.values(cases())).toEqual([["Écrire la doc"], ["Relire"]]);
  expect(actif()).toBe(mode());
  expect(mode().getAttribute("aria-pressed")).toBe("true");

  clic("Ajouter une colonne");
  annuler();
  expect(actif()).toBe(sectionKb());
  expect(sectionKb().getAttribute("aria-label")).toBe("Kanban suivi.jkbn");
  expect(champ("Nom de la colonne 3")).toBeUndefined();

  basculer();
  deplacer("card1");
  carte("card2").dispatchEvent(new Event("dragstart", { bubbles: true }));
  annuler(sectionKb());
  expect(cases()).toEqual(DEPLACEE);
  carte("card2").dispatchEvent(new Event("dragend", { bubbles: true }));
  annuler(sectionKb());
  expect(cases()).toEqual(DEPART);
});

test("REQ296_AC11_dans_un_champ_inchange_le_kanban_est_defait_et_le_focus_reste_change_rien_n_est_dit", async () => {
  monter();
  deplacer("card1");
  basculer();
  champ("Nom de la colonne 2").focus();
  annuler();
  expect(Object.values(cases())).toEqual([["Écrire la doc"], ["Relire"]]);
  expect(actif()).toBe(champ("Nom de la colonne 2"));
  await dit("Modification annulée.");
  taper(actif(), "Faits");
  const zone = [...sectionKb().querySelectorAll('[role="status"]')].at(-1);
  zone.textContent = "";
  vi.useFakeTimers(); // une annonce serait écrite au tour suivant
  expect(annuler().valueOf()).toBe(true);
  await vi.advanceTimersByTimeAsync(5);
  expect(zone.textContent).toBe("");
  expect(Object.values(cases())).toEqual([["Écrire la doc"], ["Relire"]]);
});
