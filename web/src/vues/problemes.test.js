import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { vueProblemes } from "./problemes.js";
import { choisir, mettreAJour } from "../worktree.js";

const PROJET = "/home/x/projet";
const diag = (ligne, car, severity, message) => ({ range: { start: { line: ligne, character: car }, end: { line: ligne, character: car + 3 } }, severity, message });
const FOO = "cannot find value `foo` in this scope";
const TYPES = "mismatched types";
const BAR = "unused variable: `bar`";

/** Un faux `lsp.js` : les diagnostics que le test publie, et les abonnés prévenus. */
function fauxLsp(initial = {}) {
  const d = new Map(Object.entries(initial));
  const abonnes = new Set();
  return {
    diagnostics: () => new Map(d),
    abonnerDiagnostics(f) {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    publier(uri, liste) {
      if (liste.length) d.set(uri, liste);
      else d.delete(uri);
      abonnes.forEach((f) => f());
    },
    retirer(prefixe) {
      for (const k of [...d.keys()]) if (k.startsWith(prefixe)) d.delete(k);
      abonnes.forEach((f) => f());
    },
    abonnes,
  };
}
const MAIN = `file://${PROJET}/src/main.rs`;
const OUTILS = `file://${PROJET}/src/outils.rs`;
const ESSAI = "file:///home/x/essai/src/lib.rs";
const DEUX_FICHIERS = () => fauxLsp({ [MAIN]: [diag(10, 28, 1, FOO), diag(2, 8, 1, TYPES)], [OUTILS]: [diag(3, 8, 2, BAR)] });

let vue;
let rappels;
function monter(lsp, options = {}) {
  rappels = { surOuvrir: vi.fn(), surNombre: vi.fn(), focuserRepli: vi.fn() };
  vue = vueProblemes({ lsp, projet: PROJET, ...rappels, ...options });
  document.body.append(vue.corps);
  vue.montrer(true);
  return vue;
}
const options = () => [...vue.corps.querySelectorAll("[role=option]")];
const noms = () => options().map((o) => o.getAttribute("aria-label"));
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  vue?.detruire();
  choisir("");
  mettreAJour([]);
});

test("REQ229_AC1_groupes_par_fichier_erreurs_d_abord_message_ligne_colonne_et_compte_du_rail", () => {
  monter(DEUX_FICHIERS());
  const groupes = [...vue.corps.querySelectorAll(".liste-groupe")];
  expect(groupes.map((g) => g.querySelector(".liste-groupe-nom").textContent)).toEqual(["main.rs", "outils.rs"]);
  expect(groupes.map((g) => g.querySelector(".liste-parent").textContent)).toEqual(["src", "src"]);
  expect(groupes.map((g) => g.querySelector(".ya-badge").textContent)).toEqual(["2", "1"]);
  expect(options().map((o) => o.querySelector(".liste-libelle").textContent)).toEqual([TYPES, FOO, BAR]);
  expect(options().map((o) => o.querySelector(".liste-fin").textContent)).toEqual(["3:9", "11:29", "4:9"]);
  expect(rappels.surNombre).toHaveBeenLastCalledWith(3);
});

test("REQ229_AC1_tri_erreurs_avant_avertissements_puis_ligne_puis_colonne_informations_ecartees", () => {
  monter(fauxLsp({ [MAIN]: [diag(0, 0, 2, "avert ligne 1"), diag(5, 9, 1, "err 6:10"), diag(5, 2, 1, "err 6:3"), diag(1, 0, 3, "information"), diag(2, 0, 4, "indication"), diag(4, 0, 2, "avert ligne 5")] }));
  expect(options().map((o) => o.querySelector(".liste-libelle").textContent)).toEqual(["err 6:3", "err 6:10", "avert ligne 1", "avert ligne 5"]);
  expect(rappels.surNombre).toHaveBeenLastCalledWith(4);
});

test("REQ229_AC1_un_message_de_plusieurs_lignes_est_coupe_et_entier_en_info_bulle", () => {
  monter(fauxLsp({ [MAIN]: [diag(0, 0, 1, "première\nseconde")] }));
  expect(options()[0].querySelector(".liste-libelle").textContent).toBe("première");
  expect(options()[0].title).toBe("première\nseconde");
  expect(noms()).toEqual(["Erreur, ligne 1, colonne 1 : première\nseconde"]);
});

test("REQ229_AC2_clic_et_clavier_ouvrent_le_fichier_a_la_ligne_et_la_colonne", () => {
  monter(DEUX_FICHIERS());
  options()[2].click();
  expect(rappels.surOuvrir).toHaveBeenLastCalledWith({ absolu: `${PROJET}/src/outils.rs`, ligne: 3, colonne: 8 });
  options()[0].focus();
  touche(options()[0], "ArrowDown");
  expect(document.activeElement).toBe(options()[1]);
  touche(options()[1], "ArrowDown");
  touche(options()[2], "ArrowUp");
  expect(document.activeElement).toBe(options()[1]);
  touche(options()[1], "Enter");
  expect(rappels.surOuvrir).toHaveBeenLastCalledWith({ absolu: `${PROJET}/src/main.rs`, ligne: 10, colonne: 28 });
});

test("REQ229_AC3_liste_vide_publiee_le_compte_baisse_puis_plus_rien_aucun_probleme", () => {
  const l = DEUX_FICHIERS();
  monter(l);
  l.publier(MAIN, []);
  expect(options()).toHaveLength(1);
  expect(rappels.surNombre).toHaveBeenLastCalledWith(1);
  l.publier(OUTILS, []);
  expect(options()).toHaveLength(0);
  expect(vue.corps.textContent).toBe("Aucun problème.");
  expect(rappels.surNombre).toHaveBeenLastCalledWith(0);
});

test("REQ229_AC3_AC7_aucun_probleme_en_status_et_le_focus_va_sur_replier_le_panneau", () => {
  const l = fauxLsp();
  monter(l);
  const s = vue.corps.querySelector("[role=status]");
  expect(s.textContent).toBe("Aucun problème.");
  expect(vue.corps.querySelector(".liste")).toBeNull();
  vue.focuser();
  expect(rappels.focuserRepli).toHaveBeenCalledTimes(1);
  // Le dernier problème part pendant que le focus est dans la liste : le focus va sur « Replier le panneau ».
  l.publier(MAIN, [diag(0, 0, 1, FOO)]);
  vue.focuser();
  expect(document.activeElement).toBe(options()[0]);
  l.publier(MAIN, []);
  expect(rappels.focuserRepli).toHaveBeenCalledTimes(2);
});

test("REQ229_AC4_worktree_choisi_ses_problemes_seuls_dans_essai_puis_serveur_arrete_plus_rien", () => {
  const l = fauxLsp({ [MAIN]: [diag(0, 0, 1, FOO)], [ESSAI]: [diag(4, 1, 2, BAR)] });
  mettreAJour([{ chemin: "../essai", nom: "essai", branche: "x", detachee: false }]);
  monter(l);
  // Projet : les problèmes du worktree n'y figurent pas.
  expect(noms()).toEqual([`Erreur, ligne 1, colonne 1 : ${FOO}`]);
  expect(vue.corps.querySelector(".recherche-resume").textContent).toBe("1 erreur");
  choisir("../essai");
  expect(noms()).toEqual([`Avertissement, ligne 5, colonne 2 : ${BAR}`]);
  expect(vue.corps.querySelector(".recherche-resume").textContent).toBe("1 avertissement dans essai");
  expect(vue.corps.querySelector(".liste-groupe-nom").textContent).toBe("lib.rs");
  expect(vue.corps.querySelector(".liste-groupe .liste-parent").textContent).toBe("src");
  expect(rappels.surNombre).toHaveBeenLastCalledWith(1);
  // Le serveur du worktree s'arrête : ses problèmes disparaissent.
  l.retirer("file:///home/x/essai");
  expect(vue.corps.textContent).toBe("Aucun problème.");
  expect(rappels.surNombre).toHaveBeenLastCalledWith(0);
});

test("REQ229_AC6_resume_noms_accessibles_et_icones_de_formes_differentes", () => {
  monter(DEUX_FICHIERS());
  expect(vue.corps.querySelector(".recherche-resume").textContent).toBe("2 erreurs, 1 avertissement");
  expect(noms()).toEqual([`Erreur, ligne 3, colonne 9 : ${TYPES}`, `Erreur, ligne 11, colonne 29 : ${FOO}`, `Avertissement, ligne 4, colonne 9 : ${BAR}`]);
  const formes = options().map((o) => o.querySelector(".liste-icone svg").innerHTML);
  expect(formes[0]).toBe(formes[1]);
  expect(formes[2]).not.toBe(formes[0]);
  expect(options()[0].classList.contains("ya-pb-erreur")).toBe(true);
  expect(options()[2].classList.contains("ya-pb-avertissement")).toBe(true);
});

test("REQ229_AC6_une_partie_a_zero_n_est_pas_ecrite", () => {
  monter(fauxLsp({ [MAIN]: [diag(0, 0, 2, BAR), diag(1, 0, 2, BAR)] }));
  expect(vue.corps.querySelector(".recherche-resume").textContent).toBe("2 avertissements");
});

test("REQ229_AC7_la_ligne_choisie_qui_disparait_laisse_la_suivante_et_le_focus_dans_la_liste", () => {
  const l = fauxLsp({ [MAIN]: [diag(0, 0, 1, "a"), diag(1, 0, 1, "b"), diag(2, 0, 1, "c")] });
  monter(l);
  options()[0].focus();
  touche(options()[0], "ArrowDown");
  l.publier(MAIN, [diag(0, 0, 1, "a"), diag(2, 0, 1, "c")]);
  expect(options().map((o) => o.querySelector(".liste-libelle").textContent)).toEqual(["a", "c"]);
  expect(document.activeElement).toBe(options()[1]);
  expect(options()[1].tabIndex).toBe(0);
  // La dernière ligne choisie qui disparaît : la précédente.
  l.publier(MAIN, [diag(0, 0, 1, "a")]);
  expect(document.activeElement).toBe(options()[0]);
  expect(vue.corps.contains(document.activeElement)).toBe(true);
});

test("REQ229_AC7_une_publication_garde_la_ligne_choisie_quand_elle_reste", () => {
  const l = fauxLsp({ [MAIN]: [diag(0, 0, 1, "a"), diag(1, 0, 1, "b")] });
  monter(l);
  options()[0].focus();
  touche(options()[0], "ArrowDown");
  l.publier(OUTILS, [diag(0, 0, 2, BAR)]);
  expect(options().map((o) => o.querySelector(".liste-libelle").textContent)).toEqual(["a", "b", BAR]);
  expect(document.activeElement).toBe(options()[1]);
});

test("REQ229_AC5_focuser_met_le_focus_sur_la_premiere_option", () => {
  monter(DEUX_FICHIERS());
  vue.focuser();
  expect(document.activeElement).toBe(options()[0]);
});
