import { ChangeSet, EditorSelection } from "@codemirror/state";
import { lireFichier, ecrireFichier } from "./api.js";

// Modifications de texte rendues par un serveur de langage (`WorkspaceEdit`), appliquées par la page (REQ-230, REQ-231, DEC-140).

/** Chemin absolu d'un URI `file://`. */
export const cheminDeUri = (uri) => decodeURIComponent(new URL(uri).pathname);

/** Erreur dite à l'utilisateur ; `coupure: true` si la connexion est perdue. */
const echec = (message, coupure = false) => Object.assign(new Error(message), { coupure });

/**
 * Lit un `WorkspaceEdit` (`documentChanges` s'il y est, sinon `changes`) : `[{ uri, chemin, modifications }]`, un fichier une fois, dans l'ordre d'apparition.
 * Erreur : une opération sur des fichiers (créer, renommer, supprimer), que Yaide n'annonce pas : rien n'est lu.
 */
export function lireEdition(edition) {
  const parUri = new Map();
  const ajouter = (uri, modifications) => {
    if (!parUri.has(uri)) parUri.set(uri, { uri, chemin: cheminDeUri(uri), modifications: [] });
    parUri.get(uri).modifications.push(...modifications);
  };
  if (Array.isArray(edition?.documentChanges)) {
    for (const c of edition.documentChanges) {
      if (c.kind || !c.textDocument) throw echec("le serveur demande de créer, renommer ou supprimer un fichier");
      ajouter(c.textDocument.uri, c.edits ?? []);
    }
  } else for (const [uri, modifications] of Object.entries(edition?.changes ?? {})) ajouter(uri, modifications);
  return [...parUri.values()].filter((f) => f.modifications.length);
}

/** Le premier chemin de `fichiers` que `dansProjet(chemin)` refuse, ou `null`. */
export const horsDuProjet = (fichiers, dansProjet) => fichiers.find((f) => !dansProjet(f.chemin))?.chemin ?? null;

/** Texte `contenu` après les modifications LSP (positions du texte d'origine). */
function modifier(contenu, modifications) {
  const debuts = [0];
  for (let i = contenu.indexOf("\n"); i >= 0; i = contenu.indexOf("\n", i + 1)) debuts.push(i + 1);
  const offset = ({ line, character }) => (line >= debuts.length ? contenu.length : Math.min(debuts[line] + character, line + 1 < debuts.length ? debuts[line + 1] - 1 : contenu.length));
  const triees = modifications.map((m) => ({ de: offset(m.range.start), a: offset(m.range.end), texte: m.newText })).sort((x, y) => y.de - x.de || y.a - x.a);
  for (const m of triees) contenu = contenu.slice(0, m.de) + m.texte + contenu.slice(m.a);
  return contenu;
}

/**
 * Applique `fichiers` (rendus par `lireEdition`, déjà vérifiés) : un fichier ouvert dans un onglet de `client` reçoit une transaction de son éditeur, ses positions replacées
 * par `mapping` (`WorkspaceMapping` de `client.withMapping`) ; un autre est lu puis écrit sur le disque. Rend le nombre de modifications de chaque fichier, `[{ chemin, nombre }]`.
 * `relatif(chemin)` : le chemin absolu d'un fichier du disque depuis le projet, tel que les routes de fichiers le veulent. Erreur (`coupure` si la connexion est perdue) : le message à dire ; les fichiers déjà faits le restent.
 */
export async function appliquer(client, mapping, fichiers, relatif = (c) => c) {
  const faits = [];
  for (const f of fichiers) {
    const ouvert = client.workspace.getFile(f.uri)?.getView();
    if (ouvert) {
      const changes = f.modifications.map((m) => ({ from: mapping.mapPosition(f.uri, m.range.start, 1), to: mapping.mapPosition(f.uri, m.range.end, -1), insert: m.newText }));
      // Une sélection garde son texte : ses bords restent en dehors du texte remplacé.
      const { anchor, head, empty } = ouvert.state.selection.main;
      const carte = ChangeSet.of(changes, ouvert.state.doc.length);
      const selection = empty ? undefined : EditorSelection.single(carte.mapPos(anchor, anchor < head ? -1 : 1), carte.mapPos(head, anchor < head ? 1 : -1));
      ouvert.dispatch({ changes, selection, userEvent: "input.lsp" });
    } else {
      const lu = await lireFichier(relatif(f.chemin));
      if (lu.coupure) throw echec("Connexion perdue.", true);
      if (lu.message) throw echec(lu.message);
      const ecrit = await ecrireFichier(relatif(f.chemin), modifier(lu.contenu, f.modifications), lu.version);
      if (ecrit.coupure) throw echec("Connexion perdue.", true);
      if (ecrit.message) throw echec(ecrit.message);
    }
    faits.push({ chemin: f.chemin, nombre: f.modifications.length });
  }
  return faits;
}
