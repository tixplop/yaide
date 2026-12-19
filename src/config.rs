use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

/// Dossier de configuration : `$XDG_CONFIG_HOME/yaide`, sinon `~/.config/yaide`.
pub fn dossier_config() -> Result<PathBuf, String> {
    let base = match std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        Some(v) => PathBuf::from(v),
        None => match std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            Some(h) => PathBuf::from(h).join(".config"),
            None => {
                return Err("impossible de trouver le dossier de configuration \
                            (ni XDG_CONFIG_HOME ni HOME ne sont définis)"
                    .into())
            }
        },
    };
    Ok(base.join("yaide"))
}

pub fn fichier_mot_de_passe(dossier: &Path) -> PathBuf {
    dossier.join("mot-de-passe")
}

/// Écrit dans un fichier temporaire (droits 600) puis le renomme.
pub fn ecrire_atomique(chemin: &Path, contenu: &[u8]) -> Result<(), String> {
    if chemin.parent().is_none() {
        return Err("chemin de configuration invalide".to_string());
    }
    ecrire_atomique_io(chemin, contenu)
        .map_err(|e| format!("écriture de {} impossible : {e}", chemin.display()))
}

/// Comme `ecrire_atomique`, mais rend l'erreur du système, pour en lire le genre.
pub fn ecrire_atomique_io(chemin: &Path, contenu: &[u8]) -> std::io::Result<()> {
    let parent = chemin
        .parent()
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
    std::fs::create_dir_all(parent)?;
    let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
    let tmp = chemin.with_extension(format!("tmp{}", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let res = (|| {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(contenu)?;
        f.sync_all()?;
        std::fs::rename(&tmp, chemin)
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res
}

pub fn fichier_jeton_mcp(dossier: &Path) -> PathBuf {
    dossier.join("mcp-jeton")
}

/// Jeton du serveur MCP de Yaide (REQ-189) : lu dans `mcp-jeton`, créé au premier lancement.
/// Le fichier est verrouillé le temps de la lecture : deux instances lancées ensemble sans
/// fichier s'accordent sur un seul jeton. Un contenu qui n'est pas de 64 caractères
/// hexadécimaux est refusé, jamais remplacé.
pub fn jeton_mcp(dossier: &Path) -> Result<String, String> {
    use std::io::{Read, Seek};
    let chemin = fichier_jeton_mcp(dossier);
    let erreur = |e: std::io::Error| {
        format!(
            "jeton du serveur MCP {} inutilisable : {e}",
            chemin.display()
        )
    };
    std::fs::create_dir_all(dossier).map_err(erreur)?;
    let _ = std::fs::set_permissions(dossier, std::fs::Permissions::from_mode(0o700));
    let mut f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(&chemin)
        .map_err(erreur)?;
    f.lock().map_err(erreur)?;
    f.set_permissions(std::fs::Permissions::from_mode(0o600))
        .map_err(erreur)?;
    let mut texte = String::new();
    f.read_to_string(&mut texte).map_err(erreur)?;
    let texte = texte.trim();
    if texte.is_empty() {
        let jeton = crate::apercu::nouveau_jeton();
        f.rewind().map_err(erreur)?;
        f.write_all(jeton.as_bytes()).map_err(erreur)?;
        f.sync_all().map_err(erreur)?;
        return Ok(jeton);
    }
    if texte.len() == 64 && texte.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(texte.to_string())
    } else {
        Err(format!(
            "le jeton du serveur MCP, dans {}, n'est pas de 64 caractères hexadécimaux : supprimez ce fichier, puis relancez Yaide",
            chemin.display()
        ))
    }
}

fn sel_aleatoire() -> Result<SaltString, String> {
    use std::io::Read;
    let mut octets = [0u8; 16];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut octets))
        .map_err(|e| format!("tirage aléatoire impossible : {e}"))?;
    SaltString::encode_b64(&octets).map_err(|e| e.to_string())
}

/// Range le mot de passe haché (Argon2) ; refuse un mot de passe vide.
pub fn definir_mot_de_passe(dossier: &Path, mot_de_passe: &str) -> Result<(), String> {
    if mot_de_passe.is_empty() {
        return Err("le mot de passe ne peut pas être vide".into());
    }
    let sel = sel_aleatoire()?;
    let hache = Argon2::default()
        .hash_password(mot_de_passe.as_bytes(), &sel)
        .map_err(|e| format!("hachage impossible : {e}"))?
        .to_string();
    ecrire_atomique(&fichier_mot_de_passe(dossier), hache.as_bytes())
}

pub fn mot_de_passe_defini(dossier: &Path) -> bool {
    fichier_mot_de_passe(dossier).is_file()
}

/// Relit le fichier à chaque appel : un nouveau mot de passe vaut tout de suite.
pub fn verifier_mot_de_passe(dossier: &Path, mot_de_passe: &str) -> bool {
    let Ok(texte) = std::fs::read_to_string(fichier_mot_de_passe(dossier)) else {
        return false;
    };
    let Ok(hache) = PasswordHash::new(texte.trim()) else {
        return false;
    };
    Argon2::default()
        .verify_password(mot_de_passe.as_bytes(), &hache)
        .is_ok()
}

fn fichier_ports(dossier: &Path) -> PathBuf {
    dossier.join("ports.json")
}

fn lire_ports(dossier: &Path) -> serde_json::Map<String, serde_json::Value> {
    std::fs::read(fichier_ports(dossier))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Les projets (chemins canoniques) que `ports.json` a notés.
pub fn projets_ouverts(config: &Path) -> Vec<PathBuf> {
    lire_ports(config).keys().map(PathBuf::from).collect()
}

/// Port sur lequel Yaide a écouté au dernier lancement sur ce projet (chemin canonique).
pub fn port_prefere(config: &Path, projet: &Path) -> Option<u16> {
    lire_ports(config)
        .get(projet.to_str()?)?
        .as_u64()
        .and_then(|p| u16::try_from(p).ok())
}

/// Garde `port` comme port préféré du projet, sans toucher aux autres projets.
pub fn garder_port(config: &Path, projet: &Path, port: u16) -> Result<(), String> {
    let cle = projet.to_str().ok_or("chemin du projet illisible")?;
    let mut ports = lire_ports(config);
    ports.insert(cle.to_string(), port.into());
    let contenu = serde_json::to_vec_pretty(&ports).map_err(|e| e.to_string())?;
    ecrire_atomique(&fichier_ports(config), &contenu)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("config-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn req189_ac18_jeton_cree_garde_et_contenu_invalide_refuse() {
        let d = dossier("jeton");
        let j = jeton_mcp(&d).unwrap();
        assert_eq!(j.len(), 64);
        assert_eq!(jeton_mcp(&d).unwrap(), j);
        let f = fichier_jeton_mcp(&d);
        assert_eq!(
            std::fs::metadata(&f).unwrap().permissions().mode() & 0o777,
            0o600
        );
        for mauvais in ["court", &"g".repeat(64), &"a".repeat(65)] {
            std::fs::write(&f, mauvais).unwrap();
            let e = jeton_mcp(&d).unwrap_err();
            assert!(
                e.contains(&f.display().to_string()) && e.contains("supprimez"),
                "{e}"
            );
            assert_eq!(std::fs::read_to_string(&f).unwrap(), mauvais);
        }
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o644)).unwrap();
        std::fs::write(&f, "").unwrap();
        assert_eq!(jeton_mcp(&d).unwrap().len(), 64);
        assert_eq!(
            std::fs::metadata(&f).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn req001_ac1_fichier_haché_en_droits_600() {
        let d = dossier("ac1");
        definir_mot_de_passe(&d, "secret-unique").unwrap();
        let f = fichier_mot_de_passe(&d);
        let texte = std::fs::read_to_string(&f).unwrap();
        assert!(!texte.contains("secret-unique"));
        assert!(texte.starts_with("$argon2"));
        assert_eq!(
            std::fs::metadata(&f).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn req001_ac2_deux_lecteurs_acceptent_le_meme_mot_de_passe() {
        let d = dossier("ac2");
        definir_mot_de_passe(&d, "partagé").unwrap();
        assert!(verifier_mot_de_passe(&d, "partagé"));
        assert!(verifier_mot_de_passe(&d, "partagé"));
        assert!(!verifier_mot_de_passe(&d, "autre"));
    }

    #[test]
    fn req001_ac3_le_nouveau_mot_de_passe_vaut_tout_de_suite() {
        let d = dossier("ac3");
        definir_mot_de_passe(&d, "ancien").unwrap();
        assert!(verifier_mot_de_passe(&d, "ancien"));
        definir_mot_de_passe(&d, "nouveau").unwrap();
        assert!(verifier_mot_de_passe(&d, "nouveau"));
        assert!(!verifier_mot_de_passe(&d, "ancien"));
    }

    #[test]
    fn req001_ac4_mot_de_passe_vide_refuse_et_fichier_inchange() {
        let d = dossier("ac4");
        definir_mot_de_passe(&d, "reste").unwrap();
        assert!(definir_mot_de_passe(&d, "").is_err());
        assert!(verifier_mot_de_passe(&d, "reste"));
    }

    #[test]
    fn req002_ac8_ac10_port_prefere_aller_retour_et_fichier_illisible() {
        let d = dossier("ports");
        let (a, b) = (Path::new("/p/a"), Path::new("/p/b"));
        assert_eq!(port_prefere(&d, a), None);
        garder_port(&d, a, 9000).unwrap();
        garder_port(&d, b, 9100).unwrap();
        garder_port(&d, a, 9001).unwrap();
        assert_eq!(port_prefere(&d, a), Some(9001));
        assert_eq!(port_prefere(&d, b), Some(9100));
        std::fs::write(fichier_ports(&d), "pas du json").unwrap();
        assert_eq!(port_prefere(&d, a), None);
        garder_port(&d, a, 9200).unwrap();
        assert_eq!(port_prefere(&d, a), Some(9200));
        assert_eq!(port_prefere(&d, b), None);
    }
}
