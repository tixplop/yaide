//! Aides des tests de serveur de langage : instance de Yaide avec faux serveurs, pages WebSocket.
use super::mcp::{curl, Client};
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

pub fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

pub fn appel_http(port: u16, methode: &str, chemin: &str, cookie: &str) -> u16 {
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

pub fn cookie_de(port: u16) -> String {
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
/// en tête du `PATH`.
pub fn lancer(nom: &str, env: &[(&str, &str)]) -> Serveur {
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
    let port = super::mcp::port_yaide();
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
        if appel_http(port, "GET", "/api/info", "") == 200 {
            s.cookie = cookie_de(port);
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

#[derive(Debug)]
pub struct Tout;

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

pub type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;

/// Ouvre la WebSocket `url` ; `Err(code)` si le serveur refuse.
pub fn essayer_ws(port: u16, cookie: &str, origine: &str, url: &str) -> Result<Ws, u16> {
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
        Client::ouvrir(port, &[]).0
    }
}
