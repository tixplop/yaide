import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { ecrireJkbn, lireJkbn } from "../jkbn.js";
import { kanban } from "./kanban.js";

// jsdom n'a pas `CSS.escape`.
globalThis.CSS ??= { escape: (s) => String(s).replace(/[^\w-]/g, "\\$&") };

const COLS = [{ id: "col1", name: "À faire" }, { id: "col2", name: "Fait" }];
const SANS = { columns: COLS, lanes: [], cards: [{ id: "card1", column: "col1", name: "Écrire la doc", description: "", color: "blue" }, { id: "card2", column: "col2", name: "Relire", description: "", color: "none" }] };
const LANES = {
  columns: COLS,
  lanes: [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }],
  cards: [{ id: "card1", column: "col1", lane: "lane1", name: "Écrire la doc", description: "", color: "blue" }, { id: "card2", column: "col2", lane: "lane2", name: "Relire", description: "", color: "none" }],
};
const VIDE = { columns: [], lanes: [], cards: [] };

function monter(document, mode, surplus = {}) {
  const surChangement = vi.fn();
  const surSupprimer = surplus.surSupprimer ?? vi.fn(async () => true);
  const k = kanban({ nom: "suivi.jkbn", document, mode, surChangement, surCarte: vi.fn(), ...surplus, surSupprimer });
  globalThis.document.body.replaceChildren(k);
  return { k, surChangement, surSupprimer };
}
const dernier = (f) => f.mock.calls.at(-1)[0];
const bouton = (k, nom) => k.querySelector(`[aria-label="${nom}"]`) ?? [...k.querySelectorAll("button")].find((b) => b.textContent === nom);
const champ = (k, nom) => [...k.querySelectorAll("input")].find((i) => i.labels[0]?.textContent === nom);
const taper = (input, texte) => {
  input.value = texte;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const tabbables = (k) => [...k.querySelectorAll("button, input")].filter((e) => e.tabIndex >= 0).map((e) => e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent);
const titres = (k, n) => [...k.querySelectorAll(n)].map((e) => e.textContent);

test("REQ211_AC2_deux_rangs_et_cartes_dans_leurs_cases", () => {
  const { k } = monter(LANES, "utilisation");
  expect(titres(k, "h3")).toEqual(["À faire", "Fait", "Équipe A", "Équipe B"]);
  expect(k.querySelectorAll(".ya-kanban-bande")).toHaveLength(2);
  const groupes = [...k.querySelectorAll('[role="group"]')];
  expect(groupes.map((g) => g.getAttribute("aria-label"))).toEqual(["À faire, Équipe A", "Fait, Équipe A", "À faire, Équipe B", "Fait, Équipe B"]);
  expect(groupes.map((g) => titres(g, ".ya-kanban-carte-nom"))).toEqual([["Écrire la doc"], [], [], ["Relire"]]);
});

test("REQ211_AC4_document_null_message_en_status_et_correction_hors_du_status", () => {
  const { k } = monter(null, "utilisation");
  const status = k.querySelector('[role="status"]');
  expect(status.textContent).toBe("suivi.jkbn n'est pas un kanban lisible.");
  const aide = [...k.querySelectorAll("p")].find((p) => p.textContent === "Pour le corriger, renommez-le en .json : il s'ouvrira en texte.");
  expect(aide).toBeTruthy();
  expect(status.contains(aide)).toBe(false);
  expect(k.querySelector(".ya-kanban-grille, .ya-kanban-aide, button")).toBeNull();
});

test("REQ211_AC7_section_nommee_h3_cases_nommees_nom_long_et_sans_nom", () => {
  const long = "x".repeat(300);
  const doc = { ...SANS, cards: [{ id: "c1", column: "col1", name: long, description: "", color: "none" }, { id: "c2", column: "col1", name: "", description: "", color: "none" }] };
  const { k } = monter(doc, "utilisation");
  expect(k.tagName).toBe("SECTION");
  expect(k.getAttribute("aria-label")).toBe("Kanban suivi.jkbn");
  expect(k.tabIndex).toBe(-1);
  expect(titres(k, "h3")).toEqual(["À faire", "Fait"]);
  expect([...k.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["À faire", "Fait"]);
  const [b1, b2] = k.querySelectorAll(".ya-kanban-carte");
  expect(b1.title).toBe(long);
  expect(b2.textContent).toBe("Sans nom");
  expect(b2.querySelector(".ya-kanban-sans-nom")).toBeTruthy();
  monter({ ...SANS, columns: [{ id: "col1", name: "" }, COLS[1]] }, "utilisation");
  expect(globalThis.document.querySelector("h3").textContent).toBe("Sans nom");
});

test("REQ211_AC7_css_colonnes_de_272px_defilement_et_trois_lignes", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
  expect(tokens).toMatch(/--largeur-colonne-kanban:\s*272px/);
  expect(css).toMatch(/\.ya-kanban-grille-colonnes \{[^}]*grid-template-columns: repeat\(var\(--kanban-colonnes\), var\(--largeur-colonne-kanban\)\)/);
  expect(css).toMatch(/\.ya-kanban \{[^}]*overflow: auto/);
  expect(css).toMatch(/\.ya-kanban-carte-nom \{[^}]*-webkit-line-clamp: 3/);
});

test("REQ212_AC2_ajouter_deux_colonnes_focus_selection_frappe_et_nom_vide_repris", () => {
  const { k, surChangement } = monter(VIDE, "edition");
  bouton(k, "Ajouter une colonne").click();
  bouton(k, "Ajouter une colonne").click();
  expect([...k.querySelectorAll("input")].map((i) => i.value)).toEqual(["", "Colonne 1", "Colonne 2"]);
  const c2 = champ(k, "Nom de la colonne 2");
  expect(globalThis.document.activeElement).toBe(c2);
  expect([c2.selectionStart, c2.selectionEnd]).toEqual([0, 9]);
  taper(c2, "Fait");
  expect(dernier(surChangement).columns).toEqual([{ id: "col1", name: "Colonne 1" }, { id: "col2", name: "Fait" }]);
  expect(bouton(k, "Supprimer la colonne Fait")).toBeTruthy();
  champ(k, "Nom de la colonne 1").focus();
  c2.focus();
  taper(c2, "");
  champ(k, "Nom de la colonne 1").focus();
  expect(c2.value).toBe("Fait");
  expect(dernier(surChangement).columns[1].name).toBe("Fait");
});

test("REQ295_AC11_champ_de_nom_vide_sans_changement_ni_etiquette_et_nom_repris_a_la_sortie", () => {
  const { k, surChangement } = monter({ ...SANS, columns: [COLS[0], { id: "col2", name: "" }] }, "edition");
  const [c1, c2] = [champ(k, "Nom de la colonne 1"), champ(k, "Nom de la colonne 2")];
  c1.focus();
  taper(c1, "");
  expect(surChangement).not.toHaveBeenCalled();
  expect(bouton(k, "Supprimer la colonne À faire")).toBeTruthy();
  c2.focus();
  expect(c1.value).toBe("À faire");
  expect(surChangement).not.toHaveBeenCalled();
  // Sans nom à l'entrée : le champ reprend le dernier nom écrit, rien n'est réécrit.
  taper(c2, "X");
  taper(c2, "");
  c1.focus();
  expect(c2.value).toBe("X");
  expect(surChangement).toHaveBeenCalledTimes(1);
});

test("REQ212_AC3_premiere_swimlane_prend_toutes_les_cartes_la_suivante_est_vide", () => {
  const { k, surChangement } = monter(SANS, "edition");
  bouton(k, "Ajouter une swimlane").click();
  expect(dernier(surChangement).cards.map((c) => c.lane)).toEqual(["lane1", "lane1"]);
  expect(champ(k, "Nom de la swimlane 1").value).toBe("Swimlane 1");
  expect(globalThis.document.activeElement).toBe(champ(k, "Nom de la swimlane 1"));
  expect([...k.querySelectorAll('[role="group"]')].map((g) => titres(g, ".ya-kanban-carte-nom").length)).toEqual([1, 1]);
  bouton(k, "Ajouter une swimlane").click();
  expect(champ(k, "Nom de la swimlane 2").value).toBe("Swimlane 2");
  expect([...k.querySelectorAll('[role="group"]')].map((g) => titres(g, ".ya-kanban-carte-nom").length)).toEqual([1, 1, 0, 0]);
});

test("REQ212_AC4_suppression_colonne_avec_cartes_demande_confirmation_et_vide_sans_question", async () => {
  const { k, surChangement, surSupprimer } = monter(SANS, "edition", { surSupprimer: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true) });
  bouton(k, "Supprimer la colonne Fait").click();
  await vi.waitFor(() => expect(surSupprimer).toHaveBeenCalledWith({ sorte: "colonne", id: "col2", nom: "Fait", cartes: 1 }));
  await Promise.resolve();
  expect(surChangement).not.toHaveBeenCalled();
  expect(globalThis.document.activeElement).toBe(bouton(k, "Supprimer la colonne Fait"));
  bouton(k, "Supprimer la colonne Fait").click();
  await vi.waitFor(() => expect(surChangement).toHaveBeenCalled());
  expect(dernier(surChangement).columns.map((c) => c.id)).toEqual(["col1"]);
  expect(dernier(surChangement).cards.map((c) => c.id)).toEqual(["card1"]);
  const vide = monter({ ...VIDE, columns: COLS }, "edition");
  vide.k.querySelector('[aria-label="Supprimer la colonne À faire"]').click();
  await vi.waitFor(() => expect(vide.surChangement).toHaveBeenCalled());
  expect(vide.surSupprimer).not.toHaveBeenCalled();
});

test("REQ212_AC5_suppression_swimlane_avec_cartes_confirmee_la_derniere_sans_question", async () => {
  const { k, surChangement, surSupprimer } = monter(LANES, "edition");
  bouton(k, "Supprimer la swimlane Équipe B").click();
  await vi.waitFor(() => expect(surChangement).toHaveBeenCalled());
  expect(surSupprimer).toHaveBeenCalledWith({ sorte: "swimlane", id: "lane2", nom: "Équipe B", cartes: 1 });
  expect(dernier(surChangement).cards.map((c) => c.id)).toEqual(["card1"]);
  surChangement.mockClear();
  surSupprimer.mockClear();
  bouton(k, "Supprimer la swimlane Équipe A").click();
  await vi.waitFor(() => expect(surChangement).toHaveBeenCalled());
  expect(surSupprimer).not.toHaveBeenCalled();
  expect(dernier(surChangement).lanes).toEqual([]);
  expect(dernier(surChangement).cards.map((c) => [c.id, c.lane])).toEqual([["card1", undefined]]);
  expect(k.querySelector(".ya-kanban-bande")).toBeNull();
});

test("REQ212_AC6_edition_cartes_inertes_sans_ajout_de_carte_utilisation_sans_champ_ni_suppression", () => {
  const { k } = monter(LANES, "edition");
  expect(bouton(k, "Ajouter une carte")).toBeUndefined();
  expect(k.querySelector('[aria-label^="Ajouter une carte"]')).toBeNull();
  const surCarte = vi.fn();
  const e = monter(LANES, "edition", { surCarte });
  const carte = e.k.querySelector(".ya-kanban-carte");
  carte.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  carte.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(surCarte).not.toHaveBeenCalled();
  expect(carte.draggable).toBe(false);
  const u = monter(LANES, "utilisation").k;
  expect(u.querySelector("input")).toBeNull();
  expect(bouton(u, "Ajouter une colonne")).toBeUndefined();
  expect(bouton(u, "Ajouter une swimlane")).toBeUndefined();
  expect(u.querySelector('[aria-label^="Supprimer"]')).toBeNull();
  expect(monter(VIDE, "utilisation").k.querySelector('[role="status"]').textContent).toBe("Aucune colonne. Passez en mode Édition pour en créer.");
});

test("REQ212_AC7_noms_des_champs_boutons_et_focus_apres_suppression", async () => {
  const { k } = monter({ ...LANES, cards: [] }, "edition");
  expect([...k.querySelectorAll("input")].map((i) => i.labels[0].textContent)).toEqual(["Numérotation des cartes", "Nom de la colonne 1", "Nom de la colonne 2", "Nom de la swimlane 1", "Nom de la swimlane 2"]);
  for (const nom of ["Supprimer la colonne À faire", "Supprimer la colonne Fait", "Supprimer la swimlane Équipe A"]) expect(bouton(k, nom)).toBeTruthy();
  bouton(k, "Supprimer la colonne Fait").click();
  await vi.waitFor(() => expect(globalThis.document.activeElement).toBe(bouton(k, "Supprimer la colonne À faire")));
  bouton(k, "Supprimer la colonne À faire").click();
  await vi.waitFor(() => expect(globalThis.document.activeElement).toBe(bouton(k, "Ajouter une colonne")));
  bouton(k, "Supprimer la swimlane Équipe A").click();
  await vi.waitFor(() => expect(globalThis.document.activeElement).toBe(bouton(k, "Ajouter une swimlane")));
});

test("REQ212_AC8_aide_cartes_inertes_et_ordre_de_tab_de_l_edition", () => {
  const { k } = monter(LANES, "edition");
  expect(k.querySelector(".ya-kanban-aide").textContent).toBe("Mode Édition : créez et nommez les colonnes et les swimlanes. Les cartes se gèrent en mode Utilisation.");
  for (const c of k.querySelectorAll(".ya-kanban-carte")) {
    expect(c.getAttribute("tabindex")).toBe("-1");
    expect(c.getAttribute("aria-disabled")).toBe("true");
  }
  expect(tabbables(k)).toEqual([
    "Numérotation des cartes", "Nom de la colonne 1", "Supprimer la colonne À faire", "Nom de la colonne 2", "Supprimer la colonne Fait", "Ajouter une colonne",
    "Nom de la swimlane 1", "Supprimer la swimlane Équipe A", "Nom de la swimlane 2", "Supprimer la swimlane Équipe B", "Ajouter une swimlane",
  ]);
  const u = monter(LANES, "utilisation").k;
  expect(u.querySelector(".ya-kanban-aide")).toBeNull();
  expect(u.querySelector("input")).toBeNull();
});

test("couleur de carte dite en mots, et lecture d'un fichier réel", () => {
  const { k } = monter(lireJkbn('{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","name":"x","color":"red"}]}'), "utilisation");
  const b = k.querySelector(".ya-kanban-carte");
  expect(globalThis.document.getElementById(b.getAttribute("aria-describedby").split(" ")[0]).textContent).toBe("Couleur : Rouge");
  expect(b.dataset.couleur).toBe("red");
});

// --- REQ-213 : cartes en Utilisation ---
const TROIS = { ...SANS, cards: ["A", "B", "C"].map((n, i) => ({ id: `k${i + 1}`, column: "col1", name: n, description: "", color: "none" })) };
const touche = (e, key, opts = {}) => e.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
const carteDe = (k, nom) => [...k.querySelectorAll(".ya-kanban-carte")].find((b) => b.textContent === nom);
const noms = (k, groupe) => titres(k.querySelectorAll('[role="group"]')[groupe], ".ya-kanban-carte-nom");
const status = (k) => [...k.querySelectorAll('[role="status"]')].at(-1);
const evenement = (type, props = {}) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), props);
// Cartes de 20 px de haut, à 26 px les unes des autres : milieux à 10, 36, 62…
function maquetter(g) {
  [...g.querySelectorAll("ul > li:not(.ya-kanban-insertion)")].forEach((li, i) => {
    li.getBoundingClientRect = () => ({ top: i * 26, bottom: i * 26 + 20, height: 20 });
  });
  g.querySelector("ul").getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 });
}

test("REQ213_AC5_AC9_glisser_case_visee_marque_atténuée_et_dépôt_avant_Relire", async () => {
  const { k, surChangement } = monter(SANS, "utilisation");
  const [g1, g2] = k.querySelectorAll('[role="group"]');
  maquetter(g2);
  const doc = carteDe(k, "Écrire la doc");
  expect(doc.draggable).toBe(true);
  doc.dispatchEvent(evenement("dragstart", { dataTransfer: { setData: vi.fn(), effectAllowed: "" } }));
  await vi.waitFor(() => expect(doc.classList.contains("ya-kanban-glissee")).toBe(true));
  const survol = evenement("dragover", { clientY: 5 });
  g2.dispatchEvent(survol);
  expect(survol.defaultPrevented).toBe(true);
  expect(g2.classList.contains("ya-kanban-case-visee")).toBe(true);
  const marque = g2.querySelector(".ya-kanban-insertion");
  expect(marque.getAttribute("aria-hidden")).toBe("true");
  expect(marque.nextElementSibling.textContent).toBe("Relire");
  expect(g1.querySelector(".ya-kanban-insertion")).toBeNull();
  g2.dispatchEvent(evenement("dragover", { clientY: 60 }));
  expect(g2.querySelector("ul").lastElementChild).toBe(marque);
  g2.dispatchEvent(evenement("dragover", { clientY: 5 }));
  g2.dispatchEvent(evenement("drop", { clientY: 5 }));
  expect(dernier(surChangement).cards.map((c) => [c.id, c.column])).toEqual([["card1", "col2"], ["card2", "col2"]]);
  expect(k.querySelector(".ya-kanban-insertion, .ya-kanban-case-visee")).toBeNull();
  expect(noms(k, 1)).toEqual(["Écrire la doc", "Relire"]);
});

test("REQ213_AC5_lâcher_sous_Relire_dans_une_swimlane_et_lâchers_sans_effet", () => {
  const { k, surChangement } = monter(LANES, "utilisation");
  const groupes = k.querySelectorAll('[role="group"]');
  const b = carteDe(k, "Écrire la doc");
  maquetter(groupes[3]);
  b.dispatchEvent(evenement("dragstart"));
  groupes[3].dispatchEvent(evenement("drop", { clientY: 90 }));
  expect(dernier(surChangement).cards.map((c) => [c.id, c.column, c.lane])).toEqual([["card2", "col2", "lane2"], ["card1", "col2", "lane2"]]);
  // Sur sa place : rien. Hors d'une case, ou sans glisser : rien.
  const m = monter(LANES, "utilisation");
  const [a0] = m.k.querySelectorAll('[role="group"]');
  maquetter(a0);
  carteDe(m.k, "Écrire la doc").dispatchEvent(evenement("dragstart"));
  a0.dispatchEvent(evenement("dragover", { clientY: 5 }));
  a0.dispatchEvent(evenement("drop", { clientY: 5 }));
  carteDe(m.k, "Écrire la doc").dispatchEvent(evenement("dragstart"));
  carteDe(m.k, "Écrire la doc").dispatchEvent(evenement("dragend"));
  m.k.querySelectorAll('[role="group"]')[1].dispatchEvent(evenement("drop", { clientY: 5 }));
  m.k.querySelector(".ya-kanban-grille").dispatchEvent(evenement("drop"));
  expect(m.surChangement).not.toHaveBeenCalled();
  expect(m.k.querySelector(".ya-kanban-insertion, .ya-kanban-glissee")).toBeNull();
});

test("REQ213_AC6_AC9_Maj_flèches_dans_la_case_bords_focus_et_annonce", () => {
  const { k, surChangement } = monter(TROIS, "utilisation");
  touche(carteDe(k, "C"), "ArrowUp", { shiftKey: true });
  expect(noms(k, 0)).toEqual(["A", "C", "B"]);
  expect(document.activeElement).toBe(carteDe(k, "C"));
  expect(status(k).textContent).toBe("C : À faire, place 2 sur 3.");
  touche(carteDe(k, "C"), "ArrowDown", { shiftKey: true });
  expect(noms(k, 0)).toEqual(["A", "B", "C"]);
  touche(carteDe(k, "C"), "ArrowRight", { shiftKey: true });
  expect(noms(k, 1)).toEqual(["C"]);
  expect(status(k).textContent).toBe("C : Fait, place 1 sur 1.");
  const appels = surChangement.mock.calls.length;
  touche(carteDe(k, "C"), "ArrowRight", { shiftKey: true });
  touche(carteDe(k, "C"), "ArrowDown", { shiftKey: true });
  touche(carteDe(k, "A"), "ArrowUp", { shiftKey: true });
  touche(carteDe(k, "A"), "ArrowLeft", { shiftKey: true });
  expect(surChangement).toHaveBeenCalledTimes(appels);
  expect(status(k).textContent).toBe("C : Fait, place 1 sur 1.");
  touche(carteDe(k, "A"), "ArrowDown");
  expect(surChangement).toHaveBeenCalledTimes(appels);
});

test("REQ213_AC6_AC9_Maj_Bas_et_Haut_changent_de_swimlane_Maj_Droite_annonce_la_swimlane", () => {
  const cartes = ["A", "B"].map((n, i) => ({ id: `k${i + 1}`, column: "col1", lane: "lane1", name: n, description: "", color: "none" }));
  const doc = { ...LANES, cards: [...cartes, { id: "k3", column: "col1", lane: "lane2", name: "D", description: "", color: "none" }] };
  const { k } = monter(doc, "utilisation");
  touche(carteDe(k, "B"), "ArrowDown", { shiftKey: true });
  expect(noms(k, 0)).toEqual(["A"]);
  expect(noms(k, 2)).toEqual(["B", "D"]);
  expect(status(k).textContent).toBe("B : À faire, Équipe B, place 1 sur 2.");
  expect(document.activeElement).toBe(carteDe(k, "B"));
  touche(carteDe(k, "B"), "ArrowUp", { shiftKey: true });
  expect(noms(k, 0)).toEqual(["A", "B"]);
  expect(status(k).textContent).toBe("B : À faire, Équipe A, place 2 sur 2.");
  touche(carteDe(k, "A"), "ArrowUp", { shiftKey: true });
  touche(carteDe(k, "D"), "ArrowDown", { shiftKey: true });
  expect(noms(k, 0)).toEqual(["A", "B"]);
  const m = monter(LANES, "utilisation");
  touche(carteDe(m.k, "Écrire la doc"), "ArrowRight", { shiftKey: true });
  expect(status(m.k).textContent).toBe("Écrire la doc : Fait, Équipe A, place 1 sur 1.");
  expect(dernier(m.surChangement).cards.find((c) => c.id === "card1")).toMatchObject({ id: "card1", column: "col2", lane: "lane1" });
});

test("REQ213_AC7_AC9_Tab_noms_descriptions_et_ajouter_une_carte", () => {
  const surCarte = vi.fn();
  const doc = { ...LANES, cards: [...LANES.cards, { id: "card3", column: "col1", lane: "lane1", name: "Autre", description: "", color: "none" }] };
  const { k } = monter(doc, "utilisation", { surCarte });
  expect(tabbables(k)).toEqual([
    "Écrire la doc", "Autre", "Ajouter une carte dans À faire, Équipe A", "Ajouter une carte dans Fait, Équipe A",
    "Ajouter une carte dans À faire, Équipe B", "Relire", "Ajouter une carte dans Fait, Équipe B",
  ]);
  const lire = (b) => b.getAttribute("aria-describedby").split(" ").map((id) => document.getElementById(id).textContent);
  expect(lire(carteDe(k, "Écrire la doc"))).toEqual(["Couleur : Bleu", "Entrée : modifier la carte. Maj et flèches : la déplacer."]);
  expect(lire(carteDe(k, "Relire"))).toEqual(["Entrée : modifier la carte. Maj et flèches : la déplacer."]);
  bouton(k, "Ajouter une carte dans Fait, Équipe A").click();
  expect(surCarte).toHaveBeenLastCalledWith({ column: "col2", lane: "lane1" }, "Fait, Équipe A");
  monter(SANS, "utilisation", { surCarte });
  bouton(document.body, "Ajouter une carte dans Fait").click();
  expect(surCarte).toHaveBeenLastCalledWith({ column: "col2", lane: undefined }, "Fait");
});

test("REQ213_AC9_Entrée_Espace_et_double_clic_ouvrent_la_carte_au_bord_rien_de_nouveau", () => {
  const surCarte = vi.fn();
  const { k } = monter(SANS, "utilisation", { surCarte });
  const b = carteDe(k, "Écrire la doc");
  touche(b, "Enter");
  touche(b, " ");
  b.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(surCarte.mock.calls).toEqual([["card1", "À faire"], ["card1", "À faire"], ["card1", "À faire"]]);
  expect(status(k).textContent).toBe("");
  expect(status(k).getAttribute("role")).toBe("status");
});

// REQ-218, REQ-219 : badge d'échéance, complexité, traits entre les colonnes, fonds des swimlanes.
const CARTE_PLEINE = { id: "card1", column: "col1", name: "Écrire la doc", description: "", color: "blue", complexity: "M", due: "2026-03-12" };
const decrit = (b) => b.getAttribute("aria-describedby").split(" ").map((id) => globalThis.document.getElementById(id).textContent);
const TROIS_COLS = [...COLS, { id: "col3", name: "Revue" }];

test("REQ218_AC4_description_accessible_dans_l_ordre_et_badge_sous_le_nom", () => {
  const { k } = monter({ ...SANS, cards: [CARTE_PLEINE, SANS.cards[1]] }, "utilisation");
  const [pleine, relire] = [...k.querySelectorAll(".ya-kanban-carte")];
  expect(decrit(pleine)).toEqual(["Couleur : Bleu", "Complexité : M", "Échéance : 12/03/2026", "Entrée : modifier la carte. Maj et flèches : la déplacer."]);
  expect([...pleine.children].map((e) => e.className)).toEqual(["ya-kanban-carte-nom", "ya-kanban-bas"]);
  expect([...pleine.querySelector(".ya-kanban-bas").children].map((e) => e.className)).toEqual(["ya-kanban-echeance", "ya-kanban-complexite"]);
  expect(pleine.querySelector(".ya-kanban-echeance").textContent).toBe("12/03/2026");
  expect(pleine.querySelector(".ya-kanban-complexite").textContent).toBe("M");
  expect(relire.querySelector(".ya-kanban-echeance, .ya-kanban-complexite")).toBeNull();
  expect(decrit(relire)).toEqual(["Entrée : modifier la carte. Maj et flèches : la déplacer."]);
});

test("REQ218_AC8_css_ligne_du_bas_18px_a_droite_4px_sous_le_nom_8px_entre_les_deux", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  const r = css.match(/\.ya-kanban-bas \{([^}]*)\}/)[1];
  expect(r).toMatch(/display: flex/);
  expect(r).toMatch(/justify-content: flex-end/);
  expect(r).toMatch(/align-items: center/);
  expect(r).toMatch(/gap: 8px/);
  expect(r).toMatch(/height: 18px/);
  expect(r).toMatch(/margin-top: var\(--space-1\)/);
});

test("REQ218_AC8_badge_ecrit_depuis_le_texte_sans_decalage_et_aria_hidden", () => {
  const seule = { id: "card1", column: "col1", name: "Échue", description: "", color: "none", due: "2026-01-01" };
  const sans = { id: "card2", column: "col2", name: "Relire", description: "", color: "none", complexity: "S" };
  // Aucun `Date` ne doit être construit pour écrire le badge : le fuseau ne peut alors décaler aucun jour.
  const VraiDate = globalThis.Date;
  globalThis.Date = Object.assign(function () {
    throw new Error("Date interdit pour le badge");
  }, { now: VraiDate.now });
  let k;
  try {
    ({ k } = monter({ ...SANS, cards: [seule, sans] }, "utilisation"));
  } finally {
    globalThis.Date = VraiDate;
  }
  const [a, b] = [...k.querySelectorAll(".ya-kanban-carte")];
  expect(a.querySelector(".ya-kanban-echeance").textContent).toBe("01/01/2026");
  expect(a.querySelector(".ya-kanban-echeance").getAttribute("aria-hidden")).toBe("true");
  // Badge seul : la ligne du bas ne contient que lui, aria-hidden, et la description reste celle de la carte.
  expect([...a.querySelector(".ya-kanban-bas").children].map((e) => e.className)).toEqual(["ya-kanban-echeance"]);
  expect(a.querySelector(".ya-kanban-bas").getAttribute("aria-hidden")).toBe("true");
  expect(a.querySelector(".ya-kanban-bas").parentElement).toBe(a);
  expect(a.querySelector(".ya-kanban-complexite")).toBeNull();
  expect(decrit(a)[0]).toBe("Échéance : 01/01/2026");
  expect(b.querySelector(".ya-kanban-echeance")).toBeNull();
  expect(b.querySelector(".ya-kanban-complexite").textContent).toBe("S");
  expect(b.querySelector(".ya-kanban-complexite").getAttribute("aria-hidden")).toBe("true");
  expect(a.querySelector(".ya-kanban-carte-nom").textContent).toBe("Échue");
  expect(decrit(b)[0]).toBe("Complexité : S");
});

test("REQ219_AC2_un_trait_entre_chaque_paire_de_colonnes_voisines", () => {
  for (const mode of ["utilisation", "edition"]) {
    for (const lanes of [[], LANES.lanes]) {
      const { k } = monter({ columns: TROIS_COLS, lanes, cards: [] }, mode);
      const traits = [...k.querySelectorAll(".ya-kanban-trait")];
      expect(traits.map((t) => t.style.getPropertyValue("--rang"))).toEqual(["1", "2"]);
      expect(k.querySelector(".ya-kanban-grille").contains(traits[0])).toBe(true);
    }
  }
  expect(monter({ columns: [COLS[0]], lanes: [], cards: [] }, "utilisation").k.querySelector(".ya-kanban-trait")).toBeNull();
  expect(monter(VIDE, "edition").k.querySelector(".ya-kanban-trait")).toBeNull();
});

test("REQ219_AC3_un_fond_par_swimlane_aucun_sans_swimlane", () => {
  const { k } = monter({ columns: TROIS_COLS, lanes: LANES.lanes, cards: [] }, "utilisation");
  const fonds = [...k.querySelectorAll(".ya-kanban-fond")];
  expect(fonds).toHaveLength(2);
  expect(fonds.map((f) => f.style.gridRow)).toEqual(["2 / 4", "4 / 6"]);
  expect(monter({ columns: TROIS_COLS, lanes: [], cards: [] }, "utilisation").k.querySelector(".ya-kanban-fond")).toBeNull();
});

test("REQ219_AC4_traits_et_fonds_absents_de_l_arbre_d_accessibilite", () => {
  const { k } = monter({ columns: TROIS_COLS, lanes: LANES.lanes, cards: [] }, "edition");
  const deco = [...k.querySelectorAll(".ya-kanban-trait, .ya-kanban-fond")];
  expect(deco).toHaveLength(4);
  for (const d of deco) {
    expect(d.getAttribute("aria-hidden")).toBe("true");
    expect(d.children).toHaveLength(0);
    expect(d.textContent).toBe("");
  }
  expect(k.querySelector(".ya-kanban-ajout-swimlane").closest(".ya-kanban-grille")).toBeNull();
});

// --- REQ-220 : noms des colonnes ---
const MINUSCULES = {
  columns: [{ id: "col1", name: "à faire" }, { id: "col2", name: "fait en cours" }, { id: "col3", name: "2026" }, { id: "col4", name: "" }],
  lanes: [{ id: "lane1", name: "Équipe A" }],
  cards: [{ id: "card1", column: "col1", lane: "lane1", name: "Écrire la doc", description: "", color: "none" }],
};

test("REQ220_AC2_titres_en_majuscule_fichier_intact_champ_tel_qu_enregistre", () => {
  const { k, surChangement } = monter(MINUSCULES, "utilisation");
  const h = [...k.querySelectorAll(".ya-kanban-tete")];
  expect(h.map((e) => e.tagName)).toEqual(["H3", "H3", "H3", "H3"]);
  expect(h.map((e) => e.textContent)).toEqual(["À faire", "Fait en cours", "2026", "Sans nom"]);
  expect(h.map((e) => e.getAttribute("title"))).toEqual(["À faire", "Fait en cours", "2026", null]);
  expect(h[3].classList.contains("ya-kanban-sans-nom")).toBe(true);
  expect(titres(k, ".ya-kanban-bande h3")).toEqual(["Équipe A"]);
  // Un déplacement remis en place : le fichier écrit garde les noms d'origine.
  touche(carteDe(k, "Écrire la doc"), "ArrowRight", { shiftKey: true });
  touche(carteDe(k, "Écrire la doc"), "ArrowLeft", { shiftKey: true });
  expect(surChangement).toHaveBeenCalled();
  expect(lireJkbn(ecrireJkbn(dernier(surChangement))).columns.map((c) => c.name)).toEqual(["à faire", "fait en cours", "2026", ""]);
  const e = monter(MINUSCULES, "edition").k;
  expect(champ(e, "Nom de la colonne 1").value).toBe("à faire");
  expect(champ(e, "Nom de la colonne 2").value).toBe("fait en cours");
});

test("REQ220_AC2_champ_suit_la_frappe_en_gardant_le_nom_enregistre", () => {
  const e = monter(MINUSCULES, "edition");
  taper(champ(e.k, "Nom de la colonne 1"), "été");
  expect(dernier(e.surChangement).columns[0].name).toBe("été");
  expect(champ(e.k, "Nom de la colonne 1").value).toBe("été");
});

test("REQ220_AC2_emoji_reste_tel_quel_lettre_accentuee_en_majuscule", () => {
  const doc = { columns: [{ id: "a", name: "🚀 lancement" }, { id: "b", name: "école" }], lanes: [], cards: [] };
  const { k } = monter(doc, "utilisation");
  expect(titres(k, "h3")).toEqual(["🚀 lancement", "École"]);
});

test("REQ220_AC4_noms_accessibles_et_annonce_gardent_le_nom_enregistre", () => {
  const u = monter(MINUSCULES, "utilisation").k;
  const groupes = [...u.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"));
  expect(groupes[0]).toBe("à faire, Équipe A");
  expect(u.querySelector('[aria-label="Ajouter une carte dans à faire, Équipe A"]')).toBeTruthy();
  touche(carteDe(u, "Écrire la doc"), "ArrowRight", { shiftKey: true });
  touche(carteDe(u, "Écrire la doc"), "ArrowLeft", { shiftKey: true });
  expect(status(u).textContent).toBe("Écrire la doc : à faire, Équipe A, place 1 sur 1.");
  const e = monter(MINUSCULES, "edition").k;
  expect(e.querySelector('[aria-label="Supprimer la colonne à faire"]')).toBeTruthy();
});

// REQ-222 : numérotation des cartes.
const NUM = { ...SANS, numbering: "T-{n}", cards: [{ ...SANS.cards[0], number: 1 }, { ...SANS.cards[1], number: 2 }, { id: "card3", column: "col1", name: "Sans numéro", description: "", color: "none" }] };
const AIDE_TEXTE = "Entrée : modifier la carte. Maj et flèches : la déplacer.";
const carteNum = (k, nom) => [...k.querySelectorAll(".ya-kanban-carte")].find((b) => b.querySelector(".ya-kanban-carte-nom").textContent === nom);

test("REQ222_AC7_AC9_identifiant_au_dessus_du_nom_masque_au_lecteur_et_decrit_avant_la_couleur", () => {
  const { k } = monter(NUM, "utilisation");
  const b = carteNum(k, "Écrire la doc");
  const id = b.querySelector(".ya-kanban-identifiant");
  expect(id.textContent).toBe("T-1");
  expect(id.title).toBe("T-1");
  expect(id.getAttribute("aria-hidden")).toBe("true");
  expect(b.firstElementChild).toBe(id);
  expect(id.nextElementSibling.className).toBe("ya-kanban-carte-nom");
  expect(b.getAttribute("aria-label")).toBeNull();
  expect(b.querySelector(".ya-kanban-carte-nom").textContent).toBe("Écrire la doc");
  expect(decrit(b)).toEqual(["Identifiant : T-1", "Couleur : Bleu", AIDE_TEXTE]);
  expect(carteNum(k, "Relire").querySelector(".ya-kanban-identifiant").textContent).toBe("T-2");
  expect(decrit(carteNum(k, "Relire"))).toEqual(["Identifiant : T-2", AIDE_TEXTE]);
});

test("REQ222_AC7_pas_d_identifiant_sans_modele_ni_sans_numero", () => {
  const { k } = monter(NUM, "utilisation");
  expect(carteNum(k, "Sans numéro").querySelector(".ya-kanban-identifiant")).toBeNull();
  expect(decrit(carteNum(k, "Sans numéro"))).toEqual([AIDE_TEXTE]);
  const sans = monter({ ...NUM, numbering: undefined }, "utilisation").k;
  expect(sans.querySelector(".ya-kanban-identifiant")).toBeNull();
});

test("REQ222_AC9_identifiant_entier_en_title_et_visible_en_edition", () => {
  const long = "x".repeat(60);
  const { k } = monter({ ...NUM, numbering: `{n}${long}` }, "edition");
  const id = carteNum(k, "Écrire la doc").querySelector(".ya-kanban-identifiant");
  expect(id.title).toBe(`1${long}`);
  expect(id.textContent).toBe(`1${long}`);
});

test("REQ222_AC7_AC9_champ_numerotation_en_edition_libelle_aide_premier_arret_sans_placeholder", () => {
  const { k } = monter(NUM, "edition");
  const c = champ(k, "Numérotation des cartes");
  expect(c.value).toBe("T-{n}");
  expect(c.hasAttribute("placeholder")).toBe(false);
  expect(globalThis.document.getElementById(c.getAttribute("aria-describedby")).textContent).toBe("{n} est remplacé par le numéro de la carte. Vide : pas de numéro.");
  expect(tabbables(k)[0]).toBe("Numérotation des cartes");
  expect(tabbables(k)[1]).not.toBe("Numérotation des cartes");
  expect(k.querySelector(".ya-kanban-aide").nextElementSibling.contains(c)).toBe(true);
  expect(c.closest(".ya-kanban-numerotation").nextElementSibling.className).toContain("ya-kanban-grille");
  expect(champ(monter(NUM, "utilisation").k, "Numérotation des cartes")).toBeUndefined();
  expect(champ(monter(null, "edition").k, "Numérotation des cartes")).toBeUndefined();
});

test("REQ222_AC7_AC9_chaque_frappe_change_le_kanban_et_un_champ_vide_reste_vide", () => {
  const { k, surChangement } = monter(SANS, "edition");
  const c = champ(k, "Numérotation des cartes");
  expect(c.value).toBe("");
  taper(c, "BUG-");
  expect(dernier(surChangement).numbering).toBe("BUG-");
  taper(c, "BUG-{n}");
  expect(surChangement).toHaveBeenCalledTimes(2);
  expect(k.contains(c)).toBe(true);
  taper(c, "");
  expect(dernier(surChangement).numbering).toBeUndefined();
  c.dispatchEvent(new Event("focusout", { bubbles: true }));
  expect(champ(k, "Numérotation des cartes").value).toBe("");
  expect(k.querySelector(".ya-kanban-identifiant")).toBeNull();
});

test("REQ222_AC7_AC9_la_frappe_met_a_jour_les_identifiants_sans_perdre_le_focus", () => {
  const { k } = monter(NUM, "edition");
  const c = champ(k, "Numérotation des cartes");
  c.focus();
  taper(c, "BUG-");
  const b = carteNum(k, "Écrire la doc");
  const id = b.querySelector(".ya-kanban-identifiant");
  expect(id.textContent).toBe("BUG-1");
  expect(id.title).toBe("BUG-1");
  expect(decrit(b)[0]).toBe("Identifiant : BUG-1");
  expect(globalThis.document.activeElement).toBe(c);
  taper(c, "");
  expect(k.querySelector(".ya-kanban-identifiant")).toBeNull();
  expect(globalThis.document.activeElement).toBe(c);
});
