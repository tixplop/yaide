import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue } from "../ui/dialogue.js";

/** Nom que prend l'onglet pour le texte saisi (REQ-208) : sans les espaces autour, ou `nomOrigine` si rien ne reste. */
export const nomSaisi = (texte, nomOrigine) => texte.trim() || nomOrigine;

/**
 * Ouvre le dialogue « Renommer l'onglet » (C-007 `centre`, REQ-208).
 * `surRenommer(nomDonne)` reçoit le nouveau nom, ou `undefined` pour reprendre `nomOrigine` ; il n'est pas appelé si le nom ne change pas.
 * `focusRetour()` rend l'élément qui reprend le focus à la fermeture (l'onglet a pu être redessiné).
 */
export function renommerOnglet({ nom, nomOrigine, surRenommer, focusRetour }) {
  const c = champ({ libelle: "Nom de l'onglet", valeur: nom, aide: `Laissez vide pour reprendre le nom d'origine : ${nomOrigine}.` });
  const saisie = c.querySelector("input");
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Renommer", variante: "principal" });
  const fermer = () => {
    dlg.fermer({ rendreFocus: false });
    focusRetour()?.focus();
  };
  const valider = () => {
    const nouveau = nomSaisi(saisie.value, nomOrigine);
    dlg.fermer({ rendreFocus: false });
    if (nouveau !== nom) surRenommer(nouveau === nomOrigine ? undefined : nouveau);
    focusRetour()?.focus();
  };
  const dlg = dialogue({ titre: "Renommer l'onglet", contenu: [c], actions: [annuler, ok], focusInitial: saisie, surAnnuler: fermer });
  annuler.addEventListener("click", fermer);
  ok.addEventListener("click", valider);
  saisie.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    valider();
  });
  dlg.ouvrir();
  saisie.select();
}
