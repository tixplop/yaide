import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { undo } from "@codemirror/commands";
import { setDiagnostics } from "@codemirror/lint";
import { zoneCode } from "../ui/zone-code.js";
import { zoneToasts } from "../ui/toasts.js";
import { reinitialiser } from "../journal.js";
import { lireFichier, ecrireFichier } from "../api.js";
import { creerLsp } from "../lsp.js";
import { actionsDeCode, organiserImports } from "./actions-code.js";

vi.mock("../api.js", async (original) => ({ ...(await original()), lireFichier: vi.fn(), ecrireFichier: vi.fn() }));

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
beforeAll(() => {
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
});

/** WebSocket factice : le test joue le serveur de Yaide et le serveur de langage. */
class FauxSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.envoyes = [];
    this.reponses = {}; // méthode → résultat ; `{ erreur }` : refus du serveur
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") this.repondre(msg.id, { capabilities: { textDocumentSync: 1, ...capacites } });
    else if (msg.id !== undefined && msg.method in this.reponses) this.repondre(msg.id, this.reponses[msg.method]);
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
  /** Les réponses du client aux requêtes du serveur. */
  reponsesClient() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => !m.method);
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
  capacites = { codeActionProvider: true };
  reinitialiser();
  document.body.replaceChildren();
  zone = zoneToasts();
  document.body.append(zone);
  lireFichier.mockReset();
  ecrireFichier.mockReset();
  ecrireFichier.mockResolvedValue({ version: "2" });
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["/projet"] });
});
afterEach(() => {
  zones.forEach((z) => z.detruire());
  document.querySelectorAll(".ya-menu").forEach((m) => m.remove());
});

const attendre = (f) => vi.waitFor(f, { timeout: 2000 });
const URI = (rel) => `file:///projet/${rel}`;
const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });
const DOC = "use a;\nfn main() { foo(); }\n";

/** Un onglet `src/main.rs` relié, serveur prêt, curseur sur `foo` ; `relie: false` : jamais relié (`notes.md`, sans serveur de langage). */
async function ouvrir({ contenu = DOC, chemin = "src/main.rs", relie = true } = {}) {
  const z = zoneCode({
    contenu,
    nom: "main.rs",
    langage: "rust",
    surActions: (vue) => actionsDeCode({ vue, lsp }),
    surOrganiser: (vue) => organiserImports({ vue, lsp }),
  });
  document.body.append(z);
  zones.push(z);
  lsp.ouvrir({ chemin, zone: z });
  z.vue.dispatch({ selection: { anchor: contenu.indexOf("foo") + 1 } });
  z.vue.focus();
  if (!relie) return { z, s: null };
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.readyState = 1;
  s.recevoir({ yaide: "pret", racine: "file:///projet", serveur: "rust-analyzer" });
  await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  return { z, s };
}
const touche = (z, init) => z.vue.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const CTRL_POINT = { key: ".", code: "Period", keyCode: 190, ctrlKey: true };
const MAJ_ALT_O = { key: "O", code: "KeyO", keyCode: 79, shiftKey: true, altKey: true };
const requetes = (s, m = "textDocument/codeAction") => s.methodes().filter((x) => x.method === m);
const menu = () => document.querySelector(".ya-menu");
const items = () => [...document.querySelectorAll(".ya-menu [role=menuitem]")];
const noms = () => items().map((i) => i.textContent);
const toasts = () => [...zone.querySelectorAll(".ya-toast")];
const textes = () => toasts().map((t) => t.querySelector(".message-texte").textContent);
const echap = () => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
const entree = () => document.activeElement.click();

const EDIT = { changes: { [URI("src/main.rs")]: [{ range: plage(0, 0, 0), newText: "use foo::foo;\n" }] } };
const IMPORTER = { title: "Importer foo", kind: "quickfix", isPreferred: true, edit: EDIT };
const IGNORER = { title: "Ignorer", kind: "quickfix", edit: { changes: { [URI("src/main.rs")]: [{ range: plage(0, 0, 0), newText: "// ignorer\n" }] } } };

test("REQ231_AC1_AC7_Ctrl_point_demande_les_actions_avec_la_plage_et_le_diagnostic_menu_nomme_Entree_applique_Ctrl_Z_defait", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [IGNORER, IMPORTER]; // la préférée vient en premier malgré l'ordre du serveur
  const pos = DOC.indexOf("foo");
  z.vue.dispatch(setDiagnostics(z.vue.state, [{ from: pos, to: pos + 3, severity: "error", message: "cannot find value `foo` in this scope" }]));
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  const q = requetes(s)[0].params;
  expect(q.textDocument.uri).toBe(URI("src/main.rs"));
  expect(q.range).toEqual(plage(1, 13, 13));
  expect(q.context.diagnostics).toEqual([{ range: plage(1, 12, 15), severity: 1, message: "cannot find value `foo` in this scope" }]);
  expect(menu().getAttribute("role")).toBe("menu");
  expect(menu().getAttribute("aria-label")).toBe("Actions de code");
  expect(noms()).toEqual(["Importer foo", "Ignorer"]);
  expect(document.activeElement).toBe(items()[0]);
  entree();
  await attendre(() => expect(z.vue.state.doc.toString()).toBe("use foo::foo;\n" + DOC));
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(z.vue.contentDOM);
  expect(ecrireFichier).not.toHaveBeenCalled();
  undo(z.vue);
  expect(z.vue.state.doc.toString()).toBe(DOC);
});

test("REQ231_AC7_Echap_ferme_le_menu_sans_rien_changer_et_rend_le_focus_a_l_editeur", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [IMPORTER];
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  echap();
  expect(menu()).toBeNull();
  expect(z.vue.state.doc.toString()).toBe(DOC);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  expect(requetes(s, "workspace/executeCommand")).toHaveLength(0);
});

test("REQ231_AC4_AC9_aucune_action_toast_status_action_desactivee_absente_focus_dans_l_editeur", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [];
  touche(z, CTRL_POINT);
  await attendre(() => expect(textes()).toEqual(["Aucune action disponible."]));
  expect(toasts()[0].getAttribute("role")).toBe("status");
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(z.vue.contentDOM);
  s.reponses["textDocument/codeAction"] = [{ title: "Impossible", disabled: { reason: "non" }, edit: EDIT }, IMPORTER];
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  expect(noms()).toEqual(["Importer foo"]);
});

test("REQ231_AC2_AC5_AC9_action_par_commande_executeCommand_puis_applyEdit_applique_et_repond_applied_true_erreur_du_serveur_en_alerte", async () => {
  const { z, s } = await ouvrir();
  const edition = { changes: { [URI("src/main.rs")]: [{ range: plage(0, 0, 0), newText: "use x;\n" }], [URI("src/outils.rs")]: [{ range: plage(0, 0, 0), newText: "// ok\n" }] } };
  lireFichier.mockResolvedValue({ contenu: "fn o() {}\n", version: "3" });
  s.reponses["textDocument/codeAction"] = [{ title: "Par commande", command: { title: "Par commande", command: "yaide.importer", arguments: [{ a: 1 }] } }];
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  s.reponses["workspace/executeCommand"] = null;
  entree();
  await attendre(() => expect(requetes(s, "workspace/executeCommand")).toHaveLength(1));
  expect(requetes(s, "workspace/executeCommand")[0].params).toEqual({ command: "yaide.importer", arguments: [{ a: 1 }] });
  s.recevoir({ jsonrpc: "2.0", id: "ae1", method: "workspace/applyEdit", params: { edit: edition } });
  await attendre(() => expect(s.reponsesClient().find((r) => r.id === "ae1")).toEqual({ jsonrpc: "2.0", id: "ae1", result: { applied: true } }));
  expect(z.vue.state.doc.toString()).toBe("use x;\n" + DOC);
  expect(ecrireFichier.mock.calls).toEqual([["src/outils.rs", "// ok\nfn o() {}\n", "3"]]);

  // Hors du projet : applied false, rien ne change, toast du renommage.
  s.recevoir({ jsonrpc: "2.0", id: "ae2", method: "workspace/applyEdit", params: { edit: { changes: { "file:///usr/lib/rust/lib.rs": [{ range: plage(0, 0, 0), newText: "x" }] } } } });
  await attendre(() => expect(s.reponsesClient().find((r) => r.id === "ae2")?.result).toEqual({ applied: false }));
  await attendre(() => expect(textes()).toEqual(["Renommage impossible : /usr/lib/rust/lib.rs est hors du projet et de ses worktrees."]));

  // Erreur du serveur à la commande : « Action impossible : <message>. » en alerte, focus dans l'éditeur.
  s.reponses["workspace/executeCommand"] = { erreur: "boom" };
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  entree();
  await attendre(() => expect(textes()).toContain("Action impossible : boom."));
  expect(toasts().find((t) => t.textContent.includes("Action impossible")).getAttribute("role")).toBe("alert");
  expect(document.activeElement).toBe(z.vue.contentDOM);
});

test("REQ231_AC3_action_sans_edit_ni_command_codeAction_resolve_puis_la_modification_s_applique", async () => {
  capacites = { codeActionProvider: { resolveProvider: true } };
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [{ title: "À compléter", data: { n: 1 } }];
  s.reponses["codeAction/resolve"] = { title: "À compléter", data: { n: 1 }, edit: EDIT };
  touche(z, CTRL_POINT);
  await attendre(() => expect(menu()).not.toBeNull());
  entree();
  await attendre(() => expect(z.vue.state.doc.toString()).toBe("use foo::foo;\n" + DOC));
  expect(requetes(s, "codeAction/resolve")[0].params).toMatchObject({ title: "À compléter", data: { n: 1 } });
});

test("REQ231_AC6_REQ232_AC3_sans_serveur_ou_sans_codeActionProvider_Ctrl_point_et_Maj_Alt_O_ne_font_rien", async () => {
  const a = await ouvrir({ chemin: "notes.md", relie: false });
  touche(a.z, CTRL_POINT);
  touche(a.z, MAJ_ALT_O);
  await Promise.resolve();
  expect(sockets).toHaveLength(0);
  expect(menu()).toBeNull();
  expect(textes()).toEqual([]);
  capacites = {};
  const { z, s } = await ouvrir();
  touche(z, CTRL_POINT);
  touche(z, MAJ_ALT_O);
  await Promise.resolve();
  expect(requetes(s)).toHaveLength(0);
  expect(menu()).toBeNull();
  expect(textes()).toEqual([]);
});

test("REQ232_AC1_Maj_Alt_O_demande_source_organizeImports_sur_le_document_entier_applique_la_premiere_sans_menu_Ctrl_Z", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [{ title: "Organiser", kind: "source.organizeImports", edit: EDIT }, IGNORER];
  touche(z, MAJ_ALT_O);
  await attendre(() => expect(z.vue.state.doc.toString()).toBe("use foo::foo;\n" + DOC));
  const q = requetes(s)[0].params;
  expect(q.context.only).toEqual(["source.organizeImports"]);
  expect(q.range).toEqual({ start: { line: 0, character: 0 }, end: { line: 2, character: 0 } });
  expect(menu()).toBeNull();
  expect(ecrireFichier).not.toHaveBeenCalled();
  undo(z.vue);
  expect(z.vue.state.doc.toString()).toBe(DOC);
});

test("REQ232_AC2_action_par_commande_la_modification_du_serveur_s_applique", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [{ title: "Organiser", kind: "source.organizeImports", command: { title: "Organiser", command: "_typescript.organizeImports", arguments: ["x"] } }];
  s.reponses["workspace/executeCommand"] = null;
  touche(z, MAJ_ALT_O);
  await attendre(() => expect(requetes(s, "workspace/executeCommand")).toHaveLength(1));
  expect(requetes(s, "workspace/executeCommand")[0].params).toEqual({ command: "_typescript.organizeImports", arguments: ["x"] });
  s.recevoir({ jsonrpc: "2.0", id: "ae1", method: "workspace/applyEdit", params: { edit: EDIT } });
  await attendre(() => expect(z.vue.state.doc.toString()).toBe("use foo::foo;\n" + DOC));
  expect(menu()).toBeNull();
});

test("REQ232_AC3_aucune_action_toast_Aucun_import_a_organiser", async () => {
  const { z, s } = await ouvrir();
  s.reponses["textDocument/codeAction"] = [];
  touche(z, MAJ_ALT_O);
  await attendre(() => expect(textes()).toEqual(["Aucun import à organiser."]));
  expect(document.activeElement).toBe(z.vue.contentDOM);
});
