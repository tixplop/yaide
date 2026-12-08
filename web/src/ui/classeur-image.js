import { plageDessinee } from "../classeur-balise.js";
import { cellule, diagonalesSvg, MARGE } from "./classeur-cellule.js";

// Dessin d'une plage de classeur en image, pour l'aperçu, le mode hybride et les exports (REQ-266, DEC-162) : les cellules de `classeur-cellule.js`, en styles en ligne
// (aucune feuille de style ne suit dans une image), dans un SVG `foreignObject` qui se dessine seul. Papier blanc, valeurs claires : rien ne dépend du thème de Yaide.
// Le texte est posé par `textContent` : jamais de HTML.
const SVG_NS = "http://www.w3.org/2000/svg";
const JETONS = ["--classeur-papier", "--classeur-quadrillage", "--classeur-encre"];
const CELLULE = { "box-sizing": "border-box", position: "absolute", display: "flex", "flex-direction": "column", padding: `0 ${MARGE}px`, overflow: "hidden", "white-space": "pre", "line-height": "1.25" };
const DIAGONALE = { position: "absolute", top: "0", left: "0", width: "100%", height: "100%", "pointer-events": "none" };

// Valeurs des jetons du papier, lues dans une zone en thème clair : celles du design system, jamais recopiées ici.
function lireJetons() {
  const zone = document.createElement("div");
  zone.dataset.theme = "light";
  zone.style.display = "none";
  document.body.append(zone);
  try {
    const style = getComputedStyle(zone);
    const lire = (nom) => {
      let v = style.getPropertyValue(nom).trim();
      for (let m = /^var\((--[\w-]+)\)$/.exec(v); m; m = /^var\((--[\w-]+)\)$/.exec(v)) v = style.getPropertyValue(m[1]).trim();
      return v;
    };
    return Object.fromEntries(JETONS.map((nom) => [nom, lire(nom)]));
  } finally {
    zone.remove();
  }
}

const poser = (e, proprietes, jetons) => {
  for (const [nom, valeur] of Object.entries(proprietes)) e.style.setProperty(nom, String(valeur).replace(/var\((--[\w-]+)\)/g, (tout, jeton) => jetons[jeton] ?? tout));
};

/** Modèle du classeur et balise lue (`lireBalise`) → `{ svg, largeur, hauteur }` (px), ou `null` si la balise reste en texte. */
export function dessinerClasseur(modele, balise) {
  const plage = balise && plageDessinee(modele, balise);
  if (!plage) return null;
  const { feuille, ligne1, colonne1, ligne2, colonne2 } = plage;
  const jetons = lireJetons();
  // Bord haut et gauche de chaque ligne ou colonne dans la plage, plus 1 px de quadrillage sur le bord de la plage ; une ligne ou une colonne masquée compte pour 0.
  const colonnes = [1];
  for (let c = colonne1; c <= colonne2; c++) colonnes.push(colonnes.at(-1) + modele.getColumnWidth(feuille, c));
  const lignes = [1];
  for (let l = ligne1; l <= ligne2; l++) lignes.push(lignes.at(-1) + modele.getRowHeight(feuille, l));
  const largeur = colonnes.at(-1);
  const hauteur = lignes.at(-1);
  const fusions = new Map();
  const couvertes = new Set();
  for (const f of modele.getMergedCells(feuille)) {
    if (f.row < ligne1 || f.row > ligne2 || f.column < colonne1 || f.column > colonne2) continue;
    fusions.set(`${f.row},${f.column}`, f);
    for (let l = f.row; l < f.row + f.height; l++) for (let c = f.column; c < f.column + f.width; c++) couvertes.add(`${l},${c}`);
    couvertes.delete(`${f.row},${f.column}`);
  }

  const papier = document.createElement("div");
  poser(papier, { position: "relative", width: `${largeur}px`, height: `${hauteur}px`, overflow: "hidden", "background-color": jetons["--classeur-quadrillage"] }, jetons);
  for (let l = ligne1; l <= ligne2; l++) {
    for (let c = colonne1; c <= colonne2; c++) {
      if (couvertes.has(`${l},${c}`)) continue;
      const f = fusions.get(`${l},${c}`);
      const c2 = f ? Math.min(c + f.width - 1, colonne2) : c;
      const l2 = f ? Math.min(l + f.height - 1, ligne2) : l;
      const larg = colonnes[c2 - colonne1 + 1] - colonnes[c - colonne1];
      const haut = lignes[l2 - ligne1 + 1] - lignes[l - ligne1];
      if (larg === 0 || haut === 0) continue;
      const { texte, css, texteCss, diagonales } = cellule(modele, feuille, l, c, { largeur: larg });
      const e = document.createElement("div");
      poser(e, { ...CELLULE, ...css, left: `${colonnes[c - colonne1]}px`, top: `${lignes[l - ligne1]}px`, width: `${larg}px`, height: `${haut}px`, ...(f && { "z-index": "1" }) }, jetons);
      const t = document.createElement("span");
      t.style.setProperty("min-width", "0");
      poser(t, texteCss, jetons);
      t.textContent = texte;
      e.append(t);
      if (diagonales.length) {
        const d = diagonalesSvg(diagonales);
        d.removeAttribute("class");
        poser(d, DIAGONALE, jetons);
        e.append(d);
      }
      papier.append(e);
    }
  }

  const racine = document.createElementNS(SVG_NS, "svg");
  racine.setAttribute("width", String(largeur));
  racine.setAttribute("height", String(hauteur));
  const fond = document.createElementNS(SVG_NS, "rect");
  for (const [cle, valeur] of Object.entries({ width: largeur, height: hauteur, fill: jetons["--classeur-papier"] })) fond.setAttribute(cle, String(valeur));
  const objet = document.createElementNS(SVG_NS, "foreignObject");
  objet.setAttribute("width", String(largeur));
  objet.setAttribute("height", String(hauteur));
  objet.append(papier);
  racine.append(fond, objet);
  return { svg: new XMLSerializer().serializeToString(racine), largeur, hauteur };
}
