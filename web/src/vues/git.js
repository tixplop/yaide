import { gitBranche, gitCommit, gitDiff, gitEtat, gitHistorique, gitIndexer, gitPull, gitPush, gitSupprimerBranche, gitSupprimerWorktree } from "../api.js";
import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue } from "../ui/dialogue.js";
import { voies } from "../ui/graphe-git.js";
import { icone } from "../ui/icones.js";
import { indication } from "../ui/indication.js";
import { iconeDe, liste, STATUTS } from "../ui/liste.js";
import { message } from "../ui/message.js";
import * as worktree from "../worktree.js";

export const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
export const nomDe = (chemin) => chemin.split("/").pop();

export const dossierDe = (chemin) => chemin.split("/").slice(0, -1).join("/");

/**
 * V-005. Rappels : `surBranche({ branche, detachee } | null)`, `surDiff({ chemin, texte, avis })`,
 * `diffOuvert()` (chemin du diff ouvert ou null), `fermerDiff()`, `surDisque()` (le disque a peut-être changé),
 * `surEtat(etat | null)` (à chaque lecture, panneau masqué ou non ; `null` hors d'un dépôt ou sans lecture possible),
 * `ouvrirComparaison(hash)` (ouvre ou met à jour l'onglet de comparaison, REQ-276 ; une promesse `false` : l'utilisateur a annulé, la sélection revient sur le commit ouvert), `comparaisonOuverte()` (hash du commit de l'onglet ouvert ou null).
 * Rend `{ corps, rafraichir(), relire() (silencieuse), montrer(oui), detruire() }`.
 */
/** Ligne de liste d'un fichier et de sa lettre de statut (dossier parent depuis le worktree choisi), commune aux changements et à la comparaison. */
export function ligneFichier(chemin, lettre, indexe = false) {
  const nom = nomDe(chemin);
  const rel = worktree.dansWorktree(chemin);
  const type = iconeDe(nom);
  return { id: chemin, libelle: nom, dossier: dossierDe(rel) || undefined, icone: type.icone, couleurIcone: type.couleur, statut: lettre, indexe, infoBulle: `${rel}, ${STATUTS[lettre]}${indexe ? ", indexé" : ""}` };
}

let compteurVues = 0;

export function vueGit({ dire, surBranche = () => {}, surDiff = () => {}, diffOuvert = () => null, fermerDiff = () => {}, surDisque = () => {}, surEtat = () => {}, ouvrirComparaison = () => {}, comparaisonOuverte = () => null }) {
  const corps = document.createElement("div");
  corps.className = "git-corps";
  corps.hidden = true;

  let etat = null; // dernier état lu du serveur
  let refus = null; // { pasDepot } ou { texte, detail } quand rien n'a pu être lu
  let selection = null;
  let enCours = null; // "Commit", "Pull" ou "Push" pendant une action
  let occupe = false;
  let sequence = 0;
  let refocaliser = null; // focus voulu par l'action en cours, à la place du contrôle d'origine
  let detruit = false;
  let derniere = null; // clé de la dernière réponse appliquée, pour que la relecture ignore ce qui n'a pas changé
  let sansRelecture = false; // la coupure d'une suppression ne relit rien : le dialogue reste tel quel
  let dialogueWorktree = null; // dialogue « Supprimer le worktree » ouvert : { dlg }
  let focusApresDisparition = false; // le worktree du dialogue a disparu : focus sur « Worktree » ou « Message »
  let cleHaut = null; // clé de ce qui est affiché dans la ligne « Branche » et près de « Commit »

  // De haut en bas : branche avec Pull et Push, message, Commit, messages ; puis la liste, qui défile.
  const formulaire = document.createElement("div");
  formulaire.className = "git-formulaire";
  formulaire.hidden = true;
  const ligneBranche = document.createElement("div");
  ligneBranche.className = "git-branche";
  const zoneCommit = document.createElement("div");
  zoneCommit.className = "git-commit";
  const zoneMessage = document.createElement("div");
  const zoneListe = document.createElement("div");
  zoneListe.className = "git-liste";
  const zoneChangements = document.createElement("div"); // sections de changements, ou l'état de la vue
  zoneChangements.className = "git-changements";
  const zoneHistorique = document.createElement("section"); // « Historique » (REQ-275), relu avec l'état git
  zoneHistorique.className = "git-historique";
  zoneHistorique.hidden = true;
  const titreHistorique = document.createElement("h3");
  titreHistorique.id = `git-historique-${++compteurVues}`;
  titreHistorique.className = "git-historique-titre";
  titreHistorique.textContent = "Historique";
  zoneHistorique.append(titreHistorique);
  zoneListe.append(zoneChangements, zoneHistorique);
  let listeHistorique = null; // liste des commits, refaite à l'affichage de la vue et au changement de worktree
  let historique = null; // dernière réponse de `gitHistorique` : { commits, head, limite }
  let sequenceHistorique = 0;
  const zoneWorktree = document.createElement("div"); // ligne « Worktree » (REQ-086), seulement avec deux worktrees ou plus
  zoneWorktree.hidden = true;
  let cleWorktree = null;
  let choixVu = worktree.choisi();
  let focusPremiere = false; // le worktree choisi a disparu avec le focus dessus : il va sur la première ligne
  let champMessage = nouveauChamp("");
  formulaire.append(ligneBranche, champMessage, zoneCommit, zoneMessage);
  corps.append(zoneWorktree, formulaire, zoneListe);

  const saisie = () => champMessage.querySelector("textarea");

  function nouveauChamp(valeur, erreur) {
    const c = champ({ libelle: "Message", type: "multiligne", valeur, erreur, indication: "Message (Ctrl+Entrée)", libelleMasque: true });
    c.querySelector("textarea").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        valider();
      }
    });
    return c;
  }

  // ---- Lecture ----

  async function rafraichir() {
    const n = ++sequence;
    const h = gitHistorique();
    const r = await gitEtat();
    if (detruit || n !== sequence) return;
    if (r.coupure) {
      if (etat) dire({ texte: TEXTE_COUPURE, variante: "alerte", fermable: true });
      else {
        refus = { texte: TEXTE_COUPURE };
        derniere = null;
      }
      surBranche(etat ? { branche: etat.branche, detachee: etat.detachee } : null);
      surEtat(etat);
      afficher();
    } else {
      appliquer(r);
      if (etat) await appliquerHistorique(h);
    }
  }

  /** Relecture silencieuse (toutes les 3 s) : ni message, ni « Chargement… », et rien n'est redessiné sans changement. */
  async function relire() {
    if (occupe) return;
    const n = sequence;
    const h = gitHistorique();
    const r = await gitEtat();
    if (detruit || occupe || n !== sequence || r.coupure || (r.cause && r.cause !== "pas-depot" && r.cause !== "worktree")) return;
    if (JSON.stringify(r) !== derniere) appliquer(r);
    if (etat && n === sequence) await appliquerHistorique(h);
  }

  /** Affiche la réponse de `gitHistorique` ; refusée ou perdue, le dernier affichage reste. */
  async function appliquerHistorique(promesse) {
    const m = ++sequenceHistorique;
    const r = await promesse;
    if (detruit || m !== sequenceHistorique || !etat || r.cause || r.coupure || !Array.isArray(r.commits)) return;
    historique = r;
    afficherHistorique();
  }

  function afficherHistorique() {
    zoneHistorique.hidden = !etat || !historique;
    if (zoneHistorique.hidden) return zoneHistorique.replaceChildren();
    const commits = historique.commits.map((c) => ({ id: c.hash, hashCourt: c.hashCourt, parents: c.parents, branches: c.branches, tags: c.tags, head: c.hash === historique.head, auteur: c.auteur, date: c.date, message: c.message }));
    if (commits.length === 0) {
      listeHistorique = null;
      return zoneHistorique.replaceChildren(titreHistorique, indication({ texte: "Aucun commit." }));
    }
    const lesVoies = voies(commits);
    if (listeHistorique && zoneHistorique.contains(listeHistorique)) return listeHistorique.mettreAJour(commits, lesVoies, historique.limite);
    listeHistorique = liste({
      variante: "historique",
      lignes: commits,
      voies: lesVoies,
      limite: historique.limite,
      nomId: titreHistorique.id,
      selection: comparaisonOuverte() ?? historique.head ?? undefined,
      courant: comparaisonOuverte() ?? undefined,
      surOuverture: async (hash) => {
        if ((await ouvrirComparaison(hash)) === false) listeHistorique?.retablir(comparaisonOuverte());
      },
    });
    zoneHistorique.replaceChildren(titreHistorique, listeHistorique);
  }

  /** Vrai si la liste a fait revenir le choix au projet : la relecture est déjà repartie. */
  function majWorktrees(liste) {
    const avant = worktree.choisi();
    worktree.mettreAJour(liste);
    return worktree.choisi() !== avant;
  }

  function appliquer(r) {
    // Worktree refusé : il a disparu entre deux relectures.
    if (r.cause === "worktree" && worktree.choisi() !== "") return void majWorktrees(worktree.lister().filter((w) => w.chemin !== worktree.choisi()));
    if (r.cause === "pas-depot" ? majWorktrees([]) : !r.cause && majWorktrees(r.worktrees ?? [])) return;
    derniere = JSON.stringify(r);
    if (r.cause === "pas-depot") {
      etat = null;
      refus = { pasDepot: true };
    } else if (r.cause) {
      etat = null;
      refus = { texte: "Git a refusé.", detail: r.message };
    } else {
      etat = r;
      refus = null;
      if (selection && !etat.changements.some((c) => c.chemin === selection)) selection = null;
      const ouvert = diffOuvert();
      if (ouvert && !etat.changements.some((c) => c.chemin === ouvert)) fermerDiff();
    }
    surBranche(etat ? { branche: etat.branche, detachee: etat.detachee } : null);
    surEtat(etat);
    afficher();
  }

  // ---- Affichage ----

  const ligneDe = (chemin) => [...zoneChangements.querySelectorAll("[data-chemin]")].find((e) => e.dataset.chemin === chemin);

  function ligneChangement(c) {
    return { ...ligneFichier(c.chemin, c.lettre, c.indexe), actionLigne: c.indexe ? undefined : { icone: "plus", nomAccessible: `Indexer ${nomDe(c.chemin)}`, infoBulle: "Indexer", touche: "I", surClic: indexer } };
  }

  function afficherWorktree() {
    const liste = etat ? worktree.lister() : [];
    const raison = worktree.occupe();
    zoneWorktree.hidden = liste.length < 2;
    const cle = JSON.stringify([liste, worktree.choisi(), occupe, raison]);
    if (cle === cleWorktree) return;
    cleWorktree = cle;
    if (liste.length < 2) return zoneWorktree.replaceChildren();
    const avait = zoneWorktree.contains(document.activeElement);
    const surCorbeille = zoneWorktree.querySelector("button")?.contains(document.activeElement);
    const corbeille = boutonCorbeille("Supprimer le worktree", occupe || Boolean(raison) || worktree.choisi() === "", () => ouvrirSuppressionWorktree());
    const c = champ({
      libelle: "Worktree",
      type: "liste",
      presentation: "barre",
      ligne: true,
      options: liste.map((w) => ({ valeur: w.chemin, texte: worktree.texte(w) })),
      valeur: worktree.choisi(),
      desactive: occupe || Boolean(raison),
      raison,
      action: corbeille,
    });
    const select = c.querySelector("select");
    select.addEventListener("change", () => worktree.choisir(select.value));
    zoneWorktree.replaceChildren(c);
    if (surCorbeille && !corbeille.querySelector("button").disabled) corbeille.querySelector("button").focus({ preventScroll: true });
    else if (avait) select.focus({ preventScroll: true });
  }

  const desabonner = worktree.abonner(({ disparu }) => {
    if (detruit) return;
    if (worktree.choisi() !== choixVu) {
      choixVu = worktree.choisi();
      if (disparu && dialogueWorktree) {
        // Comme « Annuler » : le dialogue se ferme, le focus ira comme après une suppression.
        dialogueWorktree.dlg.fermer({ rendreFocus: false });
        dialogueWorktree = null;
        focusApresDisparition = true;
      }
      const f = document.activeElement;
      if (disparu && (zoneWorktree.contains(f) || zoneListe.contains(f))) focusPremiere = true;
      selection = null;
      listeHistorique = null;
      historique = null;
      if (diffOuvert()) fermerDiff();
      zoneMessage.replaceChildren();
      rafraichir();
    }
    afficherWorktree();
  });

  function afficher() {
    if (detruit) return;
    afficherWorktree();
    const f = document.activeElement;
    const listeAvant = zoneChangements.querySelector("[role=listbox]");
    const avait = listeAvant?.contains(f);
    const focusChemin = avait ? (f.closest("[data-chemin]")?.dataset.chemin ?? selection) : null;
    const ligneFocus = avait ? f.closest("[data-chemin]") : null;
    let precedente = ligneFocus?.previousElementSibling;
    while (precedente && !precedente.dataset.chemin) precedente = precedente.previousElementSibling;
    const voisine = precedente?.dataset.chemin;
    const defilement = zoneListe.scrollTop;
    formulaire.hidden = !etat;
    if (!etat) {
      cleHaut = null;
      zoneHistorique.hidden = true;
      zoneHistorique.replaceChildren();
      listeHistorique = null;
      if (!refus) return zoneChangements.replaceChildren(indication({ texte: "Chargement…", variante: "chargement" }));
      if (refus.pasDepot) return zoneChangements.replaceChildren(indication({ texte: "Ce dossier n'est pas un dépôt git." }));
      return zoneChangements.replaceChildren(message({ texte: refus.texte, detail: refus.detail, variante: "erreur" }));
    }
    const cle = JSON.stringify([etat.branche, etat.branches, etat.detachee, occupe, enCours]);
    if (cle !== cleHaut) {
      cleHaut = cle;
      const label = ligneBranche.contains(f) ? f.getAttribute("aria-label") : null;
      const dansBranche = ligneBranche.contains(f);
      const dansCommit = zoneCommit.contains(f);
      const b = champ({ libelle: "Branche", libelleMasque: true, type: "liste", options: etat.branches, valeur: etat.detachee ? "" : etat.branche });
      const select = b.querySelector("select");
      if (etat.detachee) {
        const o = document.createElement("option");
        o.textContent = "(détachée)";
        o.value = "";
        o.disabled = true;
        select.prepend(o);
        select.value = "";
      }
      select.disabled = occupe;
      select.title = select.value;
      select.addEventListener("change", () => changerBranche(select.value));
      ligneBranche.replaceChildren(icone("branch", 14), b, ...boutonsSynchro());
      zoneCommit.replaceChildren(boutonAction("Commit", "principal", "check", "Ctrl+Entrée", "Control+Enter", valider));
      if (dansBranche) {
        const cible = label ? [...ligneBranche.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label) : null;
        (cible ?? select).focus({ preventScroll: true });
      } else if (dansCommit) zoneCommit.querySelector("button")?.focus({ preventScroll: true });
    }

    let contenu;
    if (etat.changements.length === 0) contenu = indication({ texte: "Aucun changement." });
    else {
      const indexes = etat.changements.filter((c) => c.indexe);
      const autres = etat.changements.filter((c) => !c.indexe);
      const lignes = [];
      for (const [titre, groupe] of [["Modifications indexées", indexes], ["Modifications", autres]]) {
        if (groupe.length === 0) continue;
        lignes.push({ id: `groupe:${titre}`, libelle: titre, groupe: true, compteur: groupe.length }, ...groupe.map(ligneChangement));
      }
      contenu = liste({ lignes, selection: diffOuvert() ?? selection ?? undefined, surActiver: ouvrirDiff });
      contenu.setAttribute("aria-label", "Changements");
      // Les lignes suivent l'ordre des sections : indexées, puis les autres.
      const ordre = [...indexes, ...autres];
      contenu.querySelectorAll("[role=option]").forEach((e, i) => {
        e.dataset.chemin = ordre[i].chemin;
        if (occupe) for (const plus of e.querySelectorAll("button")) plus.disabled = true;
      });
    }
    zoneChangements.replaceChildren(contenu);
    zoneListe.scrollTop = defilement;
    if (focusApresDisparition) {
      focusApresDisparition = false;
      (zoneWorktree.querySelector("select") ?? saisie()).focus({ preventScroll: true });
      return;
    }
    if (focusPremiere) {
      focusPremiere = false;
      (zoneChangements.querySelector("[role=option]") ?? saisie()).focus({ preventScroll: true });
      return;
    }
    if (avait) {
      const cible = (focusChemin !== null && ligneDe(focusChemin)) || (ligneFocus && voisine !== undefined ? ligneDe(voisine) : null);
      if (cible) cible.focus({ preventScroll: true });
      else if (ligneFocus) saisie().focus({ preventScroll: true });
    }
  }

  function boutonAction(nom, variante, icone, raccourci, touche, clic) {
    const b = bouton({
      icone,
      variante,
      ...(variante === "principal" ? { libelle: nom } : { nomAccessible: nom }),
      raccourci,
      touche,
      desactive: occupe,
      ...(enCours === nom ? { libelleEnCours: `${nom}…` } : {}),
    });
    b.addEventListener("click", clic);
    return b.enveloppe;
  }

  const autresBranches = () => (etat ? etat.branches.filter((b) => etat.detachee || b !== etat.branche) : []);

  function boutonCorbeille(nom, desactive, clic) {
    const b = bouton({ icone: "trash", variante: "secondaire", nomAccessible: nom, ouvreDialogue: true, desactive });
    b.addEventListener("click", clic);
    return b.enveloppe;
  }

  const corbeille = (nom) => corps.querySelector(`button[aria-label="${nom}"]`);

  const boutonsSynchro = () => [
    boutonAction("Pull", "secondaire", "arrow-down", undefined, undefined, () => synchroniser("Pull", gitPull)),
    boutonAction("Push", "secondaire", "arrow-up", undefined, undefined, () => synchroniser("Push", gitPush)),
    boutonCorbeille("Supprimer une branche", occupe || autresBranches().length === 0, () => ouvrirSuppressionBranche()),
  ];

  /** Fonction qui redonne le focus au contrôle qui l'a maintenant, même s'il est refait entre-temps. */
  function retenirFocus() {
    const f = document.activeElement;
    const rang = [...formulaire.querySelectorAll("button")].indexOf(f);
    if (rang >= 0) return () => formulaire.querySelectorAll("button")[rang]?.focus();
    if (f?.tagName === "SELECT" && corps.contains(f)) return () => corps.querySelector("select")?.focus();
    if (f === saisie()) return () => saisie().focus();
    return () => {};
  }

  // ---- Actions ----

  /** Message d'échec d'une action git : `detail` est le message de git, tel quel. */
  function echec(r, texte = "Git a refusé.") {
    if (r.coupure) return message({ texte: TEXTE_COUPURE, variante: "alerte" });
    return message({ texte, detail: r.message, variante: "erreur" });
  }

  async function avec(nom, action) {
    if (occupe) return;
    occupe = true;
    enCours = nom ?? null;
    const retour = retenirFocus();
    refocaliser = null;
    sansRelecture = false;
    zoneMessage.replaceChildren();
    // Une alerte du champ « Message » ne survit pas à l'action suivante.
    champMessage.replaceWith((champMessage = nouveauChamp(saisie().value)));
    afficher();
    try {
      await action();
    } finally {
      occupe = false;
      enCours = null;
      if (!detruit && sansRelecture) afficher();
      else if (!detruit) {
        await rafraichir();
        // Le focus n'est rendu que s'il est perdu : l'utilisateur a pu partir ailleurs pendant l'action.
        if (!document.activeElement || document.activeElement === document.body) (refocaliser ?? retour)();
      }
    }
  }

  async function ouvrirDiff(chemin) {
    selection = chemin;
    const r = await gitDiff(chemin);
    if (detruit) return;
    if (r.cause || r.coupure) return dire({ texte: r.coupure ? TEXTE_COUPURE : `Impossible d'afficher le diff : ${r.message}`, variante: "alerte", fermable: true });
    let avis;
    if (r.binaire) avis = "Fichier binaire : pas de diff.";
    else if (r.trop_gros) avis = "Fichier trop gros pour afficher son diff.";
    surDiff({ chemin, texte: r.diff, avis });
    afficher();
  }

  function indexer(chemin) {
    selection = chemin;
    return avec(null, async () => {
      const r = await gitIndexer(chemin);
      if (r.cause || r.coupure) zoneMessage.replaceChildren(echec(r));
    });
  }

  function valider() {
    return avec("Commit", async () => {
      const texte = saisie().value;
      const r = await gitCommit(texte);
      if (!r.cause && !r.coupure) {
        saisie().value = "";
        zoneMessage.replaceChildren(message({ texte: "Commit créé.", variante: "succes" }));
      } else if (r.cause === "message-vide") {
        champMessage.replaceWith((champMessage = nouveauChamp(saisie().value, r.message)));
        refocaliser = () => saisie().focus();
      } else if (r.cause === "aucun-indexe") zoneMessage.replaceChildren(message({ texte: r.message, variante: "erreur" }));
      else zoneMessage.replaceChildren(echec(r));
    });
  }

  function synchroniser(nom, appel) {
    return avec(nom, async () => {
      worktree.occuper(`Attendez la fin du ${nom === "Pull" ? "pull" : "push"}.`);
      let r;
      try {
        r = await appel();
      } finally {
        worktree.occuper();
      }
      if (r.cause || r.coupure) zoneMessage.replaceChildren(echec(r, "Git a refusé. Réglez cela dans le shell."));
      else zoneMessage.replaceChildren(message({ texte: `${nom} terminé.`, variante: "succes" }));
      surDisque();
    });
  }

  /** Dialogue de confirmation commun aux deux suppressions ; `appel` rend la réponse de l'API, `reussi(dlg)` finit la réussite. */
  function confirmerSuppression({ titre, contenu, focus, focusSurAnnuler, appel, succes, retour, surReussite }) {
    const annuler = bouton({ libelle: "Annuler" });
    const ok = bouton({ libelle: "Supprimer", variante: "danger" });
    const fin = () => {
      dlg.fermer({ rendreFocus: false });
      if (dialogueWorktree?.dlg === dlg) dialogueWorktree = null;
    };
    const annulation = () => {
      if (occupe) return;
      fin();
      retour()?.focus();
    };
    const dlg = dialogue({ titre, contenu, actions: [annuler, ok], focusInitial: focusSurAnnuler ? annuler : focus, surAnnuler: annulation });
    annuler.addEventListener("click", annulation);
    ok.addEventListener("click", () => {
      dlg.definirResultat();
      dlg.enCours(true);
      ok.textContent = "Suppression…";
      ok.setAttribute("aria-busy", "true");
      avec(null, async () => {
        const nomOccupe = "Attendez la fin de la suppression.";
        worktree.occuper(nomOccupe);
        let r;
        try {
          r = await appel();
        } finally {
          worktree.occuper();
        }
        if (r.coupure) {
          sansRelecture = true;
          ok.textContent = "Supprimer";
          ok.removeAttribute("aria-busy");
          dlg.enCours(false);
          dlg.definirResultat(message({ texte: TEXTE_COUPURE, variante: "erreur" }));
          ok.focus();
          return;
        }
        fin();
        if (r.cause) {
          zoneMessage.replaceChildren(echec(r));
        } else {
          surReussite();
          zoneMessage.replaceChildren(message({ texte: succes(), variante: "succes" }));
        }
        refocaliser = () => retour(!r.cause)?.focus();
        surDisque();
      });
    });
    return dlg;
  }

  function ouvrirSuppressionBranche() {
    const noms = autresBranches().sort((a, b) => a.localeCompare(b, "fr"));
    if (noms.length === 0) return;
    const c = champ({ libelle: "Branche", type: "liste", options: noms, valeur: noms[0], aide: "Git ne supprime qu'une branche déjà fusionnée." });
    const select = c.querySelector("select");
    let nomChoisi = noms[0];
    const dlg = confirmerSuppression({
      titre: "Supprimer une branche",
      contenu: [c],
      focus: select,
      appel: () => gitSupprimerBranche((nomChoisi = select.value)),
      succes: () => `Branche ${nomChoisi} supprimée.`,
      retour: (reussi) => (reussi && corbeille("Supprimer une branche")?.disabled ? corps.querySelector(".git-branche select") : corbeille("Supprimer une branche")),
      surReussite: () => {},
    });
    dlg.ouvrir();
  }

  function ouvrirSuppressionWorktree() {
    const w = worktree.lister().find((x) => x.chemin === worktree.choisi());
    if (!w) return;
    const phrase = document.createElement("p");
    phrase.textContent = `Le dossier ${w.racine} sera effacé.${w.detachee ? "" : ` La branche ${w.branche} reste.`}`;
    const dlg = confirmerSuppression({
      titre: `Supprimer le worktree ${w.nom} ?`,
      contenu: [phrase],
      focusSurAnnuler: true,
      appel: gitSupprimerWorktree,
      succes: () => `Worktree ${w.nom} supprimé.`,
      retour: (reussi) => (reussi ? (zoneWorktree.querySelector("select") ?? saisie()) : (corbeille("Supprimer le worktree") ?? zoneWorktree.querySelector("select"))),
      surReussite: () => worktree.choisir(""),
    });
    dialogueWorktree = { dlg };
    dlg.ouvrir();
  }

  function changerBranche(nom) {
    return avec(null, async () => {
      const r = await gitBranche(nom);
      if (r.cause || r.coupure) zoneMessage.replaceChildren(echec(r));
      surDisque();
    });
  }

  afficher();
  rafraichir();
  return {
    corps,
    rafraichir,
    relire,
    /** Vrai si un état a été lu : le dossier est un dépôt. */
    estDepot: () => etat !== null,
    /** Vrai si un message de commit tapé, pas encore validé, serait perdu par un rechargement (REQ-297). */
    saisieNonGardee: () => Boolean(saisie().value.trim()),
    /** Met le focus dans « Message » ; le texte déjà écrit reste. */
    focuserMessage: () => saisie().focus(),
    /** Affiche ou cache le panneau ; l'afficher relit l'état. */
    montrer(oui) {
      const etaitCache = corps.hidden;
      corps.hidden = !oui;
      // À chaque affichage, la sélection de « Historique » revient sur HEAD (ou sur le commit comparé).
      if (oui && etaitCache) {
        listeHistorique = null;
        afficherHistorique();
      }
      if (oui) rafraichir();
    },
    detruire() {
      detruit = true;
      desabonner();
    },
  };
}
