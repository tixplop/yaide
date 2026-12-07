import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue, surVoile } from "../ui/dialogue.js";
import { nomHtml } from "../export-html.js";

const DEFAUTS = { largeur: "moyenne", taille: "normale", theme: "clair" };
// Choix du dernier export lancé, jusqu'au rechargement de la page (REQ-260) ; rien n'est écrit sur le disque.
let retenus = { ...DEFAUTS };

const LISTES = [
  ["largeur", "Largeur du texte", [["etroite", "Étroite"], ["moyenne", "Moyenne"], ["pleine", "Pleine page"]]],
  ["taille", "Taille du texte", [["petite", "Petite"], ["normale", "Normale"], ["grande", "Grande"]]],
  ["theme", "Thème", [["clair", "Clair"], ["sombre", "Sombre"]]],
];

/**
 * Ouvre le dialogue « Exporter en HTML » (C-007 `centre`, REQ-260) pour le fichier `chemin`.
 * « Exporter » ferme puis appelle `surExporter({ largeur, taille, theme })` et retient ces choix ;
 * « Annuler », Échap et le voile ferment sans rien retenir. Dans les deux cas, `rendreFocus()` remet le focus dans l'éditeur.
 */
export function exporterHtmlDialogue({ chemin, surExporter, rendreFocus }) {
  const champs = LISTES.map(([cle, libelle, options]) => champ({ libelle, type: "liste", options: options.map(([valeur, texte]) => ({ valeur, texte })), valeur: retenus[cle] }));
  const selects = champs.map((c) => c.querySelector("select"));
  const aide = document.createElement("p");
  aide.className = "ya-aide-dialogue";
  aide.textContent = `Un seul fichier, ${nomHtml(chemin)}, qui s'ouvre sans connexion.`;
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Exporter", variante: "principal" });
  const fermer = () => {
    dlg.fermer({ rendreFocus: false });
    rendreFocus();
  };
  const dlg = dialogue({ titre: "Exporter en HTML", aide, contenu: champs, actions: [annuler, ok], focusInitial: selects[0], surAnnuler: fermer });
  dlg.element.classList.add("ya-dialogue-export");
  annuler.addEventListener("click", fermer);
  ok.addEventListener("click", () => {
    retenus = Object.fromEntries(LISTES.map(([cle], i) => [cle, selects[i].value]));
    dlg.fermer({ rendreFocus: false });
    rendreFocus();
    surExporter({ ...retenus });
  });
  // Tab reste dans le dialogue : de « Exporter » à la première liste, et Maj+Tab à l'envers.
  dlg.element.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const bord = e.shiftKey ? selects[0] : ok;
    if (document.activeElement !== bord) return;
    e.preventDefault();
    (e.shiftKey ? ok : selects[0]).focus();
  });
  surVoile(dlg.element, fermer);
  dlg.ouvrir();
}
