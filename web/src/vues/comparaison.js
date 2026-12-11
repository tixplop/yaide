import { ecrireFichier, gitComparaison, gitComparaisonFichier, gitHistorique } from "../api.js";
import { bouton } from "../ui/bouton.js";
import { comparaison } from "../ui/comparaison.js";
import { dialogue } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { langagePourFichier, nomLangage } from "../ui/langages.js";
import { liste } from "../ui/liste.js";
import { message } from "../ui/message.js";
import * as worktree from "../worktree.js";
import { ligneFichier, nomDe, TEXTE_COUPURE } from "./git.js";

/** `{ hash, hashCourt, nom }` d'un commit de l'historique : `nom` est sa première branche ou son premier tag par ordre alphabétique (REQ-276). */
export async function resoudreCommit(hash) {
  const r = await gitHistorique();
  const c = r.commits?.find((x) => x.hash === hash);
  const nom = c ? [...c.branches, ...c.tags].sort((a, b) => a.localeCompare(b, "fr"))[0] : undefined;
  return { hash, hashCourt: c?.hashCourt ?? hash.slice(0, 7), nom };
}

/** Nom et info-bulle de l'onglet : « Comparer avec main », « Comparer avec 3f2a1c9 ». */
export const nomOnglet = (c) => `Comparer avec ${c.nom ?? c.hashCourt}`;
export const infoBulleOnglet = (c) => (c.nom ? `Comparer les fichiers locaux avec ${c.nom} (${c.hashCourt})` : nomOnglet(c));

/**
 * La question de REQ-014 : « Sauvegarder <nom> ? », « Annuler », « Abandonner », « Sauvegarder ». Rend une promesse : `fermé` (sauvegardé ou abandonné) ou `annulé`.
 * `surFermeture()` est appelé aussitôt après une sauvegarde ou un abandon, avant la réponse de la promesse.
 * `sauvegarder()` rend `null` (écrit), le texte d'un échec (montré dans le dialogue, qui reste ouvert) ou `{ fin }` : le dialogue se ferme et la promesse rend `fin`.
 */
export function questionSauvegarde({ nom, sauvegarder, surFermeture = () => {} }) {
  return new Promise((resolve) => {
    const [annuler, abandonner] = ["Annuler", "Abandonner"].map((libelle) => bouton({ libelle }));
    const ok = bouton({ libelle: "Sauvegarder", variante: "principal" });
    const texte = Object.assign(document.createElement("p"), { textContent: "Ce fichier a des modifications non sauvegardées." });
    const zone = document.createElement("div");
    zone.append(texte);
    const annulerTout = () => {
      dlg.fermer();
      resolve("annulé");
    };
    const dlg = dialogue({ titre: `Sauvegarder ${nom} ?`, contenu: [zone], actions: [annuler, abandonner, ok], focusInitial: ok, surAnnuler: annulerTout });
    annuler.addEventListener("click", annulerTout);
    abandonner.addEventListener("click", () => {
      dlg.fermer({ rendreFocus: false });
      surFermeture();
      resolve("fermé");
    });
    ok.addEventListener("click", async () => {
      dlg.enCours(true);
      const echec = await sauvegarder();
      if (echec?.fin) {
        dlg.fermer({ rendreFocus: false });
        return resolve(echec.fin);
      }
      if (echec) {
        dlg.enCours(false);
        zone.replaceChildren(texte, message({ texte: echec, variante: "alerte" }));
        return;
      }
      dlg.fermer({ rendreFocus: false });
      surFermeture();
      resolve("fermé");
    });
    dlg.ouvrir();
  });
}

/**
 * Contenu de l'onglet « Comparer avec … » (V-002, REQ-276) : la liste des fichiers qui diffèrent du commit, puis la comparaison du fichier choisi.
 * `commit` : `{ hash, hashCourt, nom }`. Rappels : `surModification(bool)` (la partie gauche a des modifications non enregistrées),
 * `surPosition()` (le curseur de la partie gauche a bougé), `surVide()` (le dernier fichier est devenu identique : le focus va sur l'onglet),
 * `surEcriture()` (un fichier a été écrit).
 * Rend un élément avec `montrerCommit(commit)` (promesse : `false` si l'utilisateur annule), `relire()`, `enregistrer()` (promesse : `null` ou le texte de l'échec),
 * `modifie()`, `confirmerFermeture()` (promesse : `fermé` ou `annulé`), `commit()`, `fichierCourant()`, `vue` (`{ focus, state }` de la partie gauche), `detruire()`.
 */
export function vueComparaison({ commit, surModification = () => {}, surPosition = () => {}, surVide = () => {}, surEcriture = () => {} }) {
  const racine = document.createElement("div");
  racine.className = "ya-vue-comparaison";
  const zoneListe = document.createElement("div");
  zoneListe.className = "ya-cmp-fichiers";
  const zoneCorps = document.createElement("div");
  zoneCorps.className = "ya-cmp-corps";
  racine.append(zoneListe, zoneCorps);

  let courantCommit = commit;
  let fichiers = null; // liste lue, `null` tant qu'elle charge
  let choisi = null; // chemin du fichier montré
  let cmp = null; // la comparaison affichée
  let lu = null; // la réponse de `gitComparaisonFichier` qu'elle montre
  let modifie = false;
  let detruit = false;
  let signatureListe = "";
  let sequenceListe = 0;
  let sequenceFichier = 0;
  let worktreeVu = worktree.choisi();

  const chargement = () => indication({ texte: "Chargement…", variante: "chargement" });
  const refus = (r) => (r.coupure ? message({ texte: TEXTE_COUPURE, variante: "alerte" }) : message({ texte: "Git a refusé.", detail: r.message, variante: "erreur" }));
  const nomChoisi = () => nomDe(choisi);

  function poserModification(oui) {
    if (oui === modifie) return;
    modifie = oui;
    surModification(oui);
  }

  function libererComparaison() {
    cmp?.detruire();
    cmp = null;
    poserModification(false);
  }

  // ---- La liste ----

  const ligneDe = (chemin) => [...zoneListe.querySelectorAll("[role=option]")].find((e) => e.dataset.chemin === chemin);

  /** Refait la liste (sans changer ce qui est sélectionné) ; `force` : même si elle n'a pas changé. */
  function afficherListe(force = false) {
    zoneListe.hidden = fichiers?.length === 0;
    const signature = JSON.stringify([fichiers, choisi]);
    if (!force && signature === signatureListe) return;
    signatureListe = signature;
    const avait = zoneListe.contains(document.activeElement);
    const focus = avait ? document.activeElement.dataset.chemin : null;
    const defilement = zoneListe.scrollTop;
    if (fichiers === null) return zoneListe.replaceChildren(chargement());
    if (fichiers.length === 0) return zoneListe.replaceChildren();
    const l = liste({ lignes: fichiers.map((f) => ({ ...ligneFichier(f.chemin, f.lettre), courant: f.chemin === choisi })), selection: choisi ?? undefined, surActiver: choisirFichier });
    l.setAttribute("aria-label", "Fichiers qui diffèrent");
    l.querySelectorAll("[role=option]").forEach((e, i) => (e.dataset.chemin = fichiers[i].chemin));
    zoneListe.replaceChildren(l);
    zoneListe.scrollTop = defilement;
    if (avait) (ligneDe(focus) ?? l.querySelector("[role=option]"))?.focus({ preventScroll: true });
  }

  const focusListe = () => zoneListe.querySelector("[role=option][tabindex='0']")?.focus({ preventScroll: true });

  /** Le fichier qui prend la place de `chemin` quand il quitte la liste : le suivant, sinon le précédent. */
  function remplacant(anciens, nouveaux, chemin) {
    const i = anciens.findIndex((f) => f.chemin === chemin);
    const present = (f) => nouveaux.some((n) => n.chemin === f.chemin);
    return (anciens.slice(i + 1).find(present) ?? anciens.slice(0, Math.max(i, 0)).reverse().find(present))?.chemin ?? null;
  }

  /**
   * Relit la liste. `silencieux` : relecture périodique, sans « Chargement… » ; le fichier montré reste, sauf s'il a quitté la liste sans modification.
   * `apresEcriture` : le focus va dans la liste, ou sur l'onglet quand il n'y a plus de fichier.
   */
  let ecritureEnAttente = false;
  async function chargerListe({ silencieux = false, apresEcriture = false } = {}) {
    // Une relecture qui en double une autre venue d'une écriture reprend son rôle : le focus doit quand même suivre. Le rôle ne vaut que pour la relecture qui aboutit (réussie ou non), jamais pour une relecture périodique plus tardive.
    if (apresEcriture) ecritureEnAttente = true;
    apresEcriture = ecritureEnAttente;
    const m = ++sequenceListe;
    if (!silencieux && fichiers === null) afficherListe(true);
    const r = await gitComparaison(courantCommit.hash);
    if (detruit || m !== sequenceListe) return;
    ecritureEnAttente = false;
    if (r.coupure || r.cause || !Array.isArray(r.fichiers)) {
      if (silencieux) return;
      fichiers = null;
      signatureListe = "";
      libererComparaison();
      choisi = null;
      zoneListe.hidden = false;
      zoneListe.replaceChildren(refus(r));
      zoneCorps.replaceChildren();
      return;
    }
    const anciens = fichiers ?? [];
    fichiers = r.fichiers;
    const parti = choisi !== null && !fichiers.some((f) => f.chemin === choisi);
    if (choisi === null || (parti && (apresEcriture || !modifie))) {
      const suivant = choisi === null ? fichiers[0]?.chemin : remplacant(anciens, fichiers, choisi);
      choisi = null;
      afficherListe(true);
      if (suivant) await montrerFichier(suivant);
      else {
        libererComparaison();
        zoneCorps.replaceChildren(indication({ texte: "Aucune différence avec ce commit." }));
        if (apresEcriture) surVide();
      }
      if (apresEcriture && suivant) focusListe();
      return;
    }
    afficherListe();
    if (silencieux && !modifie) suivreDisque();
  }

  // ---- Le fichier ----

  async function lireFichier(chemin) {
    return gitComparaisonFichier(courantCommit.hash, chemin);
  }

  function afficherFichier(r) {
    libererComparaison();
    if (r.coupure || r.cause) return zoneCorps.replaceChildren(refus(r));
    if (r.binaire) return zoneCorps.replaceChildren(indication({ texte: "Fichier binaire : pas de comparaison." }));
    if (r.trop_gros) return zoneCorps.replaceChildren(indication({ texte: "Fichier trop gros pour être comparé." }));
    const ref = courantCommit.nom ?? courantCommit.hashCourt;
    lu = r;
    cmp = comparaison({
      gauche: r.disque,
      droite: r.commit,
      langage: langagePourFichier(nomChoisi()),
      titreGauche: "Sur le disque",
      titreDroite: courantCommit.nom ? `Dans ${ref} · ${courantCommit.hashCourt}` : `Dans ${ref}`,
      nomGauche: `${nomChoisi()} sur le disque`,
      nomDroite: `${nomChoisi()} dans ${ref}`,
      surModification: poserModification,
      surPosition,
    });
    zoneCorps.replaceChildren(cmp);
    cmp.vue.measure();
  }

  async function montrerFichier(chemin) {
    choisi = chemin;
    afficherListe(true);
    libererComparaison();
    zoneCorps.replaceChildren(chargement());
    const m = ++sequenceFichier;
    const r = await lireFichier(chemin);
    if (detruit || m !== sequenceFichier) return;
    afficherFichier(r);
    surPosition();
  }

  /** La partie gauche suit le disque (REQ-017) : refaite seulement si le disque ou le commit a changé et que rien n'y est modifié. */
  async function suivreDisque() {
    const chemin = choisi;
    const m = ++sequenceFichier;
    const r = await lireFichier(chemin);
    if (detruit || m !== sequenceFichier || modifie || chemin !== choisi || r.cause || r.coupure) return;
    if (cmp && lu && !r.binaire && !r.trop_gros && r.disque === lu.disque && r.commit === lu.commit) return;
    afficherFichier(r);
    surPosition();
  }

  const nomQuestion = () => (choisi ? nomChoisi() : "ce fichier");

  /** Les modifications non enregistrées de la partie gauche : la question de REQ-014. Rend `true` si on peut continuer. */
  async function accepterPerte() {
    if (!modifie) return true;
    const issue = await questionSauvegarde({ nom: nomQuestion(), sauvegarder: enregistrer });
    return issue !== "annulé";
  }

  async function choisirFichier(chemin) {
    if (chemin === choisi) return;
    if (!(await accepterPerte())) return afficherListe(true);
    if (detruit) return;
    // Le fichier enregistré a pu quitter la liste ; la liste est alors déjà sur un autre fichier.
    if (chemin !== choisi && fichiers?.some((f) => f.chemin === chemin)) await montrerFichier(chemin);
    else afficherListe(true);
  }

  /** Ctrl+S : écrit la partie gauche. Rend `null` ou le texte de l'échec. */
  async function enregistrer() {
    if (!cmp || !modifie) return null;
    const chemin = choisi;
    const r = await ecrireFichier(chemin, cmp.texte());
    if (detruit) return null;
    if (r.coupure) return TEXTE_COUPURE;
    if (r.cause) return `Sauvegarde impossible pour ${nomDe(chemin)} : ${r.message.replace(/\.$/, "")}. Vos modifications sont gardées.`;
    cmp.marquerEnregistre();
    surEcriture();
    await chargerListe({ apresEcriture: true });
    return null;
  }

  // ---- Changements de commit et de worktree ----

  const desabonner = worktree.abonner(async () => {
    const nouveau = worktree.choisi();
    if (detruit || nouveau === worktreeVu) return;
    const ancien = worktreeVu;
    worktreeVu = nouveau;
    if (!(await accepterPerte())) {
      worktreeVu = ancien;
      return worktree.choisir(ancien);
    }
    if (detruit) return;
    repartir();
  });

  function repartir() {
    sequenceFichier++;
    libererComparaison();
    fichiers = null;
    choisi = null;
    zoneCorps.replaceChildren();
    return chargerListe();
  }

  racine.montrerCommit = async (nouveau) => {
    if (nouveau.hash === courantCommit.hash) {
      courantCommit = nouveau;
      return true;
    }
    if (!(await accepterPerte())) return false;
    if (detruit) return false;
    courantCommit = nouveau;
    await repartir();
    return true;
  };
  racine.relire = () => chargerListe({ silencieux: true });
  racine.enregistrer = enregistrer;
  racine.modifie = () => modifie;
  racine.confirmerFermeture = async () => ((await accepterPerte()) ? "fermé" : "annulé");
  racine.commit = () => courantCommit;
  racine.nomLangage = () => (choisi ? nomLangage(nomChoisi()) : undefined);
  Object.defineProperty(racine, "vue", {
    get: () => (cmp ? { focus: () => cmp.vue.a.focus(), state: cmp.vue.a.state } : { focus: focusListe, state: undefined }),
  });
  racine.detruire = () => {
    detruit = true;
    desabonner();
    cmp?.detruire();
  };

  zoneCorps.replaceChildren(chargement());
  chargerListe();
  return racine;
}
