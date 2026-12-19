//! Serveur `opencode serve` de la machine, lancé par Yaide dans le projet (DEC-050).

use ring::rand::{SecureRandom, SystemRandom};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as MutexStd};
use std::time::{Duration, Instant};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use crate::environnements;
use crate::journal::{Journal, Severite};
use crate::shells::{
    dans_home, delai_sigkill, descendants, garder_fin_stderr, signaler_pid,
    trouver as trouver_programme, vivant,
};

pub const RAISON_PAR_DEFAUT: &str = "le serveur opencode ne répond pas";
const STDERR_MAX: usize = 4096;

fn trouver() -> Option<PathBuf> {
    trouver_programme("opencode", &dans_home(&[".opencode/bin", ".local/bin"]))
}

/// Vrai si la sortie de `opencode --version` annonce une version 2.x.
fn version_2(sortie: &str) -> bool {
    let mot = sortie.split_whitespace().last().unwrap_or("");
    let mot = mot.strip_prefix('v').unwrap_or(mot);
    let mut parties = mot.split('.');
    parties.next() == Some("2")
        && parties
            .next()
            .is_some_and(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()))
}

/// `opencode` du `PATH` répond une version 2.x à `--version` (5 s au plus).
pub async fn disponible() -> bool {
    let Some(chemin) = trouver() else {
        return false;
    };
    let sortie = Command::new(chemin)
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    match tokio::time::timeout(Duration::from_secs(5), sortie).await {
        Ok(Ok(s)) if s.status.success() => version_2(&String::from_utf8_lossy(&s.stdout)),
        _ => false,
    }
}

fn base64url(octets: &[u8]) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut r = String::new();
    for bloc in octets.chunks(3) {
        let n = bloc
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, &o)| n | (o as u32) << (16 - 8 * i));
        for i in 0..=bloc.len() {
            r.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    r
}

struct Lance {
    environnement: Option<String>,
    port: u16,
    mdp: String,
    enfant: Child,
}

/// Un serveur de la table, avec son verrou de lancement.
type Entree = Arc<Mutex<Option<Lance>>>;

/// Les serveurs opencode de l'instance (DEC-120) : celui sans environnement et un par environnement
/// utilisé, chacun relancé s'il s'est arrêté.
pub struct Opencode {
    lances: MutexStd<HashMap<Option<String>, Entree>>,
    /// Posé dès le début de l'arrêt de Yaide : plus aucun lancement.
    arret: AtomicBool,
    journal: Arc<Journal>,
    /// Adresse du serveur MCP de Yaide, donnée à chaque `opencode serve` (REQ-257).
    mcp: Option<String>,
}

/// « environnement dev » : le texte du journal qui nomme l'environnement.
pub(crate) fn texte_environnement(nom: &str) -> String {
    format!("environnement {nom}")
}

/// Fin de message du journal : « (environnement dev) » s'il y en a un.
fn avec_environnement(environnement: Option<&str>) -> String {
    environnement.map_or(String::new(), |n| format!(" ({})", texte_environnement(n)))
}

/// Les variables de l'environnement `nom` dans `fichier`, ou `None` s'il n'y est plus (ou si le
/// fichier est illisible).
pub(crate) fn variables_de(fichier: &Path, nom: &str) -> Option<Vec<(String, String)>> {
    environnements::lister(fichier)
        .ok()?
        .into_iter()
        .find(|e| e.nom == nom)
        .map(|e| e.variables.0)
}

impl Opencode {
    pub fn new(journal: Arc<Journal>) -> Self {
        Opencode {
            lances: Default::default(),
            arret: Default::default(),
            journal,
            mcp: None,
        }
    }

    /// Les serveurs lancés ensuite reçoivent l'adresse du serveur MCP de Yaide (REQ-257).
    pub fn avec_mcp(mut self, mcp: Option<String>) -> Self {
        self.mcp = mcp;
        self
    }

    /// Port et mot de passe d'un serveur prêt, lancé au besoin. Les demandes simultanées
    /// attendent le même lancement. `environnement` : nom lu dans `fichier_env` au lancement ;
    /// absent du fichier, c'est le serveur sans environnement qui répond. Erreur : la raison.
    pub async fn assurer(
        &self,
        projet: &Path,
        fichier_env: &Path,
        environnement: Option<&str>,
    ) -> Result<(u16, String), String> {
        if self.arret.load(Ordering::SeqCst) {
            return Err("Yaide s'arrête".to_string());
        }
        let (cle, variables) =
            match environnement.and_then(|n| variables_de(fichier_env, n).map(|v| (n, v))) {
                Some((n, v)) => (Some(n.to_string()), v),
                None => (None, Vec::new()),
            };
        let entree = self
            .lances
            .lock()
            .unwrap()
            .entry(cle.clone())
            .or_default()
            .clone();
        let mut lance = entree.lock().await;
        if let Some(l) = lance.as_mut() {
            if matches!(l.enfant.try_wait(), Ok(None)) {
                return Ok((l.port, l.mdp.clone()));
            }
            *lance = None;
        }
        let nouveau =
            match demarrer(projet, &variables, self.mcp.as_deref(), &self.arret, cle).await {
                Ok(n) => n,
                Err(cause) => {
                    if !self.arret.load(Ordering::SeqCst) {
                        self.journal.ecrire(
                            Severite::Erreur,
                            &format!(
                                "opencode serve n'a pas démarré : {}.",
                                cause.trim_end_matches('.')
                            ),
                        );
                    }
                    return Err(cause);
                }
            };
        self.journal.ecrire(
            Severite::Information,
            &format!(
                "opencode serve démarré{}.",
                avec_environnement(nouveau.environnement.as_deref())
            ),
        );
        let r = (nouveau.port, nouveau.mdp.clone());
        *lance = Some(nouveau);
        Ok(r)
    }

    /// Arrêt de Yaide : tous les serveurs s'arrêtent ensemble, chacun avec la règle d'`arreter_un`.
    pub async fn arreter(&self) {
        self.arret.store(true, Ordering::SeqCst);
        let entrees: Vec<Entree> = self.lances.lock().unwrap().values().cloned().collect();
        let mut taches = tokio::task::JoinSet::new();
        for e in entrees {
            let journal = self.journal.clone();
            taches.spawn(async move {
                if let Some(l) = e.lock().await.take() {
                    let env = l.environnement.clone();
                    arreter_un(l).await;
                    journal.ecrire(
                        Severite::Information,
                        &format!(
                            "opencode serve arrêté{}.",
                            avec_environnement(env.as_deref())
                        ),
                    );
                }
            });
        }
        while taches.join_next().await.is_some() {}
    }
}

/// SIGTERM au groupe du serveur et à ses descendants (même dans une autre session Unix),
/// SIGKILL à ce qui reste après 3 s, même si le chef du groupe a déjà quitté.
async fn arreter_un(mut l: Lance) {
    let Some(pgid) = l.enfant.id() else {
        return;
    };
    let pgid = pgid as i32;
    let suivis = descendants(pgid);
    signaler(pgid, libc::SIGTERM);
    for &p in &suivis {
        signaler_pid(p, libc::SIGTERM);
    }
    let debut = Instant::now();
    let delai = delai_sigkill();
    while debut.elapsed() < delai {
        let chef_fini = matches!(l.enfant.try_wait(), Ok(Some(_)));
        if chef_fini && !suivis.iter().any(|&p| vivant(p)) && !groupe_vivant(pgid) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    signaler(pgid, libc::SIGKILL);
    for &p in &suivis {
        signaler_pid(p, libc::SIGKILL);
    }
    let _ = l.enfant.wait().await;
}

/// Reste-t-il un processus dans le groupe `pgid` ?
fn groupe_vivant(pgid: i32) -> bool {
    // SAFETY : le signal 0 ne fait que tester l'existence du groupe.
    unsafe { libc::kill(-pgid, 0) == 0 }
}

pub(crate) fn signaler(pgid: i32, signal: i32) {
    // SAFETY : kill n'a pas d'effet mémoire ; pgid est le groupe d'un processus lancé par nous.
    unsafe { libc::kill(-pgid, signal) };
}

pub(crate) fn port_libre() -> Result<u16, String> {
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .map_err(|e| e.to_string())
}

fn derniere_ligne(tampon: &MutexStd<Vec<u8>>) -> String {
    let t = tampon.lock().unwrap();
    String::from_utf8_lossy(&t)
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map_or_else(|| RAISON_PAR_DEFAUT.to_string(), str::to_string)
}

async fn demarrer(
    projet: &Path,
    variables: &[(String, String)],
    mcp: Option<&str>,
    arret: &AtomicBool,
    environnement: Option<String>,
) -> Result<Lance, String> {
    let chemin = trouver().ok_or(RAISON_PAR_DEFAUT)?;
    let port = port_libre()?;
    let mut octets = [0u8; 32];
    SystemRandom::new()
        .fill(&mut octets)
        .map_err(|_| "tirage aléatoire impossible".to_string())?;
    let mdp = base64url(&octets);
    let mut commande = Command::new(chemin);
    commande
        .args([
            "serve",
            "--hostname",
            "127.0.0.1",
            "--port",
            &port.to_string(),
        ])
        .current_dir(projet)
        .envs(variables.iter().map(|(k, v)| (k, v)))
        .env("PWD", projet)
        .env("OPENCODE_SERVER_PASSWORD", &mdp)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .process_group(0)
        .kill_on_drop(true);
    if let Some(adresse) = mcp.filter(|_| crate::agent::outils_config::mcp_yaide_actif(projet)) {
        commande.env(
            "OPENCODE_CONFIG_CONTENT",
            crate::agent::serveur_mcp::configuration_opencode(adresse),
        );
    }
    let mut enfant = commande.spawn().map_err(|e| format!("opencode : {e}"))?;
    // Les 4 derniers Ko de la sortie d'erreur donnent la raison d'un échec.
    let tampon = Arc::new(MutexStd::new(Vec::new()));
    let lecture = enfant
        .stderr
        .take()
        .map(|e| garder_fin_stderr(e, tampon.clone(), STDERR_MAX));
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{port}/api/info");
    let debut = Instant::now();
    while debut.elapsed() < Duration::from_secs(30) {
        if arret.load(Ordering::SeqCst) {
            break;
        }
        if let Ok(Some(_)) = enfant.try_wait() {
            if let Some(l) = lecture {
                let _ = tokio::time::timeout(Duration::from_secs(1), l).await;
            }
            return Err(derniere_ligne(&tampon));
        }
        let rep = client
            .get(&url)
            .basic_auth("opencode", Some(&mdp))
            .send()
            .await;
        if rep.is_ok_and(|r| r.status() == 200) {
            return Ok(Lance {
                environnement,
                port,
                mdp,
                enfant,
            });
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    if let Some(pgid) = enfant.id() {
        signaler(pgid as i32, libc::SIGKILL);
    }
    let _ = enfant.wait().await;
    Err(derniere_ligne(&tampon))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert!(version_2("opencode v2.2.5\n"));
        assert!(version_2("2.0.1"));
        assert!(!version_2("opencode v1.14.0"));
        assert!(!version_2("1.14.0"));
        assert!(!version_2("2"));
        assert!(!version_2("bonjour"));
        assert!(!version_2(""));
    }

    #[test]
    fn base64url_de_32_octets() {
        let s = base64url(&[0xfb; 32]);
        assert_eq!(s.len(), 43);
        assert!(s
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
        assert_eq!(base64url(b"Ma"), "TWE");
    }

    #[tokio::test]
    async fn assurer_apres_arreter_refuse() {
        let o = Opencode::new(Default::default());
        o.arreter().await;
        let r = o.assurer(Path::new("/"), Path::new("/nulle"), None).await;
        assert_eq!(r, Err("Yaide s'arrête".to_string()));
    }

    #[tokio::test(start_paused = true)]
    async fn disponible_faux_si_opencode_ne_repond_pas() {
        use std::os::unix::fs::PermissionsExt;
        let dossier =
            std::env::temp_dir().join(format!("yaide-opencode-muet-{}", std::process::id()));
        std::fs::create_dir_all(&dossier).unwrap();
        let script = dossier.join("opencode");
        std::fs::write(&script, "#!/bin/sh\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        // nextest lance chaque test dans son propre processus.
        std::env::set_var("PATH", format!("{}:/usr/bin:/bin", dossier.display()));
        assert!(!disponible().await);
        let _ = std::fs::remove_dir_all(&dossier);
    }

    #[tokio::test]
    async fn req186_ac4_ac9_demarre_puis_arrete_avec_et_sans_environnement() {
        use std::os::unix::fs::PermissionsExt;
        let dossier =
            std::env::temp_dir().join(format!("yaide-opencode-journal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dossier);
        std::fs::create_dir_all(&dossier).unwrap();
        let faux = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("tests/faux-opencode.mjs");
        let script = dossier.join("opencode");
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|d| d.join("node"))
            .find(|c| c.is_file())
            .unwrap();
        std::fs::write(
            &script,
            format!("#!{}\nimport('{}');\n", node.display(), faux.display()),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let fichier_env = dossier.join("environnements.json");
        std::fs::write(
            &fichier_env,
            r#"{"environnements":[{"nom":"dev","variables":{"A":"b"}}]}"#,
        )
        .unwrap();
        // nextest lance chaque test dans son propre processus.
        std::env::set_var("PATH", format!("{}:/usr/bin:/bin", dossier.display()));
        let _ = rustls::crypto::ring::default_provider().install_default();
        let journal = Arc::new(Journal::default());
        let o = Opencode::new(journal.clone());
        o.assurer(&dossier, &fichier_env, None).await.unwrap();
        o.assurer(&dossier, &fichier_env, Some("dev"))
            .await
            .unwrap();
        o.arreter().await;
        let mut messages: Vec<(Severite, String)> = journal
            .depuis(0)
            .1
            .into_iter()
            .map(|l| (l.severite, l.message))
            .collect();
        messages.sort_by(|a, b| a.1.cmp(&b.1));
        let info = |t: &str| (Severite::Information, t.to_string());
        assert_eq!(
            messages,
            vec![
                info("opencode serve arrêté (environnement dev)."),
                info("opencode serve arrêté."),
                info("opencode serve démarré (environnement dev)."),
                info("opencode serve démarré."),
            ]
        );
        let _ = std::fs::remove_dir_all(&dossier);
    }
}
