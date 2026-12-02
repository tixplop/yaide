// Faux serveur de langage pour les tests (REQ-223) : sans dépendance, parle LSP sur stdin/stdout.
// Chaque événement est noté, une ligne JSON, dans le fichier FAUX_LSP_TEMOIN :
//   { evt: "lancement", pid, programme, args, cwd, YA_ENV }, { evt: "recu", pid, method, id, uri, text, params }, { evt: "exit", pid }.
// `initialize` rend des capacités vides. `didOpen` publie un diagnostic pour le document. `shutdown` rend null,
// `exit` quitte avec 0. Toute autre requête rend { echo: <méthode>, params } ; la requête `yaide/quitter` fait
// quitter le processus avec le code 1.
// Réglages (REFACTORING, REQ-230, REQ-231) : FAUX_LSP_CAPACITES (JSON) : capacités rendues par `initialize` ;
// FAUX_LSP_REPONSES (JSON) : méthode → résultat rendu à la place de l'écho (`$RACINE` y devient le `rootUri` de l'`initialize`) ;
// FAUX_LSP_ERREURS (JSON) : méthode → message d'une erreur rendue à la place du résultat (REQ-237). `workspace/executeCommand` dont le premier argument est un
// `WorkspaceEdit` envoie `workspace/applyEdit` avec lui, note la réponse reçue ({ evt: "reponse", id, result }), puis répond à la commande.
// Diagnostics (REQ-237) : FAUX_LSP_DIAGNOSTICS (JSON) : chemin relatif à la racine → diagnostics publiés pour ce fichier à son `didOpen`
// et, pour tous, à `initialized` ; FAUX_LSP_CONTINU : chemin relatif dont un diagnostic est publié toutes les 20 ms dès `initialized`.
import fs from "node:fs";
import path from "node:path";

const TEMOIN = process.env.FAUX_LSP_TEMOIN;
const noter = (o) => TEMOIN && fs.appendFileSync(TEMOIN, JSON.stringify({ pid: process.pid, ...o }) + "\n");
const envoyer = (m) => {
  const corps = JSON.stringify({ jsonrpc: "2.0", ...m });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(corps)}\r\n\r\n${corps}`);
};

// Commande de version d'un programme du `PATH` (DEC-143) : une ligne, code 0, rien de noté.
if (["--version", "version"].includes(process.argv[2])) {
  console.log("faux-lsp 1.0");
  process.exit(0);
}

noter({ evt: "lancement", programme: path.basename(process.argv[1]), args: process.argv.slice(2), cwd: process.cwd(), YA_ENV: process.env.YA_ENV ?? null });

const CAPACITES = JSON.parse(process.env.FAUX_LSP_CAPACITES ?? "{}");
const REPONSES = JSON.parse(process.env.FAUX_LSP_REPONSES ?? "{}");
const ERREURS = JSON.parse(process.env.FAUX_LSP_ERREURS ?? "{}");
const DIAGNOSTICS = JSON.parse(process.env.FAUX_LSP_DIAGNOSTICS ?? "{}");
const CONTINU = process.env.FAUX_LSP_CONTINU;
const publier = (uri, diagnostics) => envoyer({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
let racine = "";
const commandes = new Map(); // id de l'applyEdit → id de la commande en attente

function traiter(m) {
  if (m.method === undefined && m.id !== undefined && commandes.has(m.id)) {
    noter({ evt: "reponse", id: m.id, result: m.result });
    envoyer({ id: commandes.get(m.id), result: null });
    commandes.delete(m.id);
    return;
  }
  noter({
    evt: "recu",
    method: m.method,
    id: m.id,
    uri: m.params?.textDocument?.uri ?? null,
    text: m.params?.textDocument?.text ?? null,
    rootUri: m.params?.rootUri ?? null,
    params: m.params,
  });
  if (m.method === "exit") {
    noter({ evt: "exit" });
    process.exit(0);
  }
  if (m.method === "yaide/quitter") process.exit(1);
  if (m.method === "initialized") {
    for (const [f, d] of Object.entries(DIAGNOSTICS)) publier(`${racine}/${f}`, d);
    if (CONTINU) {
      let n = 0;
      setInterval(() => publier(`${racine}/${CONTINU}`, [{ severity: 1, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: `encore ${++n}` }]), 20);
    }
  }
  if (m.method === "textDocument/didOpen" && m.params.textDocument.uri.startsWith(racine + "/") && m.params.textDocument.uri.slice(racine.length + 1) in DIAGNOSTICS) {
    publier(m.params.textDocument.uri, DIAGNOSTICS[m.params.textDocument.uri.slice(racine.length + 1)]);
  } else if (m.method === "textDocument/didOpen") {
    envoyer({
      method: "textDocument/publishDiagnostics",
      params: {
        uri: m.params.textDocument.uri,
        diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: "faux" }],
      },
    });
  }
  if (m.id === undefined || m.method === undefined) return;
  if (m.method === "initialize") racine = m.params?.rootUri ?? "";
  if (m.method in ERREURS) envoyer({ id: m.id, error: { code: -32803, message: ERREURS[m.method] } });
  else if (m.method === "initialize") envoyer({ id: m.id, result: { capabilities: CAPACITES } });
  else if (m.method === "workspace/executeCommand" && m.params?.arguments?.[0]) {
    const id = `edit-${m.id}`;
    commandes.set(id, m.id);
    envoyer({ id, method: "workspace/applyEdit", params: { edit: m.params.arguments[0] } });
  } else if (m.method in REPONSES) envoyer({ id: m.id, result: JSON.parse(JSON.stringify(REPONSES[m.method]).replaceAll("$RACINE", racine)) });
  else if (m.method === "shutdown") envoyer({ id: m.id, result: null });
  else envoyer({ id: m.id, result: { echo: m.method, params: m.params } });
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
