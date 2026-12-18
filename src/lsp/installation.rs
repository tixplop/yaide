//! Installation des serveurs de langage absents du `PATH` : archive téléchargée, vérifiée par sa
//! somme SHA-256, ouverte dans un dossier temporaire puis rangée dans `lsp/<serveur>/` du dossier
//! de configuration (REQ-224, DEC-136, DEC-137).

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::watch;

use crate::journal::{Journal, Severite};
use crate::shells::executable_dans;

/// Un programme installable : son adresse, la somme SHA-256 de l'archive et le chemin de
/// l'exécutable une fois l'archive ouverte dans `lsp/<nom>/`. Le format se lit dans l'adresse :
/// `.gz` (un seul fichier), `.tar.gz` ou `.zip`. Sans adresse, le programme se construit :
/// `npm` (paquets `nom@version` installés par `npm install --prefix`) ou `go` (paquet
/// `chemin@version` installé par `go install`). `requis` : le programme dont il a besoin
/// (Node.js, Java ou Go, DEC-138), pris dans le `PATH` sinon installé avant lui.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Entree {
    pub nom: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub somme: String,
    pub executable: String,
    #[serde(default)]
    pub requis: Option<String>,
    #[serde(default)]
    pub npm: Vec<String>,
    #[serde(default)]
    pub go: Option<String>,
}

/// La source d'une entrée, écrite dans `.source` : son adresse, sinon ses paquets npm, sinon son paquet go.
fn source(entree: &Entree) -> String {
    if !entree.url.is_empty() {
        entree.url.clone()
    } else if !entree.npm.is_empty() {
        entree.npm.join(" ")
    } else {
        entree.go.clone().unwrap_or_default()
    }
}

/// Pourquoi une installation a échoué : le programme (peut être un programme requis) et la raison.
pub struct EchecInstallation {
    pub programme: String,
    pub raison: String,
}

/// La table des versions fixées par Yaide (DEC-136, DEC-138).
fn table_fixee() -> Vec<Entree> {
    let archive = |nom: &str, url: &str, somme: &str, executable: &str| Entree {
        nom: nom.into(),
        url: url.into(),
        somme: somme.into(),
        executable: executable.into(),
        ..Default::default()
    };
    let par_npm = |nom: &str, paquets: &[&str], executable: &str| Entree {
        nom: nom.into(),
        executable: executable.into(),
        requis: Some("Node.js".into()),
        npm: paquets.iter().map(|p| p.to_string()).collect(),
        ..Default::default()
    };
    vec![
        archive(
            "rust-analyzer",
            "https://github.com/rust-lang/rust-analyzer/releases/download/2026-11-30/rust-analyzer-x86_64-unknown-linux-gnu.gz",
            "15adb90cfe2abc96b96806de31f644e3230cc47e632c3da9af1912d0f53f1ba7",
            "rust-analyzer",
        ),
        archive(
            "clangd",
            "https://github.com/clangd/clangd/releases/download/23.1.0/clangd-linux-23.1.0.zip",
            "e53b1a96196095faedb7642cf64964f7fb9ad4a0c1f00dd2c172a3d9dcbafdfd",
            "clangd_23.1.0/bin/clangd",
        ),
        Entree {
            requis: Some("Java".into()),
            ..archive(
                "jdtls",
                "https://download.eclipse.org/jdtls/milestones/1.63.0/jdt-language-server-1.63.0-202610191322.tar.gz",
                "b1f2abe0b3cccb462cf64fb4a5587c7d09df60cf8be7748b152cbd89d018bdc4",
                "bin/jdtls",
            )
        },
        par_npm(
            "typescript-language-server",
            &["typescript-language-server@6.1.0", "typescript@5.9.3"],
            "node_modules/.bin/typescript-language-server",
        ),
        par_npm(
            "pyright",
            &["pyright@1.1.414"],
            "node_modules/.bin/pyright-langserver",
        ),
        Entree {
            nom: "gopls".into(),
            executable: "gopls".into(),
            requis: Some("Go".into()),
            go: Some("golang.org/x/tools/gopls@v0.24.0".into()),
            ..Default::default()
        },
        archive(
            "Node.js",
            "https://nodejs.org/dist/v26.15.1/node-v26.15.1-linux-x64.tar.gz",
            "1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd",
            "node-v26.15.1-linux-x64/bin/node",
        ),
        archive(
            "Java",
            "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_linux_hotspot_25.0.5.1_2.tar.gz",
            "2edef9e4f81ec5ee426d023336d4cfbd7b4644e99884e7a73a6a867b70b17acf",
            "jdk-25.0.5.1+2-jre/bin/java",
        ),
        archive(
            "Go",
            "https://go.dev/dl/go1.27.4.linux-amd64.tar.gz",
            "7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840",
            "go/bin/go",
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

    pub fn dossier_lsp(&self) -> PathBuf {
        self.config.join("lsp")
    }

    fn entree(&self, nom: &str) -> Option<&Entree> {
        self.table.iter().find(|e| e.nom == nom)
    }

    /// L'exécutable de `nom` déjà installé dans `lsp/` du dossier de configuration.
    pub fn installe(&self, nom: &str) -> Option<PathBuf> {
        let entree = self.entree(nom)?;
        let dossier = self.config.join("lsp").join(nom);
        if std::fs::read_to_string(dossier.join(".source")).ok()? != source(entree) {
            return None;
        }
        let chemin = dossier.join(&entree.executable);
        crate::shells::executable_dans(
            [chemin.parent()?.to_path_buf()],
            chemin.file_name()?.to_str()?,
        )
    }

    /// Un programme requis est-il là : `node` et `npm`, `java` de version 25 ou plus, ou `go` ?
    async fn present(&self, requis: &str, path: Option<&OsString>) -> bool {
        let cherche = |n: &str| executable_dans(path.iter().flat_map(std::env::split_paths), n);
        match requis {
            "Node.js" => cherche("node").is_some() && cherche("npm").is_some(),
            "Java" => match cherche("java") {
                Some(java) => version_java(&java).await.is_some_and(|v| v >= 25),
                None => false,
            },
            "Go" => cherche("go").is_some(),
            _ => false,
        }
    }

    /// Le `PATH` du serveur `nom` : celui de `path`, précédé du `bin` de son programme requis
    /// quand Yaide l'a installé.
    pub fn path_du_serveur(&self, nom: &str, path: Option<OsString>) -> Option<OsString> {
        let bin = self
            .entree(nom)
            .and_then(|e| e.requis.as_deref())
            .and_then(|r| self.installe(r))
            .and_then(|p| p.parent().map(Path::to_path_buf));
        match bin {
            Some(b) => std::env::join_paths(
                std::iter::once(b).chain(path.iter().flat_map(std::env::split_paths)),
            )
            .ok(),
            None => path,
        }
    }

    /// Installe `nom` (une seule fois, même demandé ensemble), son programme requis d'abord s'il
    /// manque dans `path` ; `suivi` reçoit les messages `installation` puis `installe` pour la
    /// page. `None` : rien à installer pour ce nom.
    pub async fn installer(
        self: &Arc<Self>,
        nom: &str,
        suivi: &UnboundedSender<Value>,
        path: Option<OsString>,
    ) -> Option<Result<PathBuf, EchecInstallation>> {
        let entree = self.entree(nom)?.clone();
        if let Some(requis) = entree.requis.as_deref() {
            if !self.present(requis, path.as_ref()).await {
                if let Some(Err(raison)) = self.installer_un(requis, suivi, None).await {
                    return Some(Err(EchecInstallation {
                        programme: requis.to_string(),
                        raison,
                    }));
                }
            }
        }
        let path = self.path_du_serveur(nom, path);
        Some(
            self.installer_un(nom, suivi, path)
                .await?
                .map_err(|raison| EchecInstallation {
                    programme: nom.to_string(),
                    raison,
                }),
        )
    }

    async fn installer_un(
        self: &Arc<Self>,
        nom: &str,
        suivi: &UnboundedSender<Value>,
        path: Option<OsString>,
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
                    tokio::spawn(async move { moi.executer(entree, tx, path).await });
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
    async fn executer(
        self: Arc<Self>,
        entree: Entree,
        tx: watch::Sender<Etat>,
        path: Option<OsString>,
    ) {
        let nom = entree.nom.clone();
        self.journal
            .ecrire(Severite::Information, &format!("Installation de {nom}…"));
        let resultat = self.telecharger(&entree, &tx, path.as_ref()).await;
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

    async fn telecharger(
        &self,
        entree: &Entree,
        tx: &watch::Sender<Etat>,
        path: Option<&OsString>,
    ) -> Result<(), String> {
        let lsp = self.config.join("lsp");
        let temporaire = lsp.join(format!(".{}-installation", entree.nom));
        let _ = std::fs::remove_dir_all(&temporaire);
        std::fs::create_dir_all(&temporaire).map_err(|e| e.to_string())?;
        let resultat = self.preparer(entree, &temporaire, &lsp, tx, path).await;
        let _ = std::fs::remove_dir_all(&temporaire);
        resultat
    }

    async fn preparer(
        &self,
        entree: &Entree,
        temporaire: &Path,
        lsp: &Path,
        tx: &watch::Sender<Etat>,
        path: Option<&OsString>,
    ) -> Result<(), String> {
        let contenu = temporaire.join("contenu");
        if entree.url.is_empty() {
            construire(entree, &contenu, path).await?;
        } else {
            let url = adresse(entree, self.base.as_deref());
            let archive = temporaire.join("archive");
            let somme = self.recevoir(&url, &archive, tx).await?;
            if !somme.eq_ignore_ascii_case(&entree.somme) {
                return Err("somme de contrôle incorrecte".to_string());
            }
            let (a, c, exe) = (archive, contenu.clone(), entree.executable.clone());
            tokio::task::spawn_blocking(move || ouvrir(&a, &url, &c, &exe))
                .await
                .map_err(|e| e.to_string())??;
        }
        std::fs::write(contenu.join(".source"), source(entree)).map_err(|e| e.to_string())?;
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

/// Version majeure d'un `java -version` : `openjdk version "21.0.5" …` donne 21, `"1.8.0_402"` donne 8.
fn majeure_java(texte: &str) -> Option<u32> {
    let apres = texte.split("version \"").nth(1)?;
    let version = apres.split('"').next()?;
    let mut parties = version.split('.');
    let premiere: u32 = parties
        .next()?
        .split(['-', '+', '_'])
        .next()?
        .parse()
        .ok()?;
    if premiere == 1 {
        parties.next()?.split(['-', '+', '_']).next()?.parse().ok()
    } else {
        Some(premiere)
    }
}

async fn version_java(java: &Path) -> Option<u32> {
    let sortie = tokio::process::Command::new(java)
        .arg("-version")
        .stdin(std::process::Stdio::null())
        .output()
        .await
        .ok()?;
    majeure_java(&String::from_utf8_lossy(&sortie.stderr))
}

/// Construit un programme dans `contenu` : `npm install --prefix` ou `go install` (`GOBIN`).
async fn construire(
    entree: &Entree,
    contenu: &Path,
    path: Option<&OsString>,
) -> Result<(), String> {
    std::fs::create_dir_all(contenu).map_err(|e| e.to_string())?;
    let (outil, args): (&str, Vec<String>) = if let Some(paquet) = &entree.go {
        ("go", vec!["install".into(), paquet.clone()])
    } else {
        let mut a = vec![
            "install".to_string(),
            "--prefix".into(),
            contenu.display().to_string(),
        ];
        a.extend(entree.npm.iter().cloned());
        ("npm", a)
    };
    let programme = executable_dans(path.iter().flat_map(std::env::split_paths), outil)
        .ok_or_else(|| format!("{outil} est introuvable"))?;
    let mut commande = tokio::process::Command::new(programme);
    commande
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    if let Some(p) = path {
        commande.env("PATH", p);
    }
    if entree.go.is_some() {
        commande.env("GOBIN", contenu);
    }
    let sortie = commande
        .output()
        .await
        .map_err(|e| format!("{outil} : {e}"))?;
    if !sortie.status.success() {
        let erreur = String::from_utf8_lossy(&sortie.stderr);
        let derniere = erreur.lines().rev().find(|l| !l.trim().is_empty());
        return Err(match derniere {
            Some(l) => format!("{outil} a échoué : {}", l.trim().trim_end_matches('.')),
            None => format!("{outil} a échoué"),
        });
    }
    if !contenu.join(&entree.executable).is_file() {
        return Err("exécutable absent du résultat".to_string());
    }
    Ok(())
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
#[allow(non_snake_case)]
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
            "http://127.0.0.1:9/x/rust-analyzer-x86_64-unknown-linux-gnu.gz"
        );
    }

    #[test]
    fn REQ224_AC12_rust_analyzer_vise_le_build_gnu() {
        let e = entree();
        assert_eq!(e.nom, "rust-analyzer");
        assert_eq!(
            e.url,
            "https://github.com/rust-lang/rust-analyzer/releases/download/2026-11-30/rust-analyzer-x86_64-unknown-linux-gnu.gz"
        );
        assert_eq!(
            e.somme,
            "15adb90cfe2abc96b96806de31f644e3230cc47e632c3da9af1912d0f53f1ba7"
        );
        assert_eq!(e.executable, "rust-analyzer");
    }

    #[test]
    fn REQ224_AC13_installe_exige_la_marque_source() {
        use std::os::unix::fs::PermissionsExt;
        let config = std::env::temp_dir().join(format!("source-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&config);
        let dossier = config.join("lsp/rust-analyzer");
        std::fs::create_dir_all(&dossier).unwrap();
        let exe = dossier.join("rust-analyzer");
        std::fs::write(&exe, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        let _ = rustls::crypto::ring::default_provider().install_default();
        let inst = Installateur::new(Arc::new(Journal::default()), config.clone());
        assert_eq!(inst.installe("rust-analyzer"), None);
        std::fs::write(dossier.join(".source"), "autre").unwrap();
        assert_eq!(inst.installe("rust-analyzer"), None);
        std::fs::write(dossier.join(".source"), source(&entree())).unwrap();
        assert_eq!(inst.installe("rust-analyzer"), Some(exe));
        let _ = std::fs::remove_dir_all(&config);
        let npm = Entree {
            npm: vec!["a@1".into(), "b@2".into()],
            ..Default::default()
        };
        assert_eq!(source(&npm), "a@1 b@2");
        let go = Entree {
            go: Some("x.y/z@v1".into()),
            ..Default::default()
        };
        assert_eq!(source(&go), "x.y/z@v1");
    }

    #[test]
    fn table_fixee_a_les_trois_serveurs_et_des_sommes_sha256() {
        let t = table_depuis(None);
        let noms: Vec<_> = t.iter().map(|e| e.nom.as_str()).collect();
        assert_eq!(
            noms,
            [
                "rust-analyzer",
                "clangd",
                "jdtls",
                "typescript-language-server",
                "pyright",
                "gopls",
                "Node.js",
                "Java",
                "Go"
            ]
        );
        assert!(t
            .iter()
            .filter(|e| !e.url.is_empty())
            .all(|e| e.somme.len() == 64 && e.somme.chars().all(|c| c.is_ascii_hexdigit())));
    }

    #[test]
    fn REQ224_AC14_entree_java_fixee_temurin_25() {
        let t = table_depuis(None);
        let java = t.iter().find(|e| e.nom == "Java").unwrap();
        assert_eq!(java.url, "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_linux_hotspot_25.0.5.1_2.tar.gz");
        assert_eq!(
            java.somme,
            "2edef9e4f81ec5ee426d023336d4cfbd7b4644e99884e7a73a6a867b70b17acf"
        );
        assert_eq!(java.executable, "jdk-25.0.5.1+2-jre/bin/java");
    }

    #[test]
    fn REQ224_AC16_entree_node_fixee_26_15_1() {
        let t = table_depuis(None);
        let node = t.iter().find(|e| e.nom == "Node.js").unwrap();
        assert_eq!(
            node.url,
            "https://nodejs.org/dist/v26.15.1/node-v26.15.1-linux-x64.tar.gz"
        );
        assert_eq!(
            node.somme,
            "1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd"
        );
        assert_eq!(node.executable, "node-v26.15.1-linux-x64/bin/node");
    }

    #[test]
    fn version_majeure_de_java() {
        assert_eq!(
            majeure_java("openjdk version \"21.0.5\" 2024-10-15"),
            Some(21)
        );
        assert_eq!(majeure_java("openjdk version \"20\" 2023"), Some(20));
        assert_eq!(majeure_java("java version \"1.8.0_402\""), Some(8));
        assert_eq!(majeure_java("openjdk version \"22-ea\""), Some(22));
        assert_eq!(majeure_java("commande introuvable"), None);
    }
}
