import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { zoneCode } from "./ui/zone-code.js";
import { zoneToasts } from "./ui/toasts.js";
import { lignes, reinitialiser } from "./journal.js";
import { creerLsp, sanitizeHTML, serveurDe } from "./lsp.js";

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
    sockets.push(this);
  }
  send(m) {
    this.envoyes.push(m);
    const msg = JSON.parse(m);
    if (msg.method === "initialize") this.repondre(msg.id, { capabilities: { textDocumentSync: 1 } });
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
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

beforeEach(() => {
  sockets = [];
  zones = [];
  reinitialiser();
  document.body.replaceChildren();
  zone = zoneToasts();
  document.body.append(zone);
  lsp = creerLsp({ ouvrirSocket: (u) => new FauxSocket(u), environnement: async () => "", racines: () => ["../essai"] });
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
