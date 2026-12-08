// C-021 « Redimensionner » (REQ-269) : séparations des en-têtes, glisser pour changer la largeur d'une colonne ou la hauteur d'une ligne, trait de la future limite.
import { COLONNES, INTERLIGNE, LIGNES, largeurTexte, MARGE, policeCellule } from "./classeur-cellule.js";

const TAILLE_MIN = 10;
const BORD = 1; // trait de quadrillage du bord droit et du bord bas d'une cellule

// Nombre de lignes d'un texte dans `largeur` px : retours à la ligne du texte, puis mots (ou caractères d'un mot trop long) renvoyés.
function lignesDe(texte, police, largeur) {
  let total = 0;
  for (const paragraphe of texte.split("\n")) {
    let n = 1;
    let courante = "";
    for (const mot of paragraphe.split(/(?<= )/)) {
      if (largeurTexte(courante + mot, police) <= largeur || courante === "") courante += mot;
      else {
        n++;
        courante = mot;
      }
      while (largeurTexte(courante, police) > largeur && [...courante].length > 1) {
        const signes = [...courante];
        let k = signes.length - 1;
        while (k > 1 && largeurTexte(signes.slice(0, k).join(""), police) > largeur) k--;
        courante = signes.slice(k).join("");
        n++;
      }
    }
    total += n;
  }
  return total;
}

/**
 * Taille qu'un double-clic donne à la colonne ou à la ligne `indice` (`axe` « colonne » ou « ligne ») de `feuille` : la largeur du texte affiché le plus long,
 * ou la hauteur du contenu le plus haut, plus la marge des cellules ; les fusions sur plusieurs colonnes (ou lignes) sont ignorées, rien de non vide : le défaut de la feuille.
 */
export function tailleAjustee(modele, feuille, axe, indice) {
  const colonne = axe === "colonne";
  // La largeur de la dernière colonne et la hauteur de la dernière ligne servent de défauts de la feuille.
  const defaut = colonne ? modele.getColumnWidth(feuille, COLONNES) : modele.getRowHeight(feuille, LIGNES);
  const fusions = modele.getMergedCells(feuille);
  const autres = colonne ? modele.getRowsWithData(feuille, indice) : modele.getColumnsWithData(feuille, indice);
  let mesure = 0;
  for (const autre of autres) {
    const [l, c] = colonne ? [autre, indice] : [indice, autre];
    const texte = modele.getFormattedCellValue(feuille, l, c);
    if (texte === "") continue;
    const f = fusions.find((m) => l >= m.row && l < m.row + m.height && c >= m.column && c < m.column + m.width);
    if (f && (colonne ? f.width : f.height) > 1) continue;
    const { font, alignment } = modele.getCellStyle(feuille, l, c).style;
    const police = policeCellule(font);
    if (colonne) mesure = Math.max(mesure, ...texte.split("\n").map((t) => largeurTexte(t, police) + 2 * MARGE + BORD));
    else {
      let largeur = modele.getColumnWidth(feuille, c);
      if (f) for (let k = 1; k < f.width; k++) largeur += modele.getColumnWidth(feuille, c + k);
      const n = alignment?.wrap_text === true ? lignesDe(texte, police, largeur - 2 * MARGE) : texte.split("\n").length;
      mesure = Math.max(mesure, n * police.taille * INTERLIGNE + BORD);
    }
  }
  return mesure === 0 ? defaut : Math.max(TAILLE_MIN, Math.ceil(mesure));
}

/** Zone de prise (6 px, `aria-hidden`, sans rôle) du bord droit d'un en-tête de colonne (`axe` « colonne ») ou du bord bas d'un en-tête de ligne (« ligne »). */
export function separation(axe, indice) {
  const e = document.createElement("div");
  e.className = "ya-classeur-separation";
  e.dataset.axe = axe;
  e.dataset.indice = String(indice);
  e.setAttribute("aria-hidden", "true");
  return e;
}

/** Trait de la future limite : 4 px centrés sur `bord`, sur `longueur` px à partir de `debut` (le haut ou le bord gauche visible). */
export function trait(axe, bord, debut, longueur) {
  const e = document.createElement("div");
  e.className = "ya-classeur-trait-taille";
  e.setAttribute("aria-hidden", "true");
  e.dataset.axe = axe;
  if (axe === "colonne") Object.assign(e.style, { left: `${bord - 2}px`, top: `${debut}px`, width: "4px", height: `${longueur}px` });
  else Object.assign(e.style, { top: `${bord - 2}px`, left: `${debut}px`, height: "4px", width: `${longueur}px` });
  return e;
}

/** Décale d'`ecart` px les bords cumulés de `indice` à `n` : la grille suit le pointeur sans tout remesurer. */
export function decaler(cumul, n, indice, ecart) {
  for (let i = indice; i <= n; i++) cumul[i] += ecart;
}

/**
 * Glisser d'une séparation commencé par `debut` (pointerdown) : `surMouvement(taille)` à chaque changement (10 px au plus juste),
 * `surFin(taille, valide)` une fois : `valide` faux pour Échap, une perte de focus de la fenêtre ou une annulation du pointeur (`taille` = `base`).
 */
export function glisser({ zone, debut, axe, base, surMouvement, surFin }) {
  const origine = axe === "colonne" ? debut.clientX : debut.clientY;
  const page = document.documentElement.classList;
  const classe = axe === "colonne" ? "poignee-glisse-vertical" : "poignee-glisse-horizontal"; // curseur et sélection de toute la page (poignee.js)
  page.add(classe);
  if (debut.pointerId !== undefined) zone.setPointerCapture?.(debut.pointerId);
  let taille = base;
  const bouger = (e) => {
    const t = Math.max(TAILLE_MIN, base + (axe === "colonne" ? e.clientX : e.clientY) - origine);
    if (t === taille) return;
    taille = t;
    surMouvement(t);
  };
  const finir = (valide) => {
    zone.removeEventListener("pointermove", bouger);
    zone.removeEventListener("pointerup", relacher);
    zone.removeEventListener("pointercancel", annuler);
    document.removeEventListener("keydown", touche, true);
    window.removeEventListener("blur", annuler);
    page.remove(classe);
    if (debut.pointerId !== undefined) zone.releasePointerCapture?.(debut.pointerId);
    surFin(valide ? taille : base, valide);
  };
  const relacher = () => finir(true);
  const annuler = () => finir(false);
  const touche = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finir(false);
  };
  zone.addEventListener("pointermove", bouger);
  zone.addEventListener("pointerup", relacher);
  zone.addEventListener("pointercancel", annuler);
  document.addEventListener("keydown", touche, true);
  window.addEventListener("blur", annuler);
}
