// C-021 : barre de formule d'un classeur (REQ-262, REQ-263) : la référence de la cellule active et le contenu saisi de cette cellule.
import { champ } from "./champ.js";

/**
 * `barreFormule({ surBrouillon, surValider, surAbandon })` → `<div class="ya-classeur-barre">`.
 * Frappe dans la barre : `surBrouillon(texte)` ; Entrée et Tab : `surValider(texte, dl, dc)` ; Échap : `surAbandon()`.
 * `afficher(reference, contenu)` pose la référence (« B4 », « A1:B1 ») et le contenu ; `afficherContenu(texte)` ne change que le contenu (frappe dans la cellule).
 */
export function barreFormule({ surBrouillon, surValider, surAbandon }) {
  const barre = document.createElement("div");
  barre.className = "ya-classeur-barre";
  const sortie = document.createElement("output");
  sortie.className = "ya-classeur-reference";
  sortie.setAttribute("aria-label", "Cellule active");
  const contenu = champ({ libelle: "Contenu de la cellule", libelleMasque: true });
  const input = contenu.querySelector("input");
  input.addEventListener("input", () => surBrouillon(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (e.key === "Enter") surValider(input.value, 1, 0);
      else surValider(input.value, 0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      surAbandon();
    }
  });
  barre.append(sortie, contenu);
  barre.afficher = (reference, texte) => {
    sortie.textContent = reference;
    input.value = texte;
  };
  barre.afficherContenu = (texte) => {
    input.value = texte;
  };
  return barre;
}
