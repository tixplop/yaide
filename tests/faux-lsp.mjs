// Faux serveur de langage pour les tests (REQ-223) : sans dépendance, parle LSP sur stdin/stdout.
// Chaque événement est noté, une ligne JSON, dans le fichier FAUX_LSP_TEMOIN :
//   { evt: "lancement", pid, programme, args, cwd, YA_ENV }, { evt: "recu", pid, method, id, uri, text, params }, { evt: "exit", pid }.
// `initialize` rend des capacités vides. `didOpen` publie un diagnostic pour le document. `shutdown` rend null,
// `exit` quitte avec 0. Toute autre requête rend { echo: <méthode>, params } ; la requête `yaide/quitter` fait
// quitter le processus avec le code 1.
import fs from "node:fs";
import path from "node:path";

const TEMOIN = process.env.FAUX_LSP_TEMOIN;
const noter = (o) => TEMOIN && fs.appendFileSync(TEMOIN, JSON.stringify({ pid: process.pid, ...o }) + "\n");
const envoyer = (m) => {
  const corps = JSON.stringify({ jsonrpc: "2.0", ...m });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(corps)}\r\n\r\n${corps}`);
};

noter({ evt: "lancement", programme: path.basename(process.argv[1]), args: process.argv.slice(2), cwd: process.cwd(), YA_ENV: process.env.YA_ENV ?? null });

function traiter(m) {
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
  if (m.method === "textDocument/didOpen") {
    envoyer({
      method: "textDocument/publishDiagnostics",
      params: {
        uri: m.params.textDocument.uri,
        diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: "faux" }],
      },
    });
  }
  if (m.id === undefined || m.method === undefined) return;
  if (m.method === "initialize") envoyer({ id: m.id, result: { capabilities: {} } });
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
