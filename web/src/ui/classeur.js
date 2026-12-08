// C-021 : classeur `.xlsx` ou `.ods` dans un onglet (REQ-262 à REQ-264) : barre de formule et grille, d'après le `Model` du moteur (DEC-162).
import { barreFormule } from "./classeur-formule.js";
import { grille, referenceChoix } from "./classeur-grille.js";
import { indication } from "./indication.js";

/**
 * `classeur({ nom, modele, elementsNonAffiches, etat, surChangement })` → `<div class="ya-classeur">`.
 * `modele` : le `Model` du moteur, `null` si le fichier ne se lit pas ; `etat` : voir `grille` (`{ feuille, active, plage, defilement }`, propre à l'onglet).
 * `surChangement()` est appelée après chaque saisie validée, effacement ou annulation. `rafraichir()` redessine après un changement du modèle ;
 * `choisirFeuille(indice)` change de feuille en gardant la cellule active, la plage et le défilement de chacune. `elementsNonAffiches` servira avec les messages.
 */
export function classeur({ nom, modele, etat = {}, surChangement }) {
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
  const parFeuille = new Map();
  const afficher = () => barre.afficher(referenceChoix(etat), modele.getCellContent(etat.feuille, etat.active.ligne, etat.active.colonne));
  const barre = barreFormule({
    surBrouillon: (texte) => g.definirBrouillon(texte),
    surValider: (texte, dl, dc) => g.appliquer(texte, dl, dc),
    surAbandon: () => {
      afficher();
      g.definirBrouillon(null);
      g.focaliser();
    },
  });
  const g = grille({ nom, modele, etat, surChangement, surEtat: afficher, surFrappe: (texte) => barre.afficherContenu(texte) });
  racine.append(barre, g);
  afficher();
  racine.rafraichir = () => {
    g.rafraichir();
    afficher();
  };
  racine.choisirFeuille = (indice) => {
    parFeuille.set(etat.feuille, { active: etat.active, plage: etat.plage, defilement: etat.defilement });
    const { active = { ligne: 1, colonne: 1 }, plage = null, defilement } = parFeuille.get(indice) ?? {};
    Object.assign(etat, { feuille: indice, active, plage, defilement });
    g.changerFeuille();
    afficher();
  };
  return racine;
}
