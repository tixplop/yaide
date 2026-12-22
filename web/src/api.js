import { depuisBase64, enBase64 } from "./classeur-moteur.js";
import { choisi } from "./worktree.js";

export const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";

async function appeler(chemin, options) {
  try {
    return await fetch(chemin, { credentials: "same-origin", ...options });
  } catch {
    return null;
  }
}

/** Rend à une demande d'export (REQ-277) le fichier fabriqué, ou `{ erreur }` en JSON. */
export async function posterExport(id, corps, type) {
  const r = await appeler(`/api/exports/${q(id)}`, { method: "POST", headers: { "Content-Type": type }, body: corps });
  return r?.ok ?? false;
}

/** Nom et chemin du projet, ou null si le serveur ne répond pas. */
export async function info() {
  const r = await appeler("/api/info");
  if (!r || !r.ok) return null;
  return r.json();
}

export async function sessionValide() {
  const r = await appeler("/api/session");
  return r?.status === 204;
}

/** Renvoie "ok", "incorrect", "trop", "injoignable" ou "erreur". */
export async function connexion(motDePasse) {
  const r = await appeler("/api/connexion", { method: "POST", body: motDePasse });
  if (!r) return "injoignable";
  if (r.status === 204) return "ok";
  if (r.status === 401) return "incorrect";
  if (r.status === 429) return "trop";
  return "erreur";
}

/** Vrai si la session est fermée : 204, ou 401 (déjà expirée). */
export async function deconnexion() {
  const r = await appeler("/api/deconnexion", { method: "POST" });
  return r?.status === 204 || r?.status === 401;
}

/** Arrête Yaide : "ok" (204, session fermée), "expiree" (401) ou "echec". */
export async function arret() {
  const r = await appeler("/api/arret", { method: "POST" });
  if (r?.status === 204) return "ok";
  return r?.status === 401 ? "expiree" : "echec";
}

/** `{ instance, shells: [id…] }`, ou null si le serveur ne répond pas. */
export async function listeShells() {
  const r = await appeler("/api/shells");
  if (!r || !r.ok) return null;
  return r.json();
}

/** Corps facultatif d'ouverture : `{ environnement }` si un nom est donné (REQ-183). */
const avecEnvironnement = (environnement) =>
  environnement === undefined ? { method: "POST" } : json("POST", { environnement });

/** Renvoie `{ id }`, ou `{ erreur }` (texte du serveur) ; `{ coupure: true }` sans réponse. `environnement` : nom d'un environnement de REQ-182. */
export async function ouvrirShell(environnement) {
  const r = await appeler("/api/shells", avecEnvironnement(environnement));
  if (!r) return { coupure: true };
  if (r.status === 201) return r.json();
  return { erreur: (await r.text()).trim() || `erreur ${r.status}` };
}

/** Vrai si la commande `claude` est dans le PATH du serveur ; faux sans réponse. */
export async function claudeDisponible() {
  const r = await appeler("/api/claude");
  if (!r || !r.ok) return false;
  return (await r.json()).disponible === true;
}

/** Renvoie `{ id, session }`, `{ erreur: raison }` (503) ; `{ coupure: true }` sans réponse. `reprise` : UUID de la session à reprendre après un redémarrage (REQ-216). */
export async function ouvrirClaude({ environnement, reprise } = {}) {
  const corps = { ...(environnement === undefined ? {} : { environnement }), ...(reprise === undefined ? {} : { reprise }) };
  const r = await appeler("/api/claude", Object.keys(corps).length === 0 ? { method: "POST" } : json("POST", corps));
  if (!r) return { coupure: true };
  if (r.status === 201) return r.json();
  return { erreur: (await r.text()).trim() || `erreur ${r.status}` };
}

/** Rend `{}`, `{ introuvable: true }` (404), `{ coupure: true }` ou `{ erreur }` (texte du serveur). */
export async function fermerShell(id) {
  const r = await appeler(`/api/shells/${id}`, { method: "DELETE" });
  if (!r) return { coupure: true };
  if (r.status === 204) return {};
  if (r.status === 404) return { introuvable: true };
  return { erreur: (await r.text()).trim() || `erreur ${r.status}` };
}

/** Processus lancés par Yaide (REQ-286) : `{ processus: [{ pid, commande, memoire_octets, cpu }] }`, `{ coupure: true }` ou `{ erreur }`. */
export async function listeProcessus() {
  const r = await appeler("/api/processus");
  if (!r) return { coupure: true };
  if (!r.ok) return { erreur: await causeDe(r) };
  return r.json();
}

/** Arrête un processus (SIGTERM) : `{}`, `{ introuvable }` (404), `{ interdit }` (403), `{ coupure }` ou `{ erreur }`. */
export async function arreterProcessus(pid) {
  const r = await appeler(`/api/processus/${pid}/arreter`, { method: "POST" });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  if (r.status === 404) return { introuvable: true };
  if (r.status === 403) return { interdit: true };
  return { erreur: await causeDe(r) };
}

/** La cause d'un refus du serveur : `erreur` du JSON, sinon le texte, sinon le statut. */
async function causeDe(r) {
  const texte = (await r.text()).trim();
  try {
    return JSON.parse(texte).erreur || texte;
  } catch {
    return texte || `erreur ${r.status}`;
  }
}

const q = encodeURIComponent;

/** Ajoute `worktree=<choisi>` à une route git, sauf pour le projet. */
function git(chemin) {
  const w = choisi();
  if (w === "") return chemin;
  return `${chemin}${chemin.includes("?") ? "&" : "?"}worktree=${q(w)}`;
}

/** Lit la réponse d'erreur du serveur : `{ cause, message }`, avec `detail` ou `partie` (graphique en cause) s'ils sont donnés. */
async function erreurServeur(r) {
  try {
    const { cause, message, detail, partie } = await r.json();
    return { cause, message, ...(detail && { detail }), ...(partie && { partie }) };
  } catch {
    return { cause: "erreur", message: `erreur ${r.status}` };
  }
}

/** `{ entrees: [{ nom, dossier, ignore }] }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function listerDossier(chemin) {
  const r = await appeler(`/api/fichiers?chemin=${q(chemin)}`);
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** `{ contenu, version }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function lireFichier(chemin) {
  const r = await appeler(`/api/fichier?chemin=${q(chemin)}`);
  if (!r) return { coupure: true };
  if (r.ok) {
    try {
      return { contenu: await r.text(), version: r.headers.get("x-version") };
    } catch {
      return { coupure: true };
    }
  }
  return erreurServeur(r);
}

/**
 * Un classeur (REQ-262) pour l'éditeur : `{ contenu, version, elements }`, le contenu étant les octets `.xlsx` en base64 (le texte de l'onglet) ;
 * `{ contenu: "", elements: false }` si le fichier ne se lit pas (422) ; sinon `{ cause, message }` ou `{ coupure: true }`.
 */
export async function lireClasseurTexte(chemin) {
  const r = await appeler(`/api/classeur?chemin=${q(chemin)}`);
  if (!r) return { coupure: true };
  if (r.status === 422) return { contenu: "", elements: false };
  if (!r.ok) return erreurServeur(r);
  try {
    return { contenu: enBase64(new Uint8Array(await r.arrayBuffer())), version: r.headers.get("x-version"), elements: r.headers.get("x-elements") === "1" };
  } catch {
    return { coupure: true };
  }
}

/** Écrit un classeur (texte en base64) : `{ version }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function ecrireClasseurTexte(chemin, contenu, version) {
  const v = version ? `&version=${q(version)}` : "";
  const r = await appeler(`/api/classeur?chemin=${q(chemin)}${v}`, { method: "PUT", body: depuisBase64(contenu) });
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Réglages gardés dans une image : `{ parametres }`, `{ aucun: true }`, `{ simple: true, message }` (sources disparues, réglages retirés), `{ cause, message }` ou `{ coupure: true }`. */
export async function lireGraphique(chemin) {
  const r = await appeler(`/api/graphique?chemin=${q(chemin)}`);
  if (!r) return { coupure: true };
  return r.ok ? r.json() : erreurServeur(r);
}

/** Écrit l'image : `{ chemin }`, `{ cause, message, partie? }` (409 `existe` si le chemin est pris et `remplacer` faux) ou `{ coupure: true }`. */
export async function ecrireGraphique(chemin, parametres, remplacer) {
  const r = await appeler("/api/graphique", { method: "POST", body: JSON.stringify({ chemin, parametres, remplacer }) });
  if (!r) return { coupure: true };
  return r.ok ? r.json() : erreurServeur(r);
}

/** Redessine l'image d'après ses sources : comme `lireGraphique` (`{ parametres }` ou `{ simple: true, message }`), ou `{ cause, message, partie? }`. */
export async function rafraichirGraphique(chemin) {
  const r = await appeler(`/api/graphique/rafraichir?chemin=${q(chemin)}`, { method: "POST" });
  if (!r) return { coupure: true };
  return r.ok ? r.json() : erreurServeur(r);
}

async function action(chemin, options) {
  const r = await appeler(chemin, options);
  if (!r) return { coupure: true };
  if (r.ok) return {};
  return erreurServeur(r);
}

/** Donne au projet l'accord de confiance aux serveurs de langage (REQ-290). Rend `{}`, `{ cause, message }` ou `{ coupure: true }`. */
export const donnerConfianceLsp = () => action("/api/lsp/confiance", { method: "POST" });

/** `type` : "fichier" ou "dossier". Rend `{}` ou `{ cause, message }` ou `{ coupure: true }`. */
export const creerChemin = (chemin, type) => action(`/api/fichiers/creer?chemin=${q(chemin)}&type=${type}`, { method: "POST" });
export const renommerChemin = (de, vers) => action(`/api/fichiers/renommer?de=${q(de)}&vers=${q(vers)}`, { method: "POST" });
/** Copie `de` dans le dossier `dans`. Rend `{ chemin }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function copierChemin(de, dans) {
  const r = await appeler(`/api/fichiers/copier?de=${q(de)}&dans=${q(dans)}`, { method: "POST" });
  if (!r) return { coupure: true };
  if (!r.ok) return erreurServeur(r);
  try {
    return { chemin: (await r.json()).chemin };
  } catch {
    return { coupure: true };
  }
}
/**
 * Importe un fichier (`corps` : ses octets) ou un dossier vide dans `dans`. Même retour que `copierChemin`.
 * Le corps part par `XMLHttpRequest` : `surProgression(octetsPartis)` suit l'envoi (REQ-185).
 */
export function importerChemin(dans, nom, type, corps, surProgression) {
  return new Promise((fin) => {
    const xhr = new XMLHttpRequest();
    const coupure = () => fin({ coupure: true });
    xhr.open("POST", `/api/fichiers/importer?dans=${q(dans)}&nom=${q(nom)}&type=${q(type)}`);
    xhr.upload.addEventListener("progress", (e) => surProgression?.(e.loaded));
    xhr.addEventListener("error", coupure);
    xhr.addEventListener("abort", coupure);
    xhr.addEventListener("timeout", coupure);
    xhr.addEventListener("load", () => {
      let json;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) return fin(typeof json?.chemin === "string" ? { chemin: json.chemin } : { coupure: true });
      if (json?.cause) return fin(json.detail ? { cause: json.cause, message: json.message, detail: json.detail } : { cause: json.cause, message: json.message });
      fin({ cause: "erreur", message: `erreur ${xhr.status}` });
    });
    xhr.send(type === "fichier" ? corps : null);
  });
}
/** Met `chemins` dans le presse-papiers de Windows (WSL). Rend `{ wsl }`, `{ cause, message, detail? }` ou `{ coupure: true }`. */
export async function copierVersWindows(chemins) {
  const r = await appeler("/api/fichiers/presse-papiers-windows", { method: "POST", body: JSON.stringify({ chemins }) });
  if (!r) return { coupure: true };
  if (!r.ok) return erreurServeur(r);
  try {
    return { wsl: (await r.json()).wsl === true };
  } catch {
    return { coupure: true };
  }
}
/** Le presse-papiers de Windows contient-il encore ce que le dernier « Copier » y a mis ? Toute erreur : `false` (REQ-180). */
export async function presseWindowsEstYaide() {
  const r = await appeler("/api/fichiers/presse-papiers-windows");
  if (!r?.ok) return false;
  try {
    return (await r.json()).yaide === true;
  } catch {
    return false;
  }
}
export const supprimerChemin = (chemin) => action(`/api/fichier?chemin=${q(chemin)}`, { method: "DELETE" });

/** Écrit le fichier. `version` : celle lue ou écrite en dernier. Rend `{ version }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function ecrireFichier(chemin, contenu, version) {
  const v = version ? `&version=${q(version)}` : "";
  const r = await appeler(`/api/fichier?chemin=${q(chemin)}${v}`, { method: "PUT", body: contenu });
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Un workflow par ses routes (REQ-191) : `{ workflow: { nom, publie, aPublier, empreinte, noeuds, liens } }` (`empreinte` : celle du contenu lu, à renvoyer à « Publier », REQ-288), `{ illisible: true }` (absent ou abîmé) ou `{ coupure: true }`. */
export async function lireWorkflow(fichier) {
  const r = await appeler(`/api/workflows/${q(fichier)}`);
  if (!r) return { coupure: true };
  if (!r.ok) return { illisible: true };
  try {
    const { nom, publie, aPublier, empreinte, noeuds, liens } = await r.json();
    return { workflow: { nom, publie: Boolean(publie), aPublier: Boolean(aPublier), empreinte, noeuds, liens } };
  } catch {
    return { coupure: true };
  }
}

/** Enregistre les nœuds et les liens d'un workflow : `{ empreinte, aPublier }` (celles du fichier écrit), `{ cause: "publie" }` (409), `{ cause, message }` ou `{ coupure: true }`. */
export async function ecrireWorkflow(fichier, { noeuds, liens }) {
  const r = await appeler(`/api/workflows/${q(fichier)}`, json("PUT", { noeuds, liens }));
  if (!r) return { coupure: true };
  let corps = {};
  try {
    corps = await r.json();
  } catch {
    // Corps illisible : le statut seul le dit.
  }
  if (r.ok) return { empreinte: corps.empreinte, aPublier: Boolean(corps.aPublier) };
  if (r.status === 409) return { cause: "publie" };
  return { cause: "erreur", message: corps.message ?? corps.erreur ?? `erreur ${r.status}` };
}

/** Les workflows du projet (REQ-190) : `{ workflows: [{ nom, fichier, publie }], erreurs: [texte] }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function listerWorkflows() {
  const r = await appeler("/api/workflows");
  if (!r) return { coupure: true };
  try {
    const corps = await r.json();
    if (r.ok && Array.isArray(corps.workflows)) return { workflows: corps.workflows, erreurs: Array.isArray(corps.erreurs) ? corps.erreurs : [] };
  } catch {
    // Réponse illisible : le statut seul le dit.
  }
  return { cause: "erreur", message: `erreur ${r.status}` };
}

/** Réponse d'une écriture de workflow : le workflow, `{ refus }` (400), `{ problemes }` (422, vérification), `{ cause, message }` ou `{ coupure: true }`. */
async function ecritureWorkflow(chemin, options) {
  const r = await appeler(chemin, options);
  if (!r) return { coupure: true };
  let corps = {};
  try {
    corps = await r.json();
  } catch {
    // Corps absent ou illisible.
  }
  if (r.ok) return corps;
  if (r.status === 400 && typeof corps.message === "string") return { refus: corps.message };
  if (r.status === 422 && Array.isArray(corps.messages)) return { problemes: corps.messages };
  if (r.status === 412 && Array.isArray(corps.messages)) return { change: true, problemes: corps.messages };
  return { cause: "erreur", message: corps.message ?? corps.erreur ?? `erreur ${r.status}` };
}
/** Supprime un brouillon (REQ-282) : `{}`, `{ cause: "publie" }` (409), `{ cause: "inconnu" }` (404), `{ cause, message }` ou `{ coupure: true }`. */
export async function supprimerWorkflow(fichier) {
  const r = await appeler(`/api/workflows/${q(fichier)}`, { method: "DELETE" });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  if (r.status === 409) return { cause: "publie" };
  if (r.status === 404) return { cause: "inconnu" };
  return erreurServeur(r);
}
export const creerWorkflow = (nom) => ecritureWorkflow("/api/workflows", json("POST", { nom }));
/** `empreinte` : celle du contenu lu (REQ-288) ; fichier changé depuis (412) : `{ change: true, problemes }`. */
export const publierWorkflow = (fichier, empreinte) => ecritureWorkflow(`/api/workflows/${q(fichier)}/publier`, json("POST", { empreinte }));
export const depublierWorkflow = (fichier) => ecritureWorkflow(`/api/workflows/${q(fichier)}/depublier`, { method: "POST" });

/** Le nœud en cours d'un workflow (REQ-197, DEC-128) : `{ publie, aPublier, enCours }` (`enCours` : l'identifiant du nœud, ou rien), `{ cause, message }` ou `{ coupure: true }`. */
export async function executionWorkflow(fichier) {
  const r = await appeler(`/api/workflows/${q(fichier)}/execution`);
  if (!r) return { coupure: true };
  try {
    const corps = await r.json();
    if (r.ok) return { publie: Boolean(corps.publie), aPublier: Boolean(corps.aPublier), enCours: typeof corps.enCours === "string" ? corps.enCours : null };
  } catch {
    // Réponse illisible : le statut seul le dit.
  }
  return { cause: "erreur", message: `erreur ${r.status}` };
}

/** Arrête l'exécution en cours (REQ-198) : `{}`, `{ cause: "aucune", message }` (409 : rien ne tourne), `{ cause: "erreur", message }` ou `{ coupure: true }`. */
export async function arreterWorkflow(fichier) {
  const r = await appeler(`/api/workflows/${q(fichier)}/arreter`, { method: "POST" });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  let texte = "";
  try {
    texte = await r.text();
  } catch {
    // Corps illisible : le statut seul le dit.
  }
  return { cause: r.status === 409 ? "aucune" : "erreur", message: texte || `erreur ${r.status}` };
}

/**
 * Les trois prochaines minutes d'une expression cron, à l'heure de la machine (REQ-204, DEC-130) :
 * `{ dates }` (« AAAA-MM-JJTHH:MM »), `{ illisible: true }`, `{ aucune: true }` ou `{ indisponible: true }` (connexion perdue, erreur du serveur).
 */
export async function prochainesFoisCron(expression) {
  const r = await appeler(`/api/cron?expression=${q(expression)}`);
  if (!r || !r.ok) return { indisponible: true };
  try {
    const corps = await r.json();
    if (Array.isArray(corps.dates)) return { dates: corps.dates.filter((d) => typeof d === "string") };
    if (corps.illisible) return { illisible: true };
    if (corps.aucune) return { aucune: true };
  } catch {
    // Réponse illisible : la page dit que les dates sont indisponibles.
  }
  return { indisponible: true };
}

/** `{ chemin: texte | null }` d'une route qui répond pour une liste de chemins, ou null si le serveur ne répond pas. */
async function parChemins(route, chemins) {
  const r = await appeler(route, { method: "POST", body: chemins.join("\n"), signal: AbortSignal.timeout(2000) });
  if (!r || !r.ok) return null;
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Version de chaque chemin (`null` si le fichier n'existe plus), ou null si le serveur ne répond pas. */
export const versionsFichiers = (chemins) => parChemins("/api/fichiers/versions", chemins);

/** Empreinte du contenu de chaque chemin (`null` si le fichier n'existe plus) : une date seule ne la change pas (REQ-281). Null si le serveur ne répond pas. */
export const empreintesFichiers = (chemins) => parChemins("/api/fichiers/empreintes", chemins);

/** GET d'une route git : le JSON, `{ cause, message }` ou `{ coupure: true }`. */
async function lireGit(chemin) {
  const r = await appeler(git(chemin));
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** `{ branche, detachee, branches, changements: [{ chemin, statut, indexe }], worktrees: [{ chemin, nom, branche, detachee }] }`, `{ cause, message }` ou `{ coupure: true }`. 200 aussi hors dépôt ou si git refuse : `{ cause, message }` (REQ-045, AC-045-12). */
export const gitEtat = () => lireGit("/api/git/etat");

/** `{ binaire, trop_gros, diff }`, `{ cause, message }` ou `{ coupure: true }`. */
export const gitDiff = (chemin) => lireGit(`/api/git/diff?chemin=${q(chemin)}`);

/** `{ commits: [{ hash, hashCourt, parents, branches, tags, auteur, date, message }], head, limite }`, `{ cause, message }` ou `{ coupure: true }`. */
export const gitHistorique = () => lireGit("/api/git/historique");

/** `{ fichiers: [{ chemin, lettre }] }` : fichiers qui diffèrent entre le disque et `commit`. */
export const gitComparaison = (commit) => lireGit(`/api/git/comparaison?commit=${q(commit)}`);

/** `{ disque, commit, binaire, trop_gros }` (`null` : fichier absent de ce côté). */
export const gitComparaisonFichier = (commit, chemin) =>
  lireGit(`/api/git/comparaison/fichier?commit=${q(commit)}&chemin=${q(chemin)}`);

/** Les actions git rendent `{}`, `{ cause, message }` ou `{ coupure: true }`. */
export const gitIndexer = (chemin) => action(git(`/api/git/indexer?chemin=${q(chemin)}`), { method: "POST" });
export const gitCommit = (texte) => action(git("/api/git/commit"), { method: "POST", body: texte });
export const gitBranche = (nom) => action(git(`/api/git/branche?nom=${q(nom)}`), { method: "POST" });
export const gitSupprimerBranche = (nom) => action(git(`/api/git/branche/supprimer?nom=${q(nom)}`), { method: "POST" });
export const gitSupprimerWorktree = () => action(git("/api/git/worktree/supprimer"), { method: "POST" });
export const gitPull = () => action(git("/api/git/pull"), { method: "POST" });
export const gitPush = () => action(git("/api/git/push"), { method: "POST" });

/** `{ resultats: [{ chemin, ligne, texte, debut, fin }], limite }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function chercherTexte(texte) {
  const r = await appeler(`/api/recherche?q=${q(texte)}`);
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** `{ chemins: [texte…] }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function listerChemins() {
  const r = await appeler("/api/chemins");
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Skills des agents `dossiers` (REQ-258) : `[{ agent, nom, skill, description }]` (description `null` si elle manque), ou `{ coupure: true }`. */
export async function skillsAgents(dossiers) {
  const r = await appeler(`/api/agent/skills?agents=${q(dossiers.join(","))}`);
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Journal des tours déclenchés (REQ-173) : `{ numero, entrees: [{ numero, agent, sorte, evenement, phrase? }] }`, ou null. Sans `depuis`, aucune entrée. */
export async function declenchements(depuis) {
  const r = await appeler(depuis === undefined ? "/api/agent/declenchements" : `/api/agent/declenchements?depuis=${depuis}`);
  if (!r?.ok) return null;
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Journal des logs (REQ-186) : `{ purge, lignes: [{ numero, heure, severite, message, detail? }] }` après le numéro `apres`, ou null. */
export async function lireJournal(apres) {
  const r = await appeler(`/api/journal?apres=${apres}`);
  if (!r?.ok) return null;
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Envoie des lignes de la page `[{ heure, severite, message, detail? }]` ; vrai si le serveur les a prises. */
export async function ecrireJournal(lignes) {
  const r = await appeler("/api/journal", { method: "POST", body: JSON.stringify({ lignes }) });
  return Boolean(r?.ok);
}

/** Vide le journal : "ok", "coupure" ou "erreur". */
export async function purgerJournal() {
  const r = await appeler("/api/journal", { method: "DELETE" });
  if (!r) return "coupure";
  return r.ok ? "ok" : "erreur";
}

/** `{ providers: [{ id, nom, adresse, cle, cleObligatoire }], profils, erreur, demanderAvantCommande, fichierConfig, configIllisible }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function reglagesAgent() {
  const r = await appeler("/api/agent/reglages");
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Rend `{}`, `{ champ: "adresse" }` (400), `{ cause, message }` ou `{ coupure: true }`. La clé vide n'est pas envoyée. */
export async function enregistrerProvider(id, { adresse, cle }) {
  const corps = cle ? { adresse, cle } : { adresse };
  const r = await appeler(`/api/agent/providers/${q(id)}`, { method: "PUT", body: JSON.stringify(corps) });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  if (r.status === 400) {
    try {
      const { champ } = await r.json();
      if (champ === "adresse") return { champ };
    } catch {
      // Corps illisible : traité comme une erreur du serveur.
    }
  }
  return erreurServeur(r);
}

/** Règle « Demander avant une commande » (REQ-291) : rend `{}`, `{ cause, message }` ou `{ coupure: true }`. */
export async function enregistrerConfirmation(valeur) {
  const r = await appeler("/api/agent/confirmation", { method: "PUT", body: JSON.stringify({ valeur }) });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  try {
    const c = await r.json();
    return { cause: "erreur", message: c.message ?? c.erreur ?? `erreur ${r.status}` };
  } catch {
    return { cause: "erreur", message: `erreur ${r.status}` };
  }
}

export const supprimerCle = (id) => action(`/api/agent/providers/${q(id)}/cle`, { method: "DELETE" });

/** Rend les réglages (`{ providers, profils, erreur }`), `{ cause, message }` ou `{ coupure: true }`. Un refus 400 par champ donne `cause: "invalide"`. */
async function reglagesApres(chemin, options) {
  const r = await appeler(chemin, options);
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  if (r.status === 400) {
    try {
      const { erreurs } = await r.json();
      if (Array.isArray(erreurs)) return { cause: "invalide", message: `valeur refusée (${erreurs.map((e) => e.champ).join(", ")})` };
    } catch {
      // Corps illisible : traité comme une erreur du serveur.
    }
  }
  return erreurServeur(r);
}

/** `profil` : `{ id?, nom, provider, modele, effort?, temperature?, sortieMax?, fenetre?, defaut }`. */
export const enregistrerProfil = (profil) => reglagesApres("/api/agent/profils", { method: "PUT", body: JSON.stringify(profil) });
export const supprimerProfil = (id) => reglagesApres(`/api/agent/profils/${q(id)}`, { method: "DELETE" });

/** `agents` : dossiers des agents, au premier message d'une conversation avec agents. Rend `{ conversation }`, `{ refus, provider }` (409), `{ cause, message }` ou `{ coupure: true }`. */
export async function envoyerMessage({ conversation, profil, agents, texte }) {
  const corps = conversation ? { conversation, profil, texte } : agents ? { agents, texte } : { profil, texte };
  const r = await appeler("/api/agent/messages", { method: "POST", body: JSON.stringify(corps) });
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  if (r.status === 409) {
    try {
      const { refus, provider } = await r.json();
      return { refus, provider };
    } catch {
      // Corps illisible : traité comme une erreur du serveur.
    }
  }
  return erreurServeur(r);
}

/** Rend `{ titre, profil, enCours, tokens, total, entrees }`, `{ introuvable: true }` (404), `{ cause, message }` ou `{ coupure: true }`. */
export async function lireConversation(id, depuis = 0) {
  const r = await appeler(`/api/agent/conversations/${q(id)}?depuis=${depuis}`);
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  if (r.status === 404) return { introuvable: true };
  return erreurServeur(r);
}

/** Réponse à la demande d'autorisation `demande` (REQ-291). Rend `{}`, `{ disparue: true }` (déjà traitée ou inconnue : 404), `{ cause, message }` ou `{ coupure: true }`. */
export async function repondreAutorisationAgent(conversation, demande, autoriser) {
  const r = await appeler(`/api/agent/conversations/${q(conversation)}/autorisation`, { method: "POST", body: JSON.stringify({ demande, autoriser }) });
  if (!r) return { coupure: true };
  if (r.ok) return {};
  if (r.status === 404) return { disparue: true };
  return erreurServeur(r);
}

export const arreterConversation = (id) => action(`/api/agent/conversations/${q(id)}/arreter`, { method: "POST" });

/** `[{ id, titre, maj }]`, la plus récente en premier ; null si le serveur ne répond pas. */
export async function listeConversations() {
  const r = await appeler("/api/agent/conversations");
  if (!r || !r.ok) return null;
  return r.json();
}

/** `{ agents: [{ dossier, nom, avatar, couleur, profil? }], erreurs: [chemin…] }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function listerAgents() {
  const r = await appeler("/api/agent/agents");
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Supprime le dossier d'un agent (REQ-256). Rend `{}`, `{ cause, message }` ou `{ coupure: true }`. */
export const supprimerAgent = (dossier) => action(`/api/agents/${q(dossier)}`, { method: "DELETE" });

/**
 * `saisie` : `{ dossier?, nom, avatar, couleur, profil?, template? }` (sans `dossier` : création ; `template` : id d'un template, REQ-253).
 * Rend l'agent enregistré, `{ cause: "invalide", message, champs }` (400), `{ cause, message }` ou `{ coupure: true }`.
 */
export async function enregistrerAgent(saisie) {
  const r = await appeler("/api/agent/agents", { method: "PUT", body: JSON.stringify(saisie) });
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  if (r.status === 400) {
    try {
      const { erreurs } = await r.json();
      if (Array.isArray(erreurs)) {
        const champs = erreurs.map((e) => e.champ);
        return { cause: "invalide", message: `valeur refusée (${champs.join(", ")})`, champs };
      }
    } catch {
      // Corps illisible : traité comme une erreur du serveur.
    }
  }
  return erreurServeur(r);
}

/** Les templates d'agents embarqués, dans l'ordre du serveur : `[{ id, nom, categorie, description, avatar, couleur }]`, `{ cause, message }` ou `{ coupure: true }` (REQ-253). */
export async function templatesAgents() {
  const r = await appeler("/api/agents/templates");
  if (!r) return { coupure: true };
  if (r.ok) return r.json();
  return erreurServeur(r);
}

/** Vrai si une installation d'opencode 2 est détectée par le serveur ; faux sans réponse. */
export async function opencodeDisponible() {
  const r = await appeler("/api/opencode");
  if (!r || !r.ok) return false;
  return (await r.json()).disponible === true;
}

/** Racine de l'API d'opencode relayée par Yaide : celle du serveur de l'environnement `environnement` (REQ-184), sinon celle sans environnement. */
export const racineOpencode = (environnement) => (environnement === undefined ? "/api/opencode/api" : `/api/opencode/env/${q(environnement)}/api`);

/**
 * Appel de l'API d'opencode, relayée par Yaide. Rend `{ donnees }` (corps JSON, null s'il est vide),
 * `{ coupure: true }`, `{ erreur: raison }` (503 ou autre échec) ou `{ disparue: true }` (404).
 * `environnement` : nom de l'environnement de la session, `undefined` sans environnement.
 */
async function appelOpencode(chemin, options, environnement) {
  const r = await appeler(`${racineOpencode(environnement)}${chemin}`, options);
  if (!r) return { coupure: true };
  if (r.status === 404) return { disparue: true };
  const texte = await r.text().catch(() => "");
  if (r.ok) {
    try {
      return { donnees: texte ? JSON.parse(texte) : null };
    } catch {
      return { erreur: "réponse illisible" };
    }
  }
  let raison = texte.trim();
  try {
    raison = JSON.parse(texte).message ?? raison;
  } catch {
    // Texte brut : gardé tel quel.
  }
  return { erreur: raison || `erreur ${r.status}` };
}

const json = (methode, corps) => ({ method: methode, headers: { "content-type": "application/json" }, body: JSON.stringify(corps) });

// Chaque appel prend, en dernier, l'environnement de sa session (REQ-184).
/** `dossier` : le dossier du projet. Rend `{ donnees: { data: session } }` (voir `appelOpencode`). */
export const creerSession = (dossier, env) => appelOpencode("/session", json("POST", { location: { directory: dossier } }), env);
export const session = (id, env) => appelOpencode(`/session/${q(id)}`, undefined, env);
/** Une page de l'historique, du plus ancien au plus récent ; `curseur` : `cursor.next` de la page précédente. */
export const messages = (id, curseur, env) => appelOpencode(`/session/${q(id)}/message?limit=200&${curseur ? `cursor=${q(curseur)}` : "order=asc"}`, undefined, env);
export const sessionsFilles = (id, env) => appelOpencode(`/session?parentID=${q(id)}`, undefined, env);
/** Sessions racines du dossier du projet, la plus récente d'abord (50 par défaut) : `{ donnees: { data: [...] } }`. Toujours sur le serveur sans environnement. */
export const sessionsOpencode = (dossier) => appelOpencode(`/session?directory=${q(dossier)}&parentID=null&order=desc`);
const pieces = ({ files, skills } = {}) => ({ ...(files?.length ? { files } : {}), ...(skills?.length ? { skills } : {}) });
export const envoyer = (id, texte, joints, env) => appelOpencode(`/session/${q(id)}/prompt`, json("POST", { text: texte, ...pieces(joints) }), env);
const lieu = (dossier) => `location%5Bdirectory%5D=${q(dossier)}`;
/** Commandes, skills et fichiers d'opencode pour le dossier du projet : `{ donnees: { data: [...] } }`. */
export const commandesOpencode = (dossier, env) => appelOpencode(`/command?${lieu(dossier)}`, undefined, env);
export const skillsOpencode = (dossier, env) => appelOpencode(`/skill?${lieu(dossier)}`, undefined, env);
export const chercherFichiersOpencode = (dossier, texte, env) => appelOpencode(`/fs/find?${lieu(dossier)}&query=${q(texte)}&limit=20`, undefined, env);
/** `POST /session/{id}/command` : `name`, `text`, et `files` et `skills` s'ils ne sont pas vides. */
export const executerCommande = (id, { name, text, files, skills }, env) => appelOpencode(`/session/${q(id)}/command`, json("POST", { name, text, ...pieces({ files, skills }) }), env);
export const interrompre = (id, env) => appelOpencode(`/session/${q(id)}/interrupt`, { method: "POST" }, env);
export const autorisations = (sessionId, env) => appelOpencode(`/session/${q(sessionId)}/permission`, undefined, env);
/** `decision` : "once", "always" ou "reject". */
export const repondreAutorisation = (sessionId, id, decision, env) => appelOpencode(`/session/${q(sessionId)}/permission/${q(id)}/reply`, json("POST", { decision }), env);
export const questions = (sessionId, env) => appelOpencode(`/session/${q(sessionId)}/form`, undefined, env);
/** `reponse` : valeurs par clé de champ. */
export const repondreQuestion = (sessionId, id, reponse, env) => appelOpencode(`/session/${q(sessionId)}/form/${q(id)}/reply`, json("POST", { answer: reponse }), env);
export const ignorerQuestion = (sessionId, id, env) => appelOpencode(`/session/${q(sessionId)}/form/${q(id)}`, { method: "DELETE" }, env);

export const modelesOpencode = (env) => appelOpencode("/model", undefined, env);
export const modeleParDefaut = (env) => appelOpencode("/model/default", undefined, env);
/** `variant` n'est envoyé que s'il a une valeur. */
export const choisirModele = (sessionId, { id, providerID, variant }, env) =>
  appelOpencode(`/session/${q(sessionId)}/model`, json("POST", { model: { id, providerID, ...(variant ? { variant } : {}) } }), env);

/** `{ version, derniere, maj, installee }`, ou null sans réponse valide. */
export async function lireVersion() {
  const r = await appeler("/api/version");
  if (!r || !r.ok) return null;
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Installe la dernière release : `{ ok: true }`, `{ echec: raison }` ou `{ coupure: true }`. */
export async function installerVersion() {
  const r = await appeler("/api/version/maj", { method: "POST" });
  if (!r) return { coupure: true };
  if (r.ok) return { ok: true };
  return { echec: (await r.text()).trim() || `erreur ${r.status}` };
}

/**
 * Appel des routes des serveurs MCP (`mcp.json` du dossier de configuration de l'utilisateur). Toute réponse porte `fichier`, son chemin complet. Rend `{ fichier, serveurs: [{ nom, command, url, args, env: [[nom, valeur]] }] }`,
 * `{ fichier, erreurs: { nom?, command?, env? } }` (refus de la saisie, 422), `{ fichier, cause, message, detail? }` ou `{ coupure: true }`.
 */
async function appelMcp(chemin, options) {
  const r = await appeler(chemin, options);
  if (!r) return { coupure: true };
  let corps;
  try {
    corps = await r.json();
  } catch {
    return { cause: "erreur", message: `erreur ${r.status}` };
  }
  if (r.ok) return corps;
  if (r.status === 422) return { fichier: corps.fichier, erreurs: corps.erreurs ?? {} };
  return { fichier: corps.fichier, cause: corps.cause, message: corps.message, detail: corps.detail };
}

export const lireServeursMcp = () => appelMcp("/api/agent/mcp");
/** `saisie` : `{ ancien?, nom, command, args: [ligne], env: [ligne NOM=valeur] }`. Rend la liste à jour. */
export const enregistrerServeurMcp = (saisie) => appelMcp("/api/agent/mcp/serveurs", json("PUT", saisie));
export const supprimerServeurMcp = (nom) => appelMcp(`/api/agent/mcp/serveurs/${q(nom)}`, { method: "DELETE" });

/**
 * Routes des environnements (`environnements.json` du dossier de configuration). Rend `{ fichier, environnements: [{ nom, variables: { NOM: valeur }, defaut? }] }` (`defaut: true` sur l'environnement par défaut, REQ-202),
 * `{ fichier, champ, message }` (saisie refusée, 400), `{ fichier, cause, message, detail? }` ou `{ coupure: true }`.
 */
async function appelEnvironnements(chemin, options) {
  const r = await appeler(chemin, options);
  if (!r) return { coupure: true };
  let corps;
  try {
    corps = await r.json();
  } catch {
    return { cause: "erreur", message: `erreur ${r.status}` };
  }
  if (r.ok) return corps;
  return { fichier: corps.fichier, champ: corps.champ, cause: corps.cause, message: corps.message, detail: corps.detail };
}

export const lireEnvironnements = () => appelEnvironnements("/api/environnements");
/** `saisie` : `{ ancien?, nom, variables: { NOM: valeur } }`. Rend la liste à jour. */
export const enregistrerEnvironnement = (saisie) => appelEnvironnements("/api/environnements", json("PUT", saisie));
/** Marque (`defaut` vrai) ou démarque l'environnement `nom` comme environnement par défaut (REQ-202). Rend la liste à jour. */
export const marquerEnvironnementDefaut = (nom, defaut) => appelEnvironnements(`/api/environnements/${q(nom)}/defaut`, json("PUT", { defaut }));
export const supprimerEnvironnement = (nom) => appelEnvironnements(`/api/environnements/${q(nom)}`, { method: "DELETE" });

let jetonApercuGarde = null;

/** Jeton de la route d'aperçu, lu une fois ; null sans réponse. */
export async function jetonApercu() {
  if (jetonApercuGarde) return jetonApercuGarde;
  const r = await appeler("/api/apercu");
  if (!r || !r.ok) return null;
  jetonApercuGarde = (await r.json()).jeton;
  return jetonApercuGarde;
}

/** Au retour de la connexion : Yaide a pu être relancé avec un autre jeton. */
export function oublierJetonApercu() {
  jetonApercuGarde = null;
}

export function adresseApercu(jeton, chemin) {
  // Les `../` de tête d'un fichier de worktree : écrits tels quels, le navigateur les efface de l'adresse.
  const [, remontee, reste] = /^((?:\.\.\/)*)([^]*)$/.exec(String(chemin));
  return `/apercu/${jeton}/` + remontee.replaceAll("../", "..%2F") + reste.split("/").map(encodeURIComponent).join("/");
}

/** Octets d'un fichier du projet, avec le type que le serveur tire de son extension : `{ blob }`, ou `{ cause }` : "disparu", "illisible" ou "coupure". */
export async function lireOctets(chemin) {
  const jeton = await jetonApercu();
  const r = jeton && (await appeler(adresseApercu(jeton, chemin), { cache: "no-store" }));
  if (!r) return { cause: "coupure" };
  if (!r.ok) return { cause: r.status === 404 ? "disparu" : "illisible" };
  try {
    return { blob: await r.blob() };
  } catch {
    return { cause: "coupure" };
  }
}

/** Base de connaissance : `{ config, erreur, collections, ajout }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function lireConnaissance() {
  const r = await appeler("/api/connaissance");
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Ajoute des chemins à une collection : `{ numero, collection, total }` (ajout accepté), `{ cause, message }` ou `{ coupure: true }`. */
export async function ajouterConnaissance(collection, chemins, decoupage) {
  const r = await appeler("/api/connaissance/ajouts", json("POST", decoupage ? { collection, chemins, decoupage } : { collection, chemins }));
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Met à jour des chemins dans les collections : `{ numero, total }` (mise à jour acceptée), `{ cause, message }` ou `{ coupure: true }`. */
export async function mettreAJourConnaissance(chemins) {
  const r = await appeler("/api/connaissance/mises-a-jour", json("POST", { chemins }));
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Écrit la configuration de la base (`provider`, `modele`) : l'état de la base, `{ cause, message }` ou `{ coupure: true }`. */
export async function enregistrerConfigConnaissance(provider, modele) {
  const r = await appeler("/api/connaissance/config", json("PUT", { provider, modele }));
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Fichiers d'une collection : `{ nom, fichiers: [chemin], decoupage, recherche: { passages, score_minimal } }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function lireFichiersConnaissance(collection) {
  const r = await appeler(`/api/connaissance/collections/${q(collection)}`);
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Écrit les réglages de recherche d'une collection (REQ-114) : `{ recherche: { passages, score_minimal } }`, `{ cause, message }` ou `{ coupure: true }`. */
export async function enregistrerRechercheConnaissance(collection, recherche) {
  const r = await appeler(`/api/connaissance/collections/${q(collection)}/recherche`, json("PUT", recherche));
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Supprime une collection : l'état de la base relu, `{ cause, message }` ou `{ coupure: true }`. */
export async function supprimerConnaissance(collection) {
  const r = await appeler(`/api/connaissance/collections/${q(collection)}`, { method: "DELETE" });
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/** Recherche dans la base : `{ passages: [{ chemin, debut, fin, collection, score, texte }] }`, `{ cause, message, detail? }` ou `{ coupure: true }`. */
export async function chercherConnaissance(question, collection) {
  const r = await appeler("/api/connaissance/recherche", json("POST", collection ? { question, collection } : { question }));
  if (!r) return { coupure: true };
  try {
    if (r.ok) return await r.json();
  } catch {
    return { coupure: true };
  }
  return erreurServeur(r);
}

/**
 * `GET /api/serveur-mcp` (REQ-189). Rend `{ adresse, fichier_jeton }` (chemin du fichier du jeton, jamais le jeton), `{ indisponible: { de, a } }` (ports tous occupés),
 * `{ message }` (lecture refusée) ou `{ coupure: true }`.
 */
export async function lireServeurMcp() {
  const r = await appeler("/api/serveur-mcp");
  if (!r) return { coupure: true };
  if (!r.ok) return erreurServeur(r);
  try {
    return await r.json();
  } catch {
    return { message: "réponse illisible" };
  }
}

/** Adresse de la WebSocket du serveur de langage de `chemin` (REQ-223) ; `environnement` : nom de l'environnement par défaut, s'il y en a un. */
export const adresseLsp = (chemin, environnement = "") => `${location.origin.replace(/^http/, "ws")}/api/lsp/ws?chemin=${encodeURIComponent(chemin)}&environnement=${encodeURIComponent(environnement)}`;

/** `raccourcis.json` de l'utilisateur (REQ-235) : `{ raccourcis: { commande: raccourci | null } }` ou `{ coupure: true }`. */
export async function lireRaccourcis() {
  const r = await appeler("/api/raccourcis");
  if (!r) return { coupure: true };
  if (r.ok) return { raccourcis: await r.json() };
  return { erreur: (await r.text()).trim() || `erreur ${r.status}` };
}

/** Remplace le fichier par `objet`. Rend `{ raccourcis }`, `{ erreur }` (texte du serveur) ou `{ coupure: true }`. */
export async function ecrireRaccourcis(objet) {
  const r = await appeler("/api/raccourcis", json("PUT", objet));
  if (!r) return { coupure: true };
  if (r.ok) return { raccourcis: await r.json() };
  return { erreur: (await r.text()).trim() || `erreur ${r.status}` };
}

/** Router les liens (`mode` « liens ») ou réorganiser les boîtes (« boites ») d'un whiteboard (REQ-242, REQ-243), sur `selection` (les `id` choisis) s'il y en a : `{ texte, liens, boites }`, `{ erreur }` ou `{ coupure: true }`. */
export async function disposerWhiteboard(texte, mode, selection) {
  const corps = selection?.length > 0 ? { texte, mode, selection } : { texte, mode };
  const r = await appeler("/api/whiteboard/disposition", json("POST", corps));
  if (!r) return { coupure: true };
  if (r.ok) return await r.json();
  return { erreur: `erreur ${r.status}` };
}
