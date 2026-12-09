// Balise d'un classeur dans un document markdown, `![[calc.xlsx:Stats:A1:C12]]` (REQ-266) : lecture de la balise et plage à dessiner.
import { COLONNES, LIGNES } from "./ui/classeur-cellule.js";

/** Au-delà, la balise reste du texte (la page doit rester fluide). */
const CELLULES_MAX = 10000;

const CELLULE = /^([A-Za-z]{1,3})(\d{1,7})$/;

function numeroColonne(lettres) {
  let n = 0;
  for (const c of lettres.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n;
}

// « C12 » → `{ ligne, colonne }`, `null` si la référence sort de la feuille.
function cellule(lettres, chiffres) {
  const colonne = numeroColonne(lettres);
  const ligne = Number(chiffres);
  return colonne >= 1 && colonne <= COLONNES && ligne >= 1 && ligne <= LIGNES ? { ligne, colonne } : null;
}

// Suite après la feuille : `[]`, `[début]`, `[début, fin]` ou `[début, lettres, chiffres]` (`B:2`) → `{ debut, fin }`, `null` si elle est invalide.
function lirePlage(parties) {
  if (parties.length > 3) return null;
  const [debut, ...reste] = parties;
  if (debut === undefined) return { debut: null, fin: null };
  const m = CELLULE.exec(debut);
  if (!m) return null;
  const de = cellule(m[1], m[2]);
  if (!de) return null;
  if (reste.length === 0) return { debut: de, fin: null };
  const texteFin = reste.join("");
  const f = CELLULE.exec(texteFin);
  if (!f || (reste.length === 2 && !/^[A-Za-z]+$/.test(reste[0]))) return null;
  const a = cellule(f[1], f[2]);
  return a && { debut: de, fin: a };
}

/**
 * Texte d'une balise (`calc.xlsx:Stats:A1:C12`, avec ou sans `![[ ]]`) → `{ fichier, feuille, debut, fin }`, `null` si ce n'est pas un classeur ou si la suite est invalide.
 * `feuille` : `null` pour la première ; `debut` et `fin` : `{ ligne, colonne }` ou `null`. Une suite qui commence par une cellule (`A1:A2`) désigne la première feuille :
 * `autre` donne alors l'autre lecture, où cette cellule est le nom d'une feuille, à prendre si une feuille porte ce nom.
 * `avecCsv` : un `.csv` est lu aussi (`ventes.csv:B2:B4`, sans feuille ni `autre`), pour les plages des graphiques (REQ-273).
 */
export function lireBalise(texte, avecCsv = false) {
  const interieur = /^!\[\[(.*)\]\]$/s.exec(texte)?.[1] ?? texte;
  if (interieur.includes("|")) return null;
  const separateur = interieur.search(/[#:]/);
  const fichier = separateur < 0 ? interieur : interieur.slice(0, separateur);
  const csv = avecCsv && /\.csv$/i.test(fichier);
  if (!csv && !/\.(xlsx|ods)$/i.test(fichier)) return null;
  if (separateur < 0) return { fichier, feuille: null, debut: null, fin: null };
  const parties = interieur.slice(separateur + 1).split(":");
  if (CELLULE.test(parties[0])) {
    const plage = lirePlage(parties);
    if (!plage) return null;
    if (csv) return { fichier, feuille: null, ...plage };
    const autre = lirePlage(parties.slice(1));
    return { fichier, feuille: null, ...plage, ...(autre && { autre: { feuille: parties[0], ...autre } }) };
  }
  if (csv || parties[0] === "") return null;
  const plage = lirePlage(parties.slice(1));
  return plage && { fichier, feuille: parties[0], ...plage };
}

/**
 * Plage à dessiner : `{ feuille (indice), ligne1, colonne1, ligne2, colonne2 }`, ou `null` (feuille absente, aucune cellule non vide, plus de 10 000 cellules).
 * Sans début : le plus petit rectangle des cellules non vides ; début seul : jusqu'à la dernière ligne et colonne non vides ; début et fin : tels quels.
 */
export function plageDessinee(modele, balise) {
  const noms = modele.getWorksheetsProperties().map((p) => p.name);
  let { feuille, debut, fin } = balise;
  if (feuille === null && balise.autre && noms.includes(balise.autre.feuille)) ({ feuille, debut, fin } = balise.autre);
  const indice = feuille === null ? 0 : noms.indexOf(feuille);
  if (indice < 0) return null;
  const [l1, c1] = fin ? [Math.min(debut?.ligne ?? 1, fin.ligne), Math.min(debut?.colonne ?? 1, fin.colonne)] : [debut?.ligne ?? 1, debut?.colonne ?? 1];
  const [l2, c2] = fin ? [Math.max(debut?.ligne ?? 1, fin.ligne), Math.max(debut?.colonne ?? 1, fin.colonne)] : [LIGNES, COLONNES];
  // Cellules non vides : celles de la zone [l1..l2] × [c1..c2] (leur rectangle), et la dernière ligne et colonne non vides de la feuille (fin d'un début sans fin).
  let haut = Infinity;
  let bas = 0;
  let gauche = Infinity;
  let droite = 0;
  let derniereLigne = 0;
  let derniereColonne = 0;
  for (let c = fin ? c1 : 1; c <= (fin ? c2 : COLONNES); c++) {
    for (const l of modele.getRowsWithData(indice, c)) {
      // `getRowsWithData` compte aussi une cellule qui n'a qu'un style.
      if (modele.getCellContent(indice, l, c) === "") continue;
      derniereLigne = Math.max(derniereLigne, l);
      derniereColonne = Math.max(derniereColonne, c);
      if (l < l1 || l > l2 || c < c1 || c > c2) continue;
      haut = Math.min(haut, l);
      bas = Math.max(bas, l);
      gauche = Math.min(gauche, c);
      droite = Math.max(droite, c);
    }
  }
  if (bas === 0) return null;
  const rect = fin
    ? { ligne1: l1, colonne1: c1, ligne2: l2, colonne2: c2 }
    : debut
      ? { ligne1: l1, colonne1: c1, ligne2: derniereLigne, colonne2: derniereColonne }
      : { ligne1: haut, colonne1: gauche, ligne2: bas, colonne2: droite };
  if ((rect.ligne2 - rect.ligne1 + 1) * (rect.colonne2 - rect.colonne1 + 1) > CELLULES_MAX) return null;
  return { feuille: indice, ...rect };
}
