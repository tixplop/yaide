// C-021 : grille d'une feuille de classeur, virtualisée (REQ-262, REQ-263) : seules les lignes et colonnes visibles sont dans la page, jusqu'à XFD et 1 048 576.
import { cellule, diagonalesSvg } from "./classeur-cellule.js";

const COLONNES = 16384;
const LIGNES = 1048576;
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

/**
 * `grille({ nom, modele, etat })` → `<div role="grid">` en thème clair, quel que soit le thème de Yaide (règle d'usage des couleurs d'un classeur).
 * `etat` : `{ feuille (indice), active: { ligne, colonne }, plage: { ligne1, colonne1, ligne2, colonne2 }, defilement: { x, y } }` ; seul `defilement` est écrit.
 * `rafraichir()` relit le modèle et `etat` (après une saisie, un style, un changement de feuille).
 */
export function grille({ nom, modele, etat }) {
  const zone = element("div", "ya-classeur-grille", "grid");
  zone.dataset.theme = "light";
  zone.setAttribute("aria-multiselectable", "true");
  zone.setAttribute("aria-rowcount", String(LIGNES + 1));
  zone.setAttribute("aria-colcount", String(COLONNES + 1));
  let colonnes;
  let lignes;
  let fusions;
  let cle = "";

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
    const clef = [feuille, l0, l1, c0, c1, entete, Math.round(decalage), etat.active.ligne, etat.active.colonne, JSON.stringify(etat.plage ?? null)].join(",");
    if (clef === cle) return;
    cle = clef;

    const fond = element("div", "ya-classeur-fond");
    fond.style.width = `${entete + colonnes[COLONNES]}px`;
    fond.style.height = `${HAUTEUR_ENTETE + hauteurFond}px`;
    const haut = element("div", "ya-classeur-entetes", "row");
    haut.setAttribute("aria-rowindex", "1");
    const coin = element("div", "ya-classeur-coin");
    coin.setAttribute("aria-hidden", "true");
    coin.style.width = `${entete}px`;
    haut.append(coin);
    const visibles = [];
    for (let c = c0; c <= c1; c++) {
      const largeur = colonnes[c] - colonnes[c - 1];
      if (largeur === 0) continue;
      visibles.push(c);
      const e = element("div", "ya-classeur-entete-colonne", "columnheader");
      e.setAttribute("aria-colindex", String(c + 1));
      e.textContent = nomColonne(c);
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
    const { plage } = etat;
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
      numero.style.width = `${entete}px`;
      ligne.append(numero);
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
        t.textContent = texte;
        for (const [propriete, valeur] of Object.entries(texteCss)) t.style.setProperty(propriete, valeur);
        e.append(t);
        if (diagonales.length) e.append(diagonalesSvg(diagonales));
        ligne.append(e);
      }
      fond.append(ligne);
    }
    zone.replaceChildren(fond);
  }

  function rafraichir() {
    mesurer();
    cle = "";
    dessiner();
  }

  zone.addEventListener("scroll", () => {
    etat.defilement = { x: zone.scrollLeft, y: zone.scrollTop };
    dessiner();
  });
  zone.rafraichir = rafraichir;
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
