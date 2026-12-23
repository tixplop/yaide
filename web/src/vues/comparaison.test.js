import { afterEach, expect, test, vi } from "vitest";
import { cadre } from "../ui/cadre.js";
import * as worktree from "../worktree.js";
import { vueComparaison } from "./comparaison.js";
import { vueEditeur } from "./editeur.js";

vi.mock("./claude.js", () => ({ vueClaude: () => ({ corps: document.createElement("div"), focus() {}, ajuster() {}, detruire() {} }) }));
vi.mock("./opencode.js", () => ({ vueOpencode: () => ({ corps: document.createElement("div"), focus() {}, detruire() {} }) }));
vi.mock("./agent.js", () => ({ vueAgent: () => ({ corps: document.createElement("div"), focuser() {}, majListe() {}, relireReglages() {}, detruire() {} }) }));
vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

// jsdom n'a ni mise en page, ni dialogue natif complet : CodeMirror mesure avec ces méthodes.
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
HTMLCanvasElement.prototype.getContext = () => null;
HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};

const attendre = () => new Promise((r) => setTimeout(r, 0));
const json = (corps) => ({ ok: true, status: 200, json: async () => corps });
const COMMIT = { hash: "a41c2e7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", hashCourt: "a41c2e7", nom: "main" };
const AUTRE = { hash: "5e8f1a2bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", hashCourt: "5e8f1a2", nom: undefined };
const DISQUE = "un\nDEUX\ntrois";
const CONTENU = "un\ndeux\ntrois";

let vues = [];
let editeurs = [];
afterEach(() => {
  for (const v of vues) v.detruire();
  for (const e of editeurs) e.detruire();
  vues = [];
  editeurs = [];
  vi.unstubAllGlobals();
  worktree.choisir("");
  worktree.mettreAJour([]);
  document.body.replaceChildren();
});

/**
 * Faux serveur : `fichiers` (liste de comparaison), `contenus` (chemin -> réponse de la route de fichier), écritures notées.
 * Rend `{ fichiers, contenus, ecritures, appels }` modifiables par le test.
 */
function serveur({ fichiers = [{ chemin: "main.rs", lettre: "M" }], contenus = { "main.rs": { disque: DISQUE, commit: CONTENU, binaire: false, trop_gros: false } } } = {}) {
  const s = { fichiers, contenus, ecritures: [], appels: [], historique: { commits: [{ hash: COMMIT.hash, hashCourt: "a41c2e7", branches: ["main"], tags: ["v1"] }, { hash: AUTRE.hash, hashCourt: "5e8f1a2", branches: [], tags: [] }], head: COMMIT.hash, limite: false } };
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const [chemin, requete = ""] = url.split("?");
    const params = new URLSearchParams(requete);
    s.appels.push(url);
    if (chemin === "/api/git/comparaison") return json({ fichiers: s.fichiers });
    if (chemin === "/api/git/comparaison/fichier") return json(s.contenus[params.get("chemin")]);
    if (chemin === "/api/git/historique") return json(s.historique);
    if (chemin === "/api/fichier" && opts.method === "PUT") {
      s.ecritures.push({ chemin: params.get("chemin"), corps: opts.body });
      return json({ version: "2" });
    }
    return { ok: true, status: 204, json: async () => ({}) };
  }));
  return s;
}

async function monter(options = {}) {
  const rappels = { surModification: vi.fn(), surVide: vi.fn(), surEcriture: vi.fn() };
  const v = vueComparaison({ commit: COMMIT, ...rappels, ...options });
  vues.push(v);
  document.body.append(v);
  await attendre();
  await attendre();
  return { v, ...rappels };
}

const lignes = (v) => [...v.querySelectorAll(".ya-cmp-fichiers [role=option]")];
const boutonsReprise = (v) => [...v.querySelectorAll(".cm-merge-revert button")];
const reprendre = (b) => b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
const touche = (cible, key, options = {}) => cible.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
const ctrlS = () => touche(document.body, "s", { ctrlKey: true });
const texteGauche = (v) => v.vue.state.doc.toString();
const boutonDialogue = (nom) => [...document.querySelectorAll("dialog button")].find((b) => b.textContent === nom);

test("REQ276_AC7_aucune_difference_et_fichier_binaire_disent_leur_message", async () => {
  const s = serveur({ fichiers: [] });
  const { v } = await monter();
  expect(v.textContent).toContain("Aucune différence avec ce commit.");
  expect(v.querySelector(".ya-comparaison")).toBeNull();
  expect(s.appels.filter((u) => u.startsWith("/api/git/comparaison?commit=a41c2e7"))).toHaveLength(1);
  vues.pop().detruire();
  document.body.replaceChildren();
  serveur({ fichiers: [{ chemin: "logo.png", lettre: "M" }], contenus: { "logo.png": { disque: null, commit: null, binaire: true, trop_gros: false } } });
  const b = await monter();
  expect(lignes(b.v)).toHaveLength(1);
  expect(b.v.textContent).toContain("Fichier binaire : pas de comparaison.");
  expect(b.v.querySelector(".ya-comparaison")).toBeNull();
});

test("REQ276_AC11_les_tetes_disent_le_disque_et_le_commit_et_un_fichier_absent_a_la_lettre_D_et_le_nom_barre", async () => {
  serveur({
    fichiers: [{ chemin: "src/main.rs", lettre: "M" }, { chemin: "sortie.rs", lettre: "D" }],
    contenus: { "src/main.rs": { disque: DISQUE, commit: CONTENU, binaire: false, trop_gros: false }, "sortie.rs": { disque: null, commit: "use x;\n", binaire: false, trop_gros: false } },
  });
  const { v } = await monter();
  expect([...v.querySelectorAll(".ya-cmp-tete > span")].map((t) => t.textContent).filter(Boolean)).toEqual(["Sur le disque", "Dans main · a41c2e7"]);
  expect(lignes(v).map((l) => l.querySelector(".liste-statut").textContent)).toEqual(["M", "D"]);
  const supprime = lignes(v).find((l) => l.querySelector(".liste-statut").textContent === "D");
  expect(supprime.className).toContain("liste-statut-D");
  lignes(v)[1].click();
  await attendre();
  await attendre();
  expect([...v.querySelectorAll(".ya-cmp-tete > span")].map((t) => t.textContent).filter(Boolean)).toEqual(["Sur le disque · absent", "Dans main · a41c2e7"]);
});

test("REQ276_AC12_liste_un_seul_arret_Haut_et_Bas_gardent_la_comparaison_Entree_montre_le_fichier_droite_non_editable", async () => {
  serveur({
    fichiers: [{ chemin: "a.rs", lettre: "M" }, { chemin: "b.rs", lettre: "M" }],
    contenus: { "a.rs": { disque: "a1", commit: "a0", binaire: false, trop_gros: false }, "b.rs": { disque: "b1", commit: "b0", binaire: false, trop_gros: false } },
  });
  const { v } = await monter();
  expect(v.querySelectorAll(".ya-cmp-fichiers [role=option][tabindex='0']")).toHaveLength(1);
  expect(texteGauche(v)).toBe("a1");
  const premiere = lignes(v)[0];
  premiere.focus();
  touche(premiere, "ArrowDown");
  expect(lignes(v)[1].getAttribute("aria-selected")).toBe("true");
  expect(texteGauche(v)).toBe("a1");
  touche(lignes(v)[1], "Enter");
  await attendre();
  await attendre();
  expect(texteGauche(v)).toBe("b1");
  expect(lignes(v)[1].getAttribute("aria-current")).toBe("true");
  expect(v.querySelector(".cm-merge-b .cm-content").getAttribute("contenteditable")).toBe("false");
  expect(v.querySelector(".cm-merge-b .cm-content").getAttribute("aria-label")).toBe("b.rs dans main");
});

test("REQ276_AC5_report_Ctrl_Z_puis_fermeture_avec_modification_pose_la_question_et_Annuler_garde_tout", async () => {
  serveur();
  const { v, surModification } = await monter();
  expect(boutonsReprise(v)).toHaveLength(1);
  reprendre(boutonsReprise(v)[0]);
  expect(texteGauche(v)).toBe(CONTENU);
  expect(v.modifie()).toBe(true);
  expect(surModification).toHaveBeenLastCalledWith(true);
  v.vue.focus();
  touche(v.querySelector(".cm-merge-a .cm-content"), "z", { ctrlKey: true });
  expect(texteGauche(v)).toBe(DISQUE);
  expect(v.modifie()).toBe(false);
  reprendre(boutonsReprise(v)[0]);
  const issue = v.confirmerFermeture();
  await attendre();
  expect(document.querySelector("dialog h2").textContent).toBe("Sauvegarder main.rs ?");
  boutonDialogue("Annuler").click();
  expect(await issue).toBe("annulé");
  expect(v.modifie()).toBe(true);
  expect(texteGauche(v)).toBe(CONTENU);
});

test("REQ276_AC2_AC14_l_ecriture_du_dernier_fichier_identique_le_retire_de_la_liste_dit_aucune_difference_et_rend_le_focus_a_l_onglet", async () => {
  const s = serveur();
  const { v, surVide } = await monter();
  reprendre(boutonsReprise(v)[0]);
  s.fichiers = [];
  expect(await v.enregistrer()).toBeNull();
  expect(s.ecritures).toEqual([{ chemin: "main.rs", corps: CONTENU }]);
  expect(v.textContent).toContain("Aucune différence avec ce commit.");
  expect(lignes(v)).toHaveLength(0);
  expect(v.querySelector(".ya-comparaison")).toBeNull();
  expect(surVide).toHaveBeenCalledTimes(1);
});

test("REQ276_AC2_une_relecture_silencieuse_lancee_pendant_celle_de_l_ecriture_ne_fait_pas_perdre_le_focus_de_l_onglet", async () => {
  const s = serveur();
  const { v, surVide } = await monter();
  reprendre(boutonsReprise(v)[0]);
  s.fichiers = [];
  const reel = fetch;
  const barrieres = [];
  vi.stubGlobal("fetch", vi.fn((url, opts) => (url.startsWith("/api/git/comparaison?") ? new Promise((ok) => barrieres.push(() => ok(reel(url, opts)))) : reel(url, opts))));
  const ecriture = v.enregistrer();
  await attendre();
  expect(barrieres).toHaveLength(1);
  v.relire();
  expect(barrieres).toHaveLength(2);
  barrieres[0]();
  barrieres[1]();
  expect(await ecriture).toBeNull();
  await attendre();
  expect(v.textContent).toContain("Aucune différence avec ce commit.");
  expect(surVide).toHaveBeenCalledTimes(1);
});

test("REQ276_AC2_une_relecture_de_relais_en_echec_ne_laisse_pas_le_role_apres_ecriture_a_une_relecture_periodique", async () => {
  const s = serveur();
  const { v, surVide } = await monter();
  reprendre(boutonsReprise(v)[0]);
  s.fichiers = [];
  const reel = fetch;
  const barrieres = [];
  vi.stubGlobal("fetch", vi.fn((url, opts) => (url.startsWith("/api/git/comparaison?") ? new Promise((ok) => barrieres.push((echec) => ok(echec ? { ok: false, status: 400, json: async () => ({ cause: "commit", message: "Non." }) } : reel(url, opts)))) : reel(url, opts))));
  const ecriture = v.enregistrer();
  await attendre();
  v.relire();
  barrieres[0]();
  barrieres[1](true);
  await ecriture;
  await attendre();
  expect(surVide).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", reel);
  v.querySelector("[role=option]")?.focus();
  await v.relire();
  await attendre();
  expect(v.textContent).toContain("Aucune différence avec ce commit.");
  expect(surVide).not.toHaveBeenCalled();
});

test("REQ276_AC14_un_fichier_de_plus_de_5_Mo_dit_qu_il_est_trop_gros_et_la_liste_reste", async () => {
  serveur({ contenus: { "main.rs": { disque: null, commit: null, binaire: false, trop_gros: true } } });
  const { v } = await monter();
  expect(v.textContent).toContain("Fichier trop gros pour être comparé.");
  expect(lignes(v)).toHaveLength(1);
  expect(v.querySelector(".ya-comparaison")).toBeNull();
});

test("REQ276_AC14_Git_a_refuse_affiche_l_erreur_avec_sa_raison", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ cause: "commit", message: "Ce commit n'existe pas." }) })));
  const { v } = await monter();
  expect(v.querySelector("[role=alert]").textContent).toContain("Git a refusé.");
  expect(v.textContent).toContain("Ce commit n'existe pas.");
});

test("REQ276_AC5_changer_de_fichier_avec_une_modification_pose_la_question_et_Annuler_garde_le_fichier", async () => {
  serveur({
    fichiers: [{ chemin: "a.rs", lettre: "M" }, { chemin: "b.rs", lettre: "M" }],
    contenus: { "a.rs": { disque: "a1", commit: "a0", binaire: false, trop_gros: false }, "b.rs": { disque: "b1", commit: "b0", binaire: false, trop_gros: false } },
  });
  const { v } = await monter();
  reprendre(boutonsReprise(v)[0]);
  lignes(v)[1].click();
  await attendre();
  expect(document.querySelector("dialog h2").textContent).toBe("Sauvegarder a.rs ?");
  boutonDialogue("Annuler").click();
  await attendre();
  expect(texteGauche(v)).toBe("a0");
  expect(lignes(v)[0].getAttribute("aria-selected")).toBe("true");
  expect(lignes(v)[0].getAttribute("aria-current")).toBe("true");
});

// ---- L'onglet dans l'éditeur ----

function monterEditeur() {
  const surActif = vi.fn();
  const e = vueEditeur({ dire: vi.fn(), surActif });
  editeurs.push(e);
  const c = cadre({ principal: { groupes: e.groupes() } });
  document.body.append(c);
  e.lecture(false);
  return { e, surActif };
}
const ongletsCmp = () => [...document.querySelectorAll("[role=tab]")].filter((t) => t.textContent.includes("Comparer avec"));

test("REQ276_AC5_AC6_AC10_un_seul_onglet_change_de_nom_de_commit_porte_l_icone_et_l_info_bulle_et_le_point_des_modifications", async () => {
  serveur();
  const { e } = monterEditeur();
  e.ouvrir({ chemin: "main.rs", contenu: "x", version: "1" });
  expect(e.comparaisonOuverte()).toBeNull();
  expect(await e.ouvrirComparaison(COMMIT.hash)).toBe(true);
  await attendre();
  await attendre();
  expect(ongletsCmp()).toHaveLength(1);
  const onglet = ongletsCmp()[0];
  expect(onglet.textContent).toContain("Comparer avec main");
  expect(onglet.getAttribute("aria-selected")).toBe("true");
  expect(onglet.querySelector("svg[data-icone=git-compare]")).toBeTruthy();
  expect(onglet.title).toBe("Comparer les fichiers locaux avec main (a41c2e7)");
  expect(e.comparaisonOuverte()).toBe(COMMIT.hash);
  // Le point apparaît avec un report, et part à l'enregistrement.
  reprendre(boutonsReprise(document.body)[0]);
  expect(ongletsCmp()[0].hasAttribute("data-modifie")).toBe(true);
  ctrlS();
  await attendre();
  await attendre();
  expect(ongletsCmp()[0].hasAttribute("data-modifie")).toBe(false);
  // Un autre commit, sans branche ni tag : le même onglet, un autre nom.
  expect(await e.ouvrirComparaison(AUTRE.hash)).toBe(true);
  await attendre();
  expect(ongletsCmp()).toHaveLength(1);
  expect(ongletsCmp()[0].textContent).toContain("Comparer avec 5e8f1a2");
  expect(ongletsCmp()[0].title).toBe("Comparer avec 5e8f1a2");
  expect(e.comparaisonOuverte()).toBe(AUTRE.hash);
  // AC-276-5 : fermer l'onglet avec un report non enregistré pose la question ; « Annuler » le laisse ouvert.
  reprendre(boutonsReprise(document.body)[0]);
  document.querySelector("button[aria-label^='Fermer Comparer avec']").click();
  await attendre();
  expect(document.querySelector("dialog h2").textContent).toBe("Sauvegarder main.rs ?");
  boutonDialogue("Annuler").click();
  await attendre();
  expect(ongletsCmp()).toHaveLength(1);
  expect(e.comparaisonOuverte()).toBe(AUTRE.hash);
  document.querySelector("button[aria-label^='Fermer Comparer avec']").click();
  await attendre();
  boutonDialogue("Abandonner").click();
  await attendre();
  expect(ongletsCmp()).toHaveLength(0);
  expect(e.comparaisonOuverte()).toBeNull();
});

test("REQ297_AC4_une_comparaison_modifiee_non_sauvegardee_est_une_saisie_non_gardee", async () => {
  serveur();
  const { e } = monterEditeur();
  await e.ouvrirComparaison(COMMIT.hash);
  await attendre();
  await attendre();
  expect(e.saisieNonGardee()).toBe(false);
  reprendre(boutonsReprise(document.body)[0]);
  expect(e.saisieNonGardee()).toBe(true);
  touche(document.body, "s", { ctrlKey: true });
  await attendre();
  await attendre();
  expect(e.saisieNonGardee()).toBe(false);
});
