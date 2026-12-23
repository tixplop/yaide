import { claudeDisponible, creerChemin, declenchements, creerSession, arret, deconnexion, lireFichier, opencodeDisponible, listeProcessus, ouvrirClaude, reglagesAgent } from "../api.js";
import { lsp } from "../lsp.js";
import { bouton } from "../ui/bouton.js";
import { cadre } from "../ui/cadre.js";
import { borner, limites } from "../ui/poignee.js";
import { ecrire, lire } from "../stockage.js";
import { afficher, changerTexte, nombreToasts, MAX_TOASTS, retirer } from "../ui/toasts.js";
import { envoyerEnAttente, gravite, relire as relireJournalPage, suivre as suivreJournal } from "../journal.js";
import { onglets } from "../ui/onglets.js";
import { reprendreDernierChoix } from "../opencode.js";
import { vueGuide } from "./guide.js";
import { vueConnaissance } from "./connaissance.js";
import { vueEnvironnements } from "./environnements.js";
import { vueRaccourcis } from "./raccourcis.js";
import { vueServeurMcpYaide } from "./serveur-mcp-yaide.js";
import { vueServeursMcp } from "./serveurs-mcp.js";
import { vueWorkflows } from "./workflows.js";
import { vueSessionsOpencode } from "./sessions-opencode.js";
import { surveiller } from "../connexion.js";
import { changerTheme, themeCourant } from "../ui/theme.js";
import { vueAgents } from "./agents.js";
import { vueEditeur } from "./editeur.js";
import { vueFichiers } from "./fichiers.js";
import { vueGit } from "./git.js";
import { vueOuverture } from "./ouverture.js";
import { ecouterExports } from "../export-agent.js";
import { exporterEnPdf } from "../export-pdf-page.js";
import { exporterEnHtml } from "../export-html-page.js";
import { exporterHtmlDialogue } from "./export-html-dialogue.js";
import { exporterPdfDialogue } from "./export-pdf-dialogue.js";
import { estMarkdown } from "../export-commun.js";
import { ouvrirConfiguration } from "./configuration.js";
import { couleurCalculee } from "../icone-onglet.js";
import { ouvrirProfils } from "./profils.js";
import { ouvrirProviders } from "./providers.js";
import { vueProblemes } from "./problemes.js";
import { vueRecherche } from "./recherche.js";
import { statutsDe } from "../statuts.js";
import { suivreVersion } from "../version.js";
import { vueEvolutions } from "./evolutions.js";
import { vueApropos } from "./apropos.js";
import { abonner as abonnerWorktree, dansWorktree } from "../worktree.js";
import { mettreAJourApresSauvegarde } from "./ajout-connaissance.js";
import { commandesEnvironnements, environnementParDefaut, vueShells } from "./shells.js";
import { menuDuRail } from "../ui/menu.js";

const PANNEAUX = [
  { id: "fichiers", icone: "files", teinte: "jaune", raccourci: "F", nomAccessible: "Fichiers", touche: "f", titre: "Fichiers" },
  { id: "recherche", icone: "search", teinte: "sarcelle", raccourci: "R", nomAccessible: "Recherche", touche: "r", titre: "Recherche" },
  { id: "git", icone: "branch", teinte: "orange", raccourci: "G", nomAccessible: "Git", touche: "g", titre: "Git" },
  // Lié à aucune fonction de REQ-070 : toujours là (REQ-229). Son compteur est neutre.
  { id: "problemes", icone: "triangle-alert", teinte: "rose", raccourci: "P", nomAccessible: "Problèmes", touche: "p", titre: "Problèmes", compteurNeutre: true },
];

function nomDuDossier(chemin) {
  return chemin.split("/").filter(Boolean).pop() ?? chemin;
}

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
// Les champs où l'on tape : ce que le navigateur ne garde pas serait perdu par un rechargement (REQ-297).
const CHAMP_DE_SAISIE = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=range], [type=color], [type=file]), [contenteditable]:not([contenteditable=false])";

/** V-002. `surDeconnexion` est appelé une fois la session fermée, `surExpiree` si elle expire. */
export function vuePrincipale({ chemin, surDeconnexion, surExpiree = surDeconnexion, reglages = {}, couleursIllisibles = false, evolutions = { liste: [], installee: undefined }, couleur = couleurCalculee(chemin), pageServie, rechargerPage = () => location.reload() }) {
  const imposes = reglages.replis ?? {};
  // Une fonction désactivée n'est pas créée : ni vue, ni minuteur, ni requête.
  const avec = { recherche: true, git: true, shells: true, agents: true, claude: true, ...reglages.fonctions };
  const panneaux = PANNEAUX.filter((p) => avec[p.id] !== false);
  document.title = `${nomDuDossier(chemin)} — yaide`;

  const sortir = bouton({ icone: "log-out", nomAccessible: "Déconnexion" });
  sortir.addEventListener("click", async () => {
    if (etat !== "coupe" && (await deconnexion())) surDeconnexion("deconnexion");
    else dire({ texte: TEXTE_COUPURE, variante: "alerte" });
  });
  const boutonArret = bouton({ icone: "power", nomAccessible: "Arrêter Yaide" });
  boutonArret.addEventListener("click", async () => {
    const r = etat === "coupe" ? "echec" : await arret();
    if (r === "ok") surDeconnexion("arret");
    else if (r === "expiree") surExpiree();
    else dire({ texte: TEXTE_COUPURE, variante: "alerte" });
  });
  const theme = bouton({ icone: "sun", nomAccessible: "Thème clair", presse: themeCourant() === "light" });
  theme.addEventListener("click", () => {
    changerTheme(themeCourant() === "light" ? "dark" : "light");
    theme.setAttribute("aria-pressed", String(themeCourant() === "light"));
  });

  // Le panneau replié laisse la place à l'éditeur ; la vue et les tailles restent en mémoire.
  let agentConserve; // repli de l'agent gardé, que l'on n'écrase pas quand les agents sont désactivés
  const gardeReplis = () => ({ panneau: panneauReplie, agent: avec.agents ? agentReplie : agentConserve });
  const boutonAgent = bouton({ icone: "bot", teinte: "violet", nomAccessible: "Agent", infoBulle: "Nouvelle session Agent", raccourci: "A", positionInfoBulle: "gauche" });
  const boutonAgents = bouton({ icone: "users", teinte: "violet", nomAccessible: "Agents", positionInfoBulle: "gauche", actif: false });
  const repliAgent = bouton({ icone: "panel-right-close", nomAccessible: "Replier l'agent", positionInfoBulle: "gauche" });
  const boutonClaude = bouton({
    icone: "asterisk",
    teinte: "orange",
    nomAccessible: "Claude",
    infoBulle: "Nouvelle session Claude",
    positionInfoBulle: "gauche",
    menuContextuel: () =>
      menuDuRail({
        nom: "Nouvelle session Claude avec un environnement",
        commandes: commandesEnvironnements((nom) => lancerClaude(nom)),
        ancre: boutonClaude,
        ancrage: "rail-droit",
      }),
  });
  boutonClaude.addEventListener("click", async () => lancerClaude(await environnementParDefaut()));
  async function lancerClaude(environnement) {
    const r = await ouvrirClaude({ environnement });
    if (detruite) return;
    if (r.coupure) return dire({ texte: TEXTE_COUPURE, variante: "alerte" });
    if (r.erreur !== undefined) return dire({ texte: `Impossible d'ouvrir une session Claude : ${String(r.erreur).replace(/\.$/, "")}.`, variante: "alerte" });
    editeur.ouvrirClaude({ id: r.id, session: r.session, environnement });
  }
  const boutonOpencode = bouton({
    icone: "code-xml",
    teinte: "orange",
    nomAccessible: "opencode",
    infoBulle: "Nouvelle session opencode",
    positionInfoBulle: "gauche",
    menuContextuel: () =>
      menuDuRail({
        nom: "Nouvelle session opencode avec un environnement",
        commandes: commandesEnvironnements((nom) => lancerOpencode(nom)),
        ancre: boutonOpencode,
        ancrage: "rail-droit",
      }),
  });
  boutonOpencode.addEventListener("click", () => lancerOpencode(undefined, true));
  /** `environnement` : la session est créée sur le serveur de cet environnement (REQ-184), sinon sur celui sans environnement. */
  async function lancerOpencode(environnement, parDefaut = false) {
    if (boutonOpencode.getAttribute("aria-busy") === "true") return;
    boutonOpencode.definirOccupe(true);
    boutonOpencode.setAttribute("aria-disabled", "true");
    // Clic simple : l'environnement par défaut (REQ-202), lu maintenant, comme le choix du même nom dans le menu.
    if (parDefaut) environnement = await environnementParDefaut();
    const r = await creerSession(chemin, environnement);
    const id = r.donnees?.data?.id;
    // Le dernier choix est repris avant l'onglet, le bouton restant occupé (REQ-075).
    if (!detruite && !r.coupure && !r.disparue && r.erreur === undefined && id !== undefined) await reprendreDernierChoix(id, ...(environnement === undefined ? [] : [environnement]));
    boutonOpencode.definirOccupe(false);
    boutonOpencode.removeAttribute("aria-disabled");
    if (detruite) return;
    if (r.coupure) return dire({ texte: TEXTE_COUPURE, variante: "alerte" });
    if (r.disparue && environnement !== undefined) return dire({ texte: `Impossible d'ouvrir une session opencode : l'environnement ${environnement} n'existe plus.`, variante: "alerte" });
    if (r.erreur !== undefined || id === undefined) return dire({ texte: `Impossible d'ouvrir une session opencode : ${String(r.erreur ?? "réponse illisible").replace(/\.$/, "")}.`, variante: "alerte" });
    editeur.ouvrirOpencode({ sessionId: id, environnement });
  }
  const boutonSessions = bouton({ icone: "messages-square", teinte: "orange", nomAccessible: "Sessions opencode", positionInfoBulle: "gauche" });
  boutonSessions.setAttribute("aria-haspopup", "dialog");
  const sessions = vueSessionsOpencode({
    chemin,
    surEtat: (ouvert) => boutonSessions.definirOuvert(ouvert),
    surChoix: async ({ id, titre }) => editeur.ouvrirOpencode({ sessionId: id, titre, environnement: await environnementParDefaut() }),
  });
  boutonSessions.addEventListener("click", () => sessions.ouvrir());
  const boutonMcp = avec.agents ? bouton({ icone: "server", teinte: "jaune", nomAccessible: "Serveurs MCP", positionInfoBulle: "gauche", ouvreDialogue: true }) : null;
  const serveursMcp = avec.agents ? vueServeursMcp({ surEtat: (ouvert) => boutonMcp.definirOuvert(ouvert) }) : null;
  boutonMcp?.addEventListener("click", () => serveursMcp.ouvrir());
  // « Workflows » : ni aria-expanded ni aria-pressed ; `data-ouvert` porte le fond tant que le dialogue est ouvert (V-016).
  const boutonWorkflows = avec.agents ? bouton({ icone: "waypoints", teinte: "jaune", nomAccessible: "Workflows", positionInfoBulle: "gauche", ouvreDialogue: true }) : null;
  const dialogueWorkflows = avec.agents
    ? vueWorkflows({
        surEtat: (ouvert) => boutonWorkflows.toggleAttribute("data-ouvert", ouvert),
        ouvrirWorkflow: (fichier) => editeur.ouvrirWorkflow(fichier),
        workflowModifie: (fichier) => editeur.workflowModifie(fichier),
        empreinteWorkflow: (fichier) => editeur.empreinteWorkflow(fichier),
        relireWorkflow: (fichier) => editeur.relireWorkflow(fichier),
        etatWorkflow: (fichier, publie) => editeur.etatWorkflow(fichier, publie),
        workflowSupprime: (fichier) => editeur.workflowSupprime(fichier),
      })
    : null;
  boutonWorkflows?.addEventListener("click", () => dialogueWorkflows.ouvrir());
  const boutonBase = avec.agents ? bouton({ icone: "book-open", teinte: "jaune", nomAccessible: "Base de connaissance", positionInfoBulle: "gauche", ouvreDialogue: true }) : null;
  const baseConnaissance = avec.agents ? vueConnaissance({ surEtat: (ouvert) => boutonBase.definirOuvert(ouvert), ouvrirFichier: (ref, avant) => editeur.ouvrirCitee(ref, avant) }) : null;
  boutonBase?.addEventListener("click", () => baseConnaissance.ouvrir());
  boutonAgent.addEventListener("click", () => ouvrirConversation());
  boutonAgents.addEventListener("click", entrerDansAgents);
  repliAgent.addEventListener("click", () => {
    replierAgent(true);
    boutonAgents.poserFocus();
  });
  // Panneau replié par `.yaide/interface.json` : replié dès le montage, jamais affiché puis replié (AC-069-11).
  let panneauReplie = Boolean(imposes.panneau);
  // « Guide utilisateur » (REQ-217) : toujours là, quelles que soient les fonctions ; `data-ouvert` porte le fond tant que le dialogue est ouvert.
  const boutonGuide = bouton({ icone: "circle-help", nomAccessible: "Guide utilisateur", ouvreDialogue: true });
  const guide = vueGuide({ declencheur: boutonGuide, dire, coupe: () => etat === "coupe" });
  boutonGuide.addEventListener("click", () => guide.ouvrir());
  const boutonPanneau = bouton(panneauReplie ? { icone: "panel-left-open", nomAccessible: "Déplier le panneau" } : { icone: "panel-left-close", nomAccessible: "Replier le panneau" });
  let agentReplie = true;
  boutonPanneau.addEventListener("click", () => {
    replierPanneau(!panneauReplie);
    if (panneauReplie) boutonPanneau.poserFocus();
    else entrerDansPanneau();
  });
  const repliEntete = bouton({ icone: "panel-left-close", nomAccessible: "Replier le panneau", positionInfoBulle: "droite" });
  repliEntete.addEventListener("click", () => {
    replierPanneau(true);
    boutonPanneau.poserFocus();
  });
  function replierPanneau(oui) {
    panneauReplie = oui;
    // Place pour une seule colonne : déplier le panneau replie l'agent.
    if (!oui && agentReplie === false && etroit()) replierAgent(true);
    racine.definirReplis({ panneau: oui });
    boutonPanneau.definirCommande(oui ? { nomAccessible: "Déplier le panneau", icone: "panel-left-open" } : { nomAccessible: "Replier le panneau", icone: "panel-left-close" });
    recalculer();
    ecrire("replis", gardeReplis());
  }
  function replierAgent(oui) {
    if (!avec.agents) return;
    agentReplie = oui;
    // Place pour une seule colonne : déplier l'agent replie le panneau.
    if (!oui && !panneauReplie && etroit()) replierPanneau(true);
    racine.definirReplis({ agent: oui });
    majCommandes();
    recalculer();
    ecrire("replis", gardeReplis());
  }
  // « Agent » et A : une nouvelle conversation dans un onglet de l'éditeur ; la colonne ne bouge pas.
  async function ouvrirConversation(equipe) {
    if (!avec.agents) return;
    const r = await reglagesAgent();
    if (detruite) return;
    if (r.coupure) return dire({ texte: TEXTE_COUPURE, variante: "alerte" });
    editeur.ouvrirAgent({ equipe });
  }
  // « Soumettre à un agent… » : le dialogue attend la réponse ; une coupure y reste affichée.
  async function soumettreAgent({ equipe, message }) {
    const r = await reglagesAgent();
    if (detruite) return {};
    if (r.coupure) return { coupure: true };
    return { ouvrir: () => editeur.ouvrirAgent({ equipe, message }) }; // après la fermeture du dialogue, sinon le focus n'entre pas dans l'onglet
  }
  // « Agents » : déplie la colonne si besoin et relit la liste.
  function entrerDansAgents() {
    if (!avec.agents) return;
    if (agentReplie) replierAgent(false);
    agents.afficher();
  }
  const majCommandes = () => {
    if (!avec.agents) return;
    boutonAgents.definirActif(!agentReplie);
  };
  // Un fichier d'agent s'ouvre dans l'éditeur, recréé vide s'il manque.
  async function surFichier(chemin) {
    const nom = chemin.split("/").pop();
    const geste = editeur.lecture(true);
    let r = await lireFichier(chemin);
    if (detruite) return;
    if (r.cause === "introuvable") {
      const cree = await creerChemin(chemin, "fichier");
      if (detruite) return;
      r = cree.cause || cree.coupure ? cree : await lireFichier(chemin);
      if (detruite) return;
    }
    if (r.contenu !== undefined) {
      editeur.ouvrir({ chemin, contenu: r.contenu, version: r.version, geste });
    } else {
      const texte = r.coupure ? TEXTE_COUPURE : `Impossible d'ouvrir ${nom} : ${String(r.message ?? "erreur").replace(/\.$/, "")}.`;
      dire({ texte, variante: "alerte" });
    }
    editeur.lecture(false);
  }
  // « Démarrer une conversation » : un onglet avec ces agents ; la colonne garde sa liste et ses cases.
  function surDemarrer(equipe) {
    ouvrirConversation(equipe);
  }
  const etroit = () => window.innerWidth < limites({ L: window.innerWidth, H: window.innerHeight }).seuil;
  // Dépliage : l'arborescence est relue (silencieusement), puis le focus entre dans le panneau.
  function entrerDansPanneau() {
    if (!fichiers.corps.hidden) fichiers.relire().catch(() => {});
    corps.focus();
  }

  // Barre d'état : la branche, puis la position et le langage de l'onglet actif.
  let racine = null;
  const barre = {};
  const majEtat = () => racine?.definirEtat(barre);
  // Version lancée et mise à jour (REQ-092, REQ-093) : si le focus était sur « Mettre à jour » et qu'il disparaît, il passe sur le message.
  barre.surMaj = () => suiviVersion?.installer();
  // Version de la barre d'état : un bouton qui ouvre « Évolutions de Yaide » (REQ-241), sans requête.
  barre.surVersion = (declencheur) => vueEvolutions({ liste: evolutions.liste, installee: evolutions.installee ?? barre.version }).ouvrir(declencheur);
  // « À propos de Yaide » (REQ-251) : même version que la barre d'état, sans requête.
  const surAPropos = (declencheur) => vueApropos({ version: evolutions.installee ?? barre.version, chemin, fond: couleur }).ouvrir(declencheur);
  // Bouton « Logs » (REQ-187) : l'icône suit la ligne la plus grave, sans annonce ; une ligne de la page change l'icône aussitôt.
  barre.logs = gravite();
  const arreterJournal = suivreJournal(() => {
    barre.logs = gravite();
    majEtat();
  });
  const suiviVersion = suivreVersion({
    surChangement: ({ version, maj }) => {
      const surBouton = Boolean(racine && document.activeElement?.closest(".ya-status-maj button"));
      barre.version = version;
      barre.maj = maj;
      majEtat();
      if (surBouton && maj.etat === "installee") racine.querySelector(".ya-status-maj .message-succes")?.focus();
    },
  });

  // Messages : des toasts (REQ-172) ; la coupure est un toast fort, retiré au retour.
  let etat = "connecte";
  let attenteTexte = "";
  let coupureAffichee = false;
  function montrerCoupure() {
    if (etat !== "coupe") {
      coupureAffichee = false;
      return retirer("connexion");
    }
    const texte = ["Connexion perdue. Modifications gardées.", attenteTexte].filter(Boolean).join(" ");
    if (coupureAffichee) changerTexte("connexion", texte);
    else afficher({ texte, variante: "alerte", fort: true, cause: "connexion" });
    coupureAffichee = true;
  }
  // « Connexion perdue. Réessayez au retour. » part au retour de la connexion : il porte sa cause.
  function dire({ texte, variante, detail, cause }) {
    return afficher({ texte, variante, detail, cause: cause ?? (texte === TEXTE_COUPURE ? "reessayer" : undefined) });
  }
  const illisible = (fichier) => afficher({ texte: `${fichier} est illisible. Corrigez-le, puis rechargez la page.`, variante: "alerte", cause: `illisible:${fichier}` });

  let fichiers = null; // créé après l'éditeur, dont les premiers rappels arrivent avant
  let git = null; // créé après l'arbre, dont la première lecture le demande
  // La zone des shells sort de la page sans shell visible ni onglet « Logs » ; la poignée reprend sa taille à son retour.
  // Sans la fonction `shells`, la zone n'existe que tant que « Logs » est ouvert (REQ-188).
  const shells = vueShells({
    dire,
    replieImpose: imposes.shells,
    sansShells: !avec.shells,
    surFermetureLogs: () => racine.poserFocusLogs(),
    surFermetureProcessus: () => racine.poserFocusProcessus(),
    surZone: (oui, replie) => {
      if (avec.shells) racine?.definirShellsVisibles(oui);
      else racine?.definirZoneLogs(oui);
      racine?.definirReplis({ shells: replie });
      recalculer();
    },
  });
  // Clic sur le bouton « Logs » de la barre d'état (REQ-187, REQ-188).
  barre.surLogs = () => shells.ouvrirLogs();
  // Clic sur le bouton « Processus » (REQ-287).
  barre.surProcessus = () => shells.ouvrirProcessus();
  barre.lireConsommation = listeProcessus;
  let montrerReferences = () => {};
  // Accords attendus par des tours déclenchés (REQ-291) : les demandes de la dernière lecture, le toast de chacune
  // et celles dont le toast a été fermé par sa croix (elles ne reviennent pas).
  let attentes = [];
  const toastsAccord = new Map();
  const fermeesAccord = new Set();
  const montreesAccord = new Set(); // demandes dont le toast a déjà été affiché
  const editeur = vueEditeur({
    chemin,
    dire,
    ouvrirRapide: () => ouverture.ouvrir(),
    surAttente: (t) => { attenteTexte = t; montrerCoupure(); },
    surGroupes: (arbre, courant) => {
      if (!racine) return;
      racine.definirGroupes(arbre, courant);
      observerQuestions();
      majAccords();
    },
    surCourant: (chemin) => fichiers?.definirCourant(chemin),
    surSauvegarde: () => git?.rafraichir(),
    surCtrlS: avec.agents
      ? (chemin) => mettreAJourApresSauvegarde({ chemin, nom: dansWorktree(chemin), dire, actif: () => !detruite })
      : undefined,
    lsp,
    surReferences: (demande) => montrerReferences(demande),
    claude: avec.claude,
    agents: avec.agents,
    surLien: (lien) => {
      barre.lien = lien ?? undefined;
      majEtat();
    },
    surActif: (a) => {
      barre.position = a?.position;
      barre.langage = a?.langage;
      majEtat();
    },
  });
  // V-008 et V-009 ; à sa fermeture, le focus revient à l'élément d'avant Ctrl+P.
  let panneauConfig = null;
  let focusApresEnvironnements = null;
  const environnements = vueEnvironnements({ surFermeture: () => focusApresEnvironnements?.() });
  let focusApresServeurMcp = null;
  const serveurMcpYaide = vueServeurMcpYaide({ surFermeture: () => focusApresServeurMcp?.() });
  let focusApresRaccourcis = null;
  const raccourcis = vueRaccourcis({ surFermeture: () => focusApresRaccourcis?.() });
  const ouverture = vueOuverture({
    dire,
    commandes: avec.agents ? undefined : [{ id: "configuration", nom: "Configuration" }, { id: "environnements", nom: "Environnements" }, { id: "serveur-mcp", nom: "Serveur MCP de Yaide" }, { id: "raccourcis", nom: "Raccourcis clavier" }],
    surOuvrir: editeur.ouvrir,
    surLecture: editeur.lecture,
    peutFormater: editeur.peutFormater,
    peutFormaterSelection: editeur.peutFormaterSelection,
    peutExporter: editeur.peutExporter,
    peutExporterHtml: editeur.peutExporterHtml,
    peutAllerCode: editeur.peutAllerCode,
    peutRenommer: editeur.peutRenommer,
    peutActions: editeur.peutActions,
    symbolesFichier: editeur.symbolesFichier,
    symbolesProjet: editeur.symbolesProjet,
    surSymbole: editeur.allerSymbole,
    surCommande: (id, avant) => {
      if (id === "formater") return editeur.formater();
      if (id === "formater-selection") return editeur.formaterSelection();
      if (id === "exporter") {
        const cible = editeur.pourExport();
        if (!estMarkdown(cible.chemin)) return exporterEnPdf(cible);
        // Le texte exporté est celui d'« Exporter », pas celui de l'ouverture du dialogue.
        return exporterPdfDialogue({ chemin: cible.chemin, rendreFocus: () => editeur.pourExport()?.focus(), surExporter: (mise) => exporterEnPdf(editeur.pourExport(), mise) });
      }
      if (id === "exporter-html") {
        const cible = editeur.pourExport();
        // Le texte exporté est celui d'« Exporter », pas celui de l'ouverture du dialogue.
        return exporterHtmlDialogue({ chemin: cible.chemin, rendreFocus: () => editeur.pourExport()?.focus(), surExporter: (choix) => exporterEnHtml(editeur.pourExport(), choix) });
      }
      if (id === "definition" || id === "implementation" || id === "type") return editeur.allerCode(id);
      if (id === "references") return editeur.references();
      if (id === "renommer") return editeur.renommer();
      if (id === "actions-code") return editeur.actionsCode();
      if (id === "organiser-imports") return editeur.organiserImports();
      if (id === "configuration") {
        panneauConfig = ouvrirConfiguration({
          couleurParDefaut: couleurCalculee(chemin),
          surFermeture: () => { panneauConfig = null; avant?.focus?.({ preventScroll: true }); },
          surCouleursEnregistrees: () => retirer("illisible:.yaide/markdown.json"),
        });
        return;
      }
      if (id === "environnements") {
        focusApresEnvironnements = () => avant?.focus?.({ preventScroll: true });
        return environnements.ouvrir();
      }
      if (id === "serveur-mcp") {
        focusApresServeurMcp = () => avant?.focus?.({ preventScroll: true });
        return serveurMcpYaide.ouvrir();
      }
      if (id === "raccourcis") {
        focusApresRaccourcis = () => avant?.focus?.({ preventScroll: true });
        return raccourcis.ouvrir();
      }
      const ouvrirPanneau = { providers: ouvrirProviders, profils: ouvrirProfils }[id];
      if (!ouvrirPanneau) return;
      panneauConfig = ouvrirPanneau({ surFermeture: () => { panneauConfig = null; editeur.relireReglagesAgents(); avant?.focus?.({ preventScroll: true }); } });
    },
  });
  fichiers = vueFichiers({
    dire,
    agents: avec.agents,
    surSoumettre: soumettreAgent,
    surConfigurer: ({ surFermeture }) => baseConnaissance?.ouvrir({ configurer: true, surFermeture }),
    projet: nomDuDossier(chemin),
    surTeleversement: (n) => {
      barre.televersement = n;
      majEtat();
    },
    lireEtat: () => git?.rafraichir(),
    estDepot: () => git.estDepot(),
    surCommit: () => {
      rail.choisir("git");
      afficherPanneau("git");
      git.focuserMessage();
    }, surOuvrir: editeur.ouvrir, surRenomme: editeur.renomme, surSupprime: editeur.supprime, surLecture: editeur.lecture,
  });
  const recherche = avec.recherche ? vueRecherche({ dire, surOuvrir: editeur.ouvrir, surLecture: editeur.lecture }) : null;
  git = avec.git ? vueGit({
    dire,
    surBranche: (b) => {
      barre.branche = b ? (b.detachee ? "détachée" : b.branche) : undefined;
      majEtat();
    },
    surEtat: (etat) => {
      const statuts = etat ? statutsDe(etat.changements) : null;
      fichiers.definirStatuts(statuts);
      editeur.definirStatuts(statuts ?? new Map());
      nombre = etat ? etat.changements.length : 0;
      majRail();
      editeur.relireComparaison();
    },
    surDiff: editeur.ouvrirDiff,
    diffOuvert: editeur.diffOuvert,
    ouvrirComparaison: editeur.ouvrirComparaison,
    comparaisonOuverte: editeur.comparaisonOuverte,
    fermerDiff: editeur.fermerDiff,
    surDisque: editeur.relireDisque,
  }) : { corps: null, estDepot: () => false, rafraichir() {}, relire() {}, montrer() {}, focuserMessage() {}, detruire() {} };
  // Worktree choisi disparu (REQ-086) : le choix est déjà revenu au projet.
  const desabonnerWorktree = abonnerWorktree(({ disparu }) => {
    if (disparu) dire({ texte: `Le worktree ${disparu} a disparu : retour au projet.`, variante: "info" });
  });
  const agents = avec.agents ? vueAgents({ surFichier, surDemarrer }) : null;
  const restauration = editeur.restaurer();

  let nombre = 0; // changements git, affichés sur l'icône Git du rail
  const majRail = () => rail.definirCompteur("git", nombre);
  const rail = onglets({
    orientation: "verticale",
    onglets: panneaux.map(({ id, icone, teinte, nomAccessible, raccourci, compteurNeutre }) => ({ id, icone, teinte, nomAccessible, raccourci, compteurNeutre })),
    actif: "fichiers",
    surChoix: afficherPanneau,
  });

  // Problèmes (REQ-229) : les diagnostics gardés par `lsp.js`, jamais désactivés par une fonction.
  const problemes = vueProblemes({
    lsp,
    projet: chemin,
    surOuvrir: editeur.allerSymbole,
    surNombre: (n) => rail.definirCompteur("problemes", n),
    focuserRepli: () => repliEntete.focus(),
  });

  const choisies = {};
  let detruite = false;
  racine = cadre({
    barreTitre: { projet: nomDuDossier(chemin), chemin, surOuvrir: () => ouverture.ouvrir(), fond: couleur, surAPropos, actions: [boutonGuide.enveloppe, boutonPanneau.enveloppe, avec.shells ? shells.repli.enveloppe : null, theme.enveloppe, sortir.enveloppe, boutonArret.enveloppe].filter(Boolean) },
    rail: { onglets: rail, commandes: avec.shells ? shells.commandes : [] },
    panneau: { titre: "Fichiers", repli: repliEntete.enveloppe, entete: fichiers.entete, corps: [fichiers.corps, recherche?.corps, git.corps, problemes.corps].filter(Boolean) },
    agent: { titre: "Agents", repli: repliAgent.enveloppe, corps: avec.agents ? [agents.corps] : [] },
    railDroit: { commandes: avec.agents ? [boutonAgent.enveloppe, boutonAgents.enveloppe] : [], pied: boutonMcp ? [boutonWorkflows.enveloppe, boutonBase.enveloppe, boutonMcp.enveloppe] : [] },
    fonctions: avec,
    principal: { groupes: editeur.groupes(), shells },
    barreEtat: barre,
    replis: { panneau: panneauReplie },
    repliToasts: () => editeur.focusActif(),
    surChangement: (zone, taille) => {
      choisies[zone] = taille;
      racine.definirTailles({ [zone]: taille });
    },
    surFin: () => ecrire("tailles", { ...choisies }),
  });

  // « Claude » et « opencode » n'existent que si leur commande est dans le PATH du serveur, vérifié à chaque chargement.
  // « opencode » vient toujours après « Claude », quel que soit l'ordre des réponses.
  Promise.all([avec.claude ? claudeDisponible() : false, opencodeDisponible()]).then(([claude, opencode]) => {
    if (detruite) return;
    if (claude) racine.ajouterCommandeDroite(boutonClaude.enveloppe);
    if (opencode) {
      racine.ajouterCommandeDroite(boutonOpencode.enveloppe);
      racine.ajouterCommandeDroite(boutonSessions.enveloppe);
    }
  });

  // Sans shell à l'arrivée : la zone reste hors page le temps de lire la liste.
  racine.definirShellsVisibles(false);

  // Poignées : limites recalculées à chaque changement de la fenêtre, de la question d'onglet.
  // La taille choisie ne change que par un glissé ou une flèche ; la taille affichée est la choisie, bornée.
  function recalculer() {
    if (detruite) return;
    const hauteurs = Math.max(0, ...editeur.questions().map((q) => q.offsetHeight));
    const lim = limites({
      L: window.innerWidth,
      H: window.innerHeight,
      questions: hauteurs,
      panneau: { replie: panneauReplie, choisie: choisies.panneau },
      agent: { replie: agentReplie, choisie: choisies.agent },
    });
    // Une fenêtre qui passe sous le seuil, les deux colonnes dépliées : le panneau se replie.
    if (!panneauReplie && !agentReplie && window.innerWidth < lim.seuil) return replierPanneau(true);
    const bornees = {};
    for (const zone of ["panneau", "agent", "shells"]) {
      if (!racine.poignees[zone]) continue;
      racine.poignees[zone].definir(lim[zone]);
      if (choisies[zone] !== undefined) bornees[zone] = borner(choisies[zone], lim[zone]);
    }
    // Chaque colonne dépliée prend sa largeur affichée, même sans taille choisie.
    if (!panneauReplie) bornees.panneau = lim.Pa;
    if (!agentReplie) bornees.agent = lim.Aa;
    racine.definirTailles(bornees);
    racine.mesurer();
  }
  window.addEventListener("resize", recalculer);
  const observateur = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(recalculer);
  // La limite de hauteur des shells prend la plus grande question d'onglet des groupes : on les observe tous.
  function observerQuestions() {
    if (!observateur) return;
    observateur.disconnect();
    for (const q of editeur.questions()) observateur.observe(q);
  }
  observerQuestions();
  // La vue n'est dans la page qu'après sa création : on mesure juste après le montage.
  queueMicrotask(recalculer);
  lire("tailles").then((gardees) => {
    for (const zone of ["panneau", "agent", "shells"]) {
      const t = gardees?.[zone];
      if (choisies[zone] === undefined && Number.isFinite(t)) choisies[zone] = t;
    }
    recalculer();
  });
  // Repli gardé : le panneau reste replié, et le focus va sur « Ouvrir un fichier » s'il n'y a aucun onglet.
  if (reglages.illisible || couleursIllisibles) {
    if (reglages.illisible) illisible(".yaide/interface.json");
    if (couleursIllisibles) illisible(".yaide/markdown.json");
  }
  Promise.all([lire("replis"), restauration]).then(([precedents]) => {
    if (detruite) return;
    agentConserve = precedents?.agent;
    const gardes = { ...precedents, ...imposes };
    if (avec.agents && gardes?.agent === false) {
      replierAgent(false);
      agents.afficher({ focus: false });
    }
    if (gardes?.panneau && !panneauReplie) replierPanneau(true);
    else if (imposes.panneau) ecrire("replis", gardeReplis());
    if (!panneauReplie) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    racine.querySelector(".editeur-code button")?.focus();
  });
  const titre = racine.querySelector(".cadre-panneau-titre");
  const corps = racine.querySelector(".cadre-panneau-corps");
  corps.tabIndex = -1;

  function afficherPanneau(id) {
    const p = panneaux.find((x) => x.id === id);
    titre.textContent = p.titre;
    corps.setAttribute("aria-label", p.titre);
    const visible = id === "fichiers";
    if (visible && fichiers.corps.hidden && !panneauReplie) fichiers.rafraichir();
    fichiers.corps.hidden = fichiers.entete.hidden = !visible;
    recherche?.montrer(id === "recherche");
    git.montrer(id === "git");
    problemes.montrer(id === "problemes");
  }
  afficherPanneau("fichiers");

  // Références (REQ-227) : le panneau s'ouvre sur Recherche, le focus reste dans l'éditeur jusqu'aux références.
  montrerReferences = async (demande) => {
    if (!recherche) return;
    rail.choisir("recherche");
    afficherPanneau("recherche");
    if (panneauReplie) replierPanneau(false);
    if (!(await recherche.references(demande))) dire({ texte: TEXTE_COUPURE, variante: "alerte" });
  };

  // Clic sur un onglet du rail : le focus entre dans le panneau.
  rail.addEventListener("click", (e) => {
    const onglet = e.target.closest("[role=tab]");
    if (!onglet) return;
    if (panneauReplie) {
      replierPanneau(false);
      entrerDansPanneau();
    }
    corps.focus();
    if (onglet.getAttribute("aria-label") === "Recherche") recherche?.focuser();
    if (onglet.getAttribute("aria-label") === "Problèmes") problemes.focuser();
  });
  // Focus sur le rail : F, R et G affichent le panneau et y mettent le focus.
  // Les deux boutons de commande du rail comptent aussi : la garde est posée sur toute la colonne.
  racine.querySelector(".cadre-rail").addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !e.target.closest("[role=tab], .cadre-rail-commandes button")) return;
    if (e.key.toLowerCase() === "a") return ouvrirConversation();
    const p = panneaux.find((x) => x.touche === e.key.toLowerCase());
    if (!p) return;
    rail.choisir(p.id);
    afficherPanneau(p.id);
    if (panneauReplie) {
      replierPanneau(false);
      entrerDansPanneau();
    }
    corps.focus();
    if (p.id === "recherche") recherche?.focuser();
    if (p.id === "problemes") problemes.focuser();
  });
  racine.addEventListener("keydown", (e) => {
    if (!avec.agents || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !e.target.closest(".cadre-rail-droit button") || e.key.toLowerCase() !== "a") return;
    // Sans cela, la lettre serait tapée dans le champ qui reçoit le focus.
    e.preventDefault();
    ouvrirConversation();
  });

  // Ctrl+Maj+F, partout (même dans un shell) : le focus passe sur le bouton actif du rail.
  const surTouche = (e) => {
    const f = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "f";
    if (!f || document.querySelector("[role=dialog], dialog[open]")) return;
    e.preventDefault();
    rail.querySelector("[role=tab][aria-selected=true]")?.focus();
  };
  document.addEventListener("keydown", surTouche);

  const arreterExports = typeof EventSource === "function" ? ecouterExports() : () => {};
  /** Vrai si recharger la page perdrait quelque chose. Le texte de l'éditeur de code est gardé ; un shell envoie ce qu'on y tape. */
  function saisieEnCours() {
    const focus = document.activeElement;
    if (document.querySelector("[role=dialog], dialog[open]")) return true;
    if (focus?.matches(CHAMP_DE_SAISIE) && !focus.matches(".cm-content") && !focus.closest(".xterm")) return true;
    return editeur.saisieNonGardee() || Boolean(git?.saisieNonGardee());
  }
  // Yaide a été remplacé (REQ-297) : la page se recharge une fois, après l'écriture de la garde ; sinon la sonde suivante réessaie.
  let rechargement = false;
  async function recharger() {
    if (rechargement || saisieEnCours()) return;
    rechargement = true;
    const gardee = await editeur.garder().catch(() => false);
    // Une saisie a pu commencer pendant l'écriture, ou la vue être remplacée (session expirée).
    if (!gardee || detruite || saisieEnCours()) rechargement = false;
    else rechargerPage();
  }

  const arreter = surveiller({
    pageServie,
    surAutrePage: recharger,
    surEtat(nouvel) {
      if (nouvel === "expiree") return surExpiree();
      const retour = etat === "coupe";
      etat = nouvel;
      shells.definirEtat(nouvel);
      montrerCoupure();
      barre.connexion = nouvel === "coupe" ? "deconnecte" : "connecte";
      majEtat();
      editeur.definirEtat(nouvel);
      if (nouvel !== "coupe") {
        retirer("reessayer");
        // Une lecture de l'état git perdue pendant la coupure : personne d'autre ne la relance.
        if (retour) git.rafraichir();
        if (retour) envoyerEnAttente();
      }
    },
  });

  // Relecture de l'état git, et de l'arbre s'il est affiché, toutes les 3 s ; la suivante part à la fin de la précédente.
  const INTERVALLE_RELECTURE = 3000;
  let minuteurRelecture = setTimeout(relire, INTERVALLE_RELECTURE);
  // Journal des tours déclenchés (REQ-173) : le numéro du moment est pris au chargement, rien n'est montré avant.
  let numeroJournal;
  // Un toast par texte (le même texte est un seul toast) : il reste tant qu'une demande de ce texte attend.
  // Seule sa croix le ferme pour de bon ; chassé par un 5e toast après son premier affichage, il revient s'il y a de la place.
  const texteAccord = ({ agent, evenement, outil }) => `${agent} attend votre accord pour ${outil} : ${evenement}. Ouvrez sa conversation par « Conversations ».`;
  function majAccords() {
    const demandes = new Set(attentes.map((a) => a.demande));
    for (const d of fermeesAccord) if (!demandes.has(d)) fermeesAccord.delete(d);
    for (const d of montreesAccord) if (!demandes.has(d)) montreesAccord.delete(d);
    const voulus = new Map();
    for (const a of attentes) {
      if (fermeesAccord.has(a.demande) || editeur.conversationDansUnOnglet(a.conversation)) continue;
      const texte = texteAccord(a);
      if (!voulus.has(texte)) voulus.set(texte, { cause: `accord:${a.conversation}`, demandes: [] });
      voulus.get(texte).demandes.push(a.demande);
    }
    for (const [texte, { el, cause }] of toastsAccord) {
      if (!voulus.has(texte)) retirer(cause);
      if (!voulus.has(texte) || !el.isConnected) toastsAccord.delete(texte);
    }
    for (const [texte, { cause, demandes: liste }] of voulus) {
      const nouvelle = liste.some((d) => !montreesAccord.has(d));
      for (const d of liste) montreesAccord.add(d);
      if (toastsAccord.has(texte) || (!nouvelle && nombreToasts() >= MAX_TOASTS)) continue;
      const el = afficher({ texte, variante: "alerte", cause, journal: false });
      el.addEventListener("click", (ev) => {
        if (ev.target.closest("button[aria-label='Fermer']")) for (const a of attentes) if (texteAccord(a) === texte) fermeesAccord.add(a.demande);
      }, true);
      toastsAccord.set(texte, { el, cause });
    }
  }
  const lireJournal = async () => {
    const r = await declenchements(numeroJournal);
    if (detruite || !r) return;
    if (numeroJournal !== undefined) for (const e of r.entrees ?? []) annoncer(e);
    numeroJournal = r.numero;
    attentes = r.attentes ?? [];
    majAccords();
  };
  if (avec.agents) lireJournal();
  relireJournalPage().catch(() => {});
  function annoncer({ agent, sorte, evenement, phrase }) {
    const court = `${evenement}.`; // le serveur a déjà coupé l'évènement à 80 caractères (`evenement_court`)
    if (sorte === "debut") afficher({ texte: `${agent} démarre : ${court}`, variante: "info", journal: false });
    else if (sorte === "fin") afficher({ texte: `${agent} a terminé : ${court}`, variante: "succes", journal: false });
    else if (sorte === "erreur") afficher({ texte: `${agent} s'est arrêté avant la fin : ${court}`, variante: "erreur", journal: false });
    else if (sorte === "refus") afficher({ texte: `${agent} n'a pas pu démarrer : ${phrase}`, variante: "erreur", journal: false });
  }
  async function relire() {
    if (etat !== "coupe") {
      try {
        await Promise.all([git.relire(), fichiers.corps.hidden || panneauReplie ? null : fichiers.relire(), avec.agents ? lireJournal() : null, relireJournalPage(), envoyerEnAttente()]);
      } catch {
        // Une réponse illisible ne doit pas arrêter la boucle : la suivante réessaie.
      }
    }
    if (!detruite) minuteurRelecture = setTimeout(relire, INTERVALLE_RELECTURE);
  }

  racine.detruire = () => {
    clearTimeout(minuteurRelecture);
    arreterJournal();
    suiviVersion.detruire();
    desabonnerWorktree();
    arreter();
    arreterExports();
    detruite = true;
    sessions.detruire();
    window.removeEventListener("resize", recalculer);
    observateur?.disconnect();
    document.removeEventListener("keydown", surTouche);
    shells.detruire();
    editeur.detruire();
    fichiers.detruire();
    git.detruire();
    recherche?.detruire();
    problemes.detruire();
    agents?.detruire();
    ouverture.detruire();
    panneauConfig?.fermer();
  };
  return racine;
}
