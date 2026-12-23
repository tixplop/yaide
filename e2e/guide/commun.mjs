// Aides communes aux scénarios de capture du guide (REQ-217, DEC-135).
import fs from "node:fs";
import path from "node:path";

/** Écrit un fichier du projet d'exemple (dossiers créés au besoin). */
export function ecrireFichier(yaide, chemin, texte) {
  const f = path.join(yaide.dossier, chemin);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, texte);
}

export const NOTES = `# Notes de la semaine

Un **texte** en gras, un peu d'*italique* et du \`code\`.

| Jour | Tâche | Durée |
| --- | --- | --- |
| Lundi | Relire le guide | 2 h |
| Mardi | Écrire les tests | 3 h |

- [x] Ouvrir le projet
- [ ] Rédiger la suite
`;

/** Le haut d'un élément, sur `hauteur` px au plus. */
export async function clipHaut(locator, hauteur) {
  const b = await locator.boundingBox();
  return { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, hauteur) };
}

/** Le plus petit rectangle qui contient les rectangles a et b. */
export function reunir(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** Appel de l'API de Yaide depuis la page : rend le statut HTTP. */
export const api = (page, methode, chemin, corps) =>
  page.evaluate(
    async ([m, c, b]) => {
      const r = await fetch(c, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
      return r.status;
    },
    [methode, chemin, corps],
  );

/** Le chemin d'un fichier de test devient celui d'une vraie machine (`reel`) : la capture ne montre pas le dossier de test. */
export const masquerChemin = (page, chemin, reel) =>
  page.evaluate(
    ([c, r]) => {
      const marcheur = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) n.textContent = n.textContent.replaceAll(c, r);
    },
    [chemin, reel],
  );
