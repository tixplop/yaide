import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { vueEditeur } from "./editeur.js";
import { commandesCode } from "./menu-code.js";
import { zoneToasts } from "../ui/toasts.js";
import { reinitialiser } from "../journal.js";
import { creerLsp } from "../lsp.js";
import { regler, retablir } from "../raccourcis.js";

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
beforeAll(() => {
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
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
    this.reponses = {};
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
    queueMicrotask(() => this.recevoir({ jsonrpc: "2.0", id, result }));
  }
  methodes() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => m.method);
  }
}
let sockets;
let capacites;
let editeur;
let disque = {};

const TOUTES = { renameProvider: true, codeActionProvider: true, documentFormattingProvider: true, documentRangeFormattingProvider: true, definitionProvider: true, implementationProvider: true, referencesProvider: true };
const DOC = Array.from({ length: 12 }, (_, i) => (i === 9 ? "  fn aide() {}" : `l${i + 1}`)).join("\n") + "\n";
const attendre = (f) => vi.waitFor(f, { timeout: 2000 });

beforeEach(() => {
  sockets = [];
  capacites = { ...TOUTES };
  reinitialiser();
  document.body.replaceChildren();
  document.body.append(zoneToasts());
});
afterEach(async () => {
  await retablir("renommer");
  editeur?.detruire();
  editeur = null;
  document.querySelectorAll(".ya-menu").forEach((m) => m.remove());
  vi.unstubAllGlobals();
});

async function ouvrir({ chemin = "src/main.rs", relie = true } = {}) {
  const lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["/projet"] });
  // `raccourcis.json` : ce que le dernier PUT a écrit.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, opts = {}) => {
      if (opts.method === "PUT") disque = JSON.parse(opts.body);
      return new Response(JSON.stringify(disque), { status: 200, headers: { "x-version": "1" } });
    }),
  );
  editeur = vueEditeur({ dire: vi.fn(), chemin: "/projet", lsp });
  document.body.append(editeur.fil, editeur.barre, editeur.code);
  editeur.lecture(false);
  editeur.ouvrir({ chemin, contenu: DOC, version: "1" });
  const vue = editeur.code.querySelector(".zone-code").vue;
  let s = null;
  if (relie) {
    await attendre(() => expect(sockets).toHaveLength(1));
    s = sockets[0];
    s.readyState = 1;
    s.recevoir({ yaide: "pret", racine: "file:///projet", serveur: "rust-analyzer" });
    await attendre(() => expect(s.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  }
  vue.dispatch({ selection: { anchor: vue.state.doc.line(10).from + 6 } }); // dans `aide`
  vue.focus();
  return { vue, s };
}
/** `contextmenu` au pointeur (x, y) ; `posAtCoords` rend `pos` (la mise en page n'existe pas ici). */
function clicDroit(vue, pos, cible = vue.contentDOM, x = 120, y = 80) {
  vi.spyOn(vue, "posAtCoords").mockReturnValue(pos);
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 });
  cible.dispatchEvent(e);
  return e;
}
const touche = (vue, init) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  vue.contentDOM.dispatchEvent(e);
  return e;
};
const MAJ_F10 = { key: "F10", shiftKey: true };
const MENU = { key: "ContextMenu" };
const menus = () => [...document.querySelectorAll(".ya-menu")];
const menu = () => document.querySelector(".ya-menu");
const items = () => [...document.querySelectorAll(".ya-menu [role=menuitem]")];
const libelle = (i) => i.querySelector(".menu-libelle").textContent;
const choisir = (nom) => items().find((i) => libelle(i) === nom).click();
const requetes = (s, m) => s.methodes().filter((x) => x.method === m);
const NEUF = ["Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références", "Renommer le symbole", "Actions de code", "Organiser les imports", "Formater le document", "Formater la sélection"];

test("commandesCode_trois_groupes_dans_l_ordre_un_groupe_vide_disparait", () => {
  const g = commandesCode({ renommer: true, actions: true, formaterDocument: true, formaterSelection: true });
  expect(g.map((x) => x.map((c) => c.nom))).toEqual([NEUF.slice(0, 4), NEUF.slice(4, 7), NEUF.slice(7)]);
  expect(g.flat().map((c) => c.id)).toEqual(["definition", "implementation", "type", "references", "renommer", "actions-code", "organiser-imports", "formater", "formater-selection"]);
  expect(commandesCode({})).toHaveLength(1);
  expect(commandesCode({ actions: true }).map((x) => x.length)).toEqual([4, 2]);
});

test("REQ240_AC1_AC8_clic_droit_sur_aide_curseur_au_clic_menu_de_neuf_commandes_en_trois_groupes_deux_filets_sans_presse_papiers", async () => {
  const { vue } = await ouvrir();
  vue.dispatch({ selection: { anchor: 0 } });
  const pos = vue.state.doc.line(10).from + 6;
  const e = clicDroit(vue, pos);
  expect(e.defaultPrevented).toBe(true);
  expect(vue.state.selection.main.empty).toBe(true);
  expect(vue.state.selection.main.head).toBe(pos);
  expect(menus()).toHaveLength(1);
  expect(menu().getAttribute("role")).toBe("menu");
  expect(items().map(libelle)).toEqual(NEUF);
  expect([...menu().children].map((c) => c.getAttribute("role"))).toEqual([...Array(4).fill("menuitem"), "separator", ...Array(3).fill("menuitem"), "separator", ...Array(2).fill("menuitem")]);
  for (const i of items()) {
    expect(i.hasAttribute("aria-disabled")).toBe(false);
    expect(i.querySelector(".menu-touche")?.getAttribute("aria-hidden") ?? "true").toBe("true");
    expect(i.textContent).not.toMatch(/Couper|Copier|Coller/);
  }
});

test("REQ240_AC6_nom_focus_raccourcis_actuels_Echap_et_Tab_ferment_sans_rien_changer_focus_dans_l_editeur", async () => {
  const { vue } = await ouvrir();
  const pos = vue.state.doc.line(10).from + 6;
  clicDroit(vue, pos);
  expect(menu().getAttribute("aria-label")).toBe("Actions sur le code");
  expect(document.activeElement).toBe(items()[0]);
  const touches = Object.fromEntries(items().map((i) => [libelle(i), i.querySelector(".menu-touche")?.textContent]));
  expect(touches["Aller à la définition"]).toBe("F12");
  expect(touches["Trouver toutes les références"]).toBe("Maj+F12");
  expect(touches["Aller au type"]).toBeUndefined();
  for (const k of ["Escape", "Tab"]) {
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(vue.contentDOM);
    expect(vue.state.selection.main.head).toBe(pos);
    expect(vue.state.doc.toString()).toBe(DOC);
    clicDroit(vue, pos);
  }
  // Le raccourci réglé s'affiche à la prochaine ouverture.
  await regler("renommer", "Ctrl-F2");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  clicDroit(vue, pos);
  expect(items().find((i) => libelle(i) === "Renommer le symbole").querySelector(".menu-touche").textContent).toBe("Ctrl+F2");
});

test("REQ240_AC2_definition_references_et_renommer_agissent_comme_F12_Maj_F12_et_F2", async () => {
  const { vue, s } = await ouvrir();
  const pos = vue.state.doc.line(10).from + 6;
  s.reponses["textDocument/definition"] = [];
  s.reponses["textDocument/references"] = [];
  clicDroit(vue, pos);
  choisir("Aller à la définition");
  await attendre(() => expect(requetes(s, "textDocument/definition")).toHaveLength(1));
  expect(requetes(s, "textDocument/definition")[0].params.position).toEqual({ line: 9, character: 6 });
  expect(menu()).toBeNull();
  clicDroit(vue, pos);
  choisir("Trouver toutes les références");
  await attendre(() => expect(requetes(s, "textDocument/references")).toHaveLength(1));
  clicDroit(vue, pos);
  choisir("Renommer le symbole");
  await attendre(() => expect(document.querySelector("dialog[open]")).not.toBeNull());
  const dlg = document.querySelector("dialog[open]");
  expect(dlg.textContent).toContain("Renommer");
  expect(dlg.querySelector("input").value).toBe("aide");
});

test("REQ240_AC3_selection_gardee_dans_la_selection_plage_envoyee_hors_de_la_selection_curseur_au_clic", async () => {
  const { vue, s } = await ouvrir();
  s.reponses["textDocument/rangeFormatting"] = [];
  s.reponses["textDocument/codeAction"] = [];
  const debut = vue.state.doc.line(3).from;
  const fin = vue.state.doc.line(5).to;
  vue.dispatch({ selection: { anchor: debut, head: fin } });
  clicDroit(vue, vue.state.doc.line(4).from + 1);
  expect(vue.state.selection.main).toMatchObject({ from: debut, to: fin });
  choisir("Formater la sélection");
  await attendre(() => expect(requetes(s, "textDocument/rangeFormatting")).toHaveLength(1));
  expect(requetes(s, "textDocument/rangeFormatting")[0].params.range).toEqual({ start: { line: 2, character: 0 }, end: { line: 4, character: 2 } });
  clicDroit(vue, vue.state.doc.line(4).from + 1);
  choisir("Actions de code");
  await attendre(() => expect(requetes(s, "textDocument/codeAction")).toHaveLength(1));
  expect(requetes(s, "textDocument/codeAction")[0].params.range).toEqual({ start: { line: 2, character: 0 }, end: { line: 4, character: 2 } });
  const ailleurs = vue.state.doc.line(12).from + 1;
  clicDroit(vue, ailleurs);
  expect(vue.state.selection.main.empty).toBe(true);
  expect(vue.state.selection.main.head).toBe(ailleurs);
  expect(menus()).toHaveLength(1);
});

test("REQ240_AC4_AC8_serveur_sans_refactoring_ni_formatage_quatre_commandes_sans_filet", async () => {
  capacites = { definitionProvider: true };
  const { vue } = await ouvrir();
  expect(clicDroit(vue, 3).defaultPrevented).toBe(true);
  expect(items().map(libelle)).toEqual(NEUF.slice(0, 4));
  expect(menu().querySelectorAll("[role=separator]")).toHaveLength(0);
});

test("REQ240_AC4_notes_md_et_serveur_non_relie_contextmenu_non_annule_pas_de_menu", async () => {
  const { vue } = await ouvrir({ chemin: "notes.md", relie: false });
  expect(clicDroit(vue, 3).defaultPrevented).toBe(false);
  expect(touche(vue, MAJ_F10).defaultPrevented).toBe(false);
  expect(menu()).toBeNull();
  editeur.detruire();
  sockets = [];
  const r = await ouvrir({ relie: false }); // src/main.rs dont le serveur n'est jamais prêt
  expect(clicDroit(r.vue, 3).defaultPrevented).toBe(false);
  expect(menu()).toBeNull();
});

test("REQ240_AC5_Maj_F10_puis_Menu_une_seule_ouverture_curseur_inchange_Bas_Entree_implementation", async () => {
  const { vue, s } = await ouvrir();
  s.reponses["textDocument/implementation"] = [];
  const pos = vue.state.doc.line(10).from + 6;
  vue.dispatch({ selection: { anchor: pos } });
  expect(touche(vue, MAJ_F10).defaultPrevented).toBe(true);
  clicDroit(vue, 0); // le navigateur envoie aussi `contextmenu`
  expect(menus()).toHaveLength(1);
  expect(vue.state.selection.main.head).toBe(pos);
  expect(items().map(libelle)).toEqual(NEUF);
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(menu()).toBeNull();
  touche(vue, MENU);
  clicDroit(vue, 0);
  expect(menus()).toHaveLength(1);
  expect(vue.state.selection.main.head).toBe(pos);
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await attendre(() => expect(requetes(s, "textDocument/implementation")).toHaveLength(1));
  expect(menu()).toBeNull();
});

test("REQ240_AC9_gouttiere_non_annulee_clic_droit_menu_ouvert_un_seul_menu_au_nouveau_pointeur", async () => {
  const { vue } = await ouvrir();
  expect(clicDroit(vue, 3, vue.dom.querySelector(".cm-gutters") ?? vue.dom).defaultPrevented).toBe(false);
  expect(menu()).toBeNull();
  const ligne10 = vue.state.doc.line(10).from + 6;
  clicDroit(vue, ligne10, vue.contentDOM, 100, 50);
  const ligne12 = vue.state.doc.line(12).from + 1;
  clicDroit(vue, ligne12, vue.contentDOM, 300, 90);
  expect(menus()).toHaveLength(1);
  expect(vue.state.selection.main.head).toBe(ligne12);
  expect(menu().style.left).not.toBe("100px");
});
