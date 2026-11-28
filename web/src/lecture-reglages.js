import { lireFichier } from "./api.js";

/**
 * Relit un fichier de réglages pour son dialogue : `analyser(texte)` si le fichier existe,
 * `vide()` s'il est absent, `{ coupure: true }` ou `{ raison }` (autre erreur, message du serveur).
 */
export async function lireReglages(chemin, analyser, vide) {
  const lecture = await lireFichier(chemin);
  if (lecture.coupure) return { coupure: true };
  if (typeof lecture.contenu === "string") return analyser(lecture.contenu);
  if (lecture.cause === "introuvable") return vide();
  return { raison: String(lecture.message ?? "erreur").replace(/\.$/, "") };
}
