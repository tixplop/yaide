#![allow(dead_code)]
pub mod http;
pub mod lsp;
pub mod mcp;

/// Attend que la surveillance ait fini `n` passes de plus : après deux passes, une passe entière
/// a commencé après l'appel (10 s au plus).
pub fn attendre_passes(passes: &std::sync::atomic::AtomicUsize, n: usize) {
    use std::sync::atomic::Ordering::SeqCst;
    let but = passes.load(SeqCst) + n;
    for _ in 0..1000 {
        if passes.load(SeqCst) >= but {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("la surveillance n'a pas fini {n} passes en 10 s");
}

/// Hachage argon2id léger (m=8, t=1) de « mdp » : une connexion de test coûte 10 ms au lieu de 27.
const HACHAGE_MDP: &str =
    "$argon2id$v=19$m=8,t=1,p=1$eWFpZGUtdGVzdHMtc2VsIQ$osLsv5dwUuz5AVChEU3Op4dHpYW0DQYAMzs0iCeowyc";

/// Définit le mot de passe « mdp » dans `<cfg>/yaide/mot-de-passe` (dossier 700, fichier 600), sans
/// lancer `yaide passwd`. `cfg` : la valeur de `XDG_CONFIG_HOME` donnée à Yaide.
pub fn definir_mot_de_passe(cfg: &std::path::Path) {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    let dossier = cfg.join("yaide");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::set_permissions(&dossier, std::fs::Permissions::from_mode(0o700)).unwrap();
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(dossier.join("mot-de-passe"))
        .unwrap();
    std::io::Write::write_all(&mut f, HACHAGE_MDP.as_bytes()).unwrap();
}

/// Ajoute l'accord de confiance aux serveurs de langage (REQ-290) du `projet` à `accords.json`,
/// en gardant le reste. `cfg` : la valeur de `XDG_CONFIG_HOME` donnée à Yaide ; Yaide relit le
/// fichier à chaque demande, il n'a pas à être relancé.
pub fn donner_confiance(cfg: &std::path::Path, projet: &std::path::Path) {
    let fichier = cfg.join("yaide/accords.json");
    let mut accords: serde_json::Value = std::fs::read(&fichier)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let cle = projet.to_str().unwrap();
    accords[cle]["confiance"]["serveurs-de-langage"] = serde_json::json!("oui");
    std::fs::write(&fichier, accords.to_string()).unwrap();
}

/// Tous les fichiers et dossiers sous `projet`, `.git` exclu, triés.
pub fn fichiers_du_projet(projet: &std::path::Path) -> Vec<std::path::PathBuf> {
    fn parcourir(d: &std::path::Path, sortie: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            if e.file_name() == ".git" {
                continue;
            }
            sortie.push(e.path());
            if e.path().is_dir() {
                parcourir(&e.path(), sortie);
            }
        }
    }
    let mut v = Vec::new();
    parcourir(projet, &mut v);
    v.sort();
    v
}

/// Port libre hors de la plage éphémère (32768-60999, que les connexions sortantes se partagent),
/// réservé par un fichier `create_new` dans le dossier temporaire : nextest lance chaque test dans
/// son processus, et deux tests ne peuvent obtenir le même port.
pub fn port_libre() -> u16 {
    let dossier = std::env::temp_dir().join("ports-reserves");
    std::fs::create_dir_all(&dossier).unwrap();
    let mut graine = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos() as u64
        ^ ((std::process::id() as u64) << 20);
    for _ in 0..1000 {
        graine = graine
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let port = 10000 + ((graine >> 33) % 20000) as u16;
        let reserve = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dossier.join(port.to_string()))
            .is_ok();
        if reserve && std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
    panic!("aucun port libre");
}
