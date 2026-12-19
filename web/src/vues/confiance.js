import { bouton } from "../ui/bouton.js";
import { message, sansPoint } from "../ui/message.js";

/**
 * Le groupe qui montre la question de confiance (REQ-290, V-002). `groupes` : `[{ id, convient }]` dans l'ordre de lecture, `convient` vrai si l'onglet actif du groupe a un serveur ;
 * `courant` : le groupe courant ; `actuel` : celui où la question est. Elle reste où elle est tant que son onglet actif convient ; sinon elle va dans le groupe courant s'il convient,
 * sinon dans le premier qui convient. Rend son `id`, ou `null` si aucun ne convient.
 */
export function groupeConfiance(groupes, courant, actuel) {
  const convient = (id) => groupes.some((g) => g.id === id && g.convient);
  if (convient(actuel)) return actuel;
  if (convient(courant)) return courant;
  return groupes.find((g) => g.convient)?.id ?? null;
}

/**
 * La question de confiance (C-003 `alerte`, REQ-290) et, dessous, son erreur (C-003 `erreur`). `projet` : le chemin du projet ; `surAccepter()` rend `{}`, `{ message }` ou `{ coupure: true }`
 * (le serveur n'a pas enregistré l'accord) ; `surRefuser()`. `apres()` est appelé quand la question part (accord enregistré ou refus), pour rendre le focus à l'éditeur.
 * Rend `{ element }`, posé par l'éditeur ; le même élément sert d'un rendu à l'autre, il garde son envoi en cours et son erreur.
 */
export function questionConfiance({ projet, surAccepter, surRefuser, apres }) {
  const refuser = bouton({ libelle: "Pas maintenant" });
  const accepter = bouton({ libelle: "Faire confiance" });
  const question = message({
    texte: `Faites-vous confiance au projet ${projet} ? Les aides au code (erreurs, complétion, définitions) passent par un serveur de langage, qui peut exécuter du code du projet. Sans votre accord, vos fichiers restent modifiables, sans ces aides.`,
    variante: "alerte",
    actions: [refuser, accepter],
  });
  // `role="alert"` sur le texte seulement : les boutons restent hors de la zone lue.
  question.removeAttribute("role");
  question.querySelector(".message-texte").setAttribute("role", "alert");
  const element = document.createElement("div");
  element.className = "ya-confiance";
  element.append(question);
  let erreur = null;
  let envoi = false;
  const poser = (oui) => {
    envoi = oui;
    for (const [b, noms] of [[refuser, ["aria-disabled"]], [accepter, ["aria-disabled", "aria-busy"]]]) for (const n of noms) oui ? b.setAttribute(n, "true") : b.removeAttribute(n);
  };
  const retirerErreur = () => {
    erreur?.remove();
    erreur = null;
  };
  refuser.addEventListener("click", () => {
    if (envoi) return;
    surRefuser();
    apres();
  });
  accepter.addEventListener("click", async () => {
    if (envoi) return;
    retirerErreur();
    poser(true);
    const r = await surAccepter();
    poser(false);
    if (!r.coupure && !r.message) return apres();
    erreur = message({ texte: r.coupure ? "Connexion perdue. Réessayez au retour." : `Accord impossible à enregistrer : ${sansPoint(r.message)}. Aucun serveur n'est lancé.`, variante: "erreur" });
    element.append(erreur);
  });
  return { element };
}
