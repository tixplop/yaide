// Fichiers cités par les balises `![[…]]` d'un document markdown ouvert (REQ-281) : quels fichiers surveiller, et quand relire.
import { resoudreImage } from "./images-md.js";

const BALISE = /!\[\[([^\]\n]+)\]\]/g;

/** Chemins des fichiers du projet que les balises de `texte` désignent (le document d'un autre worktree n'est pas suivi). */
export function fichiersCites(texte, document, chemins) {
  const cites = new Set();
  if (!chemins) return cites;
  for (const m of String(texte ?? "").matchAll(BALISE)) {
    const chemin = resoudreImage(m[1], document, chemins);
    if (chemin && !chemin.startsWith("../")) cites.add(chemin);
  }
  return cites;
}

/**
 * Que faire des fichiers cités ? `connues` : chemin → version vue au dernier passage ; `versions` : réponse du serveur (null : supprimé, absent : inconnu).
 * Rend `relire` (version changée), `supprimes` (vus supprimés) et `suivantes`, les versions à garder pour le passage suivant (seuls les fichiers encore cités y restent).
 */
export function deciderReferences(connues, versions, cites) {
  const relire = [];
  const supprimes = [];
  const suivantes = new Map();
  for (const chemin of cites) {
    const v = versions[chemin];
    const avant = connues.get(chemin);
    if (v === undefined) {
      if (avant !== undefined) suivantes.set(chemin, avant);
      continue;
    }
    suivantes.set(chemin, v);
    if (v === null) {
      if (avant !== null) supprimes.push(chemin);
    } else if (avant !== undefined && avant !== v) relire.push(chemin);
  }
  return { relire, supprimes, suivantes };
}
