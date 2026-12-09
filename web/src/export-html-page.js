// Export en HTML, partie navigateur (REQ-260, DEC-159) : couleurs du thème choisi, images et diagrammes rassemblés, fichier téléchargé.
import { lire as lireCouleurs } from "./couleurs-markdown.js";
import { coupure, lancerExport, rassembler, telecharger, tokensDuTheme } from "./export-commun.js";
import { documentHtml, nomHtml } from "./export-html.js";

/** Le fichier HTML (un `Blob`) de `texte`, document de `chemin` ; `options` : `{ largeur, taille, theme }`, comme `documentHtml`. */
export async function fichierHtml(chemin, texte, options) {
  const reglages = await lireCouleurs();
  if (reglages.coupure) throw coupure();
  const images = await rassembler(chemin, texte, { html: true });
  const sombre = options.theme === "sombre";
  const html = documentHtml(texte, chemin.split("/").pop(), {
    ...options,
    couleurs: tokensDuTheme(sombre ? "dark" : "light"),
    reglees: (sombre ? reglages.sombre : reglages.clair) ?? {},
    images,
  });
  return new Blob([html], { type: "text/html" });
}

/**
 * Exporte `{ chemin, texte, focus }` (voir `pourExport` de l'éditeur) en HTML (voir `lancerExport`).
 * `options` : `{ largeur, taille, theme }`, comme `documentHtml`.
 */
export function exporterEnHtml(cible, options) {
  return lancerExport({
    cible,
    format: "HTML",
    produire: async () => telecharger(await fichierHtml(cible.chemin, cible.texte, options), nomHtml(cible.chemin)),
  });
}
