import { arreterWorkflow, creerWorkflow, depublierWorkflow, listerWorkflows, publierWorkflow, supprimerWorkflow } from "../api.js";
import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue, fiche } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { liste } from "../ui/liste.js";
import { message } from "../ui/message.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const TEXTE_AIDE = "Dans .yaide/workflows/ du projet. Un workflow publié est actif : dépubliez-le pour le modifier.";
const AIDE_NOM = "Il donne le nom du fichier dans .yaide/workflows/, et ne change plus.";
let compteurQuestions = 0;
const sansPoint = (t) => String(t ?? "erreur").replace(/\.$/, "");
const TEXTE_A_PUBLIER = "À publier de nouveau : un workflow venu du projet, ou changé hors de Yaide. Rien ne le lance. Vérifiez-le, puis publiez-le.";
const parNom = (a, b) => a.nom.toLowerCase().localeCompare(b.nom.toLowerCase());

/**
 * REQ-190, REQ-192, V-016. Dialogue « Workflows » : `ouvrir()` relit la liste à chaque ouverture. `surEtat(ouvert)` suit l'ouverture du dialogue ;
 * `ouvrirWorkflow(fichier)` ouvre l'onglet d'un workflow ; `workflowModifie(fichier)` dit si son onglet a des modifications non enregistrées ;
 * `empreinteWorkflow(fichier)` rend l'empreinte du contenu que montre l'onglet ouvert, sinon rien (REQ-288) ;
 * `relireWorkflow(fichier)` relit l'onglet ouvert quand le fichier a changé (412) ;
 * `etatWorkflow(fichier, publie)` prévient l'onglet ouvert d'une publication ou d'une dépublication ; `workflowSupprime(fichier)` ferme son onglet après une suppression (REQ-282). Les refus de saisie et de vérification viennent du serveur.
 */
export function vueWorkflows({ surEtat = () => {}, ouvrirWorkflow, workflowModifie, empreinteWorkflow = () => undefined, relireWorkflow = async () => {}, etatWorkflow, workflowSupprime = () => {} }) {
  let dlg = null;
  let generation = 0;
  let workflows = [];
  let erreurs = [];
  let creation = false;
  let ul = null;
  let bas = [];
  let alerte = null;

  function fermer({ rendreFocus = true } = {}) {
    if (!dlg) return;
    generation++;
    dlg.fermer({ rendreFocus });
    dlg = null;
    surEtat(false);
  }

  const garder = (lu) => {
    workflows = [...lu.workflows].sort(parNom);
    erreurs = lu.erreurs;
  };
  const poserActions = (...b) => dlg.element.querySelector(".dialogue-actions").replaceChildren(...b);
  const messageCoupure = () => message({ texte: TEXTE_COUPURE, variante: "erreur" });

  // Trois places : « Modifier » ou « Suivre », « Arrêter » pendant une exécution, « Publier » ou « Dépublier ».
  function lignesActions(w) {
    return [
      w.publie ? { id: "premier", libelle: "Suivre", surClic: () => modifier(w.fichier) } : { id: "premier", libelle: "Modifier", surClic: () => modifier(w.fichier) },
      ...(w.enCours ? [{ id: "arreter", libelle: "Arrêter", libelleEnCours: "Arrêt…", surClic: () => arreter(w.fichier) }] : []),
      w.publie
        ? { id: "bascule", libelle: "Dépublier", libelleEnCours: "Dépublication…", surClic: () => basculer(w.fichier) }
        : { id: "bascule", libelle: "Publier", libelleEnCours: "Publication…", surClic: () => basculer(w.fichier) },
      // Un brouillon en cours n'a pas « Supprimer » : il n'aurait plus de ligne, donc plus d'« Arrêter ».
      ...(!w.publie && !w.enCours ? [{ id: "supprimer", libelle: "Supprimer", surClic: () => demanderSuppression(w.fichier) }] : []),
    ];
  }
  const etatDe = (w) => `${w.publie ? "Publié" : w.aPublier ? "À publier de nouveau" : "Brouillon"}${w.enCours ? ", en cours" : ""}`;
  const boutonDe = (fichier, action) => [...ul.children].find((li) => li.dataset.id === fichier).querySelector(`[data-action=${action}]`);

  // Le focus va au premier bouton de la première ligne, sinon (ou avec `focusNouveau`) à « Nouveau workflow ».
  function afficherListe({ focusNouveau = false } = {}) {
    const f = bouton({ libelle: "Fermer" });
    const nouveau = bouton({ libelle: "Nouveau workflow", variante: "principal" });
    f.addEventListener("click", () => fermer());
    nouveau.addEventListener("click", afficherFiche);
    const contenu = erreurs.map((texte) => message({ texte, variante: "erreur" }));
    alerte = workflows.some((w) => w.aPublier) ? message({ texte: TEXTE_A_PUBLIER, variante: "alerte" }) : null;
    if (alerte) contenu.push(alerte);
    if (workflows.length === 0) contenu.push(indication({ texte: "Aucun workflow." }));
    else {
      ul = liste({
        variante: "objets",
        nom: "Workflows",
        lignes: workflows.map((w) => ({ id: w.fichier, libelle: w.nom, etat: etatDe(w), actions: lignesActions(w) })),
      });
      contenu.push(ul);
    }
    dlg.remplacer(contenu);
    dlg.definirResultat();
    poserActions(f, nouveau);
    bas = [f, nouveau];
    const premier = workflows.length > 0 && !focusNouveau ? ul.querySelector("button") : null;
    (premier ?? nouveau).focus();
  }

  function modifier(fichier) {
    fermer({ rendreFocus: false });
    ouvrirWorkflow(fichier);
  }

  async function basculer(fichier) {
    const w = workflows.find((x) => x.fichier === fichier);
    if (!w || !dlg) return;
    const mienne = generation;
    const publier = !w.publie;
    dlg.definirResultat();
    if (publier && workflowModifie(fichier)) {
      return dlg.definirResultat(message({ texte: `${w.nom} n'est pas publié :`, points: ["Enregistrez d'abord le workflow."], variante: "erreur" }));
    }
    ul.enCours(fichier, "bascule");
    for (const b of bas) b.disabled = true;
    const r = await (publier ? publierWorkflow(fichier, empreinteWorkflow(fichier) ?? w.empreinte) : depublierWorkflow(fichier));
    if (!dlg || mienne !== generation) return;
    ul.enCours(fichier);
    // Fichier changé : les boutons restent désactivés jusqu'à la relecture de la liste.
    if (!r.change) for (const b of bas) b.disabled = false;
    if (r.coupure) dlg.definirResultat(messageCoupure());
    else if (r.problemes) {
      const refus = message({ texte: `${w.nom} n'est pas publié :`, points: r.problemes, variante: "erreur" });
      dlg.definirResultat(refus);
      if (r.change) {
        await relire(refus, mienne, fichier);
        if (!dlg || mienne !== generation) return;
        for (const b of bas) b.disabled = false;
      }
    } else if (r.refus || r.cause) dlg.definirResultat(message({ texte: `${publier ? "Publication" : "Dépublication"} impossible : ${sansPoint(r.refus ?? r.message)}.`, variante: "erreur" }));
    else {
      w.publie = publier;
      w.aPublier = false;
      if (!workflows.some((x) => x.aPublier)) {
        alerte?.remove();
        alerte = null;
      }
      ul.majLigne(fichier, { etat: etatDe(w), actions: lignesActions(w) });
      etatWorkflow(fichier, publier);
      dlg.definirResultat(message({ texte: publier ? `${w.nom} est publié. Son déclencheur écoute.` : `${w.nom} est un brouillon. Rien ne le lance plus.`, variante: "succes" }));
    }
    if (dlg && mienne === generation) boutonDe(fichier, "bascule")?.focus();
  }

  // Le fichier a changé depuis l'affichage : la liste est relue (l'empreinte, l'état), le message du refus et le focus restent.
  async function relire(refus, mienne, fichier) {
    const [lu] = await Promise.all([listerWorkflows(), relireWorkflow(fichier)]);
    if (!dlg || mienne !== generation || !lu.workflows) return;
    garder(lu);
    afficherListe();
    dlg.definirResultat(refus);
  }

  // « Arrêter » : la ligne est relue dans tous les cas, « Arrêter » part et le focus va au premier bouton de la ligne.
  async function arreter(fichier) {
    const w = workflows.find((x) => x.fichier === fichier);
    if (!w || !dlg) return;
    const mienne = generation;
    dlg.definirResultat();
    ul.enCours(fichier, "arreter");
    for (const b of bas) b.disabled = true;
    const r = await arreterWorkflow(fichier);
    if (!dlg || mienne !== generation) return;
    ul.enCours(fichier);
    for (const b of bas) b.disabled = false;
    if (r.coupure) {
      dlg.definirResultat(messageCoupure());
      return boutonDe(fichier, "arreter").focus();
    }
    if (!r.cause || r.cause === "aucune") {
      w.enCours = null;
      ul.majLigne(fichier, { etat: etatDe(w), actions: lignesActions(w) });
      dlg.definirResultat(
        r.cause
          ? message({ texte: `${w.nom} n'a pas d'exécution en cours.`, variante: "erreur" })
          : message({ texte: w.publie ? `${w.nom} est arrêté. Son déclencheur écoute toujours.` : `${w.nom} est arrêté.`, variante: "succes" }),
      );
      return boutonDe(fichier, "premier").focus();
    }
    dlg.definirResultat(message({ texte: `Arrêt impossible : ${sansPoint(r.message)}.`, variante: "erreur" }));
    boutonDe(fichier, "arreter").focus();
  }

  // REQ-282 : la question C-007 `centre` par-dessus la liste. Annuler ou Échap : seule la question se ferme, le focus revient sur « Supprimer <nom> ».
  function demanderSuppression(fichier) {
    const w = workflows.find((x) => x.fichier === fichier);
    if (!w || !dlg) return;
    dlg.definirResultat();
    const phrase = document.createElement("p");
    phrase.id = `workflow-suppression-${++compteurQuestions}-phrase`;
    phrase.textContent = "Son fichier dans .yaide/workflows/ sera effacé. Cette action est définitive.";
    const annuler = bouton({ libelle: "Annuler" });
    const ok = bouton({ libelle: "Supprimer", variante: "danger" });
    let occupe = false;
    const abandonner = () => {
      if (occupe) return;
      question.fermer({ rendreFocus: false });
      boutonDe(fichier, "supprimer")?.focus();
    };
    const question = dialogue({ titre: `Supprimer ${w.nom} ?`, contenu: [phrase], actions: [annuler, ok], focusInitial: annuler, surAnnuler: abandonner });
    question.element.setAttribute("aria-describedby", phrase.id);
    annuler.addEventListener("click", abandonner);
    ok.addEventListener("click", async () => {
      question.definirResultat();
      occupe = true;
      question.enCours(true, "Suppression…");
      const r = await supprimerWorkflow(fichier);
      occupe = false;
      if (!dlg) return question.fermer({ rendreFocus: false });
      question.enCours(false, "Suppression…");
      if (r.coupure || (r.cause && r.cause !== "publie" && r.cause !== "inconnu")) {
        question.definirResultat(r.coupure ? messageCoupure() : message({ texte: `Suppression impossible : ${sansPoint(r.message)}.`, variante: "erreur" }));
        return ok.focus();
      }
      question.fermer({ rendreFocus: false });
      if (!r.cause) workflowSupprime(fichier);
      const lu = await listerWorkflows();
      if (!dlg) return;
      if (lu.workflows) {
        garder(lu);
      } else if (r.cause === "publie") w.publie = true;
      else workflows = workflows.filter((x) => x.fichier !== fichier);
      afficherListe();
      if (r.cause === "publie") {
        dlg.definirResultat(message({ texte: "Ce workflow est publié. Dépubliez-le, puis réessayez.", variante: "erreur" }));
        boutonDe(fichier, "premier")?.focus();
      } else {
        dlg.definirResultat(message({ texte: r.cause ? `${w.nom} n'existe plus.` : `${w.nom} est supprimé.`, variante: r.cause ? "erreur" : "succes" }));
      }
    });
    question.ouvrir();
  }

  function afficherFiche({ valeur = "", erreur } = {}) {
    const cNom = champ({ libelle: "Nom", valeur, aide: AIDE_NOM, erreur });
    const saisie = cNom.querySelector("input");
    const contenu = fiche({ titre: "Nouveau workflow", champs: [cNom] });
    cNom.classList.add("ya-fiche-large");
    const annuler = bouton({ libelle: "Annuler" });
    const creer = bouton({ libelle: "Créer", variante: "principal" });

    async function valider() {
      if (creation || !dlg) return;
      creation = true;
      const mienne = generation;
      const nom = saisie.value;
      const enCours = bouton({ libelle: "Créer", libelleEnCours: "Création…", variante: "principal" });
      creer.replaceWith(enCours);
      annuler.disabled = true;
      dlg.definirResultat();
      const r = await creerWorkflow(nom);
      creation = false;
      if (!dlg || mienne !== generation) return;
      if (typeof r.fichier === "string") {
        fermer({ rendreFocus: false });
        return ouvrirWorkflow(r.fichier);
      }
      if (r.refus) return afficherFiche({ valeur: nom, erreur: r.refus });
      enCours.replaceWith(creer);
      annuler.disabled = false;
      dlg.definirResultat(r.coupure ? messageCoupure() : message({ texte: `Création impossible : ${sansPoint(r.message)}.`, variante: "erreur" }));
      saisie.focus();
    }

    annuler.addEventListener("click", () => afficherListe({ focusNouveau: true }));
    creer.addEventListener("click", valider);
    contenu.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target.matches("input")) {
        ev.preventDefault();
        valider();
      }
    });
    dlg.remplacer([contenu]);
    dlg.definirResultat();
    poserActions(annuler, creer);
    saisie.focus();
  }

  async function ouvrir() {
    if (dlg) return;
    const mienne = ++generation;
    const aide = document.createElement("p");
    aide.className = "ya-groupe-aide ya-aide-liste";
    aide.textContent = TEXTE_AIDE;
    const f = bouton({ libelle: "Fermer" });
    f.addEventListener("click", () => fermer());
    dlg = dialogue({
      titre: "Workflows",
      position: "reglages",
      aide,
      contenu: [indication({ texte: "Chargement…", variante: "chargement" })],
      actions: [f, bouton({ libelle: "Nouveau workflow", variante: "principal", desactive: true })],
      focusInitial: f,
      surAnnuler: () => fermer(),
    });
    dlg.ouvrir();
    surEtat(true);
    // Pendant le chargement, le focus est sur le dialogue.
    dlg.element.tabIndex = -1;
    dlg.element.focus();
    const r = await listerWorkflows();
    if (!dlg || mienne !== generation) return;
    if (r.workflows) {
      garder(r);
      return afficherListe();
    }
    // Lecture impossible : seul « Fermer », avec le focus.
    dlg.remplacer([r.coupure ? messageCoupure() : message({ texte: `Impossible de lire les workflows : ${sansPoint(r.message)}.`, variante: "erreur" })]);
    poserActions(f);
    f.focus();
  }

  return { ouvrir };
}
