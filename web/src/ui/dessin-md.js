import { dessinerWhiteboard } from "./whiteboard-image.js";
import { dessinerKanban } from "./kanban-image.js";
import { dessinerClasseur } from "./classeur-image.js";
import { lireBalise } from "../classeur-balise.js";
import { lireClasseur } from "../classeur-moteur.js";

/** Dessin d'un fichier `.jdiag` ou `.jkbn` d'après son extension (REQ-179, REQ-261) : `{ svg, largeur, hauteur }` ou `null`. */
export function dessinerFichier(chemin, texte) {
  return /\.jkbn$/i.test(chemin) ? dessinerKanban(texte) : dessinerWhiteboard(texte);
}

/** Le fichier se dessine-t-il (whiteboard, kanban ou classeur) plutôt que de se charger comme une image ? */
export const estDessin = (chemin) => /\.(jdiag|jkbn|xlsx|ods)$/i.test(chemin);

/** Le fichier est-il un classeur, que la route de l'aperçu ne sert pas (REQ-266) ? */
export const estClasseurMd = (chemin) => /\.(xlsx|ods)$/i.test(chemin);

/**
 * Plage d'un classeur (REQ-266) : le fichier est lu sur le disque par `lireClasseur`, `suite` est ce qui suit le nom dans la balise (`:Stats:A1:C4`).
 * `{ svg, largeur, hauteur }`, ou `null` (balise invalide, fichier illisible, rien à dessiner). Une lecture qui échoue (coupure, erreur du serveur) lève : l'appelant garde le dessin connu ou dit la coupure.
 */
export async function dessinerClasseurFichier(chemin, suite) {
  const balise = lireBalise(`${chemin.split("/").pop()}${suite}`);
  if (!balise) return null;
  const { modele } = await lireClasseur(chemin);
  return modele ? dessinerClasseur(modele, balise) : null;
}
