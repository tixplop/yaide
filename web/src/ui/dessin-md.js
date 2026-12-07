import { dessinerWhiteboard } from "./whiteboard-image.js";
import { dessinerKanban } from "./kanban-image.js";

/** Dessin d'un fichier `.jdiag` ou `.jkbn` d'après son extension (REQ-179, REQ-261) : `{ svg, largeur, hauteur }` ou `null`. */
export function dessinerFichier(chemin, texte) {
  return /\.jkbn$/i.test(chemin) ? dessinerKanban(texte) : dessinerWhiteboard(texte);
}

/** Le fichier se dessine-t-il (whiteboard ou kanban) plutôt que de se charger comme une image ? */
export const estDessin = (chemin) => /\.(jdiag|jkbn)$/i.test(chemin);
