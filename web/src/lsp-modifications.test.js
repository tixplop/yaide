import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { zoneCode } from "./ui/zone-code.js";
import { zoneToasts } from "./ui/toasts.js";
import { reinitialiser } from "./journal.js";
import { lireFichier, ecrireFichier } from "./api.js";
import { creerLsp } from "./lsp.js";
import { lireEdition } from "./lsp-modifications.js";

vi.mock("./api.js", async (original) => ({ ...(await original()), lireFichier: vi.fn(), ecrireFichier: vi.fn() }));

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

/** WebSocket factice : le test joue le serveur de Yaide et le serveur de langage. */
class FauxSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.envoyes = [];
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") queueMicrotask(() => this.recevoir({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1 } } }));
  }
  close() {
    this.readyState = 3;
  }
  recevoir(objet) {
    this.onmessage?.({ data: JSON.stringify(objet) });
  }
  methodes() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => m.method);
  }
  reponses() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => !m.method);
  }
}
let sockets;
let zone;
let zones;
let lsp;

beforeEach(() => {
  sockets = [];
  zones = [];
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

/** Un onglet `src/main.rs` relié, serveur prêt. */
async function ouvrir(contenu = "fn main() {}\n") {
  const z = zoneCode({ contenu, nom: "main.rs", langage: "rust" });
  document.body.append(z);
  zones.push(z);
  lsp.ouvrir({ chemin: "src/main.rs", zone: z });
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.readyState = 1;
  s.recevoir({ yaide: "pret", racine: "file:///projet", serveur: "rust-analyzer" });
  await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  return { z, s };
}
const demande = (s, edit, id = "e1") => s.recevoir({ jsonrpc: "2.0", id, method: "workspace/applyEdit", params: { edit } });
const reponse = async (s, id = "e1") => {
  await attendre(() => expect(s.reponses().find((r) => r.id === id)).toBeTruthy());
  return s.reponses().find((r) => r.id === id).result;
};

test("REQ230_AC5_changes_et_documentChanges_donnent_la_meme_liste_et_le_meme_fichier_ecrit", async () => {
  const mods = [{ range: plage(0, 3, 7), newText: "aider" }];
  const parChanges = { changes: { [URI("src/outils.rs")]: mods } };
  const parDocument = { documentChanges: [{ textDocument: { uri: URI("src/outils.rs"), version: null }, edits: mods }] };
  expect(lireEdition(parDocument)).toEqual(lireEdition(parChanges));
  expect(lireEdition(parChanges)).toEqual([{ uri: URI("src/outils.rs"), chemin: "/projet/src/outils.rs", modifications: mods }]);

  const { s } = await ouvrir();
  lireFichier.mockResolvedValue({ contenu: "fn aide() {}\n", version: "1" });
  demande(s, parChanges, "a");
  expect(await reponse(s, "a")).toEqual({ applied: true });
  demande(s, parDocument, "b");
  expect(await reponse(s, "b")).toEqual({ applied: true });
  expect(ecrireFichier.mock.calls).toEqual([
    ["src/outils.rs", "fn aider() {}\n", "1"],
    ["src/outils.rs", "fn aider() {}\n", "1"],
  ]);
});

test("REQ231_AC2_apply_edit_sur_onglet_ouvert_sans_enregistrer_et_fichier_ferme_sur_le_disque_applied_true", async () => {
  const { z, s } = await ouvrir();
  lireFichier.mockResolvedValue({ contenu: "a\nfn aide() {}\nb\n", version: "7" });
  demande(s, {
    changes: {
      [URI("src/main.rs")]: [{ range: plage(0, 3, 7), newText: "aider" }],
      [URI("src/outils.rs")]: [{ range: plage(1, 3, 7), newText: "aider" }, { range: plage(2, 0, 1), newText: "c" }],
    },
  });
  expect(await reponse(s)).toEqual({ applied: true });
  expect(z.vue.state.doc.toString()).toBe("fn aider() {}\n");
  expect(ecrireFichier).toHaveBeenCalledTimes(1);
  expect(ecrireFichier).toHaveBeenCalledWith("src/outils.rs", "a\nfn aider() {}\nc\n", "7");
});

test("REQ230_AC4_modification_non_envoyee_avant_le_symbole_la_modification_tombe_sur_le_symbole", async () => {
  const { z, s } = await ouvrir();
  // Le texte affiché a changé depuis la version connue du serveur : ses positions portent sur l'ancien texte.
  z.vue.dispatch({ changes: { from: 0, insert: "// ajout\n" } });
  demande(s, { changes: { [URI("src/main.rs")]: [{ range: plage(0, 3, 7), newText: "principal" }] } });
  expect(await reponse(s)).toEqual({ applied: true });
  expect(z.vue.state.doc.toString()).toBe("// ajout\nfn principal() {}\n");
});

test("REQ231_AC5_REQ230_AC6_fichier_hors_du_projet_rien_applique_applied_false_et_toast", async () => {
  const { z, s } = await ouvrir();
  demande(s, {
    changes: {
      [URI("src/main.rs")]: [{ range: plage(0, 3, 7), newText: "x" }],
      "file:///usr/lib/rust/lib.rs": [{ range: plage(0, 0, 1), newText: "y" }],
    },
  });
  expect(await reponse(s)).toEqual({ applied: false });
  expect(z.vue.state.doc.toString()).toBe("fn main() {}\n");
  expect(lireFichier).not.toHaveBeenCalled();
  expect(ecrireFichier).not.toHaveBeenCalled();
  const toast = zone.querySelector(".ya-toast");
  await attendre(() => expect(toast.querySelector(".message-texte").textContent).toBe("Renommage impossible : /usr/lib/rust/lib.rs est hors du projet et de ses worktrees."));
  expect(toast.getAttribute("role") ?? toast.querySelector("[role]").getAttribute("role")).toBe("alert");
});

test("REQ230_AC5_operation_sur_les_fichiers_refusee_en_entier", async () => {
  expect(() => lireEdition({ documentChanges: [{ textDocument: { uri: URI("a.rs") }, edits: [] }, { kind: "create", uri: URI("b.rs") }] })).toThrow(/créer, renommer ou supprimer/);
  const { z, s } = await ouvrir();
  demande(s, { documentChanges: [{ textDocument: { uri: URI("src/main.rs") }, edits: [{ range: plage(0, 0, 2), newText: "pub fn" }] }, { kind: "delete", uri: URI("src/x.rs") }] });
  expect(await reponse(s)).toEqual({ applied: false });
  expect(z.vue.state.doc.toString()).toBe("fn main() {}\n");
});

test("REQ230_AC2_capacites_du_client_sans_resourceOperations", async () => {
  const { s } = await ouvrir();
  const { capabilities } = s.methodes().find((m) => m.method === "initialize").params;
  expect(capabilities.workspace.applyEdit).toBe(true);
  expect(capabilities.workspace.workspaceEdit.documentChanges).toBe(true);
  expect(capabilities.workspace.workspaceEdit.resourceOperations).toBeUndefined();
  expect(capabilities.textDocument.codeAction.resolveSupport.properties).toContain("edit");
  expect(capabilities.textDocument.codeAction.codeActionLiteralSupport).toBeTruthy();
  expect(capabilities.textDocument.rangeFormatting).toBeDefined();
});

test("REQ230_AC6_coupure_pendant_l_ecriture_toast_connexion_perdue_applied_false", async () => {
  const { s } = await ouvrir();
  lireFichier.mockResolvedValue({ coupure: true });
  demande(s, { changes: { [URI("src/outils.rs")]: [{ range: plage(0, 0, 1), newText: "x" }] } });
  expect(await reponse(s)).toEqual({ applied: false });
  // Le texte d'un toast est posé à l'image suivante.
  await attendre(() => expect(zone.querySelector(".ya-toast .message-texte").textContent).toBe("Connexion perdue. Réessayez au retour."));
});

test("REQ230_AC2_REQ231_AC2_fichier_ferme_d_un_worktree_ecrit_depuis_le_projet_pas_depuis_le_worktree", async () => {
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["/projet", "/essai"] });
  lsp.definirProjet("/projet");
  const z = zoneCode({ contenu: "fn main() {}\n", nom: "main.rs", langage: "rust" });
  document.body.append(z);
  zones.push(z);
  lsp.ouvrir({ chemin: "/essai/src/main.rs", zone: z });
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.readyState = 1;
  s.recevoir({ yaide: "pret", racine: "file:///essai", serveur: "rust-analyzer" });
  await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  lireFichier.mockResolvedValue({ contenu: "fn aide() {}\n", version: "1" });
  demande(s, { changes: { "file:///essai/src/outils.rs": [{ range: plage(0, 3, 7), newText: "aider" }] } });
  expect(await reponse(s)).toEqual({ applied: true });
  expect(ecrireFichier.mock.calls).toEqual([["../essai/src/outils.rs", "fn aider() {}\n", "1"]]);
});
