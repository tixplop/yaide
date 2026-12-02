use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
    port: u16,
    cookie: String,
    cfg: PathBuf,
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn requete(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    origine: &str,
    corps: &str,
) -> (u16, String) {
    let mut cmd = Command::new("curl");
    cmd.args(["-sk", "-i", "--max-time", "10", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"));
    if !origine.is_empty() {
        cmd.args(["-H", &format!("Origin: {origine}")]);
    }
    if !cookie.is_empty() {
        cmd.args(["-H", &format!("Cookie: {cookie}")]);
    }
    if !corps.is_empty() {
        cmd.args(["--data-binary", corps]);
    }
    let sortie = cmd.output().unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let code = texte
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    let corps = texte
        .split_once("\r\n\r\n")
        .map_or(String::new(), |(_, c)| c.to_string());
    (code, corps)
}

fn cookie_de(port: u16) -> String {
    let sortie = Command::new("curl")
        .args(["-sk", "-i", "--max-time", "10", "-X", "POST"])
        .arg(format!("https://127.0.0.1:{port}/api/connexion"))
        .args(["-H", &format!("Origin: https://127.0.0.1:{port}")])
        .args(["--data-binary", "mdp"])
        .output()
        .unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let ligne = texte
        .lines()
        .find(|l| l.to_lowercase().starts_with("set-cookie:"))
        .expect("pas de Set-Cookie");
    ligne[11..].trim().split(';').next().unwrap().to_string()
}

fn dossier(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("raccourcis-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}

/// Une instance dont le dossier de configuration est `cfg` ; `projet` est son projet.
fn lancer_dans(cfg: &Path, projet: PathBuf) -> Serveur {
    std::fs::create_dir_all(&projet).unwrap();
    if !cfg.join("yaide").exists() {
        definir_mot_de_passe(cfg, &projet);
    }
    let port = port_libre();
    let child = Command::new(EXE)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", cfg)
        .env("HOME", projet.parent().unwrap())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        cfg: cfg.to_path_buf(),
    };
    for _ in 0..1000 {
        if requete(port, "GET", "/api/info", "", "", "").0 == 200 {
            s.cookie = cookie_de(port);
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

fn definir_mot_de_passe(cfg: &Path, projet: &Path) {
    let mut c = Command::new(EXE)
        .arg("passwd")
        .env("XDG_CONFIG_HOME", cfg)
        .env("HOME", projet.parent().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), b"mdp\n").unwrap();
    assert!(c.wait().unwrap().success());
}

fn lancer(nom: &str) -> Serveur {
    let d = dossier(nom);
    lancer_dans(&d.join("cfg"), d.join("projet"))
}

impl Serveur {
    fn api(&self, methode: &str, chemin: &str, corps: &str) -> (u16, serde_json::Value) {
        let o = format!("https://127.0.0.1:{}", self.port);
        let (c, t) = requete(self.port, methode, chemin, &self.cookie, &o, corps);
        (
            c,
            serde_json::from_str(&t).unwrap_or(serde_json::Value::String(t)),
        )
    }
    fn lignes(&self) -> Vec<serde_json::Value> {
        self.api("GET", "/api/journal", "").1["lignes"]
            .as_array()
            .unwrap()
            .clone()
    }
}

/// Chemins et contenus de tout ce qui est sous `dossier`, triés.
fn arbre(dossier: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut sortie = Vec::new();
    let Ok(entrees) = std::fs::read_dir(dossier) else {
        return sortie;
    };
    for e in entrees {
        let chemin = e.unwrap().path();
        if chemin.is_dir() {
            sortie.push((chemin.clone(), Vec::new()));
            sortie.extend(arbre(&chemin));
        } else {
            let contenu = std::fs::read(&chemin).unwrap();
            sortie.push((chemin, contenu));
        }
    }
    sortie.sort();
    sortie
}

fn lire_fichier(s: &Serveur) -> serde_json::Value {
    serde_json::from_str(&std::fs::read_to_string(s.cfg.join("yaide/raccourcis.json")).unwrap())
        .unwrap()
}

#[test]
fn req235_ac1_put_ecrit_la_commande_seule_dans_le_dossier_de_configuration_sans_toucher_au_projet()
{
    let d = dossier("ac1");
    let projet = d.join("projet");
    let s = lancer_dans(&d.join("cfg"), projet.clone());
    assert_eq!(s.api("GET", "/api/raccourcis", "").1, serde_json::json!({}));
    let avant = arbre(&projet.join(".yaide"));
    let (c, v) = s.api("PUT", "/api/raccourcis", r#"{"renommer":"Ctrl-Shift-r"}"#);
    assert_eq!(c, 200);
    assert_eq!(v, serde_json::json!({"renommer": "Ctrl-Shift-r"}));
    assert_eq!(
        lire_fichier(&s),
        serde_json::json!({"renommer": "Ctrl-Shift-r"})
    );
    assert_eq!(
        arbre(&projet.join(".yaide")),
        avant,
        ".yaide/ du projet a changé"
    );
    // `null` : la commande n'a plus de raccourci ; un objet vide retire tout.
    let (c, _) = s.api("PUT", "/api/raccourcis", r#"{"gras":null}"#);
    assert_eq!(c, 200);
    assert_eq!(
        s.api("GET", "/api/raccourcis", "").1,
        serde_json::json!({"gras": null})
    );
    // Valeurs refusées, fichier inchangé.
    for corps in [
        r#"{"renommer":""}"#,
        r#"{"renommer":5}"#,
        r#"{"Renommer":"F2"}"#,
        r#"{"renommer":"Ctrl R"}"#,
        r#"["F2"]"#,
        "pas du json",
    ] {
        assert_eq!(s.api("PUT", "/api/raccourcis", corps).0, 400, "{corps}");
    }
    assert_eq!(lire_fichier(&s), serde_json::json!({"gras": null}));
}

#[test]
fn req235_ac1_sans_session_les_deux_routes_repondent_401() {
    let s = lancer("ac1-401");
    let o = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(requete(s.port, "GET", "/api/raccourcis", "", &o, "").0, 401);
    assert_eq!(
        requete(s.port, "PUT", "/api/raccourcis", "", &o, "{}").0,
        401
    );
    assert!(!s.cfg.join("yaide/raccourcis.json").exists());
}

#[test]
fn req235_ac6_fichier_illisible_rend_vide_ligne_erreur_au_chemin_puis_put_le_reecrit() {
    let d = dossier("ac6");
    let s = lancer_dans(&d.join("cfg"), d.join("projet"));
    let f = s.cfg.join("yaide/raccourcis.json");
    std::fs::write(&f, "{pas du json").unwrap();
    assert_eq!(s.api("GET", "/api/raccourcis", "").1, serde_json::json!({}));
    let l = s.lignes();
    let ligne = l
        .iter()
        .find(|l| l["severite"] == "Erreur")
        .unwrap_or_else(|| panic!("pas de ligne Erreur : {l:?}"));
    assert!(ligne["message"]
        .as_str()
        .unwrap()
        .contains(f.to_str().unwrap()));
    let (c, _) = s.api("PUT", "/api/raccourcis", r#"{"renommer":"Ctrl-Shift-r"}"#);
    assert_eq!(c, 200);
    assert_eq!(
        lire_fichier(&s),
        serde_json::json!({"renommer": "Ctrl-Shift-r"})
    );
    assert_eq!(
        s.api("GET", "/api/raccourcis", "").1,
        serde_json::json!({"renommer": "Ctrl-Shift-r"})
    );
}

#[test]
fn req235_ac7_apres_un_relancement_get_rend_ce_qui_a_ete_ecrit() {
    let d = dossier("ac7");
    let s = lancer_dans(&d.join("cfg"), d.join("projet"));
    assert_eq!(
        s.api(
            "PUT",
            "/api/raccourcis",
            r#"{"renommer":"Ctrl-Shift-r","gras":null}"#
        )
        .0,
        200
    );
    drop(s);
    let s2 = lancer_dans(&d.join("cfg"), d.join("projet"));
    assert_eq!(
        s2.api("GET", "/api/raccourcis", "").1,
        serde_json::json!({"renommer": "Ctrl-Shift-r", "gras": null})
    );
}
