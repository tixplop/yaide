#![allow(non_snake_case)]
//! Installation automatique des serveurs de langage (REQ-224) : faux serveur de téléchargement local.
use crate::commun::http::cookie_de;
use rustls::pki_types::ServerName;
use rustls::{ClientConnection, StreamOwned};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

use crate::commun::port_libre;
fn curl(port: u16, methode: &str, chemin: &str, cookie: &str) -> u16 {
    crate::commun::http::requete_locale(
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
fn node() -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|d| d.join("node"))
        .find(|c| c.is_file())
        .expect("node introuvable")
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
type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;
fn essayer_ws(port: u16, cookie: &str, origine: &str, url: &str) -> Result<Ws, u16> {
    let config = crate::commun::http::config_tls();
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

/// Un programme à installer, tel que la table de test le décrit.
struct Archive {
    nom: &'static str,
    fichier: &'static str,
    octets: Vec<u8>,
    executable: &'static str,
    requis: Option<&'static str>,
}

fn somme(octets: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, octets)
        .as_ref()
        .iter()
        .map(|o| format!("{o:02x}"))
        .collect()
}

/// Le faux serveur de langage : un script qui charge `tests/faux-lsp.mjs`, suivi de texte
/// pseudo-aléatoire (archive assez grosse pour un téléchargement en plusieurs morceaux).
fn script() -> Vec<u8> {
    let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-lsp.mjs");
    let mut s = format!("#!{}\nimport('{}');\n// ", node().display(), faux.display());
    let mut x: u32 = 12345;
    for _ in 0..120_000 {
        x = x.wrapping_mul(1664525).wrapping_add(1013904223);
        s.push(char::from(b'a' + (x >> 24) as u8 % 26));
    }
    s.push('\n');
    s.into_bytes()
}

fn gz(contenu: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(contenu).unwrap();
    e.finish().unwrap()
}

fn archive_gz() -> Archive {
    Archive {
        nom: "rust-analyzer",
        fichier: "rust-analyzer-x86_64-unknown-linux-musl.gz",
        octets: gz(&script()),
        executable: "rust-analyzer",
        requis: None,
    }
}

fn archive_zip() -> Archive {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    z.start_file(
        "clangd_23.1.0/bin/clangd",
        zip::write::SimpleFileOptions::default().unix_permissions(0o755),
    )
    .unwrap();
    z.write_all(&script()).unwrap();
    Archive {
        nom: "clangd",
        fichier: "clangd-linux-23.1.0.zip",
        octets: z.finish().unwrap().into_inner(),
        executable: "clangd_23.1.0/bin/clangd",
        requis: None,
    }
}

fn tar_gz(fichiers: &[(&str, &[u8])]) -> Vec<u8> {
    let mut t = tar::Builder::new(flate2::write::GzEncoder::new(
        Vec::new(),
        flate2::Compression::default(),
    ));
    for (nom, contenu) in fichiers {
        let mut h = tar::Header::new_gnu();
        h.set_size(contenu.len() as u64);
        h.set_mode(0o755);
        t.append_data(&mut h, nom, *contenu).unwrap();
    }
    t.into_inner().unwrap().finish().unwrap()
}

fn archive_tar_gz() -> Archive {
    Archive {
        nom: "jdtls",
        fichier: "jdt-language-server-1.63.0.tar.gz",
        octets: tar_gz(&[
            ("bin/jdtls", &script()),
            ("plugins/org.eclipse.equinox.launcher_1.0.jar", b"jar"),
        ]),
        executable: "bin/jdtls",
        requis: Some("Java"),
    }
}

const FAUX: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/faux-lsp.mjs");

/// Faux `java` : `-version` dit la version `majeure`, sinon c'est le faux serveur de langage ;
/// sous Java 25 (jdtls l'exige), il quitte avec le code 13 comme jdtls.
fn faux_java(majeure: u32) -> Vec<u8> {
    format!(
        "#!{}\nif (process.argv[2] === '-version') {{ process.stderr.write('openjdk version \"{majeure}\" 2026-01-01\\n'); process.exit(0); }}\nif ({majeure} < 25) process.exit(13);\nimport('{FAUX}');\n",
        node().display()
    )
    .into_bytes()
}

/// Faux `npm` : note ses arguments et son `PATH`, écrit le faux serveur de chaque paquet dans `--prefix`.
fn faux_npm() -> Vec<u8> {
    format!(
        r#"#!/bin/sh
echo "$@" >> "$FAUX_LSP_TEMOIN.npm"
echo "$PATH" >> "$FAUX_LSP_TEMOIN.path"
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) P="$2"; shift;;
    typescript-language-server@*) N="$N typescript-language-server";;
    pyright@*) N="$N pyright-langserver";;
  esac
  shift
done
mkdir -p "$P/node_modules/.bin"
for n in $N; do
  printf '%s\n' '#!{}' "import('{FAUX}');" > "$P/node_modules/.bin/$n"
  chmod 755 "$P/node_modules/.bin/$n"
done
"#,
        node().display()
    )
    .into_bytes()
}

/// Faux `go` : note ses arguments, écrit le faux `gopls` dans `GOBIN`.
fn faux_go() -> Vec<u8> {
    format!(
        r#"#!/bin/sh
echo "$@" >> "$FAUX_LSP_TEMOIN.go"
printf '%s\n' '#!{}' "import('{FAUX}');" > "$GOBIN/gopls"
chmod 755 "$GOBIN/gopls"
"#,
        node().display()
    )
    .into_bytes()
}

fn archive_node() -> Archive {
    Archive {
        nom: "Node.js",
        fichier: "node-v22-linux-x64.tar.gz",
        octets: tar_gz(&[
            ("node-v22/bin/node", b"#!/bin/sh\n"),
            ("node-v22/bin/npm", &faux_npm()),
        ]),
        executable: "node-v22/bin/node",
        requis: None,
    }
}

fn archive_java() -> Archive {
    Archive {
        nom: "Java",
        fichier: "jre-25-linux.tar.gz",
        octets: tar_gz(&[("jdk-25/bin/java", &faux_java(25))]),
        executable: "jdk-25/bin/java",
        requis: None,
    }
}

fn archive_go() -> Archive {
    Archive {
        nom: "Go",
        fichier: "go-test.linux-amd64.tar.gz",
        octets: tar_gz(&[("go/bin/go", &faux_go())]),
        executable: "go/bin/go",
        requis: None,
    }
}

/// Les serveurs installés par `npm` et `go install` : sans adresse, avec leur programme requis.
fn serveurs_construits() -> Vec<Value> {
    vec![
        json!({"nom": "typescript-language-server", "executable": "node_modules/.bin/typescript-language-server",
               "requis": "Node.js", "npm": ["typescript-language-server@1.0.0", "typescript@2.0.0"]}),
        json!({"nom": "pyright", "executable": "node_modules/.bin/pyright-langserver",
               "requis": "Node.js", "npm": ["pyright@3.0.0"]}),
        json!({"nom": "gopls", "executable": "gopls", "requis": "Go", "go": "golang.org/x/tools/gopls@v9.9.9"}),
    ]
}

fn ecrire_exe(chemin: &Path, contenu: &[u8]) {
    std::fs::write(chemin, contenu).unwrap();
    std::fs::set_permissions(chemin, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// Faux serveur de téléchargement : sert les archives par leur nom de fichier, en dix morceaux
/// séparés de `pause`, et compte les requêtes.
struct Telechargement {
    requetes: Arc<AtomicUsize>,
}

fn servir(port: u16, archives: &[&Archive], pause: Duration) -> Telechargement {
    let requetes = Arc::new(AtomicUsize::new(0));
    let fichiers: Vec<(String, Vec<u8>)> = archives
        .iter()
        .map(|a| (format!("/{}", a.fichier), a.octets.clone()))
        .collect();
    let ecoute = TcpListener::bind(("127.0.0.1", port)).unwrap();
    let compte = requetes.clone();
    std::thread::spawn(move || {
        for flux in ecoute.incoming() {
            let Ok(mut flux) = flux else { continue };
            let (compte, fichiers) = (compte.clone(), fichiers.clone());
            std::thread::spawn(move || {
                let mut tampon = vec![0u8; 4096];
                let n = flux.read(&mut tampon).unwrap_or(0);
                let demande = String::from_utf8_lossy(&tampon[..n]).into_owned();
                let chemin = demande.split_whitespace().nth(1).unwrap_or("").to_string();
                compte.fetch_add(1, Ordering::SeqCst);
                let Some((_, corps)) = fichiers.iter().find(|(c, _)| *c == chemin) else {
                    let _ = flux.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    return;
                };
                let _ = flux.write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        corps.len()
                    )
                    .as_bytes(),
                );
                for morceau in corps.chunks(corps.len() / 10 + 1) {
                    if flux.write_all(morceau).is_err() {
                        return;
                    }
                    let _ = flux.flush();
                    std::thread::sleep(pause);
                }
            });
        }
    });
    Telechargement { requetes }
}

impl Telechargement {
    fn requetes(&self) -> usize {
        self.requetes.load(Ordering::SeqCst)
    }
}

struct Serveur {
    child: Child,
    port: u16,
    cookie: String,
    dir: PathBuf,
    projet: PathBuf,
}

impl Serveur {
    fn lsp(&self) -> PathBuf {
        self.dir.join("cfg/yaide/lsp")
    }
    fn lancements(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dir.join("temoin"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap())
            .filter(|e| e["evt"] == "lancement")
            .collect()
    }
    fn journal(&self) -> Vec<(String, String)> {
        let rep = crate::commun::http::requete(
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
    fn lignes(&self, severite: &str, message: &str) -> usize {
        self.journal()
            .iter()
            .filter(|(s, m)| s == severite && m == message)
            .count()
    }
    /// Tous les fichiers du projet, `.git` exclu.
    fn fichiers_du_projet(&self) -> Vec<PathBuf> {
        crate::commun::fichiers_du_projet(&self.projet)
    }
    /// Ouvre la WebSocket du fichier `chemin` du projet.
    fn ouvrir(&self, chemin: &str) -> Ws {
        let origine = format!("https://127.0.0.1:{}", self.port);
        let url = format!("/api/lsp/ws?chemin={}", chemin.replace('/', "%2F"));
        essayer_ws(self.port, &self.cookie, &origine, &url).unwrap()
    }
    /// Arrête Yaide et le relance sur le même dossier de configuration.
    fn relancer(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.port = port_libre();
        self.child = demarrer(&self.dir, &self.projet, self.port);
        self.attendre_pret();
    }
    fn attendre_pret(&mut self) {
        for _ in 0..1000 {
            if curl(self.port, "GET", "/api/info", "") == 200 {
                self.cookie = cookie_de(self.port);
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("le serveur ne répond pas");
    }
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        for e in self.lancements() {
            let _ = Command::new("kill")
                .args(["-9", &e["pid"].to_string()])
                .output();
        }
    }
}

fn demarrer(d: &Path, projet: &Path, port: u16) -> Child {
    // Le `PATH` ne contient que `git` : aucun serveur de langage de la machine n'y est.
    let sain = d.join("sain");
    if !sain.exists() {
        std::fs::create_dir_all(&sain).unwrap();
        // `mkdir` et `chmod` : les faux `npm` et `go` en ont besoin.
        for outil in ["git", "mkdir", "chmod"] {
            let chemin = std::env::split_paths(&std::env::var_os("PATH").unwrap())
                .map(|p| p.join(outil))
                .find(|p| p.is_file())
                .unwrap();
            std::os::unix::fs::symlink(chemin, sain.join(outil)).unwrap();
        }
    }
    Command::new(EXE)
        .arg(projet)
        .args(["--port", &port.to_string()])
        .current_dir("/")
        .env("XDG_CONFIG_HOME", d.join("cfg"))
        .env("HOME", d)
        .env("GIT_CEILING_DIRECTORIES", d)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "PATH",
            format!("{}:{}", d.join("bin").display(), sain.display()),
        )
        .env("FAUX_LSP_TEMOIN", d.join("temoin"))
        .env("YAIDE_LSP_TABLE", d.join("table.json"))
        .env(
            "YAIDE_URL_LSP",
            std::fs::read_to_string(d.join("base")).unwrap(),
        )
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

/// Lance Yaide sur un dépôt avec `src/main.rs`, `src/lib.rs`, `a.c` et `A.java`. L'adresse de
/// téléchargement est le port `telechargement` ; la table de test (sommes de `archives`, ou
/// `somme_fausse`) remplace toute la table de Yaide. `dans_le_path` : programmes fournis dans le `PATH`.
fn lancer(nom: &str, telechargement: u16, archives: &[&Archive], somme_fausse: bool) -> Serveur {
    lancer_avec(nom, telechargement, archives, &[], somme_fausse)
}

/// Comme `lancer`, avec `supplement` : entrées de la table sans archive. Le dossier `bin/` du test
/// est en tête du `PATH` de Yaide, vide au départ.
fn lancer_avec(
    nom: &str,
    telechargement: u16,
    archives: &[&Archive],
    supplement: &[Value],
    somme_fausse: bool,
) -> Serveur {
    let s = lancer_sans_accord(nom, telechargement, archives, supplement, somme_fausse);
    crate::commun::donner_confiance(&s.dir.join("cfg"), &s.projet);
    s
}

/// Comme `lancer_avec`, sans l'accord de confiance du projet (REQ-290).
fn lancer_sans_accord(
    nom: &str,
    telechargement: u16,
    archives: &[&Archive],
    supplement: &[Value],
    somme_fausse: bool,
) -> Serveur {
    let d = std::env::temp_dir().join(format!("lspinst-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    crate::commun::definir_mot_de_passe(&d.join("cfg"));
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
        ("a.c", "int main() { return 0; }\n"),
        ("A.java", "class A {}\n"),
        ("a.ts", "export {};\n"),
        ("x.py", "x = 1\n"),
        ("m.go", "package main\n"),
    ] {
        std::fs::write(projet.join(f), c).unwrap();
    }
    git(&projet, &d, &["init", "-q"]);
    git(&projet, &d, &["add", "."]);
    git(&projet, &d, &["commit", "-q", "-m", "premier"]);
    std::fs::create_dir_all(d.join("bin")).unwrap();
    let mut table: Vec<Value> = archives
        .iter()
        .map(|a| {
            json!({
                "nom": a.nom,
                "url": format!("https://exemple.invalid/{}", a.fichier),
                "somme": if somme_fausse { "0".repeat(64) } else { somme(&a.octets) },
                "executable": a.executable,
                "requis": a.requis,
            })
        })
        .collect();
    table.extend(supplement.iter().cloned());
    std::fs::write(d.join("table.json"), Value::Array(table).to_string()).unwrap();
    std::fs::write(d.join("base"), format!("http://127.0.0.1:{telechargement}")).unwrap();
    let port = port_libre();
    let mut s = Serveur {
        child: demarrer(&d, &projet, port),
        port,
        cookie: String::new(),
        projet: projet.canonicalize().unwrap(),
        dir: d,
    };
    s.attendre_pret();
    s
}

/// Messages reçus jusqu'à `pret` ou `echec` (inclus) ; fin sans l'un des deux : panique.
fn jusqu_au_bout(ws: &mut Ws) -> Vec<Value> {
    let fin = Instant::now() + Duration::from_secs(30);
    let mut vus = Vec::new();
    while Instant::now() < fin {
        match ws.read() {
            Ok(Message::Text(t)) => {
                let v: Value = serde_json::from_str(t.as_str()).unwrap();
                let fini =
                    ["pret", "echec", "confiance"].contains(&v["yaide"].as_str().unwrap_or(""));
                vus.push(v);
                if fini {
                    return vus;
                }
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(e) => panic!("WebSocket fermée : {e} ; reçu {vus:?}"),
        }
    }
    panic!("ni `pret` ni `echec` ; reçu {vus:?}");
}

fn dernier(messages: &[Value]) -> &Value {
    messages.last().unwrap()
}

fn est_executable(p: &Path) -> bool {
    std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[test]
fn REQ224_AC1_gz_zip_et_tar_gz_installes_executables_lances_et_pas_retelecharges() {
    let (ra, cl, jd, ja) = (
        archive_gz(),
        archive_zip(),
        archive_tar_gz(),
        archive_java(),
    );
    let port = port_libre();
    let faux = servir(port, &[&ra, &cl, &jd, &ja], Duration::ZERO);
    let mut s = lancer("ac1", port, &[&ra, &cl, &jd, &ja], false);
    // jdtls est lancé par `java -jar` : le programme lancé est `java`, installé avant lui.
    for (fichier, serveur, exe, lance) in [
        (
            "src/main.rs",
            "rust-analyzer",
            "rust-analyzer/rust-analyzer",
            "rust-analyzer",
        ),
        ("a.c", "clangd", "clangd/clangd_23.1.0/bin/clangd", "clangd"),
        ("A.java", "jdtls", "jdtls/bin/jdtls", "java"),
    ] {
        let mut ws = s.ouvrir(fichier);
        let recus = jusqu_au_bout(&mut ws);
        assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
        assert_eq!(dernier(&recus)["serveur"], serveur);
        assert!(est_executable(&s.lsp().join(exe)), "{exe} ; reçu {recus:?}");
        assert!(
            attendre(
                || s.lancements().iter().any(|e| e["programme"] == lance),
                10
            ),
            "{serveur} lancé"
        );
    }
    assert_eq!(faux.requetes(), 4);
    s.relancer();
    for fichier in ["src/lib.rs", "a.c", "A.java"] {
        let mut ws = s.ouvrir(fichier);
        assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    }
    assert_eq!(faux.requetes(), 4, "aucun téléchargement après relance");
}

#[test]
fn REQ224_AC2_serveur_dans_le_path_sans_requete_et_deux_pages_une_seule_requete() {
    let ra = archive_gz();
    let port = port_libre();
    let faux = servir(port, &[&ra], Duration::from_millis(100));
    let mut s = lancer("ac2", port, &[&ra], false);
    // Un `rust-analyzer` du `PATH` : rien n'est téléchargé.
    let bin = s.dir.join("bin-ra");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("rust-analyzer"), script()).unwrap();
    std::fs::set_permissions(
        bin.join("rust-analyzer"),
        std::fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    let _ = s.child.kill();
    let _ = s.child.wait();
    s.port = port_libre();
    s.child = Command::new(EXE)
        .arg(&s.projet)
        .args(["--port", &s.port.to_string()])
        .current_dir("/")
        .env("XDG_CONFIG_HOME", s.dir.join("cfg"))
        .env("HOME", &s.dir)
        .env("GIT_CEILING_DIRECTORIES", &s.dir)
        .env(
            "PATH",
            format!("{}:{}", bin.display(), s.dir.join("sain").display()),
        )
        .env("FAUX_LSP_TEMOIN", s.dir.join("temoin"))
        .env("YAIDE_LSP_TABLE", s.dir.join("table.json"))
        .env("YAIDE_URL_LSP", format!("http://127.0.0.1:{port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    s.attendre_pret();
    let mut ws = s.ouvrir("src/main.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    assert_eq!(faux.requetes(), 0);
    assert!(!s.lsp().join("rust-analyzer").exists());
    drop(ws);

    // Absent du `PATH` : deux pages ensemble, une seule requête, les deux obtiennent le serveur.
    s.relancer();
    let mut a = s.ouvrir("src/main.rs");
    let mut b = s.ouvrir("src/lib.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut a))["yaide"], "pret");
    assert_eq!(dernier(&jusqu_au_bout(&mut b))["yaide"], "pret");
    assert_eq!(faux.requetes(), 1);
}

#[test]
fn REQ224_AC3_progression_croissante_puis_installe_et_lignes_du_journal_une_fois() {
    let ra = archive_gz();
    let port = port_libre();
    let _faux = servir(port, &[&ra], Duration::from_millis(80));
    let s = lancer("ac3", port, &[&ra], false);
    let mut a = s.ouvrir("src/main.rs");
    let mut b = s.ouvrir("src/lib.rs");
    for ws in [&mut a, &mut b] {
        let recus = jusqu_au_bout(ws);
        assert_eq!(dernier(&recus)["yaide"], "pret");
        let progression: Vec<u64> = recus
            .iter()
            .filter(|m| m["yaide"] == "installation")
            .inspect(|m| assert_eq!(m["programme"], "rust-analyzer"))
            .filter_map(|m| m["progression"].as_u64())
            .collect();
        assert!(progression.len() >= 2, "{recus:?}");
        assert!(
            progression.windows(2).all(|w| w[0] <= w[1]),
            "{progression:?}"
        );
        assert!(progression.last().unwrap() <= &100);
        let installe = recus.iter().position(|m| m["yaide"] == "installe").unwrap();
        assert_eq!(recus[installe]["programme"], "rust-analyzer");
        assert!(recus[..installe]
            .iter()
            .all(|m| m["yaide"] == "installation"));
    }
    assert_eq!(s.lignes("Information", "Installation de rust-analyzer…"), 1);
    assert_eq!(s.lignes("Information", "rust-analyzer est installé."), 1);
}

#[test]
fn REQ224_AC4_adresse_fermee_echec_puis_reussite_quand_elle_rouvre() {
    let ra = archive_gz();
    let port = port_libre();
    let s = lancer("ac4", port, &[&ra], false);
    let mut ws = s.ouvrir("src/main.rs");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(
        dernier(&recus),
        &json!({"yaide": "echec", "programme": "rust-analyzer", "raison": "serveur de téléchargement injoignable"})
    );
    assert_eq!(
        s.lignes(
            "Erreur",
            "Installation de rust-analyzer impossible : serveur de téléchargement injoignable."
        ),
        1
    );
    assert!(!s.lsp().join("rust-analyzer").exists());
    assert!(s.lancements().is_empty());
    let _faux = servir(port, &[&ra], Duration::ZERO);
    let mut ws = s.ouvrir("src/lib.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    assert!(est_executable(&s.lsp().join("rust-analyzer/rust-analyzer")));
}

#[test]
fn REQ224_AC5_somme_fausse_rien_installe_rien_lance() {
    let ra = archive_gz();
    let port = port_libre();
    let faux = servir(port, &[&ra], Duration::ZERO);
    let s = lancer("ac5", port, &[&ra], true);
    let mut ws = s.ouvrir("src/main.rs");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(
        dernier(&recus),
        &json!({"yaide": "echec", "programme": "rust-analyzer", "raison": "somme de contrôle incorrecte"})
    );
    assert_eq!(faux.requetes(), 1);
    assert_eq!(
        s.lignes(
            "Erreur",
            "Installation de rust-analyzer impossible : somme de contrôle incorrecte."
        ),
        1
    );
    let reste: Vec<_> = std::fs::read_dir(s.lsp())
        .map(|d| d.flatten().map(|e| e.file_name()).collect())
        .unwrap_or_default();
    assert!(reste.is_empty(), "dossier `lsp/` : {reste:?}");
    assert!(s.lancements().is_empty());
}

#[test]
fn REQ224_AC7_lsp_sous_le_dossier_de_configuration_et_projet_inchange() {
    let ra = archive_gz();
    let port = port_libre();
    let _faux = servir(port, &[&ra], Duration::ZERO);
    let s = lancer("ac7", port, &[&ra], false);
    let avant = s.fichiers_du_projet();
    let mut ws = s.ouvrir("src/main.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    assert!(est_executable(
        &s.dir.join("cfg/yaide/lsp/rust-analyzer/rust-analyzer")
    ));
    assert_eq!(s.fichiers_du_projet(), avant);
}

#[test]
fn REQ290_AC1_sans_accord_rien_n_est_telecharge_ni_installe_ni_lance() {
    let ra = archive_gz();
    let port = port_libre();
    let faux = servir(port, &[&ra], Duration::ZERO);
    let s = lancer_sans_accord("290ac1", port, &[&ra], &[], false);
    let mut ws = s.ouvrir("src/main.rs");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus), &json!({"yaide": "confiance"}));
    assert_eq!(recus.len(), 1, "{recus:?}");
    assert_eq!(faux.requetes(), 0);
    assert!(!s.lsp().exists() || std::fs::read_dir(s.lsp()).unwrap().next().is_none());
    assert!(s.lancements().is_empty());
}

/// Les noms des programmes des messages `installation` / `installe`, dans l'ordre, sans doublon voisin.
fn etapes(messages: &[Value]) -> Vec<String> {
    let mut v: Vec<String> = messages
        .iter()
        .filter(|m| m["yaide"] == "installation" || m["yaide"] == "installe")
        .map(|m| {
            format!(
                "{} {}",
                m["yaide"].as_str().unwrap(),
                m["programme"].as_str().unwrap()
            )
        })
        .collect();
    v.dedup();
    v
}

fn lire(s: &Serveur, suffixe: &str) -> Vec<String> {
    std::fs::read_to_string(s.dir.join(format!("temoin.{suffixe}")))
        .unwrap_or_default()
        .lines()
        .map(String::from)
        .collect()
}

#[test]
fn REQ224_AC6_sans_node_ni_go_leurs_archives_puis_npm_et_go_install_et_serveurs_lances() {
    let (nj, go) = (archive_node(), archive_go());
    let port = port_libre();
    let faux = servir(port, &[&nj, &go], Duration::ZERO);
    let s = lancer_avec("ac6ng", port, &[&nj, &go], &serveurs_construits(), false);
    let mut ws = s.ouvrir("a.ts");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert_eq!(dernier(&recus)["serveur"], "typescript-language-server");
    assert_eq!(
        etapes(&recus),
        [
            "installation Node.js",
            "installe Node.js",
            "installation typescript-language-server",
            "installe typescript-language-server"
        ]
    );
    for (sev, m) in [
        ("Information", "Installation de Node.js…"),
        ("Information", "Node.js est installé."),
        ("Information", "Installation de typescript-language-server…"),
        ("Information", "typescript-language-server est installé."),
    ] {
        assert_eq!(s.lignes(sev, m), 1, "{m}");
    }
    let npm = lire(&s, "npm");
    assert_eq!(npm.len(), 1);
    assert!(
        npm[0].starts_with("install --prefix ")
            && npm[0].ends_with(" typescript-language-server@1.0.0 typescript@2.0.0"),
        "{npm:?}"
    );
    let bin_node = s.lsp().join("Node.js/node-v22/bin");
    assert!(
        lire(&s, "path")[0].starts_with(&format!("{}:", bin_node.display())),
        "le bin de Node.js est dans le PATH de npm : {:?}",
        lire(&s, "path")
    );
    assert!(attendre(
        || s.lancements()
            .iter()
            .any(|e| e["programme"] == "typescript-language-server"),
        10
    ));

    // Go absent : son archive, puis `go install` avec GOBIN, puis gopls lancé.
    let mut ws = s.ouvrir("m.go");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert_eq!(
        etapes(&recus),
        [
            "installation Go",
            "installe Go",
            "installation gopls",
            "installe gopls"
        ]
    );
    assert_eq!(lire(&s, "go"), ["install golang.org/x/tools/gopls@v9.9.9"]);
    assert!(est_executable(&s.lsp().join("gopls/gopls")));
    assert!(attendre(
        || s.lancements().iter().any(|e| e["programme"] == "gopls"),
        10
    ));
    assert_eq!(
        faux.requetes(),
        2,
        "seulement les archives de Node.js et de Go"
    );
}

#[test]
fn REQ224_AC1_AC6_node_et_go_du_path_sans_requete_pyright_et_gopls_installes_une_seule_fois() {
    let (nj, go) = (archive_node(), archive_go());
    let port = port_libre();
    let faux = servir(port, &[&nj, &go], Duration::ZERO);
    let mut s = lancer_avec("ac6pg", port, &[&nj, &go], &serveurs_construits(), false);
    ecrire_exe(&s.dir.join("bin/node"), b"#!/bin/sh\n");
    ecrire_exe(&s.dir.join("bin/npm"), &faux_npm());
    ecrire_exe(&s.dir.join("bin/go"), &faux_go());
    s.relancer();
    for (fichier, serveur) in [("x.py", "pyright"), ("m.go", "gopls")] {
        let mut ws = s.ouvrir(fichier);
        let recus = jusqu_au_bout(&mut ws);
        assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
        assert_eq!(
            etapes(&recus),
            [
                format!("installation {serveur}"),
                format!("installe {serveur}")
            ]
        );
    }
    assert_eq!(faux.requetes(), 0, "Node.js et Go sont dans le PATH");
    assert!(est_executable(
        &s.lsp().join("pyright/node_modules/.bin/pyright-langserver")
    ));
    assert_eq!(lire(&s, "npm").len(), 1);
    assert_eq!(lire(&s, "go").len(), 1);
    s.relancer();
    for fichier in ["x.py", "m.go"] {
        let mut ws = s.ouvrir(fichier);
        let recus = jusqu_au_bout(&mut ws);
        assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
        assert!(etapes(&recus).is_empty(), "rien à refaire : {recus:?}");
    }
    assert_eq!(lire(&s, "npm").len(), 1, "pyright pas réinstallé");
    assert_eq!(lire(&s, "go").len(), 1, "gopls pas réinstallé");
    assert!(attendre(
        || s.lancements()
            .iter()
            .any(|e| e["programme"] == "pyright-langserver"),
        10
    ));
}

/// Ouvre `A.java` avec un faux `java` de version `majeure` dans le `PATH` ; rend le nombre de
/// requêtes de téléchargement, si Java est installé, et le programme et les arguments lancés.
fn scenario_java(nom: &str, majeure: u32) -> (usize, bool, Value) {
    let (jd, ja) = (archive_tar_gz(), archive_java());
    let port = port_libre();
    let faux = servir(port, &[&jd, &ja], Duration::ZERO);
    let mut s = lancer(nom, port, &[&jd, &ja], false);
    ecrire_exe(&s.dir.join("bin/java"), &faux_java(majeure));
    s.relancer();
    let mut ws = s.ouvrir("A.java");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert!(attendre(|| !s.lancements().is_empty(), 10));
    let lancement = s.lancements().remove(0);
    (faux.requetes(), s.lsp().join("Java").exists(), lancement)
}

#[test]
fn REQ224_AC6_java_24_du_path_compte_comme_absent_java_25_non_et_jdtls_lance_par_java_jar() {
    let (requetes, installe, lancement) = scenario_java("ac6j24", 24);
    assert_eq!(requetes, 2, "jdtls et le JRE");
    assert!(installe);
    assert_eq!(lancement["programme"], "java");
    let args = lancement["args"].to_string();
    assert!(
        args.contains("-jar") && args.contains("org.eclipse.equinox.launcher_1.0.jar"),
        "{args}"
    );
    assert!(
        args.contains("config_linux") && args.contains("-data"),
        "{args}"
    );

    let (requetes, installe, lancement) = scenario_java("ac6j25", 25);
    assert_eq!(requetes, 1, "jdtls seul : Java 25 est dans le PATH");
    assert!(!installe);
    assert_eq!(lancement["programme"], "java");
    assert!(lancement["args"].to_string().contains("-jar"));
}

#[test]
fn REQ224_AC15_jdtls_installe_java_21_du_path_installe_java_seul_puis_lance_avec_options_xml() {
    let (jd, ja) = (archive_tar_gz(), archive_java());
    let port = port_libre();
    let faux = servir(port, &[&jd, &ja], Duration::ZERO);
    let mut s = lancer("ac15", port, &[&jd, &ja], false);
    // Première ouverture avec Java 25 dans le PATH : seul jdtls est installé.
    ecrire_exe(&s.dir.join("bin/java"), &faux_java(25));
    s.relancer();
    let mut ws = s.ouvrir("A.java");
    assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    assert_eq!(faux.requetes(), 1);
    assert!(!s.lsp().join("Java").exists());
    // Le `java` du PATH devient un Java 21 : jdtls est déjà là, Java manque.
    ecrire_exe(&s.dir.join("bin/java"), &faux_java(21));
    s.relancer();
    let avant = s.lancements().len();
    let mut ws = s.ouvrir("A.java");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert_eq!(
        etapes(&recus),
        ["installation Java", "installe Java"],
        "{recus:?}"
    );
    assert_eq!(faux.requetes(), 2, "Java seul, pas jdtls");
    assert!(est_executable(&s.lsp().join("Java/jdk-25/bin/java")));
    assert!(attendre(|| s.lancements().len() > avant, 10));
    let lancement = s.lancements().pop().unwrap();
    assert_eq!(lancement["programme"], "java", "{lancement}");
    let args: Vec<String> = lancement["args"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a.as_str().unwrap().to_string())
        .collect();
    let pos = |o: &str| args.iter().position(|a| a == o).unwrap_or(usize::MAX);
    let jar = pos("-jar");
    assert!(jar != usize::MAX, "{args:?}");
    assert!(
        pos("-Djdk.xml.maxGeneralEntitySizeLimit=0") < jar,
        "{args:?}"
    );
    assert!(pos("-Djdk.xml.totalEntitySizeLimit=0") < jar, "{args:?}");
    let journal = s.journal();
    for ligne in ["Installation de Java…", "Java est installé."] {
        assert_eq!(
            journal.iter().filter(|(_, t)| t == ligne).count(),
            1,
            "{journal:?}"
        );
    }
}

const ANCIENNE_SOURCE: &str = "https://exemple.invalid/node-ancien.tar.gz";

/// Départ commun de la mise à jour de Node.js : Node.js et typescript-language-server installés par
/// une première ouverture de `a.ts`, puis `.source` de Node.js d'une ancienne version et un fichier
/// témoin dans `lsp/Node.js/`. Yaide n'est pas relancé.
fn depart_node_ancien(nom: &str, archive: &Archive) -> (Serveur, Telechargement) {
    let port = port_libre();
    let faux = servir(port, &[archive], Duration::ZERO);
    let s = lancer_avec(nom, port, &[archive], &serveurs_construits(), false);
    let mut ws = s.ouvrir("a.ts");
    assert_eq!(dernier(&jusqu_au_bout(&mut ws))["yaide"], "pret");
    assert_eq!(faux.requetes(), 1);
    assert_eq!(lire(&s, "npm").len(), 1);
    assert!(attendre(|| s.lancements().len() == 1, 10));
    std::fs::write(s.lsp().join("Node.js/.source"), ANCIENNE_SOURCE).unwrap();
    std::fs::write(s.lsp().join("Node.js/temoin-ancien"), "x").unwrap();
    (s, faux)
}

/// `PATH` du processus de pid `pid`, lu dans `/proc`.
fn path_du_processus(pid: &Value) -> String {
    let env = std::fs::read(format!("/proc/{pid}/environ")).unwrap();
    env.split(|&o| o == 0)
        .filter_map(|v| {
            std::str::from_utf8(v)
                .ok()?
                .strip_prefix("PATH=")
                .map(String::from)
        })
        .next()
        .unwrap()
}

#[test]
fn REQ224_AC17_node_perime_remplace_seul_apres_redemarrage_puis_serveur_lance_par_le_nouveau() {
    let nj = archive_node();
    let (mut s, faux) = depart_node_ancien("ac17", &nj);
    s.relancer();
    let avant = s.lancements().len();
    let mut ws = s.ouvrir("a.ts");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert_eq!(
        etapes(&recus),
        ["installation Node.js", "installe Node.js"],
        "{recus:?}"
    );
    assert_eq!(faux.requetes(), 2, "Node.js seul, une fois de plus");
    assert_eq!(
        lire(&s, "npm").len(),
        1,
        "typescript-language-server pas réinstallé"
    );
    assert!(!s.lsp().join("Node.js/temoin-ancien").exists());
    assert_eq!(
        std::fs::read_to_string(s.lsp().join("Node.js/.source")).unwrap(),
        "https://exemple.invalid/node-v22-linux-x64.tar.gz"
    );
    assert!(attendre(|| s.lancements().len() > avant, 10));
    let pid = s.lancements().pop().unwrap()["pid"].clone();
    let bin_node = s.lsp().join("Node.js/node-v22/bin");
    assert!(
        path_du_processus(&pid).starts_with(&format!("{}:", bin_node.display())),
        "{}",
        path_du_processus(&pid)
    );
}

#[test]
fn REQ224_AC18_node_perime_telechargement_ferme_echec_nomme_node_et_serveur_non_lance() {
    let nj = archive_node();
    let (mut s, _faux) = depart_node_ancien("ac18", &nj);
    let lancements = s.lancements().len();
    std::fs::write(
        s.dir.join("base"),
        format!("http://127.0.0.1:{}", port_libre()),
    )
    .unwrap();
    s.relancer();
    let mut ws = s.ouvrir("a.ts");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(
        dernier(&recus),
        &json!({"yaide": "echec", "programme": "Node.js", "raison": "serveur de téléchargement injoignable"}),
        "{recus:?}"
    );
    assert_eq!(
        s.lignes(
            "Erreur",
            "Installation de Node.js impossible : serveur de téléchargement injoignable."
        ),
        1
    );
    assert_eq!(s.lancements().len(), lancements, "aucun nouveau lancement");
}

#[test]
fn REQ224_AC19_node_et_npm_du_path_aucun_telechargement_et_ancien_bin_hors_du_path() {
    let nj = archive_node();
    let (mut s, faux) = depart_node_ancien("ac19", &nj);
    ecrire_exe(&s.dir.join("bin/node"), b"#!/bin/sh\n");
    ecrire_exe(&s.dir.join("bin/npm"), &faux_npm());
    s.relancer();
    let avant = s.lancements().len();
    let mut ws = s.ouvrir("a.ts");
    let recus = jusqu_au_bout(&mut ws);
    assert_eq!(dernier(&recus)["yaide"], "pret", "{recus:?}");
    assert!(etapes(&recus).is_empty(), "{recus:?}");
    assert_eq!(faux.requetes(), 1, "aucune nouvelle requête");
    assert!(attendre(|| s.lancements().len() > avant, 10));
    let pid = s.lancements().pop().unwrap()["pid"].clone();
    let bin_node = s.lsp().join("Node.js/node-v22/bin");
    assert!(
        !path_du_processus(&pid).contains(&bin_node.display().to_string()),
        "{}",
        path_du_processus(&pid)
    );
}

/// Un faux `rust-analyzer` en script shell dans le `PATH` de Yaide : chaque appel avec `--version`
/// est noté dans `appels` ; `corps` suit (réponse à `--version`, ou lancement comme serveur).
fn faux_du_path(s: &Serveur, corps: &str) -> PathBuf {
    let appels = s.dir.join("appels");
    ecrire_exe(
        &s.dir.join("bin/rust-analyzer"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = --version ]; then echo version >> {}; fi\n{corps}\n",
            appels.display()
        )
        .as_bytes(),
    );
    appels
}

fn nombre_d_appels(appels: &Path) -> usize {
    std::fs::read_to_string(appels)
        .unwrap_or_default()
        .lines()
        .count()
}

#[test]
fn REQ224_AC10_faux_du_path_qui_echoue_a_version_ecarte_yaide_installe_et_une_seule_verification() {
    let ra = archive_gz();
    let port = port_libre();
    let faux = servir(port, &[&ra], Duration::from_millis(10));
    let s = lancer("ac10", port, &[&ra], false);
    let appels = faux_du_path(
        &s,
        "echo \"error: Unknown binary 'rust-analyzer' in official toolchain\" >&2\nexit 1",
    );
    let mut a = s.ouvrir("src/main.rs");
    let messages = jusqu_au_bout(&mut a);
    assert_eq!(dernier(&messages)["yaide"], "pret");
    assert!(messages.iter().any(|m| m["yaide"] == "installation"));
    assert_eq!(faux.requetes(), 1);
    assert!(est_executable(&s.lsp().join("rust-analyzer/rust-analyzer")));
    // Le processus lancé est celui de Yaide (le faux serveur de langage), pas le faux du `PATH`.
    assert!(attendre(|| s.lancements().len() == 1, 10));
    // Seconde connexion : pas de seconde vérification, pas de second téléchargement.
    let mut b = s.ouvrir("src/lib.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut b))["yaide"], "pret");
    assert_eq!(nombre_d_appels(&appels), 1);
    assert_eq!(faux.requetes(), 1);
    assert_eq!(s.lancements().len(), 1);
}

#[test]
fn REQ224_AC11_faux_du_path_qui_repond_a_version_est_lance_sans_telechargement_ni_seconde_verification(
) {
    let ra = archive_gz();
    let port = port_libre();
    let faux = servir(port, &[&ra], Duration::from_millis(10));
    let s = lancer("ac11", port, &[&ra], false);
    let faux_lsp = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-lsp.mjs");
    let appels = faux_du_path(
        &s,
        &format!(
            "[ \"$1\" = --version ] && exit 0\nexec {} {} \"$@\"",
            node().display(),
            faux_lsp.display()
        ),
    );
    let mut a = s.ouvrir("src/main.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut a))["yaide"], "pret");
    let mut b = s.ouvrir("src/lib.rs");
    assert_eq!(dernier(&jusqu_au_bout(&mut b))["yaide"], "pret");
    assert_eq!(faux.requetes(), 0);
    assert!(!s.lsp().join("rust-analyzer").exists());
    assert!(attendre(|| s.lancements().len() == 1, 10));
    assert_eq!(s.lancements()[0]["args"], json!([]));
    assert_eq!(nombre_d_appels(&appels), 1);
}
