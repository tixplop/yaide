//! Aides des tests de serveur de langage : instance de Yaide avec faux serveurs, pages WebSocket.
pub use super::http::cookie_de;
use super::mcp::{curl, Client};
use rustls::pki_types::ServerName;
use rustls::{ClientConnection, StreamOwned};
use serde_json::{json, Value};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

pub const EXE: &str = env!("CARGO_BIN_EXE_yaide");

pub struct Serveur {
    pub child: Child,
    pub port: u16,
    pub cookie: String,
    pub dir: PathBuf,
    pub projet: PathBuf,
}

impl Serveur {
    /// Événements notés par les faux serveurs de langage.
    pub fn evenements(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dir.join("temoin"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }
    pub fn lancements(&self) -> Vec<Value> {
        self.evenements()
            .into_iter()
            .filter(|e| e["evt"] == "lancement")
            .collect()
    }
    /// Messages reçus par les faux serveurs, de la méthode `methode`.
    pub fn recus(&self, methode: &str) -> Vec<Value> {
        self.evenements()
            .into_iter()
            .filter(|e| e["evt"] == "recu" && e["method"] == methode)
            .collect()
    }
    pub fn journal(&self) -> Vec<(String, String)> {
        let rep = super::http::requete(
            &format!("https://127.0.0.1:{}/api/journal", self.port),
            "GET",
            &[&format!("Cookie: {}", self.cookie)],
            b"",
            Duration::from_secs(10),
        );
        let v: Value = serde_json::from_slice(&rep.corps).unwrap();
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
    pub fn a_journal(&self, severite: &str, message: &str) -> bool {
        self.journal()
            .iter()
            .any(|(s, m)| s == severite && m == message)
    }
    pub fn definir_environnements(&self, json: &str) {
        let dossier = self.dir.join("cfg/yaide");
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join("environnements.json"), json).unwrap();
    }
    pub fn url_ws(&self, chemin: &str, environnement: &str) -> String {
        format!(
            "/api/lsp/ws?chemin={chemin}&environnement={environnement}",
            chemin = chemin.replace('/', "%2F")
        )
    }
    pub fn ouvrir(&self, chemin: &str, environnement: &str) -> Page {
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

pub fn appel_http(port: u16, methode: &str, chemin: &str, cookie: &str) -> u16 {
    super::http::requete_locale(
        port,
        methode,
        chemin,
        cookie,
        &format!("https://127.0.0.1:{port}"),
        b"",
        Duration::from_secs(10),
    )
    .code
}

pub fn node() -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|d| d.join("node"))
        .find(|c| c.is_file())
        .expect("node introuvable")
}

pub fn faux_programme(dir: &Path, nom: &str) {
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

pub fn git(dossier: &Path, home: &Path, args: &[&str]) {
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
/// en tête du `PATH`, et l'accord de confiance du projet (REQ-290).
pub fn lancer(nom: &str, env: &[(&str, &str)]) -> Serveur {
    let s = lancer_sans_accord(nom, env);
    super::donner_confiance(&s.dir.join("cfg"), &s.projet);
    s
}

/// Comme `lancer`, sans l'accord de confiance.
pub fn lancer_sans_accord(nom: &str, env: &[(&str, &str)]) -> Serveur {
    let d = std::env::temp_dir().join(format!("lsp-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    let cfg = d.join("cfg");
    super::definir_mot_de_passe(&cfg);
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
    let (child, port) = demarrer(&d, &projet, env);
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet: projet.canonicalize().unwrap(),
        dir: d,
    };
    s.attendre_pret();
    s
}

/// Lance Yaide sur `projet`, avec la configuration de `d` ; rend le processus et son port.
fn demarrer(d: &Path, projet: &Path, env: &[(&str, &str)]) -> (Child, u16) {
    let port = super::mcp::port_yaide();
    let child = Command::new(EXE)
        .arg(projet)
        .args(["--port", &port.to_string()])
        .current_dir("/")
        .env("XDG_CONFIG_HOME", d.join("cfg"))
        .env("HOME", d)
        .env("GIT_CEILING_DIRECTORIES", d)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("PATH", format!("{}:/usr/bin:/bin", d.join("bin").display()))
        .env("FAUX_LSP_TEMOIN", d.join("temoin"))
        .envs(env.iter().copied())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    (child, port)
}

impl Serveur {
    fn attendre_pret(&mut self) {
        for _ in 0..1000 {
            if appel_http(self.port, "GET", "/api/info", "") == 200 {
                self.cookie = cookie_de(self.port);
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("le serveur ne répond pas");
    }
    /// Arrête Yaide et le relance sur le même projet et la même configuration.
    pub fn relancer(&mut self, env: &[(&str, &str)]) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        (self.child, self.port) = demarrer(&self.dir, &self.projet, env);
        self.attendre_pret();
    }
    /// Une seconde instance de Yaide, sur le dossier `projet`, avec la même configuration.
    pub fn sur_projet(&self, projet: &Path) -> Serveur {
        let (child, port) = demarrer(&self.dir, projet, &[]);
        let mut s = Serveur {
            child,
            port,
            cookie: String::new(),
            projet: projet.canonicalize().unwrap(),
            dir: self.dir.clone(),
        };
        s.attendre_pret();
        s
    }
}

/// Remplace les faux serveurs par des scripts qui notent chaque appel, même celui de la version.
pub fn espions(s: &Serveur) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let lance = s.dir.join("lance");
    for nom in ["rust-analyzer", "typescript-language-server"] {
        let f = s.dir.join("bin").join(nom);
        std::fs::write(
            &f,
            format!("#!/bin/sh\necho \"{nom} $*\" >> {}\n", lance.display()),
        )
        .unwrap();
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    lance
}

pub type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;

/// Ouvre la WebSocket `url` ; `Err(code)` si le serveur refuse.
pub fn essayer_ws(port: u16, cookie: &str, origine: &str, url: &str) -> Result<Ws, u16> {
    let config = super::http::config_tls();
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let tls = ClientConnection::new(config, ServerName::try_from("127.0.0.1").unwrap()).unwrap();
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
pub struct Page {
    pub ws: Ws,
    pub pret: Value,
    pub suivant_id: u64,
}

impl Page {
    pub fn ouvrir(s: &Serveur, url: &str) -> Page {
        let origine = format!("https://127.0.0.1:{}", s.port);
        let mut ws = essayer_ws(s.port, &s.cookie, &origine, url).unwrap();
        let pret = lire(&mut ws, 10, |_| true).expect("message `pret`");
        Page {
            ws,
            pret,
            suivant_id: 0,
        }
    }
    pub fn envoyer(&mut self, v: Value) {
        self.ws.send(Message::Text(v.to_string().into())).unwrap();
    }
    pub fn requete(&mut self, methode: &str, params: Value) -> u64 {
        self.suivant_id += 1;
        let id = self.suivant_id;
        self.envoyer(json!({"jsonrpc": "2.0", "id": id, "method": methode, "params": params}));
        id
    }
    pub fn notification(&mut self, methode: &str, params: Value) {
        self.envoyer(json!({"jsonrpc": "2.0", "method": methode, "params": params}));
    }
    /// Réponse à la requête `id`.
    pub fn reponse(&mut self, id: u64) -> Value {
        lire(&mut self.ws, 10, |m| m["id"] == json!(id)).expect("réponse")
    }
    /// `initialize` puis `initialized`, avec la racine annoncée par le serveur.
    pub fn initialiser(&mut self) -> Value {
        let racine = self.pret["racine"].clone();
        let id = self.requete("initialize", json!({"rootUri": racine, "capabilities": {}}));
        let r = self.reponse(id);
        self.notification("initialized", json!({}));
        r
    }
    pub fn ouvrir_document(&mut self, uri: &str, texte: &str) {
        self.notification(
            "textDocument/didOpen",
            json!({"textDocument": {"uri": uri, "languageId": "x", "version": 1, "text": texte}}),
        );
    }
    pub fn fermer(mut self) {
        let _ = self.ws.close(None);
        let _ = self.ws.flush();
    }
}

/// Premier message texte qui satisfait `ok` ; `None` à l'expiration ou si la connexion se ferme.
pub fn lire(ws: &mut Ws, secondes: u64, ok: impl Fn(&Value) -> bool) -> Option<Value> {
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

pub fn attendre(mut condition: impl FnMut() -> bool, secondes: u64) -> bool {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

pub fn vivant(pid: i64) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(stat) => stat
            .rsplit_once(')')
            .is_some_and(|(_, r)| !r.trim_start().starts_with('Z')),
        Err(_) => false,
    }
}

pub fn uri(s: &Serveur, rel: &str) -> String {
    format!("file://{}/{rel}", s.projet.display())
}

impl Serveur {
    /// Un client du serveur MCP de cette instance, dont le port vient de `/api/serveur-mcp`.
    pub fn client_mcp(&self) -> Client {
        let a = [
            "-X".to_string(),
            "GET".to_string(),
            format!("https://127.0.0.1:{}/api/serveur-mcp", self.port),
            "-H".to_string(),
            format!("Cookie: {}", self.cookie),
        ];
        let (_, _, corps) = curl(&a, b"");
        let v: Value = serde_json::from_str(&corps).expect("adresse du serveur MCP");
        let port = v["adresse"]
            .as_str()
            .and_then(|a| a.trim_end_matches("/mcp").rsplit(':').next())
            .and_then(|p| p.parse().ok())
            .expect("port MCP");
        let fichier = v["fichier_jeton"].as_str().expect("fichier du jeton");
        let jeton = std::fs::read_to_string(fichier).expect("jeton lisible");
        Client::ouvrir(port, jeton.trim(), &[]).0
    }
}
