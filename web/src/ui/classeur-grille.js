// C-021 : grille d'une feuille de classeur, virtualisée (REQ-262, REQ-263) : seules les lignes et colonnes visibles sont dans la page, jusqu'à XFD et 1 048 576.
import { cellule, COLONNES, diagonalesSvg, LIGNES } from "./classeur-cellule.js";
import { abonnerContour, copieContour, copieCourante, effacerContour, effacerContourDe, memoriserCopie } from "./classeur-copie.js";
import { noterPas, pasHistorique } from "./classeur-historique.js";
import { champSaisie } from "./classeur-saisie.js";
import { decaler, glisser, separation, tailleAjustee, trait } from "./classeur-taille.js";

const HAUTEUR_ENTETE = 22;
const LARGEUR_ENTETE = 40;
const PX_PAR_CHIFFRE = 8;
// Au-delà, les navigateurs ne savent plus défiler : la barre de défilement est alors à l'échelle.
const HAUTEUR_MAX = 16_000_000;
const SURPLUS = 2;
const VUE_PAR_DEFAUT = { largeur: 800, hauteur: 500 };

function element(balise, classe, role) {
  const e = document.createElement(balise);
  e.className = classe;
  if (role) e.setAttribute("role", role);
  return e;
}

/** Nom de colonne d'un numéro (1 → « A », 16384 → « XFD »). */
export function nomColonne(colonne) {
  let nom = "";
  for (let n = colonne; n > 0; n = Math.floor((n - 1) / 26)) nom = String.fromCharCode(65 + ((n - 1) % 26)) + nom;
  return nom;
}

// Bord droit cumulé de chaque ligne ou colonne : `cumul[i]` ; masquée (taille 0), elle n'occupe rien.
function cumuls(n, taille) {
  const cumul = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) cumul[i] = cumul[i - 1] + taille(i);
  return cumul;
}

// Premier indice (1 à n) dont le bord droit dépasse `valeur`, n à défaut.
function chercher(cumul, n, valeur) {
  let bas = 1;
  let haut = n;
  while (bas < haut) {
    const milieu = (bas + haut) >> 1;
    if (cumul[milieu] > valeur) haut = milieu;
    else bas = milieu + 1;
  }
  return bas;
}

/** Référence d'une cellule (2, 4 → « D2 »). */
export const reference = (ligne, colonne) => `${nomColonne(colonne)}${ligne}`;

/** Référence de la plage choisie (« A1:B1 »), ou de la cellule active si la plage est vide ou d'une cellule. */
export function referenceChoix({ active, plage }) {
  if (!plage || (plage.ligne1 === plage.ligne2 && plage.colonne1 === plage.colonne2)) return reference(active.ligne, active.colonne);
  return `${reference(plage.ligne1, plage.colonne1)}:${reference(plage.ligne2, plage.colonne2)}`;
}

/** Zone copiée et données du moteur, coupées à `hauteur` lignes et `largeur` colonnes : le moteur ne coupe pas. */
function rognerCopie({ range: [l1, c1, l2, c2], data }, hauteur, largeur) {
  const rogne = [l1, c1, Math.min(l2, l1 + hauteur - 1), Math.min(c2, c1 + largeur - 1)];
  const gardees = new Map();
  for (const [l, cellules] of data) if (l <= rogne[2]) gardees.set(l, new Map([...cellules].filter(([c]) => c <= rogne[3])));
  return [rogne, gardees, false];
}

/** Cellule `{ ligne, colonne }` sous un élément de la grille, `null` hors d'une cellule. */
export function celluleDe(cible) {
  const cel = cible instanceof Element ? cible.closest('[role="gridcell"]') : null;
  return cel && { ligne: Number(cel.parentElement.getAttribute("aria-rowindex")) - 1, colonne: Number(cel.getAttribute("aria-colindex")) - 1 };
}

/**
 * `grille({ nom, modele, etat, surChangement, surEtat, surFrappe, surFeuille, surHistorique })` → `<div role="grid">` en thème clair, quel que soit le thème de Yaide (règle d'usage des couleurs d'un classeur).
 * `etat` : `{ feuille (indice), active: { ligne, colonne }, plage: { ligne1, colonne1, ligne2, colonne2 }, defilement: { x, y } }` ; la grille écrit `active`, `plage` et `defilement`.
 * `rafraichir()` relit le modèle et `etat` (après un style, un changement de feuille) ; `changerFeuille()` en plus rend le défilement de la feuille.
 * `surChangement()` : après chaque saisie validée, effacement, annulation ; `surEtat()` : la cellule active, la plage ou le contenu ont changé ; `surFrappe(texte)` : frappe dans la saisie.
 * `surHistorique()` : après un Ctrl+Z ou Ctrl+Y (le modèle a changé sans que ce soit une saisie). `surFeuille(pas)` : Ctrl+Page précédente (-1) ou suivante (1). `activer(ligne, colonne)` rend la cellule active, plage vidée.
 * `surAnnonce(texte)` : « A2:B3 copiée. », « Collé en E2:F3. » (REQ-268) ; `detruire()` quand l'onglet ferme.
 * `appliquer(texte, dl, dc)` valide `texte` dans la cellule active puis la déplace ; `definirBrouillon(texte)` montre dans la cellule une saisie faite ailleurs ; `focaliser()`.
 */
export function grille({ nom, modele, etat, surChangement, surEtat, surFrappe, surFeuille, surHistorique, surAnnonce }) {
  const zone = element("div", "ya-classeur-grille", "grid");
  zone.dataset.theme = "light";
  zone.setAttribute("aria-multiselectable", "true");
  zone.setAttribute("aria-rowcount", String(LIGNES + 1));
  zone.setAttribute("aria-colcount", String(COLONNES + 1));
  let colonnes;
  let lignes;
  let fusions;
  let cle = "";
  let fin = null; // extrémité mobile de la plage (la cellule active est l'autre)
  let saisie = null; // { input, ligne, colonne }
  let brouillon = null;
  let redessin = false;
  let glisse = false;
  let taille = null; // glisser d'une séparation (REQ-269) : { axe, indice, base, courante }
  let geometrie = { entete: LARGEUR_ENTETE, decalage: 0 };

  function mesurer() {
    const feuille = etat.feuille;
    colonnes = cumuls(COLONNES, (c) => modele.getColumnWidth(feuille, c));
    lignes = cumuls(LIGNES, (l) => modele.getRowHeight(feuille, l));
    fusions = modele.getMergedCells(feuille);
    zone.setAttribute("aria-label", `Feuille ${modele.getWorksheetsProperties()[feuille].name} de ${nom}`);
  }

  function dessiner() {
    const feuille = etat.feuille;
    const largeurVue = zone.clientWidth || VUE_PAR_DEFAUT.largeur;
    const hauteurVue = zone.clientHeight || VUE_PAR_DEFAUT.hauteur;
    const hauteurTotale = lignes[LIGNES];
    const hauteurFond = Math.min(hauteurTotale, HAUTEUR_MAX);
    const defileMax = HAUTEUR_ENTETE + hauteurFond - hauteurVue;
    const hautLogique = defileMax > 0 ? (zone.scrollTop * (HAUTEUR_ENTETE + hauteurTotale - hauteurVue)) / defileMax : 0;
    const decalage = zone.scrollTop - hautLogique;
    let l0 = Math.max(1, chercher(lignes, LIGNES, hautLogique) - SURPLUS);
    let l1 = Math.min(LIGNES, chercher(lignes, LIGNES, hautLogique + hauteurVue) + SURPLUS);
    let c0 = Math.max(1, chercher(colonnes, COLONNES, zone.scrollLeft) - SURPLUS);
    let c1 = Math.min(COLONNES, chercher(colonnes, COLONNES, zone.scrollLeft + largeurVue) + SURPLUS);
    // Une fusion qui touche la fenêtre est dessinée par sa cellule d'angle, même hors de la fenêtre.
    for (const f of fusions) {
      if (f.row > l1 || f.row + f.height - 1 < l0 || f.column > c1 || f.column + f.width - 1 < c0) continue;
      l0 = Math.min(l0, f.row);
      c0 = Math.min(c0, f.column);
    }
    const chiffres = String(l1).length;
    const entete = LARGEUR_ENTETE + Math.max(0, chiffres - 4) * PX_PAR_CHIFFRE;
    const sheetId = modele.getWorksheetsProperties()[feuille].sheet_id;
    const copiee = copieContour();
    const contourCopie = copiee?.modele === modele && copiee.feuille === sheetId ? copiee.range : null;
    const clef = [feuille, contourCopie, l0, l1, c0, c1, entete, Math.round(decalage), taille?.courante, etat.active.ligne, etat.active.colonne, JSON.stringify(etat.plage ?? null), brouillon].join(",");
    if (clef === cle) return;
    cle = clef;
    geometrie = { entete, decalage };
    const avaitFocus = zone.contains(document.activeElement);

    const fond = element("div", "ya-classeur-fond");
    fond.style.width = `${entete + colonnes[COLONNES]}px`;
    fond.style.height = `${HAUTEUR_ENTETE + hauteurFond}px`;
    const haut = element("div", "ya-classeur-entetes", "row");
    haut.setAttribute("aria-rowindex", "1");
    const coin = element("div", "ya-classeur-coin");
    coin.setAttribute("aria-hidden", "true");
    coin.style.width = `${entete}px`;
    haut.append(coin);
    const { plage } = etat;
    const visibles = [];
    for (let c = c0; c <= c1; c++) {
      const largeur = colonnes[c] - colonnes[c - 1];
      if (largeur === 0) continue;
      visibles.push(c);
      const e = element("div", "ya-classeur-entete-colonne", "columnheader");
      e.setAttribute("aria-colindex", String(c + 1));
      e.textContent = nomColonne(c);
      e.append(separation("colonne", c));
      if (plage ? c >= plage.colonne1 && c <= plage.colonne2 : c === etat.active.colonne) e.classList.add("ya-classeur-entete-choisi");
      e.style.left = `${entete + colonnes[c - 1]}px`;
      e.style.width = `${largeur}px`;
      haut.append(e);
    }
    fond.append(haut);

    const fusionDe = new Map();
    const couvertes = new Set();
    for (const f of fusions) {
      fusionDe.set(`${f.row},${f.column}`, f);
      for (let l = f.row; l < f.row + f.height; l++) for (let c = f.column; c < f.column + f.width; c++) if (l !== f.row || c !== f.column) couvertes.add(`${l},${c}`);
    }
    for (let l = l0; l <= l1; l++) {
      const hauteur = lignes[l] - lignes[l - 1];
      if (hauteur === 0) continue;
      const ligne = element("div", "ya-classeur-ligne", "row");
      ligne.setAttribute("aria-rowindex", String(l + 1));
      ligne.style.top = `${HAUTEUR_ENTETE + lignes[l - 1] + decalage}px`;
      ligne.style.height = `${hauteur}px`;
      ligne.style.width = `${entete + colonnes[COLONNES]}px`;
      const numero = element("div", "ya-classeur-entete-ligne", "rowheader");
      numero.setAttribute("aria-colindex", "1");
      numero.textContent = String(l);
      if (plage ? l >= plage.ligne1 && l <= plage.ligne2 : l === etat.active.ligne) numero.classList.add("ya-classeur-entete-choisi");
      numero.style.width = `${entete}px`;
      ligne.append(numero);
      const bas = separation("ligne", l);
      bas.style.width = `${entete}px`;
      ligne.append(bas);
      for (const c of visibles) {
        if (couvertes.has(`${l},${c}`)) continue;
        const f = fusionDe.get(`${l},${c}`);
        const largeur = f ? colonnes[c + f.width - 1] - colonnes[c - 1] : colonnes[c] - colonnes[c - 1];
        const { texte, css, texteCss, diagonales } = cellule(modele, feuille, l, c, { largeur });
        const e = element("div", "ya-classeur-cellule", "gridcell");
        e.setAttribute("aria-colindex", String(c + 1));
        if (f) {
          e.setAttribute("aria-colspan", String(f.width));
          e.setAttribute("aria-rowspan", String(f.height));
        }
        for (const [propriete, valeur] of Object.entries(css)) e.style.setProperty(propriete, valeur);
        e.style.left = `${entete + colonnes[c - 1]}px`;
        e.style.width = `${largeur}px`;
        e.style.height = `${f ? lignes[l + f.height - 1] - lignes[l - 1] : hauteur}px`;
        if (f) e.style.zIndex = "1";
        const actif = l === etat.active.ligne && c === etat.active.colonne;
        e.tabIndex = actif ? 0 : -1;
        if (actif) e.classList.add("ya-classeur-active");
        if (plage && l >= plage.ligne1 && l <= plage.ligne2 && c >= plage.colonne1 && c <= plage.colonne2) {
          e.setAttribute("aria-selected", "true");
          if (!actif) e.classList.add("ya-classeur-plage");
        }
        const t = element("span", "ya-classeur-texte");
        t.textContent = actif && brouillon !== null ? brouillon : texte;
        for (const [propriete, valeur] of Object.entries(texteCss)) t.style.setProperty(propriete, valeur);
        e.append(t);
        if (diagonales.length) e.append(diagonalesSvg(diagonales));
        ligne.append(e);
      }
      fond.append(ligne);
    }
    if (plage && (plage.ligne1 !== plage.ligne2 || plage.colonne1 !== plage.colonne2)) {
      const contour = element("div", "ya-classeur-contour-plage");
      contour.style.left = `${entete + colonnes[plage.colonne1 - 1]}px`;
      contour.style.top = `${HAUTEUR_ENTETE + lignes[plage.ligne1 - 1] + decalage}px`;
      contour.style.width = `${colonnes[plage.colonne2] - colonnes[plage.colonne1 - 1]}px`;
      contour.style.height = `${lignes[plage.ligne2] - lignes[plage.ligne1 - 1]}px`;
      fond.append(contour);
    }
    if (contourCopie) {
      const [l1c, c1c, l2c, c2c] = contourCopie;
      const tirets = element("div", "ya-classeur-contour-copie");
      tirets.style.left = `${entete + colonnes[c1c - 1]}px`;
      tirets.style.top = `${HAUTEUR_ENTETE + lignes[l1c - 1] + decalage}px`;
      tirets.style.width = `${colonnes[c2c] - colonnes[c1c - 1]}px`;
      tirets.style.height = `${lignes[l2c] - lignes[l1c - 1]}px`;
      fond.append(tirets);
    }
    if (taille) {
      const colonne = taille.axe === "colonne";
      fond.append(colonne ? trait("colonne", entete + colonnes[taille.indice], zone.scrollTop, hauteurVue) : trait("ligne", HAUTEUR_ENTETE + lignes[taille.indice] + decalage, zone.scrollLeft, largeurVue));
    }
    redessin = true;
    if (saisie) placerSaisie(fond);
    const debut = saisie?.input.selectionStart;
    const finSel = saisie?.input.selectionEnd;
    zone.replaceChildren(fond);
    if (saisie && avaitFocus) {
      saisie.input.focus({ preventScroll: true });
      saisie.input.setSelectionRange(debut, finSel);
    } else if (avaitFocus) focaliser();
    redessin = false;
  }

  function placerSaisie(fond) {
    const { input, ligne, colonne } = saisie;
    const { entete, decalage } = geometrie;
    input.style.left = `${entete + colonnes[colonne - 1]}px`;
    input.style.top = `${HAUTEUR_ENTETE + lignes[ligne - 1] + decalage}px`;
    input.style.width = `${colonnes[colonne] - colonnes[colonne - 1]}px`;
    input.style.height = `${lignes[ligne] - lignes[ligne - 1]}px`;
    fond.append(input);
  }

  function focaliser() {
    zone.querySelector(".ya-classeur-active")?.focus({ preventScroll: true });
  }

  // Défile juste assez pour montrer la cellule.
  function montrer(ligne, colonne) {
    const largeurVue = zone.clientWidth || VUE_PAR_DEFAUT.largeur;
    const hauteurVue = zone.clientHeight || VUE_PAR_DEFAUT.hauteur;
    const { entete } = geometrie;
    if (colonnes[colonne - 1] < zone.scrollLeft) zone.scrollLeft = colonnes[colonne - 1];
    else if (entete + colonnes[colonne] > zone.scrollLeft + largeurVue) zone.scrollLeft = entete + colonnes[colonne] - largeurVue;
    const hauteurTotale = lignes[LIGNES];
    const defileMax = HAUTEUR_ENTETE + Math.min(hauteurTotale, HAUTEUR_MAX) - hauteurVue;
    const echelle = defileMax > 0 ? (HAUTEUR_ENTETE + hauteurTotale - hauteurVue) / defileMax : 1;
    const hautLogique = zone.scrollTop * echelle;
    const visible = hauteurVue - HAUTEUR_ENTETE;
    if (lignes[ligne - 1] < hautLogique) zone.scrollTop = lignes[ligne - 1] / echelle;
    else if (lignes[ligne] > hautLogique + visible) zone.scrollTop = (lignes[ligne] - visible) / echelle;
    etat.defilement = { x: zone.scrollLeft, y: zone.scrollTop };
  }

  function rafraichir() {
    mesurer();
    cle = "";
    dessiner();
  }

  const contenu = (l, c) => modele.getCellContent(etat.feuille, l, c);
  const normaliser = (a, b) => ({ ligne1: Math.min(a.ligne, b.ligne), colonne1: Math.min(a.colonne, b.colonne), ligne2: Math.max(a.ligne, b.ligne), colonne2: Math.max(a.colonne, b.colonne) });

  // Cellule voisine dans le sens `pas`, sans boucler aux bords ; les lignes et colonnes masquées sont sautées.
  function voisin(cumul, n, i, pas) {
    let j = i + pas;
    while (j >= 1 && j <= n && cumul[j] === cumul[j - 1]) j += pas;
    return j >= 1 && j <= n ? j : i;
  }

  function changerEtat(cible) {
    cle = "";
    montrer(cible.ligne, cible.colonne);
    dessiner();
    surEtat?.();
  }

  function choisir(ligne, colonne) {
    etat.active = { ligne, colonne };
    etat.plage = null;
    fin = null;
    brouillon = null;
    changerEtat(etat.active);
  }

  function etendre(ligne, colonne) {
    fin = { ligne, colonne };
    etat.plage = normaliser(etat.active, fin);
    changerEtat(fin);
  }

  function deplacer(dl, dc, plus = false) {
    const base = plus ? (fin ?? etat.active) : etat.active;
    const ligne = dl ? voisin(lignes, LIGNES, base.ligne, dl) : base.ligne;
    const colonne = dc ? voisin(colonnes, COLONNES, base.colonne, dc) : base.colonne;
    if (plus) etendre(ligne, colonne);
    else choisir(ligne, colonne);
  }

  function appliquer(texte, dl = 0, dc = 0, rendreFocus = true) {
    const ancienne = saisie;
    saisie = null;
    ancienne?.input.remove();
    brouillon = null;
    effacerContour();
    const { ligne, colonne } = etat.active;
    if (texte !== contenu(ligne, colonne)) {
      modele.setUserInput(etat.feuille, ligne, colonne, texte);
      noterPas(modele);
      surChangement?.();
    }
    cle = "";
    if (dl || dc) deplacer(dl, dc);
    else changerEtat(etat.active);
    if (rendreFocus) focaliser();
  }

  function abandonner() {
    const ancienne = saisie;
    saisie = null;
    ancienne?.input.remove();
    brouillon = null;
    cle = "";
    dessiner();
    focaliser();
    surEtat?.();
  }

  function effacer() {
    const p = etat.plage ?? { ligne1: etat.active.ligne, colonne1: etat.active.colonne, ligne2: etat.active.ligne, colonne2: etat.active.colonne };
    modele.rangeClearContents(etat.feuille, p.ligne1, p.colonne1, p.ligne2, p.colonne2);
    noterPas(modele);
    surChangement?.();
    changerEtat(etat.active);
  }

  function historique(annuler) {
    if (!(annuler ? modele.canUndo() : modele.canRedo())) return;
    pasHistorique(modele, annuler);
    surHistorique?.();
    mesurer();
    changerEtat(etat.active);
  }

  // Copier (REQ-268) : le moteur copie la plage choisie du modèle ; une cellule fusionnée compte pour toute sa surface.
  function copier(e) {
    const { ligne, colonne } = etat.active;
    const fusion = etat.plage ? null : fusions.find((f) => ligne >= f.row && ligne < f.row + f.height && colonne >= f.column && colonne < f.column + f.width);
    const p = etat.plage ?? (fusion ? { ligne1: fusion.row, colonne1: fusion.column, ligne2: fusion.row + fusion.height - 1, colonne2: fusion.column + fusion.width - 1 } : normaliser(etat.active, etat.active));
    modele.setSelectedSheet(etat.feuille);
    modele.setSelectedCell(ligne, colonne);
    modele.setSelectedRange(p.ligne1, p.colonne1, p.ligne2, p.colonne2);
    const { csv, data, range } = modele.copyToClipboard();
    e.clipboardData.setData("text/plain", csv);
    memoriserCopie({ texte: csv, data, range, modele, feuille: modele.getWorksheetsProperties()[etat.feuille].sheet_id });
    surAnnonce?.(`${referenceChoix({ active: { ligne: p.ligne1, colonne: p.colonne1 }, plage: p })} copiée.`);
  }

  // Coller (REQ-268) : une copie de Yaide (même texte) garde formules décalées et styles, et se répète pour remplir une plage choisie plus grande ; un texte d'ailleurs est saisi valeur par valeur, à sa taille.
  function coller(e) {
    const texte = e.clipboardData?.getData("text/plain") ?? "";
    if (texte === "") return;
    const { ligne, colonne } = etat.plage ? { ligne: etat.plage.ligne1, colonne: etat.plage.colonne1 } : etat.active;
    modele.setSelectedSheet(etat.feuille);
    const copiee = copieCourante();
    const lf = (t) => t.replace(/\r\n/g, "\n");
    let range;
    let pas = 1;
    if (copiee && lf(copiee.texte) === lf(texte)) {
      const source = copiee.modele.getWorksheetsProperties().findIndex((f) => f.sheet_id === copiee.feuille);
      const [l1, c1, l2, c2] = copiee.range;
      const hc = l2 - l1 + 1;
      const lc = c2 - c1 + 1;
      // La zone : la taille de la plage choisie si elle est plus grande que la copie, rognée au bord de la feuille.
      const hz = Math.min(Math.max(etat.plage ? etat.plage.ligne2 - ligne + 1 : 1, hc), LIGNES - ligne + 1);
      const lz = Math.min(Math.max(etat.plage ? etat.plage.colonne2 - colonne + 1 : 1, lc), COLONNES - colonne + 1);
      pas = 0;
      for (let dl = 0; dl < hz; dl += hc) {
        for (let dc = 0; dc < lz; dc += lc) {
          modele.setSelectedCell(ligne + dl, colonne + dc);
          modele.pasteFromClipboard(source < 0 ? 0 : source, ...rognerCopie(copiee, hz - dl, lz - dc));
          pas++;
        }
      }
      range = [ligne, colonne, ligne + hz - 1, colonne + lz - 1];
    } else {
      modele.setSelectedCell(ligne, colonne);
      const rangees = lf(texte).split("\n");
      if (rangees[rangees.length - 1] === "") rangees.pop();
      if (!rangees.length) return;
      const hauteur = Math.min(rangees.length, LIGNES - ligne + 1);
      const largeur = Math.min(Math.max(...rangees.map((r) => r.split("\t").length)), COLONNES - colonne + 1);
      modele.pasteCsvText({ sheet: etat.feuille, row: ligne, column: colonne, width: largeur, height: hauteur }, rangees.slice(0, hauteur).map((r) => r.split("\t").slice(0, largeur).join("\t")).join("\n"));
      range = [ligne, colonne, ligne + hauteur - 1, colonne + largeur - 1];
    }
    const p = { ligne1: range[0], colonne1: range[1], ligne2: range[2], colonne2: range[3] };
    noterPas(modele, pas);
    surChangement?.();
    etat.plage = p.ligne1 === p.ligne2 && p.colonne1 === p.colonne2 ? null : p;
    const { active } = etat;
    if (active.ligne < p.ligne1 || active.ligne > p.ligne2 || active.colonne < p.colonne1 || active.colonne > p.colonne2) etat.active = { ligne: p.ligne1, colonne: p.colonne1 };
    fin = null;
    brouillon = null;
    mesurer();
    changerEtat(etat.active);
    surAnnonce?.(`Collé en ${referenceChoix(etat)}.`);
  }

  function ouvrirSaisie(texte) {
    const { ligne, colonne } = etat.active;
    const { css } = cellule(modele, etat.feuille, ligne, colonne);
    const input = champSaisie({
      reference: reference(ligne, colonne),
      texte,
      css,
      surFrappe,
      surPerte: () => !redessin && saisie?.input === input && appliquer(input.value, 0, 0, false),
      surValider: (dl, dc) => appliquer(input.value, dl, dc),
      surAbandon: abandonner,
    });
    saisie = { input, ligne, colonne };
    cle = "";
    montrer(ligne, colonne);
    dessiner();
    input.focus({ preventScroll: true });
    input.setSelectionRange(texte.length, texte.length);
    surFrappe?.(texte);
    return input;
  }

  const TOUCHES = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  zone.addEventListener("keydown", (e) => {
    if (e.target.classList.contains("ya-classeur-saisie") || e.target.closest('[role="menu"]')) return;
    const { key, shiftKey } = e;
    const altGr = e.ctrlKey && e.altKey;
    if ((e.ctrlKey || e.metaKey) && !altGr) {
      const k = key.toLowerCase();
      if (key === "PageUp" || key === "PageDown") surFeuille?.(key === "PageDown" ? 1 : -1);
      else if (k === "z" || k === "y") historique(k === "z" && !shiftKey);
      else if (!["f", "h"].includes(k)) return; // Ctrl+C et Ctrl+V : les événements `copy` et `paste` du navigateur, plus bas
      e.preventDefault();
      e.stopPropagation();
    } else if (TOUCHES[key]) {
      e.preventDefault();
      deplacer(...TOUCHES[key], shiftKey);
    } else if (key === "Enter") {
      e.preventDefault();
      deplacer(shiftKey ? -1 : 1, 0);
    } else if (key === "F2") {
      e.preventDefault();
      ouvrirSaisie(contenu(etat.active.ligne, etat.active.colonne));
    } else if (key === "Escape") {
      effacerContour();
    } else if (key === "Delete") {
      e.preventDefault();
      effacer();
    } else if (key.length === 1 && (!e.altKey || altGr)) {
      e.preventDefault();
      ouvrirSaisie(key);
    }
  });

  // Hors saisie : dans une saisie ou un menu, Ctrl+C et Ctrl+V copient et collent du texte comme partout.
  const dansCellules = (e) => !e.target.classList.contains("ya-classeur-saisie") && !e.target.closest('[role="menu"]');
  for (const [type, action] of [["copy", copier], ["paste", coller]]) {
    zone.addEventListener(type, (e) => {
      if (!dansCellules(e)) return;
      e.preventDefault();
      action(e);
    });
  }

  zone.addEventListener("mousedown", (e) => {
    const cible = celluleDe(e.target);
    if (e.button !== 0 || !cible) return;
    e.preventDefault();
    if (saisie) appliquer(saisie.input.value);
    if (e.shiftKey) etendre(cible.ligne, cible.colonne);
    else {
      choisir(cible.ligne, cible.colonne);
      glisse = true;
      document.addEventListener("mouseup", () => (glisse = false), { once: true });
    }
    focaliser();
  });
  zone.addEventListener("mouseover", (e) => {
    const cible = celluleDe(e.target);
    if (glisse && cible && (cible.ligne !== (fin ?? etat.active).ligne || cible.colonne !== (fin ?? etat.active).colonne)) etendre(cible.ligne, cible.colonne);
  });
  // Glisser une séparation d'en-tête (REQ-269) : la taille n'est qu'affichée jusqu'au relâcher.
  zone.addEventListener("pointerdown", (e) => {
    const prise = e.target instanceof Element ? e.target.closest(".ya-classeur-separation") : null;
    if (e.button !== 0 || !prise || taille) return;
    e.preventDefault();
    const axe = prise.dataset.axe;
    const indice = Number(prise.dataset.indice);
    if (saisie) appliquer(saisie.input.value);
    const cumul = axe === "colonne" ? colonnes : lignes;
    const base = cumul[indice] - cumul[indice - 1];
    taille = { axe, indice, base, courante: base };
    glisser({
      zone,
      debut: e,
      axe,
      base,
      surMouvement: (t) => {
        decaler(cumul, axe === "colonne" ? COLONNES : LIGNES, indice, t - taille.courante);
        taille.courante = t;
        taille.deplace = true;
        cle = "";
        dessiner();
      },
      surFin: (t, valide) => {
        const deplace = taille.deplace === true;
        taille = null;
        if (valide && t !== base) {
          if (axe === "colonne") modele.setColumnsWidth(etat.feuille, indice, indice, t);
          else modele.setRowsHeight(etat.feuille, indice, indice, t);
          noterPas(modele);
          surChangement?.();
        }
        // Appui puis relâcher sans bouger : la grille n'est pas redessinée, pour que le double-clic qui suit arrive sur la même séparation.
        if (deplace) {
          mesurer();
          cle = "";
          dessiner();
        }
        focaliser();
      },
    });
  });
  zone.addEventListener("dblclick", (e) => {
    // Le glisser capture le pointeur : dans un vrai navigateur, la cible du double-clic est la zone ; on retrouve la séparation sous le pointeur.
    const prise = document.elementsFromPoint?.(e.clientX, e.clientY).find((x) => x.classList.contains("ya-classeur-separation")) ?? (e.target instanceof Element ? e.target.closest(".ya-classeur-separation") : null);
    if (prise) {
      // Ajustement automatique (REQ-269) : un seul pas d'historique, seulement si la taille change.
      const colonne = prise.dataset.axe === "colonne";
      const indice = Number(prise.dataset.indice);
      const t = tailleAjustee(modele, etat.feuille, prise.dataset.axe, indice);
      if (t !== (colonne ? modele.getColumnWidth(etat.feuille, indice) : modele.getRowHeight(etat.feuille, indice))) {
        if (colonne) modele.setColumnsWidth(etat.feuille, indice, indice, t);
        else modele.setRowsHeight(etat.feuille, indice, indice, t);
        noterPas(modele);
        surChangement?.();
        mesurer();
        cle = "";
        dessiner();
      }
      focaliser();
      return;
    }
    if (!celluleDe(e.target) || saisie) return;
    ouvrirSaisie(contenu(etat.active.ligne, etat.active.colonne));
  });

  zone.addEventListener("scroll", () => {
    etat.defilement = { x: zone.scrollLeft, y: zone.scrollTop };
    dessiner();
  });
  const desabonner = abonnerContour(() => {
    cle = "";
    if (zone.isConnected) dessiner();
  });
  zone.detruire = () => {
    desabonner();
    effacerContourDe(modele);
  };
  zone.rafraichir = rafraichir;
  zone.changerFeuille = () => {
    saisie?.input.remove();
    saisie = null;
    brouillon = null;
    fin = null;
    rafraichir();
    zone.scrollLeft = etat.defilement?.x ?? 0;
    zone.scrollTop = etat.defilement?.y ?? 0;
  };
  zone.appliquer = appliquer;
  zone.activer = choisir;
  zone.focaliser = focaliser;
  zone.validerSaisie = () => saisie && appliquer(saisie.input.value, 0, 0, false);
  zone.definirBrouillon = (texte) => {
    brouillon = texte;
    if (saisie && texte !== null) saisie.input.value = texte;
    dessiner();
  };
  rafraichir();
  // Une fois dans la page : la taille de la vue est connue, le défilement de l'onglet peut être rendu.
  if (typeof ResizeObserver === "function") {
    let defilementApplique = false;
    const observateur = new ResizeObserver(() => {
      if (!zone.isConnected) return observateur.disconnect();
      if (!defilementApplique && etat.defilement) {
        zone.scrollLeft = etat.defilement.x;
        zone.scrollTop = etat.defilement.y;
      }
      defilementApplique = true;
      dessiner();
    });
    observateur.observe(zone);
  }
  return zone;
}
