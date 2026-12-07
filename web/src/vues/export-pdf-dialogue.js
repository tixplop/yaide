import { nomPdf } from "../export-pdf.js";
import { dialogueExport } from "./export-dialogue.js";

const DEFAUTS = { format: "a4", orientation: "portrait", marges: "normales" };
// Choix du dernier export lancé, jusqu'au rechargement de la page (REQ-177) ; rien n'est écrit sur le disque.
let retenus = { ...DEFAUTS };

const LISTES = [
  ["format", "Format", [["a4", "A4"], ["lettre", "Lettre US"]]],
  ["orientation", "Orientation", [["portrait", "Portrait"], ["paysage", "Paysage"]]],
  ["marges", "Marges", [["etroites", "Étroites"], ["normales", "Normales"], ["larges", "Larges"]]],
];

/**
 * Ouvre le dialogue « Exporter en PDF » (REQ-177) pour le markdown `chemin`.
 * « Exporter » ferme puis appelle `surExporter({ format, orientation, marges })` et retient ces choix ;
 * « Annuler », Échap et le voile ferment sans rien retenir. Dans les deux cas, `rendreFocus()` remet le focus dans l'éditeur.
 */
export function exporterPdfDialogue({ chemin, surExporter, rendreFocus }) {
  dialogueExport({
    titre: "Exporter en PDF",
    aide: `Un fichier ${nomPdf(chemin)}, en couleurs claires.`,
    listes: LISTES,
    valeurs: retenus,
    rendreFocus,
    surExporter: (choix) => {
      retenus = choix;
      surExporter({ ...choix });
    },
  });
}
