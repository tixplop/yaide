// Règles des changements sur le disque (REQ-017, DEC-019).

/**
 * Que faire d'un fichier ouvert, d'après sa lecture sur le disque.
 * `ouvert` : `{ disque, version, modifie, envoye }` (texte de base, version de base, texte modifié ou non, texte envoyé resté sans réponse).
 * `lecture` : réponse de `lireFichier`.
 * Rend "rien", "adopter" (le disque a le texte de base ou le texte envoyé : on prend la nouvelle version), "recharger",
 * "demander" (garder sa version ou prendre celle du disque) ou "supprime".
 */
export function decisionDisque(ouvert, lecture) {
  if (lecture.cause === "introuvable") return "supprime";
  if (lecture.contenu === undefined) return "rien";
  if (lecture.version === ouvert.version) return "rien";
  if (lecture.contenu === ouvert.disque || lecture.contenu === ouvert.envoye) return "adopter";
  return ouvert.modifie ? "demander" : "recharger";
}
