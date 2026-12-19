import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { vueEditeur } from "./editeur.js";
import { groupeConfiance } from "./confiance.js";
import { creerLsp } from "../lsp.js";
import { cadre } from "../ui/cadre.js";
import { zoneToasts } from "../ui/toasts.js";
import { reinitialiser } from "../journal.js";

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
HTMLCanvasElement.prototype.getContext = () => null;
beforeAll(() => {
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
});

/** WebSocket factice : le test joue le serveur de Yaide. */
class FauxSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    sockets.push(this);
  }
  send(m) {
    const msg = JSON.parse(m);
    if (msg.method === "initialize") queueMicrotask(() => this.recevoir({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1 } } }));
  }
  close() {
    this.readyState = 3;
    this.onclose?.({ wasClean: true });
  }
  recevoir(objet) {
    this.onmessage?.({ data: JSON.stringify(objet) });
  }
}
let sockets;
let lsp;
let editeur;
let reponseAccord;
let repondus; // sockets déjà joués par `refuser`

const PROJET = "/home/ana/code/projet";
const TEXTE = `Faites-vous confiance au projet ${PROJET} ? Les aides au code (erreurs, complétion, définitions) passent par un serveur de langage, qui peut exécuter du code du projet. Sans votre accord, vos fichiers restent modifiables, sans ces aides.`;
const attendre = (f) => vi.waitFor(f, { timeout: 2000 });
const questions = () => editeur.questions().flatMap((z) => [...z.querySelectorAll(".ya-confiance")]);
const bouton = (nom) => [...document.querySelectorAll(".ya-confiance button")].find((b) => b.textContent === nom);

beforeEach(() => {
  sockets = [];
  reponseAccord = {};
  reinitialiser();
  document.body.replaceChildren(zoneToasts());
});
afterEach(() => {
  editeur?.detruire();
  editeur = null;
  vi.unstubAllGlobals();
});

function monter() {
  sockets = [];
  repondus = 0;
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => [PROJET], donnerConfiance: vi.fn(async () => reponseAccord) });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "x-version": "1" }), json: async () => ({}), text: async () => "x\n" })));
  editeur = vueEditeur({ dire: vi.fn(), chemin: PROJET, lsp });
  document.body.append(editeur.fil, editeur.barre, ...editeur.questions(), editeur.code);
  editeur.lecture(false);
}
const ouvrir = (chemin) => editeur.ouvrir({ chemin, contenu: "x\n", version: "1" });
/** Les serveurs de Yaide refusent : pas d'accord. */
const refuser = async (nb) => {
  await attendre(() => expect(sockets.length).toBeGreaterThanOrEqual(repondus + nb));
  sockets.slice(repondus, repondus + nb).forEach((s) => s.recevoir({ yaide: "confiance" }));
  repondus += nb;
};

test("REQ290_AC11_texte_exact_boutons_dans_l_ordre_sans_marque_ni_focus", async () => {
  monter();
  ouvrir("src/main.rs");
  await refuser(1);
  await attendre(() => expect(questions()).toHaveLength(1));
  const alerte = questions()[0].querySelector("[role=alert]");
  expect(alerte.textContent).toBe(TEXTE);
  expect([...questions()[0].querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Pas maintenant", "Faire confiance"]);
  expect(alerte.querySelector("button")).toBeNull();
  expect(document.querySelector("[role=tab]").dataset.question).toBeUndefined();
  expect(document.querySelector("[role=tab]").textContent).not.toContain("!");
  expect(questions()[0].contains(document.activeElement)).toBe(false);
  // rien n'empêche de modifier : l'éditeur est là
  expect(editeur.code.querySelector(".cm-content").getAttribute("contenteditable")).toBe("true");
});

test("REQ290_AC8_une_seule_question_pour_trois_onglets_accepter_relie_sans_rechargement", async () => {
  monter();
  ouvrir("src/main.rs");
  ouvrir("src/lib.rs");
  ouvrir("a.ts");
  await attendre(() => expect(sockets).toHaveLength(2)); // un serveur par langage
  sockets.forEach((s) => s.recevoir({ yaide: "confiance" }));
  await attendre(() => expect(questions()).toHaveLength(1));
  expect(editeur.questions().flatMap((z) => [...z.querySelectorAll("[role=alert]")])).toHaveLength(1);
  bouton("Faire confiance").click();
  await attendre(() => expect(questions()).toHaveLength(0));
  await attendre(() => expect(sockets).toHaveLength(4)); // les deux entrées se reconnectent
  sockets.slice(2).forEach((s) => s.recevoir({ yaide: "pret", racine: "file:///home/ana/code/projet" }));
  expect(questions()).toHaveLength(0);
});

test("REQ290_AC9_refus_garde_jusqu_au_rechargement_ni_autre_rs_ni_reconnexion_ni_notes_ni_csv", async () => {
  monter();
  ouvrir("notes.md");
  ouvrir("data.csv");
  await new Promise((r) => setTimeout(r, 30));
  expect(sockets).toHaveLength(0);
  expect(questions()).toHaveLength(0);
  ouvrir("src/main.rs");
  await refuser(1);
  await attendre(() => expect(questions()).toHaveLength(1));
  bouton("Pas maintenant").click();
  await attendre(() => expect(questions()).toHaveLength(0));
  expect(lsp.confiance()).toBe("refusee");
  ouvrir("src/autre.rs");
  await refuser(1); // la connexion de l'autre .rs reçoit le refus du serveur
  expect(sockets).toHaveLength(2);
  lsp.retourConnexion(); // connexion perdue puis retrouvée
  await attendre(() => expect(sockets).toHaveLength(3));
  sockets[2].recevoir({ yaide: "confiance" });
  await new Promise((r) => setTimeout(r, 30));
  expect(questions()).toHaveLength(0);
  // page rechargée : une nouvelle page repose la question
  editeur.detruire();
  document.body.replaceChildren(zoneToasts());
  monter();
  ouvrir("src/main.rs");
  await refuser(1);
  await attendre(() => expect(questions()).toHaveLength(1));
});

test("REQ290_AC12_choix_du_groupe_reste_ou_courant_ou_premier_et_cache_sur_notes_md", async () => {
  const g = (id, convient) => ({ id, convient });
  expect(groupeConfiance([g("g1", true), g("g2", true)], "g2", "g1")).toBe("g1");
  expect(groupeConfiance([g("g1", false), g("g2", true)], "g2", "g1")).toBe("g2");
  expect(groupeConfiance([g("g1", true), g("g2", true), g("g3", false)], "g3", "g2")).toBe("g2");
  expect(groupeConfiance([g("g1", true), g("g2", true), g("g3", false)], "g3", "g3")).toBe("g1");
  expect(groupeConfiance([g("g1", false), g("g2", false)], "g1", "g1")).toBeNull();
  // dans l'éditeur : notes.md actif cache la question, le .rs actif la ramène
  monter();
  ouvrir("src/main.rs");
  await refuser(1);
  await attendre(() => expect(questions()).toHaveLength(1));
  ouvrir("notes.md");
  await attendre(() => expect(questions()).toHaveLength(0));
  document.querySelector("[role=tab]").click();
  await attendre(() => expect(questions()).toHaveLength(1));
});

test("REQ290_AC13_focus_dans_l_editeur_apres_accord_et_apres_refus", async () => {
  for (const nom of ["Faire confiance", "Pas maintenant"]) {
    monter();
    ouvrir("src/main.rs");
    await refuser(1);
    await attendre(() => expect(questions()).toHaveLength(1));
    bouton(nom).focus();
    bouton(nom).click();
    await attendre(() => expect(questions()).toHaveLength(0));
    await attendre(() => expect(document.activeElement).toBe(editeur.code.querySelector(".cm-content")));
    editeur.detruire();
    document.body.replaceChildren(zoneToasts());
  }
});

test("REQ290_AC6_AC14_accord_impossible_erreur_sous_la_question_focus_gardee_puis_reessai_et_coupure", async () => {
  monter();
  ouvrir("src/main.rs");
  await refuser(1);
  await attendre(() => expect(questions()).toHaveLength(1));
  reponseAccord = { cause: "ecriture", message: "droits insuffisants" };
  bouton("Faire confiance").focus();
  bouton("Faire confiance").click();
  // pendant l'envoi : les deux boutons `aria-disabled`, « Faire confiance » aussi `aria-busy`, un second clic ne fait rien
  expect(bouton("Faire confiance").getAttribute("aria-busy")).toBe("true");
  expect(bouton("Pas maintenant").getAttribute("aria-disabled")).toBe("true");
  bouton("Faire confiance").click();
  await attendre(() => expect(questions()[0].querySelectorAll("[role=alert]")).toHaveLength(2));
  const [, erreur] = questions()[0].querySelectorAll("[role=alert]");
  expect(erreur.textContent).toBe("Accord impossible à enregistrer : droits insuffisants. Aucun serveur n'est lancé.");
  expect(lsp.confiance()).toBe("posee");
  expect(document.activeElement).toBe(bouton("Faire confiance"));
  expect(bouton("Faire confiance").hasAttribute("aria-busy")).toBe(false);
  expect(sockets).toHaveLength(1); // aucun serveur relancé
  // coupure : un autre texte à la place
  reponseAccord = { coupure: true };
  bouton("Faire confiance").click();
  await attendre(() => expect(questions()[0].querySelector(".message-erreur .message-texte").textContent).toBe("Connexion perdue. Réessayez au retour."));
  expect(questions()[0].querySelectorAll("[role=alert]")).toHaveLength(2);
  // cause levée : la question et l'erreur partent
  reponseAccord = {};
  bouton("Faire confiance").click();
  await attendre(() => expect(questions()).toHaveLength(0));
  expect(document.querySelector(".message-erreur")).toBeNull();
});

test("REQ290_AC8_serveur_pret_d_une_autre_page_retire_la_question_et_relie_les_autres", async () => {
  monter();
  ouvrir("src/main.rs");
  ouvrir("a.ts");
  await refuser(2);
  await attendre(() => expect(questions()).toHaveLength(1));
  // un serveur répond « pret » (accord donné ailleurs) : la question part, l'autre entrée se relie
  lsp.retourConnexion();
  await attendre(() => expect(sockets).toHaveLength(4));
  sockets[3].recevoir({ yaide: "confiance" }); // l'autre serveur est encore refusé : il se reliera au `pret` du premier
  sockets[2].recevoir({ yaide: "pret", racine: "file:///home/ana/code/projet" });
  await attendre(() => expect(questions()).toHaveLength(0));
  expect(lsp.confiance()).toBe("aucune");
  await attendre(() => expect(sockets).toHaveLength(5));
});

/** L'éditeur dans un cadre : plusieurs groupes. */
function monterCadre() {
  sockets = [];
  repondus = 0;
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => [PROJET], donnerConfiance: vi.fn(async () => ({})) });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "x-version": "1" }), json: async () => ({}), text: async () => "x\n" })));
  let c = null;
  editeur = vueEditeur({ dire: vi.fn(), chemin: PROJET, lsp, surGroupes: (arbre, courant) => c?.definirGroupes(arbre, courant) });
  c = cadre({ principal: { groupes: editeur.groupes() } });
  document.body.append(c);
  editeur.lecture(false);
}
const groupeDe = (el) => [...el.closest(".cadre-groupe").querySelectorAll(".onglet-nom")].map((n) => n.textContent);

test("REQ290_AC12_deux_groupes_une_seule_question_elle_passe_dans_l_autre_a_la_fermeture_de_son_onglet", async () => {
  monterCadre();
  ouvrir("src/main.rs");
  ouvrir("src/lib.rs");
  editeur.deplacer("src/lib.rs", "g1", "droite");
  await refuser(1);
  await attendre(() => expect(document.querySelectorAll(".ya-confiance")).toHaveLength(1));
  const montre = groupeDe(document.querySelector(".ya-confiance"))[0];
  const autre = montre === "main.rs" ? "lib.rs" : "main.rs";
  document.querySelector(`[aria-label="Fermer ${montre}"]`).click();
  await attendre(() => expect(groupeDe(document.querySelector(".ya-confiance"))).toEqual([autre]));
  expect(document.querySelectorAll(".ya-confiance")).toHaveLength(1);
});

test("REQ290_AC12_ordre_de_lecture_un_groupe_a_gauche_passe_avant_ceux_creees_plus_tot", async () => {
  monterCadre();
  ouvrir("notes.md");
  ouvrir("src/main.rs");
  ouvrir("src/lib.rs");
  editeur.deplacer("src/main.rs", "g1", "droite"); // g2, à droite
  editeur.deplacer("src/lib.rs", "g1", "gauche"); // g3, à gauche : premier dans l'ordre de lecture
  [...document.querySelectorAll("[role=tab]")].find((t) => t.querySelector(".onglet-nom").textContent === "notes.md").click(); // groupe courant : notes.md, sans serveur
  await refuser(1);
  await attendre(() => expect(document.querySelectorAll(".ya-confiance")).toHaveLength(1));
  expect(groupeDe(document.querySelector(".ya-confiance"))).toEqual(["lib.rs"]);
});
