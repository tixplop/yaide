//! Route `/api/classeur` (REQ-262, DEC-162) : lecture et écriture des classeurs `.xlsx`.
use ironcalc::base::Model;
use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx;
use spreadsheet_ods::{read_ods, Value, WorkBook};
use std::io::Cursor;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::Arc;
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");
const EXEMPLES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/classeurs");

pub(crate) struct Serveur {
    child: Child,
    /// Passes de surveillance finies (lignes `Passe de surveillance finie`, avec `YAIDE_TRACE_PASSES`).
    passes: Arc<AtomicUsize>,
    port: u16,
    cookie: String,
    pub(crate) projet: PathBuf,
    env: Vec<(&'static str, &'static str)>,
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(crate) struct Rep {
    pub(crate) code: u16,
    entetes: String,
    pub(crate) corps: Vec<u8>,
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
    pub(crate) fn texte(&self) -> String {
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

/// Requête HTTPS : en-têtes en texte, corps tel quel (binaire).
fn requete(port: u16, methode: &str, chemin: &str, cookie: &str, corps: &[u8]) -> Rep {
    let rep = crate::commun::http::requete_locale(
        port,
        methode,
        chemin,
        cookie,
        &format!("https://127.0.0.1:{port}"),
        corps,
        Duration::from_secs(20),
    );
    Rep {
        code: rep.code,
        entetes: rep.entetes,
        corps: rep.corps,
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
    pub(crate) fn appel(&self, methode: &str, chemin: &str, corps: &[u8]) -> Rep {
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
    pub(crate) fn poser(&self, exemple: &str, vers: &str) {
        let p = self.projet.join(vers);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::copy(format!("{EXEMPLES}/{exemple}"), p).unwrap();
    }
}

pub(crate) fn lancer(nom: &str) -> Serveur {
    lancer_avec(nom, &[])
}

/// Comme `lancer`, avec des variables d'environnement de plus pour le serveur.
pub(crate) fn lancer_avec(nom: &str, env: &[(&'static str, &'static str)]) -> Serveur {
    let d = std::env::temp_dir().join(format!("classeur-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    let cfg = d.join("cfg");
    crate::commun::definir_mot_de_passe(&cfg);
    let projet = d.join("projet");
    std::fs::create_dir_all(&projet).unwrap();
    let port = port_libre();
    let (child, passes) = demarrer(&d, &projet, port, env);
    let mut s = Serveur {
        child,
        passes,
        port,
        cookie: String::new(),
        projet,
        env: env.to_vec(),
    };
    s.connecter();
    s
}

fn demarrer(
    d: &std::path::Path,
    projet: &std::path::Path,
    port: u16,
    env: &[(&str, &str)],
) -> (Child, Arc<AtomicUsize>) {
    let mut child = Command::new(EXE)
        .arg(projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", d.join("cfg"))
        .env("HOME", d)
        .env("GIT_CEILING_DIRECTORIES", d)
        .envs(env.iter().copied())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    // La sortie est lue jusqu'au bout (le tube ne se remplit pas) et les passes sont comptées.
    let passes = Arc::new(AtomicUsize::new(0));
    let compte = passes.clone();
    let sortie = std::io::BufReader::new(child.stdout.take().unwrap());
    std::thread::spawn(move || {
        use std::io::BufRead;
        for ligne in sortie.lines().map_while(Result::ok) {
            if ligne == "Passe de surveillance finie" {
                compte.fetch_add(1, SeqCst);
            }
        }
    });
    (child, passes)
}

impl Serveur {
    /// Attend le serveur et ouvre une session.
    fn connecter(&mut self) {
        for _ in 0..1000 {
            if requete(self.port, "GET", "/api/info", "", b"").code == 200 {
                let r = requete(self.port, "POST", "/api/connexion", "", b"mdp");
                let ligne = r
                    .entetes
                    .lines()
                    .find(|l| l.to_lowercase().starts_with("set-cookie:"))
                    .expect("pas de Set-Cookie");
                self.cookie = ligne[11..].trim().split(';').next().unwrap().to_string();
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("le serveur ne répond pas");
    }

    /// Attend que la surveillance ait fini `n` passes de plus : après deux passes, une passe
    /// entière a commencé après l'appel (10 s au plus).
    pub(crate) fn attendre_passes(&self, n: usize) {
        crate::commun::attendre_passes(&self.passes, n);
    }

    /// Arrête le serveur.
    pub(crate) fn arreter(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    /// Relance le serveur sur le même projet, après `arreter`.
    pub(crate) fn relancer(&mut self) {
        let d = self.projet.parent().unwrap().to_path_buf();
        (self.child, self.passes) = demarrer(&d, &self.projet, self.port, &self.env);
        self.connecter();
    }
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

/// Un attribut du style de la cellule `(ligne, colonne)` (base 0) de la feuille `idx` d'un `.ods` posé sur le disque.
/// `partie` : `cell` (table-cell-properties), `text` ou `para`.
fn attribut_ods(
    ods: &WorkBook,
    idx: usize,
    l: u32,
    c: u32,
    partie: &str,
    nom: &str,
) -> Option<String> {
    let style = ods.cellstyle(ods.sheet(idx).cellstyle(l, c)?.as_str())?;
    let attrs = match partie {
        "cell" => style.cellstyle(),
        "text" => style.textstyle(),
        _ => style.paragraphstyle(),
    };
    attrs.attr(nom).map(str::to_lowercase)
}

fn proche(a: f64, b: f64) {
    assert!((a - b).abs() < 1.0, "{a} n'est pas proche de {b}");
}

#[test]
fn req264_ac4_ods_styles_dimensions_lus_puis_gardes() {
    use ironcalc::base::types::{BorderStyle, Color, VerticalAlignment};
    let s = lancer("ac4-styles-ods");
    s.poser("styles.ods", "styles.ods");
    let (m, xlsx) = lire_en_modele(&s, "styles.ods");
    let st = m.get_style_for_cell(0, 2, 1).unwrap();
    assert_eq!(st.font.name, "Arial");
    assert_eq!(st.font.sz, 14);
    // Gras par le style parent « Accent », nom de police par `style:font-name`.
    assert!(st.font.i && st.font.u && st.font.strike && st.font.b);
    assert_eq!(st.fill.color, Color::Rgb("#FFD966".into()));
    assert_eq!(
        st.border.diagonal.clone().unwrap().style,
        BorderStyle::MediumDashed
    );
    let al = st.alignment.clone().unwrap();
    assert!(al.wrap_text);
    assert_eq!(al.vertical, VerticalAlignment::Top);
    // Une cellule sans mise en forme reste sans style.
    assert_eq!(m.get_style_for_cell(0, 1, 1).unwrap().font.sz, 12);
    proche(m.get_column_width(0, 1).unwrap(), 30.0 * 9.0);
    proche(m.get_row_height(0, 2).unwrap(), 40.0 * 1.5625);
    // La colonne de fin répétée garde sa largeur sans une entrée par colonne.
    proche(m.get_column_width(0, 1000).unwrap(), 2.258 / 2.54 * 96.0);
    assert!(m.workbook.worksheet(0).unwrap().cols.len() <= 2);
    // Formats de nombres : pourcentage et monnaie.
    assert_eq!(m.get_style_for_cell(0, 3, 1).unwrap().num_fmt, "0.0%");
    assert_eq!(m.get_formatted_cell_value(0, 3, 1).unwrap(), "50.0%");
    assert_eq!(
        m.get_style_for_cell(0, 3, 2).unwrap().num_fmt,
        "#,##0.00 \"€\""
    );
    assert_eq!(m.get_formatted_cell_value(0, 3, 2).unwrap(), "1,234.50 €");

    let envoi = envoi_modifie(&xlsx, &s, &[(0, 2, 2, "5")]);
    let r = s.ecrire("styles.ods", None, &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());
    let ods = read_ods(s.projet.join("styles.ods")).unwrap();
    let a = |p, n| attribut_ods(&ods, 0, 1, 0, p, n);
    assert_eq!(a("text", "fo:font-family").as_deref(), Some("arial"));
    assert_eq!(a("text", "fo:font-size").as_deref(), Some("14pt"));
    assert_eq!(a("text", "fo:font-weight").as_deref(), Some("bold"));
    assert_eq!(a("text", "fo:font-style").as_deref(), Some("italic"));
    assert_eq!(
        a("text", "style:text-underline-style").as_deref(),
        Some("solid")
    );
    assert_eq!(
        a("text", "style:text-line-through-style").as_deref(),
        Some("solid")
    );
    assert_eq!(a("cell", "fo:background-color").as_deref(), Some("#ffd966"));
    assert!(a("cell", "style:diagonal-bl-tr")
        .unwrap()
        .contains("dashed"));
    assert_eq!(a("cell", "style:vertical-align").as_deref(), Some("top"));
    assert_eq!(a("cell", "fo:wrap-option").as_deref(), Some("wrap"));
    assert_eq!(ods.sheet(0).value(1, 1), &Value::Number(5.0));
    // La cellule sans mise en forme n'a pas de style, et la relecture donne les mêmes dimensions.
    assert!(ods.sheet(0).cellstyle(0, 0).is_none());
    let (m2, _) = lire_en_modele(&s, "styles.ods");
    proche(m2.get_column_width(0, 1).unwrap(), 30.0 * 9.0);
    proche(m2.get_row_height(0, 2).unwrap(), 40.0 * 1.5625);
    assert_eq!(m2.get_style_for_cell(0, 2, 1).unwrap(), st);
    for (l, c) in [(3, 1), (3, 2)] {
        assert_eq!(
            m2.get_style_for_cell(0, l, c).unwrap().num_fmt,
            m.get_style_for_cell(0, l, c).unwrap().num_fmt
        );
    }
    assert_eq!(m2.get_formatted_cell_value(0, 3, 1).unwrap(), "50.0%");
    assert_eq!(m2.get_formatted_cell_value(0, 3, 2).unwrap(), "1,234.50 €");
    let (b3, a3) = (
        ods.sheet(0).cellstyle(2, 0).unwrap(),
        ods.sheet(0).cellstyle(2, 1).unwrap(),
    );
    assert!(ods
        .percentage_format(ods.cellstyle(b3.as_str()).unwrap().value_format().unwrap())
        .is_some());
    assert!(ods
        .number_format(ods.cellstyle(a3.as_str()).unwrap().value_format().unwrap())
        .is_some());
}

#[test]
fn req264_ac1_ac3_ods_enregistre_les_styles_et_la_fusion_de_la_page() {
    use ironcalc::base::expressions::types::Area;
    use ironcalc::base::types::{BorderItem, BorderStyle, Color, HorizontalAlignment};
    let s = lancer("ac1-ac3-ods");
    s.poser("calc.ods", "calc.ods");
    let (_, xlsx) = lire_en_modele(&s, "calc.ods");
    std::fs::write(s.projet.join("envoi.xlsx"), &xlsx).unwrap();
    let mut m = relire(&s.projet.join("envoi.xlsx"));
    for col in 1..=2 {
        let mut st = m.get_style_for_cell(0, 1, col).unwrap();
        st.font.b = true;
        st.font.color = Color::Rgb("#C00000".into());
        st.fill.color = Color::Rgb("#FFFF00".into());
        st.border.bottom = Some(BorderItem {
            style: BorderStyle::Thick,
            color: Color::Rgb("#000000".into()),
        });
        st.alignment.get_or_insert_with(Default::default).horizontal = HorizontalAlignment::Center;
        m.set_cell_style(0, 1, col, &st).unwrap();
    }
    m.set_user_input(0, 6, 1, "Titre".into()).unwrap();
    m.merge_cells(&Area {
        sheet: 0,
        row: 6,
        column: 1,
        width: 3,
        height: 1,
    })
    .unwrap();
    let envoi = save_xlsx_to_writer(&m, Cursor::new(Vec::new()))
        .unwrap()
        .into_inner();
    let r = s.ecrire("calc.ods", None, &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());

    let ods = read_ods(s.projet.join("calc.ods")).unwrap();
    for col in 0..2 {
        let a = |p, n| attribut_ods(&ods, 0, 0, col, p, n);
        assert_eq!(a("text", "fo:font-weight").as_deref(), Some("bold"));
        assert_eq!(a("text", "fo:color").as_deref(), Some("#c00000"));
        assert_eq!(a("cell", "fo:background-color").as_deref(), Some("#ffff00"));
        let bas = a("cell", "fo:border-bottom").unwrap();
        assert!(bas.contains("2.49pt solid #000000"), "{bas}");
        assert_eq!(a("para", "fo:text-align").as_deref(), Some("center"));
    }
    assert!(ods.sheet(0).cellstyle(1, 0).is_none(), "A2 garde son style");
    assert_eq!(ods.sheet(0).value(1, 0), &Value::Text("Pomme".into()));
    // Fusion A6:C6, gardée aussi à la relecture.
    assert_eq!(ods.sheet(0).col_span(5, 0), 3);
    assert_eq!(ods.sheet(0).row_span(5, 0), 1);
    assert_eq!(ods.sheet(0).value(5, 0), &Value::Text("Titre".into()));
    let (m2, _) = lire_en_modele(&s, "calc.ods");
    let f = &m2.workbook.worksheet(0).unwrap().merged_cells;
    assert_eq!(f.len(), 1);
    assert_eq!(
        (f[0].row, f[0].column, f[0].width, f[0].height),
        (6, 1, 3, 1)
    );
    assert!(m2.get_style_for_cell(0, 1, 2).unwrap().font.b);
}

/// Valeur et affichage de A1 à A8 de `heures.ods`, de la feuille 0.
fn heures_attendues(m: &Model, a1: &str) {
    let texte = |l| match m.get_cell_value_by_index(0, l, 1).unwrap() {
        ironcalc::base::cell::CellValue::String(t) => t,
        v => panic!("A{l} : {v:?}"),
    };
    assert_eq!(texte(1), a1);
    assert_eq!(texte(3), "un\ndeux");
    assert_eq!(texte(4), "voir le site");
    assert_eq!(texte(5), "riche gras fin");
    assert_eq!(texte(8), "a   b\tc\nd");
    for (l, jours) in [
        (2, 8.5 / 24.0),
        (6, 8.5 / 24.0),
        (7, 25.0 / 24.0 + 605.0 / 86_400.0),
    ] {
        match m.get_cell_value_by_index(0, l, 1).unwrap() {
            ironcalc::base::cell::CellValue::Number(n) => {
                assert!((n - jours).abs() < 1e-9, "A{l} : {n}")
            }
            v => panic!("A{l} : {v:?}"),
        }
    }
    let affiche = |l| m.get_formatted_cell_value(0, l, 1).unwrap();
    assert_eq!(affiche(2), "08:30:00");
    assert_eq!(affiche(6), "08:30");
    assert_eq!(affiche(7), "25:10:05");
}

#[test]
fn req262_ac13_ac14_ods_heures_durees_et_textes_survivent_a_deux_enregistrements() {
    let s = lancer("ac13-ods");
    s.poser("heures.ods", "heures.ods");
    assert_eq!(s.lire("heures.ods").entete("x-elements"), "1");
    let (m, xlsx) = lire_en_modele(&s, "heures.ods");
    heures_attendues(&m, "simple");
    // A1 change, le classeur est enregistré, relu, puis enregistré de nouveau.
    let mut envoi = envoi_modifie(&xlsx, &s, &[(0, 1, 1, "changé")]);
    for tour in 0..2 {
        let r = s.ecrire("heures.ods", None, &envoi);
        assert_eq!(r.code, 200, "{}", r.texte());
        let relu = s.lire("heures.ods");
        assert_eq!(relu.entete("x-elements"), "0", "tour {tour}");
        // Espaces répétés, tabulation et retour à la ligne : écrits en balises, que LibreOffice ne réduit pas.
        let mut zip = zip::ZipArchive::new(Cursor::new(
            std::fs::read(s.projet.join("heures.ods")).unwrap(),
        ))
        .unwrap();
        let mut contenu = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("content.xml").unwrap(), &mut contenu)
            .unwrap();
        assert!(contenu.contains("<text:s text:c=\"3\"/>"), "{contenu}");
        assert!(contenu.contains("<text:tab/>"), "{contenu}");
        let (m, xlsx) = lire_en_modele(&s, "heures.ods");
        heures_attendues(&m, "changé");
        envoi = xlsx;
    }
}

#[test]
fn req262_ac5_ods_en_tete_des_elements_non_gardes() {
    let s = lancer("ac5-ods");
    for f in ["graphique.ods", "conditionnel.ods", "calc.ods"] {
        s.poser(f, f);
    }
    for f in ["graphique.ods", "conditionnel.ods"] {
        let r = s.lire(f);
        assert_eq!(r.code, 200, "{}", r.texte());
        assert_eq!(r.entete("x-elements"), "1", "{f}");
    }
    let (m, _) = lire_en_modele(&s, "graphique.ods");
    assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "5");
    assert_eq!(s.lire("calc.ods").entete("x-elements"), "0");
}

fn creer_classeur(s: &Serveur, chemin: &str) -> Rep {
    s.appel(
        "POST",
        &format!("/api/fichiers/creer?chemin={}&type=classeur", enc(chemin)),
        b"",
    )
}

#[test]
fn req267_ac1_ac2_creer_ecrit_un_ods_vide_d_une_feuille_relu_par_la_bibliotheque_et_par_yaide() {
    let s = lancer("ac267-1");
    let r = creer_classeur(&s, "docs/budget.ods");
    assert_eq!(r.code, 201, "{}", r.texte());
    let chemin = s.projet.join("docs/budget.ods");
    let octets = std::fs::read(&chemin).unwrap();
    let mut z = zip::ZipArchive::new(Cursor::new(&octets)).unwrap();
    let mut mimetype = String::new();
    std::io::Read::read_to_string(&mut z.by_name("mimetype").unwrap(), &mut mimetype).unwrap();
    assert_eq!(mimetype, "application/vnd.oasis.opendocument.spreadsheet");
    let ods = read_ods(&chemin).unwrap();
    assert_eq!(ods.num_sheets(), 1);
    assert_eq!(ods.sheet(0).name(), "Feuil1");
    assert_eq!(ods.sheet(0).iter().count(), 0);
    let (m, _) = lire_en_modele(&s, "docs/budget.ods");
    assert_eq!(noms_des_feuilles(&m), ["Feuil1"]);
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "");
}

#[test]
fn req267_ac2_creer_dans_un_worktree_ecrit_dans_son_dossier() {
    let s = lancer("ac267-wt");
    let git = |args: &[&str]| {
        let sortie = Command::new("git")
            .args(args)
            .current_dir(&s.projet)
            .env("GIT_CEILING_DIRECTORIES", s.projet.parent().unwrap())
            .output()
            .unwrap();
        assert!(sortie.status.success(), "git {args:?}");
    };
    git(&["init", "-q"]);
    git(&[
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "i",
    ]);
    git(&["worktree", "add", "-q", "-b", "essai", "../essai"]);
    let r = creer_classeur(&s, "../essai/suivi.ods");
    assert_eq!(r.code, 201, "{}", r.texte());
    let ods = read_ods(s.projet.parent().unwrap().join("essai/suivi.ods")).unwrap();
    assert_eq!(ods.sheet(0).name(), "Feuil1");
    assert!(!s.projet.join("suivi.ods").exists());
}

#[test]
fn req267_ac3_nom_pris_refuse_et_fichier_inchange_type_inconnu_refuse() {
    let s = lancer("ac267-3");
    s.poser("calc.ods", "docs/budget.ods");
    let avant = std::fs::read(s.projet.join("docs/budget.ods")).unwrap();
    let r = creer_classeur(&s, "docs/budget.ods");
    assert_eq!(r.code, 409, "{}", r.texte());
    assert!(r.texte().contains("\"existe\""), "{}", r.texte());
    assert_eq!(
        std::fs::read(s.projet.join("docs/budget.ods")).unwrap(),
        avant
    );
    let r = s.appel("POST", "/api/fichiers/creer?chemin=x&type=autre", b"");
    assert_eq!(r.code, 400, "{}", r.texte());
    assert!(
        r.texte()
            .contains("Le type doit être « fichier », « dossier » ou « classeur »."),
        "{}",
        r.texte()
    );
    assert!(!s.projet.join("x").exists());
    let r = creer_classeur(&s, "../../hors.ods");
    assert!(r.code >= 400, "{}", r.texte());
}

#[test]
fn req267_ac4_ecriture_apres_creation_garde_un_ods_avec_bonjour_en_a1() {
    let s = lancer("ac267-4");
    assert_eq!(creer_classeur(&s, "budget.ods").code, 201);
    let (_, xlsx) = lire_en_modele(&s, "budget.ods");
    let envoi = envoi_modifie(&xlsx, &s, &[(0, 1, 1, "Bonjour")]);
    let r = s.ecrire("budget.ods", None, &envoi);
    assert_eq!(r.code, 200, "{}", r.texte());
    let ods = read_ods(s.projet.join("budget.ods")).unwrap();
    assert_eq!(ods.num_sheets(), 1);
    assert_eq!(ods.sheet(0).name(), "Feuil1");
    assert_eq!(ods.sheet(0).value(0, 0), &Value::Text("Bonjour".into()));
}
