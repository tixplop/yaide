import { adresseApercu, arreterWorkflow, ouvrirClaude as relancerClaude, depublierWorkflow, ecrireFichier, ecrireWorkflow, executionWorkflow, fermerShell, jetonApercu, ecrireClasseurTexte, lireClasseurTexte, lireFichier, lireWorkflow, listerAgents, listerChemins, oublierJetonApercu, listeShells, publierWorkflow, versionsFichiers, empreintesFichiers } from "../api.js";
import { decider, texteAttente } from "../brouillons.js";
import { decisionDisque } from "../disque.js";
import { formatable, formater as formaterTexte } from "../formatage.js";
import { couper, feuilles, poserADroite, poserPart, retirerGroupe } from "../disposition.js";
import { apresFermeture, cheminWorkflow, estClasseur, estImage, estKanban, estSous, estWhiteboard, garder, libelles, nomDe, plusPetitNumeroLibre, refusTropGros, retrouver, suivreRenommage } from "../onglets-fichiers.js";
import { bouton } from "../ui/bouton.js";
import { questionSuppression } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { icone } from "../ui/icones.js";
import { image } from "../ui/image.js";
import { lireJdiag, ecrireJdiag } from "../jdiag.js";
import { ajouterCarte, changerCarte, ecrireJkbn, lireJkbn, supprimerCarte } from "../jkbn.js";
import { kanban } from "../ui/kanban.js";
import { historiqueKanban } from "../ui/kanban-historique.js";
import { tableau } from "../ui/tableau.js";
import { changerThemeClaude, changerThemeTableur, changerThemeWhiteboard, themeClaude, themeCourant, themeTableur, themeWhiteboard } from "../ui/theme.js";
import { langagePourFichier, nomLangage } from "../ui/langages.js";
import { menu } from "../ui/menu.js";
import { message } from "../ui/message.js";
import { onglets } from "../ui/onglets.js";
import { zoneCode } from "../ui/zone-code.js";
import { groupeConfiance, questionConfiance } from "./confiance.js";
import { renommerSymbole } from "./renommer-symbole.js";
import { ouvrirMenuCode } from "./menu-code.js";
import { actionsDeCode, organiserImports } from "./actions-code.js";
import { aller, formater as formaterParServeur, peutActions, peutFormater as peutFormaterServeur, peutFormaterSelection as peutFormaterPlage, peutRenommer, references, toastEchec } from "../lsp.js";
import { correspond } from "../raccourcis.js";
import { lister as listerWorktrees } from "../worktree.js";
import { workflow } from "../ui/workflow.js";
import { ZOOM_MAX, ZOOM_MIN, cadrer, zoomer } from "../workflow.js";
import { vueAgent } from "./agent.js";
import { chargerImage, resoudreImage, separerNom } from "../images-md.js";
import { deciderReferences, fichiersCites } from "../references-md.js";
import { dessinerClasseurFichier, dessinerFichier, estClasseurMd, estDessin } from "../ui/dessin-md.js";
import { adresseDiagramme } from "../ui/diagramme.js";
import { depuisProjet, estMac, lienDeDocument, ligneDuTitre } from "../references.js";
import { depotOnglets } from "./depot-onglets.js";
import { infoBulleOnglet, nomOnglet, questionSauvegarde, resoudreCommit, vueComparaison } from "./comparaison.js";
import { vueClaude } from "./claude.js";
import { vueOpencode } from "./opencode.js";
import { renommerOnglet } from "./renommer-onglet.js";
import { ouvrirCarte } from "./carte-kanban.js";
import { messageElements, zoneClasseur } from "./editeur-classeur.js";
import { ouvrirCreation } from "./graphique.js";
import { estMarkdown } from "../export-commun.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const DELAI_DETECTION = 4000;
const INTERVALLE_DISQUE = 1500;
const INTERVALLE_ECRITURE = 300; // entre les départs de deux écritures automatiques d'un onglet (REQ-295)
const SANS_SUITE = "sans suite";
const CLAUDE = "\0claude:"; // préfixe de la clé d'un onglet Claude
const OPENCODE = "\0oc:"; // préfixe de la clé d'un onglet opencode (session ou sous-agent)
const AGENT = "\0agent:"; // préfixe de la clé d'un onglet Agent (son numéro : l'id de conversation n'existe qu'au premier message)
const DIFF = "\0diff"; // identifiant de l'onglet de diff, qui n'est pas un fichier ouvert
const CMP = "\0cmp"; // identifiant de l'onglet « Comparer avec … » (REQ-276), qui n'est pas un fichier ouvert non plus
const TEXTE_SUPPRIME = "Fichier supprimé du disque. Ctrl+S le recrée.";
const TEXTE_IMAGE_SUPPRIMEE = "Fichier supprimé du disque.";
const estFichier = (o) => !o.claude && !o.opencode && !o.conversationAgent && !o.workflow && !o.comparaison; // un onglet de workflow (REQ-191) ne se lit ni ne s'écrit par la route des fichiers
const TEXTE_WF_COUPURE = "Enregistrement impossible : connexion perdue. Réessayez au retour.";
const TEXTE_WF_PUBLIE = "Enregistrement impossible : ce workflow est publié. Dépubliez-le, puis réessayez.";
/** Texte d'un workflow : son nom, ses nœuds et ses liens ; l'état publié n'en fait pas partie. */
const texteWorkflow = (d) => JSON.stringify({ nom: d.nom, noeuds: d.noeuds, liens: d.liens });
/** Le workflow d'un texte, ou null s'il ne se lit pas. */
const lireTexteWorkflow = (texte) => {
  try {
    const d = JSON.parse(texte);
    return typeof d?.nom === "string" && Array.isArray(d.noeuds) && Array.isArray(d.liens) ? d : null;
  } catch {
    return null;
  }
};
const estTexte = (o) => estFichier(o) && !o.image; // un onglet d'image n'a ni texte, ni disque lu, ni éditeur
const avecHybride = (chemin) => /\.(md|markdown|csv|html?|svg)$/i.test(chemin);
const estHtml = (chemin) => /\.(html?|svg)$/i.test(chemin);
const avecApercu = (chemin) => /\.(md|markdown|html|htm|svg|mmd)$/i.test(chemin);

/**
 * Éditeur de V-002. `dire({ texte, variante, detail })` affiche un toast ; `ouvrirRapide()` ouvre V-006.
 * `surAttente(texte)` : phrase des sauvegardes attendant le retour de la connexion (vide s'il n'y en a plus).
 * `surActif({ position, langage })` : l'onglet actif et sa position pour la barre d'état (`null` sans onglet ; sur un diff, la position seule).
 * `surSauvegarde()` : une sauvegarde a réussi (l'état git a pu changer).
 * `surCourant(chemin | null)` : le fichier de l'onglet actif (`null` sans onglet ou sur un diff).
 * `claude` : faux, les onglets Claude gardés ne sont ni affichés ni branchés, mais restent dans la liste enregistrée, à leur place.
 * `agents` : faux, les onglets Agent gardés ne sont ni affichés ni branchés, mais restent dans la liste enregistrée, à leur place.
 * `lsp` : les serveurs de langage de la page (`lsp.js`, REQ-225) : un onglet de code s'y relie à l'ouverture, s'en libère à la fermeture ; sans `lsp`, aucune aide.
 * `surGroupes(arbre, courant)` : l'arbre des groupes (feuilles `{ id, ongletsFichiers, questionOnglet, fil, code }`) ou le groupe courant a changé (REQ-079).
 * `surLien(lien | null)` : le lien survolé de l'éditeur actif du groupe courant ({ geste, suite }), ou `null` quand il n'y en a plus (REQ-101).
 * `chemin` : le chemin du projet, dit par l'info-bulle des onglets Claude.
 * Un onglet Claude (REQ-068) est dans la même liste que les fichiers : `{ claude: true, id, numero, instance }`, sa clé `chemin` ne désigne aucun fichier.
 * Un onglet opencode (REQ-072) l'est aussi : `{ opencode: true, id, numero }` (session) ou `{ opencode: true, id, agent, titre }` (sous-agent).
 * Un onglet Agent (REQ-078) l'est aussi : `{ conversationAgent: true, numero, conversation }` (`conversation` : `null` tant que rien n'est écrit).
 * Un onglet de workflow (REQ-191) l'est aussi : `{ workflow: true, fichier, nom, publie }`, sa clé `chemin` (`.yaide/workflows/<fichier>.json`) ne désigne aucun fichier lu par la route des fichiers.
 * Le champ `agent` d'un onglet désigne un sous-agent opencode : l'onglet Agent a son propre drapeau.
 * Chaque onglet a un `groupe` ; `barre`, `fil`, `code` et `question` sont ceux du premier groupe, `groupes()` rend l'arbre de tous.
 * Rend `{ definirStatuts(statuts), barre, fil, code, groupes(), questions(), deplacer(id, groupe, zone), lecture(oui), definirEtat(etat), ouvrir(…), ouvrirClaude({ id, session, environnement }), ouvrirAgent({ equipe, message }), relireReglagesAgents(), ouvrirOpencode({ sessionId, titre, environnement }), ouvrirWorkflow(fichier), workflowModifie(fichier), empreinteWorkflow(fichier), relireWorkflow(fichier), etatWorkflow(fichier, publie), workflowSupprime(fichier), renomme(…), supprime(…), restaurer(), detruire() }`.
 */
export function vueEditeur({ chemin: cheminProjet = "", dire, ouvrirRapide = () => {}, surAttente = () => {}, surActif = () => {}, surCourant = () => {}, surSauvegarde = () => {}, surCtrlS = () => {}, surGroupes = () => {}, surLien = () => {}, claude = true, agents = true, lsp = null, surReferences = () => {} }) {
  const liste = []; // { chemin, groupe, zone, disque (texte de base), version (de base), apercu, hybride, modifie, question, supprime, avis }
  let actif = null; // l'onglet actif du groupe courant
  let diff = null; // { chemin, el, groupe } : l'onglet de diff, au plus un, jamais gardé
  let avantDiff = null; // onglet actif quand le diff s'est ouvert
  let cmp = null; // { comparaison: true, el, groupe, rang, commit } : l'onglet « Comparer avec … », au plus un, jamais gardé
  let avantCmp = null; // onglet actif quand il s'est ouvert
  let pret = false;
  let dernierGeste = 0; // numéro du dernier geste de l'utilisateur : le dernier l'emporte sur une lecture plus ancienne
  let lectures = 1; // la restauration compte comme une lecture en cours
  let detruit = false;
  let minuteur = null;
  let minuteurDisque = null;
  let sondageEnCours = false;
  let coupe = false;
  let statuts = new Map(); // chemin -> { lettre, mot } : statuts git (REQ-039)
  const cachees = []; // onglets Claude gardés mais non créés (Claude désactivé) : { garde, apres }, `apres` étant le chemin du fichier qui les précédait
  const attente = new Set(); // onglets dont Ctrl+S attend le retour de la connexion

  let lienDe = null; // l'onglet dont le lien survolé est dit à la barre d'état
  const effacerLien = () => {
    if (!lienDe) return;
    lienDe = null;
    surLien(null);
  };

  const trouver = (chemin) => liste.find((o) => o.chemin === chemin);
  const item = (id) => (id === DIFF ? diff : id === CMP ? cmp : id === null ? undefined : trouver(id));
  const special = (x) => x === diff || x === cmp; // un onglet qui n'est pas dans `liste`
  const zoneDe = (x) => (special(x) ? x.el : x.zone);
  /** Un whiteboard ou un kanban lisible : chaque changement s'écrit tout seul (REQ-295). */
  const ecritSeul = (o) => Boolean((o.whiteboard || o.kanban) && !o.zone.illisible());
  /** Le point de l'onglet : texte différent du disque ; pour un onglet automatique, seulement si l'écriture n'a pas pu se faire. */
  const pasEcrit = (o) => o.modifie && (!ecritSeul(o) || Boolean(o.question || o.refus || attente.has(o)));
  /** Un onglet automatique dont le texte n'est pas encore sur le disque, écriture en cours comprise. */
  const aEcrire = (o) => ecritSeul(o) && (o.modifie || Boolean(o.ecriture));
  /** Le texte `t` diffère du disque, ou de ce qu'une réponse perdue y a peut-être écrit (`o.envoye`). */
  const resteAEcrire = (o, t) => t !== o.disque || (o.envoye !== undefined && !o.ecriture && t !== o.envoye);
  /** Refait la barre si le point affiché (`o.point`) n'est plus le bon. */
  const majPoint = (o) => {
    if (pasEcrit(o) !== Boolean(o.point)) afficher();
  };

  // ---- Groupes (REQ-079) ----

  let arbre = { id: "g1", actif: null };
  let numeroGroupe = 1;
  let courant = "g1";
  let derniereSignature = null;
  let enPression = false; // une pression sur un onglet est en cours
  const groupes = new Map(); // id -> { id, actif, barre, questionOnglet, fil, code, ongl } ; `actif` du groupe courant : voir `actif`

  function creerGroupe(id) {
    const fil = document.createElement("div");
    fil.className = "ya-crumbs";
    fil.hidden = true;
    const code = document.createElement("div");
    code.className = "editeur-code";
    const g = { id, actif: null, barre: document.createElement("div"), questionOnglet: document.createElement("div"), fil, code, ongl: null };
    const dansOnglet = (e) => Boolean(e.target.closest?.(".onglet-cellule"));
    // Presser un onglet ne change pas le groupe courant (le clic le fait) : presser puis Échap ne doit rien changer.
    for (const el of [g.barre, g.questionOnglet, g.fil, g.code]) {
      el.addEventListener(
        "pointerdown",
        (e) => {
          enPression = dansOnglet(e);
          if (!enPression) rendreCourant(g);
        },
        true,
      );
      el.addEventListener("focusin", (e) => !(enPression && dansOnglet(e)) && rendreCourant(g), true);
    }
    groupes.set(id, g);
    return g;
  }
  creerGroupe("g1");
  const premier = groupes.get("g1");
  const barre = premier.barre;
  const fil = premier.fil;
  const code = premier.code;
  const questionOnglet = premier.questionOnglet;
  // Pendant un glissé, aucun rendu de barre : retirer l'onglet source du DOM annulerait le glissé. `afficher()` est refait à la fin.
  let aRefaire = false;
  const depot = depotOnglets({
    groupes: () => [...groupes.values()].map((g) => ({ id: g.id, barre: g.barre, ids: ongletsDe(g).map(idDe) })),
    deplacer: (id, cible, zone, place) => deplacer(id, cible, zone, place),
    apresFin: () => {
      if (!aRefaire) return;
      aRefaire = false;
      afficher();
    },
  });
  const finPression = () => setTimeout(() => (enPression = false), 0);
  const finsPression = ["pointerup", "pointercancel", "dragend"];
  for (const ev of finsPression) document.addEventListener(ev, finPression);

  // Le diff est à gauche des onglets de son groupe ; une fois déplacé, il garde le rang qu'il avait à son arrivée (AC-079-4, AC-079-11).
  const ongletsDe = (g) => {
    let onglets = liste.filter((x) => x.groupe === g.id);
    if (diff?.groupe === g.id) {
      const i = diff.rang === null ? 0 : Math.min(diff.rang, onglets.length);
      onglets = [...onglets.slice(0, i), diff, ...onglets.slice(i)];
    }
    // L'onglet de comparaison s'ouvre comme un fichier, à droite des autres.
    if (cmp?.groupe === g.id) {
      const i = cmp.rang === null ? onglets.length : Math.min(cmp.rang, onglets.length);
      onglets = [...onglets.slice(0, i), cmp, ...onglets.slice(i)];
    }
    return onglets;
  };
  const idDe = (x) => (x === diff ? DIFF : x === cmp ? CMP : x.chemin);
  const actifDe = (g) => (g.id === courant ? actif : g.actif);
  const poserActif = (g, id) => {
    g.actif = id;
    if (g.id === courant) actif = id;
  };
  /** Le groupe `id` devient courant : chacun garde son onglet actif. */
  function passerA(id) {
    if (id === courant) return;
    effacerLien();
    groupes.get(courant).actif = actif;
    courant = id;
    actif = groupes.get(id).actif;
  }
  /** Rend `id` actif, et son groupe courant. */
  function activer(id) {
    const o = item(id);
    if (o) passerA(o.groupe);
    actif = id;
  }
  /** Clic ou focus dans un groupe : il devient courant. Jamais `afficher()` : refaire la barre annulerait le clic. */
  function rendreCourant(g) {
    if (g.id === courant) return;
    passerA(g.id);
    for (const x of groupes.values()) x.ongl?.definirCourant(x.id === courant);
    publier(item(actif) ?? null);
    publierGroupes();
  }

  /** Arbre des groupes avec les éléments de chacun, pour le cadre. */
  function arbreComplet(n = arbre) {
    if (n.sens !== undefined) {
      const id = feuilles(n.a).at(-1).id;
      // Le partage change sans refaire la page : l'arbre garde la dernière valeur, l'écriture attend la fin du mouvement.
      const surPartage = (part, final) => {
        arbre = poserPart(arbre, id, part);
        if (final && pret) ecrireGarde();
      };
      return { sens: n.sens, ...(n.part === undefined ? {} : { part: n.part }), surPartage, a: arbreComplet(n.a), b: arbreComplet(n.b) };
    }
    const g = groupes.get(n.id);
    return { id: g.id, ongletsFichiers: g.barre, questionOnglet: g.questionOnglet, fil: g.fil, code: g.code };
  }
  const structure = (n) => (n.sens === undefined ? n.id : `${n.sens}(${structure(n.a)},${structure(n.b)})`);

  /** Déplacer un groupe dans la page remet à zéro le défilement de ce qu'il contient : on le relève puis on le repose. */
  function relever() {
    const r = [];
    for (const g of groupes.values()) {
      for (const racine of [g.barre, g.questionOnglet, g.fil, g.code]) {
        for (const e of [racine, ...racine.querySelectorAll("*")]) if (e.scrollTop > 0 || e.scrollLeft > 0) r.push([e, e.scrollTop, e.scrollLeft]);
      }
    }
    return r;
  }
  const poser = (r) => {
    for (const [e, haut, gauche] of r) {
      e.scrollTop = haut;
      e.scrollLeft = gauche;
    }
  };

  function publierGroupes() {
    const signature = `${structure(arbre)}|${courant}`;
    if (signature === derniereSignature) return;
    const memoire = derniereSignature === null || derniereSignature.split("|")[0] === structure(arbre) ? null : relever();
    derniereSignature = signature;
    // Refaire la structure déplace des groupes dans la page : le focus d'un groupe qui reste est rendu.
    const focus = document.activeElement;
    surGroupes(arbreComplet(), courant);
    if (focus && focus !== document.body && focus.isConnected && document.activeElement !== focus) focus.focus();
    if (memoire) poser(memoire);
  }

  /** Le groupe frère d'une feuille dans l'arbre : sa feuille la plus proche. */
  const frere = (n, id) => {
    if (n.sens === undefined) return null;
    if (n.a.sens === undefined && n.a.id === id) return feuilles(n.b)[0].id;
    if (n.b.sens === undefined && n.b.id === id) return feuilles(n.a).at(-1).id;
    return frere(n.a, id) ?? frere(n.b, id);
  };

  /** Le groupe vide disparaît, sauf le dernier ; son voisin de découpe devient courant s'il l'était. Rend vrai si le groupe est parti. */
  function retirerSiVide(g) {
    if (groupes.size < 2 || ongletsDe(g).length > 0) return false;
    const voisin = frere(arbre, g.id);
    arbre = retirerGroupe(arbre, g.id);
    const etaitCourant = courant === g.id;
    groupes.delete(g.id);
    if (etaitCourant) {
      courant = voisin;
      actif = groupes.get(voisin).actif;
    }
    return true;
  }

  /** Le focus va dans le contenu de l'onglet actif du groupe courant, ou sur « Ouvrir un fichier ». */
  function focusActif() {
    if (actif === null) return groupes.get(courant).code.querySelector("button")?.focus();
    (special(item(actif)) ? item(actif).el : trouver(actif).zone).vue?.focus();
  }

  /** Nom d'un onglet Agent d'après les agents de sa conversation (REQ-078) : `{ libelle, icone }` ou `{ libelle, avatar }` (celui du premier agent). */
  const nomAgent = (x) => (x.equipe ? { libelle: x.equipe.map((a) => a.nom).join(", "), avatar: { avatar: x.equipe[0].avatar, nom: x.equipe[0].nom, couleur: x.equipe[0].couleur } } : { libelle: "Agent", icone: "bot" });
  /** Le numéro 1 d'un onglet Agent n'est pas affiché (REQ-078) : « Agent », puis « Agent 2 ». */
  const numeroAgent = (x) => (x.numero === 1 ? undefined : x.numero);
  const nomComplet = (n) => (n.numero === undefined ? n.libelle : `${n.libelle} ${n.numero}`);

  /** Nom d'origine de l'onglet de diff. */
  const nomDiffOrigine = () => `${nomDe(diff.chemin)} (diff)`;

  /** Nom d'un onglet Agent : celui que l'utilisateur lui a donné (REQ-208), sinon ses agents suivis de son numéro. */
  const nomOngletAgent = (x) => x.nomDonne ?? nomComplet({ ...nomAgent(x), numero: numeroAgent(x) });

  /** `Map` onglet -> `{ libelle, detail }` : le nom donné par l'utilisateur (REQ-208), sans dossier ni numéro, sinon le nom d'origine. */
  function nomsOnglets() {
    return new Map([...nomsOrigine()].map(([x, n]) => [x, x.nomDonne === undefined ? n : { ...n, libelle: x.nomDonne, detail: undefined, numero: undefined }]));
  }

  /** `Map` onglet -> `{ libelle, detail }` : « Claude <n> », ou le nom du fichier (avec son dossier si un autre porte le même nom). */
  function nomsOrigine() {
    const fichiers = liste.filter(estFichier);
    const noms = libelles(fichiers.map((x) => x.chemin));
    const autre = (x) => (x.workflow ? { libelle: x.nom } : x.claude ? { libelle: `Claude ${x.numero}` } : x.conversationAgent ? { ...nomAgent(x), numero: numeroAgent(x) } : { libelle: x.agent ?? `opencode ${x.numero}` });
    return new Map(liste.map((x) => [x, estFichier(x) ? noms[fichiers.indexOf(x)] : autre(x)]));
  }

  function garderListe() {
    if (!pret) return;
    if (minuteur) return; // un minuteur en cours n'est pas réarmé : une frappe continue est écrite en moins d'une seconde
    minuteur = setTimeout(() => {
      minuteur = null;
      ecrireGarde();
    }, 200);
  }

  /** Clé d'un onglet gardé dans la liste : son chemin, ou celle de l'onglet opencode. */
  const cleGarde = (g) => (g.claude ? CLAUDE + g.id : g.opencode ? OPENCODE + g.id : g.conversationAgent ? AGENT + g.numero : g.chemin);

  function garde(o) {
    const g = gardeSansNom(o);
    return o.nomDonne === undefined ? g : { ...g, nomDonne: o.nomDonne };
  }

  function gardeSansNom(o) {
    if (o.claude) return { groupe: o.groupe, claude: true, id: o.id, numero: o.numero, instance: o.instance, ...(o.session === undefined ? {} : { session: o.session }), ...(o.environnement === undefined ? {} : { environnement: o.environnement }) };
    if (o.conversationAgent) return { groupe: o.groupe, conversationAgent: true, numero: o.numero, conversation: o.conversation };
    if (o.opencode) {
      const env = o.environnement === undefined ? {} : { environnement: o.environnement };
      return o.agent === undefined ? { groupe: o.groupe, opencode: true, id: o.id, numero: o.numero, ...(o.titre === undefined ? {} : { titre: o.titre }), ...env } : { groupe: o.groupe, opencode: true, id: o.id, agent: o.agent, titre: o.titre, ...env };
    }
    if (o.image) return { groupe: o.groupe, chemin: o.chemin };
    if (o.workflow) return { groupe: o.groupe, chemin: o.chemin, workflow: o.fichier, texte: o.modifie ? o.zone.contenu() : undefined, base: o.modifie ? o.disque : undefined };
    // Un texte envoyé sans réponse est gardé, même redevenu celui du disque : le disque peut déjà avoir l'envoi.
    const aGarder = o.modifie || o.envoye !== undefined;
    return { groupe: o.groupe, chemin: o.chemin, apercu: o.apercu, hybride: o.hybride, texte: aGarder ? o.zone.contenu() : undefined, base: aGarder ? o.disque : undefined, version: aGarder ? o.version : undefined, envoye: o.envoye, attente: attente.has(o) };
  }

  /** Écrit la garde sans attendre : une écriture lancée quand la page part n'aboutit pas (changements d'un onglet automatique). */
  function garderDeSuite() {
    if (!pret) return;
    clearTimeout(minuteur);
    minuteur = null;
    return ecrireGarde();
  }

  function ecrireGarde() {
    const gardes = liste.map(garde);
    const deja = new Map(); // apres -> nombre d'onglets cachés déjà réinsérés à cet endroit
    for (const { garde, apres } of cachees) {
      const i = apres === null ? -1 : gardes.findIndex((g) => cleGarde(g) === apres);
      const n = deja.get(apres) ?? 0;
      deja.set(apres, n + 1);
      gardes.splice((apres !== null && i < 0 ? gardes.length : i + 1) + n, 0, garde);
    }
    // Le diff et la comparaison ne sont jamais gardés : leur groupe garde son premier onglet à la place.
    const gardable = (g) => (actifDe(g) === DIFF || actifDe(g) === CMP ? (liste.find((x) => x.groupe === g.id)?.chemin ?? null) : actifDe(g));
    const avecActifs = (n) => (n.sens === undefined ? { id: n.id, actif: gardable(groupes.get(n.id)) } : { sens: n.sens, ...(n.part === undefined ? {} : { part: n.part }), a: avecActifs(n.a), b: avecActifs(n.b) });
    return garder(gardes, gardable(groupes.get(courant)), { arbre: avecActifs(arbre), courant });
  }

  function direAttente() {
    surAttente(texteAttente([...attente].map((o) => nomDe(o.chemin))));
  }

  // ---- Affichage ----

  // Fil d'Ariane (texte sans action) du groupe de `o`, ou rien.
  function remplirFil(g, o) {
    if (!o || !estFichier(o)) {
      g.fil.hidden = true;
      g.fil.replaceChildren();
      return;
    }
    const segments = o.chemin.split("/").filter((nom, i, tous) => nom !== ".." || tous.slice(0, i).some((x) => x !== "..")); // un fichier d'un autre worktree : sans les « .. » de tête
    g.fil.replaceChildren(
      ...segments.flatMap((nom, i) => {
        const e = document.createElement("span");
        e.className = i === segments.length - 1 ? "ya-crumbs-nom" : "ya-crumbs-segment";
        e.textContent = nom;
        return i === 0 ? [e] : [icone("chevron", 12), e];
      }),
    );
    g.fil.hidden = false;
  }

  // Fil d'Ariane et barre d'état : le fichier actif du groupe courant, ou rien.
  function publier(o) {
    remplirFil(groupes.get(o?.groupe ?? courant), o);
    if (!o) {
      surCourant(null);
      return surActif(null);
    }
    if (o === cmp) {
      surCourant(null);
      const etat = cmp.el.vue.state;
      const tete = etat?.selection.main.head;
      const l = etat?.doc.lineAt(tete);
      return surActif({ position: etat && `Ln ${l.number}, Col ${tete - l.from + 1}`, langage: cmp.el.nomLangage() });
    }
    if (!estFichier(o)) {
      surCourant(null);
      return surActif({});
    }
    const grille = o !== diff && o.zone?.grilleAffichee?.();
    const etat = o.image || o.whiteboard || o.kanban || o.classeur || grille ? undefined : (o === diff ? diff.el : o.zone).vue?.state;
    let position;
    if (etat) {
      const tete = etat.selection.main.head;
      const l = etat.doc.lineAt(tete);
      position = `Ln ${l.number}, Col ${tete - l.from + 1}`;
    }
    surCourant(o === diff ? null : o.chemin);
    surActif({ position, langage: o === diff || o.image || o.whiteboard || o.kanban || o.classeur || grille ? undefined : nomLangage(nomDe(o.chemin)) });
  }

  // Seuls M, A et U colorent un onglet.
  const statutOnglet = (chemin) => {
    const l = statuts.get(chemin)?.lettre;
    return l === "M" || l === "A" || l === "U" ? l : undefined;
  };

  // Accord de confiance (REQ-290) : une seule question dans la page, dans le groupe `groupeQuestion` (`groupeVisible` : celui qui la montre à ce rendu).
  let groupeQuestion = null;
  let groupeVisible = null;
  let questionConf = null;
  const ongletActifDe = (g) => item(g.id === courant ? actif : g.actif);
  const aUnServeur = (o) => Boolean(o && !special(o) && o.lsp);
  const questionDeConfiance = () =>
    (questionConf ??= questionConfiance({
      projet: cheminProjet,
      surAccepter: () => lsp.accorderConfiance(),
      surRefuser: () => lsp.refuserConfiance(),
      apres: () => {
        const g = groupes.get(groupeQuestion);
        const o = g && ongletActifDe(g);
        if (o) zoneDe(o).vue?.focus();
      },
    })).element;
  const desabonnerConfiance = lsp?.abonnerConfiance?.(() => afficher());

  /** Rend la barre, la question et les boutons d'un groupe. Rend son onglet actif (`null` : état vide). */
  function rendreGroupe(g) {
    const estCourant = g.id === courant;
    const avaitLeFocus = g.barre.contains(document.activeElement);
    const commandeFocus = avaitLeFocus && document.activeElement.closest(".onglets-droite") ? document.activeElement.getAttribute("aria-label") : null; // le focus reste sur le bouton quand la barre est refaite (REQ-242, REQ-295)
    const o = item(estCourant ? actif : g.actif) ?? null;
    g.ongl = null;
    if (!o && lectures > 0) {
      g.barre.replaceChildren();
      g.questionOnglet.replaceChildren();
      g.code.replaceChildren(indication({ texte: "Chargement…", variante: "chargement" }));
      return null;
    }
    if (!o) {
      const b = bouton({ libelle: "Ouvrir un fichier" });
      b.addEventListener("click", ouvrirRapide);
      g.barre.replaceChildren();
      g.questionOnglet.replaceChildren();
      g.code.replaceChildren(indication({ texte: "Aucun fichier ouvert.", action: b }));
      return null;
    }
    const noms = nomsOnglets();
    const idActif = estCourant ? actif : g.actif;
    let actionsDroite = [];
    let hy = null;
    let ap = null;
    if (o !== diff && estTexte(o) && avecHybride(o.chemin)) {
      hy = bouton({ icone: "type", variante: "discret", nomAccessible: "Mode hybride", presse: o.hybride });
      hy.addEventListener("click", () => {
        o.hybride = !o.hybride;
        o.zone.definirHybride(o.hybride);
        hy.setAttribute("aria-pressed", String(o.hybride));
        if (estHtml(o.chemin) && o.hybride && o.apercu) {
          o.apercu = false;
          ap.setAttribute("aria-pressed", "false");
        }
        garderListe();
      });
      actionsDroite.push(hy.enveloppe);
    }
    if (o !== diff && estTexte(o) && avecApercu(o.chemin)) {
      ap = bouton({ icone: "eye", variante: "discret", nomAccessible: "Aperçu", presse: o.apercu });
      ap.addEventListener("click", () => {
        o.apercu = !o.apercu;
        o.zone.definirApercu(o.apercu);
        ap.setAttribute("aria-pressed", String(o.apercu));
        if (estHtml(o.chemin) && o.apercu && o.hybride) {
          o.hybride = false;
          hy.setAttribute("aria-pressed", "false");
        }
        garderListe();
      });
      actionsDroite.push(ap.enveloppe);
    }
    // « Thème clair du tableur » (REQ-158) : 8 px après « Mode hybride », caché tant que la grille n'est pas affichée.
    o.themeCsv = null;
    if (o !== diff && o.alerteCsv) {
      const th = bouton({ icone: "sun", variante: "discret", nomAccessible: "Thème clair du tableur", presse: themeClairTableur() });
      th.enveloppe.classList.add("ya-tableur-theme");
      th.addEventListener("click", () => changerThemeTableur(themeClairTableur() ? "dark" : "light"));
      th.enveloppe.hidden = !o.zone.grilleAffichee();
      o.themeCsv = th;
      actionsDroite.push(th.enveloppe);
    }
    if (o !== diff && o.whiteboard && !o.zone.illisible()) actionsDroite = barreWhiteboard(o);
    if (o !== diff && o.workflow && !o.zone.illisible()) actionsDroite = barreWorkflow(o);
    if (o !== diff && o.kanban && !o.zone.illisible()) actionsDroite = [barreKanban(o)];
    // « Thème clair de Claude » (REQ-248) : seul à droite d'un onglet Claude actif, arrêté compris ; un bouton par groupe.
    g.themeClaude = null;
    if (o !== diff && o.claude) {
      const th = bouton({ icone: "sun", variante: "discret", nomAccessible: "Thème clair de Claude", presse: themeClairClaude(), caleeInfoBulle: "droite" });
      th.addEventListener("click", () => changerThemeClaude(themeClairClaude() ? "dark" : "light"));
      g.themeClaude = th;
      actionsDroite = [th.enveloppe];
    }
    const ongl = onglets({
      onglets: ongletsDe(g).map((x) => x === diff ? { id: DIFF, libelle: diff.nomDonne ?? nomDiffOrigine(), titre: diff.chemin, fermable: true } : x === cmp ? { id: CMP, libelle: cmp.nomDonne ?? nomOnglet(cmp.el.commit()), icone: "git-compare", titre: infoBulleOnglet(cmp.el.commit()), modifie: cmp.modifie, fermable: true } : x.workflow ? { id: x.chemin, libelle: noms.get(x).libelle, icone: "waypoints", titre: `Workflow ${x.chemin}`, modifie: x.modifie, fermable: true } : x.claude ? { id: x.chemin, libelle: noms.get(x).libelle, icone: "asterisk", titre: `Claude Code dans ${cheminProjet}`, fermable: true } : x.conversationAgent ? { id: x.chemin, ...noms.get(x), titre: `Agent dans ${cheminProjet}`, question: x.marque, fermable: true } : x.opencode ? ongletOpencode(x, noms.get(x).libelle) : ({
        id: x.chemin,
        libelle: noms.get(x).libelle,
        detail: noms.get(x).detail,
        titre: x.chemin,
        modifie: (x.point = pasEcrit(x)),
        statut: statutOnglet(x.chemin),
        question: Boolean(x.question),
        fermable: true,
      })),
      actif: idActif,
      actionsDroite,
      surChoix: choisir,
      surFermer: fermer,
      surMenu: ouvrirMenu,
      surGlisser: (id, ev) => depot.debuter(id, ev, item(id)?.groupe),
      nomBarre: groupes.size > 1 ? `Fichiers ouverts, groupe ${feuilles(arbre).findIndex((f) => f.id === g.id) + 1}` : "Fichiers ouverts",
      courant: estCourant,
    });
    g.ongl = ongl;
    g.barre.replaceChildren(ongl);
    ongl.choisir(idActif);
    const gardee = commandeFocus ? [...ongl.querySelectorAll(".onglets-droite button")].find((b) => b.getAttribute("aria-label") === commandeFocus) : null;
    if (gardee) gardee.focus();
    else if (avaitLeFocus) ongl.querySelector("[role=tab][aria-selected=true]")?.focus();
    const enfants = [o.alerteCsv, o.elements, o.avis, o.erreurWf, g.id === groupeVisible && questionDeConfiance()].filter(Boolean);
    const presents = [...g.questionOnglet.childNodes];
    if (enfants.length !== presents.length || enfants.some((e, i) => e !== presents[i])) g.questionOnglet.replaceChildren(...enfants);
    return o;
  }

  function afficher() {
    if (detruit) return;
    if (lienDe && (lienDe.chemin !== actif || lienDe.groupe !== courant || !liste.includes(lienDe))) effacerLien();
    if (depot.enCours()) {
      aRefaire = true;
      return;
    }
    groupeVisible = lsp?.confiance?.() === "posee" ? groupeConfiance(feuilles(arbre).map((f) => ({ id: f.id, convient: aUnServeur(ongletActifDe(groupes.get(f.id))) })), courant, groupeQuestion) : null;
    if (groupeVisible) groupeQuestion = groupeVisible;
    const rendus = new Map([...groupes.values()].map((g) => [g, rendreGroupe(g)]));
    // D'abord chaque vue dans le contenu de son groupe, puis ce qui ne lui appartient plus en sort.
    for (const g of groupes.values()) {
      for (const x of ongletsDe(g)) {
        const z = zoneDe(x);
        if (z.parentNode !== g.code) g.code.append(z);
        z.hidden = x !== rendus.get(g);
        if (z.hidden) z.masquer?.();
      }
    }
    for (const g of groupes.values()) {
      const o = rendus.get(g);
      if (o?.claude) o.vue.ajuster();
      const zones = ongletsDe(g).map(zoneDe);
      if (o) for (const enfant of [...g.code.children]) if (!zones.includes(enfant)) enfant.remove();
      if (o && lectures > 0) g.code.prepend(indication({ texte: "Chargement…", variante: "chargement" }));
      if (g.id !== courant) remplirFil(g, o);
    }
    for (const o of rendus.values()) if (o?.whiteboard) o.zone.initialiserVue();
    publier(rendus.get(groupes.get(courant)));
    publierGroupes();
  }

  /** Entrée de la barre d'un onglet opencode : icône, `title` et nom accessible (le sous-agent dit son titre). */
  function ongletOpencode(x, libelle) {
    const sous = x.agent === undefined ? {} : { nomAccessible: `${libelle}, sous-agent : ${x.titre}` };
    const titre = x.agent === undefined ? x.titre ?? `opencode dans ${cheminProjet}` : x.titre;
    return { id: x.chemin, libelle, icone: "code-xml", titre, question: x.marque, fermable: true, ...sous };
  }

  // Choix d'un onglet : la barre est refaite après le rappel, qui peut encore donner le focus à l'ancien onglet.
  function choisir(chemin) {
    dernierGeste++;
    enPression = false;
    const cible = item(chemin);
    if (cible) passerA(cible.groupe);
    actif = chemin;
    for (const c of trouver(chemin)?.dessins?.keys() ?? []) lireDessin(trouver(chemin), c); // retour sur le document : les whiteboards sont relus
    for (const o of liste) if (o.groupe === groupes.get(courant).id) o.zone.hidden = o.chemin !== chemin;
    (special(item(chemin)) ? item(chemin).el : trouver(chemin)?.zone)?.vue?.focus();
    queueMicrotask(afficher);
    garderListe();
  }

  // ---- Ouvrir, renommer, supprimer ----

  // Images `![[nom]]` (REQ-175) : liste des fichiers du projet et jeton de l'aperçu, gardés en mémoire ; relus au plus toutes les 5 s.
  let fichiersProjet = null;
  let jetonImages = null;
  let listeLueA = 0;
  let listeEnCours = false;
  function chargerImages() {
    if (listeEnCours || Date.now() - listeLueA < 5000) return;
    listeEnCours = true;
    Promise.all([listerChemins(), jetonApercu()])
      .then(([r, jeton]) => {
        const change = jeton !== jetonImages || (r.chemins && JSON.stringify(r.chemins) !== JSON.stringify(fichiersProjet));
        if (r.chemins) fichiersProjet = r.chemins;
        jetonImages = jeton;
        if (change) for (const o of liste) o.zone?.majImages?.();
      })
      .catch(() => {})
      .finally(() => {
        listeLueA = Date.now();
        listeEnCours = false;
      });
  }
  // Whiteboard `![[plan.jdiag]]` ou kanban `![[suivi.jkbn]]` (REQ-179, REQ-261) : le fichier enregistré est lu par la route de l'aperçu ; `o.dessins` garde chemin → adresse `data:` du dessin (`null` : ne se lit pas ou sans objet). La balise reste en texte jusqu'à la lecture.
  // Un classeur `![[calc.xlsx:Stats]]` (REQ-266) : clé `chemin` + `\0` + suite de la balise, lu par la route des classeurs.
  function lireDessin(o, cle) {
    if (!jetonImages || o.lectures?.has(cle)) return;
    (o.lectures ??= new Set()).add(cle);
    const [chemin, suite = ""] = cle.split("\0");
    (estClasseurMd(chemin) ? Promise.resolve(null) : fetch(adresseApercu(jetonImages, chemin), { credentials: "same-origin" }))
      .then(async (r) => {
        let d = null;
        if (!r) d = await dessinerClasseurFichier(chemin, suite);
        else if (r.ok) {
          try {
            d = dessinerFichier(chemin, await r.text());
          } catch {
            d = null;
          }
        }
        const adresse = d ? adresseDiagramme(d.svg) : null;
        o.dessins ??= new Map();
        if (o.dessins.has(cle) && o.dessins.get(cle) === adresse) return;
        if (adresse && o.dessins.get(cle)) await precharger(o, adresse); // un dessin déjà affiché est remplacé d'un coup, par le nouveau chargé à part (REQ-281)
        const ancienne = o.dessins.get(cle);
        o.dessins.set(cle, adresse);
        o.zone?.majImages?.();
        if (ancienne) o.zone?.imagesChargees?.delete(ancienne); // l'ancien dessin n'est plus montré
      })
      .catch(() => {}) // coupure : le dessin déjà connu reste, la lecture reprend au prochain retour sur l'onglet
      .finally(() => o.lectures.delete(cle));
  }
  // Image chargée à part, posée dans la table de l'onglet : l'aperçu la montre dès qu'il la voit, l'ancienne reste jusque-là (REQ-281). Faux si elle ne se charge pas.
  function precharger(o, src) {
    const chargees = o.zone?.imagesChargees;
    if (!chargees || chargees.has(src)) return Promise.resolve(true);
    return new Promise((fin) =>
      chargerImage(
        src,
        (neuve) => {
          chargees.set(src, neuve);
          fin(true);
        },
        () => fin(false),
      ),
    );
  }
  // Fichiers cités par les documents markdown ouverts (REQ-281) : version vue au dernier passage.
  let versionsCitees = new Map();
  const absentsCites = new Set(); // cités puis supprimés : surveillés jusqu'à leur retour
  const dansDocument = (o, chemin) => o.zone?.majImages && estMarkdown(o.chemin) && o.zone.contenu && fichiersCites(o.zone.contenu(), o.chemin, fichiersProjet).has(chemin);
  function relireReference(chemin, version) {
    if (!jetonImages) return;
    for (const o of liste) {
      if (estDessin(chemin)) {
        for (const cle of o.dessins?.keys() ?? []) if (cle.split("\0")[0] === chemin) lireDessin(o, cle);
      } else if (dansDocument(o, chemin)) {
        const src = adresseApercu(jetonImages, chemin) + "?v=" + encodeURIComponent(version);
        precharger(o, src).then((ok) => {
          if (!ok) return;
          const ancienne = o.adresses?.get(chemin) ?? adresseApercu(jetonImages, chemin);
          (o.adresses ??= new Map()).set(chemin, src);
          o.zone?.majImages?.();
          o.zone?.imagesChargees?.delete(ancienne);
        });
      }
    }
  }
  // Fichier supprimé : le dessin gardé s'oublie, la liste des fichiers est relue tout de suite et la balise revient en texte.
  function oublierReference(chemin) {
    for (const o of liste) {
      for (const cle of [...(o.dessins?.keys() ?? [])]) if (cle.split("\0")[0] === chemin) o.dessins.delete(cle);
      o.adresses?.delete(chemin);
      if (jetonImages) o.zone?.imagesChargees?.delete(adresseApercu(jetonImages, chemin));
    }
    absentsCites.add(chemin);
    listeLueA = 0;
    chargerImages();
  }
  const adresseImage = (o) => (nom) => {
    chargerImages();
    const chemin = jetonImages ? resoudreImage(nom, o.chemin, fichiersProjet) : null;
    if (!chemin) return null;
    if (!estDessin(chemin)) return o.adresses?.get(chemin) ?? adresseApercu(jetonImages, chemin);
    const cle = estClasseurMd(chemin) ? `${chemin}\0${separerNom(nom).suite}` : chemin;
    if (!o.dessins?.has(cle)) lireDessin(o, cle);
    return o.dessins?.get(cle) ?? null;
  };

  function creer({ chemin, contenu, version, texte, elements = false, apercu = false, hybride = false }) {
    const o = { chemin, groupe: courant, disque: contenu, version, apercu, hybride, modifie: false };
    const surChangement = (t) => {
      const modifie = resteAEcrire(o, t);
      const bascule = modifie !== o.modifie;
      o.modifie = modifie;
      if (ecritSeul(o)) {
        majPoint(o);
        changer(o);
        garderDeSuite();
        return;
      }
      garderListe();
      if (bascule) afficher();
    };
    if (/\.csv$/i.test(chemin)) {
      // Message « Tableur indisponible » (REQ-157) : présent vide dès l'ouverture, son texte n'est posé que s'il change.
      o.alerteCsv = message({ texte: "-", variante: "alerte" });
      o.alerteCsv.classList.add("ya-alerte-tableur");
      o.alerteTexte = o.alerteCsv.querySelector(".message-texte");
      o.alerteTexte.textContent = "";
    }
    // « Créer un graphique… » (REQ-273) : le dialogue vient de cet onglet, l'image s'ouvre dans son groupe.
    const surGraphique = ({ feuille = null, plage, cellules, retourFocus }) =>
      ouvrirCreation({
        source: { chemin: o.chemin, feuille },
        plage,
        cellules,
        retourFocus,
        modifies: liste.filter((x) => x.modifie).map((x) => x.chemin),
        ouvrir: (image) => ouvrirReference(o, { chemin: image, ecrit: image }, null),
      });
    o.zone = estClasseur(chemin) ? zoneClasseurOnglet(o, texte ?? contenu, elements, surChangement, surGraphique) : estKanban(chemin) ? zoneKanban(o, texte ?? contenu, surChangement) : estWhiteboard(chemin) ? zoneWhiteboard(o, texte ?? contenu, surChangement) : zoneCode({
      contenu: texte ?? contenu,
      langage: langagePourFichier(nomDe(chemin)) ?? undefined,
      nom: nomDe(chemin),
      recherche: { nom: nomDe(chemin) },
      document: chemin,
      apercu,
      hybride,
      images: adresseImage(o),
      surLien: ({ adresse, element }) => {
        const lien = lienDeDocument(adresse, o.chemin, cheminProjet);
        if (lien?.sorte === "fichier") ouvrirReference(o, lien, element);
      },
      surSurvolLien(lien) {
        if (lien && (actif !== o.chemin || o.groupe !== courant)) return;
        lienDe = lien ? o : null;
        surLien(lien);
      },
      async adresseApercu() {
        const jeton = await jetonApercu();
        return jeton ? adresseApercu(jeton, o.chemin) : null;
      },
      surPosition() {
        if (trouver(actif) === o) publier(o);
      },
      surGraphique,
      surTableur({ grille, alerte }) {
        if (o.alerteTexte.textContent !== (alerte ?? "")) o.alerteTexte.textContent = alerte ?? "";
        if (o.zone && trouver(actif) === o) publier(o);
        if (o.themeCsv) o.themeCsv.enveloppe.hidden = !grille;
      },
      surChangement,
      surReferences: () => referencesCode(o),
      surRenommer: () => renommerCode(o),
      surActions: () => actionsCode(o),
      surOrganiser: () => organiserCode(o),
      surFormater: () => trouver(actif) === o && peutFormaterDocument() && (formater(), true),
      surFormaterSelection: () => trouver(actif) === o && ongletFormatable(true) === o && (formaterSelection(), true),
    });
    if (lsp && o.zone.definirLsp) o.lsp = lsp.ouvrir({ chemin, zone: o.zone });
    if (lsp && o.zone.vue) brancherMenuCode(o);
    if (estHtml(chemin)) {
      // Page seule : l'éditeur est caché, le focus va sur l'onglet actif (AC-058-11). Ce remplacement de `vue.focus` détourne aussi les appels internes de CodeMirror, sans effet tant que l'éditeur est caché.
      const focusEditeur = o.zone.vue.focus.bind(o.zone.vue);
      o.zone.vue.focus = () => (o.apercu ? o.groupe && groupes.get(o.groupe)?.ongl?.querySelector("[role=tab][aria-selected=true]")?.focus() : focusEditeur());
    }
    o.modifie = o.zone.contenu() !== contenu;
    liste.push(o);
    return o;
  }

  /** La zone d'un onglet de classeur (REQ-262) : C-021 à la place de la zone de code, avec le même texte courant (les octets en base64). */
  function zoneClasseurOnglet(o, texteInitial, elements, surTexte, surGraphique) {
    o.classeur = true;
    majElements(o, elements);
    return zoneClasseur({ nom: nomDe(o.chemin), texte: texteInitial, surTexte, surGraphique });
  }

  /** Le message des éléments non affichés (REQ-262) : posé avec les messages de l'onglet, retiré quand il n'a plus lieu d'être. */
  function majElements(o, oui) {
    if (oui && !o.elements) o.elements = messageElements();
    else if (!oui && o.elements) o.elements = null;
  }

  /**
   * La zone d'un onglet de whiteboard (REQ-128) : C-018 à la place de la zone de code, avec le même texte courant, `contenu()` et `remplacer(texte)`.
   * Un texte vide est un whiteboard vide : Ctrl+S écrit alors le format complet (`pourEcriture`, `acquitter`).
   */
  function zoneWhiteboard(o, texteInitial, surTexte) {
    o.whiteboard = true;
    o.zoom = 1;
    let courantTexte = texteInitial;
    let vueFaite = false;
    const t = tableau({
      nom: nomDe(o.chemin),
      document: lireJdiag(texteInitial),
      theme: themeWhiteboard() ?? undefined,
      surChangement(doc) {
        courantTexte = ecrireJdiag(doc);
        surTexte(courantTexte);
        majRoutage(o);
      },
      surVue(v) {
        o.zoom = v.zoom;
        majBarreWhiteboard(o);
      },
      surChoix(oui) {
        o.choix = oui;
        majRoutage(o);
      },
      surAttente(oui) {
        o.calcul = oui;
        majRoutage(o);
      },
    });
    const z = t.element;
    const illisible = () => lireJdiag(courantTexte) === null;
    // La vue de l'ouverture : toutes les boîtes, dès que la surface a une taille.
    const initialiserVue = () => {
      if (vueFaite || illisible()) return;
      const r = z.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      vueFaite = true;
      t.toutAfficher();
    };
    // Le thème des whiteboards (REQ-143) : le choix, sinon celui de Yaide ; le bouton de la barre suit.
    const suivreTheme = () => {
      t.definirTheme(themeWhiteboard() ?? undefined);
      o.barreWb?.theme.setAttribute("aria-pressed", String(themeClairWhiteboard()));
    };
    document.addEventListener("yaide-theme", suivreTheme);
    document.addEventListener("yaide-theme-whiteboard", suivreTheme);
    z.detruire = () => {
      document.removeEventListener("yaide-theme", suivreTheme);
      document.removeEventListener("yaide-theme-whiteboard", suivreTheme);
      t.detruire();
    };
    z.definirCoupe = () => {};
    z.rechargerApercu = () => {};
    z.contenu = () => courantTexte;
    z.illisible = illisible;
    z.initialiserVue = initialiserVue;
    z.pourEcriture = () => (courantTexte === "" ? ecrireJdiag(lireJdiag("")) : courantTexte);
    z.acquitter = (texte) => {
      if (courantTexte === "") courantTexte = texte;
    };
    z.remplacer = (texte) => {
      courantTexte = texte;
      const doc = lireJdiag(texte);
      if (doc === null) vueFaite = false;
      t.definirDocument(doc);
      initialiserVue();
      majRoutage(o);
    };
    z.disposer = t.disposer;
    z.definirNom = t.definirNom;
    z.ajouterBoite = t.ajouterBoite;
    z.zoomAvant = t.zoomAvant;
    z.zoomArriere = t.zoomArriere;
    z.toutAfficher = t.toutAfficher;
    // REQ-161 : Ctrl+F cherche dans les boîtes et les liens ; pas de recherche sur un whiteboard illisible.
    Object.defineProperty(z, "recherche", { get: () => (illisible() ? undefined : t.recherche) });
    z.tableurContient = (noeud) => z.contains(noeud);
    z.vue = { focus: () => (z.querySelector("[role=application]") ?? z).focus() };
    return z;
  }

  /**
   * La zone d'un onglet de kanban (REQ-211, REQ-212) : C-020 à la place de la zone de code, avec le même texte courant, `contenu()` et `remplacer(texte)`.
   * Le texte de l'onglet est réécrit à chaque changement du kanban. Le mode (`o.mode`) est propre à l'onglet, jamais écrit.
   * Le tableau est refait (défilement et focus gardés) quand le texte vient du disque, que le nom ou le mode change.
   */
  function zoneKanban(o, texteInitial, surTexte) {
    o.kanban = true;
    let courantTexte = texteInitial;
    let nom = nomDe(o.chemin);
    let section = null;
    const z = document.createElement("div");
    z.className = "ya-kanban-zone";
    const illisible = () => lireJkbn(courantTexte) === null;
    let ouvert = null; // le dialogue d'une carte ouvert : { fermer, id, column, lane }
    const trouverCarte = (id) => section.querySelector(`[data-cle="carte-${CSS.escape(id)}"]`);
    const ajouter = (column, lane) => section.querySelector(`[data-column="${CSS.escape(column)}"][data-lane="${CSS.escape(lane ?? "")}"] > button`);
    // Annuler et rétablir (REQ-296) : un pas par action ; un champ (nom, numérotation) en donne un à sa sortie.
    const historique = historiqueKanban();
    let saisie = null; // le champ en cours de saisie : { cle, texte }, le texte du kanban à l'entrée
    const cleChamp = (e) => (e?.tagName === "INPUT" ? e.dataset.cle : undefined);
    const valeurChamp = (texte, cle) => {
      const d = lireJkbn(texte);
      return cle === "numerotation" ? (d.numbering ?? "") : ([...d.columns, ...d.lanes].find((x) => `nom-${x.id}` === cle)?.name ?? "");
    };
    // Le texte d'avant n'est un pas que si le kanban a changé (comparé tel qu'il s'écrit, numéros compris).
    const noter = (avant, apres) => {
      if (ecrireJkbn(lireJkbn(avant)) !== ecrireJkbn(lireJkbn(apres))) historique.noter(avant);
    };
    function fermerSaisie() {
      if (saisie) noter(saisie.texte, courantTexte);
      saisie = null;
    }
    function ouvrirSaisie(cible) {
      const cle = cleChamp(cible);
      if (!cle || saisie?.cle === cle) return;
      fermerSaisie();
      saisie = { cle, texte: courantTexte };
    }
    // Un changement fait dans l'onglet ; `champ` : frappe d'un champ, notée à sa sortie.
    function ecrire(d, champ = false) {
      const texte = ecrireJkbn(d);
      if (champ) ouvrirSaisie(document.activeElement);
      else {
        fermerSaisie();
        noter(courantTexte, texte);
      }
      courantTexte = texte;
      surTexte(courantTexte);
    }
    function annulerOuRetablir(sens) {
      fermerSaisie();
      const texte = sens < 0 ? historique.annuler(courantTexte) : historique.retablir(courantTexte);
      if (texte === undefined) {
        ouvrirSaisie(document.activeElement);
        section.dire(sens < 0 ? "Rien à annuler." : "Rien à rétablir.");
        return;
      }
      courantTexte = texte;
      surTexte(courantTexte);
      construire();
      section.dire(sens < 0 ? "Modification annulée." : "Modification rétablie.");
    }
    // Ctrl+Z, Ctrl+Y (Cmd sur macOS), sans Alt ni Maj ; dans un champ au texte changé, le navigateur agit.
    z.surHistorique = (e) => {
      if (e.altKey || e.shiftKey || !(estMac() ? e.metaKey : e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if ((k !== "z" && k !== "y") || illisible()) return;
      const cle = cleChamp(e.target);
      if (cle && saisie?.cle === cle && e.target.value !== valeurChamp(saisie.texte, cle)) return;
      e.preventDefault();
      if (!section.glisse()) annulerOuRetablir(k === "z" ? -1 : 1);
    };
    z.addEventListener("keydown", z.surHistorique);
    z.addEventListener("focusin", (e) => ouvrirSaisie(e.target));
    z.addEventListener("focusout", (e) => {
      // La fenêtre qui perd le focus laisse le champ actif : ce n'est pas sa sortie.
      if (saisie && cleChamp(e.target) === saisie.cle && e.target !== document.activeElement) fermerSaisie();
    });
    // Le dialogue d'une carte (REQ-213) : `cible` est l'id d'une carte à modifier, ou la case `{ column, lane }` d'une nouvelle carte.
    function dialogueCarte(cible, caseNom) {
      const doc = lireJkbn(courantTexte);
      const carte = typeof cible === "string" ? doc.cards.find((c) => c.id === cible) : null;
      const { column, lane } = carte ?? cible;
      const appliquer = (d) => {
        ecrire(d);
        ouvert = null;
        construire();
      };
      const courant = () => lireJkbn(courantTexte);
      let creee = null;
      let precedente = null; // la carte d'avant dans la case, au moment de la suppression
      ouvert = {
        id: carte?.id,
        column,
        lane,
        ...ouvrirCarte({
          carte,
          caseNom,
          surValider(valeurs) {
            const d = courant();
            if (carte) return appliquer(changerCarte(d, carte.id, valeurs));
            const apres = ajouterCarte(d, { column, lane, ...valeurs });
            creee = apres.cards.at(-1).id;
            appliquer(apres);
          },
          surSupprimer() {
            const d = courant();
            const ici = d.cards.filter((c) => c.column === column && c.lane === lane);
            precedente = ici[ici.findIndex((c) => c.id === carte.id) - 1]?.id ?? null;
            appliquer(supprimerCarte(d, carte.id));
          },
          focusRetour(action) {
            ouvert = null;
            if (action === "valider") return trouverCarte(creee ?? carte.id);
            if (action === "supprimer") {
              return precedente ? trouverCarte(precedente) : ajouter(column, lane);
            }
            return carte ? trouverCarte(carte.id) : ajouter(column, lane);
          },
        }),
      };
    }
    function construire() {
      const doc = lireJkbn(courantTexte);
      o.mode = doc ? (o.mode ?? (doc.columns.length > 0 ? "utilisation" : "edition")) : undefined;
      const ancienne = section;
      const cle = ancienne?.contains(document.activeElement) ? (document.activeElement.dataset.cle ?? "") : undefined;
      section = kanban({
        nom,
        document: doc,
        mode: o.mode ?? "utilisation",
        surChangement: ecrire,
        surCarte: dialogueCarte,
        surSupprimer: confirmerSuppressionKanban,
      });
      if (!ancienne) return z.append(section);
      const { scrollLeft, scrollTop } = ancienne;
      ancienne.replaceWith(section);
      section.scrollLeft = scrollLeft;
      section.scrollTop = scrollTop;
      if (cle !== undefined) (cle ? (section.querySelector(`[data-cle="${CSS.escape(cle)}"]`) ?? section) : section).focus({ preventScroll: true });
    }
    construire();
    z.detruire = () => {};
    z.definirCoupe = () => {};
    z.rechargerApercu = () => {};
    z.contenu = () => courantTexte;
    z.illisible = illisible;
    z.remplacer = (texte) => {
      courantTexte = texte;
      historique.vider(); // un texte venu du disque (REQ-296)
      saisie = null;
      construire();
      // Un dialogue dont la carte, ou la case, a disparu du disque se ferme sans rien changer.
      const doc = lireJkbn(texte);
      const existe = doc && (ouvert?.id ? doc.cards.some((c) => c.id === ouvert.id) : doc.columns.some((c) => c.id === ouvert?.column) && (!ouvert?.lane || (doc.lanes ?? []).some((l) => l.id === ouvert.lane)));
      if (ouvert && !existe) {
        ouvert.fermer();
        ouvert = null;
        section.focus();
      }
    };
    z.definirNom = (n) => {
      nom = n;
      construire();
    };
    z.definirMode = (mode) => {
      o.mode = mode;
      construire();
    };
    z.vue = { focus: () => section.focus() };
    return z;
  }

  /** Le dialogue de suppression d'une colonne ou d'une swimlane qui a des cartes (REQ-212) : vrai si l'utilisateur confirme. */
  function confirmerSuppressionKanban({ sorte, nom, cartes }) {
    return new Promise((resolve) => {
      questionSuppression({
        titre: `Supprimer la ${sorte} « ${nom || "Sans nom"} » et ${cartes === 1 ? "sa carte" : `ses ${cartes} cartes`} ?`,
        surAnnuler: () => resolve(false),
        surSupprimer: () => resolve(true),
      });
    });
  }

  /** Le bouton « Mode Édition » de l'onglet `o` (C-005 `actionsDroite`, C-001 pressé à icône) : le mode est propre à l'onglet, sans point. */
  function barreKanban(o) {
    const b = bouton({ icone: "settings", variante: "discret", nomAccessible: "Mode Édition", positionInfoBulle: "dessous", presse: o.mode === "edition" });
    b.classList.add("ya-mode-kanban");
    b.addEventListener("keydown", o.zone.surHistorique);
    b.addEventListener("click", () => {
      const mode = o.mode === "edition" ? "utilisation" : "edition";
      o.zone.definirMode(mode);
      b.setAttribute("aria-pressed", String(mode === "edition"));
    });
    return b;
  }

  const themeClairTableur = () => (themeTableur() ?? themeCourant()) === "light";
  // Le thème des tableurs (REQ-158) : un seul choix pour tous les onglets CSV ; les boutons suivent.
  const suivreThemeTableur = () => {
    for (const o of liste) {
      if (o.alerteCsv) o.zone.definirThemeTableur();
      o.themeCsv?.setAttribute("aria-pressed", String(themeClairTableur()));
    }
  };
  document.addEventListener("yaide-theme", suivreThemeTableur);
  document.addEventListener("yaide-theme-tableur", suivreThemeTableur);

  const themeClairClaude = () => (themeClaude() ?? themeCourant()) === "light";
  // Le thème des onglets Claude (REQ-248) : un seul choix pour tous, dans tous les groupes ; les terminaux et les boutons suivent.
  const suivreThemeClaude = () => {
    for (const o of liste) if (o.claude) o.vue.definirTheme(themeClaude() ?? undefined);
    for (const g of groupes.values()) g.themeClaude?.setAttribute("aria-pressed", String(themeClairClaude()));
  };
  document.addEventListener("yaide-theme", suivreThemeClaude);
  document.addEventListener("yaide-theme-claude", suivreThemeClaude);

  const themeClairWhiteboard = () => (themeWhiteboard() ?? themeCourant()) === "light";

  const TEXTE_ZOOM = (zoom) => `${Math.round(zoom * 100)}\u00a0%`;

  const borne = (b, oui) => (oui ? b.setAttribute("aria-disabled", "true") : b.removeAttribute("aria-disabled"));

  /** Le zoom affiché et les bornes des boutons de zoom de l'onglet de whiteboard `o`. */
  function majBarreWhiteboard(o) {
    if (!o.barreWb) return;
    o.barreWb.statut.textContent = TEXTE_ZOOM(o.zoom);
    borne(o.barreWb.avant, o.zoom >= (o.workflow ? ZOOM_MAX : 4) - 1e-9);
    borne(o.barreWb.arriere, o.zoom <= (o.workflow ? ZOOM_MIN : 0.25) + 1e-9);
  }

  /** « Router les liens » et « Réorganiser les boîtes » : inactifs sans lien et pendant le calcul. */
  function majRoutage(o) {
    if (!o.barreWb?.routage) return;
    const inactif = o.calcul === true || !(lireJdiag(o.zone.contenu())?.links.length > 0);
    borne(o.barreWb.routage, inactif);
    borne(o.barreWb.rangement, inactif);
    const nomRoutage = o.choix ? "Router les liens de la sélection" : "Router les liens";
    if (o.barreWb.routage.getAttribute("aria-label") !== nomRoutage) o.barreWb.routage.definirCommande({ nomAccessible: nomRoutage, icone: "route" });
    const nomRangement = o.choix ? "Réorganiser les boîtes choisies" : "Réorganiser les boîtes";
    if (o.barreWb.rangement.getAttribute("aria-label") !== nomRangement) o.barreWb.rangement.definirCommande({ nomAccessible: nomRangement, icone: "network" });
  }

  /** La barre d'outils de l'onglet de whiteboard `o` (C-005 `actionsDroite`) : une par groupe, refaite avec la barre des onglets. */
  function barreWhiteboard(o) {
    const commande = (icone, nomAccessible, action) => {
      const b = bouton({ icone, variante: "discret", nomAccessible });
      b.addEventListener("click", () => {
        if (b.getAttribute("aria-disabled") !== "true") action();
      });
      return b;
    };
    const ajout = commande("square-plus", "Ajouter une boîte", () => o.zone.ajouterBoite());
    ajout.enveloppe.classList.add("ya-tableau-ajout");
    const arriere = commande("zoom-out", "Zoom arrière", () => o.zone.zoomArriere());
    const avant = commande("zoom-in", "Zoom avant", () => o.zone.zoomAvant());
    const tout = commande("scan", "Tout afficher", () => o.zone.toutAfficher());
    const routage = commande("route", o.choix ? "Router les liens de la sélection" : "Router les liens", () => o.zone.disposer("liens"));
    routage.enveloppe.classList.add("ya-tableau-routage");
    const rangement = commande("network", o.choix ? "Réorganiser les boîtes choisies" : "Réorganiser les boîtes", () => o.zone.disposer("boites"));
    const theme = bouton({ icone: "sun", variante: "discret", nomAccessible: "Thème clair du whiteboard", presse: themeClairWhiteboard() });
    theme.enveloppe.classList.add("ya-tableau-theme");
    theme.addEventListener("click", () => changerThemeWhiteboard(themeClairWhiteboard() ? "dark" : "light"));
    const statut = document.createElement("span");
    statut.className = "ya-tableau-zoom";
    statut.setAttribute("role", "status");
    o.barreWb = { statut, avant, arriere, theme, routage, rangement };
    majBarreWhiteboard(o);
    majRoutage(o);
    return [ajout.enveloppe, arriere.enveloppe, statut, avant.enveloppe, tout.enveloppe, routage.enveloppe, rangement.enveloppe, theme.enveloppe];
  }

  // ---- Onglet d'un workflow (REQ-191, REQ-192) ----

  /** La barre de l'onglet d'un workflow (C-005 `actionsDroite`) : le zoom et « Tout afficher », ceux du whiteboard. */
  function barreWorkflow(o) {
    const commande = (icone, nomAccessible, action) => {
      const b = bouton({ icone, variante: "discret", nomAccessible });
      b.addEventListener("click", () => {
        if (b.getAttribute("aria-disabled") !== "true") action();
      });
      return b;
    };
    const arriere = commande("zoom-out", "Zoom arrière", () => o.zone.zoomer(-1));
    const avant = commande("zoom-in", "Zoom avant", () => o.zone.zoomer(1));
    const tout = commande("scan", "Tout afficher", () => o.zone.toutAfficher());
    const statut = document.createElement("span");
    statut.className = "ya-tableau-zoom";
    statut.setAttribute("role", "status");
    o.barreWb = { statut, avant, arriere };
    majBarreWhiteboard(o);
    if (!o.btns) {
      const texte = (libelle, action) => {
        const b = bouton({ libelle });
        b.addEventListener("click", () => actionWorkflow(o, action()));
        return b;
      };
      o.btns = { arreter: texte("Arrêter", () => "arreter"), bascule: texte("Publier", () => (o.publie ? "depublier" : "publier")) };
      majBoutonsWf(o);
    }
    return [...(o.publie && o.enCours ? [o.btns.arreter] : []), o.btns.bascule, arriere.enveloppe, statut, avant.enveloppe, tout.enveloppe];
  }

  /** « Arrêter », « Publier » et « Dépublier » (REQ-199) : libellés, état occupé, présence d'« Arrêter » ; le focus d'« Arrêter » qui part va sur « Dépublier ». */
  function majBoutonsWf(o) {
    const b = o.btns;
    if (!b) return;
    const aFocus = document.activeElement === b.arreter;
    b.bascule.textContent = o.occupe === "publier" ? "Publication…" : o.occupe === "depublier" ? "Dépublication…" : o.publie ? "Dépublier" : "Publier";
    b.arreter.textContent = o.occupe === "arreter" ? "Arrêt…" : "Arrêter";
    const occupe = { bascule: o.occupe === "publier" || o.occupe === "depublier", arreter: o.occupe === "arreter" };
    for (const [nom, x] of Object.entries(b)) {
      for (const attribut of ["aria-busy", "aria-disabled"]) {
        if (occupe[nom]) x.setAttribute(attribut, "true");
        else x.removeAttribute(attribut);
      }
      x.disabled = Boolean(o.occupe) && !occupe[nom];
    }
    if (o.publie && o.enCours) {
      if (!b.arreter.isConnected) b.bascule.before(b.arreter);
    } else {
      if (aFocus) b.bascule.focus();
      b.arreter.remove();
    }
  }

  /** « Publier », « Dépublier » ou « Arrêter » depuis l'onglet : mêmes routes, refus et messages que le dialogue « Workflows » (V-016), montrés en haut de l'onglet. */
  async function actionWorkflow(o, action) {
    if (o.occupe || detruit) return;
    const nom = o.nom;
    const sansPoint = (t) => String(t ?? "erreur").replace(/\.$/, "");
    const erreur = (texte, points) => message({ texte, points, variante: "erreur", fermable: true });
    o.zone.poserResultat(null);
    if (action === "publier" && o.modifie) {
      o.zone.poserResultat(erreur(`${nom} n'est pas publié :`, ["Enregistrez d'abord le workflow."]));
      return;
    }
    o.occupe = action;
    majBoutonsWf(o);
    const r = await (action === "publier" ? publierWorkflow(o.fichier, o.empreinte) : action === "depublier" ? depublierWorkflow(o.fichier) : arreterWorkflow(o.fichier));
    if (detruit || !liste.includes(o)) return;
    o.occupe = null;
    let resultat;
    let focus = action === "arreter" ? o.btns.arreter : o.btns.bascule;
    if (r.coupure) resultat = erreur("Connexion perdue. Réessayez au retour.");
    else if (r.problemes) {
      // Fichier changé depuis l'affichage (412) : l'onglet montre aussitôt le nouveau contenu (REQ-288).
      if (r.change) await relireWorkflow(o.fichier);
      resultat = erreur(`${nom} n'est pas publié :`, r.problemes);
    } else if (r.cause === "aucune") {
      resultat = erreur(sansPoint(r.message) + ".");
      o.enCours = null;
      o.zone.definirEnCours(null);
      focus = o.btns.bascule;
    } else if (r.refus || r.cause) {
      const mot = { publier: "Publication", depublier: "Dépublication", arreter: "Arrêt" }[action];
      resultat = erreur(`${mot} impossible : ${sansPoint(r.refus ?? r.message)}.`);
    } else {
      focus = o.btns.bascule;
      if (action === "arreter") {
        o.enCours = null;
        o.zone.definirEnCours(null);
        resultat = message({ texte: `${nom} est arrêté. Son déclencheur écoute toujours.`, variante: "succes", fermable: true });
      } else {
        etatWorkflow(o.fichier, action === "publier");
        resultat = message({ texte: action === "publier" ? `${nom} est publié. Son déclencheur écoute.` : `${nom} est un brouillon. Rien ne le lance plus.`, variante: "succes", fermable: true });
      }
    }
    majBoutonsWf(o);
    o.zone.poserResultat(resultat);
    focus.poserFocus();
  }

  /**
   * La zone d'un onglet de workflow : C-019 à la place de la zone de code, avec le même texte courant (`contenu()`).
   * `doc` : le workflow à montrer, ou `null` s'il ne se lit pas (C-004, ni barre d'outils ni Ctrl+S).
   */
  function zoneWorkflow(o, doc, surTexte) {
    o.zoom = 1;
    let vue = { x: 0, y: 0, zoom: 1 };
    let courantTexte = doc ? texteWorkflow(doc) : "";
    const commun = (z) => {
      z.definirCoupe = () => {};
      z.rechargerApercu = () => {};
      z.contenu = () => courantTexte;
      z.pourEcriture = () => courantTexte;
      z.acquitter = () => {};
      z.illisible = () => doc === null;
      z.detruire = () => {};
      return z;
    };
    if (doc === null) {
      const z = commun(document.createElement("div"));
      z.className = "ya-wf-illisible";
      z.append(indication({ texte: `${o.chemin} n'est pas lisible. Corrigez-le, puis rouvrez Workflows.` }));
      z.vue = { focus: () => {} };
      return z;
    }
    let ferme = false;
    // Suivi (REQ-197, DEC-128) : tant que l'onglet est ouvert sur un workflow publié, l'état est lu chaque seconde.
    let sondage = null;
    let enLecture = false;
    const lire = async () => {
      if (enLecture) return;
      enLecture = true;
      const r = await executionWorkflow(o.fichier);
      enLecture = false;
      if (ferme || !sondage || r.coupure || r.cause) return;
      // Plus publié (le fichier a changé hors de Yaide, REQ-288) : l'onglet est relu sur place et quitte le suivi.
      if (!r.publie) {
        relireWorkflow(o.fichier);
        return;
      }
      if (r.enCours === (o.enCours ?? null)) return;
      o.enCours = r.enCours;
      w.maj({ enCours: r.enCours });
      majBoutonsWf(o);
    };
    const suivre = (oui) => {
      clearInterval(sondage);
      sondage = oui ? setInterval(lire, 1000) : null;
    };
    const w = workflow({
      nom: doc.nom,
      document: { ...doc, publie: o.publie },
      lectureSeule: o.publie,
      aPublier: o.aPublier,
      surChangement(d) {
        doc = d;
        courantTexte = texteWorkflow(d);
        surTexte(courantTexte);
      },
      surVue(v) {
        vue = v;
        o.zoom = v.zoom;
        majBarreWhiteboard(o);
      },
    });
    const poserVue = (v) => {
      vue = v;
      o.zoom = v.zoom;
      w.maj({ vue: v });
      majBarreWhiteboard(o);
    };
    commun(w);
    w.detruire = () => {
      ferme = true;
      suivre(false);
    };
    w.zoomer = (sens) => poserVue(zoomer(vue, sens, w.surface.clientWidth / 2, w.surface.clientHeight / 2));
    w.toutAfficher = () => poserVue(cadrer(doc, w.surface.clientWidth, w.surface.clientHeight));
    // Publié ou dépublié pendant que l'onglet est ouvert : lecture seule ou retour, sans rechargement.
    w.definirPublie = (publie) => {
      w.maj({ lectureSeule: publie, enCours: null });
      suivre(publie);
    };
    w.definirEnCours = (id) => w.maj({ enCours: id });
    w.definirAPublier = (oui) => w.maj({ aPublier: oui });
    // Relu du disque (REQ-288) : `d` le nouveau contenu, ou rien pour garder la saisie ; l'état, lui, change toujours.
    w.relire = (d, publie, aPublier) => {
      if (d) {
        doc = d;
        courantTexte = texteWorkflow(d);
      }
      w.maj({ document: { ...doc, publie }, nom: doc.nom, lectureSeule: publie, aPublier, enCours: null, resultat: null, relu: Boolean(d) });
      suivre(publie);
    };
    w.poserResultat = (m) => w.maj({ resultat: m });
    suivre(Boolean(o.publie));
    w.vue = { focus: () => (doc.noeuds.length ? w.surface : (w.querySelector(".ya-wf-type") ?? w.surface)).focus() };
    listerAgents().then((r) => {
      if (!ferme && r.agents) w.maj({ agents: r.agents });
    });
    return w;
  }

  /** `doc` : le workflow du serveur (`null` : illisible) ; `brouillon` : le texte gardé d'une modification non enregistrée. */
  function creerWorkflow({ fichier, doc, brouillon }) {
    const chemin = cheminWorkflow(fichier);
    const affiche = (brouillon !== undefined && lireTexteWorkflow(brouillon)) || doc;
    const o = { chemin, groupe: courant, workflow: true, fichier, nom: doc?.nom ?? fichier, publie: Boolean(doc?.publie), aPublier: Boolean(doc?.aPublier), empreinte: doc?.empreinte, disque: doc ? texteWorkflow(doc) : "", modifie: false };
    o.zone = zoneWorkflow(o, affiche, (t) => {
      const m = t !== o.disque;
      if (m !== o.modifie) {
        o.modifie = m;
        afficher();
      }
      garderListe();
    });
    o.modifie = o.zone.contenu() !== o.disque;
    liste.push(o);
    return o;
  }

  /** Ouvre l'onglet du workflow `fichier` (sans `.json`) ou le rend actif. */
  async function ouvrirWorkflow(fichier) {
    const chemin = cheminWorkflow(fichier);
    const geste = ++dernierGeste;
    if (!trouver(chemin)) {
      lectures++;
      afficher();
      const r = await lireWorkflow(fichier);
      lectures = Math.max(0, lectures - 1);
      if (detruit) return;
      if (r.coupure) {
        afficher();
        dire({ texte: TEXTE_COUPURE, variante: "alerte", fermable: true });
        return;
      }
      if (!trouver(chemin)) creerWorkflow({ fichier, doc: r.workflow ?? null });
    }
    suiteOuverture({ chemin, geste });
  }

  /** L'empreinte du contenu que montre l'onglet du workflow `fichier`, ou rien s'il n'est pas ouvert (REQ-288). */
  const empreinteWorkflow = (fichier) => trouver(cheminWorkflow(fichier))?.empreinte;

  /** Vrai si l'onglet du workflow `fichier` a des modifications non enregistrées. */
  const workflowModifie = (fichier) => Boolean(trouver(cheminWorkflow(fichier))?.modifie);

  /** Le workflow `fichier` est supprimé (REQ-282) : son onglet, s'il est ouvert, se ferme, même modifié, sans question. */
  function workflowSupprime(fichier) {
    retirer(cheminWorkflow(fichier));
  }

  /** Le workflow `fichier` est publié ou dépublié : son onglet, s'il est ouvert, change d'état sur place. */
  function etatWorkflow(fichier, publie) {
    const o = trouver(cheminWorkflow(fichier));
    if (!o || o.publie === publie) return;
    o.publie = publie;
    o.aPublier = false;
    o.zone.definirAPublier?.(false);
    o.enCours = null;
    o.erreurWf = null;
    o.zone.definirPublie?.(publie);
    majBoutonsWf(o);
    afficher();
  }

  /**
   * Relit sur place l'onglet du workflow `fichier` (REQ-288) : contenu, empreinte, `publie` et `aPublier` ; la vue, le focus et le nœud choisi, s'il existe encore, restent.
   * Un onglet modifié garde sa saisie : seul son état change.
   */
  async function relireWorkflow(fichier) {
    const o = trouver(cheminWorkflow(fichier));
    if (!o || o.relit || o.zone.illisible()) return;
    o.relit = true;
    const r = await lireWorkflow(fichier);
    o.relit = false;
    if (detruit || !liste.includes(o) || !r.workflow) return;
    const d = r.workflow;
    if (!o.modifie) {
      o.nom = d.nom;
      o.disque = texteWorkflow(d);
      o.empreinte = d.empreinte;
    }
    o.publie = Boolean(d.publie);
    o.aPublier = Boolean(d.aPublier);
    o.enCours = null;
    o.erreurWf = null;
    o.zone.relire(o.modifie ? null : d, o.publie, o.aPublier);
    majBoutonsWf(o);
    afficher();
  }

  /** Écrit l'onglet d'un workflow par la route des workflows. Rend `null` si c'est fait, sinon le texte de l'échec. */
  async function sauvegarderWorkflow(o) {
    o.zone.poserResultat?.(null);
    while (o.ecriture) await o.ecriture;
    if (o.zone.illisible() || (o.publie && !o.modifie)) return null;
    const texte = o.zone.contenu();
    o.ecriture = ecrireWorkflow(o.fichier, JSON.parse(texte));
    const r = await o.ecriture;
    o.ecriture = null;
    if (detruit) return "";
    if (r.coupure) return TEXTE_WF_COUPURE;
    if (r.cause === "publie") return TEXTE_WF_PUBLIE;
    if (r.cause) return `Enregistrement impossible : ${r.message.replace(/\.$/, "")}.`;
    o.disque = texte;
    o.empreinte = r.empreinte;
    o.aPublier = false;
    o.zone.definirAPublier(false);
    o.modifie = o.zone.contenu() !== texte;
    o.erreurWf = null;
    afficher();
    garderDeSuite();
    return null;
  }

  /** Un onglet d'image (REQ-120) : la zone C-017 prend la place de la zone de code ; l'image vient de la route d'aperçu. */
  function creerImage(chemin, jeton) {
    const o = { chemin, groupe: courant, modifie: false, image: true, sansJeton: jeton === null };
    const z = image({ src: adresseApercu(jeton ?? "", chemin), nom: nomDe(chemin), coupe: coupe || jeton === null });
    o.image = z;
    o.zone = z.element;
    o.zone.detruire = () => {};
    o.zone.definirCoupe = z.definirCoupe;
    o.zone.vue = { focus: z.focus };
    o.changerSource = z.changerSource;
    o.renommerImage = z.renommer;
    o.leverCoupe = z.definirCoupe;
    o.definirEtatImage = z.definirEtat;
    liste.push(o);
    return o;
  }

  async function ouvrirImage(chemin, geste, sansFocus) {
    const jeton = await jetonApercu();
    if (detruit) return;
    if (!trouver(chemin)) creerImage(chemin, jeton);
    suiteOuverture({ chemin, geste, sansFocus });
  }

  /** Un classeur ne se lit pas comme un texte : il se lit par sa route (REQ-262) ; un refus est dit, comme pour un texte. */
  async function ouvrirClasseurFichier(chemin, geste, sansFocus) {
    const lecture = await lireClasseurTexte(chemin);
    if (detruit) return;
    if (lecture.contenu === undefined) {
      dire({ texte: texteRefusLecture(lecture, nomDe(chemin)), variante: "alerte", fermable: true });
      return;
    }
    if (!trouver(chemin)) creer({ chemin, contenu: lecture.contenu, version: lecture.version, elements: lecture.elements });
    suiteOuverture({ chemin, geste, sansFocus });
  }

  /** `geste` : valeur rendue par `lecture(true)`. Sans valeur, l'ouverture est elle-même un geste. Une image ou un classeur ne se lit pas ici : `contenu` est absent, la suite est asynchrone. */
  function ouvrir({ chemin, contenu, version, ligne, colonne, geste = ++dernierGeste, nouveau = false, sansFocus = false }) {
    if (estImage(chemin) && !trouver(chemin)) return ouvrirImage(chemin, geste, sansFocus);
    if (estClasseur(chemin) && !trouver(chemin)) return ouvrirClasseurFichier(chemin, geste, sansFocus);
    if (!trouver(chemin)) creer({ chemin, contenu, version, hybride: avecHybride(chemin) && !estHtml(chemin), apercu: /\.(html?|svg|mmd)$/i.test(chemin) });
    suiteOuverture({ chemin, ligne, colonne, geste, nouveau, sansFocus });
  }

  /** `sansFocus` : l'ouverture vient d'un clic sur une ligne de l'arbre, le focus reste sur la ligne (AC-008-10). */
  function suiteOuverture({ chemin, ligne, colonne, geste, nouveau, sansFocus = false }) {
    if (geste !== dernierGeste && (actif === DIFF || actif === CMP || trouver(actif))) {
      // Un geste plus récent a choisi un autre onglet : le fichier s'ouvre en arrière-plan.
      afficher();
      garderListe();
      return;
    }
    activer(chemin);
    afficher();
    if (Number.isInteger(ligne) && !trouver(chemin).image && !trouver(chemin).whiteboard && !trouver(chemin).kanban && !trouver(chemin).classeur) trouver(chemin).zone.aller(ligne, colonne);
    // Un menu ouvert hors de l'éditeur (arborescence) garde le focus : la lecture tardive ne le reprend pas.
    const menu = document.activeElement?.closest?.("[role=menu]");
    if (!sansFocus && (!menu || code.contains(menu))) { // un clic sur une ligne de l'arbre laisse le focus à la ligne, classeur compris : Ctrl+V et Ctrl+C y restent (AC-180-15)
      const o = trouver(chemin);
      // « Nouveau kanban » (REQ-209) : le focus va sur « Ajouter une colonne ».
      const ajout = nouveau && o.kanban ? o.zone.querySelector('[data-cle="ajouter-colonne"]') : null;
      if (ajout) ajout.focus();
      else o.zone.vue.focus();
    }
    garderListe();
  }

  /** Le nom de l'onglet d'image a changé : nom accessible, `alt` et source suivent. */
  async function renommerImage(o) {
    o.renommerImage(nomDe(o.chemin));
    const jeton = await jetonApercu();
    if (detruit || !liste.includes(o) || !jeton) return;
    o.changerSource(adresseApercu(jeton, o.chemin));
  }

  /** Image ouverte sans jeton pendant une coupure : la vraie adresse d'abord, puis la zone quitte la coupure. */
  async function reprendreImage(o) {
    const jeton = await jetonApercu();
    if (detruit || !liste.includes(o) || !jeton) return;
    o.sansJeton = false;
    o.changerSource(adresseApercu(jeton, o.chemin));
    o.leverCoupe(false);
  }

  function renomme({ de, vers }) {
    for (const o of liste) {
      const nouveau = suivreRenommage(o.chemin, de, vers);
      if (nouveau === o.chemin || o.workflow) continue;
      if (actif === o.chemin) actif = nouveau;
      for (const g of groupes.values()) if (g.actif === o.chemin) g.actif = nouveau;
      o.chemin = nouveau;
      if (o.image) {
        renommerImage(o);
        continue;
      }
      if (o.whiteboard || o.kanban || o.classeur) {
        o.zone.definirNom(nomDe(nouveau));
        continue;
      }
      o.zone.vue.contentDOM.setAttribute("aria-label", `Éditeur ${nomDe(nouveau)}`);
      o.zone.changerLangage(langagePourFichier(nomDe(nouveau)) ?? undefined);
      if (lsp) {
        if (o.lsp) lsp.fermer(o.lsp);
        o.lsp = lsp.ouvrir({ chemin: nouveau, zone: o.zone });
      }
    }
    afficher();
    garderListe();
  }

  function supprime({ chemin }) {
    for (const o of liste.filter((x) => !x.workflow && estSous(x.chemin, chemin))) retirer(o.chemin);
  }

  /** `arreter` : la session Claude de l'onglet s'arrête sur le serveur (sauf si elle a fini ou n'existe plus). */
  function retirer(chemin, arreter = true) {
    const i = liste.findIndex((o) => o.chemin === chemin);
    if (i < 0) return;
    const g = groupes.get(liste[i].groupe);
    const suivant = apresFermeture(liste.filter((o) => o.groupe === g.id).map((o) => o.chemin), chemin);
    if (attente.delete(liste[i])) direAttente();
    const [ferme] = liste.splice(i, 1);
    // La vue se détruit avant l'arrêt de la session : sa fermeture ne rappelle pas `surFin`.
    if (ferme.lsp) lsp.fermer(ferme.lsp);
    ferme.zone.detruire();
    ferme.zone.remove();
    if (ferme.claude && arreter) fermerShell(ferme.id);
    if (actifDe(g) === chemin) poserActif(g, suivant ?? (diff?.groupe === g.id ? DIFF : cmp?.groupe === g.id ? CMP : null));
    retirerSiVide(g);
    afficher();
    garderListe();
  }

  // ---- Onglets Claude (REQ-068) ----

  function creerClaude({ id, numero, instance, session, environnement }) {
    const o = { claude: true, id, numero, instance, groupe: courant, chemin: CLAUDE + id, modifie: false };
    if (typeof session === "string") o.session = session; // UUID de la session de Claude Code, pour la reprise (REQ-216)
    if (typeof environnement === "string" && environnement) o.environnement = environnement;
    o.vue = vueClaude({ id, nom: `Claude ${numero}`, surFin: (fin) => finClaude(o, fin) });
    // Le corps de la vue joue le rôle de la zone de code : masqué, détruit, retiré comme elle.
    o.zone = o.vue.corps;
    o.zone.detruire = o.vue.detruire;
    o.zone.vue = { focus: o.vue.focus };
    liste.push(o);
    return o;
  }

  function finClaude(o, fin) {
    if (detruit || !liste.includes(o)) return;
    if (fin.disparue) return retirer(o.chemin, false);
    if (fin.code !== 0) return; // la vue garde son affichage et son message
    const avaitLeFocus = o.zone.contains(document.activeElement);
    retirer(o.chemin, false);
    if (!avaitLeFocus) return;
    focusActif();
  }

  /** Ouvre « Claude <n> » (plus petit numéro libre) à droite des onglets, actif, le focus dans son terminal. */
  function ouvrirClaude({ id, session, environnement }) {
    dernierGeste++;
    const o = creerClaude({ id, session, environnement, numero: plusPetitNumeroLibre(liste.filter((x) => x.claude).map((x) => x.numero)) });
    actif = o.chemin;
    afficher();
    o.vue.focus();
    garderListe();
    // L'instance du serveur dit, au rechargement, si la session peut encore exister.
    listeShells().then((l) => {
      if (detruit || !l?.instance || !liste.includes(o)) return;
      o.instance = l.instance;
      garderListe();
    });
  }

  // ---- Onglets Agent (REQ-078) ----

  // Refus de lecture d'un fichier cité (AC-087-11) : le texte à dire.
  function texteRefusLecture(lecture, ecrit) {
    if (lecture.coupure) return TEXTE_COUPURE;
    const refus = {
      introuvable: `${ecrit} n'existe pas.`,
      invalide: lecture.message === "C'est un dossier." ? `${ecrit} est un dossier. Yaide ne l'ouvre pas.` : undefined,
      binaire: `${ecrit} est un fichier binaire. Yaide ne l'ouvre pas.`,
      "non-utf8": `${ecrit} est un fichier binaire. Yaide ne l'ouvre pas.`,
      "trop-gros": refusTropGros(ecrit),
      interdit: `${ecrit} est hors du projet et de ses worktrees. Yaide ne l'ouvre pas.`,
    };
    return refus[lecture.cause] ?? `Impossible d'ouvrir ${ecrit} : ${(lecture.message ?? "erreur").replace(/\.$/, "")}.`;
  }

  /**
   * Ouvre un fichier cité hors d'une conversation (passage de la base de connaissance, REQ-106) dans le groupe actif.
   * Rend le texte du refus, ou rien ; `avantOuverture` est appelé juste avant l'ouverture.
   */
  async function ouvrirCitee({ chemin: ecrit, ligne }, avantOuverture) {
    const chemin = depuisProjet(ecrit, cheminProjet);
    if (chemin === undefined) return `${ecrit} est un dossier. Yaide ne l'ouvre pas.`;
    const ouvert = trouver(chemin);
    let lecture = {};
    if (!ouvert && !estImage(chemin) && !estClasseur(chemin)) {
      lecture = await lireFichier(chemin);
      if (lecture.coupure || lecture.cause) return texteRefusLecture(lecture, ecrit);
    }
    avantOuverture?.();
    await ouvrir({ chemin, contenu: lecture.contenu, version: lecture.version, ligne });
  }

  let alerteReference = null;
  /**
   * Ouvre le fichier cité par une réponse (`{ chemin, ligne }`) ou par un lien de document (`lienDeDocument` : `{ chemin, ecrit, ligne, ancre }`),
   * dans le groupe de `o` ; un refus est dit, le focus revient à `lien`, sinon à l'éditeur du document.
   */
  async function ouvrirReference(o, ref, lien) {
    alerteReference?.remove();
    alerteReference = null;
    const deDocument = ref.ecrit !== undefined;
    const ecrit = deDocument ? ref.ecrit : ref.chemin;
    let { ligne } = ref;
    const refuser = (texte) => {
      alerteReference = dire({ texte, variante: "alerte", fermable: true });
      if (lien?.isConnected) lien.focus();
      else if (deDocument && liste.includes(o)) o.zone.vue?.focus();
    };
    const chemin = deDocument ? ref.chemin : depuisProjet(ecrit, cheminProjet);
    if (chemin === undefined) return refuser(`${ecrit} est un dossier. Yaide ne l'ouvre pas.`);
    const ouvert = trouver(chemin);
    let lecture = {};
    if (!ouvert && !estImage(chemin) && !estClasseur(chemin)) {
      lecture = await lireFichier(chemin);
      if (lecture.coupure) return refuser(TEXTE_COUPURE);
      if (lecture.cause) return refuser(texteRefusLecture(lecture, ecrit));
    }
    if (!liste.includes(o)) return; // l'onglet a été fermé pendant la lecture
    if (deDocument && !estImage(chemin) && !estClasseur(chemin)) ligne = ref.ancre ? (ligneDuTitre(ouvert && estTexte(ouvert) ? ouvert.zone.contenu() : lecture.contenu, ref.ancre) ?? 1) : (ref.ligne ?? 1);
    passerA(o.groupe);
    await ouvrir({ chemin, contenu: lecture.contenu, version: lecture.version, ligne });
  }

  function creerAgent({ numero, conversation, equipe, message, nomDonne }) {
    const o = { conversationAgent: true, numero, conversation: conversation ?? null, groupe: courant, chemin: AGENT + numero, modifie: false, marque: false, nomDonne };
    o.vue = vueAgent({
      ...(o.conversation ? { conversation: o.conversation } : { equipe, message }),
      ouvrirReference: (ref, lien) => ouvrirReference(o, ref, lien),
      surConversation: (id) => {
        o.conversation = id;
        garderListe();
      },
      // Agents de la conversation affichée : le nom, l'avatar et la région de l'onglet les suivent.
      surEquipe: (agents) => {
        o.equipe = agents;
        o.zone?.setAttribute("aria-label", nomOngletAgent(o));
        if (liste.includes(o)) afficher();
      },
      // Demande d'autorisation en attente (REQ-291) : la marque `!` de l'onglet, actif ou non.
      surQuestion: (oui) => {
        if (o.marque === oui) return;
        o.marque = oui;
        if (liste.includes(o)) afficher();
      },
      surDejaOuverte: (id) => {
        const autre = liste.find((x) => x !== o && x.conversationAgent && x.conversation === id);
        if (!autre) return false;
        dernierGeste++;
        activer(autre.chemin);
        afficher();
        autre.zone.vue.focus();
        garderListe();
        return true;
      },
    });
    o.zone = o.vue.corps;
    o.zone.setAttribute("role", "region");
    o.zone.setAttribute("aria-label", nomOngletAgent(o));
    o.zone.detruire = o.vue.detruire;
    // La liste des conversations est relue au retour sur l'onglet : une autre en a peut-être enregistré une.
    o.zone.vue = {
      focus: () => {
        o.vue.majListe();
        o.vue.focuser();
      },
    };
    liste.push(o);
    return o;
  }

  /** REQ-221 : le groupe d'arrivée d'un nouvel onglet Agent devient courant (créé sur la moitié droite si besoin ; rend alors les défilements à reposer). */
  function choisirGroupeAgent() {
    const ordre = feuilles(arbre).map((f) => f.id);
    const avecAgent = ordre.filter((id) => liste.some((x) => x.conversationAgent && x.groupe === id));
    if (avecAgent.length) return void passerA(avecAgent.at(-1));
    if (liste.length === 0 && !diff && !cmp) return;
    const zoneEditeur = groupes.get(courant).barre.closest(".cadre-groupes");
    const min = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--largeur-editeur-min"));
    if (!zoneEditeur || !(zoneEditeur.getBoundingClientRect().width >= 2 * min)) return;
    const defilements = relever();
    const arrivee = `g${++numeroGroupe}`;
    arbre = poserADroite(arbre, arrivee);
    creerGroupe(arrivee);
    passerA(arrivee);
    return defilements;
  }

  /** Ouvre « Agent <n> » (plus petit numéro libre) à droite des onglets, actif, le focus dans « Message à l'agent ». `equipe` : agents de la conversation. */
  function ouvrirAgent({ equipe, message } = {}) {
    dernierGeste++;
    const defilements = choisirGroupeAgent();
    const o = creerAgent({ numero: plusPetitNumeroLibre(liste.filter((x) => x.conversationAgent).map((x) => x.numero)), equipe, message });
    actif = o.chemin;
    afficher();
    if (defilements) poser(defilements);
    o.zone.vue.focus();
    garderListe();
  }

  /** Les profils ont pu changer (Ctrl+P) : chaque onglet Agent relit ses réglages. */
  function relireReglagesAgents() {
    for (const o of liste) if (o.conversationAgent) o.vue.relireReglages();
  }

  // ---- Onglets opencode (REQ-072) ----

  function creerOpencode({ id, numero, agent, titre, environnement }, apres) {
    const o = { opencode: true, id, groupe: courant, chemin: OPENCODE + id, modifie: false, marque: false };
    if (typeof environnement === "string" && environnement) o.environnement = environnement; // serveur de l'environnement (REQ-184)
    if (agent === undefined) {
      o.numero = numero;
      if (typeof titre === "string" && titre) o.titre = titre; // session rouverte par « Sessions opencode »
    } else Object.assign(o, { agent, titre });
    o.vue = vueOpencode({
      sessionId: id,
      cheminProjet,
      environnement: o.environnement,
      sousAgent: agent !== undefined,
      surOuvrir: (sous) => ouvrirSousAgent({ ...sous, environnement: o.environnement }),
      ouvrirReference: (ref, lien) => ouvrirReference(o, ref, lien),
      surQuestion: (oui) => {
        if (o.marque === oui) return;
        o.marque = oui; // la vue peut le dire avant que l'onglet ne soit dans la liste
        if (liste.includes(o)) afficher();
      },
    });
    o.zone = o.vue.corps;
    o.zone.detruire = o.vue.detruire;
    o.zone.vue = { focus: o.vue.focus };
    if (apres === undefined) liste.push(o);
    else liste.splice(apres, 0, o);
    return o;
  }

  /** Ouvre « opencode <n> » (plus petit numéro libre) à droite des onglets, actif, le focus dans « Message à opencode ». */
  function ouvrirOpencode({ sessionId, titre, environnement }) {
    dernierGeste++;
    const o = trouver(OPENCODE + sessionId) ?? creerOpencode({ id: sessionId, titre, environnement, numero: plusPetitNumeroLibre(liste.filter((x) => x.numero !== undefined && x.opencode).map((x) => x.numero)) });
    activerOpencode(o);
  }

  /** Ouvre l'onglet d'un sous-agent à droite de l'onglet actif, ou active celui qui existe. */
  function ouvrirSousAgent({ id, agent, titre, environnement }) {
    dernierGeste++;
    const i = liste.findIndex((x) => x.chemin === actif);
    const o = trouver(OPENCODE + id) ?? creerOpencode({ id, agent, titre, environnement }, i + 1);
    activerOpencode(o);
  }

  function activerOpencode(o) {
    activer(o.chemin);
    afficher();
    o.vue.focus();
    garderListe();
  }

  // ---- Onglet de diff (V-005) ----

  /** Ouvre le diff de `chemin` dans l'onglet de diff, qui remplace le précédent. `avis` : texte à montrer au lieu du diff. */
  function ouvrirDiff({ chemin, texte, avis }) {
    dernierGeste++;
    // Le diff déjà ouvert se met à jour dans son groupe ; sinon il s'ouvre dans le groupe courant.
    const groupeDiff = diff?.groupe ?? courant;
    const avant = actifDe(groupes.get(groupeDiff));
    if (avant !== DIFF) avantDiff = avant;
    diff?.el.detruire?.();
    diff?.el.remove();
    // La zone peut signaler sa position pendant sa création : `el` n'existe pas encore, on se repère au chemin.
    const el = avis ? indication({ texte: avis }) : zoneCode({ contenu: texte, mode: "diff", nom: nomDe(chemin), surPosition: () => actif === DIFF && diff?.chemin === chemin && publier(diff) });
    diff = { chemin, el, groupe: groupeDiff, rang: diff?.rang ?? null };
    activer(DIFF);
    afficher();
    el.vue?.focus();
  }

  function fermerDiff() {
    if (!diff) return;
    diff.el.detruire?.();
    diff.el.remove();
    const g = groupes.get(diff.groupe);
    diff = null;
    if (actifDe(g) === DIFF) poserActif(g, trouver(avantDiff)?.groupe === g.id ? avantDiff : (liste.find((x) => x.groupe === g.id)?.chemin ?? (cmp?.groupe === g.id ? CMP : null)));
    retirerSiVide(g);
    afficher();
    garderListe();
  }

  // ---- Onglet « Comparer avec … » (V-002, REQ-276) ----

  /**
   * Ouvre l'onglet de comparaison sur le commit `hash`, ou lui donne ce commit s'il est ouvert. Il devient actif ; le focus ne bouge pas.
   * Rend `false` si l'utilisateur a annulé la question des modifications non enregistrées.
   */
  async function ouvrirComparaison(hash) {
    dernierGeste++;
    const commit = await resoudreCommit(hash);
    if (detruit) return false;
    if (cmp) {
      if (!(await cmp.el.montrerCommit(commit)) || detruit || !cmp) return false;
    } else {
      const el = vueComparaison({
        commit,
        surModification: (oui) => {
          if (cmp?.el !== el) return;
          cmp.modifie = oui;
          afficher();
        },
        surPosition: () => actif === CMP && cmp?.el === el && publier(cmp),
        surVide: () => groupes.get(cmp.groupe).barre.querySelector("[role=tab][aria-selected=true]")?.focus(),
        surEcriture: () => {
          surSauvegarde();
          verifierDisque();
        },
      });
      cmp = { comparaison: true, el, groupe: courant, rang: null, modifie: false };
    }
    const avant = actifDe(groupes.get(cmp.groupe));
    if (avant !== CMP) avantCmp = avant;
    activer(CMP);
    afficher();
    return true;
  }

  function fermerComparaison() {
    if (!cmp) return;
    cmp.el.detruire();
    cmp.el.remove();
    const g = groupes.get(cmp.groupe);
    cmp = null;
    if (actifDe(g) === CMP) poserActif(g, trouver(avantCmp)?.groupe === g.id ? avantCmp : (liste.find((x) => x.groupe === g.id)?.chemin ?? (diff?.groupe === g.id ? DIFF : null)));
    retirerSiVide(g);
    afficher();
    garderListe();
  }

  // ---- Déplacer un onglet (REQ-079) ----

  const ZONES = ["gauche", "droite", "haut", "bas", "centre", "barre"];

  /**
   * Déplace l'onglet `id` vers le groupe `cible` : `centre`, à droite de ses onglets ; un côté coupe le groupe en deux et
   * l'onglet occupe la nouvelle moitié ; `barre` le met à la place `place` de la barre du groupe (de 0 au nombre d'onglets, REQ-200). La vue est déplacée, jamais recréée ; le groupe d'arrivée devient courant et reçoit le focus.
   */
  function deplacer(id, cible, zone, place) {
    if (!ZONES.includes(zone)) throw new Error(`zone invalide : ${zone}`);
    const o = item(id);
    if (!o || !groupes.has(cible)) return;
    if (zone === "barre" && !(Number.isInteger(place) && place >= 0 && place <= ongletsDe(groupes.get(cible)).length)) throw new Error(`place invalide : ${place}`);
    const depart = groupes.get(o.groupe);
    // Dans son propre groupe, ni le centre, ni un côté s'il n'a que cet onglet (AC-079-6).
    if (depart.id === cible && zone !== "barre" && (zone === "centre" || ongletsDe(depart).length === 1)) return;
    // Sur la barre de son groupe, la place avant ou après lui ne change rien (AC-200-3).
    const rang = depart.id === cible ? ongletsDe(depart).indexOf(o) : -1;
    if (zone === "barre" && (place === rang || place === rang + 1) && rang >= 0) return;
    // L'ordre d'arrivée, calculé avant que l'onglet change de groupe.
    let ordre = null;
    if (zone === "barre") {
      const autres = ongletsDe(groupes.get(cible)).filter((x) => x !== o);
      const p = rang >= 0 && place > rang ? place - 1 : place;
      ordre = [...autres.slice(0, p), o, ...autres.slice(p)];
    }
    const defilements = relever();
    let arrivee = cible;
    if (zone !== "centre" && zone !== "barre") {
      arrivee = `g${++numeroGroupe}`;
      arbre = couper(arbre, cible, zone, arrivee);
      creerGroupe(arrivee);
    }
    if (depart.id !== arrivee && actifDe(depart) === id) {
      const ids = liste.filter((x) => x.groupe === depart.id).map((x) => x.chemin);
      // Le diff part : comme à sa fermeture, l'onglet d'avant s'il est dans ce groupe, sinon le premier.
      if (o === diff) poserActif(depart, ids.includes(avantDiff) ? avantDiff : (ids[0] ?? null));
      else if (o === cmp) poserActif(depart, ids.includes(avantCmp) ? avantCmp : (ids[0] ?? (diff?.groupe === depart.id ? DIFF : null)));
      else poserActif(depart, apresFermeture(ids, id) ?? (diff?.groupe === depart.id ? DIFF : cmp?.groupe === depart.id ? CMP : null));
    }
    if (!special(o)) {
      liste.splice(liste.indexOf(o), 1);
      liste.push(o);
    }
    o.groupe = arrivee;
    if (o === diff) diff.rang = liste.filter((x) => x.groupe === arrivee).length;
    if (o === cmp) cmp.rang = null;
    if (ordre) {
      // Les onglets du groupe se partagent les mêmes places dans `liste`, dans le nouvel ordre ; le diff et la comparaison gardent leur rang.
      const propres = ordre.filter((x) => !special(x));
      const places = liste.flatMap((x, i) => (x.groupe === arrivee ? [i] : []));
      places.forEach((i, k) => (liste[i] = propres[k]));
      if (diff?.groupe === arrivee) diff.rang = ordre.filter((x) => x !== cmp).indexOf(diff);
      if (cmp?.groupe === arrivee) cmp.rang = ordre.indexOf(cmp);
    }
    passerA(arrivee);
    actif = id;
    groupes.get(arrivee).actif = id;
    retirerSiVide(depart);
    afficher();
    poser(defilements);
    for (const g of groupes.values()) {
      const a = item(actifDe(g));
      if (a?.claude) a.vue.ajuster();
    }
    window.dispatchEvent(new Event("resize"));
    zoneDe(o).vue?.focus();
    garderListe();
  }

  // ---- Sauvegarde et fermeture ----

  /** Lit le fichier `chemin` : le texte d'un fichier, ou les octets en base64 d'un classeur (REQ-262). */
  const lire = (chemin) => (estClasseur(chemin) ? lireClasseurTexte(chemin) : lireFichier(chemin));

  async function ecrire(o, texte) {
    const avant = o.envoye;
    if (ecritSeul(o)) {
      o.envoye = texte;
      garderDeSuite();
    }
    o.ecriture = (o.classeur ? ecrireClasseurTexte : ecrireFichier)(o.chemin, texte, o.version);
    const r = await o.ecriture;
    if (r.cause) o.envoye = avant; // refusé : rien n'est écrit, un envoi sans réponse d'avant reste
    // La version de base change avant la fin de l'écriture : une sauvegarde qui attendait part avec la bonne.
    if (!r.cause && !r.coupure) changerBase(o, texte, r.version);
    o.ecriture = null;
    return r;
  }

  /**
   * Écrit l'onglet. Rend `null` si c'est fait, `SANS_SUITE` si une question attend ou si le fichier a été rechargé
   * (rien n'est écrit), sinon le texte de l'échec.
   */
  async function sauvegarder(o) {
    if (o.workflow) return sauvegarderWorkflow(o);
    // Une écriture en cours finit d'abord : la suivante part avec la version qu'elle rend.
    while (o.ecriture) await o.ecriture;
    if (o.question) return SANS_SUITE;
    if ((o.whiteboard || o.kanban || o.classeur) && o.zone.illisible()) return SANS_SUITE; // Yaide n'écrit jamais dans un whiteboard, un kanban ou un classeur illisible
    const texte = o.whiteboard ? o.zone.pourEcriture() : o.zone.contenu();
    let r = await ecrire(o, texte);
    if (r.cause === "conflit" && !detruit) {
      // Le disque a changé depuis la version de base : jamais d'écrasement sans question.
      const lecture = await lire(o.chemin);
      if (detruit) return "";
      if (lecture.coupure) return TEXTE_COUPURE;
      const d = decisionDisque(o, lecture);
      if (d === "adopter") {
        changerBase(o, lecture.contenu, lecture.version);
        r = await ecrire(o, texte);
      } else if (d === "recharger" || d === "demander") {
        appliquer(o, lecture, d);
        return SANS_SUITE;
      }
    }
    if (detruit) return "";
    if (r.coupure) {
      o.modifie = resteAEcrire(o, o.zone.contenu());
      return TEXTE_COUPURE;
    }
    if (r.cause) {
      o.refus = true;
      majPoint(o);
      return `Sauvegarde impossible pour ${nomDe(o.chemin)} : ${r.message.replace(/\.$/, "")}. Vos modifications sont gardées.`;
    }
    const aRedessiner = !ecritSeul(o) || o.point || Boolean(o.avis); // une écriture automatique sans rien à montrer ne refait pas la barre
    o.refus = false;
    if (attente.delete(o)) direAttente();
    effacerAvis(o);
    surSauvegarde();
    o.zone.acquitter?.(texte);
    o.modifie = o.zone.contenu() !== texte;
    o.alerte?.remove();
    o.alerte = null;
    if (aRedessiner) afficher();
    // Écrite tout de suite : un rechargement dans les 200 ms ne doit pas retrouver la garde d'avant la sauvegarde.
    garderDeSuite();
    // Une écriture automatique ne recharge pas les aperçus HTML (jusqu'à trois par seconde) ; le dessin cité par un document est relu au prochain
    // passage du suivi (REQ-281), même sans passage d'avant : il a pu être lu avant la fin de l'écriture.
    if (ecritSeul(o)) versionsCitees.set(o.chemin, "");
    else for (const autre of liste) if (estTexte(autre)) autre.zone.rechargerApercu();
    return null;
  }

  // ---- Changements sur le disque (REQ-017) ----

  function changerBase(o, contenu, version) {
    o.disque = contenu;
    o.version = version;
    o.envoye = undefined;
    o.rev = (o.rev ?? 0) + 1;
  }

  function effacerAvis(o) {
    o.avis = null;
    o.question = null;
    o.supprime = false;
  }

  function poserQuestion(o, lecture) {
    if (o.question) {
      o.question.version = lecture.version;
      o.question.contenu = lecture.contenu;
      o.question.elements = lecture.elements;
      return;
    }
    o.supprime = false;
    const garderMa = bouton({ libelle: "Garder ma version", variante: "secondaire" });
    const prendre = bouton({ libelle: "Prendre celle du disque", variante: "secondaire" });
    const q = { version: lecture.version, contenu: lecture.contenu, elements: lecture.elements, garder: garderMa };
    o.question = q;
    o.avis = message({ texte: `${nomDe(o.chemin)} a changé sur le disque. Quelle version garder ?`, variante: "alerte", actions: [garderMa, prendre] });
    garderMa.addEventListener("click", () => {
      changerBase(o, q.contenu, q.version);
      o.modifie = o.zone.contenu() !== o.disque;
      effacerAvis(o);
      afficher();
      garderListe();
      o.zone.vue.focus();
      if (ecritSeul(o) && o.modifie) changer(o);
    });
    prendre.addEventListener("click", () => {
      changerBase(o, q.contenu, q.version);
      effacerAvis(o);
      if (o.classeur) majElements(o, q.elements);
      o.zone.remplacer(q.contenu);
      o.modifie = false;
      afficher();
      garderListe();
      o.zone.vue.focus();
    });
    afficher();
  }

  // Une cellule de tableau en saisie est validée d'abord : la décision tient compte de ce texte (REQ-153).
  function deciderDisque(o, lecture) {
    o.zone.validerSaisie?.();
    return decisionDisque(o, lecture);
  }

  function appliquer(o, lecture, decision) {
    if (decision === "adopter") {
      changerBase(o, lecture.contenu, lecture.version);
      effacerAvis(o);
      if (ecritSeul(o)) o.modifie = o.zone.contenu() !== o.disque; // le texte adopté peut être un envoi d'avant : la suite reste à écrire
    } else if (decision === "recharger") {
      changerBase(o, lecture.contenu, lecture.version);
      effacerAvis(o);
      if (o.classeur) majElements(o, lecture.elements);
      o.zone.remplacer(lecture.contenu);
      o.modifie = false;
    } else if (decision === "demander") {
      return poserQuestion(o, lecture);
    } else if (decision === "supprime") {
      if (o.supprime) return;
      effacerAvis(o);
      o.supprime = true;
      if (o.image) o.definirEtatImage("absente");
      o.avis = message({ texte: o.image ? TEXTE_IMAGE_SUPPRIMEE : TEXTE_SUPPRIME, variante: "alerte" });
    } else return;
    afficher();
    garderListe();
  }

  /** L'onglet de la question devient actif et le focus va sur « Garder ma version ». */
  function montrerQuestion(o) {
    activer(o.chemin);
    afficher();
    o.question.garder.focus();
    garderListe();
  }

  // Fichiers cités : relus seulement si leur contenu a changé (empreinte du serveur, REQ-281).
  async function suivreReferences(cites) {
    const cherches = [...new Set([...cites, ...absentsCites])];
    if (!cherches.length) return;
    const empreintes = await empreintesFichiers(cherches);
    if (!empreintes || detruit) return;
    const suite = deciderReferences(versionsCitees, empreintes, cites);
    versionsCitees = suite.suivantes;
    for (const c of suite.supprimes) oublierReference(c);
    for (const c of [...absentsCites]) {
      if (!empreintes[c]) continue;
      absentsCites.delete(c); // recréé : la liste des fichiers est relue tout de suite, la balise est de nouveau dessinée
      listeLueA = 0;
      chargerImages();
    }
    for (const c of suite.relire) relireReference(c, empreintes[c]);
  }

  async function verifierDisque() {
    const fichiers = () => liste.filter(estFichier);
    if (coupe || !pret || detruit || sondageEnCours || fichiers().length === 0) return;
    sondageEnCours = true;
    try {
      const instantane = new Map(fichiers().map((o) => [o, o.rev]));
      const cites = new Set(fichiers().flatMap((o) => (o.zone?.majImages && estMarkdown(o.chemin) && o.zone.contenu && fichiersProjet ? [...fichiersCites(o.zone.contenu(), o.chemin, fichiersProjet)] : [])));
      await suivreReferences(cites);
      const versions = await versionsFichiers(fichiers().map((o) => o.chemin));
      if (!versions || detruit) return;
      const inchange = (o) => liste.includes(o) && o.rev === instantane.get(o) && !o.ecriture;
      for (const o of instantane.keys()) {
        if (detruit) return;
        if (!inchange(o)) continue;
        const v = versions[o.chemin];
        if (v === undefined) continue;
        if (v === null) {
          appliquer(o, null, "supprime");
          continue;
        }
        if (o.image) {
          // Une image ne se lit pas : seule sa version compte, la route répond `no-store`.
          const revient = o.supprime;
          if (revient) {
            effacerAvis(o);
            afficher();
          }
          if (revient || (o.version !== undefined && v !== o.version)) {
            const jeton = await jetonApercu();
            if (jeton) o.changerSource(adresseApercu(jeton, o.chemin) + "?v=" + encodeURIComponent(v));
          }
          o.version = v;
          continue;
        }
        if (o.supprime) {
          effacerAvis(o);
          afficher();
        }
        if (v === o.version || v === o.question?.version) continue;
        const lecture = await lire(o.chemin);
        if (detruit || !inchange(o)) continue;
        appliquer(o, lecture, deciderDisque(o, lecture));
      }
    } finally {
      sondageEnCours = false;
    }
  }

  function planifierDisque() {
    minuteurDisque = setTimeout(async () => {
      await verifierDisque();
      if (!detruit) planifierDisque();
    }, INTERVALLE_DISQUE);
  }

  function mettreEnAttente(o) {
    attente.add(o);
    direAttente();
    garderListe();
  }

  /** Un changement d'un onglet automatique : écrit tout de suite, ou au retour de la connexion. Rien tant qu'une question attend. */
  function changer(o) {
    if (o.question) return;
    if (!coupe) return void ecrireSeul(o);
    mettreEnAttente(o);
    majPoint(o);
  }

  /**
   * Une seule boucle par onglet : écrit tant que le texte diffère du disque (ou que le fichier a été supprimé),
   * `INTERVALLE_ECRITURE` au moins après le départ précédent, sans attendre si l'onglet se ferme (`o.presse`).
   * S'arrête sur une question ou un échec. `forcer` : la première écriture part même sans différence.
   * `o.boucle` est tenue jusqu'à la fin de la boucle.
   */
  async function ecrireSeul(o, forcer = false) {
    if (o.boucle) return;
    let finir;
    o.boucle = new Promise((fin) => (finir = fin));
    while (!detruit && liste.includes(o) && !o.question && (forcer || o.supprime || o.zone.contenu() !== o.disque)) {
      const reste = (o.depart ?? -Infinity) + INTERVALLE_ECRITURE - Date.now();
      if (reste > 0 && !o.presse) {
        await new Promise((suite) => {
          o.reveiller = suite;
          setTimeout(suite, reste);
        });
        continue;
      }
      forcer = false;
      o.depart = Date.now();
      if (await sauvegarderEtDire(o, true)) break;
    }
    o.boucle = null;
    finir();
  }

  /** Ferme un onglet automatique à la fin de son écriture (AC-295-12) ; un refus, une coupure ou une question le gardent, actif. */
  async function ecrirePuisFermer(o) {
    o.presse = true;
    o.reveiller?.();
    while (o.ecriture) await o.ecriture; // un Ctrl+S parti hors de la boucle
    ecrireSeul(o);
    await o.boucle;
    o.presse = false;
    o.fermeture = null;
    if (detruit) return "annulé";
    if (!liste.includes(o)) return "fermé";
    if (!o.question && !o.refus && !attente.has(o) && !o.supprime && o.zone.contenu() === o.disque) {
      retirer(o.chemin);
      return "fermé";
    }
    if (o.question) montrerQuestion(o);
    else {
      activer(o.chemin);
      afficher();
    }
    return "annulé";
  }

  /** Lance les Ctrl+S en attente. */
  function executerAttente() {
    const a = [...attente];
    attente.clear();
    direAttente();
    garderListe(); // « Ctrl+S en attente » ne reste pas gardé
    for (const o of a) {
      if (ecritSeul(o)) ecrireSeul(o, true);
      else sauvegarderEtDire(o);
    }
  }

  /** Écrit et dit l'échec ; le rend. `seul` : écriture automatique, sans message de réussite, le refus dit une seule fois. */
  async function sauvegarderEtDire(o, seul = false) {
    const avant = o.disque;
    const dejaDit = o.refus;
    const echec = await sauvegarder(o);
    if (!echec) {
      // REQ-124 : seulement si le texte écrit diffère de celui d'avant.
      if (!seul && !detruit && !o.workflow && o.disque !== avant) surCtrlS(o.chemin);
      return;
    }
    if (echec === SANS_SUITE) {
      garderListe(); // refus du serveur : la question remplace le Ctrl+S
      return echec;
    }
    if (o.workflow) {
      // Pas d'attente du retour : le message en haut de l'onglet le dit (V-017) ; le point reste.
      o.erreurWf = message({ texte: echec, variante: "erreur" });
      return afficher();
    }
    if (echec === TEXTE_COUPURE) {
      mettreEnAttente(o);
      majPoint(o);
      // La coupure n'est pas encore détectée (ou le retour a été trop bref) : sans changement d'état, personne ne relancerait.
      setTimeout(() => {
        if (!detruit && !coupe && attente.has(o)) executerAttente();
      }, DELAI_DETECTION);
      return echec;
    }
    if (!(seul && dejaDit)) {
      o.alerte?.remove();
      o.alerte = dire({ texte: echec, variante: "alerte", fermable: true });
    }
    return echec;
  }

  // REQ-118 : le formatage ne s'applique qu'à un fichier de l'éditeur dont le type sait se formater.
  const langageFormatable = () => {
    const o = trouver(actif);
    if (!o || !estTexte(o) || o.whiteboard || o.kanban || o.classeur) return null;
    const langage = langagePourFichier(nomDe(o.chemin));
    return formatable(langage) ? langage : null;
  };
  const ongletExportable = () => {
    const o = trouver(actif);
    return o && estTexte(o) && !o.whiteboard && !o.kanban && !o.classeur ? o : null;
  };
  const ongletMarkdown = () => {
    const o = ongletExportable();
    return o && estMarkdown(o.chemin) ? o : null;
  };
  // Aller à la définition, à l'implémentation, au type (REQ-226) : l'onglet actif est un onglet de code relié à son serveur.
  const ongletCode = () => {
    const o = trouver(actif);
    return o && lsp?.relie(o.lsp) && o.zone.vue ? o : null;
  };
  function allerCode(genre) {
    const o = ongletCode();
    if (!o) return;
    o.zone.vue.focus();
    aller(o.zone.vue, genre);
  }
  // Trouver toutes les références (REQ-227) : la demande part à `surReferences({ identifiant, attente })`, `attente` donnant `[{ chemin, ligne, colonne, texte, debut, fin }]` (chemins du projet, texte de chaque ligne).
  const racinesDuProjet = () => [cheminProjet, ...listerWorktrees().map((w) => w.chemin)].filter(Boolean);
  async function avecTextes(refs) {
    const textes = new Map();
    await Promise.all(
      [...new Set(refs.map((r) => r.chemin))].map(async (absolu) => {
        const chemin = depuisProjet(absolu, cheminProjet);
        const ouvert = trouver(chemin);
        if (ouvert && estTexte(ouvert) && ouvert.zone.contenu) return textes.set(absolu, ouvert.zone.contenu().split("\n"));
        const lecture = await lireFichier(chemin);
        if (lecture.coupure) throw Object.assign(new Error("Connexion perdue."), { coupure: true });
        textes.set(absolu, lecture.contenu === undefined ? [] : lecture.contenu.split("\n"));
      }),
    );
    return refs.map((r) => {
      const brut = textes.get(r.chemin)[r.ligne - 1] ?? "";
      const texte = brut.trimStart();
      const retrait = brut.length - texte.length;
      const debut = Math.max(0, r.colonne - 1 - retrait);
      return { chemin: depuisProjet(r.chemin, cheminProjet), ligne: r.ligne, colonne: r.colonne, texte, debut, fin: Math.min(texte.length, r.finColonne ? r.finColonne - 1 - retrait : debut) };
    });
  }
  function referencesCode(o = ongletCode()) {
    if (!o || ongletCode() !== o) return;
    const r = references(o.zone.vue, (c) => racinesDuProjet().some((base) => estSous(c, base)));
    if (r) surReferences({ identifiant: r.identifiant, attente: r.attente.then(avecTextes) });
  }
  // Renommer le symbole (REQ-230) : le dialogue « Renommer » pour l'identifiant sous le curseur de l'onglet de code.
  function renommerCode(o = ongletCode()) {
    if (!o || ongletCode() !== o || !peutRenommer(o.zone.vue)) return;
    renommerSymbole({ vue: o.zone.vue, lsp, dansProjet: (c) => racinesDuProjet().some((base) => estSous(c, base)), relatif: (c) => depuisProjet(c, cheminProjet) ?? c });
  }
  // Actions de code (REQ-231) et organiser les imports (REQ-232) de l'onglet de code relié dont le serveur propose des actions.
  function actionsCode(o = ongletCode()) {
    if (!o || ongletCode() !== o) return;
    actionsDeCode({ vue: o.zone.vue, lsp });
  }
  function organiserCode(o = ongletCode()) {
    if (!o || ongletCode() !== o) return;
    organiserImports({ vue: o.zone.vue, lsp });
  }
  // Menu « Actions sur le code » (REQ-240) : clic droit dans le texte, Menu ou Maj+F10, d'un onglet de code relié ; la gouttière et les autres onglets gardent le menu du navigateur.
  function ouvrirMenuDuCode(o, position) {
    const vue = o.zone.vue;
    const capacites = {
      renommer: peutRenommer(vue),
      actions: peutActions(vue),
      formaterDocument: ongletFormatable(false) === o,
      formaterSelection: ongletFormatable(true) === o,
    };
    const agir = {
      definition: () => allerCode("definition"),
      implementation: () => allerCode("implementation"),
      type: () => allerCode("type"),
      references: () => (vue.focus(), referencesCode(o)),
      renommer: () => renommerCode(o),
      "actions-code": () => actionsCode(o),
      "organiser-imports": () => organiserCode(o),
      formater: () => formaterCode(false),
      "formater-selection": () => formaterCode(true),
    };
    ouvrirMenuCode({ vue, position, capacites, agir: (id) => agir[id]() });
  }
  function brancherMenuCode(o) {
    const contenu = o.zone.vue.contentDOM;
    if (!contenu) return;
    let clavier = false; // le navigateur envoie aussi `contextmenu` après Menu ou Maj+F10 : une seule ouverture
    contenu.addEventListener("contextmenu", (e) => {
      if (ongletCode() !== o) return;
      e.preventDefault();
      if (clavier) return;
      const vue = o.zone.vue;
      const { from, to } = vue.state.selection.main;
      const pos = vue.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      if (pos !== null && !(from !== to && pos >= from && pos <= to)) vue.dispatch({ selection: { anchor: pos } });
      vue.focus();
      ouvrirMenuDuCode(o, { x: e.clientX, y: e.clientY });
    });
    contenu.addEventListener("keydown", (e) => {
      const menuTouche = e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);
      if (!menuTouche || ongletCode() !== o) return;
      e.preventDefault();
      clavier = true;
      setTimeout(() => (clavier = false), 400);
      ouvrirMenuDuCode(o);
    });
  }
  /** Le fichier `ecrit` (chemin absolu) s'ouvre dans un onglet (ou son onglet devient actif) ; rend l'éditeur, ou `null` après un toast de refus. */
  async function afficherFichier(ecrit) {
    const chemin = depuisProjet(ecrit, cheminProjet);
    if (chemin === undefined) return null;
    if (!trouver(chemin)) {
      const lecture = await lireFichier(chemin);
      if (detruit) return null;
      if (lecture.coupure || lecture.cause) {
        dire({ texte: texteRefusLecture(lecture, ecrit), variante: "alerte", fermable: true });
        return null;
      }
      ouvrir({ chemin, contenu: lecture.contenu, version: lecture.version });
    } else ouvrir({ chemin });
    return trouver(chemin)?.zone.vue ?? null;
  }
  lsp?.definirAffichage?.(afficherFichier);
  lsp?.definirProjet?.(cheminProjet);

  // REQ-233 : l'onglet de code relié dont le serveur sait formater le document, ou une plage (`selection`).
  const ongletFormatable = (selection) => {
    const o = ongletCode();
    return o && (selection ? peutFormaterPlage : peutFormaterServeur)(o.zone.vue) ? o : null;
  };
  const peutFormaterDocument = () => langageFormatable() !== null || ongletFormatable(false) !== null;
  let alerteFormatage = null;
  function retirerAlerteFormatage() {
    alerteFormatage?.remove();
    alerteFormatage = null;
  }
  // Formatage par le serveur : une seule modification, le curseur suivi, le focus dans l'éditeur ; réponse vide, rien ; refus, le bandeau.
  async function formaterCode(selection) {
    const o = ongletFormatable(selection);
    if (!o) return;
    const vue = o.zone.vue;
    vue.focus({ preventScroll: true });
    try {
      const { client, mapping, edition } = await formaterParServeur(vue, selection);
      if (detruit) return;
      retirerAlerteFormatage();
      await lsp.appliquerAuServeur(client, edition, mapping);
    } catch (e) {
      if (detruit) return;
      retirerAlerteFormatage();
      if (e?.coupure) toastEchec("Formatage impossible", e);
      else alerteFormatage = dire({ texte: `Formatage impossible : ${String(e?.message ?? e).replace(/\.$/, "")}.`, variante: "erreur", fermable: true });
    }
    vue.focus({ preventScroll: true });
  }
  function formater() {
    const langage = langageFormatable();
    if (!langage) return void formaterCode(false);
    const vue = trouver(actif).zone.vue;
    retirerAlerteFormatage();
    const r = formaterTexte(vue.state.doc.toString(), langage);
    if (r.erreur) {
      alerteFormatage = dire({ texte: `Formatage impossible : ce ${r.erreur.toUpperCase()} n'est pas valide.`, variante: "alerte", fermable: true });
    } else if (r.texte !== vue.state.doc.toString()) {
      vue.dispatch({ changes: { from: 0, to: vue.state.doc.length, insert: r.texte }, selection: { anchor: 0 }, scrollIntoView: true });
    }
    vue.focus();
  }
  const formaterSelection = () => formaterCode(true);

  const fermer = (chemin) => {
    const agentActif = actif === chemin && trouver(chemin)?.conversationAgent;
    const avant = groupes.size;
    const issue = fermerOnglet(chemin, false);
    // L'onglet Agent actif fermé, ou son groupe disparu : le focus était sur la barre, il va dans l'onglet actif du groupe courant
    // (le voisin du groupe disparu), ou sur « Ouvrir un fichier ».
    if (trouver(chemin) || (chemin === CMP && cmp)) {
      // Fichier modifié : le dialogue décide, et le focus suit sa fermeture.
      issue.then((r) => r === "fermé" && !detruit && groupes.size < avant && focusActif());
      return;
    }
    if (!agentActif && groupes.size === avant) return;
    focusActif();
  };

  /**
   * Ferme un onglet, avec le dialogue de REQ-014 s'il est modifié. Rend une promesse de l'issue :
   * `fermé`, `annulé` ou `échec` (dans une série, une sauvegarde impossible ferme le dialogue et affiche un bandeau).
   */
  function fermerOnglet(chemin, serie) {
    if (chemin === DIFF) {
      fermerDiff();
      return Promise.resolve("fermé");
    }
    if (chemin === CMP) {
      if (!cmp) return Promise.resolve("fermé");
      return cmp.el.confirmerFermeture().then((issue) => {
        if (issue === "fermé" && !detruit) fermerComparaison();
        return issue;
      });
    }
    const o = trouver(chemin);
    if (!o) return Promise.resolve("fermé");
    if (o.claude && coupe) {
      refuserArret();
      return Promise.resolve("annulé");
    }
    if (o.fermeture) return o.fermeture;
    if (o.question) {
      montrerQuestion(o);
      return Promise.resolve("annulé");
    }
    // Automatique et rien à dire : pas de dialogue. Un fichier supprimé qui attend un nouveau changement garde le sien.
    if (aEcrire(o) && !pasEcrit(o) && (!o.supprime || o.boucle || o.ecriture)) return (o.fermeture = ecrirePuisFermer(o));
    if (!o.modifie) {
      retirer(chemin);
      return Promise.resolve("fermé");
    }
    return questionSauvegarde({
      nom: o.workflow ? o.nom : nomDe(chemin),
      surFermeture: () => retirer(chemin),
      sauvegarder: async () => {
        const echec = await sauvegarder(o);
        if (detruit) return { fin: "annulé" };
        if (echec === SANS_SUITE) {
          if (o.question) montrerQuestion(o);
          return { fin: "annulé" };
        }
        if (echec && serie) {
          o.alerte?.remove();
          o.alerte = dire({ texte: echec, variante: "alerte", fermable: true });
          return { fin: "échec" };
        }
        return echec;
      },
    });
  }

  // ---- Menu des onglets et série de fermetures (REQ-061) ----

  /** Onglets de la barre du groupe `groupe`, dans l'ordre de la barre. */
  const ordreDe = (groupe) => (groupes.has(groupe) ? ongletsDe(groupes.get(groupe)).map(idDe) : []);
  const existe = (id) => Boolean(item(id));

  // Sans connexion, la session ne peut pas s'arrêter : l'onglet Claude reste (design.md, coupure).
  const refuserArret = () => dire({ texte: TEXTE_COUPURE, variante: "alerte", fermable: true });

  /** Ferme `ids` : d'abord les onglets sans modification, sans question ; puis chaque onglet modifié, un dialogue à la fois. */
  async function fermerSerie(ids, vise) {
    const groupeVise = item(vise)?.groupe;
    // Leur écriture est en cours au début de la série : un refus arrivé avant leur tour l'arrête aussi, sans dialogue (AC-295-12).
    const enEcriture = new Set(ids.map(trouver).filter((o) => o && aEcrire(o) && !pasEcrit(o)));
    let refus = false;
    for (const id of ids) {
      if (id === DIFF) fermerDiff();
      else if (id === CMP) {
        if (cmp && !cmp.el.modifie()) fermerComparaison();
      } else if (trouver(id)?.claude && coupe) refus = true;
      else if (trouver(id) && !trouver(id).modifie && !trouver(id).question && !aEcrire(trouver(id))) retirer(id);
    }
    if (refus) refuserArret();
    let arret = null;
    for (const id of ids) {
      const o = id === DIFF || id === CMP ? null : trouver(id);
      if (id !== CMP && (!o || o.question || o.claude)) continue;
      if (id === CMP && !cmp) continue;
      activer(id);
      afficher();
      if ((enEcriture.has(o) && (o.refus || attente.has(o))) || (await fermerOnglet(id, true)) !== "fermé") {
        arret = id;
        break;
      }
      if (detruit) return;
    }
    if (detruit) return;
    // Barre vidée : le groupe a disparu et son voisin est courant, avec son onglet actif.
    if (groupes.has(groupeVise)) {
      const reste = ordreDe(groupeVise);
      const apres = arret && existe(arret) ? arret : existe(vise) ? vise : (reste[0] ?? null);
      if (apres === null) poserActif(groupes.get(groupeVise), null);
      else activer(apres);
    }
    afficher();
    garderListe();
    focusActif();
  }

  function ouvrirMenu(id, position) {
    if (!existe(id)) return;
    dernierGeste++;
    activer(id);
    afficher();
    const onglet = groupes.get(courant).barre.querySelector("[role=tab][aria-selected=true]");
    onglet?.focus();
    const x = item(id);
    const libelle = id === DIFF ? (diff.nomDonne ?? nomDiffOrigine()) : id === CMP ? (cmp.nomDonne ?? nomOnglet(cmp.el.commit())) : nomComplet(nomsOnglets().get(x));
    const nomOrigine = id === DIFF ? nomDiffOrigine() : id === CMP ? nomOnglet(cmp.el.commit()) : nomComplet(nomsOrigine().get(x));
    const renommer = {
      libelle: "Renommer l'onglet…",
      surChoix: () =>
        renommerOnglet({
          nom: libelle,
          nomOrigine,
          surRenommer: (nom) => {
            x.nomDonne = nom;
            if (x.conversationAgent) x.zone.setAttribute("aria-label", nomOngletAgent(x));
            afficher();
            garderListe();
          },
          focusRetour: () => groupes.get(courant).barre.querySelector("[role=tab][aria-selected=true]"),
        }),
    };
    const tous = ordreDe(item(id).groupe);
    const commandes = [];
    if (tous.length >= 2) commandes.push({ libelle: "Fermer les autres onglets", surChoix: () => fermerSerie(tous.filter((y) => y !== id), id) });
    commandes.push({ libelle: "Fermer tous les onglets", surChoix: () => fermerSerie(tous, id) });
    menu({ nom: `Actions sur ${libelle}`, groupes: [[renommer], commandes], ...(position ? { position } : { ancre: onglet }), surFermeture: () => {} });
  }

  // Ctrl+S, partout sauf dans un shell : le dialogue du navigateur ne s'ouvre jamais.
  const surTouche = (e) => {
    // REQ-159 : Ctrl+F (Cmd+F sur macOS) cherche dans l'éditeur d'un onglet markdown ou CSV (REQ-160) ou dans un whiteboard lisible (REQ-161) ; ailleurs, la recherche du navigateur reste.
    // REQ-207 : Ctrl+H (Ctrl aussi sur macOS) ouvre la recherche avec le remplacement dans tout onglet de fichier ; Ctrl+F y revient au champ quand elle est ouverte.
    const f = correspond(e, "rechercher");
    const h = correspond(e, "remplacer");
    if (f || h) {
      const o = trouver(actif);
      const z = o?.zone;
      const cherchable = /\.(md|markdown|csv)$/i.test(o?.chemin ?? "") || (o && estWhiteboard(o.chemin)) || z?.recherche?.etat().ouvert;
      if (z?.recherche && (h || cherchable) && (z.vue.dom?.contains(e.target) || z.tableurContient?.(e.target)) && !document.querySelector("[role=dialog], dialog[open]")) {
        e.preventDefault();
        z.recherche.ouvrir(h ? { remplacement: true } : undefined);
      }
      return;
    }
    const s = correspond(e, "enregistrer");
    if (!s || e.target.closest?.(".terminal")) return;
    e.preventDefault();
    if (document.querySelector("[role=dialog], dialog[open]")) return;
    if (actif === CMP && cmp) {
      cmp.el.enregistrer().then((echec) => echec && !detruit && dire({ texte: echec, variante: "alerte", fermable: true }));
      return;
    }
    const o = trouver(actif);
    if (o?.workflow) {
      if (!o.zone.illisible()) sauvegarderEtDire(o);
      return;
    }
    if (!o || !estTexte(o)) return;
    if (o.question) return montrerQuestion(o);
    if (coupe) mettreEnAttente(o);
    else sauvegarderEtDire(o);
  };
  document.addEventListener("keydown", surTouche);

  // ---- Retour : onglets gardés ----

  const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));

  /** Lit le fichier d'un onglet gardé ; tant que le serveur ne répond pas, on réessaie : rien n'est effacé. */
  async function lireGarde(g) {
    for (;;) {
      const lecture = await lire(g.chemin);
      if (detruit || decider(g, lecture) !== "reessayer") return lecture;
      await attendre(1500);
    }
  }

  /** Lit le workflow d'un onglet gardé par la route des workflows ; tant que le serveur ne répond pas, on réessaie. */
  async function lireGardeWorkflow(g) {
    for (;;) {
      const lecture = await lireWorkflow(g.workflow);
      if (detruit || !lecture.coupure) return lecture;
      await attendre(1500);
    }
  }

  /** Pose la disposition gardée : un groupe par feuille, chacun avec son onglet actif, et le groupe courant. */
  function installerDisposition({ arbre: gardee, courant: gardeCourant }) {
    const ids = feuilles(gardee).map((f) => f.id);
    groupes.get(courant).actif = actif;
    for (const id of ids) if (!groupes.has(id)) creerGroupe(id);
    for (const id of [...groupes.keys()]) if (!ids.includes(id)) groupes.delete(id);
    for (const f of feuilles(gardee)) groupes.get(f.id).actif = f.actif;
    arbre = gardee;
    numeroGroupe = Math.max(numeroGroupe, ...ids.map((id) => (/^g\d+$/.test(id) ? Number(id.slice(1)) : 0)));
    courant = gardeCourant;
    actif = groupes.get(courant).actif;
    // Ce que l'utilisateur a ouvert pendant la lecture, dans un groupe qui n'existe plus, va dans le groupe courant.
    for (const x of [...liste, ...[diff, cmp].filter(Boolean)]) if (!groupes.has(x.groupe)) x.groupe = courant;
  }

  async function restaurer() {
    const gardes = await retrouver();
    const instance = claude && gardes.liste.some((g) => g.claude) ? (await listeShells())?.instance : undefined;
    // Yaide relancé : chaque onglet Claude gardé avec sa session en demande la reprise, avec les autres lectures (REQ-216).
    const reprisesEnCours = gardes.liste.map((g) => (g.claude && instance && g.instance && g.instance !== instance && typeof g.session === "string" ? relancerClaude({ environnement: g.environnement, reprise: g.session }) : null));
    const lus = await Promise.all(gardes.liste.map((g) => (g.claude || g.opencode || g.conversationAgent ? null : g.workflow ? lireGardeWorkflow(g) : estImage(g.chemin) ? null : lireGarde(g))));
    const jeton = gardes.liste.some((g) => g.chemin && estImage(g.chemin)) ? await jetonApercu() : null;
    const reprises = await Promise.all(reprisesEnCours);
    if (detruit) return;
    lectures--;
    // Un onglet repris prend le nouvel id ; sans reprise (refus, coupure, garde d'avant cette version) il garde son ancienne instance et est retiré plus bas.
    const gardesLues = gardes.liste;
    gardes.liste = gardes.liste.map((g, i) => (reprises[i]?.id === undefined ? g : { ...g, id: reprises[i].id, session: reprises[i].session, instance }));
    const aVerifier = [];
    let precedent = null;
    const prefere = actif === DIFF || actif === CMP || trouver(actif) ? actif : null; // choisi par l'utilisateur pendant la lecture
    const dejaLa = new Set(liste);
    installerDisposition(gardes.disposition);
    // L'onglet repris a un nouvel id : l'onglet actif des groupes le suit.
    const anciens = new Map(reprises.flatMap((r, i) => (r?.id === undefined ? [] : [[CLAUDE + gardesLues[i].id, CLAUDE + r.id]])));
    for (const g of groupes.values()) if (anciens.has(g.actif)) g.actif = anciens.get(g.actif);
    actif = groupes.get(courant).actif;
    gardes.liste.forEach((g, i) => {
      if (g.claude && !claude) {
        cachees.push({ garde: g, apres: precedent });
        return;
      }
      if (g.conversationAgent && !agents) {
        cachees.push({ garde: g, apres: precedent });
        return;
      }
      if (!g.claude) precedent = cleGarde(g);
      if (g.conversationAgent) {
        if (!trouver(AGENT + g.numero)) creerAgent(g);
        return;
      }
      if (g.opencode) {
        if (!trouver(OPENCODE + g.id)) creerOpencode(g);
        return;
      }
      if (g.claude) {
        // Yaide relancé : ses sessions n'existent plus. Sans réponse du serveur, la vue se rebranche ou découvre la disparition.
        if (g.instance && instance && g.instance !== instance) return;
        precedent = cleGarde(g);
        if (!trouver(CLAUDE + g.id)) creerClaude(g);
        return;
      }
      if (trouver(g.chemin)) return;
      if (g.workflow) {
        // Absent ou abîmé depuis : l'onglet n'est pas rouvert.
        if (lus[i].workflow) creerWorkflow({ fichier: g.workflow, doc: lus[i].workflow, brouillon: g.texte });
        return;
      }
      if (estImage(g.chemin)) {
        creerImage(g.chemin, jeton);
        return;
      }
      const r = lus[i];
      const decision = decider(g, r);
      const apercu = Boolean(g.apercu);
      const hybride = Boolean(g.hybride);
      let o;
      if (decision === "creer") {
        // Un brouillon garde sa version de base : si le disque a changé pendant l'absence, la question est posée.
        const brouillon = typeof g.texte === "string" && typeof g.base === "string" && typeof g.version === "string" && g.texte !== r.contenu;
        o = creer({ chemin: g.chemin, contenu: brouillon ? g.base : r.contenu, version: brouillon ? g.version : r.version, texte: g.texte, elements: r.elements, apercu, hybride });
        if (brouillon && typeof g.envoye === "string") o.envoye = g.envoye;
      } else if (decision === "recreer") o = creer({ chemin: g.chemin, contenu: "", texte: g.texte, apercu, hybride });
      if (o) aVerifier.push([o, r]);
      if (o && g.attente) attente.add(o);
    });
    for (const g of gardes.liste) {
      const o = typeof g.nomDonne === "string" && g.nomDonne !== "" ? trouver(cleGarde(g)) : undefined;
      if (o && !dejaLa.has(o)) o.nomDonne = g.nomDonne;
    }
    direAttente();
    // Chaque onglet revient dans son groupe s'il existe, sinon dans le groupe courant ; un groupe sans onglet disparaît.
    for (const g of gardes.liste) {
      const o = trouver(cleGarde(g));
      if (o && !dejaLa.has(o)) o.groupe = groupes.has(g.groupe) ? g.groupe : courant;
    }
    for (const f of feuilles(arbre)) retirerSiVide(groupes.get(f.id));
    for (const g of groupes.values()) if (!ongletsDe(g).some((x) => idDe(x) === g.actif)) g.actif = ongletsDe(g).map(idDe)[0] ?? null;
    actif = groupes.get(courant).actif;
    if (prefere !== null) activer(prefere);
    pret = true;
    for (const [o, r] of aVerifier) appliquer(o, r, deciderDisque(o, r));
    afficher();
    garderListe();
    if (!coupe) executerAttente();
    // Un onglet automatique revenu avec un texte que le disque n'a pas (un fichier supprimé attend un nouveau changement).
    for (const [o] of aVerifier) if (ecritSeul(o) && o.modifie && !o.supprime) changer(o);
    planifierDisque();
    if (actif && document.activeElement === document.body) {
      // Un onglet Claude reçoit le focus, pas son terminal : Entrée l'y met (AC-068-17).
      if (trouver(actif)?.claude) groupes.get(courant).barre.querySelector("[role=tab][aria-selected=true]")?.focus();
      else trouver(actif)?.zone.vue.focus();
    }
  }

  afficher();
  return {
    barre,
    fil,
    /** Le focus va dans l'onglet actif du groupe courant, ou sur « Ouvrir un fichier » (repli des toasts). */
    focusActif,
    code,
    /** Zone de la question de l'onglet actif du premier groupe (C-003 dans `questionOnglet`). */
    question: questionOnglet,
    /** Arbre des groupes, feuilles `{ id, ongletsFichiers, questionOnglet, fil, code }`. */
    groupes: () => arbreComplet(),
    /** Les zones de question de tous les groupes. */
    questions: () => [...groupes.values()].map((g) => g.questionOnglet),
    deplacer,
    ouvrirCitee,
    /** Une lecture de fichier commence (`oui`, rend son numéro de geste) ou se termine. */
    lecture(oui) {
      lectures = Math.max(0, lectures + (oui ? 1 : -1));
      afficher();
      if (oui) return ++dernierGeste;
    },
    /** "connecte" ou "coupe" : au retour, les Ctrl+S mis en attente s'exécutent. */
    definirEtat(etat) {
      coupe = etat === "coupe";
      if (!coupe) oublierJetonApercu();
      for (const o of liste) if (estFichier(o) && !(o.sansJeton && !coupe)) o.zone.definirCoupe(coupe);
      if (coupe) return;
      lsp?.retourConnexion();
      for (const o of liste) if (o.sansJeton) reprendreImage(o);
      executerAttente();
      verifierDisque();
    },
    /** Pose les statuts git (`Map` chemin -> `{ lettre, mot }`) ; la barre n'est refaite que si un onglet change. */
    definirStatuts(nouveaux) {
      const avant = liste.map((o) => statutOnglet(o.chemin)).join();
      statuts = nouveaux;
      if (liste.map((o) => statutOnglet(o.chemin)).join() !== avant) afficher();
    },
    ouvrir,
    ouvrirClaude,
    ouvrirAgent,
    /** Vrai si la conversation `id` est dans un onglet Agent (toast d'accord attendu, REQ-291). */
    conversationDansUnOnglet: (id) => liste.some((x) => x.conversationAgent && x.conversation === id),
    relireReglagesAgents,
    ouvrirOpencode,
    ouvrirWorkflow,
    workflowModifie,
    empreinteWorkflow,
    relireWorkflow,
    etatWorkflow,
    workflowSupprime,
    ouvrirDiff,
    fermerDiff,
    /** Écrit la garde des onglets tout de suite (REQ-297) ; rend faux si l'écriture a échoué alors qu'un texte n'est pas sauvegardé. */
    garder: async () => (await garderDeSuite()) !== undefined || !liste.some((o) => o.modifie || o.envoye !== undefined), // `ecrire` rend `undefined` en cas d'échec
    /** Vrai si un message non envoyé d'une conversation, ou la comparaison modifiée, serait perdu par un rechargement (REQ-297). */
    saisieNonGardee: () => Boolean(cmp?.el.modifie()) || liste.some((o) => (o.conversationAgent || o.opencode) && o.zone.querySelector(".agent-saisie textarea, .session-saisie textarea")?.value.trim()),
    ouvrirComparaison,
    /** Hash du commit de l'onglet de comparaison ouvert, ou null (REQ-276). */
    comparaisonOuverte: () => cmp?.el.commit().hash ?? null,
    /** Relit la liste des fichiers de l'onglet de comparaison, sans bouger sa sélection (REQ-276). */
    relireComparaison: () => cmp?.el.relire(),
    /** Vrai si l'onglet actif est un fichier JSON ou XML (REQ-118). */
    peutFormater: peutFormaterDocument,
    /** Vrai si l'onglet actif est un onglet de code relié à un serveur qui sait formater une plage (REQ-233). */
    peutFormaterSelection: () => ongletFormatable(true) !== null,
    formaterSelection,
    /** Vrai si l'onglet actif est un fichier texte de l'éditeur (REQ-177). */
    peutExporter: () => ongletExportable() !== null,
    /** Vrai si l'onglet actif est un markdown de l'éditeur (REQ-260). */
    peutExporterHtml: () => ongletMarkdown() !== null,
    /** `{ chemin, texte, focus }` de l'onglet actif : le texte affiché à l'instant, enregistré ou non (REQ-177) ; null sans fichier texte. */
    pourExport() {
      const o = ongletExportable();
      return o && { chemin: o.chemin, texte: o.zone.vue.state.doc.toString(), focus: () => o.zone.vue.focus() };
    },
    /** Vrai si l'onglet actif est un onglet de code relié à son serveur de langage (REQ-226). */
    peutAllerCode: () => ongletCode() !== null,
    /** Vrai si l'onglet actif est un onglet de code relié à un serveur qui sait renommer (REQ-230). */
    peutRenommer: () => {
      const o = ongletCode();
      return o !== null && peutRenommer(o.zone.vue);
    },
    /** Ouvre le dialogue « Renommer » pour l'identifiant sous le curseur de l'onglet actif (REQ-230) ; sans identifiant, rien. */
    renommer: () => renommerCode(),
    /** Vrai si l'onglet actif est un onglet de code relié à un serveur qui propose des actions de code (REQ-231, REQ-232). */
    peutActions: () => {
      const o = ongletCode();
      return o !== null && peutActions(o.zone.vue);
    },
    /** Ouvre le menu « Actions de code » sous la ligne du curseur de l'onglet actif (REQ-231). */
    actionsCode: () => actionsCode(),
    /** Organise les imports de l'onglet actif, sans menu (REQ-232). */
    organiserImports: () => organiserCode(),
    /** `genre` : `definition`, `implementation` ou `type` : agit à la place du curseur de l'onglet actif, le focus dans son éditeur (REQ-226). */
    allerCode,
    /** Symboles du fichier de l'onglet actif (REQ-228) : `null` sans serveur relié, sinon une promesse de `[{ nom, parent, sorte, ligne, colonne }]`. */
    symbolesFichier: () => {
      const o = ongletCode();
      return o ? lsp.symbolesFichier(o.lsp) : null;
    },
    /** Symboles du projet pour `texte` (REQ-228) : `null` sans serveur, sinon une promesse de `[{ nom, chemin (du projet), absolu, sorte, ligne, colonne }]`, hors du projet exclus. */
    symbolesProjet: (texte) => {
      const r = lsp?.symbolesProjet(trouver(actif)?.chemin, texte, (c) => racinesDuProjet().some((base) => estSous(c, base)));
      return r && r.then((l) => l.map((s) => ({ ...s, absolu: s.chemin, chemin: depuisProjet(s.chemin, cheminProjet) ?? s.chemin })));
    },
    /** Le curseur va au début du symbole `{ ligne, colonne, absolu? }` (dans l'onglet actif sans `absolu`, sinon dans son onglet, ouvert au besoin), le focus dans l'éditeur (REQ-228). */
    async allerSymbole({ ligne, colonne, absolu }) {
      if (absolu && !(await afficherFichier(absolu))) return;
      const zone = trouver(actif)?.zone;
      if (!zone?.vue) return;
      zone.aller(ligne + 1, colonne + 1);
      zone.vue.focus();
    },
    /** Trouve toutes les références de l'identifiant sous le curseur de l'onglet actif (REQ-227), le focus dans son éditeur. */
    references() {
      ongletCode()?.zone.vue.focus();
      referencesCode();
    },
    /** Met en forme le texte de l'onglet actif en une seule modification, ou dit pourquoi c'est impossible. */
    formater,
    /** Chemin du fichier dont le diff est ouvert, ou null. */
    diffOuvert: () => diff?.chemin ?? null,
    /** Relit le disque tout de suite (après un changement de branche ou un pull). */
    relireDisque: verifierDisque,
    renomme,
    supprime,
    restaurer,
    detruire() {
      detruit = true;
      desabonnerConfiance?.();
      depot.detruire();
      clearTimeout(minuteur);
      clearTimeout(minuteurDisque);
      if (pret) ecrireGarde(); // le texte tapé dans les dernières 200 ms n'est pas perdu
      document.removeEventListener("keydown", surTouche);
      document.removeEventListener("yaide-theme", suivreThemeTableur);
      document.removeEventListener("yaide-theme-tableur", suivreThemeTableur);
      document.removeEventListener("yaide-theme", suivreThemeClaude);
      document.removeEventListener("yaide-theme-claude", suivreThemeClaude);
      for (const ev of finsPression) document.removeEventListener(ev, finPression);
      for (const o of liste) {
        if (o.lsp) lsp.fermer(o.lsp);
        o.zone.detruire();
      }
      diff?.el.detruire?.();
      cmp?.el.detruire();
    },
  };
}
