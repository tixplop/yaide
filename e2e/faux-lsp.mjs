// Faux serveur de langage des tests de navigateur (REQ-223, REQ-225) : sans dépendance, LSP sur stdin/stdout.
// Silencieux par défaut : capacités vides, aucune publication. Avec FAUX_LSP_RICHE=1 :
//   diagnostics recalculés à chaque `didOpen` et `didChange`, d'après le texte : `foo` erreur, `bar` avertissement, `baz` information, `qux` indication ;
//   complétion « alpha », « beta » ; survol d'un mot (sauf `baz` et `qux`) : markdown avec `<script>` et `<img onerror>` ;
//   définition, implémentation et type d'un mot : sa ligne `fn <mot>` du même fichier, sinon `outils` → `src/outils.rs`, ligne 3, colonne 8 (REQ-226) ;
//   références d'un mot : toutes ses occurrences dans les fichiers ouverts, déclaration comprise (REQ-227) ;
//   symboles d'un fichier ouvert : ses `struct X` (sorte 23) et `fn x` (sorte 12), de noms hiérarchiques à plat ; symboles du projet : les `fn x` des `src/*.rs` du disque dont le nom contient la requête (REQ-228) ;
//   `src/outils.rs`, quand il n'est pas ouvert : un avertissement en 4:9, publié avec les diagnostics de tout autre fichier (REQ-229) ;
//   aide à la signature de `f(a: i32, b: i32)`, le paramètre en cours selon les virgules après la dernière parenthèse ouvrante.
// FAUX_LSP_CAPACITES (JSON) : capacités ajoutées à celles de `initialize` ; FAUX_LSP_REPONSES (JSON) : méthode → résultat rendu, ou { erreur: message } (REQ-230, REQ-231) ;
//   `workspace/executeCommand` dont le premier argument est un `WorkspaceEdit` envoie `workspace/applyEdit` avec lui, note la réponse reçue ({ method: "reponse", params: { id, result } }), puis répond à la commande.
// FAUX_LSP_TEMOIN : fichier où chaque message reçu est noté, une ligne JSON.
import fs from "node:fs";

// Commande de version d'un programme du `PATH` (DEC-143) : une ligne, code 0, rien de noté.
if (["--version", "version"].includes(process.argv[2])) {
  console.log("faux-lsp 1.0");
  process.exit(0);
}

const CAPACITES = JSON.parse(process.env.FAUX_LSP_CAPACITES ?? "{}");
const riche = process.env.FAUX_LSP_RICHE === "1";
const TEMOIN = process.env.FAUX_LSP_TEMOIN;
const envoyer = (m) => {
  const corps = JSON.stringify({ jsonrpc: "2.0", ...m });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(corps)}\r\n\r\n${corps}`);
};
const docs = new Map();
const MOTS = { foo: [1, "cannot find value `foo` in this scope"], bar: [2, "unused variable: `bar`"], baz: [3, "information sur `baz`"], qux: [4, "indication sur `qux`"] };

function publier(uri) {
  const diagnostics = [];
  docs.get(uri).split("\n").forEach((texte, line) => {
    for (const m of texte.matchAll(/\w+/g)) {
      const d = MOTS[m[0]];
      if (d) diagnostics.push({ range: { start: { line, character: m.index }, end: { line, character: m.index + m[0].length } }, severity: d[0], message: d[1] });
    }
  });
  envoyer({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
  // Un serveur qui analyse aussi les fichiers fermés : `src/outils.rs` (non ouvert) a un avertissement en 4:9 (REQ-229).
  if (!uri.endsWith("/src/outils.rs")) {
    const outils = uri.replace(/\/[^/]*$/, "/outils.rs");
    envoyer({ method: "textDocument/publishDiagnostics", params: { uri: outils, diagnostics: [{ range: { start: { line: 3, character: 8 }, end: { line: 3, character: 12 } }, severity: 2, message: "unused variable: `vide`" }] } });
  }
}

function mot({ textDocument, position }) {
  const ligne = docs.get(textDocument.uri)?.split("\n")[position.line] ?? "";
  for (const m of ligne.matchAll(/\w+/g)) if (m.index <= position.character && position.character <= m.index + m[0].length) return { texte: m[0], de: m.index, a: m.index + m[0].length };
  return null;
}

function definition({ textDocument, position }) {
  const w = mot({ textDocument, position });
  if (!w) return null;
  const ligne = docs.get(textDocument.uri).split("\n").findIndex((t) => t.startsWith(`fn ${w.texte}`));
  if (ligne >= 0) return [{ uri: textDocument.uri, range: { start: { line: ligne, character: 3 }, end: { line: ligne, character: 3 + w.texte.length } } }];
  if (w.texte !== "outils") return null;
  return [{ uri: textDocument.uri.replace(/[^/]*$/, "outils.rs"), range: { start: { line: 2, character: 7 }, end: { line: 2, character: 13 } } }];
}

function references({ textDocument, position }) {
  const w = mot({ textDocument, position });
  if (!w) return [];
  const trouvees = [];
  for (const [uri, texte] of docs)
    texte.split("\n").forEach((ligne, line) => {
      for (const m of ligne.matchAll(/\w+/g)) if (m[0] === w.texte) trouvees.push({ uri, range: { start: { line, character: m.index }, end: { line, character: m.index + m[0].length } } });
    });
  return trouvees;
}

const symbole = (texte, line, m) => ({ name: m[2], kind: m[1] === "struct" ? 23 : 12, range: { start: { line, character: 0 }, end: { line, character: texte.length } }, selectionRange: { start: { line, character: m.index + m[0].length - m[2].length }, end: { line, character: m.index + m[0].length } } });

function symbolesFichier({ textDocument }) {
  const sortie = [];
  (docs.get(textDocument.uri) ?? "").split("\n").forEach((texte, line) => {
    const m = /(?:pub )?(struct|fn) (\w+)/.exec(texte);
    if (m) sortie.push(symbole(texte, line, m));
  });
  return sortie;
}

function symbolesProjet({ query }, racine) {
  const dossier = new URL("src", `${racine.replace(/\/$/, "")}/`).pathname;
  const sortie = [];
  for (const nom of fs.readdirSync(dossier).filter((n) => n.endsWith(".rs")).sort()) {
    const uri = `${racine.replace(/\/$/, "")}/src/${nom}`;
    fs.readFileSync(`${dossier}/${nom}`, "utf8").split("\n").forEach((texte, line) => {
      const m = /(?:pub )?(fn) (\w+)/.exec(texte);
      if (m && m[2].toLowerCase().includes(query.toLowerCase())) sortie.push({ name: m[2], kind: 12, location: { uri, range: symbole(texte, line, m).selectionRange } });
    });
  }
  return sortie;
}

function signature({ textDocument, position }) {
  const lignes = docs.get(textDocument.uri).split("\n").slice(0, position.line + 1);
  lignes[lignes.length - 1] = lignes.at(-1).slice(0, position.character);
  const avant = lignes.join("\n");
  const ouvrante = avant.lastIndexOf("(");
  if (ouvrante < 0) return null;
  const actif = (avant.slice(ouvrante).match(/,/g) ?? []).length;
  return { signatures: [{ label: "f(a: i32, b: i32)", parameters: [{ label: "a: i32" }, { label: "b: i32" }] }], activeSignature: 0, activeParameter: actif };
}

const REPONSES = JSON.parse(process.env.FAUX_LSP_REPONSES ?? "{}");
const commandes = new Map(); // id de l'applyEdit → id de la commande en attente

let racine = "";
function repondre(m) {
  if (m.method in REPONSES) return REPONSES[m.method];
  switch (m.method) {
    case "initialize":
      racine = m.params.rootUri ?? "";
      return {
        capabilities: riche
          ? { textDocumentSync: 1, completionProvider: { triggerCharacters: ["."] }, hoverProvider: true, definitionProvider: true, implementationProvider: true, typeDefinitionProvider: true, referencesProvider: true, documentSymbolProvider: true, workspaceSymbolProvider: true, signatureHelpProvider: { triggerCharacters: ["(", ","] }, ...CAPACITES }
          : CAPACITES,
      };
    case "shutdown":
      return null;
    case "textDocument/completion":
      return { isIncomplete: false, items: [{ label: "alpha", detail: "fn() -> i32", documentation: { kind: "markdown", value: "Premier choix" } }, { label: "beta", detail: "fn()" }] };
    case "textDocument/hover": {
      const w = mot(m.params);
      if (!w || w.texte === "baz" || w.texte === "qux") return null;
      const range = { start: { line: m.params.position.line, character: w.de }, end: { line: m.params.position.line, character: w.a } };
      return { contents: { kind: "markdown", value: `\`\`\`rust\nfn ${w.texte}()\n\`\`\`\n\nPoint d'entrée **riche** <script>window.__pwn = 1</script><img src="x" alt="logo" onerror="window.__pwn = 2">` }, range };
    }
    case "textDocument/definition":
    case "textDocument/implementation":
    case "textDocument/typeDefinition":
      return definition(m.params);
    case "textDocument/references":
      return references(m.params);
    case "textDocument/documentSymbol":
      return symbolesFichier(m.params);
    case "workspace/symbol":
      return symbolesProjet(m.params, racine);
    case "textDocument/signatureHelp":
      return signature(m.params);
    default:
      return null;
  }
}

function traiter(m) {
  if (m.method === undefined && m.id !== undefined && commandes.has(m.id)) {
    if (TEMOIN) fs.appendFileSync(TEMOIN, JSON.stringify({ method: "reponse", params: { id: m.id, result: m.result } }) + "\n");
    envoyer({ id: commandes.get(m.id), result: null });
    commandes.delete(m.id);
    return;
  }
  if (TEMOIN) fs.appendFileSync(TEMOIN, JSON.stringify({ method: m.method, params: m.params }) + "\n");
  if (m.method === "exit") process.exit(0);
  if (m.method === "textDocument/didOpen") docs.set(m.params.textDocument.uri, m.params.textDocument.text);
  if (m.method === "textDocument/didChange") docs.set(m.params.textDocument.uri, m.params.contentChanges.at(-1).text);
  if (m.method === "textDocument/didClose") docs.delete(m.params.textDocument.uri);
  if (riche && (m.method === "textDocument/didOpen" || m.method === "textDocument/didChange")) publier(m.params.textDocument.uri);
  if (m.id === undefined || m.method === undefined) return;
  if (m.method === "workspace/executeCommand" && m.params?.arguments?.[0]) {
    const id = `edit-${m.id}`;
    commandes.set(id, m.id);
    envoyer({ id, method: "workspace/applyEdit", params: { edit: m.params.arguments[0] } });
  } else if (REPONSES[m.method]?.erreur) envoyer({ id: m.id, error: { code: -32803, message: REPONSES[m.method].erreur } });
  else envoyer({ id: m.id, result: repondre(m) });
}

let tampon = Buffer.alloc(0);
process.stdin.on("data", (morceau) => {
  tampon = Buffer.concat([tampon, morceau]);
  for (;;) {
    const fin = tampon.indexOf("\r\n\r\n");
    if (fin < 0) return;
    const longueur = Number(/content-length:\s*(\d+)/i.exec(tampon.subarray(0, fin).toString())?.[1]);
    if (tampon.length < fin + 4 + longueur) return;
    const m = JSON.parse(tampon.subarray(fin + 4, fin + 4 + longueur).toString());
    tampon = tampon.subarray(fin + 4 + longueur);
    traiter(m);
  }
});
process.stdin.on("end", () => process.exit(0));
