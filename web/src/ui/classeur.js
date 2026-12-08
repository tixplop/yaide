// C-021 : classeur `.xlsx` ou `.ods` dans un onglet (REQ-262 à REQ-264). Pour l'instant la grille seule, d'après le `Model` du moteur (DEC-162).
import { grille } from "./classeur-grille.js";
import { indication } from "./indication.js";

/**
 * `classeur({ nom, modele, elementsNonAffiches, etat, surChangement })` → `<div class="ya-classeur">`.
 * `modele` : le `Model` du moteur, `null` si le fichier ne se lit pas ; `etat` : voir `grille` (`{ feuille, active, plage, defilement }`, propre à l'onglet).
 * `rafraichir()` redessine la grille après un changement du modèle. `elementsNonAffiches` et `surChangement` serviront avec la barre, la saisie et les messages.
 */
export function classeur({ nom, modele, etat = {} }) {
  if (!nom) throw new Error("classeur : nom requis");
  const racine = document.createElement("div");
  racine.className = "ya-classeur";
  if (!modele) {
    racine.append(indication({ texte: `${nom} n'est pas un classeur lisible.`, centre: true }));
    racine.rafraichir = () => {};
    return racine;
  }
  etat.feuille ??= 0;
  etat.active ??= { ligne: 1, colonne: 1 };
  const g = grille({ nom, modele, etat });
  racine.append(g);
  racine.rafraichir = () => g.rafraichir();
  return racine;
}
