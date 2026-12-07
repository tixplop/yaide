// Export en PDF, partie navigateur (REQ-177, DEC-115) : charge `/pdf.js`, rassemble les images et les diagrammes du markdown,
// appelle `export-pdf.js`, télécharge le fichier, et dit l'attente ou l'échec par des toasts.
import { chargerScript } from "./charger-script.js";
import { lire as lireCouleurs } from "./couleurs-markdown.js";
import { coupure, lancerExport, rassembler, telecharger, tokensDuTheme } from "./export-commun.js";
import { definitionMarkdown, definitionTexte, nomPdf } from "./export-pdf.js";

const estMarkdown = (chemin) => /\.(md|markdown)$/i.test(chemin);

const chargerPdf = () => (window.yaidePdf ? Promise.resolve(window.yaidePdf) : chargerScript("/pdf.js", "yaidePdf").catch(() => Promise.reject(coupure())));

async function definition(chemin, texte) {
  const nom = chemin.split("/").pop();
  const couleurs = tokensDuTheme("light");
  if (!estMarkdown(chemin)) return definitionTexte(texte, nom, couleurs.ink);
  const reglages = await lireCouleurs();
  if (reglages.coupure) throw coupure();
  const images = await rassembler(chemin, texte);
  return definitionMarkdown(texte, nom, { couleurs: { ...couleurs, reglees: reglages.clair ?? {} }, images });
}

/** Exporte `{ chemin, texte, focus }` (voir `pourExport` de l'éditeur) en PDF (voir `lancerExport`). */
export function exporterEnPdf(cible) {
  return lancerExport({
    cible,
    format: "PDF",
    produire: async () => {
      const nom = cible.chemin.split("/").pop();
      const pdf = await chargerPdf();
      telecharger(await pdf.produire(await definition(cible.chemin, cible.texte), nom), nomPdf(cible.chemin));
    },
  });
}
