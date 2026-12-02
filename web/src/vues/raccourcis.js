import { abonner, afficher, COMMANDES, depuisEvenement, regler, retablir, toucheDe, verifier } from "../raccourcis.js";
import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { liste } from "../ui/liste.js";
import { message, sansPoint } from "../ui/message.js";
import { afficher as toast } from "../ui/toasts.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const TEXTE_AIDE = "Valables dans tous vos projets. Les touches d'édition et Ctrl+P ne se changent pas.";
const TEXTE_ATTENTE = "Tapez le raccourci, puis Entrée.";

const affiche = (touche) => (touche === null ? "" : afficher(touche));

/**
 * REQ-234, REQ-235, V-021. Dialogue « Raccourcis clavier » : les 21 commandes, filtre, saisie d'un raccourci par ligne.
 * Chaque Entrée ou « Rétablir » enregistre aussitôt (`regler`, `retablir`). `surFermeture()` est appelé après la fermeture.
 */
export function vueRaccourcis({ surFermeture = () => {} } = {}) {
  let dlg = null;
  let filtre = "";
  let courant = null; // la liste, ou l'indication « Aucune commande trouvée. »
  let attente = null; // { id, noeud } : la ligne en attente d'un raccourci
  let desabonner = () => {};
  let image = 0;

  function fermer() {
    if (!dlg) return;
    desabonner();
    dlg.fermer({ rendreFocus: false });
    dlg = null;
    attente = null;
    surFermeture();
  }

  // Le résultat est vidé, puis reposé à l'image suivante, pour être lu.
  function dire(texte) {
    const mienne = ++image;
    dlg.definirResultat();
    if (!texte) return;
    requestAnimationFrame(() => {
      if (dlg && mienne === image) dlg.definirResultat(message({ texte, variante: "info" }));
    });
  }

  const boutonDe = (id, libelle) => [...(courant.querySelectorAll?.(`li[data-id="${id}"] button`) ?? [])].find((b) => b.textContent === libelle);
  const focuserModifier = (id) => (boutonDe(id, "Modifier") ?? dlg.element.querySelector("input"))?.focus();

  function lignes() {
    const f = filtre.toLowerCase();
    return COMMANDES.filter((c) => c.nom.toLowerCase().includes(f) || afficher(toucheDe(c.id)).toLowerCase().includes(f)).map((c) => ({
      id: c.id,
      libelle: c.nom,
      raccourci: affiche(toucheDe(c.id)),
      defaut: affiche(c.defaut),
      surModifier: modifier,
      surRetablir: reposer,
    }));
  }

  function dessiner() {
    attente = null;
    const l = lignes();
    const nouveau = l.length ? liste({ variante: "objets", nom: "Commandes", lignes: l }) : indication({ texte: "Aucune commande trouvée.", centre: true });
    if (courant) courant.replaceWith(nouveau);
    courant = nouveau;
    return nouveau;
  }

  // La ligne reprend son raccourci affiché et son « Rétablir ».
  function annulerAttente() {
    if (!attente) return;
    const { id } = attente;
    attente = null;
    courant.attente(id, null);
    const r = boutonDe(id, "Rétablir");
    if (r) r.hidden = false;
  }

  // Résultat d'un enregistrement : la liste reflète le fichier, le focus va sur « Modifier » de la ligne.
  function aboutir(id, r) {
    if (r.coupure || r.erreur) {
      toast({ texte: r.coupure ? TEXTE_COUPURE : `Enregistrement impossible : ${sansPoint(r.erreur)}.`, variante: "erreur", cause: r.coupure ? "connexion" : undefined });
      annulerAttente();
    } else {
      dessiner();
      dire(r.perdus.map((p) => `${COMMANDES.find((c) => c.id === p).nom} n'a plus de raccourci.`).join(" "));
    }
    focuserModifier(id);
  }

  function modifier(id) {
    annulerAttente();
    const commande = COMMANDES.find((c) => c.id === id);
    let notation = null;
    let verdict = null;
    const noeud = champ({
      libelle: `Nouveau raccourci de ${commande.nom}`,
      type: "raccourci",
      message: TEXTE_ATTENTE,
      surCombinaison: (texte, e) => {
        notation = depuisEvenement(e);
        verdict = verifier(id, notation);
        noeud.maj({ message: verdict.message, etat: verdict.etat });
      },
      surValider: () => {
        if (!verdict?.accepte) return false;
        regler(id, notation).then((r) => dlg && aboutir(id, r));
        return true;
      },
      surAnnuler: () => {
        const aFocus = document.activeElement === noeud.saisie;
        annulerAttente();
        if (aFocus) focuserModifier(id);
      },
    });
    attente = { id, noeud };
    const r = boutonDe(id, "Rétablir");
    if (r) r.hidden = true;
    courant.attente(id, noeud);
    noeud.saisie.focus();
  }

  async function reposer(id) {
    aboutir(id, await retablir(id));
  }

  function ouvrir() {
    if (dlg) return;
    filtre = "";
    courant = null;
    attente = null;
    const f = bouton({ libelle: "Fermer" });
    f.addEventListener("click", fermer);
    const cFiltre = champ({ libelle: "Filtrer", libelleMasque: true, indication: "Filtrer par commande ou raccourci" });
    const saisie = cFiltre.querySelector("input");
    saisie.addEventListener("input", () => {
      filtre = saisie.value;
      dessiner();
    });
    const aide = document.createElement("p");
    aide.className = "ya-groupe-aide ya-aide-liste";
    aide.textContent = TEXTE_AIDE;
    courant = document.createElement("div");
    dlg = dialogue({ titre: "Raccourcis clavier", position: "reglages", listeFiltree: true, aide, contenu: [cFiltre, courant], actions: [f], focusInitial: saisie, surAnnuler: fermer });
    dessiner();
    desabonner = abonner(() => {
      if (!dlg || attente) return;
      // Le focus de la fenêtre relit le fichier : la ligne qui avait le focus le garde.
      const id = document.activeElement?.closest?.("li[data-id]")?.dataset.id;
      dessiner();
      if (id) focuserModifier(id);
    });
    dlg.ouvrir();
  }

  return { ouvrir };
}
