import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { zoneCode } from "./ui/zone-code.js";
import { zoneToasts } from "./ui/toasts.js";
import { lignes, reinitialiser } from "./journal.js";
import { EditorView } from "@codemirror/view";
import { regler, retablir } from "./raccourcis.js";
import { completionStatus, currentCompletions, selectedCompletionIndex } from "@codemirror/autocomplete";
import capacites from "../../src/lsp/capacites.json";
import { aller, creerLsp, nomDeSorte, references, sanitizeHTML, serveurDe } from "./lsp.js";

// jsdom n'a pas de mise en page : CodeMirror mesure avec ces deux méthodes.
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

const URI_RACINE = "file:///projet";

/** Une WebSocket factice : le test joue le serveur de Yaide et celui de langage. */
class FauxSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.envoyes = [];
    this.reponses = {}; // méthode → résultat que le faux serveur de langage donne
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") this.repondre(msg.id, { capabilities: { textDocumentSync: 1, definitionProvider: true, implementationProvider: true, typeDefinitionProvider: true, referencesProvider: true, completionProvider: {}, signatureHelpProvider: { triggerCharacters: [] }, documentSymbolProvider: true, workspaceSymbolProvider: true } });
    else if (msg.id !== undefined && msg.method in this.reponses) this.repondre(msg.id, this.reponses[msg.method]);
  }
  close(propre = false) {
    this.readyState = 3;
    this.onclose?.({ wasClean: propre });
  }
  ouvrir() {
    this.readyState = 1;
  }
  // Message du test vers la page.
  recevoir(objet) {
    this.onmessage?.({ data: JSON.stringify(objet) });
  }
  yaide(objet) {
    this.recevoir({ yaide: "message", ...objet });
  }
  repondre(id, result) {
    queueMicrotask(() => this.recevoir({ jsonrpc: "2.0", id, result }));
  }
  methodes() {
    return this.envoyes.map((m) => JSON.parse(m)).filter((m) => m.method);
  }
}
let sockets;
let zone;
let lsp;
let zones;
let afficherCible;

beforeEach(() => {
  sockets = [];
  zones = [];
  afficherCible = async () => null;
  reinitialiser();
  document.body.replaceChildren();
  zone = zoneToasts();
  document.body.append(zone);
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["../essai"], afficherFichier: (c) => afficherCible(c) });
});
afterEach(() => {
  for (const z of zones) z.detruire();
  vi.useRealTimers();
});

const attendre = (f) => vi.waitFor(f, { timeout: 2000 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Un onglet de code relié aux serveurs de la page. */
function onglet(chemin, contenu = "fn main() {}\n") {
  const z = zoneCode({ contenu, nom: chemin.split("/").at(-1), langage: "rust" });
  document.body.append(z);
  zones.push(z);
  return { z, o: lsp.ouvrir({ chemin, zone: z }) };
}
/** Le serveur de Yaide est prêt : `pret`, puis la réponse à `initialize` arrive toute seule. */
async function pret(socket, racine = URI_RACINE) {
  await attendre(() => expect(sockets.length).toBeGreaterThan(0));
  socket ??= sockets[0];
  socket.ouvrir();
  socket.recevoir({ yaide: "pret", racine, serveur: "rust-analyzer" });
  await attendre(() => expect(socket.methodes().map((m) => m.method)).toContain("initialize"));
  await attendre(() => expect(socket.methodes().map((m) => m.method)).toContain("textDocument/didOpen"));
  return socket;
}
const taper = (z, texte) => z.vue.dispatch({ changes: { from: z.vue.state.doc.length, insert: texte } });
const textes = () => [...zone.querySelectorAll(".ya-toast")].map((t) => t.querySelector(".message-texte").textContent);

test("serveurDe : l'extension donne le serveur et le langage, un markdown n'en a pas", () => {
  expect(serveurDe("src/main.rs")).toEqual({ serveur: "rust-analyzer", languageId: "rust" });
  expect(serveurDe("a.ts").serveur).toBe("typescript-language-server");
  expect(serveurDe("b.js").serveur).toBe("typescript-language-server");
  expect(serveurDe("notes.md")).toBeNull();
  expect(serveurDe("data.csv")).toBeNull();
  expect(serveurDe("constructor")).toBeNull();
});

test("REQ237_AC2_les_capacites_de_initialize_valent_exactement_capacites_json", async () => {
  onglet("src/main.rs", "fn main() {}\n");
  const s = await pret();
  const init = s.methodes().find((m) => m.method === "initialize");
  expect(init.params.capabilities).toStrictEqual(capacites);
});

test("REQ225_AC5_frappe_didChange_dernier_onglet_didClose_et_websocket_fermee_deux_onglets_une_connexion", async () => {
  const { z, o } = onglet("src/main.rs", "fn main() {}\n");
  expect(o).not.toBeNull();
  const s = await pret();
  expect(sockets).toHaveLength(1);
  expect(s.url).toContain("/api/lsp/ws?chemin=src%2Fmain.rs");
  const ouverture = s.methodes().find((m) => m.method === "textDocument/didOpen");
  expect(ouverture.params.textDocument).toMatchObject({ uri: "file:///projet/src/main.rs", languageId: "rust", text: "fn main() {}\n" });
  const init = s.methodes().find((m) => m.method === "initialize");
  expect(init.params.rootUri).toBe(URI_RACINE);

  // Un second onglet du même serveur : pas de seconde WebSocket, un autre didOpen.
  const second = onglet("src/lib.rs", "pub fn f() {}\n");
  await attendre(() => expect(s.methodes().filter((m) => m.method === "textDocument/didOpen")).toHaveLength(2));
  expect(sockets).toHaveLength(1);

  // La frappe part au serveur, sans enregistrement.
  taper(z, "// fin\n");
  await attendre(() => expect(s.methodes().some((m) => m.method === "textDocument/didChange")).toBe(true), 2000);
  const modif = s.methodes().find((m) => m.method === "textDocument/didChange");
  expect(modif.params.textDocument.uri).toBe("file:///projet/src/main.rs");
  expect(modif.params.contentChanges.at(-1).text).toBe("fn main() {}\n// fin\n");

  // Fermer un onglet : didClose de son fichier, la connexion reste ; le dernier : didClose puis WebSocket fermée.
  lsp.fermer(second.o);
  await attendre(() => expect(s.methodes().filter((m) => m.method === "textDocument/didClose")).toHaveLength(1));
  await pause(20);
  expect(s.readyState).toBe(1);
  lsp.fermer(o);
  await attendre(() => expect(s.methodes().filter((m) => m.method === "textDocument/didClose")).toHaveLength(2));
  expect(s.methodes().filter((m) => m.method === "textDocument/didClose").map((m) => m.params.textDocument.uri)).toEqual(["file:///projet/src/lib.rs", "file:///projet/src/main.rs"]);
  await attendre(() => expect(s.readyState).toBe(3));
});

test("un fichier d'un worktree a son propre serveur et son URI sous la racine du worktree", async () => {
  onglet("src/main.rs");
  const a = await pret();
  onglet("../essai/src/lib.rs");
  await attendre(() => expect(sockets).toHaveLength(2));
  expect(sockets[1].url).toContain("chemin=..%2Fessai%2Fsrc%2Flib.rs");
  await pret(sockets[1], "file:///essai");
  expect(sockets[1].methodes().find((m) => m.method === "textDocument/didOpen").params.textDocument.uri).toBe("file:///essai/src/lib.rs");
  expect(a.readyState).toBe(1);
});

test("REQ225_AC6_connexion_coupee_l_editeur_reste_utilisable_au_retour_reconnexion_et_diagnostics", async () => {
  const erreurs = [];
  const surErreur = (e) => erreurs.push(e);
  window.addEventListener("error", surErreur);
  window.addEventListener("unhandledrejection", surErreur);
  const { z } = onglet("src/main.rs", "fn main() {}\nfoo\n");
  const s = await pret();
  // La connexion tombe : l'onglet se modifie comme avant, sans erreur.
  s.close();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  taper(z, "bar\n");
  vi.advanceTimersByTime(700); // la synchronisation différée passe : rien ne part pendant la coupure
  vi.useRealTimers();
  expect(z.contenu()).toBe("fn main() {}\nfoo\nbar\n");
  expect(sockets).toHaveLength(1);
  // Au retour : nouvelle WebSocket, nouvel `initialize`, `didOpen` du texte d'aujourd'hui, diagnostic appliqué.
  lsp.retourConnexion();
  await attendre(() => expect(sockets).toHaveLength(2));
  const s2 = await pret(sockets[1]);
  expect(s2.methodes().find((m) => m.method === "textDocument/didOpen").params.textDocument.text).toBe("fn main() {}\nfoo\nbar\n");
  expect(s2.methodes().some((m) => m.method === "textDocument/didChange")).toBe(false);
  s2.recevoir({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: {
      uri: "file:///projet/src/main.rs",
      diagnostics: [
        { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, severity: 1, message: "cannot find value `foo`" },
        { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 3 } }, severity: 3, message: "information" },
      ],
    },
  });
  await attendre(() => expect(z.querySelectorAll(".cm-lintRange-error")).toHaveLength(1));
  expect(z.querySelector(".cm-lintRange-error").textContent).toBe("foo");
  expect(z.querySelector(".cm-lintRange-info")).toBeNull();
  // Tous les diagnostics du serveur sont gardés, informations comprises.
  expect(lsp.diagnostics().get("file:///projet/src/main.rs")).toHaveLength(2);
  window.removeEventListener("error", surErreur);
  window.removeEventListener("unhandledrejection", surErreur);
  expect(erreurs).toEqual([]);
});

test("REQ223_AC11_serveur_qui_ne_repond_pas_a_initialize_puis_ferme_aucun_rejet_ni_erreur_javascript", async () => {
  const erreurs = [];
  const surErreur = (e) => erreurs.push(e);
  window.addEventListener("error", surErreur);
  window.addEventListener("unhandledrejection", surErreur);
  const { z } = onglet("src/main.rs", "fn main() {}\n");
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.send = (m) => s.envoyes.push(m); // le serveur ne répond jamais à `initialize`
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  s.ouvrir();
  s.recevoir({ yaide: "pret", racine: URI_RACINE, serveur: "rust-analyzer" });
  taper(z, "// fin\n");
  vi.advanceTimersByTime(700); // synchronisation différée : didChange en attente d'`initialize`
  vi.advanceTimersByTime(6000); // le délai des requêtes (5 s) passe : `initialize` échoue
  vi.useRealTimers();
  s.close(true);
  await pause(50);
  expect(s.methodes().map((m) => m.method)).toContain("initialize");
  expect(z.contenu()).toBe("fn main() {}\n// fin\n");
  window.removeEventListener("error", surErreur);
  window.removeEventListener("unhandledrejection", surErreur);
  expect(erreurs).toEqual([]);
  expect(lignes().filter((l) => l.message.includes("Erreur JavaScript"))).toEqual([]);
});

test("un serveur absent, installation en échec : pas d'aides, l'onglet se modifie, retenté à la prochaine ouverture", async () => {
  const { z } = onglet("src/main.rs");
  await attendre(() => expect(sockets).toHaveLength(1));
  sockets[0].ouvrir();
  sockets[0].recevoir({ yaide: "echec", programme: "rust-analyzer", raison: "réseau coupé" });
  sockets[0].close();
  taper(z, "x");
  expect(z.contenu()).toBe("fn main() {}\nx");
  expect(z.querySelector(".cm-lintRange")).toBeNull();
  onglet("src/lib.rs");
  await attendre(() => expect(sockets).toHaveLength(2));
});

test("REQ225_AC3_une_documentation_avec_script_et_img_onerror_est_nettoyee", () => {
  const html = sanitizeHTML('<p>Texte <b>gras</b> <a href="https://exemple.org/x" onclick="x()">lien</a> <a href="javascript:alert(1)">piège</a></p><script>alert(1)</script><img src="x" alt="logo" onerror="alert(2)"><pre class="code" style="x:y" onmouseover="z()">let a;</pre>');
  expect(html).not.toMatch(/<script|onerror|onclick|onmouseover|javascript:|<img|style=/i);
  expect(html).toContain("<b>gras</b>");
  expect(html).toContain("logo");
  expect(html).toContain('<a href="https://exemple.org/x" target="_blank" rel="noopener noreferrer">lien</a>');
  expect(html).toContain('<pre class="code">let a;</pre>');
});

test("REQ224_AC4_echec_toast_d_erreur_au_texte_de_la_spec_sans_ligne_au_journal", async () => {
  onglet("src/main.rs");
  await attendre(() => expect(sockets).toHaveLength(1));
  sockets[0].ouvrir();
  sockets[0].recevoir({ yaide: "echec", programme: "rust-analyzer", raison: "connexion refusée" });
  await attendre(() => expect(textes()).toEqual(["Installation de rust-analyzer impossible : connexion refusée."]));
  const t = zone.querySelector(".ya-toast");
  expect(t.getAttribute("role")).toBe("alert");
  expect(lignes()).toEqual([]);
});

test("REQ224_AC9_echec_apres_installation_retire_l_attente_l_erreur_reste_et_part_a_la_nouvelle_installation", async () => {
  onglet("src/main.rs");
  await attendre(() => expect(sockets).toHaveLength(1));
  const s = sockets[0];
  s.ouvrir();
  s.recevoir({ yaide: "installation", programme: "rust-analyzer" });
  await attendre(() => expect(textes()).toEqual(["Installation de rust-analyzer…"]));
  s.recevoir({ yaide: "installation", programme: "rust-analyzer", progression: 42 });
  await attendre(() => expect(zone.querySelector(".message-progression")?.textContent).toBe(" 42 %"));
  expect(zone.querySelector(".ya-toast").getAttribute("role")).toBe("status");
  s.recevoir({ yaide: "echec", programme: "rust-analyzer", raison: "somme de contrôle incorrecte" });
  await attendre(() => expect(textes()).toEqual(["Installation de rust-analyzer impossible : somme de contrôle incorrecte."]));
  expect(zone.querySelector(".ya-toast").getAttribute("role")).toBe("alert");
  await pause(80);
  expect(textes()).toHaveLength(1);
  s.recevoir({ yaide: "installation", programme: "rust-analyzer" });
  await attendre(() => expect(textes()).toEqual(["Installation de rust-analyzer…"]));
  s.recevoir({ yaide: "installe", programme: "rust-analyzer" });
  await attendre(() => expect(textes()).toEqual(["rust-analyzer est installé."]));
});

// ---- REQ-226 : aller à la définition, à l'implémentation, au type ----

const loc = (uri, line, character) => ({ uri, range: { start: { line, character }, end: { line, character: character + 1 } } });
const touche = (z, init) => z.vue.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const F12 = { key: "F12", code: "F12", keyCode: 123 };
const DOC = "fn aide() {}\nfn main() { aide(); }\n";
const requetes = (s, methode) => s.methodes().filter((m) => m.method === methode);

test("REQ226_AC1_F12_dans_le_meme_fichier_le_curseur_va_a_la_definition_et_le_focus_reste_dans_l_editeur", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  s.reponses["textDocument/definition"] = [loc("file:///projet/src/main.rs", 0, 3)];
  z.vue.dispatch({ selection: { anchor: DOC.indexOf("aide();") + 1 } });
  touche(z, F12);
  await attendre(() => expect(z.vue.state.selection.main.head).toBe(3));
  expect(requetes(s, "textDocument/definition")[0].params.position).toEqual({ line: 1, character: 13 });
  expect(z.vue.state.selection.ranges).toHaveLength(1);
  expect(document.activeElement).toBe(z.vue.contentDOM);
  expect(textes()).toEqual([]);
  // Ctrl+clic ne pose pas de second curseur dans un onglet relié à son serveur.
  expect(z.vue.state.facet(EditorView.clickAddsSelectionRange)[0]({ ctrlKey: true, metaKey: true })).toBe(false);
});

test("REQ226_AC2_cible_dans_un_autre_fichier_son_onglet_le_curseur_a_la_ligne_et_a_la_colonne_donnees", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  const cible = zoneCode({ contenu: "// outils\n\npub fn outil() {}\n", nom: "outils.rs", langage: "rust" });
  document.body.append(cible);
  zones.push(cible);
  const ouverts = [];
  afficherCible = async (c) => (ouverts.push(c), cible.vue);
  s.reponses["textDocument/definition"] = { uri: "file:///projet/src/outils.rs", range: { start: { line: 2, character: 7 }, end: { line: 2, character: 12 } } };
  touche(z, F12);
  await attendre(() => expect(cible.vue.state.selection.main.head).toBe("// outils\n\n".length + 7));
  expect(ouverts).toEqual(["/projet/src/outils.rs"]);
  expect(document.activeElement).toBe(cible.vue.contentDOM);
});

test("REQ226_AC3_Ctrl_F12_demande_l_implementation_et_aller_au_type_la_definition_du_type", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  s.reponses["textDocument/implementation"] = [loc("file:///projet/src/main.rs", 0, 3)];
  s.reponses["textDocument/typeDefinition"] = [loc("file:///projet/src/main.rs", 1, 3)];
  z.vue.dispatch({ selection: { anchor: DOC.indexOf("aide();") } });
  touche(z, { ...F12, ctrlKey: true });
  await attendre(() => expect(z.vue.state.selection.main.head).toBe(3));
  expect(requetes(s, "textDocument/implementation")).toHaveLength(1);
  expect(requetes(s, "textDocument/definition")).toHaveLength(0);
  expect(await aller(z.vue, "type")).toBe(true);
  await attendre(() => expect(z.vue.state.selection.main.head).toBe(DOC.indexOf("\n") + 1 + 3));
  expect(requetes(s, "textDocument/typeDefinition")).toHaveLength(1);
});

test("REQ226_AC4_cible_hors_de_la_racine_du_serveur_confiee_a_l_editeur_avec_son_chemin_absolu_et_reponse_vide_aucune_definition", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  afficherCible = vi.fn(async () => null);
  s.reponses["textDocument/definition"] = [loc("file:///essai/src/lib.rs", 0, 0)];
  touche(z, F12);
  await attendre(() => expect(afficherCible).toHaveBeenCalledWith("/essai/src/lib.rs")); // un worktree hors de la racine du serveur : l'éditeur décide
  s.reponses["textDocument/definition"] = [];
  touche(z, F12);
  await attendre(() => expect(textes()).toContain("Aucune définition trouvée."));
  s.reponses["textDocument/definition"] = null;
  expect(await aller(z.vue, "definition")).toBe(true);
});

test("REQ226_AC6_aucune_implementation_et_aucun_type_toasts_en_status", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  s.reponses["textDocument/implementation"] = null;
  s.reponses["textDocument/typeDefinition"] = [];
  touche(z, { ...F12, ctrlKey: true });
  await attendre(() => expect(textes()).toEqual(["Aucune implémentation trouvée."]));
  await aller(z.vue, "type");
  await attendre(() => expect(textes()).toEqual(["Aucune implémentation trouvée.", "Aucun type trouvé."]));
  for (const t of zone.querySelectorAll(".ya-toast")) expect(t.getAttribute("role")).toBe("status");
});

test("REQ226_AC7_serveur_en_echec_F12_Ctrl_F12_Maj_F12_ne_font_rien_et_aucun_toast", async () => {
  const { z } = onglet("src/main.rs", DOC);
  await attendre(() => expect(sockets).toHaveLength(1));
  sockets[0].ouvrir();
  sockets[0].recevoir({ yaide: "echec", programme: "rust-analyzer", raison: "réseau coupé" });
  sockets[0].close();
  const avant = ["Installation de rust-analyzer impossible : réseau coupé."];
  await attendre(() => expect(textes()).toEqual(avant));
  z.vue.dispatch({ selection: { anchor: 5 } });
  for (const init of [F12, { ...F12, ctrlKey: true }, { ...F12, shiftKey: true }]) touche(z, init);
  expect(await aller(z.vue, "definition")).toBe(false);
  await pause(50);
  expect(z.vue.state.selection.main.head).toBe(5);
  expect(textes()).toEqual(avant);
  expect(sockets[0].methodes().filter((m) => m.method?.startsWith("textDocument/") && m.method !== "textDocument/didOpen")).toEqual([]);
});

test("REQ226_AC5_relie_dit_si_l_onglet_a_son_serveur_pret", async () => {
  const { o } = onglet("src/main.rs", DOC);
  expect(lsp.relie(o)).toBe(false);
  const s = await pret();
  expect(lsp.relie(o)).toBe(true);
  s.close();
  expect(lsp.relie(o)).toBe(false);
  expect(lsp.relie(null)).toBe(false);
});

// ---- REQ-227 : trouver toutes les références ----

test("REQ227_AC1_AC3_references_declaration_comprise_triees_et_sans_celles_hors_du_projet", async () => {
  const { z } = onglet("src/main.rs", DOC);
  const s = await pret();
  s.reponses["textDocument/references"] = [
    loc("file:///projet/src/outils.rs", 1, 7),
    loc("file:///hors/lib.rs", 0, 0),
    loc("file:///projet/src/main.rs", 1, 13),
    loc("file:///projet/src/main.rs", 0, 3),
    loc("file:///projet/src/main.rs", 0, 3),
  ];
  z.vue.dispatch({ selection: { anchor: DOC.indexOf("aide();") + 1 } });
  const r = references(z.vue, (c) => c.startsWith("/projet/"));
  expect(r.identifiant).toBe("aide");
  expect(await r.attente).toEqual([
    { chemin: "/projet/src/main.rs", ligne: 1, colonne: 4, finColonne: 5 },
    { chemin: "/projet/src/main.rs", ligne: 2, colonne: 14, finColonne: 15 },
    { chemin: "/projet/src/outils.rs", ligne: 2, colonne: 8, finColonne: 9 },
  ]);
  const q = requetes(s, "textDocument/references")[0].params;
  expect(q.context.includeDeclaration).toBe(true);
  expect(q.position).toEqual({ line: 1, character: 13 });
});

test("REQ227_AC5_sans_identifiant_sous_le_curseur_aucune_requete_et_liste_vide", async () => {
  const { z } = onglet("src/main.rs", "\n\n");
  const s = await pret();
  const r = references(z.vue);
  expect(r.identifiant).toBe("");
  expect(await r.attente).toEqual([]);
  expect(requetes(s, "textDocument/references")).toHaveLength(0);
});

test("REQ227_AC1_Maj_F12_appelle_l_editeur_et_sans_serveur_references_rend_null", async () => {
  const demande = vi.fn();
  const z = zoneCode({ contenu: DOC, nom: "main.rs", langage: "rust", surReferences: demande });
  document.body.append(z);
  zones.push(z);
  touche(z, { key: "F12", code: "F12", keyCode: 123, shiftKey: true });
  expect(demande).toHaveBeenCalledTimes(1);
  expect(references(z.vue)).toBeNull();
});

// ---- REQ-228 : symboles du fichier et du projet ----

const plage = (l, c) => ({ start: { line: l, character: c }, end: { line: l, character: c + 3 } });

test("REQ228_AC1_AC4_symboles_du_fichier_forme_hierarchique_parent_garde_et_forme_plate_dans_l_ordre_du_fichier_sorte_en_mots", async () => {
  const { o } = onglet("src/main.rs", DOC);
  const s = await pret();
  expect(lsp.symbolesFichier({ ...o, cle: "inconnue" })).toBeNull();
  s.reponses["textDocument/documentSymbol"] = [
    { name: "Options", kind: 23, range: plage(0, 0), selectionRange: plage(0, 11), children: [{ name: "fois", kind: 8, range: plage(1, 0), selectionRange: plage(1, 4) }] },
    { name: "aide", kind: 12, range: plage(5, 0), selectionRange: plage(5, 3) },
  ];
  expect(await lsp.symbolesFichier(o)).toEqual([
    { nom: "Options", parent: undefined, sorte: 23, ligne: 0, colonne: 11 },
    { nom: "fois", parent: "Options", sorte: 8, ligne: 1, colonne: 4 },
    { nom: "aide", parent: undefined, sorte: 12, ligne: 5, colonne: 3 },
  ]);
  expect(requetes(s, "textDocument/documentSymbol")[0].params).toEqual({ textDocument: { uri: "file:///projet/src/main.rs" } });
  s.reponses["textDocument/documentSymbol"] = [
    { name: "main", kind: 12, location: { uri: "file:///projet/src/main.rs", range: plage(9, 3) } },
    { name: "fois", kind: 8, containerName: "Options", location: { uri: "file:///projet/src/main.rs", range: plage(1, 4) } },
  ];
  expect((await lsp.symbolesFichier(o)).map((x) => [x.nom, x.parent, x.ligne])).toEqual([["fois", "Options", 1], ["main", undefined, 9]]);
  expect([nomDeSorte(12), nomDeSorte(23), nomDeSorte(1), nomDeSorte(26)]).toEqual(["fonction", "structure", "fichier", "paramètre de type"]);
});

test("REQ228_AC2_symboles_du_projet_requete_aux_serveurs_prets_de_la_racine_hors_projet_exclu_et_null_sans_serveur", async () => {
  expect(lsp.symbolesProjet(undefined, "ai")).toBeNull();
  onglet("src/main.rs", DOC);
  const s = await pret();
  s.reponses["workspace/symbol"] = [
    { name: "aide", kind: 12, location: { uri: "file:///projet/src/outils.rs", range: plage(2, 7) } },
    { name: "ailleurs", kind: 12, location: { uri: "file:///hors/x.rs", range: plage(0, 0) } },
    { name: "sansPlage", kind: 12, location: { uri: "file:///projet/src/lib.rs" } },
  ];
  const r = await lsp.symbolesProjet("src/main.rs", "ai", (c) => c.startsWith("/projet/"));
  expect(r).toEqual([
    { nom: "aide", chemin: "/projet/src/outils.rs", sorte: 12, ligne: 2, colonne: 7 },
    { nom: "sansPlage", chemin: "/projet/src/lib.rs", sorte: 12, ligne: 0, colonne: 0 },
  ]);
  expect(requetes(s, "workspace/symbol")[0].params).toEqual({ query: "ai" });
  expect(lsp.symbolesProjet("../essai/x.rs", "ai")).toBeNull(); // pas de serveur pour cette racine
  expect(await lsp.symbolesProjet(undefined, "ai")).toHaveLength(3);
});

test("REQ229_AC4_AC3_les_diagnostics_suivent_les_publications_et_partent_avec_un_serveur_arrete_ou_libere", async () => {
  const prevenu = vi.fn();
  lsp.abonnerDiagnostics(prevenu);
  const publier = (s, uri, diagnostics) => s.recevoir({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
  const d = [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } }, severity: 1, message: "oups" }];
  const { o } = onglet("src/main.rs");
  const s = await pret();
  publier(s, "file:///projet/src/main.rs", d);
  expect(lsp.diagnostics().get("file:///projet/src/main.rs")).toHaveLength(1);
  expect(prevenu).toHaveBeenCalledTimes(1);
  // Liste vide : le fichier n'a plus de problème.
  publier(s, "file:///projet/src/main.rs", []);
  expect(lsp.diagnostics().size).toBe(0);
  // Coupure réseau : la liste reste telle quelle ; au retour, elle repart de zéro puis suit les publications.
  publier(s, "file:///projet/src/main.rs", d);
  s.close(false);
  expect(lsp.diagnostics().size).toBe(1);
  lsp.retourConnexion();
  await attendre(() => expect(sockets).toHaveLength(2));
  const s2 = await pret(sockets[1]);
  expect(lsp.diagnostics().size).toBe(0);
  // Le processus s'arrête (fermeture propre du serveur de Yaide) : ses problèmes partent, les abonnés sont prévenus.
  publier(s2, "file:///projet/src/main.rs", d);
  const avant = prevenu.mock.calls.length;
  s2.close(true);
  expect(lsp.diagnostics().size).toBe(0);
  expect(prevenu.mock.calls.length).toBe(avant + 1);
  // Plus aucun fichier du serveur ouvert dans la page : ses problèmes partent.
  lsp.retourConnexion();
  await attendre(() => expect(sockets).toHaveLength(3));
  const s3 = await pret(sockets[2]);
  publier(s3, "file:///projet/src/main.rs", d);
  expect(lsp.diagnostics().size).toBe(1);
  lsp.fermer(o);
  await attendre(() => expect(lsp.diagnostics().size).toBe(0));
});

// ---- REQ-235 : les commandes du LSP suivent le registre des raccourcis ----

/** Règle des raccourcis le temps de `corps`, puis les remet par défaut. */
async function avecRaccourcis(reglages, corps) {
  vi.stubGlobal("fetch", vi.fn(async (_u, o = {}) => new Response(o.body ?? "{}", { status: 200 })));
  try {
    for (const [id, t] of Object.entries(reglages)) await regler(id, t);
    await corps();
  } finally {
    for (const id of Object.keys(reglages)) await retablir(id);
    vi.unstubAllGlobals();
  }
}
const ctrlAlt = (lettre) => ({ key: lettre, code: `Key${lettre.toUpperCase()}`, keyCode: lettre.toUpperCase().charCodeAt(0), ctrlKey: true, altKey: true });

test("REQ235_AC3 Aller à la définition et à l'implémentation : la nouvelle touche part au serveur, l'ancienne non, dans l'éditeur ouvert et dans un éditeur créé ensuite", async () => {
  const premier = onglet("src/main.rs", DOC);
  const s = await pret();
  await avecRaccourcis({ definition: "Ctrl-Alt-d", implementation: "Ctrl-Alt-i" }, async () => {
    const second = onglet("src/lib.rs", DOC);
    await attendre(() => expect(s.methodes().filter((m) => m.method === "textDocument/didOpen")).toHaveLength(2));
    let n = 0;
    for (const { z } of [premier, second]) {
      touche(z, F12);
      touche(z, { ...F12, ctrlKey: true });
      await pause(30);
      expect(requetes(s, "textDocument/definition")).toHaveLength(n);
      expect(requetes(s, "textDocument/implementation")).toHaveLength(n);
      touche(z, ctrlAlt("d"));
      touche(z, ctrlAlt("i"));
      n += 1;
      await attendre(() => expect(requetes(s, "textDocument/definition")).toHaveLength(n));
      await attendre(() => expect(requetes(s, "textDocument/implementation")).toHaveLength(n));
    }
  });
});

test("REQ235_AC3 Trouver toutes les références : la nouvelle touche appelle l'éditeur, l'ancienne non, dans l'éditeur ouvert et dans un éditeur créé ensuite", async () => {
  const demande = vi.fn();
  const creer = () => {
    const z = zoneCode({ contenu: DOC, nom: "main.rs", langage: "rust", surReferences: demande });
    document.body.append(z);
    zones.push(z);
    return z;
  };
  const ouvert = creer();
  await avecRaccourcis({ references: "Ctrl-Alt-r" }, async () => {
    const ensuite = creer();
    let n = 0;
    for (const z of [ouvert, ensuite]) {
      touche(z, { key: "F12", code: "F12", keyCode: 123, shiftKey: true });
      expect(demande).toHaveBeenCalledTimes(n);
      touche(z, ctrlAlt("r"));
      expect(demande).toHaveBeenCalledTimes(++n);
    }
  });
});

test("REQ235_AC3 Complétion et Aide à la signature : les nouvelles touches ouvrent la liste et la bulle, les anciennes non ; la liste ouverte garde flèches, Entrée et Échap", async () => {
  const mots = "fn alpha() {}\nfn al";
  const premier = onglet("src/main.rs", mots);
  const s = await pret();
  s.reponses["textDocument/completion"] = { isIncomplete: false, items: [{ label: "alpha" }, { label: "alpine" }] };
  s.reponses["textDocument/signatureHelp"] = { signatures: [{ label: "alpha(a)", parameters: [{ label: "a" }] }], activeSignature: 0, activeParameter: 0 };
  const ctrlEspace = { key: " ", code: "Space", keyCode: 32, ctrlKey: true };
  await avecRaccourcis({ completion: "Ctrl-Alt-k", "aide-signature": "Ctrl-Alt-s" }, async () => {
    const second = onglet("src/lib.rs", mots);
    await attendre(() => expect(s.methodes().filter((m) => m.method === "textDocument/didOpen")).toHaveLength(2));
    for (const { z } of [premier, second]) {
      z.vue.dispatch({ selection: { anchor: z.vue.state.doc.length } });
      const comp = requetes(s, "textDocument/completion").length;
      const sig = requetes(s, "textDocument/signatureHelp").length;
      touche(z, ctrlEspace);
      touche(z, { ...ctrlEspace, shiftKey: true });
      await pause(30);
      expect(completionStatus(z.vue.state)).toBeNull();
      expect(requetes(s, "textDocument/completion")).toHaveLength(comp);
      expect(requetes(s, "textDocument/signatureHelp")).toHaveLength(sig);
      touche(z, ctrlAlt("s"));
      touche(z, ctrlAlt("k"));
      await attendre(() => expect(completionStatus(z.vue.state)).toBe("active"));
      expect(requetes(s, "textDocument/signatureHelp")).toHaveLength(sig + 1);
      expect(currentCompletions(z.vue.state).length).toBe(2);
      expect(selectedCompletionIndex(z.vue.state)).toBe(0);
      await pause(100); // la liste ignore les touches pendant son délai d'interaction
      touche(z, { key: "ArrowDown", keyCode: 40 });
      expect(selectedCompletionIndex(z.vue.state)).toBe(1);
      touche(z, { key: "Escape", keyCode: 27 });
      expect(completionStatus(z.vue.state)).toBeNull();
      touche(z, ctrlAlt("k"));
      await attendre(() => expect(completionStatus(z.vue.state)).toBe("active"));
      await pause(100);
      touche(z, { key: "Enter", keyCode: 13 });
      expect(z.vue.state.doc.toString()).toMatch(/fn alpha$/);
      expect(completionStatus(z.vue.state)).toBeNull();
      z.vue.dispatch({ changes: { from: 0, to: z.vue.state.doc.length, insert: mots }, selection: { anchor: mots.length } });
    }
  });
});
