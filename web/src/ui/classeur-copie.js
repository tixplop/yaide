// C-021 : la dernière copie de cellules de la page (REQ-268), une seule pour tous les onglets de classeur.
// Elle garde ce que `copyToClipboard` du moteur rend (texte, `data`, `range`) et sa source (modèle, feuille) pour le contour en tirets.
// Le contour part (Échap, saisie validée, nouvelle copie, feuille supprimée, onglet fermé) ; la copie reste pour Ctrl+V.
let copie = null; // { texte, data, range, modele, feuille (sheet_id) }
let contour = false;
const abonnes = new Set();

const prevenir = () => abonnes.forEach((f) => f());

/** Garde `copie` comme dernière copie, avec son contour. */
export function memoriserCopie(nouvelle) {
  copie = nouvelle;
  contour = true;
  prevenir();
}

/** La dernière copie, contour parti ou non ; `null` si rien n'a été copié. */
export const copieCourante = () => copie;

/** La copie dont le contour est affiché, `null` si le contour est parti. */
export const copieContour = () => (contour ? copie : null);

/** Retire le contour ; la copie reste. */
export function effacerContour() {
  if (!contour) return;
  contour = false;
  prevenir();
}

/** Retire le contour s'il est sur `modele` (et, si `feuille` est donnée, sur cette feuille, par son `sheet_id`). */
export function effacerContourDe(modele, feuille) {
  if (copie?.modele === modele && (feuille === undefined || copie.feuille === feuille)) effacerContour();
}

/** `rappel()` est appelé quand le contour apparaît, bouge ou part ; rend la fonction qui se désabonne. */
export function abonnerContour(rappel) {
  abonnes.add(rappel);
  return () => abonnes.delete(rappel);
}
