// C-021 « Feuilles » (REQ-262, REQ-263) : les onglets des feuilles d'un classeur (C-005 `feuilles`), leur menu, leur renommage et la confirmation d'une suppression.
import { bouton } from "./bouton.js";
import { effacerContourDe } from "./classeur-copie.js";
import { noterPas } from "./classeur-historique.js";
import { dialogue } from "./dialogue.js";
import { menu } from "./menu.js";
import { onglets } from "./onglets.js";

const INTERDITS = /[:\\/?*[\]]/;
const NOM_MAX = 31;
const nomsDe = (modele) => modele.getWorksheetsProperties().map((p) => p.name);

/** `Feuil<n>` avec le plus petit n libre (casse ignorée). */
function nomLibre(modele) {
  const pris = new Set(nomsDe(modele).map((n) => n.toLowerCase()));
  let n = 1;
  while (pris.has(`feuil${n}`)) n++;
  return `Feuil${n}`;
}

/** Motif du refus d'un nom pour la feuille d'indice `indice`, ou `null` s'il convient. */
function validerNom(modele, indice, nom) {
  if (!nom.trim()) return "Donnez un nom à la feuille.";
  if (nom.length > NOM_MAX || INTERDITS.test(nom)) return "31 caractères au plus, sans : \\ / ? * [ ]";
  const pris = nomsDe(modele).some((n, i) => i !== indice && n.toLowerCase() === nom.toLowerCase());
  return pris ? "Ce nom est déjà pris." : null;
}

/** Ajoute la feuille `Feuil<n>` en dernier ; rend son indice. Le moteur compte deux pas : la création, puis le nom. */
function ajouterFeuille(modele) {
  modele.newSheet();
  const indice = modele.getWorksheetsProperties().length - 1;
  modele.renameSheet(indice, nomLibre(modele));
  return indice;
}

/**
 * `feuilles({ modele, etat, aller, modifie, focaliserGrille })` → `{ element, synchroniser(), activer(indice) }` : la barre des feuilles.
 * `aller(indice)` affiche la feuille ; `modifie()` suit chaque ajout, renommage, suppression ; `focaliserGrille()` rend le focus à la grille.
 * `synchroniser()` refait la barre si les noms ont changé (annulation) et ramène la feuille affichée dans le classeur.
 */
export function feuilles({ modele, etat, aller, modifie, focaliserGrille }) {
  let signature = "";
  let barre;

  const ongletActif = () => barre.querySelector('[role="tab"][aria-selected="true"]');

  function construire() {
    const noms = nomsDe(modele);
    signature = noms.join("\0");
    const b = onglets({
      presentation: "feuilles",
      nomBarre: "Feuilles",
      onglets: noms.map((libelle, i) => ({ id: String(i), libelle })),
      actif: String(etat.feuille),
      surChoix: (id) => aller(Number(id)),
      surAjouter: ajouter,
      surRenommer: (id, nom) => renommer(Number(id), nom),
      surMenu: (id, position) => ouvrirMenu(Number(id), position),
    });
    // Un clic sur un onglet envoie le focus à la grille ; au clavier, il reste sur l'onglet.
    b.tablist.addEventListener("click", (e) => e.target.closest?.('[role="tab"]') && focaliserGrille());
    return b;
  }
  barre = construire();

  function synchroniser() {
    const noms = nomsDe(modele);
    if (etat.feuille >= noms.length) aller(noms.length - 1);
    if (noms.join("\0") === signature) return;
    const nouvelle = construire();
    barre.replaceWith(nouvelle);
    barre = nouvelle;
    barre.choisir(String(etat.feuille));
    resultat.element = barre;
  }

  function ajouter() {
    const indice = ajouterFeuille(modele);
    noterPas(modele, 2);
    aller(indice);
    modifie();
    barre.choisir(String(indice));
    focaliserGrille();
  }

  function renommer(indice, nom) {
    const refus = validerNom(modele, indice, nom);
    if (refus) return refus;
    if (nom === nomsDe(modele)[indice]) return null;
    try {
      modele.renameSheet(indice, nom);
    } catch {
      return "31 caractères au plus, sans : \\ / ? * [ ]";
    }
    noterPas(modele);
    signature = nomsDe(modele).join("\0");
    modifie();
    return null;
  }

  function ouvrirMenu(indice, position) {
    activer(indice);
    const onglet = ongletActif();
    onglet.focus();
    const commandes = [{ libelle: "Renommer", surChoix: () => barre.renommer(String(indice)) }];
    if (nomsDe(modele).length > 1) commandes.push({ libelle: "Supprimer la feuille", surChoix: () => demanderSuppression(indice) });
    menu({ nom: "Feuille", groupes: [commandes], ...(position ? { position } : { ancre: onglet }), surFermeture: () => {} });
  }

  function demanderSuppression(indice) {
    const nom = nomsDe(modele)[indice];
    const phrase = document.createElement("p");
    phrase.textContent = "Les formules qui la citent afficheront #REF!.";
    const annuler = bouton({ libelle: "Annuler" });
    const supprimer = bouton({ libelle: "Supprimer", variante: "danger" });
    const annulation = () => {
      dlg.fermer({ rendreFocus: false });
      ongletActif().focus();
    };
    const dlg = dialogue({ titre: `Supprimer la feuille « ${nom} » ?`, contenu: [phrase], actions: [annuler, supprimer], focusInitial: annuler, surAnnuler: annulation });
    annuler.addEventListener("click", annulation);
    supprimer.addEventListener("click", () => {
      dlg.fermer({ rendreFocus: false });
      effacerContourDe(modele, modele.getWorksheetsProperties()[indice].sheet_id);
      modele.deleteSheet(indice);
      noterPas(modele);
      // La feuille d'avant devient active, la suivante pour la première.
      aller(Math.max(0, indice - 1));
      modifie();
      ongletActif().focus();
    });
    dlg.ouvrir();
  }

  function activer(indice) {
    if (indice < 0 || indice >= nomsDe(modele).length) return;
    if (indice !== etat.feuille) aller(indice);
    barre.choisir(String(indice));
  }

  const resultat = { element: barre, synchroniser, activer };
  return resultat;
}
