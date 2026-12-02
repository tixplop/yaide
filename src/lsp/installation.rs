//! Installation des serveurs de langage absents du `PATH` : archive téléchargée, vérifiée par sa
//! somme SHA-256, ouverte dans un dossier temporaire puis rangée dans `lsp/<serveur>/` du dossier
//! de configuration (REQ-224, DEC-136, DEC-137).

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::watch;

use crate::journal::{Journal, Severite};

/// Un programme installable : son adresse, la somme SHA-256 de l'archive et le chemin de
/// l'exécutable une fois l'archive ouverte dans `lsp/<nom>/`. Le format se lit dans l'adresse :
/// `.gz` (un seul fichier), `.tar.gz` ou `.zip`.
#[derive(Clone, Debug, Deserialize)]
pub struct Entree {
    pub nom: String,
    pub url: String,
    pub somme: String,
    pub executable: String,
}

/// La table des versions fixées par Yaide (DEC-136).
fn table_fixee() -> Vec<Entree> {
    let e = |nom: &str, url: &str, somme: &str, executable: &str| Entree {
        nom: nom.into(),
        url: url.into(),
        somme: somme.into(),
        executable: executable.into(),
    };
    vec![
        e(
            "rust-analyzer",
            "https://github.com/rust-lang/rust-analyzer/releases/download/2026-11-30/rust-analyzer-x86_64-unknown-linux-musl.gz",
            "d251baae7b884360a6c0b40c9c1b15292936686c06183624a26b1742c9bd7f2a",
            "rust-analyzer",
        ),
        e(
            "clangd",
            "https://github.com/clangd/clangd/releases/download/23.1.0/clangd-linux-23.1.0.zip",
            "e53b1a96196095faedb7642cf64964f7fb9ad4a0c1f00dd2c172a3d9dcbafdfd",
            "clangd_23.1.0/bin/clangd",
        ),
        e(
            "jdtls",
            "https://download.eclipse.org/jdtls/milestones/1.63.0/jdt-language-server-1.63.0-202610191322.tar.gz",
            "b1f2abe0b3cccb462cf64fb4a5587c7d09df60cf8be7748b152cbd89d018bdc4",
            "bin/jdtls",
        ),
    ]
}

/// `YAIDE_LSP_TABLE` : fichier JSON qui remplace toute la table (tests).
fn table_depuis(fichier: Option<&str>) -> Vec<Entree> {
    fichier
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(table_fixee)
}

/// L'adresse de l'archive ; `base` (`YAIDE_URL_LSP`) remplace tout ce qui précède le nom du fichier.
fn adresse(entree: &Entree, base: Option<&str>) -> String {
    match base {
        Some(b) => format!(
            "{}/{}",
            b.trim_end_matches('/'),
            entree.url.rsplit('/').next().unwrap_or("")
        ),
        None => entree.url.clone(),
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Etat {
    /// Téléchargement en cours, avec son pourcentage si la taille est connue.
    Cours(Option<u8>),
    Fini(Result<(), String>),
}

/// Les installations de l'instance : une à la fois par programme, partagée par tous ceux qui l'attendent.
pub struct Installateur {
    config: PathBuf,
    journal: Arc<Journal>,
    table: Vec<Entree>,
    base: Option<String>,
    client: reqwest::Client,
    en_cours: Mutex<HashMap<String, watch::Receiver<Etat>>>,
}

impl Installateur {
    pub fn new(journal: Arc<Journal>, config: PathBuf) -> Arc<Self> {
        Arc::new(Installateur {
            config,
            journal,
            table: table_depuis(std::env::var("YAIDE_LSP_TABLE").ok().as_deref()),
            base: std::env::var("YAIDE_URL_LSP")
                .ok()
                .filter(|b| !b.is_empty()),
            client: crate::agent::provider::client(),
            en_cours: Default::default(),
        })
    }

    fn entree(&self, nom: &str) -> Option<&Entree> {
        self.table.iter().find(|e| e.nom == nom)
    }

    /// L'exécutable de `nom` déjà installé dans `lsp/` du dossier de configuration.
    pub fn installe(&self, nom: &str) -> Option<PathBuf> {
        let chemin = self
            .config
            .join("lsp")
            .join(nom)
            .join(&self.entree(nom)?.executable);
        crate::shells::executable_dans(
            [chemin.parent()?.to_path_buf()],
            chemin.file_name()?.to_str()?,
        )
    }

    /// Installe `nom` (une seule fois, même demandé ensemble) ; `suivi` reçoit les messages
    /// `installation` puis `installe` pour la page. `None` : rien à installer pour ce nom.
    pub async fn installer(
        self: &Arc<Self>,
        nom: &str,
        suivi: &UnboundedSender<Value>,
    ) -> Option<Result<PathBuf, String>> {
        let entree = self.entree(nom)?.clone();
        let mut rx = {
            let mut en_cours = self.en_cours.lock().unwrap();
            match en_cours.get(nom) {
                Some(rx) => rx.clone(),
                None => {
                    if let Some(chemin) = self.installe(nom) {
                        return Some(Ok(chemin));
                    }
                    let (tx, rx) = watch::channel(Etat::Cours(None));
                    en_cours.insert(nom.to_string(), rx.clone());
                    let moi = self.clone();
                    tokio::spawn(async move { moi.executer(entree, tx).await });
                    rx
                }
            }
        };
        loop {
            let etat = rx.borrow_and_update().clone();
            match etat {
                Etat::Cours(progression) => {
                    let mut m = json!({"yaide": "installation", "programme": nom});
                    if let Some(p) = progression {
                        m["progression"] = json!(p);
                    }
                    let _ = suivi.send(m);
                }
                Etat::Fini(Ok(())) => {
                    let _ = suivi.send(json!({"yaide": "installe", "programme": nom}));
                    return Some(
                        self.installe(nom)
                            .ok_or_else(|| "exécutable introuvable".to_string()),
                    );
                }
                Etat::Fini(Err(raison)) => return Some(Err(raison)),
            }
            if rx.changed().await.is_err() {
                return Some(Err("installation interrompue".to_string()));
            }
        }
    }

    /// L'installation elle-même, avec ses lignes du journal ; elle va au bout même si les pages partent.
    async fn executer(self: Arc<Self>, entree: Entree, tx: watch::Sender<Etat>) {
        let nom = entree.nom.clone();
        self.journal
            .ecrire(Severite::Information, &format!("Installation de {nom}…"));
        let resultat = self.telecharger(&entree, &tx).await;
        match &resultat {
            Ok(()) => self
                .journal
                .ecrire(Severite::Information, &format!("{nom} est installé.")),
            Err(r) => self.journal.ecrire(
                Severite::Erreur,
                &format!("Installation de {nom} impossible : {r}."),
            ),
        }
        self.en_cours.lock().unwrap().remove(&nom);
        tx.send_replace(Etat::Fini(resultat));
    }

    async fn telecharger(&self, entree: &Entree, tx: &watch::Sender<Etat>) -> Result<(), String> {
        let lsp = self.config.join("lsp");
        let temporaire = lsp.join(format!(".{}-installation", entree.nom));
        let _ = std::fs::remove_dir_all(&temporaire);
        std::fs::create_dir_all(&temporaire).map_err(|e| e.to_string())?;
        let resultat = self.preparer(entree, &temporaire, &lsp, tx).await;
        let _ = std::fs::remove_dir_all(&temporaire);
        resultat
    }

    async fn preparer(
        &self,
        entree: &Entree,
        temporaire: &Path,
        lsp: &Path,
        tx: &watch::Sender<Etat>,
    ) -> Result<(), String> {
        let url = adresse(entree, self.base.as_deref());
        let archive = temporaire.join("archive");
        let somme = self.recevoir(&url, &archive, tx).await?;
        if !somme.eq_ignore_ascii_case(&entree.somme) {
            return Err("somme de contrôle incorrecte".to_string());
        }
        let contenu = temporaire.join("contenu");
        let (a, c, exe, url2) = (
            archive,
            contenu.clone(),
            entree.executable.clone(),
            url.clone(),
        );
        tokio::task::spawn_blocking(move || ouvrir(&a, &url2, &c, &exe))
            .await
            .map_err(|e| e.to_string())??;
        let destination = lsp.join(&entree.nom);
        let _ = std::fs::remove_dir_all(&destination);
        std::fs::rename(&contenu, &destination).map_err(|e| e.to_string())
    }

    /// Télécharge `url` dans `fichier` en flux ; rend la somme SHA-256 (hexadécimale) de ce qui est reçu.
    async fn recevoir(
        &self,
        url: &str,
        fichier: &Path,
        tx: &watch::Sender<Etat>,
    ) -> Result<String, String> {
        let mut rep = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|_| "serveur de téléchargement injoignable".to_string())?;
        if !rep.status().is_success() {
            return Err(format!("le serveur a répondu {}", rep.status().as_u16()));
        }
        let total = rep.content_length().filter(|t| *t > 0);
        let mut sortie = tokio::fs::File::create(fichier)
            .await
            .map_err(|e| e.to_string())?;
        let mut contexte = ring::digest::Context::new(&ring::digest::SHA256);
        let mut recu = 0u64;
        while let Some(morceau) = rep
            .chunk()
            .await
            .map_err(|_| "téléchargement interrompu".to_string())?
        {
            contexte.update(&morceau);
            sortie
                .write_all(&morceau)
                .await
                .map_err(|e| e.to_string())?;
            recu += morceau.len() as u64;
            if let Some(t) = total {
                let pct = Some((recu * 100 / t).min(100) as u8);
                tx.send_if_modified(|e| {
                    let nouveau = Etat::Cours(pct);
                    if *e == nouveau {
                        return false;
                    }
                    *e = nouveau;
                    true
                });
            }
        }
        sortie.flush().await.map_err(|e| e.to_string())?;
        Ok(crate::auth::hex(contexte.finish().as_ref()))
    }
}

/// Ouvre `archive` dans `dossier` selon le format de `url`, et vérifie que `executable` y est.
fn ouvrir(archive: &Path, url: &str, dossier: &Path, executable: &str) -> Result<(), String> {
    let io = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(dossier).map_err(io)?;
    let fichier = std::fs::File::open(archive).map_err(io)?;
    if url.ends_with(".tar.gz") {
        let mut a = tar::Archive::new(flate2::read::GzDecoder::new(fichier));
        a.set_preserve_permissions(true);
        a.unpack(dossier).map_err(io)?;
    } else if url.ends_with(".zip") {
        zip::ZipArchive::new(fichier)
            .and_then(|mut z| z.extract(dossier))
            .map_err(|e| e.to_string())?;
    } else {
        use std::os::unix::fs::PermissionsExt;
        let chemin = dossier.join(executable);
        if let Some(parent) = chemin.parent() {
            std::fs::create_dir_all(parent).map_err(io)?;
        }
        let mut sortie = std::fs::File::create(&chemin).map_err(io)?;
        let mut lecteur = flate2::read::GzDecoder::new(fichier);
        let mut tampon = [0u8; 65536];
        loop {
            let n = lecteur.read(&mut tampon).map_err(io)?;
            if n == 0 {
                break;
            }
            sortie.write_all(&tampon[..n]).map_err(io)?;
        }
        std::fs::set_permissions(&chemin, std::fs::Permissions::from_mode(0o755)).map_err(io)?;
    }
    if !dossier.join(executable).is_file() {
        return Err("exécutable absent de l'archive".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entree() -> Entree {
        table_fixee().remove(0)
    }

    #[test]
    fn adresse_de_base_remplacee() {
        let e = entree();
        assert_eq!(adresse(&e, None), e.url);
        assert_eq!(
            adresse(&e, Some("http://127.0.0.1:9/x/")),
            "http://127.0.0.1:9/x/rust-analyzer-x86_64-unknown-linux-musl.gz"
        );
    }

    #[test]
    fn table_fixee_a_les_trois_serveurs_et_des_sommes_sha256() {
        let t = table_depuis(None);
        let noms: Vec<_> = t.iter().map(|e| e.nom.as_str()).collect();
        assert_eq!(noms, ["rust-analyzer", "clangd", "jdtls"]);
        assert!(t
            .iter()
            .all(|e| e.somme.len() == 64 && e.somme.chars().all(|c| c.is_ascii_hexdigit())));
    }
}
