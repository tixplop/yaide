import { LSPClient, LSPPlugin, Workspace, serverDiagnostics } from "@codemirror/lsp-client";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { adresseLsp, donnerConfianceLsp, lireEnvironnements } from "./api.js";
import { appliquer, cheminDeUri, horsDuProjet, lireEdition } from "./lsp-modifications.js";
import { estSous } from "./onglets-fichiers.js";
import { depuisProjet } from "./references.js";
import { afficher, retirer } from "./ui/toasts.js";
import { lister } from "./worktree.js";

// Serveur de langage et langage LSP d'un fichier, d'après son extension (REQ-223) : même table que `serveur_pour` côté Rust.
const PAR_EXTENSION = {
  rs: ["rust-analyzer", "rust"],
  js: ["typescript-language-server", "javascript"],
  mjs: ["typescript-language-server", "javascript"],
  cjs: ["typescript-language-server", "javascript"],
  jsx: ["typescript-language-server", "javascriptreact"],
  ts: ["typescript-language-server", "typescript"],
  mts: ["typescript-language-server", "typescript"],
  cts: ["typescript-language-server", "typescript"],
  tsx: ["typescript-language-server", "typescriptreact"],
  c: ["clangd", "c"],
  h: ["clangd", "c"],
  cc: ["clangd", "cpp"],
  cpp: ["clangd", "cpp"],
  cxx: ["clangd", "cpp"],
  hpp: ["clangd", "cpp"],
  hh: ["clangd", "cpp"],
  hxx: ["clangd", "cpp"],
  java: ["jdtls", "java"],
  py: ["pyright", "python"],
  pyi: ["pyright", "python"],
  go: ["gopls", "go"],
};

/**
 * `LSPClient` dont les rejets d'`initialize` sont rattrapés (REQ-223, AC-223-11) : serveur arrêté avant d'avoir répondu, `initializing` est rejeté et chaque `didOpen` ou `didChange`
 * en attente (`notification` enchaîne `initializing.then` sans `catch`) donnerait une « Erreur JavaScript » ; ici les messages sont abandonnés en silence.
 */
class ClientYaide extends LSPClient {
  connect(transport) {
    super.connect(transport);
    this.initializing.catch(() => {});
    return this;
  }
  notification(method, params) {
    if (!this.transport) return;
    this.initializing.then(() => this.transport.send(JSON.stringify({ jsonrpc: "2.0", method, params }))).catch(() => {});
  }
}

/** `{ serveur, languageId }` du fichier `chemin`, ou `null` : pas de serveur. */
export function serveurDe(chemin) {
  const ext = /\.([^./]+)$/.exec(chemin)?.[1];
  const s = ext && Object.hasOwn(PAR_EXTENSION, ext) ? PAR_EXTENSION[ext] : null;
  return s ? { serveur: s[0], languageId: s[1] } : null;
}

// Requête d'un symbole : une coupure devient une erreur portant `coupure: true`.
const demander = (client, methode, params) =>
  client.request(methode, params).catch((e) => {
    throw e?.message === "Client not connected" ? Object.assign(new Error("Connexion perdue."), { coupure: true }) : e;
  });
const GENRES = {
  definition: { methode: "textDocument/definition", capacite: "definitionProvider", aucun: "Aucune définition trouvée." },
  implementation: { methode: "textDocument/implementation", capacite: "implementationProvider", aucun: "Aucune implémentation trouvée." },
  type: { methode: "textDocument/typeDefinition", capacite: "typeDefinitionProvider", aucun: "Aucun type trouvé." },
};

/**
 * Va à la définition, à l'implémentation ou au type (`genre`) de l'identifiant en `pos` (REQ-226) : la première cible, dans cet éditeur ou dans l'onglet que `displayFile` ouvre,
 * le curseur dessus, la ligne au milieu, le focus dans l'éditeur. Aucune cible : toast « Aucune … trouvée. ». Rend `false` sans serveur relié ou sans cette capacité (rien ne se passe).
 */
export function aller(vue, genre, pos = vue.state.selection.main.head) {
  const plugin = LSPPlugin.get(vue);
  const g = GENRES[genre];
  if (!plugin || plugin.client.hasCapability(g.capacite) === false) return false;
  plugin.client.sync();
  return plugin.client
    .withMapping((mapping) =>
      plugin.client.request(g.methode, { textDocument: { uri: plugin.uri }, position: plugin.toPosition(pos) }).then(async (reponse) => {
        const cible = Array.isArray(reponse) ? reponse[0] : reponse;
        if (!cible) return afficher({ texte: g.aucun });
        const uri = cible.uri ?? cible.targetUri;
        const debut = (cible.range ?? cible.targetSelectionRange).start;
        const vueCible = uri === plugin.uri ? vue : await plugin.client.workspace.displayFile(uri);
        if (!vueCible) return;
        const p = mapping.getMapping(uri) ? mapping.mapPosition(uri, debut) : plugin.fromPosition(debut, vueCible.state.doc);
        vueCible.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: "center" }) });
        vueCible.focus();
      }),
    )
    .catch(() => {}) // coupure ou refus du serveur : rien ne change
    .then(() => true);
}

/**
 * Les références de l'identifiant sous le curseur de `vue`, déclaration comprise (REQ-227). Rend `null` sans serveur relié ou sans cette capacité,
 * sinon `{ identifiant, attente }` : `attente` donne `[{ chemin, ligne, colonne, finColonne }]` (chemin absolu, ligne et colonne depuis 1, `finColonne` seulement si la référence tient sur une ligne),
 * dans l'ordre des chemins puis du fichier, sans celles dont `dansProjet(chemin)` est faux. Rejet : une erreur portant `coupure: true` si la connexion est perdue, sinon l'erreur du serveur.
 * Sans identifiant sous le curseur, aucune requête : liste vide.
 */
export function references(vue, dansProjet = () => true) {
  const plugin = LSPPlugin.get(vue);
  if (!plugin || plugin.client.hasCapability("referencesProvider") === false) return null;
  const pos = vue.state.selection.main.head;
  const mot = vue.state.wordAt(pos);
  const identifiant = mot ? vue.state.sliceDoc(mot.from, mot.to) : "";
  if (!identifiant) return { identifiant, attente: Promise.resolve([]) };
  plugin.client.sync();
  const attente = demander(plugin.client, "textDocument/references", { textDocument: { uri: plugin.uri }, position: plugin.toPosition(pos), context: { includeDeclaration: true } })
    .then((reponse) => {
      const vues = new Set();
      return (reponse ?? [])
        .map((l) => ({ chemin: cheminDeUri(l.uri), debut: l.range.start, fin: l.range.end }))
        .filter((l) => dansProjet(l.chemin))
        .sort((a, b) => (a.chemin < b.chemin ? -1 : a.chemin > b.chemin ? 1 : a.debut.line - b.debut.line || a.debut.character - b.debut.character))
        .map((l) => ({ chemin: l.chemin, ligne: l.debut.line + 1, colonne: l.debut.character + 1, finColonne: l.fin.line === l.debut.line ? l.fin.character + 1 : undefined }))
        .filter((r) => {
          const cle = `${r.chemin}:${r.ligne}:${r.colonne}`;
          return !vues.has(cle) && vues.add(cle);
        });
    });
  return { identifiant, attente };
}

/** Vrai si `vue` est reliée à un serveur de langage qui sait renommer (`renameProvider`, REQ-230). */
export const peutRenommer = (vue) => LSPPlugin.get(vue)?.client.hasCapability("renameProvider") === true;

/**
 * Demande au serveur de renommer l'identifiant sous le curseur de `vue` en `nom` (`textDocument/rename`, REQ-230). Rend `null` sans serveur relié ou sans cette capacité, sinon une promesse de
 * `{ client, edition, fichiers: [{ chemin, nombre }] }` (`edition` : le `WorkspaceEdit` du serveur, à donner à `appliquerAuServeur` ; `fichiers` : chemins absolus, nombre de modifications ;
 * vide si le serveur ne propose rien). Rien n'est appliqué. Rejet : une erreur portant `coupure: true` si la connexion est perdue ; le message du serveur (objet `{ message }`) ;
 * ou une erreur dite à l'utilisateur si un fichier est hors du projet (`dansProjet(chemin)` faux) ou si l'édition crée, renomme ou supprime un fichier.
 */
export function renommer(vue, nom, dansProjet = () => true) {
  const plugin = LSPPlugin.get(vue);
  if (!plugin || !peutRenommer(vue)) return null;
  plugin.client.sync();
  return demander(plugin.client, "textDocument/rename", { textDocument: { uri: plugin.uri }, position: plugin.toPosition(vue.state.selection.main.head), newName: nom }).then((edition) => {
    const fichiers = lireEdition(edition);
    const dehors = horsDuProjet(fichiers, dansProjet);
    if (dehors) throw new Error(`${dehors} est hors du projet et de ses worktrees`);
    return { client: plugin.client, edition, fichiers: fichiers.map((f) => ({ chemin: f.chemin, nombre: f.modifications.length })) };
  });
}

/** Vrai si `vue` est reliée à un serveur de langage qui sait formater le document (`documentFormattingProvider`, REQ-233). */
export const peutFormater = (vue) => LSPPlugin.get(vue)?.client.hasCapability("documentFormattingProvider") === true;

/** Vrai si `vue` est reliée à un serveur de langage qui sait formater une plage (`documentRangeFormattingProvider`, REQ-233). */
export const peutFormaterSelection = (vue) => LSPPlugin.get(vue)?.client.hasCapability("documentRangeFormattingProvider") === true;

/**
 * Demande au serveur de formater `vue` (REQ-233) : le document (`textDocument/formatting`), ou avec `plage: true` la sélection, sans sélection la ligne du curseur
 * (`textDocument/rangeFormatting`). Options : `tabSize` 2, `insertSpaces` vrai. Rend `null` sans serveur relié ou sans la capacité, sinon une promesse de `{ client, mapping, edition }`
 * (`edition` : un `WorkspaceEdit` à donner à `appliquerAuServeur` avec `mapping`, sans modification si le serveur ne propose rien). Rien n'est appliqué. Rejet comme `renommer`.
 */
export function formater(vue, plage = false) {
  const plugin = LSPPlugin.get(vue);
  if (!plugin || !(plage ? peutFormaterSelection(vue) : peutFormater(vue))) return null;
  plugin.client.sync();
  const params = { textDocument: { uri: plugin.uri }, options: { tabSize: 2, insertSpaces: true } };
  if (plage) {
    const { from, to } = vue.state.selection.main;
    const ligne = vue.state.doc.lineAt(from);
    params.range = from === to ? { start: plugin.toPosition(ligne.from), end: plugin.toPosition(ligne.to) } : { start: plugin.toPosition(from), end: plugin.toPosition(to) };
  }
  // Sous `withMapping` : les frappes faites pendant la demande déplacent les positions de la réponse.
  return plugin.client.withMapping((mapping) =>
    demander(plugin.client, plage ? "textDocument/rangeFormatting" : "textDocument/formatting", params).then((modifications) => {
      plugin.client.sync();
      return { client: plugin.client, mapping, edition: { changes: { [plugin.uri]: modifications ?? [] } } };
    }),
  );
}

/** Vrai si `vue` est reliée à un serveur de langage qui propose des actions de code (`codeActionProvider`, REQ-231). */
export const peutActions = (vue) => LSPPlugin.get(vue)?.client.hasCapability("codeActionProvider") === true;

const GRAVITES = { error: 1, warning: 2, info: 3, hint: 4 };

/**
 * Les actions de code du serveur de `vue` (`textDocument/codeAction`, REQ-231, REQ-232) : pour la sélection ou la place du curseur, avec les diagnostics qui la touchent ;
 * avec `only` (liste de sortes), pour le document entier. Rend `null` sans serveur relié ou sans cette capacité, sinon une promesse de `[{ titre, client, brute }]` : la préférée en premier,
 * dans l'ordre du serveur sinon, sans les désactivées. `brute` : l'action ou la commande du serveur, à donner à `executer`. Rejet comme `renommer`.
 */
export function actions(vue, { only } = {}) {
  const plugin = LSPPlugin.get(vue);
  if (!plugin || !peutActions(vue)) return null;
  plugin.client.sync();
  const { doc, selection } = vue.state;
  const { from, to } = only ? { from: 0, to: doc.length } : selection.main;
  const diagnostics = [];
  if (!only) forEachDiagnostic(vue.state, (d, f, t) => f <= to && t >= from && diagnostics.push({ range: { start: plugin.toPosition(f), end: plugin.toPosition(t) }, severity: GRAVITES[d.severity], message: d.message }));
  const params = { textDocument: { uri: plugin.uri }, range: { start: plugin.toPosition(from), end: plugin.toPosition(to) }, context: { diagnostics, ...(only && { only }) } };
  return demander(plugin.client, "textDocument/codeAction", params).then((reponse) => {
    const liste = (reponse ?? []).filter((a) => !a.disabled).map((brute) => ({ titre: brute.title, client: plugin.client, brute }));
    return [...liste.filter((a) => a.brute.isPreferred), ...liste.filter((a) => !a.brute.isPreferred)];
  });
}

/** Le toast d'un échec de demande au serveur : coupure, ou « `prefixe` : <message du serveur>. » (`prefixe` : « Renommage impossible », « Action impossible »). */
export function toastEchec(prefixe, e) {
  afficher({ texte: e?.coupure ? "Connexion perdue. Réessayez au retour." : `${prefixe} : ${String(e?.message ?? e).replace(/\.$/, "")}.`, variante: "erreur" });
}

/**
 * Exécute une action rendue par `actions` : complétée par `codeAction/resolve` si elle n'a ni modification ni commande et que le serveur le propose, sa modification appliquée
 * par `appliquerAuServeur` (celui de `creerLsp`), puis sa commande envoyée (`workspace/executeCommand` ; les modifications que le serveur demande alors sont appliquées par la page).
 * Rend `false` si la modification est refusée (`appliquerAuServeur` a déjà dit pourquoi), sinon `true`. Rejet comme `renommer` (à dire par `toastEchec`).
 */
export async function executer({ client, brute }, appliquerAuServeur) {
  let action = typeof brute.command === "string" ? { title: brute.title, command: brute } : brute;
  if (!action.edit && !action.command && client.serverCapabilities?.codeActionProvider?.resolveProvider) action = await demander(client, "codeAction/resolve", action);
  if (action.edit && !(await appliquerAuServeur(client, action.edit)).applied) return false;
  if (action.command) await demander(client, "workspace/executeCommand", { command: action.command.command, arguments: action.command.arguments });
  return true;
}

const SORTES = ["fichier", "module", "espace de noms", "paquet", "classe", "méthode", "propriété", "champ", "constructeur", "énumération", "interface", "fonction", "variable", "constante", "chaîne", "nombre", "booléen", "tableau", "objet", "clé", "null", "membre d'énumération", "structure", "évènement", "opérateur", "paramètre de type"];
/** La sorte d'un symbole (1 à 26 du protocole) en mots. */
export const nomDeSorte = (k) => SORTES[k - 1] ?? "symbole";

const depart = (r) => r?.start ?? { line: 0, character: 0 };

// `documentSymbol`, forme hiérarchique (`DocumentSymbol`, parent gardé) ou plate (`SymbolInformation`), en liste plate dans l'ordre du fichier.
function aplatirSymboles(reponse) {
  const sortie = [];
  const visiter = (liste, parent) => {
    for (const s of liste) {
      if (s.location) {
        const d = depart(s.location.range);
        sortie.push({ nom: s.name, parent: s.containerName || undefined, sorte: s.kind, ligne: d.line, colonne: d.character });
      } else {
        const d = depart(s.selectionRange ?? s.range);
        sortie.push({ nom: s.name, parent, sorte: s.kind, ligne: d.line, colonne: d.character });
        visiter(s.children ?? [], s.name);
      }
    }
  };
  visiter(reponse ?? [], undefined);
  return sortie.sort((a, b) => a.ligne - b.ligne || a.colonne - b.colonne);
}

const BALISES_ACTIVES = "script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,svg,math,audio,video,source,template,frame,frameset";

/** Le HTML d'une documentation du serveur, sans balise active : ni script, ni gestionnaire d'événement, ni adresse `javascript:` ; une image devient son texte de remplacement. */
export function sanitizeHTML(html) {
  const modele = document.createElement("template"); // inerte : rien ne s'exécute ni ne se charge
  modele.innerHTML = html;
  for (const el of modele.content.querySelectorAll(BALISES_ACTIVES)) el.remove();
  for (const img of modele.content.querySelectorAll("img")) img.replaceWith(document.createTextNode(img.getAttribute("alt") ?? ""));
  for (const el of modele.content.querySelectorAll("*")) {
    for (const a of [...el.attributes]) if (a.name !== "class" && !(a.name === "href" && el.localName === "a")) el.removeAttribute(a.name);
    if (el.localName !== "a") continue;
    if (/^https?:/i.test(el.getAttribute("href") ?? "")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    } else el.removeAttribute("href");
  }
  return modele.innerHTML;
}

/** Plusieurs fichiers dans le client ; le premier éditeur d'un fichier est celui dont les changements partent au serveur. */
class EspaceYaide extends Workspace {
  constructor(client, afficherFichier) {
    super(client);
    this.files = [];
    this.versions = Object.create(null);
    this.afficherFichier = afficherFichier;
    this.hors = false;
  }
  prochaine(uri) {
    return (this.versions[uri] = (this.versions[uri] ?? -1) + 1);
  }
  syncFiles() {
    const mises = [];
    if (this.hors) return mises;
    for (const file of this.files) {
      const vue = file.view;
      const plugin = LSPPlugin.get(vue);
      if (!plugin || plugin.unsyncedChanges.empty) continue;
      mises.push({ file, changes: plugin.unsyncedChanges, prevDoc: file.doc });
      file.doc = vue.state.doc;
      file.version = this.prochaine(file.uri);
      plugin.clear();
    }
    return mises;
  }
  openFile(uri, languageId, vue) {
    if (this.getFile(uri)) return; // un second éditeur du même fichier n'envoie rien au serveur
    const file = { uri, languageId, version: this.prochaine(uri), doc: vue.state.doc, view: vue, getView: () => file.view };
    this.files.push(file);
    this.client.didOpen(file);
  }
  closeFile(uri, vue) {
    const file = this.getFile(uri);
    if (file?.view !== vue) return;
    this.files = this.files.filter((f) => f !== file);
    this.client.didClose(uri);
  }
  // Au retour de la connexion, le serveur reçoit `didOpen` avec le texte d'aujourd'hui : rien de ce qui s'est écrit pendant la coupure ne part en `didChange`.
  connected() {
    this.hors = false;
    for (const file of this.files) {
      const vue = file.view;
      const plugin = LSPPlugin.get(vue);
      if (!plugin) continue;
      file.doc = vue.state.doc;
      file.version = this.prochaine(file.uri);
      plugin.clear();
    }
    super.connected();
  }
  disconnected() {
    this.hors = true;
  }
  displayFile(uri) {
    return this.afficherFichier(uri);
  }
}

const environnementParDefaut = async () => {
  const r = await lireEnvironnements();
  return r.environnements?.find((e) => e.defaut)?.nom ?? "";
};

/**
 * Les serveurs de langage de la page (REQ-223, REQ-224, REQ-225, DEC-139) : une WebSocket et un `LSPClient` par (racine, serveur), partagés par tous les onglets de la page.
 * `ouvrir({ chemin, zone })` : un onglet de code s'y relie ; `zone.definirLsp({ client, uri, languageId })` reçoit les aides quand le serveur est prêt. `fermer(onglet)` le libère.
 * `retourConnexion()` : relance les connexions perdues. `diagnostics()` : les diagnostics de tous les fichiers, tels que le serveur les publie.
 * `ouvrirSocket`, `environnement`, `racines` (worktrees) et `afficherFichier(uri)` (un onglet de Yaide, rend l'éditeur ou `null`) s'injectent pour les tests.
 */
export function creerLsp({ ouvrirSocket = (url) => new WebSocket(url), environnement = environnementParDefaut, racines = () => lister().map((w) => w.chemin), afficherFichier = async () => null, donnerConfiance = donnerConfianceLsp } = {}) {
  let affichage = afficherFichier;
  let projet = "";
  const entrees = new Map();
  const abonnes = new Set();
  const erreurs = new Set(); // programmes dont le toast d'échec est affiché
  let confiance = "aucune"; // la question de confiance de la page (REQ-290) : "aucune", "posee" ou "refusee"
  const abonnesConfiance = new Set();
  const changerConfiance = (etat) => {
    if (etat === confiance) return;
    confiance = etat;
    abonnesConfiance.forEach((f) => f());
  };

  const cause = (p) => `installation:${p}`;
  function message(m) {
    const p = m.programme;
    if (!p) return;
    // Pas de ligne au journal : le serveur l'a déjà écrite, une fois pour toutes les pages.
    if (m.yaide === "installation") {
      if (erreurs.delete(p)) retirer(cause(p));
      afficher({ texte: `Installation de ${p}…`, cause: cause(p), journal: false, progression: m.progression });
    } else if (m.yaide === "installe") {
      retirer(cause(p));
      afficher({ texte: `${p} est installé.`, variante: "succes", journal: false });
    } else if (m.yaide === "echec") {
      retirer(cause(p));
      erreurs.add(p);
      afficher({ texte: `Installation de ${p} impossible : ${m.raison}.`, variante: "erreur", cause: cause(p), journal: false });
    }
  }

  const racineDe = (chemin) => racines().filter((r) => r && estSous(chemin, r)).sort((a, b) => b.length - a.length)[0] ?? "";
  const relatif = (e, chemin) => (e.racine ? chemin.slice(e.racine.length + 1) : chemin);
  const uriDe = (e, chemin) => `${e.racineUri.replace(/\/$/, "")}/${relatif(e, chemin).split("/").map(encodeURIComponent).join("/")}`;

  // Le projet est la racine qu'un serveur annonce (`pret`), un worktree aussi.
  const dansProjet = (chemin) => racines().some((r) => r && estSous(chemin, r)) || [...entrees.values()].some((e) => e.racineUri && estSous(chemin, cheminDeUri(e.racineUri)));

  /**
   * Applique le `WorkspaceEdit` `edition` demandé par le serveur de `client` (`workspace/applyEdit`) ou rendu à une requête de la page (T-557, T-558) : rien n'est appliqué si un fichier
   * est hors du projet et de ses worktrees, ou si l'édition fait autre chose que modifier du texte. Rend `{ applied }` ; sinon un toast dit pourquoi. `mapping` : celui de la requête ; sinon un neuf.
   */
  async function appliquerAuServeur(client, edition, mapping) {
    const refus = (raison) => {
      afficher({ texte: `Renommage impossible : ${raison}.`, variante: "erreur" });
      return { applied: false, raison };
    };
    try {
      const fichiers = lireEdition(edition);
      const dehors = horsDuProjet(fichiers, dansProjet);
      if (dehors) return refus(`${dehors} est hors du projet et de ses worktrees`);
      // Les routes de fichiers partent du projet, jamais d'un worktree (`../essai/src/x.rs`).
      const racine = projet || [...entrees.values()].find((e) => e.racine === "" && e.racineUri)?.racineUri;
      const relatif = (c) => (racine ? depuisProjet(c, projet || cheminDeUri(racine)) ?? c : c);
      const faits = mapping ? await appliquer(client, mapping, fichiers, relatif) : await client.withMapping((m) => appliquer(client, m, fichiers, relatif));
      return { applied: true, fichiers: faits };
    } catch (err) {
      if (err?.coupure) {
        afficher({ texte: "Connexion perdue. Réessayez au retour.", variante: "erreur" });
        return { applied: false, raison: err.message };
      }
      return refus(String(err?.message ?? err).replace(/\.$/, ""));
    }
  }

  function nouveauClient(e) {
    return new ClientYaide({
      rootUri: e.racineUri,
      timeout: 5000,
      // Ce que Yaide sait faire (DEC-140) : des modifications de texte, jamais de création, renommage ou suppression de fichier.
      extensions: [
        serverDiagnostics(),
        {
          clientCapabilities: {
            workspace: { applyEdit: true, workspaceEdit: { documentChanges: true } },
            textDocument: {
              codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports"] } }, isPreferredSupport: true, disabledSupport: true, resolveSupport: { properties: ["edit"] }, dataSupport: true },
              rangeFormatting: {},
            },
          },
        },
      ],
      sanitizeHTML,
      workspace: (c) =>
        // Chemin absolu de la cible : l'éditeur le rend relatif au projet, ou le refuse (hors du projet et de ses worktrees).
        new EspaceYaide(c, async (uri) => affichage(cheminDeUri(uri))),
      notificationHandlers: {
        // Garde les diagnostics de tous les fichiers (le panneau « Problèmes ») ; les informations et indications ne sont pas montrées dans l'éditeur. Rend `false` : `serverDiagnostics` fait le reste.
        "textDocument/publishDiagnostics": (_c, params) => {
          if (params.diagnostics?.length) e.diagnostics.set(params.uri, params.diagnostics);
          else e.diagnostics.delete(params.uri);
          abonnes.forEach((f) => f());
          params.diagnostics = (params.diagnostics ?? []).filter((d) => (d.severity ?? 1) <= 2);
          return false;
        },
      },
    });
  }

  function equiper(e, onglet) {
    if (onglet.equipe) return;
    onglet.equipe = true;
    onglet.zone.definirLsp({ client: e.client, uri: uriDe(e, onglet.chemin), languageId: onglet.languageId });
  }

  function pret(e, ws, racineUri) {
    e.racineUri = racineUri;
    e.etat = "pret";
    // Accord donné dans une autre page : la question part, les autres onglets se relient.
    if (confiance !== "aucune") {
      changerConfiance("aucune");
      retourConnexion();
    }
    // Reconnexion : les problèmes d'avant la coupure partent avant les nouvelles publications.
    if (e.diagnostics.size) {
      e.diagnostics.clear();
      abonnes.forEach((f) => f());
    }
    e.client ??= nouveauClient(e);
    const handlers = new Set();
    e.recu = (donnees) => handlers.forEach((h) => h(donnees));
    e.client.connect({
      send: (m) => {
        if (ws.readyState === 1) ws.send(m); // coupée : le message se perd, l'onglet marche comme avant
      },
      subscribe: (h) => handlers.add(h),
      unsubscribe: (h) => handlers.delete(h),
    });
    for (const onglet of e.onglets) equiper(e, onglet);
  }

  // `propre` : le serveur de Yaide a fermé la WebSocket (le processus s'est arrêté) ; une coupure réseau garde la liste des problèmes telle quelle.
  function perdu(e, ws, propre) {
    if (ws !== e.ws) return;
    if (e.etat === "pret") e.client.disconnect();
    e.etat = "ferme";
    // Serveur arrêté : ses problèmes partent (le panneau « Problèmes », REQ-229).
    if (propre && e.diagnostics.size) {
      e.diagnostics.clear();
      abonnes.forEach((f) => f());
    }
  }

  async function connecter(e) {
    e.etat = "connexion";
    e.env = await environnement().catch(() => "");
    if (e.etat !== "connexion" || !e.onglets.size) return;
    const ws = ouvrirSocket(adresseLsp([...e.onglets].at(-1).chemin, e.env));
    e.ws = ws;
    ws.onmessage = (ev) => {
      if (ws !== e.ws || typeof ev.data !== "string") return;
      if (ev.data.includes('"yaide"')) {
        let m = null;
        try {
          m = JSON.parse(ev.data);
        } catch {
          // pas du JSON : transmis tel quel
        }
        if (m?.yaide === "confiance") {
          // Pas d'accord : la WebSocket est oubliée, sa fermeture n'annule pas une reconnexion déjà demandée.
          e.etat = "ferme";
          e.ws = null;
          if (confiance === "aucune") changerConfiance("posee");
          return;
        }
        if (m?.yaide) return m.yaide === "pret" ? pret(e, ws, m.racine) : message(m);
      }
      // `LSPClient` répondrait « méthode inconnue » : la page applique elle-même (DEC-140).
      if (ev.data.includes('"workspace/applyEdit"') && e.client) {
        let m = null;
        try {
          m = JSON.parse(ev.data);
        } catch {
          // pas du JSON : transmis tel quel
        }
        if (m?.method === "workspace/applyEdit" && m.id !== undefined) {
          appliquerAuServeur(e.client, m.params?.edit).then(({ applied }) => ws.readyState === 1 && ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { applied } })));
          return;
        }
      }
      e.recu?.(ev.data);
    };
    ws.onclose = (ev) => perdu(e, ws, ev?.wasClean === true);
    ws.onerror = () => {};
  }

  function retourConnexion() {
    for (const e of entrees.values()) if (e.etat === "ferme" && e.onglets.size) connecter(e);
  }

  return {
    ouvrir({ chemin, zone }) {
      const s = serveurDe(chemin);
      if (!s) return null;
      const racine = racineDe(chemin);
      const cle = `${racine}\0${s.serveur}`;
      let e = entrees.get(cle);
      if (!e) {
        e = { cle, racine, etat: "ferme", onglets: new Set(), diagnostics: new Map() };
        entrees.set(cle, e);
      }
      const onglet = { chemin, zone, languageId: s.languageId, equipe: false, cle };
      e.onglets.add(onglet);
      if (e.etat === "pret") equiper(e, onglet);
      else if (e.etat === "ferme") connecter(e);
      return onglet;
    },
    fermer(onglet) {
      const e = entrees.get(onglet.cle);
      if (!e?.onglets.delete(onglet)) return;
      if (onglet.equipe) onglet.zone.definirLsp(null);
      onglet.equipe = false;
      if (e.onglets.size) return;
      // Après `didClose`, que le client envoie à la tâche suivante.
      setTimeout(() => {
        if (e.onglets.size || entrees.get(e.cle) !== e) return;
        entrees.delete(e.cle);
        if (e.etat === "pret") e.client.disconnect();
        e.etat = "ferme";
        e.ws?.close();
        abonnes.forEach((f) => f());
      }, 0);
    },
    /** L'éditeur de la page donne ici `afficherFichier` : ouvrir (ou reprendre) l'onglet d'un fichier du projet. */
    definirAffichage(f) {
      affichage = f;
    },
    /** `chemin` : le chemin absolu du projet, d'où partent les routes de fichiers (REQ-230, REQ-231). */
    definirProjet(chemin) {
      projet = chemin;
    },
    /** Vrai si l'onglet `onglet` (rendu par `ouvrir`) a ses aides : son serveur est prêt (REQ-226). */
    relie(onglet) {
      return Boolean(onglet?.equipe && entrees.get(onglet.cle)?.etat === "pret");
    },
    /**
     * Les symboles du fichier de l'onglet `onglet` (rendu par `ouvrir`), REQ-228 : `null` sans serveur relié, sinon une promesse de `[{ nom, parent, sorte, ligne, colonne }]`
     * dans l'ordre du fichier (`sorte` du protocole, `ligne` et `colonne` depuis 0). Rejet : une erreur portant `coupure: true` si la connexion est perdue.
     */
    symbolesFichier(onglet) {
      const e = entrees.get(onglet?.cle);
      if (!onglet?.equipe || e?.etat !== "pret") return null;
      if (e.client.hasCapability("documentSymbolProvider") === false) return Promise.resolve([]);
      e.client.sync();
      return demander(e.client, "textDocument/documentSymbol", { textDocument: { uri: uriDe(e, onglet.chemin) } }).then(aplatirSymboles);
    },
    /**
     * Les symboles du projet pour `texte` (`workspace/symbol`), REQ-228 : demandés aux serveurs prêts de la racine de `chemin` (tous sans `chemin`) ; `null` si aucun.
     * Rend une promesse de `[{ nom, chemin (absolu), sorte, ligne, colonne }]` dans l'ordre du serveur, sans les symboles dont `dansProjet(chemin)` est faux.
     */
    symbolesProjet(chemin, texte, dansProjet = () => true) {
      const racine = chemin === undefined ? undefined : racineDe(chemin);
      const cibles = [...entrees.values()].filter((e) => e.etat === "pret" && (racine === undefined || e.racine === racine) && e.client.hasCapability("workspaceSymbolProvider") !== false);
      if (!cibles.length) return null;
      return Promise.all(cibles.map((e) => demander(e.client, "workspace/symbol", { query: texte }))).then((reponses) =>
        reponses
          .flatMap((r) => r ?? [])
          .map((s) => {
            const d = depart(s.location.range);
            return { nom: s.name, chemin: cheminDeUri(s.location.uri), sorte: s.kind, ligne: d.line, colonne: d.character };
          })
          .filter((s) => dansProjet(s.chemin)),
      );
    },
    appliquerAuServeur,
    retourConnexion,
    /** L'état de la question de confiance (REQ-290) : `"aucune"`, `"posee"` ou `"refusee"` (jusqu'au rechargement de la page). */
    confiance: () => confiance,
    abonnerConfiance(f) {
      abonnesConfiance.add(f);
      return () => abonnesConfiance.delete(f);
    },
    /** « Pas maintenant » : la question ne revient pas avant le prochain chargement de la page. */
    refuserConfiance() {
      if (confiance === "posee") changerConfiance("refusee");
    },
    /** « Faire confiance » : rend `{}` (la question part, les onglets se relient), `{ cause, message }` ou `{ coupure: true }`. */
    async accorderConfiance() {
      const r = await donnerConfiance();
      if (!r.coupure && !r.message) {
        changerConfiance("aucune");
        retourConnexion();
      }
      return r;
    },
    /** `Map` uri → diagnostics du serveur (`severity`, `range`, `message`…), de tous les fichiers de tous les serveurs. */
    diagnostics() {
      return new Map([...entrees.values()].flatMap((e) => [...e.diagnostics]));
    },
    abonnerDiagnostics(f) {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
  };
}

export const lsp = creerLsp();
