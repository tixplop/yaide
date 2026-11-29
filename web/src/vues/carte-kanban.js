import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue } from "../ui/dialogue.js";

const REFUS = "Donnez un nom à la carte.";

/**
 * Le dialogue d'une carte de kanban (V-018, C-007 `centre`, REQ-213) : « Nouvelle carte » si `carte` est absente, sinon « Modifier la carte ».
 * `caseNom` : la case, « À faire » ou « À faire, Équipe A ». `surValider({ name, description, color })` reçoit le nom sans espaces autour ;
 * `surSupprimer()` n'existe qu'en modification. `focusRetour(action)` (`"valider"`, `"annuler"` ou `"supprimer"`) rend l'élément qui reprend le focus.
 * Rend `{ fermer }`, qui ferme le dialogue sans rien changer ni rendre le focus.
 */
export function ouvrirCarte({ carte = null, caseNom, surValider, surSupprimer, focusRetour }) {
  let cNom = champ({ libelle: "Nom", valeur: carte?.name ?? "" });
  const description = champ({ libelle: "Description", type: "multiligne", valeur: carte?.description ?? "" });
  const couleur = champ({ libelle: "Couleur", type: "couleur", palette: "cartes", valeur: carte?.color ?? "none" });
  const aide = document.createElement("p");
  aide.className = "ya-aide-dialogue";
  aide.textContent = `Dans ${caseNom}.`;
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: carte ? "Valider" : "Créer", variante: "principal" });
  const supprimer = carte ? bouton({ libelle: "Supprimer la carte", variante: "danger" }) : null;
  const saisie = () => cNom.querySelector("input");
  const sortir = (action) => {
    dlg.fermer({ rendreFocus: false });
    focusRetour(action)?.focus();
  };
  const valider = () => {
    const name = saisie().value.trim();
    if (name === "") {
      const refus = champ({ libelle: "Nom", valeur: saisie().value, erreur: REFUS });
      cNom.replaceWith(refus);
      cNom = refus;
      saisie().addEventListener("keydown", surEntree);
      saisie().focus();
      return;
    }
    dlg.fermer({ rendreFocus: false });
    surValider({ name, description: description.querySelector("textarea").value, color: couleur.querySelector("input:checked").value });
    focusRetour("valider")?.focus();
  };
  function surEntree(e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    valider();
  }
  const dlg = dialogue({
    titre: carte ? "Modifier la carte" : "Nouvelle carte",
    aide,
    contenu: [cNom, description, couleur],
    actions: [...(supprimer ? [supprimer] : []), annuler, ok],
    focusInitial: saisie(),
    surAnnuler: () => sortir("annuler"),
  });
  dlg.element.classList.add("ya-dialogue-carte");
  annuler.addEventListener("click", () => sortir("annuler"));
  supprimer?.addEventListener("click", () => {
    dlg.fermer({ rendreFocus: false });
    surSupprimer();
    focusRetour("supprimer")?.focus();
  });
  ok.addEventListener("click", valider);
  saisie().addEventListener("keydown", surEntree);
  dlg.ouvrir();
  const s = saisie();
  s.setSelectionRange(s.value.length, s.value.length);
  return { fermer: () => dlg.fermer({ rendreFocus: false }) };
}
