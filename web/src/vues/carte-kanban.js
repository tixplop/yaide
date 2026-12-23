import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue, questionSuppression } from "../ui/dialogue.js";
import { COMPLEXITES } from "../jkbn.js";

const REFUS = "Donnez un nom à la carte.";

/**
 * Le dialogue d'une carte de kanban (V-018, C-007 `centre`, REQ-213) : « Nouvelle carte » si `carte` est absente, sinon « Modifier la carte ».
 * `caseNom` : la case, « À faire » ou « À faire, Équipe A ». `surValider({ name, description, color, complexity, due })` reçoit le nom sans espaces autour (`complexity` et `due` : texte vide si absents, REQ-218) ;
 * `surSupprimer()` n'existe qu'en modification, appelé une fois la suppression confirmée. `focusRetour(action)` (`"valider"`, `"annuler"` ou `"supprimer"`) rend l'élément qui reprend le focus.
 * Rend `{ fermer }`, qui ferme le dialogue (et sa question) sans rien changer ni rendre le focus.
 */
export function ouvrirCarte({ carte = null, caseNom, surValider, surSupprimer, focusRetour }) {
  let cNom = champ({ libelle: "Nom", valeur: carte?.name ?? "" });
  const description = champ({ libelle: "Description", type: "multiligne", lignes: 6, valeur: carte?.description ?? "" });
  const couleur = champ({ libelle: "Couleur", type: "couleur", palette: "cartes", valeur: carte?.color ?? "none" });
  const complexite = champ({ libelle: "Complexité", type: "liste", options: [{ valeur: "", texte: "Aucune" }, ...COMPLEXITES], valeur: carte?.complexity ?? "" });
  const echeance = champ({ libelle: "Échéance", type: "date", valeur: carte?.due ?? "" });
  const rangee = document.createElement("div");
  rangee.className = "ya-fiche-champs";
  rangee.append(complexite, echeance);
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
  // Le champ « Nom » refait, avec ou sans refus : un seul refus à la fois est affiché.
  const poserNom = (erreur) => {
    const refait = champ({ libelle: "Nom", valeur: saisie().value, erreur });
    cNom.replaceWith(refait);
    cNom = refait;
    saisie().addEventListener("keydown", surEntree);
  };
  const valider = () => {
    const name = saisie().value.trim();
    if (name === "") {
      // Le refus du nom passe avant celui de la date : la date n'est pas refusée en même temps.
      const dateRefusee = echeance.querySelector(".champ-erreur");
      dateRefusee?.remove();
      const d = echeance.querySelector("input");
      if (dateRefusee) {
        d.removeAttribute("aria-invalid");
        d.removeAttribute("aria-describedby");
      }
      poserNom(REFUS);
      saisie().focus();
      return;
    }
    if (cNom.querySelector(".champ-erreur")) poserNom(undefined);
    if (!echeance.valider()) return;
    dlg.fermer({ rendreFocus: false });
    surValider({
      name,
      description: description.querySelector("textarea").value,
      color: couleur.querySelector("input:checked").value,
      complexity: complexite.querySelector("select").value,
      due: echeance.querySelector("input").value,
    });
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
    contenu: [cNom, description, couleur, rangee],
    actions: [...(supprimer ? [supprimer] : []), annuler, ok],
    focusInitial: saisie(),
    surAnnuler: () => sortir("annuler"),
  });
  dlg.element.classList.add("ya-dialogue-carte");
  annuler.addEventListener("click", () => sortir("annuler"));
  // La question s'ouvre par-dessus la fiche (REQ-213) : elle porte le nom de la carte dans le kanban, pas celui en cours de frappe.
  let question = null;
  supprimer?.addEventListener("click", () => {
    question = questionSuppression({
      titre: `Supprimer la carte « ${carte.name || "Sans nom"} » ?`,
      texte: "Cette action est définitive.",
      surAnnuler: () => supprimer.focus(),
      surSupprimer: () => {
        dlg.fermer({ rendreFocus: false });
        surSupprimer();
        focusRetour("supprimer")?.focus();
      },
    });
  });
  ok.addEventListener("click", valider);
  saisie().addEventListener("keydown", surEntree);
  echeance.querySelector("input").addEventListener("keydown", surEntree);
  dlg.ouvrir();
  const s = saisie();
  s.setSelectionRange(s.value.length, s.value.length);
  return {
    fermer: () => {
      question?.fermer();
      dlg.fermer({ rendreFocus: false });
    },
  };
}
