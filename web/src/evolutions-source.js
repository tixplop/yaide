// Évolutions de Yaide (REQ-241, DEC-144) : lecture de EVOLUTIONS.md et regroupement par version.
// Sans dépendance du navigateur : importé par esbuild.mjs (Node) et par vitest.

const LIGNE = /^- (v\d+\.\d+\.\d+|T-\d+) : (.+)$/;

// Lignes `- <clé> : <phrase>` ; les autres lignes sont ignorées.
export function lireEvolutions(texte) {
  const lignes = [];
  for (const l of texte.split(/\r?\n/)) {
    const m = LIGNE.exec(l.trim());
    if (m) lignes.push({ cle: m[1], phrase: m[2].trim() });
  }
  return lignes;
}

function nombres(version) {
  return version.replace(/^v/, "").split(".").map(Number);
}

export function comparer(a, b) {
  const x = nombres(a);
  const y = nombres(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// Version de chaque tâche `(T-nnn)` : premier tag vX.Y.Z posé sur son commit ou après.
// `journal` : sortie de `git log --reverse --format='%D%x09%s'`.
function versionsDesTaches(journal) {
  const versions = new Map();
  let attente = [];
  for (const ligne of journal.split("\n")) {
    const tab = ligne.indexOf("\t");
    if (tab < 0) continue;
    const decorations = ligne.slice(0, tab);
    const sujet = ligne.slice(tab + 1);
    const parentheses = /^[^(:\s]+\(([^)]*)\)/.exec(sujet);
    if (parentheses) {
      for (const t of parentheses[1].match(/T-\d+/g) ?? []) {
        if (!versions.has(t) && !attente.includes(t)) attente.push(t);
      }
    }
    const tags = [...decorations.matchAll(/tag: (v\d+\.\d+\.\d+)(?=,|$)/g)].map((m) => m[1]);
    if (tags.length > 0) {
      const tag = tags.sort(comparer)[0];
      for (const t of attente) versions.set(t, tag);
      attente = [];
    }
  }
  return versions;
}

// Versions de la plus récente à la plus ancienne, phrases dans l'ordre du fichier, versions sans phrase omises.
export function grouper(lignes, journal, versionConstruction) {
  const construction = versionConstruction.startsWith("v") ? versionConstruction : `v${versionConstruction}`;
  const taches = versionsDesTaches(journal);
  const groupes = new Map();
  for (const { cle, phrase } of lignes) {
    const version = cle.startsWith("T-") ? (taches.get(cle) ?? construction) : cle;
    if (!groupes.has(version)) groupes.set(version, []);
    groupes.get(version).push(phrase);
  }
  return [...groupes.keys()]
    .sort((a, b) => comparer(b, a))
    .map((version) => ({ version, phrases: groupes.get(version) }));
}

// Message d'échec de la construction si l'historique git est incomplet, sinon rien.
export function verifierHistorique(superficiel, erreurGit) {
  const fin = "il faut tout l'historique git et ses tags (git fetch --unshallow --tags)";
  if (erreurGit) return `historique git incomplet : ${erreurGit} ; ${fin}`;
  if (superficiel === true || String(superficiel).trim() === "true") {
    return `historique git incomplet : clone superficiel ; ${fin}`;
  }
  return undefined;
}
