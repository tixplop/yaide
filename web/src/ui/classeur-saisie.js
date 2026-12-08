// C-021 : champ de saisie posé sur une cellule du classeur (REQ-263). La grille le place et le garde d'un dessin à l'autre.

/**
 * `champSaisie({ reference, texte, css, surFrappe, surPerte, surValider, surAbandon })` → `<input>` « B2 » (nom accessible = la référence de la cellule).
 * `css` : le style de la cellule (police, taille, graisse, italique, fond reprennent les siens). Entrée, Maj+Entrée, Tab et Maj+Tab appellent `surValider(dl, dc)`,
 * Ctrl+S `surValider(0, 0)` (l'événement continue vers l'éditeur), Échap `surAbandon()`, la perte du focus `surPerte()` ; Haut et Bas ne font rien.
 */
export function champSaisie({ reference, texte, css, surFrappe, surPerte, surValider, surAbandon }) {
  const input = document.createElement("input");
  input.className = "ya-classeur-saisie";
  input.type = "text";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", reference);
  input.value = texte;
  for (const propriete of ["font-family", "font-size", "font-weight", "font-style", "background-color"]) if (css[propriete]) input.style.setProperty(propriete, css[propriete]);
  input.addEventListener("input", () => surFrappe?.(input.value));
  input.addEventListener("blur", surPerte);
  input.addEventListener("keydown", (e) => {
    const { key, shiftKey } = e;
    if (key === "Enter" || key === "Tab") {
      e.preventDefault();
      if (key === "Enter") surValider(shiftKey ? -1 : 1, 0);
      else surValider(0, shiftKey ? -1 : 1);
    } else if (key === "Escape") {
      e.preventDefault();
      surAbandon();
    } else if (key === "ArrowUp" || key === "ArrowDown") e.preventDefault();
    else if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "s") surValider(0, 0);
  });
  return input;
}
