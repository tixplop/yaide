import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { undo } from "@codemirror/commands";
import { vueEditeur } from "./editeur.js";
import { zoneToasts } from "../ui/toasts.js";
import { reinitialiser } from "../journal.js";
import { LSPPlugin } from "@codemirror/lsp-client";
import { creerLsp } from "../lsp.js";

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
    this.reponses = {};
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") this.repondre(msg.id, { capabilities: { textDocumentSync: 1, ...capacites } });
    else if (msg.id !== undefined && this.retenir === msg.method) this.retenue = () => this.repondre(msg.id, this.reponses[msg.method]);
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
}
let sockets;
let capacites;
let lsp;
let editeur;
let dire;
let zone;

const PROJET = "/projet";
const attendre = (f) => vi.waitFor(f, { timeout: 2000 });
const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });
const URI = "file:///projet/src/main.rs";
const DOC = Array.from({ length: 12 }, (_, i) => (i === 9 ? "  fn aide() {}" : `l${i + 1}`)).join("\n") + "\n";
const MAJ_ALT_F = { key: "F", code: "KeyF", keyCode: 70, shiftKey: true, altKey: true };

beforeEach(() => {
  sockets = [];
  capacites = { documentFormattingProvider: true, documentRangeFormattingProvider: true };
  reinitialiser();
  document.body.replaceChildren();
  zone = zoneToasts();
  document.body.append(zone);
  dire = vi.fn((m) => {
    const el = document.createElement("div");
    el.setAttribute("role", "alert");
    el.textContent = m.texte;
    document.body.append(el);
    return el;
  });
});
afterEach(() => {
  editeur?.detruire();
  editeur = null;
  vi.unstubAllGlobals();
});

/** Un onglet ouvert, relié (serveur prêt) ou non. */
async function ouvrir({ chemin = "src/main.rs", contenu = DOC, relie = true } = {}) {
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => [PROJET] });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "x-version": "1" }), json: async () => ({}), text: async () => contenu })));
  editeur = vueEditeur({ dire, chemin: PROJET, lsp });
  document.body.append(editeur.fil, editeur.barre, editeur.code);
  editeur.lecture(false);
  editeur.ouvrir({ chemin, contenu, version: "1" });
  const vue = editeur.code.querySelector(".zone-code").vue;
  if (!relie) return { vue, s: null };
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.readyState = 1;
  s.recevoir({ yaide: "pret", racine: "file:///projet", serveur: "rust-analyzer" });
  await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  return { vue, s };
}
const requetes = (s, m) => s.methodes().filter((x) => x.method === m);
const toucheF = (vue) => vue.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...MAJ_ALT_F }));
const modifie = () => document.querySelector("[role=tab]").dataset.modifie;
const AJOUT = [{ range: plage(0, 0, 0), newText: "// formaté\n" }];

test("REQ233_AC1_AC3_AC6_formatage_du_document_options_texte_modifie_Ctrl_Z_Maj_Alt_F_curseur_suivi_focus", async () => {
  const { vue, s } = await ouvrir();
  expect(editeur.peutFormater()).toBe(true);
  expect(editeur.peutFormaterSelection()).toBe(true);
  s.reponses["textDocument/formatting"] = AJOUT;
  const ligne10 = vue.state.doc.line(10);
  vue.dispatch({ selection: { anchor: ligne10.from + 5 } }); // sur `aide`
  document.body.focus();
  editeur.formater();
  await attendre(() => expect(vue.state.doc.line(1).text).toBe("// formaté"));
  const q = requetes(s, "textDocument/formatting")[0].params;
  expect(q.textDocument.uri).toBe(URI);
  expect(q.options).toEqual({ tabSize: 2, insertSpaces: true });
  expect(vue.state.doc.toString()).toBe("// formaté\n" + DOC);
  expect(vue.state.doc.lineAt(vue.state.selection.main.head).number).toBe(11);
  expect(vue.state.sliceDoc(vue.state.selection.main.head, vue.state.selection.main.head + 4)).toBe("aide");
  expect(document.activeElement).toBe(vue.contentDOM);
  expect(modifie()).toBe("true");
  expect(fetch).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: "PUT" }));
  undo(vue);
  expect(vue.state.doc.toString()).toBe(DOC);
  // Maj+Alt+F : comme la commande
  s.reponses["textDocument/formatting"] = [{ range: plage(0, 0, 0), newText: "// bis\n" }];
  toucheF(vue);
  await attendre(() => expect(vue.state.doc.line(1).text).toBe("// bis"));
  expect(requetes(s, "textDocument/formatting")).toHaveLength(2);
});

test("REQ233_AC2_AC7_selection_lignes_3_a_5_plage_envoyee_et_gardee_puis_ligne_du_curseur_sans_selection", async () => {
  const { vue, s } = await ouvrir();
  s.reponses["textDocument/rangeFormatting"] = [{ range: { start: { line: 2, character: 0 }, end: { line: 4, character: 2 } }, newText: "A\nB\nC" }];
  vue.dispatch({ selection: { anchor: vue.state.doc.line(3).from, head: vue.state.doc.line(5).to } });
  await editeur.formaterSelection();
  const q = requetes(s, "textDocument/rangeFormatting")[0].params;
  expect(q.range).toEqual({ start: { line: 2, character: 0 }, end: { line: 4, character: 2 } });
  expect(q.options).toEqual({ tabSize: 2, insertSpaces: true });
  expect(vue.state.doc.line(3).text).toBe("A");
  const sel = vue.state.selection.main;
  expect(vue.state.sliceDoc(sel.from, sel.to)).toBe("A\nB\nC");
  expect(requetes(s, "textDocument/formatting")).toHaveLength(0);
  // sans sélection : la ligne du curseur
  vue.dispatch({ selection: { anchor: vue.state.doc.line(10).from + 4 } });
  s.reponses["textDocument/rangeFormatting"] = null;
  await editeur.formaterSelection();
  expect(requetes(s, "textDocument/rangeFormatting")[1].params.range).toEqual(plage(9, 0, 14));
});

test("REQ233_AC4_AC7_refus_du_serveur_bandeau_texte_inchange_puis_reponse_vide_sans_rien_et_retrait_au_succes", async () => {
  const { vue, s } = await ouvrir();
  s.reponses["textDocument/formatting"] = { erreur: "rustfmt failed" };
  vue.focus();
  editeur.formater();
  await attendre(() => expect(dire).toHaveBeenCalled());
  expect(dire.mock.calls[0][0]).toMatchObject({ texte: "Formatage impossible : rustfmt failed.", variante: "erreur", fermable: true });
  expect(vue.state.doc.toString()).toBe(DOC);
  expect(modifie()).not.toBe("true");
  expect(document.activeElement).toBe(vue.contentDOM);
  const bandeau = dire.mock.results[0].value;
  s.reponses["textDocument/formatting"] = null; // réponse vide : rien ne change, le bandeau part
  editeur.formater();
  await attendre(() => expect(bandeau.isConnected).toBe(false));
  expect(vue.state.doc.toString()).toBe(DOC);
  expect(dire).toHaveBeenCalledTimes(1);
  expect(modifie()).not.toBe("true");
});

test("REQ233_AC5_AC118_9_capacites_absentes_ou_sans_serveur_aucune_commande_et_Maj_Alt_F_sans_effet", async () => {
  capacites = { documentFormattingProvider: true };
  await ouvrir();
  expect(editeur.peutFormater()).toBe(true);
  expect(editeur.peutFormaterSelection()).toBe(false);
  editeur.detruire();
  sockets = [];
  capacites = {};
  const b = await ouvrir();
  expect(editeur.peutFormater()).toBe(false);
  expect(editeur.peutFormaterSelection()).toBe(false);
  toucheF(b.vue);
  expect(requetes(b.s, "textDocument/formatting")).toHaveLength(0);
  editeur.detruire();
  const c = await ouvrir({ relie: false });
  expect(editeur.peutFormater()).toBe(false);
  expect(editeur.peutFormaterSelection()).toBe(false);
  toucheF(c.vue);
  expect(c.vue.state.doc.toString()).toBe(DOC);
});

test("REQ118_AC16_Maj_Alt_F_formate_un_fichier_json_et_Ctrl_Z_le_defait", async () => {
  const { vue } = await ouvrir({ chemin: "a.json", contenu: '{"b":1,"a":[1,2,{}],"c":{"d":null},"e":[]}', relie: false });
  vue.focus();
  toucheF(vue);
  expect(vue.state.doc.toString()).toBe('{\n  "b": 1,\n  "a": [\n    1,\n    2,\n    {}\n  ],\n  "c": {\n    "d": null\n  },\n  "e": []\n}\n');
  undo(vue);
  expect(vue.state.doc.toString()).toBe('{"b":1,"a":[1,2,{}],"c":{"d":null},"e":[]}');
});

test("REQ233_AC1_frappe_pendant_la_demande_les_modifications_suivent_le_texte_tape", async () => {
  const { vue, s } = await ouvrir();
  s.reponses["textDocument/formatting"] = [{ range: plage(1, 0, 2), newText: "L2" }]; // la ligne 2 du texte envoyé
  s.retenir = "textDocument/formatting";
  const fin = editeur.formater();
  await attendre(() => expect(s.retenue).toBeDefined());
  vue.dispatch({ changes: { from: 0, insert: "xx\n" } }); // frappe : la ligne 2 devient la ligne 3
  LSPPlugin.get(vue).client.sync(); // la frappe part au serveur avant la réponse (sinon la synchro automatique tarde 500 ms)
  s.retenue();
  await attendre(() => expect(vue.state.doc.toString()).toBe("xx\nl1\nL2\n" + DOC.split("\n").slice(2).join("\n")));
  await fin;
});
