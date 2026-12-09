// C-021 : classeur `.xlsx` ou `.ods` dans un onglet (REQ-262 à REQ-264) : barre de formule et grille, d'après le `Model` du moteur (DEC-162).
import { barreCellules } from "./classeur-barre.js";
import { feuilles } from "./classeur-feuilles.js";
import { barreFormule } from "./classeur-formule.js";
import { grille, referenceChoix } from "./classeur-grille.js";
import { menusLignesColonnes } from "./classeur-menus.js";
import { indication } from "./indication.js";

/**
 * `classeur({ nom, modele, elementsNonAffiches, etat, surChangement, surGraphique })` → `<div class="ya-classeur">`.
 * `modele` : le `Model` du moteur, `null` si le fichier ne se lit pas ; `etat` : voir `grille` (`{ feuille, active, plage, defilement }`, propre à l'onglet).
 * `surChangement()` est appelée après chaque saisie validée, effacement, annulation, feuille, ligne ou colonne. `rafraichir()` redessine après un changement du modèle ;
 * `focaliser()` met le focus sur la cellule active, `validerSaisie()` valide une saisie en cours ; `choisirFeuille(indice)` change de feuille en gardant la cellule active, la plage et le défilement de chacune. `elementsNonAffiches` servira avec les messages. `surGraphique` : voir `menusLignesColonnes` (REQ-273).
 */
export function classeur({ nom, modele, etat = {}, surChangement, surGraphique }) {
  if (!nom) throw new Error("classeur : nom requis");
  const racine = document.createElement("div");
  racine.className = "ya-classeur";
  if (!modele) {
    racine.append(indication({ texte: `${nom} n'est pas un classeur lisible.`, centre: true }));
    racine.rafraichir = () => {};
    return racine;
  }
  etat.feuille ??= 0;
  etat.active ??= { ligne: 1, colonne: 1 };
  const parFeuille = new Map(); // par `sheet_id` : les feuilles ajoutées ou retirées ne décalent rien
  const idDe = (indice) => modele.getWorksheetsProperties()[indice].sheet_id;
  let idCourant = idDe(etat.feuille);
  let outils; // barre « Mise en forme des cellules », créée après la grille
  const afficher = () => {
    barre.afficher(referenceChoix(etat), modele.getCellContent(etat.feuille, etat.active.ligne, etat.active.colonne));
    outils?.afficher();
  };
  const barre = barreFormule({
    surBrouillon: (texte) => g.definirBrouillon(texte),
    surValider: (texte, dl, dc) => g.appliquer(texte, dl, dc),
    surAbandon: () => {
      afficher();
      g.definirBrouillon(null);
      g.focaliser();
    },
  });
  const annonce = document.createElement("div"); // zone d'annonce, jamais focalisée (REQ-268)
  annonce.className = "ya-sr";
  annonce.setAttribute("role", "status");
  const apresChangement = () => {
    onglets.synchroniser();
    surChangement?.();
  };
  const g = grille({
    nom,
    modele,
    etat,
    surChangement: apresChangement,
    surHistorique: apresChangement,
    surEtat: afficher,
    surFrappe: (texte) => barre.afficherContenu(texte),
    surAnnonce: (texte) => {
      annonce.textContent = "";
      annonce.textContent = texte;
    },
    surFeuille: (pas) => {
      onglets.activer(etat.feuille + pas);
      g.focaliser();
    },
  });
  // Ajout, renommage, suppression, ligne ou colonne : le moteur a changé, la grille et la barre se redessinent.
  const modifie = () => {
    onglets.synchroniser();
    surChangement?.();
    racine.rafraichir();
  };
  const onglets = feuilles({ modele, etat, aller: (indice) => racine.choisirFeuille(indice), modifie, focaliserGrille: () => g.focaliser() });
  menusLignesColonnes({ zone: g, modele, etat, modifie, surGraphique });
  outils = barreCellules({ modele, etat, grille: g, surChangement: modifie });
  racine.append(outils, barre, g, annonce, onglets.element);
  afficher();
  racine.rafraichir = () => {
    g.rafraichir();
    afficher();
  };
  racine.detruire = g.detruire;
  racine.focaliser = () => g.focaliser();
  racine.validerSaisie = () => g.validerSaisie();
  racine.choisirFeuille = (indice) => {
    parFeuille.set(idCourant, { active: etat.active, plage: etat.plage, defilement: etat.defilement });
    idCourant = idDe(indice);
    const { active = { ligne: 1, colonne: 1 }, plage = null, defilement } = parFeuille.get(idCourant) ?? {};
    Object.assign(etat, { feuille: indice, active, plage, defilement });
    g.changerFeuille();
    afficher();
  };
  return racine;
}
