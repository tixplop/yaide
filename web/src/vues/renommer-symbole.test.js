import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { undo } from "@codemirror/commands";
import { zoneCode } from "../ui/zone-code.js";
import { zoneToasts } from "../ui/toasts.js";
import { reinitialiser } from "../journal.js";
import { lireFichier, ecrireFichier } from "../api.js";
import { creerLsp } from "../lsp.js";
import { renommerSymbole } from "./renommer-symbole.js";

vi.mock("../api.js", async (original) => ({ ...(await original()), lireFichier: vi.fn(), ecrireFichier: vi.fn() }));

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

/** WebSocket factice : le test joue le serveur de Yaide et le serveur de langage. */
class FauxSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.envoyes = [];
    this.reponses = {}; // méthode → résultat ; `{ erreur }` : refus du serveur
    this.retenues = new Set(); // méthodes dont la réponse attend `repondre`
    this.capacites = capacites;
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") this.repondre(msg.id, { capabilities: { textDocumentSync: 1, ...this.capacites } });
    else if (msg.id !== undefined && msg.method in this.reponses && !this.retenues.has(msg.method)) this.repondre(msg.id, this.reponses[msg.method]);
  }
  close() {
    this.readyState = 3;
  }
  recevoir(objet) {
    this.onmessage?.({ data: JSON.stringify(objet) });
  }
  repondre(id, result) {
    queueMicrotask(() => this.recevoir(result?.erreur ? { jsonrpc: "2.0", id, error: { code: -32803, message: result.erreur } } : { jsonrpc: "2.0", id, result }));
  }
  methodes() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => m.method);
  }
}
let sockets;
let capacites;
let zone;
let zones;
let lsp;

beforeEach(() => {
  sockets = [];
  zones = [];
  capacites = { renameProvider: true };
  reinitialiser();
  document.body.replaceChildren();
  zone = zoneToasts();
  document.body.append(zone);
  lireFichier.mockReset();
  ecrireFichier.mockReset();
  ecrireFichier.mockResolvedValue({ version: "2" });
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["/projet"] });
});
afterEach(() => zones.forEach((z) => z.detruire()));

const attendre = (f) => vi.waitFor(f, { timeout: 2000 });
const URI = (rel) => `file:///projet/${rel}`;
const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });
const DOC = "fn aide() {}\nfn main() { aide(); }\n";
const dansProjet = (c) => c.startsWith("/projet/");
const relatif = (c) => c.replace("/projet/", "");

/** Un onglet `src/main.rs` relié, serveur prêt, curseur sur `aide` de la ligne 2 ; F2 ouvre « Renommer ». */
async function ouvrir(contenu = DOC, chemin = "src/main.rs") {
  const z = zoneCode({ contenu, nom: "main.rs", langage: "rust", surRenommer: (vue) => renommerSymbole({ vue, lsp, dansProjet, relatif }) });
  document.body.append(z);
  zones.push(z);
  lsp.ouvrir({ chemin, zone: z });
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.readyState = 1;
  s.recevoir({ yaide: "pret", racine: "file:///projet", serveur: "rust-analyzer" });
  await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  z.vue.dispatch({ selection: { anchor: contenu.indexOf("aide();") + 1 } });
  z.vue.focus();
  return { z, s };
}
const F2 = (z) => z.vue.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", keyCode: 113, bubbles: true, cancelable: true }));
const dialogues = () => [...document.querySelectorAll("dialog[open]")];
const dlg = () => dialogues()[0];
const nomDe = (d) => document.getElementById(d.getAttribute("aria-labelledby")).textContent;
const bouton = (libelle) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === libelle);
const saisie = () => dlg().querySelector("input");
const entree = () => saisie().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
const echap = () => dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
const taper = (texte) => {
  saisie().value = texte;
  saisie().dispatchEvent(new Event("input", { bubbles: true }));
};
const requetes = (s) => s.methodes().filter((m) => m.method === "textDocument/rename");
const toasts = () => [...zone.querySelectorAll(".ya-toast")];

const EDITION = {
  changes: {
    [URI("src/main.rs")]: [{ range: plage(0, 3, 7), newText: "aider" }, { range: plage(1, 12, 16), newText: "aider" }],
    [URI("src/outils.rs")]: [{ range: plage(1, 3, 7), newText: "aider" }],
  },
};
/** F2, `aider`, Entrée : l'aperçu est ouvert. */
async function jusqueApercu(edition = EDITION, contenu = DOC) {
  const r = await ouvrir(contenu);
  r.s.reponses["textDocument/rename"] = edition;
  F2(r.z);
  taper("aider");
  entree();
  await attendre(() => expect(nomDe(dlg())).toBe("Renommer aide en aider"));
  return r;
}

test("REQ230_AC1_AC8_AC9_F2_ouvre_Renommer_champ_rempli_et_selectionne_Entree_demande_textDocument_rename", async () => {
  const { z, s } = await ouvrir();
  F2(z);
  expect(dialogues()).toHaveLength(1);
  expect(dlg().getAttribute("aria-labelledby")).not.toBeNull();
  expect(nomDe(dlg())).toBe("Renommer");
  const champ = saisie();
  expect(dlg().querySelector("label").textContent).toBe("Nouveau nom");
  expect(champ.value).toBe("aide");
  expect([champ.selectionStart, champ.selectionEnd]).toEqual([0, 4]);
  expect(document.activeElement).toBe(champ);
  expect(document.getElementById(champ.getAttribute("aria-describedby")).textContent).toBe("Les fichiers touchés s'affichent avant tout changement.");
  expect([...dlg().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Renommer"]);

  // Vide, espaces ou nom d'origine : « Renommer » est désactivé et Entrée n'envoie rien.
  for (const v of ["", "   ", "aide"]) {
    taper(v);
    expect(bouton("Renommer").disabled).toBe(true);
    entree();
  }
  expect(requetes(s)).toHaveLength(0);
  taper("aider");
  expect(bouton("Renommer").disabled).toBe(false);

  // Attente : « Recherche… », champ en lecture seule, « Annuler » actif ; Échap ferme, la réponse n'ouvre rien.
  s.retenues.add("textDocument/rename");
  s.reponses["textDocument/rename"] = EDITION;
  entree();
  await attendre(() => expect(requetes(s)).toHaveLength(1));
  expect(requetes(s)[0].params).toMatchObject({ newName: "aider", position: { line: 1, character: 13 }, textDocument: { uri: URI("src/main.rs") } });
  expect(bouton("Recherche…")).toBeTruthy();
  expect(saisie().readOnly).toBe(true);
  expect(bouton("Annuler").disabled).toBe(false);
  entree();
  expect(requetes(s)).toHaveLength(1);
  echap();
  expect(dialogues()).toHaveLength(0);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  s.repondre(requetes(s)[0].id, EDITION);
  await new Promise((r) => setTimeout(r, 30));
  expect(dialogues()).toHaveLength(0);
  expect(z.vue.state.doc.toString()).toBe(DOC);
});

test("REQ230_AC1_AC8_AC10_apercu_nomme_decrit_liste_des_fichiers_focus_sur_Appliquer_rien_ne_change", async () => {
  const { z } = await jusqueApercu();
  expect(dialogues()).toHaveLength(1);
  const d = dlg();
  expect(d.getAttribute("aria-labelledby")).not.toBeNull();
  expect(nomDe(d)).toBe("Renommer aide en aider");
  const decrit = d.getAttribute("aria-describedby").split(" ").map((id) => document.getElementById(id).textContent);
  expect(decrit).toEqual(["3 modifications dans 2 fichiers", "Les fichiers ouverts sont modifiés sans être enregistrés. Les autres sont enregistrés sur le disque."]);
  const fichiers = d.querySelector("ul");
  expect(fichiers.getAttribute("aria-label")).toBe("Fichiers touchés");
  expect(fichiers.hasAttribute("tabindex")).toBe(false);
  expect([...fichiers.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["src/main.rs2 modifications", "src/outils.rs1 modification"]);
  expect([...d.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Appliquer"]);
  expect(document.activeElement).toBe(bouton("Appliquer"));
  expect(z.vue.state.doc.toString()).toBe(DOC);
  expect(ecrireFichier).not.toHaveBeenCalled();
  expect(lireFichier).not.toHaveBeenCalled();
});

test("REQ230_AC2_Appliquer_modifie_l_onglet_sans_l_enregistrer_ecrit_le_fichier_ferme_et_Ctrl_Z_rend_le_texte", async () => {
  const { z } = await jusqueApercu();
  lireFichier.mockResolvedValue({ contenu: "a\nfn aide() {}\n", version: "7" });
  bouton("Appliquer").click();
  await attendre(() => expect(dialogues()).toHaveLength(0));
  expect(z.vue.state.doc.toString()).toBe("fn aider() {}\nfn main() { aider(); }\n");
  expect(ecrireFichier.mock.calls).toEqual([["/projet/src/outils.rs", "a\nfn aider() {}\n", "7"]]);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  undo(z.vue);
  expect(z.vue.state.doc.toString()).toBe(DOC);
});

test("REQ230_AC3_Annuler_et_Echap_sur_l_apercu_ne_changent_rien_et_le_focus_revient_a_l_editeur", async () => {
  const { z } = await jusqueApercu();
  bouton("Annuler").click();
  expect(dialogues()).toHaveLength(0);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  F2(z);
  taper("aider");
  entree();
  await attendre(() => expect(nomDe(dlg())).toBe("Renommer aide en aider"));
  echap();
  expect(dialogues()).toHaveLength(0);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  // Annuler dans « Renommer » aussi.
  F2(z);
  bouton("Annuler").click();
  expect(dialogues()).toHaveLength(0);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  expect(z.vue.state.doc.toString()).toBe(DOC);
  expect(ecrireFichier).not.toHaveBeenCalled();
});

test("REQ230_AC4_AC5_modification_non_envoyee_avant_le_symbole_et_documentChanges_meme_resultat", async () => {
  const mods = (l) => [{ range: plage(l, 3, 7), newText: "aider" }, { range: plage(l + 1, 12, 16), newText: "aider" }];
  const { z, s } = await ouvrir();
  z.vue.dispatch({ changes: { from: 0, insert: "// ajout\n" } });
  s.reponses["textDocument/rename"] = { documentChanges: [{ textDocument: { uri: URI("src/main.rs"), version: null }, edits: mods(1) }] };
  F2(z);
  taper("aider");
  entree();
  await attendre(() => expect(nomDe(dlg())).toBe("Renommer aide en aider"));
  expect(requetes(s)[0].params.position).toEqual({ line: 2, character: 13 });
  expect(dlg().querySelector("ul").textContent).toBe("src/main.rs2 modifications");
  bouton("Appliquer").click();
  await attendre(() => expect(dialogues()).toHaveLength(0));
  expect(z.vue.state.doc.toString()).toBe("// ajout\nfn aider() {}\nfn main() { aider(); }\n");
});

test("REQ230_AC10_une_seule_modification_dans_un_seul_fichier_au_singulier", async () => {
  await jusqueApercu({ changes: { [URI("src/outils.rs")]: [{ range: plage(0, 3, 7), newText: "aider" }] } });
  expect(document.getElementById(dlg().getAttribute("aria-describedby").split(" ")[0]).textContent).toBe("1 modification dans 1 fichier");
});

test("REQ230_AC6_AC11_hors_du_projet_refus_du_serveur_et_reponse_vide_donnent_un_toast_sans_apercu_focus_dans_l_editeur", async () => {
  const { z, s } = await ouvrir();
  const essai = async (reponse) => {
    s.reponses["textDocument/rename"] = reponse;
    const avant = toasts().length;
    F2(z);
    taper("aider");
    entree();
    await attendre(() => expect(toasts().length).toBeGreaterThan(avant));
    expect(dialogues()).toHaveLength(0);
    expect(document.activeElement).toBe(z.vue.contentDOM);
    const t = toasts().at(-1);
    await attendre(() => expect(t.querySelector(".message-texte").textContent).not.toBe(""));
    return { texte: t.querySelector(".message-texte").textContent, role: t.getAttribute("role") ?? t.querySelector("[role]")?.getAttribute("role") };
  };
  expect(await essai({ changes: { [URI("src/main.rs")]: [{ range: plage(0, 3, 7), newText: "x" }], "file:///usr/lib/rust/lib.rs": [{ range: plage(0, 0, 1), newText: "y" }] } })).toEqual({
    texte: "Renommage impossible : /usr/lib/rust/lib.rs est hors du projet et de ses worktrees.",
    role: "alert",
  });
  expect(await essai({ erreur: "cannot rename" })).toEqual({ texte: "Renommage impossible : cannot rename.", role: "alert" });
  expect(await essai(null)).toEqual({ texte: "Aucune modification proposée.", role: "status" });
  expect(z.vue.state.doc.toString()).toBe(DOC);
  expect(ecrireFichier).not.toHaveBeenCalled();
});

test("REQ230_AC7_F2_sans_effet_sans_renameProvider_sans_identifiant_ou_sans_serveur", async () => {
  capacites = {};
  const { z, s } = await ouvrir();
  F2(z);
  expect(dialogues()).toHaveLength(0);
  expect(requetes(s)).toHaveLength(0);

  const surRenommer = vi.fn();
  const nu = zoneCode({ contenu: DOC, nom: "notes.md", surRenommer });
  document.body.append(nu);
  zones.push(nu);
  nu.vue.dispatch({ selection: { anchor: 4 } });
  F2(nu);
  expect(surRenommer).not.toHaveBeenCalled();
  expect(dialogues()).toHaveLength(0);
});

test("REQ230_AC7_sans_identifiant_sous_le_curseur_F2_ne_fait_rien", async () => {
  const { z, s } = await ouvrir("\n\n");
  F2(z);
  expect(dialogues()).toHaveLength(0);
  expect(requetes(s)).toHaveLength(0);
});
