import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { lireJkbn } from "../jkbn.js";
import { kanban } from "./kanban.js";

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
  expect([...k.querySelectorAll("input")].map((i) => i.value)).toEqual(["Colonne 1", "Colonne 2"]);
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
  expect([...k.querySelectorAll("input")].map((i) => i.labels[0].textContent)).toEqual(["Nom de la colonne 1", "Nom de la colonne 2", "Nom de la swimlane 1", "Nom de la swimlane 2"]);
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
    "Nom de la colonne 1", "Supprimer la colonne À faire", "Nom de la colonne 2", "Supprimer la colonne Fait", "Ajouter une colonne",
    "Nom de la swimlane 1", "Supprimer la swimlane Équipe A", "Nom de la swimlane 2", "Supprimer la swimlane Équipe B", "Ajouter une swimlane",
  ]);
  const u = monter(LANES, "utilisation").k;
  expect(u.querySelector(".ya-kanban-aide")).toBeNull();
  expect(u.querySelector("input")).toBeNull();
});

test("couleur de carte dite en mots, et lecture d'un fichier réel", () => {
  const { k } = monter(lireJkbn('{"version":1,"columns":[{"id":"c","name":"A"}],"cards":[{"id":"k","column":"c","name":"x","color":"red"}]}'), "utilisation");
  const b = k.querySelector(".ya-kanban-carte");
  expect(globalThis.document.getElementById(b.getAttribute("aria-describedby")).textContent).toBe("Couleur : Rouge");
  expect(b.dataset.couleur).toBe("red");
});
