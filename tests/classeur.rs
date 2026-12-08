//! Route `/api/classeur` (REQ-262, DEC-162) : lecture et écriture des classeurs `.xlsx`.
use ironcalc::base::Model;
use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx;
use spreadsheet_ods::{read_ods, Value};
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");
const EXEMPLES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/classeurs");

struct Serveur {
    child: Child,
    port: u16,
    cookie: String,
    projet: PathBuf,
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Rep {
    code: u16,
    entetes: String,
    corps: Vec<u8>,
}

impl Rep {
    fn entete(&self, nom: &str) -> String {
        self.entetes
            .lines()
            .find_map(|l| {
                l.to_lowercase()
                    .strip_prefix(&format!("{nom}:"))
                    .map(|v| v.trim().to_string())
            })
            .unwrap_or_else(|| panic!("pas de {nom} : {}", self.entetes))
    }
    fn texte(&self) -> String {
        String::from_utf8_lossy(&self.corps).into_owned()
    }
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Appel curl : les en-têtes dans un fichier, le corps lu tel quel (binaire).
fn requete(port: u16, methode: &str, chemin: &str, cookie: &str, corps: &[u8]) -> Rep {
    let sortie = std::env::temp_dir().join(format!("classeur-rep-{port}"));
    let mut cmd = Command::new("curl");
    cmd.args(["-sk", "-D", "-", "--max-time", "20", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"))
        .args(["-H", &format!("Origin: https://127.0.0.1:{port}")])
        .args(["-o", sortie.to_str().unwrap()])
        .args(["--data-binary", "@-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    if !cookie.is_empty() {
        cmd.args(["-H", &format!("Cookie: {cookie}")]);
    }
    let mut enfant = cmd.spawn().unwrap();
    let mut stdin = enfant.stdin.take().unwrap();
    let donnees = corps.to_vec();
    let fil = std::thread::spawn(move || {
        let _ = stdin.write_all(&donnees);
    });
    let sortie_curl = enfant.wait_with_output().unwrap();
    fil.join().unwrap();
    let entetes = String::from_utf8_lossy(&sortie_curl.stdout).into_owned();
    let code = entetes
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    Rep {
        code,
        entetes,
        corps: std::fs::read(&sortie).unwrap_or_default(),
    }
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

impl Serveur {
    fn appel(&self, methode: &str, chemin: &str, corps: &[u8]) -> Rep {
        requete(self.port, methode, chemin, &self.cookie, corps)
    }
    fn lire(&self, c: &str) -> Rep {
        self.appel("GET", &format!("/api/classeur?chemin={}", enc(c)), b"")
    }
    fn ecrire(&self, c: &str, version: Option<&str>, corps: &[u8]) -> Rep {
        let v = version.map_or(String::new(), |v| format!("&version={}", enc(v)));
        self.appel("PUT", &format!("/api/classeur?chemin={}{v}", enc(c)), corps)
    }
    /// Copie un classeur d'exemple dans le projet.
    fn poser(&self, exemple: &str, vers: &str) {
        let p = self.projet.join(vers);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::copy(format!("{EXEMPLES}/{exemple}"), p).unwrap();
    }
}

fn lancer(nom: &str) -> Serveur {
    let d = std::env::temp_dir().join(format!("classeur-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    let cfg = d.join("cfg");
    let mut c = Command::new(EXE)
        .arg("passwd")
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    c.stdin.take().unwrap().write_all(b"mdp\n").unwrap();
    assert!(c.wait().unwrap().success());
    let projet = d.join("projet");
    std::fs::create_dir_all(&projet).unwrap();
    let port = port_libre();
    let child = Command::new(EXE)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .env("GIT_CEILING_DIRECTORIES", &d)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet,
    };
    for _ in 0..1000 {
        if requete(port, "GET", "/api/info", "", b"").code == 200 {
            let r = requete(port, "POST", "/api/connexion", "", b"mdp");
            let ligne = r
                .entetes
                .lines()
                .find(|l| l.to_lowercase().starts_with("set-cookie:"))
                .expect("pas de Set-Cookie");
            s.cookie = ligne[11..].trim().split(';').next().unwrap().to_string();
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

/// Relit un `.xlsx` posé sur le disque avec la crate `ironcalc`, valeurs calculées.
fn relire(chemin: &std::path::Path) -> Model<'static> {
    let mut m = load_from_xlsx(chemin.to_str().unwrap(), "en", "UTC", "en").unwrap();
    m.evaluate();
    m
}

fn noms_des_feuilles(m: &Model) -> Vec<String> {
    m.get_worksheets_properties()
        .into_iter()
        .map(|p| p.name)
        .collect()
}

#[test]
fn req262_ac2_get_rend_un_xlsx_relisible() {
    let s = lancer("ac2-get");
    s.poser("calc.xlsx", "calc.xlsx");
    let r = s.lire("calc.xlsx");
    assert_eq!(r.code, 200, "{}", r.texte());
    assert!(!r.entete("x-version").is_empty());
    std::fs::write(s.projet.join("relu.xlsx"), &r.corps).unwrap();
    let m = relire(&s.projet.join("relu.xlsx"));
    assert_eq!(noms_des_feuilles(&m), ["Stats", "Notes"]);
    assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "5");
    assert_eq!(m.get_formatted_cell_value(0, 1, 3).unwrap(), "8");
}

#[test]
fn req262_ac2_put_ecrit_le_classeur_et_refuse_une_version_perimee() {
    let s = lancer("ac2-put");
    s.poser("calc.xlsx", "docs/calc.xlsx");
    let lu = s.lire("docs/calc.xlsx");
    let version = lu.entete("x-version");
    // La page envoie le classeur où B2 vaut 4.
    let mut m = relire(&s.projet.join("docs/calc.xlsx"));
    m.set_user_input(0, 2, 2, "4".to_string()).unwrap();
    m.evaluate();
    let envoi = save_xlsx_to_writer(&m, Cursor::new(Vec::new()))
        .unwrap()
        .into_inner();
    let r = s.ecrire("docs/calc.xlsx", Some(&version), &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());
    assert!(r.texte().contains("\"version\""));
    assert_ne!(r.entete("x-version"), version);
    let relu = relire(&s.projet.join("docs/calc.xlsx"));
    assert_eq!(noms_des_feuilles(&relu), ["Stats", "Notes"]);
    assert_eq!(relu.get_formatted_cell_value(0, 2, 2).unwrap(), "4");
    assert_eq!(relu.get_formatted_cell_value(0, 4, 2).unwrap(), "7");
    assert_eq!(
        relu.get_cell_formula(0, 4, 2).unwrap().as_deref(),
        Some("=SUM(B2:B3)")
    );
    // Version périmée : 412, le fichier garde ce qu'il a.
    let avant = std::fs::read(s.projet.join("docs/calc.xlsx")).unwrap();
    let perime = s.ecrire("docs/calc.xlsx", Some(&version), &envoi);
    assert_eq!(perime.code, 412);
    assert!(perime.texte().contains("\"cause\":\"conflit\""));
    assert_eq!(
        std::fs::read(s.projet.join("docs/calc.xlsx")).unwrap(),
        avant
    );
}

#[test]
fn req262_ac2_put_refuse_hors_projet_et_plus_de_5_mo() {
    let s = lancer("ac2-erreurs");
    s.poser("calc.xlsx", "calc.xlsx");
    let valide = std::fs::read(format!("{EXEMPLES}/calc.xlsx")).unwrap();
    let r = s.ecrire("../dehors.xlsx", None, &valide);
    assert_eq!(r.code, 403);
    assert!(r.texte().contains("\"cause\":\"interdit\""));
    let gros = vec![b'a'; 5 * 1024 * 1024 + 1];
    let r = s.ecrire("calc.xlsx", None, &gros);
    assert_eq!(r.code, 413);
    assert!(r.texte().contains("\"cause\":\"trop-gros\""));
    assert_eq!(s.lire("absent.xlsx").code, 404);
    assert_eq!(s.lire("../dehors.xlsx").code, 403);
    assert_eq!(s.ecrire("vieux.xls", None, &valide).code, 415);
}

#[test]
fn req262_ac4_fichier_vide_et_illisible() {
    let s = lancer("ac4");
    s.poser("vide.xlsx", "vide.xlsx");
    s.poser("casse.xlsx", "casse.xlsx");
    let r = s.lire("vide.xlsx");
    assert_eq!(r.code, 200);
    assert_eq!(r.entete("x-elements"), "0");
    std::fs::write(s.projet.join("neuf.xlsx"), &r.corps).unwrap();
    let m = relire(&s.projet.join("neuf.xlsx"));
    assert_eq!(noms_des_feuilles(&m), ["Feuil1"]);
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "");
    // Le fichier du disque reste vide : lire n'écrit rien.
    assert_eq!(
        std::fs::metadata(s.projet.join("vide.xlsx")).unwrap().len(),
        0
    );

    let c = s.lire("casse.xlsx");
    assert_eq!(c.code, 422);
    assert!(
        c.texte().contains("\"cause\":\"illisible\""),
        "{}",
        c.texte()
    );
    let valide = std::fs::read(format!("{EXEMPLES}/calc.xlsx")).unwrap();
    let put = s.ecrire("casse.xlsx", None, b"bonjour");
    assert_eq!(put.code, 422);
    assert!(put.texte().contains("\"cause\":\"illisible\""));
    assert_eq!(
        std::fs::read(s.projet.join("casse.xlsx")).unwrap(),
        b"bonjour"
    );
    // Un classeur valide, lui, s'écrit sur un fichier existant.
    assert_eq!(s.ecrire("vide.xlsx", None, &valide).code, 200);
}

#[test]
fn req262_ac5_en_tete_des_elements_non_gardes() {
    let s = lancer("ac5");
    s.poser("graphique.xlsx", "graphique.xlsx");
    s.poser("calc.xlsx", "calc.xlsx");
    let g = s.lire("graphique.xlsx");
    assert_eq!(g.code, 200, "{}", g.texte());
    assert_eq!(g.entete("x-elements"), "1");
    std::fs::write(s.projet.join("relu.xlsx"), &g.corps).unwrap();
    let m = relire(&s.projet.join("relu.xlsx"));
    assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "5");
    assert_eq!(s.lire("calc.xlsx").entete("x-elements"), "0");
}

/// Le `.xlsx` rendu par GET d'un `.ods`, relu par IronCalc.
fn lire_en_modele(s: &Serveur, chemin: &str) -> (Model<'static>, Vec<u8>) {
    let r = s.lire(chemin);
    assert_eq!(r.code, 200, "{}", r.texte());
    std::fs::write(s.projet.join("relu.xlsx"), &r.corps).unwrap();
    (relire(&s.projet.join("relu.xlsx")), r.corps)
}

/// Le classeur modifié par la page, renvoyé en `.xlsx`.
fn envoi_modifie(xlsx: &[u8], s: &Serveur, modifs: &[(u32, i32, i32, &str)]) -> Vec<u8> {
    std::fs::write(s.projet.join("envoi.xlsx"), xlsx).unwrap();
    let mut m = relire(&s.projet.join("envoi.xlsx"));
    for (f, l, c, v) in modifs {
        m.set_user_input(*f, *l, *c, v.to_string()).unwrap();
    }
    m.evaluate();
    save_xlsx_to_writer(&m, Cursor::new(Vec::new()))
        .unwrap()
        .into_inner()
}

#[test]
fn req263_ac3_ods_formules_lues_puis_reecrites_en_openformula() {
    let s = lancer("ac3-ods");
    s.poser("calc.ods", "calc.ods");
    let (m, xlsx) = lire_en_modele(&s, "calc.ods");
    assert_eq!(noms_des_feuilles(&m), ["Stats", "Notes"]);
    assert_eq!(
        m.get_cell_formula(0, 4, 2).unwrap().as_deref(),
        Some("=SUM(B2:B3)")
    );
    assert_eq!(
        m.get_cell_formula(0, 1, 3).unwrap().as_deref(),
        Some("=Notes!A1*2")
    );
    assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "5");
    assert_eq!(m.get_formatted_cell_value(0, 1, 3).unwrap(), "8");
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "Produit");

    let version = s.lire("calc.ods").entete("x-version");
    let envoi = envoi_modifie(&xlsx, &s, &[(0, 1, 3, "=Notes!A1*3")]);
    let r = s.ecrire("calc.ods", Some(&version), &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());
    let ods = read_ods(s.projet.join("calc.ods")).unwrap();
    let stats = ods.sheet(ods.sheet_idx("Stats").unwrap());
    assert_eq!(
        stats.formula(0, 2).map(String::as_str),
        Some("of:=[$Notes.A1]*3")
    );
    assert_eq!(
        stats.formula(3, 1).map(String::as_str),
        Some("of:=SUM([.B2:.B3])")
    );
}

#[test]
fn req262_ac2_ods_enregistre_reste_un_ods() {
    let s = lancer("ac2-ods");
    s.poser("calc.ods", "docs/calc.ods");
    let (_, xlsx) = lire_en_modele(&s, "docs/calc.ods");
    let envoi = envoi_modifie(&xlsx, &s, &[(0, 2, 2, "4")]);
    let r = s.ecrire("docs/calc.ods", None, &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());
    let octets = std::fs::read(s.projet.join("docs/calc.ods")).unwrap();
    let mut z = zip::ZipArchive::new(Cursor::new(&octets)).unwrap();
    let mut mimetype = String::new();
    std::io::Read::read_to_string(&mut z.by_name("mimetype").unwrap(), &mut mimetype).unwrap();
    assert_eq!(mimetype, "application/vnd.oasis.opendocument.spreadsheet");
    let ods = read_ods(s.projet.join("docs/calc.ods")).unwrap();
    assert_eq!(ods.num_sheets(), 2);
    let stats = ods.sheet(0);
    assert_eq!(stats.name(), "Stats");
    assert_eq!(stats.value(1, 1), &Value::Number(4.0));
    assert_eq!(stats.value(0, 0), &Value::Text("Produit".into()));
    assert_eq!(ods.sheet(1).name(), "Notes");
    assert_eq!(ods.sheet(1).value(0, 0), &Value::Number(4.0));
    assert_eq!(stats.value(3, 1), &Value::Number(7.0));
    // Relu par Yaide, le fichier réécrit donne la même grille.
    let (m, _) = lire_en_modele(&s, "docs/calc.ods");
    assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "7");
}

#[test]
fn req262_ac4_ods_vide_et_illisible() {
    let s = lancer("ac4-ods");
    s.poser("vide.ods", "vide.ods");
    std::fs::write(s.projet.join("casse.ods"), b"bonjour").unwrap();
    let (m, xlsx) = lire_en_modele(&s, "vide.ods");
    assert_eq!(noms_des_feuilles(&m), ["Feuil1"]);
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "");
    assert_eq!(
        std::fs::metadata(s.projet.join("vide.ods")).unwrap().len(),
        0
    );

    let envoi = envoi_modifie(&xlsx, &s, &[(0, 1, 1, "Bonjour")]);
    assert_eq!(s.ecrire("vide.ods", None, &envoi).code, 200);
    let ods = read_ods(s.projet.join("vide.ods")).unwrap();
    assert_eq!(ods.num_sheets(), 1);
    assert_eq!(ods.sheet(0).name(), "Feuil1");
    assert_eq!(ods.sheet(0).value(0, 0), &Value::Text("Bonjour".into()));

    let c = s.lire("casse.ods");
    assert_eq!(c.code, 422);
    assert!(
        c.texte().contains("\"cause\":\"illisible\""),
        "{}",
        c.texte()
    );
    assert_eq!(s.ecrire("casse.ods", None, b"bonjour").code, 422);
    assert_eq!(
        std::fs::read(s.projet.join("casse.ods")).unwrap(),
        b"bonjour"
    );
}
