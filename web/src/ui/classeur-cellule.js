// C-021 : style et texte d'une cellule de classeur, du moteur (DEC-162) vers le CSS ; commun à la grille et au dessin d'une plage (REQ-262, REQ-263, REQ-264).
const PX_PAR_PT = 4 / 3;
/** Dimensions d'une feuille : colonnes (A à XFD) et lignes. */
export const COLONNES = 16384;
export const LIGNES = 1048576;
/** Marge intérieure de chaque côté d'une cellule, en px (design : marges de 0 et 3 px). */
export const MARGE = 3;
/** Hauteur d'une ligne de texte en multiple de la taille de police (`line-height` de `.ya-classeur-cellule`). */
export const INTERLIGNE = 1.25;
const TYPE_TEXTE = 2;
const TYPE_NOMBRE = 1;
const DEBORDEMENT_MAX = 30;

// Équivalents libres présents sur la machine ; rien n'est chargé.
const EQUIVALENTS = { Calibri: "Carlito", Arial: "Liberation Sans", "Times New Roman": "Liberation Serif", "Courier New": "Liberation Mono" };
// Trait du moteur → épaisseur et style CSS.
const TRAITS = {
  thin: ["1px", "solid"],
  medium: ["2px", "solid"],
  thick: ["3px", "solid"],
  double: ["3px", "double"],
  dotted: ["1px", "dotted"],
  slantdashdot: ["2px", "dashed"],
  mediumdashed: ["2px", "dashed"],
  mediumdashdot: ["2px", "dashed"],
  mediumdashdotdot: ["2px", "dashed"],
};
const HORIZONTAL = { left: "left", center: "center", centerContinuous: "center", right: "right", justify: "justify", distributed: "justify" };
const VERTICAL = { top: "flex-start", center: "center", justify: "flex-start", distributed: "flex-start" };

/** Pile de polices : le nom du fichier, son équivalent libre, puis `sans-serif`. */
function famille(nom) {
  const propre = String(nom).replaceAll('"', "");
  return [`"${propre}"`, ...(EQUIVALENTS[propre] ? [`"${EQUIVALENTS[propre]}"`] : []), "sans-serif"].join(", ");
}

let contexteMesure;
/** Largeur en px d'un texte dans une police ; sans canvas (tests), une estimation par caractère. */
export function largeurTexte(texte, { taille, famille: pile, gras = false, italique = false }) {
  if (contexteMesure === undefined) contexteMesure = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(1, 1).getContext("2d") : null;
  if (!contexteMesure) return [...texte].length * taille * 0.55;
  contexteMesure.font = `${italique ? "italic" : "normal"} ${gras ? "bold" : "normal"} ${taille}px ${pile}`;
  return contexteMesure.measureText(texte).width;
}

/** Police d'une cellule (`font` du style du moteur) pour `largeurTexte` : taille en px, pile, gras, italique. */
export function policeCellule(font) {
  return { taille: +(font.sz * PX_PAR_PT).toFixed(2), famille: famille(font.name), gras: !!font.b, italique: !!font.i };
}

function couleur(modele, valeur) {
  return valeur === undefined ? "" : modele.resolveColor(valeur);
}

function traitCss(modele, item) {
  const [epaisseur, style] = TRAITS[item.style] ?? TRAITS.thin;
  return `${epaisseur} ${style} ${couleur(modele, item.color) || "var(--classeur-encre)"}`;
}

// Diagonales de la bordure : une ou deux lignes, avec des tirets selon le style.
function diagonales(modele, bordure) {
  const item = bordure.diagonal;
  if (!item) return [];
  // L'import d'IronCalc ne garde pas toujours le sens de la diagonale : sans sens connu, les deux sont tracées.
  const inconnu = !bordure.diagonal_up && !bordure.diagonal_down;
  const [epaisseur, style] = TRAITS[item.style] ?? TRAITS.thin;
  const trait = { couleur: couleur(modele, item.color) || "black", epaisseur: parseInt(epaisseur), tirets: style === "dashed" ? "6 4" : style === "dotted" ? "2 2" : "" };
  return [(bordure.diagonal_down || inconnu) && { ...trait, y1: 0, y2: 100 }, (bordure.diagonal_up || inconnu) && { ...trait, y1: 100, y2: 0 }].filter(Boolean);
}

/** `<svg>` des diagonales d'une cellule, posé sur elle ; l'épaisseur ne s'étire pas avec la cellule. */
export function diagonalesSvg(lignes) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "ya-classeur-diagonale");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  for (const { couleur: stroke, epaisseur, tirets, y1, y2 } of lignes) {
    const l = document.createElementNS(ns, "line");
    for (const [nom, valeur] of Object.entries({ x1: 0, y1, x2: 100, y2, stroke, "stroke-width": epaisseur, "vector-effect": "non-scaling-stroke" })) l.setAttribute(nom, valeur);
    if (tirets) l.setAttribute("stroke-dasharray", tirets);
    svg.append(l);
  }
  return svg;
}

// Alignement horizontal : celui du fichier, sinon le standard (nombre et date à droite, texte à gauche, booléen et erreur au centre).
function alignement(horizontal, type) {
  if (HORIZONTAL[horizontal]) return HORIZONTAL[horizontal];
  return type === TYPE_NOMBRE ? "right" : type === TYPE_TEXTE ? "left" : "center";
}

// Pixels de cellules vides voisines qu'un texte trop long recouvre : à droite s'il est à gauche, à gauche s'il est à droite, des deux côtés s'il est centré.
function debordement(modele, feuille, ligne, colonne, manque, aligne) {
  const parcourir = (pas, besoin) => {
    let pris = 0;
    for (let c = colonne + pas; pris < besoin && c >= 1 && c <= 16384 && Math.abs(c - colonne) <= DEBORDEMENT_MAX; c += pas) {
      if (modele.getCellContent(feuille, ligne, c) !== "") break;
      pris += modele.getColumnWidth(feuille, c);
    }
    return pris;
  };
  if (aligne === "right") return { gauche: parcourir(-1, manque), droite: 0 };
  if (aligne === "center") return { gauche: parcourir(-1, manque / 2), droite: parcourir(1, manque / 2) };
  return { gauche: 0, droite: parcourir(1, manque) };
}

/**
 * `cellule(modele, feuille, ligne, colonne, { largeur })` → `{ texte, css, texteCss, diagonales }` : le texte affiché (`###` pour un nombre trop large), le style de la cellule
 * et celui de son texte (qui déborde sur les cellules vides voisines), en propriétés CSS, et ses diagonales (`diagonalesSvg`). `largeur` : celle de la colonne, ou de la fusion.
 */
export function cellule(modele, feuille, ligne, colonne, { largeur = modele.getColumnWidth(feuille, colonne) } = {}) {
  const { style } = modele.getCellStyle(feuille, ligne, colonne);
  const type = modele.getCellType(feuille, ligne, colonne);
  const { font, border, fill } = style;
  const enveloppe = style.alignment?.wrap_text === true;
  const aligne = alignement(style.alignment?.horizontal, type);
  const police = policeCellule(font);
  const { taille, famille: pile } = police;
  const css = {
    "font-family": pile,
    "font-size": `${taille}px`,
    color: couleur(modele, font.color) || "var(--classeur-encre)",
    "background-color": couleur(modele, fill.color) || "var(--classeur-papier)",
    "text-align": aligne,
    "justify-content": VERTICAL[style.alignment?.vertical] ?? "flex-end",
    "border-right": "1px solid var(--classeur-quadrillage)",
    "border-bottom": "1px solid var(--classeur-quadrillage)",
  };
  if (font.b) css["font-weight"] = "bold";
  if (font.i) css["font-style"] = "italic";
  if (font.u || font.strike) css["text-decoration"] = [font.u && "underline", font.strike && "line-through"].filter(Boolean).join(" ");
  for (const cote of ["top", "right", "bottom", "left"]) if (border[cote]) css[`border-${cote}`] = traitCss(modele, border[cote]);

  let texte = modele.getFormattedCellValue(feuille, ligne, colonne);
  const texteCss = {};
  const lignesDiagonales = diagonales(modele, border);
  const disponible = largeur - 2 * MARGE;
  const necessaire = largeurTexte(texte, police);
  if (type === TYPE_NOMBRE && necessaire > disponible) {
    texte = "#".repeat(Math.max(1, Math.floor(disponible / largeurTexte("#", police))));
  } else if (enveloppe) {
    css["white-space"] = "normal";
    css["overflow-wrap"] = "anywhere";
  } else if (type === TYPE_TEXTE && necessaire > disponible) {
    const { gauche, droite } = debordement(modele, feuille, ligne, colonne, necessaire - disponible, aligne);
    if (gauche + droite > 0) {
      css.overflow = "visible";
      css["z-index"] = "1";
      Object.assign(texteCss, { flex: "none", width: `calc(100% + ${gauche + droite}px)`, "margin-left": `${-gauche}px` });
    }
  }
  return { texte, css, texteCss, diagonales: lignesDiagonales };
}
