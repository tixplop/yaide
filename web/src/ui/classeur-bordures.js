// C-021 : popover « Bordures » de la barre « Mise en forme des cellules » d'un classeur (REQ-264) : style et couleur du trait, neuf boutons de côtés.
import { bouton } from "./bouton.js";
import { champ } from "./champ.js";
import { ouvrirPalette, popover } from "./classeur-palette.js";
import { NUANCIER } from "./palettes.js";

let compteur = 0;
const NOIR = NUANCIER.find(([nom]) => nom === "Noir")[1];
const STYLES = [
  { texte: "Fin", valeur: "thin" },
  { texte: "Moyen", valeur: "medium" },
  { texte: "Épais", valeur: "thick" },
  { texte: "Tirets", valeur: "mediumdashed" },
  { texte: "Pointillés", valeur: "dotted" },
  { texte: "Double", valeur: "double" },
];
// [nom, icône, type du moteur] ; sans type du moteur : le style de chaque cellule est réécrit (`reecrire`).
const COTES = [
  ["Aucune bordure", "bordure-aucune", "aucune"],
  ["Toutes les bordures", "bordures", "All"],
  ["Contour", "bordure-contour", "Outer"],
  ["Bordure du haut", "bordure-haut", "Top"],
  ["Bordure du bas", "bordure-bas", "Bottom"],
  ["Bordure de gauche", "bordure-gauche", "Left"],
  ["Bordure de droite", "bordure-droite", "Right"],
  ["Diagonale descendante", "diagonale-descendante", "diagonal_down"],
  ["Diagonale montante", "diagonale-montante", "diagonal_up"],
];

/** Le style et la couleur du trait, gardés tant que la barre vit : `{ style: "thin", couleur: noir }` (couleur `null` : automatique). */
export const bordureParDefaut = () => ({ style: "thin", couleur: NOIR });
const nomCouleur = (hex) => (hex === null ? "Automatique" : NUANCIER.find(([, h]) => h === hex)?.[0] ?? hex);

/** Pose le côté `type` (voir `COTES`) de `choix` sur `aire` ; le moteur en fait un pas, noté par l'appelant. */
function poser(modele, aire, choix, type) {
  const item = { style: choix.style, color: choix.couleur ?? undefined };
  if (!["aucune", "diagonal_down", "diagonal_up"].includes(type)) {
    modele.setAreaWithBorder(aire, { item, type });
    return;
  }
  // Ni « Aucune » ni les diagonales n'ont de type dans le moteur : on réécrit le style de chaque cellule de l'aire.
  const styles = Array.from({ length: aire.height }, (_, i) =>
    Array.from({ length: aire.width }, (_, j) => {
      const s = structuredClone(modele.getCellStyle(aire.sheet, aire.row + i, aire.column + j).style);
      if (type === "aucune") s.border = {};
      else Object.assign(s.border, { diagonal: item, [type]: true });
      return s;
    }),
  );
  modele.setSelectedSheet(aire.sheet);
  modele.setSelectedRange(aire.row, aire.column, aire.row + aire.height - 1, aire.column + aire.width - 1);
  modele.onPasteStyles(styles);
}

/** `ouvrirBordures({ ancre, modele, aire, choix, valide, versGrille })` : le popover de « Bordures » ; `aire()` : la plage choisie ; `valide()` : après chaque côté posé. */
export function ouvrirBordures({ ancre, modele, aire, choix, valide, versGrille }) {
  return popover({
    ancre,
    nom: "Bordures",
    classe: "ya-classeur-bordures",
    versGrille,
    corps: () => {
      const style = champ({ libelle: "Style", type: "liste", options: STYLES, valeur: choix.style });
      style.classList.add("ya-classeur-bordure-style");
      style.querySelector("select").addEventListener("change", (ev) => (choix.style = ev.target.value));

      const etiquette = document.createElement("span");
      etiquette.className = "champ-libelle";
      etiquette.id = `ya-bordure-couleur-${++compteur}`;
      etiquette.textContent = "Couleur";
      const couleur = document.createElement("button");
      couleur.type = "button";
      couleur.className = "ya-btn ya-classeur-bordure-couleur";
      couleur.setAttribute("aria-haspopup", "dialog");
      couleur.setAttribute("aria-expanded", "false");
      couleur.setAttribute("aria-labelledby", `${etiquette.id} ${etiquette.id}-nom`);
      const carre = document.createElement("span");
      carre.className = "ya-classeur-carre";
      carre.setAttribute("aria-hidden", "true");
      const nom = document.createElement("span");
      nom.id = `${etiquette.id}-nom`;
      const majCouleur = () => {
        carre.classList.toggle("ya-classeur-carre-auto", choix.couleur === null);
        if (choix.couleur === null) carre.style.removeProperty("--carre");
        else carre.style.setProperty("--carre", choix.couleur);
        nom.textContent = nomCouleur(choix.couleur);
      };
      majCouleur();
      couleur.append(carre, nom);
      couleur.addEventListener("click", () =>
        ouvrirPalette({
          ancre: couleur,
          nom: "Couleur",
          aucun: "Automatique",
          actuelle: choix.couleur ?? undefined,
          cote: "droite",
          versGrille,
          surChoix: (hex) => {
            choix.couleur = hex;
            majCouleur();
          },
        }),
      );
      const ligneCouleur = document.createElement("div");
      ligneCouleur.className = "ya-classeur-bordure-ligne";
      ligneCouleur.append(etiquette, couleur);

      const appliquer = document.createElement("span");
      appliquer.className = "ya-classeur-bordure-appliquer";
      appliquer.textContent = "Appliquer";
      const cotes = COTES.map(([libelle, icone, type]) => {
        const b = bouton({ icone, variante: "discret", nomAccessible: libelle, positionInfoBulle: "dessous" });
        b.tabIndex = -1;
        b.addEventListener("click", () => {
          poser(modele, aire(), choix, type);
          valide();
        });
        return b;
      });
      cotes[0].tabIndex = 0;
      const rang = document.createElement("div");
      rang.className = "ya-classeur-bordure-cotes";
      rang.append(...cotes.map((b) => b.enveloppe));
      rang.addEventListener("keydown", (ev) => {
        const i = cotes.indexOf(ev.target);
        const cible = { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(cotes.length - 1, i + 1) }[ev.key];
        if (i < 0 || cible === undefined) return;
        ev.preventDefault();
        cotes[i].tabIndex = -1;
        cotes[cible].tabIndex = 0;
        cotes[cible].focus();
      });
      style.querySelector("select").dataset.depart = "";
      return [style, ligneCouleur, appliquer, rang];
    },
  });
}
