// Onglet d'un classeur `.xlsx` ou `.ods` de l'éditeur (REQ-262, REQ-263, REQ-264, V-023) : C-021 à la place de la zone de code.
import { chargerMoteur, depuisBase64, enBase64, ouvrirClasseur } from "../classeur-moteur.js";
import { classeur } from "../ui/classeur.js";
import { fermerPopovers } from "../ui/classeur-palette.js";
import { indication } from "../ui/indication.js";
import { message } from "../ui/message.js";

export const TEXTE_MOTEUR_COUPE = "Le tableur n'a pas pu se charger : connexion perdue. Il s'affichera au retour de la connexion.";
export const TEXTE_ELEMENTS = "Ce classeur contient des éléments que Yaide n'affiche pas (graphiques, images…). Les enregistrer depuis Yaide les retire.";

/** Le message des éléments non affichés (C-003 `alerte`, lu en `role="status"`, sans bouton) ; il se pose au-dessus du fil d'Ariane. */
export function messageElements() {
  const m = message({ texte: TEXTE_ELEMENTS, variante: "alerte" });
  m.setAttribute("role", "status");
  return m;
}

/**
 * La zone d'un onglet de classeur, avec le même texte courant qu'une zone de code : `contenu()` et `remplacer(texte)`.
 * Le texte est le classeur en octets `.xlsx` encodés en base64 (`""` : le fichier ne se lit pas) ; il est réécrit à chaque changement par `surTexte`.
 * Le moteur se charge au premier classeur : « Chargement… » pendant l'attente, un message de coupure s'il ne vient pas, la grille au retour de la connexion.
 * La feuille, la cellule active et le défilement sont gardés quand le texte vient du disque ou que le nom change.
 */
export function zoneClasseur({ nom, texte, surTexte, surGraphique }) {
  let courantTexte = texte;
  let lisible = texte !== "";
  let racine = null; // le `classeur` posé, s'il y en a un
  let modele = null;
  let etat = {};
  let generation = 0;
  let focusDemande = false;
  const z = document.createElement("div");
  z.className = "ya-classeur-zone";

  const poser = (contenu) => {
    z.replaceChildren(contenu);
    // Sans classeur affiché (illisible, chargement, coupure), la zone prend le focus à sa place (C-021).
    if (racine) z.removeAttribute("tabindex");
    else z.tabIndex = -1;
    if (focusDemande && racine) {
      focusDemande = false;
      racine.focaliser();
    }
  };

  async function construire() {
    const moi = ++generation;
    // La feuille active suit son nom ; si elle a disparu, la première s'affiche, cellule A1 active.
    const feuille = modele?.getWorksheetsProperties()[etat.feuille]?.name;
    if (racine && z.contains(document.activeElement)) focusDemande = true;
    racine?.detruire?.();
    racine = null;
    modele = null;
    if (courantTexte === "") return poser(classeur({ nom, modele: null }));
    poser(indication({ texte: "Chargement…", variante: "chargement" }));
    try {
      await chargerMoteur();
    } catch {
      if (moi === generation) poser(indication({ texte: TEXTE_MOTEUR_COUPE, centre: true }));
      return;
    }
    if (moi !== generation) return;
    try {
      modele = await ouvrirClasseur(depuisBase64(courantTexte), nom);
    } catch {
      lisible = false;
      return poser(classeur({ nom, modele: null }));
    }
    if (moi !== generation) return;
    lisible = true;
    const indice = feuille === undefined ? -1 : modele.getWorksheetsProperties().findIndex((f) => f.name === feuille);
    if (indice < 0) etat = {};
    else etat.feuille = indice;
    racine = classeur({
      nom,
      modele,
      etat,
      surChangement() {
        courantTexte = enBase64(modele.toXlsx());
        surTexte(courantTexte);
      },
      surGraphique,
    });
    poser(racine);
  }

  construire();
  z.detruire = () => {
    generation++;
    racine?.detruire?.();
    fermerPopovers(z);
  };
  // L'onglet n'est plus affiché : ses popovers (ils sont dans la page, hors de la zone) se ferment.
  z.masquer = () => fermerPopovers(z);
  z.definirCoupe = (coupe) => {
    if (!coupe && !racine && lisible && courantTexte !== "") construire();
  };
  z.rechargerApercu = () => {};
  z.contenu = () => courantTexte;
  z.illisible = () => !lisible;
  z.validerSaisie = () => racine?.validerSaisie();
  z.remplacer = (nouveau) => {
    racine?.validerSaisie();
    courantTexte = nouveau;
    lisible = nouveau !== "";
    construire();
  };
  z.definirNom = (n) => {
    racine?.validerSaisie();
    nom = n;
    construire();
  };
  z.vue = {
    focus() {
      if (racine) racine.focaliser();
      else if (!lisible) z.focus();
      else focusDemande = true;
    },
  };
  return z;
}
