import { nomHtml } from "../export-html.js";
import { dialogueExport } from "./export-dialogue.js";

const DEFAUTS = { largeur: "moyenne", taille: "normale", theme: "clair" };
// Choix du dernier export lancé, jusqu'au rechargement de la page (REQ-260) ; rien n'est écrit sur le disque.
let retenus = { ...DEFAUTS };

const LISTES = [
  ["largeur", "Largeur du texte", [["etroite", "Étroite"], ["moyenne", "Moyenne"], ["pleine", "Pleine page"]]],
  ["taille", "Taille du texte", [["petite", "Petite"], ["normale", "Normale"], ["grande", "Grande"]]],
  ["theme", "Thème", [["clair", "Clair"], ["sombre", "Sombre"]]],
];

/**
 * Ouvre le dialogue « Exporter en HTML » (REQ-260) pour le fichier `chemin`.
 * « Exporter » ferme puis appelle `surExporter({ largeur, taille, theme })` et retient ces choix ;
 * « Annuler », Échap et le voile ferment sans rien retenir. Dans les deux cas, `rendreFocus()` remet le focus dans l'éditeur.
 */
export function exporterHtmlDialogue({ chemin, surExporter, rendreFocus }) {
  dialogueExport({
    titre: "Exporter en HTML",
    aide: `Un seul fichier, ${nomHtml(chemin)}, qui s'ouvre sans connexion.`,
    listes: LISTES,
    valeurs: retenus,
    rendreFocus,
    surExporter: (choix) => {
      retenus = choix;
      surExporter({ ...choix });
    },
  });
}
