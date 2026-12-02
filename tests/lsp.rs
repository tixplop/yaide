#![allow(non_snake_case)]
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme, StreamOwned};
use serde_json::{json, Value};
use std::io::Write;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
    port: u16,
    cookie: String,
    dir: PathBuf,
    projet: PathBuf,
}

impl Serveur {
    /// Événements notés par les faux serveurs de langage.
    fn evenements(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dir.join("temoin"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }
    fn lancements(&self) -> Vec<Value> {
        self.evenements()
            .into_iter()
            .filter(|e| e["evt"] == "lancement")
            .collect()
    }
    /// Messages reçus par les faux serveurs, de la méthode `methode`.
    fn recus(&self, methode: &str) -> Vec<Value> {
        self.evenements()
            .into_iter()
            .filter(|e| e["evt"] == "recu" && e["method"] == methode)
            .collect()
    }
    fn journal(&self) -> Vec<(String, String)> {
        let sortie = Command::new("curl")
            .args(["-sk", "--max-time", "10"])
            .arg(format!("https://127.0.0.1:{}/api/journal", self.port))
            .args(["-H", &format!("Cookie: {}", self.cookie)])
            .output()
            .unwrap();
        let v: Value = serde_json::from_slice(&sortie.stdout).unwrap();
        v["lignes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| {
                (
                    l["severite"].as_str().unwrap().to_string(),
                    l["message"].as_str().unwrap().to_string(),
                )
            })
            .collect()
    }
    fn a_journal(&self, severite: &str, message: &str) -> bool {
        self.journal()
            .iter()
            .any(|(s, m)| s == severite && m == message)
    }
    fn definir_environnements(&self, json: &str) {
        let dossier = self.dir.join("cfg/yaide");
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join("environnements.json"), json).unwrap();
    }
    fn url_ws(&self, chemin: &str, environnement: &str) -> String {
        format!(
            "/api/lsp/ws?chemin={chemin}&environnement={environnement}",
            chemin = chemin.replace('/', "%2F")
        )
    }
    fn ouvrir(&self, chemin: &str, environnement: &str) -> Page {
        Page::ouvrir(self, &self.url_ws(chemin, environnement))
    }
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Un faux serveur laissé en vie ne doit pas survivre au test.
        for e in self.lancements() {
            let _ = Command::new("kill")
                .args(["-9", &e["pid"].to_string()])
                .output();
        }
    }
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn curl(port: u16, methode: &str, chemin: &str, cookie: &str) -> u16 {
    let sortie = Command::new("curl")
        .args(["-sk", "-i", "--max-time", "10", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"))
        .args(["-H", &format!("Origin: https://127.0.0.1:{port}")])
        .args(["-H", &format!("Cookie: {cookie}")])
        .output()
        .unwrap();
    String::from_utf8_lossy(&sortie.stdout)
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0)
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

fn node() -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|d| d.join("node"))
        .find(|c| c.is_file())
        .expect("node introuvable")
}

fn faux_programme(dir: &Path, nom: &str) {
    use std::os::unix::fs::PermissionsExt;
    let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-lsp.mjs");
    let f = dir.join("bin").join(nom);
    std::fs::create_dir_all(dir.join("bin")).unwrap();
    std::fs::write(
        &f,
        format!("#!{}\nimport('{}');\n", node().display(), faux.display()),
    )
    .unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn git(dossier: &Path, home: &Path, args: &[&str]) {
    let s = Command::new("git")
        .arg("-C")
        .arg(dossier)
        .args(args)
        .env("HOME", home)
        .env("GIT_CEILING_DIRECTORIES", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .stdout(Stdio::null())
        .status()
        .unwrap();
    assert!(s.success(), "git {args:?}");
}

/// Lance Yaide sur un dépôt (`projet/`) avec `src/main.rs`, `src/lib.rs`, `a.ts`, `b.js`, `notes.md`,
/// `data.csv` et un worktree `../essai`, et de faux `rust-analyzer` et `typescript-language-server`
/// en tête du `PATH`.
fn lancer(nom: &str, env: &[(&str, &str)]) -> Serveur {
    let d = std::env::temp_dir().join(format!("lsp-{nom}-{}", std::process::id()));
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
    std::fs::write(
        d.join(".gitconfig"),
        "[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n",
    )
    .unwrap();
    let projet = d.join("projet");
    std::fs::create_dir_all(projet.join("src")).unwrap();
    for (f, c) in [
        ("src/main.rs", "fn main() {}\n"),
        ("src/lib.rs", "pub fn f() {}\n"),
        ("a.ts", "let a = 1;\n"),
        ("b.js", "let b = 2;\n"),
        ("notes.md", "# notes\n"),
        ("data.csv", "a,b\n"),
    ] {
        std::fs::write(projet.join(f), c).unwrap();
    }
    git(&projet, &d, &["init", "-q"]);
    git(&projet, &d, &["add", "."]);
    git(&projet, &d, &["commit", "-q", "-m", "premier"]);
    git(
        &projet,
        &d,
        &["worktree", "add", "-q", "../essai", "-b", "essai"],
    );
    std::fs::create_dir_all(d.join("dehors")).unwrap();
    std::fs::write(d.join("dehors/a.rs"), "fn x() {}\n").unwrap();
    faux_programme(&d, "rust-analyzer");
    faux_programme(&d, "typescript-language-server");
    let port = port_libre();
    let child = Command::new(EXE)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .current_dir("/")
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .env("GIT_CEILING_DIRECTORIES", &d)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("PATH", format!("{}:/usr/bin:/bin", d.join("bin").display()))
        .env("FAUX_LSP_TEMOIN", d.join("temoin"))
        .envs(env.iter().copied())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet: projet.canonicalize().unwrap(),
        dir: d,
    };
    for _ in 0..1000 {
        if curl(port, "GET", "/api/info", "") == 200 {
            s.cookie = cookie_de(port);
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

#[derive(Debug)]
struct Tout;

impl ServerCertVerifier for Tout {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;

/// Ouvre la WebSocket `url` ; `Err(code)` si le serveur refuse.
fn essayer_ws(port: u16, cookie: &str, origine: &str, url: &str) -> Result<Ws, u16> {
    let config =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(Tout))
            .with_no_client_auth();
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let tls = ClientConnection::new(Arc::new(config), ServerName::try_from("127.0.0.1").unwrap())
        .unwrap();
    let flux = StreamOwned::new(tls, tcp);
    let mut req = format!("wss://127.0.0.1:{port}{url}")
        .into_client_request()
        .unwrap();
    if !cookie.is_empty() {
        req.headers_mut().insert("Cookie", cookie.parse().unwrap());
    }
    req.headers_mut().insert("Origin", origine.parse().unwrap());
    match tungstenite::client(req, flux) {
        Ok((ws, _)) => {
            ws.get_ref()
                .sock
                .set_read_timeout(Some(Duration::from_millis(100)))
                .unwrap();
            Ok(ws)
        }
        Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(r))) => {
            Err(r.status().as_u16())
        }
        Err(e) => panic!("poignée de main : {e}"),
    }
}

/// Une page : sa WebSocket et ce que le serveur lui a dit en premier.
struct Page {
    ws: Ws,
    pret: Value,
    suivant_id: u64,
}

impl Page {
    fn ouvrir(s: &Serveur, url: &str) -> Page {
        let origine = format!("https://127.0.0.1:{}", s.port);
        let mut ws = essayer_ws(s.port, &s.cookie, &origine, url).unwrap();
        let pret = lire(&mut ws, 10, |_| true).expect("message `pret`");
        Page {
            ws,
            pret,
            suivant_id: 0,
        }
    }
    fn envoyer(&mut self, v: Value) {
        self.ws.send(Message::Text(v.to_string().into())).unwrap();
    }
    fn requete(&mut self, methode: &str, params: Value) -> u64 {
        self.suivant_id += 1;
        let id = self.suivant_id;
        self.envoyer(json!({"jsonrpc": "2.0", "id": id, "method": methode, "params": params}));
        id
    }
    fn notification(&mut self, methode: &str, params: Value) {
        self.envoyer(json!({"jsonrpc": "2.0", "method": methode, "params": params}));
    }
    /// Réponse à la requête `id`.
    fn reponse(&mut self, id: u64) -> Value {
        lire(&mut self.ws, 10, |m| m["id"] == json!(id)).expect("réponse")
    }
    /// `initialize` puis `initialized`, avec la racine annoncée par le serveur.
    fn initialiser(&mut self) -> Value {
        let racine = self.pret["racine"].clone();
        let id = self.requete("initialize", json!({"rootUri": racine, "capabilities": {}}));
        let r = self.reponse(id);
        self.notification("initialized", json!({}));
        r
    }
    fn ouvrir_document(&mut self, uri: &str, texte: &str) {
        self.notification(
            "textDocument/didOpen",
            json!({"textDocument": {"uri": uri, "languageId": "x", "version": 1, "text": texte}}),
        );
    }
    fn fermer(mut self) {
        let _ = self.ws.close(None);
        let _ = self.ws.flush();
    }
}

/// Premier message texte qui satisfait `ok` ; `None` à l'expiration ou si la connexion se ferme.
fn lire(ws: &mut Ws, secondes: u64, ok: impl Fn(&Value) -> bool) -> Option<Value> {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        match ws.read() {
            Ok(Message::Text(t)) => {
                let v: Value = serde_json::from_str(t.as_str()).unwrap();
                if ok(&v) {
                    return Some(v);
                }
            }
            Ok(Message::Close(_)) => return None,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => return None,
        }
    }
    None
}

fn attendre(mut condition: impl FnMut() -> bool, secondes: u64) -> bool {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

fn vivant(pid: i64) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(stat) => stat
            .rsplit_once(')')
            .is_some_and(|(_, r)| !r.trim_start().starts_with('Z')),
        Err(_) => false,
    }
}

fn uri(s: &Serveur, rel: &str) -> String {
    format!("file://{}/{rel}", s.projet.display())
}

#[test]
fn REQ223_AC1_un_processus_dans_la_racine_initialize_didopen_et_ligne_de_demarrage() {
    let s = lancer("ac1", &[]);
    let mut page = s.ouvrir("src/main.rs", "");
    let racine = format!("file://{}", s.projet.display());
    assert_eq!(
        page.pret,
        json!({"yaide": "pret", "racine": racine, "serveur": "rust-analyzer"})
    );
    page.initialiser();
    page.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() { /* onglet */ }");
    assert!(attendre(|| !s.recus("textDocument/didOpen").is_empty(), 10));
    let lancements = s.lancements();
    assert_eq!(lancements.len(), 1);
    assert_eq!(lancements[0]["programme"], "rust-analyzer");
    assert_eq!(lancements[0]["cwd"], json!(s.projet.display().to_string()));
    let init = s.recus("initialize");
    assert_eq!(init.len(), 1);
    assert_eq!(init[0]["rootUri"], json!(racine));
    let ouverts = s.recus("textDocument/didOpen");
    assert_eq!(ouverts[0]["uri"], json!(uri(&s, "src/main.rs")));
    assert_eq!(ouverts[0]["text"], "fn main() { /* onglet */ }");
    assert!(s.a_journal("Information", "rust-analyzer démarré (projet)."));
}

#[test]
fn REQ223_AC2_deux_pages_un_processus_reponses_separees_diagnostics_aux_deux() {
    let s = lancer("ac2", &[]);
    let mut a = s.ouvrir("src/main.rs", "");
    a.initialiser();
    a.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let mut a2 = s.ouvrir("src/lib.rs", "");
    a2.initialiser();
    a2.ouvrir_document(&uri(&s, "src/lib.rs"), "pub fn f() {}");
    let mut b = s.ouvrir("src/main.rs", "");
    b.initialiser();
    b.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    // Une requête par page : chacune reçoit sa propre réponse (mêmes ids d'origine).
    let ia = a.requete("textDocument/hover", json!({"page": "a"}));
    let ib = b.requete("textDocument/hover", json!({"page": "b"}));
    assert_eq!(a.reponse(ia)["result"]["params"]["page"], "a");
    assert_eq!(b.reponse(ib)["result"]["params"]["page"], "b");
    // Un document ouvert après coup : les diagnostics du serveur arrivent aux deux pages.
    let diag = uri(&s, "src/nouveau.rs");
    a.ouvrir_document(&diag, "");
    for page in [&mut a, &mut b] {
        let m = lire(&mut page.ws, 10, |m| {
            m["method"] == "textDocument/publishDiagnostics" && m["params"]["uri"] == json!(diag)
        });
        assert!(m.is_some(), "diagnostics manquants");
    }
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    let ouverts: Vec<Value> = s
        .recus("textDocument/didOpen")
        .iter()
        .map(|e| e["uri"].clone())
        .collect();
    assert!(ouverts.contains(&json!(uri(&s, "src/lib.rs"))));
}

#[test]
fn REQ223_AC3_worktree_second_processus_ts_et_js_un_seul_markdown_et_csv_aucun() {
    let s = lancer("ac3", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    let mut w = s.ouvrir("../essai/src/lib.rs", "");
    let essai = s.dir.join("essai");
    assert_eq!(
        w.pret["racine"],
        json!(format!("file://{}", essai.display()))
    );
    w.initialiser();
    let rs: Vec<Value> = s.lancements();
    assert_eq!(rs.len(), 2);
    assert_eq!(rs[1]["cwd"], json!(essai.display().to_string()));
    let racines: Vec<Value> = s
        .recus("initialize")
        .iter()
        .map(|e| e["rootUri"].clone())
        .collect();
    assert!(racines.contains(&json!(format!("file://{}", essai.display()))));
    let mut ts = s.ouvrir("a.ts", "");
    ts.initialiser();
    let mut js = s.ouvrir("b.js", "");
    assert_eq!(js.pret["serveur"], "typescript-language-server");
    js.initialiser();
    let progs: Vec<Value> = s
        .lancements()
        .iter()
        .map(|e| e["programme"].clone())
        .collect();
    assert_eq!(
        progs
            .iter()
            .filter(|p| *p == "typescript-language-server")
            .count(),
        1
    );
    assert_eq!(s.lancements().last().unwrap()["args"], json!(["--stdio"]));
    let avant = s.lancements().len();
    let origine = format!("https://127.0.0.1:{}", s.port);
    for f in ["notes.md", "data.csv"] {
        let r = essayer_ws(s.port, &s.cookie, &origine, &s.url_ws(f, "")).err();
        assert_eq!(r, Some(404), "{f}");
    }
    assert_eq!(s.lancements().len(), avant);
}

#[test]
fn REQ223_AC4_environnement_par_defaut_variables_et_ligne_du_journal() {
    let s = lancer("ac4", &[]);
    s.definir_environnements(
        r#"{"environnements":[{"nom":"dev","variables":{"YA_ENV":"dev"},"defaut":true}]}"#,
    );
    let mut p = s.ouvrir("src/main.rs", "dev");
    p.initialiser();
    assert_eq!(s.lancements()[0]["YA_ENV"], "dev");
    assert!(s.a_journal(
        "Information",
        "rust-analyzer démarré (projet, environnement dev)."
    ));
    // `dev` n'est plus par défaut : la page ne le demande plus ; autre racine, sans `YA_ENV`.
    s.definir_environnements(r#"{"environnements":[{"nom":"dev","variables":{"YA_ENV":"dev"}}]}"#);
    let mut w = s.ouvrir("../essai/src/lib.rs", "");
    w.initialiser();
    let l = s.lancements();
    assert_eq!(l.len(), 2);
    assert_eq!(l[1]["YA_ENV"], Value::Null);
    assert_eq!(l[0]["YA_ENV"], "dev");
    assert!(s.a_journal("Information", "rust-analyzer démarré (essai)."));
}

#[test]
fn REQ223_AC5_arret_apres_inactivite_et_reprise_avant_le_delai() {
    let s = lancer("ac5", &[("YAIDE_LSP_INACTIVITE", "1")]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    p.ouvrir_document(&uri(&s, "src/main.rs"), "");
    p.fermer();
    assert!(attendre(
        || !s.recus("textDocument/didClose").is_empty(),
        10
    ));
    // Rouvert avant la fin du délai : même processus, un seul `initialize`.
    let mut q = s.ouvrir("src/lib.rs", "");
    q.initialiser();
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    assert!(s.recus("shutdown").is_empty(), "arrêté trop tôt");
    // Dernière page fermée : `shutdown` puis `exit` à la fin du délai.
    q.fermer();
    assert!(attendre(|| !s.recus("exit").is_empty(), 10));
    let methodes: Vec<Value> = s
        .evenements()
        .iter()
        .filter(|e| e["evt"] == "recu" && (e["method"] == "shutdown" || e["method"] == "exit"))
        .map(|e| e["method"].clone())
        .collect();
    assert_eq!(methodes, vec![json!("shutdown"), json!("exit")]);
    assert!(attendre(
        || s.a_journal(
            "Information",
            "rust-analyzer arrêté après inactivité (projet)."
        ),
        10
    ));
    // Un fichier ouvert ensuite relance un processus.
    let mut r = s.ouvrir("src/main.rs", "");
    r.initialiser();
    assert_eq!(s.lancements().len(), 2);
}

#[test]
fn REQ223_AC6_processus_qui_quitte_erreur_au_journal_et_relance_a_la_connexion_suivante() {
    let s = lancer("ac6", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    p.notification("yaide/quitter", json!({}));
    assert!(attendre(
        || s.a_journal(
            "Erreur",
            "rust-analyzer s'est arrêté avec le code 1 (projet)."
        ),
        10
    ));
    // La page voit la connexion se fermer.
    assert!(lire(&mut p.ws, 10, |_| true).is_none());
    assert_eq!(s.lancements().len(), 1);
    let mut q = s.ouvrir("src/lib.rs", "");
    q.initialiser();
    assert_eq!(s.lancements().len(), 2);
    assert!(vivant(s.lancements()[1]["pid"].as_i64().unwrap()));
}

#[test]
fn REQ223_AC7_arret_de_yaide_aucun_processus_ne_reste() {
    let s = lancer("ac7", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    let mut t = s.ouvrir("a.ts", "");
    t.initialiser();
    let pids: Vec<i64> = s
        .lancements()
        .iter()
        .map(|e| e["pid"].as_i64().unwrap())
        .collect();
    assert_eq!(pids.len(), 2);
    assert!(pids.iter().all(|p| vivant(*p)));
    assert_eq!(curl(s.port, "POST", "/api/arret", &s.cookie), 204);
    assert!(attendre(|| pids.iter().all(|p| !vivant(*p)), 15));
}

#[test]
fn REQ223_AC8_refus_sans_session_origine_etrangere_et_racine_hors_du_projet() {
    let s = lancer("ac8", &[]);
    let origine = format!("https://127.0.0.1:{}", s.port);
    let url = s.url_ws("src/main.rs", "");
    assert_eq!(essayer_ws(s.port, "", &origine, &url).err(), Some(401));
    assert_eq!(
        essayer_ws(s.port, &s.cookie, "https://exemple.org", &url).err(),
        Some(403)
    );
    let hors = s.url_ws("../dehors/a.rs", "");
    assert_eq!(
        essayer_ws(s.port, &s.cookie, &origine, &hors).err(),
        Some(403)
    );
    assert!(s.lancements().is_empty());
}

#[test]
fn REQ231_AC2_apply_edit_a_la_page_qui_a_lance_la_commande_sa_reponse_revient_au_processus() {
    let s = lancer("ac231", &[]);
    let mut a = s.ouvrir("src/main.rs", "");
    a.initialiser();
    a.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let mut b = s.ouvrir("src/main.rs", "");
    b.initialiser();
    b.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let edition = json!({"changes": {uri(&s, "src/main.rs"): [
        {"range": {"start": {"line": 0, "character": 3}, "end": {"line": 0, "character": 7}}, "newText": "principal"}
    ]}});
    let id = b.requete(
        "workspace/executeCommand",
        json!({"command": "x", "arguments": [edition]}),
    );
    // Seule la seconde page, qui a lancé la commande, reçoit la requête du serveur.
    let recu =
        lire(&mut b.ws, 10, |m| m["method"] == "workspace/applyEdit").expect("applyEdit à b");
    assert_eq!(recu["params"]["edit"], edition);
    assert!(lire(&mut a.ws, 1, |m| m["method"] == "workspace/applyEdit").is_none());
    b.envoyer(json!({"jsonrpc": "2.0", "id": recu["id"], "result": {"applied": true}}));
    assert!(attendre(
        || s.evenements()
            .iter()
            .any(|e| e["evt"] == "reponse" && e["result"] == json!({"applied": true})),
        10
    ));
    b.reponse(id);
}
