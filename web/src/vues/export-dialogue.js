import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue, surVoile } from "../ui/dialogue.js";

/**
 * Dialogue d'options d'un export (C-007 `centre`, REQ-177, REQ-260) : une liste de choix par entrée de `listes`
 * (`[cle, libelle, [[valeur, texte], …]]`), initialisée par `valeurs[cle]`, puis « Annuler » et « Exporter ».
 * « Exporter » ferme, rend le focus (`rendreFocus()`) puis appelle `surExporter(choix)` ;
 * « Annuler », Échap et le voile ferment sans rien appeler d'autre que `rendreFocus()`.
 */
export function dialogueExport({ titre, aide: texteAide, listes, valeurs, surExporter, rendreFocus }) {
  const champs = listes.map(([cle, libelle, options]) => champ({ libelle, type: "liste", options: options.map(([valeur, texte]) => ({ valeur, texte })), valeur: valeurs[cle] }));
  const selects = champs.map((c) => c.querySelector("select"));
  const aide = document.createElement("p");
  aide.className = "ya-aide-dialogue";
  aide.textContent = texteAide;
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Exporter", variante: "principal" });
  const fermer = () => {
    dlg.fermer({ rendreFocus: false });
    rendreFocus();
  };
  const dlg = dialogue({ titre, aide, contenu: champs, actions: [annuler, ok], focusInitial: selects[0], surAnnuler: fermer });
  dlg.element.classList.add("ya-dialogue-export");
  annuler.addEventListener("click", fermer);
  ok.addEventListener("click", () => {
    const choix = Object.fromEntries(listes.map(([cle], i) => [cle, selects[i].value]));
    dlg.fermer({ rendreFocus: false });
    rendreFocus();
    surExporter(choix);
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
