//! Processus des serveurs de langage : un par (racine, serveur, environnement), partagé entre
//! les connexions, arrêté après inactivité (REQ-223, DEC-139).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as MutexStd, Weak};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::{watch, Mutex, Notify};

use crate::journal::{Journal, Severite};
use crate::lsp::installation::Installateur;
use crate::lsp::relais::{ecrire, Conn, Decodeur, Partage, Sortie};
use crate::opencode::{signaler, texte_environnement};
use crate::shells::{delai_sigkill, executable_dans};

/// Un serveur de langage : son nom, son programme et ses arguments.
pub struct Serveur {
    pub nom: &'static str,
    programme: &'static str,
    args: &'static [&'static str],
    /// Argument de la commande de version qui vérifie un programme du `PATH` (DEC-143).
    version: Option<&'static str>,
}

const RUST_ANALYZER: Serveur = Serveur {
    nom: "rust-analyzer",
    programme: "rust-analyzer",
    args: &[],
    version: Some("--version"),
};
const TYPESCRIPT: Serveur = Serveur {
    nom: "typescript-language-server",
    programme: "typescript-language-server",
    args: &["--stdio"],
    version: Some("--version"),
};
const CLANGD: Serveur = Serveur {
    nom: "clangd",
    programme: "clangd",
    args: &[],
    version: Some("--version"),
};
const JDTLS: Serveur = Serveur {
    nom: "jdtls",
    programme: "jdtls",
    args: &[],
    version: None,
};
const PYRIGHT: Serveur = Serveur {
    nom: "pyright",
    programme: "pyright-langserver",
    args: &["--stdio"],
    version: None,
};
const GOPLS: Serveur = Serveur {
    nom: "gopls",
    programme: "gopls",
    args: &[],
    version: Some("version"),
};

/// Le serveur de langage d'un fichier, d'après son extension ; `None` : pas de serveur.
pub fn serveur_pour(chemin: &str) -> Option<&'static Serveur> {
    let ext = Path::new(chemin).extension()?.to_str()?;
    Some(match ext {
        "rs" => &RUST_ANALYZER,
        "js" | "mjs" | "cjs" | "jsx" | "ts" | "mts" | "cts" | "tsx" => &TYPESCRIPT,
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx" => &CLANGD,
        "java" => &JDTLS,
        "py" | "pyi" => &PYRIGHT,
        "go" => &GOPLS,
        _ => return None,
    })
}

/// Le `PATH` où chercher : celui de l'environnement du projet, sinon celui de Yaide.
fn chemin_de_recherche(variables: &[(String, String)]) -> Option<OsString> {
    variables
        .iter()
        .find(|(k, _)| k == "PATH")
        .map(|(_, v)| OsString::from(v))
        .or_else(|| std::env::var_os("PATH"))
}

/// Délai de la commande de version d'un programme du `PATH`.
const DELAI_VERSION: Duration = Duration::from_secs(5);
/// Nombre de caractères de la sortie d'erreur gardés pour le journal.
const TAILLE_ERREUR: usize = 2000;

/// Lance `programme version` sans entrée ni sortie : vrai s'il finit avec le code 0 avant `delai`
/// (sinon il est tué).
async fn verifier(
    programme: &Path,
    version: &str,
    path: Option<&OsString>,
    delai: Duration,
) -> bool {
    let mut commande = Command::new(programme);
    commande
        .arg(version)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .kill_on_drop(true);
    if let Some(p) = path {
        commande.env("PATH", p);
    }
    let Ok(mut enfant) = commande.spawn() else {
        return false;
    };
    match tokio::time::timeout(delai, enfant.wait()).await {
        Ok(statut) => statut.is_ok_and(|s| s.success()),
        Err(_) => {
            signaler(enfant.id().unwrap_or(0) as i32, libc::SIGKILL);
            let _ = enfant.wait().await;
            false
        }
    }
}

/// Ajoute `morceau` à `gardes` et en borne la taille : au moins 4 octets par caractère gardé
/// (plus 3 pour un caractère coupé), pour que la fin compte toujours 2 000 caractères entiers.
fn garder_fin(gardes: &mut Vec<u8>, morceau: &[u8]) {
    gardes.extend_from_slice(morceau);
    if gardes.len() > 8 * TAILLE_ERREUR {
        gardes.drain(..gardes.len() - (4 * TAILLE_ERREUR + 3));
    }
}

/// Les 2 000 derniers caractères de la sortie d'erreur ; « (vide) » s'il n'y en a pas.
fn fin_de_sortie(octets: &[u8]) -> String {
    let texte = String::from_utf8_lossy(octets);
    let texte = texte.trim();
    let debut = texte
        .char_indices()
        .rev()
        .nth(TAILLE_ERREUR - 1)
        .map_or(0, |(i, _)| i);
    let fin = texte[debut..].trim();
    if fin.is_empty() {
        "(vide)".to_string()
    } else {
        fin.to_string()
    }
}

/// Pourquoi un processus n'a pas été lancé : seul l'échec système va au journal.
enum ErreurLancement {
    Introuvable(String),
    Systeme(String),
}

/// Environnement du processus : son nom et ses variables.
pub type Environnement = (String, Vec<(String, String)>);

type Cle = (PathBuf, &'static str, Option<String>);
type Entree = Arc<Mutex<Option<Arc<Processus>>>>;

struct Interne {
    partage: Partage,
    canaux: HashMap<Conn, UnboundedSender<Value>>,
}

struct Processus {
    nom: &'static str,
    dossier: String,
    pgid: i32,
    interne: MutexStd<Interne>,
    stdin: UnboundedSender<Vec<u8>>,
    /// Change à chaque connexion ajoutée ou retirée : repère les minuteries d'inactivité périmées.
    generation: AtomicU64,
    /// Posé avant tout arrêt voulu : la sortie du processus n'est alors pas une erreur.
    voulu: AtomicBool,
    fini: watch::Receiver<bool>,
    reponse_arret: Notify,
    entree: Weak<Mutex<Option<Arc<Processus>>>>,
    inactivite: Duration,
    journal: Arc<Journal>,
}

const ID_ARRET: &str = "yaide-arret";

impl Processus {
    fn est_fini(&self) -> bool {
        *self.fini.borrow()
    }

    fn envoyer(&self, interne: &Interne, sortie: Sortie) {
        for m in sortie.vers_processus {
            let _ = self.stdin.send(ecrire(&m));
        }
        for (c, m) in sortie.vers_connexions {
            if let Some(tx) = interne.canaux.get(&c) {
                let _ = tx.send(m);
            }
        }
    }

    fn ajouter(self: &Arc<Self>) -> Connexion {
        let (tx, rx) = unbounded_channel();
        let mut i = self.interne.lock().unwrap();
        let conn = i.partage.ajouter();
        // Processus déjà fini : le canal se ferme aussitôt, la page voit la fermeture.
        if !self.est_fini() {
            i.canaux.insert(conn, tx);
        }
        self.generation.fetch_add(1, Ordering::SeqCst);
        Connexion {
            processus: self.clone(),
            conn,
            recu: rx,
            neuf: false,
        }
    }

    fn du_processus(&self, msg: Value) {
        if msg.get("id") == Some(&json!(ID_ARRET)) && msg.get("method").is_none() {
            self.reponse_arret.notify_one();
            return;
        }
        let mut i = self.interne.lock().unwrap();
        let sortie = i.partage.du_processus(msg);
        self.envoyer(&i, sortie);
    }

    /// `shutdown`, puis `exit` ; SIGKILL au groupe si le processus ne finit pas.
    async fn arreter(&self) {
        self.voulu.store(true, Ordering::SeqCst);
        if self.est_fini() {
            return;
        }
        let _ = self.stdin.send(ecrire(
            &json!({"jsonrpc": "2.0", "id": ID_ARRET, "method": "shutdown"}),
        ));
        let _ = tokio::time::timeout(Duration::from_secs(2), self.reponse_arret.notified()).await;
        let _ = self
            .stdin
            .send(ecrire(&json!({"jsonrpc": "2.0", "method": "exit"})));
        let mut fini = self.fini.clone();
        if tokio::time::timeout(delai_sigkill(), fini.wait_for(|f| *f))
            .await
            .is_err()
        {
            signaler(self.pgid, libc::SIGKILL);
            let _ = fini.wait_for(|f| *f).await;
        }
    }

    /// Arrête le processus s'il n'a plus de connexion à la fin du délai.
    fn programmer_inactivite(self: &Arc<Self>, generation: u64) {
        let p = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(p.inactivite).await;
            let Some(entree) = p.entree.upgrade() else {
                return;
            };
            // Le verrou de l'entrée est gardé : une connexion qui arrive attend l'arrêt.
            let mut place = entree.lock().await;
            let encore = place.as_ref().is_some_and(|x| Arc::ptr_eq(x, &p));
            if !encore || p.generation.load(Ordering::SeqCst) != generation || p.est_fini() {
                return;
            }
            *place = None;
            p.arreter().await;
            p.journal.ecrire(
                Severite::Information,
                &format!("{} arrêté après inactivité ({}).", p.nom, p.dossier),
            );
        });
    }
}

/// Connexion d'une page à un processus ; la retirer (la lâcher) ferme ses documents.
pub struct Connexion {
    processus: Arc<Processus>,
    conn: Conn,
    /// Messages du serveur pour la page ; `None` : le processus s'est arrêté.
    pub recu: UnboundedReceiver<Value>,
    /// Le processus vient d'être lancé pour cette connexion.
    pub neuf: bool,
}

impl Connexion {
    pub fn envoyer(&self, msg: Value) {
        let mut i = self.processus.interne.lock().unwrap();
        let sortie = i.partage.de_connexion(self.conn, msg);
        self.processus.envoyer(&i, sortie);
    }

    /// Le texte que le serveur voit du document `uri`, s'il est ouvert (REQ-237).
    pub fn texte(&self, uri: &str) -> Option<String> {
        let i = self.processus.interne.lock().unwrap();
        i.partage.texte(uri).map(String::from)
    }

    /// Les derniers diagnostics publiés par le serveur, par document (REQ-237).
    pub fn diagnostics(&self) -> HashMap<String, Vec<Value>> {
        let i = self.processus.interne.lock().unwrap();
        i.partage.diagnostics().clone()
    }
}

impl Drop for Connexion {
    fn drop(&mut self) {
        let p = &self.processus;
        let vide = {
            let mut i = p.interne.lock().unwrap();
            i.canaux.remove(&self.conn);
            let sortie = i.partage.retirer(self.conn);
            p.envoyer(&i, sortie);
            i.canaux.is_empty()
        };
        let generation = p.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if vide {
            p.programmer_inactivite(generation);
        }
    }
}

/// Les processus de serveurs de langage de l'instance.
pub struct Gestionnaire {
    entrees: MutexStd<HashMap<Cle, Entree>>,
    /// Posé dès le début de l'arrêt de Yaide : plus aucun lancement.
    arret: AtomicBool,
    journal: Arc<Journal>,
    installateur: Arc<Installateur>,
    inactivite: Duration,
    /// Résultat de la commande de version, par (programme, `PATH`) : vrai si le programme est bon.
    verifies: Mutex<HashMap<(PathBuf, Option<OsString>), bool>>,
    delai_version: Duration,
}

/// Pourquoi une page n'obtient pas son serveur ; `programme` : celui dont l'installation a échoué.
pub struct Echec {
    pub raison: String,
    pub programme: Option<String>,
}

impl From<String> for Echec {
    fn from(raison: String) -> Self {
        Echec {
            raison,
            programme: None,
        }
    }
}

/// `YAIDE_LSP_INACTIVITE` : secondes d'inactivité avant l'arrêt, 600 par défaut.
fn inactivite_depuis(valeur: Option<&str>) -> Duration {
    Duration::from_secs(valeur.and_then(|v| v.trim().parse().ok()).unwrap_or(600))
}

impl Gestionnaire {
    pub fn new(journal: Arc<Journal>, config: PathBuf) -> Self {
        Gestionnaire {
            entrees: Default::default(),
            arret: Default::default(),
            installateur: Installateur::new(journal.clone(), config),
            journal,
            inactivite: inactivite_depuis(std::env::var("YAIDE_LSP_INACTIVITE").ok().as_deref()),
            verifies: Default::default(),
            delai_version: DELAI_VERSION,
        }
    }

    /// Connecte une page au processus de `serveur` pour `racine` (et `environnement`), lancé au
    /// besoin, après son installation si besoin (`suivi` reçoit sa progression). Erreur : la
    /// raison, à rendre à la page.
    pub async fn connecter(
        &self,
        racine: &Path,
        serveur: &'static Serveur,
        environnement: Option<Environnement>,
        suivi: &UnboundedSender<Value>,
    ) -> Result<Connexion, Echec> {
        let (nom_env, variables) = match environnement {
            Some((n, v)) => (Some(n), v),
            None => (None, Vec::new()),
        };
        let path = chemin_de_recherche(&variables);
        // Serveur déjà installé par Yaide : `installer` n'installe alors que le programme requis
        // qui manque ou est périmé.
        let trouve = self.trouver(serveur, path.clone()).await;
        let installe_par_yaide =
            trouve.is_some() && self.installateur.installe(serveur.nom) == trouve;
        if trouve.is_none() || installe_par_yaide {
            if let Some(Err(e)) = self.installateur.installer(serveur.nom, suivi, path).await {
                return Err(Echec {
                    raison: e.raison,
                    programme: Some(e.programme),
                });
            }
        }
        let cle = (racine.to_path_buf(), serveur.nom, nom_env.clone());
        let entree = self.entrees.lock().unwrap().entry(cle).or_default().clone();
        let mut place = entree.lock().await;
        if self.arret.load(Ordering::SeqCst) {
            return Err("Yaide s'arrête".to_string().into());
        }
        if let Some(p) = place.as_ref().filter(|p| !p.est_fini()) {
            return Ok(p.ajouter());
        }
        let p = self
            .lancer(racine, serveur, &variables, &entree)
            .await
            .map_err(|e| -> Echec {
                match e {
                    ErreurLancement::Introuvable(r) => r.into(),
                    ErreurLancement::Systeme(r) => {
                        self.journal.ecrire(
                            Severite::Erreur,
                            &format!("{} n'a pas démarré : {r}", serveur.nom),
                        );
                        r.into()
                    }
                }
            })?;
        let fin = nom_env.map_or(String::new(), |n| format!(", {}", texte_environnement(&n)));
        self.journal.ecrire(
            Severite::Information,
            &format!("{} démarré ({}{fin}).", serveur.nom, p.dossier),
        );
        *place = Some(p.clone());
        let mut connexion = p.ajouter();
        connexion.neuf = true;
        Ok(connexion)
    }

    /// Le programme du serveur, cherché dans `path` puis parmi ceux que Yaide a installés.
    /// Un programme du `PATH` qui échoue à sa commande de version compte comme absent (DEC-143).
    async fn trouver(&self, serveur: &Serveur, path: Option<OsString>) -> Option<PathBuf> {
        let dossiers = path.iter().flat_map(std::env::split_paths);
        if let Some(chemin) = executable_dans(dossiers, serveur.programme) {
            let Some(version) = serveur.version else {
                return Some(chemin);
            };
            // Le verrou est gardé pendant la vérification : deux connexions ne la font qu'une fois.
            let mut verifies = self.verifies.lock().await;
            let cle = (chemin.clone(), path.clone());
            let bon = match verifies.get(&cle) {
                Some(b) => *b,
                None => {
                    let b = verifier(&chemin, version, path.as_ref(), self.delai_version).await;
                    verifies.insert(cle, b);
                    b
                }
            };
            if bon {
                return Some(chemin);
            }
        }
        self.installateur.installe(serveur.nom)
    }

    /// jdtls installé par Yaide : `java -jar` du launcher de son dossier, avec sa configuration
    /// et un dossier de travail par racine.
    fn jdtls_par_java(
        &self,
        chemin: &Path,
        racine: &Path,
        path: Option<&OsString>,
    ) -> Result<(PathBuf, Vec<OsString>), ErreurLancement> {
        let dossier = chemin.parent().and_then(Path::parent).unwrap_or(chemin);
        let java = executable_dans(path.iter().flat_map(std::env::split_paths), "java")
            .ok_or_else(|| ErreurLancement::Introuvable("java est introuvable.".to_string()))?;
        let lanceur = std::fs::read_dir(dossier.join("plugins"))
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .find(|p| {
                p.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                    n.starts_with("org.eclipse.equinox.launcher_") && n.ends_with(".jar")
                })
            })
            .ok_or_else(|| {
                ErreurLancement::Introuvable("le lanceur de jdtls est introuvable.".to_string())
            })?;
        let somme = ring::digest::digest(
            &ring::digest::SHA256,
            std::os::unix::ffi::OsStrExt::as_bytes(racine.as_os_str()),
        );
        let donnees = self
            .installateur
            .dossier_lsp()
            .join("jdtls-donnees")
            .join(&crate::auth::hex(somme.as_ref())[..16]);
        let mut args: Vec<OsString> = [
            "-Declipse.application=org.eclipse.jdt.ls.core.id1",
            "-Dosgi.bundles.defaultStartLevel=4",
            "-Declipse.product=org.eclipse.jdt.ls.core.product",
            "-Dlog.level=ALL",
            "--add-modules=ALL-SYSTEM",
            "--add-opens",
            "java.base/java.util=ALL-UNNAMED",
            "--add-opens",
            "java.base/java.lang=ALL-UNNAMED",
            "-Djdk.xml.maxGeneralEntitySizeLimit=0",
            "-Djdk.xml.totalEntitySizeLimit=0",
            "-jar",
        ]
        .into_iter()
        .map(OsString::from)
        .collect();
        args.push(lanceur.into());
        args.push("-configuration".into());
        args.push(dossier.join("config_linux").into());
        args.push("-data".into());
        args.push(donnees.into());
        Ok((java, args))
    }

    async fn lancer(
        &self,
        racine: &Path,
        serveur: &'static Serveur,
        variables: &[(String, String)],
        entree: &Entree,
    ) -> Result<Arc<Processus>, ErreurLancement> {
        let chemin = self
            .trouver(serveur, chemin_de_recherche(variables))
            .await
            .ok_or_else(|| {
                ErreurLancement::Introuvable(format!("{} est introuvable.", serveur.programme))
            })?;
        // Le `bin` du programme requis, installé par Yaide, passe devant dans le `PATH` du serveur.
        let path = self
            .installateur
            .path_du_serveur(serveur.nom, chemin_de_recherche(variables));
        let (programme, args) = if serveur.nom == "jdtls"
            && self.installateur.installe("jdtls").as_ref() == Some(&chemin)
        {
            self.jdtls_par_java(&chemin, racine, path.as_ref())?
        } else {
            (chemin, serveur.args.iter().map(OsString::from).collect())
        };
        let lance = programme.clone();
        let mut commande = Command::new(programme);
        commande
            .args(args)
            .current_dir(racine)
            .envs(variables.iter().map(|(k, v)| (k, v)));
        if let Some(p) = &path {
            commande.env("PATH", p);
        }
        let mut enfant = commande
            .env("PWD", racine)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0)
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| {
                ErreurLancement::Systeme(raison_de_lancement(serveur.programme, &lance, &e))
            })?;
        let pgid = enfant.id().unwrap_or(0) as i32;
        let mut stdin = enfant.stdin.take().expect("entrée du processus");
        let mut stdout = enfant.stdout.take().expect("sortie du processus");
        let mut stderr = enfant.stderr.take().expect("sortie d'erreur du processus");
        let (tx_stdin, mut rx_stdin) = unbounded_channel::<Vec<u8>>();
        let (tx_fini, fini) = watch::channel(false);
        let p = Arc::new(Processus {
            nom: serveur.nom,
            dossier: racine
                .file_name()
                .map_or(String::new(), |n| n.to_string_lossy().into_owned()),
            pgid,
            interne: MutexStd::new(Interne {
                partage: Partage::default(),
                canaux: HashMap::new(),
            }),
            stdin: tx_stdin,
            generation: AtomicU64::new(0),
            voulu: AtomicBool::new(false),
            fini,
            reponse_arret: Notify::new(),
            entree: Arc::downgrade(entree),
            inactivite: self.inactivite,
            journal: self.journal.clone(),
        });
        tokio::spawn(async move {
            while let Some(octets) = rx_stdin.recv().await {
                if stdin.write_all(&octets).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        let lecteur = p.clone();
        tokio::spawn(async move {
            let mut decodeur = Decodeur::default();
            let mut tampon = [0u8; 8192];
            while let Ok(n @ 1..) = stdout.read(&mut tampon).await {
                let Ok(messages) = decodeur.pousser(&tampon[..n]) else {
                    break;
                };
                for m in messages {
                    lecteur.du_processus(m);
                }
            }
        });
        // Toute la sortie d'erreur est lue ; seule la fin est gardée.
        let erreur = tokio::spawn(async move {
            let mut gardes: Vec<u8> = Vec::new();
            let mut tampon = [0u8; 8192];
            while let Ok(n @ 1..) = stderr.read(&mut tampon).await {
                garder_fin(&mut gardes, &tampon[..n]);
            }
            gardes
        });
        let lance = Instant::now();
        let guetteur = p.clone();
        tokio::spawn(async move {
            let statut = enfant.wait().await;
            let _ = tx_fini.send(true);
            if !guetteur.voulu.load(Ordering::SeqCst) {
                let cause = match statut.ok().and_then(|s| s.code()) {
                    Some(c) => format!("s'est arrêté avec le code {c}"),
                    None => "s'est arrêté".to_string(),
                };
                guetteur.journal.ecrire(
                    Severite::Erreur,
                    &format!("{} {cause} ({}).", guetteur.nom, guetteur.dossier),
                );
                if lance.elapsed() < Duration::from_secs(10) {
                    // Un petit-fils qui garde la sortie ouverte ne bloque pas la ligne.
                    let octets = tokio::time::timeout(Duration::from_secs(1), erreur)
                        .await
                        .ok()
                        .and_then(Result::ok)
                        .unwrap_or_default();
                    guetteur.journal.ecrire(
                        Severite::Erreur,
                        &format!(
                            "{} s'est arrêté juste après son lancement ({}). Sortie d'erreur : {}",
                            guetteur.nom,
                            guetteur.dossier,
                            fin_de_sortie(&octets)
                        ),
                    );
                }
            }
            // Les pages voient la fermeture de leur canal.
            guetteur.interne.lock().unwrap().canaux.clear();
        });
        Ok(p)
    }

    /// Arrêt de Yaide : tous les processus s'arrêtent ensemble.
    pub async fn arreter(&self) {
        self.arret.store(true, Ordering::SeqCst);
        let entrees: Vec<Entree> = self.entrees.lock().unwrap().values().cloned().collect();
        let mut taches = tokio::task::JoinSet::new();
        for e in entrees {
            taches.spawn(async move {
                if let Some(p) = e.lock().await.take() {
                    p.arreter().await;
                }
            });
        }
        while taches.join_next().await.is_some() {}
    }
}

/// La raison d'un échec de lancement : un programme présent dont `spawn` dit « introuvable » manque
/// de son interpréteur ou d'une bibliothèque.
fn raison_de_lancement(programme: &str, chemin: &Path, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound && chemin.is_file() {
        format!(
            "{programme} : le programme existe mais son interpréteur ou une bibliothèque est introuvable ({})",
            chemin.display()
        )
    } else {
        format!("{programme} : {e}")
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn REQ223_AC10_interpreteur_introuvable_est_dit() {
        use std::os::unix::fs::PermissionsExt;
        let dossier = std::env::temp_dir().join(format!("interp-{}", std::process::id()));
        std::fs::create_dir_all(&dossier).unwrap();
        let script = dossier.join("serveur");
        std::fs::write(&script, "#!/inexistant/interprete\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let e = std::process::Command::new(&script).spawn().unwrap_err();
        assert_eq!(
            raison_de_lancement("rust-analyzer", &script, &e),
            format!(
                "rust-analyzer : le programme existe mais son interpréteur ou une bibliothèque est introuvable ({})",
                script.display()
            )
        );
        let refus = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert_eq!(
            raison_de_lancement("rust-analyzer", &script, &refus),
            format!("rust-analyzer : {refus}")
        );
        let _ = std::fs::remove_dir_all(&dossier);
    }

    #[test]
    fn serveur_par_extension() {
        let nom = |c: &str| serveur_pour(c).map(|s| s.nom);
        assert_eq!(nom("src/main.rs"), Some("rust-analyzer"));
        assert_eq!(nom("a.ts"), Some("typescript-language-server"));
        assert_eq!(nom("b.mjs"), Some("typescript-language-server"));
        assert_eq!(nom("c.hpp"), Some("clangd"));
        assert_eq!(nom("A.java"), Some("jdtls"));
        assert_eq!(nom("x.pyi"), Some("pyright"));
        assert_eq!(nom("m.go"), Some("gopls"));
        assert_eq!(nom("notes.md"), None);
        assert_eq!(nom("Makefile"), None);
    }

    #[tokio::test]
    async fn REQ224_AC11_programme_qui_ne_finit_pas_tue_et_ecarte_apres_le_delai() {
        let dossier = std::env::temp_dir().join(format!("verif-{}", std::process::id()));
        std::fs::create_dir_all(&dossier).unwrap();
        let ecrire = |nom: &str, corps: &str| {
            use std::os::unix::fs::PermissionsExt;
            let f = dossier.join(nom);
            std::fs::write(&f, format!("#!/bin/sh\n{corps}\n")).unwrap();
            std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
            f
        };
        let bon = ecrire("bon", "exit 0");
        let mauvais = ecrire("mauvais", "exit 1");
        let lent = ecrire("lent", "exec sleep 30");
        let delai = Duration::from_millis(200);
        assert!(verifier(&bon, "--version", None, delai).await);
        assert!(!verifier(&mauvais, "--version", None, delai).await);
        let debut = Instant::now();
        assert!(!verifier(&lent, "--version", None, delai).await);
        assert!(debut.elapsed() < Duration::from_secs(5));
        assert!(!verifier(&dossier.join("absent"), "--version", None, delai).await);
        let _ = std::fs::remove_dir_all(&dossier);
    }

    #[test]
    fn REQ224_AC11_gopls_verifie_par_version_pyright_et_jdtls_non() {
        assert_eq!(GOPLS.version, Some("version"));
        assert_eq!(RUST_ANALYZER.version, Some("--version"));
        assert_eq!(CLANGD.version, Some("--version"));
        assert_eq!(TYPESCRIPT.version, Some("--version"));
        assert_eq!(PYRIGHT.version, None);
        assert_eq!(JDTLS.version, None);
    }

    #[test]
    fn REQ223_AC9_fin_de_sortie_d_erreur_2000_caracteres_ou_vide() {
        assert_eq!(fin_de_sortie(b""), "(vide)");
        assert_eq!(fin_de_sortie(b" \n"), "(vide)");
        assert_eq!(fin_de_sortie(b"boum\n"), "boum");
        let long = format!("{}{}", "a".repeat(500), "é".repeat(2000));
        assert_eq!(fin_de_sortie(long.as_bytes()), "é".repeat(2000));
        let juste = "b".repeat(2001);
        assert_eq!(fin_de_sortie(juste.as_bytes()), "b".repeat(2000));
    }

    #[test]
    fn REQ223_AC9_sortie_multi_octets_de_plus_de_8000_octets_garde_2000_caracteres_entiers() {
        for decalage in 0..4 {
            let texte = format!("{}{}", "a".repeat(decalage), "😀".repeat(5000));
            let mut gardes = Vec::new();
            for morceau in texte.as_bytes().chunks(8192) {
                garder_fin(&mut gardes, morceau);
            }
            let fin = fin_de_sortie(&gardes);
            assert_eq!(fin, "😀".repeat(2000), "décalage {decalage}");
            assert!(!fin.contains('\u{FFFD}'));
        }
    }

    #[test]
    fn inactivite_par_defaut_600_s() {
        assert_eq!(inactivite_depuis(None), Duration::from_secs(600));
        assert_eq!(inactivite_depuis(Some("1")), Duration::from_secs(1));
        assert_eq!(inactivite_depuis(Some("x")), Duration::from_secs(600));
    }
}
